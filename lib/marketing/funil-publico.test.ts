import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { carregarModulo } from '../acessos/teste-carregador.ts';
import {
  ETAPAS_FUNIL_PUBLICO, ROTULO_GLOBAL, configuracaoFunilPublico, contarDaLista, dataCivilValida, ehEmpresaLegada, janelaDoSite,
  montarFunilPublico, resolverPeriodoFunil, valoresDaEmpresa, type ConfiguracaoFunilPublico,
} from './funil-publico.ts';
import { COTA_EMPRESA, COTA_PROCESSO, CORPO_MAX, JANELA_COTA_MS, cabecalhosUmami, criarLeitorUmami, lerCorpoLimitado, validarLinhas } from './funil-publico-umami.ts';
import { larguraBarra, referenciaDasBarras } from './funil-publico-barras.ts';
import { SQL_ACEITES, SQL_COMPROVANTES, SQL_PEDIDOS } from './funil-publico-banco.ts';

const EMPRESA_A = '11111111-1111-4111-8111-111111111111';
const EMPRESA_B = '22222222-2222-4222-8222-222222222222';
const SITE = 'ef81b44a-d04e-4e42-9265-0d7aadbe7683';
const CHAVE = 'umami_chave-secreta-de-teste-0123456789';
const ENV_OK = { UMAMI_API_URL: 'http://localhost:3300/api', UMAMI_API_KEY: CHAVE, UMAMI_FUNIL_WEBSITE_ID: SITE, UMAMI_FUNIL_MEDICAO_DESDE: '2026-11-01' };
const ETAPAS = ETAPAS_FUNIL_PUBLICO.map((e) => e.etapa);

// ---------------------------------------------------------------- configuração

test('configuração: falta ou valor inválido em qualquer variável desliga o funil', () => {
  assert.ok(configuracaoFunilPublico(ENV_OK));
  for (const k of Object.keys(ENV_OK) as Array<keyof typeof ENV_OK>) {
    assert.equal(configuracaoFunilPublico({ ...ENV_OK, [k]: undefined }), null, `sem ${k}`);
    assert.equal(configuracaoFunilPublico({ ...ENV_OK, [k]: '' }), null, `${k} vazio`);
  }
  assert.equal(configuracaoFunilPublico({ ...ENV_OK, UMAMI_FUNIL_WEBSITE_ID: 'nao-e-uuid' }), null);
  assert.equal(configuracaoFunilPublico({ ...ENV_OK, UMAMI_FUNIL_MEDICAO_DESDE: '2026-02-30' }), null);
  assert.equal(configuracaoFunilPublico({ ...ENV_OK, UMAMI_API_KEY: 'curta' }), null);
  assert.equal(configuracaoFunilPublico({ ...ENV_OK, UMAMI_API_KEY: 'tem espaco no meio' }), null);
});

test('configuração: a chave só vai para a lista fechada de bases (Cloud exato; local só na porta 3300 e fora do Render)', () => {
  const base = (url: string, extra: Record<string, string> = {}) => configuracaoFunilPublico({ ...ENV_OK, UMAMI_API_URL: url, ...extra })?.base ?? null;
  assert.equal(base('https://api.umami.is/v1'), 'https://api.umami.is/v1');
  assert.equal(base('https://api.umami.is/v1/'), 'https://api.umami.is/v1');
  assert.equal(base('https://API.umami.is/v1'), 'https://api.umami.is/v1');
  assert.equal(base('http://127.0.0.1:3300/api'), 'http://127.0.0.1:3300/api');
  for (const recusada of [
    'http://localhost:3301/api', 'http://localhost/api', 'http://localhost:3300/', 'http://localhost:3300/outra',
    'https://localhost:3300/api', 'http://10.0.0.5:3300/api', 'http://interno.local:3300/api', 'http://api.umami.is/v1',
    'https://api.umami.is/v2', 'https://api.umami.is.evil.com/v1', 'https://evil.com/api.umami.is/v1', 'https://user:senha@api.umami.is/v1',
    'https://api.umami.is/v1?x=1', 'https://api.umami.is/v1#x', 'ftp://api.umami.is/v1', 'nao e url',
  ]) assert.equal(base(recusada), null, recusada);
  for (const marca of ['RENDER', 'RENDER_SERVICE_ID', 'KIDMAIS_DEPLOY_ENV']) {
    assert.equal(base('http://localhost:3300/api', { [marca]: 'x' }), null, `loopback recusado com ${marca}`);
    assert.equal(base('https://api.umami.is/v1', { [marca]: 'x' }), 'https://api.umami.is/v1');
  }
});

// ---------------------------------------------------------------- período

