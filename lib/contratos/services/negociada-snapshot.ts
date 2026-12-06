import type { DbExecutor } from "../../db/contracts";

/**
 * Dados negociados que entram no snapshot da versão do contrato (151, R2-12). Só o fechamento com
 * base_preco='NEGOCIADA' ganha o bloco: o snapshot dos fechamentos de tabela continua IGUAL ao de hoje (mesmo hash, nenhum
 * "Dados de origem mudaram" nas versões abertas). Valores em reais, como o resto de `comercial`.
 */
export type ComercialNegociado = {
  modo: "POR_CONVIDADO" | "VALOR_FECHADO";
  /** POR_CONVIDADO: valor por convidado faturado; VALOR_FECHADO: valor fechado do pacote. */
  valor: number;
  convidadosReais: number;
  convidadosFaturados: number;
  descontoPercentual: number;
  valorContrato: number;
};

/**
 * Lê o fechamento negociado pela versão da proposta gravada NO fechamento (imutável desde o INSERT). `to_jsonb` mantém a
 * leitura num banco sem a 151 (sem a coluna = tabela, null).
 */
export async function lerComercialNegociado(tx: DbExecutor, fechamentoId: string): Promise<ComercialNegociado | null> {
  const f = (await tx.query<{ base: string | null; versao: string | null }>(
    `SELECT to_jsonb(f)->>'base_preco' AS base, to_jsonb(f)->>'proposta_versao_id' AS versao FROM fechamentos f WHERE f.id = $1::uuid`,
    [fechamentoId])).rows[0];
  if (f?.base !== "NEGOCIADA" || !f.versao) return null;
  const v = (await tx.query<{ conteudo: {
    cobranca: { modo: "POR_CONVIDADO" | "VALOR_FECHADO"; centavos: number };
    convidados: { reais: number; faturados: number };
    composicao: { descontoPercentual: number; valorContratoCentavos: number };
  } }>(`SELECT conteudo FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [f.versao])).rows[0];
  if (!v) return null;
  const c = v.conteudo;
  return {
    modo: c.cobranca.modo,
    valor: c.cobranca.centavos / 100,
    convidadosReais: c.convidados.reais,
    convidadosFaturados: c.convidados.faturados,
    descontoPercentual: c.composicao.descontoPercentual,
    valorContrato: c.composicao.valorContratoCentavos / 100,
  };
}

type ComOrigem = { origem?: { tipo?: unknown } | null; fechamento?: { origem?: unknown } | null; comercial?: { basePreco?: unknown } | null };

/**
 * Base de preço de um snapshot já gravado (R3-7). Com o campo, ele vale. Sem o campo, PRIMEIRO a importação histórica
 * (o rótulo do documento importado fica como está: não é "tabela"); só os nativos caem em "TABELA".
 */
export function basePrecoDoSnapshot(snapshot: unknown): "TABELA" | "NEGOCIADA" | "IMPORTADA" {
  const s = (snapshot ?? {}) as ComOrigem;
  if (s.comercial?.basePreco === "NEGOCIADA") return "NEGOCIADA";
  if (s.comercial?.basePreco === "TABELA") return "TABELA";
  if (s.origem?.tipo === "IMPORTACAO_HISTORICA" || s.fechamento?.origem === "IMPORTACAO_HISTORICA") return "IMPORTADA";
  return "TABELA";
}

/** Rótulo do valor de referência nas telas: tabela, negociado ou o do contrato importado. */
export function rotuloValorReferencia(base: "TABELA" | "NEGOCIADA" | "IMPORTADA") {
  return base === "NEGOCIADA" ? "Valor negociado" : base === "IMPORTADA" ? "Valor do contrato importado" : "Valor de tabela";
}
