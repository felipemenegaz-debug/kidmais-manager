import { randomUUID } from "node:crypto";
import type { DbExecutor } from "../../db/contracts.ts";
import { flagLigada } from "../../config/ler.ts";
import { PropostaError } from "./erros.ts";

/**
 * Orçamento com 2 ou 3 opções no mesmo link (186): cada opção é uma VERSÃO da proposta (151), com pacote, preço, adicionais e
 * cardápio próprios; `proposta_fechamento_opcoes` diz quais versões formam o conjunto, a ordem, o nome que a família vê e a
 * recomendada. O conjunto em vigor é o que contém a versão vigente da proposta (não há outro ponteiro).
 *
 * ORCAMENTO_OPCOES_ENABLED (padrão desligada) governa só MONTAR e PUBLICAR opções no painel. Abrir e concluir um conjunto já
 * publicado não depende dela: desligar a chave não quebra link enviado. Sem a 186, a proposta de um pacote segue igual.
 */
export const LETRAS = ["A", "B", "C"] as const;

export function orcamentoOpcoesLigado(env: Record<string, string | undefined> = process.env) {
  return flagLigada("ORCAMENTO_OPCOES_ENABLED", env);
}

export async function opcoesInstaladas(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>(`SELECT to_regclass('public.proposta_fechamento_opcoes') IS NOT NULL AS ok`)).rows[0]?.ok === true;
}

/** Montar ou publicar opções: chave ligada e 186 no banco. */
export async function exigirOpcoes(tx: DbExecutor) {
  if (!orcamentoOpcoesLigado()) throw new PropostaError("OPCOES_DESLIGADAS", "O orçamento com opções ainda não está disponível.", 409);
  if (!(await opcoesInstaladas(tx))) throw new PropostaError("NAO_INSTALADO", "O orçamento com opções ainda não está instalado.", 503);
}

export type LinhaOpcao = { versaoId: string; conjuntoId: string; ordem: number; nome: string; recomendada: boolean };

/** Todas as opções da proposta (de todos os conjuntos, inclusive o rascunho), por conjunto e ordem. Sem a 186: nenhuma. */
export async function opcoesDaProposta(tx: DbExecutor, empresaId: string, propostaId: string): Promise<LinhaOpcao[]> {
  if (!(await opcoesInstaladas(tx))) return [];
  return (await tx.query<{ versao_id: string; conjunto_id: string; ordem: number; nome: string; recomendada: boolean }>(
    `SELECT versao_id::text AS versao_id, conjunto_id::text AS conjunto_id, ordem::int AS ordem, nome, recomendada
       FROM proposta_fechamento_opcoes WHERE empresa_id = $1::uuid AND proposta_id = $2::uuid ORDER BY conjunto_id, ordem`,
    [empresaId, propostaId])).rows.map((l) => ({ versaoId: l.versao_id, conjuntoId: l.conjunto_id, ordem: Number(l.ordem), nome: l.nome, recomendada: l.recomendada }));
}

/** O conjunto que contém a versão, na ordem; null quando a versão é de proposta com um pacote só. */
export function conjuntoDaVersao(opcoes: LinhaOpcao[], versaoId: string | null): LinhaOpcao[] | null {
  const dela = versaoId ? opcoes.find((o) => o.versaoId === versaoId) : undefined;
  return dela ? opcoes.filter((o) => o.conjuntoId === dela.conjuntoId) : null;
}

/**
 * Versão que a CONCLUSÃO gravou no próprio evento: a opção escolhida pela família. A revisão do pedido troca a vigente depois, e os
 * horários são os do início de cada transação, então não servem para ordenar. null = proposta não concluída.
 */
export async function versaoDaConclusao(tx: DbExecutor, empresaId: string, propostaId: string): Promise<string | null> {
  return (await tx.query<{ versao: string | null }>(
    `SELECT dados_depois->>'versaoVigenteId' AS versao FROM auditoria
      WHERE entidade_tipo = 'PROPOSTA_FECHAMENTO' AND entidade_id = $1::uuid AND acao = 'PROPOSTA_FECHAMENTO_CONCLUIDA'
        AND dados_antes->>'empresaId' = $2 ORDER BY criado_em LIMIT 1`, [propostaId, empresaId])).rows[0]?.versao ?? null;
}

/** Tira do conjunto as versões ainda não publicadas (o rascunho é regravado por inteiro). As publicadas são imutáveis. */
export async function soltarOpcoesDoRascunho(tx: DbExecutor, empresaId: string, propostaId: string) {
  if (!(await opcoesInstaladas(tx))) return;
  await tx.query(
    `DELETE FROM proposta_fechamento_opcoes o USING proposta_fechamento_versoes v
      WHERE v.id = o.versao_id AND NOT v.publicada AND o.empresa_id = $1::uuid AND o.proposta_id = $2::uuid`, [empresaId, propostaId]);
}

/** Grava o conjunto sobre versões ainda não publicadas, na ordem recebida. A 186 confere o conjunto inteiro no COMMIT. */
export async function gravarOpcoes(tx: DbExecutor, empresaId: string, propostaId: string, opcoes: Array<{ versaoId: string; nome: string; recomendada: boolean }>) {
  const conjuntoId = randomUUID();
  for (const [i, o] of opcoes.entries()) {
    await tx.query(
      `INSERT INTO proposta_fechamento_opcoes (empresa_id, proposta_id, conjunto_id, versao_id, ordem, nome, recomendada)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7)`, [empresaId, propostaId, conjuntoId, o.versaoId, i + 1, o.nome, o.recomendada]);
  }
  return conjuntoId;
}

/** Erro de serviço (código, mensagem e HTTP), sem depender da classe de cada domínio. Erro do banco não tem httpStatus. */
function erroDeServico(erro: unknown): erro is Error & { code: string; httpStatus: number; details?: unknown } {
  const e = erro as { code?: unknown; httpStatus?: unknown } | null;
  return erro instanceof Error && typeof e?.code === "string" && typeof e?.httpStatus === "number";
}
/** Recusas que valem para o orçamento inteiro: não são de uma opção. */
const DO_CONJUNTO = /^(UNIDADE|VALIDADE)_/;

/**
 * Regra 9 (tudo ou nada, dizendo qual): a recusa de uma opção sai com o mesmo código e HTTP, "Opção B, Completa: …" na
 * mensagem e `detalhes.opcao` (índice), para a tela abrir a aba certa.
 */
export async function naOpcao<T>(indice: number, nome: string, trabalho: () => Promise<T>): Promise<T> {
  try {
    return await trabalho();
  } catch (erro) {
    if (!erroDeServico(erro) || DO_CONJUNTO.test(erro.code)) throw erro;
    const detalhes = erro.details && typeof erro.details === "object" ? erro.details as Record<string, unknown> : {};
    throw new PropostaError(erro.code, `Opção ${LETRAS[indice]}, ${nome}: ${erro.message}`, erro.httpStatus, { ...detalhes, opcao: indice });
  }
}
