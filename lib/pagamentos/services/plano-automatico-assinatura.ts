import type { DbExecutor } from '../../db/contracts';
import { registrarAuditoria } from '../../clientes/repositories';
import { buscarContratoPorFechamentoId, buscarVersaoCorrente } from '../../contratos/repositories';
import { buscarFechamentoPorId } from '../../fechamentos/repositories';
import { buscarPagamentoPorFechamentoId } from '../repositories';
import { dinheiroParaCentavos } from './financeiro-core';
import { criarPagamentoAutomaticoNaTransacao } from './pagamento.service';
import { derivarPlanoAutomatico, type ResultadoPlanoAutomatico } from './plano-automatico';

/**
 * Plano financeiro automático na assinatura (D-FA-1..4, 07/12/2026).
 *
 * Chave PLANO_FINANCEIRO_AUTOMATICO_ENABLED: só o valor exato "true" liga (mesmo padrão de FECHAMENTO_NEGOCIADO_ENABLED;
 * documentada em ENV_PRODUCAO_EXEMPLO.txt). Desligada, a assinatura fica como antes: o plano só nasce no botão
 * "Criar plano financeiro". A rotina do legado (scripts/plano-financeiro-legado.cjs) não depende da chave: ela só grava
 * com a autorização explícita do comando.
 */
export function planoFinanceiroAutomaticoLigado(env: Record<string, string | undefined> = process.env) {
  return env.PLANO_FINANCEIRO_AUTOMATICO_ENABLED === 'true';
}

export const ORIGEM_PLANO_AUTOMATICO = 'PLANO_FINANCEIRO_AUTOMATICO';
export type GatilhoPlanoAutomatico = 'ASSINATURA_OTP' | 'ASSINATURA_PAPEL_CLIENTE' | 'ROTINA_LEGADO';

/** Data civil (AAAA-MM-DD) de um instante em Brasília. */
export function dataCivilBrasilia(instante: Date | string) {
  const data = instante instanceof Date ? instante : new Date(instante);
  if (Number.isNaN(data.getTime())) throw new Error('Instante inválido.');
  const partes = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(data);
  const parte = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === tipo)?.value ?? '';
  return `${parte('year')}-${parte('month')}-${parte('day')}`;
}

export type MotivoNaoElegivel = 'FECHAMENTO_NAO_ENCONTRADO' | 'CONTRATO_IMPORTADO' | 'CONTRATO_NAO_ASSINADO' | 'PAGAMENTO_EXISTENTE' | 'STATUS_FECHAMENTO';

export type AvaliacaoPlanoAutomatico =
  | { elegivel: false; motivo: MotivoNaoElegivel; mensagem: string; contratoId: string | null; clienteId: string | null }
  | {
    elegivel: true;
    contratoId: string;
    clienteId: string | null;
    forma: unknown;
    totalCentavos: number;
    dataFesta: string;
    derivacao: ResultadoPlanoAutomatico;
  };

/**
 * Só LEITURA, sem trava (serve também para a listagem do legado em transação READ ONLY). Elegível = contrato nativo
 * assinado, versão corrente ASSINADA, fechamento em CONTRATO_ASSINADO e NENHUM pagamento em nenhuma versão.
 */
