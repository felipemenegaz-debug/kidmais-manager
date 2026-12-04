import { cadastroBase } from '../../../lib/contratos/integracao-importados/fixtures.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { decisoesSchema, financeiroSchema } from '../../../lib/contratos/integracao-importados/modelo.ts';
import {
  ajustarSalao, camposCorrigidos, centavosDeTexto, conferenciaParcelas, decisoesDoForm, errosFesta, errosFestaPorCampo, errosPagamentos, escopoDoForm, financeiroDoFormulario, formInicial,
  novaParcela, opcoesDeUnidade, pedeSalao, PRINCIPAL,
  type FormIntegracao, type Sugestao,
} from './integracao-form.ts';

const HOJE = '2026-10-02';
const sugestao: Sugestao = {
  evento: { data: '2026-11-14', horarioInicio: '14:00', horarioFim: '18:00', convidados: 80 },
  valorContratadoCentavos: 850000,
  condicaoDocumento: 'Entrada de 30% e o restante à vista',
  parcelasPrevistas: [{ valorCentavos: 255000, vencimento: '2026-08-01' }, { valorCentavos: 595000, vencimento: null }],
};
const UNIDADE = '22222222-2222-4222-8222-222222222222';
const PACOTE = '33333333-3333-4333-8333-333333333333';

function preenchido(mudar: Partial<FormIntegracao> = {}): FormIntegracao {
  const f = formInicial({ sugestao, estabelecimentos: [{ id: UNIDADE }] });
  return { ...f, cadastro: cadastroBase(), aniversariante: 'Lia', situacaoContrato: 'VIGENTE', pacoteReferenciaId: PACOTE, situacaoFinanceira: 'PARCIALMENTE_PAGO',
    parcelas: [novaParcela({ valor: '2.550,00', vencimento: '2026-08-01', recebida: true, recebidaEm: '2026-08-03', forma: 'PIX' }), novaParcela({ valor: '5.950,00', vencimento: '2026-11-14' })],
    conferenciaDeclarada: true, ...mudar };
}

test('valor em reais digitado vira centavos; formatos ambíguos ou inválidos são recusados', () => {
  assert.equal(centavosDeTexto('8.500,00'), 850000);
  assert.equal(centavosDeTexto('R$ 8.500'), 850000);
  assert.equal(centavosDeTexto('8500,5'), 850050);
  assert.equal(centavosDeTexto('0,01'), 1);
  for (const ruim of ['8500.00', '8,500.00', '', '0', '-10', '1,234', 'abc']) assert.equal(centavosDeTexto(ruim), null, ruim);
});

test('formulário inicial: situações em branco, nenhuma parcela recebida, unidade única pré-selecionada', () => {
  const f = formInicial({ sugestao, estabelecimentos: [{ id: UNIDADE }] });
  assert.equal(f.situacaoContrato, '');
  assert.equal(f.situacaoFinanceira, '');
  assert.equal(f.estabelecimentoId, UNIDADE);
  assert.equal(f.valorContratado, '8.500,00');
  assert.deepEqual(f.parcelas.map((p) => [p.valor, p.vencimento, p.recebida]), [['2.550,00', '2026-08-01', false], ['5.950,00', '', false]]);
  assert.equal(formInicial({ sugestao, estabelecimentos: [{ id: 'a' }, { id: 'b' }] }).estabelecimentoId, '');
});

test('correção de leitura: campo diferente do documento exige motivo; ausente no documento não exige', () => {
  assert.deepEqual(camposCorrigidos(preenchido(), sugestao), []);
  const f = preenchido({ data: '2026-11-15', convidados: '90' });
  assert.deepEqual(camposCorrigidos(f, sugestao), ['data', 'convidados']);
  assert.match(errosFesta(f, sugestao, 1).join(' '), /Explique cada valor diferente do documento/);
  assert.deepEqual(errosFesta({ ...f, motivos: { data: 'Contrato diz dia 15', convidados: 'Aditivo de 10 convidados' } }, sugestao, 1), []);
  const semDoc = { ...sugestao, evento: { ...sugestao.evento, horarioFim: null } };
  assert.deepEqual(camposCorrigidos(preenchido({ horarioFim: '19:00' }), semDoc), []);
});