test('período: padrão só quando ausente; presente e inválido = 400; datas civis estritas', () => {
  assert.deepEqual(resolverPeriodoFunil(null, null, '2026-12-02'), { de: '2026-11-03', ate: '2026-12-02' });
  assert.deepEqual(resolverPeriodoFunil('2026-11-10', null, '2026-12-02'), { de: '2026-11-10', ate: '2026-12-02' });
  for (const [de, ate] of [['2026-02-30', '2026-03-01'], ['', '2026-12-01'], ['2026-12-02', ''], ['ontem', null], ['2026-12-05', '2026-12-01'], ['2020-01-01', '2026-01-01']] as const) {
    assert.throws(() => resolverPeriodoFunil(de, ate, '2026-12-02'), { code: 'PERIODO_INVALIDO', httpStatus: 400 }, `${de}..${ate}`);
  }
  assert.equal(dataCivilValida('2024-02-29'), true);
  assert.equal(dataCivilValida('2026-02-29'), false);
  assert.equal(dataCivilValida('2026-13-01'), false);
});

test('janela do site: dia civil de São Paulo, fim = próxima meia-noite − 1 ms; corte no início da medição', () => {
  const j = janelaDoSite({ de: '2026-12-01', ate: '2026-12-02' }, '2026-11-01');
  assert.equal(j.situacao, 'COMPLETA');
  assert.equal(new Date(j.inicioMs).toISOString(), '2026-12-01T03:00:00.000Z');
  assert.equal(new Date(j.fimMs).toISOString(), '2026-12-03T02:59:59.999Z');
  const virada = janelaDoSite({ de: '2026-12-31', ate: '2026-12-31' }, '2026-11-01');
  if (virada.situacao === 'SEM_COBERTURA') throw new Error('x');
  assert.equal(new Date(virada.fimMs).toISOString(), '2027-01-01T02:59:59.999Z');
  const parcial = janelaDoSite({ de: '2026-10-20', ate: '2026-11-05' }, '2026-11-01');
  assert.equal(parcial.situacao, 'PARCIAL');
  assert.equal(parcial.desde, '2026-11-01');
  assert.equal(new Date(parcial.inicioMs).toISOString(), '2026-11-01T03:00:00.000Z');
  assert.deepEqual(janelaDoSite({ de: '2026-10-01', ate: '2026-10-31' }, '2026-11-01'), { situacao: 'SEM_COBERTURA' });
});

// ---------------------------------------------------------------- empresa e contagem

const LEGADA_ENV = { AGENDA_PUBLICA_EMPRESA_CODIGO: 'buffet-legado', AGENDA_PUBLICA_EMPRESA_ID: EMPRESA_A.toUpperCase() };

test('isolamento: _global só para a legada comprovada; código "kidmais" de outra empresa não recebe o global', () => {
  const legada = { id: EMPRESA_A, codigo: 'buffet-legado', status: 'ATIVA' };
  const outra = { id: EMPRESA_B, codigo: 'kidmais', status: 'ATIVA' };
  assert.deepEqual(valoresDaEmpresa(legada, LEGADA_ENV), ['buffet-legado', ROTULO_GLOBAL]);
  assert.deepEqual(valoresDaEmpresa(outra, LEGADA_ENV), ['kidmais']);
  assert.equal(ehEmpresaLegada({ ...legada, status: 'SUSPENSA' }, LEGADA_ENV), false);
  assert.equal(ehEmpresaLegada({ ...legada, id: EMPRESA_B }, LEGADA_ENV), false, 'código igual, id diferente');
  assert.equal(ehEmpresaLegada(legada, { AGENDA_PUBLICA_EMPRESA_CODIGO: 'buffet-legado' }), false, 'sem id configurado');
  assert.equal(ehEmpresaLegada(legada, { AGENDA_PUBLICA_EMPRESA_ID: EMPRESA_A }), false, 'sem código configurado');
  assert.equal(ehEmpresaLegada({ ...legada, codigo: '_global' }, { ...LEGADA_ENV, AGENDA_PUBLICA_EMPRESA_CODIGO: '_global' }), false);
  assert.deepEqual(valoresDaEmpresa({ id: EMPRESA_B, codigo: null, status: 'ATIVA' }, LEGADA_ENV), []);
  assert.deepEqual(valoresDaEmpresa({ id: EMPRESA_B, codigo: '_global', status: 'ATIVA' }, {}), [], 'rótulo reservado nunca é código');
  const linhas = [{ value: 'kidmais', total: 7 }, { value: '_global', total: 40 }, { value: 'buffet-legado', total: 3 }];
  assert.equal(contarDaLista(linhas, valoresDaEmpresa(legada, LEGADA_ENV)), 43);
  assert.equal(contarDaLista(linhas, valoresDaEmpresa(outra, LEGADA_ENV)), 7);
});

