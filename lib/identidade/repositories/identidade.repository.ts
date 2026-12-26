import type { DbExecutor } from "../../db/contracts";
import { db, withTransaction } from "../../db/postgres";
import type {
  ConfirmarValidacaoInput,
  ConsumirProvaIdentidadeContratoInput,
  ConsumirProvaIdentidadeInput,
  CreateDesafioIdentidadeInput,
  ValidacaoIdentidadeRecord,
} from "./models";

function executor(custom?: DbExecutor) {
  return custom ?? db();
}

type ValidacaoIdentidadeRow = {
  id: string;
  cliente_id: string;
  finalidade: ValidacaoIdentidadeRecord["finalidade"];
  canal: ValidacaoIdentidadeRecord["canal"];
  status: ValidacaoIdentidadeRecord["status"];

  codigo_hash: string | null;

  tentativas: number;
  max_tentativas: number;

  envios: number;
  max_envios: number;
  ultimo_envio_em: string | null;

  codigo_expira_em: string | null;

  confirmado_em: string | null;
  token_prova_hash: string | null;
  prova_expira_em: string | null;

  consumido_em: string | null;
  consumido_por_fechamento_id: string | null;
  consumido_por_contrato_versao_id: string | null;

  recuperacao_solicitada_em: string | null;

  criado_em: string;
  atualizado_em: string;
};

const validacaoColumns = `
  id,
  cliente_id,
  finalidade,
  canal,
  status,
  codigo_hash,
  tentativas,
  max_tentativas,
  envios,
  max_envios,
  ultimo_envio_em::text AS ultimo_envio_em,
  codigo_expira_em::text AS codigo_expira_em,
  confirmado_em::text AS confirmado_em,
  token_prova_hash,
  prova_expira_em::text AS prova_expira_em,
  consumido_em::text AS consumido_em,
  consumido_por_fechamento_id,
  consumido_por_contrato_versao_id,
  recuperacao_solicitada_em::text AS recuperacao_solicitada_em,
  criado_em::text AS criado_em,
  atualizado_em::text AS atualizado_em
`;

function mapValidacao(
  row: ValidacaoIdentidadeRow,
): ValidacaoIdentidadeRecord {
  return {
    id: row.id,
    clienteId: row.cliente_id,
    finalidade: row.finalidade,
    canal: row.canal,
    status: row.status,

    codigoHash: row.codigo_hash,

    tentativas: Number(row.tentativas),
    maxTentativas: Number(row.max_tentativas),

    envios: Number(row.envios),
    maxEnvios: Number(row.max_envios),
    ultimoEnvioEm: row.ultimo_envio_em,

    codigoExpiraEm: row.codigo_expira_em,

    confirmadoEm: row.confirmado_em,
    tokenProvaHash: row.token_prova_hash,
    provaExpiraEm: row.prova_expira_em,

    consumidoEm: row.consumido_em,
    consumidoPorFechamentoId: row.consumido_por_fechamento_id,
    consumidoPorContratoVersaoId: row.consumido_por_contrato_versao_id,

    recuperacaoSolicitadaEm: row.recuperacao_solicitada_em,

    criadoEm: row.criado_em,
    atualizadoEm: row.atualizado_em,
  };
}

export async function criarDesafioIdentidade(
  input: CreateDesafioIdentidadeInput,
  customDb?: DbExecutor,
): Promise<ValidacaoIdentidadeRecord> {
  const result = await executor(customDb).query<ValidacaoIdentidadeRow>(
    `INSERT INTO validacoes_identidade_cliente (
       cliente_id,
       finalidade,
       canal,
       status,
       codigo_hash,
       codigo_expira_em,
       max_tentativas,
       max_envios,
       tentativas,
       envios,
       criado_em,
       atualizado_em
     ) VALUES (
       $1::uuid,
       $2,
       $3,
       'PENDENTE',
       $4,
       $5::timestamptz,
       $6,
       $7,
       $8,
       $9,
       COALESCE($10::timestamptz, clock_timestamp()),
       clock_timestamp()
     )
     RETURNING ${validacaoColumns}`,
    [
      input.clienteId,
      input.finalidade ?? "FECHAMENTO_PUBLICO",
      input.canal,
      input.codigoHash,
      input.codigoExpiraEm,
      input.maxTentativas ?? 5,
      input.maxEnvios ?? 3,
      input.tentativas ?? 0,
      input.envios ?? 0,
      input.criadoEm ?? null,
    ],
  );

  return mapValidacao(result.rows[0]);
}

