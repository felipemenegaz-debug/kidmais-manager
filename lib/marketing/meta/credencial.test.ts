// Meta CAPI (147): token cifrado por empresa, chave própria, integridade.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { chaveMetaDisponivel, cifrarTokenMeta, CredencialMetaError, decifrarTokenMeta } from './credencial.ts';

const env = { META_CAPI_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('base64'), META_CAPI_CREDENTIAL_KEY_VERSION: '1' };
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'EAAG_token_de_teste_que_nao_e_real_0123456789';

test('cifra e decifra só na mesma empresa; o cifrado não contém o token', () => {
  const c = cifrarTokenMeta(TOKEN, A, env);
  assert.equal(c.iv.length, 12);
  assert.equal(c.tag.length, 16);
  assert.equal(c.versao, 1);
  assert.ok(!c.cifrado.toString('utf8').includes('token_de_teste'));
  assert.equal(decifrarTokenMeta(c, A, env), TOKEN);
  assert.throws(() => decifrarTokenMeta(c, B, env), (e) => e instanceof CredencialMetaError && e.code === 'TOKEN_INTEGRIDADE');
  const adulterado = { ...c, cifrado: Buffer.from(c.cifrado) };
  adulterado.cifrado[0] ^= 1;
  assert.throws(() => decifrarTokenMeta(adulterado, A, env), /integridade/);
});

test('rotação: abre pela chave da versão gravada; versão sem chave no ambiente é CHAVE_INDISPONIVEL', () => {
  const v1 = cifrarTokenMeta(TOKEN, A, env);
  const novo = { META_CAPI_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('base64'), META_CAPI_CREDENTIAL_KEY_VERSION: '2' };
  assert.throws(() => decifrarTokenMeta(v1, A, novo), (e) => e instanceof CredencialMetaError && e.code === 'CHAVE_INDISPONIVEL');
  const durante = { ...novo, META_CAPI_CREDENTIAL_ENCRYPTION_KEY_ANTERIOR: env.META_CAPI_CREDENTIAL_ENCRYPTION_KEY, META_CAPI_CREDENTIAL_KEY_VERSION_ANTERIOR: '1' };
  assert.equal(decifrarTokenMeta(v1, A, durante), TOKEN);
  const v2 = cifrarTokenMeta(TOKEN, A, durante);
  assert.equal(v2.versao, 2);
  assert.equal(decifrarTokenMeta(v2, A, durante), TOKEN);
  // Versão gravada errada não abre com a chave de outra versão.
  assert.throws(() => decifrarTokenMeta({ ...v1, versao: 2 }, A, durante), /integridade/);
});

test('sem chave configurada não cifra; token fora do formato é recusado', () => {
  assert.equal(chaveMetaDisponivel({}), false);
  assert.equal(chaveMetaDisponivel(env), true);
  assert.throws(() => cifrarTokenMeta(TOKEN, A, {}), (e) => e instanceof CredencialMetaError && e.code === 'CHAVE_INDISPONIVEL');
  assert.throws(() => cifrarTokenMeta('curto', A, env), (e) => e instanceof CredencialMetaError && e.code === 'TOKEN_INVALIDO' && e.httpStatus === 400);
  assert.throws(() => cifrarTokenMeta('tem espaço no meio do token xxxxxxxx', A, env), /não parece/);
});
