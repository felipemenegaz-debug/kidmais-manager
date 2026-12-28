import assert from 'node:assert/strict';
import test from 'node:test';
import { aprovacaoServe, detalhesDoTopo, fraseDoTopo, origemDasVagas, MSG_CHAMADA_MUDOU, MSG_GESTAO_APROVA, pendenciasDoResumo, proximoPassoDaChamada, resumoDaEquipe, type PedidoChamada, type ReservaDaChamada, type VagaDaChamada } from './chamar.ts';
import { comandoConviteSchema } from './convites-schema.ts';
import { mensagemDeAviso, nomeNaSaudacao, numeroWhatsApp } from './convites-mensagem.ts';

/** Tela A (21/12/2026): regra pura de "Chamar pelo WhatsApp" (qual comando existente vem a seguir), resumo do topo e aviso sem link. */
const VAGA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', P = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', R = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', AP = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const pedido = (extra: Partial<PedidoChamada> = {}): PedidoChamada => ({ vagaId: VAGA, prestadorId: P, nome: 'Bia Lima', valorCentavos: 18000, compensacaoCentavos: 0, prazoMinutos: 1440, ...extra });
const vaga = (reservas: ReservaDaChamada[]): VagaDaChamada => ({ vagaId: VAGA, revisao: 3, lista: 'f'.repeat(64), reservas });
const reserva = (extra: Partial<ReservaDaChamada> = {}): ReservaDaChamada => ({ id: R, prestadorId: P, aprovacaoVale: false, aprovacao: null, ...extra });
const aprovada = (extra: Partial<ReservaDaChamada> = {}) => reserva({ aprovacaoVale: true, aprovacao: AP, valorCentavos: 18000, compensacaoCentavos: 0, ...extra });
const gestao = { gestao: true, feitos: [] as const }, operador = { gestao: false, feitos: [] as const };
/** Todo comando que a chamada monta tem de passar no esquema que o servidor já usa (nenhum campo novo, nenhuma regra nova). */
function valido(corpo: Record<string, unknown>) {
  const r = comandoConviteSchema.safeParse({ chave: '99999999-9999-4999-8999-999999999999', versaoId: '88888888-8888-4888-8888-888888888888', vagaId: VAGA, ...corpo });
  assert.equal(r.success, true, JSON.stringify(r.success ? null : r.error.issues));
}

test('chamar: as três situações de partida levam ao comando certo, na ordem adicionar → aprovar → convidar', () => {
  // 1) Ainda não é reserva.
  let p = proximoPassoDaChamada(pedido(), vaga([]), gestao);
  assert.equal(p.tipo, 'ENVIAR'); if (p.tipo !== 'ENVIAR') return;
  assert.deepEqual(p.corpo, { acao: 'adicionar_reserva', revisao: 3, lista: 'f'.repeat(64), prestadorId: P }); valido(p.corpo);
  // 2) É reserva, sem aprovação válida.
  p = proximoPassoDaChamada(pedido({ compensacaoCentavos: 5000 }), vaga([reserva()]), gestao);
  assert.equal(p.tipo, 'ENVIAR'); if (p.tipo !== 'ENVIAR') return;
  assert.deepEqual(p.corpo, { acao: 'aprovar_reserva', revisao: 3, lista: 'f'.repeat(64), reservaId: R, valorCentavos: 18000, compensacaoCentavos: 5000 }); valido(p.corpo);
  // 3) Reserva aprovada para o valor e a compensação informados.
  p = proximoPassoDaChamada(pedido({ prazoMinutos: 2880 }), vaga([aprovada()]), gestao);
  assert.equal(p.tipo, 'ENVIAR'); if (p.tipo !== 'ENVIAR') return;
  assert.deepEqual(p.corpo, { acao: 'criar_oferta', revisao: 3, reservaId: R, aprovacao: AP, prazoMinutos: 2880, valorCentavos: 18000, compensacaoCentavos: 0 }); valido(p.corpo);
  assert.match(p.sucesso, /Convite criado para Bia Lima\. Copie a mensagem ou abra no WhatsApp para enviar\./);
});

