// Meta CAPI (147): normalização e hash de contato e event_id.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { eventIdDe, hashEmail, hashesDistintos, hashTelefone, normalizarEmail, normalizarTelefone, sha256Hex } from './normalizacao.ts';

const sha = (v: string) => createHash('sha256').update(v).digest('hex');

test('e-mail: tira espaços das pontas, minúsculas; inválido não vai', () => {
  assert.equal(normalizarEmail('  Maria.Silva@Exemplo.COM '), 'maria.silva@exemplo.com');
  assert.equal(normalizarEmail('sem-arroba'), null);
  assert.equal(normalizarEmail(''), null);
  assert.equal(normalizarEmail(null), null);
  assert.equal(normalizarEmail(`${'a'.repeat(250)}@x.com`), null);
  assert.equal(hashEmail(' A@B.CO '), sha('a@b.co'));
});

test('telefone: só dígitos, 55 no número brasileiro sem DDI, zeros à esquerda fora', () => {
  assert.equal(normalizarTelefone('(61) 99876-5432'), '5561998765432');
  assert.equal(normalizarTelefone('6133445566'), '556133445566');
  assert.equal(normalizarTelefone('+55 61 99876-5432'), '5561998765432');
  assert.equal(normalizarTelefone('061998765432'), '5561998765432');
  assert.equal(normalizarTelefone('+1 415 555 0100 22'), '141555501002' + '2');
  assert.equal(normalizarTelefone(' +1 (415) 555-0100'), '14155550100');
  assert.equal(hashTelefone('+1 415 555 0100'), sha('14155550100'));
  assert.equal(normalizarTelefone('12345'), null);
  assert.equal(normalizarTelefone(undefined), null);
  assert.equal(hashTelefone('(61) 99876-5432'), sha('5561998765432'));
});

test('hash é SHA-256 hexadecimal minúsculo e não guarda o valor em claro', () => {
  const h = sha256Hex('5561998765432');
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.ok(!h.includes('99876'));
  assert.deepEqual(hashesDistintos([h, null, h]), [h]);
});

test('event_id é determinístico por evento e exige uuid', () => {
  const id = '3F2504E0-4F89-41D3-9A0C-0305E82C3301';
  assert.equal(eventIdDe('Lead', id), 'lead-3f2504e0-4f89-41d3-9a0c-0305e82c3301');
  assert.equal(eventIdDe('SinalConfirmado', id), 'sinal-3f2504e0-4f89-41d3-9a0c-0305e82c3301');
  assert.equal(eventIdDe('Purchase', id), 'purchase-3f2504e0-4f89-41d3-9a0c-0305e82c3301');
  assert.equal(eventIdDe('Lead', id), eventIdDe('Lead', id.toLowerCase()));
  assert.throws(() => eventIdDe('Lead', 'nao-e-uuid'));
  // O formato bate com o CHECK da 147.
  assert.match(eventIdDe('Purchase', id), /^(lead|sinal|purchase)-[0-9a-f-]{36}$/);
});
