// Roteiro LOCAL que conversa com o ambiente de TESTE do Asaas (sandbox) para conferir, item a item, as suposições do
// adaptador do Pix das parcelas (lib/pagamentos/pix/provedor/asaas.ts). Quem roda é uma pessoa, no próprio terminal:
//
//   node --experimental-strip-types scripts/pix-asaas-sandbox-roteiro.ts                       (só leituras)
//   node --experimental-strip-types scripts/pix-asaas-sandbox-roteiro.ts --confirmo-sandbox    (cria cliente e cobrança)
//   node --experimental-strip-types scripts/pix-asaas-sandbox-roteiro.ts --cobranca pay_xxx    (só lê uma cobrança)
//
// Segurança: a chave vem SÓ de ASAAS_SANDBOX_API_KEY (prefixo $aact_hmlg_, a mesma regra do adaptador); chave de produção
// é recusada; a base é fixa no sandbox (HOSTS_ASAAS.SANDBOX) e o fetch recusa qualquer outro host; a chave e os cabeçalhos
// nunca são impressos nem gravados; POST só com --confirmo-sandbox; nada de DELETE, webhook, banco, .env; no máximo 25
// chamadas e tempo limite por chamada. O relatório guarda FORMAS (nomes de campos e tipos) e só os campos de formato.
import { randomInt, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarProvedorAsaas, HOSTS_ASAAS, validadeDoQr, type FetchPix } from '../lib/pagamentos/pix/provedor/asaas.ts';
import { ID_PROVEDOR, UUID_PIX, type CobrancaProvedor, type ProvedorPix } from '../lib/pagamentos/pix/provedor/contrato.ts';
import { brCodeValido, crc16, localizacaoPixValida } from '../lib/pagamentos/pix/brcode.ts';
import { hojeBrasilia } from '../lib/financeiro/calculos.ts';

export const BASE_SANDBOX = HOSTS_ASAAS.SANDBOX;
const HOST_SANDBOX = new URL(BASE_SANDBOX).hostname;
export const PREFIXO_SANDBOX = '$aact_hmlg_';
const PREFIXO_PRODUCAO = '$aact_prod_';
export const LIMITE_CHAMADAS = 25;
const TEMPO_LIMITE_MS = 15_000;
const NOME_CLIENTE = 'Teste iA.Fest Sandbox';
const VALOR_CENTAVOS = 500;
const raizPadrao = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export type Resultado = 'CONFERE' | 'DIVERGE' | 'NÃO VISTO';
export type Item = { n: number; titulo: string; resultado: Resultado; visto: string };
type Formato = Record<string, unknown>;
export type Observacao = {
  n: number; passo: string; metodo: string; caminho: string;
  status: number | null; erro: string | null; contentType: string | null;
  temContentRange: boolean | null; temContentLength: boolean | null; redirecionada: boolean | null;
  forma: unknown; formato: Formato;
};
type PassoAdaptador = { passo: string; resultado: string; detalhe?: string };
export type Relatorio = {
  quando: string; modo: 'LEITURA' | 'CRIACAO' | 'COBRANCA'; base: string;
  chamadas: number; posts: number; postsBloqueados: number;
  adaptador: PassoAdaptador[]; observacoes: Observacao[]; itens: Item[];
  criado?: { cliente?: string; cobranca?: string };
  decisao?: { acao: string; evidencias?: string[] } | { erro: string };
  avisos: string[];
};
export type OpcoesRoteiro = {
  env: Record<string, string | undefined>;
  argv: readonly string[];
  fetch?: FetchPix;
  agora?: () => Date;
  dirRelatorio?: string;
  escrever?: (linha: string) => void;
  raiz?: string;
};

// ---------- utilidades de forma (nunca valores) ----------

const tipoDe = (v: unknown) => (v === undefined ? 'ausente' : v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const padrao = (v: unknown) => (typeof v === 'string' ? v.replace(/\d/g, '9').replace(/[A-Za-z]/g, 'a').slice(0, 40) : tipoDe(v));
/** Valor só de campo de formato: booleano, número ou palavra curta em maiúsculas/minúsculas; o resto vira o tipo. */
const valorSeguro = (v: unknown) =>
  typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && /^[A-Za-z_]{0,40}$/.test(v)) ? v : 'tipo:' + tipoDe(v);

export function classeDocumento(v: unknown): string {
  if (v === undefined) return 'AUSENTE';
  if (v === null) return 'NULL';
  if (typeof v !== 'string') return 'TIPO_' + typeof v;
  if (/^\d{11}$|^\d{14}$/.test(v)) return 'DIGITOS';
  if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$|^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(v)) return 'PONTUADO';
  if (/[*xX•]/.test(v)) return 'MASCARADO';
  return 'OUTRO';
}

function forma(v: unknown, nivel = 0): unknown {
  if (Array.isArray(v)) return { tipo: 'array', tamanho: v.length, item: v.length ? forma(v[0], nivel + 1) : null };
  if (v !== null && typeof v === 'object') {
    if (nivel >= 3) return 'object';
    const r: Record<string, unknown> = {};
    for (const k of Object.keys(v).slice(0, 80)) r[k.slice(0, 60)] = forma((v as Record<string, unknown>)[k], nivel + 1);
    return r;
  }
  return tipoDe(v);
}

/**
 * Id de cliente ou cobrança no MESMO formato que o adaptador aceita (ID_PROVEDOR) com o prefixo do recurso. O sandbox de
 * 19/12/2026 devolveu cobrança no formato pay_0_9h6u2kjx9zikq9 (sublinhado depois de pay_); cliente veio como cus_ e dígitos.
 */
export const ehIdDe = (prefixo: 'pay' | 'cus', v: unknown): v is string => typeof v === 'string' && ID_PROVEDOR.test(v) && v.startsWith(prefixo + '_') && v.length > prefixo.length + 1;
/** Caminho com os ids de cobrança e cliente trocados por {id} (o segmento inteiro, no formato ID_PROVEDOR). */
export const semId = (caminho: string) => caminho.replace(/\/(?:pay|cus)_[A-Za-z0-9_-]{0,96}(?=\/|$)/g, '/{id}');

