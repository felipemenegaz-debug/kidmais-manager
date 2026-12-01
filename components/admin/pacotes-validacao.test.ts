import test from 'node:test';
import assert from 'node:assert/strict';
import { validarFormularioPacote as validar } from './pacotes-validacao.ts';
const form = { nome: 'Pacote simples', minimo: '20', maximo: '50', horas: '3', minutos: '00' };
const faixas = [20, 30, 40, 50].map((min, i) => ({ convidadosMin: String(min), convidadosMax: String(i === 3 ? 55 : min + 9), valor: '3000' }));
test('caso relatado aponta somente o fim da quarta faixa e o máximo do pacote', () => {
  const erros = validar(form, faixas, true, []);
  assert.equal(erros.length, 1);
  assert.deepEqual(erros[0].campos, ['faixa-3-max', 'pacote-max']);
  assert.match(erros[0].mensagem, /55.*50/);
  assert.deepEqual(validar({ ...form, maximo: '55' }, faixas, true, []), []);
  assert.deepEqual(validar(form, faixas.map((f, i) => i === 3 ? { ...f, convidadosMax: '50' } : f), true, []), []);
});
test('linhas vazias não deslocam os índices e grades não editáveis são preservadas', () => {
  const vazio = { convidadosMin: '', convidadosMax: '', valor: '' };
  assert.equal(validar(form, [vazio, ...faixas], true, [])[0].campos[0], 'faixa-4-max');
  assert.deepEqual(validar(form, faixas, false, []), []);
  assert.deepEqual(validar(form, [vazio], true, []), []);
});
test('sobreposição independe da ordem das faixas', () => {
  const erros = validar(form, [{ convidadosMin: '30', convidadosMax: '40', valor: '20' }, { convidadosMin: '20', convidadosMax: '30', valor: '10' }], true, []);
  assert.equal(erros.length, 1);
  assert.deepEqual(erros[0].campos, ['faixa-0-min', 'faixa-0-max', 'faixa-1-min', 'faixa-1-max']);
});
test('valores inválidos identificam preço, limites, duração, nome e dia', () => {
  const erros = validar({ ...form, nome: ' ', horas: '25', minimo: '0' }, [{ convidadosMin: '20', convidadosMax: '', valor: '0' }], true, [{ dia: 2, horarioId: '' }]);
  for (const campo of ['pacote-nome', 'pacote-min', 'pacote-duracao-h', 'pacote-dia-2', 'faixa-0-max', 'faixa-0-valor']) assert.ok(erros.some(e => e.campos.includes(campo)), campo);
});
