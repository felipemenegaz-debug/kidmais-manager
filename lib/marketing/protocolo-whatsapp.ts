import { createHash, randomBytes } from 'node:crypto';
import type { DbExecutor } from '../db/contracts.ts';
import { numeroCanonico } from '../whatsapp/numero-canonico.ts';
import { acrescentarIdentificadores, capturarIdentificadores, type IdentificadoresClique } from './identificadores-clique.ts';

/**
 * Protocolo do clique no site (162): liga o clique em "Falar no WhatsApp" à mensagem que chega depois.
 *
 * - É opaco: 10 caracteres sorteados (50 bits), sem campanha, identificador de anúncio nem dado pessoal. Só ele vai no
 *   texto do wa.me; o banco guarda apenas o sha256.
 * - Vale 24 h, para a MESMA empresa, ambiente e número de WhatsApp, e uma única vez: consumir é apagar a linha, na
 *   transação que grava a mensagem (se ela for desfeita, o protocolo volta a valer para a reentrega).
 * - Sozinho não atribui nada. Sem protocolo, com ele apagado, vencido ou de outro número: conversa sem origem provada.
 * - Na recepção ele SAI do texto antes de gravar, consumido ou não: nunca aparece no histórico nem chega ao modelo.
 */
export const VALIDADE_HORAS = 24;
/**
 * Teto de protocolos vivos por site: cheio, o mais antigo dá lugar ao novo (recusar deixaria um visitante mal-intencionado
 * apagar a origem de todos por 24 h). Só quando todos estão em uso naquele instante o clique fica sem protocolo. A cota por visitante fica em lib/http/limite-publico.ts.
 */
export const MAX_VIVOS_POR_SITE = 2000;
const ROTULO = 'Protocolo do site';
/** Base 32 de Crockford: sem I, L, O e U (a pessoa pode ler ou digitar). */
const ALFABETO = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const PADRAO = /[^\S\n]*Protocolo do site:[^\S\n]*([0-9A-HJKMNP-TV-Z]{5})-([0-9A-HJKMNP-TV-Z]{5})(?![0-9A-Z])/gi;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Identificadores que provam clique em anúncio do Google. `gad_source` e `fbclid` sozinhos não provam. */
export function cliqueDoGoogle(ids: IdentificadoresClique) {
  return Boolean(ids.gclid || ids.gbraid || ids.wbraid || ids.gad_campaignid);
}

export function sortearToken() {
  return [...randomBytes(10)].map((b) => ALFABETO[b & 31]).join('');
}
export const textoDoProtocolo = (token: string) => `${ROTULO}: ${token.slice(0, 5)}-${token.slice(5)}`;

/**
 * Retira do texto toda ocorrência do protocolo. Só uma distinta é usada: duas ou mais são ambíguas e nenhuma vale.
 * Mensagem que só tinha o protocolo fica com o rótulo, sem o código.
 */
export function retirarProtocolo(texto: string | null): { texto: string | null; token: string | null } {
  if (!texto) return { texto, token: null };
  const tokens = new Set<string>();
  const limpo = texto.replace(PADRAO, (_, a: string, b: string) => { tokens.add((a + b).toUpperCase()); return ''; });
  if (!tokens.size) return { texto, token: null };
  return { texto: limpo.replace(/\n{3,}/g, '\n\n').trim() || ROTULO, token: tokens.size === 1 ? [...tokens][0] : null };
}

/** A 162 pode não estar aplicada. Catálogo a cada uso, sem cache. */
export async function temProtocolos(tx: DbExecutor) {
  return !!(await tx.query<{ ok: boolean }>("SELECT to_regclass('public.marketing_whatsapp_protocolos') IS NOT NULL AS ok")).rows[0]?.ok;
}

/**
 * Por onde o número divulgado no site chega ao atendimento DESTA empresa neste ambiente: conexão CONFIGURADA da Meta ou, na
 * empresa piloto, o número do Gupshup. null: a mensagem nunca chegaria aqui e o protocolo seria inútil.
 */
export async function canalDoNumero(tx: DbExecutor, empresaId: string, ambiente: string, numero: string | null,
  env: Record<string, string | undefined> = process.env): Promise<'META' | 'GUPSHUP' | null> {
  const alvo = numeroCanonico(numero);
  if (!alvo) return null;
  if (env.WHATSAPP_ATENDIMENTO_EMPRESA_ID?.trim().toLowerCase() === empresaId && numeroCanonico(env.GUPSHUP_SOURCE) === alvo) return 'GUPSHUP';
  const r = await tx.query<{ numero: string }>(`SELECT numero_exibicao AS numero FROM whatsapp_conexoes
    WHERE empresa_id=$1::uuid AND ambiente=$2 AND status='CONFIGURADA'`, [empresaId, ambiente === 'production' ? 'PRODUCTION' : 'STAGING']);
  return r.rows.some((c) => numeroCanonico(c.numero) === alvo) ? 'META' : null;
}

export type CliqueNoSite = {
  empresaId: string; siteId: string; estabelecimentoId: string | null; ambiente: string | null; numero: string;
  campanhaId: string | null; identificadores: IdentificadoresClique;
};

