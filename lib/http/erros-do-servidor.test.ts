// Observabilidade 6a: cada funil de erro do servidor registra o erro sanitizado (nunca o `detail` do pg com e-mail),
// mantém prefixo e referência na linha, e devolve a mesma resposta de antes.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { format } from 'node:util';
import ts from 'typescript';
import * as errosDoServidor from './erros-do-servidor.ts';
import { linhaDoErroDaRequisicao, PREFIXO_ERRO_DA_REQUISICAO } from './erros-do-servidor.ts';
import { carregarModulo } from '../acessos/teste-carregador.ts';
import { PacoteAdminError } from '../comercial/pacotes-admin.ts';
import { exportarPacoteCompleto } from '../exportacao/servico.ts';
import { respostaDeErroAtendimento } from '../whatsapp/atendimento/erros.ts';
import { closeDatabasePool, db, observarErrosDoPool } from '../db/postgres.ts';
// Namespace: no código anterior à 6a o export não existia, e cada teste falha sozinho em vez de o arquivo não carregar.
import * as instrumentacao from '../../instrumentation.ts';

const req = createRequire(import.meta.url);
const { NextRequest } = req('next/server') as typeof import('next/server');
// Pelo namespace: no código anterior à r2 estes exports não existiam, e cada teste falha sozinho.
const { copiaSeguraDoErro, protegerConsoleDeErros, registrarFalhaDeServico, ROTA_SEM_MODELO } = errosDoServidor as Partial<typeof errosDoServidor> as typeof errosDoServidor;
const EMAIL = 'fulano@exemplo.com';
const erroDoPg = () => Object.assign(new Error('duplicate key value violates unique constraint "clientes_email_uk"'), {
  name: 'error', code: '23505', detail: `Key (email)=(${EMAIL}) already exists.`, where: `contexto ${EMAIL}`, hint: EMAIL, internalQuery: `SELECT '${EMAIL}'`,
  schema: 'public', table: 'clientes', constraint: 'clientes_email_uk',
});

/** Captura console.error e console.warn como o Node os imprimiria (util.format), para ver o que de fato iria ao log. */
function capturar(t: TestContext) {
  const linhas: string[] = [];
  for (const nivel of ['error', 'warn'] as const) t.mock.method(console, nivel, (...args: unknown[]) => { linhas.push(format(...args)); });
  return linhas;
}
function semDadoDoPg(linhas: string[]) {
  assert.ok(linhas.length > 0, 'registrou');
  for (const linha of linhas) {
    assert.ok(!linha.includes(EMAIL), `e-mail do detail no log: ${linha}`);
    assert.ok(!/Key \(email\)|already exists|internalQuery|\n\s+at /.test(linha), `objeto cru no log: ${linha}`);
    assert.match(linha, /"codigo":"23505"/, 'o SQLSTATE continua no log');
    assert.match(linha, /"restricao":"clientes_email_uk"/, 'a restrição continua no log');
  }
}