test('contagem: ausente em lista curta = 0; ausente em lista cheia (100) = desconhecido; sem valores = desconhecido', () => {
  const curta = [{ value: 'outro', total: 9 }];
  assert.equal(contarDaLista(curta, ['meu-buffet']), 0);
  assert.equal(contarDaLista([], ['meu-buffet']), 0);
  const cheia = Array.from({ length: 100 }, (_, i) => ({ value: `b${i}`, total: 100 - i }));
  assert.equal(contarDaLista(cheia, ['meu-buffet']), null);
  assert.equal(contarDaLista(cheia, ['b5']), 95, 'presente em lista cheia vale');
  assert.equal(contarDaLista(cheia, ['b5', '_global']), null, 'legada com um dos dois valores cortado: soma desconhecida');
  assert.equal(contarDaLista(curta, []), null);
});

test('montagem: situação, aviso e "—" sem inventar zero', () => {
  const banco = { pedidos: 4, aceites: 2, comprovantes: null };
  const janela = janelaDoSite({ de: '2026-11-10', ate: '2026-11-20' }, '2026-11-01');
  const tudo = Object.fromEntries(ETAPAS.map((e, i) => [e, 10 - i])) as Record<(typeof ETAPAS)[number], number>;
  const ok = montarFunilPublico({ de: '2026-11-10', ate: '2026-11-20' }, janela, tudo, [], banco);
  assert.ok(ok.ligado);
  if (!ok.ligado) return;
  assert.equal(ok.site.situacao, 'OK');
  assert.equal(ok.site.aviso, null);
  assert.deepEqual(ok.etapas.map((e) => [e.etapa, e.site, e.banco, e.temBanco]), [
    ['buffet-visto', 10, null, false], ['data-escolhida', 9, null, false], ['pedido-enviado', 8, 4, true],
    ['pre-reserva-aceita', 7, 2, true], ['comprovante-enviado', 6, null, true]]);
  assert.deepEqual(ok.etapas.map((e) => e.rotuloBanco), [null, null, 'Sistema', 'Sistema', 'Sistema, pedidos com 1º comprovante'],
    'comprovante do sistema diz a unidade (pedido), não "comprovantes"');
  const falha = montarFunilPublico({ de: '2026-11-10', ate: '2026-11-20' }, janela, { ...tudo, 'data-escolhida': null }, ['data-escolhida'], banco);
  assert.ok(falha.ligado && falha.site.situacao === 'PARCIAL' && /não puderam ser lidos/.test(falha.site.aviso ?? ''));
  const sem = montarFunilPublico({ de: '2026-10-01', ate: '2026-10-05' }, janelaDoSite({ de: '2026-10-01', ate: '2026-10-05' }, '2026-11-01'), null, [], banco);
  assert.ok(sem.ligado && sem.site.situacao === 'INDISPONIVEL' && sem.etapas.every((e) => e.site === null) && sem.etapas[2].banco === 4);
  const parcial = montarFunilPublico({ de: '2026-10-20', ate: '2026-11-05' }, janelaDoSite({ de: '2026-10-20', ate: '2026-11-05' }, '2026-11-01'), tudo, [], banco);
  assert.ok(parcial.ligado && parcial.site.situacao === 'PARCIAL' && parcial.site.desde === '2026-11-01');
});

test('montagem (Astra r3 P2): as 5 listas cheias sem o buffet = PARCIAL (lido, mas cortado); as 5 falhando = INDISPONIVEL', () => {
  const banco = { pedidos: 1, aceites: 0, comprovantes: 0 };
  const periodo = { de: '2026-11-10', ate: '2026-11-20' };
  const janela = janelaDoSite(periodo, '2026-11-01');
  const nada = Object.fromEntries(ETAPAS.map((e) => [e, null])) as Record<(typeof ETAPAS)[number], number | null>;
  const cortadas = montarFunilPublico(periodo, janela, nada, [], banco);
  assert.ok(cortadas.ligado);
  if (!cortadas.ligado) return;
  assert.equal(cortadas.site.situacao, 'PARCIAL');
  assert.ok(cortadas.etapas.every((e) => e.site === null), '"—", nunca 0');
  assert.match(cortadas.site.aviso ?? '', /não puderam ser contadas/);
  const falharam = montarFunilPublico(periodo, janela, nada, ETAPAS, banco);
  assert.ok(falharam.ligado && falharam.site.situacao === 'INDISPONIVEL' && /não puderam ser lidos/.test(falharam.site.aviso ?? ''));
  const mistura = montarFunilPublico(periodo, janela, nada, ['buffet-visto', 'data-escolhida'], banco);
  assert.ok(mistura.ligado && mistura.site.situacao === 'PARCIAL', 'parte falhou, parte cortada: houve leitura');
});

