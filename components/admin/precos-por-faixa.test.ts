import assert from 'node:assert/strict';
import test from 'node:test';
import * as limitesEscolhas from '../../lib/comercial/limites-escolhas.ts';
import * as modeloPreco from '../../lib/comercial/modelo-preco.ts';
import * as precosFaixa from '../../lib/comercial/precos-faixa-tela.ts';
import * as duracao from '../../lib/comercial/duracao.ts';
import * as liberacao from '../../lib/agenda/saloes-liberacao.ts';
import { achar, carregarComponente, cssFalso, elementos, texto, tique } from './teste-componente.ts';

type Grade = precosFaixa.GradeForm;
const Vazio = () => null;
const Tabela = () => null;
const grade = (base: number) => [
  { convidadosMin: 50, convidadosMax: 50, valor: base.toFixed(2) }, { convidadosMin: 51, convidadosMax: 60, valor: (base + 700).toFixed(2) },
];
const pacote = { id: 'p1', nome: 'Festa Completa', descricao: null, duracaoMinutos: 240, convidadosMinimos: 50, convidadosMaximos: 60, diasPermitidos: [6], ativo: true, arquivadoEm: null };
const faixas = { editavel: false, porFaixa: true, aConfirmar: false, faixas: [], aviso: 'conforme o horário',
  grades: [{ categoria: 'NOBRE', porConvidado: false, faixas: grade(8890) }, { categoria: 'PADRAO', porConvidado: false, faixas: grade(8490) }] };

function tela() {
  const envios: Record<string, unknown>[] = [];
  const pagina = carregarComponente('components/admin/PacotesAdmin.tsx', {
    '@/lib/comercial/limites-escolhas': limitesEscolhas,
    '@/lib/http/admin-fetch': { adminFetch: async (_url: string, o?: RequestInit) => {
      if (o?.body) envios.push(JSON.parse(String(o.body)));
      return Response.json({ ok: false, erro: 'Envio capturado.' });
    } },
    './workspace.module.css': cssFalso, './visual.module.css': cssFalso, './catalogo-editor.module.css': cssFalso,
    './DurationField': { DurationField: Vazio }, '@/lib/comercial/duracao': duracao, './AjudaCampo': { AjudaCampo: Vazio },
    './AdminPrimaryButton': { AdminPrimaryButton: 'button' }, './ConfirmarPrecosPacote': { ConfirmarPrecosPacote: Vazio },
    './SaloesCombinados': { AVISO_COMBINADO: '' }, '@/lib/agenda/saloes-liberacao': liberacao,
    './PrecosPorQuantidade': { erroDosPontos: () => null, PrecosPorQuantidade: Vazio, pontosDaTela: () => [], valorDigitado: String },
    './PrecosPorFaixa': { PrecosPorFaixa: Tabela }, '@/lib/comercial/precos-faixa-tela': precosFaixa,
  });
  const vitrine = { pacotes: [pacote], horarios: [], categorias: [], edicao: { pacote, disponibilidade: [], categorias: [], faixas } };
  return {
    envios,
    render: () => pagina.render('default', { vitrine }),
    salvar: async (arvore: unknown) => {
      (achar(arvore, 'form').props.onSubmit as (e: { preventDefault(): void }) => void)({ preventDefault() {} });
      await tique();
    },
  };
}

test('mudar um preço envia as grades dos dois horários; sem mudança, ou com outro campo, o preço não vai', async () => {
  const t = tela();
  let arvore = t.render();
  assert.doesNotMatch(texto(arvore), /importe a tabela de novo/);
  await t.salvar(arvore);
  assert.equal(t.envios.length, 0);
  const tabela = achar(t.render(), Tabela);
  const grades = tabela.props.grades as Grade[];
  (tabela.props.onChange as (g: Grade[]) => void)(grades.map((g, i) => i ? g : { ...g, faixas: g.faixas.map((f, l) => l === 1 ? { ...f, valor: '9.790' } : f) }));
  arvore = t.render();
  await t.salvar(arvore);
  assert.equal(t.envios.length, 1);
  assert.equal(t.envios[0].faixas, null);
  assert.equal('pontos' in t.envios[0], false);
  assert.deepEqual(t.envios[0].grades, [
    { categoria: 'NOBRE', faixas: [{ convidadosMin: 50, convidadosMax: 50, valor: '8890.00' }, { convidadosMin: 51, convidadosMax: 60, valor: '9790' }] },
    { categoria: 'PADRAO', faixas: [{ convidadosMin: 50, convidadosMax: 50, valor: '8490.00' }, { convidadosMin: 51, convidadosMax: 60, valor: '9190.00' }] },
  ]);

  assert.deepEqual((t.envios[0].gradesAnteriores as { faixas: { valor: string }[] }[]).map((g) => g.faixas.map((f) => f.valor)),
    [['8890.00', '9590.00'], ['8490.00', '9190.00']], 'vai também o que a tela leu, para o servidor recusar tela desatualizada');

  const outro = tela();
  const nome = elementos(outro.render()).find((e) => e.props.id === 'pacote-nome')!;
  (nome.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: 'Festa Nova' } });
  await outro.salvar(outro.render());
  assert.equal(outro.envios.length, 1);
  assert.equal('grades' in outro.envios[0], false, 'mudar só o nome não reescreve o preço');
});