export async function avaliarPlanoAutomatico(tx: DbExecutor, fechamentoId: string, dataReferencia: string): Promise<AvaliacaoPlanoAutomatico> {
  const fechamento = await buscarFechamentoPorId(fechamentoId, tx);
  if (!fechamento) return { elegivel: false, motivo: 'FECHAMENTO_NAO_ENCONTRADO', mensagem: 'Fechamento não encontrado.', contratoId: null, clienteId: null };
  const clienteId = fechamento.clienteId ?? null;
  const contrato = await buscarContratoPorFechamentoId(fechamentoId, tx);
  const naoElegivel = (motivo: MotivoNaoElegivel, mensagem: string): AvaliacaoPlanoAutomatico =>
    ({ elegivel: false, motivo, mensagem, contratoId: contrato?.id ?? null, clienteId });
  if (fechamento.origemFechamento === 'IMPORTACAO_HISTORICA') return naoElegivel('CONTRATO_IMPORTADO', 'Contrato histórico importado: o caminho é "Conferir pagamentos".');
  if (!contrato || contrato.status !== 'ASSINADO') return naoElegivel('CONTRATO_NAO_ASSINADO', 'Contrato não está assinado.');
  const importado = (await tx.query<{ importado: boolean }>(
    `SELECT CASE WHEN to_regclass('public.contrato_importacoes') IS NULL THEN false
             ELSE EXISTS (SELECT 1 FROM public.contrato_importacoes WHERE contrato_id = $1::uuid) END AS importado`,
    [contrato.id],
  )).rows[0]?.importado === true;
  if (importado) return naoElegivel('CONTRATO_IMPORTADO', 'Contrato importado: o caminho é "Conferir pagamentos".');
  if (await buscarPagamentoPorFechamentoId(fechamentoId, tx)) return naoElegivel('PAGAMENTO_EXISTENTE', 'O contrato já tem plano financeiro.');
  if (fechamento.status !== 'CONTRATO_ASSINADO') return naoElegivel('STATUS_FECHAMENTO', `Fechamento em ${fechamento.status}.`);
  const versao = await buscarVersaoCorrente(contrato.id, tx);
  if (!versao || versao.status !== 'ASSINADA' || versao.numeroVersao !== contrato.versaoAtual) {
    return naoElegivel('CONTRATO_NAO_ASSINADO', 'A versão corrente do contrato não está assinada.');
  }
  const comercial = versao.snapshot.comercial;
  const forma = comercial.condicaoPagamento?.forma ?? comercial.formaPagamentoPretendida;
  const dataFesta = versao.snapshot.evento.data;
  let totalCentavos = Number.NaN;
  try { totalCentavos = dinheiroParaCentavos(Number(comercial.valorFinalContrato), 'valorFinalContrato'); } catch { /* a derivação recusa com VALOR_INVALIDO */ }
  const derivacao = derivarPlanoAutomatico({ forma, aprovada: comercial.condicaoPagamento?.aprovada ?? null, totalCentavos, dataReferencia, dataFesta });
  return { elegivel: true, contratoId: contrato.id, clienteId, forma, totalCentavos, dataFesta, derivacao };
}

export type ResultadoPlanoAutomaticoNaAssinatura =
  | { criado: true; pagamentoId: string; regra: string }
  | { criado: false; motivo: string; mensagem: string };

/** `autorizacao`: só a rotina do legado (registro da autorização de dados), gravada na marca do PAGAMENTO_CRIADO. */
export type PedidoPlanoAutomatico = { fechamentoId: string; dataReferencia: string; gatilho: GatilhoPlanoAutomatico; autorizacao?: string };
type ContextoPlanoAutomatico = { requestId?: string | null; ip?: string | null; userAgent?: string | null };

const SAVEPOINT = 'kidmais_plano_financeiro_automatico';
const SAVEPOINT_AUDITORIA = 'kidmais_plano_financeiro_automatico_auditoria';

