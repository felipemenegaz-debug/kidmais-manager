// Observabilidade 6a: o sanitizador único de erro do servidor (lib/db/erro-seguro.ts). Desde a r5 nenhuma mensagem de
// erro em texto livre vai ao log: só campos de lista de permissão (nome, código, severidade, schema) e o local `onde`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { erroParaLog, erroSeguro, type ErroSeguro } from './erro-seguro.ts';

const EMAIL = 'fulano@exemplo.com';
const CPF = '123.456.789-09';
const TELEFONE = '(11) 98765-4321';
const ONDE_AQUI = /^lib\/db\/erro-seguro\.test\.ts:\d+$/;

/** Erro como o DatabaseError do pg-protocol (campos do protocolo, parser.js). */
function erroDoPg(campos: Record<string, unknown>, mensagem = 'duplicate key value violates unique constraint "clientes_email_uk"') {
  return Object.assign(new Error(mensagem), { name: 'error', severity: 'ERROR', ...campos });
}

/** A forma segura sem o `onde` (que aponta para a linha deste teste), em todos os níveis de causa. */
function semOnde(s: ErroSeguro): ErroSeguro {
  const resto: ErroSeguro = { ...s };
  delete resto.onde;
  delete resto.causa;
  return s.causa ? { ...resto, causa: semOnde(s.causa) } : resto;
}

