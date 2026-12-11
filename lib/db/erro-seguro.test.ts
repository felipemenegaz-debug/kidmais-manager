// Observabilidade 6a: o sanitizador único de erro do servidor (lib/db/erro-seguro.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { copiaSeguraDoErro, erroParaLog, erroSeguro, mascararTexto, mascararTextoLivre, LIMITE_MENSAGEM } from './erro-seguro.ts';

const EMAIL = 'fulano@exemplo.com';

/** Erro como o DatabaseError do pg-protocol (campos do protocolo, parser.js). */
function erroDoPg(campos: Record<string, unknown>, mensagem = 'duplicate key value violates unique constraint "clientes_email_uk"') {
  return Object.assign(new Error(mensagem), { name: 'error', severity: 'ERROR', ...campos });
}

test('erro do pg: nome, SQLSTATE e nomes do schema ficam; detail, where, hint, query, parâmetros e stack nunca', () => {
  const erro = erroDoPg({
    code: '23505', detail: `Key (email)=(${EMAIL}) already exists.`, hint: `use ${EMAIL}`, where: `SQL function com ${EMAIL}`,
    internalQuery: `SELECT '${EMAIL}'`, query: `INSERT ... '${EMAIL}'`, parameters: [EMAIL], position: '12',
    schema: 'public', table: 'clientes', column: 'email', dataType: 'text', constraint: 'clientes_email_uk', routine: '_bt_check_unique',
  });
  const s = erroSeguro(erro);
  assert.deepEqual(s, {
    nome: 'error', codigo: '23505', schema: 'public', tabela: 'clientes', coluna: 'email', tipoDeDado: 'text', restricao: 'clientes_email_uk',
    mensagem: 'duplicate key value violates unique constraint "clientes_email_uk"',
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
  assert.deepEqual(s2.causa, { nome: 'error', codigo: '23505', mensagem: 'conexão de <email>' });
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

test('r3: texto livre do console: e-mail, 8+ dígitos, URL com query/credencial mascarados; data, linhas e JSON preservados; sem nada a mascarar, o mesmo texto', () => {
  assert.equal(mascararTextoLivre('linha 1\n  linha 2 sem dado'), 'linha 1\n  linha 2 sem dado');
  assert.equal(mascararTextoLivre('para ana@example.com\nCPF 123.456.789-09 em 2026-12-11 e 11/12/2026'), 'para <email>\nCPF <numero> em 2026-12-11 e 11/12/2026');
  assert.equal(mascararTextoLivre('postgres://usuario:senha@host/db?sslmode=require'), 'postgres://<credencial>@host/db?<query>');
  assert.equal(mascararTextoLivre('pedido 1234 de 7 itens'), 'pedido 1234 de 7 itens');
  const json = JSON.stringify({ email: '"ana"@example.com', outro: 'bia@example.com"', tel: '61 99999-8888', n: 42 });
  const mascarado = mascararTextoLivre(json);
  assert.ok(!/ana|bia|example/.test(mascarado), mascarado);
  assert.deepEqual(JSON.parse(mascarado), { email: '<email>', outro: '<email>"', tel: '<numero>', n: 42 });
});

test('r3: quadros da pilha só com o cabeçalho exato; quadro forjado na mensagem multilinha nunca vira quadro', () => {
  const forjado = new Error('falhou\n    at sint@example.test (origem.js:1:1)');
  const pilha = copiaSeguraDoErro(forjado).stack!;
  assert.ok(!/sint|example\.test/.test(pilha), pilha);
  assert.match(pilha, /^Error: falhou at <email> \(origem\.js:1:1\)\n {4}at /, 'mensagem mascarada numa linha só; os quadros reais ficam');
  assert.ok(pilha.split('\n').slice(1).every((l) => /^ {4}at \S/.test(l)), pilha);
  // Mensagem trocada antes de a pilha ser lida: o V8 usa a mensagem nova no cabeçalho, e o corte continua exato.
  const trocado = new Error('original');
  trocado.message = 'trocada\n    at sint@example.test (x.js:1:1)';
  assert.ok(!/sint/.test(copiaSeguraDoErro(trocado).stack!), copiaSeguraDoErro(trocado).stack);
  // Pilha que não começa com o cabeçalho (mensagem trocada depois da leitura, pilha montada por outro): nenhum quadro.
  const depois = new Error('a');
  void depois.stack;
  depois.message = 'b';
  assert.equal(copiaSeguraDoErro(depois).stack, 'Error: b');
  const outro = Object.assign(new Error('x'), { stack: 'texto qualquer\n    at sint@example.test (y.js:1:1)' });
  assert.equal(copiaSeguraDoErro(outro).stack, 'Error: x');
  // Quadro real com e-mail ou número longo no caminho: mascarado.
  const caminho = Object.assign(new Error('x'), { stack: 'Error: x\n    at f (/srv/app/12345678901.js:1:1)\n    at g (/home/ana@example.com/a.js:2:2)' });
  assert.equal(copiaSeguraDoErro(caminho).stack, 'Error: x\n    at f (/srv/app/<numero>.js:1:1)\n    at g (<email>)');
});
