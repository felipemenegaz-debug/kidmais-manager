import { reaisDe } from "../../financeiro/calculos.ts";
import { podeLerFinanceiro } from "../../financeiro/leitura.ts";
import {
  entradaDetalheConversaoCopiloto, entradaResumoConversaoCopiloto, exigirLeituraConversao, lerConversaoNoTenant, mascararConversaoParaIa,
  paraPedido, periodoDoPedido, resolverCampanhaConversao, textoLivreParaIa, type CampanhaResolvida,
} from "../../marketing/conversao-canais.ts";
import type { DetalheConversao, Indicador, LinhaResultado, ResumoConversao, ValorReais } from "../../marketing/conversao-campanha.ts";
import type { Fato, ItemResposta, RespostaLeitura } from "../contratos.ts";
import type { ContextoFerramenta, Ferramenta } from "../ferramentas.ts";
import { ausencia, calculo, fato, montarResposta, PAPEIS_ADMIN, plural } from "./comum.ts";

/**
 * Conversão por campanha no Copiloto: leitura pura do módulo único, entregue no contrato que o cliente aceita
 * (resumo, fatos, itens) pelo caminho real do /conversa e do gateway. Nenhuma conta aqui: cada número do texto é lido
 * do JSON do módulo (quantidade, valorCentavos, numerador/denominador das taxas), nunca produzido por modelo.
 * - Contagens e taxas: plano MARKETING + capacidade MARKETING_VISUALIZAR (a mesma porta da tela de Marketing).
 * - Valores em reais: a mesma porta das leituras do Financeiro (`podeLerFinanceiro`); sem ela, valor indisponível.
 * - Unidade: só a comprovada no contexto da tela; período opcional (padrão do painel), referência e (no detalhe) o número.
 * - Minimização: TODO texto livre passa pelo ocultador de dados pessoais (`mascararConversaoParaIa`); nunca telefone,
 *   e-mail ou CPF. `conversao` leva o JSON do módulo já mascarado (Copiloto = mascararConversaoParaIa(painel)).
 * - Rodada 2 (classe 5): o período dito na pergunta é mantido; a campanha citada é resolvida pelo nome (ou código) só
 *   dentro do tenant. Nenhuma ou mais de uma ⇒ pergunta qual, sem `conversao` (nada é lido nem adivinhado).
 */
export type ResultadoConversaoCopiloto = RespostaLeitura & {
  capacidade: "conversao_campanhas" | "detalhar_conversao_campanhas";
  conversao?: ResumoConversao | DetalheConversao;
};

/** Pede a campanha que falta (nenhuma ou várias): nada lido, nada adivinhado. Texto do operador e nomes já mascarados. */
export function respostaCampanhaNaoResolvida(r: Exclude<CampanhaResolvida, { tipo: "UMA" }>, citada: string, capacidade: ResultadoConversaoCopiloto["capacidade"], contexto: ContextoFerramenta): RespostaLeitura {
  const dita = textoLivreParaIa(citada).slice(0, 120);
  const resumo = r.tipo === "NENHUMA"
    ? `Não encontrei campanha "${dita}" nesta empresa. Diga o nome da campanha como está em Marketing > Campanhas, ou pergunte sem campanha para ver todas.`
    : `Encontrei ${r.nomes.length} campanhas para "${dita}": ${r.nomes.join("; ")}. Diga qual delas, com o nome completo.`;
  const itens: ItemResposta[] = r.tipo === "VARIAS" ? r.nomes.map((nome, i) => ({ id: `campanha-${i + 1}`, prioridade: "media", titulo: corte(nome), detalhe: "Repita a pergunta com este nome." })) : [];
  return montarResposta(capacidade, contexto, { estado: "sem_dados", resumo: corte(resumo), fatos: [ausencia(corte(resumo), FONTE)], itens, fontes: [FONTE] });
}

const FONTE = "marketing.conversao_campanha";
const MAX_ITENS = 100;
const MAX_FATOS_LINHAS = 40;
/** Limite do texto no contrato da saída (texto ≤ 2000); o motivo livre pode ser longo. */
const corte = (t: string) => (t.length > 2000 ? t.slice(0, 1999) + "…" : t);

