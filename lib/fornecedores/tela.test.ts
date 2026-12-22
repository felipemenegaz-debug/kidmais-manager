import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { conferirCadastro, ehTelaAntiga, lerServicos, linkTelefone, proximoPasso, reais, telefoneLegivel, textoDoEvento } from './tela.ts';
import { comandoFornecedorSchema, comandoFornecimentoSchema, telefoneBrasil, termoDeBusca } from './schema.ts';

const T = '(61) 99999-0001';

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

test('o que fornece: separa por vírgula, tira repetidos e vazios, sem cortar; 13 itens é recusado antes do envio', () => {
  assert.deepEqual(lerServicos(' bolo, doces,,bolo , '), ['bolo', 'doces']);
  const treze = Array.from({ length: 13 }, (_, i) => 's' + i).join(',');
  assert.equal(lerServicos(treze).length, 13, 'nada é descartado em silêncio');
  assert.match(conferirCadastro({ tipo: 'cadastro', nome: 'X', servicos: treze, telefone: T }) ?? '', /no máximo 12/);
  assert.equal(conferirCadastro({ tipo: 'cadastro', nome: 'X', servicos: Array.from({ length: 12 }, (_, i) => 's' + i).join(','), telefone: T }), null);
});

test('conferência antes de criar: item só com espaços não cria cadastro nenhum', () => {
  assert.match(conferirCadastro({ tipo: 'item', novo: true, nome: 'Doce Lar', servicos: '', telefone: T, item: '   ' }) ?? '', /vai fornecer/);
  assert.match(conferirCadastro({ tipo: 'item', novo: true, nome: '  ', servicos: '', item: 'Bolo' }) ?? '', /nome/);
  assert.equal(conferirCadastro({ tipo: 'item', novo: false, nome: '', servicos: '', item: 'Bolo' }), null);
});

test('conferência antes de criar: telefone inválido aparece com a mensagem do campo, não a genérica', () => {
  for (const telefone of ['123', '+1 (202) 555-0123', '(61) 3333-0001 ramal 2'])
    assert.match(conferirCadastro({ tipo: 'cadastro', nome: 'X', servicos: '', telefone }) ?? '', /Telefone inválido/, telefone);
  assert.match(conferirCadastro({ tipo: 'item', novo: true, nome: 'X', servicos: '', telefone: '123', item: 'Bolo' }) ?? '', /Telefone inválido/);
  assert.equal(conferirCadastro({ tipo: 'cadastro', nome: 'X', servicos: '', telefone: '(61) 99999-0001' }), null);
});

test('tela antiga: só a recusa de revisão vencida dispara a recarga', () => {
  assert.ok(ehTelaAntiga('Este item foi alterado por outra operação. Atualize a tela.'));
  assert.ok(ehTelaAntiga('Este fornecedor foi alterado por outra operação. Atualize a tela.'));
  assert.ok(!ehTelaAntiga('Telefone inválido.'));
  assert.ok(!ehTelaAntiga(undefined));
});

test('telefone do Brasil: DDI estrangeiro recusado (não vira outro número no link)', () => {
  assert.equal(telefoneBrasil('(61) 3333-0001 ramal 2'), null, 'ramal não entra no número');
  assert.equal(telefoneBrasil('61 3333-0001 / 2'), null);
  assert.equal(telefoneBrasil('(+1) 202 555-0123'), null, 'DDI entre parênteses');
  assert.equal(telefoneBrasil('+55 +61 99999-0001'), null, 'dois sinais');
  assert.equal(telefoneBrasil('61 +99999-0001'), null, 'sinal no meio');
  assert.equal(telefoneBrasil('(61) 99999-0001'), '61999990001');
  assert.equal(telefoneBrasil('+55 61 99999-0001'), '5561999990001');
  assert.equal(telefoneBrasil('+1 (202) 555-0123'), null);
  assert.equal(telefoneBrasil('12025550123'), '12025550123', 'sem +, 11 dígitos é DDD 12 do Brasil');
  assert.equal(telefoneBrasil('123'), null);
  assert.equal(telefoneBrasil('999999999999'), null, '12 dígitos só com 55 na frente');
});

