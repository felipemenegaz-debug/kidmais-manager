import { FechamentoServiceError } from "./errors.ts";
import { calcularCondicaoComercial, centavosComerciais, CondicaoPagamentoError, percentualLegado, type FormaComercial, type PartesDaTabela } from "../../comercial/condicao-pagamento.ts";
import { formaSomaDia, opcaoSomaDia, percentualDaForma, type RegrasPagamento } from "../../comercial/regras-pagamento.ts";
import type { ResumoComercial } from "../../comercial/services";
import type { FormaPagamentoPretendida } from "../repositories";

/**
 * Conta aberta da tabela, em centavos inteiros, a partir do MESMO cálculo da criação (`calcularResumoComercial`).
 * A prévia do painel mostra esta conta; a criação confere o total visto contra ela (tabela com tabela).
 */
export type ContaTabela = {
  valorBaseCentavos: number;
  descontoCentavos: number;
  descontoPercentual: number;
  descontoTitulo: string | null;
  adicionais: Array<{ nome: string; quantidade: number; totalCentavos: number }>;
  adicionaisCentavos: number;
  totalTabelaCentavos: number;
  convidadosFaturados: number;
  minimoFaturavelAplicado: boolean;
};

const centavos = (valor: number) => Math.round(valor * 100);

export function contaDeTabela(resumo: ResumoComercial): ContaTabela {
  const p = resumo.pacote;
  return {
    valorBaseCentavos: centavos(resumo.valorTabelaPacoteBase),
    descontoCentavos: centavos(resumo.valorDescontoPacote),
    descontoPercentual: p.desconto.percentual,
    descontoTitulo: p.desconto.titulo ?? null,
    adicionais: resumo.adicionais.itens.map(i => ({ nome: i.nome, quantidade: i.quantidade, totalCentavos: centavos(i.valorTotal) })),
    adicionaisCentavos: centavos(resumo.valorAdicionais),
    totalTabelaCentavos: centavosComerciais(Math.round((resumo.valorTotalTabela + Number.EPSILON) * 100) / 100),
    convidadosFaturados: p.convidadosFaturados,
    minimoFaturavelAplicado: Boolean(p.minimoFaturavelAplicado),
  };
}

/** F2b: desconto da forma de pagamento e valor que vai no contrato, em centavos, para a revisão do painel. */
export type PagamentoDaPrevia = { descontoPercentual: number; descontoCentavos: number; valorContratoCentavos: number;
  /** O buffet soma o Pix à vista ao desconto do dia (177): volta na criação para conferir com a opção vigente. */
  somaDescontoDia?: true;
  /** Só quando a soma valeu nesta conta: o valor cheio sobre o qual o percentual incidiu. */
  baseDescontoCentavos?: number };

/** Valor só mostrado na tela (o cheio antes dos descontos): não vai para coluna numeric(12,2), então não herda o limite dela (Astra r4, P3). */
function centavosDeExibicao(valor: number) {
  const centavos = Math.round(valor * 100);
  if (!Number.isSafeInteger(centavos) || centavos < 0) throw new CondicaoPagamentoError("Valor monetário inválido.");
  return centavos;
}

/**
 * F2b: a MESMA conta do contrato (`calcularCondicaoComercial(valorAprovado ?? valorTabela, forma, descontoPercentual)`),
 * sobre o valor que a criação grava (combinado ou tabela: o combinado é antes do desconto, decisão de Felipe 04/12/2026).
 * `regras` null = 077 ausente: a condição nasce sem percentual e o contrato usa o legado, que é o que vale aqui.
 */
export function pagamentoDaPrevia(valorGravado: number, forma: FormaComercial, regras: RegrasPagamento | null,
  partes: PartesDaTabela | null = null): PagamentoDaPrevia {
  const percentual = regras ? percentualDaForma(regras, forma) : percentualLegado(forma);
  const somaDescontoDia = regras ? formaSomaDia(regras, forma) : false;
  const valores = calcularCondicaoComercial(valorGravado, forma, percentual, somaDescontoDia ? partes : null);
  return { descontoPercentual: valores.descontoFormaPagamentoPercentual,
    descontoCentavos: centavosComerciais(valores.valorDescontoFormaPagamento, true),
    valorContratoCentavos: centavosComerciais(valores.valorFinalContrato, true),
    ...(regras && opcaoSomaDia(regras, forma) ? { somaDescontoDia: true as const } : {}),
    ...(valores.baseDescontoFormaPagamento == null ? {} : { baseDescontoCentavos: centavosDeExibicao(valores.baseDescontoFormaPagamento) }) };
}

export type MotivoRevisao = "NEGOCIACAO" | "PIX_PARCELADO";

/** Regra única da revisão comercial (criação e prévia): valor diferente da tabela e/ou PIX parcelado. */
export function revisaoComercial(valorTabela: number, valorProposto: number, forma: FormaPagamentoPretendida | null | undefined) {
  const negociacao = centavosComerciais(valorProposto) !== centavosComerciais(valorTabela);
  const motivos: MotivoRevisao[] = [...(negociacao ? ["NEGOCIACAO" as const] : []), ...(forma === "PIX_PARCELADO" ? ["PIX_PARCELADO" as const] : [])];
  return { negociacao, exigida: motivos.length > 0, motivos };
}

/**
 * Total de tabela que a pessoa viu na prévia × o recalculado agora. Só tabela com tabela: o valor combinado não entra.
 * Diferente ⇒ 409 TOTAL_TABELA_MUDOU com a conta nova; nada é gravado. Ausente (outros chamadores) ⇒ sem conferência.
 */
export function conferirTotalTabelaVisto(vistoCentavos: number | undefined, conta: ContaTabela) {
  if (vistoCentavos === undefined || vistoCentavos === conta.totalTabelaCentavos) return;
  throw new FechamentoServiceError("TOTAL_TABELA_MUDOU", "O valor de tabela mudou desde a conferência. Confira o novo total e confirme de novo.", 409,
    { antesCentavos: vistoCentavos, conta });
}