/** Tetos por cliente, somando os desafios genéricos (fechamento, contrato e "Meu pedido"). */
export type LimitesPorCliente = { porHora: number; porDia: number; errosPorDia: number };

/**
 * Um envio em curso segura pedidos novos do mesmo cliente e finalidade, para os códigos não chegarem fora de ordem sem
 * prender conexão durante a chamada externa. Maior que o prazo dos provedores; só dura isso se o processo cair no meio.
 */
const ENVIO_EM_CURSO = "interval '60 seconds'";

/**
 * Serializa por cliente tudo o que decide qual código vale: emissão, troca de canal, desistência da troca e confirmação.
 * Sempre em transação PRÓPRIA e curta, com COMMIT antes do envio: não usa o executor de quem chama, que pode estar em
 * autocommit (a trava cairia na hora) ou numa transação aberta (a trava duraria o envio e o rollback desfaria a contagem).
 * AREA_FAMILIA fica fora: tem trava e teto por pessoa (lib/area-familia/acesso.ts).
 */
export function comTravaDoCliente<T>(clienteId: string, work: (tx: DbExecutor) => Promise<T>): Promise<T> {
  return withTransaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('kidmais:codigo-identidade:' || $1::text, 0))", [clienteId]);
    return work(tx);
  });
}

/**
 * Uso do cliente nas últimas 24 horas. O desafio da troca de canal leva a hora e os erros do desafio de origem: os dois
 * são uma emissão só, com os erros contados uma vez.
 * O erro não tem hora própria; como todo código vence em minutos, somar os desafios de 25 horas cobre qualquer erro das
 * últimas 24. Até 25/12/2026 a troca gravava a hora dela: o WhatsApp cancelado por uma dessas não conta de novo.
 */
export async function usoDeCodigosDoCliente(clienteId: string, customDb?: DbExecutor) {
  return (await executor(customDb).query<{ hora: number; dia: number; erros: number }>(
    `SELECT count(*) FILTER (WHERE criado_em > clock_timestamp() - interval '1 hour')::int AS hora,
            count(*) FILTER (WHERE criado_em > clock_timestamp() - interval '24 hours')::int AS dia,
            coalesce(sum(erros), 0)::int AS erros
       FROM (SELECT v.criado_em, max(v.tentativas) AS erros
               FROM validacoes_identidade_cliente v
              WHERE v.cliente_id = $1::uuid
                AND v.finalidade <> 'AREA_FAMILIA'
                AND v.recuperacao_solicitada_em IS NULL
                AND v.criado_em > clock_timestamp() - interval '25 hours'
                AND NOT (v.canal = 'WHATSAPP' AND v.status = 'CANCELADA' AND EXISTS (
                  SELECT 1 FROM validacoes_identidade_cliente e
                   WHERE e.cliente_id = v.cliente_id AND e.finalidade = v.finalidade AND e.canal = 'EMAIL'
                     AND e.criado_em > v.criado_em AND e.criado_em <= v.codigo_expira_em
                     AND e.ultimo_envio_em IS NOT NULL AND e.tentativas >= v.tentativas
                     AND NOT EXISTS (
                       SELECT 1 FROM validacoes_identidade_cliente w
                        WHERE w.cliente_id = e.cliente_id AND w.finalidade = e.finalidade AND w.canal = 'WHATSAPP'
                          AND w.criado_em = e.criado_em)))
              GROUP BY v.finalidade, v.criado_em) emissoes`,
    [clienteId],
  )).rows[0];
}

/** Já existe código mais novo da mesma finalidade (que não falhou nem foi trocado)? Vale até se ele já foi usado. */
export async function temCodigoMaisNovo(validacaoId: string, customDb?: DbExecutor): Promise<boolean> {
  return (await executor(customDb).query(
    `SELECT 1 FROM validacoes_identidade_cliente v
       JOIN validacoes_identidade_cliente n
         ON n.cliente_id = v.cliente_id AND n.finalidade = v.finalidade AND n.criado_em > v.criado_em
      WHERE v.id = $1::uuid AND n.status <> 'CANCELADA' AND n.recuperacao_solicitada_em IS NULL
      LIMIT 1`,
    [validacaoId],
  )).rows.length > 0;
}

