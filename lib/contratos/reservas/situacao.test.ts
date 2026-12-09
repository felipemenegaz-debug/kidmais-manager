import test from 'node:test';
import assert from 'node:assert/strict';
import { horarioParaCliente, prazoCurto, resumoDaReserva, seloVespera, situacaoHorario, TEXTOS_HORARIO, type EntradaHorario } from './situacao.ts';

/** F4b: as cinco linhas da 21.2, os casos da 21.8.2/21.10.10/21.12.7 e o limite `valida_ate = agora`. */
const D = { data: '2026-12-20', inicio: '14:00:00', fim: '18:00:00', configuracaoId: 'cfg', unidadeId: 'uni', salaoId: 'sal' };
const OUTRO = { ...D, data: '2026-12-27' };
const AGORA = '2026-12-08T15:00:00.000Z'; // 08/12 12:00 em Brasília
const R = '2026-12-11T15:00:00.000Z'; // 11/12 12:00
const base: EntradaHorario = {
    agora: AGORA, momento: 'LIBERADO', cliente: 'Ana', d: D, dataDaContratacao: D.data, revisoes: [], versaoId: 'v2', reserva: { id: 'r1', versaoId: 'v2', destino: D, validaAte: R },
    ultimaReservaId: 'r1', versaoParticipou: true, sinal: null, ocupanteDepoisDoPrazo: null, chaveLigada: true, tabela: true,
};
const com = (p: Partial<EntradaHorario>) => situacaoHorario({ ...base, ...p })!;

test('prazoCurto usa o horário de Brasília', () => {
    assert.equal(prazoCurto(R), '11/12 12:00');
    assert.equal(prazoCurto('2026-12-09T02:30:00.000Z'), '08/12 23:30');
});

test('linha 1: só a reserva', () => {
    const s = com({});
    assert.equal(s.tipo, 'RESERVADO');
    assert.equal(s.frase, 'Horário reservado para Ana até 11/12 12:00');
    assert.equal(s.prazo, R);
    assert.deepEqual(s.acoes.renovar, { reservaId: 'r1', versaoId: 'v2' });
    assert.equal(s.acoes.soltar?.aviso, TEXTOS_HORARIO.soltar);
});

test('linha 2: sinal no mesmo destino usa o maior prazo (G<R, G=R, G>R)', () => {
    const g1 = '2026-12-10T15:00:00.000Z', g3 = '2026-12-14T15:00:00.000Z';
    for (const [g, esperado] of [[g1, R], [R, R], [g3, g3]] as const) {
        const s = com({ sinal: { destino: D, ate: g } });
        assert.equal(s.tipo, 'RESERVADO_COM_SINAL');
        assert.equal(s.prazo, esperado);
        assert.equal(s.frase, `Horário reservado até ${prazoCurto(esperado)}`);
        assert.equal(s.detalhe, `Sinal garante até ${prazoCurto(g)}`);
        assert.equal(s.acoes.soltar?.aviso, `O horário continua garantido pelo sinal até ${prazoCurto(g)}.`);
    }
});

test('linha 3: sinal em outro destino é conflito', () => {
    const s = com({ sinal: { destino: OUTRO, ate: R } });
    assert.equal(s.tipo, 'SINAL_OUTRO_DESTINO');
    assert.equal(s.alerta, true);
    assert.match(s.frase, /27\/12\/2026/);
    assert.match(s.detalhe ?? '', /recusada/);
    // r1 (Astra P2): o núcleo recusa Renovar enquanto o sinal garante outro destino; Soltar fica.
    assert.equal(s.acoes.renovar, undefined);
    assert.ok(s.acoes.soltar);
});

test('documento sem salão, reserva no salão A e sinal no salão B: o sinal não soma prazo nem promete o horário ao soltar', () => {
    const doc = { ...D, salaoId: null };
    const s = com({ d: doc, reserva: { id: 'r1', versaoId: 'v2', destino: { ...D, salaoId: 'A' }, validaAte: R },
        sinal: { destino: { ...D, salaoId: 'B' }, ate: '2026-12-14T15:00:00.000Z' } });
    assert.equal(s.tipo, 'RESERVADO');
    assert.equal(s.prazo, R);
    assert.equal(s.acoes.soltar?.aviso, TEXTOS_HORARIO.soltar);
    // r11 (Astra P2): o detalhe diz qual salão o sinal garante e até quando; prazo e selo seguem a reserva.
    assert.equal(s.detalhe, 'O sinal garante outro salão no mesmo horário até 14/12 12:00.');
    const nome = com({ d: doc, reserva: { id: 'r1', versaoId: 'v2', destino: { ...D, salaoId: 'A' }, validaAte: R },
        sinal: { destino: { ...D, salaoId: 'B' }, ate: '2026-12-14T15:00:00.000Z', salaoNome: 'Salão Rosa' } });
    assert.equal(nome.detalhe, 'O sinal garante o salão "Salão Rosa" no mesmo horário até 14/12 12:00.');
    assert.equal(nome.selo, null);
    // Reserva vencida e livre: o vencimento e, em seguida, o sinal do outro salão.
    const vencida = com({ agora: '2026-12-12T15:00:00.000Z', d: doc, reserva: { id: 'r1', versaoId: 'v2', destino: { ...D, salaoId: 'A' }, validaAte: R },
        sinal: { destino: { ...D, salaoId: 'B' }, ate: '2026-12-14T15:00:00.000Z', salaoNome: 'Salão Rosa' } });
    assert.equal(vencida.tipo, 'VENCIDA_LIVRE');
    assert.deepEqual(vencida.detalhes, [TEXTOS_HORARIO.vencidaLivre, 'O sinal garante o salão "Salão Rosa" no mesmo horário até 14/12 12:00.']);
    // Mesmo salão: soma, como na linha 2.
    const mesmo = com({ d: doc, reserva: { id: 'r1', versaoId: 'v2', destino: { ...D, salaoId: 'A' }, validaAte: R },
        sinal: { destino: { ...D, salaoId: 'A' }, ate: '2026-12-14T15:00:00.000Z' } });
    assert.equal(mesmo.tipo, 'RESERVADO_COM_SINAL');
});

test('linha 4: vencida com horário livre mostra Renovar; com a chave desligada não', () => {
    const s = com({ agora: '2026-12-12T15:00:00.000Z' });
    assert.equal(s.tipo, 'VENCIDA_LIVRE');
    assert.equal(s.frase, 'Reserva vencida em 11/12 12:00');
    assert.ok(s.acoes.renovar && s.acoes.soltar);
    const sem = com({ agora: '2026-12-12T15:00:00.000Z', chaveLigada: false });
    assert.equal(sem.tipo, 'VENCIDA_LIVRE');
    assert.equal(sem.acoes.renovar, undefined);
    assert.ok(sem.acoes.soltar, 'Soltar aparece sempre');
    assert.equal(sem.detalhe, TEXTOS_HORARIO.vencidaLivreSemChave);
});

