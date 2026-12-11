// Observabilidade 6a: o sanitizador único de erro do servidor (lib/db/erro-seguro.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { erroParaLog, erroSeguro, mascararTexto, LIMITE_MENSAGEM } from './erro-seguro.ts';

const EMAIL = 'fulano@exemplo.com';

/** Erro como o DatabaseError do pg-protocol (campos do protocolo, parser.js). */
function erroDoPg(campos: Record<string, unknown>, mensagem = 'duplicate key value violates unique constraint "clientes_email_uk"') {
  return Object.assign(new Error(mensagem), { name: 'error', severity: 'ERROR', ...campos });
}

test('erro do pg: nome, SQLSTATE, severidade e nomes do schema ficam; mensagem, detail, where, hint, query, parâmetros e stack nunca', () => {
  const erro = erroDoPg({
    code: '23505', detail: `Key (email)=(${EMAIL}) already exists.`, hint: `use ${EMAIL}`, where: `SQL function com ${EMAIL}`,
    internalQuery: `SELECT '${EMAIL}'`, query: `INSERT ... '${EMAIL}'`, parameters: [EMAIL], position: '12',
    schema: 'public', table: 'clientes', column: 'email', dataType: 'text', constraint: 'clientes_email_uk', routine: '_bt_check_unique',
  });
  const s = erroSeguro(erro);
  assert.deepEqual(s, {
    nome: 'error', codigo: '23505', severidade: 'ERROR', schema: 'public', tabela: 'clientes', coluna: 'email', tipoDeDado: 'text',
    restricao: 'clientes_email_uk', rotina: '_bt_check_unique',
  });
  const linha = erroParaLog(erro);
  assert.ok(!linha.includes(EMAIL), linha);
  assert.ok(!/Key \(|already exists|stack|at .*\.ts/.test(linha), linha);
  assert.deepEqual(JSON.parse(linha), s);
});

test('mensagem: e-mail, CPF, telefone, CEP, URL com query e credencial mascarados; corte depois da máscara', () => {
  const m = mascararTexto(`falhou para ${EMAIL} cpf 123.456.789-09, tel (11) 98765-4321, +5511987654321, cep 01001-000 em https://viacep.com.br/ws/01001000/json/?cpf=12345678909&x=1 e postgres://usuario:segredo@db.interno:5432/base`);
  for (const proibido of [EMAIL, '123.456.789-09', '98765-4321', '5511987654321', '01001-000', '01001000', 'cpf=', 'segredo', 'usuario:']) {
    assert.ok(!m.includes(proibido), `${proibido} vazou: ${m}`);
  }
  assert.match(m, /<email>/);
  assert.match(m, /<numero>/);
  assert.match(m, /https:\/\/viacep\.com\.br\/ws\/<numero>\/json\/\?<query>/);
  assert.match(m, /postgres:\/\/<credencial>@db\.interno:5432\/base/, 'host e porta curta ficam');
  assert.equal(mascararTexto('porta 5432, prazo de 1500 ms'), 'porta 5432, prazo de 1500 ms', 'número curto não é dado pessoal');
  assert.equal(mascararTexto('invalid input syntax for type uuid: "Maria da Silva"'), 'invalid input syntax for type uuid: "<valor>"');
  assert.equal(mascararTexto(`${'x'.repeat(195)} ${EMAIL}`).includes('fulano'), false, 'e-mail no limite do corte não sobra pela metade');
  assert.ok(mascararTexto('y'.repeat(5_000)).length <= LIMITE_MENSAGEM);
});

test('cause aninhado é seguido até 3 níveis, sanitizado em cada um; ciclo não trava', () => {
  const raiz = erroDoPg({ code: '23505', detail: `Key (email)=(${EMAIL})` }, `conexão de ${EMAIL}`);
  const meio = new Error('falha no repositório', { cause: raiz });
  const topo = new Error('falha no serviço', { cause: meio });
  const fora = new Error('rota', { cause: topo });
  const s = erroSeguro(fora);
  assert.equal(s.causa?.causa?.mensagem, 'falha no repositório');
  assert.equal(s.causa?.causa?.causa, undefined, 'profundidade limitada a 3');
  const s2 = erroSeguro(meio);
  assert.deepEqual(s2.causa, { nome: 'error', codigo: '23505', severidade: 'ERROR' }, 'causa do pg: sem a mensagem');
  assert.ok(!erroParaLog(fora).includes(EMAIL));
  const ciclo = new Error('a') as Error & { cause?: unknown };
  ciclo.cause = ciclo;
  assert.deepEqual(erroSeguro(ciclo), { nome: 'Error', mensagem: 'a' });
});

test('valores que não são Error', () => {
  assert.deepEqual(erroSeguro(undefined), { nome: 'undefined' });
  assert.deepEqual(erroSeguro(null), { nome: 'null' });
  assert.deepEqual(erroSeguro(42), { nome: 'number' });
  assert.deepEqual(erroSeguro(`falhou ${EMAIL}`), { nome: 'string', mensagem: 'falhou <email>' });
  assert.deepEqual(erroSeguro({ detail: EMAIL, email: EMAIL }), { nome: 'object' }, 'objeto qualquer: só o tipo, nenhum campo');
  assert.deepEqual(erroSeguro({ name: 'ErroDoProvedor', code: 'E_X', message: 'recusado' }), { nome: 'ErroDoProvedor', codigo: 'E_X', mensagem: 'recusado' });
  assert.equal(erroSeguro({ name: `nome com ${EMAIL}`, code: 'código com espaço' }).nome, 'object', 'nome e código só se forem identificadores');
});

test('nunca lança: getter que lança, Proxy hostil, JSON impossível', () => {
  const hostil = Object.defineProperty(new Error('x'), 'message', { get() { throw new Error('boom'); } });
  Object.defineProperty(hostil, 'code', { get() { throw new Error('boom'); } });
  assert.deepEqual(erroSeguro(hostil), { nome: 'Error' });
  const proxy = new Proxy({}, { get() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); } });
  assert.doesNotThrow(() => erroSeguro(proxy));
  assert.doesNotThrow(() => erroParaLog(proxy));
  assert.equal(typeof erroParaLog(proxy), 'string');
});