/**
 * Emissão de um código: confere envio em curso e tetos e, só se admitida, cancela o pendente anterior e grava o novo.
 * Recusada, não grava nada e o código anterior segue valendo.
 */
export async function abrirDesafio(
  input: CreateDesafioIdentidadeInput & { finalidade: ValidacaoIdentidadeRecord["finalidade"] },
  limites: LimitesPorCliente,
): Promise<ValidacaoIdentidadeRecord | "LIMITE" | "ENVIANDO"> {
  return comTravaDoCliente(input.clienteId, async (tx) => {
    const emCurso = await tx.query(
      `SELECT 1 FROM validacoes_identidade_cliente
        WHERE cliente_id = $1::uuid AND finalidade = $2 AND status = 'PENDENTE' AND ultimo_envio_em IS NULL
          AND atualizado_em > clock_timestamp() - ${ENVIO_EM_CURSO} LIMIT 1`,
      [input.clienteId, input.finalidade],
    );
    if (emCurso.rows.length) return "ENVIANDO";
    const uso = await usoDeCodigosDoCliente(input.clienteId, tx);
    if (uso.hora >= limites.porHora || uso.dia >= limites.porDia || uso.erros >= limites.errosPorDia) return "LIMITE";
    await tx.query(
      "UPDATE validacoes_identidade_cliente SET status = 'CANCELADA' WHERE cliente_id = $1::uuid AND finalidade = $2 AND status = 'PENDENTE'",
      [input.clienteId, input.finalidade],
    );
    return criarDesafioIdentidade(input, tx);
  });
}

/**
 * Troca de canal: cancela o desafio de origem e grava o novo no lugar, com os erros, envios e a hora dele. Devolve null se
 * a origem já não era o código corrente deste cliente (pedido mais novo, outro clique, código usado ou cadastro mesclado).
 * O envio é gasto na origem ANTES da chamada externa: se ele falhar com resultado incerto e a origem reabrir, fica gasto.
 */
export async function trocarDesafio(
  origemId: string,
  input: CreateDesafioIdentidadeInput & { finalidade: ValidacaoIdentidadeRecord["finalidade"] },
): Promise<ValidacaoIdentidadeRecord | null> {
  return comTravaDoCliente(input.clienteId, async (tx) => {
    if (await temCodigoMaisNovo(origemId, tx)) return null;
    const { rows } = await tx.query<ValidacaoIdentidadeRow>(
      `UPDATE validacoes_identidade_cliente
          SET status = 'CANCELADA', envios = envios + 1
        WHERE id = $1::uuid AND cliente_id = $2::uuid AND finalidade = $3 AND status = 'PENDENTE' AND envios < max_envios
        RETURNING ${validacaoColumns}`,
      [origemId, input.clienteId, input.finalidade],
    );
    if (!rows[0]) return null;
    const { tentativas, envios, maxTentativas, maxEnvios, criadoEm } = mapValidacao(rows[0]);
    // O envio gasto acima é o que `registrarEnvioOtp` soma no desafio novo.
    return criarDesafioIdentidade({ ...input, tentativas, envios: envios - 1, maxTentativas, maxEnvios, criadoEm }, tx);
  });
}

/** O envio da troca falhou: a origem só volta a valer se o desafio da troca ainda era o código corrente. */
export async function desfazerTroca(
  troca: { clienteId: string; origemId: string; novoId: string },
): Promise<ValidacaoIdentidadeRecord | null> {
  return comTravaDoCliente(troca.clienteId, async (tx) =>
    (await cancelarValidacaoPendente(troca.novoId, tx)) ? reabrirValidacaoCancelada(troca.origemId, tx) : null);
}

export async function registrarEnvioOtp(
  validacaoId: string,
  customDb?: DbExecutor,
): Promise<ValidacaoIdentidadeRecord | null> {
  const result = await executor(customDb).query<ValidacaoIdentidadeRow>(
    `UPDATE validacoes_identidade_cliente
        SET envios = envios + 1,
            ultimo_envio_em = now()
      WHERE id = $1::uuid
        AND status = 'PENDENTE'
        AND envios < max_envios
      RETURNING ${validacaoColumns}`,
    [validacaoId],
  );

  return result.rows[0] ? mapValidacao(result.rows[0]) : null;
}

