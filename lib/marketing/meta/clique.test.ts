import assert from 'node:assert/strict';
import test from 'node:test';
import { guardarClique, lerFbc } from './clique.ts';

const AGORA = 1796550000000;
const DIAS_90 = 90 * 24 * 60 * 60 * 1000;

function armazenamento() {
  const dados = new Map<string, string>();
  return {
    getItem: (chave: string) => dados.get(chave) ?? null,
    setItem: (chave: string, valor: string) => { dados.set(chave, valor); },
    removeItem: (chave: string) => { dados.delete(chave); },
  };
}

test('mantém a primeira captura do mesmo clique e troca por um clique novo', () => {
  const storage = armazenamento();
  guardarClique(storage, '?fbclid=A_a-1', AGORA);
  guardarClique(storage, '?fbclid=A_a-1', AGORA + 1);
  assert.equal(lerFbc(storage, AGORA + 1), `fb.1.${AGORA}.A_a-1`);
  const novo = 'z'.repeat(500);
  guardarClique(storage, '?fbclid=' + novo, AGORA + 2);
  assert.equal(lerFbc(storage, AGORA + 2), `fb.1.${AGORA + 2}.${novo}`);
});

test('ignora cliques inválidos e remove o valor expirado após 90 dias', () => {
  const storage = armazenamento();
  for (const invalido of ['', 'a.b', 'a%20b', 'a%0A', '%C3%A1', 'x'.repeat(501)]) {
    guardarClique(storage, '?fbclid=' + invalido, AGORA);
    assert.equal(lerFbc(storage, AGORA), undefined);
  }
  guardarClique(storage, '?fbclid=a', AGORA);
  guardarClique(storage, '?fbclid=a.b', AGORA + 1);
  assert.equal(lerFbc(storage, AGORA + DIAS_90), `fb.1.${AGORA}.a`);
  assert.equal(lerFbc(storage, AGORA + DIAS_90 + 1), undefined);
  assert.equal(lerFbc(storage, AGORA + 1), undefined);
});

test('storage indisponível falha em silêncio', () => {
  const storage = armazenamento();
  const bloqueado = () => { throw new Error('storage bloqueado'); };
  guardarClique({ ...storage, setItem: bloqueado }, '?fbclid=a', AGORA);
  guardarClique({ ...storage, getItem: bloqueado }, '?fbclid=a', AGORA);
  assert.equal(lerFbc({ ...storage, getItem: bloqueado }, AGORA), undefined);
});
