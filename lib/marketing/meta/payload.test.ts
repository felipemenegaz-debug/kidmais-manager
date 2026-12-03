// Meta CAPI (147): corpo do evento — hashes, valor em BRL, código de teste.
import assert from 'node:assert/strict';
import test from 'node:test';
import { eventoTemIdentificador, hashesDoContato, montarCorpo, montarEvento, type EntradaEvento } from './payload.ts';
import { sha256Hex } from './normalizacao.ts';

const base: EntradaEvento = {
  evento: 'Lead', eventId: 'lead-3f2504e0-4f89-41d3-9a0c-0305e82c3301', ocorridoEm: new Date('2026-12-02T12:00:00Z'),
  hashesContato: hashesDoContato({
    clienteId: 'AAAAAAAA-0000-4000-8000-000000000001', email: ' Ana@Ex.com ', telefone: '(61) 3344-5566', whatsapp: '61 99876-5432',
  }),
  valorCentavos: null, urlOrigem: 'https://app.exemplo/b/kidmais/fechamento',
};

test('Lead: website, hashes de e-mail/telefones/cliente, URL de origem', () => {
  const e = montarEvento(base);
  assert.equal(e.event_name, 'Lead');
  assert.equal(e.action_source, 'website');
  assert.equal(e.event_time, Date.UTC(2026, 11, 2, 12) / 1000);
  assert.deepEqual(e.user_data.em, [sha256Hex('ana@ex.com')]);
  assert.deepEqual(e.user_data.ph, [sha256Hex('5561998765432'), sha256Hex('556133445566')]);
  assert.deepEqual(e.user_data.external_id, [sha256Hex('aaaaaaaa-0000-4000-8000-000000000001')]);
  assert.deepEqual(Object.keys(e.user_data).sort(), ['em', 'external_id', 'ph']);
  assert.equal(e.event_source_url, base.urlOrigem);
  assert.equal(e.custom_data, undefined);
  const texto = JSON.stringify(e);
  for (const claro of ['ana@ex.com', 'Ana@Ex.com', '99876', '3344']) assert.ok(!texto.includes(claro), claro);
});

test('telefone e WhatsApp iguais viram um hash só', () => {
  const hashes = hashesDoContato({ clienteId: null, email: null, telefone: '61998765432', whatsapp: '+55 (61) 99876-5432' });
  assert.deepEqual(hashes.ph, [sha256Hex('5561998765432')]);
});

test('Purchase: system_generated, valor em reais BRL, sem URL', () => {
  const e = montarEvento({ ...base, evento: 'Purchase', eventId: 'purchase-x', valorCentavos: 1234567 });
  assert.equal(e.action_source, 'system_generated');
  assert.deepEqual(e.custom_data, { currency: 'BRL', value: 12345.67 });
  assert.equal(e.event_source_url, undefined);
});

test('SinalConfirmado leva o valor do sinal; sem valor, sem custom_data', () => {
  assert.deepEqual(montarEvento({ ...base, evento: 'SinalConfirmado', valorCentavos: 50000 }).custom_data, { currency: 'BRL', value: 500 });
  assert.equal(montarEvento({ ...base, evento: 'Purchase', valorCentavos: null }).custom_data, undefined);
});

test('sem nenhum identificador o evento não serve', () => {
  const e = montarEvento({ ...base, hashesContato: hashesDoContato({ clienteId: null, email: 'x', telefone: '1' }) });
  assert.deepEqual(e.user_data, {});
  assert.equal(eventoTemIdentificador(e), false);
  assert.equal(eventoTemIdentificador(montarEvento({ ...base, hashesContato: { em: [] } })), false);
  assert.equal(eventoTemIdentificador(montarEvento(base)), true);
});

test('código de teste só entra quando configurado', () => {
  const e = montarEvento(base);
  assert.deepEqual(montarCorpo([e], null), { data: [e] });
  assert.deepEqual(montarCorpo([e], 'TEST123'), { data: [e], test_event_code: 'TEST123' });
});