test('pagamentos: soma, data futura de recebimento e forma obrigatória são conferidos antes de enviar', () => {
  assert.deepEqual(errosPagamentos(preenchido(), sugestao, HOJE), []);
  assert.match(errosPagamentos(preenchido({ parcelas: [novaParcela({ valor: '8.000,00', vencimento: '2026-11-14' })] }), sugestao, HOJE).join(' '), /somam R\$ 8\.000,00; o contratado é R\$ 8\.500,00/);
  const futura = preenchido({ parcelas: [novaParcela({ valor: '8.500,00', vencimento: '2026-11-14', recebida: true, recebidaEm: '2026-10-03', forma: 'PIX' })] });
  assert.match(errosPagamentos(futura, sugestao, HOJE).join(' '), /não pode ser futura/);
  const semForma = preenchido({ parcelas: [novaParcela({ valor: '8.500,00', vencimento: '2026-11-14', recebida: true, recebidaEm: '2026-09-01' })] });
  assert.match(errosPagamentos(semForma, sugestao, HOJE).join(' '), /informe a forma/);
  assert.deepEqual(errosPagamentos(preenchido({ situacaoFinanceira: 'NAO_CONFERIDO', parcelas: [] }), sugestao, HOJE), []);
  const c = conferenciaParcelas(preenchido());
  assert.deepEqual([c.total, c.soma, c.recebido, c.saldo, c.indicada], [850000, 850000, 255000, 595000, 'PARCIALMENTE_PAGO']);
});

test('payload da tela é aceito pelo esquema do servidor e não carrega empresa, usuário nem valores calculados', () => {
  const d = decisoesDoForm(preenchido({ data: '2026-11-15', motivos: { data: 'Contrato diz dia 15', convidados: 'não alterado' } }), sugestao);
  const lido = decisoesSchema.parse(d);
  assert.ok(!('telefone' in d.cadastro), 'telefone fixo não é exibido nem enviado: o valor do CRM é preservado');
  assert.equal(lido.cadastro?.telefone, undefined);
  assert.equal(lido.cadastro?.whatsapp, '');
  assert.deepEqual(lido.motivos, { data: 'Contrato diz dia 15' }, 'motivo só de campo corrigido');
  assert.equal(lido.valorContratadoCentavos, 850000);
  assert.deepEqual(lido.financeiro, { situacao: 'PARCIALMENTE_PAGO', parcelas: [
    { valorCentavos: 255000, vencimento: '2026-08-01', recebimento: { data: '2026-08-03', forma: 'PIX' } },
    { valorCentavos: 595000, vencimento: '2026-11-14', recebimento: null },
  ] });
  assert.ok(!/empresa|usuario|tenant|saldo|recebido/i.test(Object.keys(d).join(',')));
  assert.deepEqual(financeiroSchema.parse(financeiroDoFormulario(preenchido({ situacaoFinanceira: 'NAO_CONFERIDO' }))), { situacao: 'NAO_CONFERIDO' });
});

// S-E restante (importação V3): salão escolhido só quando a unidade usa salão e a festa é futura (D1: nada automático).
const SALAO = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const escopos = [
  { estabelecimentoId: null, porSalao: false, saloes: [] },
  { estabelecimentoId: UNIDADE, porSalao: true, saloes: [{ id: SALAO, nome: 'Salão A', ordem: 1 }] },
];

