import test from 'node:test';
import assert from 'node:assert/strict';
import * as modeloPreco from '../../lib/comercial/modelo-preco.ts';
import { achar, carregarComponente, cssFalso, elementos, texto } from './teste-componente.ts';

/** Pedido de Felipe (23/10/2026): completar os preços por quantidade de forma simples, sem mexer no que foi digitado. */
type Ponto = { convidados: string; valor: string };
type Modulo = {
  acrescimoSugerido(p: Ponto[], intervalo: number): number | null;
  completarPrecos(p: Ponto[], acrescimo: number, intervalo: number): Ponto[];
  juntarFaltantes(p: Ponto[], minimo: number, maximo: number, intervalo: number): Ponto[] | null;
  intervaloDaLista(p: Ponto[]): number;
};
const Quadro = () => null;
const carregar = () => carregarComponente('components/admin/PrecosPorQuantidade.tsx', {
  '@/lib/comercial/modelo-preco': modeloPreco, './precos-quantidade.module.css': cssFalso, './workspace.module.css': cssFalso,
  './PreencherPrecos': { PreencherPrecos: Quadro },
});
const m = carregar().modulo as unknown as Modulo;
const tela = (valores: string[]) => [20, 30, 40, 50, 60, 70, 80, 90, 100].map((q, i) => ({ convidados: String(q), valor: valores[i] ?? '' }));

test('sugestão pelo ritmo dos preços digitados: 3.000 → 3.500 → 4.000 sugere R$ 500,00 a cada 10 convidados', () => {
  assert.equal(m.acrescimoSugerido(tela(['3000', '3500', '4000']), 10), 50000);
  assert.equal(m.acrescimoSugerido(tela(['3000', '3500', '4000']), 5), 25000, 'acompanha o intervalo da tela');
  assert.equal(m.acrescimoSugerido(tela(['3000']), 10), null, 'um preço só: sem ritmo');
  assert.equal(m.acrescimoSugerido(tela(['3000', '2800']), 10), null, 'preço caindo: sem sugestão');
  assert.equal(m.acrescimoSugerido(tela([]), 10), null);
});

test('completar preenche só os vazios, a partir do último preço, e o resultado passa na regra do servidor', () => {
  const antes = tela(['3000', '3500', '4000']);
  const depois = m.completarPrecos(antes, 50000, 10);
  assert.deepEqual(depois.map((p) => p.valor), ['3000', '3500', '4000', '4500,00', '5000,00', '5500,00', '6000,00', '6500,00', '7000,00']);
  assert.deepEqual(antes.map((p) => p.valor).slice(3), ['', '', '', '', '', ''], 'não altera a lista recebida');
  const pontos = depois.map((p) => ({ convidados: Number(p.convidados), valor: modeloPreco.normalizarValorInformado(p.valor) }));
  assert.doesNotThrow(() => modeloPreco.validarPontos(pontos, { minimo: 20, maximo: 100 }));
  // Preço digitado no meio continua o dele; os seguintes partem dele.
  const meio = m.completarPrecos(tela(['3000', '', '', '6000']), 50000, 10);
  assert.deepEqual(meio.map((p) => p.valor).slice(0, 6), ['3000', '3500,00', '4000,00', '6000', '6500,00', '7000,00']);
  // Sem ponto de partida acima, fica vazio; acréscimo negativo ou intervalo inválido não mudam nada.
  assert.deepEqual(m.completarPrecos(tela(['', '', '4000']), 50000, 10).map((p) => p.valor).slice(0, 4), ['', '', '4000', '4500,00']);
  assert.deepEqual(m.completarPrecos(antes, -100, 10), antes);
  assert.deepEqual(m.completarPrecos(antes, 50000, 0), antes);
  // Quantidades fora de ordem e espaçamento irregular: o valor é por convidado.
  const irregular = m.completarPrecos([{ convidados: '35', valor: '' }, { convidados: '20', valor: '3000' }, { convidados: '25', valor: '' }], 50000, 10);
  assert.deepEqual(irregular.map((p) => p.valor), ['3750,00', '3000', '3250,00']);
  assert.deepEqual(m.completarPrecos(tela(['3000,50']), 1000, 10).map((p) => p.valor).slice(0, 2), ['3000,50', '3010,50']);
});