function resumoItem(x: unknown): Formato {
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return { tipo: tipoDe(x) };
  const o = x as Record<string, unknown>;
  const f: Formato = {};
  if ('id' in o) f.id = ehIdDe('pay', o.id) || ehIdDe('cus', o.id) ? o.id : 'tipo:' + tipoDe(o.id);
  for (const k of ['object', 'status', 'billingType']) if (k in o) f[k] = valorSeguro(o[k]);
  if ('deleted' in o) f.deleted = typeof o.deleted === 'boolean' ? o.deleted : 'tipo:' + tipoDe(o.deleted);
  for (const k of ['customer', 'invoiceNumber', 'value', 'netValue']) if (k in o) f[k + 'Tipo'] = tipoDe(o[k]);
  if ('customer' in o) f.customerForma = typeof o.customer === 'string' ? (ehIdDe('cus', o.customer) ? 'cus_' : 'outro') : tipoDe(o.customer);
  f.refunds = !('refunds' in o) ? 'ausente' : o.refunds === null ? 'null' : Array.isArray(o.refunds) ? `lista(${o.refunds.length})` : 'tipo:' + tipoDe(o.refunds);
  for (const k of ['dueDate', 'paymentDate', 'clientPaymentDate', 'confirmedDate', 'dateCreated']) if (k in o) f[k] = padrao(o[k]);
  if ('externalReference' in o)
    f.externalReference = typeof o.externalReference === 'string' ? (UUID_PIX.test(o.externalReference) ? 'uuid' : 'outro') : tipoDe(o.externalReference);
  if ('cpfCnpj' in o) f.cpfCnpj = classeDocumento(o.cpfCnpj);
  return f;
}

/** Leitura TLV do EMV (só para descrever a estrutura): null se não fechar. */
function tlv(texto: string): Array<{ id: string; valor: string }> | null {
  const r: Array<{ id: string; valor: string }> = [];
  let i = 0;
  while (i < texto.length) {
    if (!/^\d{4}$/.test(texto.slice(i, i + 4))) return null;
    const id = texto.slice(i, i + 2);
    const n = Number(texto.slice(i + 2, i + 4));
    const valor = texto.slice(i + 4, i + 4 + n);
    if (valor.length !== n) return null;
    r.push({ id, valor });
    i += 4 + n;
  }
  return r;
}

/** Estrutura do BR Code: ids e tamanhos; do 26 o GUI, se há chave (01) e, da localização (25), só o host e o formato. */
export function resumoBrCode(payload: string, valorCentavos: number | null): Formato {
  const campos = tlv(payload);
  if (!campos) return { legivel: false, tamanho: payload.length };
  const f: Formato = { legivel: true, campos: campos.map((c) => `${c.id}:${c.valor.length}`) };
  const c26 = campos.find((c) => c.id === '26');
  if (c26) {
    const sub = tlv(c26.valor);
    f.campo26 = sub ? sub.map((c) => `${c.id}:${c.valor.length}`) : 'ilegivel';
    const gui = sub?.find((c) => c.id === '00')?.valor;
    f.gui = gui === 'br.gov.bcb.pix' ? 'br.gov.bcb.pix' : gui === undefined ? 'ausente' : 'outro';
    f.temChave01 = Boolean(sub?.some((c) => c.id === '01'));
    const loc = sub?.find((c) => c.id === '25')?.valor;
    if (loc !== undefined) {
      const barra = loc.indexOf('/');
      f.localizacao = { host: (barra < 0 ? loc : loc.slice(0, barra)).slice(0, 80), caminhoTamanho: barra < 0 ? 0 : loc.length - barra,
        comEsquema: /^[a-z]+:\/\//i.test(loc), valida: localizacaoPixValida(loc) };
    } else f.localizacao = 'ausente';
  } else f.campo26 = 'ausente';
  const c54 = campos.find((c) => c.id === '54');
  f.valor54 = c54 === undefined ? 'ausente' : valorCentavos === null ? 'presente' : Number(c54.valor).toFixed(2) === (valorCentavos / 100).toFixed(2) ? 'confere' : 'outro';
  f.crcConfere = payload.length > 4 && crc16(payload.slice(0, -4)).toUpperCase() === payload.slice(-4).toUpperCase();
  if (valorCentavos !== null) f.brCodeValido = brCodeValido(payload, valorCentavos);
  return f;
}

function formatoDoCorpo(corpo: unknown, u: URL, valorQr: number | null): Formato {
  if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo)) return { corpo: tipoDe(corpo) };
  const o = corpo as Record<string, unknown>;
  const f: Formato = {};
  for (const k of ['object', 'hasMore', 'offset', 'limit', 'totalCount', 'success']) if (k in o) f[k] = valorSeguro(o[k]);
  const pedido: Record<string, string> = {};
  for (const k of ['offset', 'limit']) { const v = u.searchParams.get(k); if (v !== null) pedido[k] = v; }
  if (Object.keys(pedido).length) f.pedido = pedido;
  if (Array.isArray(o.data)) {
    f.tamanho = o.data.length;
    f.itens = o.data.slice(0, 3).map(resumoItem);
  } else if ('id' in o || 'status' in o || 'cpfCnpj' in o) f.recurso = resumoItem(o);
  if ('expirationDate' in o) {
    let aceita = false;
    try { validadeDoQr(o.expirationDate); aceita = true; } catch { aceita = false; }
    f.expirationDate = { forma: padrao(o.expirationDate), aceitaPeloAdaptador: aceita };
  }
  if ('payload' in o) f.qr = typeof o.payload === 'string' ? resumoBrCode(o.payload, valorQr) : { payload: tipoDe(o.payload) };
  if ('errors' in o && Array.isArray(o.errors))
    f.erros = o.errors.slice(0, 5).map((e) => (e && typeof e === 'object' ? valorSeguro((e as Record<string, unknown>).code) : tipoDe(e)));
  return f;
}