function codigoDoErro(erro: unknown) {
  const code = (erro as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? code : 'ERRO_INESPERADO';
}

/**
 * Cria o plano dentro da transação de quem chama, isolado num SAVEPOINT: qualquer recusa ou erro (inclusive erro do
 * PostgreSQL, que abortaria a transação) volta ao savepoint e a assinatura segue sem plano, como antes. Tudo o que pode
 * falhar acontece DEPOIS do SAVEPOINT: criação do pagamento, fechamento → AGUARDANDO_PAGAMENTO, baixa do sinal da
 * pré-reserva e eventual fechamento → CONFIRMADO; o ROLLBACK TO SAVEPOINT desfaz tudo isso junto.
 *
 * Pré-condição (KD114): quem chama já segura empresa → configuração da agenda → fechamento → contrato → versão.
 * A criação exige a trava da configuração (fail-closed) e não toma nenhuma em ordem inversa.
 *
 * Idempotente: com pagamento em qualquer versão, ou fechamento fora de CONTRATO_ASSINADO, não faz nada.
 * Recusa e erro ficam na auditoria (PLANO_FINANCEIRO_AUTOMATICO_NAO_CRIADO, ator SISTEMA, entidade FECHAMENTO) num
 * savepoint próprio e no log só com o código (sem dado pessoal).
 */
export async function criarPlanoFinanceiroAutomatico(
  tx: DbExecutor,
  pedido: PedidoPlanoAutomatico,
  contexto: ContextoPlanoAutomatico = {},
): Promise<ResultadoPlanoAutomaticoNaAssinatura> {
  let clienteId: string | null = null;
  let falha: { motivo: string; mensagem: string; auditar: boolean };
  await tx.query(`SAVEPOINT ${SAVEPOINT}`);
  try {
    const avaliacao = await avaliarPlanoAutomatico(tx, pedido.fechamentoId, pedido.dataReferencia);
    clienteId = avaliacao.clienteId;
    if (!avaliacao.elegivel) {
      // Fora do escopo (importado, já tem plano, outro status): nada a registrar.
      falha = { motivo: avaliacao.motivo, mensagem: avaliacao.mensagem, auditar: false };
    } else if (!avaliacao.derivacao.ok) {
      falha = { motivo: avaliacao.derivacao.motivo, mensagem: avaliacao.derivacao.mensagem, auditar: true };
    } else {
      const criado = await criarPagamentoAutomaticoNaTransacao(
        tx,
        { fechamentoId: pedido.fechamentoId, plano: avaliacao.derivacao.plano },
        { origem: ORIGEM_PLANO_AUTOMATICO, ...contexto },
        {
          gatilho: pedido.gatilho, regra: avaliacao.derivacao.regra, dataReferencia: pedido.dataReferencia,
          ...(pedido.autorizacao ? { autorizacao: pedido.autorizacao } : {}),
        },
      );
      if (criado.reutilizado) {
        falha = { motivo: 'PAGAMENTO_EXISTENTE', mensagem: 'O contrato já tinha plano financeiro.', auditar: false };
      } else {
        await tx.query(`RELEASE SAVEPOINT ${SAVEPOINT}`);
        return { criado: true, pagamentoId: criado.detalhe.pagamento.id, regra: avaliacao.derivacao.regra };
      }
    }
  } catch (erro) {
    falha = { motivo: codigoDoErro(erro), mensagem: erro instanceof Error ? erro.message.slice(0, 300) : 'Erro inesperado.', auditar: true };
  }
  // Recusa ou erro: desfaz tudo o que a criação fez (pagamento, parcelas, status do fechamento, sinal, reserva).
  await tx.query(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`);
  await tx.query(`RELEASE SAVEPOINT ${SAVEPOINT}`);
  if (falha.auditar) await registrarFalha(tx, pedido, clienteId, falha, contexto);
  return { criado: false, motivo: falha.motivo, mensagem: falha.mensagem };
}

async function registrarFalha(
  tx: DbExecutor,
  pedido: PedidoPlanoAutomatico,
  clienteId: string | null,
  falha: { motivo: string; mensagem: string },
  contexto: ContextoPlanoAutomatico,
) {
  console.warn(`[plano-financeiro-automatico] não criado: fechamento=${pedido.fechamentoId} gatilho=${pedido.gatilho} motivo=${falha.motivo}`);
  await tx.query(`SAVEPOINT ${SAVEPOINT_AUDITORIA}`);
  try {
    await registrarAuditoria({
      clienteId,
      atorTipo: 'SISTEMA',
      usuarioId: null,
      acao: 'PLANO_FINANCEIRO_AUTOMATICO_NAO_CRIADO',
      entidadeTipo: 'FECHAMENTO',
      entidadeId: pedido.fechamentoId,
      dadosDepois: { gatilho: pedido.gatilho, dataReferencia: pedido.dataReferencia, motivo: falha.motivo, mensagem: falha.mensagem },
      origem: ORIGEM_PLANO_AUTOMATICO,
      requestId: contexto.requestId ?? null,
      ip: contexto.ip ?? null,
      userAgent: contexto.userAgent ?? null,
    }, tx);
    await tx.query(`RELEASE SAVEPOINT ${SAVEPOINT_AUDITORIA}`);
  } catch {
    // A auditoria da recusa nunca derruba a assinatura: o log acima já tem o código.
    await tx.query(`ROLLBACK TO SAVEPOINT ${SAVEPOINT_AUDITORIA}`);
    await tx.query(`RELEASE SAVEPOINT ${SAVEPOINT_AUDITORIA}`);
  }
}