test('linha 5: vencida com horário tomado', () => {
    const s = com({ agora: '2026-12-12T15:00:00.000Z', ocupanteDepoisDoPrazo: 'Bia (pré-reserva)' });
    assert.equal(s.tipo, 'VENCIDA_TOMADA');
    assert.equal(s.frase, 'Reserva vencida; horário ocupado por Bia (pré-reserva).');
    assert.equal(s.detalhe, TEXTOS_HORARIO.vencidaTomada);
    assert.equal(s.acoes.renovar, undefined);
    // r1 (Astra P2): soltar só encerra a reserva vencida; o horário continua ocupado.
    assert.equal(s.acoes.soltar?.aviso, TEXTOS_HORARIO.soltarTomada);
    assert.equal(com({ agora: '2026-12-12T15:00:00.000Z' }).acoes.soltar?.aviso, TEXTOS_HORARIO.soltar);
});

test('limite: valida_ate = agora já não ocupa', () => {
    assert.equal(com({ agora: R }).tipo, 'VENCIDA_LIVRE');
});

test('vencida com o sinal ainda garantindo não pede Renovar', () => {
    const g = '2026-12-14T15:00:00.000Z';
    const s = com({ agora: '2026-12-12T15:00:00.000Z', sinal: { destino: D, ate: g } });
    assert.equal(s.tipo, 'RESERVADO_COM_SINAL');
    assert.equal(s.detalhe, `O sinal garante até ${prazoCurto(g)}`);
    assert.equal(s.acoes.renovar, undefined);
});

test('reserva de outro destino ou de outra versão', () => {
    const s = com({ reserva: { id: 'r1', versaoId: 'v1', destino: OUTRO, validaAte: R } });
    assert.equal(s.tipo, 'RESERVA_OUTRO_DESTINO');
    assert.match(s.frase, /não é o destino da versão liberada/);
    assert.equal(s.acoes.renovar, undefined);
    // r3 (Astra P3): com a V2 em preparação, a frase fala da versão em preparação.
    assert.match(com({ momento: 'PREPARACAO', reserva: { id: 'r1', versaoId: 'v1', destino: OUTRO, validaAte: R } }).frase, /não é o destino da versão em preparação\)\.$/);
    assert.ok(s.acoes.soltar);
    // r2 (Astra P3): mesmo lugar, outra versão (só os convidados mudaram): frase própria, sem "não é o destino".
    const anterior = com({ reserva: { id: 'r1', versaoId: 'v1', destino: D, validaAte: R } });
    assert.equal(anterior.tipo, 'RESERVA_OUTRO_DESTINO');
    assert.equal(anterior.frase, 'Reserva da versão anterior, no mesmo horário, até 11/12 12:00. A versão atual ainda não tem reserva própria.');
    assert.equal(com({ agora: '2026-12-12T15:00:00.000Z', reserva: { id: 'r1', versaoId: 'v1', destino: D, validaAte: R } }).frase,
        'Reserva da versão anterior, no mesmo horário, vencida em 11/12 12:00. A versão atual ainda não tem reserva própria.');
});

test('r2 (Astra P2): Soltar compara o sinal com a reserva, não com o documento atual', () => {
    // Reserva da V1 e sinal em X; a V2 documenta Y: soltar não libera X, porque o sinal continua garantindo.
    const g = '2026-12-14T15:00:00.000Z';
    const s = com({ d: OUTRO, reserva: { id: 'r1', versaoId: 'v1', destino: D, validaAte: R }, sinal: { destino: D, ate: g } });
    assert.equal(s.acoes.soltar?.aviso, `O horário continua garantido pelo sinal até ${prazoCurto(g)}.`);
    // Sinal em outro lugar que a reserva: aviso comum.
    const fora = com({ d: OUTRO, reserva: { id: 'r1', versaoId: 'v1', destino: D, validaAte: R }, sinal: { destino: OUTRO, ate: g } });
    assert.equal(fora.acoes.soltar?.aviso, TEXTOS_HORARIO.soltar);
});

test('r2 (Astra P2): sinal em outro destino com a reserva vencida diz o vencimento e quem ocupa', () => {
    const vencida = { agora: '2026-12-12T15:00:00.000Z', sinal: { destino: OUTRO, ate: '2026-12-14T15:00:00.000Z' } };
    const livre = com(vencida);
    assert.equal(livre.tipo, 'SINAL_OUTRO_DESTINO');
    assert.equal(livre.alerta, true);
    assert.equal(livre.frase, 'O sinal garante o horário de 27/12/2026, 14:00 às 18:00, até 14/12 12:00; a reserva de 20/12/2026, 14:00 às 18:00 venceu em 11/12 12:00 e o horário ainda está livre.');
    assert.equal(livre.prazo, null);
    const tomada = com({ ...vencida, ocupanteDepoisDoPrazo: 'outra festa ou reserva' });
    assert.match(tomada.frase, /venceu em 11\/12 12:00 e o horário está ocupado por outra festa ou reserva\.$/);
    assert.equal(tomada.acoes.soltar?.aviso, TEXTOS_HORARIO.soltarTomada);
    assert.match(com({ sinal: vencida.sinal }).frase, /a versão liberada reserva 20\/12\/2026, 14:00 às 18:00, até 11\/12 12:00\.$/);
});

test('r3 (Astra P2): caso 5 com o sinal garantindo X mantém a frase, o prazo e o selo do sinal, sem Reservar horário', () => {
    const g = '2026-12-09T12:00:00.000Z'; // dentro das próximas 24 h
    const s = com({ reserva: null, ultimaReservaId: null, versaoParticipou: false, revisoes: [OUTRO.data], sinal: { destino: D, ate: g } });
    assert.equal(s.tipo, 'SINAL');
    assert.equal(s.frase, `Horário garantido pelo sinal até ${prazoCurto(g)}`);
    assert.equal(s.prazo, g);
    assert.equal(s.selo, 'Vence amanhã');
    assert.deepEqual(s.acoes, {});
});

test('r3 (Astra P2): reserva aberta com revisão em outra data não oferece Renovar (o núcleo recusa); Soltar fica', () => {
    const s = com({ revisoes: [OUTRO.data] });
    assert.equal(s.tipo, 'RESERVADO');
    assert.equal(s.acoes.renovar, undefined);
    assert.ok(s.acoes.soltar);
    const vencida = com({ revisoes: [OUTRO.data], agora: '2026-12-12T15:00:00.000Z' });
    assert.equal(vencida.tipo, 'VENCIDA_LIVRE');
    assert.equal(vencida.acoes.renovar, undefined);
    // r4 (Fable P3): o detalhe diz por que não há Renovar.
    // r11 (Astra P2 e Fable P3): a recusa da assinatura, depois o Renovar.
    assert.equal(vencida.detalhe, `${TEXTOS_HORARIO.vencidaLivreSemChave} ${TEXTOS_HORARIO.aceiteComRevisao} ${TEXTOS_HORARIO.semRenovar}`, 'sem orientar a renovar');
    assert.deepEqual(vencida.detalhes, [TEXTOS_HORARIO.vencidaLivreSemChave, TEXTOS_HORARIO.aceiteComRevisao, TEXTOS_HORARIO.semRenovar]);
    assert.equal(s.detalhe, `${TEXTOS_HORARIO.aceiteComRevisao} ${TEXTOS_HORARIO.semRenovar}`);
    assert.ok(vencida.acoes.soltar);
    // Revisão aberta em X: Renovar volta.
    assert.ok(com({ revisoes: [D.data] }).acoes.renovar);
});