const CODIGOS_NOSSOS = new Set(['FORA_DO_SANDBOX', 'METODO_PROIBIDO', 'POST_SEM_CONFIRMACAO', 'LIMITE_DE_CHAMADAS']);
/** Nome do erro sem a mensagem (mensagem de rede pode carregar URL); classe do adaptador quando houver. */
function nomeDoErro(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (e instanceof Error && e.name === 'ProvedorPixError' && typeof code === 'string' && /^[A-Z_]{1,30}$/.test(code)) return code;
  if (e instanceof Error && CODIGOS_NOSSOS.has(e.message)) return e.message;
  if (e instanceof Error) return /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'Error';
  return 'desconhecido';
}

function caminhoSeguro(u: URL) {
  const q = new URLSearchParams(u.search);
  if (q.has('cpfCnpj')) q.set('cpfCnpj', '***');
  if (q.has('externalReference')) q.set('externalReference', '<ref>');
  const s = q.toString().replace(/%2A/g, '*').replace(/%3C/g, '<').replace(/%3E/g, '>');
  return u.pathname.replace(/^\/v3/, '') + (s ? '?' + s : '');
}

// ---------- rede vigiada ----------

type Estado = { passo: string; chamadas: number; posts: number; postsBloqueados: number; valorQr: number | null; obs: Observacao[] };

function redeVigiada(rede: FetchPix, confirmado: boolean, estado: Estado): FetchPix {
  return async (url, init) => {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.hostname !== HOST_SANDBOX || !url.startsWith(BASE_SANDBOX + '/')) throw new Error('FORA_DO_SANDBOX');
    const metodo = String(init.method ?? 'GET').toUpperCase();
    if (metodo !== 'GET' && metodo !== 'POST') throw new Error('METODO_PROIBIDO');
    if (metodo === 'POST' && !confirmado) { estado.postsBloqueados += 1; throw new Error('POST_SEM_CONFIRMACAO'); }
    if (estado.chamadas >= LIMITE_CHAMADAS) throw new Error('LIMITE_DE_CHAMADAS');
    estado.chamadas += 1;
    if (metodo === 'POST') estado.posts += 1;
    const o: Observacao = { n: estado.chamadas, passo: estado.passo, metodo, caminho: caminhoSeguro(u), status: null, erro: null, contentType: null,
      temContentRange: null, temContentLength: null, redirecionada: null, forma: null, formato: {} };
    estado.obs.push(o);
    const controle = new AbortController();
    const timer = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS);
    const sinal = init.signal ? AbortSignal.any([init.signal, controle.signal]) : controle.signal;
    try {
      let r: Response;
      try {
        r = await rede(url, { ...init, signal: sinal });
      } catch (e) {
        o.erro = nomeDoErro(e);
        throw e;
      }
      o.status = r.status;
      o.contentType = r.headers.get('content-type');
      o.temContentRange = r.headers.has('content-range');
      o.temContentLength = r.headers.has('content-length');
      o.redirecionada = r.redirected;
      try {
        const texto = await r.clone().text();
        let corpo: unknown;
        try { corpo = JSON.parse(texto); } catch { o.forma = `nao-json(${texto.length})`; return r; }
        o.forma = forma(corpo);
        o.formato = formatoDoCorpo(corpo, u, u.pathname.endsWith('/pixQrCode') ? estado.valorQr : null);
      } catch (e) {
        o.erro = 'corpo:' + nomeDoErro(e);
      }
      return r;
    } finally {
      clearTimeout(timer);
    }
  };
}

// ---------- dados de teste ----------

