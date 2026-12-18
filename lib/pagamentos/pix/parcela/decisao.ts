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
};

export type DadosCredito = { taxaCentavos: number; recebidoEm: string };

/**
 * NADA: encerrar = a aposentada (ou a ATIVA excluída no provedor) comprovadamente não é mais pagável. CONFERIR: encerrar idem,
 * para a aposentada creditada sair da fila de leitura. LIGAR: grava o id achado pela referência (CRIANDO, INCERTA ou aposentada
 * sem id). PRONTO: o crédito exato e os dados para a sugestão da linha.
 */
export type Decisao =
  | { acao: 'ESPERAR' }
  | { acao: 'LIGAR'; id: string }
  | { acao: 'BUSCAR_QR' }
  | { acao: 'INCONCLUSIVO' }
  | { acao: 'NADA'; encerrar: boolean }
  | { acao: 'PRONTO'; pagamento: CobrancaProvedor; dados: DadosCredito; evidencias: string[] }
  | { acao: 'CONFERIR'; evidencias: string[]; encerrar: boolean };

export const APOSENTADA: ReadonlySet<string> = new Set(['CANCELADA', 'EXPIRADA']);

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
  p.vencimento, p.pagoEm, p.excluida]);
/** Ids vistos diferentes por duas fontes (ou duas vezes na mesma): status, exclusão, forma, referência, valor ou datas. */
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

/** '<id>:<situação>': SEM_PAGAMENTO (pendente, vencida, 404) ou '<status>:<valor>' com os sufixos que houver. */
export function evidenciaDe(p: CobrancaProvedor, referencia: string, devolucao: number | 'FALHOU' | undefined) {
  if (emAberto(p.status)) return `${p.id}:SEM_PAGAMENTO`;
  return `${p.id}:${p.status}:${p.valorCentavos}${p.excluida ? ':EXCLUIDA' : ''}${typeof devolucao === 'number' && devolucao > 0 ? `:DEVOLUCAO_${devolucao}` : ''}`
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
 * Pagável visto POSITIVAMENTE por alguma fonte (vale com outra fonte sem resposta): algum nosso não excluído fora de
 * crédito (em qualquer versão), principal alheia viva, lista longa ou avisados além do teto (há cobranças que não vimos).
 */
export function pagavelVisto(c: CobrancaObservada, o: Observacao) {
  return o.busca === 'LISTA_LONGA' || Boolean(o.avisadosDemais)
    || versoesDe(o).some((p) => !p.excluida && (p.referencia === c.id ? !STATUS_CREDITO.has(p.status) : p.id === c.idExterno));
}

/** Estados em que o pagamento não muda mais no provedor (CONFIRMED vira RECEIVED; disputa e devolução parcial andam). */
const STATUS_FINAL: ReadonlySet<string> = new Set(['RECEIVED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED', 'REFUNDED']);
const fimRemoto = (p: CobrancaProvedor) => p.excluida || STATUS_FINAL.has(p.status);

/**
 * Evidência de encerramento no provedor (r11 nº 3): a cobrança tem id, o id gravado deu 404 ou está excluído/final, e toda
 * versão vista com a nossa referência está excluída ou final. Sem id nunca há evidência (o POST pode ter chegado).
 */
export function encerradaNoProvedor(c: CobrancaObservada, o: Observacao) {
  if (!c.idExterno) return false;
  const g = o.principal;
  const principalFechada = g === 'AUSENTE' || (typeof g === 'object' && g !== null && fimRemoto(g));
  return principalFechada && versoesDe(o).filter((p) => p.referencia === c.id).every(fimRemoto);
}

/** Ainda pode ser paga: visto pagável ou observação incompleta (resposta que falta nunca conta como "não pagável"). */
export function pagavel(c: CobrancaObservada, o: Observacao) {
  return !completa(o) || pagavelVisto(c, o);
}

/**
 * Tarifa e data efetiva só de dados conclusivos do provedor (nada de tarifa zero nem "agora" inventados). Data de hoje
 * = o instante da conciliação; dia anterior = meio-dia de Brasília.
 */
export function dadosDoCredito(p: CobrancaProvedor, agora: Date): DadosCredito | null {
  const hoje = hojeBrasilia(agora);
  if (p.liquidoCentavos == null || !Number.isSafeInteger(p.liquidoCentavos) || p.liquidoCentavos <= 0 || p.liquidoCentavos > p.valorCentavos) return null;
  if (!p.pagoEm || !/^\d{4}-\d{2}-\d{2}$/.test(p.pagoEm) || p.pagoEm > hoje) return null;
  const meioDia = new Date(`${p.pagoEm}T12:00:00-03:00`);
  if (Number.isNaN(meioDia.getTime()) || meioDia.toISOString().slice(0, 10) !== p.pagoEm) return null;
  return { taxaCentavos: p.valorCentavos - p.liquidoCentavos, recebidoEm: p.pagoEm === hoje ? agora.toISOString() : meioDia.toISOString() };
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
    case 'PAGA':
      return principal && !p.excluida && p.status === 'RECEIVED';
    // Aposentada: só sem crédito. Crédito numa cobrança aposentada sempre vai para a equipe conferir.
    case 'CANCELADA': case 'EXPIRADA':
      return (c.idExterno ? principal : exato) && emAberto(p.status);
    default:
      return false;
  }
}

