/**
 * Classificação da leitura do Pix das parcelas (166, desenho "confirmar com um clique"): função PURA, sem banco nem rede.
 *
 * O sistema nunca grava dinheiro: a leitura só diz NADA (nada a fazer), PRONTO (crédito exato, pronto para a equipe
 * confirmar com um clique) ou CONFERIR (qualquer outra coisa: é o padrão). Princípios: (1) PRONTO só no caminho normal
 * exato, com todas as fontes respondidas; (2) anormal precisa de UMA evidência, e fonte que falhou nunca apaga evidência
 * de outra; (3) o que não está na lista fechada de situações normais vira CONFERIR.
 */
import { STATUS_DISPUTA, type CobrancaProvedor } from '../provedor/contrato.ts';
import { hojeBrasilia } from '../../../financeiro/calculos.ts';

/** CRIANDO há menos disto: a emissão ainda pode gravar o id; espera, sem consultar nem contar prazo. */
export const CRIANDO_PARADO_MS = 2 * 60_000;
/** Sem conclusão por tanto tempo: avisa (nenhum relógio encerra a leitura; r11 nº 3). */
export const PRAZO_SEM_CONCLUSAO_MS = 24 * 60 * 60_000;

/** Status de quem já recebeu (mesmo que depois devolvido ou disputado): a lista de devoluções é pedida para todos. */
export const STATUS_CREDITO: ReadonlySet<string> = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED', ...STATUS_DISPUTA]);
const emAberto = (s: string) => s === 'PENDING' || s === 'OVERDUE';

/** O que a decisão precisa da cobrança (lida no banco no início do item). */
export type CobrancaObservada = {
  id: string; estado: string; idExterno: string | null; valorCentavos: number; criadaEm: Date; temQr: boolean;
  /** Vencimento ENVIADO ao provedor na emissão (dueDate; parcela vencida sai com a data do dia). */
  vencimento: string;
};

/**
 * Observação (rede, fora da transação). principal: consulta do id gravado (null = sem id; 'AUSENTE' = 404; 'FALHOU' = sem
 * resposta). avisados: consulta direta dos OUTROS ids avisados com a nossa referência na mesma conta (até o teto;
 * avisadosDemais = havia mais). busca: pagamentos com a nossa referência; buscaParcial: os válidos já lidos de uma busca
 * que não terminou. devolucao: número de devoluções por id de pagamento com crédito (evidência DEVOLUCAO_<n>; a decisão só
 * distingue 0 de mais de 0). Toda resposta fica: o mesmo id visto diferente por duas fontes é evidência (DIVERGENTE).
 */
export type Observacao = {
  principal: CobrancaProvedor | 'AUSENTE' | 'FALHOU' | null;
  avisados?: readonly { id: string; r: CobrancaProvedor | 'AUSENTE' | 'FALHOU' }[];
  avisadosDemais?: boolean;
  busca: readonly CobrancaProvedor[] | 'LISTA_LONGA' | 'FALHOU';
  buscaParcial?: readonly CobrancaProvedor[];
  /** Número de devoluções do pagamento (para a decisão só vale 0 ou mais de 0). */
  devolucao: ReadonlyMap<string, number | 'FALHOU'>;
  /** Soma das devoluções (centavos), quando a lista é certa. Só valorDevolvidoDe usa; nenhuma decisão nem evidência. */
  devolvido?: ReadonlyMap<string, number>;
};

export type DadosCredito = { taxaCentavos: number; recebidoEm: string };

/**
 * decidir: só CRIANDO, INCERTA e ATIVA (as encerradas usam decidirEncerrada). APOSENTAR: a ATIVA excluída no provedor (ou ausente na leitura
 * completa) é aposentada do nosso lado. LIGAR: grava o id achado pela referência (CRIANDO ou INCERTA). PRONTO: o crédito
 * exato e os dados para a sugestão da linha.
 */
