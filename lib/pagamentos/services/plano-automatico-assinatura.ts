import type { DbExecutor } from '../../db/contracts';
import { registrarAuditoria } from '../../clientes/repositories';
import { buscarContratoPorFechamentoId, buscarVersaoCorrente } from '../../contratos/repositories';
import { buscarFechamentoPorId, buscarFechamentoPorIdParaAtualizacao } from '../../fechamentos/repositories';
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

export type MotivoNaoElegivel = 'FECHAMENTO_NAO_ENCONTRADO' | 'CONTRATO_IMPORTADO' | 'CONTRATO_NAO_ASSINADO' | 'PAGAMENTO_EXISTENTE' | 'STATUS_FECHAMENTO' | 'FESTA_PASSADA';

export type AvaliacaoPlanoAutomatico =
  | { elegivel: false; motivo: MotivoNaoElegivel; mensagem: string; contratoId: string | null; clienteId: string | null }
  | {
    elegivel: true;
    contratoId: string;
    versaoId: string;
    clienteId: string | null;
    forma: unknown;
    totalCentavos: number;
    dataFesta: string;
    derivacao: ResultadoPlanoAutomatico;
  };

/**
 * Só LEITURA, sem trava (serve também para a listagem do legado em transação READ ONLY). Elegível = contrato nativo
 * assinado, versão corrente ASSINADA, fechamento em CONTRATO_ASSINADO e NENHUM pagamento em nenhuma versão.
 * `festaPassadaForaDoEscopo`: só a rotina do legado (D-FA-4). Festa com data anterior à referência fica fora ANTES de
 * derivar (inclusive forma sem regra): nada a auditar. Os ganchos da assinatura não passam a opção.
 */
export async function avaliarPlanoAutomatico(
  tx: DbExecutor,
  fechamentoId: string,
  dataReferencia: string,
  opcoes: { festaPassadaForaDoEscopo?: boolean } = {},
): Promise<AvaliacaoPlanoAutomatico> {
  const fechamento = await buscarFechamentoPorId(fechamentoId, tx);
  if (!fechamento) return { elegivel: false, motivo: 'FECHAMENTO_NAO_ENCONTRADO', mensagem: 'Fechamento não encontrado.', contratoId: null, clienteId: null };
  const clienteId = fechamento.clienteId ?? null;
  const contrato = await buscarContratoPorFechamentoId(fechamentoId, tx);
  const naoElegivel = (motivo: MotivoNaoElegivel, mensagem: string): AvaliacaoPlanoAutomatico =>
    ({ elegivel: false, motivo, mensagem, contratoId: contrato?.id ?? null, clienteId });
  if (fechamento.origemFechamento === 'IMPORTACAO_HISTORICA') return naoElegivel('CONTRATO_IMPORTADO', 'Contrato histórico importado: o caminho é "Conferir pagamentos".');
  if (!contrato || contrato.status !== 'ASSINADO') return naoElegivel('CONTRATO_NAO_ASSINADO', 'Contrato não está assinado.');
  if (await contratoImportado(tx, contrato.id)) return naoElegivel('CONTRATO_IMPORTADO', 'Contrato importado: o caminho é "Conferir pagamentos".');
  if (await buscarPagamentoPorFechamentoId(fechamentoId, tx)) return naoElegivel('PAGAMENTO_EXISTENTE', 'O contrato já tem plano financeiro.');
  if (fechamento.status !== 'CONTRATO_ASSINADO') return naoElegivel('STATUS_FECHAMENTO', `Fechamento em ${fechamento.status}.`);
  const versao = await buscarVersaoCorrente(contrato.id, tx);
  if (!versao || versao.status !== 'ASSINADA' || versao.numeroVersao !== contrato.versaoAtual) {
    return naoElegivel('CONTRATO_NAO_ASSINADO', 'A versão corrente do contrato não está assinada.');
  }
  const comercial = versao.snapshot.comercial;
  const forma = comercial.condicaoPagamento?.forma ?? comercial.formaPagamentoPretendida;
  const dataFesta = versao.snapshot.evento.data;
  if (opcoes.festaPassadaForaDoEscopo && typeof dataFesta === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dataFesta) && dataFesta < dataReferencia) {
    return naoElegivel('FESTA_PASSADA', 'A festa é anterior à data de referência.');
  }
  let totalCentavos = Number.NaN;
  try { totalCentavos = dinheiroParaCentavos(Number(comercial.valorFinalContrato), 'valorFinalContrato'); } catch { /* a derivação recusa com VALOR_INVALIDO */ }
  const derivacao = derivarPlanoAutomatico({ forma, aprovada: comercial.condicaoPagamento?.aprovada ?? null, totalCentavos, dataReferencia, dataFesta });
  return { elegivel: true, contratoId: contrato.id, versaoId: versao.id, clienteId, forma, totalCentavos, dataFesta, derivacao };
}

