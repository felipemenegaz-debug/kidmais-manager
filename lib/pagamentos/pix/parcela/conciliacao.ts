/**
 * Conciliação da cobrança Pix das parcelas com o provedor (166, L1): é ela que dá baixa. Webhook só acorda; o estado
 * vale sempre o que o provedor responde AGORA (consulta fora da transação), nunca o corpo do aviso nem a ordem deles.
 *
 * Critério de crédito (todos): id e referência ligados à cobrança, billingType=PIX, status=RECEIVED, valor bruto exato,
 * sem devolução nem disputa (sinalDeDevolucao: tipo do aviso, status ou lista, cada um basta), líquido e data do crédito conclusivos (senão nova consulta e, persistindo, a conferir:
 * nunca inventa tarifa nem data). Então, numa transação na ordem agenda/empresa → fechamento → pagamento → linhas
 * financeiras → cobrança, a parcela é revalidada na posição atual (saldo E vencimento iguais aos da emissão) e a baixa sai pelo ator SISTEMA
 * (registrarRecebimentoPixConciliado), com data efetiva e tarifa (bruto − líquido validado). Qualquer divergência vira
 * um item "a conferir" (um por motivo e operação) e a cobrança sai do conjunto aberto como CONFERIR — nunca baixa errada.
 * PAYMENT_CONFIRMED (CONFIRMED) é só prudência: espera. Os demais créditos têm destino explícito (CREDITO_NA_ABERTA).
 * Devolução ou disputa depois da baixa: uma pendência por cobrança, para sempre (verificarAposBaixa). Cobrança ainda pagável com valor ou forma diferentes do
 * emitido: COBRANCA_DIVERGENTE (sai do conjunto aberto e é excluída no provedor). Criação incerta: procura pela
 * referência e pelo id do aviso (1 liga; 0 tenta de novo e depois conferir; várias = conferir).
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
import { pagavelComoPix, ProvedorPixError, STATUS_DISPUTA, UUID_PIX, type CobrancaProvedor, type ProvedorPix } from '../provedor/contrato.ts';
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
/**
 * Aviso esgotado que só se liga a uma cobrança nossa pela consulta (outro id com a nossa referência) e com o provedor
 * fora na hora: segue PENDENTE até esta idade. É o limite explícito do que segura a credencial da conta (aviso PENDENTE
 * impede apagá-la): com a chave revogada e sem reconexão, ele cai aqui e vira ESGOTADO só com log.
 */
export const AVISO_IDADE_FINAL_MS = 7 * 24 * 60 * 60_000;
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
/**
 * Status de quem já recebeu (crédito, mesmo que depois devolvido ou disputado) e o destino EXPLÍCITO de cada um na
 * cobrança aberta (ATIVA, CANCELANDO, ou INCERTA depois de ligada): RECEIVED segue para os critérios da baixa; os demais
 * vão a conferir sem baixa (DUNNING_RECEIVED = recebido por negativação, não é Pix). Nos outros estados a regra é uma só
 * para todos: em PAGA, tudo que não for RECEIVED sem devolução abre DEVOLUCAO_APOS_BAIXA; fora do conjunto e na outra
 * cobrança da mesma referência, todo crédito é CREDITO_TARDIO (tratarDaReferencia).
 */
export const CREDITO_NA_ABERTA: ReadonlyMap<string, 'CRITERIOS' | MotivoConferir> = new Map<string, 'CRITERIOS' | MotivoConferir>([
  ['RECEIVED', 'CRITERIOS'], ['RECEIVED_IN_CASH', 'RECEBIDO_EM_DINHEIRO'], ['DUNNING_RECEIVED', 'NAO_E_PIX'],
  ...[...STATUS_DISPUTA].map((s): [string, MotivoConferir] => [s, 'DEVOLUCAO_OU_DISPUTA'])]);
export const STATUS_CREDITO: ReadonlySet<string> = new Set(CREDITO_NA_ABERTA.keys());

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
 * Sempre com a cobrança travada (naCobranca): dois avisos do mesmo crédito não abrem duas pendências. A chave é
 * (cobrança, motivo, operação): DEVOLUCAO_APOS_BAIXA usa operação vazia, então é uma por cobrança, mesmo resolvida.
 */