/**
 * Encerra um desafio ainda pendente (reserva por e-mail): o código do WhatsApp deixa de valer quando o do e-mail nasce.
 * Só sai de PENDENTE; confirmado, consumido ou bloqueado não muda. Concorrência: só uma chamada vence.
 */
export async function cancelarValidacaoPendente(
  validacaoId: string,
  customDb?: DbExecutor,
): Promise<ValidacaoIdentidadeRecord | null> {
  const result = await executor(customDb).query<ValidacaoIdentidadeRow>(
    `UPDATE validacoes_identidade_cliente
        SET status = 'CANCELADA'
      WHERE id = $1::uuid
        AND status = 'PENDENTE'
      RETURNING ${validacaoColumns}`,
    [validacaoId],
  );

  return result.rows[0] ? mapValidacao(result.rows[0]) : null;
}

/**
 * Reserva por e-mail (P2 do Astra, 12/11): quando o envio pelo e-mail falha, o desafio do WhatsApp que acabou de ser
 * cancelado volta a valer. Só reabre o que ainda pode ser pendente (sem prova, sem consumo, código não expirado).
 */
export async function reabrirValidacaoCancelada(
  validacaoId: string,
  customDb?: DbExecutor,
): Promise<ValidacaoIdentidadeRecord | null> {
  const result = await executor(customDb).query<ValidacaoIdentidadeRow>(
    `UPDATE validacoes_identidade_cliente
        SET status = 'PENDENTE'
      WHERE id = $1::uuid
        AND status = 'CANCELADA'
        AND codigo_expira_em > now()
        AND confirmado_em IS NULL
        AND token_prova_hash IS NULL
        AND consumido_em IS NULL
        AND recuperacao_solicitada_em IS NULL
      RETURNING ${validacaoColumns}`,
    [validacaoId],
  );

  return result.rows[0] ? mapValidacao(result.rows[0]) : null;
}

export async function buscarValidacaoPorId(
  validacaoId: string,
  customDb?: DbExecutor,
): Promise<ValidacaoIdentidadeRecord | null> {
  const result = await executor(customDb).query<ValidacaoIdentidadeRow>(
    `SELECT ${validacaoColumns}
       FROM validacoes_identidade_cliente
      WHERE id = $1::uuid
      LIMIT 1`,
    [validacaoId],
  );

  return result.rows[0] ? mapValidacao(result.rows[0]) : null;
}

/**
 * Busca uma prova pelo hash independentemente de já ter sido consumida.
 * Uso interno para idempotência de fluxos transacionais.
 */
export async function buscarValidacaoPorTokenHash(
  tokenProvaHash: string,
  customDb?: DbExecutor,
): Promise<ValidacaoIdentidadeRecord | null> {
  const result = await executor(customDb).query<ValidacaoIdentidadeRow>(
    `SELECT ${validacaoColumns}
       FROM validacoes_identidade_cliente
      WHERE token_prova_hash = $1
      LIMIT 1`,
    [tokenProvaHash],
  );

  return result.rows[0] ? mapValidacao(result.rows[0]) : null;
}

export async function buscarProvaConfirmadaPorTokenHash(
  tokenProvaHash: string,
  customDb?: DbExecutor,
): Promise<ValidacaoIdentidadeRecord | null> {
  const result = await executor(customDb).query<ValidacaoIdentidadeRow>(
    `SELECT ${validacaoColumns}
       FROM validacoes_identidade_cliente
      WHERE token_prova_hash = $1
        AND status = 'CONFIRMADA'
        AND confirmado_em IS NOT NULL
        AND consumido_em IS NULL
        AND prova_expira_em > now()
      LIMIT 1`,
    [tokenProvaHash],
  );

  return result.rows[0] ? mapValidacao(result.rows[0]) : null;
}

