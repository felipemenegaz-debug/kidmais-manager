import test from 'node:test';
import assert from 'node:assert/strict';
import { filtrarPorta, montarListaPorta, normalizarBusca, type RespostaLida } from './lista-porta.ts';
import type { Familia } from './familias-domain.ts';

const familia = (p: Partial<Familia> & { id: string; nome: string }): Familia => ({
  adultos: 2, criancas: 1, ativa: true, revisao: 1, linkAtivo: true, presenca: null, adultosConfirmados: null, criancasConfirmadas: null, ...p,
});

test('junta famílias ativas e respostas do link geral, em ordem alfabética, sem duplicar a resposta da família', () => {
  const familias = [
    familia({ id: 'a', nome: 'Souza', presenca: true, adultosConfirmados: 3, criancasConfirmadas: 2 }),
    familia({ id: 'b', nome: 'Álvares', adultos: 2, criancas: 2 }),
    familia({ id: 'c', nome: 'Costa', presenca: false, adultosConfirmados: 0, criancasConfirmadas: 0 }),
    familia({ id: 'd', nome: 'Arquivada', ativa: false, presenca: true, adultosConfirmados: 5, criancasConfirmadas: 5 }),
  ];
  const respostas: RespostaLida[] = [
    { nome: 'Souza', presenca: true, adultos: 3, criancas: 2, familiaId: 'a' },
    { nome: 'Beatriz e família', presenca: true, adultos: 1, criancas: 1, familiaId: null },
    { nome: 'Lima', presenca: false, adultos: 2, criancas: 0, familiaId: null },
  ];
  const { itens, totais } = montarListaPorta(familias, respostas, 10);
  assert.deepEqual(itens.map(i => [i.nome, i.situacao, i.adultos, i.criancas, i.linkIndividual]), [
    ['Álvares', 'SEM_RESPOSTA', 2, 2, true],
    ['Beatriz e família', 'CONFIRMADA', 1, 1, false],
    ['Costa', 'NAO_VAI', 0, 0, true],
    ['Lima', 'NAO_VAI', 0, 0, false],
    ['Souza', 'CONFIRMADA', 3, 2, true],
  ]);
  assert.deepEqual(totais, { adultos: 4, criancas: 3, total: 7, familiasConfirmadas: 2, semResposta: 1, previstosSemResposta: 4, naoVao: 2, contratados: 10, diferenca: -3 });
});

test('sem contrato informado não há diferença; lista vazia dá zeros', () => {
  const { itens, totais } = montarListaPorta([], [], null);
  assert.equal(itens.length, 0);
  assert.equal(totais.diferenca, null);
  assert.equal(totais.total, 0);
});

test('confirmada sem números gravados conta zero, nunca o previsto', () => {
  const { totais } = montarListaPorta([familia({ id: 'x', nome: 'X', presenca: true })], [], 5);
  assert.equal(totais.total, 0);
  assert.equal(totais.diferenca, -5);
});

test('busca ignora acento, maiúsculas e espaços; filtro "vem" esconde quem não vai', () => {
  const { itens } = montarListaPorta([
    familia({ id: '1', nome: 'João  Conceição' }),
    familia({ id: '2', nome: 'Joana', presenca: false }),
    familia({ id: '3', nome: 'Pedro', presenca: true, adultosConfirmados: 1, criancasConfirmadas: 0 }),
  ], [], null);
  assert.equal(normalizarBusca('  JOÃO   Conceição '), 'joao conceicao');
  assert.deepEqual(filtrarPorta(itens, 'conceicao', 'TODAS').map(i => i.nome), ['João  Conceição']);
  assert.deepEqual(filtrarPorta(itens, 'jo', 'VEM').map(i => i.nome), ['João  Conceição']);
  assert.deepEqual(filtrarPorta(itens, 'jo', 'TODAS').map(i => i.nome), ['Joana', 'João  Conceição']);
  assert.deepEqual(filtrarPorta(itens, '', 'NAO_VAI').map(i => i.nome), ['Joana']);
  assert.deepEqual(filtrarPorta(itens, '', 'CONFIRMADA').map(i => i.nome), ['Pedro']);
});