test('faixa excluída não é enviada: a tela diz o que ficou sem preço', async () => {
  const t = tela();
  const tabela = achar(t.render(), Tabela);
  (tabela.props.onChange as (g: Grade[]) => void)((tabela.props.grades as Grade[]).map((g) => ({ ...g, faixas: g.faixas.slice(0, 1) })));
  await t.salvar(t.render());
  assert.equal(t.envios.length, 0);
  assert.match(texto(t.render()), /falta o preço de 51 a 60 convidados/);
});

test('a tabela põe nobre e promocional lado a lado e muda só a célula editada', () => {
  const originais = precosFaixa.gradesParaTela(faixas.grades);
  let mudadas: Grade[] = [];
  const comp = carregarComponente('components/admin/PrecosPorFaixa.tsx', {
    './PreencherPrecos': { PreencherPrecos: Vazio }, '@/lib/comercial/modelo-preco': modeloPreco, '@/lib/comercial/precos-faixa-tela': precosFaixa, './precos-faixa.module.css': cssFalso, './workspace.module.css': cssFalso,
  });
  const arvore = comp.render('PrecosPorFaixa', { grades: originais, originais, maximo: 60, onChange: (g: Grade[]) => { mudadas = g; } });
  assert.equal(elementos(arvore).filter((e) => e.type === 'table').length, 1);
  const celula = elementos(arvore).find((e) => e.type === 'input' && e.props['aria-label'] === 'Horário promocional, 51 a 60 convidados')!;
  (celula.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '9.290,00' } });
  assert.deepEqual(mudadas.map((g) => g.faixas.map((f) => f.valor)), [['8.890,00', '9.590,00'], ['8.490,00', '9.290,00']]);
});

test('Felipe, 30/12: preencher automaticamente na tabela por horário muda só o horário escolhido e dá para desfazer', () => {
  type Props = { somar: string; vazios: number; aRecalcular: number; recalcular: string; dica: string | null; escolha: unknown; onSomar(t: string): void; onPreencher(): void; onRecalcular(): void; onDesfazer: (() => void) | null };
  const Quadro = () => null;
  const originais = precosFaixa.gradesParaTela(faixas.grades);
  let grades = originais.map((g) => ({ ...g, faixas: [...g.faixas, { min: '61', max: '70', valor: '' }] }));
  const comp = carregarComponente('components/admin/PrecosPorFaixa.tsx', {
    './PreencherPrecos': { PreencherPrecos: Quadro }, '@/lib/comercial/modelo-preco': modeloPreco, '@/lib/comercial/precos-faixa-tela': precosFaixa, './precos-faixa.module.css': cssFalso, './workspace.module.css': cssFalso,
  });
  const quadro = () => achar(comp.render('PrecosPorFaixa', { grades, originais, maximo: 70, onChange: (g: Grade[]) => { grades = g; } }), Quadro).props as unknown as Props;
  const valores = () => grades.map((g) => g.faixas.map((f) => f.valor));
  assert.deepEqual([quadro().somar, quadro().vazios, quadro().recalcular], ['700,00', 1, 'Recalcular este horário']);
  quadro().onPreencher();
  assert.deepEqual(valores(), [['8.890,00', '9.590,00', '10.290,00'], ['8.490,00', '9.190,00', '']]);
  (achar(quadro().escolha, 'select').props.onChange as (e: unknown) => void)({ target: { value: 'PADRAO' } });
  quadro().onSomar('500');
  quadro().onRecalcular();
  assert.deepEqual(valores(), [['8.890,00', '9.590,00', '10.290,00'], ['8.490,00', '8.990,00', '9.490,00']]);
  quadro().onDesfazer!();
  assert.deepEqual(valores()[1], ['8.490,00', '9.190,00', '']);
  assert.equal(quadro().onDesfazer, null);
  quadro().onSomar('9.999.999.999,00');
  assert.match(quadro().dica!, /alto demais/);
  assert.deepEqual([quadro().vazios, quadro().aRecalcular], [0, 0]);
  // Só o Recalcular passaria do limite: o aviso não contradiz o Preencher, que continua ligado.
  quadro().onSomar('5.000.000.000,00');
  assert.match(quadro().dica!, /^Recalcular/);
  assert.deepEqual([quadro().vazios, quadro().aRecalcular], [1, 0]);
});