test('erro do pg: nome, SQLSTATE, severidade e nomes do schema ficam; mensagem, detail, where, hint, query, parâmetros e stack nunca', () => {
  const erro = erroDoPg({
    code: '23505', detail: `Key (email)=(${EMAIL}) already exists.`, hint: `use ${EMAIL}`, where: `SQL function com ${EMAIL}`,
    internalQuery: `SELECT '${EMAIL}'`, query: `INSERT ... '${EMAIL}'`, parameters: [EMAIL], position: '12',
    schema: 'public', table: 'clientes', column: 'email', dataType: 'text', constraint: 'clientes_email_uk', routine: '_bt_check_unique',
  });
  const s = erroSeguro(erro);
  assert.deepEqual(semOnde(s), {
    nome: 'error', codigo: '23505', severidade: 'ERROR', schema: 'public', tabela: 'clientes', coluna: 'email', tipoDeDado: 'text',
    restricao: 'clientes_email_uk', rotina: '_bt_check_unique',
  });
  assert.match(s.onde ?? '', ONDE_AQUI);
  const linha = erroParaLog(erro);
  assert.ok(!linha.includes(EMAIL), linha);
  assert.ok(!/Key \(|already exists|duplicate key|\n|at /.test(linha), linha);
  assert.deepEqual(JSON.parse(linha), s);
});

test('r5: nenhuma mensagem em texto livre, para erro nenhum (e-mail, CPF, telefone, URL com credencial e query)', () => {
  const mensagem = `falhou para ${EMAIL} cpf ${CPF}, tel ${TELEFONE} em https://viacep.com.br/ws/01001000/json/?cpf=12345678909 e postgres://usuario:segredo@db.interno:5432/base`;
  for (const erro of [new Error(mensagem), new TypeError(mensagem), Object.assign(new Error(mensagem), { code: 'FALHA_ENVIO_OTP' })]) {
    const s = erroSeguro(erro);
    assert.deepEqual(Object.keys(s).filter((k) => !['nome', 'codigo', 'onde'].includes(k)), [], JSON.stringify(s));
    const linha = erroParaLog(erro);
    for (const proibido of [EMAIL, '123.456', '98765', '01001000', 'cpf', 'segredo', 'usuario', 'viacep', 'falhou']) assert.ok(!linha.includes(proibido), `${proibido}: ${linha}`);
  }
});

test('r5 P1: URL com credencial no limite de 1000 caracteres (o "@" logo depois do teto antigo) não deixa nada da senha', () => {
  for (const deslocamento of [-2, -1, 0, 1, 2]) {
    const prefixo = ' '.repeat(1_000 - 'postgres://usuario:'.length - 'senhaSecreta'.length + deslocamento);
    const linha = erroParaLog(new Error(`${prefixo}postgres://usuario:senhaSecreta@db.interno/base`));
    assert.ok(!/senha|Secreta|usuario|postgres|db\.interno/.test(linha), linha);
  }
});

test('r5 P3: EPIPE sai com código e onde, sem a mensagem; 22P02 também, sem o valor', () => {
  const epipe = erroSeguro(Object.assign(new Error('canal encerrado'), { code: 'EPIPE', syscall: 'write' }));
  assert.equal(epipe.codigo, 'EPIPE');
  assert.match(epipe.onde ?? '', ONDE_AQUI);
  assert.deepEqual(Object.keys(epipe).sort(), ['codigo', 'nome', 'onde', 'syscall']);
  const longo = `Maria ${EMAIL} ${'x'.repeat(1_500)} ${CPF}`;
  for (const mensagem of [`invalid input syntax for type uuid: "${longo}"`, `invalid input syntax for type uuid: "abc"${EMAIL}"def ${CPF}"`]) {
    const linha = erroParaLog(erroDoPg({ code: '22P02', routine: 'string_to_uuid' }, mensagem));
    assert.deepEqual(semOnde(JSON.parse(linha)), { nome: 'error', codigo: '22P02', severidade: 'ERROR', rotina: 'string_to_uuid' });
    assert.ok(!/Maria|fulano|xxxx|123\.456|abc|def|invalid input/.test(linha), linha);
  }
});

test('r5 onde: primeiro quadro do projeto, relativo, só a linha; quadro forjado na mensagem nunca vira onde', () => {
  const raiz = process.cwd().replace(/\\/g, '/');
  // Pilha sintética: mensagem com quadro forjado; os quadros reais vêm depois do cabeçalho exato.
  const forjado = `x\n    at ${raiz}/lib/forjado/${CPF}.ts:1:1`;
  const comPilha = (mensagem: string, quadros: string[], nome = 'Error') => Object.assign(Object.create(Error.prototype), {
    name: nome, message: mensagem, stack: `${nome}: ${mensagem}\n${quadros.map((q) => `    at ${q}`).join('\n')}`,
  });
  const node = 'node:internal/process/task_queues:95:5';
  const dependencia = `processar (${raiz}/node_modules/pg/lib/client.js:526:17)`;
  const nosso = `consultar (${raiz}/lib/agenda/servico.ts:42:9)`;
  assert.equal(erroSeguro(comPilha(forjado, [node, dependencia, nosso])).onde, 'lib/agenda/servico.ts:42', 'pula node:, node_modules e a mensagem');
  assert.equal(erroSeguro(comPilha('m', [`file:///${raiz.replace(/^\//, '').replace(/ /g, '%20')}/app/api/x/route.ts:7:3`])).onde, 'app/api/x/route.ts:7', 'URL file://');
  assert.equal(erroSeguro(comPilha('m', [`${raiz.replace(/\//g, '\\')}\\.next\\server\\app\\api\\x\\route.js:1:2345`])).onde, '.next/server/app/api/x/route.js:1', 'caminho do Windows');
  // Cabeçalho que não confere com a mensagem: nada de onde (não dá para saber onde a mensagem termina).
  const naoConfere = Object.assign(Object.create(Error.prototype), { name: 'Error', message: 'outra', stack: `Error: ${forjado}\n    at ${nosso}` });
  assert.equal(erroSeguro(naoConfere).onde, undefined);
  // Forjado com cabeçalho "certo" dentro da mensagem: a mensagem inteira é pulada.
  assert.equal(erroSeguro(comPilha(`${forjado}\n    at ${nosso}`, [node])).onde, undefined);
  // Primeiro quadro do projeto fora do formato (dígitos longos, espaço, query): omitido, sem procurar outro.
  assert.equal(erroSeguro(comPilha('m', [`${raiz}/lib/${'1'.repeat(11)}.ts:3:1`, nosso])).onde, undefined);
  assert.equal(erroSeguro(comPilha('m', [`${raiz}/lib/com espaço.ts:3:1`, nosso])).onde, undefined);
  assert.equal(erroSeguro(comPilha('m', [`${raiz}/lib/x.ts?v=${EMAIL}:3:1`, nosso])).onde, undefined);
  assert.equal(erroSeguro(comPilha('m', ['/outro/projeto/lib/x.ts:1:1'])).onde, undefined, 'fora da raiz');
  // Erro real: aponta para esta linha; sem mensagem, também.
  assert.match(erroSeguro(new Error('')).onde ?? '', ONDE_AQUI);
  // 6a-2: sem mensagem, o Error.prepareStackTrace do Next em produção escreve `Error: ` (com o separador): vale também.
  assert.equal(erroSeguro(comPilha('', [node, nosso])).onde, 'lib/agenda/servico.ts:42', 'cabeçalho `Error: ` sem mensagem');
  const semSeparador = Object.assign(Object.create(Error.prototype), { name: 'Error', message: '', stack: `Error\n    at ${nosso}` });
  assert.equal(erroSeguro(semSeparador).onde, 'lib/agenda/servico.ts:42', 'cabeçalho do V8 sem mensagem');
  const naoIdentificador = Object.assign(Object.create(Error.prototype), { name: 'x', message: '', stack: `Erro ${CPF}: \n    at ${nosso}` });
  assert.equal(erroSeguro(naoIdentificador).onde, undefined, 'cabeçalho com `: ` mas nome que não é identificador');
});

test('r6: grupo de rota com parênteses no caminho; quadro sem nome de função; parêntese no nome da função', () => {
  const raiz = process.cwd().replace(/\\/g, '/');
  const comPilha = (quadros: string[]) => Object.assign(Object.create(Error.prototype), {
    name: 'Error', message: 'm', stack: `Error: m\n${quadros.map((q) => `    at ${q}`).join('\n')}`,
  });
  assert.equal(erroSeguro(comPilha([`carregar (${raiz}/app/(admin)/page.tsx:42:7)`])).onde, 'app/(admin)/page.tsx:42', 'com função');
  assert.equal(erroSeguro(comPilha([`${raiz}/app/(admin)/page.tsx:42:7`])).onde, 'app/(admin)/page.tsx:42', 'sem função');
  assert.equal(erroSeguro(comPilha([`async Promise.all (index 0)`, `new Rota [as x] (${raiz}/app/(site)/[slug]/route.ts:9:1)`])).onde, 'app/(site)/[slug]/route.ts:9');
  assert.equal(erroSeguro(comPilha([`f (estranho) (${raiz}/lib/x.ts:3:1)`])).onde, 'lib/x.ts:3', 'parêntese no nome da função');
  assert.equal(erroSeguro(comPilha([`f (file:///${raiz.replace(/^\//, '').replace(/ /g, '%20')}/app/(admin)/page.tsx:5:1)`])).onde, 'app/(admin)/page.tsx:5', 'file:// com grupo');
});

test('r6: syscall só de lista fechada; dois EPIPE sem quadro do projeto se distinguem pela operação', () => {
  const semProjeto = (syscall: unknown) => Object.assign(Object.create(Error.prototype), {
    name: 'Error', message: `${syscall} EPIPE`, code: 'EPIPE', syscall,
    stack: `Error: ${syscall} EPIPE\n    at afterWriteDispatched (node:internal/stream_base_commons:161:15)\n    at Socket._write (node:net:953:8)`,
  });
  const escrita = erroSeguro(semProjeto('write'));
  const leitura = erroSeguro(semProjeto('read'));
  assert.deepEqual(escrita, { nome: 'Error', codigo: 'EPIPE', syscall: 'write' });
  assert.deepEqual(leitura, { nome: 'Error', codigo: 'EPIPE', syscall: 'read' });
  assert.notDeepEqual(escrita, leitura);
  for (const fora of ['spawn git', `open /home/${CPF}`, 'WRITE', 'write ', ['write'], { toString: () => 'write' }, 12345678901]) {
    assert.equal(erroSeguro(semProjeto(fora)).syscall, undefined, String(fora));
  }
});

test('cause aninhado é seguido até 3 níveis, sanitizado em cada um; ciclo não trava', () => {
  const raiz = erroDoPg({ code: '23505', detail: `Key (email)=(${EMAIL})` }, `conexão de ${EMAIL}`);
  const meio = Object.assign(new Error('falha no repositório', { cause: raiz }), { code: 'REPOSITORIO' });
  const topo = new Error('falha no serviço', { cause: meio });
  const fora = new Error('rota', { cause: topo });
  const s = erroSeguro(fora);
  assert.equal(s.causa?.causa?.codigo, 'REPOSITORIO');
  assert.match(s.causa?.causa?.onde ?? '', ONDE_AQUI, 'onde também na causa');
  assert.equal(s.causa?.causa?.causa, undefined, 'profundidade limitada a 3');
  assert.deepEqual(semOnde(erroSeguro(meio)).causa, { nome: 'error', codigo: '23505', severidade: 'ERROR' });
  assert.ok(!erroParaLog(fora).includes(EMAIL));
  const ciclo = new Error('a') as Error & { cause?: unknown };
  ciclo.cause = ciclo;
  assert.deepEqual(semOnde(erroSeguro(ciclo)), { nome: 'Error' });
});

test('valores que não são Error', () => {
  assert.deepEqual(erroSeguro(undefined), { nome: 'undefined' });
  assert.deepEqual(erroSeguro(null), { nome: 'null' });
  assert.deepEqual(erroSeguro(42), { nome: 'number' });
  assert.deepEqual(erroSeguro(`falhou ${EMAIL}`), { nome: 'string' }, 'string lançada é texto livre: só o tipo');
  assert.deepEqual(erroSeguro({ detail: EMAIL, email: EMAIL }), { nome: 'object' }, 'objeto qualquer: só o tipo, nenhum campo');
  assert.deepEqual(erroSeguro({ name: 'ErroDoProvedor', code: 'E_X', message: 'recusado' }), { nome: 'ErroDoProvedor', codigo: 'E_X' });
  assert.equal(erroSeguro({ name: `nome com ${EMAIL}`, code: 'código com espaço' }).nome, 'object', 'nome e código só se forem identificadores');
});

test('nunca lança: getter que lança, Proxy hostil, JSON impossível', () => {
  const hostil = Object.defineProperty(new Error('x'), 'message', { get() { throw new Error('boom'); } });
  Object.defineProperty(hostil, 'code', { get() { throw new Error('boom'); } });
  assert.deepEqual(erroSeguro(hostil), { nome: 'Error' }, 'sem mensagem legível não há como conferir o cabeçalho: sem onde');
  const proxy = new Proxy({}, { get() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); } });
  assert.doesNotThrow(() => erroSeguro(proxy));
  assert.equal(typeof erroParaLog(proxy), 'string');
  const pilhaHostil = Object.defineProperty(new Error('x'), 'stack', { get() { throw new Error('boom'); } });
  assert.deepEqual(erroSeguro(pilhaHostil), { nome: 'Error' });
});

