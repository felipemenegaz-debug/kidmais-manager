import { randomUUID } from 'node:crypto';
import type { DbExecutor } from '../../db/contracts.ts';
import { decifrarTokenMeta, CredencialMetaError } from './credencial.ts';
import { escopoDaEmpresaMeta, escopoGlobalMeta } from './escopo.ts';
import { enviarEventos, type DependenciasGraph, type ResultadoEnvio } from './graph.ts';
import { eventIdDe } from './normalizacao.ts';
import { eventoTemIdentificador, hashesDoContato, montarCorpo, montarEvento, type EventoCapi, type HashesContato } from './payload.ts';

/**
 * Fila da Conversions API (147).
 *
 *   Lead            — só com consentimento (Aceitar na página). Gravado depois da resposta do pedido público
 *                     (registrarLeadDoPedido), numa transação própria; nunca derruba nem atrasa a família.
 *   SinalConfirmado — varredura: recebimento com garantia (pre_reserva_recebimentos) depois de `ligado_em`.
 *   Purchase        — varredura: contrato ASSINADO depois de `ligado_em`, por qualquer caminho (site, papel, negociação
 *                     fechada fora do site). Contrato importado (festa antiga) fica de fora.
 *
 * Deduplicação: UNIQUE (empresa_id, event_id) + ON CONFLICT DO NOTHING; o event_id é determinístico.
 * Envio: a reserva é feita por empresa, logo antes do envio dela, com um `posse_id` novo; concluir ou descartar exige
 * esse id (uma conclusão atrasada, depois de outra instância reservar de novo, não altera nada). Espera crescente, teto
 * de tentativas. O Lead guarda os hashes do pedido aceito e os reutiliza em cada tentativa. Para sinal e contrato,
 * os identificadores são calculados no preparo. O erro é só um código. Alcance: RLS da 147 (escopo.ts).
 */

export const MAX_TENTATIVAS = 8;
export const POSSE_MINUTOS = 5;
export const LOTE = 50;
export const EMPRESAS_POR_CICLO = 20;
export const EVENTOS_POR_VARREDURA = 50;
/** Chave da versão do token ausente no ambiente: problema de configuração; o evento espera sem gastar tentativa. */
export const ESPERA_CONFIGURACAO_MINUTOS = 30;
export const ESPERA_LIMITE_GRAPH_MINUTOS = 30;

/** Espera antes da tentativa n (1, 2, 4, 8… minutos, até 6 h). */
export function esperaMinutos(tentativas: number) {
  return Math.min(2 ** Math.max(0, tentativas - 1), 360);
}

// ---------------------------------------------------------------------------------------------------------------------
// Lead do pedido público

/** URL pública do pedido sem consulta nem fragmento (nada pessoal); null se não for http(s). */
export function urlOrigemCanonica(url: string | null | undefined) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const limpa = `${u.origin}${u.pathname}`;
    return limpa.length <= 500 && !/[\s?#]/.test(limpa.slice(u.origin.length)) ? limpa : null;
  } catch { return null; }
}

