import type { DbExecutor } from "../db/contracts";
import { chaveDoFato, type FatoPix } from "../pagamentos/pix/parcela/bloqueio.ts";
import { chaveDaMensagem, type Pausas, type TipoLembrete } from "./regras.ts";

/** A 188 (pausas e liberações) está instalada? Sem ela a lista é a da fatia 1a, sem os botões. */
export async function lembretesComPausas(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>(
    "SELECT to_regclass('public.lembrete_pausas') IS NOT NULL AND to_regclass('public.lembrete_liberacoes') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

/** O que a equipe decidiu e ainda vale. `liberados`: fatos do Pix (chaveDoFato: origem e id) já liberados. Só leitura. */
export async function lerDecisoes(tx: DbExecutor, empresaId: string, instalada: boolean): Promise<Pausas & { liberados: ReadonlySet<string> }> {
  if (!instalada) return { familias: new Map(), mensagens: new Map(), liberados: new Set() };
  const pausas = (await tx.query<{ id: string; cliente_id: string; tipo: TipoLembrete | null; alvo: string | null; referencia: string | null }>(
    `SELECT id::text, cliente_id::text, tipo, coalesce(parcela_id, festa_id)::text AS alvo, to_char(referencia, 'YYYY-MM-DD') AS referencia
       FROM lembrete_pausas WHERE empresa_id = $1::uuid AND desfeita_em IS NULL`, [empresaId])).rows;
  const liberados = (await tx.query<{ origem: FatoPix["origem"]; id: string }>(
    "SELECT CASE WHEN conferencia_id IS NOT NULL THEN 'CONFERENCIA' ELSE 'COBRANCA' END AS origem, coalesce(conferencia_id, cobranca_id)::text AS id FROM lembrete_liberacoes WHERE empresa_id = $1::uuid", [empresaId])).rows;
  return {
    familias: new Map(pausas.filter((p) => p.tipo === null).map((p) => [p.cliente_id, p.id])),
    mensagens: new Map(pausas.filter((p) => p.tipo !== null).map((p) => [chaveDaMensagem(p.tipo!, p.alvo!, p.referencia!), p.id])),
    liberados: new Set(liberados.map(chaveDoFato)),
  };
}
