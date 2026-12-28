import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { achar, carregarComponente, cssFalso, elementos, texto, tique } from './teste-componente.ts';
import * as condicao from '../../lib/comercial/condicao-pagamento.ts';
import * as regras from '../../lib/comercial/regras-pagamento.ts';
import * as calculos from '../fechamento/calculos.ts';
import * as descontosDia from '../../lib/comercial/descontos-dia.ts';
import * as marcaPublica from '../../lib/fechamentos/marca-publica.ts';
import * as revisarProposta from '../../lib/fechamentos/propostas/revisar-proposta.ts';
import * as formatters from '../../lib/contratos/documento/formatters.ts';
import { manterDescontoDoDia, preservarPrecoHistorico } from '../../lib/fechamentos/revisao-preco.ts';
import { duracaoDoIntervalo } from '../../lib/disponibilidade/services/horario.utils.ts';

/** Pix à vista somado ao desconto do dia (177): telas do painel com os cálculos reais. Festa: Completa, 50 pagantes, dia de semana. */
const limpo = (n: unknown) => texto(n).replace(/\u00a0/g, ' ');
const Filho = () => null;

type Estado = Record<string, unknown>;
const estadoDescontos = (extra: Estado = {}, formulario: Estado = {}) => ({ instalada: true, configurada: true, somaDiaDisponivel: true, versao: 'v1', historico: [],
  vigente: { ...regras.REGRAS_LEGADAS }, formulario: { pixAvistaPercentual: 10, pixParceladoPercentual: 3, cartaoRotulo: 'Cielo', ...formulario }, ...extra });

function telaDescontos(estado: Estado) {
  const envios: Record<string, unknown>[] = [];
  const tela = carregarComponente('components/admin/DescontosPagamentoConfiguracao.tsx', {
    '@/components/fechamento/calculos': calculos, '@/lib/comercial/regras-pagamento': regras, '@/lib/fechamentos/marca-publica': marcaPublica,
    '@/lib/comercial/descontos-dia': descontosDia, './DescontoDiaSemana': { default: Filho }, './PromocoesPagamento': { default: Filho }, './DescontosDeData': { default: Filho }, './descontos-pagamento.module.css': cssFalso,
    '@/components/admin/marketing/comum': { EstadoCarga: Filho, enviarMarketing: async (_u: string, corpo: Record<string, unknown>) => { envios.push(corpo); return estado; },
      useMarketing: () => ({ dados: estado, falha: null, carregando: false, recarregar: () => undefined, setDados: () => undefined }) },
  });
  // O formulário é um componente interno: o elemento dele é aberto com as mesmas props da página.
  const formulario = () => {
    const pagina = tela.render();
    const f = elementos(pagina).find((e) => typeof e.type === 'function' && 'aoSalvar' in e.props);
    assert.ok(f, 'formulário na página');
    return (f.type as (p: object) => unknown)({ ...f.props, dia: { pct: 15, dias: [1, 2, 3, 4] } });
  };
  const soma = (arvore: unknown) => {
    const e = elementos(arvore).find((x) => typeof x.type === 'function' && 'regras' in x.props && 'dia' in x.props);
    assert.ok(e, 'seção 4');
    return limpo((e.type as (p: object) => unknown)(e.props));
  };
  return { formulario, soma, envios };
}
const caixa = (arvore: unknown) => elementos(arvore).find((e) => e.type === 'input' && e.props.type === 'checkbox');

