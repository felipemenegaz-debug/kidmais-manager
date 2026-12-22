import { revisaoAbertaDoFechamento, bloquearDatasRevisao, revalidarAgendaRevisao } from '../../fechamentos/services/revisao-operacional.service';
import { referenciaParaCaminho } from '../../contratos/services/salao-contrato';
import { escolherSalao } from "../../agenda/salao-festa.ts";
import type { DbExecutor } from "../../db/contracts";
import { hashSnapshotContrato } from '../../contratos/services/snapshot-core';
import { avaliarVenda, classificarFinanceiroVenda, parcelaDeConfirmacaoRecebida, type EstadoVenda } from './confirmacao-venda-core';
import { lerFatosDaVenda, lerVinculosVenda } from './confirmacao-venda-leitura';
import { creditoDoContrato } from '../../pre-reserva/destinacao.ts';
import { db, withTransaction } from "../../db/postgres";
import { posicaoDoPagamento, possuiCronograma, validarCapacidadeConsolidada, eventoMovimento, validarEstornoComDevolucoes, consolidarCronogramaDoEstorno } from './movimentos-consolidados';
import {
  registrarAuditoria,
  registrarEventoHistorico,
} from "../../clientes/repositories";
import {
  buscarContratoPorFechamentoId,
  buscarContratoPorId,
  buscarVersaoCorrente,
  lerPrazoQuitacaoDaVersao,
  buscarVersaoPorId,
} from "../../contratos/repositories";
import {
  buscarFechamentoPorIdParaAtualizacao,
  marcarFechamentoAguardandoPagamento,
  marcarFechamentoConfirmado,
} from "../../fechamentos/repositories";
import {
  adquirirLockConfirmacaoAgenda,
  verificarConflitoAgendaParaConfirmacao,
} from "../../disponibilidade/repositories";
import {
  atualizarStatusPagamento,
  atualizarStatusParcela,
  buscarPagamentoPorContratoVersaoId,
  buscarPagamentoPorFechamentoId,
  buscarPagamentoPorId,
  buscarParcelaPorId,
  buscarPlanoAtivo,
  buscarUltimoPlanoCancelado,
  bloquearRecebimentoDoPagamento,
  buscarRecebimentoDoPagamento,
  buscarRecebimentoPorId,
  buscarRecebimentoPorIdempotencia,
  buscarEstornoPorIdempotencia,
  cancelarParcelasPendentesDoPlano,
  criarComprovantePagamento,
  criarEstorno,
  criarPagamento,
  criarParcelaPagamento,
  criarPlanoPagamento,
  criarRecebimento,
  criarRecebimentoAlocacao,
  existeRecebimentoPagamento,
  buscarRecebimentoPorReferencia,
  buscarEstornoPorReferencia,
  buscarComprovantePorHash,
  valorEstornosComprometidos,
  listarAlocacoesRecebimento,
  listarParcelasPlano,
  marcarEstornoConfirmado,
  marcarRecebimentoStatus,
  marcarReservaPagamento,
  resumoMovimentosPagamento,
  resumoMovimentosParcelas,
  substituirPlanoAtivo,
  valorAlocadoConfirmadoRecebimentoParcela,
  type EstornoRecord,
  type PagamentoRecord,
  type ParcelaPagamentoRecord,
  type RecebimentoRecord,
} from "../repositories";
import {
  centavosParaDinheiro,
  saldoMonetario,
  dinheiroParaCentavos,
  statusPagamentoPorLiquido,
  statusParcelaPorLiquido,
  validarPlanoPagamento,
} from "./financeiro-core";
import { AlteracaoFinanceiraError } from './alteracao-financeira-core';
import { PagamentoServiceError } from "./errors";
import { exigirExecutorDoTenant, naTransacao } from "./transacao";
import { fechamentoPertenceAoTenant, pagamentoPertenceAoTenant } from "../../contratos/services/contrato-tenant";
import { exigirGestaoNoTenant, type TenantComprovado } from "../../saas/provar-tenant";
import { recusaVencimentoUnico, sugerirParcelamentoPix } from './sugestao-pix';
import { validarCondicaoContratual } from './condicao-contratual';
import { fluxoInicialDoPagamento } from './pagamento-historico';
import { validarRepeticaoEstorno, validarRepeticaoRecebimento } from "./idempotencia";
import type {
  CriarPagamentoInput,
  SugerirPagamentoInput,
  SugestaoPagamentoResult,
  PagamentoDetalhe,
  PagamentoServiceContext,
  PlanoPagamentoInput,
  RegistrarEstornoInput,
  RegistrarEstornoResult,
  RegistrarRecebimentoInput,
  RegistrarRecebimentoResult,
} from "./models";
import { empresaDoFechamento, empresaDoPagamento, exigirTravaConfiguracao, travarConfiguracaoAgenda } from "../../agenda/trava-configuracao";

function hojeBrasilia(instante = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instante);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function valorContratoDaVersao(snapshot: { comercial?: { valorFinalContrato?: unknown } }) {
  const raw = snapshot.comercial?.valorFinalContrato;
  const valor = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(valor) || valor <= 0) {
    throw new PagamentoServiceError(
      "VALOR_CONTRATUAL_INVALIDO",
      "A versão contratual assinada não possui um valor financeiro válido.",
      409,
    );
  }
  dinheiroParaCentavos(valor, "valorFinalContrato");
  return valor;
}

async function criarPlanoEParcelas(
  pagamento: PagamentoRecord,
  numeroVersao: number,
  validado: ReturnType<typeof validarPlanoPagamento>,
  context: PagamentoServiceContext,
  tx: DbExecutor,
) {
  const plano = await criarPlanoPagamento(
    {
      pagamentoId: pagamento.id,
      numeroVersao,
      meioPagamento: validado.meioPagamento,
      modalidade: validado.modalidade,
      quantidadeParcelas: validado.quantidadeParcelas,
      provedorPreferido: validado.provedorPreferido,
      observacoes: validado.observacoes,
      criadoPorUsuarioId: context.usuarioId ?? null,
    },
    tx,
  );

  const parcelas: ParcelaPagamentoRecord[] = [];
  for (const item of validado.parcelas) {
    parcelas.push(
      await criarParcelaPagamento(
        {
          planoId: plano.id,
          numero: item.numero,
          valorPrevisto: item.valor,
          vencimento: item.vencimento,
          confirmaReserva: item.confirmaReserva,
        },
        tx,
      ),
    );
  }
  return { plano, parcelas };
}

async function detalhePagamento(
  pagamento: PagamentoRecord,
  tx?: DbExecutor,
): Promise<PagamentoDetalhe> {
  const plano = await buscarPlanoAtivo(pagamento.id, tx) ?? (pagamento.status === 'CANCELADO' ? await buscarUltimoPlanoCancelado(pagamento.id, tx) : null);
  if (!plano) {
    throw new PagamentoServiceError(
      "PLANO_NAO_ENCONTRADO",
      "Pagamento encontrado sem plano ativo.",
      409,
    );
  }

  // Evita consultas concorrentes no mesmo pg.Client quando detalhePagamento
  // roda dentro de uma transacao. O node-postgres descontinuou esse uso e
  // passara a rejeita-lo no pg 9.
  const parcelas = await listarParcelasPlano(plano.id, tx);
  const movimentosParcelas = await resumoMovimentosParcelas(plano.id, tx);
  const movimentosPagamento = await resumoMovimentosPagamento(pagamento.id, tx);
  const porParcela = new Map(movimentosParcelas.map((item) => [item.parcelaId, item]));
  const hoje = hojeBrasilia();
  const recebidoLiquido = saldoMonetario(movimentosPagamento.recebidoConfirmado, movimentosPagamento.estornadoConfirmado);

  if (pagamento.status !== 'CANCELADO' && await possuiCronograma(tx ?? db(), pagamento.id)) {
    const p = await posicaoDoPagamento(tx ?? db(), pagamento.id);
    const consolidado: PagamentoDetalhe['parcelas'] = [];
    for (const item of p.futuro) {
      const parcela = await buscarParcelaPorId(item.parcelaId, tx);
      if (!parcela) throw new PagamentoServiceError('PARCELA_NAO_ENCONTRADA', 'Item sem parcela.', 409);
      const movimento = p.parcelas.find(pp => pp.id === parcela.id)!;
      const saldo = Number(item.valorCentavos) / 100;
      consolidado.push({ ...parcela, recebidoConfirmado: Number(movimento.recebido), estornadoConfirmado: Number(movimento.estornado), valorLiquidoRecebido: Number(movimento.recebido) - Number(movimento.estornado), saldo, vencida: saldo > 0 && parcela.vencimento < hoje });
    }
    return { pagamento, plano, parcelas: consolidado, cronogramaId: p.cronograma!.id, fonteProgramacao: 'CRONOGRAMA_CONSOLIDADO', creditoCentavos: p.posicao.credito.toString(), totais: { valorContratado: Number(p.posicao.obrigacao) / 100, recebidoConfirmado: Number(p.posicao.recebido) / 100, estornadoConfirmado: Number(p.posicao.estornado) / 100, recebidoLiquido: Number(p.posicao.liquido) / 100, saldo: Number(p.posicao.saldo) / 100 } };
  }

  return {
    pagamento,
    plano,
    parcelas: parcelas.map((parcela) => {
      const movimento = porParcela.get(parcela.id) ?? {
        recebidoConfirmado: 0,
        estornadoConfirmado: 0,
      };
      const liquido = saldoMonetario(movimento.recebidoConfirmado, movimento.estornadoConfirmado);
      return {
        ...parcela,
        recebidoConfirmado: movimento.recebidoConfirmado,
        estornadoConfirmado: movimento.estornadoConfirmado,
        valorLiquidoRecebido: liquido,
        saldo: pagamento.status === 'CANCELADO' ? 0 : saldoMonetario(parcela.valorPrevisto, liquido),
        vencida:
          pagamento.status !== 'CANCELADO' && parcela.status !== "PAGA" &&
          parcela.status !== "CANCELADA" &&
          parcela.vencimento < hoje,
      };
    }),
    totais: {
      valorContratado: pagamento.valorTotalContratado,
      recebidoConfirmado: movimentosPagamento.recebidoConfirmado,
      estornadoConfirmado: movimentosPagamento.estornadoConfirmado,
      recebidoLiquido,
      saldo: pagamento.status === 'CANCELADO' ? 0 : saldoMonetario(pagamento.valorTotalContratado, recebidoLiquido),
    },
  };
}

