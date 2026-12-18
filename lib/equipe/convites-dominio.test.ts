import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FORMATO_SEGREDO, hashSegredo, hashTermos, linkDoConvite, linkWhatsApp, mensagemPronta, novoSegredo, ordemValida, PRAZO_MAX_MINUTOS,
  PRAZO_MIN_MINUTOS, proximaReserva, segredoConfere, situacaoDaVaga, termosDaVaga, vencida,
} from './convites-dominio.ts';
import { comandoConviteSchema, respostaPublicaSchema } from './convites-schema.ts';

const vaga = { funcao: 'Monitor', tarefas: 'Recreação', inicio: '2027-06-05T18:00:00Z', fim: '2027-06-05T22:00:00Z', ref_estabelecimento_id: null, ref_salao_id: null };

test('termos: valor, compensação, turno, função, tarefas e local mudam o hash; mesmos termos, mesmo hash', () => {
  const base = hashTermos(termosDaVaga(vaga, 18000, 5000));
  assert.equal(hashTermos(termosDaVaga({ ...vaga, inicio: new Date('2027-06-05T18:00:00Z') }, 18000, 5000)), base, 'Date ou ISO dão o mesmo hash');
  assert.notEqual(hashTermos(termosDaVaga(vaga, 22000, 5000)), base, 'R$ 220 não é R$ 180');
  assert.notEqual(hashTermos(termosDaVaga(vaga, 18000, 0)), base);
  assert.notEqual(hashTermos(termosDaVaga(vaga, 18000, null)), base);
  assert.notEqual(hashTermos(termosDaVaga({ ...vaga, inicio: '2027-06-05T19:00:00Z' }, 18000, 5000)), base, 'outro turno');
  assert.notEqual(hashTermos(termosDaVaga({ ...vaga, fim: '2027-06-05T23:00:00Z' }, 18000, 5000)), base);
  assert.notEqual(hashTermos(termosDaVaga({ ...vaga, funcao: 'Garçom' }, 18000, 5000)), base);
  assert.notEqual(hashTermos(termosDaVaga({ ...vaga, tarefas: null }, 18000, 5000)), base);
  assert.notEqual(hashTermos(termosDaVaga({ ...vaga, ref_salao_id: '11111111-1111-4111-8111-111111111111' }, 18000, 5000)), base, 'outro local');
});

test('segredo: 43 caracteres base64url, guardado só como sha256; confere em tempo constante e recusa outro', () => {
  const { segredo, hash } = novoSegredo();
  assert.match(segredo, FORMATO_SEGREDO);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.notEqual(hash, segredo);
  assert.equal(hash, hashSegredo(segredo));
  assert.equal(segredoConfere(segredo, hash), true);
  assert.equal(segredoConfere(novoSegredo().segredo, hash), false);
  assert.equal(segredoConfere(segredo, 'ab'), false, 'hash malformado não confere');
  assert.notEqual(novoSegredo().segredo, segredo);
});

test('prazo: agora >= prazo é vencida (o instante exato já venceu)', () => {
  const prazo = new Date('2027-06-01T12:00:00Z');
  assert.equal(vencida(prazo, new Date('2027-06-01T11:59:59.999Z')), false);
  assert.equal(vencida(prazo, new Date('2027-06-01T12:00:00Z')), true);
  assert.equal(vencida(prazo.toISOString(), new Date('2027-06-01T12:00:00.001Z')), true);
  assert.equal(PRAZO_MIN_MINUTOS, 15);
  assert.equal(PRAZO_MAX_MINUTOS, 14 * 24 * 60);
});

test('situação da vaga no painel', () => {
  const agora = new Date('2027-06-01T12:00:00Z');
  const futuro = '2027-06-01T13:00:00Z', passado = '2027-06-01T12:00:00Z';
  const s = (x: Partial<Parameters<typeof situacaoDaVaga>[0]>) => situacaoDaVaga({ encerrada: false, titular: false, titularPorAceite: false, ultima: null, ...x }, agora);
  assert.equal(s({ encerrada: true, titular: true }), 'ENCERRADA');
  assert.equal(s({ titular: true, titularPorAceite: true }), 'ACEITA');
  assert.equal(s({ titular: true }), 'COBERTA');
  assert.equal(s({}), 'DESCOBERTA');
  assert.equal(s({ ultima: { estado: 'ABERTA', prazo: futuro } }), 'AGUARDANDO');
  assert.equal(s({ ultima: { estado: 'ABERTA', prazo: passado } }), 'VENCIDA', 'aberta com prazo passado já é vencida na tela');
  assert.equal(s({ ultima: { estado: 'RECUSADA', prazo: futuro } }), 'RECUSADA');
  assert.equal(s({ ultima: { estado: 'VENCIDA', prazo: passado } }), 'VENCIDA');
  assert.equal(s({ ultima: { estado: 'REVOGADA', prazo: futuro } }), 'DESCOBERTA');
});

