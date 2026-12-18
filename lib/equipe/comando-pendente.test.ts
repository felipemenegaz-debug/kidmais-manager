import test from 'node:test';
import assert from 'node:assert/strict';
import { assinaturaDoComando, chaveDoEnvio, depoisDoEnvio, desfecho } from './comando-pendente.ts';

let n = 0;
const gerar = () => `chave-${++n}`;
const URL = '/api/admin/festas/f1/equipe';

test('C2: timeout, rede e 5xx são incertos: a repetição do mesmo comando leva a mesma chave e o mesmo corpo', () => {
  const corpo = { acao: 'criar_vaga', funcao: 'Monitor', inicio: '15:00', fim: '19:00' };
  const primeiro = chaveDoEnvio(null, URL, corpo, gerar);
  for (const r of [{ falhou: true } as const, { status: 500, corpo: null }, { status: 503, corpo: { ok: false } }, { status: 200, corpo: '<html>' }, { status: 502, corpo: null }]) {
    const pendente = depoisDoEnvio(primeiro, desfecho(r));
    assert.deepEqual(pendente, primeiro, JSON.stringify(r));
    // Mesmo corpo com as chaves em outra ordem: mesma assinatura, mesma chave.
    assert.equal(chaveDoEnvio(pendente, URL, { fim: '19:00', inicio: '15:00', funcao: 'Monitor', acao: 'criar_vaga' }, gerar).chave, primeiro.chave);
  }
});

test('C2: resposta definitiva libera; comando diferente ganha chave nova', () => {
  const corpo = { acao: 'criar', nome: 'Pessoa' };
  const primeiro = chaveDoEnvio(null, '/api/admin/equipe/prestadores', corpo, gerar);
  for (const r of [{ status: 200, corpo: { ok: true } }, { status: 409, corpo: { ok: false } }, { status: 400, corpo: { ok: false } }]) assert.equal(depoisDoEnvio(primeiro, desfecho(r)), null);
  const incerto = depoisDoEnvio(primeiro, 'INCERTO');
  assert.notEqual(chaveDoEnvio(incerto, '/api/admin/equipe/prestadores', { ...corpo, nome: 'Outra' }, gerar).chave, primeiro.chave, 'outro corpo');
  assert.notEqual(chaveDoEnvio(incerto, '/api/admin/festas/f2/equipe', corpo, gerar).chave, primeiro.chave, 'outro alvo');
  assert.notEqual(chaveDoEnvio(incerto, '/api/admin/equipe/prestadores', { ...corpo, confirmarAvisos: true }, gerar).chave, primeiro.chave, 'avisos confirmados');
  assert.equal(assinaturaDoComando('/x', { chave: 'a', b: 1 }), assinaturaDoComando('/x', { b: 1, chave: 'z' }), 'a chave não entra na assinatura');
});