test('r3 (Astra P3): sinal em outro destino com a reserva vencendo nas próximas 24 h mostra o selo', () => {
    const s = com({ sinal: { destino: OUTRO, ate: '2026-12-14T15:00:00.000Z' }, reserva: { id: 'r1', versaoId: 'v2', destino: D, validaAte: '2026-12-09T12:00:00.000Z' } });
    assert.equal(s.tipo, 'SINAL_OUTRO_DESTINO');
    assert.equal(s.selo, 'Vence amanhã');
    assert.equal(com({ sinal: { destino: OUTRO, ate: '2026-12-14T15:00:00.000Z' } }).selo, null, 'fora das 24 h: sem selo');
});

test('r2 (Astra P2): caso 5, revisão aberta em outra data, não oferece Reservar horário', () => {
    const e = { reserva: null, ultimaReservaId: null, versaoParticipou: false, revisoes: [D.data, OUTRO.data] };
    const s = com(e);
    assert.equal(s.tipo, 'TROCA_DE_DATA');
    assert.equal(s.frase, TEXTOS_HORARIO.revisaoEmOutraData);
    assert.deepEqual(s.acoes, {});
    // Revisão aberta em X: segue o legado com o botão.
    assert.ok(com({ ...e, revisoes: [D.data] }).acoes.reservar);
    // Em preparação, sem a promessa dos 3 dias.
    assert.equal(com({ ...e, momento: 'PREPARACAO' }).frase, TEXTOS_HORARIO.revisaoEmOutraData);
});

test('r2 (Astra P2): caso 4, versão que muda a data não promete reserva ao liberar', () => {
    // r8 (Astra P2): a troca de data é a prevista na proposta (caso 4); sem ela a liberação recusa (caso 3).
    const prep = { momento: 'PREPARACAO' as const, d: OUTRO, reserva: null, ultimaReservaId: null, versaoParticipou: false, dataProposta: OUTRO.data };
    const antes = com(prep);
    assert.equal(antes.tipo, 'TROCA_DE_DATA');
    assert.equal(antes.frase, TEXTOS_HORARIO.trocaDeData);
    const depois = com({ ...prep, momento: 'LIBERADO' });
    assert.equal(depois.frase, TEXTOS_HORARIO.trocaDeData);
    assert.deepEqual(depois.acoes, {});
    // Chave desligada: frase comum, sem promessa.
    assert.equal(com({ ...prep, chaveLigada: false }).frase, TEXTOS_HORARIO.naoReservadoSemChave);
    // Sinal em outro destino recusa a liberação (caso 1): sem a promessa e com o aviso (r5, Astra P2).
    const sinalFora = com({ momento: 'PREPARACAO', reserva: null, versaoParticipou: false, sinal: { destino: OUTRO, ate: R } });
    assert.equal(sinalFora.tipo, 'SINAL_OUTRO_DESTINO');
    assert.equal(sinalFora.alerta, true);
    assert.equal(sinalFora.frase, 'O sinal garante o horário de 27/12/2026, 14:00 às 18:00, até 11/12 12:00, e não o horário da versão em preparação.');
    assert.equal(sinalFora.detalhe, TEXTOS_HORARIO.sinalForaPreparacao);
});

test('legado (D-F4-11): sem sinal mostra Reservar horário só com a chave e a tabela', () => {
    const e = { reserva: null, ultimaReservaId: null, versaoParticipou: false };
    const s = com(e);
    assert.equal(s.tipo, 'LEGADO');
    assert.equal(s.frase, TEXTOS_HORARIO.legado);
    assert.deepEqual(s.acoes.reservar, { ultimaReservaId: null, versaoId: 'v2' });
    assert.equal(com({ ...e, chaveLigada: false }).acoes.reservar, undefined);
    assert.equal(com({ ...e, tabela: false }).acoes.reservar, undefined);
});

test('liberada sem linha por troca de data (caso 4) não oferece Reservar horário; sinal em outro destino também não', () => {
    const e = { reserva: null, ultimaReservaId: 'r0', versaoParticipou: false };
    const troca = com({ ...e, d: OUTRO });
    assert.equal(troca.tipo, 'TROCA_DE_DATA');
    assert.equal(troca.frase, TEXTOS_HORARIO.trocaDeData);
    assert.deepEqual(troca.acoes, {});
    const sinalFora = com({ ...e, sinal: { destino: { ...D, inicio: '10:00:00' }, ate: R } });
    assert.equal(sinalFora.acoes.reservar, undefined);
});

test('legado com sinal no destino', () => {
    const s = com({ reserva: null, ultimaReservaId: null, versaoParticipou: false, sinal: { destino: D, ate: R } });
    assert.equal(s.tipo, 'SINAL');
    assert.equal(s.frase, 'Sinal garante até 11/12 12:00');
    assert.equal(s.detalhe, TEXTOS_HORARIO.legadoComSinal);
    assert.ok(s.acoes.reservar);
});

test('sem reserva (D-F5-4): sinal ou ainda não reservado', () => {
    const prep = { momento: 'PREPARACAO' as const, reserva: null, ultimaReservaId: null, versaoParticipou: false };
    assert.equal(com({ ...prep, sinal: { destino: D, ate: R } }).frase, 'Horário garantido pelo sinal até 11/12 12:00');
    assert.equal(com({ ...prep, chaveLigada: false }).frase, TEXTOS_HORARIO.naoReservadoSemChave);
    assert.equal(com(prep).frase, TEXTOS_HORARIO.naoReservadoComChave);
    // Reserva já encerrada (soltar/descartar) e versão já participou: sem botão Reservar.
    const solta = com({ reserva: null, versaoParticipou: true });
    assert.equal(solta.tipo, 'NAO_RESERVADO');
    assert.equal(solta.acoes.reservar, undefined);
});

test('assinado, cancelado ou sem destino não mostra frase', () => {
    assert.equal(situacaoHorario({ ...base, momento: 'OUTRO' }), null);
    assert.equal(situacaoHorario({ ...base, d: null }), null);
});

