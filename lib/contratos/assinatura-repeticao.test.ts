import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MENSAGEM_CHAVE_JA_USADA, chaveDaAssinatura, chaveDeAssinaturaJaUsada, repeticaoDaAssinatura } from './assinatura-repeticao.ts';

const ler = (caminho: string) => readFileSync(new URL(caminho, import.meta.url), 'utf8');

test('nova tentativa no mesmo documento reaproveita a chave', () => {
  let n = 0;
  const gerar = () => `chave-${++n}`;
  const primeira = chaveDaAssinatura(null, 'doc-v1', gerar);
  const segunda = chaveDaAssinatura(primeira, 'doc-v1', gerar);
  assert.deepEqual(primeira, { documentoId: 'doc-v1', chave: 'chave-1' });
  assert.equal(segunda, primeira);
  assert.equal(n, 1);
});

test('outra versão (outro documento) recebe chave nova: V1 assinada e depois V2 na mesma página', () => {
  let n = 0;
  const gerar = () => `chave-${++n}`;
  const v1 = chaveDaAssinatura(null, 'doc-v1', gerar);
  const v2 = chaveDaAssinatura(v1, 'doc-v2', gerar);
  assert.notEqual(v2.chave, v1.chave);
  assert.equal(v2.documentoId, 'doc-v2');
});

test('mesma pessoa e mesmo documento: devolve a assinatura existente, com qualquer chave', () => {
  const existente = { usuario_id: 'u1', documento_id: 'd1' };
  assert.equal(repeticaoDaAssinatura(existente, { usuarioId: 'u1', documentoId: 'd1' }), 'REUTILIZAR');
});

test('outra pessoa ou outro documento na versão já assinada: conflito', () => {
  const existente = { usuario_id: 'u1', documento_id: 'd1' };
  assert.equal(repeticaoDaAssinatura(existente, { usuarioId: 'u2', documentoId: 'd1' }), 'CONFLITO');
  assert.equal(repeticaoDaAssinatura(existente, { usuarioId: 'u1', documentoId: 'd2' }), 'CONFLITO');
});

test('só a regra da chave de idempotência é reconhecida como chave já usada', () => {
  assert.equal(chaveDeAssinaturaJaUsada({ code: '23505', constraint: 'contrato_assinaturas_idempotencia_uk' }), true);
  assert.equal(chaveDeAssinaturaJaUsada({ code: '23505', constraint: 'contrato_assinaturas_parte_uk' }), false);
  assert.equal(chaveDeAssinaturaJaUsada({ code: '40001', constraint: 'contrato_assinaturas_idempotencia_uk' }), false);
  assert.equal(chaveDeAssinaturaJaUsada(new Error('x')), false);
  assert.equal(chaveDeAssinaturaJaUsada(null), false);
});

test('o nome da regra é o da migration 013', () => {
  const sql = ler('../../database/migrations/20260909_013_autenticacao_contrato.sql');
  assert.match(sql, /CONSTRAINT contrato_assinaturas_idempotencia_uk UNIQUE\(parte,chave_idempotencia\)/);
});

// A tela é testada por comportamento em components/admin/contrato-tela-interacao.test.ts (corpo enviado na repetição e na V2).
// O serviço é exercitado com Postgres em scripts/admin-contrato.integration.cjs. A conferência abaixo, por texto, é provisória:
// fica até aquele roteiro rodar no CI, para a ordem das guardas não regredir sem aviso.
test('o serviço exige senha recente antes de devolver a assinatura existente e traduz a chave já usada em conflito', () => {
  const servico = ler('./services/administrativo.service.ts');
  const frescor = servico.indexOf("throw authError('Confirme sua senha novamente antes de assinar.', 403)");
  const repeticao = servico.indexOf('repeticaoDaAssinatura(previous,');
  assert.ok(frescor > 0 && repeticao > frescor, 'a guarda de frescor vem antes da repetição');
  assert.equal(servico.split("throw authError('Confirme sua senha novamente antes de assinar.', 403)").length, 2, 'uma guarda só');
  assert.match(servico, /chaveDeAssinaturaJaUsada\(erro\)\)\s*conflito\(MENSAGEM_CHAVE_JA_USADA\)/);
});

test('a mensagem de chave já usada não diz onde a chave foi usada', () => {
  assert.doesNotMatch(MENSAGEM_CHAVE_JA_USADA, /vers[ãa]o|empresa|documento|contrato/i);
});