/** Carrega um arquivo real transpilado, com dublês por especificador; o sanitizador é o de verdade. */
function carregar(arquivo: string, dubles: Record<string, unknown>) {
  const exports: Record<string, unknown> = {};
  const code = ts.transpileModule(readFileSync(arquivo, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const nenhum = new Proxy({}, { get: () => function falso() { return false; } });
  new Function('require', 'exports', code)((nome: string) => {
    if (nome in dubles) return dubles[nome];
    if (/erros-do-servidor(\.ts)?$/.test(nome)) return errosDoServidor;
    if (nome === 'next/server' || nome === 'zod') return req(nome);
    return nenhum;
  }, exports);
  return exports;
}
async function corpo(r: Response) { return { status: r.status, cache: r.headers.get('cache-control'), json: await r.json() }; }

test('apiErrorResponse: 500 com referência na resposta e na mesma linha do log, sem o detail', async (t) => {
  const linhas = capturar(t);
  const { apiErrorResponse } = carregar('lib/http/api-response.ts', {}) as { apiErrorResponse: (e: unknown) => Response };
  const r = await corpo(apiErrorResponse(erroDoPg()));
  assert.equal(r.status, 500);
  assert.equal(r.cache, 'no-store');
  assert.match(r.json.referencia, /^[0-9A-F]{8}$/);
  assert.deepEqual(r.json, { ok: false, erro: `Erro interno ao processar a solicitação. Código de referência: ${r.json.referencia}.`, codigo: 'ERRO_INTERNO', referencia: r.json.referencia });
  semDadoDoPg(linhas);
  assert.equal(linhas.length, 1);
  assert.ok(linhas[0].startsWith(`[Kidmais CRM API] erro não tratado (ref ${r.json.referencia}) {`), linhas[0]);
});

test('pagamentos: mesmo 500 de antes e log sanitizado', async (t) => {
  const linhas = capturar(t);
  const { erroPagamentoApi } = carregar('lib/http/pagamentos-api.ts', {}) as { erroPagamentoApi: (e: unknown) => Response };
  const r = await corpo(erroPagamentoApi(erroDoPg()));
  assert.deepEqual(r, { status: 500, cache: 'no-store', json: { ok: false, erro: 'Não foi possível processar Pagamentos agora.', codigo: 'ERRO_PAGAMENTO' } });
  semDadoDoPg(linhas);
  assert.ok(linhas[0].startsWith('[Kidmais Pagamentos API] erro não tratado {'), linhas[0]);
});

test('contrato público: mesmo 500 de antes e log sanitizado', async (t) => {
  const linhas = capturar(t);
  const { erroContratoPublico } = carregar('app/api/contratos/route-utils.ts', {}) as { erroContratoPublico: (e: unknown) => Response };
  const erro = Object.assign(erroDoPg(), { code: '22001' });
  const r = await corpo(erroContratoPublico(erro));
  assert.deepEqual(r, { status: 500, cache: 'no-store', json: { ok: false, erro: 'Não foi possível processar o Contrato agora.', codigo: 'ERRO_CONTRATO_PUBLICO' } });
  assert.ok(linhas.length === 1 && !linhas[0].includes(EMAIL) && linhas[0].startsWith('[Kidmais Contrato Público] erro não tratado {'), linhas[0]);
  assert.match(linhas[0], /"codigo":"22001"/);
});

test('identidade (confirmar código): mesmo 500 de antes e log sanitizado', async (t) => {
  const linhas = capturar(t);
  const { POST } = carregar('app/api/identidade/confirmar-codigo/route.ts', {
    '@/lib/area-familia/http': { limitarRotaPublicaNoBanco: async () => null },
    '@/lib/area-familia/limites': { LIMITES: {} },
    '@/lib/identidade/services': { criarIdentityServiceComAmbiente: () => ({ confirmarCodigo: async () => { throw erroDoPg(); } }), isIdentityServiceError: () => false },
  }) as { POST: (r: unknown) => Promise<Response> };
  const pedido = { json: async () => ({ validacaoId: '11111111-1111-4111-8111-111111111111', codigo: '123456' }) };
  const r = await corpo(await POST(pedido));
  assert.deepEqual(r, { status: 500, cache: 'no-store', json: { ok: false, erro: 'Não foi possível confirmar a validação agora.', codigo: 'ERRO_CONFIRMAR_VALIDACAO' } });
  semDadoDoPg(linhas);
  assert.ok(linhas[0].startsWith('[Kidmais Identidade API] erro não tratado ao confirmar código {'), linhas[0]);
});

test('atendimento: falha inesperada passa a ser registrada (sanitizada); resposta igual; recusa de negócio não registra', (t) => {
  const linhas = capturar(t);
  assert.deepEqual(respostaDeErroAtendimento(erroDoPg()), {
    status: 503, corpo: { ok: false, erro: 'Atendimento indisponível ou acesso não autorizado. Confira a configuração do piloto.', codigo: 'ATENDIMENTO_INDISPONIVEL' },
  });
  semDadoDoPg(linhas);
  assert.equal(linhas.length, 1);
  assert.ok(linhas[0].startsWith('[Atendimento WhatsApp] falha na rota do painel {'), linhas[0]);
  assert.equal(respostaDeErroAtendimento(new Error('ATENDIMENTO_DESATUALIZADO')).status, 409);
  assert.equal(respostaDeErroAtendimento(new Error('ATENDIMENTO_ACESSO_NEGADO')).status, 403);
  assert.equal(linhas.length, 1, 'recusa de negócio não vira linha de erro');
});

test('pool principal: nasce com ouvinte de error; conexão que cai vira aviso sanitizado, sem exceção', async (t) => {
  const linhas = capturar(t);
  const antes = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://ninguem@127.0.0.1:1/descartavel';
  try {
    db(); // só cria o pool (não conecta)
    const pool = (globalThis as { __kidmaisPgPool?: { listenerCount(e: string): number; emit(e: string, x: unknown): boolean } }).__kidmaisPgPool!;
    assert.equal(pool.listenerCount('error'), 1, 'o pool principal tem ouvinte de error');
    assert.doesNotThrow(() => pool.emit('error', erroDoPg()), 'sem ouvinte, emit("error") lançaria');
    semDadoDoPg(linhas);
    assert.ok(linhas[0].startsWith('[db] conexão parada do pool principal caiu {'), linhas[0]);
  } finally {
    await closeDatabasePool();
    if (antes === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = antes;
  }
  // O aviso que lança não derruba: o ouvinte o engole.
  const falso = { ouvinte: null as null | ((e: Error) => void), on(_e: 'error', o: (e: Error) => void) { this.ouvinte = o; } };
  observarErrosDoPool(falso, () => { throw new Error('aviso quebrado'); });
  assert.doesNotThrow(() => falso.ouvinte!(new Error('x')));
});

test('onRequestError do instrumentation.ts: prefixo fixo, digest, método, MODELO da rota (nunca o caminho concreto), tipo e erro sanitizado', async (t) => {
  const linhas = capturar(t);
  const erro = Object.assign(erroDoPg(), { digest: '1234567890' });
  const { onRequestError } = instrumentacao as Partial<typeof instrumentacao>;
  assert.equal(typeof onRequestError, 'function', 'instrumentation.ts exporta onRequestError');
  const contexto = { routerKind: 'App Router', routePath: '/api/convites/publico/[token]', routeType: 'route', revalidateReason: undefined } as const;
  // Segmento curto, e-mail codificado no caminho, query e cabeçalhos: nada disso pode aparecer.
  for (const path of ['/api/convites/publico/ab12?email=x', '/api/convites/ana%40exemplo.com', `/api/convites/publico/abcdefghijklmnopqrstuvwxyz0123?email=${EMAIL}&cpf=12345678909`]) {
    await onRequestError!(erro, { path, method: 'POST', headers: { cookie: 'sessao=segredo' } }, contexto);
  }
  semDadoDoPg(linhas);
  assert.equal(linhas.length, 3);
  for (const linha of linhas) {
    assert.ok(linha.startsWith(`${PREFIXO_ERRO_DA_REQUISICAO} {`), linha);
    const dados = JSON.parse(linha.slice(PREFIXO_ERRO_DA_REQUISICAO.length + 1));
    assert.deepEqual({ ...dados, erro: undefined }, { digest: '1234567890', metodo: 'POST', rota: '/api/convites/publico/[token]', tipo: 'route', erro: undefined });
    assert.equal(dados.erro.codigo, '23505');
    assert.ok(!/segredo|cpf=|12345678909|abcdefghijklmnop|ab12|ana%40|exemplo\.com|caminho/.test(linha), `sem caminho concreto, query nem cabeçalhos: ${linha}`);
  }
  // Sem modelo de rota: marcador fixo, nunca o caminho.
  linhas.length = 0;
  await onRequestError!(erro, { path: '/api/convites/ana%40exemplo.com', method: 'GET', headers: {} }, { ...contexto, routePath: undefined as never });
  assert.equal(JSON.parse(linhas[0].slice(PREFIXO_ERRO_DA_REQUISICAO.length + 1)).rota, ROTA_SEM_MODELO);
  assert.ok(!linhas[0].includes('ana'), linhas[0]);
  // Nunca lança, nem com entrada estranha.
  assert.doesNotThrow(() => linhaDoErroDaRequisicao(new Proxy({}, { get() { throw new Error('boom'); } }), null as never, undefined as never));
});

test('cópia segura do erro: mesmo protótipo, nome, código, digest e marca do React; mensagem mascarada; sem detail/where; original intacto', () => {
  const original = Object.assign(erroDoPg(), { digest: 'abc123', $$typeof: Symbol.for('react.postpone') });
  original.message = `falhou para ${EMAIL} e 98765 4321`;
  const copia = copiaSeguraDoErro(Object.assign(original, { cause: Object.assign(new Error(`causa ${EMAIL}`), { detail: EMAIL }) }));
  assert.ok(copia instanceof Error);
  assert.equal(Object.getPrototypeOf(copia), Object.getPrototypeOf(original));
  assert.equal((copia as { $$typeof?: symbol }).$$typeof, Symbol.for('react.postpone'), 'o filtro de postpone do Next continua reconhecendo');
  const impresso = format(copia);
  assert.ok(!impresso.includes(EMAIL) && !impresso.includes('98765') && !/detail|where|hint|internalQuery/.test(impresso), impresso);
  assert.match(impresso, /code: '23505'/);
  assert.match(impresso, /constraint: 'clientes_email_uk'/);
  assert.match(impresso, /digest: 'abc123'/);
  assert.match(impresso, /\n\s+at /, 'os quadros da pilha (arquivo:linha) ficam');
  assert.equal((original as { detail?: string }).detail, `Key (email)=(${EMAIL}) already exists.`, 'o original não é mutado');
  const agregado = copiaSeguraDoErro(new AggregateError([erroDoPg(), `texto ${EMAIL}`], 'varios'));
  assert.ok(!format(agregado).includes(EMAIL), format(agregado));
  const hostil = Object.defineProperty(new Error('x'), 'message', { get() { throw new Error('boom'); } });
  assert.doesNotThrow(() => copiaSeguraDoErro(hostil));
  assert.doesNotThrow(() => copiaSeguraDoErro(new Proxy(new Error('x'), { getPrototypeOf() { throw new Error('boom'); } })));
});

test('proteção do console: Error vira cópia segura em error/warn/log/info; texto passa igual; uma vez só; nunca lança', () => {
  const saida: unknown[][] = [];
  const falso = {
    error: (...a: unknown[]) => { saida.push(a); }, warn: (...a: unknown[]) => { saida.push(a); },
    log: (...a: unknown[]) => { saida.push(a); }, info: (...a: unknown[]) => { saida.push(a); },
  };
  assert.equal(protegerConsoleDeErros(falso), true);
  const embrulhado = falso.error;
  assert.equal(protegerConsoleDeErros(falso), false, 'segunda chamada (hot reload) não embrulha de novo');
  assert.equal(falso.error, embrulhado);
  const erro = erroDoPg();
  for (const metodo of ['error', 'warn', 'log', 'info'] as const) falso[metodo]('⨯', erro, 'texto', 7);
  assert.equal(saida.length, 4);
  for (const args of saida) {
    assert.equal(args[0], '⨯');
    assert.notEqual(args[1], erro);
    assert.deepEqual(args.slice(2), ['texto', 7]);
    assert.ok(!format(...args).includes(EMAIL), format(...args));
  }
  assert.equal(erro.detail, `Key (email)=(${EMAIL}) already exists.`, 'o erro original continua igual para quem o tratar');
  const hostil = new Proxy(new Error('x'), { getPrototypeOf() { throw new Error('boom'); }, get() { throw new Error('boom'); } });
  assert.doesNotThrow(() => falso.error(hostil));
  assert.doesNotThrow(() => protegerConsoleDeErros(new Proxy({}, { get() { throw new Error('boom'); } }) as never));
  // register(): só no runtime node, sem ouvinte novo no processo.
  const fonte = readFileSync('instrumentation.ts', 'utf8');
  const register = fonte.slice(fonte.indexOf('export async function register()'));
  assert.ok(register.indexOf("if (process.env.NEXT_RUNTIME !== 'nodejs') return;") < register.indexOf('protegerConsoleDeErros();'), 'só no runtime node');
  assert.doesNotMatch(fonte, /uncaughtException|unhandledRejection'|process\.on\(/);
});

/** Processo filho com os ouvintes REAIS do Next instalado e um DatabaseError do pg-protocol com e-mail no detail/where. */
const CENARIO_DO_NEXT = `
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const raiz = process.argv[1];
const req = createRequire(path.join(raiz, 'package.json'));
req('next/dist/server/node-environment');
req('next/dist/server/node-environment-extensions/process-error-handlers').installProcessErrorHandlers(false);
const log = req('next/dist/build/output/log');
const { DatabaseError } = req('pg-protocol');
if (process.argv[2] === 'protegido') (await import(pathToFileURL(path.join(raiz, 'lib/http/erros-do-servidor.ts')).href)).protegerConsoleDeErros();
function erroPg() {
  const e = new DatabaseError('duplicate key value violates unique constraint "clientes_email_uk"', 0, 'error');
  return Object.assign(e, { severity: 'ERROR', code: '23505', detail: 'Key (email)=(ana.vazou@example.com) already exists.', schema: 'public', table: 'clientes', constraint: 'clientes_email_uk', where: 'SQL ana.vazou@example.com' });
}
Promise.reject(erroPg());
setTimeout(() => {
  log.error(erroPg());
  console.error(erroPg());
  setTimeout(() => { throw erroPg(); }, 10);
  setTimeout(() => { console.log('VIVO'); }, 60);
}, 30);
`;

test('processo com os ouvintes reais do Next: rejeição, log do erro de requisição e exceção não capturada saem sem o e-mail; saída do processo igual', () => {
  const rodar = (modo: string) => {
    const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', CENARIO_DO_NEXT, process.cwd(), modo], {
      encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production' }, timeout: 30_000,
    });
    return { status: r.status, saida: `${r.stdout}\n${r.stderr}` };
  };
  const cru = rodar('cru');
  assert.ok(cru.saida.includes('ana.vazou@example.com'), `sem a proteção o Next imprime o detail (a reprodução vale): ${cru.saida}`);
  const protegido = rodar('protegido');
  assert.ok(!protegido.saida.includes('ana.vazou'), protegido.saida);
  assert.equal(protegido.status, cru.status, 'mesmo código de saída');
  assert.equal(protegido.status, 0);
  for (const r of [cru, protegido]) assert.match(r.saida, /VIVO/, 'o processo sobrevive igual');
  assert.match(protegido.saida, /unhandledRejection: error: duplicate key value violates unique constraint "clientes_email_uk"/);
  assert.equal(protegido.saida.match(/code: '23505'/g)?.length, 4, 'as quatro linhas do Next continuam, com o SQLSTATE');
});

test('erro de serviço 5xx (FALHA_ENVIO_OTP 503 no receber-por-email): uma linha sanitizada; status, corpo e cabeçalhos iguais', async (t) => {
  const linhas = capturar(t);
  class ErroIdentidade extends Error {
    code = 'FALHA_ENVIO_OTP'; httpStatus = 503; details = { causa: `provedor recusou ${EMAIL}` };
  }
  const { POST } = carregar('app/api/identidade/receber-por-email/route.ts', {
    '@/lib/identidade/services': {
      criarIdentityServiceComAmbiente: () => ({ receberCodigoPorEmail: async () => { throw new ErroIdentidade(`Não foi possível enviar o código para ${EMAIL}.`); } }),
      isIdentityServiceError: (e: unknown) => e instanceof ErroIdentidade,
    },
    '@/lib/http/limite-publico': { limitarPublico: async () => null },
    '@/lib/area-familia/http': { limitarRotaPublicaNoBanco: async () => null },
    '@/lib/area-familia/limites': { LIMITES: {} },
  }) as { POST: (r: unknown) => Promise<Response> };
  const resposta = await POST(new NextRequest('https://local.test/api/identidade/receber-por-email', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ validacaoId: '11111111-1111-4111-8111-111111111111' }),
  }));
  assert.equal(resposta.status, 503);
  assert.deepEqual([...resposta.headers], [['cache-control', 'no-store'], ['content-type', 'application/json']]);
  assert.deepEqual(await resposta.json(), { ok: false, erro: `Não foi possível enviar o código para ${EMAIL}.`, codigo: 'FALHA_ENVIO_OTP' });
  assert.equal(linhas.length, 1);
  assert.ok(linhas[0].startsWith('[Kidmais Identidade API] falha de serviço (status 503) {'), linhas[0]);
  assert.match(linhas[0], /"codigo":"FALHA_ENVIO_OTP"/);
  assert.ok(!linhas[0].includes(EMAIL), linhas[0]);
  // 4xx é recusa de negócio: não vira linha; e o registro de serviço que lança não muda a resposta.
  registrarFalhaDeServico('[x]', new Error('y'), 429);
  registrarFalhaDeServico('[x]', new Error('y'), undefined);
  assert.equal(linhas.length, 1);
});