export type Decisao =
  | { acao: 'ESPERAR' }
  | { acao: 'LIGAR'; id: string }
  | { acao: 'BUSCAR_QR' }
  | { acao: 'INCONCLUSIVO' }
  | { acao: 'NADA' }
  | { acao: 'APOSENTAR' }
  | { acao: 'PRONTO'; pagamento: CobrancaProvedor; dados: DadosCredito; evidencias: string[] }
  | { acao: 'CONFERIR'; evidencias: string[] };

/** Toda resposta de toda fonte, sem deduplicar (consulta do gravado, dos avisados, busca e busca parcial). */
export function versoesDe(o: Observacao): CobrancaProvedor[] {
  const r: CobrancaProvedor[] = [];
  if (o.principal && typeof o.principal === 'object') r.push(o.principal);
  for (const a of o.avisados ?? []) if (typeof a.r === 'object') r.push(a.r);
  if (Array.isArray(o.busca)) r.push(...o.busca);
  r.push(...(o.buscaParcial ?? []));
  return r;
}

/**
 * Resultado da busca pela referência como a observação o usa (r9 nº 6). Item com outra referência = o filtro não foi aplicado
 * como pedido: a busca é inconclusiva (FALHOU) e o que veio fica como parcial só com os itens da nossa referência e as
 * versões de ids JÁ ligados à cobrança (gravado ou conhecidos), que servem para comparar versões. Id alheio desconhecido é
 * descartado: nunca vira evidência nem vínculo.
 */
export function buscaDaCobranca(referencia: string, ligados: ReadonlySet<string>, busca: Observacao['busca'], parcial: readonly CobrancaProvedor[]) {
  const util = (p: CobrancaProvedor) => p.referencia === referencia || ligados.has(p.id);
  if (Array.isArray(busca) && busca.every((p) => p.referencia === referencia)) return { busca, buscaParcial: parcial.filter(util) };
  return { busca: Array.isArray(busca) ? 'FALHOU' as const : busca, buscaParcial: [...(Array.isArray(busca) ? busca : []), ...parcial].filter(util) };
}

/** Ids que ficam ligados à cobrança (pix_cobranca_vistos ID): só os vistos com a referência DELA (r9 nº 6). */
export function idsDaCobranca(referencia: string, o: Observacao) {
  return [...new Set(versoesDe(o).filter((p) => p.referencia === referencia).map((p) => p.id))];
}

/** Pagamentos vistos, um por id (para contar quantos há; a divergência entre versões é tratada à parte). */
export function pagamentosDe(o: Observacao): CobrancaProvedor[] {
  const porId = new Map<string, CobrancaProvedor>();
  for (const p of versoesDe(o)) if (!porId.has(p.id)) porId.set(p.id, p);
  return [...porId.values()];
}

const assinatura = (p: CobrancaProvedor) => JSON.stringify([p.id, p.status, p.billingType, p.valorCentavos, p.liquidoCentavos, p.referencia,
  p.vencimento, p.pagoEm, p.pagoClienteEm, p.pagoProvedorEm, p.excluida, p.cliente ?? null, p.fatura ?? null]);
/**
 * Ids vistos diferentes por duas fontes (ou duas vezes na mesma): status, exclusão, forma, referência, valor, datas ou os
 * identificadores do recurso (r21 P1: customer e invoiceNumber; um ausente e outro presente também diverge).
 */
export function divergentes(o: Observacao): string[] {
  const porId = new Map<string, string>();
  const r = new Set<string>();
  for (const p of versoesDe(o)) {
    const a = assinatura(p);
    const antes = porId.get(p.id);
    if (antes === undefined) porId.set(p.id, a); else if (antes !== a) r.add(p.id);
  }
  return [...r];
}

