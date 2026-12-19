import type { DbExecutor } from '../db/contracts';
import { hashTermos, termosDaVaga, type VagaTermos } from './convites-dominio';

/**
 * Convites da equipe (M02-F2, r4) vistos pela F1 (lib/equipe/service.ts), sem importar o serviço dos convites (evita ciclo:
 * convites.ts importa service.ts). Sem a 168 (to_regclass nulo) tudo aqui é nada: a F1 roda com e sem a migration.
 *
 * - Aceite e termos (P1 do Astra, r3): o aceite guarda os termos aceitos (linha imutável). Se a F1 muda função, tarefas, turno,
 *   unidade ou salão de uma vaga cujo titular veio de aceite, a escala desse titular termina na MESMA transação (fim da
 *   designação, com motivo e evento), a vaga fica descoberta e o painel indica "termos mudaram: convide de novo". O
 *   histórico continua mostrando o aceite com os termos aceitos. Titular escolhido direto (sem aceite) segue a regra da F1.
 * - Inativação (varredura r4): o convite aberto do profissional inativado é revogado na mesma transação (a vaga não fica
 *   presa até o prazo). Designações nunca são tocadas pela inativação (regra da F1).
 *
 * Ordem de travas igual ao aceite público e à escala da F1: vaga → oferta → profissional → designação.
 */

export const MOTIVO_TERMOS_MUDARAM = 'Os termos da vaga mudaram depois do aceite: convide de novo.';
export const MOTIVO_PRESTADOR_INATIVADO = 'O profissional foi inativado.';

