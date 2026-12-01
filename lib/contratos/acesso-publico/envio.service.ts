import type { DbExecutor } from '../../db/contracts.ts';
import { withTransaction } from '../../db/postgres.ts';
import { consultarSessao } from '../../autenticacao/service.ts';
import { contratoDoTenant } from '../services/administrativo.service.ts';
import { ContratoServiceError } from '../services/errors.ts';
import { acessoPublicoInstalado, liberacoesDaVersao, ativa, comRetrySerializacao, PENDENTE_EXPIRA_S, ENVIANDO_INCERTO_S } from './liberacoes.ts';
import { linkAcesso, parametrosMensagem } from './liberacao.ts';
import { envioLigado } from './disponibilidade.ts';

/**
 * Envio MANUAL do link de assinatura (fase 3, 101). Três transações curtas e a chamada ao provedor fora delas:
 *   1. reserva  — sessão/tenant; fechamento → contrato → fluxo → liberação (FOR UPDATE); recuperação preguiçosa;
 *                 idempotência pela chave do clique; um em curso por liberação; quota; grava PENDENTE; COMMIT;
 *   2. claim    — mesma ordem de locks; recuperação (inclusive a expiração do PRÓPRIO pendente); revalida elegibilidade
 *                 e quota; marca ENVIANDO com despachado_em; COMMIT antes da chamada externa;
 *   3. provedor — ACEITO | RECUSADO | INCERTO (exceção ou tempo esgotado = INCERTO; nada é reenviado sozinho);
 *   4. resultado— grava o resultado só a partir de ENVIANDO.
 * Todo tempo é o relógio do banco (clock_timestamp()) lido DEPOIS dos locks. Logs e erros sem CPF, OTP, token ou texto.
 * Cada transação curta (1, 2 e 4) repete sozinha em 40001/40P01 (comRetrySerializacao, até 3 vezes; esgotado = 409
 * recuperável). A chamada ao provedor (3) nunca está dentro de uma repetição: seu resultado é reaproveitado em 4.
 */
export type ResultadoProvedor = { tipo: 'ACEITO'; mensagemId: string } | { tipo: 'RECUSADO'; codigo: string } | { tipo: 'INCERTO' };
export interface EnviadorLinkContrato {
  enviar(entrada: { destino: string; parametros: readonly [string, string, string]; chave: string }): Promise<ResultadoProvedor>;
}

export const INTERVALO_MINIMO_S = 60;
export const TETO_24H = 5;
export { PENDENTE_EXPIRA_S, ENVIANDO_INCERTO_S };


const recusar = (codigo: 'ACESSO_PUBLICO_ENVIO_DESLIGADO' | 'ACESSO_PUBLICO_ENVIO_RECUSADO', mensagem: string, motivo?: string): never => {
  throw new ContratoServiceError(codigo, mensagem, 409, motivo ? { motivo } : undefined);
};

async function travarEscopo(tx: DbExecutor, contratoId: string, fechamentoId: string, empresaId: string) {
  if (!(await tx.query('SELECT id FROM public.fechamentos WHERE id = $1 AND empresa_id = $2::uuid FOR UPDATE', [fechamentoId, empresaId])).rows[0]) recusar('ACESSO_PUBLICO_ENVIO_RECUSADO', 'Contrato não encontrado.');
  await tx.query('SELECT id FROM public.contratos WHERE id = $1 FOR UPDATE', [contratoId]);
  await tx.query('SELECT contrato_id FROM public.contrato_fluxos WHERE contrato_id = $1 FOR UPDATE', [contratoId]);
}

/** Pendentes manuais vencidos viram ABANDONADO (nunca enviados); ENVIANDO sem resultado vira INCERTO. */
async function recuperar(tx: DbExecutor, liberacaoId: string) {
  await tx.query(`UPDATE public.contrato_acesso_envios SET estado = 'INCERTO', resultado_em = clock_timestamp(), motivo = 'SEM_RESULTADO'
      WHERE liberacao_id = $1 AND estado = 'ENVIANDO' AND despachado_em < clock_timestamp() - make_interval(secs => $2)`, [liberacaoId, ENVIANDO_INCERTO_S]);
  await tx.query(`UPDATE public.contrato_acesso_envios SET estado = 'ABANDONADO', motivo = 'SEM_CLAIM'
      WHERE liberacao_id = $1 AND estado = 'PENDENTE' AND reservado_em < clock_timestamp() - make_interval(secs => $2)`, [liberacaoId, PENDENTE_EXPIRA_S]);
}

