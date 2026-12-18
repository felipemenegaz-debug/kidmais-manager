/**
 * Conciliação da cobrança Pix das parcelas com o provedor (166, desenho r7 "na dúvida, avisa"): é ela que dá baixa.
 *
 * Cada item: observa o provedor FORA da transação (observar: id gravado, busca pela referência e devoluções de todo
 * pagamento com crédito), decide numa função pura (decisao.ts: só o caminho normal exato baixa; o padrão é avisar) e
 * aplica numa transação curta com a cobrança travada (pagamento → cobrança). Tudo que não é normal vira pendência da
 * Gestão por avisar(): uma linha aberta por cobrança, com as evidências, e só fato novo avisa de novo.
 *
 * Avisos do webhook só acordam (acordada_em), sem rede: ligam pela id gravada ou pela referência na mesma conta; tipo
 * fora da lista normal, id diferente do gravado, referência (não nula) de outra cobrança ou crédito (RECEIVED/CONFIRMED)
 * fora de CRIANDO/INCERTA/ATIVA/CANCELANDO/PAGA já viram pendência (AVISO:<evento>). PAYMENT_DELETED do id gravado numa
 * cobrança já encerrada no provedor só confirma (não acorda). A cobrança acordada só deixa de estar acordada com
 * observação completa (ou depois de avisar SEM_CONCLUSAO): aviso nenhum se perde sem pendência ou conclusão.
 *
 * Nenhum relógio libera: sem conclusão por 24 h só avisa; o bloqueio sai apenas pela resolução de uma pessoa que declara ter
 * conferido no Asaas (conferido_no_provedor). Encerrar com crédito avisado vai a CONFERIR; a baixa, sob a trava, desiste
 * com aviso PENDENTE da cobrança ou pendência ABERTA; o DELETE é só do id gravado com a nossa referência.
 *
 * Fila sem fome: avisos por tentado_em e cobranças por consultado_em, avançados antes de cada tentativa; orçamento por
 * empresa dividido entre as filas (cada uma tenta ao menos um item), uma rodada por empresa por vez (reserva no banco,
 * posse conferida em toda transação) e rodízio persistente entre empresas.
 */
import { randomUUID } from 'node:crypto';
import type { DbExecutor } from '../../../db/contracts';
import { registrarRecebimentoPixConciliado, travarPagamentoParaPix } from '../../services/pagamento.service';
import { ProvedorPixError, type CobrancaProvedor, type ProvedorPix } from '../provedor/contrato.ts';
import { apagarCredenciaisDrenadas, conexaoPorId, credencialDaConta, provedorDaConexao, type LinhaConexao } from './conexao.ts';
import { cadeiaDaParcela, tituloElegivel } from './elegibilidade.ts';
import { ESTADOS_ABERTOS, escopoPix, hojeBrasilia, pixProvedorInstalado, qrVencido, sha256, type DepsPix } from './banco.ts';
import { completa, CRIANDO_PARADO_MS, decidir, evidenciasDe, pagamentosDe, PRAZO_SEM_CONCLUSAO_MS, STATUS_CREDITO, versoesDe,
  type DadosCredito, type Decisao, type Observacao } from './decisao.ts';

export { CRIANDO_PARADO_MS, PRAZO_SEM_CONCLUSAO_MS };

export type LinhaCobrancaPix = {
  id: string; empresa_id: string; conexao_id: string; pagamento_id: string; parcela_id: string; valor_centavos: string;
  vencimento: string; id_externo: string | null; copia_e_cola: string | null; estado: string; cancelar: boolean;
  motivo_cancelamento: string | null; recebimento_id: string | null; criado_em: string; encerrada_no_provedor_em: string | null;
  parcela_vencimento: string; expira_em: string | null; acordada_em: string | null; sem_conclusao_desde: string | null;
};
const ISO = (coluna: string) => `to_char(${coluna} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ${coluna}`;
const COLUNAS = `id::text, empresa_id::text, conexao_id::text, pagamento_id::text, parcela_id::text, valor_centavos::text, vencimento::text,
  id_externo, copia_e_cola, estado, cancelar, motivo_cancelamento, recebimento_id::text, ${ISO('criado_em')}, encerrada_no_provedor_em::text,
  parcela_vencimento::text, ${ISO('expira_em')}, ${ISO('acordada_em')}, ${ISO('sem_conclusao_desde')}`;

/** Orçamento de tempo de uma empresa numa rodada (uma empresa lenta não trava as outras). */
export const ORCAMENTO_EMPRESA_MS = 45_000;
/** Prazo total da rodada de todas as empresas (abaixo do teto da rodada embutida). */
export const PRAZO_RODADA_MS = 10 * 60_000;
/** Tempo de um item, bem abaixo da reserva da rodada: estourado, as chamadas seguintes ao provedor viram incertas. */
export const PRAZO_ITEM_MS = 60_000;
/** Tipos de aviso que só acordam a consulta; qualquer outro (devolução, disputa, desconhecido) já abre pendência. */
export const TIPOS_NORMAIS: ReadonlySet<string> = new Set(['PAYMENT_CREATED', 'PAYMENT_UPDATED', 'PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED',
  'PAYMENT_OVERDUE', 'PAYMENT_DELETED', 'PAYMENT_BANK_SLIP_VIEWED', 'PAYMENT_CHECKOUT_VIEWED']);