/** O id gravado deu 404 e outra fonte mostrou esse MESMO id: as fontes se contradizem (r9 nº 1); nunca é normal. */
const principalContradito = (c: CobrancaObservada, o: Observacao) =>
  o.principal === 'AUSENTE' && c.idExterno !== null && versoesDe(o).some((p) => p.id === c.idExterno);

const avisadosAusentes = (o: Observacao) => (o.avisados ?? []).filter((a) => a.r === 'AUSENTE').map((a) => a.id);
const comDevolucao = (o: Observacao, id: string) => { const n = o.devolucao.get(id); return typeof n === 'number' && n > 0; };

/** Todas as fontes responderam (lista longa é resposta: vira evidência); busca parcial nunca é completa. */
export function completa(o: Observacao) {
  return o.principal !== 'FALHOU' && o.busca !== 'FALHOU' && !(o.avisados ?? []).some((a) => a.r === 'FALHOU')
    && versoesDe(o).every((p) => !STATUS_CREDITO.has(p.status) || typeof o.devolucao.get(p.id) === 'number');
}

/** '<id>:<situação>': SEM_PAGAMENTO (pendente, vencida, 404), DEVOLUCAO_1 (em aberto, mas com devolução mostrada na própria cobrança) ou '<status>:<valor>' com os sufixos que houver. */
export function evidenciaDe(p: CobrancaProvedor, referencia: string, devolucao: number | 'FALHOU' | undefined) {
  if (emAberto(p.status)) return p.devolucoesVistas === 'SIM' ? `${p.id}:DEVOLUCAO_1` : `${p.id}:SEM_PAGAMENTO`;
  return `${p.id}:${p.status}:${p.valorCentavos}${p.excluida ? ':EXCLUIDA' : ''}${typeof devolucao === 'number' && devolucao > 0 ? `:DEVOLUCAO_${devolucao}` : ''}`
    + `${p.devolucoesVistas === 'SIM' ? ':DEVOLUCAO_NA_COBRANCA' : ''}${p.devolucoesVistas === 'ILEGIVEL' ? ':DEVOLUCAO_ILEGIVEL' : ''}`
    + `${p.billingType !== 'PIX' ? ':NAO_PIX' : ''}${p.referencia !== referencia ? ':OUTRA_REFERENCIA' : ''}`;
}

export function evidenciasDe(c: CobrancaObservada, o: Observacao) {
  const r = new Set(versoesDe(o).map((p) => evidenciaDe(p, c.id, o.devolucao.get(p.id))));
  for (const id of divergentes(o)) r.add(`${id}:DIVERGENTE`);
  if (o.principal === 'AUSENTE' && c.idExterno) r.add(`${c.idExterno}:SEM_PAGAMENTO`);
  if (principalContradito(c, o)) r.add(`${c.idExterno}:DIVERGENTE`);
  for (const id of avisadosAusentes(o)) r.add(`${id}:NAO_ENCONTRADA`);
  if (o.busca === 'LISTA_LONGA') r.add('LISTA_LONGA');
  if (o.avisadosDemais) r.add('AVISADOS_DEMAIS');
  return [...r];
}

/**
 * Marca do valor devolvido na linha, 'VALOR_DEVOLVIDO:<quantas>:<centavos>': não é fato (nunca vai a pix_cobranca_vistos), é o que a ÚLTIMA
 * leitura provou. Reconhecida pelo formato inteiro (um fato tem status depois do id, nunca número).
 */
export const ehMarcaDeValor = (e: string) => /^VALOR_DEVOLVIDO:\d+:\d+$/.test(e);
/**
 * A marca para o aviso "Precisa conferir" e o pagamento dela, ou null na menor dúvida. Exige a leitura completa e inteira, a devolução num
 * ÚNICO pagamento (por contagem, campo ou status), visto pela consulta direta E pela busca, sem diferença entre as versões (a cobrança que
 * mostra as próprias devoluções tem de mostrar as mesmas quantas e a mesma soma), nenhuma devolução em curso e a soma até o valor pago.
 */