/** Quota por consumo efetivo: a reserva em curso + os despachos (ENVIANDO/ACEITO/INCERTO) nas últimas 24 h. */
async function semCapacidade(tx: DbExecutor, liberacaoId: string, excluir: string | null) {
  const r = (await tx.query<{ dia: number; intervalo: boolean }>(`SELECT
      count(*) FILTER (WHERE estado = 'PENDENTE' OR (estado IN ('ENVIANDO','ACEITO','INCERTO') AND despachado_em > clock_timestamp() - interval '24 hours'))::int AS dia,
      coalesce(bool_or(despachado_em > clock_timestamp() - make_interval(secs => $3)), false) AS intervalo
    FROM public.contrato_acesso_envios WHERE liberacao_id = $1 AND id IS DISTINCT FROM $2::uuid`, [liberacaoId, excluir, INTERVALO_MINIMO_S])).rows[0];
  if (r.dia >= TETO_24H) return 'TETO_24H';
  if (r.intervalo) return 'INTERVALO';
  return null;
}

async function elegivel(tx: DbExecutor, liberacaoId: string) {
  return (await tx.query(`SELECT 1 FROM public.contrato_liberacoes l JOIN public.contrato_edicoes e ON e.contrato_versao_id = l.versao_id JOIN public.contratos k ON k.id = l.contrato_id
      WHERE l.id = $1 AND l.revogado_em IS NULL AND l.encerrada_em IS NULL AND e.estado = 'AGUARDANDO_CLIENTE' AND k.status <> 'CANCELADO'`, [liberacaoId])).rows.length > 0;
}