test('chamar: aprovação que existe só serve à Gestão se o valor e a compensação forem os informados; senão aprova de novo', () => {
  assert.equal(aprovacaoServe(aprovada(), pedido(), true), true);
  assert.equal(aprovacaoServe(aprovada({ compensacaoCentavos: null }), pedido(), true), true, 'sem compensação é zero');
  assert.equal(aprovacaoServe(aprovada(), pedido({ valorCentavos: 20000 }), true), false);
  assert.equal(aprovacaoServe(aprovada(), pedido({ compensacaoCentavos: 100 }), true), false);
  assert.equal(aprovacaoServe(aprovada({ aprovacaoVale: false }), pedido(), true), false, 'termos mudaram');
  assert.equal(aprovacaoServe(aprovada({ aprovacao: null }), pedido(), true), false);
  for (const p of [pedido({ valorCentavos: 20000 }), pedido({ compensacaoCentavos: 100 })]) {
    const passo = proximoPassoDaChamada(p, vaga([aprovada()]), gestao);
    assert.equal(passo.tipo === 'ENVIAR' && passo.acao, 'aprovar_reserva');
  }
});

test('chamar: quem não é da Gestão nunca manda valor nem aprova', () => {
  const semValor = pedido({ valorCentavos: null });
  // Reserva aprovada: convite sem valor (o servidor usa o aprovado).
  const p = proximoPassoDaChamada(semValor, vaga([reserva({ aprovacaoVale: true, aprovacao: AP })]), operador);
  assert.equal(p.tipo, 'ENVIAR'); if (p.tipo !== 'ENVIAR') return;
  assert.deepEqual(p.corpo, { acao: 'criar_oferta', revisao: 3, reservaId: R, aprovacao: AP, prazoMinutos: 1440 }); valido(p.corpo);
  // Fora da lista: adiciona; depois de adicionar, para e explica.
  const a = proximoPassoDaChamada(semValor, vaga([]), operador);
  assert.equal(a.tipo === 'ENVIAR' && a.acao, 'adicionar_reserva');
  assert.deepEqual(proximoPassoDaChamada(semValor, vaga([reserva()]), { gestao: false, feitos: ['adicionar_reserva'] }),
    { tipo: 'FIM', mensagem: `Bia Lima entrou na lista de reservas. ${MSG_GESTAO_APROVA}` });
  // Já na lista, sem aprovação: nada a enviar.
  assert.deepEqual(proximoPassoDaChamada(semValor, vaga([reserva()]), operador), { tipo: 'ERRO', mensagem: `Bia Lima já está na lista de reservas. ${MSG_GESTAO_APROVA}` });
  assert.equal(MSG_GESTAO_APROVA, 'A Gestão precisa aprovar o valor antes do convite.');
  // Em nenhum caminho sai aprovar_reserva nem valor.
  for (const rs of [[], [reserva()], [reserva({ aprovacaoVale: true, aprovacao: AP })]]) for (const feitos of [[], ['adicionar_reserva']] as const) {
    const x = proximoPassoDaChamada(semValor, vaga(rs), { gestao: false, feitos });
    if (x.tipo === 'ENVIAR') { assert.notEqual(x.acao, 'aprovar_reserva'); assert.equal('valorCentavos' in x.corpo, false); assert.equal('compensacaoCentavos' in x.corpo, false); }
  }
});