export function valorDevolvidoDe(o: Observacao): { pagamentoId: string; marca: string } | null {
  if (!completa(o) || !Array.isArray(o.busca) || o.avisadosDemais) return null;
  const todas = versoesDe(o);
  const ids = new Set(todas.filter((p) => comDevolucao(o, p.id) || p.devolucoesVistas || /REFUND/.test(p.status)).map((p) => p.id));
  const [id] = ids;
  if (ids.size !== 1 || divergentes(o).includes(id) || !o.busca.some((p) => p.id === id)) return null;
  if (![o.principal, ...(o.avisados ?? []).map((a) => a.r)].some((p) => typeof p === 'object' && p?.id === id)) return null;
  const versoes = todas.filter((p) => p.id === id);
  const soma = o.devolvido?.get(id);
  // REFUND_REQUESTED, REFUND_IN_PROGRESS: há devolução em curso, a soma ainda pode mudar.
  if (!comDevolucao(o, id) || soma === undefined || soma > versoes[0].valorCentavos || versoes[0].status.startsWith('REFUND_')) return null;
  const resumo = `${o.devolucao.get(id)}:${soma}`;
  if (versoes.some((p) => p.devolucoesVistas !== versoes[0].devolucoesVistas || (p.devolucoesVistas && p.devolvidoNaCobranca !== resumo))) return null;
  return { pagamentoId: id, marca: `VALOR_DEVOLVIDO:${resumo}` };
}

/**
 * Tarifa e data efetiva só de dados conclusivos do provedor (nada de tarifa zero nem "agora" inventados).
 * r25 P2: a data efetiva é a DATA CIVIL do Asaas (pagoEm = clientPaymentDate, ou paymentDate na falta dela; confirmedDate
 * não entra: é a confirmação do cartão, não o dia em que o Pix entrou), gravada com a MESMA convenção da baixa manual
 * (financeiro/baixa.ts: "data do recebimento" à meia-noite UTC), que a leitura do Financeiro (dataCivilSql) devolve como a
 * própria data. A hora do clique nunca muda o dia: antes, um Pix de 31/12 confirmado às 21h de Brasília virava
 * 01/01T00:00Z e o Financeiro o lia em janeiro. `agora` só limita: data depois de hoje (Brasília) não é conclusiva.
 */
export function dadosDoCredito(p: CobrancaProvedor, agora: Date): DadosCredito | null {
  const hoje = hojeBrasilia(agora);
  if (p.liquidoCentavos == null || !Number.isSafeInteger(p.liquidoCentavos) || p.liquidoCentavos <= 0 || p.liquidoCentavos > p.valorCentavos) return null;
  if (!p.pagoEm || !/^\d{4}-\d{2}-\d{2}$/.test(p.pagoEm) || p.pagoEm > hoje) return null;
  const recebidoEm = `${p.pagoEm}T00:00:00.000Z`;
  const dia = new Date(recebidoEm);
  if (Number.isNaN(dia.getTime()) || dia.toISOString() !== recebidoEm) return null;
  return { taxaCentavos: p.valorCentavos - p.liquidoCentavos, recebidoEm };
}

/**
 * Pagamento que cabe numa linha normal do estado (fora isso, é evidência anormal mesmo com a observação incompleta).
 * Exato = referência nossa, forma PIX, valor e vencimento emitidos (r10 nº 4: vencimento mudado no provedor nunca é normal);
 * nas cobranças com id, também o id gravado.
 */
