import type { DbExecutor } from '../db/contracts.ts';
import type { EnviarEmail, MensagemEmail } from '../acessos/email.ts';
import { comprovanteLigado, tabelaComprovantesInstalada } from './comprovante.ts';

/*
 * S2 do plano r3.1 (145): comprovante pendente, avisos à Gestão e prazo informativo da família.
 * Nada aqui escreve em pre_reserva_comprovantes: os avisos vão só por INSERT em pre_reserva_comprovante_avisos.
 */

const HORA = 3_600_000;

/**
 * Comprovante pendente (§5.1), numa regra só para o selo, o e-mail de chegada e o aviso de 12 h. Alias `c` para
 * pre_reserva_comprovantes. É do aceite atual do pedido, não foi marcado como conferido e o aceite não tem recebimento
 * conferido pela mesma regra de sinaisConferidos (meu-pedido.ts): só VALOR_DIVERGENTE não encerra; NULL encerra.
 * Pedido recusado ou cancelado (a recusa grava CANCELADO), recusado ou expirado não tem comprovante pendente.
 */
export const SQL_COMPROVANTE_PENDENTE = `(c.conferido_em IS NULL
  AND EXISTS (SELECT 1 FROM fechamentos fp
               WHERE fp.empresa_id = c.empresa_id AND fp.id = c.fechamento_id
                 AND fp.status NOT IN ('CANCELADO', 'RECUSADO', 'EXPIRADO'))
  AND c.aceite_sequencia = (SELECT max(a.sequencia) FROM pre_reserva_aceites a
                             WHERE a.empresa_id = c.empresa_id AND a.fechamento_id = c.fechamento_id)
  AND NOT EXISTS (SELECT 1 FROM pre_reserva_recebimentos r
                   WHERE r.empresa_id = c.empresa_id AND r.fechamento_id = c.fechamento_id
                     AND r.aceite_sequencia = c.aceite_sequencia
                     AND r.motivo_sem_garantia IS DISTINCT FROM 'VALOR_DIVERGENTE'))`;

export type PedidoComSinalAguardando = { fechamentoId: string; cliente: string; desde: string; comprovantes: number };

/** Selo "Sinal aguardando conferência": pedidos da empresa com comprovante pendente. Sem a 145, lista vazia. */
export async function listarSinaisAguardando(tx: DbExecutor, empresaId: string): Promise<PedidoComSinalAguardando[]> {
  if (!await tabelaComprovantesInstalada(tx)) return [];
  const { rows } = await tx.query<PedidoComSinalAguardando>(
    `SELECT c.fechamento_id::text AS "fechamentoId", coalesce(cl.nome_completo, '') AS cliente,
            min(c.enviado_em)::text AS desde, count(*)::int AS comprovantes
       FROM pre_reserva_comprovantes c
       JOIN fechamentos f ON f.empresa_id = c.empresa_id AND f.id = c.fechamento_id
       LEFT JOIN clientes cl ON cl.empresa_id = f.empresa_id AND cl.id = f.cliente_id
      WHERE c.empresa_id = $1 AND ${SQL_COMPROVANTE_PENDENTE}
      GROUP BY c.fechamento_id, cl.nome_completo
      ORDER BY min(c.enviado_em), c.fechamento_id`, [empresaId]);
  return rows;
}

/**
 * E-mail de chegada (§5.1): no máximo um por pedido por hora, entre workers. Sob a trava consultiva do pedido, relê o
 * último CHEGADA; sem aviso nos últimos 60 minutos e com comprovante pendente chegado depois dele, autoriza por INSERT.
 * Quem chama faz COMMIT e só então envia. O segundo worker espera a trava, relê e não autoriza.
 */
