// Meta CAPI (147): corpo do evento — hashes, sinais só onde cabem, valor em BRL, código de teste.
import assert from 'node:assert/strict';
import test from 'node:test';
import { eventoTemIdentificador, montarCorpo, montarEvento, type EntradaEvento } from './payload.ts';
import { sha256Hex } from './normalizacao.ts';

const base: EntradaEvento = {
  evento: 'Lead', eventId: 'lead-3f2504e0-4f89-41d3-9a0c-0305e82c3301', ocorridoEm: new Date('2026-12-02T12:00:00Z'),
  contato: { clienteId: 'AAAAAAAA-0000-4000-8000-000000000001', email: ' Ana@Ex.com ', telefone: '(61) 3344-5566', whatsapp: '61 99876-5432' },
  sinais: { fbc: 'fb.1.1764633600000.AbC', fbp: 'fb.1.1764633600000.123', ip: '200.1.2.3', navegador: 'Mozilla/5.0' },
  valorCentavos: null, urlOrigem: 'https://app.exemplo/b/kidmais/fechamento',
};

test('Lead: website, hashes de e-mail/telefones/cliente, IP e navegador em claro, URL de origem', () => {
  const e = montarEvento(base);
  assert.equal(e.event_name, 'Lead');
  assert.equal(e.action_source, 'website');
  assert.equal(e.event_time, Date.UTC(2026, 11, 2, 12) / 1000);
  assert.deepEqual(e.user_data.em, [sha256Hex('ana@ex.com')]);
  assert.deepEqual(e.user_data.ph, [sha256Hex('5561998765432'), sha256Hex('556133445566')]);
  assert.deepEqual(e.user_data.external_id, [sha256Hex('aaaaaaaa-0000-4000-8000-000000000001')]);
  assert.equal(e.user_data.client_ip_address, '200.1.2.3');
  assert.equal(e.user_data.client_user_agent, 'Mozilla/5.0');
  assert.equal(e.event_source_url, base.urlOrigem);
  assert.equal(e.custom_data, undefined);
  const texto = JSON.stringify(e);
  for (const claro of ['ana@ex.com', 'Ana@Ex.com', '99876', '3344']) assert.ok(!texto.includes(claro), claro);
});

test('telefone e WhatsApp iguais viram um hash só', () => {
  const e = montarEvento({ ...base, contato: { ...base.contato, telefone: '61998765432', whatsapp: '+55 (61) 99876-5432' } });
  assert.equal((e.user_data.ph as string[]).length, 1);
});

test('Purchase: system_generated, valor em reais BRL, sem fbc/fbp/IP/navegador/URL', () => {
  const e = montarEvento({ ...base, evento: 'Purchase', eventId: 'purchase-x', valorCentavos: 1234567 });
  assert.equal(e.action_source, 'system_generated');
  assert.deepEqual(e.custom_data, { currency: 'BRL', value: 12345.67 });
  assert.equal(e.user_data.fbc, undefined);
  assert.equal(e.user_data.fbp, undefined);
  assert.equal(montarEvento({ ...base, evento: 'SinalConfirmado', eventId: 'sinal-x', valorCentavos: 1 }).user_data.fbc, undefined);
  assert.equal(e.user_data.client_ip_address, undefined);
  assert.equal(e.user_data.client_user_agent, undefined);
  assert.equal(e.event_source_url, undefined);
});

test('SinalConfirmado leva o valor do sinal; sem valor, sem custom_data', () => {
  assert.deepEqual(montarEvento({ ...base, evento: 'SinalConfirmado', valorCentavos: 50000 }).custom_data, { currency: 'BRL', value: 500 });
  assert.equal(montarEvento({ ...base, evento: 'Purchase', valorCentavos: null }).custom_data, undefined);
});

test('sinais inválidos são descartados; sem nenhum identificador o evento não serve', () => {
  const e = montarEvento({ ...base, contato: { clienteId: null, email: 'x', telefone: '1', whatsapp: null },
    sinais: { fbc: 'lixo', fbp: 'lixo', ip: null, navegador: null } });
  assert.deepEqual(e.user_data, {});
  assert.equal(eventoTemIdentificador(e), false);
  assert.equal(eventoTemIdentificador(montarEvento(base)), true);
});

test('código de teste só entra quando configurado', () => {
  const e = montarEvento(base);
  assert.deepEqual(montarCorpo([e], null), { data: [e] });
  assert.deepEqual(montarCorpo([e], 'TEST123'), { data: [e], test_event_code: 'TEST123' });
});
