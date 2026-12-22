import type { DbExecutor } from '../../db/contracts';
import { PRAZO_QUITACAO_PADRAO_DIAS } from '../services/prazo-quitacao.ts';

/** 176: configuração por empresa. O código roda com e sem ela: a presença é conferida no catálogo a cada uso. */
export async function prazoQuitacaoInstalado(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.empresa_pix_prazo_quitacao') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

export async function linhaPrazoQuitacao(tx: DbExecutor, empresaId: string) {
  return (await tx.query<{ dias: number; versao: number }>(
    'SELECT dias, versao FROM empresa_pix_prazo_quitacao WHERE empresa_id = $1::uuid', [empresaId])).rows[0] ?? null;
}

/** Prazo que um contrato NOVO desta empresa receberia agora. Sem linha = padrão; sem a 176 = null (limite no dia da festa). */
export async function prazoQuitacaoDaEmpresa(tx: DbExecutor, empresaId: string): Promise<number | null> {
  if (!await prazoQuitacaoInstalado(tx)) return null;
  return (await linhaPrazoQuitacao(tx, empresaId))?.dias ?? PRAZO_QUITACAO_PADRAO_DIAS;
}
