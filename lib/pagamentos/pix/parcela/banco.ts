/**
 * Base comum do Pix das parcelas pela conta do buffet (166): detecção da migration, escopo por empresa (RLS) e as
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

export const ESTADOS_ABERTOS = ['CRIANDO', 'INCERTA', 'ATIVA'] as const;

export type ContaPix = { empresa_id: string; provedor: string; ambiente: string; conta_id: string };
/**
 * Trava comum da CONTA do provedor (empresa, provedor, ambiente e conta_id: igual entre versões da conexão), até o fim da
 * transação. O clique pega exclusiva; a gravação do aviso pelo webhook, compartilhada: aviso gravado antes do clique é
 * visto por ele; gravado depois, só depois do commit do clique. Ordem: pagamento → conta → conexão → cobrança.
 */
export async function travarContaPix(tx: DbExecutor, conta: ContaPix, exclusiva: boolean) {
  const chave = ['kidmais:pix-conta', conta.empresa_id, conta.provedor, conta.ambiente, conta.conta_id].join(':');
  await tx.query(exclusiva ? 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))' : 'SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))', [chave]);
}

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
 * anterior a hoje em Brasília. QR vencido não é mostrado: a emissão aposenta a cobrança (EXPIRADA, só do nosso lado; a
 * releitura das encerradas ainda acha um pagamento tardio e abre CONFERIR) e reserva uma nova na mesma transação.
 */
export function qrVencido(c: { vencimento: string; expira_em: string | null }, agora: Date) {
  if (c.expira_em) {
    const expira = new Date(c.expira_em);
    if (!Number.isNaN(expira.getTime())) return expira.getTime() <= agora.getTime();
  }
  return c.vencimento < hojeBrasilia(agora);
}
