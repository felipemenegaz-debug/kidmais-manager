/**
 * Conciliação da cobrança Pix das parcelas com o provedor (166, L1): é ela que dá baixa. Webhook só acorda; o estado
 * vale sempre o que o provedor responde AGORA (consulta fora da transação), nunca o corpo do aviso nem a ordem deles.
 *
 * Critério de crédito (todos): id e referência ligados à cobrança, billingType=PIX, status=RECEIVED, valor bruto exato,
 * sem devolução nem disputa, líquido e data do crédito conclusivos (senão nova consulta e, persistindo, a conferir:
 * nunca inventa tarifa nem data). Então, numa transação na ordem agenda/empresa → fechamento → pagamento → linhas
 * financeiras → cobrança, a parcela é revalidada na posição atual (saldo E vencimento iguais aos da emissão) e a baixa sai pelo ator SISTEMA
 * (registrarRecebimentoPixConciliado), com data efetiva e tarifa (bruto − líquido validado). Qualquer divergência vira
 * um item "a conferir" (um por motivo e operação) e a cobrança sai do conjunto aberto como CONFERIR — nunca baixa errada.
 * PAYMENT_CONFIRMED (CONFIRMED) é só prudência: espera. RECEIVED_IN_CASH vai a conferir. Devolução ou disputa depois da
 * baixa: uma pendência aberta por cobrança (verificarAposBaixa). Cobrança ainda pagável com valor ou forma diferentes do
 * emitido: COBRANCA_DIVERGENTE (sai do conjunto aberto e é excluída no provedor). Criação incerta: procura pela
 * referência (1 liga; 0 tenta de novo e depois conferir; várias = conferir).
 *
 * Fora do conjunto aberto (CONFERIR, CANCELADA, EXPIRADA, FALHOU) a cobrança ainda é olhada: crédito tardio vira item
 * CREDITO_TARDIO (um por operação, nunca baixa sozinho) e, em CONFERIR, a conferência periódica reconsulta e exclui no
 * provedor o que ainda puder ser pago; só com a cobrança comprovadamente não pagável (encerrada_no_provedor_em) e os itens
 * resolvidos é que o QR estático e a nova emissão voltam (bloqueio.ts).
 *
 * Segundo crédito com a mesma referência (outra cobrança do provedor ligada à nossa): em qualquer estado, o id do aviso
 * é reconsultado; nas baixadas recentes, a conferência periódica também busca pela referência. Crédito = item
 * CREDITO_TARDIO por operação; pendente = exclusão no provedor.
 *
 * Fila sem fome: cobranças andam por consultado_em e avisos por tentado_em, avançados em TODO desfecho; cada empresa tem
 * orçamento de tempo por rodada dividido entre as filas (cada uma com a sua fatia e ao menos um item), uma rodada por
 * empresa por vez (reserva no banco) e a rodada de todas tem prazo total com rodízio persistente entre empresas.
 */
import { randomUUID } from 'node:crypto';
import type { DbExecutor } from '../../../db/contracts';
import { registrarRecebimentoPixConciliado, travarPagamentoParaPix } from '../../services/pagamento.service';
import { ProvedorPixError, STATUS_DISPUTA, UUID_PIX, type CobrancaProvedor, type ProvedorPix } from '../provedor/contrato.ts';
import { apagarCredenciaisDrenadas, conexaoPorId, credencialDaConta, provedorDaConexao, type LinhaConexao } from './conexao.ts';
import { cadeiaDaParcela, tituloElegivel } from './elegibilidade.ts';
import { escopoPix, hojeBrasilia, pixProvedorInstalado, qrVencido, sha256, type DepsPix } from './banco.ts';

export type LinhaCobrancaPix = {
  id: string; empresa_id: string; conexao_id: string; pagamento_id: string; parcela_id: string; valor_centavos: string;
  vencimento: string; id_externo: string | null; copia_e_cola: string | null; estado: string; cancelar: boolean;
  motivo_cancelamento: string | null; tentativas: number; recebimento_id: string | null; atualizado_em: string; criado_em: string;
  encerrada_no_provedor_em: string | null; parcela_vencimento: string; inconclusivas: number; expira_em: string | null;
};
const COLUNAS = `id::text, empresa_id::text, conexao_id::text, pagamento_id::text, parcela_id::text, valor_centavos::text, vencimento::text,
  id_externo, copia_e_cola, estado, cancelar, motivo_cancelamento, tentativas, recebimento_id::text, atualizado_em::text, criado_em::text, encerrada_no_provedor_em::text,
  parcela_vencimento::text, inconclusivas, to_char(expira_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS expira_em`;

export type MotivoConferir = 'VALOR_DIVERGENTE' | 'SALDO_DIVERGENTE' | 'PARCELA_INELEGIVEL' | 'VENCIMENTO_ALTERADO' | 'BAIXA_RECUSADA' | 'NAO_E_PIX'
  | 'RECEBIDO_EM_DINHEIRO' | 'DEVOLUCAO_OU_DISPUTA' | 'COBRANCA_ENCERRADA' | 'CRIACAO_INCERTA' | 'VARIAS_COBRANCAS' | 'DEVOLUCAO_APOS_BAIXA' | 'COBRANCA_DIVERGENTE'
  | 'CREDITO_TARDIO' | 'DADOS_INCONCLUSIVOS' | 'AVISO_SEM_CONCLUSAO';

/** Tentativas de busca pela referência antes de mandar a criação incerta para conferência manual. */
export const LIMITE_BUSCAS_INCERTA = 5;
/** CRIANDO parado além disto = queda entre criar no provedor e gravar: vira INCERTA. */
export const CRIANDO_PARADO_MS = 2 * 60_000;
/**
 * Cobrança em CONFERIR sem id externo: busca vazia pela referência não prova ausência (o índice do provedor pode atrasar).
 * Só depois deste prazo desde a criação (somado às buscas vazias da fase INCERTA) a ausência conta como confirmada.
 */
export const PRAZO_AUSENCIA_CONFIRMADA_MS = 24 * 60 * 60_000;
/** Consultas seguidas com crédito de líquido ou data inconclusivos antes de mandar a conferir (sem baixa). */
export const LIMITE_INCONCLUSIVAS = 5;
/** Aviso que não conclui (provedor fora): depois de tantas tentativas E desta idade vira ESGOTADO, pendência da Gestão. */
export const AVISO_TENTATIVAS_MAX = 30;
export const AVISO_IDADE_MAX_MS = 24 * 60 * 60_000;
/** Orçamento de tempo de uma empresa numa rodada (uma empresa lenta não trava as outras). */
export const ORCAMENTO_EMPRESA_MS = 45_000;
/** Prazo total da rodada de todas as empresas (abaixo do teto da rodada embutida). */
export const PRAZO_RODADA_MS = 10 * 60_000;

class RecusaBaixa extends Error {
  constructor(readonly motivo: MotivoConferir) { super(motivo); }
}
const ERROS_DE_CONCORRENCIA = new Set(['40P01', '40001', '55P03', '57014', '25P02']);
/** Fora do conjunto aberto e sem baixa: ainda olhada pelo aviso (e CONFERIR pagável, pela conferência periódica). */
const FORA_DO_CONJUNTO = ['CONFERIR', 'CANCELADA', 'EXPIRADA', 'FALHOU'];
/** Status de quem já recebeu (crédito, mesmo que depois devolvido ou disputado). */
const STATUS_CREDITO = new Set(['RECEIVED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED', ...STATUS_DISPUTA]);

