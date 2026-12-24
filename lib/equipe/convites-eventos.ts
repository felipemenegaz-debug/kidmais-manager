import type { DbExecutor } from '../db/contracts';
import { hashTermos, mesmoTurnoExato, termosDaVaga, type TurnoExato, type VagaTermos } from './convites-dominio';

export const MSG_CONFLITOS_DEMAIS = 'O profissional tem mais de 50 escalas no mesmo horário. Resolva essas escalas na equipe antes de convidar.';
export const LIMITE_CONFLITOS = 50;
export const MSG_CHAMADA_INDISPONIVEL = 'Chamar várias pessoas ainda não está disponível.';

/**
 * Peças comuns dos convites da equipe (M02-F2) e da chamada em lote (tela B, 175), sem dependência do painel: presença das
 * migrations no catálogo, evento do histórico e vencimento pela hora do banco. Ficam aqui para convites.ts,
 * convites-publico.ts e convites-chamada.ts usarem sem import circular (convites.ts re-exporta tudo).
 */

export async function convitesInstalados(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>(`SELECT to_regclass('public.festa_vaga_reservas') IS NOT NULL AND to_regclass('public.festa_vaga_ofertas') IS NOT NULL
    AND to_regclass('public.festa_vaga_aceites') IS NOT NULL AND to_regclass('public.festa_equipe_convite_eventos') IS NOT NULL AS ok`)).rows[0]?.ok === true;
}

/**
 * Chamada em lote instalada (175): a coluna chamada_id das ofertas e o gatilho do aceite em outra vaga. Conferida no catálogo a
 * cada uso (o código roda com e sem a migration); só faz sentido com a 168 presente (quem chama confere convitesInstalados antes).
 */
export async function chamadaInstalada(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>(`SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.festa_vaga_ofertas') AND attname='chamada_id' AND NOT attisdropped)
    AND to_regprocedure('public.kidmais175_aceite_da_chamada()') IS NOT NULL AS ok`)).rows[0]?.ok === true;
}

export type EventoConvite = {
  empresaId: string; festaId: string; vagaId: string; reservaId?: string | null; ofertaId?: string | null; prestadorId?: string | null; tipo: string;
  /** SESSAO_APP: resposta pela conta do app (B1b), só com a 181. */
  origem: 'PAINEL' | 'POSSE_DO_LINK' | 'SISTEMA' | 'SESSAO_APP'; usuarioId: string | null; chave?: string | null; payloadHash?: string | null;
  dados: Record<string, unknown>; valores?: Record<string, unknown> | null;
  /** Instante da transição que o evento registra (texto do banco, sem perder os microssegundos); sem ele, a hora da gravação. */
  criadoEm?: string | null;
};

/** Evento do histórico dos convites. `dados` nunca leva valor nem segredo; valores só em `valores` (lidos só pela Gestão). */
export async function eventoConvite(tx: DbExecutor, e: EventoConvite) {
  await tx.query(`INSERT INTO festa_equipe_convite_eventos(empresa_id,festa_id,vaga_id,reserva_id,oferta_id,prestador_id,tipo,origem,usuario_id,chave_idempotencia,payload_hash,dados,valores,criado_em)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,COALESCE($14::timestamptz,clock_timestamp()))`,
  [e.empresaId, e.festaId, e.vagaId, e.reservaId ?? null, e.ofertaId ?? null, e.prestadorId ?? null, e.tipo, e.origem, e.usuarioId, e.chave ?? null,
    e.payloadHash ?? null, JSON.stringify(e.dados), e.valores ? JSON.stringify(e.valores) : null, e.criadoEm ?? null]);
}

/** Oferta ABERTA ou em ESPERA (175) com prazo passado vira VENCIDA (com evento) — chamado com a vaga travada, antes de decidir qualquer coisa. Um só relógio (r5). */
/** `exceto`: oferta que quem chama vence por conta própria (com a chave do comando), fora da varredura genérica (r6). */
export async function vencerSePassou(tx: DbExecutor, empresaId: string, vagaId: string, exceto: string | null = null) {
  const r = (await tx.query<{ id: string; festa_id: string; reserva_id: string; prestador_id: string; em: string }>(
    `WITH agora AS (SELECT clock_timestamp() AS t) UPDATE festa_vaga_ofertas x SET estado='VENCIDA',encerrada_em=agora.t,motivo_fim='Prazo encerrado'
      FROM agora WHERE x.empresa_id=$1::uuid AND x.vaga_id=$2::uuid AND x.estado IN ('ABERTA','ESPERA') AND agora.t>=x.prazo
        AND ($3::uuid IS NULL OR x.id<>$3::uuid)
      RETURNING x.id,x.festa_id,x.reserva_id,x.prestador_id,x.encerrada_em::text AS em`,
    [empresaId, vagaId, exceto])).rows;
  for (const o of r) await eventoConvite(tx, { empresaId, festaId: o.festa_id, vagaId, reservaId: o.reserva_id, ofertaId: o.id, prestadorId: o.prestador_id,
    tipo: 'OFERTA_VENCIDA', origem: 'SISTEMA', usuarioId: null, dados: { motivo: 'Prazo encerrado' }, criadoEm: o.em });
  return r.map(o => o.id);
}

export const MOTIVO_JA_ESCALADA = 'A pessoa foi escalada direto nesta função.';