test('parecer do Astra (23/10): texto inválido nunca é sobrescrito; o arredondamento não se acumula', () => {
  // P2: "abc" fica como está (o operador corrige); os vazios seguem do último preço válido.
  const invalido = m.completarPrecos(tela(['3000', 'abc', '']), 50000, 10);
  assert.deepEqual(invalido.map((p) => p.valor).slice(0, 4), ['3000', 'abc', '4000,00', '4500,00']);
  assert.deepEqual(m.completarPrecos(tela(['3000', '  ']), 50000, 10).map((p) => p.valor).slice(0, 2), ['3000', '3500,00'], 'só espaços = vazio');
  // P3: 20 = R$ 100,00, R$ 10,01 a cada 10 → 25 = 105,01 e 30 = 110,01 (âncora no digitado, sem acumular).
  const pontos = [{ convidados: '20', valor: '100' }, { convidados: '25', valor: '' }, { convidados: '30', valor: '' }, { convidados: '100', valor: '' }];
  assert.deepEqual(m.completarPrecos(pontos, 1001, 10).map((p) => p.valor), ['100', '105,01', '110,01', '180,08']);
  // Preço digitado no meio vira a nova âncora para os de baixo.
  assert.deepEqual(m.completarPrecos([...pontos.slice(0, 2), { convidados: '30', valor: '120' }, { convidados: '40', valor: '' }], 1001, 10).map((p) => p.valor),
    ['100', '105,01', '120', '130,01']);
});

type Quadro = { somar: string; vazios: number; criar: number; pendente: string | null; aRecalcular: number; dica: string | null; onSomar(t: string): void; onPreencher(): void; onRecalcular(): void; onDesfazer: (() => void) | null };

/** A tela com o estado do pai: o que o quadro preenche volta como `pontos`. */
function comPai(inicial: Ponto[]) {
  const precos = carregar();
  let pontos = inicial;
  const render = () => precos.render('PrecosPorQuantidade', { pontos, limites: { minimo: '20', maximo: '100' }, onLimites: () => {}, onChange: (p: Ponto[]) => { pontos = p; } });
  return { render, quadro: () => achar(render(), Quadro).props as unknown as Quadro, valores: () => pontos.map((p) => p.valor), pontos: () => pontos };
}

test('tela: o quadro fica acima da lista, mostra a sugestão e o selo diz quantos faltam', () => {
  const t = comPai(tela(['3000', '3500', '4000']));
  const arvore = t.render();
  assert.match(texto(arvore), /Faltam 6 preços/);
  assert.doesNotMatch(texto(arvore), /A primeira deve ser 20 e a última 100/, 'com preços vazios, o selo não acusa os limites');
  const ordem = elementos(arvore);
  assert.ok(ordem.findIndex((e) => e.type === Quadro) < ordem.findIndex((e) => e.props.role === 'table'), 'acima da lista');
  assert.deepEqual([t.quadro().somar, t.quadro().vazios, t.quadro().dica, t.quadro().onDesfazer], ['500,00', 6, null, null]);
  t.quadro().onPreencher();
  assert.deepEqual(t.valores().slice(3), ['4500,00', '5000,00', '5500,00', '6000,00', '6500,00', '7000,00']);
  assert.match(texto(t.render()), /Cobre 20 a 100 convidados/);
  assert.match(comPai(tela(['3000'])).quadro().dica!, /Informe quanto somar/, 'um preço só: pede o valor a somar');
});

test('Felipe, 30/12: com tudo preenchido o quadro continua; recalcular refaz a partir do primeiro e dá para desfazer', () => {
  const cheia = ['3000', '3500', '4000', '4000', '4000', '4000', '4000', '4000', '4000'];
  const t = comPai(tela(cheia));
  assert.equal(t.quadro().vazios, 0);
  t.quadro().onSomar('200');
  t.quadro().onRecalcular();
  assert.deepEqual(t.valores(), ['3000', '3200,00', '3400,00', '3600,00', '3800,00', '4000,00', '4200,00', '4400,00', '4600,00']);
  assert.deepEqual([t.quadro().aRecalcular, t.quadro().dica], [0, 'Os preços já seguem esta conta.']);
  t.quadro().onDesfazer!();
  assert.deepEqual(t.valores(), cheia);
  assert.equal(t.quadro().onDesfazer, null, 'desfeito, o botão sai');
  // Mudou um preço depois de preencher: desfazer apagaria a mudança, então sai.
  t.quadro().onRecalcular();
  (achar(t.render(), 'button', 'Excluir a quantidade 100').props.onClick as () => void)();
  assert.equal(t.quadro().onDesfazer, null);
  // Sem o primeiro preço não há de onde partir.
  const semPrimeiro = comPai(tela(['', '3500', '4000', '4500', '5000', '5500', '6000', '6500', '7000']));
  assert.deepEqual([semPrimeiro.quadro().aRecalcular, semPrimeiro.quadro().vazios], [0, 0]);
  assert.match(semPrimeiro.quadro().dica!, /Digite o preço de 20 convidados/);
  const ilegivel = comPai(tela(['abc', '3500', '4000', '4500', '5000', '5500', '6000', '6500', '7000']));
  assert.match(ilegivel.quadro().dica!, /Digite o preço de 20 convidados/, 'primeiro preço ilegível não é conta certa');
});