test('barras (Astra r3 P3): referência é a 1ª etapa; acima dela fica em 100%; zero e "—" não desenham', () => {
  const ref = referenciaDasBarras([{ site: 5, banco: null }, { site: 3, banco: null }, { site: 2, banco: 10 }]);
  assert.equal(ref, 5);
  assert.equal(larguraBarra(5, ref), 100, 'visitas cheias mesmo com 10 aceites antigos');
  assert.equal(larguraBarra(10, ref), 100, 'acima da referência não passa de 100%');
  assert.equal(larguraBarra(2, ref), 40);
  assert.equal(larguraBarra(0, ref), null);
  assert.equal(larguraBarra(null, ref), null);
  assert.equal(referenciaDasBarras([{ site: null, banco: null }, { site: 4, banco: null }, { site: 1, banco: 8 }]), 8, '1ª desconhecida: maior valor');
  assert.equal(referenciaDasBarras([{ site: 0, banco: null }, { site: 0, banco: null }]), 0);
  assert.equal(larguraBarra(3, 0), null, 'referência zero não desenha');
});

// ---------------------------------------------------------------- banco

test('banco: as três contagens filtram a empresa da sessão e pedidos públicos (CLIENTE); comprovante pelo 1º envio', () => {
  for (const sql of [SQL_PEDIDOS, SQL_ACEITES, SQL_COMPROVANTES]) {
    assert.match(sql, /empresa_id = \$1/);
    assert.match(sql, /origem_fechamento = 'CLIENTE'/);
    assert.match(sql, /America\/Sao_Paulo/);
    assert.match(sql, /\(\$3::date \+ 1\)/, 'fim exclusivo na meia-noite seguinte');
  }
  assert.match(SQL_ACEITES, /f\.empresa_id = a\.empresa_id AND f\.id = a\.fechamento_id/);
  assert.match(SQL_ACEITES, /a\.sequencia = 1/);
  assert.match(SQL_COMPROVANTES, /min\(c\.enviado_em\)[\s\S]*GROUP BY c\.fechamento_id[\s\S]*\) p WHERE p\.primeiro >=/, 'período aplicado depois do 1º envio');
});

// ---------------------------------------------------------------- cliente do Umami