const valorTexto = (v: ValorReais | undefined) =>
  typeof v === "number" ? reaisDe(v) : v === null ? "sem valor registrado" : v === undefined ? null : "valor indisponível sem acesso ao Financeiro";

function rotuloLinha(l: LinhaResultado) {
  if (l.tipo === "TOTAL") return "Total";
  if (l.tipo === "CAMPANHA") return `Campanha ${l.campanhaNome ?? "sem nome"}`;
  if (l.tipo === "ORIGEM") return `Origem ${l.comoConheceu}`;
  if (l.tipo === "DESCONHECIDA") return "Origem desconhecida";
  if (l.tipo === "NAO_REGISTRADA") return "Origem não registrada";
  return "Anterior à medição";
}

function taxaTexto(l: LinhaResultado) {
  const t = l.taxas?.contatoContrato;
  return t ? `${t.numerador} de ${t.denominador} contatos assinaram` : "";
}

function linhaTexto(l: LinhaResultado) {
  const n = (c: string) => l.indicadores[c]?.quantidade ?? 0;
  return `${n("contatos")} ${plural(n("contatos"), "pessoa", "pessoas")} com contato, ${n("proposta")} com proposta enviada, ${n("assinaram")} assinaram, `
    + `${n("emAberto")} em aberto, ${n("perdidas")} ${plural(n("perdidas"), "perdida", "perdidas")}`;
}

/** Contratos e valor de uma linha numa leitura, com o subtotal explícito quando há contrato sem valor (semValor > 0). */
function contratosTexto(ind: Indicador | undefined) {
  if (!ind) return "0 contratos";
  const valor = valorTexto(ind.valorCentavos);
  const sem = typeof ind.semValor === "number" && ind.semValor > 0
    ? `; valor é subtotal: ${ind.semValor} ${plural(ind.semValor, "contrato sem valor registrado", "contratos sem valor registrado")}` : "";
  return `${ind.quantidade} ${plural(ind.quantidade, "contrato", "contratos")}${valor ? ` (${valor}${sem})` : ""}`;
}

/** União das linhas da safra e do movimento (uma campanha pode estar só no movimento), na ordem da safra. */
function linhasDasDuasLeituras(r: ResumoConversao, campanhaId: string | null) {
  const porChave = new Map<string, { ref: LinhaResultado; safra?: LinhaResultado; movimento?: LinhaResultado }>();
  for (const l of r.safra.linhas) porChave.set(l.chave, { ref: l, safra: l });
  for (const l of r.movimento.linhas) { const e = porChave.get(l.chave); if (e) e.movimento = l; else porChave.set(l.chave, { ref: l, movimento: l }); }
  const todas = [...porChave.values()];
  return campanhaId ? todas.filter((e) => e.ref.campanhaId === campanhaId) : todas;
}

function linhaDuasLeituras(e: { safra?: LinhaResultado; movimento?: LinhaResultado }) {
  const safra = e.safra ? `safra: ${linhaTexto(e.safra)}, ${contratosTexto(e.safra.indicadores.contratos)}` : "safra: nenhum contato no período";
  const mov = `movimento: ${contratosTexto(e.movimento?.indicadores.contratos)} com assinatura no período`;
  return `${safra}; ${mov}`;
}

function cobertura(r: ResumoConversao | DetalheConversao): Fato[] {
  const fatos: Fato[] = [];
  if (!r.medidoDesde) fatos.push(ausencia("Medição ausente: a empresa ainda não registrou nenhum contato visível.", FONTE));
  for (const m of r.cobertura.motivos) {
    if (m.quantidade === null) fatos.push(ausencia(`${m.descricao} (quantidade não mensurável)`, FONTE));
    else if (m.quantidade > 0) fatos.push(ausencia(`${m.descricao} Quantidade: ${m.quantidade}.`, FONTE));
  }
  return fatos;
}