test('selo de véspera: hoje, amanhã ou nada', () => {
    assert.equal(seloVespera('2026-12-08T22:00:00.000Z', AGORA), 'Vence hoje');
    assert.equal(seloVespera('2026-12-09T14:00:00.000Z', AGORA), 'Vence amanhã');
    assert.equal(seloVespera('2026-12-09T15:00:01.000Z', AGORA), null);
    assert.equal(seloVespera(AGORA, AGORA), null);
    assert.equal(com({ reserva: { ...base.reserva!, validaAte: '2026-12-09T14:00:00.000Z' } }).selo, 'Vence amanhã');
});

test('lista e ficha: resumo da reserva com selo ou vencida', () => {
    assert.deepEqual(resumoDaReserva(R, AGORA), { texto: 'Horário reservado até 11/12 12:00', selo: null, vencida: false });
    assert.equal(resumoDaReserva('2026-12-09T14:00:00.000Z', AGORA).selo, 'Vence amanhã');
    assert.deepEqual(resumoDaReserva(R, R), { texto: 'Reserva vencida em 11/12 12:00', selo: null, vencida: true });
});

test('página da cliente: prazo com hora de Brasília, ou aviso de vencida', () => {
    assert.equal(horarioParaCliente({ agora: AGORA, reservaValidaAte: null, sinalAte: null }), null);
    assert.deepEqual(horarioParaCliente({ agora: AGORA, reservaValidaAte: R, sinalAte: null }),
        { vencida: false, texto: 'Seu horário está reservado até 11/12 às 12:00 (horário de Brasília). Assine até lá.' });
    assert.equal(horarioParaCliente({ agora: AGORA, reservaValidaAte: R, sinalAte: '2026-12-14T15:00:00.000Z' })?.texto,
        'Seu horário está reservado até 14/12 às 12:00 (horário de Brasília). Assine até lá.');
    assert.equal(horarioParaCliente({ agora: '2026-12-12T15:00:00.000Z', reservaValidaAte: R, sinalAte: null })?.vencida, true);
});

test('r4 (Astra P2): reserva da versão anterior no mesmo horário mostra prazo e selo pelas garantias válidas', () => {
    const v1 = (validaAte: string) => ({ id: 'r1', versaoId: 'v1', destino: D, validaAte });
    // V1 vencida e sinal válido no mesmo lugar: diz que o horário continua garantido, com o prazo e o selo do sinal.
    const g = '2026-12-13T12:00:00.000Z';
    const comSinal = com({ agora: '2026-12-12T15:00:00.000Z', reserva: v1(R), sinal: { destino: D, ate: g } });
    assert.equal(comSinal.tipo, 'RESERVA_OUTRO_DESTINO');
    assert.equal(comSinal.frase, `Reserva da versão anterior, no mesmo horário, vencida em 11/12 12:00. O sinal garante o horário até ${prazoCurto(g)}. A versão atual ainda não tem reserva própria.`);
    assert.equal(comSinal.prazo, g);
    assert.equal(comSinal.selo, 'Vence amanhã');
    assert.deepEqual(Object.keys(comSinal.acoes), ['soltar']);
    // V1 vencendo hoje, sem sinal: o selo fica, como na lista e no início.
    const hoje = '2026-12-08T22:00:00.000Z'; // 08/12 19:00
    const semSinal = com({ reserva: v1(hoje) });
    assert.equal(semSinal.prazo, hoje);
    assert.equal(semSinal.selo, 'Vence hoje');
    assert.equal(semSinal.frase, 'Reserva da versão anterior, no mesmo horário, até 08/12 19:00. A versão atual ainda não tem reserva própria.');
    // Reserva e sinal válidos: o maior prazo.
    const ambos = com({ reserva: v1(R), sinal: { destino: D, ate: '2026-12-14T15:00:00.000Z' } });
    assert.equal(ambos.prazo, '2026-12-14T15:00:00.000Z');
    // Sem garantia válida: sem prazo e sem selo.
    const nada = com({ agora: '2026-12-12T15:00:00.000Z', reserva: v1(R) });
    assert.equal(nada.prazo, null);
    assert.equal(nada.selo, null);
    // Outro lugar: a reserva válida que vence hoje mantém o selo.
    assert.equal(com({ reserva: { id: 'r1', versaoId: 'v1', destino: OUTRO, validaAte: hoje } }).selo, 'Vence hoje');
});

test('r4 (Astra P3): outro salão no mesmo horário é dito na frase', () => {
    const salaoB = { ...D, salaoId: 'salB' };
    const g = '2026-12-14T15:00:00.000Z';
    const s = com({ sinal: { destino: salaoB, ate: g } });
    assert.equal(s.tipo, 'SINAL_OUTRO_DESTINO');
    assert.equal(s.frase, 'O sinal garante um salão e a versão liberada reserva outro salão, no mesmo horário (20/12/2026, 14:00 às 18:00): sinal até 14/12 12:00, reserva até 11/12 12:00.');
    const vencida = com({ agora: '2026-12-12T15:00:00.000Z', sinal: { destino: salaoB, ate: g } });
    assert.equal(vencida.frase, 'O sinal garante um salão e a reserva era de outro salão, no mesmo horário (20/12/2026, 14:00 às 18:00): sinal até 14/12 12:00; a reserva venceu em 11/12 12:00 e o horário ainda está livre.');
    // Outra unidade com o mesmo rótulo.
    assert.match(com({ sinal: { destino: { ...D, unidadeId: 'uniB' }, ate: g } }).frase, /^O sinal garante uma unidade e a versão liberada reserva outra unidade, no mesmo horário/);
    // Reserva de outra versão em outro salão do mesmo horário.
    const r = com({ reserva: { id: 'r1', versaoId: 'v1', destino: salaoB, validaAte: R } });
    assert.equal(r.frase, 'Reserva de 20/12/2026, 14:00 às 18:00 em outro salão até 11/12 12:00 (não é o salão da versão liberada).');
});

test('r5 (Astra P2): preparação sem reserva com sinal válido em outro salão avisa que a liberação será recusada', () => {
    const salaoB = { ...D, salaoId: 'salB' };
    const prep = { momento: 'PREPARACAO' as const, reserva: null, ultimaReservaId: null, versaoParticipou: false, sinal: { destino: salaoB, ate: R } };
    const s = com(prep);
    assert.equal(s.tipo, 'SINAL_OUTRO_DESTINO');
    assert.equal(s.alerta, true);
    assert.equal(s.frase, 'O sinal garante outro salão no mesmo horário (20/12/2026, 14:00 às 18:00) até 11/12 12:00, e não o salão da versão em preparação.');
    assert.equal(s.detalhe, TEXTOS_HORARIO.sinalForaPreparacao);
    assert.deepEqual(s.acoes, {});
    assert.doesNotMatch(s.frase, /Fica (garantido|reservado)/);
    // r9 (Astra P2): liberada sem linha (legada) não é conferida na assinatura: sem "Reservar horário", sem recusa.
    assert.equal(com({ ...prep, momento: 'LIBERADO', versaoId: 'v2' }).detalhe, TEXTOS_HORARIO.legadoSinalFora);
    // Liberada que já teve reserva: a assinatura será recusada.
    assert.equal(com({ ...prep, momento: 'LIBERADO', versaoId: 'v2', versaoParticipou: true }).detalhe, TEXTOS_HORARIO.sinalForaLiberado);
    // r10: chave desligada, sem a regra da liberação; o que o sinal garante continua na frase.
    const desligada = com({ ...prep, chaveLigada: false });
    assert.equal(desligada.frase, s.frase);
    assert.equal(desligada.detalhe, TEXTOS_HORARIO.naoReservadoComSinalFora);
});