function cabeNoNormal(c: CobrancaObservada, p: CobrancaProvedor) {
  const exato = p.referencia === c.id && p.billingType === 'PIX' && p.valorCentavos === c.valorCentavos && p.vencimento === c.vencimento;
  const principal = exato && p.id === c.idExterno;
  switch (c.estado) {
    case 'CRIANDO': case 'INCERTA':
      return exato && !p.excluida && ['PENDING', 'OVERDUE', 'CONFIRMED', 'RECEIVED'].includes(p.status);
    case 'ATIVA':
      return principal && (emAberto(p.status) || (!p.excluida && (p.status === 'RECEIVED' || p.status === 'CONFIRMED')));
    // Os demais estados têm regra própria na rotina (decidirEncerrada); o clique numa cobrança que deixou de ser ATIVA recusa antes de gravar.
    default:
      return false;
  }
}

/**
 * O que a equipe já viu desta cobrança, para a releitura não reabrir o que ela conferiu nem esconder o que é novo:
 * - devolução: vale a MAIOR contagem já vista por pagamento, qualquer que seja o status e a fonte; só uma contagem maior é nova;
 * - disputa: fato à parte, mesmo num pagamento já devolvido em parte;
 * - o pagamento em si (valor, apagada, não Pix, outra referência, ainda só confirmado): comparado sempre, com ou sem devolução;
 * - o resto: o próprio texto, sem os marcadores de devolução (o ilegível não descreve nada).
 */
function lerFato(fato: string) {
  const texto = fato.replace(/:DEVOLUCAO_(\d+|NA_COBRANCA|ILEGIVEL)/g, '');
  const [id, status = '', ...resto] = texto.split(':');
  const contagem = Number(/:DEVOLUCAO_(\d+)/.exec(fato)?.[1] ?? 0);
  const devolucoes = contagem || (fato.includes(':DEVOLUCAO_NA_COBRANCA') || /^(REFUND|PARTIALLY_REFUNDED)/.test(status) ? 1 : 0);
  const pagamento = resto.length ? [...(status === 'CONFIRMED' ? [status] : []), ...resto].join(':') : null;
  return { id, texto, devolucoes, disputa: status.includes('CHARGEBACK'), pagamento };
}

export function fatosNovos(evidencias: readonly string[], vistos: readonly string[]) {
  const antes = vistos.map(lerFato);
  return evidencias.filter((e) => {
    const f = lerFato(e);
    const doId = antes.filter((a) => a.id === f.id);
    if (!f.devolucoes && !f.disputa) return !antes.some((a) => a.texto === f.texto);
    return f.devolucoes > Math.max(0, ...doId.map((a) => a.devolucoes)) || (f.disputa && !doId.some((a) => a.disputa))
      || (f.pagamento !== null && !doId.some((a) => a.pagamento === f.pagamento));
  });
}

/**
 * Releitura de cobrança encerrada do nosso lado (CANCELADA, EXPIRADA) ou já confirmada (PAGA): só NADA ou CONFERIR, nunca
 * PRONTO nem mudança na cobrança. Só com todas as fontes respondidas: aqui ninguém espera um clique, e meia leitura descreveria
 * a mesma devolução com outro texto e reabriria o que a equipe já conferiu; a próxima volta tenta de novo. Encerrada: qualquer
 * coisa além de "em aberto" (crédito, devolução, disputa, situação desconhecida). PAGA: o mesmo, menos o próprio crédito
 * confirmado, e também o sumiço desse crédito (CREDITO_SUMIU).
 */
export function decidirEncerrada(c: CobrancaObservada, o: Observacao): Extract<Decisao, { acao: 'NADA' | 'CONFERIR' }> {
  const confirmado = (p: CobrancaProvedor) => c.estado === 'PAGA' && p.id === c.idExterno && p.status === 'RECEIVED' && !p.excluida
    && p.referencia === c.id && p.billingType === 'PIX' && p.valorCentavos === c.valorCentavos;
  if (!completa(o)) return { acao: 'NADA' };
  const versoes = versoesDe(o);
  // O crédito confirmado não está mais lá: 404 ou de volta a "em aberto" (devolvido ou disputado já é evidência própria).
  const sumiu = c.estado === 'PAGA' && !versoes.some((p) => p.id === c.idExterno && !emAberto(p.status));
  const anormal = o.busca === 'LISTA_LONGA' || Boolean(o.avisadosDemais)
    || versoes.some((p) => comDevolucao(o, p.id) || p.devolucoesVistas === 'SIM' || !(emAberto(p.status) || confirmado(p)))
    || sumiu;
  if (!anormal) return { acao: 'NADA' };
  // "Sem pagamento" de uma cobrança em aberto ao lado não entra: seria um fato novo sem novidade.
  return { acao: 'CONFERIR', evidencias: [...(sumiu ? [`${c.idExterno}:CREDITO_SUMIU`] : []), ...evidenciasDe(c, o).filter((e) => !e.endsWith(':SEM_PAGAMENTO'))] };
}