test('Descontos: a opção nasce desligada, a prévia muda ao ligar e o salvar envia a escolha', async () => {
  const t = telaDescontos(estadoDescontos());
  let arvore = t.formulario();
  assert.equal(caixa(arvore)?.props.checked, false);
  assert.match(limpo(arvore), /Somar o Pix à vista ao desconto do dia/);
  assert.match(t.soma(arvore), /Desconto do Pix à vista \(10% sobre o total\)− R\$ 425,00Cliente pagaR\$ 3\.825,00/);
  (caixa(arvore)!.props.onChange as (e: unknown) => void)({ target: { checked: true } });
  arvore = t.formulario();
  // 5.000 com 15% + 10% = 25%: 3.750.
  assert.match(t.soma(arvore), /Desconto do Pix à vista \(10% sobre o valor de tabela\)− R\$ 500,00Cliente pagaR\$ 3\.750,00/);
  assert.match(t.soma(arvore), /somados/);
  assert.match(limpo(arvore), /dia, promoção e Pix à vista juntos chegam a no máximo 50% do pacote/); assert.doesNotMatch(limpo(arvore), /antes da forma de pagamento/);
  (achar(arvore, 'form').props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
  await tique();
  assert.deepEqual(t.envios, [{ pixAvistaPercentual: 10, pixParceladoPercentual: 3, cartaoRotulo: 'Cielo', pixAvistaSomaDia: true, versao: 'v1' }]);
});

test('Descontos: opção gravada aparece ligada; ambiente sem a 177 não mostra nem envia a opção', async () => {
  const ligada = telaDescontos(estadoDescontos({}, { pixAvistaSomaDia: true }));
  assert.equal(caixa(ligada.formulario())?.props.checked, true);
  const sem = telaDescontos(estadoDescontos({ somaDiaDisponivel: false }));
  const arvore = sem.formulario();
  assert.equal(caixa(arvore), undefined);
  assert.doesNotMatch(limpo(arvore), /Somar o Pix/);
  (achar(arvore, 'form').props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
  await tique();
  assert.deepEqual(sem.envios, [{ pixAvistaPercentual: 10, pixParceladoPercentual: 3, cartaoRotulo: 'Cielo', versao: 'v1' }]);
});

const id = '00000000-0000-4000-8000-000000000001';
async function edicao(condicaoPagamento: Record<string, unknown>, regrasPagamento: Record<string, unknown>) {
  const fechamento = { id, origemFechamento: 'ATENDIMENTO_KIDMAIS', pacoteId: id, configuracaoAgendaId: id, dataEvento: '2027-04-20', convidados: 50, horarioInicio: '18:00:00', horarioFim: '22:00:00',
    valorPacoteBase: 9190, valorDescontoPacote: 1378.5, valorAdicionais: 0, valorTabela: 7811.5, valorNegociado: null, valorAprovado: null, buffetStatus: 'PENDENTE', clienteId: id, aniversarianteId: null,
    formaPagamentoPretendida: condicaoPagamento.forma, condicaoPagamento };
  const resposta = { ok: true, data: { fonte: { fechamento, cliente: null, aniversariante: null, adicionais: [], fonteHash: 'hash' }, somenteRevisao: false, horarioPersonalizado: false, vinculos: null, incluidos: [],
    disponibilidade: { data: '2027-04-20', periodos: [] }, pacotes: [], catalogo: { itens: [] }, erroPreco: null, regrasPagamento,
    resumo: { valorTabelaPacoteBase: 9190, valorDescontoPacote: 1378.5, valorAdicionais: 0, valorTotalTabela: 7811.5 } } };
  const tela = carregarComponente('components/admin/EdicaoFesta.tsx', {
    '@/lib/fechamentos/propostas/revisar-proposta': revisarProposta, '@/lib/http/admin-fetch': { adminFetch: async () => Response.json(resposta) },
    '@/lib/fechamentos/convidados': { atalhosConvidados: () => [] }, '@/lib/disponibilidade/services/horario.utils': { duracaoDoIntervalo },
    '@/lib/comercial/condicao-pagamento': condicao, '@/lib/comercial/regras-pagamento': regras, '@/lib/contratos/documento/formatters': formatters,
    '@/lib/fechamentos/revisao-preco': { manterDescontoDoDia, preservarPrecoHistorico }, './admin.module.css': cssFalso,
  });
  const props = { versaoId: id, revisao: 1, serverError: '', onClose: () => {}, onSave: async () => true };
  const render = () => tela.render('default', props);
  render(); tela.efeitos(); for (let i = 0; i < 4; i++) await tique();
  const rever = elementos(render()).find((e) => e.type === 'input' && e.props.type === 'checkbox')!;
  (rever.props.onChange as (e: unknown) => void)({ target: { checked: true } });
  return render;
}

test('Edição da festa: fechamento antigo mantém a conta dele com a opção ligada; o que já soma continua somando com ela desligada', async () => {
  const ligada = { ...regras.REGRAS_LEGADAS, pixAvistaSomaDia: true };
  const antigo = await edicao({ forma: 'PIX_AVISTA', descontoPercentual: 10 }, ligada);
  assert.match(limpo(antigo()), /O desconto da forma de pagamento incide depois\.[\s\S]*Valor contratual após desconto: R\$ 7\.030,35/);
  const somado = await edicao({ forma: 'PIX_AVISTA', descontoPercentual: 10, somaDescontoDia: true }, { ...regras.REGRAS_LEGADAS });
  assert.match(limpo(somado()), /O Pix à vista soma com o desconto do pacote[\s\S]*Valor contratual após desconto: R\$ 6\.892,50/);
  // Trocar de forma usa a regra de hoje, e os rótulos vêm da regra, não de um texto fixo.
  const trocado = await edicao({ forma: 'CARTAO_CIELO', descontoPercentual: 0 }, { ...ligada, pixParceladoPercentual: 2 });
  const forma = achar(trocado(), 'select', 'Forma de pagamento');
  assert.match(limpo(forma), /PIX à vista — 10%.*PIX parcelado — 2%/);
  (forma.props.onChange as (e: unknown) => void)({ target: { value: 'PIX_AVISTA' } });
  assert.match(limpo(trocado()), /Valor contratual após desconto: R\$ 6\.892,50/);
});

test('Página pública: o cartão do Pix à vista usa a conta de tabela da cotação, avisa a soma e envia a conta que mostrou', () => {
  const tela = readFileSync('components/fechamento/FechamentoWizard.tsx', 'utf8').replace(/\s+/g, ' ');
  const chamadas = [...tela.matchAll(/calcularTotalPagamento\( ?valorInformado, "pix_avista", pagamento, partesDaTabela ?\)/g)];
  assert.equal(chamadas.length, 2, 'valor e aviso do cartão');
  assert.doesNotMatch(tela, /calcularTotalPagamento\( ?valorInformado, "pix_avista", pagamento ?\)/, 'nenhum total do Pix à vista sem as partes');
  assert.match(tela, /Somado ao desconto que o pacote já tem nesta data\./);
  assert.match(tela, /somaDescontoDiaExibida: form\.formaPagamento === "pix_avista" && pagamento\.pixAvistaSomaDia === true,/);
  assert.match(tela, /valorFinalExibidoCentavos: Math\.round\(calcularTotalPagamento\(valorInformado, form\.formaPagamento, pagamento, partesDaTabela\)\.total \* 100\)/);
  assert.match(tela, /setRegrasAtualizadas\(falha\.detalhes\.pagamento as RegrasPagamento\);[^}]*setVersaoCotacao\(v => v \+ 1\);/);
  assert.match(tela, /const somaSemCotacao = pagamentoSomaDia\(form\.formaPagamento, pagamento\) && cotacaoEstado === "carregando";\s*if \(\(!origemInterna && totalCalculado === null\) \|\| somaSemCotacao\)/);
  assert.match(tela, /const partesDaTabela = partesDaCotacao\(cotacaoAtual\?\.dados, adicionaisValor\);/);
  // A cotação como a rota devolve: `valor` já com o desconto do dia.
  const cotacao = { valor: 7811.5, desconto: { valor: 1378.5, percentual: 15, titulo: 'Desconto do dia' } };
  const partes = calculos.partesDaCotacao(cotacao, 0)!;
  assert.deepEqual(partes, { valorPacoteBase: 9190, valorDescontoPacote: 1378.5, valorAdicionais: 0 });
  assert.deepEqual([calculos.partesDaCotacao(null, 0), calculos.partesDaCotacao(cotacao, 0.1 + 0.2)?.valorAdicionais], [null, 0.3]);
  const ligada = { ...regras.REGRAS_LEGADAS, pixAvistaSomaDia: true as const };
  assert.deepEqual([calculos.calcularTotalPagamento(7811.5, 'pix_avista', ligada, partes).total, calculos.calcularTotalPagamento(7811.5, 'pix_avista', regras.REGRAS_LEGADAS, partes).total], [6892.5, 7030.35]);
});