export type ResultadoConciliacao = 'BAIXADA' | 'CONFERIR' | 'AGUARDANDO' | 'CANCELADA' | 'EXPIRADA' | 'LIGADA' | 'SEM_ACAO' | 'INDISPONIVEL';

async function lerCobranca(tx: DbExecutor, empresaId: string, cobrancaId: string, travar = false) {
  await escopoPix(tx, empresaId);
  return (await tx.query<LinhaCobrancaPix>(`SELECT ${COLUNAS} FROM parcela_cobrancas_pix WHERE id = $1::uuid AND empresa_id = $2::uuid${travar ? ' FOR UPDATE' : ''}`,
    [cobrancaId, empresaId])).rows[0] ?? null;
}

/** Transação de escrita sobre a cobrança: trava o pagamento ANTES da cobrança (ordem única) e relê a cobrança travada. */
async function naCobranca<T>(deps: DepsPix, c: LinhaCobrancaPix, trabalho: (tx: DbExecutor, atual: LinhaCobrancaPix) => Promise<T>) {
  return deps.transacao(async (tx) => {
    await travarPagamentoParaPix(tx, c.empresa_id, c.pagamento_id);
    const atual = await lerCobranca(tx, c.empresa_id, c.id, true);
    if (!atual) throw new Error('cobrança sumiu');
    return trabalho(tx, atual);
  });
}

/**
 * Motivos de um crédito RECEBIDO que não virou baixa: o item leva o id do pagamento no provedor como operação. O mesmo
 * crédito visto de novo (outro aviso, conferência periódica) não abre CREDITO_TARDIO, nem depois de resolvido. Cobrança
 * ainda pagável divergente (COBRANCA_DIVERGENTE) não está aqui: o crédito que vier depois nela abre CREDITO_TARDIO.
 */
const MOTIVOS_DE_CREDITO: readonly MotivoConferir[] = ['VALOR_DIVERGENTE', 'SALDO_DIVERGENTE', 'PARCELA_INELEGIVEL', 'VENCIMENTO_ALTERADO',
  'BAIXA_RECUSADA', 'NAO_E_PIX', 'RECEBIDO_EM_DINHEIRO', 'DEVOLUCAO_OU_DISPUTA', 'DADOS_INCONCLUSIVOS'];

/**
 * Sempre com a cobrança travada (naCobranca): dois avisos do mesmo crédito não abrem duas pendências, e a cobrança tem
 * no máximo uma devolução/disputa aberta (DEVOLUCAO_APOS_BAIXA).
 */
async function registrarConferir(tx: DbExecutor, c: LinhaCobrancaPix, motivo: MotivoConferir, operacao = '', valorCentavos: number | null = null) {
  await escopoPix(tx, c.empresa_id);
  await tx.query(
    `INSERT INTO pix_a_conferir (empresa_id, cobranca_id, parcela_id, motivo, operacao, valor_centavos)
     SELECT $1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::bigint
      WHERE NOT ($4::text = 'CREDITO_TARDIO' AND $5::text <> '' AND EXISTS (
              SELECT 1 FROM pix_a_conferir WHERE cobranca_id = $2::uuid AND operacao = $5::text AND motivo = ANY ($7::text[])))
        AND NOT ($4::text = 'DEVOLUCAO_APOS_BAIXA' AND EXISTS (
              SELECT 1 FROM pix_a_conferir WHERE cobranca_id = $2::uuid AND motivo = $4::text AND estado = 'ABERTO'))
     ON CONFLICT (cobranca_id, motivo, operacao) DO NOTHING`,
    [c.empresa_id, c.id, c.parcela_id, motivo, operacao, valorCentavos, MOTIVOS_DE_CREDITO]);
}

/** Crédito que não vira baixa: item a conferir e a cobrança sai do conjunto aberto (CONFERIR). */
async function paraConferir(tx: DbExecutor, c: LinhaCobrancaPix, motivo: MotivoConferir, operacao = '', valorCentavos: number | null = null, naoPagavel = false) {
  let atual = c;
  if (atual.estado === 'CRIANDO') {
    await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'INCERTA' WHERE id = $1::uuid`, [c.id]);
    atual = { ...c, estado: 'INCERTA' };
  }
  await registrarConferir(tx, atual, motivo, operacao, valorCentavos);
  if (['INCERTA', 'ATIVA', 'CANCELANDO'].includes(atual.estado))
    await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'CONFERIR' WHERE id = $1::uuid`, [c.id]);
  // Já paga (crédito recebido) ou inexistente no provedor: não pode ser paga de novo; o item a conferir segura o bloqueio.
  if (naoPagavel)
    await tx.query(`UPDATE parcela_cobrancas_pix SET encerrada_no_provedor_em = clock_timestamp() WHERE id = $1::uuid AND encerrada_no_provedor_em IS NULL`, [c.id]);
  return 'CONFERIR' as const;
}

/** Referência do provedor qualificada por empresa, ambiente e conta (cabe em 160; senão o hash do mesmo texto). */
export function referenciaProvedor(conexao: Pick<LinhaConexao, 'ambiente' | 'conta_id' | 'empresa_id'>, pagamentoExternoId: string) {
  const texto = `ASAAS:${conexao.ambiente}:${conexao.conta_id}:${conexao.empresa_id}:${pagamentoExternoId}`;
  return texto.length <= 160 ? texto : `ASAAS:H:${sha256(texto)}`;
}

type DadosCredito = { taxaCentavos: number; recebidoEm: string };

/**
 * Tarifa e data efetiva só de dados conclusivos do provedor. Líquido ausente, não positivo ou acima do bruto, e data
 * ausente, inválida ou no futuro = inconclusivo (nulo): nada de tarifa zero nem "agora" inventados. Data de hoje = o
 * instante da conciliação; dia anterior = meio-dia de Brasília.
 */
function dadosDoCredito(p: CobrancaProvedor, agora: Date): DadosCredito | null {
  const hoje = hojeBrasilia(agora);
  if (p.liquidoCentavos == null || !Number.isSafeInteger(p.liquidoCentavos) || p.liquidoCentavos <= 0 || p.liquidoCentavos > p.valorCentavos) return null;
  if (!p.pagoEm || !/^\d{4}-\d{2}-\d{2}$/.test(p.pagoEm) || p.pagoEm > hoje) return null;
  const meioDia = new Date(`${p.pagoEm}T12:00:00-03:00`);
  if (Number.isNaN(meioDia.getTime()) || meioDia.toISOString().slice(0, 10) !== p.pagoEm) return null;
  return { taxaCentavos: p.valorCentavos - p.liquidoCentavos, recebidoEm: p.pagoEm === hoje ? agora.toISOString() : meioDia.toISOString() };
}

/** Crédito inconclusivo: sem baixa; conta a consulta e, no limite, a conferir (crédito recebido: não pagável). */
async function creditoInconclusivo(deps: DepsPix, c: LinhaCobrancaPix, p: CobrancaProvedor): Promise<ResultadoConciliacao> {
  return naCobranca(deps, c, async (tx, atual) => {
    if (!['ATIVA', 'CANCELANDO'].includes(atual.estado) || atual.id_externo !== p.id) return 'SEM_ACAO';
    const n = atual.inconclusivas + 1;
    deps.log?.('pix_parcela_dados_inconclusivos', { cobrancaId: atual.id, consultas: n });
    if (n >= LIMITE_INCONCLUSIVAS) return paraConferir(tx, atual, 'DADOS_INCONCLUSIVOS', p.id, p.valorCentavos, true);
    await tx.query(`UPDATE parcela_cobrancas_pix SET inconclusivas = $2 WHERE id = $1::uuid`, [atual.id, n]);
    return 'AGUARDANDO';
  });
}