/**
 * Vínculo da integração de importados (061). Dois comandos: o PostgreSQL resolve a tabela ao analisar o comando, antes de
 * avaliar qualquer CASE, então num esquema sem a 061 um único SELECT com o EXISTS falharia com 42P01.
 */
export async function contratoImportado(tx: DbExecutor, contratoId: string) {
  const tabela = (await tx.query<{ existe: boolean }>(`SELECT to_regclass('public.contrato_importacoes') IS NOT NULL AS existe`)).rows[0]?.existe === true;
  if (!tabela) return false;
  return (await tx.query<{ importado: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM public.contrato_importacoes WHERE contrato_id = $1::uuid) AS importado`, [contratoId],
  )).rows[0]?.importado === true;
}

/**
 * Rotina do legado (D-FA-4): trava, na ordem da criação manual (criarPagamentoComTravas): fechamento → contrato → versão
 * corrente, todos FOR UPDATE. Quem chama já segura empresa (FOR KEY SHARE) → configuração da agenda. A avaliação e a
 * derivação que vêm depois leem a mesma versão travada; devolve o id dela para a criação conferir até a gravação.
 */
export async function travarFechamentoContratoVersao(tx: DbExecutor, fechamentoId: string): Promise<{ versaoId: string | null }> {
  const fechamento = await buscarFechamentoPorIdParaAtualizacao(fechamentoId, tx);
  if (!fechamento) return { versaoId: null };
  const contrato = await buscarContratoPorFechamentoId(fechamento.id, tx, { forUpdate: true });
  if (!contrato) return { versaoId: null };
  const versao = await buscarVersaoCorrente(contrato.id, tx, { forUpdate: true });
  return { versaoId: versao?.id ?? null };
}

/**
 * Auditoria da recusa: CRIADA (registro novo), JA_REGISTRADA (legado reexecutado, a mesma recusa já existe), FALHOU (erro
 * ao gravar; os ganchos seguem com a assinatura, o legado sai com 3) e NAO_SE_APLICA (fora do escopo, nada a registrar).
 * `auditada` = CRIADA.
 */
export type AuditoriaDaRecusa = 'CRIADA' | 'JA_REGISTRADA' | 'FALHOU' | 'NAO_SE_APLICA';
export type ResultadoPlanoAutomaticoNaAssinatura =
  | { criado: true; pagamentoId: string; regra: string }
  | { criado: false; motivo: string; mensagem: string; auditada: boolean; auditoria: AuditoriaDaRecusa };

/**
 * `autorizacao`: só a rotina do legado (registro da autorização de dados), gravada na marca do PAGAMENTO_CRIADO.
 * `versaoId`: só a rotina do legado, a versão corrente que ela travou (travarFechamentoContratoVersao); a avaliação e o
 * pagamento criado têm de estar nela.
 */
export type PedidoPlanoAutomatico = {
  fechamentoId: string; dataReferencia: string; gatilho: GatilhoPlanoAutomatico; autorizacao?: string; versaoId?: string;
};
type ContextoPlanoAutomatico = { requestId?: string | null; ip?: string | null; userAgent?: string | null };

const SAVEPOINT = 'kidmais_plano_financeiro_automatico';
const SAVEPOINT_AUDITORIA = 'kidmais_plano_financeiro_automatico_auditoria';
const SAVEPOINT_DIFERIDAS = 'kidmais_plano_financeiro_automatico_diferidas';

/**
 * Restrições diferidas (P1 do Astra r1): várias validações financeiras são DEFERRABLE INITIALLY DEFERRED (p015_validar e
 * p015_validar_movimento sobre pagamentos, parcelas, recebimentos e alocações; fr_confirmacao_agenda_trg,
 * fr_fechamento_proteger_trg e festa019_fechamento sobre o fechamento que a criação move). Sem isto, uma recusa delas só
 * apareceria no COMMIT e desfaria também a assinatura. Aqui elas rodam AGORA, ainda dentro do SAVEPOINT do plano: erro →
 * ROLLBACK TO SAVEPOINT e recusa auditada.
 *
 * Por que ALL e não uma lista: os dois ganchos (OTP e papel) e a rotina do legado chamam a criação depois da ÚLTIMA escrita
 * da transação deles (assinatura, festa, histórico e auditoria já gravados; o legado só trava), então nenhuma validação da
 * assinatura "fecha depois do gancho": o que ALL antecipa é exatamente o que o COMMIT avaliaria. ALL cobre também validação
 * diferida financeira que venha a existir, sem manter lista de nomes.
 *
 * Modo da transação chamadora preservado: o SET CONSTRAINTS roda num savepoint interno que é DESFEITO em seguida. O
 * PostgreSQL restaura no ROLLBACK TO SAVEPOINT o estado do SET CONSTRAINTS de antes do savepoint e devolve à fila os
 * eventos disparados dentro dele; assim o modo de cada restrição volta a ser o da chamadora e as mesmas validações rodam
 * de novo no COMMIT (inclusive sobre o que a chamadora ainda escrever). Nada além das validações roda nesse savepoint.
 */
export async function conferirRestricoesDiferidas(tx: DbExecutor) {
  await tx.query(`SAVEPOINT ${SAVEPOINT_DIFERIDAS}`);
  await tx.query('SET CONSTRAINTS ALL IMMEDIATE');
  await tx.query(`ROLLBACK TO SAVEPOINT ${SAVEPOINT_DIFERIDAS}`);
  await tx.query(`RELEASE SAVEPOINT ${SAVEPOINT_DIFERIDAS}`);
}

function codigoDoErro(erro: unknown) {
  const code = (erro as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? code : 'ERRO_INESPERADO';
}

/**
 * Cria o plano dentro da transação de quem chama, isolado num SAVEPOINT: qualquer recusa ou erro (inclusive erro do
 * PostgreSQL, que abortaria a transação) volta ao savepoint e a assinatura segue sem plano, como antes. Tudo o que pode
 * falhar acontece DEPOIS do SAVEPOINT: criação do pagamento, fechamento → AGUARDANDO_PAGAMENTO, baixa do sinal da
 * pré-reserva e eventual fechamento → CONFIRMADO; o ROLLBACK TO SAVEPOINT desfaz tudo isso junto. As validações diferidas
 * rodam antes de liberar o SAVEPOINT (conferirRestricoesDiferidas), para nenhuma recusa financeira chegar ao COMMIT.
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
    const avaliacao = await avaliarPlanoAutomatico(tx, pedido.fechamentoId, pedido.dataReferencia, {
      festaPassadaForaDoEscopo: pedido.gatilho === 'ROTINA_LEGADO',
    });
    clienteId = avaliacao.clienteId;
    if (!avaliacao.elegivel) {
      // Fora do escopo (importado, já tem plano, outro status): nada a registrar.
      falha = { motivo: avaliacao.motivo, mensagem: avaliacao.mensagem, auditar: false };
    } else if (pedido.versaoId && avaliacao.versaoId !== pedido.versaoId) {
      // Legado: a versão corrente não é a que a rotina travou (não acontece sob as travas; recusa sem gravar).
      falha = { motivo: 'VERSAO_DIVERGENTE', mensagem: 'A versão corrente não é a versão travada.', auditar: false };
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
        if (criado.detalhe.pagamento.contratoVersaoId !== avaliacao.versaoId) {
          throw Object.assign(new Error('O plano foi criado em outra versão contratual.'), { code: 'VERSAO_DIVERGENTE' });
        }
        // Dentro do try: recusa de validação diferida volta ao SAVEPOINT e fica auditada como as demais.
        await conferirRestricoesDiferidas(tx);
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
  const auditoria = falha.auditar ? await registrarFalha(tx, pedido, clienteId, falha, contexto) : 'NAO_SE_APLICA';
  return { criado: false, motivo: falha.motivo, mensagem: falha.mensagem, auditada: auditoria === 'CRIADA', auditoria };
}

async function registrarFalha(
  tx: DbExecutor,
  pedido: PedidoPlanoAutomatico,
  clienteId: string | null,
  falha: { motivo: string; mensagem: string },
  contexto: ContextoPlanoAutomatico,
): Promise<AuditoriaDaRecusa> {
  console.warn(`[plano-financeiro-automatico] não criado: fechamento=${pedido.fechamentoId} gatilho=${pedido.gatilho} motivo=${falha.motivo}`);
  await tx.query(`SAVEPOINT ${SAVEPOINT_AUDITORIA}`);
  try {
    // Rotina do legado reexecutada: a mesma recusa (mesmo fechamento, gatilho e motivo) fica registrada uma vez só.
    if (pedido.gatilho === 'ROTINA_LEGADO' && (await tx.query(
      `SELECT 1 FROM auditoria WHERE acao = 'PLANO_FINANCEIRO_AUTOMATICO_NAO_CRIADO' AND entidade_tipo = 'FECHAMENTO'
          AND entidade_id = $1::uuid AND dados_depois->>'gatilho' = 'ROTINA_LEGADO' AND dados_depois->>'motivo' = $2 LIMIT 1`,
      [pedido.fechamentoId, falha.motivo],
    )).rows.length > 0) {
      await tx.query(`RELEASE SAVEPOINT ${SAVEPOINT_AUDITORIA}`);
      return 'JA_REGISTRADA';
    }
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
    return 'CRIADA';
  } catch {
    // A auditoria da recusa nunca derruba a assinatura: o log acima já tem o código. O legado trata FALHOU (saída 3).
    await tx.query(`ROLLBACK TO SAVEPOINT ${SAVEPOINT_AUDITORIA}`);
    await tx.query(`RELEASE SAVEPOINT ${SAVEPOINT_AUDITORIA}`);
    return 'FALHOU';
  }
}
