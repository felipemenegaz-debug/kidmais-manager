import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarModulo } from '../../acessos/teste-carregador.ts';
import type { DbExecutor } from '../../db/contracts.ts';
import * as credencial from './credencial.ts';
import { processarCiclo } from './fila.ts';
import * as graph from './graph.ts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const PIXEL = '123456789012';

class ErroApi extends Error {
  readonly code: string;
  readonly httpStatus: number;
  constructor(code: string, mensagem: string, httpStatus: number) {
    super(mensagem);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

test('POST de aba antiga recusa outra empresa mesmo quando as duas configurações estão na versão zero', async () => {
  let empresaAtiva = A;
  let gravacoes = 0;
  const tx = { async query(sql: string, params: unknown[]) {
    if (sql.includes('to_regclass')) return { rows: [{ ok: true }] };
    if (sql.includes('INSERT INTO meta_capi_configuracoes')) {
      assert.equal(params[0], B);
      gravacoes++;
      return { rows: [{ versao: 1 }] };
    }
    return { rows: [] };
  } } as unknown as DbExecutor;

  const rota = carregarModulo('app/api/admin/configuracoes/meta/route.ts', {
    'lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({}) },
    'lib/http/api-response': {
      jsonNoStore: (body: unknown) => Response.json(body),
      apiErrorResponse: (erro: ErroApi) => Response.json({ codigo: erro.code }, { status: erro.httpStatus }),
    },
    'lib/saas/provar-tenant': {
      exigirGestaoNoTenant: () => {},
      withTenantTransaction: async (_sessao: unknown, _empresa: unknown, fn: (conexao: DbExecutor, tenant: unknown) => unknown) =>
        fn(tx, { empresaComprovada: empresaAtiva, usuarioId: A }),
    },
    'lib/comercial/pacotes-admin': { PacoteAdminError: ErroApi },
    'lib/perfil/reautenticacao': { exigirReautenticacaoPerfil: () => {} },
    'lib/clientes/repositories/auditoria.repository': { registrarAuditoria: async () => {} },
    'lib/marketing/meta/fila': { painelMeta: async () => null },
  }) as { GET: (req: Request) => Promise<Response>; POST: (req: Request) => Promise<Response> };

  const url = 'http://admin.falso/api/admin/configuracoes/meta';
  const get = async () => (await (await rota.GET(new Request(url))).json()).data;
  const post = (empresaId: string, versao: number) => rota.POST(new Request(url, {
    method: 'POST', body: JSON.stringify({ empresaId, versao, pixelId: '123456789012', codigoTeste: null, ligado: false }),
  }));

  const abaA = await get();
  assert.equal(abaA.empresaId, A);
  empresaAtiva = B;
  const abaB = await get();
  assert.equal(abaB.empresaId, B);
  assert.equal(abaA.versao, 0);
  assert.equal(abaB.versao, abaA.versao);
  const conflito = await post(abaA.empresaId, abaA.versao);
  assert.equal(conflito.status, 409);
  assert.deepEqual(await conflito.json(), { codigo: 'META_EMPRESA' });
  assert.equal(gravacoes, 0);
  const salvo = await post(abaB.empresaId, abaB.versao);
  assert.equal(salvo.status, 200);
  assert.equal((await salvo.json()).data.empresaId, B);
  assert.equal(gravacoes, 1);
});

const NOVO_PIXEL = '999999';
const TOKEN = 'token-sintetico-guardado';
const NOVO_TOKEN = 'token-sintetico-novo';
const ENV = { META_CAPI_CREDENTIAL_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'), META_CAPI_CREDENTIAL_KEY_VERSION: '1' };

function cenarioConfiguracao(responder?: typeof fetch) {
  const inicio = new Date('2026-12-02T12:30:00Z');
  const reinicio = new Date('2026-12-03T12:30:00Z');
  const linha = {
    ligado: true, pixel_id: PIXEL, token_salvo_em: inicio, ligado_em: inicio as Date | null,
    codigo_teste: null as string | null, ativacao: 1, versao: 1,
    varrido_em: inicio.toISOString(), erro_credencial: 'HTTP_400:META_190' as string | null,
  };
  let cifrado: Parameters<typeof credencial.decifrarTokenMeta>[0] = credencial.cifrarTokenMeta(TOKEN, A, ENV);
  let transacaoAberta = false;
  let versaoConcorrente = false;
  let gravacoes = 0;
  const auditorias: unknown[] = [];
  const pedidos: Request[] = [];
  const chamadas: string[] = [];
  const pendente = { id: '1', ativacao: linha.ativacao, tem_consentimento: true };
  const descartes: unknown[][] = [];
  let posse: unknown;
  let apagarTokenConcorrente = false;
  const tx = { async query(sql: string, valores: unknown[] = []) {
    assert.equal(transacaoAberta, true);
    if (sql.includes('to_regclass')) return { rows: [{ ok: true }] };
    if (sql.includes('SELECT token_cifrado AS cifrado')) {
      // Outra aba desliga e apaga o token entre a leitura da versão e a do token.
      if (apagarTokenConcorrente) { linha.versao++; linha.ligado = false; }
      return { rows: valores[1] === linha.versao ? [cifrado] : [] };
    }
    if (sql.includes('SELECT pixel_id, token_cifrado')) {
      return { rows: [{ ...linha, token_cifrado: cifrado.cifrado }] };
    }
    if (sql.includes('SELECT pixel_id')) {
      assert.doesNotMatch(sql, /token_cifrado/);
      return { rows: [{ ...linha }] };
    }
    if (sql.includes('UPDATE meta_capi_configuracoes SET')) {
      const reinicia = '($10 AND (NOT ligado OR pixel_id IS DISTINCT FROM $3 OR NOT $4))';
      for (const trecho of [
        `ligado_em = CASE WHEN NOT $10 THEN NULL WHEN ${reinicia} THEN clock_timestamp() ELSE ligado_em END`,
        `ativacao = CASE WHEN ${reinicia} THEN ativacao + 1 ELSE ativacao END`,
        `varrido_em = CASE WHEN ${reinicia} THEN '-infinity'::timestamptz ELSE varrido_em END`,
        `erro_credencial = CASE WHEN $10 AND NOT ${reinicia} THEN erro_credencial END`,
        'WHERE empresa_id = $1 AND versao = $2',
      ]) assert.ok(sql.includes(trecho), trecho);
      assert.equal(valores[1], linha.versao);
      const [, , pixel, manter, novoCifrado, iv, tag, versaoChave, codigo, ligado] = valores as
        [string, number, string, boolean, Buffer, Buffer, Buffer, number, string | null, boolean];
      const reiniciar = ligado && (!linha.ligado || pixel !== linha.pixel_id || !manter);
      if (reiniciar) {
        linha.ativacao++;
        linha.varrido_em = '-infinity';
      }
      if (!ligado || reiniciar) linha.erro_credencial = null;
      linha.ligado_em = ligado ? (reiniciar ? reinicio : linha.ligado_em) : null;
      if (!manter) cifrado = { cifrado: novoCifrado, iv, tag, versao: versaoChave };
      linha.ligado = ligado;
      linha.pixel_id = pixel;
      linha.codigo_teste = codigo;
      linha.versao++;
      gravacoes++;
      chamadas.push('gravar');
      return { rows: [{ versao: linha.versao }] };
    }
    if (sql.includes('CROSS JOIN LATERAL')) return { rows: [{ empresa_id: A }] };
    if (sql.includes('SET posse_ate = clock_timestamp()')) {
      posse = valores[1];
      return { rows: [pendente] };
    }
    if (sql.includes("SET estado='DESCARTADO'")) {
      assert.equal(valores[1], posse);
      descartes.push(valores);
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('set_config') || sql.includes('ORDER BY varrido_em')) return { rows: [] };
    assert.fail(sql);
  } } as unknown as DbExecutor;
  async function transacao<T>(fn: (db: DbExecutor) => Promise<T>) {
    assert.equal(transacaoAberta, false);
    transacaoAberta = true;
    try { return await fn(tx); } finally { transacaoAberta = false; }
  }
  const deps: graph.DependenciasGraph = {
    ...graph.dependenciasGraph({}), base: 'http://graph.falso', tempoLimiteMs: 20,
    fetch: async (url, init) => {
      assert.equal(transacaoAberta, false);
      assert.equal(init?.method, 'GET');
      pedidos.push(new Request(url, init));
      chamadas.push('conferir');
      if (versaoConcorrente) linha.versao++;
      return responder ? responder(url, init) : Response.json({
        id: new URL(String(url)).pathname.split('/').at(-1), name: '  Conjunto de teste  ',
      });
    },
  };
  const rota = carregarModulo('app/api/admin/configuracoes/meta/route.ts', {
    'lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({}) },
    'lib/http/api-response': {
      jsonNoStore: (body: unknown) => Response.json(body),
      apiErrorResponse: (erro: ErroApi) => {
        assert.ok(erro instanceof ErroApi);
        return Response.json({ codigo: erro.code, erro: erro.message }, { status: erro.httpStatus });
      },
    },
    'lib/saas/provar-tenant': {
      exigirGestaoNoTenant: () => {},
      withTenantTransaction: (_sessao: unknown, _empresa: unknown, fn: (db: DbExecutor, tenant: unknown) => Promise<unknown>) =>
        transacao((db) => fn(db, { empresaComprovada: A, usuarioId: B })),
    },
    'lib/comercial/pacotes-admin': { PacoteAdminError: ErroApi },
    'lib/perfil/reautenticacao': { exigirReautenticacaoPerfil: () => {
      assert.equal(transacaoAberta, true);
      chamadas.push('senha');
    } },
    'lib/clientes/repositories/auditoria.repository': { registrarAuditoria: async (dados: unknown) => { auditorias.push(dados); } },
    'lib/marketing/meta/credencial': {
      ...credencial,
      chaveMetaDisponivel: () => credencial.chaveMetaDisponivel(ENV),
      cifrarTokenMeta: (token: string, empresa: string) => credencial.cifrarTokenMeta(token, empresa, ENV),
      decifrarTokenMeta: (token: typeof cifrado, empresa: string) => credencial.decifrarTokenMeta(token, empresa, ENV),
    },
    'lib/marketing/meta/fila': { painelMeta: async () => null },
    'lib/marketing/meta/graph': { ...graph, dependenciasGraph: () => deps, modoEnvio: () => deps.modo },
  }) as { GET: (req: Request) => Promise<Response>; POST: (req: Request) => Promise<Response> };
  const url = 'http://admin.falso/api/admin/configuracoes/meta';
  const post = (mudancas: object = {}) => rota.POST(new Request(url, { method: 'POST', body: JSON.stringify({
    empresaId: A, versao: linha.versao, pixelId: linha.pixel_id, codigoTeste: linha.codigo_teste, ligado: linha.ligado, ...mudancas,
  }) }));
  return {
    linha, inicio, reinicio, pedidos, chamadas, descartes, auditorias, transacao, deps, post,
    get: () => rota.GET(new Request(url)), gravacoes: () => gravacoes,
    simularGravacaoConcorrente: () => { versaoConcorrente = true; },
    simularApagarTokenConcorrente: () => { apagarTokenConcorrente = true; },
  };
}

test('com a integração ligada, código de teste e gravação sem mudanças preservam a ativação; ID ou token novo reinicia', async () => {
  const c = cenarioConfiguracao();
  assert.equal((await c.get()).status, 200);
  assert.equal(c.pedidos.length, 0);
  for (const mudancas of [{ codigoTeste: 'TEST01' }, {}]) {
    assert.equal((await c.post(mudancas)).status, 200);
    assert.equal(c.linha.ativacao, 1);
    assert.equal(c.linha.ligado_em, c.inicio);
    assert.equal(c.linha.erro_credencial, 'HTTP_400:META_190');
    assert.equal(c.linha.varrido_em, c.inicio.toISOString());
  }
  // 09/12/2026: mesmo ID e token guardado não reconferem com a Meta.
  assert.equal(c.pedidos.length, 0);

  const troca = await c.post({ pixelId: NOVO_PIXEL });
  assert.equal(troca.status, 200);
  const json = await troca.json();
  assert.equal(json.data.modo, 'SIMULADO');
  assert.deepEqual(json.data.conjuntoDeDados, { nome: 'Conjunto de teste' });
  assert.equal(c.linha.pixel_id, NOVO_PIXEL);
  assert.equal(c.linha.ativacao, 2);
  assert.equal(c.linha.ligado_em, c.reinicio);
  assert.equal(c.linha.varrido_em, '-infinity');
  assert.equal(c.linha.erro_credencial, null);

  let envios = 0;
  const ciclo = await processarCiclo({
    transacao: c.transacao, env: ENV,
    graph: { ...c.deps, modo: 'REAL', fetch: async () => { envios++; return Response.json({ events_received: 1 }); } },
  });
  assert.equal(ciclo.descartados, 1);
  assert.equal(ciclo.enviados, 0);
  assert.equal(envios, 0);
  assert.equal(c.descartes[0][2], 'ATIVACAO_ENCERRADA');

  c.linha.erro_credencial = 'HTTP_401';
  assert.equal((await c.post({ token: NOVO_TOKEN })).status, 200);
  assert.equal(c.linha.ativacao, 3);
  assert.equal(c.linha.erro_credencial, null);
  assert.equal(c.pedidos[0].headers.get('authorization'), `Bearer ${TOKEN}`);
  assert.equal(c.pedidos[1].headers.get('authorization'), `Bearer ${NOVO_TOKEN}`);
  assert.doesNotMatch(JSON.stringify([json, c.auditorias]), /token-sintetico/);

  assert.equal((await c.post({ ligado: false })).status, 200);
  assert.equal(c.pedidos.length, 2);
  assert.equal(c.linha.ligado_em, null);
  assert.equal(c.linha.ativacao, 3);
});

test('recusas definitivas da Graph deixam a configuração e a auditoria intactas', async () => {
  for (const [resposta, codigo, mensagem] of [
    [Response.json({ error: { code: 100, message: TOKEN } }, { status: 400 }), 'META_PIXEL_INVALIDO', /não use o ID do portfólio/],
    [Response.json({ error: { code: 190, message: TOKEN } }, { status: 400 }), 'META_TOKEN_RECUSADO', /Meta recusou o token/],
    [Response.json({ id: PIXEL, name: TOKEN }), 'META_PIXEL_INVALIDO', /não use o ID do portfólio/],
  ] as const) {
    const c = cenarioConfiguracao(async () => resposta);
    const recusa = await c.post({ pixelId: '1989559187960126' });
    assert.equal(recusa.status, 422);
    const json = await recusa.json();
    assert.equal(json.codigo, codigo);
    assert.match(json.erro, mensagem);
    assert.doesNotMatch(JSON.stringify(json), /token-sintetico/);
    assert.deepEqual(c.chamadas, ['senha', 'conferir']);
    assert.equal(c.gravacoes(), 0);
    assert.deepEqual(c.auditorias, []);
    assert.equal(c.linha.versao, 1);
    assert.equal(c.linha.pixel_id, PIXEL);
  }
});

test('ligada, com o mesmo ID e o token guardado, apagar o código de teste salva mesmo se a Meta negar a leitura do conjunto (09/12)', async () => {
  const c = cenarioConfiguracao(async () => Response.json({ error: { code: 100, message: TOKEN } }, { status: 400 }));
  c.linha.codigo_teste = 'TEST16260';
  const resposta = await c.post({ codigoTeste: null });
  assert.equal(resposta.status, 200);
  assert.equal(c.pedidos.length, 0);
  assert.deepEqual(c.chamadas, ['senha', 'gravar']);
  assert.equal(c.linha.codigo_teste, null);
  assert.equal(c.linha.ativacao, 1);
  assert.equal(c.linha.pixel_id, PIXEL);

  // Desligar e ligar de novo volta a conferir, e a recusa definitiva continua bloqueando.
  assert.equal((await c.post({ ligado: false })).status, 200);
  const religar = await c.post({ ligado: true });
  assert.equal(religar.status, 422);
  assert.equal((await religar.json()).codigo, 'META_PIXEL_INVALIDO');
  assert.equal(c.pedidos.length, 1);
});

test('rede, tempo, 5xx e limite permitem salvar fora da transação de validação, com aviso', async () => {
  for (const responder of [
    async () => { throw new Error(TOKEN); },
    async (_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    }),
    async () => Response.json({ error: { code: 190, message: TOKEN } }, { status: 503 }),
    async () => Response.json({ error: { code: 190, error_subcode: 2446079, message: TOKEN } }, { status: 403 }),
  ] satisfies typeof fetch[]) {
    const c = cenarioConfiguracao(responder);
    const resposta = await c.post({ pixelId: NOVO_PIXEL });
    assert.equal(resposta.status, 200);
    const json = await resposta.json();
    assert.equal(json.data.aviso, 'Não foi possível conferir com a Meta agora; a configuração foi salva.');
    assert.equal(json.data.conjuntoDeDados, undefined);
    assert.doesNotMatch(JSON.stringify([json, c.auditorias]), /token-sintetico/);
    assert.deepEqual(c.chamadas, ['senha', 'conferir', 'gravar']);
    assert.equal(c.gravacoes(), 1);
    assert.equal(c.linha.pixel_id, NOVO_PIXEL);
  }
});

test('versão alterada durante a conferência impede a gravação e a auditoria', async () => {
  const c = cenarioConfiguracao();
  c.simularGravacaoConcorrente();
  const resposta = await c.post({ pixelId: NOVO_PIXEL });
  assert.equal(resposta.status, 409);
  assert.equal((await resposta.json()).codigo, 'META_VERSAO');
  assert.deepEqual(c.chamadas, ['senha', 'conferir']);
  assert.equal(c.gravacoes(), 0);
  assert.deepEqual(c.auditorias, []);
});

test('versão alterada durante uma conferência recusada devolve META_VERSAO, não a recusa da Meta', async () => {
  const c = cenarioConfiguracao(async () => Response.json({ error: { code: 100, message: TOKEN } }, { status: 400 }));
  c.simularGravacaoConcorrente();
  const resposta = await c.post({ pixelId: '1989559187960126' });
  assert.equal(resposta.status, 409);
  assert.equal((await resposta.json()).codigo, 'META_VERSAO');
  assert.deepEqual(c.chamadas, ['senha', 'conferir']);
  assert.equal(c.gravacoes(), 0);
  assert.deepEqual(c.auditorias, []);
  assert.equal(c.linha.pixel_id, PIXEL);
});

test('token apagado por outra aba entre as leituras devolve META_VERSAO, não META_INCOMPLETA', async () => {
  const c = cenarioConfiguracao();
  c.simularApagarTokenConcorrente();
  // ID novo com o token guardado: é o caminho que ainda lê o token para conferir (09/12).
  const resposta = await c.post({ pixelId: NOVO_PIXEL });
  assert.equal(resposta.status, 409);
  assert.equal((await resposta.json()).codigo, 'META_VERSAO');
  assert.deepEqual(c.chamadas, ['senha']);
  assert.equal(c.gravacoes(), 0);
  assert.deepEqual(c.auditorias, []);
});

test('token colado com quebra de linha interna é recusado antes de consultar a Meta, sem gravar nem reiniciar', async () => {
  const c = cenarioConfiguracao();
  const tokenInvalido = `${NOVO_TOKEN.slice(0, 10)}
${NOVO_TOKEN.slice(10)}`;
  const resposta = await c.post({ token: tokenInvalido });
  assert.equal(resposta.status, 400);
  const json = await resposta.json();
  assert.equal(json.codigo, 'META_TOKEN_INVALIDO');
  assert.ok(!JSON.stringify(json).includes(JSON.stringify(tokenInvalido).slice(1, -1)));
  assert.doesNotMatch(JSON.stringify(json), /token-sintetico/);
  assert.deepEqual(c.chamadas, ['senha']);
  assert.equal(c.pedidos.length, 0);
  assert.equal(c.gravacoes(), 0);
  assert.equal(c.linha.ativacao, 1);
  assert.deepEqual(c.auditorias, []);
});

test('campo errado devolve a mensagem do próprio campo, sem tocar no banco (05/12: e-mail no código de teste)', async () => {
  let consultas = 0;
  const tx = { async query() { consultas++; return { rows: [] }; } } as unknown as DbExecutor;
  const config = carregarModulo('lib/marketing/meta/configuracao.ts', {
    'lib/saas/provar-tenant': { exigirGestaoNoTenant: () => {} },
    'lib/comercial/pacotes-admin': { PacoteAdminError: ErroApi },
    'lib/perfil/reautenticacao': { exigirReautenticacaoPerfil: () => {} },
    'lib/clientes/repositories/auditoria.repository': { registrarAuditoria: async () => {} },
  }) as typeof import('./configuracao.ts');
  const { MENSAGEM_CODIGO_TESTE, MENSAGEM_PIXEL_ID } = await import('./campos.ts');
  const tenant = { empresaComprovada: A, usuarioId: B } as Parameters<typeof config.prepararConfiguracaoMeta>[1];
  const sessao = {} as Parameters<typeof config.prepararConfiguracaoMeta>[2];
  const salvar = (mudancas: object) => config.prepararConfiguracaoMeta(tx, tenant, sessao,
    { empresaId: A, versao: 0, pixelId: PIXEL, codigoTeste: null, ligado: false, ...mudancas }, {});

  await assert.rejects(salvar({ codigoTeste: 'gestao@exemplo.test' }), { code: 'META_DADOS_INVALIDOS', httpStatus: 400, message: MENSAGEM_CODIGO_TESTE });
  await assert.rejects(salvar({ pixelId: 'abc' }), { code: 'META_DADOS_INVALIDOS', httpStatus: 400, message: MENSAGEM_PIXEL_ID });
  // Campos que a pessoa não digita continuam com a mensagem genérica.
  await assert.rejects(salvar({ versao: -1 }), { code: 'META_DADOS_INVALIDOS', httpStatus: 400, message: 'Dados inválidos.' });
  await assert.rejects(salvar({ codigoTeste: 12345 }), { code: 'META_DADOS_INVALIDOS', httpStatus: 400, message: 'Dados inválidos.' });
  await assert.rejects(salvar({ extra: 1 }), { code: 'META_DADOS_INVALIDOS', httpStatus: 400, message: 'Dados inválidos.' });
  assert.equal(consultas, 0);
});