const lista = (...linhas: [string, string][]) => linhas.map(([convidados, valor]) => ({ convidados, valor }));

test('Felipe, 30/12: preencher e recalcular criam as quantidades que faltam, conforme mínimo, máximo e intervalo', () => {
  // Só três linhas criadas à mão, de 20 a 100: as outras seis nascem já com preço.
  const t = comPai(lista(['20', '3000'], ['30', '3500'], ['40', '4000']));
  assert.deepEqual([t.quadro().criar, t.quadro().vazios], [6, 6]);
  assert.match(t.quadro().dica!, /Para ir de 20 a 100, de 10 em 10, entram mais 6 quantidades/);
  t.quadro().onPreencher();
  assert.deepEqual(t.pontos(), lista(['20', '3000'], ['30', '3500'], ['40', '4000'], ['50', '4500,00'], ['60', '5000,00'], ['70', '5500,00'], ['80', '6000,00'], ['90', '6500,00'], ['100', '7000,00']));
  assert.match(texto(t.render()), /Cobre 20 a 100 convidados/);
  assert.equal(t.quadro().criar, 0);
  t.quadro().onDesfazer!();
  assert.equal(t.pontos().length, 3, 'desfazer tira as criadas');
  t.quadro().onSomar('200');
  t.quadro().onRecalcular();
  assert.deepEqual(t.valores(), ['3000', '3200,00', '3400,00', '3600,00', '3800,00', '4000,00', '4200,00', '4400,00', '4600,00']);
  // Um preço só já basta.
  const um = comPai(lista(['20', '3000']));
  um.quadro().onSomar('500');
  um.quadro().onPreencher();
  assert.equal(um.valores().join(), '3000,3500,00,4000,00,4500,00,5000,00,5500,00,6000,00,6500,00,7000,00');
  // Falta a primeira: ela é criada vazia e o quadro pede o preço dela.
  const semMinimo = comPai(lista(['30', '3500'], ['40', '4000']));
  semMinimo.quadro().onPreencher();
  assert.deepEqual(semMinimo.pontos()[0], { convidados: '20', valor: '' });
  assert.match(semMinimo.quadro().pendente!, /Digite o preço de 20 convidados/);
});

test('criar as que faltam nunca tira nem muda linha digitada, respeita o limite e o intervalo do pacote salvo', () => {
  const digitada = lista(['20', '3000'], ['55', '4800'], ['', '']);
  assert.deepEqual(m.juntarFaltantes(digitada, 20, 60, 20)!.map((p) => p.convidados), ['20', '40', '55', '60', '']);
  assert.equal(m.juntarFaltantes(digitada, 20, 10000, 1), null, 'passaria de 40 linhas');
  assert.equal(m.juntarFaltantes(lista(['20', '1'], ['59', '2']), 20, 59, 1)!.length, 40, 'o limite exato cabe');
  assert.equal(m.juntarFaltantes(lista(['20', '1'], ['', ''], ['59', '2']), 20, 59, 1)!.length, 41, 'linha em branco não conta no limite: o servidor a ignora');
  const completa = tela(['3000']);
  assert.equal(m.juntarFaltantes(completa, 20, 100, 10), completa, 'nada falta: a mesma lista');
  const q = (...n: number[]) => n.map((c) => ({ convidados: String(c), valor: '1' }));
  assert.equal(m.intervaloDaLista(q(20, 40, 60, 80, 90)), 20, 'a última diferença pode ser menor');
  assert.deepEqual([q(), q(50, 100), q(20, 30, 50, 100)].map(m.intervaloDaLista), [10, 10, 10]);
  // Pacote salvo de 20 em 20: abrir a tela não pede para criar as de 10 em 10.
  assert.equal(comPai(q(20, 40, 60, 80, 100)).quadro().criar, 0);
});