test('chamar: um passo nunca se repete; estado que não mudou como esperado para a chamada', () => {
  const mudou = { tipo: 'ERRO', mensagem: MSG_CHAMADA_MUDOU };
  assert.deepEqual(proximoPassoDaChamada(pedido(), vaga([]), { gestao: true, feitos: ['adicionar_reserva'] }), mudou, 'a reserva adicionada não apareceu');
  assert.deepEqual(proximoPassoDaChamada(pedido(), vaga([reserva()]), { gestao: true, feitos: ['adicionar_reserva', 'aprovar_reserva'] }), mudou, 'a aprovação não ficou como pedido');
  assert.deepEqual(proximoPassoDaChamada(pedido(), vaga([aprovada()]), { gestao: true, feitos: ['criar_oferta'] }), mudou);
  assert.deepEqual(proximoPassoDaChamada(pedido({ valorCentavos: null }), vaga([reserva()]), gestao), { tipo: 'ERRO', mensagem: 'Informe o valor.' });
  // Depois de adicionar, a Gestão segue para aprovar; depois de aprovar, para convidar.
  const p1 = proximoPassoDaChamada(pedido(), vaga([reserva()]), { gestao: true, feitos: ['adicionar_reserva'] });
  assert.equal(p1.tipo === 'ENVIAR' && p1.acao, 'aprovar_reserva');
  const p2 = proximoPassoDaChamada(pedido(), vaga([aprovada()]), { gestao: true, feitos: ['adicionar_reserva', 'aprovar_reserva'] });
  assert.equal(p2.tipo === 'ENVIAR' && p2.acao, 'criar_oferta');
});

test('resumo do topo: confirmado = tem titular; aguardando = convite aberto sem titular; o resto está sem ninguém; encerrada não conta', () => {
  const vagas = [
    { id: 'a', encerrada: false, titular: { nome: 'Ana' } }, { id: 'b', encerrada: false, titular: { nome: 'Bia' } },
    { id: 'c', encerrada: false, titular: null }, { id: 'd', encerrada: false, titular: null }, { id: 'e', encerrada: true, titular: null },
  ];
  const convites = [{ vagaId: 'a', convite: { id: 'x' } }, { vagaId: 'c', convite: { id: 'y' } }, { vagaId: 'd', convite: null }, { vagaId: 'e', convite: { id: 'z' } }];
  const r = resumoDaEquipe(vagas, convites);
  assert.deepEqual(r, { total: 4, confirmados: 2, aguardando: 1, semNinguem: 1 }, 'titular com convite aberto conta como confirmado, uma vez só');
  assert.equal(fraseDoTopo(r), '2 de 4 vagas preenchidas · faltam 2');
  assert.deepEqual(detalhesDoTopo(r), ['1 aguardando resposta', '1 vaga sem ninguém chamado']);
  assert.equal(fraseDoTopo({ total: 6, confirmados: 5 }), '5 de 6 vagas preenchidas · falta 1');
  assert.equal(fraseDoTopo({ total: 1, confirmados: 0 }), '0 de 1 vaga preenchida · falta 1');
  assert.equal(fraseDoTopo({ total: 6, confirmados: 6 }), 'Equipe completa: 6 vagas preenchidas');
  assert.equal(fraseDoTopo({ total: 1, confirmados: 1 }), 'Equipe completa: 1 vaga preenchida');
  assert.deepEqual(resumoDaEquipe(vagas, null), { total: 4, confirmados: 2, aguardando: 0, semNinguem: 2 }, 'sem convites instalados');
  // Ninguém aguardando: a frase já diz tudo, sem zeros.
  assert.deepEqual(detalhesDoTopo(resumoDaEquipe(vagas, null)), []);
  assert.deepEqual(detalhesDoTopo({ total: 3, confirmados: 0, aguardando: 3, semNinguem: 0 }), ['3 aguardando resposta']);
  assert.deepEqual(detalhesDoTopo({ total: 3, confirmados: 0, aguardando: 1, semNinguem: 2 }), ['1 aguardando resposta', '2 vagas sem ninguém chamado']);
  assert.deepEqual(resumoDaEquipe([], []), { total: 0, confirmados: 0, aguardando: 0, semNinguem: 0 });
  assert.deepEqual(pendenciasDoResumo({ aRevisar: 0, conflitos: 0, aConfirmar: 0 }), []);
  assert.deepEqual(pendenciasDoResumo({ aRevisar: 0, conflitos: 0 }), [], 'quem não vê valores não recebe a contagem');
  assert.deepEqual(pendenciasDoResumo({ aRevisar: 1, conflitos: 1, aConfirmar: 1 }), ['1 turno a revisar', '1 conflito de horário', '1 valor a confirmar']);
  assert.deepEqual(pendenciasDoResumo({ aRevisar: 2, conflitos: 3, aConfirmar: 4 }), ['2 turnos a revisar', '3 conflitos de horário', '4 valores a confirmar']);
});