test('campos por finalidade e formato estrito; CPF, telefone e objeto em code, name e schema são omitidos', () => {
  for (const ruim of [CPF, '12345678909', TELEFONE, '+5511987654321', 'a12345678909', { detail: EMAIL }, 42, `n ${EMAIL}`, 'x'.repeat(65)]) {
    const s = erroSeguro(Object.assign(new Error('m'), { name: ruim, code: ruim, schema: ruim, table: ruim, column: ruim, dataType: ruim, constraint: ruim, routine: ruim, severity: ruim }));
    assert.deepEqual(semOnde(s), { nome: 'Error' }, `vazou ${JSON.stringify(ruim)}: ${JSON.stringify(s)}`);
  }
  for (const codigo of ['23505', '42P01', '57014', 'XX000', 'P0001', 'EPIPE', 'FALHA_ENVIO_OTP', 'PRE_RESERVA_INDISPONIVEL', 'ECONNRESET', 'ERR_INVALID_ARG_TYPE', 'E_X']) {
    assert.equal(erroSeguro(Object.assign(new Error('m'), { code: codigo })).codigo, codigo);
  }
  assert.equal(erroSeguro(Object.assign(new Error('m'), { code: 'codigo_minusculo' })).codigo, undefined);
  assert.equal(erroSeguro(Object.assign(new Error('m'), { name: 'AbortError' })).nome, 'AbortError');
  assert.equal(erroSeguro(Object.assign(new Error('m'), { name: 'x'.repeat(5_000) })).nome, 'Error', 'nome gigante');
});

test('adversário: getters que lançam em todo campo, cause cíclico em vários níveis, toString hostil, Proxy revogado', () => {
  const tudoLanca = new Proxy(new Error('x'), { get() { throw new Error('boom'); } });
  assert.deepEqual(erroSeguro(tudoLanca), { nome: 'Error' });
  const a = new Error('a') as Error & { cause?: unknown };
  const b = new Error('b', { cause: a });
  a.cause = b;
  assert.deepEqual(semOnde(erroSeguro(a)), { nome: 'Error', causa: { nome: 'Error' } }, 'ciclo a→b→a para');
  const hostil = { name: 'Hostil', toString() { throw new Error('boom'); }, [Symbol.toPrimitive]() { throw new Error('boom'); }, message: { toString() { return EMAIL; } } };
  assert.deepEqual(erroSeguro(hostil), { nome: 'Hostil' }, 'toString nunca é chamado');
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  assert.deepEqual(erroSeguro(proxy), { nome: 'object' });
  assert.equal(erroParaLog(Symbol('s')), '{"nome":"symbol"}');
  assert.equal(erroParaLog(10n), '{"nome":"bigint"}');
});
