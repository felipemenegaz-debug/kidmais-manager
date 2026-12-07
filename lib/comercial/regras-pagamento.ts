import type { DbExecutor } from "../db/contracts.ts";
import type { FormaComercial } from "./condicao-pagamento.ts";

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
 * Promoção (migration 153, `empresa_promocoes_pagamento`): no dia de hoje em America/Sao_Paulo (data do BANCO, nunca do
 * cliente), a promoção ativa da empresa SUBSTITUI os três percentuais (Pix à vista, Pix parcelado e cartão); não soma.
 * É aplicada só aqui, em `lerRegrasPagamento`, e todo leitor herda. Sem a 153 ou sem promoção vigente, nada muda: o
 * objeto devolvido é o mesmo de antes, sem `cartaoPercentual` nem `promocao`. A condição criada na promoção grava o
 * percentual e `promocao {id, nome}`; depois que ela termina, revisão e contrato continuam com o gravado.
 */
export type PromocaoAplicada = { id: string; nome: string; inicio: string; fim: string };
export type PromocaoPagamento = PromocaoAplicada & { pixAvistaPercentual: number; pixParceladoPercentual: number; cartaoPercentual: number };
/** O que fica na condição de pagamento: só o que identifica a promoção (o percentual já vai em `descontoPercentual`). */
export type PromocaoNaCondicao = { id: string; nome: string };

