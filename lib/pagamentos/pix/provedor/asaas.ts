/**
 * Adaptador da API Asaas para a conta Pix DO BUFFET (Pix das parcelas, 166). Só emite e lê: nunca exclui nem altera
 * cobrança no provedor (C1, "confirmar com um clique"). Não compartilha credencial, rota
 * nem tabela com a assinatura do iA.Fest (lib/assinatura/asaas.ts); só reusa os padrões: fetch injetado, tempo-limite,
 * redirecionamento proibido, hosts fixos por ambiente, resposta validada e erro sem corpo nem credencial.
 *
 * Contrato PLANEJADO pela documentação pública do Asaas (não executado contra o sandbox nesta fatia):
 *   POST /v3/customers · GET /v3/customers?cpfCnpj= · POST /v3/payments (billingType PIX, externalReference)
 *   GET /v3/payments/{id} · GET /v3/payments/{id}/pixQrCode · GET /v3/payments?externalReference=
 *   GET /v3/payments/{id}/refunds · GET /v3/pix/addressKeys?status=ACTIVE · GET /v3/wallets (identificador da conta)
 * Listas paginadas por offset/limit até hasMore=false (lista pela metade nunca prova ausência).
 * Produção do Asaas só no deploy de production (KIDMAIS_DEPLOY_ENV=production) e com chave `$aact_prod_`; sandbox nunca nele.
 */
import { ambienteDoDeploy } from '../../../oportunidades/ambiente.ts';
import { brCodeValido } from '../brcode.ts';
import { ID_PROVEDOR, ProvedorPixError, UUID_PIX, type AmbientePix, type AmbienteProvedor, type CobrancaProvedor, type ProvedorPix } from './contrato.ts';

export const HOSTS_ASAAS = Object.freeze({
  SANDBOX: 'https://api-sandbox.asaas.com/v3',
  PRODUCAO: 'https://api.asaas.com/v3',
  // Provedor FALSO (só local): host reservado, nunca resolvido; o fetch é sempre o do simulador.
  LOCAL: 'https://asaas-simulado.invalid/v3',
} as const);
const PREFIXO: Record<AmbienteProvedor, string | null> = { SANDBOX: '$aact_hmlg_', PRODUCAO: '$aact_prod_', LOCAL: null };
const DATA = /^\d{4}-\d{2}-\d{2}$/;
export type FetchPix = (url: string, init: RequestInit) => Promise<Response>;

/** Ambiente que a chave declara pelo prefixo (FALSO não tem prefixo). */
export function ambienteDaChave(credencial: string): AmbienteProvedor | null {
  if (credencial.startsWith('$aact_prod_')) return 'PRODUCAO';
  if (credencial.startsWith('$aact_hmlg_')) return 'SANDBOX';
  return null;
}

/** O ambiente do provedor precisa casar com o deploy: produção só em production; sandbox nunca em production. */
export function ambientePermitido(ambiente: AmbienteProvedor, env: AmbientePix = process.env) {
  const deploy = ambienteDoDeploy({ NODE_ENV: env.NODE_ENV === 'production' ? 'production' : 'development', KIDMAIS_DEPLOY_ENV: env.KIDMAIS_DEPLOY_ENV?.trim() });
  if (ambiente === 'PRODUCAO') return deploy === 'production';
  if (ambiente === 'SANDBOX') return deploy !== 'production';
  return false;
}

export function tempoLimitePix(env: AmbientePix = process.env) {
  const n = Number(env.PIX_PROVEDOR_TIMEOUT_MS);
  return Number.isSafeInteger(n) && n >= 200 && n <= 15_000 ? n : 8_000;
}

/** Teto do corpo de resposta do provedor (a maior resposta esperada é uma lista paginada curta). */
export const LIMITE_RESPOSTA_PIX = 512 * 1024;

/** Promessa que rejeita (INCERTO) quando o prazo da chamada estoura: vale mesmo para um fetch que ignore o sinal. */
function quandoAbortar(sinal: AbortSignal) {
  const p = new Promise<never>((_, rejeitar) => {
    if (sinal.aborted) rejeitar(new ProvedorPixError('INCERTO'));
    sinal.addEventListener('abort', () => rejeitar(new ProvedorPixError('INCERTO')), { once: true });
  });
  p.catch(() => undefined);
  return p;
}

/**
 * r23 P1 (G3): Content-Type aceito = o valor INTEIRO é UM tipo de mídia application/json (RFC 9110 §8.3.1) seguido de zero
 * ou mais parâmetros `; nome=valor`, com nome token e valor token ou entre aspas (quoted-string, só ASCII visível, espaço e
 * tab, com escape \x). Nada mais: vírgula fora de aspas (o Headers junta cabeçalhos repetidos com ", "), parâmetro sem
 * valor, `;` sobrando, outro tipo depois ou caractere fora da gramática = INCERTO. O Headers já tira espaço das pontas.
 */
const CONTENT_TYPE_JSON = /^application\/json(?:[ \t]*;[ \t]*[!#$%&'*+.^_`|~0-9A-Za-z-]+=(?:[!#$%&'*+.^_`|~0-9A-Za-z-]+|"(?:[\t \x21\x23-\x5B\x5D-\x7E]|\\[\t \x21-\x7E])*"))*$/i;

/**
 * Lê o corpo inteiro dentro do MESMO prazo da chamada e com teto de tamanho: um provedor que manda os cabeçalhos e
 * trava o corpo (ou manda corpo sem fim) não segura a conciliação.
 */
async function lerCorpo(resposta: Response, abortado: Promise<never>): Promise<string> {
  // r23: Content-Length, se presente, é um único número decimal (dois cabeçalhos combinados "10, 10" ou lixo = INCERTO).
  // O teto real continua sendo a contagem do que chega abaixo; este é só o corte antecipado.
  const cabecalho = resposta.headers.get('content-length');
  if (cabecalho !== null && !/^\d{1,15}$/.test(cabecalho)) throw new ProvedorPixError('INCERTO');
  const declarado = cabecalho === null ? Number.NaN : Number(cabecalho);
  if (Number.isFinite(declarado) && declarado > LIMITE_RESPOSTA_PIX) throw new ProvedorPixError('INCERTO');
  if (!resposta.body) return '';
  const leitor = resposta.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await Promise.race([leitor.read(), abortado]);
      if (done) break;
      total += value.byteLength;
      if (total > LIMITE_RESPOSTA_PIX) throw new ProvedorPixError('INCERTO');
      partes.push(value);
    }
  } catch (e) {
    void leitor.cancel().catch(() => undefined);
    throw e instanceof ProvedorPixError ? e : new ProvedorPixError('INCERTO');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(partes));
  } catch {
    throw new ProvedorPixError('INCERTO');
  }
}