/** Estados em que PAYMENT_RECEIVED/CONFIRMED é normal (só acorda); fora deles vira AVISO:<evento>. */
const ESTADOS_CREDITO_NORMAL: ReadonlySet<string> = new Set(['CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO', 'PAGA']);

export type ResultadoConciliacao = 'BAIXADA' | 'CONFERIR' | 'AGUARDANDO' | 'CANCELADA' | 'EXPIRADA' | 'LIGADA' | 'SEM_ACAO';

const ERROS_DE_CONCORRENCIA = new Set(['40P01', '40001', '55P03', '57014', '25P02']);
class RecusaBaixa extends Error {}
/** Reserva da rodada tomada por outro dono (a nossa venceu): a rodada para sem tocar em mais nada. */
class RodadaPerdida extends Error {}

async function lerCobranca(tx: DbExecutor, empresaId: string, cobrancaId: string, travar = false) {
  await escopoPix(tx, empresaId);
  return (await tx.query<LinhaCobrancaPix>(`SELECT ${COLUNAS} FROM parcela_cobrancas_pix WHERE id = $1::uuid AND empresa_id = $2::uuid${travar ? ' FOR UPDATE' : ''}`,
    [cobrancaId, empresaId])).rows[0] ?? null;
}

/** Cobrança travada na ordem única (pagamento antes) e relida já travada. */
export async function travarCobranca(tx: DbExecutor, empresaId: string, pagamentoId: string, cobrancaId: string) {
  await travarPagamentoParaPix(tx, empresaId, pagamentoId);
  const atual = await lerCobranca(tx, empresaId, cobrancaId, true);
  if (!atual) throw new Error('cobrança sumiu');
  return atual;
}

/** Transação sobre a cobrança; mudou de estado ou de id desde a observação = nada (a próxima rodada observa de novo). */
async function naMesma<T>(deps: DepsPix, c: LinhaCobrancaPix, trabalho: (tx: DbExecutor, atual: LinhaCobrancaPix) => Promise<T>) {
  return deps.transacao(async (tx) => {
    const atual = await travarCobranca(tx, c.empresa_id, c.pagamento_id, c.id);
    return atual.estado === c.estado && atual.id_externo === c.id_externo ? trabalho(tx, atual) : null;
  });
}

/** Teto de evidências de uma pendência (CHECK da 166) e a marca fixa que ocupa a última vaga quando chega mais do que cabe. */
export const EVIDENCIAS_MAX = 1000;
export const MAIS_EVIDENCIAS = 'MAIS_EVIDENCIAS';
/** Evidência acima de 200 caracteres (CHECK da 166) vira prefixo + hash do texto inteiro: dois fatos nunca viram o mesmo texto. */
export function evidenciaCabe(e: string) {
  return e.length <= 200 ? e : `${e.slice(0, 150)}#${sha256(e).slice(0, 32)}`;
}
/**
 * Encaixa as novas numa pendência que já tem `atuais` evidências: cabendo, todas; senão as que cabem e a marca
 * MAIS_EVIDENCIAS na última vaga (já marcada, nada a acrescentar: a marca já diz que há mais). Sem vaga nem para a marca =
 * erro (a transação falha e o aviso fica PENDENTE): fato novo nunca sai como tratado sem estar gravado ou marcado.
 */
export function encaixar(atuais: readonly string[], novas: readonly string[]) {
  if (!novas.length || atuais.includes(MAIS_EVIDENCIAS)) return [];
  if (atuais.length + novas.length <= EVIDENCIAS_MAX) return [...novas];
  const cabem = EVIDENCIAS_MAX - 1 - atuais.length;
  if (cabem < 0) throw new Error('pendência cheia sem a marca de mais evidências');
  return [...novas.slice(0, cabem), MAIS_EVIDENCIAS];
}

/**
 * A ÚNICA saída para a Gestão (cobrança já travada). Evidência nova = em nenhuma linha (aberta ou resolvida) desta
 * cobrança: acrescenta na aberta ou abre uma (no teto, a marca MAIS_EVIDENCIAS; as que não couberem voltam como novas
 * depois da resolução, porque não estão em nenhuma linha). Com pendência (nova ou já aberta) ou no conjunto aberto, a
 * cobrança vai a CONFERIR (CRIANDO passa por INCERTA); PAGA continua PAGA. Devolve se havia algo novo.
 */
