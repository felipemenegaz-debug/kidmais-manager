import type { DbExecutor } from "../db/contracts.ts";
import { calcularCondicaoComercial, type FormaComercial, type PartesDaTabela } from "./condicao-pagamento.ts";

/**
 * Regras de pagamento de cada empresa (migration 077, `empresa_regras_pagamento`).
 *
 *   Sem a 077 instalada → REGRAS_LEGADAS para todas as empresas: o comportamento atual, idêntico.
 *   Com a 077 → a linha da empresa; empresa sem linha → REGRAS_NEUTRAS (nenhum desconto automático prometido).
 *   A 077 grava a linha da Kidmais com as regras legadas, então a Kidmais não muda em nenhum momento.
 *
 * O percentual vale no momento em que a condição é criada: ele é gravado na própria condição
 * (`descontoPercentual`) e o contrato usa o gravado. Condição sem o campo (todas as anteriores) usa o legado.
 *
 * Promoção: desde a fase 2 (migration 154, modelo A de Felipe em 07/12/2026) a promoção é desconto no PACOTE, somado ao do dia
 * da semana na cotação (lib/comercial/promocoes-pacote.ts); ela não mexe mais nos percentuais de pagamento, que seguem em
 * cascata sobre o valor já com desconto. A substituição de Pix e cartão da 153 saiu do código. Condições gravadas durante a
 * fase 1 (com `promocao {id, nome}` e o percentual dela) continuam valendo como foram gravadas: revisão e contrato usam o gravado.
 */
export type PromocaoAplicada = { id: string; nome: string; inicio: string; fim: string };
/** O que fica na condição de pagamento: só o que identifica a promoção (o percentual já vai em `descontoPercentual`). */
export type PromocaoNaCondicao = { id: string; nome: string };

export type RegrasPagamento = {
  pixAvistaPercentual: number;
  pixParceladoPercentual: number;
  /** Rótulo exibido para o cartão (ex.: “Cielo”). */
  cartaoRotulo: string;
  /** Selo automático de -15% de segunda a quinta no calendário público (regra da tela da Kidmais). */
  descontoDiaUtil: boolean;
  /**
   * O Pix à vista soma com o desconto do dia da semana e da promoção (15% + 10% = 25% da tabela) em vez de entrar depois
   * (migration 177, opção de cada buffet; decisão de Felipe em 22/12/2026). Ausente = desligado, a conta de sempre.
   */
  pixAvistaSomaDia?: true;
  /** Desconto do cartão; existia só durante promoção da fase 1 (153). Hoje nunca é preenchido: o cartão não tem desconto. */
  cartaoPercentual?: number;
  /** Promoção da fase 1 que definia os percentuais; hoje nunca é preenchida (ver o cabeçalho). */
  promocao?: PromocaoAplicada | null;
};

export const REGRAS_LEGADAS: RegrasPagamento = Object.freeze({
  pixAvistaPercentual: 10, pixParceladoPercentual: 3, cartaoRotulo: "Cielo", descontoDiaUtil: true,
});
export const REGRAS_NEUTRAS: RegrasPagamento = Object.freeze({
  pixAvistaPercentual: 0, pixParceladoPercentual: 0, cartaoRotulo: "Cartão de crédito", descontoDiaUtil: false,
});

/**
 * O que se mostra ao cliente antes da 077: o servidor aplica o legado (PIX 10%/3%) a toda condição, mas sem o selo de
 * -15% de dia útil nem o rótulo “Cielo”, que são da Kidmais. Usado pela página pública e pelo Wall-e.
 */
export const REGRAS_PUBLICAS_ANTES_DA_077: RegrasPagamento = Object.freeze({ ...REGRAS_LEGADAS, cartaoRotulo: "Cartão de crédito", descontoDiaUtil: false });

export function percentualDaForma(regras: RegrasPagamento, forma: FormaComercial): number {
  return forma === "PIX_AVISTA" ? regras.pixAvistaPercentual : forma === "PIX_PARCELADO" ? regras.pixParceladoPercentual : (regras.cartaoPercentual ?? 0);
}

/** A opção do buffet (177) para esta forma, seja qual for o percentual: é o que a tela informa e a criação confere. */
export function opcaoSomaDia(regras: RegrasPagamento, forma: FormaComercial): boolean {
  return forma === "PIX_AVISTA" && regras.pixAvistaSomaDia === true;
}