/**
 * Número do corpo do provedor como VEIO, em texto (r14 P1, G3). O JSON.parse arredonda o literal antes de qualquer
 * validação (100.000000000000001 vira 100), então o corpo é lido por lerJsonPix, que nunca converte número: cada
 * número chega aqui como o literal original e só centavos()/inteiroDoProvedor() o convertem, por aritmética inteira.
 */
export class LiteralNumerico {
  readonly texto: string;
  constructor(texto: string) { this.texto = texto; Object.freeze(this); }
}

/**
 * Leitor JSON estrito do corpo do provedor (RFC 8259, sem dependência): números ficam como LiteralNumerico; chave repetida
 * no mesmo objeto (o JSON.parse ficaria com a última, em silêncio) e qualquer desvio da gramática = INCERTO. Vale para a
 * resposta inteira, em todas as rotas: uma resposta ambígua nunca chega à comparação do clique nem à sugestão.
 */
export function lerJsonPix(fonte: string): unknown {
  const falha = (): never => { throw new ProvedorPixError('INCERTO'); };
  const NUMERO = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const TEXTO = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
  let i = 0;
  const espaco = () => { while (i < fonte.length && (fonte[i] === ' ' || fonte[i] === '\t' || fonte[i] === '\n' || fonte[i] === '\r')) i += 1; };
  const casar = (re: RegExp) => { re.lastIndex = i; const m = re.exec(fonte); if (!m) falha(); i = re.lastIndex; return m![0]; };
  const palavra = (p: string, v: unknown) => { if (!fonte.startsWith(p, i)) falha(); i += p.length; return v; };
  const valor = (profundidade: number): unknown => {
    if (profundidade > 32) falha();
    espaco();
    const c = fonte[i];
    if (c === '{') {
      i += 1;
      const o: Record<string, unknown> = {};
      espaco();
      if (fonte[i] === '}') { i += 1; return o; }
      for (;;) {
        espaco();
        if (fonte[i] !== '"') falha();
        const chave = JSON.parse(casar(TEXTO)) as string;
        if (Object.hasOwn(o, chave)) falha();
        espaco();
        if (fonte[i] !== ':') falha();
        i += 1;
        // defineProperty: "__proto__" vira propriedade própria (como no JSON.parse), nunca troca o protótipo.
        Object.defineProperty(o, chave, { value: valor(profundidade + 1), enumerable: true, writable: true, configurable: true });
        espaco();
        if (fonte[i] === ',') { i += 1; continue; }
        if (fonte[i] === '}') { i += 1; return o; }
        falha();
      }
    }
    if (c === '[') {
      i += 1;
      const a: unknown[] = [];
      espaco();
      if (fonte[i] === ']') { i += 1; return a; }
      for (;;) {
        a.push(valor(profundidade + 1));
        espaco();
        if (fonte[i] === ',') { i += 1; continue; }
        if (fonte[i] === ']') { i += 1; return a; }
        falha();
      }
    }
    if (c === '"') return JSON.parse(casar(TEXTO)) as string;
    if (c === 't') return palavra('true', true);
    if (c === 'f') return palavra('false', false);
    if (c === 'n') return palavra('null', null);
    return new LiteralNumerico(casar(NUMERO));
  };
  const r = valor(0);
  espaco();
  if (i !== fonte.length) falha();
  return r;
}

/**
 * Valor em reais do provedor -> centavos, pelo LITERAL (r14 P1, G3), sem passar por Number. Aceito só decimal sem sinal,
 * sem expoente, sem zero à esquerda, até 9 dígitos inteiros (teto de 999.999.999 reais) e no máximo 2 casas: "100",
 * "100.0", "100.00" e "98.5" valem (o mesmo número decimal escrito de outro jeito: nenhuma informação se perde).
 * "100.001", "100.000000000000001", "1e2", "-0", número em texto ("100.00" entre aspas) ou Number solto = INCERTO.
 */