test('r5 (Astra P2): reserva vencida da V1 no salão A, V2 e sinal no salão B: prazo e selo pelo sinal, Soltar na reserva da V1', () => {
    const salaoA = { ...D, salaoId: 'salA' };
    const g = '2026-12-13T12:00:00.000Z';
    const s = com({ agora: '2026-12-12T15:00:00.000Z', momento: 'PREPARACAO', reserva: { id: 'r1', versaoId: 'v1', destino: salaoA, validaAte: R }, sinal: { destino: D, ate: g } });
    assert.equal(s.tipo, 'RESERVA_OUTRO_DESTINO');
    assert.equal(s.frase, `Reserva de 20/12/2026, 14:00 às 18:00 em outro salão vencida em 11/12 12:00 (não é o salão da versão em preparação). O sinal garante o horário desta versão até ${prazoCurto(g)}.`);
    assert.equal(s.prazo, g);
    assert.equal(s.selo, 'Vence amanhã');
    assert.deepEqual(s.acoes.soltar && { id: s.acoes.soltar.reservaId, v: s.acoes.soltar.versaoId }, { id: 'r1', v: 'v1' });
    assert.equal(s.detalhe, null);
    // Reserva da V1 em A com sinal em A e V2 em B: o aviso da recusa vai no detalhe.
    const fora = com({ momento: 'PREPARACAO', reserva: { id: 'r1', versaoId: 'v1', destino: salaoA, validaAte: R }, sinal: { destino: salaoA, ate: g } });
    assert.equal(fora.detalhe, TEXTOS_HORARIO.sinalForaPreparacao);
});

test('r7 (Astra P2): versão com nova data e sinal válido na data anterior avisa a recusa antes da troca de data', () => {
    const g = '2026-12-13T12:00:00.000Z';
    const prep = { momento: 'PREPARACAO' as const, d: OUTRO, reserva: null, ultimaReservaId: null, versaoParticipou: false, sinal: { destino: D, ate: g } };
    const s = com(prep);
    assert.equal(s.tipo, 'SINAL_OUTRO_DESTINO');
    assert.equal(s.alerta, true);
    assert.equal(s.frase, `O sinal garante o horário de 20/12/2026, 14:00 às 18:00, até ${prazoCurto(g)}, e não o horário da versão em preparação.`);
    // r10: os impedimentos da liberação, na ordem do núcleo (sinal, depois a data do documento).
    assert.equal(s.detalhe, `${TEXTOS_HORARIO.sinalForaPreparacao} ${TEXTOS_HORARIO.dataSemProposta}`);
    assert.match(s.detalhe!, /horário e o salão do sinal/);
    assert.deepEqual(s.acoes, {});
    // r10 (Astra P2 e Fable P3 da r9): liberada sem linha (legada) com nova data: o sinal fica na frase, com a chave
    // ligada ou desligada; a assinatura não confere o sinal.
    for (const chaveLigada of [true, false]) {
        const leg = com({ ...prep, momento: 'LIBERADO', ultimaReservaId: 'r0', chaveLigada });
        assert.equal(leg.tipo, 'SINAL_OUTRO_DESTINO', 'chave ' + chaveLigada);
        assert.equal(leg.frase, `O sinal garante o horário de 20/12/2026, 14:00 às 18:00, até ${prazoCurto(g)}, e não o horário da versão liberada.`);
        assert.equal(leg.detalhe, chaveLigada ? TEXTOS_HORARIO.legadoSinalFora : TEXTOS_HORARIO.naoReservadoComSinalFora);
        assert.deepEqual(leg.acoes, {});
    }
    // Liberada que já teve reserva, também com nova data: a assinatura será recusada.
    const lib = com({ ...prep, momento: 'LIBERADO', ultimaReservaId: 'r0', versaoParticipou: true });
    assert.equal(lib.tipo, 'SINAL_OUTRO_DESTINO');
    assert.equal(lib.detalhe, `${TEXTOS_HORARIO.sinalForaLiberado} ${TEXTOS_HORARIO.aceiteForaDeX}`);
    assert.deepEqual(lib.acoes, {});
    // r10: chave desligada, a troca de data não é aviso de recusa; o sinal continua na frase.
    const desligada = com({ ...prep, chaveLigada: false });
    assert.equal(desligada.tipo, 'SINAL_OUTRO_DESTINO');
    assert.equal(desligada.detalhe, TEXTOS_HORARIO.naoReservadoComSinalFora);
});

test('r7 (Astra P2): com o nome do salão, a frase diz qual salão (sem ids)', () => {
    const salaoB = { ...D, salaoId: 'salB' };
    const g = '2026-12-14T15:00:00.000Z';
    const s = com({ reserva: { ...base.reserva!, salaoNome: 'Salão Azul' }, sinal: { destino: salaoB, ate: g, salaoNome: 'Salão Rosa' } });
    assert.equal(s.frase, 'O sinal garante o salão "Salão Rosa" e a versão liberada reserva o salão "Salão Azul", no mesmo horário (20/12/2026, 14:00 às 18:00): sinal até 14/12 12:00, reserva até 11/12 12:00.');
    const vencida = com({ agora: '2026-12-12T15:00:00.000Z', reserva: { ...base.reserva!, salaoNome: 'Salão Azul' }, sinal: { destino: salaoB, ate: g, salaoNome: 'Salão Rosa' } });
    assert.match(vencida.frase, /^O sinal garante o salão "Salão Rosa" e a reserva era do salão "Salão Azul", no mesmo horário/);
    const prep = com({ momento: 'PREPARACAO', reserva: null, ultimaReservaId: null, versaoParticipou: false, sinal: { destino: salaoB, ate: R, salaoNome: 'Salão Rosa' } });
    assert.equal(prep.frase, 'O sinal garante o salão "Salão Rosa" no mesmo horário (20/12/2026, 14:00 às 18:00) até 11/12 12:00, e não o salão da versão em preparação.');
    const outraVersao = com({ reserva: { id: 'r1', versaoId: 'v1', destino: salaoB, validaAte: R, salaoNome: 'Salão Rosa' } });
    assert.equal(outraVersao.frase, 'Reserva de 20/12/2026, 14:00 às 18:00 no salão "Salão Rosa" até 11/12 12:00 (não é o salão da versão liberada).');
    // Sem o nome (salão apagado ou de outra empresa): o genérico.
    assert.match(com({ sinal: { destino: salaoB, ate: g, salaoNome: null } }).frase, /^O sinal garante um salão e a versão liberada reserva outro salão/);
    for (const x of [s, vencida, prep, outraVersao]) assert.doesNotMatch(x.frase, /salB/);
});