async function baixar(deps: DepsPix, c: LinhaCobrancaPix, conexao: LinhaConexao, p: CobrancaProvedor, dados: DadosCredito): Promise<ResultadoConciliacao> {
  return naCobranca(deps, c, async (tx, atual) => {
    if (atual.estado === 'PAGA') return 'BAIXADA';
    if (!['ATIVA', 'CANCELANDO'].includes(atual.estado) || atual.id_externo !== p.id) return 'SEM_ACAO';
    const valor = Number(atual.valor_centavos);
    await tx.query('SAVEPOINT pix_baixa');
    try {
      const r = await registrarRecebimentoPixConciliado(tx, {
        empresaId: atual.empresa_id, pagamentoId: atual.pagamento_id, parcelaId: atual.parcela_id, cobrancaPixId: atual.id,
        valorCentavos: valor, recebidoEm: dados.recebidoEm, referenciaExterna: referenciaProvedor(conexao, p.id),
        chaveIdempotencia: `PIX_PARCELA:${atual.id}`, taxaCentavos: dados.taxaCentavos, requestId: randomUUID(),
        revalidar: async (t) => {
          const cadeia = await cadeiaDaParcela(t, atual.empresa_id, atual.parcela_id);
          if (!cadeia || cadeia.pagamento_id !== atual.pagamento_id) throw new RecusaBaixa('PARCELA_INELEGIVEL');
          const titulo = await tituloElegivel(t, atual.empresa_id, cadeia, hojeBrasilia(deps.agora()));
          if (!titulo) throw new RecusaBaixa('PARCELA_INELEGIVEL');
          // Vencimento do contrato na emissão (parcela_vencimento; o vencimento do QR pode ser o dia da emissão quando a
          // parcela já estava vencida) contra o vigente, sob trava: alterado = a conferir, mesmo com o saldo igual.
          if (titulo.vencimento !== atual.parcela_vencimento) throw new RecusaBaixa('VENCIMENTO_ALTERADO');
          if (titulo.saldoCentavos !== valor) throw new RecusaBaixa('SALDO_DIVERGENTE');
        },
      });
      await tx.query('RELEASE SAVEPOINT pix_baixa');
      await escopoPix(tx, atual.empresa_id);
      await tx.query(
        `UPDATE parcela_cobrancas_pix SET estado = 'PAGA', recebimento_id = $2::uuid, pago_em = $3::timestamptz, taxa_centavos = $4 WHERE id = $1::uuid`,
        [atual.id, r.recebimento.id, dados.recebidoEm, dados.taxaCentavos]);
      deps.log?.('pix_parcela_baixada', { cobrancaId: atual.id, reutilizado: r.reutilizado, conflitoAgenda: r.reserva.conflito });
      return 'BAIXADA';
    } catch (e) {
      const code = (e as { code?: unknown })?.code;
      if (typeof code === 'string' && ERROS_DE_CONCORRENCIA.has(code)) throw e;
      await tx.query('ROLLBACK TO SAVEPOINT pix_baixa');
      const motivo = e instanceof RecusaBaixa ? e.motivo : 'BAIXA_RECUSADA';
      deps.log?.('pix_parcela_baixa_recusada', { cobrancaId: atual.id, motivo });
      return paraConferir(tx, atual, motivo, p.id, valor, true);
    }
  });
}

async function encerrarNoProvedor(deps: DepsPix, c: LinhaCobrancaPix, provedor: ProvedorPix, expirada: boolean): Promise<ResultadoConciliacao> {
  try {
    await provedor.excluir(c.id_externo!);
  } catch (e) {
    // Recusa (já paga, por exemplo) ou incerteza: a próxima consulta decide. Nunca marca cancelada sem o provedor confirmar.
    if (e instanceof ProvedorPixError && e.code === 'NAO_ENCONTRADA') return naCobranca(deps, c, (tx, atual) => paraConferir(tx, atual, 'COBRANCA_ENCERRADA', '', null, true));
    return 'AGUARDANDO';
  }
  return naCobranca(deps, c, async (tx, atual) => {
    if (!['ATIVA', 'CANCELANDO'].includes(atual.estado)) return 'SEM_ACAO';
    const destino = expirada || atual.motivo_cancelamento === 'EXPIRADA' ? 'EXPIRADA' : 'CANCELADA';
    await tx.query(`UPDATE parcela_cobrancas_pix SET estado = $2 WHERE id = $1::uuid`, [atual.id, destino]);
    return destino;
  });
}