async function aceitesInstalados(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.festa_vaga_aceites') IS NOT NULL AND to_regclass('public.festa_equipe_convite_eventos') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

export type AceiteDoTitular = {
  aceite_id: string; oferta_id: string; reserva_id: string; festa_id: string; prestador_id: string; termos_hash: string;
  valor_centavos: number | null; compensacao_centavos: number | null;
};

/** Aceite que originou a designação dada (null: titular direto, ou 168 ausente). */
export async function aceiteDaDesignacao(tx: DbExecutor, empresaId: string, designacaoId: string): Promise<AceiteDoTitular | null> {
  if (!(await aceitesInstalados(tx))) return null;
  return (await tx.query<AceiteDoTitular>(`SELECT a.id AS aceite_id,a.oferta_id,o.reserva_id,a.festa_id,a.prestador_id,a.termos_hash,
      o.valor_centavos::int AS valor_centavos,o.compensacao_centavos::int AS compensacao_centavos
    FROM festa_vaga_aceites a JOIN festa_vaga_ofertas o ON o.empresa_id=a.empresa_id AND o.id=a.oferta_id
    WHERE a.empresa_id=$1::uuid AND a.designacao_id=$2::uuid`, [empresaId, designacaoId])).rows[0] ?? null;
}

/** Os termos novos da vaga (com o valor e a compensação do convite aceito) são outros que os aceitos? */
export function termosDoAceiteMudam(a: AceiteDoTitular, vagaNova: VagaTermos) {
  return hashTermos(termosDaVaga(vagaNova, a.valor_centavos, a.compensacao_centavos)) !== a.termos_hash;
}

/**
 * Encerra a designação vinda do aceite (fim da vigência, motivo e autor) e grava ACEITE_ENCERRADO no histórico dos convites.
 * Chamar com a vaga, o profissional e a designação já travados, depois de gravar os termos novos da vaga.
 */
export async function encerrarAceite(tx: DbExecutor, e: { empresaId: string; vagaId: string; designacaoId: string; aceite: AceiteDoTitular; usuarioId: string; origem: string }) {
  await tx.query('UPDATE festa_designacoes SET fim_vigencia=clock_timestamp(),motivo_fim=$3,encerrada_por=$4 WHERE id=$1 AND empresa_id=$2 AND fim_vigencia IS NULL',
    [e.designacaoId, e.empresaId, MOTIVO_TERMOS_MUDARAM, e.usuarioId]);
  await tx.query(`INSERT INTO festa_equipe_convite_eventos(empresa_id,festa_id,vaga_id,reserva_id,oferta_id,prestador_id,tipo,origem,usuario_id,dados)
    VALUES($1,$2,$3,$4,$5,$6,'ACEITE_ENCERRADO','PAINEL',$7,$8::jsonb)`,
  [e.empresaId, e.aceite.festa_id, e.vagaId, e.aceite.reserva_id, e.aceite.oferta_id, e.aceite.prestador_id, e.usuarioId,
    JSON.stringify({ motivo: MOTIVO_TERMOS_MUDARAM, designacaoId: e.designacaoId, aceiteId: e.aceite.aceite_id, provocadoPor: e.origem })]);
}

/** Versão curta para a F1: encerra se o titular veio de aceite e os termos mudaram. Devolve se encerrou. */
export async function encerrarAceiteSeTermosMudaram(tx: DbExecutor, e: { empresaId: string; vagaId: string; designacaoId: string; vagaNova: VagaTermos; usuarioId: string; origem: string }) {
  const aceite = await aceiteDaDesignacao(tx, e.empresaId, e.designacaoId);
  if (!aceite || !termosDoAceiteMudam(aceite, e.vagaNova)) return false;
  await encerrarAceite(tx, { ...e, aceite });
  return true;
}

/**
 * Inativação do profissional: revoga os convites ABERTA dele (vencido pelo prazo fica VENCIDA), com evento. Trava as vagas
 * (por id, em ordem) ANTES do profissional, na ordem do aceite público. Chamar antes de travar o cadastro do profissional.
 * Devolve as ofertas que mudaram.
 */
export async function revogarOfertasDoPrestador(tx: DbExecutor, e: { empresaId: string; prestadorId: string; usuarioId: string }) {
  if (!(await aceitesInstalados(tx))) return 0;
  const vagas = (await tx.query<{ vaga_id: string }>(`SELECT DISTINCT vaga_id FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND estado='ABERTA'`,
    [e.empresaId, e.prestadorId])).rows.map(r => r.vaga_id);
  if (!vagas.length) return 0;
  await tx.query('SELECT id FROM festa_vagas WHERE empresa_id=$1::uuid AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE', [e.empresaId, vagas]);
  const linhas = (await tx.query<{ id: string; festa_id: string; vaga_id: string; reserva_id: string; estado: string }>(
    `UPDATE festa_vaga_ofertas SET estado=CASE WHEN clock_timestamp()>=prazo THEN 'VENCIDA' ELSE 'REVOGADA' END,
        encerrada_em=clock_timestamp(),motivo_fim=CASE WHEN clock_timestamp()>=prazo THEN 'Prazo encerrado' ELSE $4 END
      WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND vaga_id=ANY($3::uuid[]) AND estado='ABERTA'
      RETURNING id,festa_id,vaga_id,reserva_id,estado`, [e.empresaId, e.prestadorId, vagas, MOTIVO_PRESTADOR_INATIVADO])).rows;
  for (const o of linhas) {
    await tx.query(`INSERT INTO festa_equipe_convite_eventos(empresa_id,festa_id,vaga_id,reserva_id,oferta_id,prestador_id,tipo,origem,usuario_id,dados)
      VALUES($1,$2,$3,$4,$5,$6,$7,'PAINEL',$8,$9::jsonb)`,
    [e.empresaId, o.festa_id, o.vaga_id, o.reserva_id, o.id, e.prestadorId, o.estado === 'VENCIDA' ? 'OFERTA_VENCIDA' : 'OFERTA_REVOGADA', e.usuarioId,
      JSON.stringify({ motivo: o.estado === 'VENCIDA' ? 'Prazo encerrado' : MOTIVO_PRESTADOR_INATIVADO })]);
  }
  return linhas.length;
}