test('r7 (Fable P3): reserva de outra versão com o sinal fora diz o que o sinal garante e até quando', () => {
    const salaoA = { ...D, salaoId: 'salA' };
    const g = '2026-12-13T12:00:00.000Z';
    const fora = com({ momento: 'PREPARACAO', reserva: { id: 'r1', versaoId: 'v1', destino: salaoA, validaAte: R }, sinal: { destino: salaoA, ate: g, salaoNome: 'Salão Azul' } });
    assert.equal(fora.tipo, 'RESERVA_OUTRO_DESTINO');
    assert.equal(fora.frase, `Reserva de 20/12/2026, 14:00 às 18:00 em outro salão até 11/12 12:00 (não é o salão da versão em preparação). O sinal garante o salão "Salão Azul" no mesmo horário (20/12/2026, 14:00 às 18:00) até ${prazoCurto(g)}.`);
    // Mesmo lugar, outra versão, sinal em outra data.
    const mesmo = com({ momento: 'PREPARACAO', reserva: { id: 'r1', versaoId: 'v1', destino: D, validaAte: R }, sinal: { destino: OUTRO, ate: g } });
    assert.equal(mesmo.frase, `Reserva da versão anterior, no mesmo horário, até 11/12 12:00. O sinal garante o horário de 27/12/2026, 14:00 às 18:00, até ${prazoCurto(g)}. A versão atual ainda não tem reserva própria.`);
    assert.equal(mesmo.detalhe, TEXTOS_HORARIO.sinalForaPreparacao);
});

test('r7 (Fable P3): documento sem salão, reserva da versão anterior no salão A e sinal no salão B: frase e prazo pela mesma fonte', () => {
    const semSalao = { ...D, salaoId: null };
    const g = '2026-12-14T15:00:00.000Z';
    const s = com({ d: semSalao, reserva: { id: 'r1', versaoId: 'v1', destino: { ...D, salaoId: 'salA' }, validaAte: R }, sinal: { destino: { ...D, salaoId: 'salB' }, ate: g, salaoNome: 'Salão Rosa' } });
    assert.equal(s.tipo, 'RESERVA_OUTRO_DESTINO');
    assert.equal(s.prazo, R);
    assert.equal(s.frase, `Reserva da versão anterior, no mesmo horário, até 11/12 12:00. O sinal garante o salão "Salão Rosa" no mesmo horário até ${prazoCurto(g)}. A versão atual ainda não tem reserva própria.`);
    // Sinal no mesmo salão da reserva: soma prazo e a frase usa o mesmo sinal.
    const junto = com({ d: semSalao, reserva: { id: 'r1', versaoId: 'v1', destino: { ...D, salaoId: 'salA' }, validaAte: R }, sinal: { destino: { ...D, salaoId: 'salA' }, ate: g } });
    assert.equal(junto.prazo, g);
    assert.equal(junto.frase, `Reserva da versão anterior, no mesmo horário, até 11/12 12:00. O sinal garante o horário até ${prazoCurto(g)}. A versão atual ainda não tem reserva própria.`);
});

test('r8 (Astra P2): em preparação, documento em outra data sem proposta com essa data avisa a recusa da liberação', () => {
    const prep = { momento: 'PREPARACAO' as const, d: OUTRO, reserva: null, ultimaReservaId: null, versaoParticipou: false };
    // Sem proposta (o fechamento mudou depois da emissão): caso 3, a liberação dá 409.
    const sem = com(prep);
    assert.equal(sem.tipo, 'DATA_DIVERGENTE');
    assert.equal(sem.alerta, true);
    assert.equal(sem.frase, 'Horário não reservado: a data do documento é diferente da data da festa.');
    assert.equal(sem.detalhe, TEXTOS_HORARIO.dataSemProposta);
    assert.deepEqual(sem.acoes, {});
    // Proposta com outra data que a do documento: caso 2.
    const fora = com({ ...prep, dataProposta: '2027-01-03' });
    assert.equal(fora.tipo, 'DATA_DIVERGENTE');
    assert.equal(fora.detalhe, TEXTOS_HORARIO.dataForaDaProposta);
    // Proposta na data do documento: troca de data prevista (caso 4).
    assert.equal(com({ ...prep, dataProposta: OUTRO.data }).tipo, 'TROCA_DE_DATA');
    // Documento na data da festa com proposta em outra data também é recusado (caso 2).
    assert.equal(com({ ...prep, d: D, dataProposta: OUTRO.data }).detalhe, TEXTOS_HORARIO.dataForaDaProposta);
    // Com a criação desligada a liberação não classifica: sem o aviso.
    assert.equal(com({ ...prep, chaveLigada: false }).tipo, 'NAO_RESERVADO');
    // O sinal em outro lugar vem antes (caso 1).
    assert.equal(com({ ...prep, sinal: { destino: { ...D, inicio: '19:00:00', fim: '23:00:00' }, ate: '2026-12-12T15:00:00.000Z' } }).tipo, 'SINAL_OUTRO_DESTINO');
    // Reserva aberta da versão liberada anterior: o aviso vai no detalhe.
    const comR = com({ ...prep, reserva: { id: 'r1', versaoId: 'v1', destino: D, validaAte: R } });
    assert.equal(comR.tipo, 'RESERVA_OUTRO_DESTINO');
    assert.equal(comR.detalhe, TEXTOS_HORARIO.dataSemProposta);
});

test('r8 (Astra P2): versão liberada que já teve reserva, reserva solta e sinal em outra data com a chave desligada avisa a recusa da assinatura', () => {
    const solta = { reserva: null, ultimaReservaId: 'r1', versaoParticipou: true, sinal: { destino: OUTRO, ate: '2026-12-12T15:00:00.000Z' } };
    for (const chaveLigada of [false, true]) {
        const s = com({ ...solta, chaveLigada });
        assert.equal(s.tipo, 'SINAL_OUTRO_DESTINO', 'chave ' + chaveLigada);
        assert.equal(s.alerta, true);
        assert.equal(s.detalhe, TEXTOS_HORARIO.sinalForaLiberado);
        assert.deepEqual(s.acoes, {});
    }
    // Sem a tabela não há conferência da assinatura: sem o aviso (r9: diz o que o sinal garante).
    assert.equal(com({ ...solta, chaveLigada: false, tabela: false }).detalhe, TEXTOS_HORARIO.naoReservadoComSinalFora);
    // Versão que nunca teve reserva, com a chave desligada: aceite legado, sem o aviso.
    assert.equal(com({ ...solta, chaveLigada: false, versaoParticipou: false }).detalhe, TEXTOS_HORARIO.naoReservadoComSinalFora);
});