test('apiErrorResponse: erro de serviço 5xx registra; 4xx não; resposta igual', async (t) => {
  const linhas = capturar(t);
  class Erro5xx extends Error { code = 'INDISPONIVEL'; httpStatus = 503; details = null; }
  const { apiErrorResponse } = carregar('lib/http/api-response.ts', {
    '../clientes/services': { isClienteServiceError: (e: unknown) => e instanceof Erro5xx },
  }) as { apiErrorResponse: (e: unknown) => Response };
  const r = await corpo(apiErrorResponse(Object.assign(new Erro5xx(`fora do ar para ${EMAIL}`), { detail: EMAIL })));
  assert.equal(r.status, 503);
  assert.equal(linhas.length, 1);
  assert.ok(linhas[0].startsWith('[Kidmais CRM API] falha de serviço (status 503) {') && !linhas[0].includes(EMAIL), linhas[0]);
  const quatro = Object.assign(new Erro5xx('recusado'), { httpStatus: 409 });
  assert.equal(apiErrorResponse(quatro).status, 409);
  assert.equal(linhas.length, 1, '4xx não registra');
});

const pedidoJson = (url: string, corpoDoPedido: unknown, metodo = 'POST') => new NextRequest(`https://local.test${url}`, {
  method: metodo, headers: { 'Content-Type': 'application/json' }, ...(metodo === 'GET' ? {} : { body: JSON.stringify(corpoDoPedido) }),
});
const falhaDoPg = async () => { throw erroDoPg(); };
const DOCUMENTO = '00000000191';
const real = (arquivo: string) => carregarModulo(arquivo, {});
class ErroDeDisponibilidade extends Error { code = 'HORARIO_INDISPONIVEL'; httpStatus = 409; }
const FECHAMENTO = {
  identidadeTipo: 'NOVO_CLIENTE', dataFesta: '2026-11-14', horarioBase: 'almoco', ajusteHorario: '0', horarioInicio: '12:00', horarioFim: '16:00',
  statusDisponibilidade: 'disponivel', convidadosPagantes: 40, buffetDefinicao: 'depois', adicionaisSelecionados: [], valorCombinado: '4500,00',
  formaPagamento: 'pix_avista', nomeCliente: 'Cliente Sintético', cpf: DOCUMENTO, email: 'cliente@buffet.test', cep: '70000000',
  logradouro: 'Rua Sintética', numero: '1', bairro: 'Centro', cidade: 'Brasília', uf: 'DF', nomeAniversariante: 'Aniversariante', idadeAniversariante: 6,
  pacote: 'P_9F2C4E1A7B3D4C5E8F6A0B1C2D3E4F5A',
};
function dublesDoFechamento(caso: { revalidar: () => Promise<unknown>; buscar: () => Promise<unknown>; criar: () => Promise<unknown> }) {
  return {
    '@/lib/fechamentos/comercial-schema': real('lib/fechamentos/comercial-schema.ts'),
    '@/lib/fechamentos/comercial-input': real('lib/fechamentos/comercial-input.ts'),
    '@/lib/comercial/pacotes-v1': real('lib/comercial/pacotes-v1.ts'),
    '@/lib/marketing/meta/clique': real('lib/marketing/meta/clique.ts'),
    '@/lib/http/limite-publico': { limitarPublico: async () => null },
    '@/lib/comercial/cotacao-publica': {
      codigoEmpresaDoPedido: (u: URL) => u.searchParams.get('empresa') || null,
      escopoCotacaoPublica: async () => ({ empresaId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', estabelecimentoId: null, porCodigo: true }),
    },
    '@/lib/disponibilidade/escopo': { escopoDaEmpresa: async () => ({ estabelecimentoId: 'unidade-1' }) },
    '@/lib/disponibilidade/services': { isAvailabilityServiceError: (e: unknown) => e instanceof ErroDeDisponibilidade, revalidarHorarioSelecionado: caso.revalidar },
    '@/lib/agenda/combinados-publicos': { combinadosPublicos: async () => true },
    '@/lib/comercial/repositories': { buscarPacoteVigenteDaEmpresaPorCodigo: caso.buscar },
    '@/lib/fechamentos/services': { isFechamentoServiceError: () => false, criarFechamentoPublicoComIdentidade: caso.criar },
  };
}
const horarioRevalidado = async () => ({ periodo: { configuracaoId: 'turno-1' }, candidato: { inicio: '12:00', fim: '16:00' } });
const identidadeQueFalha = (metodo: string) => ({
  '@/lib/identidade/services': { criarIdentityServiceComAmbiente: () => ({ [metodo]: falhaDoPg }), consultarCpfPublico: falhaDoPg, isIdentityServiceError: () => false },
  '@/lib/identidade/documento-rota': real('lib/identidade/documento-rota.ts'),
  '@/lib/http/limite-publico': { limitarPublico: async () => null, respostaRecusaPublica: () => assert.fail('o escopo não falha neste cenário') },
  '@/lib/comercial/cotacao-publica': { escopoIdentidadePublica: async () => ({ empresaId: 'e' }) },
});
const semCache = (r: Response) => r.headers.get('cache-control');

/**
 * Cada funil restante, com o mesmo erro sintético do pg: exige a linha, o e-mail do detail ausente e a resposta de antes
 * (status, corpo e cache). Tirar a chamada de log de qualquer funil reprova o caso dele.
 */
const FUNIS: Array<{ nome: string; prefixo: string; rodar: () => Promise<Response | unknown>; status?: number; corpo?: unknown; cache?: string | null }> = [
  {
    nome: 'identidade (consultar CPF)', prefixo: '[Kidmais Identidade API] erro não tratado {', status: 500, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível consultar a identidade agora.', codigo: 'ERRO_CONSULTA_IDENTIDADE' },
    rodar: () => (carregar('app/api/identidade/consultar-cpf/route.ts', identidadeQueFalha('x')).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/identidade/consultar-cpf', { documento: DOCUMENTO })),
  },
  {
    nome: 'identidade (contexto)', prefixo: '[Kidmais Identidade API] erro ao carregar contexto validado {', status: 500, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível carregar o cadastro validado.', codigo: 'ERRO_CONTEXTO_IDENTIDADE' },
    rodar: () => (carregar('app/api/identidade/contexto/route.ts', identidadeQueFalha('resolverClientePorProva')).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/identidade/contexto', { provaToken: 'p'.repeat(40) })),
  },
  {
    nome: 'identidade (solicitar recuperação)', prefixo: '[Kidmais Identidade API] erro ao solicitar recuperação {', status: 500, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível registrar a validação pendente agora.', codigo: 'ERRO_RECUPERACAO_IDENTIDADE' },
    rodar: () => (carregar('app/api/identidade/solicitar-recuperacao/route.ts', identidadeQueFalha('solicitarRecuperacao')).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/identidade/solicitar-recuperacao', { documento: DOCUMENTO })),
  },
  {
    nome: 'identidade (iniciar desafio)', prefixo: '[Kidmais Identidade API] erro não tratado ao iniciar desafio {', status: 500, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível iniciar a validação agora.', codigo: 'ERRO_INICIAR_VALIDACAO' },
    rodar: () => (carregar('app/api/identidade/iniciar-desafio/route.ts', identidadeQueFalha('iniciarDesafio')).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/identidade/iniciar-desafio', { documento: DOCUMENTO, canal: 'WHATSAPP' })),
  },
  {
    nome: 'identidade (receber por e-mail)', prefixo: '[Kidmais Identidade API] erro não tratado ao enviar o código por e-mail {', status: 500, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível enviar o código por e-mail agora.', codigo: 'ERRO_RECEBER_POR_EMAIL' },
    rodar: () => (carregar('app/api/identidade/receber-por-email/route.ts', {
      ...identidadeQueFalha('receberCodigoPorEmail'), '@/lib/area-familia/http': { limitarRotaPublicaNoBanco: async () => null }, '@/lib/area-familia/limites': { LIMITES: {} },
    }).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/identidade/receber-por-email', { validacaoId: '11111111-1111-4111-8111-111111111111' })),
  },
  {
    nome: 'CEP', prefixo: '[Kidmais Endereço API] erro ao consultar CEP {', status: 503, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível consultar o CEP agora. Preencha o endereço manualmente.', codigo: 'SERVICO_CEP_INDISPONIVEL' },
    rodar: () => (carregar('app/api/endereco/consultar-cep/route.ts', {
      '@/lib/endereco/consulta-cep-externa': { consultaCepExternaLigada: () => { throw erroDoPg(); } },
    }).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/endereco/consultar-cep', { cep: '70000-000' })),
  },
  {
    nome: 'disponibilidade', prefixo: '[Kidmais Disponibilidade API] erro não tratado {', status: 500, cache: null,
    corpo: { ok: false, erro: 'Não foi possível consultar a disponibilidade agora. Tente novamente.', codigo: 'ERRO_CONSULTA_DISPONIBILIDADE' },
    rodar: () => (carregar('app/api/disponibilidade/route.ts', {
      '@/lib/http/limite-publico': { limitarPublico: async () => null, carregarEmpresasAtivasPor: async () => [] },
      '@/lib/disponibilidade/limite-consultas': {
        limiteDaDisponibilidade: { entrarPedido: () => ({ executor: () => ({ query: falhaDoPg }), encerrar() {} }) }, consultaCancelada: () => false,
      },
      '@/lib/fechamentos/convidados-consulta': { convidadosDaConsulta: () => undefined },
      '@/lib/agenda/combinados-publicos': { combinadosPublicos: falhaDoPg },
    }).GET as (r: unknown) => Promise<Response>)(pedidoJson('/api/disponibilidade?data=2026-11-14', null, 'GET')),
  },
  {
    nome: 'fechamentos (criação)', prefixo: '[Kidmais Fechamentos API] erro não tratado {', status: 500, cache: null,
    corpo: { ok: false, erro: 'Não foi possível concluir o Fechamento agora.', codigo: 'ERRO_FECHAMENTO' },
    rodar: () => (carregar('app/api/fechamentos/route.ts', dublesDoFechamento({ revalidar: horarioRevalidado, buscar: async () => ({ id: 'pacote-1' }), criar: falhaDoPg }))
      .POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/fechamentos?empresa=buffet-a', FECHAMENTO)),
  },
  {
    // A busca do pacote no diagnóstico não engole mais a falha do banco (antes: .catch(() => null), sem linha).
    nome: 'fechamentos (diagnóstico da preferência)', prefixo: '[Kidmais Fechamentos API] diagnóstico da preferência falhou {', status: 409, cache: null,
    corpo: { ok: false, erro: 'Horário indisponível.', codigo: 'HORARIO_INDISPONIVEL' },
    rodar: () => (carregar('app/api/fechamentos/route.ts', dublesDoFechamento({
      revalidar: async () => { throw new ErroDeDisponibilidade('Horário indisponível.'); }, buscar: falhaDoPg, criar: async () => assert.fail('não grava'),
    })).POST as (r: unknown) => Promise<Response>)(pedidoJson('/api/fechamentos?empresa=buffet-a', {
      ...FECHAMENTO, configuracaoId: '22222222-2222-4222-8222-222222222222', salaoPreferido: '33333333-3333-4333-8333-333333333333',
    })),
  },
  {
    nome: 'revisão administrativa', prefixo: '[Revisão comercial] {', status: 500, cache: 'no-store',
    corpo: { ok: false, erro: 'Não foi possível processar a revisão.' },
    rodar: () => (carregar('app/api/admin/fechamentos/[fechamentoId]/revisao/route.ts', {
      '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: falhaDoPg },
      '@/lib/http/condicao-pagamento-schema': real('lib/http/condicao-pagamento-schema.ts'),
    }).POST as (r: unknown, c: unknown) => Promise<Response>)(pedidoJson('/api/admin/fechamentos/x/revisao', {}), { params: Promise.resolve({ fechamentoId: 'x' }) }),
  },
  ...([
    ['contratos administrativos (PDF)', 'app/api/admin/contratos/pdf/route.ts', '[Kidmais Contratos PDF Admin] erro não tratado {', { ok: false, erro: 'Não foi possível gerar o PDF.', codigo: 'ERRO_PDF_CONTRATO' }],
    ['contratos administrativos (resumo)', 'app/api/admin/contratos/resumo/route.ts', '[Kidmais Resumo Contratação PDF Admin] erro não tratado {', { ok: false, erro: 'Não foi possível gerar o Resumo da Contratação.', codigo: 'ERRO_PDF_RESUMO' }],
    ['contratos administrativos (consulta)', 'app/api/admin/contratos/route.ts', '[Kidmais Contratos API] erro não tratado {', { ok: false, erro: 'Não foi possível processar o Contrato agora.', codigo: 'ERRO_CONTRATO' }],
  ] as const).map(([nome, arquivo, prefixo, corpoEsperado]) => ({
    nome, prefixo, status: 500, cache: 'no-store', corpo: corpoEsperado,
    rodar: () => (carregar(arquivo, { '@/lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: falhaDoPg } }).GET as (r: unknown) => Promise<Response>)(
      pedidoJson('/api/admin/contratos?fechamentoId=11111111-1111-4111-8111-111111111111', null, 'GET')),
  })),
  {
    nome: 'exportação (auditoria da recusa)', prefixo: '[exportacao] falha ao auditar recusa {',
    rodar: async () => {
      let chamadas = 0;
      await assert.rejects(exportarPacoteCompleto({ usuario_id: '11111111-1111-4111-8111-111111111111' } as never, null, {}, {
        transacao: async () => {
          chamadas += 1;
          if (chamadas === 1) throw new PacoteAdminError('TENANT_NAO_COMPROVADO', 'A sessão não comprova a empresa.', 403);
          throw erroDoPg();
        },
      }), (e: unknown) => (e as { code?: string }).code === 'TENANT_NAO_COMPROVADO', 'a recusa continua a mesma');
      assert.equal(chamadas, 2);
    },
  },
];

for (const funil of FUNIS) {
  test(`funil ${funil.nome}: linha sanitizada com o mesmo erro do pg; resposta de antes`, async (t) => {
    const linhas = capturar(t);
    const r = await funil.rodar();
    if (funil.status !== undefined) {
      const resposta = r as Response;
      assert.equal(resposta.status, funil.status);
      assert.equal(semCache(resposta), funil.cache);
      assert.deepEqual(await resposta.json(), funil.corpo);
    }
    semDadoDoPg(linhas);
    assert.equal(linhas.length, 1, linhas.join('\n'));
    assert.ok(linhas[0].startsWith(funil.prefixo), linhas[0]);
  });
}
