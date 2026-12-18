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
 * Lê o corpo inteiro dentro do MESMO prazo da chamada e com teto de tamanho: um provedor que manda os cabeçalhos e
 * trava o corpo (ou manda corpo sem fim) não segura a conciliação.
 */
async function lerCorpo(resposta: Response, abortado: Promise<never>): Promise<string> {
  const declarado = Number(resposta.headers.get('content-length'));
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

function centavos(valor: unknown): number {
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 0 || valor > 999_999_999) throw new ProvedorPixError('INCERTO');
  // Sem tolerância (r13 P1, G3): os centavos inteiros têm de reproduzir EXATAMENTE o número recebido. 100.000001 nunca
  // vira 10000; assim duas respostas diferentes nunca viram o mesmo valor que o clique compara.
  const c = Math.round(valor * 100);
  if (c / 100 !== valor) throw new ProvedorPixError('INCERTO');
  return c;
}

const VALIDADE_QR = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?$/;
/**
 * Validade do QR (r13 P2): o fuso nunca depende do comprimento do texto. Fuso explícito (Z ou ±hh:mm) vale como veio; sem
 * fuso, todo horário local aceito (com ou sem segundos e milissegundos) é de Brasília (-03:00). Fora do formato = INCERTO.
 */
export function validadeDoQr(valor: unknown): Date {
  const m = typeof valor === 'string' ? VALIDADE_QR.exec(valor) : null;
  if (!m) throw new ProvedorPixError('INCERTO');
  const [, dia, hora, minuto, segundo, fracao, fuso] = m;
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
  const data = (v: unknown) => (v == null ? null : texto(v, DATA));
  return {
    id,
    status: campo(() => texto(p.status, /^[A-Z_]{1,60}$/), 'ILEGIVEL'),
    billingType: campo(() => texto(p.billingType, /^[A-Z_]{1,30}$/), 'ILEGIVEL'),
    valorCentavos: campo(() => centavos(p.value), 0),
    liquidoCentavos: campo(() => (p.netValue == null ? null : centavos(p.netValue)), null),
    referencia,
    vencimento: campo(() => texto(p.dueDate, DATA), '1970-01-01'),
    pagoEm: campo(() => data(p.clientPaymentDate) ?? data(p.paymentDate), null),
    // Crus, para a comparação entre fontes (r13 vizinho a): pagoEm igual com paymentDate diferente nunca passa por concordância.
    pagoClienteEm: campo(() => data(p.clientPaymentDate), null),
    pagoProvedorEm: campo(() => data(p.paymentDate), null),
    // Só o booleano do contrato; "true", 1 ou ausente na nossa = INCERTO. Alheia: neutro "não excluída" (segue pagável).
    excluida: campo(() => { if (typeof p.deleted !== 'boolean') throw new ProvedorPixError('INCERTO'); return p.deleted; }, false),
  };
}

function lista(bruto: unknown): unknown[] {
  const d = (bruto as { data?: unknown } | null)?.data;
  if (!Array.isArray(d)) throw new ProvedorPixError('INCERTO');
  return d;
}

/** Tamanho de página pedido ao provedor (o máximo do Asaas) e teto de páginas por lista. */
export const PAGINA_PIX = 100;
export const PAGINAS_MAX_PIX = 20;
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
      const textoCorpo = await lerCorpo(resposta, abortado);
      try {
        return JSON.parse(textoCorpo);
      } catch {
        throw new ProvedorPixError('INCERTO');
      }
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
    let totalVisto: number | undefined;
    const sep = caminho.includes('?') ? '&' : '?';
    // O offset anda pelo que veio (o provedor pode devolver menos que o pedido).
    for (let pagina = 0; pagina < paginas; pagina += 1) {
      const r = await chamar('GET', `${caminho}${sep}offset=${itens.length}&limit=${PAGINA_PIX}`);
      const d = lista(r);
      if (d.length > PAGINA_PIX) throw new ProvedorPixError('INCERTO');
      itens.push(...d);
      aoLer?.(d);
      if (achou && d.some(achou)) return itens;
      const mais = (r as { hasMore?: unknown }).hasMore;
      const total = (r as { totalCount?: unknown }).totalCount;
      if (total === undefined) {
        if (exigeTotal) throw new ProvedorPixError('INCERTO');
      } else {
        if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) throw new ProvedorPixError('INCERTO');
        if (totalVisto !== undefined && total !== totalVisto) throw new ProvedorPixError('INCERTO');
        totalVisto = total;
        if ((mais === false && total !== itens.length) || (mais === true && total <= itens.length))
          throw new ProvedorPixError('INCERTO');
      }
      if (mais === false) return itens;
      if (mais !== true || d.length === 0) throw new ProvedorPixError('INCERTO');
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
    async garantirCliente({ nome, cpfCnpj }) {
      const doc = cpfCnpj.replace(/\D/g, '');
      if (!/^(\d{11}|\d{14})$/.test(doc) || !nome.trim()) throw new ProvedorPixError('NAO_ENVIADO');
      const vivo = (c: unknown) => Boolean(c) && (c as { deleted?: unknown }).deleted !== true;
      const achados = (await listaInteira(`/customers?cpfCnpj=${doc}`, vivo)).filter(vivo);
      if (achados[0]) return texto((achados[0] as { id?: unknown }).id, ID_PROVEDOR);
      const criado = await chamar('POST', '/customers', { name: nome.trim().slice(0, 100), cpfCnpj: doc, notificationDisabled: true });
      return texto((criado as { id?: unknown }).id, ID_PROVEDOR);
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
    async qrCode(cobranca) {
      const r = (await chamar('GET', `/payments/${id(cobranca)}/pixQrCode`)) as { payload?: unknown; expirationDate?: unknown } | null;
      const copiaECola = texto(r?.payload, /^[\x20-\x7e]{20,1000}$/);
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
    async devolucoes(cobranca) {
      // Número: o maior entre totalCount válido e o tamanho da 1ª página. Ausência (0) só com a página vazia E hasMore=false
      // (r8 nº 4: página vazia dizendo que há mais, ou total positivo sem itens, nunca vira zero). Limite: sem totalCount,
      // devolução além da 1ª página só aparece por aviso. totalCount inválido com itens na página: há devolução, não é falha
      // (r9 nº 7); inválido sem itens nunca vira zero.
      const r = await chamar('GET', `/payments/${id(cobranca)}/refunds?offset=0&limit=${PAGINA_PIX}`);
      const n = lista(r).length;
      const total = (r as { totalCount?: unknown }).totalCount;
      const totalValido = typeof total === 'number' && Number.isSafeInteger(total) && total >= 0;
      if (total !== undefined && !totalValido) {
        if (n > 0) return n;
        throw new ProvedorPixError('INCERTO');
      }
      const maior = Math.max(totalValido ? total : 0, n);
      if (maior > 0) return maior;
      if ((r as { hasMore?: unknown }).hasMore === false) return 0;
      throw new ProvedorPixError('INCERTO');
    },
  };
}