test('V3 na tela: pede salão só em unidade por salão com festa futura; sem salão o envio é bloqueado', () => {
  assert.equal(pedeSalao(preenchido(), escopos, HOJE), true);
  assert.equal(pedeSalao(preenchido({ data: '2026-09-01' }), escopos, HOJE), false, 'festa passada não ocupa salão');
  assert.equal(pedeSalao(preenchido({ estabelecimentoId: '' }), escopos, HOJE), false);
  assert.equal(pedeSalao(preenchido(), undefined, HOJE), false, 'servidor antigo sem a lista de salões');
  assert.ok(errosFesta(preenchido(), sugestao, 1, true).includes('Escolha o salão da festa.'));
  assert.ok(!errosFesta(preenchido({ salaoId: SALAO }), sugestao, 1, true).includes('Escolha o salão da festa.'));
});

test('V3 na tela: trocar a unidade ou sair do caso V3 zera o salão; o payload só leva salaoId quando há salão', () => {
  const comSalao = preenchido({ salaoId: SALAO });
  assert.equal(ajustarSalao(comSalao, { ...comSalao, estabelecimentoId: 'outra' }, escopos, HOJE).salaoId, '');
  assert.equal(ajustarSalao(comSalao, { ...comSalao, data: '2026-09-01' }, escopos, HOJE).salaoId, '');
  assert.equal(ajustarSalao(comSalao, { ...comSalao, convidados: '90' }, escopos, HOJE).salaoId, SALAO);
  assert.equal(decisoesDoForm(comSalao, sugestao).salaoId, SALAO);
  assert.equal('salaoId' in decisoesDoForm(preenchido(), sugestao), false, 'V1: a chave nem vai (hash de antes)');
  assert.equal(decisoesSchema.safeParse(decisoesDoForm(comSalao, sugestao)).success, true);
});

// U2r passo 5 (19.3 e 19.5 itens 4 e 5): no regime a unidade tem três estados; o sentinela local da principal vira null.
const SECUNDARIA = '44444444-4444-4444-8444-444444444444';
const SALAO_PRINCIPAL = 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2';
const regime = (estabelecimentos: Array<{ id: string; nome: string }>) => ({ estabelecimentos, emRegime: true as const, principalNome: 'Sede Principal' });
const escoposRegime = [
  { estabelecimentoId: null, porSalao: true, saloes: [{ id: SALAO_PRINCIPAL, nome: 'Salão da Sede', ordem: 1 }] },
  { estabelecimentoId: SECUNDARIA, porSalao: true, saloes: [{ id: SALAO, nome: 'Salão do Lago', ordem: 1 }] },
];

test('U2r p5: opções selecionáveis no regime: a principal primeiro, com o nome dela, depois as secundárias; fora do regime a lista', () => {
  assert.deepEqual(opcoesDeUnidade(regime([{ id: SECUNDARIA, nome: 'Lago' }])), [{ id: PRINCIPAL, nome: 'Sede Principal' }, { id: SECUNDARIA, nome: 'Lago' }]);
  assert.deepEqual(opcoesDeUnidade(regime([])), [{ id: PRINCIPAL, nome: 'Sede Principal' }], 'zero secundárias: a principal ainda é opção');
  assert.deepEqual(opcoesDeUnidade({ estabelecimentos: [{ id: UNIDADE, nome: 'U' }] }), [{ id: UNIDADE, nome: 'U' }]);
  assert.deepEqual(opcoesDeUnidade({ estabelecimentos: [] }), []);
  assert.ok(!/^[0-9a-f-]{36}$/.test(PRINCIPAL) && (PRINCIPAL as string).length > 0, 'o sentinela não é vazio nem uuid');
});