/** O desconto desta forma soma com o do dia? Só o Pix à vista, com a opção ligada e desconto maior que zero. */
export function formaSomaDia(regras: RegrasPagamento, forma: FormaComercial): boolean {
  return opcaoSomaDia(regras, forma) && regras.pixAvistaPercentual > 0;
}

/** O que identifica a promoção vigente nas regras (null fora dela). A promoção substitui as três formas. */
export function promocaoDaCondicao(regras: RegrasPagamento): PromocaoNaCondicao | null {
  return regras.promocao ? { id: regras.promocao.id, nome: regras.promocao.nome } : null;
}

/** Campos a gravar na condição: o percentual da forma e, se veio de promoção, o id e o nome dela. */
function campoDaCondicao(regras: RegrasPagamento, forma: FormaComercial): { descontoPercentual: number; promocao?: PromocaoNaCondicao; somaDescontoDia?: true } {
  const descontoPercentual = percentualDaForma(regras, forma);
  const promocao = promocaoDaCondicao(regras);
  return { descontoPercentual, ...(promocao ? { promocao } : {}), ...(formaSomaDia(regras, forma) ? { somaDescontoDia: true as const } : {}) };
}

export async function regrasPagamentoInstaladas(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.empresa_regras_pagamento') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

/** Regras da empresa; null = 077 ausente (o chamador mantém o comportamento legado sem gravar nada). */
export async function lerRegrasPagamento(tx: DbExecutor, empresaId: string | null): Promise<RegrasPagamento | null> {
  if (!await regrasPagamentoInstaladas(tx)) return null;
  if (!empresaId) return REGRAS_NEUTRAS;
  return regrasNormais(tx, empresaId);
}

/** Lê a coluna da 177 sem depender dela: antes da migration, a chave não existe na linha e vale desligado. */
export const SQL_SOMA_DIA = "COALESCE((to_jsonb(r) ->> 'pix_avista_soma_dia')::boolean, false)";

/** Regras gravadas da empresa (077); neutras sem linha. Supõe a 077 instalada. */
export async function regrasNormais(tx: DbExecutor, empresaId: string): Promise<RegrasPagamento> {
  const linha = (await tx.query<{ pix_avista_percentual: number; pix_parcelado_percentual: number; cartao_rotulo: string; desconto_dia_util: boolean; soma_dia?: boolean | null }>(
    `SELECT pix_avista_percentual, pix_parcelado_percentual, cartao_rotulo, desconto_dia_util, ${SQL_SOMA_DIA} AS soma_dia
       FROM public.empresa_regras_pagamento r WHERE empresa_id = $1::uuid`, [empresaId])).rows[0];
  if (!linha) return REGRAS_NEUTRAS;
  return {
    pixAvistaPercentual: Number(linha.pix_avista_percentual), pixParceladoPercentual: Number(linha.pix_parcelado_percentual),
    cartaoRotulo: linha.cartao_rotulo, descontoDiaUtil: linha.desconto_dia_util,
    ...(linha.soma_dia === true ? { pixAvistaSomaDia: true as const } : {}),
  };
}

/**
 * Revisão de uma condição já gravada (edição administrativa, revisão operacional). Mesma forma → mantém o percentual
 * gravado; condição antiga sem o campo continua sem ele (legado). Só forma nova consulta a regra vigente: mudar a tela de
 * Descontos nunca reaplica percentual a fechamento existente (Astra r1, P1, 16/11/2026).
 *
 * Fechamento anterior à condição (migration 012: `condicao_pagamento` nula) com a mesma `formaPagamentoPretendida`:
 * o contrato dele usa a base integral (sem condição não há desconto), então a revisão grava 0% explícito para manter o
 * valor; nem a regra vigente nem o legado 10/3 entram (Astra r2, P1, 16/11/2026).
 */
export async function regraNaRevisao(tx: DbExecutor, empresaId: string | null, forma: FormaComercial,
  anterior: { forma?: string | null; descontoPercentual?: number | null; promocao?: PromocaoNaCondicao | null; somaDescontoDia?: true } | null | undefined,
  formaRegistrada?: string | null): Promise<{ descontoPercentual?: number; promocao?: PromocaoNaCondicao; somaDescontoDia?: true }> {
  // Mesma forma: o percentual gravado e a promoção que o originou ficam, mesmo depois que ela termina (decisão de 07/12/2026).
  if (anterior && anterior.forma === forma)
    return typeof anterior.descontoPercentual === "number"
      ? { descontoPercentual: anterior.descontoPercentual, ...(anterior.promocao ? { promocao: anterior.promocao } : {}),
        ...(anterior.somaDescontoDia ? { somaDescontoDia: true } : {}) }
      : {};
  if (!anterior && formaRegistrada === forma) return { descontoPercentual: 0 };
  return regraNaCondicao(tx, empresaId, forma);
}

/**
 * Criação com a confirmação da tela: `exibido` é o percentual que o cliente viu para a forma escolhida. Se a regra
 * vigente (ou o legado, sem a 077) diverge, lança RegrasPagamentoMudaramError com as regras atuais, sem gravar nada,
 * para a tela mostrar os valores novos e pedir nova confirmação. Sem `exibido`, igual a regraNaCondicao.
 * `somaExibida`: a opção do buffet que a tela tinha (vale também com Pix de 0%, em que a conta não muda; Astra r4, P2); diferente da
 * vigente recusa, venha ou não o percentual.
 * Percentual sem `somaExibida` = página aberta antes da 177, que mostrou a conta sem a soma: com a soma ligada, só passa se o
 * valor não ficar acima do mostrado (o teto da soma pode encarecer quando o desconto do pacote já é muito alto; Astra r2, P1).
 * `conta.exibidoCentavos`: o valor final que a tela mostrou; recalculado com as partes de agora, qualquer diferença recusa. Cobre a
 * composição que muda e mantém o total de tabela (pacote e desconto do dia trocam entre si; Astra r3, P1).
 */
export async function regraConferidaNaCriacao(tx: DbExecutor, empresaId: string | null, forma: FormaComercial, exibido?: number, somaExibida?: boolean,
  conta?: { base: number; partes: PartesDaTabela; exibidoCentavos?: number }) {
  const regras = await lerRegrasPagamento(tx, empresaId);
  const vigentes = regras ?? REGRAS_LEGADAS;
  const vigente = percentualDaForma(vigentes, forma);
  const soma = formaSomaDia(vigentes, forma);
  if ((typeof exibido === "number" && vigente !== exibido) || (somaExibida !== undefined && somaExibida !== opcaoSomaDia(vigentes, forma))) {
    throw new RegrasPagamentoMudaramError(exibido ?? vigente, vigente, vigentes);
  }
  const final = (partes: PartesDaTabela | null) => conta && calcularCondicaoComercial(conta.base, forma, vigente, partes).valorFinalContrato;
  if (conta?.exibidoCentavos !== undefined && Math.round(final(soma ? conta.partes : null)! * 100) !== conta.exibidoCentavos) {
    throw new RegrasPagamentoMudaramError(vigente, vigente, vigentes);
  }
  if (typeof exibido === "number" && somaExibida === undefined && soma) {
    const [mostrado, novo] = [final(null), final(conta?.partes ?? null)];
    if (mostrado === undefined || novo === undefined || novo > mostrado) throw new RegrasPagamentoMudaramError(exibido, vigente, vigentes, true);
  }
  return regras ? campoDaCondicao(regras, forma) : {};
}

export class RegrasPagamentoMudaramError extends Error {
  readonly exibido: number;
  readonly vigente: number;
  readonly regras: RegrasPagamento;
  constructor(exibido: number, vigente: number, regras: RegrasPagamento, paginaAntiga = false) {
    super(paginaAntiga ? "A conta do desconto desta forma de pagamento mudou. Atualize a página e confira o novo valor antes de enviar."
      : exibido === vigente
      ? "A conta do desconto desta forma de pagamento mudou. Confira o novo valor e envie de novo."
      : `O desconto desta forma de pagamento mudou de ${exibido}% para ${vigente}%. Confira o novo valor e envie de novo.`);
    this.name = "RegrasPagamentoMudaramError";
    this.exibido = exibido;
    this.vigente = vigente;
    this.regras = regras;
  }
}

/** Campo a acrescentar na condição nova: `{ descontoPercentual }` com a 077; `{}` sem ela (legado inalterado). */
export async function regraNaCondicao(tx: DbExecutor, empresaId: string | null, forma: FormaComercial) {
  const regras = await lerRegrasPagamento(tx, empresaId);
  if (!regras) return {};
  return campoDaCondicao(regras, forma);
}