const REAIS = /^(0|[1-9]\d{0,8})(?:\.(\d{1,2}))?$/;
function centavos(valor: unknown): number {
  const m = valor instanceof LiteralNumerico ? REAIS.exec(valor.texto) : null;
  if (!m) throw new ProvedorPixError('INCERTO');
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

/** Inteiro do provedor (totalCount), pelo literal (r14 vizinho c): "2.0", "2e0", "-1" ou acima de 2^53 = INCERTO. */
function inteiroDoProvedor(valor: unknown): number {
  const m = valor instanceof LiteralNumerico ? /^(0|[1-9]\d{0,15})$/.exec(valor.texto) : null;
  const n = m ? Number(m[1]) : NaN;
  if (!Number.isSafeInteger(n)) throw new ProvedorPixError('INCERTO');
  return n;
}

/** Dia que existe no calendário (r14 P2 e vizinho a): 2026-02-30 nunca vira 2 de março. */
function diaExiste(ano: number, mes: number, dia: number) {
  const bissexto = (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;
  const dias = [31, bissexto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return ano >= 1 && mes >= 1 && mes <= 12 && dia >= 1 && dia <= dias[mes - 1];
}
/** Data AAAA-MM-DD do provedor como texto estrito validado contra o calendário; nunca passa por Date. */
function dataDoProvedor(valor: unknown): string {
  const t = texto(valor, DATA);
  if (!diaExiste(Number(t.slice(0, 4)), Number(t.slice(5, 7)), Number(t.slice(8, 10)))) throw new ProvedorPixError('INCERTO');
  return t;
}

const VALIDADE_QR = /^((\d{4})-(\d{2})-(\d{2}))[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?$/;
/**
 * Validade do QR (r13 P2): o fuso nunca depende do comprimento do texto. Fuso explícito (Z ou ±hh:mm) vale como veio; sem
 * fuso, todo horário local aceito (com ou sem segundos e milissegundos) é de Brasília (-03:00). Fora do formato = INCERTO.
 * r14 P2: dia contra mês e ano, hora 00-23, minuto e segundo 00-59 e fuso até ±23:59, ANTES de aplicar o fuso; o Date
 * nunca normaliza (30/02 15:00 nunca vira 02/03).
 */
export function validadeDoQr(valor: unknown): Date {
  const m = typeof valor === 'string' ? VALIDADE_QR.exec(valor) : null;
  if (!m) throw new ProvedorPixError('INCERTO');
  const [, dia, ano, mes, d, hora, minuto, segundo, fracao, fuso] = m;
  const fusoOk = fuso === undefined || fuso === 'Z' || (Number(fuso.slice(1, 3)) <= 23 && Number(fuso.slice(-2)) <= 59);
  if (!diaExiste(Number(ano), Number(mes), Number(d)) || Number(hora) > 23 || Number(minuto) > 59 || Number(segundo ?? '0') > 59 || !fusoOk)
    throw new ProvedorPixError('INCERTO');
  const zona = fuso === undefined ? '-03:00' : fuso === 'Z' ? 'Z' : `${fuso.slice(0, 3)}:${fuso.slice(-2)}`;
  const iso = `${dia}T${hora}:${minuto}:${segundo ?? '00'}.${(fracao ?? '').padEnd(3, '0').slice(0, 3)}${zona}`;
  const expira = new Date(iso);
  if (Number.isNaN(expira.getTime())) throw new ProvedorPixError('INCERTO');
  return expira;
}

function texto(valor: unknown, re?: RegExp): string {
  if (typeof valor !== 'string' || (re && !re.test(valor))) throw new ProvedorPixError('INCERTO');
  return valor;
}

/**
 * Referência externa como texto OPACO: a conta do buffet tem cobranças alheias com qualquer texto ("Pedido 42"). Nunca
 * derruba a leitura; ilegível (não texto, longa, com controle) vira um marcador que nunca é um UUID, logo nunca é nossa.
 * A regra do UUID fica para quem decide se a cobrança é do iA.Fest.
 */
export const REFERENCIA_ILEGIVEL = '#ilegivel';
function referenciaOpaca(valor: unknown): string | null {
  if (valor == null) return null;
  return typeof valor === 'string' && valor.length <= 1000 && !/[\u0000-\u001f\u007f-\u009f]/.test(valor) ? valor : REFERENCIA_ILEGIVEL;
}

/**
 * Cobrança do provedor. Id sempre validado. Com referência que pode ser nossa (UUID), todo campo é estrito, `deleted`
 * inclusive (ausente ou fora do tipo = INCERTO: nunca um padrão favorável, nunca decide crédito com dado duvidoso). Cobrança alheia (sem referência ou referência que não é UUID) só
 * precisa do id e da referência para ser descartada: campo fora do formato não a torna INCERTA (vira neutro, nunca usado
 * para baixa).
 */
export function lerCobranca(bruto: unknown): CobrancaProvedor {
  if (!bruto || typeof bruto !== 'object') throw new ProvedorPixError('INCERTO');
  const p = bruto as Record<string, unknown>;
  const id = texto(p.id, ID_PROVEDOR);
  const referencia = referenciaOpaca(p.externalReference);
  const alheia = referencia === null || !UUID_PIX.test(referencia);
  const campo = <T>(ler: () => T, neutro: T): T => {
    try { return ler(); } catch (e) { if (alheia) return neutro; throw e; }
  };
  const data = (v: unknown) => (v == null ? null : dataDoProvedor(v));
  // r20 P1 (G3): a devolução que a própria cobrança mostra nunca é descartada. Só a PRESENÇA conta (o conteúdo dos itens
  // não é validado: qualquer item = devolução vista, evidência que só segura). Ausente, null ou [] = nada visto; qualquer
  // outro tipo = ILEGIVEL (impede PRONTO, como inconclusivo). Nunca lança: a leitura da cobrança segue a mesma de antes.
  const devolucoes = p.refunds == null || (Array.isArray(p.refunds) && p.refunds.length === 0) ? null
    : Array.isArray(p.refunds) ? 'SIM' as const : 'ILEGIVEL' as const;
  // r21 P1 (G3): o discriminador `object`, quando PRESENTE (inclusive null), tem de ser exatamente o texto "payment"; outro
  // valor ou tipo = a resposta descreve outro recurso. Na nossa (referência UUID) = INCERTO, como todo campo estrito: o GET
  // pelo id e cada avisado falham, e a busca pela referência fica INCERTA; a decisão nunca chega a PRONTO. Alheia: neutro
  // (já é descartada pela referência). AUSENTE continua aceito (testes antigos e respostas sem o campo).
  campo(() => { if (p.object !== undefined && p.object !== 'payment') throw new ProvedorPixError('INCERTO'); }, undefined);
  // r21 P1 (G3): os outros identificadores do recurso (customer e invoiceNumber) vão para a comparação entre fontes.
  // r23 (releitura do PRONTO): presente e fora do formato, na nossa, = INCERTO (antes virava um marcador igual nas duas
  // fontes, e dois valores ilegíveis "concordavam"). Alheia: neutro (null). Ausente ou null = campo omitido, aceito.
  const cliente = campo(() => identificadorDoRecurso(p.customer), null);
  const fatura = campo(() => identificadorDoRecurso(p.invoiceNumber), null);
  return {
    id,
    status: campo(() => texto(p.status, /^[A-Z_]{1,60}$/), 'ILEGIVEL'),
    billingType: campo(() => texto(p.billingType, /^[A-Z_]{1,30}$/), 'ILEGIVEL'),
    valorCentavos: campo(() => centavos(p.value), 0),
    liquidoCentavos: campo(() => (p.netValue == null ? null : centavos(p.netValue)), null),
    referencia,
    vencimento: campo(() => dataDoProvedor(p.dueDate), '1970-01-01'),
    pagoEm: campo(() => data(p.clientPaymentDate) ?? data(p.paymentDate), null),
    // Crus, para a comparação entre fontes (r13 vizinho a): pagoEm igual com paymentDate diferente nunca passa por concordância.
    pagoClienteEm: campo(() => data(p.clientPaymentDate), null),
    pagoProvedorEm: campo(() => data(p.paymentDate), null),
    // Só o booleano do contrato; "true", 1 ou ausente na nossa = INCERTO. Alheia: neutro "não excluída" (segue pagável).
    excluida: campo(() => { if (typeof p.deleted !== 'boolean') throw new ProvedorPixError('INCERTO'); return p.deleted; }, false),
    ...(devolucoes ? { devolucoesVistas: devolucoes } : {}),
    ...(devolucoes === 'SIM' ? { devolvidoNaCobranca: resumoDosItens(p.refunds as unknown[]) } : {}),
    ...(cliente !== null ? { cliente } : {}),
    ...(fatura !== null ? { fatura } : {}),
  };
}

/** r21 P1: identificador do recurso como texto opaco para comparar fontes; ausente/null = null; fora do formato = INCERTO (r23). */
function identificadorDoRecurso(valor: unknown): string | null {
  if (valor == null) return null;
  return texto(valor, /^[A-Za-z0-9_.:-]{1,100}$/);
}

function lista(bruto: unknown): unknown[] {
  const d = (bruto as { data?: unknown } | null)?.data;
  if (!Array.isArray(d)) throw new ProvedorPixError('INCERTO');
  return d;
}

/**
 * r19 (P1 G3 e P2): RÉGUA ÚNICA de página, usada por toda leitura paginada do adaptador (listaInteira e devoluções).
 * Uma régua por leitura; cada página só é prova quando:
 * - data é lista e hasMore é booleano;
 * - offset, se presente, é inteiro (pelo literal) IGUAL ao pedido; limit, se presente, inteiro IGUAL ao pedido;
 * - a página não passa do limit pedido;
 * - totalCount, se presente, é inteiro não negativo, o mesmo em todas as páginas, e o acumulado nunca passa dele;
 * - hasMore=false só encerra se o acumulado bate com o último totalCount conhecido (de QUALQUER página, inclusive quando a
 *   página final o omite); hasMore=true com página vazia, ou com total já alcançado, é inconclusivo.
 * Qualquer divergência = INCERTO.
 * Ausentes em todas as páginas (decisão r20): offset e limit ausentes não provam nem desmentem; sem eles vale o hasMore e o
 * totalCount (é o formato que testes antigos montam; o Asaas e o simulador sempre os devolvem). totalCount ausente em todas
 * as páginas é aceito, salvo com `exigeTotal` (busca pela referência, G3), onde ausente numa página = INCERTO.
 */
export function criarReguaDePaginas(opcoes: { exigeTotal?: boolean } = {}) {
  let acumulado = 0;
  let total: number | undefined;
  return {
    /** Offset a pedir na próxima página: o que já foi lido. */
    get offset() { return acumulado; },
    /** Confere a página pedida com (offset, limit); devolve os itens e se a lista acabou. */
    pagina(bruto: unknown, offsetPedido: number, limitPedido: number): { itens: unknown[]; fim: boolean } {
      const d = lista(bruto);
      const r = bruto as { object?: unknown; hasMore?: unknown; offset?: unknown; limit?: unknown; totalCount?: unknown };
      // r22 P1 (r23, G3): o discriminador do ENVELOPE, quando presente (inclusive null), tem de ser exatamente "list"; outro
      // valor ou tipo descreve outro recurso e a página não prova fim, nem zero, nem ausência = INCERTO. Ausente continua
      // aceito (testes antigos montam a página sem ele; o Asaas e o simulador sempre o mandam). A evidência positiva já
      // entregue antes da régua (aoLer da busca, contagem positiva das devoluções) continua segurando.
      if (r.object !== undefined && r.object !== 'list') throw new ProvedorPixError('INCERTO');
      if (typeof r.hasMore !== 'boolean') throw new ProvedorPixError('INCERTO');
      if (offsetPedido !== acumulado) throw new ProvedorPixError('INCERTO');
      if (r.offset !== undefined && inteiroDoProvedor(r.offset) !== offsetPedido) throw new ProvedorPixError('INCERTO');
      if (r.limit !== undefined && inteiroDoProvedor(r.limit) !== limitPedido) throw new ProvedorPixError('INCERTO');
      if (d.length > limitPedido) throw new ProvedorPixError('INCERTO');
      if (r.totalCount === undefined) {
        if (opcoes.exigeTotal) throw new ProvedorPixError('INCERTO');
      } else {
        const t = inteiroDoProvedor(r.totalCount);
        if (total !== undefined && t !== total) throw new ProvedorPixError('INCERTO');
        total = t;
      }
      acumulado += d.length;
      if (total !== undefined && acumulado > total) throw new ProvedorPixError('INCERTO');
      if (!r.hasMore) {
        if (total !== undefined && acumulado !== total) throw new ProvedorPixError('INCERTO');
        return { itens: d, fim: true };
      }
      if (d.length === 0 || (total !== undefined && total <= acumulado)) throw new ProvedorPixError('INCERTO');
      return { itens: d, fim: false };
    },
  };
}

/**
 * Devoluções de uma cobrança SEM devolução: o Asaas devolve a página com `data: null` em vez de lista vazia (formato
 * visto no sandbox em 19/12/2026: {"object":"list","hasMore":false,"totalCount":0,"limit":100,"offset":0,"data":null}).
 * Vale SÓ aqui, nunca em `lista()` (as outras listas vieram com data lista, inclusive vazia). data null só prova ZERO
 * quando a própria resposta prova o zero por todos os outros campos: object presente e exatamente "list", hasMore ===
 * false, totalCount presente e exatamente 0, offset e limit presentes e iguais aos pedidos. Qualquer outra combinação
 * (campo ausente, de outro tipo ou valor) = INCERTO; o clique nunca chega a PRONTO por ela.
 */
export function devolucoesComDataNula(bruto: unknown, limitPedido: number): 0 {
  const r = bruto as { object?: unknown; hasMore?: unknown; offset?: unknown; limit?: unknown; totalCount?: unknown; data?: unknown } | null;
  if (r === null || typeof r !== 'object' || r.data !== null) throw new ProvedorPixError('INCERTO');
  const inteiro = (v: unknown): number | null => {
    if (v === undefined) return null;
    try { return inteiroDoProvedor(v); } catch { return null; }
  };
  if (r.object !== 'list') throw new ProvedorPixError('INCERTO');
  if (r.hasMore !== false) throw new ProvedorPixError('INCERTO');
  if (inteiro(r.totalCount) !== 0) throw new ProvedorPixError('INCERTO');
  if (inteiro(r.offset) !== 0) throw new ProvedorPixError('INCERTO');
  if (inteiro(r.limit) !== limitPedido) throw new ProvedorPixError('INCERTO');
  return 0;
}

/**
 * Mais de uma devolução só soma quando dá para provar que são diferentes (repetida, contaria o mesmo dinheiro duas vezes): todas com id,
 * ou todas com endToEndIdentifier, e nenhum dos dois repetido. A documentação do Asaas não traz id na devolução.
 */
function devolucoesDistintas(itens: readonly unknown[]) {
  if (itens.length === 1) return true;
  const campos = (['id', 'endToEndIdentifier'] as const).map((campo) => itens.map((i) => (i as Record<string, unknown> | null)?.[campo]).filter((v) => typeof v === 'string' && ID_PROVEDOR.test(v)));
  return campos.every((v) => new Set(v).size === v.length) && campos.some((v) => v.length === itens.length);
}

/**
 * Quanto foi devolvido, para o aviso "Precisa conferir" (só texto: nenhuma decisão usa): toda devolução concluída (DONE), com valor positivo
 * legível e distinta das outras. Qualquer dúvida = null: o aviso segue sem número.
 */
function somaDosItens(itens: readonly unknown[]): number | null {
  if (itens.length === 0 || !devolucoesDistintas(itens)) return null;
  let soma = 0;
  for (const item of itens) {
    const d = item as { status?: unknown; value?: unknown } | null;
    let valor = 0;
    try { valor = d?.status === 'DONE' ? centavos(d.value) : 0; } catch { /* ilegível: sem número */ }
    if (valor <= 0) return null;
    soma += valor;
  }
  return Number.isSafeInteger(soma) ? soma : null;
}

/** '<quantas>:<centavos>' que a própria cobrança mostra (campo refunds dela), ou null na dúvida. */
const resumoDosItens = (itens: readonly unknown[]) => { const soma = somaDosItens(itens); return soma === null ? null : `${itens.length}:${soma}`; };

/** A soma da lista /refunds, só com a página provada pela régua única e inteira (hasMore=false). */
export function somaDevolvida(bruto: unknown): number | null {
  try {
    const { itens, fim } = criarReguaDePaginas().pagina(bruto, 0, PAGINA_PIX);
    return fim ? somaDosItens(itens) : null;
  } catch { return null; }
}

/**
 * r18 P2: CPF ou CNPJ só é LEGÍVEL quando o texto INTEIRO casa um destes formatos; nada é removido antes de conferir
 * (máscara, espaço, pontuação parcial ou mista = não legível).
 */
const DOCUMENTO_LEGIVEL = /^(?:\d{11}|\d{14}|\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})$/;

/**
 * Classe de um cliente devolvido pelo provedor (item da lista, GET individual ou POST de criação), frente ao documento
 * do contratante (`doc`, só dígitos, 11 ou 14):
 * - MALFORMADO: não é objeto, id fora de ID_PROVEDOR, ou `deleted` presente e não booleano;
 * - APAGADO: bem formado com deleted === true;
 * - CERTO / OUTRO: bem formado, vivo, documento legível igual / diferente;
 * - SEM_DOCUMENTO: bem formado, vivo, cpfCnpj ausente, nulo, de outro tipo ou texto não legível.
 * r19 P2: o MALFORMADO por `deleted` de outro tipo guarda o id legível (`id`), para a memória da tentativa confrontar o
 * mesmo id visto noutra parte; sem id legível, `id` é null.
 */
export type ClasseClientePix = 'MALFORMADO' | 'APAGADO' | 'CERTO' | 'OUTRO' | 'SEM_DOCUMENTO';
export function classificarClientePix(item: unknown, doc: string): { classe: 'MALFORMADO'; id: string | null } | { classe: Exclude<ClasseClientePix, 'MALFORMADO'>; id: string } {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return { classe: 'MALFORMADO', id: null };
  const c = item as Record<string, unknown>;
  if (typeof c.id !== 'string' || !ID_PROVEDOR.test(c.id)) return { classe: 'MALFORMADO', id: null };
  if (c.deleted !== undefined && typeof c.deleted !== 'boolean') return { classe: 'MALFORMADO', id: c.id };
  if (c.deleted === true) return { classe: 'APAGADO', id: c.id };
  const bruto = c.cpfCnpj;
  if (typeof bruto !== 'string' || !DOCUMENTO_LEGIVEL.test(bruto)) return { classe: 'SEM_DOCUMENTO', id: c.id };
  return { classe: bruto.replace(/\D/g, '') === doc ? 'CERTO' : 'OUTRO', id: c.id };
}

/** Tamanho de página pedido ao provedor (o máximo do Asaas) e teto de páginas por lista. */
export const PAGINA_PIX = 100;
export const PAGINAS_MAX_PIX = 20;
/** r16 P2: no máximo tantos clientes sem documento na busca são confirmados um a um; acima disso = INCERTO. */
export const CONFERENCIAS_CLIENTE_MAX = 5;
/**
 * Teto da busca pela referência: uma referência tem 1 cobrança (2 ou 3 com duplicação), nunca centenas. Duas páginas
 * cabem com folga no prazo do item (2 x 15 s no pior tempo esgotado, contra 60 s); passou disso = LISTA_LONGA.
 */
export const PAGINAS_MAX_REFERENCIA = 2;

export function criarProvedorAsaas(opcoes: { ambiente: AmbienteProvedor; credencial: string; fetch: FetchPix; env?: AmbientePix }): ProvedorPix {
  const env = opcoes.env ?? process.env;
  const base = HOSTS_ASAAS[opcoes.ambiente];
  const prefixo = PREFIXO[opcoes.ambiente];
  const pronto = () => {
    if (opcoes.ambiente === 'LOCAL') return;
    if (!ambientePermitido(opcoes.ambiente, env)) throw new ProvedorPixError('NAO_ENVIADO');
    if (!prefixo || !opcoes.credencial.startsWith(prefixo) || opcoes.credencial.length > 300 || /\s/.test(opcoes.credencial)) throw new ProvedorPixError('NAO_ENVIADO');
  };

  async function chamar(metodo: 'GET' | 'POST', caminho: string, corpo?: unknown): Promise<unknown> {
    pronto();
    const controle = new AbortController();
    const abortado = quandoAbortar(controle.signal);
    // O prazo vale até o FIM da leitura do corpo (não só até os cabeçalhos); limpo só no finally de fora.
    const timer = setTimeout(() => controle.abort(), tempoLimitePix(env));
    try {
      let resposta: Response;
      try {
        resposta = await Promise.race([opcoes.fetch(`${base}${caminho}`, {
          method: metodo,
          headers: { access_token: opcoes.credencial, 'content-type': 'application/json', 'user-agent': 'kidmais-manager' },
          body: corpo === undefined ? undefined : JSON.stringify(corpo),
          redirect: 'error',
          cache: 'no-store',
          signal: controle.signal,
        }), abortado]);
      } catch {
        throw new ProvedorPixError('INCERTO');
      }
      if (!resposta.ok) {
        void resposta.body?.cancel().catch(() => undefined);
        if (resposta.status === 404) throw new ProvedorPixError('NAO_ENCONTRADA');
        if (resposta.status >= 400 && resposta.status < 500 && resposta.status !== 408 && resposta.status !== 429) throw new ProvedorPixError('RECUSADO');
        throw new ProvedorPixError('INCERTO');
      }
      // r22 P1 (r23, G3) — ENVELOPE ESTRITO DO TRANSPORTE, o ponto único por onde passa TODA chamada ao provedor. Sucesso é
      // só a resposta exata esperada; o resto nunca é prova:
      // - status exatamente 200, em GET e em POST. O Asaas documenta 200 na criação (POST /customers e POST /payments) e o
      //   simulador devolve 200; nenhum código depende de 201. Qualquer outro 2xx (201, 202, 203, 204, 206...) não é prova;
      // - sem Content-Range (resposta parcial de um recurso nunca é o recurso inteiro);
      // - redirecionamento seguido (`redirected`) não é a resposta pedida (o fetch já usa redirect: 'error');
      // - Content-Type: o valor INTEIRO é um único tipo de mídia application/json com zero ou mais parâmetros válidos
      //   (r23 P1, CONTENT_TYPE_JSON); dois cabeçalhos combinados pelo Headers ("a, b"), vírgula fora de aspas ou
      //   parâmetro malformado = INCERTO;
      // - corpo inteiro (lerCorpo, mesmo prazo e mesmo teto) em JSON estrito (lerJsonPix) e OBJETO (nem lista, nem null, nem
      //   texto ou número soltos).
      // Classe: sempre INCERTO. Num GET = inconclusivo. Num POST = "enviado sem resposta conclusiva" (a mesma classe do 5xx
      // e do tempo esgotado): o POST pode ter criado algo, nunca vira NAO_ENVIADO.
      const tipo = resposta.headers.get('content-type');
      if (resposta.status !== 200 || resposta.redirected || resposta.headers.has('content-range')
        || tipo === null || !CONTENT_TYPE_JSON.test(tipo)) {
        void resposta.body?.cancel().catch(() => undefined);
        throw new ProvedorPixError('INCERTO');
      }
      // Nunca JSON.parse (r14 P1): números ficam como o literal e chave repetida é INCERTO (lerJsonPix).
      const corpoLido = lerJsonPix(await lerCorpo(resposta, abortado));
      if (corpoLido === null || typeof corpoLido !== 'object' || Array.isArray(corpoLido) || corpoLido instanceof LiteralNumerico)
        throw new ProvedorPixError('INCERTO');
      return corpoLido;
    } finally {
      clearTimeout(timer);
      controle.abort();
    }
  }
  const id = (valor: string) => {
    if (!ID_PROVEDOR.test(valor)) throw new ProvedorPixError('NAO_ENVIADO');
    return encodeURIComponent(valor);
  };
  /**
   * Lista inteira, página por página (offset/limit), até o provedor dizer que acabou (hasMore=false). Sem hasMore
   * booleano, página maior que a pedida, página vazia dizendo que há mais ou o teto de páginas = INCERTO: quem decide
   * ausência (busca pela referência) nunca conclui com a lista pela metade. `achou` para cedo quando um item
   * já responde (chave ativa, cliente existente, carteira).
   * Total (r10 nº 3): totalCount presente tem de ser inteiro, o mesmo em todas as páginas, nunca menor que o já lido, maior
   * que o lido enquanto hasMore=true e IGUAL ao lido no fim; fora disso = INCERTO (data=[A], hasMore=false, totalCount=2 não
   * é lista inteira). Com exigeTotal (busca pela referência), totalCount ausente também é INCERTO.
   */
  async function listaInteira(caminho: string, achou?: (item: unknown) => boolean, paginas = PAGINAS_MAX_PIX, teto: 'INCERTO' | 'LISTA_LONGA' = 'INCERTO',
    aoLer?: (pagina: unknown[]) => void, exigeTotal = false): Promise<unknown[]> {
    const itens: unknown[] = [];
    const regua = criarReguaDePaginas({ exigeTotal });
    const sep = caminho.includes('?') ? '&' : '?';
    // O offset anda pelo que veio (o provedor pode devolver menos que o pedido).
    for (let pagina = 0; pagina < paginas; pagina += 1) {
      const offset = regua.offset;
      const r = await chamar('GET', `${caminho}${sep}offset=${offset}&limit=${PAGINA_PIX}`);
      // Evidência (busca pela referência): os itens de uma página que cabe no limit são entregues antes da régua, para que
      // uma página divergente nunca apague cobrança já vista (evidência positiva só segura; nunca prova ausência).
      const bruto = lista(r);
      if (bruto.length <= PAGINA_PIX) aoLer?.(bruto);
      const { itens: d, fim } = regua.pagina(r, offset, PAGINA_PIX);
      itens.push(...d);
      // Parada antecipada só depois de a página passar pela régua.
      if (achou && d.some(achou)) return itens;
      if (fim) return itens;
    }
    throw new ProvedorPixError(teto);
  }

  return {
    async conta() {
      const carteiras = await listaInteira('/wallets', () => true);
      return texto((carteiras[0] as { id?: unknown } | undefined)?.id, /^[A-Za-z0-9_-]{1,64}$/);
    },
    async temChavePixAtiva() {
      const ativa = (k: unknown) => (k as { status?: unknown } | null)?.status === 'ACTIVE';
      return (await listaInteira('/pix/addressKeys?status=ACTIVE', ativa)).some(ativa);
    },
    async garantirCliente({ nome, cpfCnpj, antesDeCriar }) {
      const doc = cpfCnpj.replace(/\D/g, '');
      if (!/^(\d{11}|\d{14})$/.test(doc) || !nome.trim()) throw new ProvedorPixError('NAO_ENVIADO');
      // r18 P2: um único classificador (classificarClientePix) para item da lista, GET individual e POST de criação.
      // - Há CERTO vivo e bem formado na lista: reutiliza o primeiro (reutilizar não cria nada; um vizinho malformado não
      //   desmente o id e o documento que o próprio item prova).
      // - Senão: qualquer MALFORMADO = INCERTO; cada SEM_DOCUMENTO vai ao GET individual (teto CONFERENCIAS_CLIENTE_MAX), que
      //   tem de devolver item bem formado com o MESMO id: CERTO reutiliza; OUTRO ou APAGADO = provado que não serve; o resto
      //   (SEM_DOCUMENTO, malformado, outro id, erro, 404) = INCERTO.
      // - POST só quando todo item da lista está provado OUTRO ou APAGADO (com id válido) ou a lista terminou vazia com fim
      //   claro. A resposta do POST: CERTO vale; SEM_DOCUMENTO só com GET que dê CERTO; o resto = INCERTO, nunca 2º POST.
      // A parada antecipada da lista só acontece numa página com CERTO (já passada pela régua), que já decide.
      // r19 P2 — MEMÓRIA DA TENTATIVA: cada observação de um id legível (lista, GET individual, POST; inclusive o malformado
      // por `deleted` de outro tipo) entra em `vistos`. Um id só é reutilizado ou aceito se TODAS as observações dele forem
      // CERTO, ou SEM_DOCUMENTO com um GET individual que deu CERTO. Documento diferente, apagado ou malformado para o mesmo
      // id = INCERTO. Malformado de OUTRO id ao lado de um CERTO não impede reutilizar (decisão r19).
      const classe = (item: unknown) => classificarClientePix(item, doc);
      const vistos = new Map<string, string[]>();
      const observar = (origem: 'LISTA' | 'GET' | 'POST', k: ReturnType<typeof classe>) => {
        if (k.id !== null) vistos.set(k.id, [...(vistos.get(k.id) ?? []), `${origem}:${k.classe}`]);
        return k;
      };
      const aceitavel = (cid: string) => {
        const obs = vistos.get(cid) ?? [];
        const classes = obs.map((o) => o.slice(o.indexOf(':') + 1));
        return classes.includes('CERTO') && classes.every((c) => c === 'CERTO' || c === 'SEM_DOCUMENTO')
          && (!classes.includes('SEM_DOCUMENTO') || obs.includes('GET:CERTO'));
      };
      const lidos = (await listaInteira(`/customers?cpfCnpj=${doc}`, (item) => classe(item).classe === 'CERTO')).map((item) => observar('LISTA', classe(item)));
      const certo = lidos.find((k) => k.classe === 'CERTO');
      if (certo && certo.id !== null) {
        if (!aceitavel(certo.id)) throw new ProvedorPixError('INCERTO');
        return certo.id;
      }
      // Sem CERTO: qualquer malformado, ou o mesmo id em mais de um item (a lista andou ou se repete: um cadastro pode ter
      // ficado de fora), = INCERTO antes de qualquer POST.
      const semDocumento: string[] = [];
      for (const k of lidos) {
        if (k.classe === 'MALFORMADO' || (vistos.get(k.id)?.length ?? 0) > 1) throw new ProvedorPixError('INCERTO');
        if (k.classe === 'SEM_DOCUMENTO') semDocumento.push(k.id);
      }
      if (semDocumento.length > CONFERENCIAS_CLIENTE_MAX) throw new ProvedorPixError('INCERTO');
      /** GET individual: CERTO aceitável = serve; OUTRO/APAGADO do mesmo id = provado que não serve; o resto = INCERTO. */
      const consultar = async (cid: string): Promise<boolean> => {
        let item: unknown;
        try {
          item = await chamar('GET', `/customers/${id(cid)}`);
        } catch {
          throw new ProvedorPixError('INCERTO');
        }
        const k = observar('GET', classe(item));
        if (k.classe === 'MALFORMADO' || k.id !== cid || k.classe === 'SEM_DOCUMENTO') throw new ProvedorPixError('INCERTO');
        if (k.classe !== 'CERTO') return false;
        if (!aceitavel(cid)) throw new ProvedorPixError('INCERTO');
        return true;
      };
      for (const cid of semDocumento) if (await consultar(cid)) return cid;
      // r21 P2: só o caminho que vai CRIAR passa pelo gancho, imediatamente antes do POST. Parar (false) ou falhar = nenhum
      // POST /customers sai (nome e documento ficam aqui) e a criação é NAO_ENVIADO.
      if (antesDeCriar) {
        let seguir = false;
        try { seguir = (await antesDeCriar()) === true; } catch { seguir = false; }
        if (!seguir) throw new ProvedorPixError('NAO_ENVIADO');
      }
      const criado = observar('POST', classe(await chamar('POST', '/customers', { name: nome.trim().slice(0, 100), cpfCnpj: doc, notificationDisabled: true })));
      // O id devolvido pelo POST passa pela mesma memória: visto antes como OUTRO/APAGADO/malformado = INCERTO.
      if (criado.classe === 'CERTO' && aceitavel(criado.id)) return criado.id;
      if (criado.classe === 'SEM_DOCUMENTO' && await consultar(criado.id)) return criado.id;
      throw new ProvedorPixError('INCERTO');
    },
    async clienteTemDocumento(cliente, cpfCnpj) {
      const k = classificarClientePix(await chamar('GET', `/customers/${id(cliente)}`), cpfCnpj.replace(/\D/g, ''));
      if (k.id !== cliente || (k.classe !== 'CERTO' && k.classe !== 'OUTRO')) throw new ProvedorPixError('INCERTO');
      return k.classe === 'CERTO';
    },
    async criarCobranca({ cliente, valorCentavos, vencimento, descricao, referencia }) {
      if (!Number.isSafeInteger(valorCentavos) || valorCentavos <= 0 || !DATA.test(vencimento)) throw new ProvedorPixError('NAO_ENVIADO');
      const r = lerCobranca(await chamar('POST', '/payments', {
        customer: cliente, billingType: 'PIX', value: valorCentavos / 100, dueDate: vencimento, description: descricao.slice(0, 100), externalReference: referencia,
      }));
      // A resposta tem de ser a cobrança pedida: referência, valor e vencimento (r10 vizinho a; a forma não-PIX segue para a
      // emissão, que aposenta e abre CONFERIR). Vencimento diferente = INCERTA; a conciliação acha pela referência e confere.
      if (r.referencia !== referencia || r.valorCentavos !== valorCentavos || r.vencimento !== vencimento)
        throw new ProvedorPixError('INCERTO');
      return r;
    },
    async qrCode(cobranca, valorCentavos) {
      const r = (await chamar('GET', `/payments/${id(cobranca)}/pixQrCode`)) as { payload?: unknown; expirationDate?: unknown } | null;
      const copiaECola = texto(r?.payload, /^[\x20-\x7e]{20,1000}$/);
      // r15 P2: BR Code fora do padrão (TLV, campos obrigatórios, CRC16) ou com outro valor = INCERTO. Quem chama não grava nem
      // entrega o QR; a cobrança fica ligada pelo id e a leitura busca o QR de novo (GET), sem repetir o POST.
      if (!brCodeValido(copiaECola, valorCentavos)) throw new ProvedorPixError('INCERTO');
      // Validade ausente = sem validade própria (vale o vencimento); presente e fora do formato = INCERTO.
      if (r?.expirationDate == null) return { copiaECola, expiraEm: null };
      return { copiaECola, expiraEm: validadeDoQr(r.expirationDate) };
    },
    async consultar(cobranca) {
      const r = lerCobranca(await chamar('GET', `/payments/${id(cobranca)}`));
      // Outra cobrança na resposta (mesmo com a nossa referência) não é a pedida: inconclusivo.
      if (r.id !== cobranca) throw new ProvedorPixError('INCERTO');
      return r;
    },
    async buscarPorReferencia(referencia) {
      if (!/^[A-Za-z0-9_.:-]{1,100}$/.test(referencia)) throw new ProvedorPixError('NAO_ENVIADO');
      // Cada página lida fica (válidos em `lidos`): falha numa página seguinte, teto ou item ilegível nunca jogam fora o que
      // já veio. Item ilegível ou com outra referência (o filtro não foi aplicado como pedido) = busca INCERTA; o item com
      // outra referência também fica em `parciais` (r8 nº 7): um id conhecido visto com outra referência é evidência.
      const lidos: CobrancaProvedor[] = [];
      let duvidosa = false;
      const ler = (pagina: unknown[]) => {
        for (const bruto of pagina) {
          try {
            const c = lerCobranca(bruto);
            lidos.push(c);
            if (c.referencia !== referencia) duvidosa = true;
          } catch { duvidosa = true; }
        }
      };
      try {
        await listaInteira(`/payments?externalReference=${encodeURIComponent(referencia)}`, undefined, PAGINAS_MAX_REFERENCIA, 'LISTA_LONGA', ler, true);
      } catch (e) {
        throw new ProvedorPixError(e instanceof ProvedorPixError ? e.code : 'INCERTO', lidos);
      }
      // O mesmo id em duas páginas = a lista andou durante a leitura (offset deslocado): o total não prova a lista inteira.
      if (duvidosa || new Set(lidos.map((c) => c.id)).size !== lidos.length) throw new ProvedorPixError('INCERTO', lidos);
      return lidos;
    },
    async devolucoes(cobranca, aoValor) {
      // Número: o maior entre totalCount válido e o tamanho da 1ª página. Ausência (0) só com a página vazia E hasMore=false
      // (r8 nº 4: página vazia dizendo que há mais, ou total positivo sem itens, nunca vira zero). Limite: sem totalCount,
      // devolução além da 1ª página só aparece por aviso. totalCount inválido com itens na página: há devolução, não é falha
      // (r9 nº 7); inválido sem itens nunca vira zero.
      // r19 P1 (G3): ZERO só com a página provada pela régua única (offset e limit pedidos, hasMore=false, totalCount
      // coerente). Página de outro offset, limit divergente ou total incoerente nunca vira zero: INCERTO (o clique não dá
      // PRONTO). Contagem positiva segue tolerante: qualquer devolução vista é evidência que só segura.
      const r = await chamar('GET', `/payments/${id(cobranca)}/refunds?offset=0&limit=${PAGINA_PIX}`);
      if ((r as { data?: unknown }).data === null) return devolucoesComDataNula(r, PAGINA_PIX);
      const n = lista(r).length;
      const totalBruto = (r as { totalCount?: unknown }).totalCount;
      let total: number | null = null;
      try { total = totalBruto === undefined ? null : inteiroDoProvedor(totalBruto); } catch { total = null; }
      if (totalBruto !== undefined && total === null) {
        if (n > 0) return n;
        throw new ProvedorPixError('INCERTO');
      }
      const maior = Math.max(total ?? 0, n);
      if (maior > 0) {
        const soma = aoValor ? somaDevolvida(r) : null;
        if (soma !== null) aoValor?.(soma);
        return maior;
      }
      const { fim } = criarReguaDePaginas().pagina(r, 0, PAGINA_PIX);
      if (fim) return 0;
      throw new ProvedorPixError('INCERTO');
    },
  };
}