test('U2r p5 (item 5): zero, uma e duas secundárias: sem pré-seleção e escolha explícita nas duas etapas; o vazio nunca vira principal', () => {
  for (const sec of [[], [{ id: SECUNDARIA, nome: 'Lago' }], [{ id: SECUNDARIA, nome: 'Lago' }, { id: UNIDADE, nome: 'Rio' }]]) {
    const o = regime(sec);
    const f = formInicial({ sugestao, ...o });
    assert.equal(f.estabelecimentoId, '', `${sec.length} secundária(s): sem pré-seleção`);
    const n = opcoesDeUnidade(o).length;
    assert.ok(n >= 1);
    const vazio = { ...preenchido(), estabelecimentoId: '' };
    assert.ok(errosFesta(vazio, sugestao, n).includes('Escolha a unidade.'), `${sec.length}: avançar exige a escolha`);
    assert.ok(errosFestaPorCampo(vazio, sugestao, n).some((e) => e.campo === 'int-estabelecimentoId'), `${sec.length}: revisar exige a escolha`);
    assert.ok(!errosFesta({ ...vazio, estabelecimentoId: PRINCIPAL }, sugestao, n).includes('Escolha a unidade.'), `${sec.length}: a principal é escolha válida`);
  }
  // A pré-seleção da única elegível continua fora do regime.
  assert.equal(formInicial({ sugestao, estabelecimentos: [{ id: UNIDADE }] }).estabelecimentoId, UNIDADE);
});

test('U2r p5: o payload traduz o sentinela para null (campo presente); vazio também vai null, mas a tela nunca o envia no regime', () => {
  const principal = decisoesDoForm(preenchido({ estabelecimentoId: PRINCIPAL }), sugestao);
  assert.equal('estabelecimentoId' in principal, true);
  assert.equal(principal.estabelecimentoId, null);
  assert.equal(decisoesSchema.safeParse(principal).success, true);
  assert.equal(decisoesDoForm(preenchido({ estabelecimentoId: SECUNDARIA }), sugestao).estabelecimentoId, SECUNDARIA);
  assert.equal(decisoesSchema.safeParse({ ...principal, estabelecimentoId: PRINCIPAL }).success, false, 'o sentinela é recusado pela API');
  const semChave: Partial<typeof principal> = { ...principal };
  delete semChave.estabelecimentoId;
  assert.equal(decisoesSchema.safeParse(semChave).success, false, 'a chave omitida é recusada pela API');
});

test('U2r p5 (item 4): escopo de salões em três estados; a principal POR_SALAO mostra e exige o salão dela; trocar de unidade limpa', () => {
  assert.equal(escopoDoForm({ estabelecimentoId: '' }, escoposRegime, true), null, 'vazio no regime: nenhum escopo');
  assert.equal(escopoDoForm({ estabelecimentoId: PRINCIPAL }, escoposRegime, true)?.estabelecimentoId, null, 'sentinela = escopo nulo');
  assert.equal(escopoDoForm({ estabelecimentoId: SECUNDARIA }, escoposRegime, true)?.estabelecimentoId, SECUNDARIA);
  assert.equal(escopoDoForm({ estabelecimentoId: '' }, escoposRegime)?.estabelecimentoId, null, 'fora do regime o vazio resolve para o escopo nulo (legado)');
  const p = preenchido({ estabelecimentoId: PRINCIPAL });
  assert.equal(pedeSalao(p, escoposRegime, HOJE, true), true, 'principal POR_SALAO pede salão');
  assert.equal(pedeSalao({ ...p, estabelecimentoId: '' }, escoposRegime, HOJE, true), false, 'vazio não mostra salões');
  assert.ok(errosFesta(p, sugestao, 2, pedeSalao(p, escoposRegime, HOJE, true)).includes('Escolha o salão da festa.'));
  const comSalao = { ...p, salaoId: SALAO_PRINCIPAL };
  assert.ok(!errosFesta(comSalao, sugestao, 2, true).includes('Escolha o salão da festa.'));
  assert.equal(ajustarSalao(comSalao, { ...comSalao, convidados: '90' }, escoposRegime, HOJE, true).salaoId, SALAO_PRINCIPAL);
  assert.equal(ajustarSalao(comSalao, { ...comSalao, estabelecimentoId: SECUNDARIA }, escoposRegime, HOJE, true).salaoId, '', 'trocar para B limpa o salão');
  assert.equal(ajustarSalao(comSalao, { ...comSalao, estabelecimentoId: '' }, escoposRegime, HOJE, true).salaoId, '');
  const d = decisoesDoForm(comSalao, sugestao);
  assert.deepEqual([d.estabelecimentoId, d.salaoId], [null, SALAO_PRINCIPAL]);
});
