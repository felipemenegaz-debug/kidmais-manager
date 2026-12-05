import assert from 'node:assert/strict';
import test from 'node:test';
import { erroDosCamposMeta, MENSAGEM_CODIGO_TESTE, MENSAGEM_PIXEL_ID } from './campos.ts';

test('a tela aponta o campo errado antes de pedir a senha', () => {
  assert.equal(erroDosCamposMeta('', ''), null);
  assert.equal(erroDosCamposMeta(' 1473412120866312 ', ' TEST30195 '), null);
  assert.equal(erroDosCamposMeta('1473412120866312', 'gestao@exemplo.test'), MENSAGEM_CODIGO_TESTE);
  assert.equal(erroDosCamposMeta('1473412120866312', 'TEST 123'), MENSAGEM_CODIGO_TESTE);
  assert.equal(erroDosCamposMeta('1234', ''), MENSAGEM_PIXEL_ID);
  assert.equal(erroDosCamposMeta('123a5678', 'gestao@exemplo.test'), MENSAGEM_PIXEL_ID);
});
