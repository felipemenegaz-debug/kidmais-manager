import test from 'node:test';
import assert from 'node:assert/strict';
import { appLigado, equipeDesligadaNoCaminho } from '../equipe/caminho-desligado.ts';
import { criarCodigosAtivos } from './codigos-ativos.ts';
import { dadosSchema } from './schema.ts';
import { aoChegar, codigoDoTexto, linkDeCadastro, semDdi, telefoneBr } from './codigo.ts';
import { cookieApagadoApp, cookieDaSessaoApp, FORMATO_SEGREDO_APP, hashSegredoApp, novoSegredoApp } from './segredo.ts';
import { diaPorExtenso, hora, linkDoApp, lugar, mensagemDoApp, quando, segredoDoTexto, letras, TERMOS_APP_VERSAO, TERMOS_COM_CONTATO } from './textos.ts';

test('chave: só liga com as duas em "true"; desligada, páginas, rotas, ícones e acesso pela ficha somem', () => {
  assert.equal(appLigado({}), false);
  assert.equal(appLigado({ EQUIPE_APP_ENABLED: 'true' }), false);
  assert.equal(appLigado({ EQUIPE_ENABLED: 'true' }), false);
  const ligado = { EQUIPE_ENABLED: 'true', EQUIPE_APP_ENABLED: 'true' }, soEquipe = { EQUIPE_ENABLED: 'true' };
  assert.equal(appLigado(ligado), true);
  for (const p of ['/equipe-app', '/equipe-app/', '/equipe-app/termos', '/equipe-app/api/entrada', '/equipe-app/manifest.webmanifest', '/equipe-app/sw.js', '/equipe-app/icone-192.png', '/api/admin/equipe/prestadores/abc/aplicativo', '/api/admin/equipe/cadastros', '/equipe-app/api/pedido']) {
    assert.equal(equipeDesligadaNoCaminho(p, soEquipe), true, p);
    assert.equal(equipeDesligadaNoCaminho(p, ligado), false, p);
  }
  for (const p of ['/equipe-apps', '/api/admin/equipe/prestadores', '/admin']) assert.equal(equipeDesligadaNoCaminho(p, soEquipe), false, p);
});

test('segredo e cookie: 32 bytes, só o hash é guardado, cookie preso ao caminho do aplicativo', () => {
  const { segredo, hash } = novoSegredoApp();
  assert.match(segredo, FORMATO_SEGREDO_APP);
  assert.equal(hash, hashSegredoApp(segredo));
  assert.match(hash, /^[0-9a-f]{64}$/);
  const c = cookieDaSessaoApp(segredo, new Date(1));
  assert.deepEqual([c.httpOnly, c.secure, c.sameSite, c.path, c.name.startsWith('__Secure-')], [true, true, 'lax', '/equipe-app', true]);
  assert.deepEqual([cookieApagadoApp().value, cookieApagadoApp().expires.getTime()], ['', 0]);
});

test('link colado: aceita o link, a mensagem inteira ou o código; recusa o resto e o convite de festa', () => {
  const { segredo } = novoSegredoApp(), link = linkDoApp('https://exemplo.test/', segredo);
  assert.equal(link, 'https://exemplo.test/equipe-app#t=' + segredo);
  const m = mensagemDoApp({ nome: 'Ana Souza', buffet: 'Buffet Estrela', link });
  assert.ok(m.startsWith('Olá, Ana! '));
  for (const t of [segredo, ' ' + link + ' ', m, m + '\nObrigado']) assert.equal(segredoDoTexto(t), segredo);
  for (const t of ['', null, 'oi', link + 'x', 'https://exemplo.test/acesso/equipe#t=' + segredo, link.slice(0, -1)]) assert.equal(segredoDoTexto(t), null);
});

test('datas e lugar em português, sem o fuso do aparelho', () => {
  assert.equal(diaPorExtenso('2027-01-09T14:00'), 'Sábado, 9 de janeiro');
  assert.equal(hora('2027-01-09T08:05'), '8h05');
  assert.equal(quando('2027-01-09T14:00', '2027-01-09T20:30'), 'Sábado, 9 de janeiro, das 14h às 20h30');
  assert.equal(quando('2027-01-09T20:00', '2027-01-10T01:00'), 'Sábado, 9 de janeiro, das 20h às 1h do dia seguinte');
  assert.equal(lugar({ estabelecimento: 'Asa Norte', salao: null }), 'Asa Norte');
});

test("corpo: lê JSON pequeno, para de receber acima do limite e recusa JSON inválido", async () => {
  const { lerCorpo } = await import("./corpo.ts");
  const pedido = (body?: BodyInit) => new Request("http://localhost/x", { method: "POST", body, ...({ duplex: "half" } as object) });
  assert.deepEqual(await lerCorpo(pedido('{"acao":"ver"}')), { acao: "ver" });
  assert.deepEqual(await lerCorpo(pedido()), {});
  await assert.rejects(lerCorpo(pedido("{")), SyntaxError);
  let enviados = 0;
  const sem_fim = new ReadableStream({ pull(c) { enviados++; c.enqueue(new Uint8Array(4_000)); } });
  await assert.rejects(lerCorpo(pedido(sem_fim)), SyntaxError);
  assert.ok(enviados < 10, "não recebe o resto");
});