test('r2: espaço não separável (e afins) entre dígitos e e-mail com parte local entre aspas também são mascarados', () => {
  for (const sep of [' ', ' ', ' ', ' ', '　', '​', '‑']) {
    const linha = erroParaLog(new Error(`telefone 98765${sep}4321 e CPF 123${sep}456${sep}789${sep}09`));
    assert.ok(!/98765|4321|123.?456/.test(linha), `separador U+${sep.codePointAt(0)!.toString(16)}: ${linha}`);
    assert.match(linha, /telefone <numero> e CPF <numero>/);
  }
  for (const email of ['"ana"@example.com', '"ana maria"@example.com', '"ana@casa"@example.com']) {
    const linha = erroParaLog(new Error(`destino ${email} recusado`));
    assert.ok(!/ana|example\.com/.test(linha), linha);
    assert.match(linha, /destino <email> recusado/);
  }
});

const CPF = '123.456.789-09';
const TELEFONE = '(11) 98765-4321';

test('r4 P1: erro do Postgres (SQLSTATE) não leva a mensagem: 22P02 com valor longo ou aspas internas e 23505', () => {
  const longo = `Maria ${EMAIL} ${'x'.repeat(1_500)} ${CPF}`;
  for (const mensagem of [
    `invalid input syntax for type uuid: "${longo}"`,
    `invalid input syntax for type uuid: "abc"${EMAIL}"def ${CPF}"`,
    `invalid input syntax for type integer: "${'9'.repeat(30)}"`,
  ]) {
    const linha = erroParaLog(erroDoPg({ code: '22P02', routine: 'string_to_uuid' }, mensagem));
    assert.deepEqual(JSON.parse(linha), { nome: 'error', codigo: '22P02', severidade: 'ERROR', rotina: 'string_to_uuid' });
    assert.ok(!/Maria|fulano|xxxx|123\.456|abc|def|9999|invalid input/.test(linha), linha);
  }
  const unico = erroParaLog(erroDoPg({ code: '23505', detail: `Key (cpf)=(${CPF})` }, `duplicate key: (cpf)=(${CPF}) ${EMAIL}`));
  assert.deepEqual(JSON.parse(unico), { nome: 'error', codigo: '23505', severidade: 'ERROR' });
});