export async function avisar(tx: DbExecutor, c: LinhaCobrancaPix, evidencias: readonly string[], log?: DepsPix['log']) {
  await escopoPix(tx, c.empresa_id);
  const linhas = (await tx.query<{ id: string; estado: string; evidencias: string[] }>(
    `SELECT id::text, estado, evidencias FROM pix_a_conferir WHERE cobranca_id = $1::uuid ORDER BY criado_em, id FOR UPDATE`, [c.id])).rows;
  const vistas = new Set(linhas.flatMap((l) => l.evidencias));
  const novas = [...new Set(evidencias.map(evidenciaCabe))].filter((e) => !vistas.has(e) && e !== MAIS_EVIDENCIAS);
  const aberta = linhas.find((l) => l.estado === 'ABERTO');
  const gravar = encaixar(aberta?.evidencias ?? [], novas);
  if (aberta && gravar.length)
    await tx.query(`UPDATE pix_a_conferir SET evidencias = evidencias || $2::text[] WHERE id = $1::uuid`, [aberta.id, gravar]);
  else if (!aberta && gravar.length)
    await tx.query(`INSERT INTO pix_a_conferir (empresa_id, cobranca_id, parcela_id, evidencias) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::text[])`,
      [c.empresa_id, c.id, c.parcela_id, gravar]);
  if ((aberta || novas.length || (ESTADOS_ABERTOS as readonly string[]).includes(c.estado)) && !['PAGA', 'CONFERIR'].includes(c.estado)) {
    if (c.estado === 'CRIANDO') await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'INCERTA' WHERE id = $1::uuid`, [c.id]);
    await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'CONFERIR' WHERE id = $1::uuid`, [c.id]);
  }
  if (novas.length) log?.('pix_parcela_a_conferir', { cobrancaId: c.id });
  return novas.length > 0;
}

/** Referência do provedor qualificada por empresa, ambiente e conta (cabe em 160; senão o hash do mesmo texto). */
export function referenciaProvedor(conexao: Pick<LinhaConexao, 'ambiente' | 'conta_id' | 'empresa_id'>, pagamentoExternoId: string) {
  const texto = `ASAAS:${conexao.ambiente}:${conexao.conta_id}:${conexao.empresa_id}:${pagamentoExternoId}`;
  return texto.length <= 160 ? texto : `ASAAS:H:${sha256(texto)}`;
}

/** Teto de ids avisados (além do gravado) consultados direto por observação; acima dele, AVISADOS_DEMAIS (e segue consultando os que cabem). */
export const AVISADOS_MAX = 5;

/**
 * A mesma observação para todos os estados; cada fonte que falha só torna a observação incompleta. Consulta TODOS os ids
 * conhecidos da cobrança: o gravado e os avisados com a nossa referência na mesma conta (até AVISADOS_MAX; a referência
 * devolvida é conferida pela decisão, outra = evidência), a busca pela referência (o que já veio de uma busca que parou
 * fica como parcial) e as devoluções de cada pagamento com crédito, em qualquer versão vista.
 */
export async function observar(provedor: ProvedorPix, c: Pick<LinhaCobrancaPix, 'id' | 'id_externo'>, avisados: readonly string[] = []): Promise<Observacao> {
  const codigo = (e: unknown) => (e instanceof ProvedorPixError ? e.code : null);
  const consultar = (id: string) => provedor.consultar(id).catch((e) => (codigo(e) === 'NAO_ENCONTRADA' ? 'AUSENTE' as const : 'FALHOU' as const));
  const principal: Observacao['principal'] = c.id_externo ? await consultar(c.id_externo) : null;
  const outros = [...new Set(avisados)].filter((id) => id !== c.id_externo);
  const consultados: { id: string; r: CobrancaProvedor | 'AUSENTE' | 'FALHOU' }[] = [];
  for (const id of outros.slice(0, AVISADOS_MAX)) consultados.push({ id, r: await consultar(id) });
  let buscaParcial: readonly CobrancaProvedor[] = [];
  const busca: Observacao['busca'] = await provedor.buscarPorReferencia(c.id).catch((e) => {
    buscaParcial = e instanceof ProvedorPixError ? e.parciais : [];
    return codigo(e) === 'LISTA_LONGA' ? 'LISTA_LONGA' as const : 'FALHOU' as const;
  });
  const devolucao = new Map<string, number | 'FALHOU'>();
  const o: Observacao = { principal, avisados: consultados, avisadosDemais: outros.length > AVISADOS_MAX, busca, buscaParcial, devolucao };
  for (const p of pagamentosDe(o))
    if (versoesDe(o).some((v) => v.id === p.id && STATUS_CREDITO.has(v.status)))
      devolucao.set(p.id, await provedor.devolucoes(p.id).catch(() => 'FALHOU' as const));
  return o;
}

const naoObservada: Observacao = { principal: 'FALHOU', busca: 'FALHOU', devolucao: new Map() };

/** Ação decidida que não se completou (exclusão ou QR que falhou, baixa adiada): o item conta como sem conclusão. */
const NAO_FEITA = 'NAO_FEITA';