test('r8: versão liberada que já teve reserva com a festa em outra data avisa a recusa da assinatura, com a chave desligada', () => {
    const e = { reserva: null, ultimaReservaId: 'r1', versaoParticipou: true, chaveLigada: false, dataDaContratacao: OUTRO.data };
    const s = com(e);
    assert.equal(s.tipo, 'TROCA_DE_DATA');
    assert.equal(s.alerta, true);
    assert.equal(s.frase, 'Horário não reservado: a data da festa é diferente da data desta versão.');
    assert.equal(s.detalhe, TEXTOS_HORARIO.aceiteForaDeX);
    const rev = com({ ...e, dataDaContratacao: D.data, revisoes: [OUTRO.data] });
    assert.equal(rev.frase, 'Horário não reservado: há uma revisão da festa em aberto com outra data.');
    // r9 (Astra P2 e Fable P3): a revisão aberta tem orientação própria.
    assert.equal(rev.detalhe, TEXTOS_HORARIO.aceiteComRevisao);
    // Reserva própria aberta: a frase do prazo fica e o detalhe diz que a assinatura será recusada.
    const r = com({ ...e, reserva: { id: 'r1', versaoId: 'v2', destino: D, validaAte: R } });
    assert.equal(r.tipo, 'RESERVADO');
    assert.equal(r.detalhe, TEXTOS_HORARIO.aceiteForaDeX);
});

test('r9 (Astra P2): versão liberada legada com sinal em outra data: a assinatura não é recusada, com a chave ligada ou desligada', () => {
    const legada = { reserva: null, ultimaReservaId: null, versaoParticipou: false, sinal: { destino: OUTRO, ate: '2026-12-12T15:00:00.000Z' } };
    for (const chaveLigada of [true, false]) {
        const s = com({ ...legada, chaveLigada });
        assert.equal(s.tipo, 'SINAL_OUTRO_DESTINO', 'chave ' + chaveLigada);
        assert.equal(s.frase, 'O sinal garante o horário de 27/12/2026, 14:00 às 18:00, até 12/12 12:00, e não o horário da versão liberada.');
        assert.notEqual(s.detalhe, TEXTOS_HORARIO.sinalForaLiberado);
        assert.deepEqual(s.acoes, {});
        assert.equal(s.detalhe, chaveLigada ? TEXTOS_HORARIO.legadoSinalFora : TEXTOS_HORARIO.naoReservadoComSinalFora);
    }
    // A versão que já teve reserva segue com o aviso da assinatura.
    assert.equal(com({ ...legada, versaoParticipou: true }).detalhe, TEXTOS_HORARIO.sinalForaLiberado);
    // Em preparação, o aviso da liberação continua pela chave.
    assert.equal(com({ ...legada, momento: 'PREPARACAO' }).detalhe, TEXTOS_HORARIO.sinalForaPreparacao);
});

test('r9 (Astra P2): reserva solta, sinal valendo no destino e revisão aberta em outra data: frase, prazo e selo do sinal ficam', () => {
    const ate = '2026-12-09T12:00:00.000Z';
    const s = com({ reserva: null, ultimaReservaId: 'r1', versaoParticipou: true, chaveLigada: false, revisoes: [OUTRO.data], sinal: { destino: D, ate } });
    assert.equal(s.tipo, 'SINAL');
    assert.equal(s.alerta, true);
    assert.equal(s.frase, `Horário garantido pelo sinal até ${prazoCurto(ate)}`);
    assert.equal(s.prazo, ate);
    assert.equal(s.selo, 'Vence amanhã');
    assert.equal(s.detalhe, TEXTOS_HORARIO.aceiteComRevisao);
});

test('r10 (Astra P2 da r9): legada, sinal em outra data e revisão aberta nessa data: o sinal fica com a chave ligada ou desligada', () => {
    const g = '2026-12-13T12:00:00.000Z';
    for (const chaveLigada of [true, false]) {
        const s = com({ reserva: null, ultimaReservaId: null, versaoParticipou: false, chaveLigada, revisoes: [OUTRO.data], sinal: { destino: OUTRO, ate: g } });
        assert.equal(s.tipo, 'SINAL_OUTRO_DESTINO', 'chave ' + chaveLigada);
        assert.equal(s.frase, `O sinal garante o horário de 27/12/2026, 14:00 às 18:00, até ${prazoCurto(g)}, e não o horário da versão liberada.`);
        assert.equal(s.detalhe, chaveLigada ? TEXTOS_HORARIO.legadoSinalFora : TEXTOS_HORARIO.naoReservadoComSinalFora);
        assert.equal(s.alerta, true);
        assert.deepEqual(s.acoes, {});
    }
});

test('r10 (Astra P2 da r9): reserva própria vencida, sinal valendo no destino e revisão aberta: prazo e selo do sinal, impedimento e alerta', () => {
    const ate = '2026-12-09T12:00:00.000Z';
    const vencida = { ...base.reserva!, validaAte: '2026-12-08T12:00:00.000Z' };
    for (const chaveLigada of [true, false]) {
        const s = com({ reserva: vencida, chaveLigada, revisoes: [OUTRO.data], sinal: { destino: D, ate } });
        assert.equal(s.tipo, 'RESERVADO_COM_SINAL', 'chave ' + chaveLigada);
        assert.equal(s.prazo, ate);
        assert.equal(s.selo, 'Vence amanhã');
        assert.equal(s.alerta, true);
        // r11 (Astra P2): a recusa da assinatura nos dois estados da chave. r12 (Fable P3): coberta pelo sinal, a reserva
        // vencida não teria Renovar, então não se diz que ele sumiu.
        assert.equal(s.detalhe, `O sinal garante até ${prazoCurto(ate)}. ${TEXTOS_HORARIO.aceiteComRevisao}`);
        assert.match(s.detalhe!, /A assinatura da cliente será recusada/);
        assert.equal(s.acoes.renovar, undefined);
    }
    // Reserva válida com a revisão aberta: o impedimento também acende o alerta.
    const valida = com({ revisoes: [OUTRO.data] });
    assert.equal(valida.tipo, 'RESERVADO');
    assert.equal(valida.alerta, true);
    assert.equal(valida.detalhe, `${TEXTOS_HORARIO.aceiteComRevisao} ${TEXTOS_HORARIO.semRenovar}`);
    assert.deepEqual(valida.detalhes, [TEXTOS_HORARIO.aceiteComRevisao, TEXTOS_HORARIO.semRenovar]);
    // Chave desligada: a mesma recusa, sem a frase do Renovar.
    assert.equal(com({ revisoes: [OUTRO.data], chaveLigada: false }).detalhe, TEXTOS_HORARIO.aceiteComRevisao);
    // Sem impedimento, sem alerta.
    assert.equal(com({}).alerta, false);
});

