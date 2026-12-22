import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lerServicos, linkTelefone, proximoPasso, reais, telefoneLegivel, textoDoEvento } from './tela.ts';
import { comandoFornecedorSchema, comandoFornecimentoSchema } from './schema.ts';

test('próximo passo: combinado → confirmado → entregue; entregue e cancelado sem ação de destaque', () => {
  assert.deepEqual(proximoPasso('COMBINADO'), { situacao: 'CONFIRMADO', rotulo: 'Marcar como confirmado' });
  assert.deepEqual(proximoPasso('CONFIRMADO'), { situacao: 'ENTREGUE', rotulo: 'Marcar como entregue' });
  assert.equal(proximoPasso('ENTREGUE'), null);
  assert.equal(proximoPasso('CANCELADO'), null);
});

test('telefone legível e link de ligação (só link, nada é enviado)', () => {
  assert.equal(telefoneLegivel('61999990001'), '(61) 99999-0001');
  assert.equal(telefoneLegivel('6133330001'), '(61) 3333-0001');
  assert.equal(telefoneLegivel('5561999990001'), '(61) 99999-0001');
  assert.equal(linkTelefone('61999990001'), 'tel:+5561999990001');
  assert.equal(linkTelefone('5561999990001'), 'tel:+5561999990001');
});

test('o que fornece: separa por vírgula, tira repetidos e vazios, no máximo 12', () => {
  assert.deepEqual(lerServicos(' bolo, doces,,bolo , '), ['bolo', 'doces']);
  assert.equal(lerServicos(Array.from({ length: 20 }, (_, i) => 's' + i).join(',')).length, 12);
});

test('histórico: frases humanas; valor só quando a API devolveu (Gestão)', () => {
  const base = { em: '2026-12-21T15:00:00Z', usuario: 'Ana' };
  assert.equal(textoDoEvento({ ...base, tipo: 'FORNECIMENTO_CRIADO', dados: { fornecedor: 'Doce Lar', depois: { item: 'Bolo', situacao: 'COMBINADO' } } }),
    'Doce Lar: “Bolo” adicionado (combinado)');
  const editado = { ...base, tipo: 'FORNECIMENTO_ATUALIZADO', dados: { fornecedor: 'Doce Lar', antes: { item: 'Bolo', situacao: 'COMBINADO', observacao: null }, depois: { item: 'Bolo', situacao: 'CONFIRMADO', observacao: null } } };
  assert.equal(textoDoEvento(editado), 'Doce Lar: “Bolo” · combinado → confirmado');
  assert.ok(!/R\$/.test(textoDoEvento(editado)), 'sem valores para quem não é Gestão');
  const comValor = textoDoEvento({ ...editado, valores: { antes: null, depois: 35000 } }).replace(/\s/g, ' ');
  assert.match(comValor, /valor sem valor → R\$ 350,00/);
  assert.equal(reais(123456).replace(/\s/g, ' '), 'R$ 1.234,56');
});

test('schema: telefone obrigatório em dígitos, e-mail opcional e minúsculo, campos extras recusados', () => {
  const ok = comandoFornecedorSchema.parse({ acao: 'criar', chave: '11111111-1111-4111-8111-111111111111', nome: 'Doce Lar', servicos: ['bolo'], telefone: '(61) 99999-0001', email: ' Doce@Lar.COM ' });
  assert.equal(ok.telefone, '61999990001');
  assert.equal(ok.email, 'doce@lar.com');
  assert.equal(comandoFornecedorSchema.safeParse({ acao: 'criar', chave: '11111111-1111-4111-8111-111111111111', nome: 'X', servicos: [], telefone: '' }).success, false);
  assert.equal(comandoFornecedorSchema.safeParse({ acao: 'criar', chave: '11111111-1111-4111-8111-111111111111', nome: 'X', servicos: [], telefone: '61999990001', empresaId: 'x' }).success, false);
  const v = comandoFornecimentoSchema.parse({ acao: 'vincular', chave: '11111111-1111-4111-8111-111111111111', fornecedorId: '22222222-2222-4222-8222-222222222222', item: 'Bolo' });
  assert.equal(v.situacao, 'COMBINADO');
});

test('tela: valor só aparece com veValores, sem exclusão, nada de envio de mensagem', () => {
  const fonte = readFileSync(new URL('../../components/festas/FestaFornecedores.tsx', import.meta.url), 'utf8');
  assert.match(fonte, /dados\.veValores && <label>Valor combinado/);
  assert.ok(!/method: 'DELETE'|acao: 'excluir'|whatsapp|enviarMensagem/i.test(fonte));
  assert.match(fonte, /scrollIntoView/);
  assert.match(fonte, /\.focus\(/);
});