export async function autorizarAvisoChegada(tx: DbExecutor, empresaId: string, fechamentoId: string): Promise<boolean> {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('kidmais145_aviso:' || $1::text || ':' || $2::text, 0))`,
    [empresaId, fechamentoId]);
  const { rows: [decisao] } = await tx.query<{ autorizar: boolean }>(
    `WITH ultimo AS (
       SELECT coalesce(max(v.autorizado_em), '-infinity') AS em FROM pre_reserva_comprovante_avisos v
        WHERE v.empresa_id = $1 AND v.fechamento_id = $2 AND v.tipo = 'CHEGADA')
     SELECT u.em <= clock_timestamp() - interval '60 minutes'
            AND EXISTS (SELECT 1 FROM pre_reserva_comprovantes c
                         WHERE c.empresa_id = $1 AND c.fechamento_id = $2 AND c.enviado_em > u.em
                           AND ${SQL_COMPROVANTE_PENDENTE}) AS autorizar
       FROM ultimo u`, [empresaId, fechamentoId]);
  if (!decisao?.autorizar) return false;
  await tx.query(`INSERT INTO pre_reserva_comprovante_avisos (empresa_id, fechamento_id, tipo) VALUES ($1, $2, 'CHEGADA')`,
    [empresaId, fechamentoId]);
  return true;
}

/**
 * Aviso de 12 h (§5.1): uma vez por comprovante, pela chave única comprovante_id. Só quem inseriu envia, e só se o
 * comprovante ainda está pendente no momento da decisão.
 */
export async function autorizarAvisoDozeHoras(tx: DbExecutor, empresaId: string, comprovanteId: string): Promise<boolean> {
  const { rowCount } = await tx.query(
    `INSERT INTO pre_reserva_comprovante_avisos (empresa_id, fechamento_id, tipo, comprovante_id)
     SELECT c.empresa_id, c.fechamento_id, 'DOZE_HORAS', c.id FROM pre_reserva_comprovantes c
      WHERE c.empresa_id = $1 AND c.id = $2 AND c.enviado_em <= clock_timestamp() - interval '12 hours'
        AND ${SQL_COMPROVANTE_PENDENTE}
     ON CONFLICT (comprovante_id) DO NOTHING`, [empresaId, comprovanteId]);
  return rowCount === 1;
}

type Transacao = <T>(work: (tx: DbExecutor) => Promise<T>) => Promise<T>;
type Destinatario = { email: string; usuarioId: string };

async function destinatariosDaGestao(tx: DbExecutor, empresaId: string): Promise<Destinatario[]> {
  const { rows } = await tx.query<Destinatario>(
    `SELECT u.email, u.id::text AS "usuarioId" FROM memberships m
       JOIN usuarios_administrativos u ON u.id = m.usuario_id AND u.ativo
      WHERE m.empresa_id = $1 AND m.status = 'ATIVA' AND m.papel = 'REPRESENTANTE_AUTORIZADO'
      ORDER BY u.id`, [empresaId]);
  return rows;
}

export function mensagemAviso(tipo: 'CHEGADA' | 'DOZE_HORAS', para: Destinatario, empresa: string, link: string, chave: string): MensagemEmail {
  const assunto = tipo === 'CHEGADA'
    ? `iA.Fest · ${empresa}: comprovante do sinal recebido`
    : `iA.Fest · ${empresa}: comprovante do sinal aguardando há 12 horas`;
  const texto = (tipo === 'CHEGADA'
    ? 'Uma família enviou o comprovante do Pix do sinal.'
    : 'Um comprovante do Pix do sinal está há 12 horas sem conferência.')
    + ` Confira o crédito no extrato do banco antes de confirmar o sinal.\n\nAbrir a revisão do pedido: ${link}`;
  const html = '<p>' + texto.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>') + '</p>';
  return { para: para.email, assunto, texto, html, idempotencia: `pre-reserva-comprovante/${chave}/${para.usuarioId}` };
}

/**
 * Ciclo do worker (§5.1). Chave PRE_RESERVA_COMPROVANTE desligada ou 145 ausente: nada é lido nem enviado.
 * Cada decisão é uma transação curta; o envio vem depois do COMMIT. Falha de envio perde o aviso, mas o selo continua.
 */
export async function processarAvisosComprovantes(deps: {
  transacao: Transacao; enviar: EnviarEmail; env: Record<string, string | undefined>; origem: string;
}) {
  if (!comprovanteLigado(deps.env)) return { desligado: true, enviados: 0, falhas: 0 };
  const candidatos = await deps.transacao(async tx => {
    if (!await tabelaComprovantesInstalada(tx)) return null;
    const chegada = (await tx.query<{ empresaId: string; fechamentoId: string }>(
      `SELECT DISTINCT c.empresa_id::text AS "empresaId", c.fechamento_id::text AS "fechamentoId"
         FROM pre_reserva_comprovantes c JOIN empresas e ON e.id = c.empresa_id AND e.status = 'ATIVA'
        WHERE ${SQL_COMPROVANTE_PENDENTE}
          AND c.enviado_em > coalesce((SELECT max(v.autorizado_em) FROM pre_reserva_comprovante_avisos v
                 WHERE v.empresa_id = c.empresa_id AND v.fechamento_id = c.fechamento_id AND v.tipo = 'CHEGADA'), '-infinity')
        ORDER BY 1, 2`)).rows;
    const doze = (await tx.query<{ empresaId: string; fechamentoId: string; comprovanteId: string }>(
      `SELECT c.empresa_id::text AS "empresaId", c.fechamento_id::text AS "fechamentoId", c.id::text AS "comprovanteId"
         FROM pre_reserva_comprovantes c JOIN empresas e ON e.id = c.empresa_id AND e.status = 'ATIVA'
        WHERE c.enviado_em <= clock_timestamp() - interval '12 hours' AND ${SQL_COMPROVANTE_PENDENTE}
          AND NOT EXISTS (SELECT 1 FROM pre_reserva_comprovante_avisos v WHERE v.comprovante_id = c.id)
        ORDER BY 1, 3`)).rows;
    return { chegada, doze };
  });
  if (!candidatos) return { desligado: false, instalada: false, enviados: 0, falhas: 0 };
  let enviados = 0, falhas = 0;
  const avisar = async (tipo: 'CHEGADA' | 'DOZE_HORAS', empresaId: string, fechamentoId: string, chave: string,
    autorizar: (tx: DbExecutor) => Promise<boolean>) => {
    try {
      const pronto = await deps.transacao(async tx => {
        if (!await autorizar(tx)) return null;
        const { rows: [empresa] } = await tx.query<{ nome: string }>('SELECT nome FROM empresas WHERE id = $1', [empresaId]);
        return { empresa: empresa?.nome ?? '', para: await destinatariosDaGestao(tx, empresaId) };
      });
      if (!pronto) return;
      const link = `${deps.origem}/admin/fechamentos/${encodeURIComponent(fechamentoId)}/revisao`;
      for (const para of pronto.para) {
        try { await deps.enviar(mensagemAviso(tipo, para, pronto.empresa, link, chave)); enviados++; }
        catch { falhas++; }
      }
    } catch { falhas++; }
  };
  for (const c of candidatos.chegada)
    await avisar('CHEGADA', c.empresaId, c.fechamentoId, `chegada/${c.fechamentoId}/${Math.floor(Date.now() / HORA)}`,
      tx => autorizarAvisoChegada(tx, c.empresaId, c.fechamentoId));
  for (const c of candidatos.doze)
    await avisar('DOZE_HORAS', c.empresaId, c.fechamentoId, `doze/${c.comprovanteId}`,
      tx => autorizarAvisoDozeHoras(tx, c.empresaId, c.comprovanteId));
  return { desligado: false, instalada: true, enviados, falhas };
}