/** Criação incerta (ou CRIANDO parado): procura pela referência; nunca repete o POST. */
async function resolverIncerta(deps: DepsPix, c: LinhaCobrancaPix, conexao: LinhaConexao, provedor: ProvedorPix): Promise<ResultadoConciliacao> {
  let achadas: CobrancaProvedor[];
  try {
    achadas = (await provedor.buscarPorReferencia(c.id)).filter((p) => !p.excluida);
  } catch {
    return 'INDISPONIVEL';
  }
  if (achadas.length > 1)
    return naCobranca(deps, c, async (tx, atual) => {
      if (!['CRIANDO', 'INCERTA'].includes(atual.estado)) return 'SEM_ACAO';
      for (const a of achadas) await registrarConferir(tx, atual, 'VARIAS_COBRANCAS', a.id, a.valorCentavos);
      return paraConferir(tx, atual, 'VARIAS_COBRANCAS', achadas[0].id, achadas[0].valorCentavos);
    });
  if (achadas.length === 0)
    return naCobranca(deps, c, async (tx, atual) => {
      if (!['CRIANDO', 'INCERTA'].includes(atual.estado)) return 'SEM_ACAO';
      const tentativas = atual.tentativas + 1;
      if (tentativas > LIMITE_BUSCAS_INCERTA) return paraConferir(tx, atual, 'CRIACAO_INCERTA');
      await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'INCERTA', tentativas = $2 WHERE id = $1::uuid`, [atual.id, tentativas]);
      return 'AGUARDANDO';
    });
  const achada = achadas[0];
  // Valor ou forma diferentes do emitido, antes de ligar o QR: crédito já recebido vai a conferir como crédito; ainda
  // pagável = COBRANCA_DIVERGENTE (a conferência periódica a exclui, e o crédito que vier depois abre CREDITO_TARDIO).
  if (achada.valorCentavos !== Number(c.valor_centavos) || achada.billingType !== 'PIX')
    return naCobranca(deps, c, (tx, atual) => STATUS_CREDITO.has(achada.status)
      ? paraConferir(tx, atual, achada.billingType !== 'PIX' ? 'NAO_E_PIX' : 'VALOR_DIVERGENTE', achada.id, achada.valorCentavos, true)
      : paraConferir(tx, atual, 'COBRANCA_DIVERGENTE', achada.id, achada.valorCentavos));
  let qr: { copiaECola: string; expiraEm: Date | null } | null = null;
  try { qr = await provedor.qrCode(achada.id); } catch { qr = null; }
  const ligada = await naCobranca(deps, c, async (tx, atual) => {
    if (!['CRIANDO', 'INCERTA'].includes(atual.estado)) return false;
    await tx.query(
      `UPDATE parcela_cobrancas_pix SET estado = CASE WHEN cancelar THEN 'CANCELANDO' ELSE 'ATIVA' END, id_externo = $2, copia_e_cola = $3, expira_em = $4 WHERE id = $1::uuid`,
      [atual.id, achada.id, qr?.copiaECola ?? null, qr?.expiraEm ?? null]);
    return true;
  });
  if (!ligada) return 'SEM_ACAO';
  const religada = await deps.transacao((tx) => lerCobranca(tx, c.empresa_id, c.id));
  return religada ? conciliarLinha(deps, religada, conexao, provedor, 'LIGADA') : 'LIGADA';
}

/**
 * Outras cobranças do provedor com a NOSSA referência além da ligada (segundo POST que o provedor duplicou, por exemplo):
 * o id do aviso (se diferente do ligado) e, com buscar, a busca pela referência. Crédito = item CREDITO_TARDIO por
 * operação (nunca baixa); pendente = pede a exclusão; exclusão não confirmada, CONFIRMED ou status desconhecido = ainda
 * viva (o aviso fica pendente e é tentado de novo). Nulo = provedor fora.
 */
async function outrasDaReferencia(c: LinhaCobrancaPix, provedor: ProvedorPix, avisoPagamentoId: string | null, buscar: boolean) {
  const porId = new Map<string, CobrancaProvedor>();
  try {
    if (avisoPagamentoId && avisoPagamentoId !== c.id_externo) {
      try {
        porId.set(avisoPagamentoId, await provedor.consultar(avisoPagamentoId));
      } catch (e) {
        if (!(e instanceof ProvedorPixError && e.code === 'NAO_ENCONTRADA')) throw e;
      }
    }
    if (buscar) for (const p of await provedor.buscarPorReferencia(c.id)) if (p.id !== c.id_externo && !porId.has(p.id)) porId.set(p.id, p);
  } catch {
    return null;
  }
  const creditos: CobrancaProvedor[] = [];
  let viva = false;
  for (const p of porId.values()) {
    if (p.referencia !== c.id || p.excluida) continue;
    if (STATUS_CREDITO.has(p.status)) { creditos.push(p); continue; }
    if (p.status === 'PENDING' || p.status === 'OVERDUE') {
      try {
        await provedor.excluir(p.id);
      } catch (e) {
        if (!(e instanceof ProvedorPixError && e.code === 'NAO_ENCONTRADA')) viva = true;
      }
      continue;
    }
    viva = true;
  }
  return { creditos, viva };
}

/** Aviso que acordou a conciliação: id do pagamento no provedor, tipo do evento e id da entrega. */
export type AvisoPix = { pagamentoId: string; tipo: string | null; eventoId: string };

/**
 * Depois da baixa: UMA pendência aberta por cobrança (DEVOLUCAO_APOS_BAIXA) por qualquer sinal: status de devolução ou
 * disputa, total de devoluções > 0 ou aviso de devolução/disputa desta cobrança (só depois de a consulta provar que é a
 * nossa; abre mesmo que a consulta ainda não mostre nada). A operação é a situação vista (status:quantidade): resolvida,
 * a mesma situação não reabre; devolução ou disputa nova muda a situação e abre outra. Segundo crédito com a mesma
 * referência vira CREDITO_TARDIO.
 */
async function verificarAposBaixa(deps: DepsPix, c: LinhaCobrancaPix, provedor: ProvedorPix, aviso: AvisoPix | null): Promise<ResultadoConciliacao> {
  let p: CobrancaProvedor; let devolucoes: number;
  try {
    p = await provedor.consultar(c.id_externo!);
    devolucoes = await provedor.devolucoes(c.id_externo!);
  } catch {
    return 'INDISPONIVEL';
  }
  const avisoDeDevolucao = aviso?.pagamentoId === c.id_externo && p.referencia === c.id && /REFUND|CHARGEBACK/.test(aviso.tipo ?? '');
  const sinal = STATUS_DISPUTA.has(p.status) || devolucoes > 0 || avisoDeDevolucao ? `${p.status}:${devolucoes}` : null;
  const outras = await outrasDaReferencia(c, provedor, aviso?.pagamentoId ?? null, true);
  await naCobranca(deps, c, async (tx, atual) => {
    if (sinal) await registrarConferir(tx, atual, 'DEVOLUCAO_APOS_BAIXA', sinal, p.valorCentavos);
    for (const o of outras?.creditos ?? []) await registrarConferir(tx, atual, 'CREDITO_TARDIO', o.id, o.valorCentavos);
  });
  if (outras?.creditos.length) deps.log?.('pix_parcela_credito_tardio', { cobrancaId: c.id });
  if (!outras || outras.viva) return 'INDISPONIVEL';
  return outras.creditos.length ? 'CONFERIR' : 'SEM_ACAO';
}

/**
 * Cobrança fora do conjunto aberto (CONFERIR, CANCELADA, EXPIRADA, FALHOU): consulta FORA da transação o id externo da
 * cobrança e o id do aviso (se houver) e, em CONFERIR ou sem id, também a busca pela referência. Crédito com a nossa
 * referência = item CREDITO_TARDIO por operação (nunca baixa); pendente = pede a exclusão no provedor. Pagável comprovado
 * (exclusão não confirmada, CONFIRMED, status desconhecido) reabre: volta a CONFERIR sem encerrada_no_provedor_em, e a
 * parcela volta a ficar bloqueada. Sem id externo, busca vazia só confirma a ausência depois de PRAZO_AUSENCIA_CONFIRMADA_MS.
 */
async function verificarForaDoConjunto(deps: DepsPix, c: LinhaCobrancaPix, provedor: ProvedorPix, avisoPagamentoId: string | null = null): Promise<ResultadoConciliacao> {
  const porId = new Map<string, CobrancaProvedor>();
  try {
    for (const id of new Set([c.id_externo, avisoPagamentoId].filter((x): x is string => Boolean(x)))) {
      try {
        porId.set(id, await provedor.consultar(id));
      } catch (e) {
        if (!(e instanceof ProvedorPixError && e.code === 'NAO_ENCONTRADA')) throw e;
      }
    }
    if (c.estado === 'CONFERIR' || !c.id_externo)
      for (const p of await provedor.buscarPorReferencia(c.id)) if (!porId.has(p.id)) porId.set(p.id, p);
  } catch {
    return 'INDISPONIVEL';
  }
  const creditos: CobrancaProvedor[] = [];
  let pagavel = false;
  let nossas = 0;
  for (const p of porId.values()) {
    if (p.referencia !== c.id) {
      // O id gravado da cobrança com outra referência: nunca exclui cobrança alheia; fica bloqueada para a Gestão.
      if (p.id === c.id_externo && !p.excluida) pagavel = true;
      continue;
    }
    nossas += 1;
    if (p.excluida) continue;
    if (STATUS_CREDITO.has(p.status)) { creditos.push(p); continue; }
    if (p.status === 'PENDING' || p.status === 'OVERDUE') {
      try {
        await provedor.excluir(p.id);
      } catch (e) {
        // Recusa (paga no meio do caminho) ou incerteza: continua pagável; a próxima consulta decide.
        if (!(e instanceof ProvedorPixError && e.code === 'NAO_ENCONTRADA')) pagavel = true;
      }
      continue;
    }
    pagavel = true; // CONFIRMED ou status desconhecido: espera a próxima consulta.
  }
  // Sem id e nada nosso achado: ausência só conta depois do prazo desde a criação.
  const semProva = c.estado === 'CONFERIR' && !c.id_externo && nossas === 0
    && deps.agora().getTime() - new Date(c.criado_em).getTime() < PRAZO_AUSENCIA_CONFIRMADA_MS;
  // O aviso trouxe o id da nossa cobrança que estava sem id: grava, e as próximas consultas são definitivas.
  const idDoAviso = !c.id_externo && avisoPagamentoId && porId.get(avisoPagamentoId)?.referencia === c.id ? avisoPagamentoId : null;
  return naCobranca(deps, c, async (tx, atual) => {
    if (!FORA_DO_CONJUNTO.includes(atual.estado)) return 'SEM_ACAO';
    if (idDoAviso && !atual.id_externo)
      await tx.query(`UPDATE parcela_cobrancas_pix SET id_externo = $2 WHERE id = $1::uuid AND id_externo IS NULL`, [atual.id, idDoAviso]);
    for (const p of creditos) await registrarConferir(tx, atual, 'CREDITO_TARDIO', p.id, p.valorCentavos);
    if (pagavel && (atual.estado !== 'CONFERIR' || atual.encerrada_no_provedor_em))
      // Reabre: ainda pagável no provedor, a parcela volta a ficar bloqueada até a exclusão ser confirmada.
      await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'CONFERIR', encerrada_no_provedor_em = NULL WHERE id = $1::uuid`, [atual.id]);
    else if (!pagavel && !semProva)
      await tx.query(`UPDATE parcela_cobrancas_pix SET encerrada_no_provedor_em = coalesce(encerrada_no_provedor_em, clock_timestamp()) WHERE id = $1::uuid`, [atual.id]);

    if (creditos.length) deps.log?.('pix_parcela_credito_tardio', { cobrancaId: atual.id });
    return creditos.length ? 'CONFERIR' : pagavel || semProva ? 'AGUARDANDO' : 'SEM_ACAO';
  });
}

