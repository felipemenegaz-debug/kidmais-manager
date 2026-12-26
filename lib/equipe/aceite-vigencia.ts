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

/** Só o fato (r5, Fable): "convide de novo" fica na Situação e no "O que fazer agora", conforme o plano. */
export const MOTIVO_TERMOS_MUDARAM = 'Os termos da vaga mudaram depois do aceite.';
export const MOTIVO_PRESTADOR_INATIVADO = 'O profissional foi inativado.';

export async function aceitesInstalados(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.festa_vaga_aceites') IS NOT NULL AND to_regclass('public.festa_equipe_convite_eventos') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

export type AceiteDoTitular = {
  aceite_id: string; oferta_id: string; oferta_vaga_id: string; reserva_id: string; festa_id: string; prestador_id: string; termos_hash: string;
  valor_centavos: number | null; compensacao_centavos: number | null;
};

/** Aceite que originou a designação dada (null: titular direto, ou 168 ausente). */
export async function aceiteDaDesignacao(tx: DbExecutor, empresaId: string, designacaoId: string): Promise<AceiteDoTitular | null> {
  if (!(await aceitesInstalados(tx))) return null;
  return (await tx.query<AceiteDoTitular>(`SELECT a.id AS aceite_id,a.oferta_id,o.vaga_id AS oferta_vaga_id,o.reserva_id,a.festa_id,a.prestador_id,a.termos_hash,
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
 * Chamar com a vaga, o profissional e a designação já travados, depois de gravar os termos novos da vaga. O evento fica na vaga
 * da oferta (a reserva e a oferta são dela, FKs compostas); o aceite de chamada pode ocupar outra vaga igual (175), gravada em
 * dados.vagaDaDesignacao.
 */
export async function encerrarAceite(tx: DbExecutor, e: { empresaId: string; vagaId: string; designacaoId: string; aceite: AceiteDoTitular; usuarioId: string; origem: string }) {
  // Um só relógio e uma só instrução (r5, P3 do Astra): fim da vigência, motivo e evento com o mesmo instante; sem designação
  // vigente, nada é gravado (nem o evento).
  await tx.query(`WITH agora AS (SELECT clock_timestamp() AS t), fim AS (
      UPDATE festa_designacoes d SET fim_vigencia=agora.t,motivo_fim=$3,encerrada_por=$4 FROM agora
        WHERE d.id=$1 AND d.empresa_id=$2 AND d.fim_vigencia IS NULL RETURNING d.fim_vigencia,d.motivo_fim)
    INSERT INTO festa_equipe_convite_eventos(empresa_id,festa_id,vaga_id,reserva_id,oferta_id,prestador_id,tipo,origem,usuario_id,dados,criado_em)
      SELECT $2,$5,$6,$7,$8,$9,'ACEITE_ENCERRADO','PAINEL',$4,jsonb_build_object('motivo',fim.motivo_fim)||$10::jsonb,fim.fim_vigencia FROM fim`,
  [e.designacaoId, e.empresaId, MOTIVO_TERMOS_MUDARAM, e.usuarioId, e.aceite.festa_id, e.aceite.oferta_vaga_id, e.aceite.reserva_id, e.aceite.oferta_id, e.aceite.prestador_id,
    JSON.stringify({ designacaoId: e.designacaoId, aceiteId: e.aceite.aceite_id, provocadoPor: e.origem, vagaDaDesignacao: e.vagaId })]);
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
 * Devolve quantas ofertas mudaram. Sem `usuarioId`, quem encerra é a própria pessoa, pela conta do aplicativo (exclusão da conta): só
 * os convites sem resposta (ABERTA; quem está na espera já respondeu e continua nela), com a origem SESSAO_APP (181) e o motivo dado.
 * Com `sistema`, quem encerra é a limpeza por prazo (limpeza-prazo.ts): todos os convites, sem autor, com a origem SISTEMA (168).
 */
export async function revogarOfertasDoPrestador(tx: DbExecutor, e: { empresaId: string; prestadorId: string; usuarioId: string } | { empresaId: string; prestadorId: string; usuarioId: null; motivo: string; sistema?: true }) {
  if (!(await aceitesInstalados(tx))) return 0;
  const peloApp = e.usuarioId === null && !e.sistema;
  const estados = peloApp ? ['ABERTA'] : ['ABERTA', 'ESPERA'];
  const vagas = (await tx.query<{ vaga_id: string }>(`SELECT DISTINCT vaga_id FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND estado=ANY($3::text[])`,
    [e.empresaId, e.prestadorId, estados])).rows.map(r => r.vaga_id);
  if (!vagas.length) return 0;
  await tx.query('SELECT id FROM festa_vagas WHERE empresa_id=$1::uuid AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE', [e.empresaId, vagas]);
  // Um só relógio (r5, P3 do Astra): estado, encerramento, motivo e evento com o mesmo instante; o motivo do evento é o gravado.
  const linhas = (await tx.query<{ id: string; festa_id: string; vaga_id: string; reserva_id: string; estado: string; motivo_fim: string; em: string }>(
    `WITH agora AS (SELECT clock_timestamp() AS t)
     UPDATE festa_vaga_ofertas x SET estado=CASE WHEN agora.t>=x.prazo THEN 'VENCIDA' ELSE 'REVOGADA' END,
        encerrada_em=agora.t,motivo_fim=CASE WHEN agora.t>=x.prazo THEN 'Prazo encerrado' ELSE $4 END
      FROM agora WHERE x.empresa_id=$1::uuid AND x.prestador_id=$2::uuid AND x.vaga_id=ANY($3::uuid[]) AND x.estado=ANY($5::text[])
      RETURNING x.id,x.festa_id,x.vaga_id,x.reserva_id,x.estado,x.motivo_fim,x.encerrada_em::text AS em`, [e.empresaId, e.prestadorId, vagas, e.usuarioId === null ? e.motivo : MOTIVO_PRESTADOR_INATIVADO, estados])).rows;
  for (const o of linhas) {
    await tx.query(`INSERT INTO festa_equipe_convite_eventos(empresa_id,festa_id,vaga_id,reserva_id,oferta_id,prestador_id,tipo,origem,usuario_id,dados,criado_em)
      VALUES($1,$2,$3,$4,$5,$6,$7,$11,$8,$9::jsonb,$10::timestamptz)`,
    [e.empresaId, o.festa_id, o.vaga_id, o.reserva_id, o.id, e.prestadorId, o.estado === 'VENCIDA' ? 'OFERTA_VENCIDA' : 'OFERTA_REVOGADA', e.usuarioId,
      JSON.stringify({ motivo: o.motivo_fim }), o.em, peloApp ? 'SESSAO_APP' : e.usuarioId === null ? 'SISTEMA' : 'PAINEL']);
  }
  return linhas.length;
}