async function registrarConferir(tx: DbExecutor, c: LinhaCobrancaPix, motivo: MotivoConferir, operacao = '', valorCentavos: number | null = null) {
  await escopoPix(tx, c.empresa_id);
  await tx.query(
    `INSERT INTO pix_a_conferir (empresa_id, cobranca_id, parcela_id, motivo, operacao, valor_centavos)
     SELECT $1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::bigint
      WHERE NOT ($4::text = 'CREDITO_TARDIO' AND $5::text <> '' AND EXISTS (
              SELECT 1 FROM pix_a_conferir WHERE cobranca_id = $2::uuid AND operacao = $5::text AND motivo = ANY ($7::text[])))
     ON CONFLICT (cobranca_id, motivo, operacao) DO NOTHING`,
    [c.empresa_id, c.id, c.parcela_id, motivo, operacao, valorCentavos, MOTIVOS_DE_CREDITO]);
}

/**
 * Emissão cujo POST voltou com a nossa referência e o valor, mas sem poder ser paga como Pix (forma, exclusão ou status):
 * grava o id, nenhum QR sai, e a cobrança vai a conferir ainda pagável (a conferência periódica a exclui no provedor).
 * Chamada dentro da transação da emissão, com o pagamento travado.
 */
export async function conferirNaEmissao(tx: DbExecutor, empresaId: string, cobrancaId: string, criada: CobrancaProvedor) {
  await tx.query(`UPDATE parcela_cobrancas_pix SET id_externo = $2 WHERE id = $1::uuid AND empresa_id = $3::uuid`, [cobrancaId, criada.id, empresaId]);
  const c = await lerCobranca(tx, empresaId, cobrancaId, true);
  if (c) await paraConferir(tx, c, 'COBRANCA_DIVERGENTE', criada.id, criada.valorCentavos, criada.excluida || STATUS_CREDITO.has(criada.status));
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

/** Busca pela referência; acima do teto curto de páginas = 'LISTA_LONGA' (várias cobranças com ela). Provedor fora: lança. */
async function buscaDaReferencia(provedor: ProvedorPix, c: LinhaCobrancaPix) {
  try {
    return await provedor.buscarPorReferencia(c.id);
  } catch (e) {
    if (e instanceof ProvedorPixError && e.code === 'LISTA_LONGA') return 'LISTA_LONGA' as const;
    throw e;
  }
}

/** Consulta pelo id; 404 = nulo (não existe na conta). Provedor fora: lança. */
async function consultarOuNulo(provedor: ProvedorPix, id: string) {
  try {
    return await provedor.consultar(id);
  } catch (e) {
    if (e instanceof ProvedorPixError && e.code === 'NAO_ENCONTRADA') return null;
    throw e;
  }
}

/**
 * Criação incerta (ou CRIANDO parado): candidatas = o pagamento do aviso (consulta direta pelo id, só com a nossa
 * referência) e a busca pela referência, sem repetir id; nunca repete o POST. Busca acima do teto = VARIAS_COBRANCAS,
 * com o pagamento do aviso registrado pelo id e valor.
 * Uma só: liga o id e o QR só sai se ela puder ser paga como Pix no valor emitido; o resto (crédito, divergência,
 * devolução) a cobrança aberta decide (conciliarAberta), com o mesmo aviso.
 */
async function resolverIncerta(deps: DepsPix, c: LinhaCobrancaPix, conexao: LinhaConexao, provedor: ProvedorPix, aviso: AvisoPix | null): Promise<ResultadoConciliacao> {
  const porId = new Map<string, CobrancaProvedor>();
  let muitas = false;
  try {
    const doAviso = aviso ? await consultarOuNulo(provedor, aviso.pagamentoId) : null;
    if (doAviso?.referencia === c.id) porId.set(doAviso.id, doAviso);
    const busca = await buscaDaReferencia(provedor, c);
    if (busca === 'LISTA_LONGA') muitas = true;
    else for (const p of busca) if (!porId.has(p.id)) porId.set(p.id, p);
  } catch {
    return 'INDISPONIVEL';
  }
  const todas = [...porId.values()];
  const achadas = todas.filter((p) => !p.excluida);
  const devolvidas: CobrancaProvedor[] = [];
  for (const p of todas) if (await sinalDeDevolucao(p, aviso, null)) devolvidas.push(p);
  // Várias (ou busca acima do teto): a Gestão decide, com cada pagamento comprovado como nosso registrado pelo id e
  // valor (o do aviso inclusive, mesmo com a busca longa) e o sinal de devolução de cada um, excluído ou não.
  if (muitas || achadas.length > 1 || devolvidas.some((p) => p.excluida))
    return naCobranca(deps, c, async (tx, atual) => {
      if (!['CRIANDO', 'INCERTA'].includes(atual.estado)) return estadoMudou(aviso);
      const motivo = muitas || achadas.length > 1 ? 'VARIAS_COBRANCAS' : 'DEVOLUCAO_OU_DISPUTA';
      for (const p of devolvidas) await registrarConferir(tx, atual, 'DEVOLUCAO_OU_DISPUTA', p.id, p.valorCentavos);
      if (motivo === 'VARIAS_COBRANCAS') for (const a of achadas) await registrarConferir(tx, atual, 'VARIAS_COBRANCAS', a.id, a.valorCentavos);
      const primeira = motivo === 'VARIAS_COBRANCAS' ? achadas[0] : devolvidas[0];
      return paraConferir(tx, atual, motivo, primeira?.id ?? '', primeira?.valorCentavos ?? null);
    });
  if (achadas.length === 0)
    return naCobranca(deps, c, async (tx, atual) => {
      if (!['CRIANDO', 'INCERTA'].includes(atual.estado)) return estadoMudou(aviso);
      const tentativas = atual.tentativas + 1;
      if (tentativas > LIMITE_BUSCAS_INCERTA) return paraConferir(tx, atual, 'CRIACAO_INCERTA');
      await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'INCERTA', tentativas = $2 WHERE id = $1::uuid`, [atual.id, tentativas]);
      return 'AGUARDANDO';
    });
  const achada = achadas[0];
  let qr: { copiaECola: string; expiraEm: Date | null } | null = null;
  if (pagavelComoPix(achada) && achada.valorCentavos === Number(c.valor_centavos)) {
    try { qr = await provedor.qrCode(achada.id); } catch { qr = null; }
  }
  const ligada = await naCobranca(deps, c, async (tx, atual) => {
    if (!['CRIANDO', 'INCERTA'].includes(atual.estado)) return false;
    await tx.query(
      `UPDATE parcela_cobrancas_pix SET estado = CASE WHEN cancelar THEN 'CANCELANDO' ELSE 'ATIVA' END, id_externo = $2, copia_e_cola = $3, expira_em = $4 WHERE id = $1::uuid`,
      [atual.id, achada.id, qr?.copiaECola ?? null, qr?.expiraEm ?? null]);
    return true;
  });
  if (!ligada) return estadoMudou(aviso);
  const religada = await deps.transacao((tx) => lerCobranca(tx, c.empresa_id, c.id));
  return religada ? conciliarLinha(deps, religada, conexao, provedor, 'LIGADA', aviso) : 'LIGADA';
}

/** Aviso que acordou a conciliação: id do pagamento no provedor, tipo do evento e id da entrega. */
export type AvisoPix = { pagamentoId: string; tipo: string | null; eventoId: string };
/**
 * A cobrança mudou de estado entre a consulta e a escrita (outra rodada a tratou): sem aviso, nada a fazer; com aviso,
 * ele fica PENDENTE e a próxima tentativa o trata pelo estado novo (o sinal dele nunca se perde).
 */
const estadoMudou = (aviso: AvisoPix | null): ResultadoConciliacao => aviso ? 'INDISPONIVEL' : 'SEM_ACAO';

/** Aviso de devolução ou disputa DESTE pagamento: basta sozinho, nem precisa da consulta (o id ligado já é nosso). */
const avisoDeDevolucao = (aviso: AvisoPix | null, id: string | null) => Boolean(id) && aviso?.pagamentoId === id && /REFUND|CHARGEBACK/.test(aviso.tipo ?? '');

/**
 * A ÚNICA regra do sinal de devolução ou disputa de um pagamento do provedor (quem chama já provou que é nosso: id e
 * referência). Três fontes, cada uma basta sozinha: o tipo do aviso DESTE pagamento, o status e, só com `provedor` e se
 * as outras não deram sinal, a lista de devoluções. Nulo = a lista era necessária e o provedor não respondeu.
 */
async function sinalDeDevolucao(p: CobrancaProvedor, aviso: AvisoPix | null, provedor: ProvedorPix | null): Promise<boolean | null> {
  if (STATUS_DISPUTA.has(p.status) || avisoDeDevolucao(aviso, p.id)) return true;
  if (!provedor) return false;
  try {
    return await provedor.devolucoes(p.id) > 0;
  } catch {
    return null;
  }
}

type Achados = { creditos: CobrancaProvedor[]; devolvidas: CobrancaProvedor[]; pagavel: boolean; nossas: number; muitas: boolean };

/**
 * Pagamentos do provedor com a NOSSA referência fora do conjunto aberto ou além do ligado (segundo POST que o provedor
 * duplicou, por exemplo). Sinal de devolução ou disputa = DEVOLUCAO_OU_DISPUTA (um por pagamento); crédito (todo
 * STATUS_CREDITO) = CREDITO_TARDIO por operação (nunca baixa); pendente = pede a exclusão; exclusão não confirmada,
 * CONFIRMED ou status desconhecido = ainda pagável. O id gravado com outra referência nunca é excluído (cobrança alheia):
 * fica pagável, para a Gestão. Busca acima do teto (muitas) = VARIAS_COBRANCAS e pagável (bloqueio mantido).
 */
async function tratarDaReferencia(c: LinhaCobrancaPix, provedor: ProvedorPix, pagamentos: Iterable<CobrancaProvedor>, aviso: AvisoPix | null, muitas: boolean) {
  const r: Achados = { creditos: [], devolvidas: [], pagavel: muitas, nossas: 0, muitas };
  for (const p of pagamentos) {
    if (p.referencia !== c.id) {
      if (p.id === c.id_externo && !p.excluida) r.pagavel = true;
      continue;
    }
    r.nossas += 1;
    if (await sinalDeDevolucao(p, aviso, null)) r.devolvidas.push(p);
    if (p.excluida) continue;
    if (STATUS_CREDITO.has(p.status)) { r.creditos.push(p); continue; }
    if (p.status === 'PENDING' || p.status === 'OVERDUE') {
      try {
        await provedor.excluir(p.id);
      } catch (e) {
        // Recusa (paga no meio do caminho) ou incerteza: continua pagável; a próxima consulta decide.
        if (!(e instanceof ProvedorPixError && e.code === 'NAO_ENCONTRADA')) r.pagavel = true;
      }
      continue;
    }
    r.pagavel = true;
  }
  return r;
}

/** Grava o que tratarDaReferencia achou (cobrança travada). A devolução vem antes: o crédito do mesmo pagamento não duplica. */
async function registrarAchados(tx: DbExecutor, atual: LinhaCobrancaPix, a: Achados) {
  for (const p of a.devolvidas) await registrarConferir(tx, atual, 'DEVOLUCAO_OU_DISPUTA', p.id, p.valorCentavos);
  for (const p of a.creditos) await registrarConferir(tx, atual, 'CREDITO_TARDIO', p.id, p.valorCentavos);
  if (a.muitas) await registrarConferir(tx, atual, 'VARIAS_COBRANCAS');
}
const registrouAlgo = (a: Achados) => a.creditos.length > 0 || a.devolvidas.length > 0 || a.muitas;

/** As outras da referência além da ligada: o id do aviso (se diferente) e, com buscar, a busca. Nulo = provedor fora. */
async function outrasDaReferencia(c: LinhaCobrancaPix, provedor: ProvedorPix, aviso: AvisoPix | null, buscar: boolean) {
  const porId = new Map<string, CobrancaProvedor>();
  let muitas = false;
  try {
    if (aviso && aviso.pagamentoId !== c.id_externo) {
      const p = await consultarOuNulo(provedor, aviso.pagamentoId);
      if (p) porId.set(p.id, p);
    }
    if (buscar) {
      const b = await buscaDaReferencia(provedor, c);
      if (b === 'LISTA_LONGA') muitas = true;
      else for (const p of b) if (p.id !== c.id_externo && !porId.has(p.id)) porId.set(p.id, p);
    }
  } catch {
    return null;
  }
  return tratarDaReferencia(c, provedor, porId.values(), aviso, muitas);
}

/**
 * Depois da baixa só RECEIVED sem devolução é quieto. Qualquer sinal (status diferente, excluída, tipo do aviso deste
 * pagamento ou lista com devolução) abre DEVOLUCAO_APOS_BAIXA com chave constante: uma por cobrança, para sempre (nem
 * resolvida reabre; a Gestão confere no Asaas). Cada sinal basta: a lista só é pedida quando nenhum outro apareceu, e a
 * falha dela não descarta o resto (o aviso fica pendente). Outras cobranças da referência: tratarDaReferencia.
 */
async function verificarAposBaixa(deps: DepsPix, c: LinhaCobrancaPix, provedor: ProvedorPix, aviso: AvisoPix | null): Promise<ResultadoConciliacao> {
  let p: CobrancaProvedor | null = null;
  try {
    p = await provedor.consultar(c.id_externo!);
  } catch {
    p = null; // provedor fora: o aviso de devolução ainda basta; sem ele, espera
  }
  let sinal: boolean | null = avisoDeDevolucao(aviso, c.id_externo) || (p ? p.status !== 'RECEIVED' || p.excluida : null);
  if (sinal === false) sinal = await sinalDeDevolucao(p!, null, provedor);
  const outras = p ? await outrasDaReferencia(c, provedor, aviso, true) : null;
  await naCobranca(deps, c, async (tx, atual) => {
    if (sinal) await registrarConferir(tx, atual, 'DEVOLUCAO_APOS_BAIXA', '', p?.valorCentavos ?? null);
    if (outras) await registrarAchados(tx, atual, outras);
  });
  if (outras && registrouAlgo(outras)) deps.log?.('pix_parcela_credito_tardio', { cobrancaId: c.id });
  if (sinal === null || !outras || outras.pagavel) return 'INDISPONIVEL';
  return sinal || registrouAlgo(outras) ? 'CONFERIR' : 'SEM_ACAO';
}

/**
 * Cobrança fora do conjunto aberto (CONFERIR, CANCELADA, EXPIRADA, FALHOU): consulta FORA da transação o id externo da
 * cobrança e o id do aviso (se houver) e, em CONFERIR ou sem id, também a busca pela referência (tratarDaReferencia).
 * Pagável comprovado reabre: volta a CONFERIR sem encerrada_no_provedor_em, e a parcela volta a ficar bloqueada. Sem id
 * externo, busca vazia só confirma a ausência depois de PRAZO_AUSENCIA_CONFIRMADA_MS.
 */
async function verificarForaDoConjunto(deps: DepsPix, c: LinhaCobrancaPix, provedor: ProvedorPix, aviso: AvisoPix | null): Promise<ResultadoConciliacao> {
  const porId = new Map<string, CobrancaProvedor>();
  let muitas = false;
  try {
    for (const id of new Set([c.id_externo, aviso?.pagamentoId].filter((x): x is string => Boolean(x)))) {
      const p = await consultarOuNulo(provedor, id);
      if (p) porId.set(id, p);
    }
    if (c.estado === 'CONFERIR' || !c.id_externo) {
      const b = await buscaDaReferencia(provedor, c);
      if (b === 'LISTA_LONGA') muitas = true;
      else for (const p of b) if (!porId.has(p.id)) porId.set(p.id, p);
    }
  } catch {
    return 'INDISPONIVEL';
  }
  const a = await tratarDaReferencia(c, provedor, porId.values(), aviso, muitas);
  // Sem id e nada nosso achado: ausência só conta depois do prazo desde a criação.
  const semProva = c.estado === 'CONFERIR' && !c.id_externo && a.nossas === 0
    && deps.agora().getTime() - new Date(c.criado_em).getTime() < PRAZO_AUSENCIA_CONFIRMADA_MS;
  // O aviso trouxe o id da nossa cobrança que estava sem id: grava, e as próximas consultas são definitivas.
  const idDoAviso = !c.id_externo && aviso && porId.get(aviso.pagamentoId)?.referencia === c.id ? aviso.pagamentoId : null;
  return naCobranca(deps, c, async (tx, atual) => {
    if (!FORA_DO_CONJUNTO.includes(atual.estado)) return estadoMudou(aviso);
    if (idDoAviso && !atual.id_externo)
      await tx.query(`UPDATE parcela_cobrancas_pix SET id_externo = $2 WHERE id = $1::uuid AND id_externo IS NULL`, [atual.id, idDoAviso]);
    await registrarAchados(tx, atual, a);
    if (a.pagavel && (atual.estado !== 'CONFERIR' || atual.encerrada_no_provedor_em))
      // Reabre: ainda pagável no provedor, a parcela volta a ficar bloqueada até a exclusão ser confirmada.
      await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'CONFERIR', encerrada_no_provedor_em = NULL WHERE id = $1::uuid`, [atual.id]);
    else if (!a.pagavel && !semProva)
      await tx.query(`UPDATE parcela_cobrancas_pix SET encerrada_no_provedor_em = coalesce(encerrada_no_provedor_em, clock_timestamp()) WHERE id = $1::uuid`, [atual.id]);

    if (registrouAlgo(a)) deps.log?.('pix_parcela_credito_tardio', { cobrancaId: atual.id });
    return registrouAlgo(a) ? 'CONFERIR' : a.pagavel || semProva ? 'AGUARDANDO' : 'SEM_ACAO';
  });
}

