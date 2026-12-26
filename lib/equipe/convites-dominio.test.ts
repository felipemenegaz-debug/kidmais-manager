import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  FORMATO_SEGREDO, hashSegredo, hashTermos, linkDoConvite, linkWhatsApp, mensagemPronta, novoSegredo, oQueFazer, ordemValida, PRAZO_MAX_MINUTOS,
  PRAZO_MIN_MINUTOS, proximaReserva, segredoConfere, situacaoDaVaga, termosDaVaga, textoCompensacao, TOKEN_CONFLITO_RE, tokenConflito, vencida, versaoDaLista,
} from './convites-dominio.ts';
import { spawnSync } from 'node:child_process';
import { diaEHora, reaisComCentavos, textoValor } from './convites-mensagem.ts';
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
  // Decisão 4 do maestro (r2): de 1 hora a 7 dias, igual à tela (PRAZOS) e à restrição da 168.
  assert.equal(PRAZO_MIN_MINUTOS, 60);
  assert.equal(PRAZO_MAX_MINUTOS, 7 * 24 * 60);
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
  const base = { chave: crypto.randomUUID(), versaoId: crypto.randomUUID(), vagaId: crypto.randomUUID(), reservaId: crypto.randomUUID(), revisao: 1, aprovacao: crypto.randomUUID() };
  assert.equal(comandoConviteSchema.safeParse({ acao: 'criar_oferta', ...base, prazoMinutos: 59 }).success, false, 'menos de 1 hora');
  assert.equal(comandoConviteSchema.safeParse({ acao: 'criar_oferta', ...base, prazoMinutos: 10080 }).success, true, '7 dias');
  assert.equal(comandoConviteSchema.safeParse({ acao: 'criar_oferta', ...base, prazoMinutos: 10081 }).success, false, 'mais de 7 dias');
  assert.equal(comandoConviteSchema.safeParse({ acao: 'criar_oferta', ...base, prazoMinutos: PRAZO_MAX_MINUTOS + 1 }).success, false);
  assert.equal(comandoConviteSchema.safeParse({ acao: 'criar_oferta', ...base, prazoMinutos: 60 }).success, true);
  // r3: o convite leva o id da aprovação que a tela mostrou e no máximo 50 conflitos vistos.
  const { aprovacao: _a, ...semAprovacao } = base;
  void _a;
  assert.equal(comandoConviteSchema.safeParse({ acao: 'criar_oferta', ...semAprovacao, prazoMinutos: 60 }).success, false, 'sem a aprovação vista');
  // r5: cada conflito visto é a designação E o intervalo dela (token id|início|fim); só o id não serve mais.
  const ids = (n: number) => Array.from({ length: n }, (_, k) => tokenConflito({ designacao_id: crypto.randomUUID(), inicio: new Date(Date.UTC(2027, 0, 1, 15)), fim: new Date(Date.UTC(2027, 0, 1, 19, k)) }));
  assert.equal(comandoConviteSchema.safeParse({ acao: 'criar_oferta', ...base, prazoMinutos: 60, conflitosVistos: [crypto.randomUUID()] }).success, false, 'só o id da designação');
  assert.match(ids(1)[0], TOKEN_CONFLITO_RE);
  // P3 da r4 do Astra: turno antes de 1970 tem instantes negativos em microssegundos; o token que o servidor gera tem de passar no próprio validador.
  const antigo = tokenConflito({ designacao_id: crypto.randomUUID(), inicio: new Date(Date.UTC(1969, 11, 30, 15)), fim: new Date(Date.UTC(1969, 11, 30, 19)) });
  assert.match(antigo, /\|-\d+\|-\d+$/);
  assert.match(antigo, TOKEN_CONFLITO_RE);
  const cruza = tokenConflito({ designacao_id: crypto.randomUUID(), inicio: new Date(Date.UTC(1969, 11, 31, 22)), fim: new Date(Date.UTC(1970, 0, 1, 2)), inicio_us: '-7200000000', fim_us: '7200000000' });
  assert.match(cruza, TOKEN_CONFLITO_RE);
  assert.equal(comandoConviteSchema.safeParse({ acao: 'criar_oferta', ...base, prazoMinutos: 60, conflitosVistos: [antigo, cruza] }).success, true, 'conflito antes de 1970');
  assert.doesNotMatch(antigo.replace(/\|-/g, '|--'), TOKEN_CONFLITO_RE, 'sinal duplo');
  assert.equal(comandoConviteSchema.safeParse({ acao: 'criar_oferta', ...base, prazoMinutos: 60, conflitosVistos: ids(50) }).success, true, '50 conflitos');
  assert.equal(comandoConviteSchema.safeParse({ acao: 'criar_oferta', ...base, prazoMinutos: 60, conflitosVistos: ids(51) }).success, false, '51 conflitos');
});