export async function enviarLinkContrato(
  versaoId: string, input: { chaveCliente: string }, token: string,
  ctx: { origemPublica: string; requestId: string }, empresaSolicitada: string | null, enviador: EnviadorLinkContrato | null,
) {
  if (!envioLigado() || !enviador) recusar('ACESSO_PUBLICO_ENVIO_DESLIGADO', 'O envio do link pelo WhatsApp ainda não está disponível. Use "Abrir página do cliente" e copie o endereço.');
  // 1. Reserva.
  const reserva = await comRetrySerializacao(() => withTransaction(async (tx) => {
    const s = await consultarSessao(token, tx, true);
    const { contrato, empresaAutorizada } = await contratoDoTenant(tx, s, versaoId, empresaSolicitada);
    if (!(await acessoPublicoInstalado(tx))) recusar('ACESSO_PUBLICO_ENVIO_DESLIGADO', 'O envio do link ainda não está disponível neste ambiente.');
    await travarEscopo(tx, contrato.id, contrato.fechamento_id, empresaAutorizada);
    const lib = (await liberacoesDaVersao(tx, versaoId, true)).find(ativa);
    if (!lib) recusar('ACESSO_PUBLICO_ENVIO_RECUSADO', 'Libere o contrato para o cliente antes de enviar o link.', 'SEM_LIBERACAO');
    await recuperar(tx, lib!.id);
    const chave = `M:${lib!.id}:${input.chaveCliente}`;
    const repetido = (await tx.query<{ id: string; estado: string }>('SELECT id, estado FROM public.contrato_acesso_envios WHERE chave_logica = $1', [chave])).rows[0];
    if (repetido) return { envioId: repetido.id, estado: repetido.estado, repetido: true as const };
    if (!(await elegivel(tx, lib!.id))) recusar('ACESSO_PUBLICO_ENVIO_RECUSADO', 'Esta versão não está aguardando o cliente.', 'NAO_ELEGIVEL');
    if ((await tx.query("SELECT 1 FROM public.contrato_acesso_envios WHERE liberacao_id = $1 AND estado IN ('PENDENTE','ENVIANDO')", [lib!.id])).rows.length)
      recusar('ACESSO_PUBLICO_ENVIO_RECUSADO', 'Já existe um envio em andamento.', 'EM_CURSO');
    const sem = await semCapacidade(tx, lib!.id, null);
    if (sem) recusar('ACESSO_PUBLICO_ENVIO_RECUSADO', sem === 'TETO_24H' ? 'Limite de 5 envios em 24 horas atingido.' : 'Aguarde um minuto antes de reenviar.', sem);
    const id = (await tx.query<{ id: string }>(`INSERT INTO public.contrato_acesso_envios (empresa_id, liberacao_id, chave_logica, estado, solicitado_por)
        VALUES ($1, $2, $3, 'PENDENTE', $4) RETURNING id`, [empresaAutorizada, lib!.id, chave, s.usuario_id])).rows[0].id;
    return { envioId: id, estado: 'PENDENTE', repetido: false as const, contratoId: contrato.id, fechamentoId: contrato.fechamento_id, empresaId: empresaAutorizada, liberacaoId: lib!.id };
  }));
  if (reserva.repetido) return { envioId: reserva.envioId, estado: reserva.estado, repetido: true };
  // 2. Claim (com os dados do destino lidos sob os locks).
  const despacho = await comRetrySerializacao(() => withTransaction(async (tx) => {
    await travarEscopo(tx, reserva.contratoId, reserva.fechamentoId, reserva.empresaId);
    await tx.query('SELECT id FROM public.contrato_liberacoes WHERE id = $1 FOR UPDATE', [reserva.liberacaoId]);
    await recuperar(tx, reserva.liberacaoId);
    const e = (await tx.query<{ estado: string }>('SELECT estado FROM public.contrato_acesso_envios WHERE id = $1 FOR UPDATE', [reserva.envioId])).rows[0];
    if (e?.estado !== 'PENDENTE' || !(await elegivel(tx, reserva.liberacaoId)) || await semCapacidade(tx, reserva.liberacaoId, reserva.envioId)) return null;
    const dados = (await tx.query<{ destino: string | null; nome: string; empresa: string }>(`SELECT coalesce(nullif(c.whatsapp, ''), nullif(c.telefone, '')) AS destino,
        v.snapshot->'contratante'->>'nomeCompleto' AS nome, em.nome AS empresa
      FROM public.contrato_versoes v JOIN public.clientes c ON c.id = (v.snapshot->'contratante'->>'clienteId')::uuid JOIN public.empresas em ON em.id = $2
      WHERE v.id = $1`, [versaoId, reserva.empresaId])).rows[0];
    if (!dados?.destino) {
      await tx.query("UPDATE public.contrato_acesso_envios SET estado = 'CANCELADO', motivo = 'SEM_DESTINO' WHERE id = $1", [reserva.envioId]);
      return { semDestino: true as const };
    }
    await tx.query("UPDATE public.contrato_acesso_envios SET estado = 'ENVIANDO', despachado_em = clock_timestamp() WHERE id = $1 AND estado = 'PENDENTE'", [reserva.envioId]);
    return { destino: dados.destino, parametros: parametrosMensagem({ primeiroNome: dados.nome ?? '', empresa: dados.empresa, link: linkAcesso(ctx.origemPublica, reserva.contratoId) }) };
  }));
  if (!despacho) return { envioId: reserva.envioId, estado: 'CANCELADO_ANTES_DO_ENVIO', repetido: false };
  if ('semDestino' in despacho) recusar('ACESSO_PUBLICO_ENVIO_RECUSADO', 'O cliente não tem WhatsApp ou telefone cadastrado.', 'SEM_DESTINO');
  // 3. Provedor, fora de transação.
  let r: ResultadoProvedor;
  try { r = await enviador!.enviar({ destino: despacho.destino!, parametros: despacho.parametros!, chave: reserva.envioId }); }
  catch { r = { tipo: 'INCERTO' }; }
  // 4. Resultado.
  await comRetrySerializacao(() => withTransaction((tx) => tx.query(`UPDATE public.contrato_acesso_envios SET estado = $2, resultado_em = clock_timestamp(),
      aceito_em = CASE WHEN $2 = 'ACEITO' THEN clock_timestamp() END, provedor_mensagem_id = $3, erro_codigo = $4
    WHERE id = $1 AND estado = 'ENVIANDO'`, [reserva.envioId, r.tipo, r.tipo === 'ACEITO' ? r.mensagemId.slice(0, 200) : null, r.tipo === 'RECUSADO' ? r.codigo.slice(0, 80) : null])));
  return { envioId: reserva.envioId, estado: r.tipo, repetido: false };
}

export { enviadorConfigurado, envioLigado } from './disponibilidade.ts';
