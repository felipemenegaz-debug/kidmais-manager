import type { DbExecutor } from '../db/contracts';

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
  origem: 'PAINEL' | 'POSSE_DO_LINK' | 'SISTEMA'; usuarioId: string | null; chave?: string | null; payloadHash?: string | null;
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