test('busca: texto literal (curingas escapados) e telefone só quando o termo parece telefone', () => {
  assert.deepEqual(termoDeBusca('A_B'), { padrao: 'A\\_B', digitos: '' });
  assert.deepEqual(termoDeBusca('100%'), { padrao: '100\\%', digitos: '' });
  assert.equal(termoDeBusca('Bolo 2').digitos, '', 'não procura telefone com "2"');
  assert.equal(termoDeBusca('(61) 9999').digitos, '619999');
  assert.equal(termoDeBusca('61').digitos, '', 'curto demais para telefone');
  assert.equal(termoDeBusca('+55 (61) 99999-0001').digitos, '61999990001', 'com +55 acha o gravado sem DDI');
  assert.equal(termoDeBusca('x'.repeat(130)).padrao.length, 120, 'nome inteiro (até 120) conta na busca');
});

test('histórico: frases humanas; valor só quando a API devolveu (Gestão)', () => {
  const base = { em: '2026-12-21T15:00:00Z', usuario: 'Ana' };
  assert.equal(textoDoEvento({ ...base, tipo: 'FORNECIMENTO_CRIADO', dados: { fornecedor: 'Doce Lar', depois: { item: 'Bolo', situacao: 'COMBINADO' } } }),
    'Doce Lar: “Bolo” adicionado (combinado)');
  const editado = { ...base, tipo: 'FORNECIMENTO_ATUALIZADO', dados: { fornecedor: 'Doce Lar', antes: { item: 'Bolo', situacao: 'COMBINADO', observacao: null }, depois: { item: 'Bolo', situacao: 'CONFIRMADO', observacao: null } } };
  assert.equal(textoDoEvento(editado), 'Doce Lar: “Bolo” · combinado → confirmado');
  assert.ok(!/R\$/.test(textoDoEvento(editado)), 'sem valores para quem não é Gestão');
  const soValor = { ...base, tipo: 'FORNECIMENTO_ATUALIZADO', dados: { fornecedor: 'Doce Lar', antes: { item: 'Bolo', situacao: 'COMBINADO', observacao: null }, depois: { item: 'Bolo', situacao: 'COMBINADO', observacao: null } } };
  assert.equal(textoDoEvento(soValor), 'Doce Lar: “Bolo” · item atualizado', 'operador vê que mudou, sem o valor');
  assert.equal(textoDoEvento({ ...soValor, valores: { antes: 100, depois: 200 } }).replace(/\s/g, ' '), 'Doce Lar: “Bolo” · valor R$ 1,00 → R$ 2,00');
  const comValor = textoDoEvento({ ...editado, valores: { antes: null, depois: 35000 } }).replace(/\s/g, ' ');
  assert.match(comValor, /valor sem valor → R\$ 350,00/);
  assert.equal(reais(123456).replace(/\s/g, ' '), 'R$ 1.234,56');
});

test('schema: telefone obrigatório em dígitos, e-mail opcional e minúsculo, campos extras recusados', () => {
  const ok = comandoFornecedorSchema.parse({ acao: 'criar', chave: '11111111-1111-4111-8111-111111111111', nome: 'Doce Lar', servicos: ['bolo'], telefone: '(61) 99999-0001', email: ' Doce@Lar.COM ' });
  assert.equal(ok.telefone, '61999990001');
  assert.equal(ok.email, 'doce@lar.com');
  assert.equal(comandoFornecedorSchema.safeParse({ acao: 'criar', chave: '11111111-1111-4111-8111-111111111111', nome: 'X', servicos: [], telefone: '' }).success, false);
  for (const campo of [{ nome: 'Doce\u0000Lar' }, { observacoes: 'a\u0000b' }, { servicos: ['bo\u0000lo'] }])
    assert.equal(comandoFornecedorSchema.safeParse({ acao: 'criar', chave: '11111111-1111-4111-8111-111111111111', nome: 'X', telefone: '61999990001', ...campo }).success, false, 'NUL recusado na entrada');
  assert.equal(termoDeBusca('Doce\u0000Lar').padrao, 'DoceLar');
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