test('quadro: botões dizem quantos preços mudam, travam sem o que fazer e o Desfazer só aparece depois', () => {
  const quadro = carregarComponente('components/admin/PreencherPrecos.tsx', { './precos-quantidade.module.css': cssFalso });
  const props = { somar: '500,00', onSomar: () => {}, cada: 'a cada faixa', vazios: 1, aRecalcular: 0, recalcular: 'Recalcular todos', dica: null, onPreencher: () => {}, onRecalcular: () => {}, onDesfazer: null };
  const um = quadro.render('PreencherPrecos', props);
  assert.match(texto(um), /Preencher preços automaticamente/);
  assert.equal(achar(um, 'button', /Preencher 1 preço vazio$/).props.disabled, false);
  assert.equal(achar(um, 'button', /Recalcular todos/).props.disabled, true);
  assert.doesNotMatch(texto(um), /Desfazer/);
  let impediu = false;
  (achar(um, 'input', 'Valor a somar').props.onKeyDown as (e: unknown) => void)({ key: 'Enter', preventDefault: () => { impediu = true; } });
  assert.ok(impediu, 'Enter não salva o pacote');
  assert.match(texto(quadro.render('PreencherPrecos', { ...props, onDesfazer: () => {} })), /Desfazer.*salve o pacote para valer/);
});

test('quadro: o botão diz quantas quantidades cria', () => {
  const quadro = carregarComponente('components/admin/PreencherPrecos.tsx', { './precos-quantidade.module.css': cssFalso });
  const props = { somar: '500,00', onSomar: () => {}, cada: '', vazios: 6, criar: 6, aRecalcular: 0, recalcular: 'Recalcular todos', dica: null, onPreencher: () => {}, onRecalcular: () => {}, onDesfazer: null };
  assert.equal(achar(quadro.render('PreencherPrecos', props), 'button', /Criar 6 quantidades e preencher/).props.disabled, false);
  assert.equal(achar(quadro.render('PreencherPrecos', { ...props, vazios: 0, criar: 1 }), 'button', /Criar 1 quantidade$/).props.disabled, false);
  assert.match(texto(quadro.render('PreencherPrecos', { ...props, pendente: 'Digite o preço de 20', onDesfazer: () => {} })), /Digite o preço de 20/);
});

test('Felipe, 29/12: mínimo e máximo são digitados ao lado de Criar quantidades, e o botão diz o que falta', () => {
  const precos = carregar();
  const mudou: unknown[] = [];
  const render = (minimo: string, maximo: string, onChange: (p: Ponto[]) => void = () => {}) => precos.render('PrecosPorQuantidade', {
    pontos: [], limites: { minimo, maximo }, onLimites: (l: unknown) => mudou.push(l), onChange });
  const vazia = render('', '');
  assert.match(texto(vazia), /Informe o mínimo e o máximo/);
  assert.equal(achar(vazia, 'button', /Criar quantidades/).props.disabled, true);
  (achar(vazia, 'input', 'Mínimo de convidados do pacote').props.onChange as (e: unknown) => void)({ target: { value: '20' } });
  (achar(vazia, 'input', 'Máximo de convidados do pacote').props.onChange as (e: unknown) => void)({ target: { value: '40' } });
  assert.deepEqual(mudou, [{ minimo: '20' }, { maximo: '40' }]);
  assert.match(texto(render('40', '20')), /máximo precisa ser igual ou maior/);
  assert.match(texto(render('0', '50')), /inteiros a partir de 1/);
  assert.match(texto(render('20,5', '50')), /inteiros a partir de 1/);
  let criados: Ponto[] = [];
  const pronta = render('20', '40', (p) => { criados = p; });
  assert.equal(achar(pronta, 'button', /Criar quantidades/).props.disabled, false);
  (achar(pronta, 'button', /Criar quantidades/).props.onClick as () => void)();
  assert.deepEqual(criados.map((p) => p.convidados), ['20', '30', '40']);
});