/** CPF fictício: 9 dígitos aleatórios (nunca todos iguais) e os dois verificadores. Válido só matematicamente. */
export function gerarCpfFicticio(aleatorio: (max: number) => number = randomInt): string {
  let base: number[];
  do base = Array.from({ length: 9 }, () => aleatorio(10)); while (base.every((d) => d === base[0]));
  const dv = (ds: number[]) => { const r = ds.reduce((s, d, i) => s + d * (ds.length + 1 - i), 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(base);
  return [...base, d1, dv([...base, d1])].join('');
}
const amanha = (agora: Date) => new Date(Date.parse(hojeBrasilia(agora) + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10);

// ---------- funções reais de conciliação (imports sem extensão: carregadas transpiladas, como nos testes) ----------

type Reais = {
  criarProvedorAsaas: typeof criarProvedorAsaas;
  observada: typeof import('../lib/pagamentos/pix/parcela/conciliacao.ts').observada;
  observar: typeof import('../lib/pagamentos/pix/parcela/conciliacao.ts').observar;
  decidir: typeof import('../lib/pagamentos/pix/parcela/decisao.ts').decidir;
};
async function carregarReais(raiz: string): Promise<Reais> {
  const { default: ts } = await import('typescript');
  const exigir = createRequire(import.meta.url);
  const extensoes = exigir.extensions as unknown as Record<string, (m: { _compile(code: string, filename: string): void }, f: string) => void>;
  extensoes['.ts'] = (m, f) => m._compile(ts.transpileModule(readFileSync(f, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: f,
  }).outputText.replace(/require\("@\/([^"\n]+)"\)/g, (_t, cam: string) => `require(${JSON.stringify(resolve(raiz, cam))})`), f);
  const asaas = exigir(resolve(raiz, 'lib/pagamentos/pix/provedor/asaas.ts')) as typeof import('../lib/pagamentos/pix/provedor/asaas.ts');
  const conc = exigir(resolve(raiz, 'lib/pagamentos/pix/parcela/conciliacao.ts')) as typeof import('../lib/pagamentos/pix/parcela/conciliacao.ts');
  const dec = exigir(resolve(raiz, 'lib/pagamentos/pix/parcela/decisao.ts')) as typeof import('../lib/pagamentos/pix/parcela/decisao.ts');
  return { criarProvedorAsaas: asaas.criarProvedorAsaas, observada: conc.observada, observar: conc.observar, decidir: dec.decidir };
}

// ---------- avaliação dos 12 itens ----------

type Extras = {
  modo: Relatorio['modo'];
  carteiraEstavel?: boolean | null;
  chaveAtiva?: boolean | string;
  clienteReutilizado?: boolean | null;
  qr?: string;
  get?: CobrancaProvedor | string;
  busca?: CobrancaProvedor[] | string;
  decisao?: Relatorio['decisao'];
};

const CT_JSON = /^application\/json(\s*;\s*[A-Za-z0-9!#$%&'*+.^_|~-]+=("[^"]*"|[A-Za-z0-9!#$%&'*+.^_|~-]+))*\s*$/i;
const ok2xx = (o: Observacao) => o.status !== null && o.status >= 200 && o.status < 300;
const ehGetCobranca = (o: Observacao) => o.metodo === 'GET' && /^\/payments\/[^/?]+$/.test(o.caminho);
const ehBusca = (o: Observacao) => o.metodo === 'GET' && o.caminho.startsWith('/payments?');
const itensDe = (o: Observacao) => (Array.isArray(o.formato.itens) ? o.formato.itens as Formato[] : []);
const recursoDe = (o: Observacao) => (o.formato.recurso && typeof o.formato.recurso === 'object' ? o.formato.recurso as Formato : null);
const juntar = (xs: string[]) => [...new Set(xs)].join('; ').slice(0, 300);
const item = (n: number, titulo: string, resultado: Resultado, visto: string): Item => ({ n, titulo, resultado, visto: visto || '-' });

export function avaliar(obs: readonly Observacao[], x: Extras): Item[] {
  const r: Item[] = [];
  const comCorpo = obs.filter((o) => ok2xx(o) && o.forma !== null);

  const posts = obs.filter((o) => o.metodo === 'POST');
  r.push(posts.length === 0 ? item(1, 'Criação devolve 200', 'NÃO VISTO', 'nenhum POST nesta execução')
    : item(1, 'Criação devolve 200', posts.every((o) => o.status === 200) ? 'CONFERE' : 'DIVERGE',
      juntar(posts.map((o) => `${o.caminho.split('?')[0]} ${o.status ?? o.erro}`))));

  const tipos = obs.filter(ok2xx);
  const ctRuins = tipos.filter((o) => o.contentType === null || !CT_JSON.test(o.contentType) || o.contentType.includes(','));
  r.push(tipos.length === 0 ? item(2, 'Content-Type JSON único', 'NÃO VISTO', 'nenhuma resposta 2xx')
    : item(2, 'Content-Type JSON único', ctRuins.length ? 'DIVERGE' : 'CONFERE',
      ctRuins.length ? juntar(ctRuins.map((o) => `${o.caminho.split('?')[0]}: ${String(o.contentType)}`)) : juntar(tipos.map((o) => String(o.contentType)))));

  const p3: string[] = [];
  const v3: string[] = [];
  for (const o of comCorpo) {
    const base = semId(o.caminho.split('?')[0]);
    if (Array.isArray(o.formato.itens)) {
      v3.push(`${base}=${String(o.formato.object ?? 'ausente')}`);
      if ('object' in o.formato && o.formato.object !== 'list') p3.push(`${base}: object ${String(o.formato.object)}`);
      if (ehBusca(o)) for (const i of itensDe(o)) if ('object' in i && i.object !== 'payment') p3.push(`${base} item: object ${String(i.object)}`);
    }
    const rec = recursoDe(o);
    if (rec && (ehGetCobranca(o) || (o.metodo === 'POST' && base === '/payments'))) {
      v3.push(`${o.metodo} ${base}=${String(rec.object ?? 'ausente')}`);
      if (rec.object !== 'payment') p3.push(`${base}: object ${String(rec.object ?? 'ausente')}`);
    }
  }
  r.push(v3.length === 0 ? item(3, 'object payment / list', 'NÃO VISTO', '') : item(3, 'object payment / list', p3.length ? 'DIVERGE' : 'CONFERE', juntar(p3.length ? p3 : v3)));

  const p4: string[] = [];
  const v4: string[] = [];
  for (const o of comCorpo.filter((o) => Array.isArray(o.formato.itens))) {
    const base = semId(o.caminho.split('?')[0]);
    const f = o.formato;
    const pedido = (f.pedido ?? {}) as Record<string, string>;
    v4.push(`${base} hasMore=${tipoDe(f.hasMore)} totalCount=${tipoDe(f.totalCount)}`);
    if (typeof f.hasMore !== 'boolean') p4.push(`${base}: hasMore ${tipoDe(f.hasMore)}`);
    for (const k of ['offset', 'limit']) {
      if (pedido[k] !== undefined && k in f && f[k] !== Number(pedido[k])) p4.push(`${base}: ${k} devolvido diferente do pedido`);
      if (pedido[k] !== undefined && !(k in f)) v4.push(`${base}: ${k} não ecoado`);
    }
    if (ehBusca(o) && typeof f.totalCount !== 'number') p4.push(`${base} (busca): totalCount ${tipoDe(f.totalCount)}`);
  }
  r.push(v4.length === 0 ? item(4, 'Paginação', 'NÃO VISTO', '') : item(4, 'Paginação', p4.length ? 'DIVERGE' : 'CONFERE', juntar(p4.length ? p4 : v4)));

  const gets = comCorpo.filter(ehGetCobranca).map(recursoDe).filter((f): f is Formato => f !== null);
  const refunds = gets.map((f) => String(f.refunds));
  r.push(gets.length === 0 ? item(5, 'refunds no GET da cobrança', 'NÃO VISTO', '')
    : item(5, 'refunds no GET da cobrança', refunds.every((s) => s === 'ausente' || s === 'null' || s.startsWith('lista(')) ? 'CONFERE' : 'DIVERGE', juntar(refunds)));

  const g = typeof x.get === 'object' ? x.get : null;
  const b = Array.isArray(x.busca) && g ? x.busca.find((p) => p.id === g.id) ?? null : null;
  const rawGet = gets[0] ?? null;
  const comparacao = compararClienteEFatura(x, g, b);
  r.push(item(6, 'customer e invoiceNumber GET × busca', comparacao.resultado, comparacao.visto));

  const docs = comCorpo.filter((o) => o.caminho.startsWith('/customers'))
    .flatMap((o) => [recursoDe(o), ...itensDe(o)]).filter((f): f is Formato => f !== null && 'cpfCnpj' in f).map((f) => String(f.cpfCnpj));
  if (docs.length === 0) r.push(item(7, 'cpfCnpj sem máscara', 'NÃO VISTO', 'nenhum cliente com cpfCnpj na resposta'));
  else {
    const ruins = docs.filter((d) => d !== 'DIGITOS' && d !== 'PONTUADO');
    const reuso = x.clienteReutilizado === undefined || x.clienteReutilizado === null ? '' : `; busca por dígitos reutilizou o cliente: ${x.clienteReutilizado ? 'sim' : 'não'}`;
    r.push(item(7, 'cpfCnpj sem máscara', ruins.length || x.clienteReutilizado === false ? 'DIVERGE' : 'CONFERE', juntar(docs) + reuso));
  }

  const del: string[] = [];
  for (const o of comCorpo) {
    const base = semId(o.caminho.split('?')[0]);
    if (!base.startsWith('/customers') && !base.startsWith('/payments')) continue;
    if (base.endsWith('/refunds') || base.endsWith('/pixQrCode')) continue;
    for (const f of [recursoDe(o), ...itensDe(o)]) if (f) del.push(`${o.metodo} ${base}: ${'deleted' in f ? (typeof f.deleted === 'boolean' ? 'booleano' : String(f.deleted)) : 'ausente'}`);
  }
  const delRuins = del.filter((s) => s.includes('tipo:'));
  r.push(del.length === 0 || del.every((s) => s.endsWith('ausente')) ? item(8, 'deleted booleano', 'NÃO VISTO', del.length ? 'deleted ausente em todas' : '')
    : item(8, 'deleted booleano', delRuins.length ? 'DIVERGE' : 'CONFERE', juntar(delRuins.length ? delRuins : del)));

  const qrObs = comCorpo.find((o) => o.caminho.endsWith('/pixQrCode'));
  if (!qrObs) r.push(item(9, 'QR dinâmico 26/25, success, expirationDate', 'NÃO VISTO', x.qr ? `adaptador: ${x.qr}` : 'QR não pedido'));
  else {
    const f = qrObs.formato;
    const q = (f.qr ?? {}) as Formato;
    const exp = (f.expirationDate ?? {}) as Formato;
    const loc = (q.localizacao && typeof q.localizacao === 'object' ? q.localizacao : {}) as Formato;
    const p9: string[] = [];
    if (f.success !== true) p9.push(`success ${String(f.success ?? 'ausente')}`);
    if (exp.aceitaPeloAdaptador !== true) p9.push(`expirationDate ${String(exp.forma ?? 'ausente')}`);
    if (q.gui !== 'br.gov.bcb.pix') p9.push(`GUI ${String(q.gui)}`);
    if (q.temChave01 !== false) p9.push('26 com chave 01 ou ilegível');
    if (loc.valida !== true) p9.push(`25 ${loc.host ? 'inválida' : 'ausente'}${loc.comEsquema ? ' (com esquema)' : ''}`);
    if (q.crcConfere !== true) p9.push('CRC não confere');
    if (q.valor54 === 'outro') p9.push('54 com outro valor');
    if (q.brCodeValido !== true) p9.push('brCodeValido falso');
    if (x.qr !== 'OK') p9.push(`adaptador: ${String(x.qr)}`);
    const visto = `success=${String(f.success)} expirationDate=${String(exp.forma)} 26=${JSON.stringify(q.campo26)} host=${String(loc.host ?? '-')} 54=${String(q.valor54)}`;
    r.push(item(9, 'QR dinâmico 26/25, success, expirationDate', p9.length ? 'DIVERGE' : 'CONFERE', p9.length ? juntar(p9) + ' | ' + visto : visto));
  }

  const wal = comCorpo.filter((o) => o.caminho.startsWith('/wallets'));
  if (wal.length === 0) r.push(item(10, '/wallets uma carteira estável', obs.some((o) => o.caminho.startsWith('/wallets')) ? 'DIVERGE' : 'NÃO VISTO',
    juntar(obs.filter((o) => o.caminho.startsWith('/wallets')).map((o) => String(o.status ?? o.erro)))));
  else {
    const tamanhos = wal.map((o) => Number(o.formato.tamanho ?? -1));
    const bom = tamanhos.every((t) => t === 1) && x.carteiraEstavel === true;
    r.push(item(10, '/wallets uma carteira estável', bom ? 'CONFERE' : 'DIVERGE', `carteiras por leitura: ${tamanhos.join(',')}; mesmo id nas duas leituras: ${x.carteiraEstavel === true ? 'sim' : String(x.carteiraEstavel)}`));
  }

  const chaves = comCorpo.filter((o) => o.caminho.startsWith('/pix/addressKeys'));
  const statusChaves = chaves.flatMap(itensDe).map((i) => String(i.status));
  if (x.chaveAtiva === true && statusChaves.includes('ACTIVE')) r.push(item(11, 'addressKeys ACTIVE', 'CONFERE', `status: ${juntar(statusChaves)}`));
  else if (x.chaveAtiva === false) r.push(item(11, 'addressKeys ACTIVE', 'NÃO VISTO', 'a conta de teste não tem chave Pix ativa'));
  else r.push(item(11, 'addressKeys ACTIVE', chaves.length || typeof x.chaveAtiva === 'string' ? 'DIVERGE' : 'NÃO VISTO',
    `adaptador: ${String(x.chaveAtiva ?? 'não chamado')}; status: ${juntar(statusChaves) || '-'}`));

  r.push(avaliarPaga(x, g, b, rawGet));
  return r;
}

/** Motivo de não ter dado para comparar GET × busca (sem valores): o que faltou de cada lado. */
function semComparacao(x: Extras, g: CobrancaProvedor | null): string {
  if (!g) return `GET da cobrança: ${typeof x.get === 'string' ? x.get : 'não feito'}`;
  if (typeof x.busca === 'string') return `busca: ${x.busca}`;
  return Array.isArray(x.busca) ? 'a cobrança do GET não apareceu na busca' : 'busca: não feita';
}

/**
 * Compara de verdade customer e invoiceNumber entre o GET e o item da busca da MESMA cobrança, pelo que o adaptador leu
 * (ausente e null contam como ausente). Nunca imprime os valores: customer só como "cus_" (formato do adaptador) ou
 * "outro"; invoiceNumber só o padrão (dígitos trocados por 9). Sem as duas fontes = NÃO VISTO, nunca DIVERGE.
 */
export function compararClienteEFatura(x: Extras, g: CobrancaProvedor | null, b: CobrancaProvedor | null): { resultado: Resultado; visto: string; iguais: boolean | null } {
  if (!g || !b) return { resultado: 'NÃO VISTO', visto: semComparacao(x, g), iguais: null };
  const campo = (nome: string, a: string | undefined, c: string | undefined, forma: (v: string) => string) => {
    if (a === undefined && c === undefined) return { ok: true, texto: `${nome}: ausente nas duas` };
    if (a === undefined) return { ok: false, texto: `${nome}: presente só na busca (${forma(c!)})` };
    if (c === undefined) return { ok: false, texto: `${nome}: presente só no GET (${forma(a)})` };
    return a === c ? { ok: true, texto: `${nome}: igual (${forma(a)})` } : { ok: false, texto: `${nome}: diferente (${forma(a)} × ${forma(c)})` };
  };
  const cli = campo('customer', g.cliente, b.cliente, (v) => (ehIdDe('cus', v) ? 'cus_...' : 'outro formato'));
  const fat = campo('invoiceNumber', g.fatura, b.fatura, (v) => padrao(v));
  const iguais = cli.ok && fat.ok;
  return { resultado: iguais ? 'CONFERE' : 'DIVERGE', visto: `${cli.texto}; ${fat.texto}`, iguais };
}

function avaliarPaga(x: Extras, g: CobrancaProvedor | null, b: CobrancaProvedor | null, rawGet: Formato | null): Item {
  const T = 'Cobrança paga e concordância GET × busca';
  if (x.modo !== 'COBRANCA') return item(12, T, 'NÃO VISTO', 'só no modo --cobranca, depois de confirmar o recebimento no painel do sandbox');
  // Sem o GET não há o que comparar (id errado, cobrança de outra conta, falha de rede ou resposta recusada) = NÃO VISTO.
  if (!g) return item(12, T, 'NÃO VISTO', semComparacao(x, g) + (x.get === 'NAO_ENCONTRADA' ? ' (confira o id e a conta da chave)' : ''));
  if (!['RECEIVED', 'CONFIRMED'].includes(g.status))
    return item(12, T, 'NÃO VISTO', `status ${g.status}, billingType ${g.billingType}: ainda não é um Pix recebido`);
  const p: string[] = [];
  if (g.billingType !== 'PIX') p.push(`billingType ${g.billingType}`);
  if (rawGet && (rawGet.valueTipo !== 'number' || rawGet.netValueTipo !== 'number')) p.push(`value ${String(rawGet.valueTipo)} netValue ${String(rawGet.netValueTipo)}`);
  if (rawGet && rawGet.paymentDate !== '9999-99-99') p.push(`paymentDate ${String(rawGet.paymentDate ?? 'ausente')}`);
  if (rawGet && rawGet.clientPaymentDate !== '9999-99-99') p.push(`clientPaymentDate ${String(rawGet.clientPaymentDate ?? 'ausente')}`);
  // Sem o item da busca: o que o GET sozinho mostra ainda pode divergir; fora isso, não deu para comparar = NÃO VISTO.
  if (!b) {
    const motivo = semComparacao(x, g);
    return item(12, T, p.length ? 'DIVERGE' : 'NÃO VISTO', p.length ? juntar(p) + ' | ' + motivo : motivo);
  }
  const comparacao = compararClienteEFatura(x, g, b);
  if (!comparacao.iguais) p.push(comparacao.visto);
  else if (JSON.stringify(g) !== JSON.stringify(b)) p.push('GET e busca leram a cobrança diferente em outro campo');
  const d = x.decisao;
  const acao = d && 'acao' in d ? d.acao : `erro ${d && 'erro' in d ? d.erro : 'não rodada'}`;
  if (acao !== 'PRONTO') p.push(`decisão ${acao}${d && 'evidencias' in d && d.evidencias?.length ? ' (' + d.evidencias.join(', ') + ')' : ''}`);
  const visto = `status ${g.status}, billingType ${g.billingType}, datas ${String(rawGet?.paymentDate)}/${String(rawGet?.clientPaymentDate)}, ${comparacao.visto}, decisão ${acao}`;
  return item(12, T, p.length ? 'DIVERGE' : 'CONFERE', p.length ? juntar(p) + ' | ' + visto : visto);
}

// ---------- roteiro ----------

const USO = 'uso: node --experimental-strip-types scripts/pix-asaas-sandbox-roteiro.ts [--confirmo-sandbox | --cobranca <id da cobrança>]';

export async function executarRoteiro(op: OpcoesRoteiro): Promise<{ codigo: number; relatorio?: Relatorio; caminhoRelatorio?: string }> {
  const escrever = op.escrever ?? ((linha: string) => console.log(linha));
  const args = [...op.argv];
  let confirmado = false;
  let cobranca: string | null = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--confirmo-sandbox') confirmado = true;
    else if (args[i] === '--cobranca' && i + 1 < args.length) cobranca = args[++i];
    else { escrever(USO); return { codigo: 2 }; }
  }
  if (confirmado && cobranca !== null) { escrever('--cobranca só lê; não use junto com --confirmo-sandbox.'); return { codigo: 2 }; }
  if (cobranca !== null && !ehIdDe('pay', cobranca)) { escrever('id de cobrança inválido (esperado pay_..., como no campo "cobranca" do relatório da criação).'); return { codigo: 2 }; }

  const chave = op.env.ASAAS_SANDBOX_API_KEY ?? '';
  if (!chave) {
    escrever('Falta a variável ASAAS_SANDBOX_API_KEY (chave da conta de TESTE do Asaas, começa por $aact_hmlg_).');
    escrever('Defina só na sessão do terminal, sem gravar em arquivo, e rode de novo. Nenhuma chamada foi feita.');
    return { codigo: 2 };
  }
  if (chave.startsWith(PREFIXO_PRODUCAO)) { escrever('Chave de PRODUÇÃO recusada. Este roteiro só fala com o sandbox. Nenhuma chamada foi feita.'); return { codigo: 2 }; }
  if (!chave.startsWith(PREFIXO_SANDBOX) || /\s/.test(chave) || chave.length > 300) {
    escrever('A chave não parece do sandbox do Asaas (precisa começar por $aact_hmlg_, sem espaços). No PowerShell, um $ entre aspas duplas some: use aspas simples ou Read-Host. Nenhuma chamada foi feita.');
    return { codigo: 2 };
  }

  const agora = op.agora ?? (() => new Date());
  const raiz = op.raiz ?? raizPadrao;
  const modo: Relatorio['modo'] = cobranca !== null ? 'COBRANCA' : confirmado ? 'CRIACAO' : 'LEITURA';
  const estado: Estado = { passo: '', chamadas: 0, posts: 0, postsBloqueados: 0, valorQr: null, obs: [] };
  const rede = redeVigiada(op.fetch ?? ((url, init) => fetch(url, init)), confirmado, estado);
  // Ambiente mínimo e próprio: nunca o process.env (nada de .env nem de chave de outro serviço); SANDBOX permitido fora do deploy production.
  const envAdaptador = { NODE_ENV: 'development', PIX_PROVEDOR_TIMEOUT_MS: String(TEMPO_LIMITE_MS) };
  const p: ProvedorPix = criarProvedorAsaas({ ambiente: 'SANDBOX', credencial: chave, fetch: rede, env: envAdaptador });
  const adaptador: PassoAdaptador[] = [];
  const avisos: string[] = [];
  const x: Extras = { modo };
  const relatorio: Relatorio = { quando: agora().toISOString(), modo, base: BASE_SANDBOX, chamadas: 0, posts: 0, postsBloqueados: 0, adaptador, observacoes: estado.obs, itens: [], avisos };

  async function passo<T>(nome: string, fn: () => Promise<T>, detalhe?: (v: T) => string): Promise<T | string> {
    estado.passo = nome;
    try {
      const v = await fn();
      adaptador.push({ passo: nome, resultado: 'OK', ...(detalhe ? { detalhe: detalhe(v) } : {}) });
      return v;
    } catch (e) {
      const erro = nomeDoErro(e);
      adaptador.push({ passo: nome, resultado: erro });
      return erro;
    }
  }
  const cabecalhos = () => ({ access_token: chave, 'content-type': 'application/json', 'user-agent': 'kidmais-manager' });
  async function cru(nome: string, caminho: string) {
    estado.passo = nome;
    try {
      const r = await rede(BASE_SANDBOX + caminho, { method: 'GET', headers: cabecalhos(), redirect: 'error', cache: 'no-store' });
      void r.body?.cancel().catch(() => undefined);
    } catch { /* a observação já guardou o erro */ }
  }

  escrever(`Asaas SANDBOX (${HOST_SANDBOX}), modo ${modo}. A chave não é exibida.`);
  // O id da carteira não vai para o relatório: só se as duas leituras deram o mesmo.
  const c1 = await passo('conta() 1', () => p.conta(), () => 'carteira lida');
  const c2 = await passo('conta() 2', () => p.conta(), (v) => (v === c1 ? 'mesmo id da 1ª' : 'id diferente da 1ª'));
  x.carteiraEstavel = adaptador[0].resultado === 'OK' && adaptador[1].resultado === 'OK' ? c1 === c2 : null;
  const chaveAtiva = await passo('temChavePixAtiva()', () => p.temChavePixAtiva(), (v) => String(v));
  x.chaveAtiva = chaveAtiva;

  if (modo === 'LEITURA') {
    await cru('GET /customers?cpfCnpj (fictício, só leitura)', `/customers?cpfCnpj=${gerarCpfFicticio()}&offset=0&limit=100`);
    await passo('buscarPorReferencia(UUID novo)', () => p.buscarPorReferencia(randomUUID()), (v) => `${v.length} cobrança(s)`);
    avisos.push('Sem --confirmo-sandbox: ficaram de fora a criação de cliente e de cobrança, o QR, a leitura pelo id e as devoluções (itens 1, 5, 6, 7, 9 e 12).');
  }

  if (modo === 'CRIACAO') {
    if (chaveAtiva !== true) {
      avisos.push(chaveAtiva === false
        ? 'A conta de teste não tem chave Pix ativa: crie uma chave Pix aleatória no painel do sandbox e rode de novo. Nada foi criado.'
        : `Não deu para saber se há chave Pix ativa (${String(chaveAtiva)}): nada foi criado.`);
    } else {
      const cpf = gerarCpfFicticio();
      const cli1 = await passo('garantirCliente 1', () => p.garantirCliente({ nome: NOME_CLIENTE, cpfCnpj: cpf }), (v) => v);
      const cli2 = await passo('garantirCliente 2 (reutilização)', () => p.garantirCliente({ nome: NOME_CLIENTE, cpfCnpj: cpf }), (v) => v);
      const ok1 = adaptador.at(-2)?.resultado === 'OK';
      const ok2 = adaptador.at(-1)?.resultado === 'OK';
      x.clienteReutilizado = ok1 && ok2 ? cli1 === cli2 : null;
      if (ok1 && typeof cli1 === 'string') {
        relatorio.criado = { cliente: cli1 };
        const referencia = randomUUID();
        const cob = await passo('criarCobranca (R$ 5,00, vence amanhã)', () => p.criarCobranca({ cliente: cli1, valorCentavos: VALOR_CENTAVOS,
          vencimento: amanha(agora()), descricao: 'Teste iA.Fest Sandbox', referencia }), (v) => `${v.id} ${v.status} ${v.billingType}`);
        if (typeof cob === 'object') {
          relatorio.criado.cobranca = cob.id;
          x.get = await passo('consultar(id)', () => p.consultar(cob.id), (v) => `${v.status} ${v.billingType}`);
          x.busca = await passo('buscarPorReferencia', () => p.buscarPorReferencia(referencia), (v) => `${v.length} cobrança(s)`);
          await passo('devolucoes(id)', () => p.devolucoes(cob.id), (v) => String(v));
          estado.valorQr = VALOR_CENTAVOS;
          const qr = await passo('qrCode(id)', () => p.qrCode(cob.id, VALOR_CENTAVOS), (v) => `QR lido${v.expiraEm ? ', com validade' : ', sem validade'}`);
          x.qr = typeof qr === 'object' ? 'OK' : qr;
        }
      }
    }
  }

  if (modo === 'COBRANCA' && cobranca !== null) {
    const id = cobranca;
    const g = await passo('consultar(id)', () => p.consultar(id), (v) => `${v.status} ${v.billingType}`);
    x.get = g;
    if (typeof g === 'object' && g.referencia && UUID_PIX.test(g.referencia)) {
      const ref = g.referencia;
      x.busca = await passo('buscarPorReferencia', () => p.buscarPorReferencia(ref), (v) => `${v.length} cobrança(s)`);
      await passo('devolucoes(id)', () => p.devolucoes(id), (v) => String(v));
      estado.passo = 'observar+decidir (funções reais)';
      try {
        const reais = await carregarReais(raiz);
        const pr = reais.criarProvedorAsaas({ ambiente: 'SANDBOX', credencial: chave, fetch: rede, env: envAdaptador });
        const quando = agora();
        const linha = { id: ref, empresa_id: 'roteiro', conexao_id: 'roteiro', pagamento_id: 'roteiro', parcela_id: 'roteiro',
          valor_centavos: String(g.valorCentavos), vencimento: g.vencimento, id_externo: id, copia_e_cola: 'qr', estado: 'ATIVA',
          motivo_cancelamento: null, recebimento_id: null, criado_em: new Date(quando.getTime() - 86_400_000).toISOString(),
          parcela_vencimento: g.vencimento, expira_em: null, acordada_em: null, sem_conclusao_desde: null, avisos_ligados: '0' };
        const d = reais.decidir(reais.observada(linha), await reais.observar(pr, linha), quando);
        x.decisao = { acao: d.acao, ...('evidencias' in d ? { evidencias: d.evidencias.slice(0, 10) } : {}) };
        adaptador.push({ passo: 'observar+decidir (funções reais)', resultado: 'OK', detalhe: d.acao });
      } catch (e) {
        x.decisao = { erro: nomeDoErro(e) };
        adaptador.push({ passo: 'observar+decidir (funções reais)', resultado: nomeDoErro(e) });
      }
      relatorio.decisao = x.decisao;
    } else if (typeof g === 'object') avisos.push('A cobrança não tem externalReference em UUID (não foi criada por este roteiro): observar+decidir não rodou.');
  }

  relatorio.itens = avaliar(estado.obs, x);
  relatorio.chamadas = estado.chamadas;
  relatorio.posts = estado.posts;
  relatorio.postsBloqueados = estado.postsBloqueados;

  escrever('');
  escrever('Passos pelo adaptador:');
  for (const a of adaptador) escrever(`  ${a.passo.padEnd(40)} ${a.resultado}${a.detalhe ? '  ' + a.detalhe : ''}`);
  escrever('');
  escrever(' nº  resultado   item / o que foi visto');
  for (const i of relatorio.itens) escrever(`${String(i.n).padStart(3)}  ${i.resultado.padEnd(10)}  ${i.titulo}: ${i.visto}`);
  escrever('');
  escrever(`Chamadas: ${estado.chamadas} (POST ${estado.posts}${estado.postsBloqueados ? `, ${estado.postsBloqueados} POST bloqueado(s) sem --confirmo-sandbox` : ''}).`);
  for (const a of avisos) escrever(a);
  if (relatorio.criado?.cobranca) {
    escrever(`Cobrança criada no sandbox: ${relatorio.criado.cobranca} (cliente ${relatorio.criado.cliente}).`);
    escrever('Para ver a cobrança PAGA: confirme o recebimento dela no painel do sandbox e rode de novo com --cobranca ' + relatorio.criado.cobranca + ' (só lê).');
  }

  const dir = op.dirRelatorio ?? resolve(raiz, '..', 'ambientes-locais', 'pix-asaas-sandbox-relatorios');
  mkdirSync(dir, { recursive: true });
  const nome = relatorio.quando.replace(/[:.]/g, '-') + '-' + modo.toLowerCase() + '.json';
  const caminhoRelatorio = join(dir, nome);
  writeFileSync(caminhoRelatorio, JSON.stringify(relatorio, null, 2) + '\n', { flag: 'wx' });
  escrever(`Relatório: ${caminhoRelatorio}`);
  return { codigo: 0, relatorio, caminhoRelatorio };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  executarRoteiro({ env: { ASAAS_SANDBOX_API_KEY: process.env.ASAAS_SANDBOX_API_KEY }, argv: process.argv.slice(2) })
    .then((r) => { process.exitCode = r.codigo; })
    .catch((e: unknown) => { console.error('Falha inesperada: ' + nomeDoErro(e)); process.exitCode = 1; });
}