test('próxima reserva: primeira na ordem, aprovada para os termos atuais, ativa e ainda não convidada', () => {
  const r = (id: string, ordem: number, x: Partial<{ aprovada: boolean; termosValem: boolean; ativo: boolean }> = {}) =>
    ({ id, prestadorId: `p${id}`, ordem, aprovada: true, termosValem: true, ativo: true, ...x });
  const lista = [r('c', 3), r('a', 1), r('b', 2, { termosValem: false }), r('d', 4, { ativo: false }), r('e', 0, { aprovada: false })];
  assert.equal(proximaReserva(lista, new Set())?.id, 'a');
  assert.equal(proximaReserva(lista, new Set(['pa']))?.id, 'c', 'quem recusou não volta; termos antigos e não aprovada são pulados');
  assert.equal(proximaReserva(lista, new Set(['pa', 'pc'])), null);
});

test('ordem das reservas: mesmas reservas, sem repetição', () => {
  assert.equal(ordemValida(['a', 'b'], ['b', 'a']), true);
  assert.equal(ordemValida(['a', 'b'], ['a', 'a']), false);
  assert.equal(ordemValida(['a', 'b'], ['a']), false);
  assert.equal(ordemValida(['a', 'b'], ['a', 'c']), false);
});

test('mensagem pronta: sem valor, com prazo e link no fragmento; wa.me só monta o link (nada é enviado)', () => {
  const { segredo } = novoSegredo();
  const link = linkDoConvite('https://app.example.test/', segredo);
  assert.equal(link, `https://app.example.test/acesso/equipe#t=${segredo}`);
  const texto = mensagemPronta({ nome: 'Ana', buffet: 'Buffet Sintético', funcao: 'Monitor', inicio: vaga.inicio, fim: vaga.fim, prazo: '2027-06-04T15:00:00Z', link });
  assert.match(texto, /Olá, Ana! Buffet Sintético convida você para trabalhar como Monitor no dia 05\/06, das 15:00 às 19:00\./);
  assert.match(texto, /responda até 04\/06 às 12:00/);
  assert.doesNotMatch(texto, /R\$/);
  assert.match(linkWhatsApp('(61) 99999-0000', texto), /^https:\/\/wa\.me\/5561999990000\?text=/);
  assert.match(linkWhatsApp(null, texto), /^https:\/\/wa\.me\/\?text=/);
});

test('schemas: segredo só no formato certo; aceitar e recusar exigem os termos vistos; prazo dentro dos limites', () => {
  const { segredo } = novoSegredo();
  assert.equal(respostaPublicaSchema.safeParse({ acao: 'ver', segredo }).success, true);
  assert.equal(respostaPublicaSchema.safeParse({ acao: 'aceitar', segredo }).success, false, 'aceitar sem termos');
  assert.equal(respostaPublicaSchema.safeParse({ acao: 'aceitar', segredo, termos: 'a'.repeat(64) }).success, true);
  assert.equal(respostaPublicaSchema.safeParse({ acao: 'ver', segredo: segredo + 'x' }).success, false);
  assert.equal(respostaPublicaSchema.safeParse({ acao: 'ver', segredo, extra: 1 }).success, false);
  const base = { chave: crypto.randomUUID(), versaoId: crypto.randomUUID(), vagaId: crypto.randomUUID(), reservaId: crypto.randomUUID(), revisao: 1 };
  assert.equal(comandoConviteSchema.safeParse({ acao: 'criar_oferta', ...base, prazoMinutos: 14 }).success, false);
  assert.equal(comandoConviteSchema.safeParse({ acao: 'criar_oferta', ...base, prazoMinutos: PRAZO_MAX_MINUTOS + 1 }).success, false);
  assert.equal(comandoConviteSchema.safeParse({ acao: 'criar_oferta', ...base, prazoMinutos: 60 }).success, true);
});