/**
 * Baixa pelo ator SISTEMA, revalidando a posição atual sob trava (cadeia, título elegível, vencimento e saldo da
 * emissão). Recusa = pendência com a evidência do crédito (a cobrança vai a CONFERIR), nunca baixa errada.
 */
async function baixar(deps: DepsPix, c: LinhaCobrancaPix, conexao: LinhaConexao, o: Observacao, id: string, dados: DadosCredito) {
  return naMesma(deps, c, async (tx, atual): Promise<ResultadoConciliacao | typeof NAO_FEITA> => {
    // Sob a trava, antes de registrar: aviso PENDENTE desta cobrança ou pendência ABERTA = descarta a decisão (item não
    // concluído); a próxima rodada trata o aviso e observa de novo.
    if ((await avisosDaCobranca(tx, atual, `e.estado = 'PENDENTE'`)).length
        || (await tx.query(`SELECT 1 FROM pix_a_conferir WHERE cobranca_id = $1::uuid AND estado = 'ABERTO'`, [atual.id])).rows.length) return NAO_FEITA;
    const valor = Number(atual.valor_centavos);
    await tx.query('SAVEPOINT pix_baixa');
    try {
      const r = await registrarRecebimentoPixConciliado(tx, {
        empresaId: atual.empresa_id, pagamentoId: atual.pagamento_id, parcelaId: atual.parcela_id, cobrancaPixId: atual.id,
        valorCentavos: valor, recebidoEm: dados.recebidoEm, referenciaExterna: referenciaProvedor(conexao, id),
        chaveIdempotencia: `PIX_PARCELA:${atual.id}`, taxaCentavos: dados.taxaCentavos, requestId: randomUUID(),
        revalidar: async (t) => {
          const cadeia = await cadeiaDaParcela(t, atual.empresa_id, atual.parcela_id);
          if (!cadeia || cadeia.pagamento_id !== atual.pagamento_id) throw new RecusaBaixa('PARCELA_INELEGIVEL');
          const titulo = await tituloElegivel(t, atual.empresa_id, cadeia, hojeBrasilia(deps.agora()));
          if (!titulo) throw new RecusaBaixa('PARCELA_INELEGIVEL');
          // Vencimento do contrato na emissão contra o vigente, sob trava: alterado = pendência, mesmo com o saldo igual.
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
      deps.log?.('pix_parcela_baixa_recusada', { cobrancaId: atual.id, motivo: e instanceof RecusaBaixa ? e.message : 'BAIXA_RECUSADA' });
      await avisar(tx, atual, evidenciasDe(observada(atual, deps.agora()), o), deps.log);
      return 'CONFERIR';
    }
  });
}

const observada = (c: LinhaCobrancaPix, agora: Date) => ({
  id: c.id, estado: c.estado, idExterno: c.id_externo, valorCentavos: Number(c.valor_centavos), cancelar: c.cancelar,
  criadaEm: new Date(c.criado_em), qrVencido: qrVencido(c, agora), temQr: Boolean(c.copia_e_cola),
});

/**
 * Exclui no provedor só a cobrança comprovadamente emitida por nós (id igual ao gravado E referência nossa), se ainda
 * pendente; qualquer outro pagamento com a nossa referência só gera pendência e bloqueio (a equipe resolve no Asaas).
 * Recusa ou incerteza: devolve false (a ação decidida não se completou; o item fica sem conclusão e, em 24 h, avisa).
 */
async function excluirPendentes(provedor: ProvedorPix, c: LinhaCobrancaPix, o: Observacao) {
  let feito = true;
  for (const p of pagamentosDe(o))
    if (c.id_externo !== null && p.id === c.id_externo && p.referencia === c.id && !p.excluida && (p.status === 'PENDING' || p.status === 'OVERDUE'))
      feito = await provedor.excluir(p.id).then(() => true, () => false) && feito;
  return feito;
}

/** Mesma conta da cobrança (empresa, provedor, ambiente e conta), por qualquer versão da conexão. Parâmetro: $3 = conexao_id da cobrança. */
const DA_CONTA_DA_COBRANCA = `JOIN empresa_pix_provedor r ON r.id = e.conexao_id
  JOIN empresa_pix_provedor d ON d.id = $3::uuid AND r.empresa_id = d.empresa_id AND r.provedor = d.provedor AND r.ambiente = d.ambiente AND r.conta_id = d.conta_id`;

/** Avisos desta cobrança (pelo id gravado ou pela referência, na mesma conta) com o filtro dado; até `limite` ids de evento. */
async function avisosDaCobranca(tx: DbExecutor, c: LinhaCobrancaPix, filtro: string, limite = 1) {
  return (await tx.query<{ evento_id: string }>(
    `SELECT e.evento_id FROM pix_provedor_eventos e ${DA_CONTA_DA_COBRANCA}
      WHERE e.empresa_id = $1::uuid AND (e.referencia = $2::uuid OR ($4::text IS NOT NULL AND e.pagamento_externo_id = $4::text)) AND ${filtro}
      ORDER BY e.recebido_em, e.id LIMIT $5`, [c.empresa_id, c.id, c.conexao_id, c.id_externo, limite])).rows.map((x) => x.evento_id);
}

/**
 * Destino da cancelada confirmada no provedor: EXPIRADA quando foi o QR que venceu. Crédito anunciado não some: com aviso
 * RECEIVED/CONFIRMED gravado para esta cobrança, não encerra; avisa com esse evento e vai a CONFERIR.
 */
async function encerrar(tx: DbExecutor, atual: LinhaCobrancaPix, log?: DepsPix['log']): Promise<ResultadoConciliacao> {
  // Todos os créditos anunciados (acima do teto, avisar marca MAIS_EVIDENCIAS): nenhum fica de fora sem rastro.
  const creditos = await avisosDaCobranca(tx, atual, `e.tipo IN ('PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED')`, EVIDENCIAS_MAX + 1);
  if (creditos.length) {
    await avisar(tx, atual, creditos.map((e) => `AVISO:${e}`), log);
    return 'CONFERIR';
  }
  const destino = atual.motivo_cancelamento === 'EXPIRADA' ? 'EXPIRADA' : 'CANCELADA';
  await tx.query(`UPDATE parcela_cobrancas_pix SET estado = $2 WHERE id = $1::uuid`, [atual.id, destino]);
  return destino;
}

async function aplicar(deps: DepsPix, c: LinhaCobrancaPix, conexao: LinhaConexao, provedor: ProvedorPix, o: Observacao, d: Decisao): Promise<ResultadoConciliacao | typeof NAO_FEITA | null> {
  switch (d.acao) {
    case 'ESPERAR': case 'INCONCLUSIVO':
      return 'AGUARDANDO';
    case 'NORMAL':
      return 'SEM_ACAO';
    case 'LIGAR': {
      const ligada = await naMesma(deps, c, async (tx, atual) => {
        await tx.query(`UPDATE parcela_cobrancas_pix SET estado = CASE WHEN cancelar THEN 'CANCELANDO' ELSE 'ATIVA' END, id_externo = $2 WHERE id = $1::uuid`, [atual.id, d.id]);
        return true;
      });
      // Ligada: observa de novo já como ATIVA/CANCELANDO (essa passada fecha o item).
      return ligada ? (await conciliarCobranca(deps, c.empresa_id, c.id), 'LIGADA') : null;
    }
    case 'BAIXAR':
      return baixar(deps, c, conexao, o, d.pagamento.id, d.dados);
    case 'EXCLUIR': {
      if (c.estado === 'ATIVA') {
        const vencido = !c.cancelar;
        const marcada = await naMesma(deps, c, (tx, atual) => tx.query(
          `UPDATE parcela_cobrancas_pix SET estado = 'CANCELANDO', cancelar = true,
                  motivo_cancelamento = coalesce(motivo_cancelamento, CASE WHEN $2 THEN 'EXPIRADA' END) WHERE id = $1::uuid`, [atual.id, vencido]));
        if (!marcada) return null;
        c = { ...c, estado: 'CANCELANDO', cancelar: true, motivo_cancelamento: c.motivo_cancelamento ?? (vencido ? 'EXPIRADA' : null) };
      }
      try { await provedor.excluir(c.id_externo!); } catch { return NAO_FEITA; }
      return naMesma(deps, c, (tx, atual) => encerrar(tx, atual, deps.log));
    }
    case 'ENCERRAR':
      return naMesma(deps, c, (tx, atual) => encerrar(tx, atual, deps.log));
    case 'BUSCAR_QR': {
      const qr = await provedor.qrCode(c.id_externo!).catch(() => null);
      if (!qr) return NAO_FEITA;
      await naMesma(deps, c, (tx, atual) => tx.query(
        `UPDATE parcela_cobrancas_pix SET copia_e_cola = $2, expira_em = $3 WHERE id = $1::uuid AND copia_e_cola IS NULL`, [atual.id, qr.copiaECola, qr.expiraEm]));
      return 'AGUARDANDO';
    }
    case 'AVISAR': case 'CONFERIR': {
      const feito = await naMesma(deps, c, async (tx, atual) => {
        await avisar(tx, atual, d.evidencias, deps.log);
        if (d.acao === 'CONFERIR' && d.encerrar !== null)
          await tx.query(`UPDATE parcela_cobrancas_pix SET encerrada_no_provedor_em = CASE WHEN $2 THEN coalesce(encerrada_no_provedor_em, clock_timestamp()) END
                           WHERE id = $1::uuid`, [atual.id, d.encerrar]);
        return true;
      });
      if (!feito) return null;
      return (await excluirPendentes(provedor, c, o)) ? 'CONFERIR' : NAO_FEITA;
    }
  }
}

/**
 * Fecha o item. Observação completa com decisão: limpa sem_conclusao_desde e limpa acordada_em só se ainda for a lida
 * no início (aviso novo durante a consulta não se perde). Sem conclusão: marca o início e, passadas 24 h, avisa uma vez
 * (SEM_CONCLUSAO:<acordada_em ou, sem ela, o início>: cada despertar sem conclusão deixa rastro) quando a cobrança está no
 * conjunto aberto, em CONFERIR ou foi acordada; depois disso solta a acordada. Ação decidida que não se completou também não conclui.
 */
async function fecharItem(deps: DepsPix, c: LinhaCobrancaPix, concluiu: boolean): Promise<boolean> {
  return deps.transacao(async (tx) => {
    const atual = await travarCobranca(tx, c.empresa_id, c.pagamento_id, c.id);
    if (concluiu) {
      await tx.query(`UPDATE parcela_cobrancas_pix SET sem_conclusao_desde = NULL,
                        acordada_em = CASE WHEN acordada_em IS NOT DISTINCT FROM $2::timestamptz THEN NULL ELSE acordada_em END WHERE id = $1::uuid`,
        [atual.id, c.acordada_em]);
      return false;
    }
    const desde = atual.sem_conclusao_desde ?? (await tx.query<{ sem_conclusao_desde: string }>(
      `UPDATE parcela_cobrancas_pix SET sem_conclusao_desde = clock_timestamp() WHERE id = $1::uuid RETURNING ${ISO('sem_conclusao_desde')}`,
      [atual.id])).rows[0].sem_conclusao_desde;
    const vencido = deps.agora().getTime() - new Date(desde).getTime() >= PRAZO_SEM_CONCLUSAO_MS;
    if (vencido && ((ESTADOS_ABERTOS as readonly string[]).includes(atual.estado) || atual.estado === 'CONFERIR' || atual.acordada_em)) {
      await avisar(tx, atual, [`SEM_CONCLUSAO:${atual.acordada_em ?? desde}`], deps.log);
      await tx.query(`UPDATE parcela_cobrancas_pix SET acordada_em = NULL WHERE id = $1::uuid`, [atual.id]);
      return true;
    }
    return false;
  });
}

/**
 * Concilia uma cobrança (empresa já comprovada pelo chamador). A consulta usa a credencial mais nova da MESMA conta
 * (credencialDaConta): a devolução depois da reconexão não se perde. Sem credencial viva = sem conclusão.
 */
export async function conciliarCobranca(deps: DepsPix, empresaId: string, cobrancaId: string): Promise<ResultadoConciliacao> {
  const lido = await deps.transacao(async (tx) => {
    if (!await pixProvedorInstalado(tx)) return null;
    const c = await lerCobranca(tx, empresaId, cobrancaId);
    const conexao = c ? await conexaoPorId(tx, empresaId, c.conexao_id) : null;
    if (!c || !conexao) return null;
    // Todos os ids avisados com a nossa referência na mesma conta, além do gravado (um a mais que o teto revela "demais").
    const avisados = (await tx.query<{ id: string }>(
      `SELECT DISTINCT e.pagamento_externo_id AS id FROM pix_provedor_eventos e
         JOIN empresa_pix_provedor r ON r.id = e.conexao_id
         JOIN empresa_pix_provedor d ON d.id = $3::uuid AND r.empresa_id = d.empresa_id AND r.provedor = d.provedor AND r.ambiente = d.ambiente AND r.conta_id = d.conta_id
        WHERE e.empresa_id = $1::uuid AND e.referencia = $2::uuid AND e.pagamento_externo_id IS NOT NULL
          AND e.pagamento_externo_id IS DISTINCT FROM $4::text ORDER BY 1 LIMIT $5`,
      [empresaId, c.id, c.conexao_id, c.id_externo, AVISADOS_MAX + 1])).rows.map((x) => x.id);
    return { c, conexao, avisados, fonte: await credencialDaConta(tx, conexao) };
  });
  if (!lido) return 'SEM_ACAO';
  const { c, conexao } = lido;
  const agora = deps.agora();
  if (c.estado === 'CRIANDO' && agora.getTime() - new Date(c.criado_em).getTime() < CRIANDO_PARADO_MS) return 'AGUARDANDO';
  let provedor: ProvedorPix | null = null;
  try { provedor = lido.fonte ? provedorDaConexao(lido.fonte, deps) : null; } catch { provedor = null; }
  const o = provedor ? await observar(provedor, c, lido.avisados) : naoObservada;
  const d = decidir(observada(c, agora), o, agora);
  // Sem provedor só a evidência que já existe pode sair (nenhuma): a observação vazia nunca avisa nem conclui.
  const r = provedor ? await aplicar(deps, c, conexao, provedor, o, d) : 'AGUARDANDO';
  if (r === null) return 'SEM_ACAO'; // mudou no meio: a próxima rodada observa de novo
  const concluiu = Boolean(provedor) && completa(o) && d.acao !== 'INCONCLUSIVO' && r !== NAO_FEITA;
  if (d.acao !== 'LIGAR' && await fecharItem(deps, c, concluiu)) return 'CONFERIR';
  return r === NAO_FEITA ? 'AGUARDANDO' : r;
}

type Prazo = { esgotado: () => boolean };
const relogioDe = (deps: DepsPix) => deps.relogioMs ?? (() => performance.now());
function prazoDe(deps: DepsPix, ms: number): Prazo {
  const relogio = relogioDe(deps);
  const inicio = relogio();
  return { esgotado: () => relogio() - inicio >= ms };
}

type EventoPix = { id: string; conexao_id: string; evento_id: string; tipo: string | null; pagamento_externo_id: string | null; referencia: string | null };

/** Mesma conta da versão que recebeu o aviso (empresa, provedor, ambiente e conta_id), qualquer versão dela. */
const DA_MESMA_CONTA = `JOIN empresa_pix_provedor d ON d.id = c.conexao_id
  JOIN empresa_pix_provedor r ON r.id = $2::uuid AND r.empresa_id = d.empresa_id AND r.provedor = d.provedor AND r.ambiente = d.ambiente AND r.conta_id = d.conta_id`;

/**
 * Um aviso, só banco: liga pela id gravada ou pela referência (mesma conta). Não liga = DESCARTADO (a conta do buffet
 * tem outras cobranças). Liga: tipo normal com a id gravada (ou sem id ainda em CRIANDO/INCERTA, o aviso chegando antes
 * do id) só acorda; qualquer outra coisa já abre pendência (AVISO:<evento>) e acorda. Exceção que só confirma:
 * PAYMENT_DELETED do id gravado numa CANCELADA/EXPIRADA ou CONFERIR encerrada no provedor (a nossa própria exclusão). Tudo na mesma transação; erro deixa o aviso PENDENTE.
 */
async function tratarAviso(tx: DbExecutor, empresaId: string, ev: EventoPix, log?: DepsPix['log']) {
  await escopoPix(tx, empresaId);
  const ligada = (await tx.query<{ id: string; pagamento_id: string }>(
    `SELECT c.id::text, c.pagamento_id::text FROM parcela_cobrancas_pix c ${DA_MESMA_CONTA}
      WHERE c.empresa_id = $1::uuid AND (c.id_externo = $3 OR c.id = $4::uuid) ORDER BY (c.id_externo = $3) DESC NULLS LAST LIMIT 1`,
    [empresaId, ev.conexao_id, ev.pagamento_externo_id, ev.referencia])).rows[0];
  if (ligada) {
    const c = await travarCobranca(tx, empresaId, ligada.pagamento_id, ligada.id);
    const semIdAinda = !c.id_externo && (c.estado === 'CRIANDO' || c.estado === 'INCERTA');
    const doId = c.id_externo !== null && c.id_externo === ev.pagamento_externo_id;
    // Crédito anunciado só é normal onde ainda pode virar baixa; id de uma cobrança com referência de outra nunca é normal.
    const creditoForaDeLugar = (ev.tipo === 'PAYMENT_RECEIVED' || ev.tipo === 'PAYMENT_CONFIRMED') && !ESTADOS_CREDITO_NORMAL.has(c.estado);
    const outraReferencia = ev.referencia !== null && ev.referencia !== c.id;
    const normal = TIPOS_NORMAIS.has(ev.tipo ?? '') && (semIdAinda || doId) && !creditoForaDeLugar && !outraReferencia;
    // Exclusão do id gravado numa cobrança já dada como encerrada no provedor: só confirma o registrado, sem acordar.
    const soConfirma = ev.tipo === 'PAYMENT_DELETED' && doId
      && (c.estado === 'CANCELADA' || c.estado === 'EXPIRADA' || (c.estado === 'CONFERIR' && c.encerrada_no_provedor_em !== null));
    if (!normal) await avisar(tx, c, [`AVISO:${ev.evento_id}`], log);
    if (!soConfirma) await tx.query(`UPDATE parcela_cobrancas_pix SET acordada_em = clock_timestamp() WHERE id = $1::uuid`, [c.id]);
  }
  await tx.query(`UPDATE pix_provedor_eventos SET estado = $2, tentado_em = clock_timestamp(), processado_em = clock_timestamp()
                   WHERE id = $1::uuid AND estado = 'PENDENTE'`, [ev.id, ligada ? 'PROCESSADO' : 'DESCARTADO']);
}

/** Avisos pendentes da empresa (fila por tentado_em, avançado também na falha). O primeiro sempre é tentado. */
export async function processarEventosPendentes(deps: DepsPix, empresaId: string, limite = 50, prazo: Prazo = prazoDe(deps, ORCAMENTO_EMPRESA_MS), antesDeCada?: () => Promise<void>) {
  const eventos = await deps.transacao(async (tx) => {
    await escopoPix(tx, empresaId);
    return (await tx.query<EventoPix>(
      `SELECT id::text, conexao_id::text, evento_id, tipo, pagamento_externo_id, referencia::text FROM pix_provedor_eventos
        WHERE empresa_id = $1::uuid AND estado = 'PENDENTE' ORDER BY tentado_em, recebido_em, id LIMIT $2`, [empresaId, limite])).rows;
  });
  let processados = 0;
  for (const [i, ev] of eventos.entries()) {
    if (i > 0 && prazo.esgotado()) { deps.log?.('pix_parcela_empresa_no_limite', {}); break; }
    await antesDeCada?.();
    try {
      await deps.transacao((tx) => tratarAviso(tx, empresaId, ev, deps.log));
      processados += 1;
    } catch (e) {
      if (e instanceof RodadaPerdida) throw e;
      deps.log?.('pix_parcela_aviso_erro', { codigo: String((e as { code?: unknown })?.code ?? 'ERRO') });
      await deps.transacao(async (tx) => {
        await escopoPix(tx, empresaId);
        await tx.query(`UPDATE pix_provedor_eventos SET tentado_em = clock_timestamp() WHERE id = $1::uuid AND estado = 'PENDENTE'`, [ev.id]);
      }).catch(() => undefined);
    }
  }
  return processados;
}

/** Filas de cobranças, na ordem: acordadas, abertas, CONFERIR pagáveis, PAGA dos últimos 30 dias. */
const FILAS = [
  `acordada_em IS NOT NULL`,
  `estado IN ('CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO')`,
  `estado = 'CONFERIR' AND encerrada_no_provedor_em IS NULL`,
  `estado = 'PAGA' AND pago_em > clock_timestamp() - interval '30 days'`,
];
/** Fração acumulada do orçamento ao fim de cada fila (avisos e as quatro de cobranças): o que uma não usa passa adiante. */
const FATIAS_DO_ORCAMENTO = [0.2, 0.4, 0.6, 0.8, 1] as const;

/**
 * Rodada de uma empresa: avisos, as quatro filas de cobranças e o apagamento da credencial drenada. Cada fila tem a sua
 * fatia e sempre tenta ao menos um item; consultado_em avança ANTES de cada tentativa (nada depende de memória).
 */
export async function conciliarEmpresa(deps: DepsPix, empresaId: string, limite = 50, orcamentoMs = ORCAMENTO_EMPRESA_MS, antesDeCada?: () => Promise<void>) {
  const relogio = relogioDe(deps);
  const inicio = relogio();
  const fatia = (i: number): Prazo => ({ esgotado: () => relogio() - inicio >= orcamentoMs * FATIAS_DO_ORCAMENTO[i] });
  await processarEventosPendentes(deps, empresaId, limite, fatia(0), antesDeCada);
  const resultados: ResultadoConciliacao[] = [];
  const vistos = new Set<string>();
  let n = -1;
  for (const filtro of FILAS) {
    n += 1;
    const ids = await deps.transacao(async (tx) => {
      await escopoPix(tx, empresaId);
      return (await tx.query<{ id: string }>(`SELECT id::text FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND ${filtro} ORDER BY consultado_em, id LIMIT $2`,
        [empresaId, limite])).rows.map((r) => r.id).filter((id) => !vistos.has(id));
    });
    for (const [i, id] of ids.entries()) {
      if (i > 0 && fatia(n + 1).esgotado()) { deps.log?.('pix_parcela_empresa_no_limite', {}); break; }
      await antesDeCada?.();
      vistos.add(id);
      try {
        await deps.transacao(async (tx) => {
          await escopoPix(tx, empresaId);
          await tx.query(`UPDATE parcela_cobrancas_pix SET consultado_em = clock_timestamp() WHERE id = $1::uuid AND empresa_id = $2::uuid`, [id, empresaId]);
        });
        resultados.push(await conciliarCobranca({ ...deps, esgotado: prazoDe(deps, PRAZO_ITEM_MS).esgotado }, empresaId, id));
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
 * Rodada da empresa com reserva no banco: uma por empresa por vez, entre processos e instâncias. Ocupada = 'OCUPADA' (o
 * pedido fica para o dono). A reserva vence sozinha se o processo cair. Usada pelo aviso (webhook) e pelo ciclo.
 */
export async function conciliarEmpresaReservada(deps: DepsPix, empresaId: string, limite = 50, orcamentoMs = ORCAMENTO_EMPRESA_MS) {
  const dono = randomUUID();
  if (!await reservarRodada(deps, empresaId, dono)) return 'OCUPADA' as const;
  // Toda transação da rodada começa conferindo a posse (FOR SHARE, primeira trava): perdida no meio do item, nada é gravado.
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
 * Ciclo de todas as empresas com rota (rotas nunca são apagadas). Sem a 166: nada. Rodízio persistente: começa pela
 * empresa cuja última rodada terminou há mais tempo; empresa já em rodada (reservada) é pulada.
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