test('r4 P1: erro que não é do Postgres: máscara antes do corte e aspa aberta pelo corte descartada', () => {
  // A aspa final ficaria além do corte: o valor citado sai inteiro.
  assert.equal(mascararTexto(`entrada recusada: "${'Maria Souza '.repeat(40)}" fim`), 'entrada recusada: "<valor>" fim', 'mascarado antes do corte');
  assert.equal(mascararTexto(`nome "${'Maria Souza '.repeat(40)}" fim`), 'nome "<valor>"', 'citação sem dois-pontos aberta pelo corte');
  // Aspa aberta já no teto de entrada (mensagem muito longa) também não deixa sobrar o valor.
  assert.equal(mascararTexto(`valor "${'Joana '.repeat(2_000)}"`), 'valor "<valor>"');
  // E-mail perto do corte: mascarado antes, não sobra pela metade.
  assert.ok(!mascararTexto(`${'y'.repeat(190)} ${EMAIL}`).includes('fulano'));
  assert.equal(erroSeguro(new Error('recusado: "segredo"')).mensagem, 'recusado: "<valor>"');
});

test('r4 P2: campos por finalidade e formato estrito; CPF, telefone e objeto em code, name e schema são omitidos', () => {
  for (const ruim of [CPF, '12345678909', TELEFONE, '+5511987654321', 'a12345678909', { detail: EMAIL }, 42, `n ${EMAIL}`, 'x'.repeat(65)]) {
    const s = erroSeguro(Object.assign(new Error('m'), { name: ruim, code: ruim, schema: ruim, table: ruim, column: ruim, dataType: ruim, constraint: ruim, routine: ruim, severity: ruim }));
    assert.deepEqual(s, { nome: 'Error', mensagem: 'm' }, `vazou ${JSON.stringify(ruim)}: ${JSON.stringify(s)}`);
  }
  // Códigos reais continuam saindo.
  for (const codigo of ['23505', '42P01', '57014', 'XX000', 'P0001', 'FALHA_ENVIO_OTP', 'PRE_RESERVA_INDISPONIVEL', 'ECONNRESET', 'ERR_INVALID_ARG_TYPE', 'E_X']) {
    assert.equal(erroSeguro(Object.assign(new Error('m'), { code: codigo })).codigo, codigo);
  }
  assert.equal(erroSeguro(Object.assign(new Error('m'), { code: 'codigo_minusculo' })).codigo, undefined);
  assert.equal(erroSeguro(Object.assign(new Error('m'), { name: 'AbortError' })).nome, 'AbortError');
  assert.equal(erroSeguro(Object.assign(new Error('m'), { name: 'x'.repeat(5_000) })).nome, 'Error', 'nome gigante');
});

test('r4 adversário: getters que lançam em todo campo, cause cíclico em vários níveis, toString hostil, Proxy revogado', () => {
  const tudoLanca = new Proxy(new Error('x'), { get() { throw new Error('boom'); } });
  assert.deepEqual(erroSeguro(tudoLanca), { nome: 'Error' });
  const a = new Error('a') as Error & { cause?: unknown };
  const b = new Error('b', { cause: a });
  a.cause = b;
  assert.deepEqual(erroSeguro(a), { nome: 'Error', mensagem: 'a', causa: { nome: 'Error', mensagem: 'b' } }, 'ciclo a→b→a para');
  const hostil = { name: 'Hostil', toString() { throw new Error('boom'); }, [Symbol.toPrimitive]() { throw new Error('boom'); }, message: { toString() { return EMAIL; } } };
  assert.deepEqual(erroSeguro(hostil), { nome: 'Hostil' }, 'mensagem que não é string não vai; toString nunca é chamado');
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  assert.deepEqual(erroSeguro(proxy), { nome: 'object' });
  assert.equal(erroParaLog(Symbol('s')), '{"nome":"symbol"}');
  assert.equal(erroParaLog(10n), '{"nome":"bigint"}');
});