/** Enfileira um Lead da empresa quando o pedido e o aceite pertencem à ativação vigente. */
export async function registrarLeadDoPedido(tx: DbExecutor, empresaId: string, fechamentoId: string,
  consentimento: number | undefined, hashesContato: HashesContato, urlOrigem: string | null = null) {
  if (consentimento === undefined) return null;
  await escopoDaEmpresaMeta(tx, empresaId);
  const eventId = eventIdDe('Lead', fechamentoId);
  const { rowCount } = await tx.query(
    `INSERT INTO meta_capi_eventos (empresa_id, event_id, evento, fechamento_id, ocorrido_em, url_origem, ativacao, hashes_lead)
     SELECT f.empresa_id, $3, 'Lead', f.id, f.criado_em, $4, c.ativacao, $6
       FROM fechamentos f JOIN meta_capi_configuracoes c ON c.empresa_id=f.empresa_id AND c.ligado
      WHERE f.empresa_id=$1 AND f.id=$2 AND c.ativacao=$5 AND f.criado_em >= c.ligado_em
     ON CONFLICT (empresa_id, event_id) DO NOTHING`,
    [empresaId, fechamentoId, eventId, urlOrigemCanonica(urlOrigem), consentimento, hashesContato]);
  return rowCount ? eventId : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Varredura do sinal e do contrato (todas as empresas ligadas)

export const SQL_VARRER_SINAL = `
  WITH candidatos AS MATERIALIZED (
    SELECT r.empresa_id, r.fechamento_id,
           r.valor_centavos, r.confirmado_em, r.end_to_end_id, c.ativacao, c.ligado_em
      FROM pre_reserva_recebimentos r
      JOIN meta_capi_configuracoes c ON c.empresa_id = r.empresa_id AND c.ligado
     WHERE r.garantia_ate IS NOT NULL AND r.confirmado_em >= c.ligado_em
       AND r.confirmado_em >= (SELECT min(ligado_em) FROM meta_capi_configuracoes WHERE ligado)
       AND NOT EXISTS (
         SELECT 1 FROM meta_capi_eventos e
          WHERE e.empresa_id = r.empresa_id AND e.event_id = 'sinal-' || r.fechamento_id::text
       )
     ORDER BY r.confirmado_em, r.end_to_end_id, r.empresa_id
     LIMIT $1
  )
  INSERT INTO meta_capi_eventos (empresa_id, event_id, evento, fechamento_id, valor_centavos, ocorrido_em, ativacao)
  SELECT c.empresa_id, 'sinal-' || c.fechamento_id::text, 'SinalConfirmado',
         c.fechamento_id, c.valor_centavos, c.confirmado_em, c.ativacao
    FROM candidatos c
   WHERE NOT EXISTS (
     SELECT 1 FROM pre_reserva_recebimentos anterior
      WHERE anterior.empresa_id = c.empresa_id AND anterior.fechamento_id = c.fechamento_id
        AND anterior.garantia_ate IS NOT NULL AND anterior.confirmado_em >= c.ligado_em
        AND (anterior.confirmado_em, anterior.end_to_end_id) < (c.confirmado_em, c.end_to_end_id)
   )
  ON CONFLICT (empresa_id, event_id) DO NOTHING`;

// Valor: comercial.valorFinalContrato da primeira versão assinada; reserva no valor aprovado/negociado do pedido.
export const SQL_VARRER_CONTRATO = `
  WITH candidatos AS MATERIALIZED (
    SELECT f.empresa_id, f.id AS fechamento_id, ct.id AS contrato_id, 'purchase-' || ct.id::text AS event_id,
           ct.assinado_em, c.ativacao, f.valor_aprovado, f.valor_negociado
      FROM contratos ct
      JOIN fechamentos f ON f.id = ct.fechamento_id
      JOIN meta_capi_configuracoes c ON c.empresa_id = f.empresa_id AND c.ligado
     WHERE ct.status = 'ASSINADO' AND ct.assinado_em >= c.ligado_em
       AND ct.assinado_em >= (SELECT min(ligado_em) FROM meta_capi_configuracoes WHERE ligado)
       AND NOT EXISTS (SELECT 1 FROM contrato_importacoes ci WHERE ci.fechamento_id = f.id)
       AND NOT EXISTS (
         SELECT 1 FROM meta_capi_eventos e
          WHERE e.empresa_id = f.empresa_id AND e.event_id = 'purchase-' || ct.id::text
       )
     ORDER BY ct.assinado_em, ct.id
     LIMIT $1
  )
  INSERT INTO meta_capi_eventos (empresa_id, event_id, evento, fechamento_id, contrato_id, valor_centavos, ocorrido_em, ativacao)
  SELECT c.empresa_id, c.event_id, 'Purchase', c.fechamento_id, c.contrato_id,
         NULLIF(round(coalesce(
           (SELECT CASE WHEN (v.snapshot->'comercial'->>'valorFinalContrato') ~ '^[0-9]+(\\.[0-9]+)?$'
                        THEN (v.snapshot->'comercial'->>'valorFinalContrato')::numeric END
              FROM contrato_versoes v WHERE v.contrato_id = c.contrato_id AND v.status = 'ASSINADA' ORDER BY v.numero_versao LIMIT 1),
           c.valor_aprovado, c.valor_negociado, 0) * 100)::bigint, 0),
         c.assinado_em, c.ativacao
    FROM candidatos c
  ON CONFLICT (empresa_id, event_id) DO NOTHING`;

export async function varrer(tx: DbExecutor) {
  await escopoGlobalMeta(tx);
  const sinal = await tx.query(SQL_VARRER_SINAL, [EVENTOS_POR_VARREDURA]);
  const contrato = await tx.query(SQL_VARRER_CONTRATO, [EVENTOS_POR_VARREDURA]);
  return { sinais: sinal.rowCount ?? 0, contratos: contrato.rowCount ?? 0 };
}

// ---------------------------------------------------------------------------------------------------------------------
// Envio

type Reservado = { id: string; empresa_id: string; ativacao: number; event_id: string; evento: 'Lead' | 'SinalConfirmado' | 'Purchase';
  fechamento_id: string; valor_centavos: string | null; ocorrido_em: Date; tentativas: number; url_origem: string | null;
  hashes_lead: HashesContato | null };

const ELEGIVEL = `estado = 'PENDENTE' AND proxima_tentativa_em <= statement_timestamp() AND (posse_ate IS NULL OR posse_ate < statement_timestamp())`;

/** Empresas com evento a enviar agora. A reserva de cada uma é feita só na vez dela (perto do envio). */
export async function empresasComFila(tx: DbExecutor, limite = EMPRESAS_POR_CICLO) {
  await escopoGlobalMeta(tx);
  const { rows } = await tx.query<{ empresa_id: string }>(
    `SELECT c.id::text AS empresa_id FROM empresas c
      CROSS JOIN LATERAL (
        SELECT proxima_tentativa_em FROM meta_capi_eventos
         WHERE empresa_id = c.id AND ${ELEGIVEL}
         ORDER BY proxima_tentativa_em, id LIMIT 1
      ) e
      ORDER BY e.proxima_tentativa_em, c.id LIMIT $1`, [limite]);
  return rows.map((r) => r.empresa_id);
}

export async function reservar(tx: DbExecutor, empresaId: string, posseId: string, limite = LOTE) {
  const { rows } = await tx.query<Reservado>(`
    UPDATE meta_capi_eventos e SET posse_ate = clock_timestamp() + make_interval(mins => $3), posse_id = $2
     WHERE e.id IN (SELECT id FROM meta_capi_eventos
                     WHERE empresa_id = $1 AND ${ELEGIVEL}
                     ORDER BY proxima_tentativa_em, id LIMIT $4 FOR UPDATE SKIP LOCKED)
    RETURNING e.id::text, e.empresa_id::text, e.event_id, e.evento, e.fechamento_id::text, e.valor_centavos::text,
              e.ocorrido_em, e.tentativas, e.url_origem, e.ativacao, e.hashes_lead`, [empresaId, posseId, POSSE_MINUTOS, limite]);
  return rows;
}

type Config = { pixel_id: string; token_cifrado: Buffer; token_iv: Buffer; token_tag: Buffer; token_chave_versao: number;
  codigo_teste: string | null; ligado: boolean; ativacao: number };
type Contato = { cliente_id: string | null; email: string | null; telefone: string | null; whatsapp: string | null };

export type Transacao = <T>(fn: (tx: DbExecutor) => Promise<T>) => Promise<T>;
export type DependenciasFila = { transacao: Transacao; graph: DependenciasGraph; env?: Record<string, string | undefined> };

type Conclusao =
  | { ok: true; simulado: boolean }
  | { ok: false; erro: string; definitivo: boolean; tentativas: number }
  | { adiar: string; esperaMinutos?: number }
  | { descartar: string };

/** Só altera a linha se a posse ainda for desta reserva. Devolve se alterou. */
export async function concluir(tx: DbExecutor, id: string, posseId: string, r: Conclusao) {
  if ('descartar' in r) {
    const u = await tx.query(`UPDATE meta_capi_eventos SET estado='DESCARTADO', posse_ate=NULL, posse_id=NULL, ultimo_erro=$3,
      ultimo_erro_em=clock_timestamp() WHERE id=$1 AND posse_id=$2`, [id, posseId, r.descartar]);
    return (u.rowCount ?? 0) > 0;
  }
  if ('adiar' in r) {
    const u = await tx.query(`UPDATE meta_capi_eventos SET posse_ate=NULL, posse_id=NULL, ultimo_erro=$3, ultimo_erro_em=clock_timestamp(),
      proxima_tentativa_em=clock_timestamp() + make_interval(mins => $4) WHERE id=$1 AND posse_id=$2`,
    [id, posseId, r.adiar, r.esperaMinutos ?? ESPERA_CONFIGURACAO_MINUTOS]);
    return (u.rowCount ?? 0) > 0;
  }
  if (r.ok) {
    const u = await tx.query(`UPDATE meta_capi_eventos SET estado='ENVIADO', simulado=$3, enviado_em=clock_timestamp(), posse_ate=NULL,
      posse_id=NULL, tentativas=tentativas+1, ultimo_erro=NULL WHERE id=$1 AND posse_id=$2`, [id, posseId, r.simulado]);
    return (u.rowCount ?? 0) > 0;
  }
  const esgotou = r.definitivo || r.tentativas + 1 >= MAX_TENTATIVAS;
  const u = await tx.query(`UPDATE meta_capi_eventos SET estado=$3, tentativas=tentativas+1, posse_ate=NULL, posse_id=NULL, ultimo_erro=$4,
      ultimo_erro_em=clock_timestamp(), proxima_tentativa_em=clock_timestamp() + make_interval(mins => $5) WHERE id=$1 AND posse_id=$2`,
  [id, posseId, esgotou ? 'ERRO' : 'PENDENTE', r.erro.slice(0, 64), esperaMinutos(r.tentativas + 1)]);
  return (u.rowCount ?? 0) > 0;
}

type ParaEnviar = { id: string; tentativas: number; evento: EventoCapi };

/** Renova o conjunto inteiro ou nenhum, e somente enquanto a posse ainda estiver vigente. */
async function renovarPosse(tx: DbExecutor, empresaId: string, posseId: string, ids: string[]) {
  const { rowCount } = await tx.query(`
    WITH reservados AS (
      SELECT id FROM meta_capi_eventos
       WHERE empresa_id=$1 AND posse_id=$2 AND id=ANY($3::uuid[])
         AND estado='PENDENTE' AND posse_ate > clock_timestamp()
       FOR UPDATE
    )
    UPDATE meta_capi_eventos e SET posse_ate=clock_timestamp() + make_interval(mins => $4)
     FROM reservados r WHERE e.id=r.id AND (SELECT count(*) FROM reservados)=cardinality($3::uuid[])`,
  [empresaId, posseId, ids, POSSE_MINUTOS]);
  return rowCount === ids.length;
}

/** Por empresa: reserva, monta, envia fora da transação e conclui sob a mesma posse. Empresa desligada: descarta. */
export async function processarCiclo(deps: DependenciasFila) {
  const resumo = { varridos: 0, enviados: 0, simulados: 0, falhas: 0, descartados: 0 };
  const v = await deps.transacao((tx) => varrer(tx));
  resumo.varridos = v.sinais + v.contratos;
  const empresas = await deps.transacao((tx) => empresasComFila(tx));

  for (const empresaId of empresas) {
    const posseId = randomUUID();
    const preparo = await deps.transacao(async (tx) => {
      await escopoGlobalMeta(tx);
      const lote = await reservar(tx, empresaId, posseId);
      if (!lote.length) return { tipo: 'nada' } as const;
      const c = (await tx.query<Omit<Config, 'codigo_teste'>>(`SELECT pixel_id, token_cifrado, token_iv, token_tag, token_chave_versao, ligado, ativacao
        FROM meta_capi_configuracoes WHERE empresa_id=$1`, [empresaId])).rows[0];
      if (!c?.ligado || !c.pixel_id || !c.token_cifrado) {
        for (const r of lote) await concluir(tx, r.id, posseId, { descartar: 'DESLIGADO' });
        return { tipo: 'descartar', n: lote.length } as const;
      }
      const vigentes: Reservado[] = [];
      let descartados = 0;
      for (const r of lote) {
        if (r.ativacao === c.ativacao) vigentes.push(r);
        else if (await concluir(tx, r.id, posseId, { descartar: 'ATIVACAO_ENCERRADA' })) descartados++;
      }
      if (!vigentes.length) return { tipo: 'descartar', n: descartados } as const;
      let token: string;
      try {
        token = decifrarTokenMeta({ cifrado: c.token_cifrado, iv: c.token_iv, tag: c.token_tag, versao: c.token_chave_versao }, empresaId, deps.env);
      } catch (erro) {
        const codigo = erro instanceof CredencialMetaError ? erro.code : 'TOKEN_INTEGRIDADE';
        for (const r of vigentes) {
          await concluir(tx, r.id, posseId, codigo === 'CHAVE_INDISPONIVEL'
            ? { adiar: codigo }
            : { ok: false, erro: codigo, definitivo: false, tentativas: r.tentativas });
        }
        return { tipo: 'falhar', n: vigentes.length, descartados } as const;
      }
      const eventos: ParaEnviar[] = [];
      for (const r of vigentes) {
        let hashesContato = r.hashes_lead ?? {};
        if (r.evento !== 'Lead') {
          const contato = (await tx.query<Contato>(`SELECT cl.id::text AS cliente_id, cl.email, cl.telefone, cl.whatsapp
            FROM fechamentos f LEFT JOIN clientes cl ON cl.id = f.cliente_id WHERE f.empresa_id=$1 AND f.id=$2`, [empresaId, r.fechamento_id])).rows[0];
          hashesContato = hashesDoContato({ clienteId: contato?.cliente_id ?? null, email: contato?.email ?? null,
            telefone: contato?.telefone, whatsapp: contato?.whatsapp });
        }
        const evento = montarEvento({
          evento: r.evento, eventId: r.event_id, ocorridoEm: new Date(r.ocorrido_em),
          hashesContato,
          valorCentavos: r.valor_centavos === null ? null : Number(r.valor_centavos), urlOrigem: r.url_origem,
        });
        if (!eventoTemIdentificador(evento)) {
          await concluir(tx, r.id, posseId, { descartar: 'SEM_IDENTIFICADOR' });
          descartados++;
          continue;
        }
        eventos.push({ id: r.id, tentativas: r.tentativas, evento });
      }
      return { tipo: 'enviar', pixelId: c.pixel_id, token, ativacao: c.ativacao, eventos, descartados } as const;
    });
    if (preparo.tipo === 'nada') continue;
    if (preparo.tipo === 'descartar') { resumo.descartados += preparo.n; continue; }
    resumo.descartados += preparo.descartados;
    if (preparo.tipo === 'falhar') { resumo.falhas += preparo.n; continue; }
    if (!preparo.eventos.length) continue;

    const sublotes = [preparo.eventos];
    while (sublotes.length) {
      const ids = sublotes.flatMap((lote) => lote.map((e) => e.id));
      const renovacao = await deps.transacao(async (tx) => {
        await escopoGlobalMeta(tx);
        if (!(await renovarPosse(tx, empresaId, posseId, ids))) return { permiteEnvio: false, descartados: 0 } as const;
        const atual = (await tx.query<Pick<Config, 'ligado' | 'ativacao' | 'codigo_teste'>>(
          `SELECT ligado, ativacao, codigo_teste FROM meta_capi_configuracoes WHERE empresa_id=$1 FOR SHARE`, [empresaId])).rows[0];
        if (atual?.ligado && atual.ativacao === preparo.ativacao) {
          return { permiteEnvio: true, codigoTeste: atual.codigo_teste, descartados: 0 } as const;
        }

        const { rowCount } = await tx.query(`
          UPDATE meta_capi_eventos SET estado='DESCARTADO', posse_ate=NULL, posse_id=NULL, ultimo_erro=$4,
            ultimo_erro_em=clock_timestamp()
           WHERE empresa_id=$1 AND posse_id=$2 AND id=ANY($3::uuid[])
             AND estado='PENDENTE' AND posse_ate > clock_timestamp()`,
        [empresaId, posseId, ids, atual?.ligado ? 'CONFIGURACAO_ALTERADA' : 'DESLIGADO']);
        return { permiteEnvio: false, descartados: rowCount ?? 0 } as const;
      });
      resumo.descartados += renovacao.descartados;
      if (!renovacao.permiteEnvio) break;

      // Cada requisição fica fora da transação e começa com a posse renovada.
      const lote = sublotes.pop()!;
      let r: ResultadoEnvio = await enviarEventos(deps.graph, preparo.pixelId, preparo.token,
        montarCorpo(lote.map((e) => e.evento), renovacao.codigoTeste));
      if (!r.ok && r.payload && lote.length > 1) {
        const meio = Math.ceil(lote.length / 2);
        sublotes.push(lote.slice(meio), lote.slice(0, meio));
        continue;
      }
      if (r.ok && r.recebidos !== lote.length) r = { ok: false, erro: 'CONFIRMACAO_INCONCLUSIVA', definitivo: false };
      const resultado = r;
      const limitado = !resultado.ok && resultado.limitado;
      // Se a limitação chegou durante a divisão, também adia os sublotes ainda não tentados.
      const aConcluir = limitado ? lote.concat(sublotes.flat()) : lote;
      const concluidos = await deps.transacao(async (tx) => {
        await escopoGlobalMeta(tx);
        let total = 0;
        for (const e of aConcluir) {
          const conclusao: Conclusao = resultado.ok
            ? { ok: true, simulado: resultado.simulado }
            : resultado.limitado
              ? { adiar: resultado.erro, esperaMinutos: ESPERA_LIMITE_GRAPH_MINUTOS }
              : { ok: false, erro: resultado.erro, definitivo: resultado.definitivo, tentativas: e.tentativas };
          if (await concluir(tx, e.id, posseId, conclusao)) total++;
        }
        return total;
      });
      if (!resultado.ok) resumo.falhas += concluidos;
      else if (resultado.simulado) resumo.simulados += concluidos;
      else resumo.enviados += concluidos;
      if (limitado || concluidos !== lote.length) break;
    }
  }
  return resumo;
}

// ---------------------------------------------------------------------------------------------------------------------
// Painel de status (por empresa)

export type PainelMeta = {
  ultimoEnviado: { evento: string; enviadoEm: string; simulado: boolean } | null;
  pendentes: number;
  comErro: Array<{ evento: string; erro: string; tentativas: number; quando: string }>;
  contagem: Record<string, number>;
};

export async function painelMeta(tx: DbExecutor, empresaId: string): Promise<PainelMeta> {
  await escopoDaEmpresaMeta(tx, empresaId);
  const ultimo = (await tx.query<{ evento: string; enviado_em: Date; simulado: boolean }>(
    `SELECT evento, enviado_em, simulado FROM meta_capi_eventos WHERE empresa_id=$1 AND estado='ENVIADO'
      ORDER BY enviado_em DESC LIMIT 1`, [empresaId])).rows[0];
  const erros = (await tx.query<{ evento: string; ultimo_erro: string; tentativas: number; quando: Date }>(
    `SELECT evento, coalesce(ultimo_erro,'DESCONHECIDO') AS ultimo_erro, tentativas, coalesce(ultimo_erro_em, criado_em) AS quando
       FROM meta_capi_eventos WHERE empresa_id=$1 AND (estado='ERRO' OR (estado='PENDENTE' AND ultimo_erro IS NOT NULL))
      ORDER BY coalesce(ultimo_erro_em, criado_em) DESC LIMIT 20`, [empresaId])).rows;
  const contagem = (await tx.query<{ estado: string; n: string }>(
    `SELECT estado, count(*)::text AS n FROM meta_capi_eventos WHERE empresa_id=$1 AND criado_em > clock_timestamp() - interval '30 days'
      GROUP BY estado`, [empresaId])).rows;
  const mapa = Object.fromEntries(contagem.map((c) => [c.estado, Number(c.n)]));
  const pendentes = (await tx.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM meta_capi_eventos WHERE empresa_id=$1 AND estado='PENDENTE'`, [empresaId])).rows[0];
  return {
    ultimoEnviado: ultimo ? { evento: ultimo.evento, enviadoEm: ultimo.enviado_em.toISOString(), simulado: ultimo.simulado } : null,
    pendentes: Number(pendentes?.n ?? 0),
    comErro: erros.map((e) => ({ evento: e.evento, erro: e.ultimo_erro, tentativas: e.tentativas, quando: e.quando.toISOString() })),
    contagem: mapa,
  };
}