async function conciliarLinha(deps: DepsPix, c: LinhaCobrancaPix, conexao: LinhaConexao, provedor: ProvedorPix, padrao: ResultadoConciliacao = 'SEM_ACAO', aviso: AvisoPix | null = null): Promise<ResultadoConciliacao> {
  if (c.estado === 'PAGA') return verificarAposBaixa(deps, c, provedor, aviso);
  const avisoPagamentoId = aviso?.pagamentoId ?? null;
  if (c.estado === 'CRIANDO') {
    if (deps.agora().getTime() - new Date(c.criado_em).getTime() < CRIANDO_PARADO_MS) return 'AGUARDANDO';
    return resolverIncerta(deps, c, conexao, provedor);
  }
  if (c.estado === 'INCERTA') return resolverIncerta(deps, c, conexao, provedor);
  // Fora do conjunto aberto: aviso sempre reconsulta (com o id que veio nele); sem aviso, CONFERIR já encerrada não muda.
  if (FORA_DO_CONJUNTO.includes(c.estado)) {
    if (!avisoPagamentoId && c.estado === 'CONFERIR' && c.encerrada_no_provedor_em) return padrao;
    return verificarForaDoConjunto(deps, c, provedor, avisoPagamentoId);
  }
  if (c.estado !== 'ATIVA' && c.estado !== 'CANCELANDO') return padrao;

  // Aviso com outro id que não o ligado: segundo crédito (ou cobrança duplicada pendente) com a nossa referência.
  let avisoVivo = false;
  if (avisoPagamentoId && c.id_externo && avisoPagamentoId !== c.id_externo) {
    const outras = await outrasDaReferencia(c, provedor, avisoPagamentoId, false);
    if (!outras) return 'INDISPONIVEL';
    if (outras.creditos.length) {
      await naCobranca(deps, c, async (tx, atual) => {
        for (const o of outras.creditos) await registrarConferir(tx, atual, 'CREDITO_TARDIO', o.id, o.valorCentavos);
      });
      deps.log?.('pix_parcela_credito_tardio', { cobrancaId: c.id });
    }
    avisoVivo = outras.viva;
  }
  const resultado = await conciliarAberta(deps, c, conexao, provedor);
  return avisoVivo ? 'INDISPONIVEL' : resultado;
}