function respostaResumo(r: ResumoConversao, contexto: ContextoFerramenta, campanha: { id: string; nome: string } | null = null): RespostaLeitura {
  const total = r.safra.total;
  const mov = r.movimento.total.indicadores;
  const todas = linhasDasDuasLeituras(r, campanha?.id ?? null);
  const periodo = `de ${r.filtros.de} a ${r.filtros.ate} (referência ${r.filtros.referencia})`;
  const resumo = campanha
    ? (todas.length
      ? `Campanha ${campanha.nome} ${periodo}: ${linhaDuasLeituras(todas[0])}.`
      : `Campanha ${campanha.nome} ${periodo}: nenhum contato nem contrato atribuído a ela neste período.`)
    : `Conversão por campanha ${periodo}: ${linhaTexto(total)}; contratos da safra: ${contratosTexto(total.indicadores.contratos)}. `
      + `No período (movimento), ${contratosTexto(mov.contratos)} com assinatura.`;
  const linhas = todas.slice(0, MAX_FATOS_LINHAS);
  const fatos: Fato[] = [
    ...(campanha ? [] : [calculo(`Total: safra ${linhaTexto(total)}, ${contratosTexto(total.indicadores.contratos)}; ${taxaTexto(total)}; movimento ${contratosTexto(mov.contratos)}.`, FONTE)]),
    ...linhas.map((e) => calculo(`${rotuloLinha(e.ref)}: ${linhaDuasLeituras(e)}${e.safra ? `; ${taxaTexto(e.safra)}` : ""}.`, FONTE)),
    fato(`Movimento no período: ${mov.propostas.quantidade} ${plural(mov.propostas.quantidade, "proposta datada", "propostas datadas")}, `
      + `${mov.contratos.quantidade} ${plural(mov.contratos.quantidade, "contrato", "contratos")}, ${mov.cancelamentos.quantidade} `
      + `${plural(mov.cancelamentos.quantidade, "cancelamento", "cancelamentos")}; recebido líquido ${valorTexto(mov.recebidoLiquido.valorCentavos) ?? "—"}.`, FONTE),
    ...cobertura(r),
  ];
  if (todas.length > linhas.length) fatos.push(ausencia(`Mais ${todas.length - linhas.length} linhas na tela de Marketing.`, FONTE));
  if (r.lacunas.semCampanha.quantidade > 0) fatos.push(fato(`${r.lacunas.semCampanha.quantidade} oportunidades sem campanha e sem origem conhecida.`, FONTE));
  if (r.correcoesDepoisDoPeriodo.quantidade > 0) fatos.push(fato(`${r.correcoesDepoisDoPeriodo.quantidade} correções de atribuição registradas depois do período.`, FONTE));
  const itens: ItemResposta[] = todas.slice(0, MAX_ITENS).map((e) => ({
    id: e.ref.chave.slice(0, 80), prioridade: "media", titulo: corte(rotuloLinha(e.ref)), detalhe: corte(`${linhaDuasLeituras(e)}.`),
  }));
  return montarResposta("conversao_campanhas", contexto, { estado: "informativo", resumo, fatos: fatos.slice(0, 60), itens, fontes: [FONTE] });
}

/**
 * Revisão adversarial da classe 5: a lista pedida para uma campanha diz QUAL campanha (o nome resolvido, não a chave com o id)
 * e a referência usada, como o resumo; sem isso o operador não confere se a pergunta foi entendida.
 */