async function conciliarLinha(deps: DepsPix, c: LinhaCobrancaPix, conexao: LinhaConexao, provedor: ProvedorPix, padrao: ResultadoConciliacao = 'SEM_ACAO', aviso: AvisoPix | null = null): Promise<ResultadoConciliacao> {
  if (c.estado === 'PAGA') return verificarAposBaixa(deps, c, provedor, aviso);
  if (c.estado === 'CRIANDO') {
    if (deps.agora().getTime() - new Date(c.criado_em).getTime() < CRIANDO_PARADO_MS) return 'AGUARDANDO';
    return resolverIncerta(deps, c, conexao, provedor, aviso);
  }
  if (c.estado === 'INCERTA') return resolverIncerta(deps, c, conexao, provedor, aviso);
  // Fora do conjunto aberto: aviso sempre reconsulta (com o id que veio nele); sem aviso, CONFERIR já encerrada não muda.
  if (FORA_DO_CONJUNTO.includes(c.estado)) {
    if (!aviso && c.estado === 'CONFERIR' && c.encerrada_no_provedor_em) return padrao;
    return verificarForaDoConjunto(deps, c, provedor, aviso);
  }
  if (c.estado !== 'ATIVA' && c.estado !== 'CANCELANDO') return padrao;

  // Aviso com outro id que não o ligado: segundo crédito (ou cobrança duplicada pendente) com a nossa referência.
  let avisoVivo = false;
  if (aviso && c.id_externo && aviso.pagamentoId !== c.id_externo) {
    const outras = await outrasDaReferencia(c, provedor, aviso, false);
    if (!outras) return 'INDISPONIVEL';
    if (registrouAlgo(outras)) {
      await naCobranca(deps, c, (tx, atual) => registrarAchados(tx, atual, outras));
      deps.log?.('pix_parcela_credito_tardio', { cobrancaId: c.id });
    }
    avisoVivo = outras.pagavel;
  }
  const resultado = await conciliarAberta(deps, c, conexao, provedor, aviso);
  return avisoVivo ? 'INDISPONIVEL' : resultado;
}