test('r2: a tela oferece só prazos que o servidor e a 168 aceitam', () => {
  const tela = fs.readFileSync(new URL('../../components/festas/FestaEquipe.tsx', import.meta.url), 'utf8');
  const prazos = [...tela.matchAll(/\{ m: (\d+), t:/g)].map(x => Number(x[1]));
  assert.ok(prazos.length >= 3);
  for (const m of prazos) assert.ok(m >= PRAZO_MIN_MINUTOS && m <= PRAZO_MAX_MINUTOS, String(m));
  const sql = fs.readFileSync(new URL('../../database/migrations/20261218_168_equipe_convites.sql', import.meta.url), 'utf8');
  assert.match(sql, /prazo - criado_em BETWEEN interval '1 hour' AND interval '7 days'/);
});

test('r2/r3: comandos da lista de reservas exigem a versão da lista e a revisão da vaga', () => {
  const ids = { chave: crypto.randomUUID(), versaoId: crypto.randomUUID(), vagaId: crypto.randomUUID() };
  const lista = 'b'.repeat(64);
  const casos = [
    { acao: 'adicionar_reserva', prestadorId: crypto.randomUUID(), revisao: 2 },
    { acao: 'reordenar_reservas', ordem: [crypto.randomUUID()], revisao: 2 },
    { acao: 'remover_reserva', reservaId: crypto.randomUUID(), revisao: 2 },
    { acao: 'aprovar_reserva', reservaId: crypto.randomUUID(), revisao: 2, valorCentavos: 100, compensacaoCentavos: 0 },
  ];
  for (const c of casos) {
    assert.equal(comandoConviteSchema.safeParse({ ...ids, ...c }).success, false, c.acao + ' sem lista');
    assert.equal(comandoConviteSchema.safeParse({ ...ids, ...c, lista }).success, true, c.acao + ' com lista');
  }
  for (const c of casos) {
    const { revisao: _r, ...semRevisao } = c as { revisao: number };
    void _r;
    assert.equal(comandoConviteSchema.safeParse({ ...ids, ...semRevisao, lista }).success, false, c.acao + ' sem revisão');
  }
});

test('r2/r3: versão da lista muda com ordem, aprovação (inclusive o id), termos, valor, compensação, entrada e saída', () => {
  const a = { id: 'a', ordem: 1, aprovada_em: null, termos_hash: null, valor_centavos: null, compensacao_centavos: null };
  const b = { id: 'b', ordem: 2, aprovada_em: '2027-01-01 10:00:00+00', termos_hash: 'c'.repeat(64), valor_centavos: 100, compensacao_centavos: 0 };
  const v = versaoDaLista([a, b]);
  assert.match(v, /^[0-9a-f]{64}$/);
  assert.equal(versaoDaLista([{ ...a }, { ...b }]), v, 'mesma lista, mesma versão');
  for (const outra of [
    [{ ...b, ordem: 1 }, { ...a, ordem: 2 }], [a], [a, b, { ...a, id: 'c', ordem: 3 }],
    [a, { ...b, aprovada_em: '2027-01-01 10:00:01+00' }], [a, { ...b, termos_hash: 'd'.repeat(64) }],
    [a, { ...b, valor_centavos: 101 }], [a, { ...b, compensacao_centavos: 1 }], [{ ...a, ordem: 7 }, b],
    [a, { ...b, aprovacao_id: 'outra-aprovacao' }],
  ]) assert.notEqual(versaoDaLista(outra), v, JSON.stringify(outra));
});

test('r2: compensação vazia ou zero aparece como "sem compensação", nunca R$ 0,00', () => {
  assert.equal(textoCompensacao(null), 'sem compensação');
  assert.equal(textoCompensacao(0), 'sem compensação');
  assert.equal(textoCompensacao(undefined), 'sem compensação');
  assert.match(textoCompensacao(5000), /^R\$ 50/);
});

test('r2: a mensagem pronta lê o turno local da vaga (sem fuso) pelos próprios caracteres, em qualquer fuso do navegador', () => {
  // A tela manda inicio/fim da vaga como "2027-06-05T15:00" (horário de São Paulo, sem fuso). Antes da r2, new Date() lia no
  // fuso do processo: em UTC a mensagem dizia 12:00; em Manaus, 16:00.
  const codigo = "import { mensagemPronta } from './lib/equipe/convites-mensagem.ts';"
    + "process.stdout.write(mensagemPronta({ nome: 'Ana', buffet: 'B', funcao: 'Monitor', inicio: '2027-06-05T15:00', fim: '2027-06-05T19:30', prazo: '2027-06-04T15:00:00Z', link: 'L' }));";
  for (const TZ of ['UTC', 'America/Manaus', 'America/Sao_Paulo', 'Asia/Tokyo']) {
    const r = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', codigo],
      { cwd: new URL('../..', import.meta.url), env: { ...process.env, TZ }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /no dia 05\/06, das 15:00 às 19:30\./, TZ);
    assert.match(r.stdout, /responda até 04\/06 às 12:00/, TZ);
  }
});

test('r3: datas do painel em dd/mm às hh:mm (São Paulo) e valor da página pública com centavos', () => {
  assert.equal(diaEHora(new Date('2027-06-04T15:05:00Z')), '04/06 às 12:05');
  assert.equal(diaEHora('2027-12-31T23:30:00Z'), '31/12 às 20:30');
  assert.match(reaisComCentavos(18000), /^R\$\s180,00$/);
  assert.match(reaisComCentavos(18050), /^R\$\s180,50$/);
  assert.match(textoValor(123456), /^R\$\s1\.234,56$/);
  assert.equal(textoValor(null), 'a combinar com o buffet');
  assert.match(textoCompensacao(5000), /^R\$\s50,00$/);
});

test('usabilidade (20/12) e tela A (21/12): "O que fazer agora" fala com quem lê e aponta para "Chamar pelo WhatsApp"; prazo e pendência de aprovação continuam ditos', () => {
  const base = { noPlano: true, pendente: false, proxima: null, aprovadas: 0, reservas: 1, prazo: null };
  const gestao = { ...base, gestao: true, opera: true }, operador = { ...base, gestao: false, opera: true }, consulta = { ...base, gestao: false, opera: false };
  // Há reserva sem aprovação: a Gestão confirma o valor no próprio formulário; o operador pede à Gestão.
  assert.equal(oQueFazer('DESCOBERTA', gestao), 'Há reserva aguardando a sua aprovação do valor: toque em Chamar pelo WhatsApp e confirme o valor.');
  assert.equal(oQueFazer('DESCOBERTA', operador), 'Peça à Gestão para aprovar o valor de uma reserva; depois, toque em Chamar pelo WhatsApp.');
  // Ninguém na lista.
  // Rodada 2: para a Gestão a frase só repetiria o botão de destaque; a linha não aparece.
  assert.equal(oQueFazer('DESCOBERTA', { ...gestao, reservas: 0 }), null);
  assert.equal(oQueFazer('DESCOBERTA', { ...operador, reservas: 0 }), 'Toque em Chamar pelo WhatsApp para indicar alguém: a Gestão aprova o valor antes do convite.');
  assert.equal(oQueFazer('DESCOBERTA', { ...consulta, reservas: 0 }), 'Ninguém foi chamado ainda.');
  // Todas as aprovadas já foram convidadas.
  assert.equal(oQueFazer('RECUSADA', { ...gestao, aprovadas: 1 }), 'Não há outra reserva aprovada para estes termos: toque em Chamar pelo WhatsApp para chamar outra pessoa.');
  assert.equal(oQueFazer('RECUSADA', { ...operador, aprovadas: 1 }), 'Não há outra reserva aprovada para estes termos: peça à Gestão para aprovar o valor de outra reserva.');
  // Aceite que deixou de valer.
  assert.equal(oQueFazer('DESCOBERTA', { ...gestao, reconvidar: true }), 'Os termos mudaram depois do aceite: convide de novo. Toque em Chamar pelo WhatsApp. Você confirma o valor de novo.');
  assert.equal(oQueFazer('DESCOBERTA', { ...operador, reconvidar: true }), 'Os termos mudaram depois do aceite: convide de novo. Peça à Gestão para aprovar de novo o valor de uma reserva.');
  assert.equal(oQueFazer('DESCOBERTA', { ...operador, reconvidar: true, proxima: 'Eva' }), 'Os termos mudaram depois do aceite: convide de novo. Próxima reserva: Eva. Toque em Chamar pelo WhatsApp.');
  // Convite aguardando: o prazo continua na frase, para quem opera e para quem só consulta.
  assert.equal(oQueFazer('AGUARDANDO', { ...gestao, prazo: '05/06 às 12:00' }), 'Aguardando resposta até 05/06 às 12:00. Se a mensagem ainda não foi enviada, mande pelo WhatsApp. Para revogar o convite, abra Mais opções.');
  // Rodada 2 (P2-1 da Fable): a frase vale com e sem o link à mão; não aponta Gerar link novo para Mais opções.
  assert.doesNotMatch(String(oQueFazer('AGUARDANDO', { ...operador, prazo: '05/06 às 12:00' })), /[Gg]er[ae] o link|Gerar link|Mande a mensagem pelo WhatsApp e aguarde/);
  assert.equal(oQueFazer('AGUARDANDO', { ...consulta, prazo: '05/06 às 12:00' }), 'Aguardando resposta até 05/06 às 12:00.');
  // Nenhuma frase manda a Gestão pedir à Gestão, nem cita botão que saiu do destaque.
  for (const sit of ['AGUARDANDO', 'RECUSADA', 'VENCIDA', 'DESCOBERTA'] as const) for (const reservas of [0, 1]) for (const aprovadas of [0, 1]) for (const reconvidar of [false, true]) for (const pendente of [false, true]) for (const proxima of [null, 'Eva']) {
    const e = { reservas, aprovadas, reconvidar, pendente, proxima, prazo: '05/06 às 12:00' };
    assert.doesNotMatch(String(oQueFazer(sit, { ...gestao, ...e })), /Gestão/, sit);
    for (const quem of [gestao, operador, consulta]) assert.doesNotMatch(String(oQueFazer(sit, { ...quem, ...e })), /com um toque|Adicionar reserva|Aprove uma reserva/, sit);
    // Quem só consulta não recebe ordem de tocar em botão.
    assert.doesNotMatch(String(oQueFazer(sit, { ...consulta, ...e })), /[Tt]oque em/, sit);
  }
  // Próxima reserva aprovada: um toque no botão de destaque.
  assert.equal(oQueFazer('VENCIDA', { ...operador, proxima: 'Eva' }), 'Próxima reserva: Eva. Toque em Chamar pelo WhatsApp.');
  assert.equal(oQueFazer('VENCIDA', { ...consulta, proxima: 'Eva' }), 'Próxima reserva: Eva.');
  assert.equal(oQueFazer('COBERTA', gestao), null);
  assert.equal(oQueFazer('DESCOBERTA', { ...gestao, noPlano: false }), null);
  assert.equal(oQueFazer('DESCOBERTA', { ...gestao, pendente: true }), 'A festa foi remarcada ou mudou de unidade: revise o turno antes de convidar.');
});