/**
 * Apaga um lote de vencidos deste ambiente, sem esperar ninguém. Sem a 162: 0. Chamada em cada clique novo e pela rotina de retenção.
 * `= ANY(ARRAY(...))` e não `IN`: a subconsulta roda uma vez só em qualquer plano (com IN, o banco pode repetir a
 * ordenação inteira por linha e o clique fica preso).
 */
export async function apagarProtocolosVencidos(tx: DbExecutor, ambiente: string, limite: number): Promise<number> {
  if (!await temProtocolos(tx)) return 0;
  return (await tx.query(`DELETE FROM marketing_whatsapp_protocolos WHERE id = ANY(ARRAY(
    SELECT id FROM marketing_whatsapp_protocolos WHERE ambiente=$1 AND expira_em < clock_timestamp() ORDER BY expira_em LIMIT $2 FOR UPDATE SKIP LOCKED)) RETURNING 1`, [ambiente, limite])).rows.length;
}

/**
 * Cria o protocolo de um clique com origem comprovável. Devolve o token (nunca gravado) ou null: o texto sai sem ele.
 * Chamar DENTRO de uma transação: a trava por site, que faz o teto valer com cliques simultâneos, dura até o fim dela.
 */
export async function criarProtocolo(tx: DbExecutor, clique: CliqueNoSite): Promise<string | null> {
  if (clique.ambiente !== 'staging' && clique.ambiente !== 'production') return null;
  if (!clique.campanhaId && !cliqueDoGoogle(clique.identificadores)) return null;
  const numero = numeroCanonico(clique.numero);
  if (!numero || !await temProtocolos(tx)) return null;
  if (!await canalDoNumero(tx, clique.empresaId, clique.ambiente, numero)) return null;
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`mk-protocolo:${clique.empresaId}:${clique.siteId}`]);
  await apagarProtocolosVencidos(tx, clique.ambiente, 100);
  // Teto: abre lugar com os mais antigos LIVRES. O que uma mensagem está consumindo ainda conta (ela pode ser desfeita e ele
  // volta); se não houver livres que bastem, o clique segue sem protocolo.
  const dono = [clique.empresaId, clique.siteId, clique.ambiente];
  const excesso = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM marketing_whatsapp_protocolos WHERE empresa_id=$1::uuid AND site_id=$2::uuid AND ambiente=$3', dono)).rows[0].n - (MAX_VIVOS_POR_SITE - 1);
  if (excesso > 0) {
    const sairam = (await tx.query(`DELETE FROM marketing_whatsapp_protocolos WHERE id = ANY(ARRAY(
      SELECT id FROM marketing_whatsapp_protocolos WHERE empresa_id=$1::uuid AND site_id=$2::uuid AND ambiente=$3 ORDER BY criado_em, id LIMIT $4 FOR UPDATE SKIP LOCKED)) RETURNING 1`,
    [...dono, excesso])).rows.length;
    if (sairam < excesso) return null;
  }
  const token = sortearToken();
  const r = await tx.query<{ id: string }>(`INSERT INTO marketing_whatsapp_protocolos
      (empresa_id, estabelecimento_id, site_id, ambiente, numero_destino, token_hash, campanha_id, identificadores, criado_em, expira_em)
    SELECT $1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7::uuid, $8::jsonb, t.agora, t.agora + make_interval(hours => $9)
      FROM (SELECT clock_timestamp() AS agora) t
    ON CONFLICT (token_hash) DO NOTHING RETURNING id::text`,
  [clique.empresaId, clique.estabelecimentoId, clique.siteId, clique.ambiente, numero, hash(token), clique.campanhaId,
    JSON.stringify(clique.identificadores), VALIDADE_HORAS]);
  return r.rows.length ? token : null;
}

export type ProtocoloConsumido = { campanhaId: string | null; estabelecimentoId: string | null; identificadores: IdentificadoresClique };

/** Consome (apaga) o protocolo na transação da mensagem. Outra empresa, ambiente ou número, ou vencido em `em`: null. */
export async function consumirProtocolo(tx: DbExecutor, alvo: { empresaId: string; ambiente: string; numero: string | null; token: string; em: string }): Promise<ProtocoloConsumido | null> {
  const numero = numeroCanonico(alvo.numero);
  if (!numero || !await temProtocolos(tx)) return null;
  const r = (await tx.query<{ campanha_id: string | null; estabelecimento_id: string | null; identificadores: Record<string, string> }>(
    `DELETE FROM marketing_whatsapp_protocolos WHERE token_hash=$1 AND empresa_id=$2::uuid AND ambiente=$3 AND numero_destino=$4 AND expira_em > $5::timestamptz
     RETURNING campanha_id::text, estabelecimento_id::text, identificadores`, [hash(alvo.token), alvo.empresaId, alvo.ambiente, numero, alvo.em])).rows[0];
  if (!r) return null;
  return { campanhaId: r.campanha_id, estabelecimentoId: r.estabelecimento_id, identificadores: capturarIdentificadores(acrescentarIdentificadores(new URLSearchParams(), r.identificadores ?? {})) };
}