/**
 * Designação direta (r8, P1 do Astra, decisão de Felipe em 23/12/2026: "Pode"): os convites de chamada ABERTA ou ESPERA da
 * pessoa escalada cujo grupo inclui a vaga da designação são encerrados na mesma transação, com evento (VENCIDA se o prazo já
 * passou, senão REVOGADA com MOTIVO_JA_ESCALADA). Antes só a leitura tirava a pessoa da chamada, e encerrar depois a vaga da
 * designação apagava esse efeito. Grupo = mesmos termos (função, tarefas, turno e unidade) com o valor e a compensação da
 * própria oferta: a vaga da designação já foi conferida aberta e sem remarcação pendente. Só as ofertas da própria pessoa
 * (as das demais ficam como estão) e quem chama já segura, em ordem de id, todas as vagas da função: as ofertas desta função só
 * mudam com essas vagas travadas, e os eventos só citam a pessoa, cujo cadastro quem chama já travou.
 */
type DaPessoa = { empresaId: string; festaId: string; vaga: VagaTermos & TurnoExato & { funcao: string }; prestadorId: string };

/**
 * Convites de chamada ABERTA ou ESPERA da pessoa cujo grupo inclui a vaga dada: mesma festa e função, e os termos da vaga com
 * o valor e a compensação da própria oferta dão o hash dela. Com noPrazo, só os que ainda não venceram pelo relógio do banco.
 * Desde a B1b-2 (P2 do Astra) também o turno exato: a vaga da oferta e a dada são a mesma ou têm início e fim iguais até o microssegundo.
 */
async function chamadasDaPessoaNoGrupo(tx: DbExecutor, e: DaPessoa, noPrazo: boolean) {
  const linhas = (await tx.query<{ id: string; vaga_id: string; inicio_us: string; fim_us: string; termos_hash: string; valor_centavos: number | null; compensacao_centavos: number | null }>(
    `SELECT o.id,o.vaga_id,(extract(epoch FROM w.inicio)*1000000)::bigint::text AS inicio_us,(extract(epoch FROM w.fim)*1000000)::bigint::text AS fim_us,
      o.termos_hash,o.valor_centavos::int AS valor_centavos,o.compensacao_centavos::int AS compensacao_centavos FROM festa_vaga_ofertas o
      JOIN festa_vagas w ON w.empresa_id=o.empresa_id AND w.id=o.vaga_id
    WHERE o.empresa_id=$1::uuid AND w.festa_id=$2::uuid AND w.funcao=$3 AND o.prestador_id=$4::uuid AND o.chamada_id IS NOT NULL
      AND o.estado IN ('ABERTA','ESPERA') AND (NOT $5::boolean OR clock_timestamp()<o.prazo) ORDER BY o.id`,
    [e.empresaId, e.festaId, e.vaga.funcao, e.prestadorId, noPrazo])).rows;
  return linhas.filter(o => mesmoTurnoExato(e.vaga, { id: o.vaga_id, inicio_us: o.inicio_us, fim_us: o.fim_us })
    && hashTermos(termosDaVaga(e.vaga, o.valor_centavos, o.compensacao_centavos)) === o.termos_hash).map(o => o.id);
}

/**
 * Convite individual para quem já foi chamado no grupo (r9, P1 do Astra): com a chamada da pessoa viva numa vaga igual, um
 * convite individual noutra vaga do grupo daria dois links para a mesma função; aceito o individual, se a pessoa saísse e essa
 * vaga fosse encerrada, o link antigo da chamada voltaria a escalá-la. Quem chama já travou as vagas da função em ordem de id.
 */
export async function temChamadaNoGrupo(tx: DbExecutor, e: DaPessoa) {
  return (await chamadasDaPessoaNoGrupo(tx, e, true)).length > 0;
}

export async function encerrarChamadasDaPessoa(tx: DbExecutor, e: DaPessoa & { usuarioId: string }) {
  const ids = await chamadasDaPessoaNoGrupo(tx, e, false);
  if (!ids.length) return 0;
  const r = (await tx.query<{ id: string; vaga_id: string; reserva_id: string; estado: string; motivo_fim: string; em: string }>(
    `WITH agora AS (SELECT clock_timestamp() AS t)
     UPDATE festa_vaga_ofertas x SET estado=CASE WHEN agora.t>=x.prazo THEN 'VENCIDA' ELSE 'REVOGADA' END,encerrada_em=agora.t,
        motivo_fim=CASE WHEN agora.t>=x.prazo THEN 'Prazo encerrado' ELSE $3 END
      FROM agora WHERE x.empresa_id=$1::uuid AND x.id=ANY($2::uuid[]) AND x.estado IN ('ABERTA','ESPERA')
      RETURNING x.id,x.vaga_id,x.reserva_id,x.estado,x.motivo_fim,x.encerrada_em::text AS em`, [e.empresaId, ids, MOTIVO_JA_ESCALADA])).rows;
  for (const o of r) await eventoConvite(tx, { empresaId: e.empresaId, festaId: e.festaId, vagaId: o.vaga_id, reservaId: o.reserva_id, ofertaId: o.id,
    prestadorId: e.prestadorId, tipo: o.estado === 'VENCIDA' ? 'OFERTA_VENCIDA' : 'OFERTA_REVOGADA', origem: 'PAINEL', usuarioId: e.usuarioId,
    dados: { motivo: o.motivo_fim }, criadoEm: o.em });
  return r.length;
}
