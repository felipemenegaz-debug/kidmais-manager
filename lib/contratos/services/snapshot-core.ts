import { createHash } from "node:crypto";
import { calcularDaCondicao, type CondicaoPagamento, type PartesDaTabela } from "../../comercial/condicao-pagamento.ts";

function canonicalizar(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizar);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, canonicalizar(item)] as const);
    return Object.fromEntries(entries);
  }
  return value;
}

/**
 * SHA-256 do conteúdo canônico do snapshot.
 * A ordenação de chaves evita gerar nova versão apenas por diferença de
 * ordem de propriedades no objeto JavaScript.
 */
export function hashSnapshotContrato(snapshot: unknown) {
  const json = JSON.stringify(canonicalizar(snapshot));
  return createHash("sha256").update(json, "utf8").digest("hex");
}

/** Valor negociado sem aprovação nunca pode virar valor contratual. */
export function valorFinalContrato(input: {
  valorAprovado: number | null;
  valorTabela: number;
  condicaoPagamento?: CondicaoPagamento | null;
} & Partial<PartesDaTabela>) {
  const base = input.valorAprovado ?? input.valorTabela;
  // NULL identifica registros anteriores à nova regra; não reinterpretar legado.
  return input.condicaoPagamento
    ? calcularDaCondicao(input.condicaoPagamento, base, partesDaTabela(input, input.condicaoPagamento)).valorFinalContrato
    : base;
}

/** As partes da conta de tabela; faltar uma numa condição que soma é erro de leitura, nunca um preço diferente em silêncio. */
export function partesDaTabela(input: Partial<PartesDaTabela>, condicao: Pick<CondicaoPagamento, "somaDescontoDia">): PartesDaTabela | null {
  if (!condicao.somaDescontoDia) return null;
  const { valorPacoteBase, valorDescontoPacote, valorAdicionais } = input;
  if (valorPacoteBase === undefined || valorDescontoPacote === undefined || valorAdicionais === undefined) {
    throw new Error("Condição com desconto somado exige a conta de tabela do fechamento.");
  }
  return { valorPacoteBase, valorDescontoPacote, valorAdicionais };
}