function respostaDetalhe(r: DetalheConversao, contexto: ContextoFerramenta, campanha: { id: string; nome: string } | null = null): RespostaLeitura {
  const valor = valorTexto(r.valorCentavos);
  const linha = campanha && r.linha === `campanha:${campanha.id}` ? `campanha ${campanha.nome}` : r.linha === "total" ? "total" : `linha ${r.linha}`;
  const resumo = `${r.indicador} (${r.leitura === "SAFRA" ? "safra" : "movimento"}, ${linha}) de ${r.filtros.de} a ${r.filtros.ate} (referência ${r.filtros.referencia}): `
    + `${r.quantidade} ${plural(r.quantidade, "item", "itens")}${valor ? ` (${valor})` : ""}.`;
  const fatos: Fato[] = [fato(resumo, FONTE), ...cobertura(r)];
  if (typeof r.semValor === "number" && r.semValor > 0) fatos.push(ausencia(`${r.semValor} ${plural(r.semValor, "item sem valor", "itens sem valor")} registrado.`, FONTE));
  if (r.itens.length > MAX_ITENS) fatos.push(ausencia(`Mostrando ${MAX_ITENS} de ${r.itens.length} itens; a lista completa está na tela de Marketing.`, FONTE));
  const itens: ItemResposta[] = r.itens.slice(0, MAX_ITENS).map((i) => ({
    id: i.id.slice(0, 80), prioridade: "media", titulo: corte(i.nome),
    detalhe: corte([i.data ?? "sem data", i.nivel, i.motivo ? `motivo: ${i.motivo}` : null, i.importado ? "importado" : null,
      typeof i.outrasEmAberto === "number" && i.outrasEmAberto > 0 ? `${i.outrasEmAberto} outra(s) em aberto` : null, valorTexto(i.valorCentavos)]
      .filter(Boolean).join(" · ")),
  }));
  return montarResposta("detalhar_conversao_campanhas", contexto, { estado: r.quantidade > 0 ? "informativo" : "sem_dados", resumo, fatos: fatos.slice(0, 60), itens, fontes: [FONTE] });
}

/** Resposta no contrato do cliente a partir do JSON do módulo JÁ mascarado (pura; usada pela ferramenta e pelos testes). */
export function respostaConversao(conversao: ResumoConversao | DetalheConversao, contexto: ContextoFerramenta, campanha: { id: string; nome: string } | null = null): RespostaLeitura {
  return "indicador" in conversao ? respostaDetalhe(conversao, contexto, campanha) : respostaResumo(conversao, contexto, campanha);
}

function ferramenta(detalhe: boolean): Ferramenta<ResultadoConversaoCopiloto> {
  const capacidade = detalhe ? "detalhar_conversao_campanhas" as const : "conversao_campanhas" as const;
  const entrada = detalhe ? entradaDetalheConversaoCopiloto : entradaResumoConversaoCopiloto;
  return {
    nome: detalhe ? "marketing.conversao.detalhe" : "marketing.conversao.resumo",
    capacidade,
    classe: "READ",
    grupo: "READ",
    entrada,
    papeis: PAPEIS_ADMIN,
    descricao: detalhe
      ? "Lista que reproduz um número da conversão por campanha (leitura SAFRA ou MOVIMENTO, indicador e linha), no período informado."
      : "Conversão por campanha no período: contatos que entraram (safra) e o que aconteceu no período (movimento), por campanha e origem.",
    preparar(parametros) {
      const p = entrada.parse(parametros ?? {});
      return async (tx, tenant, contexto) => {
        await exigirLeituraConversao(tx, tenant);
        const agora = new Date(contexto.geradoEm);
        const { campanha: citada, ...pedido } = p as typeof p & { linha?: string };
        let campanha: { id: string; nome: string } | null = null;
        if (citada) {
          const achada = await resolverCampanhaConversao(tx, tenant.empresaComprovada, citada);
          if (achada.tipo !== "UMA") return { ...respostaCampanhaNaoResolvida(achada, citada, capacidade, contexto), capacidade };
          campanha = { id: achada.id, nome: achada.nome };
          // Detalhe pedido para uma campanha: a lista é a da linha dela (a mesma chave da tela).
          if (detalhe) pedido.linha = `campanha:${achada.id}`;
        }
        const lida = await lerConversaoNoTenant(tx, tenant, paraPedido({ ...pedido, ...periodoDoPedido(pedido, agora), unidadeId: contexto.estabelecimento ?? null }), {
          valores: podeLerFinanceiro(tenant), agora,
        });
        const conversao = mascararConversaoParaIa(lida);
        return { ...respostaConversao(conversao, contexto, campanha), capacidade, conversao };
      };
    },
  };
}

export const conversaoCampanhas = ferramenta(false);
export const detalharConversaoCampanhas = ferramenta(true);
