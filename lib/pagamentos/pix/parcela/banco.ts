/**
 * Base comum da baixa automática do Pix das parcelas (166): detecção da migration, escopo por empresa (RLS) e as
 * dependências injetáveis (fetch do provedor, relógio, transação). Sem a 166 instalada, tudo se comporta como hoje.
 */
import { createHash } from 'node:crypto';
import type { DbExecutor } from '../../../db/contracts';
import { withTransaction } from '../../../db/postgres';

/** Transação do banco para a rota do aviso (app/ não importa lib/db). */
export const transacaoPix = withTransaction;
import type { AmbientePix } from '../provedor/contrato.ts';
import type { FetchPix } from '../provedor/asaas.ts';

export async function pixProvedorInstalado(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.parcela_cobrancas_pix') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

/** Declara a empresa da transação para a RLS das tabelas da 166 (vale até o fim da transação). */
export async function escopoPix(tx: DbExecutor, empresaId: string) {
  await tx.query("SELECT set_config('kidmais.pix_empresa', $1, true)", [empresaId]);
}

export const sha256 = (texto: string) => createHash('sha256').update(texto).digest('hex');

export const ESTADOS_ABERTOS = ['CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO'] as const;

export type DepsPix = {
  env: AmbientePix;
  /** fetch do provedor; ausente = fetch global (ASAAS) ou o simulador do processo (FALSO, só local). */
  fetch?: FetchPix;
  agora: () => Date;
  transacao: <T>(trabalho: (tx: DbExecutor) => Promise<T>) => Promise<T>;
  /** Log sem CPF, credencial nem corpo: só evento e identificadores internos. */
  log?: (evento: string, dados: Record<string, string | number | boolean | null>) => void;
  /** Relógio monotônico (ms) do orçamento de tempo por empresa e por rodada; ausente = performance.now(). */
  relogioMs?: () => number;
  /** Prazo do item da conciliação estourado: as chamadas seguintes ao provedor falham como incertas. */
  esgotado?: () => boolean;
};

export function depsPadrao(extra: Partial<DepsPix> = {}): DepsPix {
  return { env: process.env, agora: () => new Date(), transacao: withTransaction, ...extra };
}

import { hojeBrasilia } from '../../../financeiro/calculos';
export { hojeBrasilia };

/**
 * Expiração da cobrança aberta e ainda pendente no provedor. Com a validade efetiva do QR (expira_em, lida do provedor):
 * só depois dela; uma parcela vencida emitida hoje (vencimento do QR = hoje) segue pagável pelo prazo que o QR tem. Sem
 * expira_em (QR ainda não lido ou provedor sem a data), a regra conservadora é a de antes: vencimento enviado ao provedor
 * anterior a hoje em Brasília. Expirar cedo nunca dá baixa errada nem abre um segundo QR: a parcela só volta ao QR
 * estático depois que o provedor confirma a exclusão.
 */
export function qrVencido(c: { vencimento: string; expira_em: string | null }, agora: Date) {
  if (c.expira_em) {
    const expira = new Date(c.expira_em);
    if (!Number.isNaN(expira.getTime())) return expira.getTime() <= agora.getTime();
  }
  return c.vencimento < hojeBrasilia(agora);
}
