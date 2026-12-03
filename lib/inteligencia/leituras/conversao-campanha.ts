import { reaisDe } from "../../financeiro/calculos.ts";
import { podeLerFinanceiro } from "../../financeiro/leitura.ts";
import {
  entradaDetalheConversaoCopiloto, entradaResumoConversaoCopiloto, exigirLeituraConversao, lerConversaoNoTenant, mascararConversaoParaIa,
  paraPedido, periodoDoPedido,
} from "../../marketing/conversao-canais.ts";
import type { DetalheConversao, LinhaResultado, ResumoConversao, ValorReais } from "../../marketing/conversao-campanha.ts";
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
 * - Minimização: nome e motivos passam pelo ocultador de dados pessoais (`mascararConversaoParaIa`); nunca telefone,
 *   e-mail ou CPF. `conversao` leva o JSON do módulo já mascarado (Copiloto = mascararConversaoParaIa(painel)).
 */
export type ResultadoConversaoCopiloto = RespostaLeitura & {
  capacidade: "conversao_campanhas" | "detalhar_conversao_campanhas";
  conversao: ResumoConversao | DetalheConversao;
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

function cobertura(r: ResumoConversao | DetalheConversao): Fato[] {
  const fatos: Fato[] = [];
  if (!r.medidoDesde) fatos.push(ausencia("Medição ausente: a empresa ainda não registrou nenhum contato visível.", FONTE));
  for (const m of r.cobertura.motivos) {
    if (m.quantidade === null) fatos.push(ausencia(`${m.descricao} (quantidade não mensurável)`, FONTE));
    else if (m.quantidade > 0) fatos.push(ausencia(`${m.descricao} Quantidade: ${m.quantidade}.`, FONTE));
  }
  return fatos;
}

function respostaResumo(r: ResumoConversao, contexto: ContextoFerramenta): RespostaLeitura {
  const total = r.safra.total;
  const mov = r.movimento.total.indicadores;
  const contratosMov = valorTexto(mov.contratos.valorCentavos);
  const resumo = `Conversão por campanha de ${r.filtros.de} a ${r.filtros.ate} (referência ${r.filtros.referencia}): ${linhaTexto(total)}. `
    + `No período, ${mov.contratos.quantidade} ${plural(mov.contratos.quantidade, "contrato assinado", "contratos assinados")}`
    + `${contratosMov ? ` (${contratosMov})` : ""}.`;
  const linhas = r.safra.linhas.slice(0, MAX_FATOS_LINHAS);
  const fatos: Fato[] = [
    calculo(`Safra, total: ${linhaTexto(total)}; ${taxaTexto(total)}.`, FONTE),
    ...linhas.map((l) => calculo(`Safra, ${rotuloLinha(l)}: ${linhaTexto(l)}; ${taxaTexto(l)}.`, FONTE)),
    fato(`Movimento no período: ${mov.propostas.quantidade} ${plural(mov.propostas.quantidade, "proposta datada", "propostas datadas")}, `
      + `${mov.contratos.quantidade} ${plural(mov.contratos.quantidade, "contrato", "contratos")}, ${mov.cancelamentos.quantidade} `
      + `${plural(mov.cancelamentos.quantidade, "cancelamento", "cancelamentos")}; recebido líquido ${valorTexto(mov.recebidoLiquido.valorCentavos) ?? "—"}.`, FONTE),
    ...cobertura(r),
  ];
  if (r.safra.linhas.length > linhas.length) fatos.push(ausencia(`Mais ${r.safra.linhas.length - linhas.length} linhas na tela de Marketing.`, FONTE));
  if (r.lacunas.semCampanha.quantidade > 0) fatos.push(fato(`${r.lacunas.semCampanha.quantidade} oportunidades sem campanha e sem origem conhecida.`, FONTE));
  if (r.correcoesDepoisDoPeriodo.quantidade > 0) fatos.push(fato(`${r.correcoesDepoisDoPeriodo.quantidade} correções de atribuição registradas depois do período.`, FONTE));
  const itens: ItemResposta[] = r.safra.linhas.slice(0, MAX_ITENS).map((l) => ({
    id: l.chave.slice(0, 80), prioridade: "media", titulo: rotuloLinha(l), detalhe: `${linhaTexto(l)}.`,
  }));
  return montarResposta("conversao_campanhas", contexto, { estado: "informativo", resumo, fatos: fatos.slice(0, 60), itens, fontes: [FONTE] });
}

function respostaDetalhe(r: DetalheConversao, contexto: ContextoFerramenta): RespostaLeitura {
  const valor = valorTexto(r.valorCentavos);
  const resumo = `${r.indicador} (${r.leitura === "SAFRA" ? "safra" : "movimento"}, linha ${r.linha}) de ${r.filtros.de} a ${r.filtros.ate}: `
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
export function respostaConversao(conversao: ResumoConversao | DetalheConversao, contexto: ContextoFerramenta): RespostaLeitura {
  return "indicador" in conversao ? respostaDetalhe(conversao, contexto) : respostaResumo(conversao, contexto);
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
        const lida = await lerConversaoNoTenant(tx, tenant, paraPedido({ ...p, ...periodoDoPedido(p, agora), unidadeId: contexto.estabelecimento ?? null }), {
          valores: podeLerFinanceiro(tenant), agora,
        });
        const conversao = mascararConversaoParaIa(lida);
        return { ...respostaConversao(conversao, contexto), capacidade, conversao };
      };
    },
  };
}

export const conversaoCampanhas = ferramenta(false);
export const detalharConversaoCampanhas = ferramenta(true);
