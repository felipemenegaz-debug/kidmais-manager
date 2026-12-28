import assert from 'node:assert/strict';
import test from 'node:test';
import { vagaDaEscala, LIMITE_PESSOAS, MSG_SEM_TURNO_LIVRE, MSG_TURNO_A_REVISAR, bloqueadosDaLinha, candidatosDaChamada, combinaBusca, conflitosPorPessoa, contagemDaLinha, filaDaResposta, linhasPorFuncao,
  LIMITE_RESERVAS, MSG_VAGA_GUARDADA, ancoraQueCabe, mensagemDeLembrete, mensagemDoGrupo, motivoSemTurno, nomesDoGrupo, origensParaCopiar, resumoDasLinhas, semResposta, apagarLinkNasFilas, linksSuperados, marcaDoTexto, trocarLinkNasFilas, vagaParaCopiar,
  type ChamadaDaTela, type ConviteDaChamada, type VagaDaLinha } from './chamada-tela.ts';
import { comandoConviteSchema } from './convites-schema.ts';

/** Tela B2 (22/12/2026): linhas por função, candidatos, mensagens do grupo e do lembrete, e os corpos que a tela manda. */
const id = (n: number) => `${String(n).padStart(8, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
const vaga = (n: number, extra: Partial<VagaDaLinha> = {}): VagaDaLinha => ({ id: id(n), funcao: 'Garçom', tarefas: '', inicio: '2027-01-09T15:00', fim: '2027-01-09T20:00',
  encerrada: false, revisar: null, titular: null, ...extra });
const convite = (prestador: number, estado: ConviteDaChamada['estado'], extra: Partial<ConviteDaChamada> = {}): ConviteDaChamada => ({ ofertaId: id(500 + prestador), prestadorId: id(100 + prestador),
  nome: `Pessoa ${prestador}`, telefone: null, estado, prazo: '2027-01-08T18:00:00.000Z', criadoEm: '2027-01-07T10:00', encerradaEm: null, motivoFim: null, linkAbertoEm: null,
  emissoes: 1, escaladaDireto: false, vagaOcupada: null, aceiteEncerrado: null, ...extra });
const chamada = (convites: ConviteDaChamada[], extra: Partial<ChamadaDaTela> = {}): ChamadaDaTela => ({ chamadaId: id(900), vagaId: id(2), funcao: 'Garçom', vagas: [id(1), id(2), id(3)],
  livres: 2, aguardandoResposta: 0, ativa: true, convites, espera: [], primeiraDaEspera: null, aviso: null, ...extra });

test('linha por função: denominador são as vagas abertas, a regra só avisa; etiqueta mais forte por pessoa; lugares vazios', () => {
  const vagas = [vaga(1, { titular: { prestadorId: id(101), nome: 'Pessoa 1' } }), vaga(2), vaga(3), vaga(4, { encerrada: true }), vaga(5, { funcao: ' monitor ' })];
  const c = chamada([convite(1, 'VENCIDA'), convite(2, 'ABERTA'), convite(3, 'ESPERA'), convite(4, 'RECUSADA'), convite(5, 'ABERTA', { escaladaDireto: true }), convite(6, 'REVOGADA')]);
  const [g, m] = linhasPorFuncao(vagas, { chamadas: [c], regra: [{ chave: 'garçom', rotulo: 'Garçom', exigidas: 5 }, { chave: 'monitor', rotulo: 'Monitor', exigidas: 1 }] });
  assert.equal(g.funcao, 'Garçom');
  assert.deepEqual(contagemDaLinha(g), { conta: '1 de 3', falta: 'faltam 2' });
  assert.equal(g.avisoDaRegra, 'A regra do pacote pede 5 para esta festa.');
  assert.deepEqual(g.pessoas.map(p => [p.nome, p.situacao]), [['Pessoa 1', 'ok'], ['Pessoa 2', 'esp'], ['Pessoa 3', 'espera'], ['Pessoa 4', 'nao']]);
  assert.equal(g.aguardando, 1);
  assert.equal(g.vazios, 1);
  assert.deepEqual(g.turnos.map(t => [t.ancoraId, t.livres]), [[id(2), 2]]);
  assert.equal(m.chave, 'monitor');
  assert.equal(m.avisoDaRegra, null, 'regra igual às vagas abertas: sem aviso');
  assert.equal(m.chamadas.length, 0);
});

test('proposta C: o resumo do topo conta os convites de "Chamar pessoas"; a mesma pessoa em duas funções conta uma vez; a etiqueta separa quem recusou de quem não respondeu', () => {
  const vagas = [vaga(1, { titular: { prestadorId: id(101), nome: 'Pessoa 1' } }), vaga(2), vaga(3), vaga(4), vaga(5, { funcao: 'Monitor' }), vaga(6, { encerrada: true })];
  const g = chamada([convite(2, 'ABERTA'), convite(3, 'ABERTA'), convite(4, 'RECUSADA'), convite(6, 'VENCIDA')], { vagas: [id(1), id(2), id(3), id(4)] });
  const m = chamada([convite(2, 'ABERTA', { ofertaId: id(950) })], { chamadaId: id(901), vagaId: id(5), funcao: 'Monitor', vagas: [id(5)], livres: 1 });
  const linhas = linhasPorFuncao(vagas, { chamadas: [g, m] });
  assert.deepEqual(resumoDasLinhas(linhas), { total: 5, confirmados: 1, semNinguem: 1, aguardando: 2 });
  assert.deepEqual(linhas[0].pessoas.filter(p => p.situacao === 'nao').map(p => [p.nome, p.texto]), [['Pessoa 4', 'recusou'], ['Pessoa 6', 'não respondeu no prazo']]);
  assert.deepEqual(resumoDasLinhas([]), { total: 0, confirmados: 0, semNinguem: 0, aguardando: 0 });
});

test('turnos: vaga com titular ou turno a revisar não é âncora; termos diferentes viram turnos separados', () => {
  const vagas = [vaga(1, { revisar: { mudou: ['data'] } }), vaga(2, { inicio: '2027-01-09T14:00' }), vaga(3), vaga(4, { tarefas: 'bar' })];
  const [g] = linhasPorFuncao(vagas, {});
  assert.deepEqual(g.turnos.map(t => [t.ancoraId, t.livres, t.tarefas]), [[id(2), 1, ''], [id(3), 1, ''], [id(4), 1, 'bar']]);
  const [cheia] = linhasPorFuncao([vaga(1, { titular: { prestadorId: id(101), nome: 'A' } })], {});
  assert.equal(cheia.turnos.length, 0);
  assert.deepEqual(contagemDaLinha(cheia), { conta: '1 de 1', falta: 'completa' });
});

test('bloqueados e candidatos: última festa primeiro, depois a função, depois outras; sem inativos, titulares nem convites vivos', () => {
  const vagas = [vaga(1, { titular: { prestadorId: id(101), nome: 'Ana' } }), vaga(2)];
  const [g] = linhasPorFuncao(vagas, { chamadas: [chamada([convite(2, 'ABERTA'), convite(3, 'ESPERA'), convite(4, 'RECUSADA')])] });
  const individuais = [{ vagaId: id(2), convite: { id: id(700), prestadorId: id(105), nome: 'Eva', prazo: '2027-01-08T18:00:00Z' } }];
  const b = bloqueadosDaLinha(g, individuais);
  assert.deepEqual([...b].sort(), [id(101), id(102), id(103), id(105)].sort());
  const pro = (n: number, nome: string, funcoes: string[], ativo = true) => ({ id: id(100 + n), nome, telefone: n === 7 ? '(11) 98888-7777' : null, funcoes, ativo });
  const prestadores = [pro(1, 'Ana', ['Garçom']), pro(4, 'Duda', ['garçom ']), pro(6, 'Fábio', ['Garçom'], false), pro(7, 'Gil', ['Monitor']), pro(8, 'Hugo', ['Garçom']), pro(9, 'Iara', ['GARÇOM'])];
  const ultima = { data: '2027-01-02', porFuncao: [{ funcao: 'Garçom', pessoas: [{ prestadorId: id(109), nome: 'Iara' }, { prestadorId: id(110), nome: 'Juca Fora Da Lista' }, { prestadorId: id(101), nome: 'Ana' }] },
    { funcao: 'Monitor', pessoas: [{ prestadorId: id(107), nome: 'Gil' }] }] };
  const c = candidatosDaChamada('Garçom', prestadores, ultima, b);
  assert.equal(c.dataUltima, '2027-01-02');
  assert.deepEqual(c.ultima.map(x => x.nome), ['Iara', 'Juca Fora Da Lista']);
  assert.deepEqual(c.daFuncao.map(x => x.nome), ['Duda', 'Hugo']);
  assert.deepEqual(c.outras.map(x => x.nome), ['Gil']);
  assert.equal(candidatosDaChamada('Garçom', prestadores, null, b).dataUltima, null);
  assert.ok(combinaBusca(c.outras[0], 'monitor'));
  assert.ok(combinaBusca(c.outras[0], '98888'));
  assert.ok(combinaBusca(c.daFuncao[1], 'HUGO'));
  assert.ok(!combinaBusca(c.daFuncao[1], 'garcom x'));
  assert.ok(combinaBusca({ id: '', nome: 'Fábio', telefone: null, funcoes: [] }, 'fabio'), 'busca sem acento');
});

test('conflitos por pessoa: prefixo "Nome: " dos avisos, o nome mais longo vence; homônimos não marcam ninguém', () => {
  const avisos = [{ mensagem: 'Ana Lima: também escalada como Monitor 15:00–19:00.' }, { mensagem: 'Ana: outra festa no mesmo horário.' }, { mensagem: 'Turno passa do horário.' },
    { mensagem: 'Bia Souza: outra festa no mesmo horário.' }];
  const m = conflitosPorPessoa(avisos, [{ id: 'a', nome: 'Ana' }, { id: 'al', nome: 'Ana Lima' }, { id: 'b1', nome: 'Bia Souza' }, { id: 'b2', nome: 'Bia Souza' }]);
  assert.deepEqual(m.get('al'), ['também escalada como Monitor 15:00–19:00.']);
  assert.deepEqual(m.get('a'), ['outra festa no mesmo horário.']);
  assert.equal(m.has('b1') || m.has('b2'), false, 'duas Bia Souza: o aviso fica só na lista geral');
  assert.equal(m.size, 2);
});

test('r12 (Astra): turnos por grafia exata, vazios e bloqueios por turno, pendentes individuais, nomes repetidos no grupo, busca', () => {
  // Grafias diferentes da função: a mesma linha, dois turnos (o servidor oferece só o grupo da âncora).
  const [gm] = linhasPorFuncao([vaga(1, { funcao: 'Monitor' }), vaga(2, { funcao: 'MONITOR' })], {});
  assert.equal(gm.chave, 'monitor');
  assert.deepEqual(gm.turnos.map(t => [t.ancoraId, t.livres]), [[id(1), 1], [id(2), 1]]);
  // Manhã e tarde: dois convites de manhã não preenchem a tarde.
  const tarde = { inicio: '2027-01-09T19:00', fim: '2027-01-09T23:00' };
  const vagas = [vaga(1), vaga(2, tarde), vaga(3, { ...tarde, titular: { prestadorId: id(101), nome: 'Ana' } })];
  const manha = chamada([convite(2, 'ABERTA'), convite(3, 'ABERTA'), convite(4, 'ESPERA')], { vagaId: id(1), vagas: [id(1)] });
  const [g] = linhasPorFuncao(vagas, { chamadas: [manha] });
  assert.equal(g.vazios, 1, 'a vaga da tarde continua vazia');
  // Ana é titular à tarde: bloqueada à tarde; quem foi chamado de manhã (convite, sem titular) fica livre para a tarde.
  assert.deepEqual([...bloqueadosDaLinha(g, null, id(2))], [id(101)]);
  // Manhã (15h–20h) e tarde (19h–23h) se sobrepõem das 19h às 20h: Ana, titular à tarde, também fica de fora de manhã (23/12).
  assert.deepEqual([...bloqueadosDaLinha(g, null, id(1))].sort(), [id(101), id(102), id(103), id(104)].sort());
  assert.equal(bloqueadosDaLinha(g, null).size, 4, 'sem âncora: a função inteira');
  // Turnos separados ou encostados: titular num não fica de fora do outro (r12); segundos no horário não mudam a conta.
  for (const noite of [{ inicio: '2027-01-09T20:00', fim: '2027-01-09T23:00' }, { inicio: '2027-01-09T20:00:00', fim: '2027-01-09T23:00:00' }]) {
    const [gs] = linhasPorFuncao([vaga(1), vaga(2, { ...noite, titular: { prestadorId: id(101), nome: 'Ana' } })], {});
    assert.equal(bloqueadosDaLinha(gs, null, id(1)).size, 0, `encostado: ${noite.inicio}`);
  }
  // Sobreposição de 30 segundos conta (r1 do Astra, 23/12): chamada até 20:00:30, titular desde 20:00.
  const [g30] = linhasPorFuncao([vaga(1, { fim: '2027-01-09T20:00:30' }), vaga(2, { inicio: '2027-01-09T20:00', fim: '2027-01-09T23:00', titular: { prestadorId: id(101), nome: 'Ana' } })], {});
  assert.ok(bloqueadosDaLinha(g30, null, id(1)).has(id(101)));
  // Titular num turno que se sobrepõe, com vaga a revisar: o horário pode estar velho, não bloqueia.
  const [gv] = linhasPorFuncao([vaga(1), vaga(2, { ...tarde, revisar: { mudou: ['data'] }, titular: { prestadorId: id(101), nome: 'Ana' } })], {});
  assert.equal(bloqueadosDaLinha(gv, null, id(1)).size, 0);
  // Já combinei: titular num turno sobreposto também fica de fora.
  assert.deepEqual([...bloqueadosDaLinha(g, null, id(1), true)], [id(101)]);
  // O caso do teste em staging: confirmado das 17h às 21h, chamada para 16h30–21h30 da mesma função.
  const [gx] = linhasPorFuncao([vaga(1, { inicio: '2027-03-06T16:30', fim: '2027-03-06T21:30' }),
    vaga(2, { inicio: '2027-03-06T17:00', fim: '2027-03-06T21:00', titular: { prestadorId: id(101), nome: 'Claudio' } })], {});
  assert.ok(bloqueadosDaLinha(gx, null, id(1)).has(id(101)));
  assert.deepEqual(candidatosDaChamada('Garçom', [{ id: id(101), nome: 'Claudio', telefone: null, funcoes: ['Garçom'], ativo: true }], null, bloqueadosDaLinha(gx, null, id(1))).daFuncao, []);
  // Convite individual aberto (de antes da B2) aparece em Sem resposta, com o turno da vaga dele.
  const individuais = [{ vagaId: id(2), convite: { id: id(700), prestadorId: id(105), nome: 'Eva', prazo: '2027-01-08T18:00:00Z', telefone: '11988887777', linkAbertoEm: null } }];
  const [gi] = linhasPorFuncao(vagas, { chamadas: [manha], individuais });
  assert.equal(gi.vazios, 0, 'Eva aguardando ocupa a vaga da tarde');
  const pend = semResposta(gi, individuais);
  assert.deepEqual(pend.map(x => [x.nome, x.ancoraId, x.inicio, x.individual]), [['Pessoa 2', id(1), vagas[0].inicio, false], ['Pessoa 3', id(1), vagas[0].inicio, false],
    ['Eva', id(2), tarde.inicio, true]]);
  assert.equal(pend[2].telefone, '11988887777');
  // Turno a revisar: a mensagem manda revisar, e o +1 copia uma vaga sem pendência.
  const [rv] = linhasPorFuncao([vaga(1, { revisar: { mudou: ['data'] } }), vaga(2, { titular: { prestadorId: id(101), nome: 'Ana' } })], {});
  assert.equal(motivoSemTurno(rv), MSG_TURNO_A_REVISAR);
  assert.equal(vagaParaCopiar(rv)?.id, id(2));
  const [cheia] = linhasPorFuncao([vaga(1, { titular: { prestadorId: id(101), nome: 'Ana' } })], {});
  assert.equal(motivoSemTurno(cheia), MSG_SEM_TURNO_LIVRE);
  assert.equal(vagaParaCopiar(linhasPorFuncao([vaga(1, { revisar: { mudou: ['data'] } })], {})[0]), null);
  // Nomes do grupo: primeiro nome; repetido vai com o nome completo; se ainda repetir, ambíguo.
  const completo = (x: string) => ({ a: 'Ana Silva', b: 'Ana Costa', c: 'Bia Lima', d: 'Ana Silva' } as Record<string, string>)[x];
  assert.deepEqual(nomesDoGrupo([{ prestadorId: 'a', nome: 'Ana' }, { prestadorId: 'b', nome: 'Ána' }, { prestadorId: 'c', nome: 'Bia' }], completo),
    { nomes: ['Ana Silva', 'Ana Costa', 'Bia'], ambiguo: false });
  assert.equal(nomesDoGrupo([{ prestadorId: 'a', nome: 'Ana' }, { prestadorId: 'd', nome: 'Ana' }], completo).ambiguo, true);
  // Busca: telefone só quando a busca parece telefone.
  const bia = { id: '', nome: 'Bia', telefone: '(11) 92222-3333', funcoes: [] };
  assert.ok(!combinaBusca(bia, 'Ana 2'));
  assert.ok(combinaBusca(bia, '92222'));
  assert.ok(combinaBusca(bia, '(11) 9'));
});

test('r13 (Astra): reabertura guarda a vaga, revisão parcial, já combinei, âncora com lugar na lista, origem do +1, desfecho individual, nomes com espaço', () => {
  // Uma vaga livre guardada para a reabertura: o turno não anuncia lugar; o motivo explica.
  const reab = chamada([convite(2, 'ABERTA')], { vagaId: id(1), vagas: [id(1)], aguardandoResposta: 1 });
  const [gr] = linhasPorFuncao([vaga(1)], { chamadas: [reab, { ...reab, chamadaId: id(901) }] });
  assert.equal(gr.turnos.length, 0);
  assert.equal(motivoSemTurno(gr), MSG_VAGA_GUARDADA);
  const [gr2] = linhasPorFuncao([vaga(1), vaga(2)], { chamadas: [chamada([], { vagaId: id(1), vagas: [id(1), id(2)], aguardandoResposta: 1 }), chamada([], { chamadaId: id(901), vagaId: id(1), vagas: [id(1), id(2)], aguardandoResposta: 1 })] });
  assert.equal(gr2.turnos[0].livres, 1, 'a contagem do servidor vale uma vez por grupo');
  // Revisão parcial: a pendente fica num grupo próprio; titular nela não bloqueia a revisada; convites da revisada não apagam o vazio da pendente.
  const pend = vaga(1, { revisar: { mudou: ['salao'] } }), rev = vaga(2);
  const [gp] = linhasPorFuncao([pend, rev], { chamadas: [chamada([convite(2, 'ABERTA'), convite(3, 'ABERTA')], { vagaId: id(2), vagas: [id(2)] })] });
  assert.equal(gp.vazios, 1, 'a pendente continua vazia');
  const [gt] = linhasPorFuncao([vaga(1, { revisar: { mudou: ['salao'] }, titular: { prestadorId: id(101), nome: 'Ana' } }), rev], {});
  assert.equal(bloqueadosDaLinha(gt, null, id(2)).size, 0);
  // Já combinei: quem tem convite aberto pode ser escalada direto; o titular continua de fora.
  const [gc] = linhasPorFuncao([vaga(1), vaga(2, { titular: { prestadorId: id(101), nome: 'Ana' } })], { chamadas: [chamada([convite(2, 'ABERTA')], { vagaId: id(1), vagas: [id(1), id(2)] })] });
  assert.deepEqual([...bloqueadosDaLinha(gc, null, id(1), true)], [id(101)]);
  assert.ok(bloqueadosDaLinha(gc, null, id(1)).has(id(102)));
  // Âncora: a primeira vaga do turno com lugar na lista de reservas.
  const [ga] = linhasPorFuncao([vaga(1), vaga(2)], {});
  assert.deepEqual(ga.turnos[0].ancoras, [id(1), id(2)]);
  const cheia = Array.from({ length: LIMITE_RESERVAS }, (_, i) => ({ prestadorId: id(200 + i), nome: `R${i}` }));
  const ind = [{ vagaId: id(1), convite: null, reservas: cheia }];
  assert.equal(ancoraQueCabe(ga.turnos[0], ind, [id(300)]), id(2));
  assert.equal(ancoraQueCabe(ga.turnos[0], ind, [id(200)]), id(1), 'quem já está na lista não conta como nova');
  assert.equal(ancoraQueCabe(ga.turnos[0], [...ind, { vagaId: id(2), convite: null, reservas: cheia }], [id(300)]), null);
  // +1 vaga: uma origem por turno diferente.
  const tarde = { inicio: '2027-01-09T19:00', fim: '2027-01-09T23:00' };
  assert.deepEqual(origensParaCopiar({ vagas: [vaga(1), vaga(2), vaga(3, tarde)] }).map(v => v.id), [id(1), id(3)]);
  // Convite individual recusado ou vencido: etiqueta pelo id da pessoa no histórico.
  const hist = [{ vagaId: id(1), convite: null, reservas: [{ prestadorId: id(105), nome: 'Eva Reis' }], historico: [{ id: id(700), prestadorId: id(105), nome: 'Eva Reis', estado: 'RECUSADA' }] }];
  const [gh] = linhasPorFuncao([vaga(1)], { individuais: hist });
  assert.deepEqual(gh.pessoas.map(p => [p.prestadorId, p.situacao]), [[id(105), 'nao']]);
  // Titular de manhã convidada à tarde: a etiqueta é "confirmou", mas ela conta como aguardando.
  const [gw] = linhasPorFuncao([vaga(1, { titular: { prestadorId: id(102), nome: 'Pessoa 2' } }), vaga(2, tarde)], { chamadas: [chamada([convite(2, 'ABERTA')], { vagaId: id(2), vagas: [id(2)] })] });
  assert.equal(gw.aguardando, 1);
  // Homônimos que só diferem no espaço: ambíguo.
  assert.equal(nomesDoGrupo([{ prestadorId: 'a', nome: 'Ana' }, { prestadorId: 'b', nome: 'Ana' }], x => (x === 'a' ? 'Ana Silva' : 'Ana  Silva')).ambiguo, true);
});

test('r14 (Astra): valor da vaga enviada, homônimas no histórico, nome completo faltando, escala na vaga certa, vaga guardada na escala, +1 por valor, âncora ocupada, conflito da escala', () => {
  // Âncora ocupada: o chamar_pessoas aceita a vaga com titular quando o grupo tem outra livre.
  const [go] = linhasPorFuncao([vaga(1), vaga(2, { titular: { prestadorId: id(101), nome: 'Ana' } })], {});
  assert.deepEqual(go.turnos[0].ancoras, [id(1), id(2)]);
  assert.deepEqual(go.turnos[0].livresIds, [id(1)]);
  const cheia = Array.from({ length: LIMITE_RESERVAS }, (_, i) => ({ prestadorId: id(200 + i), nome: `R${i}` }));
  assert.equal(ancoraQueCabe(go.turnos[0], [{ vagaId: id(1), convite: null, reservas: cheia }], [id(300)]), id(2));
  // Homônimas no histórico: cada desfecho vai para o id certo, mesmo sem reserva.
  const [gh] = linhasPorFuncao([vaga(1)], { individuais: [{ vagaId: id(1), convite: null, reservas: [{ prestadorId: id(106), nome: 'Eva' }],
    historico: [{ id: id(700), prestadorId: id(105), nome: 'Eva', estado: 'RECUSADA' }, { id: id(701), prestadorId: id(106), nome: 'Eva', estado: 'VENCIDA' }] }] });
  assert.deepEqual(gh.pessoas.map(p => p.prestadorId).sort(), [id(105), id(106)]);
  // Primeiro nome repetido sem nome completo no cadastro: ambíguo (uma mensagem por pessoa).
  assert.equal(nomesDoGrupo([{ prestadorId: 'a', nome: 'Ana' }, { prestadorId: 'b', nome: 'Ana' }], x => (x === 'a' ? 'Ana Silva' : null)).ambiguo, true);
  assert.equal(nomesDoGrupo([{ prestadorId: 'a', nome: 'Ana' }, { prestadorId: 'b', nome: 'Bia' }], () => null).ambiguo, false);
  // Escala direta: a vaga do convite individual da pessoa; senão uma sem convite de outra pessoa.
  const [ge] = linhasPorFuncao([vaga(1), vaga(2), vaga(3)], {});
  const conv = (v: number, p: number) => ({ vagaId: id(v), convite: { id: id(800 + v), prestadorId: id(p), nome: `P${p}`, prazo: '2027-01-08T21:00:00.000Z' } });
  assert.equal(vagaDaEscala(ge.turnos[0], [conv(1, 102), conv(2, 101)], id(101)), id(2));
  assert.equal(vagaDaEscala(ge.turnos[0], [conv(1, 102)], id(103)), id(2));
  // Vaga guardada para a reabertura: some do convite, mas a escala direta ainda a vê.
  const [gg] = linhasPorFuncao([vaga(1)], { chamadas: [chamada([], { vagaId: id(1), vagas: [id(1)], aguardandoResposta: 1 })] });
  assert.equal(gg.turnos.length, 0);
  assert.deepEqual(gg.turnosEscala.map(t => t.livresIds), [[id(1)]]);
  // +1 vaga: mesmas horas e tarefas com valores diferentes são duas origens.
  const comValor = (n: number, valorCentavos: number) => ({ ...vaga(n), valorCentavos });
  assert.deepEqual(origensParaCopiar({ vagas: [comValor(1, 18000), comValor(2, 24000), comValor(3, 18000)] }).map(v => v.id), [id(1), id(2)]);
  // Conflito do designar (sem "Nome: "): vai para a única pessoa enviada; aviso de horário não.
  const m = conflitosPorPessoa([{ tipo: 'CONFLITO', mensagem: 'O profissional já está escalado em outra festa.' }, { tipo: 'FORA_DO_HORARIO', mensagem: 'Fora do horário.' }], [{ id: id(101), nome: 'Ana' }], id(101));
  assert.deepEqual([...m.entries()], [[id(101), ['O profissional já está escalado em outra festa.']]]);
});

test('mensagem do grupo: primeiro nome e link pessoal de cada um, sem valores; lembrete sem link', () => {
  const g = mensagemDoGrupo({ buffet: 'Casa Alegria', funcao: 'Garçom', inicio: '2027-01-09T15:00', fim: '2027-01-09T20:00', prazo: '2027-01-08T21:00:00.000Z', lugares: 2,
    pessoas: [{ nome: 'Ana', link: 'https://x/acesso/equipe#t=a' }, { nome: 'Bia', link: 'https://x/acesso/equipe#t=b' }] });
  assert.match(g, /^Olá, pessoal! Casa Alegria precisa de 2 pessoas para trabalhar como Garçom no dia 09\/01, das 15:00 às 20:00\./);
  assert.match(g, /responda até 08\/01 às 18:00/);
  assert.match(g, /\n\nAna: https:\/\/x\/acesso\/equipe#t=a\nBia: https:\/\/x\/acesso\/equipe#t=b$/);
  assert.doesNotMatch(g, /R\$/);
  assert.match(mensagemDoGrupo({ buffet: '', funcao: 'Monitor', inicio: '2027-01-09T15:00', fim: '2027-01-09T20:00', prazo: '2027-01-08T21:00:00.000Z', lugares: 1, pessoas: [] }), /^Olá, pessoal! Precisamos de 1 pessoa para/);
  const l = mensagemDeLembrete({ nome: 'Ana', buffet: 'Casa Alegria', funcao: 'Garçom', inicio: '2027-01-09T15:00', fim: '2027-01-09T20:00', prazo: '2027-01-08T21:00:00.000Z' });
  assert.equal(l, 'Olá, Ana! Casa Alegria lembra: falta você responder o convite para trabalhar como Garçom no dia 09/01, das 15:00 às 20:00. Responda pelo link do convite até 08/01 às 18:00. Se não encontrar o link, avise por aqui.');
  assert.doesNotMatch(l, /http/);
});

test('sem resposta: só convite aberto e não escalado direto, com a âncora da chamada', () => {
  const [g] = linhasPorFuncao([vaga(1), vaga(2)], { chamadas: [chamada([convite(1, 'ABERTA'), convite(2, 'ABERTA', { escaladaDireto: true }), convite(3, 'ESPERA')])] });
  assert.deepEqual(semResposta(g).map(x => [x.nome, x.ancoraId]), [['Pessoa 1', id(2)]]);
});

test('fila da resposta: segredos só da criação; a repetição avisa que os links não voltam', () => {
  const ctx = { funcao: 'Garçom', inicio: '2027-01-09T15:00', fim: '2027-01-09T20:00', lugares: 2 };
  const nova = filaDaResposta({ vagaId: id(2), chamadaId: id(900), revisao: 3, prazo: '2027-01-08T21:00:00.000Z', convites: [{ ofertaId: id(501), prestadorId: id(101), nome: 'Ana', segredo: 's1' }] }, ctx);
  assert.equal(nova.repetida, false);
  assert.deepEqual(nova.fila?.itens, [{ ofertaId: id(501), prestadorId: id(101), nome: 'Ana', segredo: 's1' }]);
  assert.equal(nova.fila?.prazo, '2027-01-08T21:00:00.000Z');
  assert.deepEqual(filaDaResposta({ vagaId: id(2), chamadaId: id(900), convites: [{ ofertaId: id(501), prestadorId: id(101), nome: 'Ana' }] }, ctx), { fila: null, repetida: true });
  assert.deepEqual(filaDaResposta({ ok: true }, ctx), { fila: null, repetida: false });
});

test('corpos da tela B2 passam nos schemas do servidor', () => {
  const base = { chave: id(1), versaoId: id(2) };
  const ok = (r: { success: boolean; error?: unknown }) => assert.ok(r.success, JSON.stringify(r.error));
  ok(comandoConviteSchema.safeParse({ ...base, acao: 'chamar_pessoas', vagaId: id(3), revisao: 2, pessoas: [id(101), id(102)], prazoMinutos: 1440 }));
  ok(comandoConviteSchema.safeParse({ ...base, acao: 'chamar_pessoas', vagaId: id(3), revisao: 2, pessoas: [id(101)], prazoMinutos: 180, valorCentavos: 18000, confirmarAvisos: true }));
  ok(comandoConviteSchema.safeParse({ ...base, acao: 'reabrir_espera', vagaId: id(3), ofertaId: id(501), prazoMinutos: 1440 }));
  ok(comandoConviteSchema.safeParse({ ...base, acao: 'gerar_link', vagaId: id(3), ofertaId: id(501) }));
  assert.ok(!comandoConviteSchema.safeParse({ ...base, acao: 'chamar_pessoas', vagaId: id(3), revisao: 2, pessoas: Array.from({ length: LIMITE_PESSOAS + 1 }, (_, i) => id(100 + i)) }).success, 'mais de 20 pessoas');
  ok(comandoConviteSchema.safeParse({ ...base, acao: 'chamar_pessoas', vagaId: id(3), revisao: 2, pessoas: Array.from({ length: LIMITE_PESSOAS }, (_, i) => id(100 + i)) }));
});

test('proposta C (Astra): convite individual de vaga já coberta não cobre a vaga livre; entre recusa e prazo vencido vale o mais recente; link novo substitui o da lista de mensagens', () => {
  const vagas = [vaga(1, { titular: { prestadorId: id(101), nome: 'Pessoa 1' } }), vaga(2)];
  const conv = { id: id(700), prestadorId: id(105), nome: 'Eva', prazo: '2027-01-08T18:00:00Z' };
  assert.equal(linhasPorFuncao(vagas, { individuais: [{ vagaId: id(1), convite: conv }] })[0].vazios, 1);
  assert.equal(linhasPorFuncao(vagas, { individuais: [{ vagaId: id(2), convite: conv }] })[0].vazios, 0);

  const duas = [vaga(2), vaga(3)];
  const [ana] = linhasPorFuncao(duas, { individuais: duas.map((v, i) => ({ vagaId: v.id, convite: { ...conv, id: id(710 + i) } })) });
  assert.deepEqual([ana.vazios, ana.aguardando], [0, 1], 'duas vagas com convite, uma pessoa aguardando');
  assert.equal(linhasPorFuncao(duas, { individuais: [{ vagaId: id(2), convite: conv }], chamadas: [chamada([convite(2, 'ABERTA')], { vagas: [id(2), id(3)] })] })[0].vazios, 0);

  const historico = (em: string) => [{ vagaId: id(2), convite: null, historico: [{ id: id(701), prestadorId: id(104), nome: 'Pessoa 4', estado: 'RECUSADA', encerradaEm: em }] }];
  const texto = (em: string) => linhasPorFuncao(vagas, { individuais: historico(em), chamadas: [chamada([convite(4, 'VENCIDA')])] })[0].pessoas.find(p => p.nome === 'Pessoa 4')?.texto;
  assert.equal(texto('2027-01-05T10:00'), 'não respondeu no prazo');
  assert.equal(texto('2027-01-09T10:00'), 'recusou');

  const fila = { chamadaId: id(900), vagaId: id(2), funcao: 'Garçom', inicio: '', fim: '', prazo: '2027-01-08T18:00:00.000Z', lugares: 1,
    itens: [{ ofertaId: 'o1', prestadorId: 'p1', nome: 'Ana', segredo: 'A' }, { ofertaId: 'o2', prestadorId: 'p2', nome: 'Bia', segredo: 'B' }] };
  assert.deepEqual(trocarLinkNasFilas([fila], { ofertaId: 'o1', segredo: 'N', prazo: '2027-01-08T18:00:00Z' })[0].itens.map(i => i.segredo), ['N', 'B']);
  assert.deepEqual(trocarLinkNasFilas([fila], { ofertaId: 'o1', segredo: 'N', prazo: '2027-01-09T18:00:00Z' })[0].itens.map(i => i.segredo), ['B'], 'outro prazo: sai da lista');
  assert.deepEqual(trocarLinkNasFilas([{ ...fila, itens: fila.itens.slice(0, 1) }], { ofertaId: 'o1', segredo: 'N', prazo: '2027-01-09T18:00:00Z' }), []);
  assert.deepEqual(trocarLinkNasFilas([fila], { ofertaId: 'x', segredo: 'N', prazo: '' }), [fila]);
  const sem = apagarLinkNasFilas([fila], o => o === 'o1');
  assert.deepEqual(sem[0].itens.map(i => [i.ofertaId, i.segredo]), [['o1', null], ['o2', 'B']], 'a pessoa continua na lista');
  assert.deepEqual(trocarLinkNasFilas(sem, { ofertaId: 'o1', segredo: 'N', prazo: fila.prazo })[0].itens.map(i => i.segredo), ['N', 'B'], 'o link novo completa');

  // Vencimento 45 s depois da recusa; e recusa depois do prazo, com o vencimento registrado só mais tarde.
  const com = (recusa: string, prazo: string, registro: string | null) => linhasPorFuncao(vagas, { individuais: historico(recusa), chamadas: [chamada([convite(4, 'VENCIDA', { prazo, encerradaEm: registro })])] })[0]
    .pessoas.find(p => p.nome === 'Pessoa 4')?.texto;
  assert.equal(com('2027-01-08T10:00', '2027-01-08T13:00:45.000Z', null), 'não respondeu no prazo');
  assert.equal(com('2027-01-08T11:00', '2027-01-08T13:00:00.000Z', '2027-01-08T12:00'), 'recusou');
});

test('link trocado em outro lugar: só emissão maior apaga; a marca do texto muda com o link e não o contém', () => {
  const lidos = [{ ofertaId: 'a', emissoes: 2 }, { ofertaId: 'b', emissoes: 1 }, { ofertaId: 'c', emissoes: 1 }, { ofertaId: 'd', emissoes: 9 }];
  assert.deepEqual(linksSuperados({ a: 1, b: 1, c: 2 }, lidos), ['a'], 'leitura antiga (c) e convite sem link aqui (d) não contam');
  const x = 'Bia: https://x/#t=' + 'B'.repeat(43), y = 'Bia: https://x/#t=' + 'N'.repeat(43);
  assert.equal(marcaDoTexto(x), marcaDoTexto(x)); assert.notEqual(marcaDoTexto(x), marcaDoTexto(y)); assert.doesNotMatch(marcaDoTexto(x), /B{5}/);
});

test('mensagem do grupo sem lugar livre: não promete vaga, diz que o aceite leva à espera', () => {
  const m = { buffet: 'Buffet X', funcao: 'Garçom', inicio: '2027-01-08T15:00', fim: '2027-01-08T19:00', prazo: '2027-01-07T18:00:00Z', lugares: 0, pessoas: [{ nome: 'Ana', link: 'L1' }] };
  assert.match(mensagemDoGrupo(m), /já foram preenchidas, mas há lista de espera\..*Quem aceitar entra na lista de espera\.\n\nAna: L1$/s);
  assert.doesNotMatch(mensagemDoGrupo(m), /precisa de/);
  assert.match(mensagemDoGrupo({ ...m, lugares: 2 }), /precisa de 2 pessoas/);
});