test('termos: a versão vigente está entre as que mostram o contato à Gestão; e o tamanho conta caracteres, como o banco', () => {
  assert.ok(TERMOS_COM_CONTATO.includes(TERMOS_APP_VERSAO));
  assert.deepEqual([letras('\u{20BB7} \u{20BB7}'), semDdi('+55 (61) 90000-0000'), semDdi('5532000000'), semDdi(null)], [3, '61900000000', '5532000000', '']);
});

test('códigos ativos: uma carga por intervalo, compartilhada; falha da carga deixa o código desconhecido', async () => {
  let t = 0, cargas = 0, linhas = [{ codigo: 'ABC234', empresa_id: 'a' }];
  const indice = criarCodigosAtivos(async () => { cargas += 1; if (t === 60_000) throw new Error('banco fora'); return linhas; }, () => t), de = (c: string) => indice.empresaDo(c);
  assert.deepEqual(await Promise.all([de('ABC234'), de('ZZZZZZ'), de('ABC234')]), ['a', null, 'a']);
  for (let k = 0; k < 50; k += 1) await de('ZZZZZZ');
  assert.equal(cargas, 1);
  linhas = [{ codigo: 'DEF567', empresa_id: 'b' }]; t = 30_000;
  assert.deepEqual([await de('DEF567'), await de('ABC234'), cargas], ['b', null, 2]);
  t = 60_000;
  assert.deepEqual([await de('ZZZZZZ'), await de('DEF567'), cargas], [null, 'b', 3]);
});

test('índice de códigos: pausar e abrir valem na hora, também no meio de uma carga; mudança de outro processo aparece no intervalo seguinte', async () => {
  let t = 0, cargas = 0, linhas = [{ codigo: 'ABC234', empresa_id: 'a' }], solta: null | (() => void) = null, segurar = false;
  const indice = criarCodigosAtivos(async () => { cargas += 1; const lidas = linhas; if (segurar) await new Promise<void>(ok => { solta = ok; }); return lidas; }, () => t), de = (c: string) => indice.empresaDo(c);
  assert.equal(await de('ABC234'), 'a');
  indice.anotar('a', null); assert.equal(await de('ABC234'), null, 'pausado: gasta a cota dos desconhecidos, não a do buffet');
  indice.anotar('a', 'ABC234'); indice.anotar('b', 'DEF567');
  assert.deepEqual([await de('ABC234'), await de('DEF567'), cargas], ['a', 'b', 1]);
  // Pausado em outro processo: só acertos no índice também renovam, uma vez.
  t = 30_000; linhas = [{ codigo: 'DEF567', empresa_id: 'b' }];
  assert.deepEqual([await Promise.all([de('ABC234'), de('ABC234')]), await de('ABC234'), cargas], [[null, null], null, 2]);
  // A carga leu o código aberto e a pausa veio antes de ela terminar.
  t = 60_000; segurar = true; const espera = de('DEF567');
  indice.anotar('b', null); solta!();
  assert.deepEqual([await espera, await de('DEF567'), cargas], [null, null, 3]);
});

test('endereço: a entrada aceita 160 caracteres que ocupam dois lugares cada', () => {
  const e = { cep: '70000000', logradouro: '\u{20BB7}'.repeat(160), numero: '1', complemento: '', bairro: 'Asa', cidade: 'Teste', uf: 'DF' };
  assert.ok(dadosSchema.safeParse({ nome: 'A B', email: 'a@b.co', telefone: '61900000000', endereco: e }).success);
});

test('link pessoal que chega com o código do buffet na memória tira o código da frente', () => {
  const s = 'a'.repeat(43), comCodigo = aoChegar({ segredo: null, codigo: null }, '#c=ABC234');
  assert.deepEqual(comCodigo, { segredo: null, codigo: 'ABC234' });
  assert.deepEqual(aoChegar(comCodigo, '#t=' + s), { segredo: s, codigo: null });
  assert.deepEqual(aoChegar(comCodigo, '#outro'), comCodigo);
});

test('código do buffet: aceita digitado, com espaço ou o link; recusa letra que confunde e o link pessoal', () => {
  const link = linkDeCadastro('https://exemplo.test/', 'ABC234');
  assert.equal(link, 'https://exemplo.test/equipe-app#c=ABC234');
  for (const t of ['ABC234', ' abc-234 ', 'abc 234', link]) assert.equal(codigoDoTexto(t), 'ABC234', t);
  for (const t of ['', null, 'ABC10O', 'ABC23', 'ABC2345', link + 'X', 'https://exemplo.test/equipe-app#t=ABC234']) assert.equal(codigoDoTexto(t), null, String(t));
  assert.deepEqual([telefoneBr('61900000000'), telefoneBr('556132000000'), telefoneBr(null)], ['(61) 90000-0000', '(61) 3200-0000', '']);
});