export async function confirmarValidacao(
  input: ConfirmarValidacaoInput,
  customDb?: DbExecutor,
): Promise<ValidacaoIdentidadeRecord | null> {
  const result = await executor(customDb).query<ValidacaoIdentidadeRow>(
    `UPDATE validacoes_identidade_cliente
        SET status = 'CONFIRMADA',
            codigo_hash = NULL,
            codigo_expira_em = NULL,
            confirmado_em = now(),
            token_prova_hash = $2,
            prova_expira_em = $3::timestamptz
      WHERE id = $1::uuid
        AND status = 'PENDENTE'
        AND codigo_expira_em > now()
        AND tentativas < max_tentativas
      RETURNING ${validacaoColumns}`,
    [
      input.validacaoId,
      input.tokenProvaHash,
      input.provaExpiraEm,
    ],
  );

  return result.rows[0] ? mapValidacao(result.rows[0]) : null;
}

export async function registrarTentativaInvalida(
  validacaoId: string,
  customDb?: DbExecutor,
): Promise<ValidacaoIdentidadeRecord | null> {
  const result = await executor(customDb).query<ValidacaoIdentidadeRow>(
    `UPDATE validacoes_identidade_cliente
        SET tentativas = tentativas + 1,
            status = CASE
              WHEN tentativas + 1 >= max_tentativas
                THEN 'BLOQUEADA'
              ELSE status
            END
      WHERE id = $1::uuid
        AND status = 'PENDENTE'
        AND tentativas < max_tentativas
      RETURNING ${validacaoColumns}`,
    [validacaoId],
  );

  return result.rows[0] ? mapValidacao(result.rows[0]) : null;
}

/** Mantido para o fluxo existente de Fechamento. */
export async function consumirProvaIdentidade(
  input: ConsumirProvaIdentidadeInput,
  customDb?: DbExecutor,
): Promise<ValidacaoIdentidadeRecord | null> {
  const result = await executor(customDb).query<ValidacaoIdentidadeRow>(
    `UPDATE validacoes_identidade_cliente
        SET status = 'CONSUMIDA',
            consumido_em = now(),
            consumido_por_fechamento_id = $2::uuid
      WHERE token_prova_hash = $1
        AND finalidade = 'FECHAMENTO_PUBLICO'
        AND status = 'CONFIRMADA'
        AND consumido_em IS NULL
        AND prova_expira_em > now()
      RETURNING ${validacaoColumns}`,
    [
      input.tokenProvaHash,
      input.fechamentoId,
    ],
  );

  return result.rows[0] ? mapValidacao(result.rows[0]) : null;
}

export async function consumirProvaIdentidadeParaContrato(
  input: ConsumirProvaIdentidadeContratoInput,
  customDb?: DbExecutor,
): Promise<ValidacaoIdentidadeRecord | null> {
  const result = await executor(customDb).query<ValidacaoIdentidadeRow>(
    `UPDATE validacoes_identidade_cliente
        SET status = 'CONSUMIDA',
            consumido_em = now(),
            consumido_por_contrato_versao_id = $2::uuid
      WHERE token_prova_hash = $1
        AND finalidade = 'CONTRATO_ACEITE'
        AND status = 'CONFIRMADA'
        AND consumido_em IS NULL
        AND prova_expira_em > now()
      RETURNING ${validacaoColumns}`,
    [
      input.tokenProvaHash,
      input.contratoVersaoId,
    ],
  );

  return result.rows[0] ? mapValidacao(result.rows[0]) : null;
}

export async function criarRecuperacaoPendente(
  clienteId: string,
  customDb?: DbExecutor,
): Promise<ValidacaoIdentidadeRecord> {
  const exec = executor(customDb);

  const existente = await exec.query<ValidacaoIdentidadeRow>(
    `SELECT ${validacaoColumns}
       FROM validacoes_identidade_cliente
      WHERE cliente_id = $1::uuid
        AND finalidade = 'FECHAMENTO_PUBLICO'
        AND status = 'RECUPERACAO_PENDENTE'
      ORDER BY criado_em DESC
      LIMIT 1`,
    [clienteId],
  );

  if (existente.rows[0]) return mapValidacao(existente.rows[0]);

  const result = await exec.query<ValidacaoIdentidadeRow>(
    `INSERT INTO validacoes_identidade_cliente (
       cliente_id,
       finalidade,
       canal,
       status,
       recuperacao_solicitada_em
     ) VALUES (
       $1::uuid,
       'FECHAMENTO_PUBLICO',
       NULL,
       'RECUPERACAO_PENDENTE',
       now()
     )
     RETURNING ${validacaoColumns}`,
    [clienteId],
  );

  return mapValidacao(result.rows[0]);
}