test('aviso de quem foi escalado direto: texto simples, sem link, sem prazo e sem aceite, com as datas no formato das mensagens de convite', () => {
  const t = mensagemDeAviso({ nome: 'Claudio', buffet: 'Buffet Alegria', funcao: 'Monitor', inicio: '2026-12-21T16:30', fim: '2026-12-21T21:30' });
  assert.equal(t, 'Olá, Claudio! Buffet Alegria confirma você como Monitor no dia 21/12, das 16:30 às 21:30.');
  assert.doesNotMatch(t, / d[oa] Buffet/, 'sem artigo antes do nome do buffet');
  assert.doesNotMatch(t, /http|acesso|responda|aceit|#t=/i);
  // Instante com fuso vira horário de São Paulo, como na mensagem do convite.
  assert.match(mensagemDeAviso({ nome: 'Ana', buffet: 'B', funcao: 'Garçom', inicio: '2027-06-05T18:00:00.000Z', fim: '2027-06-05T22:00:00.000Z' }), /no dia 05\/06, das 15:00 às 19:00\.$/);
  // Sem o nome do buffet (convites não instalados): frase neutra.
  assert.equal(mensagemDeAviso({ nome: 'Ana', buffet: '', funcao: 'Garçom', inicio: '2027-06-05T15:00', fim: '2027-06-05T19:00' }), 'Olá, Ana! Confirmamos você como Garçom no dia 05/06, das 15:00 às 19:00.');
  // Rodada 2 (P3-7): pessoa é chamada pelo primeiro nome; fornecedor ou empresa, pelo nome inteiro. Sem saber o tipo, primeiro nome.
  assert.equal(nomeNaSaudacao('  Ana  Souza Lima ', 'PESSOA'), 'Ana');
  assert.equal(nomeNaSaudacao('Som e Luz Ltda', 'FORNECEDOR'), 'Som e Luz Ltda');
  assert.equal(nomeNaSaudacao(' Som  e Luz ', 'EMPRESA'), 'Som e Luz');
  assert.equal(nomeNaSaudacao('Ana Souza'), 'Ana'); assert.equal(nomeNaSaudacao('Ana Souza', null), 'Ana');
  // Rodada 2 (P3-8): telefone que serve para o wa.me.
  assert.equal(numeroWhatsApp('(61) 99999-0000'), '5561999990000'); assert.equal(numeroWhatsApp('5561999990000'), '5561999990000');
  for (const ruim of [null, undefined, '', '123', 'sem telefone']) assert.equal(numeroWhatsApp(ruim), '');
});

test('de onde vêm as vagas: soma o que a regra pede, sem as funções que só a festa tem; sem regra, nada', () => {
  // A festa de staging que gerou a dúvida: Premium, 50 convidados, 10 vagas e 3 profissionais no cadastro.
  const funcoes = [2, 1, 1, 2, 3, 1].map(exigidas => ({ exigidas }));
  assert.equal(origemDasVagas({ ok: true, convidados: 50, funcoes: [...funcoes, { exigidas: 4, soNaFesta: true }] }), 'A regra do pacote pede 10 pessoas para 50 convidados.');
  assert.equal(origemDasVagas({ ok: true, convidados: 1, funcoes: [{ exigidas: 1 }] }), 'A regra do pacote pede 1 pessoa para 1 convidado.');
  assert.equal(origemDasVagas({ ok: true, convidados: 50, funcoes: [] }), null);
  for (const x of [{ ok: false as const }, null, undefined]) assert.equal(origemDasVagas(x), null);
});
