import type { DbExecutor } from '../../db/contracts.ts';

/**
 * Alcance das tabelas meta_capi_* (147, RLS forçada). Toda transação que lê ou grava declara antes a empresa; só o ciclo
 * da fila declara o alcance global. Valem só até o fim da transação (`set_config(..., true)`).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function escopoDaEmpresaMeta(tx: DbExecutor, empresaId: string) {
  if (!UUID.test(empresaId)) throw new Error('Empresa inválida para o alcance da Meta.');
  await tx.query(`SELECT set_config('kidmais.meta_global', '', true), set_config('kidmais.meta_empresa', $1, true)`, [empresaId.toLowerCase()]);
}

export async function escopoGlobalMeta(tx: DbExecutor) {
  await tx.query(`SELECT set_config('kidmais.meta_empresa', '', true), set_config('kidmais.meta_global', 'on', true)`);
}