const CFG = configuracaoFunilPublico(ENV_OK) as ConfiguracaoFunilPublico;
type Chamada = { url: string; init: RequestInit };
function fetchFalso(responder: (url: URL) => { status?: number; corpo: unknown } | Promise<never>) {
  const chamadas: Chamada[] = [];
  const f = (async (url: string, init: RequestInit) => {
    chamadas.push({ url, init });
    const r = await responder(new URL(url));
    const texto = typeof r.corpo === 'string' ? r.corpo : JSON.stringify(r.corpo);
    return new Response(texto, { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { f, chamadas };
}
const LISTA = [{ value: 'buffet-a', total: 12 }, { value: 'buffet-b', total: 5 }, { value: '_global', total: 30 }];

test('cliente: 2 buffets no mesmo período = 1 chamada por etapa; cada um recebe só a própria soma; Bearer e parâmetros', async () => {
  const { f, chamadas } = fetchFalso(() => ({ corpo: LISTA }));
  const leitor = criarLeitorUmami({ fetch: f, agora: () => 1_000_000 });
  const a = await leitor.lerFunil(CFG, EMPRESA_A, ['buffet-a'], 1, 2);
  const b = await leitor.lerFunil(CFG, EMPRESA_B, ['buffet-b'], 1, 2);
  assert.equal(chamadas.length, 5);
  assert.deepEqual(Object.values(a.site), [12, 12, 12, 12, 12]);
  assert.deepEqual(Object.values(b.site), [5, 5, 5, 5, 5]);
  assert.ok(!JSON.stringify([a, b]).includes('buffet-b') || !JSON.stringify(a).includes('buffet-b'), 'nada da lista vaza');
  assert.equal(JSON.stringify(a).includes('buffet-b'), false);
  const u = new URL(chamadas[0].url);
  assert.equal(`${u.origin}${u.pathname}`, `http://localhost:3300/api/websites/${SITE}/event-data/values`);
  assert.deepEqual(Object.fromEntries(u.searchParams), { startAt: '1', endAt: '2', eventName: 'buffet-visto', propertyName: 'empresa' });
  assert.equal((chamadas[0].init.headers as Record<string, string>).Authorization, `Bearer ${CHAVE}`);
  assert.equal(chamadas[0].init.redirect, 'error');
  assert.equal(chamadas[0].init.cache, 'no-store');
  assert.deepEqual(chamadas.map((c) => new URL(c.url).searchParams.get('eventName')), ETAPAS);
});

test('cliente: chamadas iguais em voo são uma só; validade 5 min com hoje no período, 60 min no passado', async () => {
  let agora = 10_000_000;
  let soltar: () => void = () => {};
  const { f, chamadas } = fetchFalso(() => new Promise((ok) => { soltar = () => ok({ corpo: LISTA } as never); }) as never);
  const leitor = criarLeitorUmami({ fetch: f, agora: () => agora });
  const p1 = leitor.lerEtapa(CFG, EMPRESA_A, 'buffet-visto', 1, agora + 1);
  const p2 = leitor.lerEtapa(CFG, EMPRESA_B, 'buffet-visto', 1, agora + 1);
  soltar();
  await Promise.all([p1, p2]);
  assert.equal(chamadas.length, 1);
  agora += 4 * 60_000;
  await leitor.lerEtapa(CFG, EMPRESA_A, 'buffet-visto', 1, 10_000_001);
  assert.equal(chamadas.length, 1, 'ainda válido');
  agora += 2 * 60_000;
  const p3 = leitor.lerEtapa(CFG, EMPRESA_A, 'buffet-visto', 1, 10_000_001);
  soltar(); await p3;
  assert.equal(chamadas.length, 2, 'aberto expira em 5 min');
  const p4 = leitor.lerEtapa(CFG, EMPRESA_A, 'data-escolhida', 1, 2);
  soltar(); await p4;
  agora += 59 * 60_000;
  await leitor.lerEtapa(CFG, EMPRESA_A, 'data-escolhida', 1, 2);
  assert.equal(chamadas.length, 3, 'passado vale 60 min');
});

test('cliente: falha fica 60 s em cache, só o código vai ao log, nunca a chave, a URL ou o corpo', async () => {
  let agora = 5_000_000;
  const logs: string[] = [];
  const { f, chamadas } = fetchFalso(() => ({ status: 401, corpo: { error: `token ${CHAVE} inválido` } }));
  const leitor = criarLeitorUmami({ fetch: f, agora: () => agora, registrar: (c) => logs.push(c) });
  const r = await leitor.lerEtapa(CFG, EMPRESA_A, 'buffet-visto', 1, 2);
  assert.deepEqual(r, { ok: false, codigo: 'UMAMI_HTTP_401' });
  await leitor.lerEtapa(CFG, EMPRESA_A, 'buffet-visto', 1, 2);
  assert.equal(chamadas.length, 1);
  agora += 61_000;
  await leitor.lerEtapa(CFG, EMPRESA_A, 'buffet-visto', 1, 2);
  assert.equal(chamadas.length, 2);
  assert.deepEqual(logs, ['UMAMI_HTTP_401', 'UMAMI_HTTP_401']);
  assert.equal(JSON.stringify([r, logs]).includes(CHAVE), false);
});

test('cliente: formato errado, corpo grande, JSON inválido, rede e timeout viram códigos; contrato é só {value,total}', async () => {
  const caso = async (responder: Parameters<typeof fetchFalso>[0]) => criarLeitorUmami({ fetch: fetchFalso(responder).f, registrar: () => {} }).lerEtapa(CFG, EMPRESA_A, 'buffet-visto', 1, 2);
  assert.deepEqual(await caso(() => ({ corpo: { data: [] } })), { ok: false, codigo: 'UMAMI_FORMATO' });
  assert.deepEqual(await caso(() => ({ corpo: [{ value: 'a', total: '3' }] })), { ok: false, codigo: 'UMAMI_FORMATO' });
  assert.deepEqual(await caso(() => ({ corpo: [{ value: 'a', total: -1 }] })), { ok: false, codigo: 'UMAMI_FORMATO' });
  assert.deepEqual(await caso(() => ({ corpo: '{nao json' })), { ok: false, codigo: 'UMAMI_FORMATO' });
  assert.deepEqual(await caso(() => ({ corpo: 'x'.repeat(1_000_001) })), { ok: false, codigo: 'UMAMI_CORPO_GRANDE' });
  // Astra r3 P2: 500.001 "é" = 500.001 unidades UTF-16, mas 1.000.002 bytes em UTF-8.
  assert.deepEqual(await caso(() => ({ corpo: JSON.stringify(['é'.repeat(500_000)]) })), { ok: false, codigo: 'UMAMI_CORPO_GRANDE' });
  assert.deepEqual(await caso(() => Promise.reject(new TypeError('fetch failed'))), { ok: false, codigo: 'UMAMI_REDE' });
  assert.deepEqual(await caso(() => ({ status: 429, corpo: [] })), { ok: false, codigo: 'UMAMI_HTTP_429' });
  assert.deepEqual(validarLinhas([{ value: 'a', total: 3 }]), [{ value: 'a', total: 3 }]);
  assert.deepEqual(validarLinhas([{ value: 'a', total: 3, grandTotal: 9 }]), [{ value: 'a', total: 3 }]);
  const lento = criarLeitorUmami({ registrar: () => {}, fetch: ((_: string, init: RequestInit) => new Promise((_ok, falhar) => {
    init.signal?.addEventListener('abort', () => falhar(new DOMException('abortado', 'AbortError')));
  })) as unknown as typeof fetch });
  const t = test.mock.timers; t.enable({ apis: ['setTimeout'] });
  try {
    const p = lento.lerEtapa(CFG, EMPRESA_A, 'buffet-visto', 1, 2);
    t.tick(5_000);
    assert.deepEqual(await p, { ok: false, codigo: 'UMAMI_TIMEOUT' });
  } finally { t.reset(); }
});

test('corpo (Astra r3 P2): sem Content-Length, conta bytes e cancela o stream ao passar do teto', async () => {
  let lidos = 0;
  let cancelado = false;
  const infinito = new ReadableStream<Uint8Array>({
    pull(c) { lidos += 64_000; c.enqueue(new Uint8Array(64_000).fill(32)); },
    cancel() { cancelado = true; },
  });
  assert.equal(await lerCorpoLimitado(new Response(infinito), CORPO_MAX), null);
  assert.ok(cancelado, 'stream cancelado');
  assert.ok(lidos <= CORPO_MAX + 2 * 64_000, 'parou logo depois do teto: ' + lidos);
  assert.equal(await lerCorpoLimitado(new Response('[{"value":"ação","total":1}]'), CORPO_MAX), '[{"value":"ação","total":1}]');
  assert.equal(await lerCorpoLimitado(new Response('é'.repeat(3)), 6), 'ééé', 'exatamente no teto passa');
  assert.equal(await lerCorpoLimitado(new Response('é'.repeat(3)), 5), null);
  const fatiado = new ReadableStream<Uint8Array>({ start(c) { const b = new TextEncoder().encode('ação'); c.enqueue(b.slice(0, 2)); c.enqueue(b.slice(2)); c.close(); } });
  assert.equal(await lerCorpoLimitado(new Response(fatiado), CORPO_MAX), 'ação', 'caractere partido entre pedaços');
  const leitor = criarLeitorUmami({ registrar: () => {}, fetch: (async () => new Response(new ReadableStream<Uint8Array>({
    pull(c) { c.enqueue(new Uint8Array(100_000).fill(32)); },
  }), { status: 200 })) as unknown as typeof fetch });
  assert.deepEqual(await leitor.lerEtapa(CFG, EMPRESA_A, 'buffet-visto', 1, 2), { ok: false, codigo: 'UMAMI_CORPO_GRANDE' });
});

test('cotas (Astra r3 P3): o registro por empresa vence junto da janela; recusa pela cota global não deixa rastro', async () => {
  let agora = 70_000_000;
  const { f } = fetchFalso(() => ({ corpo: LISTA }));
  const leitor = criarLeitorUmami({ fetch: f, agora: () => agora, registrar: () => {} });
  for (let i = 0; i < 5; i++) await leitor.lerFunil(CFG, String(i).repeat(8) + '-1111-4111-8111-111111111111', ['x'], 10 + i, 20);
  assert.equal(leitor._estado.uso.length, COTA_PROCESSO, 'nunca passa do teto do processo');
  assert.equal(new Set(leitor._estado.uso.map((u) => u.empresaId)).size, 4, 'a 5ª empresa (recusada pela cota global) não ficou guardada');
  agora += JANELA_COTA_MS + 1;
  await leitor.lerEtapa(CFG, EMPRESA_A, 'buffet-visto', 999, 1000);
  assert.deepEqual(leitor._estado.uso.map((u) => u.empresaId), [EMPRESA_A], 'os registros vencidos saíram com a janela');
});

test('autenticação (Astra r4 P1): Cloud manda x-umami-api-key sem Bearer; base local manda Bearer', async () => {
  const nuvem = configuracaoFunilPublico({ ...ENV_OK, UMAMI_API_URL: 'https://api.umami.is/v1/' }) as ConfiguracaoFunilPublico;
  assert.equal(nuvem.base, 'https://api.umami.is/v1');
  const { f, chamadas } = fetchFalso(() => ({ corpo: LISTA }));
  const leitor = criarLeitorUmami({ fetch: f, agora: () => 5_000_000 });
  await leitor.lerEtapa(nuvem, EMPRESA_A, 'buffet-visto', 1, 2);
  await leitor.lerEtapa(CFG, EMPRESA_A, 'buffet-visto', 1, 2);
  const [h1, h2] = chamadas.map((c) => c.init.headers as Record<string, string>);
  assert.ok(chamadas[0].url.startsWith('https://api.umami.is/v1/websites/'));
  assert.deepEqual(h1, { 'x-umami-api-key': CHAVE, Accept: 'application/json' });
  assert.equal('Authorization' in h1, false);
  assert.deepEqual(h2, { Authorization: 'Bearer ' + CHAVE, Accept: 'application/json' });
  assert.deepEqual(cabecalhosUmami(nuvem), h1);
});

test('erro HTTP (Astra r4 P2): 503 com corpo aberto cancela o stream e devolve UMAMI_HTTP_503', async () => {
  let cancelado = false;
  const leitor = criarLeitorUmami({ registrar: () => {}, fetch: (async () => new Response(new ReadableStream<Uint8Array>({
    pull() { return new Promise(() => {}); },
    cancel() { cancelado = true; },
  }), { status: 503 })) as unknown as typeof fetch });
  assert.deepEqual(await leitor.lerEtapa(CFG, EMPRESA_A, 'buffet-visto', 1, 2), { ok: false, codigo: 'UMAMI_HTTP_503' });
  await new Promise((r) => setImmediate(r));
  assert.ok(cancelado, 'corpo do erro cancelado');
});

test('cotas: empresa A esgota a sua (10/15 s) e B ainda lê as 5 etapas; teto do processo (20/15 s); renova após 15 s', async () => {
  let agora = 50_000_000;
  const { f, chamadas } = fetchFalso(() => ({ corpo: LISTA }));
  const leitor = criarLeitorUmami({ fetch: f, agora: () => agora, registrar: () => {} });
  for (let i = 0; i < 3; i++) await leitor.lerFunil(CFG, EMPRESA_A, ['buffet-a'], 100 + i, 200);
  assert.equal(chamadas.length, COTA_EMPRESA, 'A parou na cota própria');
  const a3 = await leitor.lerFunil(CFG, EMPRESA_A, ['buffet-a'], 100 + 2, 200);
  assert.ok(Object.values(a3.site).every((v) => v === null) && a3.falhou);
  const b = await leitor.lerFunil(CFG, EMPRESA_B, ['buffet-b'], 300, 400);
  assert.deepEqual(Object.values(b.site), [5, 5, 5, 5, 5], 'B não ficou sem as etapas');
  await leitor.lerFunil(CFG, EMPRESA_B, ['buffet-b'], 301, 400);
  assert.equal(chamadas.length, COTA_PROCESSO, 'teto do processo');
  const c = await leitor.lerFunil(CFG, '33333333-3333-4333-8333-333333333333', ['x'], 500, 600);
  assert.ok(Object.values(c.site).every((v) => v === null));
  assert.equal(chamadas.length, COTA_PROCESSO);
  const antes = chamadas.length;
  await leitor.lerFunil(CFG, EMPRESA_A, ['buffet-a'], 100, 200);
  assert.equal(chamadas.length, antes, 'acerto de cache não gasta cota');
  agora += 15_001;
  await leitor.lerFunil(CFG, EMPRESA_A, ['buffet-a'], 999, 1000);
  assert.equal(chamadas.length, antes + 5, 'renovou');
});

// ---------------------------------------------------------------- rota

type Resp = { status: number; json(): Promise<{ ok: boolean; codigo?: string; data?: Record<string, unknown> }> };
function carregarRota(c: { papel?: string; concessoes?: string[]; codigo?: string; fetch?: typeof fetch; log?: string[] } = {}) {
  const log = c.log ?? [];
  let emTransacao = false;
  const tx = { async query(sql: string, p: unknown[] = []) {
    log.push(`${emTransacao ? 'TX' : 'FORA'} ${sql.replace(/\s+/g, ' ').slice(0, 60)} ${JSON.stringify(p)}`);
    if (/FROM marketing_membership_capacidades/.test(sql)) return { rows: (c.concessoes ?? []).map((capacidade) => ({ capacidade })) };
    if (/FROM empresas WHERE id/.test(sql)) return { rows: [{ codigo: c.codigo ?? 'buffet-a', status: 'ATIVA' }] };
    if (/to_regclass/.test(sql)) return { rows: [{ aceites: true, comprovantes: true }] };
    if (/count\(\*\)::int/.test(sql)) return { rows: [{ n: 3 }] };
    return { rows: [] };
  } };
  const tenant = { empresaComprovada: EMPRESA_A, membershipId: 'm', usuarioId: 'u', papelAtual: c.papel ?? 'REPRESENTANTE_AUTORIZADO' };
  const mod = carregarModulo('app/api/admin/marketing/funil-publico/route.ts', {
    'lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({ id: 's', usuario_id: 'u', empresa_ativa_id: EMPRESA_A }) },
    'db/postgres': { db: () => tx, withTransaction: async (w: (t: unknown) => unknown) => w(tx) },
    'saas/provar-tenant': { withTenantTransaction: async (_s: unknown, _e: unknown, w: (t: unknown, te: unknown) => unknown) => {
      emTransacao = true; log.push('BEGIN');
      try { return await w(tx, tenant); } finally { emTransacao = false; log.push('COMMIT'); }
    } },
    'assinatura/recursos-plano': { exigirRecursoPlano: async () => { log.push('PLANO'); } },
    'clientes/services': { isClienteServiceError: (e: { name?: string }) => e?.name === 'ClienteServiceError' },
    'lib/marketing/funil-publico-umami': { leitorUmamiDoProcesso: () => criarLeitorUmami({ fetch: c.fetch, registrar: () => {} }) },
  }) as { GET(r: unknown): Promise<Resp> };
  return { GET: (qs = '') => mod.GET({ nextUrl: new URL(`http://x/api/admin/marketing/funil-publico${qs}`) }), log };
}
async function comEnv<T>(env: Record<string, string | undefined>, f: () => Promise<T>) {
  const antes = { ...process.env };
  for (const k of ['UMAMI_API_URL', 'UMAMI_API_KEY', 'UMAMI_FUNIL_WEBSITE_ID', 'UMAMI_FUNIL_MEDICAO_DESDE', 'RENDER', 'RENDER_SERVICE_ID', 'KIDMAIS_DEPLOY_ENV', 'AGENDA_PUBLICA_EMPRESA_CODIGO', 'AGENDA_PUBLICA_EMPRESA_ID']) delete process.env[k];
  Object.assign(process.env, env);
  try { return await f(); } finally { process.env = antes; }
}

test('rota desligada: guardas normais, { ligado: false }, sem SQL de métricas e sem fetch; sem permissão segue 403', async () => {
  const { f, chamadas } = fetchFalso(() => ({ corpo: LISTA }));
  await comEnv({ ...ENV_OK, UMAMI_API_URL: 'http://localhost:3301/api' }, async () => {
    const r = carregarRota({ fetch: f });
    const resp = await r.GET('?de=2026-11-01&ate=2026-11-30');
    assert.equal(resp.status, 200);
    assert.deepEqual((await resp.json()).data, { ligado: false });
    assert.ok(r.log.includes('PLANO'), 'plano conferido');
    assert.equal(r.log.some((l) => /empresas|fechamentos|to_regclass/.test(l)), false);
    assert.equal(chamadas.length, 0, 'destino recusado = zero chamadas');
    const negado = await carregarRota({ papel: 'ADMINISTRATIVO', fetch: f }).GET();
    assert.equal(negado.status, 403);
  });
});

test('rota ligada: empresa só da sessão, rede só depois do COMMIT, resposta sem lista, chave nem website', async () => {
  const log: string[] = [];
  const { f, chamadas } = fetchFalso(() => { log.push('FETCH'); return { corpo: LISTA }; });
  await comEnv(ENV_OK, async () => {
    const r = carregarRota({ fetch: f, log });
    const resp = await r.GET(`?de=2026-11-01&ate=2026-11-30&empresaId=${EMPRESA_B}&empresa=buffet-b&codigo=buffet-b`);
    const corpo = await resp.json();
    assert.equal(resp.status, 200);
    const d = corpo.data as { ligado: boolean; etapas: Array<{ site: number; banco: number | null }> };
    assert.equal(d.ligado, true);
    assert.deepEqual(d.etapas.map((e) => e.site), [12, 12, 12, 12, 12], 'soma só buffet-a');
    assert.deepEqual(d.etapas.map((e) => e.banco), [null, null, 3, 3, 3]);
    const texto = JSON.stringify(corpo);
    for (const proibido of ['buffet-a', 'buffet-b', '_global', CHAVE, SITE, 'localhost:3300']) assert.equal(texto.includes(proibido), false, proibido);
    assert.ok(log.indexOf('COMMIT') < log.indexOf('FETCH'), 'nenhum fetch dentro da transação');
    assert.equal(log.filter((l) => l.startsWith('FORA')).length, 0, 'nenhum SQL fora da transação');
    for (const l of log.filter((x) => /fechamentos|empresas/.test(x))) assert.ok(l.includes(EMPRESA_A) && !l.includes(EMPRESA_B), l);
    assert.equal(chamadas.length, 5);
  });
});

test('rota ligada: data inválida = 400 antes de SQL de métricas e de rede; período antes da medição = sem rede', async () => {
  const { f, chamadas } = fetchFalso(() => ({ corpo: LISTA }));
  await comEnv(ENV_OK, async () => {
    const r = carregarRota({ fetch: f });
    const resp = await r.GET('?de=2026-02-30&ate=2026-03-02');
    assert.equal(resp.status, 400);
    assert.equal(r.log.some((l) => /fechamentos|to_regclass/.test(l)), false);
    const antes = await carregarRota({ fetch: f }).GET('?de=2026-10-01&ate=2026-10-31');
    const d = (await antes.json()).data as { site: { situacao: string } };
    assert.equal(d.site.situacao, 'INDISPONIVEL');
    assert.equal(chamadas.length, 0);
  });
});

// ---------------------------------------------------------------- contrato com o produtor

test('contrato: nomes das etapas e rótulo global iguais aos do produtor (lib/analytics/umami-publico.ts), quando existir', (t) => {
  const arquivo = 'lib/analytics/umami-publico.ts';
  if (!existsSync(arquivo)) { t.skip('produtor ainda não está neste checkout'); return; }
  const fonte = readFileSync(arquivo, 'utf8');
  const bloco = /const EVENTOS = \{([\s\S]*?)\n\};/.exec(fonte)?.[1] ?? '';
  const nomes = [...bloco.matchAll(/^\s*"([a-z-]+)":/gm)].map((m) => m[1]);
  for (const e of ETAPAS) assert.ok(nomes.includes(e), `evento ${e} no produtor`);
  assert.match(fonte, new RegExp(`EMPRESA_GLOBAL = "${ROTULO_GLOBAL}"`));
  assert.match(fonte, /empresa/);
});