export function decidir(c: CobrancaObservada, o: Observacao, agora: Date): Decisao {
  if (c.estado === 'CRIANDO' && agora.getTime() - c.criadaEm.getTime() < CRIANDO_PARADO_MS) return { acao: 'ESPERAR' };
  const pagamentos = pagamentosDe(o);
  const evidencias = evidenciasDe(c, o);
  const inteira = completa(o);
  // Conferir sempre leva ao menos uma evidência (sem pagamento nenhum visto: a própria cobrança, sem pagamento).
  const conferir: Decisao = { acao: 'CONFERIR', evidencias: evidencias.length ? evidencias : [`${c.id}:SEM_PAGAMENTO`] };
  // Evidência anormal: uma basta, com ou sem as outras fontes.
  const ausenteNormal = c.estado === 'ATIVA';
  if (o.busca === 'LISTA_LONGA' || o.avisadosDemais || pagamentos.length > 1 || (o.principal === 'AUSENTE' && !ausenteNormal)
      || divergentes(o).length > 0 || principalContradito(c, o) || avisadosAusentes(o).length > 0
      || versoesDe(o).some((p) => comDevolucao(o, p.id) || p.devolucoesVistas === 'SIM' || !cabeNoNormal(c, p))) return conferir;
  // r20 P1 (G3): `refunds` da cobrança fora do formato em QUALQUER versão lida = na dúvida não confirma (inconclusivo; a
  // rotina conta como sem conclusão e o clique recusa). Lista não vazia já foi a CONFERIR acima, mesmo com /refunds zero.
  if (!inteira || versoesDe(o).some((p) => p.devolucoesVistas === 'ILEGIVEL')) return { acao: 'INCONCLUSIVO' };
  const p = pagamentos[0] as CobrancaProvedor | undefined;
  switch (c.estado) {
    case 'CRIANDO': case 'INCERTA':
      return p ? { acao: 'LIGAR', id: p.id } : { acao: 'INCONCLUSIVO' };
    case 'ATIVA': {
      // Excluída no provedor por outra pessoa (ou 404 sem nada na busca): aposenta do nosso lado.
      if (!p || p.excluida) return { acao: 'APOSENTAR' };
      if (p.status === 'RECEIVED') {
        // PRONTO só com o crédito visto pelas DUAS fontes (r9 nº 1 e r10 nº 1): a consulta do id gravado e a busca completa
        // pela referência. Busca vazia (ou sem esse id) contradiz a consulta: CONFERIR. A igualdade das versões já é exigida
        // acima (divergentes).
        const g = o.principal;
        const naBusca = Array.isArray(o.busca) && o.busca.some((b) => b.id === p.id);
        const dados = typeof g === 'object' && g !== null && g.id === p.id && naBusca ? dadosDoCredito(g, agora) : null;
        return dados ? { acao: 'PRONTO', pagamento: p, dados, evidencias } : conferir;
      }
      if (p.status === 'CONFIRMED') return { acao: 'INCONCLUSIVO' };
      return c.temQr ? { acao: 'NADA' } : { acao: 'BUSCAR_QR' };
    }
    default:
      return conferir;
  }
}