/**
 * Cobrança aberta (ATIVA, CANCELANDO): sinal de devolução ou disputa (tipo do aviso deste pagamento, status pelo mapa ou
 * a lista) = a conferir, nunca baixa, nem na passagem para PAGA. Crédito: o destino de cada status está em
 * CREDITO_NA_ABERTA; RECEIVED só baixa com Pix, valor exato, lista sem devolução e dados conclusivos.
 */
async function conciliarAberta(deps: DepsPix, c: LinhaCobrancaPix, conexao: LinhaConexao, provedor: ProvedorPix, aviso: AvisoPix | null): Promise<ResultadoConciliacao> {
  // Aviso de devolução ou disputa do pagamento ligado: a conferir sem baixa, nem com o provedor fora. Ainda pagável até a
  // conferência periódica confirmar (sem a marca de encerrada): o bloqueio fica.
  if (avisoDeDevolucao(aviso, c.id_externo))
    return naCobranca(deps, c, (tx, atual) => paraConferir(tx, atual, 'DEVOLUCAO_OU_DISPUTA', c.id_externo!));
  let p: CobrancaProvedor;
  try {
    p = await provedor.consultar(c.id_externo!);
  } catch (e) {
    if (e instanceof ProvedorPixError && e.code === 'NAO_ENCONTRADA') return naCobranca(deps, c, (tx, atual) => paraConferir(tx, atual, 'COBRANCA_ENCERRADA', '', null, true));
    return 'INDISPONIVEL';
  }
  if (p.referencia !== c.id) return naCobranca(deps, c, (tx, atual) => paraConferir(tx, atual, 'COBRANCA_DIVERGENTE', p.id));
  const destino = CREDITO_NA_ABERTA.get(p.status);
  if (destino) {
    // Crédito recebido: nunca mais pagável.
    const aConferir = (motivo: MotivoConferir) => naCobranca(deps, c, (tx, atual) => paraConferir(tx, atual, motivo, p.id, p.valorCentavos, true));
    if (destino !== 'CRITERIOS') return aConferir(destino);
    if (p.billingType !== 'PIX') return aConferir('NAO_E_PIX');
    if (p.valorCentavos !== Number(c.valor_centavos)) return aConferir('VALOR_DIVERGENTE');
    const sinal = await sinalDeDevolucao(p, aviso, provedor);
    if (sinal === null) return 'INDISPONIVEL';
    if (sinal) return aConferir('DEVOLUCAO_OU_DISPUTA');
    const dados = dadosDoCredito(p, deps.agora());
    if (!dados) return creditoInconclusivo(deps, c, p);
    return baixar(deps, c, conexao, p, dados);
  }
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

type EventoPix = { id: string; conexao_id: string; evento_id: string; tipo: string | null; pagamento_externo_id: string | null; tentativas: number; esgotado: boolean; vencido: boolean };
type FecharAviso = (estado: 'PROCESSADO' | 'DESCARTADO' | 'PENDENTE') => Promise<void>;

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
 * Cobrança nossa para a qual o aviso aponta: pelo id externo gravado (porId) ou, sem ele, pela referência do pagamento
 * consultado com a credencial da conta. 'ALHEIO' = sem id, sem credencial viva na conta, 404 ou referência que não é de
 * uma cobrança desta conta; 'FORA' = o provedor não respondeu (não dá para saber).
 */
async function cobrancaDoAviso(deps: DepsPix, empresaId: string, ev: EventoPix): Promise<{ id: string; porId: boolean } | 'ALHEIO' | 'FORA'> {
  if (!ev.pagamento_externo_id) return 'ALHEIO';
  const achada = await cobrancaDaConta(deps, empresaId, ev.conexao_id, ev.pagamento_externo_id, COBRANCA_DO_ID_EXTERNO);
  if (achada) return { id: achada, porId: true };
  // Aviso antes de o id ser gravado (criação incerta) ou de outra cobrança da mesma referência: a referência diz qual é.
  const fonte = await deps.transacao(async (tx) => {
    const conexao = await conexaoPorId(tx, empresaId, ev.conexao_id);
    return conexao ? credencialDaConta(tx, conexao) : null;
  });
  // Sem credencial viva na conta (só depois de drenar): nada nosso a consultar.
  if (!fonte) return 'ALHEIO';
  let referencia: string | null;
  try {
    referencia = (await provedorDaConexao(fonte, deps).consultar(ev.pagamento_externo_id)).referencia;
  } catch (e) {
    return e instanceof ProvedorPixError && e.code === 'NAO_ENCONTRADA' ? 'ALHEIO' : 'FORA';
  }
  // UUID completo antes do cast: referência alheia com formato parecido não derruba a fila. Cobrança de outra conta ou
  // de outro ambiente (ou que não é nossa: a conta do buffet tem outras): não toca em nada.
  const nossa = referencia && UUID_PIX.test(referencia) ? await cobrancaDaConta(deps, empresaId, ev.conexao_id, referencia, COBRANCA_DA_REFERENCIA) : null;
  return nossa ? { id: nossa, porId: false } : 'ALHEIO';
}

/**
 * Aviso que não concluiu em AVISO_TENTATIVAS_MAX tentativas e AVISO_IDADE_MAX_MS: ESGOTADO (deixa de segurar a
 * credencial) e, se aponta para uma cobrança nossa (pelo id ou pela referência do pagamento consultado), item
 * AVISO_SEM_CONCLUSAO com a operação = id do pagamento, para a Gestão (a parcela fica bloqueada). Provedor fora na hora
 * de ligar: segue PENDENTE até AVISO_IDADE_FINAL_MS e só então esgota com log.
 */
async function esgotarAviso(deps: DepsPix, empresaId: string, ev: EventoPix, fechar: FecharAviso) {
  const achou = await cobrancaDoAviso(deps, empresaId, ev);
  if (achou === 'FORA' && !ev.vencido) {
    deps.log?.('pix_parcela_aviso_esgotado_sem_provedor', {});
    return fechar('PENDENTE');
  }
  const cobranca = typeof achou === 'object' ? achou.id : null;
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
  deps.log?.('pix_parcela_aviso_esgotado', { cobrancaId: c?.id ?? null, ligado: Boolean(c), provedorFora: achou === 'FORA' });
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
              (tentativas >= $3 AND recebido_em < clock_timestamp() - make_interval(secs => $4)) AS esgotado,
              (recebido_em < clock_timestamp() - make_interval(secs => $5)) AS vencido
         FROM pix_provedor_eventos
        WHERE empresa_id = $1::uuid AND estado = 'PENDENTE' ORDER BY tentado_em, recebido_em, id LIMIT $2`,
      [empresaId, limite, AVISO_TENTATIVAS_MAX, AVISO_IDADE_MAX_MS / 1000, AVISO_IDADE_FINAL_MS / 1000])).rows;
  });
  let processados = 0;
  for (const [i, ev] of eventos.entries()) {
    if (i > 0 && prazo.esgotado()) { deps.log?.('pix_parcela_empresa_no_limite', {}); break; }
    // Fora do try: reserva da rodada perdida para outro dono para a rodada (não é falha do aviso).
    await antesDeCada?.();
    const fechar: FecharAviso = (estado) => deps.transacao(async (tx) => {
      await escopoPix(tx, empresaId);
      await tx.query(
        `UPDATE pix_provedor_eventos SET estado = $2::text, tentativas = least(tentativas + 1, 32767), tentado_em = clock_timestamp(),
                processado_em = CASE WHEN $2::text = 'PENDENTE' THEN NULL ELSE clock_timestamp() END
          WHERE id = $1::uuid AND empresa_id = $3::uuid AND estado = 'PENDENTE'`, [ev.id, estado, empresaId]);
    });
    try {
      if (ev.esgotado) { await esgotarAviso(comPrazoDoItem(deps), empresaId, ev, fechar); continue; }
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

async function processarAviso(deps: DepsPix, empresaId: string, ev: EventoPix, fechar: FecharAviso) {
  const achou = await cobrancaDoAviso(deps, empresaId, ev);
  // Provedor fora: PENDENTE até tratar. 404, sem credencial ou referência alheia: descarta sem tocar em nada.
  if (achou === 'FORA') return fechar('PENDENTE');
  if (achou === 'ALHEIO') return fechar('DESCARTADO');
  const r = await conciliarCobranca(deps, empresaId, achou.id, { pagamentoId: ev.pagamento_externo_id!, tipo: ev.tipo, eventoId: ev.evento_id });
  // Provedor fora (ou outra cobrança da referência ainda viva): o aviso fica PENDENTE (só vira PROCESSADO depois de
  // tratado). Pela referência, também em AGUARDANDO (emissão em curso ou criação ainda sem id: espera o id ser gravado e
  // o tipo dele ser tratado pela cobrança achada); sem conclusão, vira ESGOTADO e pendência da Gestão (esgotarAviso).
  return fechar(r === 'INDISPONIVEL' || (!achou.porId && r === 'AGUARDANDO') ? 'PENDENTE' : 'PROCESSADO');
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