async function conciliarAberta(deps: DepsPix, c: LinhaCobrancaPix, conexao: LinhaConexao, provedor: ProvedorPix): Promise<ResultadoConciliacao> {
  let p: CobrancaProvedor;
  try {
    p = await provedor.consultar(c.id_externo!);
  } catch (e) {
    if (e instanceof ProvedorPixError && e.code === 'NAO_ENCONTRADA') return naCobranca(deps, c, (tx, atual) => paraConferir(tx, atual, 'COBRANCA_ENCERRADA', '', null, true));
    return 'INDISPONIVEL';
  }
  if (p.referencia !== c.id) return naCobranca(deps, c, (tx, atual) => paraConferir(tx, atual, 'COBRANCA_DIVERGENTE', p.id));
  if (p.status === 'RECEIVED') {
    if (p.billingType !== 'PIX') return naCobranca(deps, c, (tx, atual) => paraConferir(tx, atual, 'NAO_E_PIX', p.id, p.valorCentavos, true));
    if (p.valorCentavos !== Number(c.valor_centavos)) return naCobranca(deps, c, (tx, atual) => paraConferir(tx, atual, 'VALOR_DIVERGENTE', p.id, p.valorCentavos, true));
    let devolucoes;
    try { devolucoes = await provedor.devolucoes(p.id); } catch { return 'INDISPONIVEL'; }
    if (devolucoes > 0) return naCobranca(deps, c, (tx, atual) => paraConferir(tx, atual, 'DEVOLUCAO_OU_DISPUTA', p.id, p.valorCentavos, true));
    const dados = dadosDoCredito(p, deps.agora());
    if (!dados) return creditoInconclusivo(deps, c, p);
    return baixar(deps, c, conexao, p, dados);
  }
  if (p.status === 'RECEIVED_IN_CASH') return naCobranca(deps, c, (tx, atual) => paraConferir(tx, atual, 'RECEBIDO_EM_DINHEIRO', p.id, p.valorCentavos, true));
  if (STATUS_DISPUTA.has(p.status)) return naCobranca(deps, c, (tx, atual) => paraConferir(tx, atual, 'DEVOLUCAO_OU_DISPUTA', p.id, p.valorCentavos, true));
  if (p.status === 'CONFIRMED') return 'AGUARDANDO';
  if (p.excluida) {
    return naCobranca(deps, c, async (tx, atual) => {
      if (!['ATIVA', 'CANCELANDO'].includes(atual.estado)) return 'SEM_ACAO';
      const destino = atual.motivo_cancelamento === 'EXPIRADA' ? 'EXPIRADA' : 'CANCELADA';
      await tx.query(`UPDATE parcela_cobrancas_pix SET estado = $2 WHERE id = $1::uuid`, [atual.id, destino]);
      return destino;
    });
  }
  if (p.status === 'PENDING' || p.status === 'OVERDUE') {
    if (c.estado === 'CANCELANDO' || c.cancelar) return encerrarNoProvedor(deps, c, provedor, false);
    // Alterada no provedor (valor ou forma diferentes do emitido): o QR não é reaproveitado; a conferência periódica a exclui.
    if (p.valorCentavos !== Number(c.valor_centavos) || p.billingType !== 'PIX')
      return naCobranca(deps, c, (tx, atual) => paraConferir(tx, atual, 'COBRANCA_DIVERGENTE', p.id, p.valorCentavos));
    if (qrVencido(c, deps.agora())) {
      const marcada = await naCobranca(deps, c, async (tx, atual) => {
        if (atual.estado !== 'ATIVA') return false;
        await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'CANCELANDO', cancelar = true, motivo_cancelamento = coalesce(motivo_cancelamento, 'EXPIRADA') WHERE id = $1::uuid`, [atual.id]);
        return true;
      });
      return marcada ? encerrarNoProvedor(deps, c, provedor, true) : 'SEM_ACAO';
    }
    if (!c.copia_e_cola) {
      try {
        const qr = await provedor.qrCode(p.id);
        await naCobranca(deps, c, async (tx, atual) => {
          if (atual.estado === 'ATIVA' && !atual.copia_e_cola)
            await tx.query(`UPDATE parcela_cobrancas_pix SET copia_e_cola = $2, expira_em = $3 WHERE id = $1::uuid`, [atual.id, qr.copiaECola, qr.expiraEm]);
        });
      } catch { /* tenta no próximo ciclo */ }
    }
    return 'AGUARDANDO';
  }
  return 'AGUARDANDO';
}

/**
 * Concilia uma cobrança (empresa já comprovada pelo chamador pela rota). A versão dona segue responsável; a consulta usa a
 * credencial mais nova da MESMA conta (credencialDaConta): a devolução depois da reconexão não se perde e a chave nova
 * drena o que a antiga, revogada, deixou aberto.
 */
export async function conciliarCobranca(deps: DepsPix, empresaId: string, cobrancaId: string, aviso: AvisoPix | null = null): Promise<ResultadoConciliacao> {
  const lido = await deps.transacao(async (tx) => {
    if (!await pixProvedorInstalado(tx)) return null;
    const c = await lerCobranca(tx, empresaId, cobrancaId);
    if (!c) return null;
    const conexao = await conexaoPorId(tx, empresaId, c.conexao_id);
    if (!conexao) return null;
    return { c, conexao, fonte: await credencialDaConta(tx, conexao) };
  });
  // Sem credencial viva na conta (drenada e não reconectada): nada a consultar.
  if (!lido?.fonte) return 'SEM_ACAO';
  let provedor: ProvedorPix;
  try {
    provedor = provedorDaConexao(lido.fonte, deps);
  } catch {
    return 'INDISPONIVEL';
  }
  return conciliarLinha(deps, lido.c, lido.conexao, provedor, 'SEM_ACAO', aviso);
}

/** Reserva da rodada tomada por outro dono (a nossa venceu): a rodada para sem tocar em mais nada. */
class RodadaPerdida extends Error {}

/** Tempo de um item, bem abaixo da reserva da rodada: estourado, as chamadas seguintes ao provedor viram incertas. */
export const PRAZO_ITEM_MS = 60_000;

type Prazo = { esgotado: () => boolean };
const relogioDe = (deps: DepsPix) => deps.relogioMs ?? (() => performance.now());
function prazoDe(deps: DepsPix, ms: number): Prazo {
  const relogio = relogioDe(deps);
  const inicio = relogio();
  return { esgotado: () => relogio() - inicio >= ms };
}

function comPrazoDoItem(deps: DepsPix): DepsPix {
  return { ...deps, esgotado: prazoDe(deps, PRAZO_ITEM_MS).esgotado };
}

type EventoPix = { id: string; conexao_id: string; evento_id: string; tipo: string | null; pagamento_externo_id: string | null; tentativas: number; esgotado: boolean };

/** Mesma conta da versão que recebeu o aviso (empresa, provedor, ambiente e conta_id), qualquer versão dela. */
const DA_MESMA_CONTA = `JOIN empresa_pix_provedor d ON d.id = c.conexao_id
  JOIN empresa_pix_provedor r ON r.id = $2::uuid AND r.empresa_id = d.empresa_id AND r.provedor = d.provedor AND r.ambiente = d.ambiente AND r.conta_id = d.conta_id`;
const COBRANCA_DO_ID_EXTERNO = `SELECT c.id::text FROM parcela_cobrancas_pix c ${DA_MESMA_CONTA} WHERE c.empresa_id = $1::uuid AND c.id_externo = $3`;
const COBRANCA_DA_REFERENCIA = `SELECT c.id::text FROM parcela_cobrancas_pix c ${DA_MESMA_CONTA} WHERE c.empresa_id = $1::uuid AND c.id = $3::uuid`;

/** Cobrança nossa, de qualquer versão da MESMA conta do aviso, pelo id externo ou (UUID) pela referência. */
async function cobrancaDaConta(deps: DepsPix, empresaId: string, conexaoId: string, chave: string, sql: string) {
  return deps.transacao(async (tx) => {
    await escopoPix(tx, empresaId);
    return (await tx.query<{ id: string }>(sql, [empresaId, conexaoId, chave])).rows[0]?.id ?? null;
  });
}

/**
 * Aviso que não concluiu em AVISO_TENTATIVAS_MAX tentativas e AVISO_IDADE_MAX_MS: ESGOTADO (deixa de segurar a
 * credencial) e, se aponta para uma cobrança nossa, item AVISO_SEM_CONCLUSAO para a Gestão (a parcela fica bloqueada).
 */
async function esgotarAviso(deps: DepsPix, empresaId: string, ev: EventoPix) {
  const cobranca = ev.pagamento_externo_id ? await cobrancaDaConta(deps, empresaId, ev.conexao_id, ev.pagamento_externo_id, COBRANCA_DO_ID_EXTERNO) : null;
  const marcar = async (tx: DbExecutor) => {
    await escopoPix(tx, empresaId);
    await tx.query(`UPDATE pix_provedor_eventos SET estado = 'ESGOTADO', tentativas = least(tentativas + 1, 32767), tentado_em = clock_timestamp(),
                      processado_em = clock_timestamp() WHERE id = $1::uuid AND empresa_id = $2::uuid AND estado = 'PENDENTE'`, [ev.id, empresaId]);
  };
  const c = cobranca ? await deps.transacao((tx) => lerCobranca(tx, empresaId, cobranca)) : null;
  if (c) {
    await naCobranca(deps, c, async (tx, atual) => {
      await registrarConferir(tx, atual, 'AVISO_SEM_CONCLUSAO', ev.pagamento_externo_id ?? '', null);
      await marcar(tx);
    });
  } else {
    await deps.transacao(marcar);
  }
  deps.log?.('pix_parcela_aviso_esgotado', { cobrancaId: c?.id ?? null });
}

/**
 * Avisos pendentes da empresa: cada um só aponta qual cobrança consultar. A fila anda por tentado_em, avançado em todo
 * desfecho (inclusive erro, isolado por aviso); o prazo limita a fila na rodada, mas o primeiro aviso sempre é tentado
 * (progresso garantido mesmo com o prazo já consumido por outra fila).
 */
export async function processarEventosPendentes(deps: DepsPix, empresaId: string, limite = 50, prazo: Prazo = prazoDe(deps, ORCAMENTO_EMPRESA_MS), antesDeCada?: () => Promise<void>) {
  const eventos = await deps.transacao(async (tx) => {
    await escopoPix(tx, empresaId);
    return (await tx.query<EventoPix>(
      `SELECT id::text, conexao_id::text, evento_id, tipo, pagamento_externo_id, tentativas,
              (tentativas >= $3 AND recebido_em < clock_timestamp() - make_interval(secs => $4)) AS esgotado
         FROM pix_provedor_eventos
        WHERE empresa_id = $1::uuid AND estado = 'PENDENTE' ORDER BY tentado_em, recebido_em, id LIMIT $2`,
      [empresaId, limite, AVISO_TENTATIVAS_MAX, AVISO_IDADE_MAX_MS / 1000])).rows;
  });
  let processados = 0;
  for (const [i, ev] of eventos.entries()) {
    if (i > 0 && prazo.esgotado()) { deps.log?.('pix_parcela_empresa_no_limite', {}); break; }
    // Fora do try: reserva da rodada perdida para outro dono para a rodada (não é falha do aviso).
    await antesDeCada?.();
    const fechar = (estado: 'PROCESSADO' | 'DESCARTADO' | 'PENDENTE') => deps.transacao(async (tx) => {
      await escopoPix(tx, empresaId);
      await tx.query(
        `UPDATE pix_provedor_eventos SET estado = $2::text, tentativas = least(tentativas + 1, 32767), tentado_em = clock_timestamp(),
                processado_em = CASE WHEN $2::text = 'PENDENTE' THEN NULL ELSE clock_timestamp() END
          WHERE id = $1::uuid AND empresa_id = $3::uuid AND estado = 'PENDENTE'`, [ev.id, estado, empresaId]);
    });
    try {
      if (ev.esgotado) { await esgotarAviso(deps, empresaId, ev); continue; }
      await processarAviso(comPrazoDoItem(deps), empresaId, ev, fechar);
      processados += 1;
    } catch (e) {
      if (e instanceof RodadaPerdida) throw e;
      // Falha isolada: este aviso volta para o fim da fila (tentado_em) e os demais seguem.
      deps.log?.('pix_parcela_aviso_erro', { codigo: String((e as { code?: unknown })?.code ?? 'ERRO') });
      try { await fechar('PENDENTE'); } catch { /* a próxima rodada tenta de novo */ }
    }
  }
  return processados;
}

async function processarAviso(deps: DepsPix, empresaId: string, ev: EventoPix, fechar: (estado: 'PROCESSADO' | 'DESCARTADO' | 'PENDENTE') => Promise<void>) {
  if (!ev.pagamento_externo_id) return fechar('DESCARTADO');
  const aviso: AvisoPix = { pagamentoId: ev.pagamento_externo_id, tipo: ev.tipo, eventoId: ev.evento_id };
  const achada = await cobrancaDaConta(deps, empresaId, ev.conexao_id, ev.pagamento_externo_id, COBRANCA_DO_ID_EXTERNO);
  if (achada) {
    const r = await conciliarCobranca(deps, empresaId, achada, aviso);
    // Provedor fora (ou outra cobrança da referência ainda viva): o aviso fica PENDENTE (só vira PROCESSADO depois de tratado).
    return fechar(r === 'INDISPONIVEL' ? 'PENDENTE' : 'PROCESSADO');
  }
  // Aviso antes de o id ser gravado (criação incerta) ou de outra cobrança da mesma referência: a referência diz qual é.
  const fonte = await deps.transacao(async (tx) => {
    const conexao = await conexaoPorId(tx, empresaId, ev.conexao_id);
    return conexao ? credencialDaConta(tx, conexao) : null;
  });
  // Sem credencial viva na conta (só depois de drenar): nada nosso a consultar.
  if (!fonte) return fechar('DESCARTADO');
  let referencia: string | null = null;
  try {
    referencia = (await provedorDaConexao(fonte, deps).consultar(ev.pagamento_externo_id)).referencia;
  } catch (e) {
    // 404: não existe na conta; provedor fora: PENDENTE até tratar.
    return fechar(e instanceof ProvedorPixError && e.code === 'NAO_ENCONTRADA' ? 'DESCARTADO' : 'PENDENTE');
  }
  // UUID completo antes do cast: referência alheia com formato parecido não derruba a fila. Cobrança de outra conta ou
  // de outro ambiente (ou que não é nossa: a conta do buffet tem outras): descarta sem tocar em nada.
  const nossa = referencia && UUID_PIX.test(referencia) ? await cobrancaDaConta(deps, empresaId, ev.conexao_id, referencia, COBRANCA_DA_REFERENCIA) : null;
  if (!nossa) return fechar('DESCARTADO');
  const r = await conciliarCobranca(deps, empresaId, nossa, aviso);
  // Emissão ainda em curso (CRIANDO recente): o aviso fica pendente até o id ser gravado ou a busca pela referência ligar.
  return fechar(r === 'INDISPONIVEL' || (r === 'AGUARDANDO' && ev.tentativas < 20) ? 'PENDENTE' : 'PROCESSADO');
}

/** Fração acumulada do orçamento da empresa ao fim de cada fila (avisos, abertas, baixadas recentes, CONFERIR pagáveis). */
const FATIAS_DO_ORCAMENTO = [0.25, 0.5, 0.75, 1] as const;

/** Cobranças de uma fila, as que esperam há mais tempo primeiro. */
const FILA_ABERTAS =
  `SELECT id::text FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND estado IN ('CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO') ORDER BY consultado_em, id LIMIT $2`;
const FILA_BAIXADAS =
  `SELECT id::text FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND estado = 'PAGA' AND pago_em > clock_timestamp() - interval '30 days' ORDER BY consultado_em, id LIMIT $2`;
const FILA_CONFERIR =
  `SELECT id::text FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND estado = 'CONFERIR' AND encerrada_no_provedor_em IS NULL ORDER BY consultado_em, id LIMIT $2`;

/**
 * Rodada de uma empresa: avisos, cobranças abertas, baixadas recentes (devolução e segundo crédito), CONFERIR ainda
 * pagáveis e apagamento da credencial drenada. Cada fila tem a sua fatia do orçamento (acumulada: o que uma fila não usa
 * passa para a seguinte) e sempre tenta ao menos um item, então nenhuma fila fica sem vez: avisos lentos não seguram as
 * cobranças, nem as abertas seguram as baixadas e as CONFERIR. A ordem dentro de cada fila é persistente (consultado_em e
 * tentado_em, avançados ANTES de cada tentativa, em todo desfecho): nada depende de memória do processo.
 */
export async function conciliarEmpresa(deps: DepsPix, empresaId: string, limite = 50, orcamentoMs = ORCAMENTO_EMPRESA_MS, antesDeCada?: () => Promise<void>) {
  const relogio = relogioDe(deps);
  const inicio = relogio();
  const fatia = (i: number): Prazo => ({ esgotado: () => relogio() - inicio >= orcamentoMs * FATIAS_DO_ORCAMENTO[i] });
  await processarEventosPendentes(deps, empresaId, limite, fatia(0), antesDeCada);
  const resultados: ResultadoConciliacao[] = [];
  for (const n of [0, 1, 2]) {
    const prazo = fatia(n + 1);
    const sql = n === 0 ? FILA_ABERTAS : n === 1 ? FILA_BAIXADAS : FILA_CONFERIR;
    const ids = await deps.transacao(async (tx) => {
      await escopoPix(tx, empresaId);
      return (await tx.query<{ id: string }>(sql, [empresaId, n === 0 ? limite : Math.max(1, Math.ceil(limite / 2))])).rows.map((r) => r.id);
    });
    for (const [i, id] of ids.entries()) {
      if (i > 0 && prazo.esgotado()) { deps.log?.('pix_parcela_empresa_no_limite', {}); break; }
      await antesDeCada?.();
      try {
        await deps.transacao(async (tx) => {
          await escopoPix(tx, empresaId);
          await tx.query(`UPDATE parcela_cobrancas_pix SET consultado_em = clock_timestamp() WHERE id = $1::uuid AND empresa_id = $2::uuid`, [id, empresaId]);
        });
        resultados.push(await conciliarCobranca(comPrazoDoItem(deps), empresaId, id));
      } catch (e) {
        if (e instanceof RodadaPerdida) throw e;
        deps.log?.('pix_parcela_conciliacao_erro', { cobrancaId: id, codigo: String((e as { code?: unknown })?.code ?? 'erro') });
      }
    }
  }
  await antesDeCada?.();
  await deps.transacao((tx) => apagarCredenciaisDrenadas(tx, empresaId));
  return resultados;
}

/** Prazo da reserva da rodada de uma empresa (renovado antes de cada item): processo que cai deixa a reserva vencer sozinha. */
export const RESERVA_RODADA_MS = 5 * 60_000;
/** Rodadas seguidas que um mesmo dono faz quando chegam avisos durante a rodada (depois, o ciclo periódico continua). */
export const RODADAS_SEGUIDAS_MAX = 3;

/**
 * Reserva a rodada da empresa no banco (transação curta; a rede roda fora dela). Ocupada por outra rodada viva: registra
 * o pedido (pedida_em) para o dono rodar de novo ao terminar, então o aviso que chegou no meio não é esquecido.
 */
async function reservarRodada(deps: DepsPix, empresaId: string, dono: string) {
  return deps.transacao(async (tx) => {
    const r = await tx.query(
      `INSERT INTO pix_conciliacao_rodadas (empresa_id, dono, reservada_ate, pedida_em)
       VALUES ($1::uuid, $2::uuid, clock_timestamp() + make_interval(secs => $3), NULL)
       ON CONFLICT (empresa_id) DO UPDATE SET dono = EXCLUDED.dono, reservada_ate = EXCLUDED.reservada_ate, pedida_em = NULL
        WHERE pix_conciliacao_rodadas.dono IS NULL OR pix_conciliacao_rodadas.reservada_ate < clock_timestamp()
       RETURNING 1`, [empresaId, dono, RESERVA_RODADA_MS / 1000]);
    if (r.rows.length) return true;
    // A linha ficou travada pelo ON CONFLICT: o dono, ao terminar (FOR UPDATE), vê o pedido.
    await tx.query(`UPDATE pix_conciliacao_rodadas SET pedida_em = clock_timestamp() WHERE empresa_id = $1::uuid AND dono IS NOT NULL`, [empresaId]);
    return false;
  });
}

/** Fim da rodada: com pedido pendente (e vez sobrando) renova a reserva e roda de novo; senão libera e marca o fim. */
async function encerrarRodada(deps: DepsPix, empresaId: string, dono: string, podeRepetir: boolean) {
  return deps.transacao(async (tx) => {
    const r = (await tx.query<{ pedida: boolean }>(
      `SELECT pedida_em IS NOT NULL AS pedida FROM pix_conciliacao_rodadas WHERE empresa_id = $1::uuid AND dono = $2::uuid FOR UPDATE`, [empresaId, dono])).rows[0];
    if (!r) return 'FIM' as const; // a reserva venceu e outra rodada a tomou: ela segue.
    if (r.pedida && podeRepetir) {
      await tx.query(`UPDATE pix_conciliacao_rodadas SET pedida_em = NULL, reservada_ate = clock_timestamp() + make_interval(secs => $2)
                        WHERE empresa_id = $1::uuid`, [empresaId, RESERVA_RODADA_MS / 1000]);
      return 'DE_NOVO' as const;
    }
    await tx.query(`UPDATE pix_conciliacao_rodadas SET dono = NULL, reservada_ate = NULL, concluida_em = clock_timestamp() WHERE empresa_id = $1::uuid`, [empresaId]);
    return 'FIM' as const;
  });
}

const POSSE_DA_RODADA =
  `SELECT 1 FROM pix_conciliacao_rodadas WHERE empresa_id = $1::uuid AND dono = $2::uuid AND reservada_ate > clock_timestamp() FOR SHARE`;

/**
 * Rodada da empresa com reserva no banco: uma por empresa por vez, entre processos e instâncias (rajada de avisos não
 * multiplica as consultas ao provedor). Ocupada = 'OCUPADA' (o pedido fica para o dono). A reserva vence sozinha se o
 * processo cair. Usada pelo aviso (webhook) e pelo ciclo periódico.
 */
export async function conciliarEmpresaReservada(deps: DepsPix, empresaId: string, limite = 50, orcamentoMs = ORCAMENTO_EMPRESA_MS) {
  const dono = randomUUID();
  if (!await reservarRodada(deps, empresaId, dono)) return 'OCUPADA' as const;
  // Antes de cada aviso e de cada cobrança: renova a reserva se ainda for deste dono; se outro a tomou (venceu), para.
  // E toda transação da rodada começa conferindo a posse (FOR SHARE, primeira trava): perdida no meio do item, nada é gravado.
  const comPosse: DepsPix = { ...deps, transacao: (trabalho) => deps.transacao(async (tx) => {
    if (!(await tx.query(POSSE_DA_RODADA, [empresaId, dono])).rows.length) throw new RodadaPerdida();
    return trabalho(tx);
  }) };
  const manter = async () => {
    const minha = await deps.transacao(async (tx) => (await tx.query(
      `UPDATE pix_conciliacao_rodadas SET reservada_ate = clock_timestamp() + make_interval(secs => $3) WHERE empresa_id = $1::uuid AND dono = $2::uuid RETURNING 1`,
      [empresaId, dono, RESERVA_RODADA_MS / 1000])).rows.length > 0);
    if (!minha) throw new RodadaPerdida();
  };
  for (let rodada = 1; ; rodada += 1) {
    try {
      await conciliarEmpresa(comPosse, empresaId, limite, orcamentoMs, manter);
    } catch (e) {
      if (e instanceof RodadaPerdida) { deps.log?.('pix_parcela_rodada_perdida', {}); return 'PERDIDA' as const; }
      await encerrarRodada(deps, empresaId, dono, false).catch(() => undefined);
      throw e;
    }
    if (await encerrarRodada(deps, empresaId, dono, rodada < RODADAS_SEGUIDAS_MAX) === 'FIM') return 'RODOU' as const;
  }
}

/**
 * Ciclo de todas as empresas com rota (conexão com credencial: ativa ou drenando). Sem a 166: nada. Rodízio persistente:
 * começa pela empresa cuja última rodada terminou há mais tempo (nunca rodada primeiro), então um deploy no meio não
 * volta sempre às mesmas. Ao menos uma empresa por ciclo; empresa já em rodada (reservada) é pulada.
 */
export async function cicloPixParcelas(deps: DepsPix, prazoTotalMs = PRAZO_RODADA_MS, orcamentoMs = ORCAMENTO_EMPRESA_MS) {
  const empresas = await deps.transacao(async (tx) => {
    if (!await pixProvedorInstalado(tx)) return [] as string[];
    return (await tx.query<{ empresa_id: string }>(
      `SELECT r.empresa_id::text FROM (SELECT DISTINCT empresa_id FROM pix_provedor_rotas) r
         LEFT JOIN pix_conciliacao_rodadas c ON c.empresa_id = r.empresa_id
        ORDER BY c.concluida_em NULLS FIRST, r.empresa_id`)).rows.map((r) => r.empresa_id);
  });
  const prazo = prazoDe(deps, prazoTotalMs);
  for (const [i, empresa] of empresas.entries()) {
    if (i > 0 && prazo.esgotado()) { deps.log?.('pix_parcela_empresa_no_limite', {}); break; }
    try {
      await conciliarEmpresaReservada(deps, empresa, 50, orcamentoMs);
    } catch (e) {
      deps.log?.('pix_parcela_ciclo_erro', { codigo: String((e as { code?: unknown })?.code ?? 'erro') });
    }
  }
  return empresas.length;
}
