import type { DbExecutor } from "../db/contracts";
import { chaveDaMensagem, type Pausas, type TipoLembrete } from "./regras.ts";

/** A 188 (pausas e liberações) está instalada? Sem ela a lista é a da fatia 1a, sem os botões. */
export async function lembretesComPausas(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>(
    "SELECT to_regclass('public.lembrete_pausas') IS NOT NULL AND to_regclass('public.lembrete_liberacoes') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

/** O que a equipe decidiu e ainda vale. `liberados`: ids dos fatos do Pix (conferência ou cobrança) já liberados. Só leitura. */
export async function lerDecisoes(tx: DbExecutor, empresaId: string, instalada: boolean): Promise<Pausas & { liberados: ReadonlySet<string> }> {
  if (!instalada) return { familias: new Set(), mensagens: new Set(), liberados: new Set() };
  const pausas = (await tx.query<{ cliente_id: string; tipo: TipoLembrete | null; alvo: string | null; referencia: string | null }>(
    `SELECT cliente_id::text, tipo, coalesce(parcela_id, festa_id)::text AS alvo, to_char(referencia, 'YYYY-MM-DD') AS referencia
       FROM lembrete_pausas WHERE empresa_id = $1::uuid AND desfeita_em IS NULL`, [empresaId])).rows;
  const liberados = (await tx.query<{ id: string }>(
    "SELECT coalesce(conferencia_id, cobranca_id)::text AS id FROM lembrete_liberacoes WHERE empresa_id = $1::uuid", [empresaId])).rows;
  return {
    familias: new Set(pausas.filter((p) => p.tipo === null).map((p) => p.cliente_id)),
    mensagens: new Set(pausas.filter((p) => p.tipo !== null).map((p) => chaveDaMensagem(p.tipo!, p.alvo!, p.referencia!))),
    liberados: new Set(liberados.map((l) => l.id)),
  };
}