function planoEquivale(
  detalhe: PagamentoDetalhe,
  input: PlanoPagamentoInput,
  dataFesta: string,
) {
  const validado = validarPlanoPagamento(detalhe.pagamento.valorTotalContratado, input, dataFesta);
  if (
    detalhe.plano.meioPagamento !== validado.meioPagamento ||
    detalhe.plano.modalidade !== validado.modalidade ||
    detalhe.plano.provedorPreferido !== validado.provedorPreferido ||
    detalhe.plano.observacoes !== validado.observacoes ||
    detalhe.plano.quantidadeParcelas !== validado.quantidadeParcelas ||
    detalhe.parcelas.length !== validado.parcelas.length
  ) return false;

  return detalhe.parcelas.every((parcela, index) => {
    const recebido = validado.parcelas[index];
    return recebido != null &&
      parcela.numero === recebido.numero &&
      dinheiroParaCentavos(parcela.valorPrevisto) === dinheiroParaCentavos(recebido.valor) &&
      parcela.vencimento === recebido.vencimento &&
      parcela.confirmaReserva === recebido.confirmaReserva;
  });
}

type PagamentoCriado = { detalhe: PagamentoDetalhe; reutilizado: boolean };
type PedidoPagamentoInicial = { fechamentoId: string; plano: CriarPagamentoInput['plano'] | SugerirPagamentoInput['plano'] };
export function criarPagamentoDoFechamento(input: CriarPagamentoInput, context: PagamentoServiceContext): Promise<PagamentoCriado>;
export function criarPagamentoDoFechamento(input: SugerirPagamentoInput, context: PagamentoServiceContext): Promise<PagamentoCriado | SugestaoPagamentoResult>;
export function criarPagamentoDoFechamento(input: PedidoPagamentoInicial, context: PagamentoServiceContext): Promise<PagamentoCriado | SugestaoPagamentoResult>;
export async function criarPagamentoDoFechamento(
  input: PedidoPagamentoInicial,
  context: PagamentoServiceContext,
): Promise<PagamentoCriado | SugestaoPagamentoResult> {
  return naTransacao(context.executor, async (tx) => {
    // Liberar agenda com mais de um salão (rodada 2, P1 do Astra): empresa → configuração da agenda antes de qualquer trava
    // de fechamento/contrato/versão. A criação marca o fechamento (AGUARDANDO_PAGAMENTO) e, com a 114, o gatilho exige a
    // configuração. KEY_SHARE: sob o FOR UPDATE do tenant é no-op (modo mais fraco), fora dele protege a empresa.
    const empresa = await empresaDoFechamento(tx, input.fechamentoId);
    if (empresa) await travarConfiguracaoAgenda(tx, empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    return criarPagamentoComTravas(tx, input, context, empresa ?? null);
  });
}

/** Marca gravada no histórico e na auditoria quando o plano foi criado sem pessoa (plano financeiro automático). */
export type MarcaPlanoAutomatico = { gatilho: string; regra: string; dataReferencia: string };

/**
 * Plano financeiro automático (D-FA): a MESMA criação da rota manual, dentro da transação de quem chama (a assinatura).
 * Não abre transação, não prova tenant por HTTP e não exige usuário: quem chama já segura
 * empresa → configuração da agenda → fechamento → contrato → versão. Por isso NÃO toma a trava da configuração aqui
 * (seria a mesma; a ordem KD114 é de quem chama) e exige que ela já esteja segura (fail-closed). Plano sempre explícito:
 * a sugestão PIX com confirmação é só da tela. Validações, histórico PAGAMENTO_CRIADO, auditoria (ator SISTEMA, origem
 * do chamador e marca `planoAutomatico`) e a baixa do sinal da pré-reserva são as da criação manual.
 */
export async function criarPagamentoAutomaticoNaTransacao(
  tx: DbExecutor,
  input: CriarPagamentoInput,
  context: { origem: string; requestId?: string | null; ip?: string | null; userAgent?: string | null },
  marca: MarcaPlanoAutomatico,
): Promise<PagamentoCriado> {
  if (!('parcelas' in input.plano)) {
    throw new PagamentoServiceError('PLANO_PAGAMENTO_INVALIDO', 'O plano automático exige parcelas explícitas.', 422);
  }
  const empresa = await empresaDoFechamento(tx, input.fechamentoId);
  if (!empresa) throw new PagamentoServiceError("FECHAMENTO_NAO_ENCONTRADO", "Fechamento não encontrado.", 404);
  await exigirTravaConfiguracao(tx, empresa);
  const resultado = await criarPagamentoComTravas(tx, input, {
    origem: context.origem, usuarioId: null, requestId: context.requestId ?? null, ip: context.ip ?? null,
    userAgent: context.userAgent ?? null, executor: tx,
  }, empresa, marca);
  if (!('detalhe' in resultado)) {
    throw new PagamentoServiceError('PLANO_PAGAMENTO_INVALIDO', 'O plano automático exige parcelas explícitas.', 422);
  }
  return resultado;
}

async function criarPagamentoComTravas(
  tx: DbExecutor,
  input: PedidoPagamentoInicial,
  context: PagamentoServiceContext,
  empresa: string | null,
  marca?: MarcaPlanoAutomatico,
): Promise<PagamentoCriado | SugestaoPagamentoResult> {
    // Assinatura trava Contrato antes de Fechamento. Rejeita o contrato ainda
    // não assinado antes de segurar Fechamento, evitando disputar esses locks
    // em ordem inversa com uma assinatura em andamento. Revalida abaixo.
    const contratoAntesDoLock = await buscarContratoPorFechamentoId(input.fechamentoId, tx);
    if (contratoAntesDoLock && contratoAntesDoLock.status !== "ASSINADO") {
      throw new PagamentoServiceError("CONTRATO_NAO_ASSINADO", "O Pagamento só pode ser criado para Contrato assinado.", 409);
    }
    const fechamento = await buscarFechamentoPorIdParaAtualizacao(input.fechamentoId, tx);
    if (!fechamento) {
      throw new PagamentoServiceError(
        "FECHAMENTO_NAO_ENCONTRADO",
        "Fechamento não encontrado.",
        404,
      );
    }

    const contrato = await buscarContratoPorFechamentoId(fechamento.id, tx, { forUpdate: true });
    if (!contrato) {
      throw new PagamentoServiceError(
        "CONTRATO_NAO_ENCONTRADO",
        "O Fechamento não possui Contrato.",
        409,
      );
    }
    if (contrato.status !== "ASSINADO") {
      throw new PagamentoServiceError(
        "CONTRATO_NAO_ASSINADO",
        "O Pagamento só pode ser criado para Contrato assinado.",
        409,
        { contratoStatus: contrato.status },
      );
    }

    const versao = await buscarVersaoCorrente(contrato.id, tx, { forUpdate: true });
    if (!versao || versao.status !== "ASSINADA" || !versao.assinadoEm || versao.numeroVersao !== contrato.versaoAtual || versao.contratoId !== contrato.id || hashSnapshotContrato(versao.snapshot) !== versao.snapshotHash) {
      throw new PagamentoServiceError(
        "VERSAO_CONTRATUAL_NAO_ASSINADA",
        "A versão contratual corrente não está assinada.",
        409,
      );
    }

    const existente = await buscarPagamentoPorContratoVersaoId(versao.id, tx, { forUpdate: true });
    const obrigacaoAnterior = await buscarPagamentoPorFechamentoId(fechamento.id, tx);
    if (obrigacaoAnterior && obrigacaoAnterior.contratoVersaoId !== versao.id) {
      throw new PagamentoServiceError('PAGAMENTO_JA_EXISTE','Este contrato já possui obrigação financeira em outra versão. Trate a pendência explicitamente.',409,{pagamentoId:obrigacaoAnterior.id});
    }
    // Contrato histórico (061): versão conferida em papel registrada no vínculo da integração (se a 061 existe).
    const versaoConferidaId = fechamento.origemFechamento === "IMPORTACAO_HISTORICA"
      ? (await tx.query<{ v: string | null }>(
        `SELECT CASE WHEN to_regclass('public.contrato_importacoes') IS NULL THEN NULL
                 ELSE (SELECT contrato_versao_id::text FROM public.contrato_importacoes WHERE contrato_id = $1::uuid) END AS v`,
        [contrato.id],
      )).rows[0]?.v ?? null
      : null;
    // Histórico na versão conferida: o caminho é "Conferir pagamentos" (decidido antes de validar qualquer plano).
    if (fechamento.origemFechamento === "IMPORTACAO_HISTORICA" && !existente) {
      fluxoInicialDoPagamento({ fechamentoStatus: fechamento.status, origemFechamento: fechamento.origemFechamento, versaoId: versao.id, versaoConferidaId });
    }
    let plano: PlanoPagamentoInput;
    let aprovacaoSugestao: Record<string, unknown> | null = null;
    if ('parcelas' in input.plano) plano = input.plano;
    else {
      const pedido = input.plano;
      const forma = versao.snapshot.comercial.condicaoPagamento?.forma ?? versao.snapshot.comercial.formaPagamentoPretendida;
      if (!context.usuarioId || forma !== 'PIX_PARCELADO' || pedido.meioPagamento !== 'PIX' || pedido.modalidade !== 'PARCELADO') {
        throw new PagamentoServiceError('SUGESTAO_PIX_NAO_PERMITIDA', 'Sugestão exige administração autenticada e contrato PIX parcelado.', 403);
      }
      const hoje = hojeBrasilia();
      if (!existente && pedido.confirmacao && pedido.confirmacao.dataReferencia !== hoje) {
        throw new PagamentoServiceError('SUGESTAO_PIX_DESATUALIZADA', 'A data de criação mudou. Solicite e confira uma nova sugestão.', 409);
      }
      // D-BX-5: a exceção "prazo já passado" é decidida pela data da assinatura (no papel, a declarada, gravada em assinado_em).
      const sugestao = sugerirParcelamentoPix(valorContratoDaVersao(versao.snapshot), versao.snapshot.evento.data,
        pedido.confirmacao?.dataReferencia ?? hoje, {
          entrada: pedido.entrada, valorParcela: pedido.valorParcela, quantidadeParcelas: pedido.quantidadeParcelas,
        }, await lerPrazoQuitacaoDaVersao(versao.id, tx), hojeBrasilia(new Date(versao.assinadoEm)));
      const unico = recusaVencimentoUnico(sugestao);
      if (unico) throw new PagamentoServiceError('SUGESTAO_PIX_INVALIDA', unico, 422);
      const hash = hashSnapshotContrato({ versaoId: versao.id, snapshotHash: versao.snapshotHash, sugestao });
      if (!pedido.confirmacao) return { sugestao: { ...sugestao, hash }, exigeConfirmacao: true };
      if (pedido.confirmacao.hash !== hash) {
        throw new PagamentoServiceError('SUGESTAO_PIX_DESATUALIZADA', 'Condição ou contrato mudou. Confira e confirme uma nova sugestão.', 409);
      }
      plano = sugestao.plano;
      aprovacaoSugestao = { hash, dataReferencia: sugestao.dataReferencia, pedido: sugestao.pedido, contraproposta: sugestao.contraproposta };
    }
    validarCondicaoContratual(
      versao.snapshot.comercial.condicaoPagamento?.forma ?? versao.snapshot.comercial.formaPagamentoPretendida,
      plano.meioPagamento, plano.modalidade,
    );
    if (existente) {
      const detalhe = await detalhePagamento(existente, tx);
      if (!planoEquivale(detalhe, plano, versao.snapshot.evento.data)) {
        throw new PagamentoServiceError(
          "PAGAMENTO_JA_EXISTE",
          "Já existe Pagamento para esta versão contratual. Use a substituição de plano para alterar a condição financeira.",
          409,
          { pagamentoId: existente.id },
        );
      }
      return { detalhe, reutilizado: true };
    }

    const fluxo = fluxoInicialDoPagamento({ fechamentoStatus: fechamento.status, origemFechamento: fechamento.origemFechamento, versaoId: versao.id, versaoConferidaId });

    const valorTotal = valorContratoDaVersao(versao.snapshot);
    const planoValidado = validarPlanoPagamento(valorTotal, plano, versao.snapshot.evento.data);
    const pagamento = await criarPagamento(
      {
        contratoVersaoId: versao.id,
        valorTotalContratado: valorTotal,
        criadoPorUsuarioId: context.usuarioId ?? null,
      },
      tx,
    );
    const { parcelas } = await criarPlanoEParcelas(pagamento, 1, planoValidado, context, tx);

    // Histórico revisado: a reserva já está confirmada desde a conferência; o fechamento continua CONFIRMADO.
    if (fluxo === "HISTORICO_REVISADO") await marcarReservaPagamento(pagamento.id, "CONFIRMADA", tx);
    const fechamentoAtualizado = fluxo === "HISTORICO_REVISADO" ? fechamento : await marcarFechamentoAguardandoPagamento(fechamento.id, tx);
    if (!fechamentoAtualizado) {
      throw new PagamentoServiceError(
        "STATUS_FECHAMENTO_NAO_PERMITE_PAGAMENTO",
        "O Fechamento não pôde avançar para AGUARDANDO_PAGAMENTO.",
        409,
      );
    }

    if (fechamento.clienteId) {
      await registrarEventoHistorico(
        {
          clienteId: fechamento.clienteId,
          tipoEvento: "PAGAMENTO_CRIADO",
          origem: context.origem,
          entidadeTipo: "PAGAMENTO",
          entidadeId: pagamento.id,
          usuarioId: context.usuarioId ?? null,
          detalhe: "Obrigação financeira criada a partir do Contrato assinado.",
          metadata: {
            fechamentoId: fechamento.id,
            contratoId: contrato.id,
            contratoVersaoId: versao.id,
            valorTotalContratado: valorTotal,
            ...(aprovacaoSugestao ? { aprovacaoSugestao } : {}),
            ...(marca ? { planoAutomatico: marca } : {}),
          },
          critico: true,
        },
        tx,
      );
    }

    await registrarAuditoria(
      {
        clienteId: fechamento.clienteId,
        atorTipo: context.usuarioId ? "USUARIO" : "SISTEMA",
        usuarioId: context.usuarioId ?? null,
        acao: "PAGAMENTO_CRIADO",
        entidadeTipo: "PAGAMENTO",
        entidadeId: pagamento.id,
        dadosAntes: { fechamentoStatus: fechamento.status },
        dadosDepois: {
          fechamentoStatus: fechamentoAtualizado.status,
          contratoVersaoId: versao.id,
          ...(fluxo === "HISTORICO_REVISADO" ? { origem: "CONTRATO_HISTORICO_REVISADO", versaoConferidaId } : {}),
          valorTotalContratado: valorTotal,
          ...(aprovacaoSugestao ? { aprovacaoSugestao } : {}),
          ...(marca ? { planoAutomatico: marca } : {}),
        },
        origem: context.origem,
        requestId: context.requestId ?? null,
        ip: context.ip ?? null,
        userAgent: context.userAgent ?? null,
      },
      tx,
    );

    const credito = empresa && await creditoDoContrato(tx, contrato.id, empresa);
    if (credito) {
      let restante = credito.valor;
      const alocacoes = [];
      for (const parcela of [...parcelas].sort((a, b) => a.numero - b.numero)) {
        const centavos = Math.min(restante, dinheiroParaCentavos(parcela.valorPrevisto));
        if (centavos > 0) alocacoes.push({ parcelaId: parcela.id, valor: centavos / 100 });
        restante -= centavos;
      }
      if (restante !== 0) throw new PagamentoServiceError('VALOR_EXCEDE_SALDO', 'O sinal excede o plano de pagamento.', 409);
      // Plano automático (critério 2): a trava da configuração já está segura desde a entrada; a baixa do sinal só a
      // EXIGE, sem tomá-la de novo depois de fechamento/contrato/versão. A criação manual segue tomando, como antes.
      const baixa = await registrarRecebimentoComTrava({
        pagamentoId: pagamento.id, meioPagamento: 'PIX', valorBruto: credito.valor / 100,
        recebidoEm: credito.recebido.toISOString(), chaveIdempotencia: 'PRE_RESERVA:' + contrato.id,
        metadataProvedor: { origem: 'PRE_RESERVA', endToEndId: credito.referencia }, alocacoes,
      }, { ...context, executor: tx }, marca ? "EXIGIR" : "TOMAR");
      return { detalhe: baixa.detalhe, reutilizado: false };
    }
    return { detalhe: await detalhePagamento(pagamento, tx), reutilizado: false };
}

/** `tx`: transação do tenant já provado pela rota (a leitura acontece depois da prova, na mesma transação). */
export async function obterPagamentoPorFechamento(fechamentoId: string, tx?: DbExecutor) {
  const pagamento = await buscarPagamentoPorFechamentoId(fechamentoId, tx);
  if (!pagamento) {
    throw new PagamentoServiceError(
      "PAGAMENTO_NAO_ENCONTRADO",
      "Pagamento ainda não criado para este Fechamento.",
      404,
    );
  }
  return detalhePagamento(pagamento, tx);
}

async function contextoDoPagamento(pagamento: PagamentoRecord, tx: DbExecutor) {
  const versao = await buscarVersaoPorId(pagamento.contratoVersaoId, tx);
  if (!versao) throw new PagamentoServiceError("VERSAO_CONTRATUAL_NAO_ASSINADA", "Versão contratual não encontrada.", 409);
  const contrato = await buscarContratoPorId(versao.contratoId, tx);
  if (!contrato) throw new PagamentoServiceError("CONTRATO_NAO_ENCONTRADO", "Contrato não encontrado.", 409);
  const fechamento = await buscarFechamentoPorIdParaAtualizacao(contrato.fechamentoId, tx);
  if (!fechamento) throw new PagamentoServiceError("FECHAMENTO_NAO_ENCONTRADO", "Fechamento não encontrado.", 409);
  return { versao, contrato, fechamento };
}

/** TOMAR: entradas de recebimento (como antes). EXIGIR: só a baixa do sinal no plano automático, que já segura a trava. */
type TravaConfiguracaoRecebimento = "TOMAR" | "EXIGIR";

async function bloquearPagamento(pagamentoId: string, tx: DbExecutor, trava: TravaConfiguracaoRecebimento = "TOMAR") {
  // Liberar agenda com mais de um salão (rev. 3): empresa → configuração da agenda → resto como hoje. Antes de pagamento, parcela, contrato e versão.
  const empresa = await empresaDoPagamento(tx, pagamentoId);
  if (empresa && trava === "EXIGIR") await exigirTravaConfiguracao(tx, empresa);
  else if (empresa) await travarConfiguracaoAgenda(tx, empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
  const origem = await buscarPagamentoPorId(pagamentoId, tx);
  if (!origem) throw new PagamentoServiceError("PAGAMENTO_NAO_ENCONTRADO", "Pagamento não encontrado.", 404);
  // Compartilha a ordem usada por criação de pagamento/contrato: Fechamento → Pagamento.
  const contexto=await contextoDoPagamento(origem, tx);
  await revisaoAbertaDoFechamento(contexto.fechamento.id,tx,true);
  const pagamento = await buscarPagamentoPorId(pagamentoId, tx, { forUpdate: true });
  if (!pagamento) throw new PagamentoServiceError("PAGAMENTO_NAO_ENCONTRADO", "Pagamento não encontrado.", 404);
  return pagamento;
}

async function validarContextoRecebimento(pagamento: PagamentoRecord, tx: DbExecutor) {
  const { versao, contrato, fechamento } = await contextoDoPagamento(pagamento, tx);
  if (contrato.status !== "ASSINADO" || versao.status !== "ASSINADA" || !versao.assinadoEm || versao.id !== pagamento.contratoVersaoId || versao.contratoId !== contrato.id || hashSnapshotContrato(versao.snapshot) !== versao.snapshotHash || dinheiroParaCentavos(valorContratoDaVersao(versao.snapshot)) !== dinheiroParaCentavos(pagamento.valorTotalContratado)) {
    throw new PagamentoServiceError("VERSAO_CONTRATUAL_NAO_ASSINADA", "O recebimento exige a obrigação original assinada e íntegra.", 409);
  }
  if (!["AGUARDANDO_PAGAMENTO", "CONFIRMADO"].includes(fechamento.status)) {
    throw new PagamentoServiceError("STATUS_FECHAMENTO_NAO_PERMITE_PAGAMENTO", "O estado do Fechamento não permite novos recebimentos.", 409);
  }
}

async function recalcularEstados(
  pagamento: PagamentoRecord,
  tx: DbExecutor,
) {
  // Estornar um fato financeiro não reabre uma obrigação cancelada.
  if (pagamento.status === "CANCELADO") return pagamento;
  if (await possuiCronograma(tx, pagamento.id)) return pagamento;
  const plano = await buscarPlanoAtivo(pagamento.id, tx);
  if (!plano) throw new PagamentoServiceError("PLANO_NAO_ENCONTRADO", "Pagamento sem plano ativo.", 409);

  const movimentosParcelas = await resumoMovimentosParcelas(plano.id, tx);
  for (const movimento of movimentosParcelas) {
    const status = statusParcelaPorLiquido(movimento);
    await atualizarStatusParcela(movimento.parcelaId, status, tx);
  }

  const movimentosPagamento = await resumoMovimentosPagamento(pagamento.id, tx);
  const statusPagamento = statusPagamentoPorLiquido({
    valorTotalContratado: pagamento.valorTotalContratado,
    ...movimentosPagamento,
  });
  return atualizarStatusPagamento(pagamento.id, statusPagamento, tx);
}

type AuditoriaVenda = Pick<PagamentoServiceContext, 'origem' | 'usuarioId' | 'requestId' | 'ip' | 'userAgent'>;
export type ConferenciaVendaInput = { fechamentoId: string; confirmarDataPassada?: true; auditoria?: AuditoriaVenda };

/** Executa na transação de escrita do chamador, com a empresa provada ou derivada de uma origem oficial. */
export async function verificarEConcluirVenda(
  tx: DbExecutor,
  alvo: { empresaId: string; fechamentoId: string },
  opcoes: { configuracaoJaTravada?: boolean; requestId?: string | null; auditoria?: AuditoriaVenda } = {},
): Promise<EstadoVenda> {
  return verificarVendaNaTransacao(tx, alvo, { configuracaoJaTravada: opcoes.configuracaoJaTravada,
    auditoria: { origem: 'VERIFICACAO_VENDA', requestId: opcoes.requestId, ...opcoes.auditoria, usuarioId: null } });
}

/** Entrada de Gestão. Somente esta entrada pode autorizar confirmação comercial para uma data passada. */
export async function conferirVendaExistente(
  tx: DbExecutor,
  tenant: TenantComprovado,
  input: ConferenciaVendaInput,
): Promise<EstadoVenda> {
  exigirGestaoNoTenant(tenant, 'Somente a Gestão pode conferir e concluir uma venda.');
  const alvo = { empresaId: tenant.empresaComprovada, fechamentoId: input.fechamentoId };
  if (!await fechamentoPertenceAoTenant(tx, alvo.empresaId, alvo.fechamentoId)) {
    throw new PagamentoServiceError('FECHAMENTO_NAO_ENCONTRADO', 'Fechamento não encontrado.', 404);
  }
  return verificarVendaNaTransacao(tx, alvo, {
    confirmarDataPassada: input.confirmarDataPassada === true,
    auditoria: { origem: 'CONFERENCIA_VENDA', ...input.auditoria, usuarioId: tenant.usuarioId },
  });
}

async function verificarVendaNaTransacao(
  tx: DbExecutor,
  alvo: { empresaId: string; fechamentoId: string },
  opcoes: {
    configuracaoJaTravada?: boolean;
    auditoria: AuditoriaVenda;
    confirmarDataPassada?: boolean;
    pagamentoDaBaixa?: string;
  },
): Promise<EstadoVenda> {
  const { empresaId, fechamentoId } = alvo;
  if (opcoes.configuracaoJaTravada) await exigirTravaConfiguracao(tx, empresaId);
  else await travarConfiguracaoAgenda(tx, empresaId, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });

  const dono = (await tx.query<{ status: string }>(`SELECT f.status FROM fechamentos f
    JOIN pacotes pacote ON pacote.id=f.pacote_id AND pacote.empresa_id=f.empresa_id
    WHERE f.id=$1::uuid AND f.empresa_id=$2::uuid FOR UPDATE OF f`, [fechamentoId, empresaId])).rows[0];
  if (!dono) return 'NAO_ELEGIVEL';
  if (dono.status === 'CONFIRMADO') {
    // Na baixa oficial, preserva o alinhamento da reserva de um fechamento que já estava confirmado.
    if (opcoes.pagamentoDaBaixa) {
      const atual = await buscarPagamentoPorId(opcoes.pagamentoDaBaixa, tx, { forUpdate: true });
      let sinalRecebido = false;
      if (atual?.reservaStatus === 'PENDENTE') {
        try {
          sinalRecebido = !!parcelaDeConfirmacaoRecebida(await posicaoDoPagamento(tx, atual.id));
        } catch (erro) {
          if (!(erro instanceof AlteracaoFinanceiraError)) throw erro;
        }
      }
      if (atual && sinalRecebido) {
        await marcarReservaPagamento(atual.id, 'CONFIRMADA', tx);
        const context = opcoes.auditoria;
        await registrarAuditoria({
          atorTipo: context.usuarioId ? 'USUARIO' : 'SISTEMA', usuarioId: context.usuarioId ?? null,
          origem: context.origem, acao: 'RESERVA_SINCRONIZADA_PAGAMENTO', entidadeTipo: 'PAGAMENTO', entidadeId: atual.id,
          dadosDepois: { fechamentoId }, requestId: context.requestId ?? null, ip: context.ip ?? null, userAgent: context.userAgent ?? null,
        }, tx);
      }
    }
    return 'CONFIRMADA';
  }
  if (!['CONTRATO_ASSINADO', 'AGUARDANDO_PAGAMENTO'].includes(dono.status)) return 'NAO_ELEGIVEL';

  const [vinculo] = await lerVinculosVenda(tx, empresaId, [fechamentoId]);
  if (!vinculo) return 'NAO_ELEGIVEL';
  const confirmarDataPassada = opcoes.confirmarDataPassada === true;
  if (vinculo.pagamentos.length !== 1 || vinculo.reserva !== 'PENDENTE' || vinculo.importada || (vinculo.data_passada && !confirmarDataPassada)
    || !vinculo.bilateral || !vinculo.versao_assinada || !vinculo.evento_confere || vinculo.cancelado) {
    return avaliarVenda(await lerFatosDaVenda(tx, vinculo, false));
  }

  await revisaoAbertaDoFechamento(fechamentoId, tx, true);
  const pagamento = await buscarPagamentoPorId(vinculo.pagamentos[0], tx, { forUpdate: true });
  if (!pagamento) return 'NAO_ELEGIVEL';
  const fatos = await lerFatosDaVenda(tx, vinculo, true);
  const estado = avaliarVenda(fatos, confirmarDataPassada);
  if (estado !== 'A_CONFERIR' || !fatos.posicao) return estado;

  const parcelaId = parcelaDeConfirmacaoRecebida(fatos.posicao);
  const recebimentoId = (await tx.query<{ id: string }>(`SELECT r.id::text FROM pagamento_recebimentos r
    JOIN pagamento_recebimento_alocacoes a ON a.recebimento_id=r.id
    WHERE r.pagamento_id=$1::uuid AND a.parcela_id=$2::uuid AND r.status='CONFIRMADO' AND r.confirmado_em IS NOT NULL
    ORDER BY r.confirmado_em DESC, r.id DESC LIMIT 1`, [pagamento.id, parcelaId])).rows[0]?.id;
  if (!recebimentoId) return 'AGUARDANDO_SINAL';
  const { fechamento } = await contextoDoPagamento(pagamento, tx);
  return tentarConfirmarReserva(pagamento, recebimentoId, fechamento, vinculo.vigente_id, empresaId, tx,
    opcoes.auditoria, confirmarDataPassada && classificarFinanceiroVenda(fatos.posicao) === 'QUITADO');
}

async function tentarConfirmarReserva(
  atual: PagamentoRecord,
  recebimentoId: string,
  fechamento: Awaited<ReturnType<typeof contextoDoPagamento>>['fechamento'],
  vigente: string | null,
  empresaId: string,
  tx: DbExecutor,
  context: AuditoriaVenda,
  permitirPassadaQuitada: boolean,
): Promise<EstadoVenda> {
  const revisaoAberta=await revisaoAbertaDoFechamento(fechamento.id,tx);
  if(revisaoAberta)await bloquearDatasRevisao(tx,revisaoAberta);
  await adquirirLockConfirmacaoAgenda(fechamento.dataEvento, tx);
  const passada = (await tx.query<{ passada: boolean }>("SELECT $1::date < (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date AS passada", [fechamento.dataEvento])).rows[0]?.passada;
  if (passada && !permitirPassadaQuitada) return 'REVISAO_HUMANA';
  // O documento vigente é a referência para o salão. A agenda é verificada antes de gravar a escolha.
  const referencia = await referenciaParaCaminho(tx, { fechamentoId: fechamento.id, versaoId: vigente }, "CONFIRMACAO_PAGAMENTO");
  const conflito = await verificarConflitoAgendaParaConfirmacao({
    fechamentoId: fechamento.id,
    data: fechamento.dataEvento,
    horarioInicio: fechamento.horarioInicio,
    horarioFim: fechamento.horarioFim,
    ...(referencia.salaoId ? { salaoDoAceite: referencia.salaoId } : {}),
  }, tx);
  const escolhaSalao = referencia.recusa || referencia.desatualizada || conflito.bloqueioAgenda || conflito.fechamentoConfirmado
    ? null
    : await escolherSalao(tx, fechamento.id, { caminho: "CONFIRMACAO_PAGAMENTO", origem: "PAGAMENTO", exigido: referencia.salaoId });
  const conflitoSalao = !escolhaSalao || (escolhaSalao.exigido && !escolhaSalao.salao);

  if (conflito.bloqueioAgenda || conflito.fechamentoConfirmado || conflitoSalao) {
    await marcarReservaPagamento(atual.id, "CONFLITO", tx);
    if (fechamento.clienteId) {
      await registrarEventoHistorico({
        clienteId: fechamento.clienteId, tipoEvento: "PAGAMENTO_RECEBIDO_CONFLITO_AGENDA",
        origem: context.origem, entidadeTipo: "PAGAMENTO", entidadeId: atual.id,
        usuarioId: context.usuarioId ?? null, critico: true,
        detalhe: "Recebimento preservado; reserva não confirmada por conflito de agenda.",
        metadata: { recebimentoId, fechamentoId: fechamento.id, ...conflito },
      }, tx);
    }
    await registrarAuditoria(
      {
        clienteId: fechamento.clienteId,
        atorTipo: context.usuarioId ? "USUARIO" : "SISTEMA",
        usuarioId: context.usuarioId ?? null,
        acao: "PAGAMENTO_RECEBIDO_CONFLITO_AGENDA",
        entidadeTipo: "PAGAMENTO",
        entidadeId: atual.id,
        dadosDepois: {
          recebimentoId,
          fechamentoId: fechamento.id,
          bloqueioAgenda: conflito.bloqueioAgenda,
          fechamentoConfirmado: conflito.fechamentoConfirmado,
        },
        origem: context.origem,
        requestId: context.requestId ?? null,
        ip: context.ip ?? null,
        userAgent: context.userAgent ?? null,
      },
      tx,
    );
    return 'CONFLITO_AGENDA';
  }

  if (fechamento.status === 'CONTRATO_ASSINADO' && !await marcarFechamentoAguardandoPagamento(fechamento.id, tx)) return 'NAO_ELEGIVEL';
  const fechamentoConfirmado = await marcarFechamentoConfirmado(fechamento.id, tx);
  if (!fechamentoConfirmado) throw new Error('Fechamento elegível mudou durante a confirmação.');
  if(revisaoAberta)await revalidarAgendaRevisao(tx,revisaoAberta,{...context,usuarioId:context.usuarioId??null},{naoFalharPorConflito:true});
  await marcarReservaPagamento(atual.id, "CONFIRMADA", tx);
  if ((await tx.query<{ ok: boolean }>("SELECT to_regclass('public.oportunidades_acoes') IS NOT NULL AS ok")).rows[0]?.ok) {
    await tx.query("UPDATE oportunidades_acoes SET resultado='CONVERTIDA',encerrada_em=clock_timestamp() WHERE empresa_id=$1::uuid AND fechamento_id=$2::uuid AND encerrada_em IS NULL", [empresaId, fechamento.id]);
  }
  await registrarAuditoria({
    clienteId: fechamento.clienteId, atorTipo: context.usuarioId ? 'USUARIO' : 'SISTEMA',
    usuarioId: context.usuarioId ?? null, origem: context.origem,
    acao: 'RESERVA_CONFIRMADA_PAGAMENTO', entidadeTipo: 'PAGAMENTO', entidadeId: atual.id,
    dadosDepois: { fechamentoId: fechamento.id, recebimentoId, confirmacaoDeDataPassada: passada === true },
    requestId: context.requestId ?? null, ip: context.ip ?? null, userAgent: context.userAgent ?? null,
  }, tx);

  if (fechamento.clienteId) {
    await registrarEventoHistorico(
      {
        clienteId: fechamento.clienteId,
        tipoEvento: "RESERVA_CONFIRMADA_PAGAMENTO",
        origem: context.origem,
        entidadeTipo: "PAGAMENTO",
        entidadeId: atual.id,
        usuarioId: context.usuarioId ?? null,
        detalhe: "Reserva confirmada após quitação da parcela de confirmação.",
        metadata: { recebimentoId, fechamentoId: fechamento.id },
        critico: true,
      },
      tx,
    );
  }
  return 'CONFIRMADA';
}

async function confirmarRecebimentoInterno(
  recebimento: RecebimentoRecord,
  context: PagamentoServiceContext,
  tx: DbExecutor,
) {
  if (recebimento.status === "CONFIRMADO") return recebimento;
  if (recebimento.status !== "PENDENTE") {
    throw new PagamentoServiceError(
      "RECEBIMENTO_NAO_PODE_SER_CONFIRMADO",
      "Somente recebimento pendente pode ser confirmado.",
      409,
      { statusAtual: recebimento.status },
    );
  }

  const pagamento = await buscarPagamentoPorId(recebimento.pagamentoId, tx, { forUpdate: true });
  if (!pagamento) throw new PagamentoServiceError("PAGAMENTO_NAO_ENCONTRADO", "Pagamento não encontrado.", 404);
  if (pagamento.status === "CANCELADO") throw new PagamentoServiceError("PAGAMENTO_CANCELADO", "Pagamento cancelado não aceita recebimentos.", 409);

  await validarContextoRecebimento(pagamento, tx);

  const plano = await buscarPlanoAtivo(pagamento.id, tx);
  if (!plano) throw new PagamentoServiceError("PLANO_NAO_ENCONTRADO", "Pagamento sem plano ativo.", 409);
  const alocacoes = await listarAlocacoesRecebimento(recebimento.id, tx);
  const posicao = await posicaoDoPagamento(tx, pagamento.id);
  validarCapacidadeConsolidada(posicao, recebimento.valorBruto, alocacoes.map(a => ({ parcelaId: a.parcelaId, valor: a.valorAlocado })));
  if (alocacoes.length === 0) throw new PagamentoServiceError("ALOCACAO_INVALIDA", "Recebimento sem alocações.", 409);
  if (alocacoes.reduce((total, a) => total + dinheiroParaCentavos(a.valorAlocado), 0) !== dinheiroParaCentavos(recebimento.valorBruto)) {
    throw new PagamentoServiceError("ALOCACAO_INVALIDA", "As alocações divergem do valor do recebimento.", 409);
  }

  for (const alocacao of alocacoes) {
    if (posicao.cronograma) continue;
    const parcela = await buscarParcelaPorId(alocacao.parcelaId, tx, { forUpdate: true });
    if (!parcela || parcela.planoId !== plano.id || parcela.status === "CANCELADA") {
      throw new PagamentoServiceError("ALOCACAO_INVALIDA", "A alocação não pertence ao plano ativo.", 409);
    }
    const movimentos = await resumoMovimentosParcelas(plano.id, tx);
    const atual = movimentos.find((item) => item.parcelaId === parcela.id);
    const liquidoAtual = Math.max(0, Math.round((atual?.recebidoConfirmado ?? 0) * 100) - Math.round((atual?.estornadoConfirmado ?? 0) * 100));
    if (
      liquidoAtual + dinheiroParaCentavos(alocacao.valorAlocado) >
      dinheiroParaCentavos(parcela.valorPrevisto)
    ) {
      throw new PagamentoServiceError(
        "VALOR_EXCEDE_SALDO",
        `A confirmação excederia o saldo da parcela ${parcela.numero}.`,
        409,
      );
    }
  }

  const confirmado = await marcarRecebimentoStatus(recebimento.id, "CONFIRMADO", tx);
  const pagamentoAtualizado = await recalcularEstados(pagamento, tx);
  const empresaId = await empresaDoPagamento(tx, pagamento.id);
  if (empresaId) {
    const { fechamento } = await contextoDoPagamento(pagamentoAtualizado, tx);
    await verificarVendaNaTransacao(tx, { empresaId, fechamentoId: fechamento.id },
      { configuracaoJaTravada: true, pagamentoDaBaixa: pagamento.id, auditoria: context });
  }
  await eventoMovimento(tx, posicao, context, 'RECEBIMENTO_CONFIRMADO', confirmado.id);

  const { fechamento } = await contextoDoPagamento(pagamentoAtualizado, tx);
  if (fechamento.clienteId) {
    await registrarEventoHistorico(
      {
        clienteId: fechamento.clienteId,
        tipoEvento: "RECEBIMENTO_CONFIRMADO",
        origem: context.origem,
        entidadeTipo: "PAGAMENTO_RECEBIMENTO",
        entidadeId: confirmado.id,
        usuarioId: context.usuarioId ?? null,
        detalhe: `Recebimento de R$ ${confirmado.valorBruto.toFixed(2)} confirmado.`,
        metadata: { pagamentoId: pagamento.id, meioPagamento: confirmado.meioPagamento },
        critico: true,
      },
      tx,
    );
  }
  await registrarAuditoria(
    {
      clienteId: fechamento.clienteId,
      atorTipo: context.usuarioId ? "USUARIO" : "SISTEMA",
      usuarioId: context.usuarioId ?? null,
      acao: "RECEBIMENTO_CONFIRMADO",
      entidadeTipo: "PAGAMENTO_RECEBIMENTO",
      entidadeId: confirmado.id,
      dadosAntes: { status: recebimento.status },
      dadosDepois: { status: confirmado.status, valorBruto: confirmado.valorBruto },
      origem: context.origem,
      requestId: context.requestId ?? null,
      ip: context.ip ?? null,
      userAgent: context.userAgent ?? null,
    },
    tx,
  );
  return confirmado;
}

export async function registrarRecebimentoPagamento(
  input: RegistrarRecebimentoInput,
  context: PagamentoServiceContext,
): Promise<RegistrarRecebimentoResult> {
  return registrarRecebimentoComTrava(input, context, "TOMAR");
}

async function registrarRecebimentoComTrava(
  input: RegistrarRecebimentoInput,
  context: PagamentoServiceContext,
  trava: TravaConfiguracaoRecebimento,
): Promise<RegistrarRecebimentoResult> {
  if (input.recebidoEm && (Number.isNaN(Date.parse(input.recebidoEm)) || Date.parse(input.recebidoEm) > Date.now())) throw new PagamentoServiceError('RECEBIMENTO_INVALIDO', 'Informe a data real do recebimento, sem data futura.', 400);
  if (input.referenciaExterna?.trim() && !input.provedorCodigo?.trim()) {
    throw new PagamentoServiceError("RECEBIMENTO_INVALIDO", "Informe o provedor da referência externa.", 400);
  }
  const executar = async (tx: DbExecutor) => {
    const pagamento = await bloquearPagamento(input.pagamentoId, tx, trava);
    if (!pagamento) throw new PagamentoServiceError("PAGAMENTO_NAO_ENCONTRADO", "Pagamento não encontrado.", 404);
    if (pagamento.status === "CANCELADO") throw new PagamentoServiceError("PAGAMENTO_CANCELADO", "Pagamento cancelado não aceita recebimentos.", 409);

    const chaveIdempotencia = input.chaveIdempotencia?.trim() || null;
    // E2: idempotência e referência procuradas só no pagamento provado (sem leitura nem oráculo de outro pagamento).
    const porChave = chaveIdempotencia ? await buscarRecebimentoPorIdempotencia(chaveIdempotencia, pagamento.id, tx, input.chaveIdempotenciaLegada?.trim() || null) : null;
    const porReferencia = input.provedorCodigo?.trim() && input.referenciaExterna?.trim()
      ? await buscarRecebimentoPorReferencia(input.provedorCodigo.trim(), input.referenciaExterna.trim(), pagamento.id, tx) : null;
    if (porChave && porReferencia && porChave.id !== porReferencia.id) {
      throw new PagamentoServiceError("RECEBIMENTO_INVALIDO", "Chave e referência apontam para recebimentos diferentes.", 409);
    }
    {
      const existente = porChave ?? porReferencia;
      if (existente) {
        const alocacoes = await listarAlocacoesRecebimento(existente.id, tx);
        validarRepeticaoRecebimento(existente, alocacoes, input);
        const jaConfirmado = existente.status === "CONFIRMADO";
        const atual = input.confirmarAgora !== false
          ? await confirmarRecebimentoInterno(existente, context, tx)
          : existente;
        if (!jaConfirmado && atual.status === "CONFIRMADO" && context.aoConfirmar) {
          await context.aoConfirmar(tx, { recebimentoId: atual.id });
        }
        const atualizado = await buscarPagamentoPorId(pagamento.id, tx) ?? pagamento;
        return {
          recebimento: atual,
          alocacoes,
          detalhe: await detalhePagamento(atualizado, tx),
          reutilizado: true,
          reserva: { status: atualizado.reservaStatus, conflito: atualizado.reservaStatus === "CONFLITO" },
        };
      }
    }

    await validarContextoRecebimento(pagamento, tx);
    const valor = centavosParaDinheiro(dinheiroParaCentavos(input.valorBruto, "valorBruto"));
    if (input.alocacoes.length === 0) {
      throw new PagamentoServiceError("ALOCACAO_INVALIDA", "Informe ao menos uma parcela para o recebimento.", 400);
    }
    const totalAlocado = input.alocacoes.reduce(
      (acc, item) => acc + dinheiroParaCentavos(item.valor, "valor da alocação"),
      0,
    );
    if (totalAlocado !== dinheiroParaCentavos(valor)) {
      throw new PagamentoServiceError("ALOCACAO_INVALIDA", "A soma das alocações deve ser igual ao valor do recebimento.", 400);
    }

    const plano = await buscarPlanoAtivo(pagamento.id, tx);
    if (!plano) throw new PagamentoServiceError("PLANO_NAO_ENCONTRADO", "Pagamento sem plano ativo.", 409);
    const ids = new Set<string>();
    const movimentos = await resumoMovimentosParcelas(plano.id, tx);
    const posicao = await posicaoDoPagamento(tx, pagamento.id);
    validarCapacidadeConsolidada(posicao, valor, input.alocacoes);
    for (const item of input.alocacoes) {
      if (ids.has(item.parcelaId.toLowerCase())) throw new PagamentoServiceError("ALOCACAO_INVALIDA", "Não repita a mesma parcela no recebimento.", 400);
      ids.add(item.parcelaId.toLowerCase());
      if (posicao.cronograma) continue;
      const parcela = await buscarParcelaPorId(item.parcelaId, tx);
      if (!parcela || parcela.planoId !== plano.id || parcela.status === "CANCELADA") {
        throw new PagamentoServiceError("PARCELA_NAO_ENCONTRADA", "Uma das parcelas não pertence ao plano ativo.", 409);
      }
      const movimento = movimentos.find((m) => m.parcelaId === parcela.id);
      const liquido = Math.round(((movimento?.recebidoConfirmado ?? 0) - (movimento?.estornadoConfirmado ?? 0)) * 100);
      if (dinheiroParaCentavos(item.valor) > dinheiroParaCentavos(parcela.valorPrevisto) - liquido) {
        throw new PagamentoServiceError("VALOR_EXCEDE_SALDO", `A alocação excede o saldo da parcela ${parcela.numero}.`, 409);
      }
    }

    const recebimento = await criarRecebimento(
      {
        pagamentoId: pagamento.id,
        meioPagamento: input.meioPagamento,
        valorBruto: valor,
        recebidoEm: input.recebidoEm ?? null,
        provedorCodigo: input.provedorCodigo?.trim() || null,
        referenciaExterna: input.referenciaExterna?.trim() || null,
        chaveIdempotencia: input.chaveIdempotencia?.trim() || null,
        metadataProvedor: input.metadataProvedor ?? {},
        registradoPorUsuarioId: context.usuarioId ?? null,
        observacoes: input.observacoes?.trim() || null,
      },
      tx,
    );
    const alocacoes = [];
    for (const item of input.alocacoes) {
      alocacoes.push(await criarRecebimentoAlocacao({
        recebimentoId: recebimento.id,
        parcelaId: item.parcelaId,
        valorAlocado: centavosParaDinheiro(dinheiroParaCentavos(item.valor)),
      }, tx));
    }

    const final = input.confirmarAgora === false
      ? recebimento
      : await confirmarRecebimentoInterno(recebimento, context, tx);
    if (final.status === "PENDENTE") {
      await eventoMovimento(tx, posicao, context, 'RECEBIMENTO_REGISTRADO', final.id);
      const { fechamento } = await contextoDoPagamento(pagamento, tx);
      if (fechamento.clienteId) await registrarEventoHistorico({
        clienteId: fechamento.clienteId, tipoEvento: "RECEBIMENTO_REGISTRADO", origem: context.origem,
        entidadeTipo: "PAGAMENTO_RECEBIMENTO", entidadeId: final.id, usuarioId: context.usuarioId ?? null,
        detalhe: "Recebimento registrado, aguardando confirmação financeira.", critico: true,
        metadata: { pagamentoId: pagamento.id, valorBruto: final.valorBruto },
      }, tx);
      await registrarAuditoria({
        clienteId: fechamento.clienteId, atorTipo: context.usuarioId ? "USUARIO" : "SISTEMA",
        usuarioId: context.usuarioId ?? null, acao: "RECEBIMENTO_REGISTRADO", entidadeTipo: "PAGAMENTO_RECEBIMENTO",
        entidadeId: final.id, dadosDepois: { status: final.status, valorBruto: final.valorBruto },
        origem: context.origem, requestId: context.requestId ?? null, ip: context.ip ?? null, userAgent: context.userAgent ?? null,
      }, tx);
    }
    if (final.status === "CONFIRMADO" && context.aoConfirmar) {
      await context.aoConfirmar(tx, { recebimentoId: final.id });
    }
    const pagamentoAtual = await buscarPagamentoPorId(pagamento.id, tx) ?? pagamento;
    return {
      recebimento: final,
      alocacoes,
      detalhe: await detalhePagamento(pagamentoAtual, tx),
      reutilizado: false,
      reserva: {
        status: pagamentoAtual.reservaStatus,
        conflito: pagamentoAtual.reservaStatus === "CONFLITO",
      },
    };
  };
  if (context.executor) return executar(context.executor);
  return withTransaction(executar);
}

/**
 * E3 — confirma um recebimento de um pagamento JÁ PROVADO pelo chamador (`executarComPosseNoTenant` com
 * `pagamentoNoTenant`, repassando `context.executor`). O UUID do recebimento nunca define o pagamento: o
 * pagamento vem do chamador, é travado primeiro (mesma ordem de registro/estorno) e o recebimento só é
 * encontrado/travado se for DELE (`bloquearRecebimentoDoPagamento`). Outro pagamento, outra empresa e
 * inexistente respondem o mesmo 404. Nenhuma rota expõe esta função hoje.
 * F3: executor e tenant comprovado são OBRIGATÓRIOS (tipo e execução) — sem eles a função recusa antes de qualquer
 * consulta e nunca abre transação própria por UUID; a posse do pagamento é conferida de novo AQUI, com a empresa
 * comprovada no WHERE (outra empresa responde o mesmo 404).
 */
export type ContextoPagamentoNoTenant = PagamentoServiceContext & { executor: DbExecutor; tenant: Pick<TenantComprovado, "empresaComprovada"> };

export async function confirmarRecebimentoPagamento(
  pagamentoId: string,
  recebimentoId: string,
  context: ContextoPagamentoNoTenant,
) {
  const { tx, empresaId } = exigirExecutorDoTenant(context);
  if (!await pagamentoPertenceAoTenant(tx, empresaId, pagamentoId)) throw new PagamentoServiceError("RECEBIMENTO_NAO_ENCONTRADO", "Recebimento não encontrado.", 404);
  const travado = await bloquearPagamento(pagamentoId, tx);
  const recebimento = travado ? await bloquearRecebimentoDoPagamento(recebimentoId, travado.id, tx) : null;
  if (!recebimento) throw new PagamentoServiceError("RECEBIMENTO_NAO_ENCONTRADO", "Recebimento não encontrado.", 404);
  const confirmado = await confirmarRecebimentoInterno(recebimento, context, tx);
  const pagamento = await buscarPagamentoPorId(confirmado.pagamentoId, tx) as PagamentoRecord;
  return { recebimento: confirmado, detalhe: await detalhePagamento(pagamento, tx) };
}

export async function substituirPlanoPagamento(
  pagamentoId: string,
  input: PlanoPagamentoInput,
  motivo: string,
  context: PagamentoServiceContext,
) {
  return naTransacao(context.executor, async (tx) => {
    const pagamento = await bloquearPagamento(pagamentoId, tx);
    if (!pagamento) throw new PagamentoServiceError("PAGAMENTO_NAO_ENCONTRADO", "Pagamento não encontrado.", 404);
    if (await possuiCronograma(tx, pagamento.id)) throw new PagamentoServiceError('CRONOGRAMA_CONSOLIDADO', 'Use a reprogramação do cronograma consolidado.', 409);
    if (pagamento.status === "CANCELADO" || pagamento.reservaStatus === "CONFIRMADA") {
      throw new PagamentoServiceError("PLANO_NAO_PODE_SER_SUBSTITUIDO", "O plano não pode ser alterado após cancelamento ou confirmação da reserva.", 409);
    }
    if (await existeRecebimentoPagamento(pagamento.id, tx)) {
      throw new PagamentoServiceError("PLANO_NAO_PODE_SER_SUBSTITUIDO", "O plano não pode ser alterado após qualquer registro de recebimento.", 409);
    }
    const atual = await buscarPlanoAtivo(pagamento.id, tx, { forUpdate: true });
    if (!atual) throw new PagamentoServiceError("PLANO_NAO_ENCONTRADO", "Plano ativo não encontrado.", 409);
    const motivoLimpo = motivo.trim();
    if (!motivoLimpo) throw new PagamentoServiceError("PLANO_PAGAMENTO_INVALIDO", "Informe o motivo da alteração do plano.", 400);

    const { fechamento, versao } = await contextoDoPagamento(pagamento, tx);
    const planoValidado = validarPlanoPagamento(pagamento.valorTotalContratado, input, versao.snapshot.evento.data);
    await substituirPlanoAtivo(atual.id, motivoLimpo, tx);
    await cancelarParcelasPendentesDoPlano(atual.id, tx);
    const novo = await criarPlanoEParcelas(pagamento, atual.numeroVersao + 1, planoValidado, context, tx);

    if (fechamento.clienteId) {
      await registrarEventoHistorico({
        clienteId: fechamento.clienteId, tipoEvento: "PLANO_PAGAMENTO_SUBSTITUIDO",
        origem: context.origem, entidadeTipo: "PAGAMENTO", entidadeId: pagamento.id,
        usuarioId: context.usuarioId ?? null, critico: true,
        detalhe: `Plano V${atual.numeroVersao} substituído por V${novo.plano.numeroVersao}.`,
        metadata: { planoAnteriorId: atual.id, planoNovoId: novo.plano.id, motivo: motivoLimpo },
      }, tx);
    }
    await registrarAuditoria(
      {
        clienteId: fechamento.clienteId,
        atorTipo: context.usuarioId ? "USUARIO" : "SISTEMA",
        usuarioId: context.usuarioId ?? null,
        acao: "PLANO_PAGAMENTO_SUBSTITUIDO",
        entidadeTipo: "PAGAMENTO",
        entidadeId: pagamento.id,
        dadosAntes: { planoId: atual.id, versao: atual.numeroVersao },
        dadosDepois: { planoId: novo.plano.id, versao: novo.plano.numeroVersao },
        justificativa: motivoLimpo,
        origem: context.origem,
        requestId: context.requestId ?? null,
        ip: context.ip ?? null,
        userAgent: context.userAgent ?? null,
      },
      tx,
    );
    return detalhePagamento(pagamento, tx);
  });
}

export async function registrarEstornoPagamento(
  input: RegistrarEstornoInput,
  context: PagamentoServiceContext,
): Promise<RegistrarEstornoResult> {
  if (input.referenciaExterna?.trim() && !input.provedorCodigo?.trim()) {
    throw new PagamentoServiceError("ESTORNO_INVALIDO", "Informe o provedor da referência externa.", 400);
  }
  if (input.confirmarAgora === false && !input.chaveIdempotencia?.trim() && !input.referenciaExterna?.trim()) {
    throw new PagamentoServiceError("ESTORNO_INVALIDO", "Estorno solicitado exige chave de idempotência ou referência do provedor para confirmação posterior.", 400);
  }
  return naTransacao(context.executor, async (tx) => {
    const pagamento = await bloquearPagamento(input.pagamentoId, tx);
    if (!pagamento) throw new PagamentoServiceError("PAGAMENTO_NAO_ENCONTRADO", "Pagamento não encontrado.", 404);

    const chaveIdempotencia = input.chaveIdempotencia?.trim() || null;
    // E2: idempotência e referência procuradas só no pagamento provado.
    const porChave = chaveIdempotencia ? await buscarEstornoPorIdempotencia(chaveIdempotencia, pagamento.id, tx, input.chaveIdempotenciaLegada?.trim() || null) : null;
    const porReferencia = input.provedorCodigo?.trim() && input.referenciaExterna?.trim()
      ? await buscarEstornoPorReferencia(input.provedorCodigo.trim(), input.referenciaExterna.trim(), pagamento.id, tx) : null;
    if (porChave && porReferencia && porChave.id !== porReferencia.id) {
      throw new PagamentoServiceError("ESTORNO_INVALIDO", "Chave e referência apontam para estornos diferentes.", 409);
    }
    const existente: EstornoRecord | null = porChave ?? porReferencia;
    {
      if (existente) {
        const origem = await buscarRecebimentoPorId(existente.recebimentoId, tx);
        if (!origem) throw new PagamentoServiceError("ESTORNO_INVALIDO", "Recebimento do estorno não encontrado.", 409);
        validarRepeticaoEstorno(existente, origem.pagamentoId, input);
        if (existente.status === "CONFIRMADO" || input.confirmarAgora === false) {
          if (existente.status === 'CONFIRMADO') {
            const registro=(await tx.query<{resultado:{reprogramacaoHash?:string|null}}>("SELECT resultado FROM pagamento_eventos WHERE pagamento_id=$1 AND tipo='ESTORNO_CONFIRMADO' AND resultado->>'movimentoId'=$2",[pagamento.id,existente.id])).rows[0];
            if ((registro?.resultado.reprogramacaoHash??null)!==(input.reprogramacao?hashSnapshotContrato(input.reprogramacao):null)) throw new PagamentoServiceError('ESTORNO_INVALIDO','Repetição com reprogramação diferente.',409);
          }
          return { estorno: existente, detalhe: await detalhePagamento(pagamento, tx), reutilizado: true };
        }
        if (existente.status !== "SOLICITADO") {
          throw new PagamentoServiceError("ESTORNO_INVALIDO", "Somente estorno solicitado pode ser confirmado.", 409);
        }
      }
    }

    // D2: o lock já exige o pagamento provado no WHERE; recebimento de outro pagamento nunca é travado.
    const recebimento = await bloquearRecebimentoDoPagamento(input.recebimentoId, pagamento.id, tx);
    if (!recebimento || recebimento.pagamentoId !== pagamento.id || recebimento.status !== "CONFIRMADO") {
      throw new PagamentoServiceError("ESTORNO_INVALIDO", "O estorno exige recebimento confirmado deste Pagamento.", 409);
    }
    const parcela = await buscarParcelaPorId(input.parcelaId, tx);
    // C1: a parcela precisa ser de um plano DESTE pagamento (já provado no tenant); id solto não basta.
    const planoDaParcela = parcela ? (await tx.query<{ pagamento_id: string }>("SELECT pagamento_id::text AS pagamento_id FROM pagamento_planos WHERE id = $1::uuid", [parcela.planoId])).rows[0] : undefined;
    if (!parcela || planoDaParcela?.pagamento_id !== pagamento.id) throw new PagamentoServiceError("PARCELA_NAO_ENCONTRADA", "Parcela não encontrada.", 404);

    const valor = centavosParaDinheiro(dinheiroParaCentavos(input.valor, "valor do estorno"));
    // A transacao compartilha um unico pg.Client; mantenha as consultas
    // sequenciais para nao executar client.query em paralelo no mesmo client.
    const alocado = await valorAlocadoConfirmadoRecebimentoParcela(recebimento.id, parcela.id, tx);
    const comprometido = await valorEstornosComprometidos(recebimento.id, parcela.id, existente?.id ?? null, tx);
    const posicao = await posicaoDoPagamento(tx, pagamento.id);
    const devolucoes = await validarEstornoComDevolucoes(tx, posicao, recebimento.id, parcela.id, valor, input.referenciaExterna?.trim(), input.provedorCodigo?.trim(), input.confirmarAgora !== false);
    if (BigInt(dinheiroParaCentavos(valor)) > BigInt(Math.round(alocado * 100) - Math.round(comprometido * 100)) - devolucoes) {
      throw new PagamentoServiceError("ESTORNO_INVALIDO", "O estorno excede o valor líquido alocado deste recebimento na parcela.", 409);
    }

    let estorno = existente ?? await criarEstorno(
      {
        recebimentoId: recebimento.id,
        parcelaId: parcela.id,
        valor,
        motivo: input.motivo?.trim() || null,
        provedorCodigo: input.provedorCodigo?.trim() || null,
        referenciaExterna: input.referenciaExterna?.trim() || null,
        chaveIdempotencia: input.chaveIdempotencia?.trim() || null,
        metadataProvedor: input.metadataProvedor ?? {},
        registradoPorUsuarioId: context.usuarioId ?? null,
      },
      tx,
    );

    if (!existente && input.confirmarAgora === false) {
      await eventoMovimento(tx, posicao, context, 'ESTORNO_SOLICITADO', estorno.id);
      const { fechamento } = await contextoDoPagamento(pagamento, tx);
      if (fechamento.clienteId) await registrarEventoHistorico({
        clienteId: fechamento.clienteId, tipoEvento: "ESTORNO_SOLICITADO", origem: context.origem,
        entidadeTipo: "PAGAMENTO_ESTORNO", entidadeId: estorno.id, usuarioId: context.usuarioId ?? null,
        detalhe: "Estorno solicitado, ainda sem efeito financeiro.", critico: true,
        metadata: { pagamentoId: pagamento.id, valor: estorno.valor },
      }, tx);
      await registrarAuditoria({
        clienteId: fechamento.clienteId, atorTipo: context.usuarioId ? "USUARIO" : "SISTEMA",
        usuarioId: context.usuarioId ?? null, acao: "ESTORNO_SOLICITADO", entidadeTipo: "PAGAMENTO_ESTORNO",
        entidadeId: estorno.id, dadosDepois: { valor: estorno.valor, recebimentoId: recebimento.id, parcelaId: parcela.id },
        origem: context.origem, requestId: context.requestId ?? null, ip: context.ip ?? null, userAgent: context.userAgent ?? null,
      }, tx);
    }

    if (input.confirmarAgora !== false) {
      estorno = (await marcarEstornoConfirmado(estorno.id, tx)) ?? estorno;
      await consolidarCronogramaDoEstorno(tx,posicao,context,estorno.id,input.reprogramacao);
      const pagamentoAtualizado = await recalcularEstados(pagamento, tx);
      await eventoMovimento(tx, posicao, context, 'ESTORNO_CONFIRMADO', estorno.id,{reprogramacaoHash:input.reprogramacao?hashSnapshotContrato(input.reprogramacao):null});
      const { fechamento } = await contextoDoPagamento(pagamentoAtualizado, tx);
      if (fechamento.clienteId) {
        await registrarEventoHistorico(
          {
            clienteId: fechamento.clienteId,
            tipoEvento: "ESTORNO_CONFIRMADO",
            origem: context.origem,
            entidadeTipo: "PAGAMENTO_ESTORNO",
            entidadeId: estorno.id,
            usuarioId: context.usuarioId ?? null,
            detalhe: `Estorno de R$ ${estorno.valor.toFixed(2)} confirmado.`,
            metadata: { pagamentoId: pagamento.id, recebimentoId: recebimento.id, parcelaId: parcela.id },
            critico: true,
          },
          tx,
        );
      }
      await registrarAuditoria(
        {
          clienteId: fechamento.clienteId,
          atorTipo: context.usuarioId ? "USUARIO" : "SISTEMA",
          usuarioId: context.usuarioId ?? null,
          acao: "ESTORNO_CONFIRMADO",
          entidadeTipo: "PAGAMENTO_ESTORNO",
          entidadeId: estorno.id,
          dadosDepois: { valor: estorno.valor, recebimentoId: recebimento.id, parcelaId: parcela.id },
          justificativa: estorno.motivo,
          origem: context.origem,
          requestId: context.requestId ?? null,
          ip: context.ip ?? null,
          userAgent: context.userAgent ?? null,
        },
        tx,
      );
    }

    const atualizado = await buscarPagamentoPorId(pagamento.id, tx) ?? pagamento;
    return { estorno, detalhe: await detalhePagamento(atualizado, tx), reutilizado: existente !== null };
  });
}

export async function registrarComprovantePagamento(input: {
  pagamentoId: string;
  recebimentoId: string;
  nomeArquivo: string;
  mimeType: string;
  tamanhoBytes: number;
  sha256: string;
  localizadorArquivo: string;
}, context: PagamentoServiceContext) {
  return naTransacao(context.executor, async (tx) => {
    const pagamento = await bloquearPagamento(input.pagamentoId, tx);
    if (!pagamento) throw new PagamentoServiceError("PAGAMENTO_NAO_ENCONTRADO", "Pagamento não encontrado.", 404);
    // E2/D2: o recebimento só é lido dentro do pagamento provado.
    const recebimento = await buscarRecebimentoDoPagamento(input.recebimentoId, pagamento.id, tx);
    if (!recebimento || recebimento.pagamentoId !== pagamento.id) {
      throw new PagamentoServiceError("COMPROVANTE_INVALIDO", "O comprovante não pertence a um recebimento deste Pagamento.", 409);
    }
    if (!/^[0-9a-f]{64}$/.test(input.sha256)) {
      throw new PagamentoServiceError("COMPROVANTE_INVALIDO", "SHA-256 do comprovante inválido.", 400);
    }
    if (!input.nomeArquivo.trim() || input.nomeArquivo.trim().length > 255 ||
      !input.mimeType.trim() || input.mimeType.trim().length > 120 ||
      !input.localizadorArquivo.trim() || input.localizadorArquivo.trim().length > 2000 ||
      !Number.isSafeInteger(input.tamanhoBytes) || input.tamanhoBytes <= 0) {
      throw new PagamentoServiceError("COMPROVANTE_INVALIDO", "Metadados do comprovante inválidos.", 400);
    }
    const existente = await buscarComprovantePorHash(recebimento.id, input.sha256, tx);
    if (existente) {
      if (existente.tamanhoBytes !== input.tamanhoBytes || existente.mimeType !== input.mimeType.trim()) {
        throw new PagamentoServiceError("COMPROVANTE_INVALIDO", "Hash já registrado com metadados de integridade diferentes.", 409);
      }
      return { ...existente, reutilizado: true };
    }
    const comprovante = await criarComprovantePagamento(
      {
        recebimentoId: recebimento.id,
        nomeArquivo: input.nomeArquivo.trim(),
        mimeType: input.mimeType.trim(),
        tamanhoBytes: input.tamanhoBytes,
        sha256: input.sha256,
        localizadorArquivo: input.localizadorArquivo.trim(),
        registradoPorUsuarioId: context.usuarioId ?? null,
      },
      tx,
    );
    const { fechamento } = await contextoDoPagamento(pagamento, tx);
    await registrarAuditoria(
      {
        clienteId: fechamento.clienteId,
        atorTipo: context.usuarioId ? "USUARIO" : "SISTEMA",
        usuarioId: context.usuarioId ?? null,
        acao: "COMPROVANTE_PAGAMENTO_REGISTRADO",
        entidadeTipo: "PAGAMENTO_COMPROVANTE",
        entidadeId: comprovante.id,
        dadosDepois: { recebimentoId: recebimento.id, sha256: comprovante.sha256 },
        origem: context.origem,
        requestId: context.requestId ?? null,
        ip: context.ip ?? null,
        userAgent: context.userAgent ?? null,
      },
      tx,
    );
    return { ...comprovante, reutilizado: false };
  });
}

/**
 * 166 — trava do pagamento para a baixa automática do Pix, na ordem única: empresa/configuração da agenda →
 * fechamento → pagamento. Quem mexe na cobrança Pix (parcela_cobrancas_pix) chama esta antes de travá-la.
 */
export async function travarPagamentoParaPix(tx: DbExecutor, empresaId: string, pagamentoId: string) {
  if (!await pagamentoPertenceAoTenant(tx, empresaId, pagamentoId)) throw new PagamentoServiceError("PAGAMENTO_NAO_ENCONTRADO", "Pagamento não encontrado.", 404);
  return bloquearPagamento(pagamentoId, tx);
}