test('r10 (Astra P2 da r9): preparação, sinal valendo no documento e proposta em outra data: o sinal fica e a recusa vai no detalhe', () => {
    const ate = '2026-12-09T12:00:00.000Z';
    const s = com({ momento: 'PREPARACAO', reserva: null, ultimaReservaId: null, versaoParticipou: false, dataProposta: OUTRO.data, sinal: { destino: D, ate } });
    assert.equal(s.tipo, 'SINAL');
    assert.equal(s.frase, `Horário garantido pelo sinal até ${prazoCurto(ate)}`);
    assert.equal(s.prazo, ate);
    assert.equal(s.selo, 'Vence amanhã');
    assert.equal(s.alerta, true);
    assert.equal(s.detalhe, TEXTOS_HORARIO.dataForaDaProposta);
    // Sem o sinal: a frase diz que a data diverge.
    const sem = com({ momento: 'PREPARACAO', reserva: null, ultimaReservaId: null, versaoParticipou: false, dataProposta: OUTRO.data, sinal: null });
    assert.equal(sem.tipo, 'DATA_DIVERGENTE');
    assert.equal(sem.detalhe, TEXTOS_HORARIO.dataForaDaProposta);
});

test('r12 (Astra P2): versão legada com proposta em outra data não oferece "Reservar horário" e diz por quê', () => {
    // Documento e festa em 20/12, proposta em 27/12, sem revisão: o núcleo recusa (fontesEmX confere a proposta).
    const legada = { reserva: null, ultimaReservaId: null, versaoParticipou: false, dataProposta: OUTRO.data };
    const s = com(legada);
    assert.equal(s.tipo, 'TROCA_DE_DATA');
    assert.equal(s.frase, TEXTOS_HORARIO.propostaEmOutraData);
    assert.equal(s.acoes.reservar, undefined);
    // Proposta na data da festa: "Reservar horário" continua.
    assert.ok(com({ ...legada, dataProposta: D.data }).acoes.reservar);
    // Versão conferida no aceite com a reserva válida: a recusa da assinatura e sem Renovar.
    const conferida = com({ dataProposta: OUTRO.data });
    assert.equal(conferida.tipo, 'RESERVADO');
    assert.equal(conferida.acoes.renovar, undefined);
    assert.deepEqual(conferida.detalhes, [TEXTOS_HORARIO.aceiteComProposta, TEXTOS_HORARIO.semRenovar]);
    // Sem reserva aberta: a frase diz a divergência.
    const semReserva = com({ reserva: null, dataProposta: OUTRO.data });
    assert.equal(semReserva.frase, 'Horário não reservado: a data da proposta desta versão é diferente da data da festa.');
    assert.equal(semReserva.detalhe, TEXTOS_HORARIO.aceiteComProposta);
});

test('r12 (Fable P3): "não pode ser renovada" só quando o Renovar existiria sem a data fora', () => {
    const vencida = { agora: '2026-12-12T15:00:00.000Z', revisoes: [OUTRO.data] };
    // Horário ocupado por outra festa: só a recusa da assinatura.
    const tomada = com({ ...vencida, ocupanteDepoisDoPrazo: 'Bia' });
    assert.equal(tomada.tipo, 'VENCIDA_TOMADA');
    assert.deepEqual(tomada.detalhes, [TEXTOS_HORARIO.vencidaTomada, TEXTOS_HORARIO.aceiteComRevisao]);
    // Vencida coberta pelo sinal: o Renovar não seria oferecido.
    const g = '2026-12-14T15:00:00.000Z';
    const coberta = com({ ...vencida, sinal: { destino: D, ate: g } });
    assert.equal(coberta.tipo, 'RESERVADO_COM_SINAL');
    assert.deepEqual(coberta.detalhes, [`O sinal garante até ${prazoCurto(g)}`, TEXTOS_HORARIO.aceiteComRevisao]);
    // Sinal em outro destino: o núcleo já recusa o Renovar por ele.
    const fora = com({ revisoes: [OUTRO.data], sinal: { destino: OUTRO, ate: g } });
    assert.ok(!fora.detalhes?.includes(TEXTOS_HORARIO.semRenovar));
    // Vencida e livre: o Renovar sumiu pela revisão.
    assert.deepEqual(com(vencida).detalhes, [TEXTOS_HORARIO.vencidaLivreSemChave, TEXTOS_HORARIO.aceiteComRevisao, TEXTOS_HORARIO.semRenovar]);
});

test('r12 (Astra P3): reserva da versão anterior vencida e sinal em outro salão: o nome do salão do sinal fica', () => {
    const semSalao = { ...D, salaoId: null };
    const g = '2026-12-14T15:00:00.000Z';
    const s = com({ agora: '2026-12-12T15:00:00.000Z', d: semSalao, reserva: { id: 'r1', versaoId: 'v1', destino: { ...D, salaoId: 'salA' }, validaAte: R },
        sinal: { destino: { ...D, salaoId: 'salB' }, ate: g, salaoNome: 'Salão Rosa' } });
    assert.equal(s.tipo, 'RESERVA_OUTRO_DESTINO');
    assert.equal(s.prazo, g);
    assert.equal(s.selo, null);
    assert.equal(s.frase, `Reserva da versão anterior, no mesmo horário, vencida em 11/12 12:00. O sinal garante o salão "Salão Rosa" no mesmo horário até ${prazoCurto(g)}. A versão atual ainda não tem reserva própria.`);
});

test('ajustes (Astra r12 P3): legada com a data fora e sinal no horário do documento diz por que não há "Reservar horário"', () => {
    const legada = { reserva: null, ultimaReservaId: null, versaoParticipou: false, sinal: { destino: D, ate: R } };
    const proposta = com({ ...legada, dataProposta: OUTRO.data });
    assert.equal(proposta.tipo, 'SINAL');
    assert.equal(proposta.frase, 'Horário garantido pelo sinal até 11/12 12:00');
    assert.equal(proposta.detalhe, TEXTOS_HORARIO.legadoSinalProposta);
    assert.equal(proposta.acoes.reservar, undefined);
    assert.equal(proposta.alerta, false);
    assert.equal(com({ ...legada, revisoes: [OUTRO.data] }).detalhe, TEXTOS_HORARIO.legadoSinalRevisao);
    // Festa em outra data que o documento (sinal no horário do documento): o terceiro ramo.
    assert.equal(com({ ...legada, dataDaContratacao: OUTRO.data }).detalhe, TEXTOS_HORARIO.legadoSinalTrocaDeData);
    // Chave desligada: nada de "Reservar horário" a explicar.
    assert.equal(com({ ...legada, dataProposta: OUTRO.data, chaveLigada: false }).detalhe ?? null, null);
    // Data certa: continua o "Reservar horário" com o detalhe antigo.
    assert.equal(com({ ...legada, dataProposta: D.data }).detalhe, TEXTOS_HORARIO.legadoComSinal);
});