export type RegrasPagamento = {
  pixAvistaPercentual: number;
  pixParceladoPercentual: number;
  /** Rótulo exibido para o cartão (ex.: “Cielo”). */
  cartaoRotulo: string;
  /** Selo automático de -15% de segunda a quinta no calendário público (regra da tela da Kidmais). */
  descontoDiaUtil: boolean;
  /** Desconto do cartão; só existe durante promoção (fora dela, o cartão não tem desconto). */
  cartaoPercentual?: number;
  /** Promoção vigente que definiu os percentuais acima; ausente/null = regras normais da empresa. */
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

/** Única regra da promoção: os percentuais dela SUBSTITUEM os três da empresa (inclusive para baixo); rótulo e selo ficam. */
export function aplicarPromocao(base: RegrasPagamento, promocao: PromocaoPagamento | null | undefined): RegrasPagamento {
  if (!promocao) return base;
  return {
    ...base,
    pixAvistaPercentual: promocao.pixAvistaPercentual, pixParceladoPercentual: promocao.pixParceladoPercentual,
    cartaoPercentual: promocao.cartaoPercentual,
    promocao: { id: promocao.id, nome: promocao.nome, inicio: promocao.inicio, fim: promocao.fim },
  };
}

/** O que identifica a promoção vigente nas regras (null fora dela). A promoção substitui as três formas. */
export function promocaoDaCondicao(regras: RegrasPagamento): PromocaoNaCondicao | null {
  return regras.promocao ? { id: regras.promocao.id, nome: regras.promocao.nome } : null;
}

/** Campos a gravar na condição: o percentual da forma e, se veio de promoção, o id e o nome dela. */
function campoDaCondicao(regras: RegrasPagamento, forma: FormaComercial): { descontoPercentual: number; promocao?: PromocaoNaCondicao } {
  const descontoPercentual = percentualDaForma(regras, forma);
  const promocao = promocaoDaCondicao(regras);
  return promocao ? { descontoPercentual, promocao } : { descontoPercentual };
}

/**
 * Promoção ativa da empresa HOJE em America/Sao_Paulo (`now()` do banco: a mesma data em toda a transação). null sem a 153
 * ou sem promoção. O gatilho da 153 impede duas ativas no mesmo dia; o ORDER BY só torna a leitura determinística.
 */
export async function promocaoVigente(tx: DbExecutor, empresaId: string): Promise<PromocaoPagamento | null> {
  const instalada = (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.empresa_promocoes_pagamento') IS NOT NULL AS ok")).rows[0]?.ok === true;
  if (!instalada) return null;
  const l = (await tx.query<{ id: string; nome: string; inicio: string; fim: string; pix_avista_percentual: number; pix_parcelado_percentual: number; cartao_percentual: number }>(
    `SELECT id::text AS id, nome, inicio::text AS inicio, fim::text AS fim, pix_avista_percentual, pix_parcelado_percentual, cartao_percentual
       FROM public.empresa_promocoes_pagamento
      WHERE empresa_id = $1::uuid AND ativa AND (now() AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN inicio AND fim
      ORDER BY inicio, id LIMIT 1`, [empresaId])).rows[0];
  if (!l) return null;
  return {
    id: l.id, nome: l.nome, inicio: l.inicio, fim: l.fim, pixAvistaPercentual: Number(l.pix_avista_percentual),
    pixParceladoPercentual: Number(l.pix_parcelado_percentual), cartaoPercentual: Number(l.cartao_percentual),
  };
}

export async function regrasPagamentoInstaladas(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.empresa_regras_pagamento') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

/**
 * Regras da empresa já com a promoção vigente; null = 077 ausente (o chamador mantém o comportamento legado sem gravar
 * nada, e a promoção não se aplica). Empresa sem linha na 077 e com promoção: a promoção vale sobre as neutras.
 */
export async function lerRegrasPagamento(tx: DbExecutor, empresaId: string | null): Promise<RegrasPagamento | null> {
  if (!await regrasPagamentoInstaladas(tx)) return null;
  if (!empresaId) return REGRAS_NEUTRAS;
  return aplicarPromocao(await regrasNormais(tx, empresaId), await promocaoVigente(tx, empresaId));
}

/** Regras gravadas da empresa (077), sem promoção; neutras sem linha. Supõe a 077 instalada. */
export async function regrasNormais(tx: DbExecutor, empresaId: string): Promise<RegrasPagamento> {
  const linha = (await tx.query<{ pix_avista_percentual: number; pix_parcelado_percentual: number; cartao_rotulo: string; desconto_dia_util: boolean }>(
    `SELECT pix_avista_percentual, pix_parcelado_percentual, cartao_rotulo, desconto_dia_util
       FROM public.empresa_regras_pagamento WHERE empresa_id = $1::uuid`, [empresaId])).rows[0];
  if (!linha) return REGRAS_NEUTRAS;
  return {
    pixAvistaPercentual: Number(linha.pix_avista_percentual), pixParceladoPercentual: Number(linha.pix_parcelado_percentual),
    cartaoRotulo: linha.cartao_rotulo, descontoDiaUtil: linha.desconto_dia_util,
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
  anterior: { forma?: string | null; descontoPercentual?: number | null; promocao?: PromocaoNaCondicao | null } | null | undefined,
  formaRegistrada?: string | null): Promise<{ descontoPercentual?: number; promocao?: PromocaoNaCondicao }> {
  // Mesma forma: o percentual gravado e a promoção que o originou ficam, mesmo depois que ela termina (decisão de 07/12/2026).
  if (anterior && anterior.forma === forma)
    return typeof anterior.descontoPercentual === "number"
      ? { descontoPercentual: anterior.descontoPercentual, ...(anterior.promocao ? { promocao: anterior.promocao } : {}) }
      : {};
  if (!anterior && formaRegistrada === forma) return { descontoPercentual: 0 };
  return regraNaCondicao(tx, empresaId, forma);
}

/**
 * Criação com a confirmação da tela: `exibido` é o percentual que o cliente viu para a forma escolhida. Se a regra
 * vigente (ou o legado, sem a 077) diverge, lança RegrasPagamentoMudaramError com as regras atuais, sem gravar nada,
 * para a tela mostrar os valores novos e pedir nova confirmação. Sem `exibido`, igual a regraNaCondicao.
 */
export async function regraConferidaNaCriacao(tx: DbExecutor, empresaId: string | null, forma: FormaComercial, exibido?: number) {
  const regras = await lerRegrasPagamento(tx, empresaId);
  if (typeof exibido === "number") {
    const vigentes = regras ?? REGRAS_LEGADAS;
    const vigente = percentualDaForma(vigentes, forma);
    if (vigente !== exibido) throw new RegrasPagamentoMudaramError(exibido, vigente, vigentes);
  }
  return regras ? campoDaCondicao(regras, forma) : {};
}

export class RegrasPagamentoMudaramError extends Error {
  readonly exibido: number;
  readonly vigente: number;
  readonly regras: RegrasPagamento;
  constructor(exibido: number, vigente: number, regras: RegrasPagamento) {
    super(`O desconto desta forma de pagamento mudou de ${exibido}% para ${vigente}%. Confira o novo valor e envie de novo.`);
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