export function decidir(c: CobrancaObservada, o: Observacao, agora: Date): Decisao {
  if (c.estado === 'CRIANDO' && agora.getTime() - c.criadaEm.getTime() < CRIANDO_PARADO_MS) return { acao: 'ESPERAR' };
  const pagamentos = pagamentosDe(o);
  const evidencias = evidenciasDe(c, o);
  const inteira = completa(o);
  const aposentada = APOSENTADA.has(c.estado);
  // Aposentada sai da fila só com EVIDÊNCIA de encerramento remoto (r11 nº 3): leitura completa sem nada pagável, o id
  // gravado 404 ou em estado final, e toda versão com a nossa referência excluída ou final. CONFIRMED (ainda vira
  // RECEIVED), disputa e devolução parcial seguem lidas; sem id (POST incerto) nunca encerra por busca vazia, a qualquer idade.
  const encerrar = aposentada && inteira && !pagavelVisto(c, o) && encerradaNoProvedor(c, o);
  // Conferir sempre leva ao menos uma evidência (sem pagamento nenhum visto: a própria cobrança, sem pagamento).
  const conferir: Decisao = { acao: 'CONFERIR', evidencias: evidencias.length ? evidencias : [`${c.id}:SEM_PAGAMENTO`], encerrar };
  // Evidência anormal: uma basta, com ou sem as outras fontes.
  const ausenteNormal = aposentada || c.estado === 'FALHOU' || c.estado === 'ATIVA';
  if (o.busca === 'LISTA_LONGA' || o.avisadosDemais || pagamentos.length > 1 || (o.principal === 'AUSENTE' && !ausenteNormal)
      || divergentes(o).length > 0 || principalContradito(c, o) || avisadosAusentes(o).length > 0
      || versoesDe(o).some((p) => comDevolucao(o, p.id) || !cabeNoNormal(c, p))) return conferir;
  if (!inteira) return { acao: 'INCONCLUSIVO' };
  const p = pagamentos[0] as CobrancaProvedor | undefined;
  switch (c.estado) {
    case 'CRIANDO': case 'INCERTA':
      return p ? { acao: 'LIGAR', id: p.id } : { acao: 'INCONCLUSIVO' };
    case 'ATIVA': {
      // Excluída no provedor por outra pessoa (ou 404 sem nada na busca): aposenta do nosso lado, já encerrada.
      if (!p || p.excluida) return { acao: 'NADA', encerrar: true };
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
      return c.temQr ? { acao: 'NADA', encerrar: false } : { acao: 'BUSCAR_QR' };
    }
    case 'PAGA':
      return p ? { acao: 'NADA', encerrar: false } : conferir;
    case 'CANCELADA': case 'EXPIRADA':
      if (p && !c.idExterno) return { acao: 'LIGAR', id: p.id };
      return { acao: 'NADA', encerrar };
    case 'FALHOU':
      return p ? conferir : { acao: 'NADA', encerrar: false };
    default:
      return conferir;
  }
}
