import { reaisDe } from "../../financeiro/calculos.ts";
import { podeLerFinanceiro } from "../../financeiro/leitura.ts";
import {
  entradaDetalheConversaoCopiloto, entradaResumoConversaoCopiloto, exigirLeituraConversao, lerConversaoNoTenant, mascararConversaoParaIa,
  paraPedido, periodoDoPedido,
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
 * - Unidade: só a comprovada no contexto da tela; período opcional (padrão do painel, dito na resposta) e, no detalhe,
 *   a chave da linha devolvida pelo resumo. A situação é sempre a de hoje (estado atual dos registros).
 * - Minimização: TODO texto livre passa pelo ocultador de dados pessoais (`mascararConversaoParaIa`); nunca telefone,
 *   e-mail ou CPF. `conversao` leva o JSON do módulo já mascarado (Copiloto = mascararConversaoParaIa(painel)).
 * - Rodada 3 (simplificação 2): o Copiloto NÃO filtra por campanha. O resumo traz sempre a tabela com todas as linhas
 *   (campanhas e origens) nas duas leituras, e o texto diz isso; a campanha citada na pergunta é só mais uma linha.
 */
export type ResultadoConversaoCopiloto = RespostaLeitura & {
  capacidade: "conversao_campanhas" | "detalhar_conversao_campanhas";
  conversao?: ResumoConversao | DetalheConversao;
};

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
function linhasDasDuasLeituras(r: ResumoConversao) {
  const porChave = new Map<string, { ref: LinhaResultado; safra?: LinhaResultado; movimento?: LinhaResultado }>();
  for (const l of r.safra.linhas) porChave.set(l.chave, { ref: l, safra: l });
  for (const l of r.movimento.linhas) { const e = porChave.get(l.chave); if (e) e.movimento = l; else porChave.set(l.chave, { ref: l, movimento: l }); }
  return [...porChave.values()];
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

/** Período dito na resposta: o pedido, ou o padrão do painel quando a pergunta não trouxe datas (simplificação 2, forma c). */
function periodoTexto(r: ResumoConversao | DetalheConversao, padrao: boolean) {
  return `de ${r.filtros.de} a ${r.filtros.ate}${padrao ? " (período padrão do painel; a pergunta não trouxe datas)" : ""}, situação de hoje (${r.filtros.referencia})`;
}

function respostaResumo(r: ResumoConversao, contexto: ContextoFerramenta, padrao: boolean): RespostaLeitura {
  const total = r.safra.total;
  const mov = r.movimento.total.indicadores;
  const todas = linhasDasDuasLeituras(r);
  const resumo = `Conversão por campanha ${periodoTexto(r, padrao)}. A tabela traz todas as ${todas.length} ${plural(todas.length, "linha", "linhas")} `
    + `(campanhas e origens), sem filtro de campanha. Total: ${linhaTexto(total)}; contratos da safra: ${contratosTexto(total.indicadores.contratos)}. `
    + `No período (movimento), ${contratosTexto(mov.contratos)} com assinatura.`;
  const linhas = todas.slice(0, MAX_FATOS_LINHAS);
  const fatos: Fato[] = [
    calculo(`Total: safra ${linhaTexto(total)}, ${contratosTexto(total.indicadores.contratos)}; ${taxaTexto(total)}; movimento ${contratosTexto(mov.contratos)}.`, FONTE),
    ...linhas.map((e) => calculo(`${rotuloLinha(e.ref)}: ${linhaDuasLeituras(e)}${e.safra ? `; ${taxaTexto(e.safra)}` : ""}.`, FONTE)),
    fato(`Movimento no período: ${mov.propostas.quantidade} ${plural(mov.propostas.quantidade, "proposta datada", "propostas datadas")}, `
      + `${mov.contratos.quantidade} ${plural(mov.contratos.quantidade, "contrato", "contratos")}, ${mov.cancelamentos.quantidade} `
      + `${plural(mov.cancelamentos.quantidade, "cancelamento", "cancelamentos")}; recebido líquido ${valorTexto(mov.recebidoLiquido.valorCentavos) ?? "—"}.`, FONTE),
    ...cobertura(r),
  ];
  if (todas.length > linhas.length) fatos.push(ausencia(`Mais ${todas.length - linhas.length} linhas além destes fatos: todas estão na tabela da resposta e na tela de Marketing.`, FONTE));
  if (r.lacunas.semCampanha.quantidade > 0) fatos.push(fato(`${r.lacunas.semCampanha.quantidade} oportunidades sem campanha e sem origem conhecida.`, FONTE));
  if (r.correcoesDepoisDoPeriodo.quantidade > 0) {
    fatos.push(fato(`${r.correcoesDepoisDoPeriodo.quantidade} correções de atribuição registradas depois do período. ${r.correcoesDepoisDoPeriodo.observacao}`, FONTE));
  }
  // O id do item é a chave pública da linha (a mesma da tela e do MCP): o detalhe pelo Copiloto usa essa chave literal.
  const itens: ItemResposta[] = todas.slice(0, MAX_ITENS).map((e) => ({
    id: e.ref.chave, prioridade: "media", titulo: corte(rotuloLinha(e.ref)), detalhe: corte(`${linhaDuasLeituras(e)}.`),
  }));
  return montarResposta("conversao_campanhas", contexto, { estado: "informativo", resumo, fatos: fatos.slice(0, 60), itens, fontes: [FONTE] });
}

/** A lista diz QUAL linha (nome da campanha ou origem, pela `linhaRef` do módulo) e o período usado, como o resumo. */
function respostaDetalhe(r: DetalheConversao, contexto: ContextoFerramenta, padrao: boolean): RespostaLeitura {
  const valor = valorTexto(r.valorCentavos);
  const linha = rotuloLinha({ ...r.linhaRef, porOndeChegou: [], indicadores: {} }).toLowerCase();
  const resumo = `${r.indicador} (${r.leitura === "SAFRA" ? "safra" : "movimento"}, ${linha}) ${periodoTexto(r, padrao)}: `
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
export function respostaConversao(conversao: ResumoConversao | DetalheConversao, contexto: ContextoFerramenta, padrao = false): RespostaLeitura {
  return "indicador" in conversao ? respostaDetalhe(conversao, contexto, padrao) : respostaResumo(conversao, contexto, padrao);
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
      ? "Lista que reproduz um número da conversão por campanha (leitura SAFRA ou MOVIMENTO, indicador e a chave da linha exatamente como veio no id do item do resumo), no período informado."
      : "Conversão por campanha no período: contatos que entraram (safra) e o que aconteceu no período (movimento), em tabela com todas as campanhas e origens (sem filtro de campanha).",
    preparar(parametros) {
      const p = entrada.parse(parametros ?? {});
      return async (tx, tenant, contexto) => {
        await exigirLeituraConversao(tx, tenant);
        const agora = new Date(contexto.geradoEm);
        const pedido = p as typeof p & { linha?: string };
        const padrao = pedido.de === undefined && pedido.ate === undefined;
        const lida = await lerConversaoNoTenant(tx, tenant, paraPedido({ ...pedido, ...periodoDoPedido(pedido, agora), unidadeId: contexto.estabelecimento ?? null }), {
          valores: podeLerFinanceiro(tenant), agora,
        });
        const conversao = mascararConversaoParaIa(lida);
        return { ...respostaConversao(conversao, contexto, padrao), capacidade, conversao };
      };
    },
  };
}

export const conversaoCampanhas = ferramenta(false);
export const detalharConversaoCampanhas = ferramenta(true);
