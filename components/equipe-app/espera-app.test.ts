import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarComponente, cssFalso, elementos, moduloReal, texto, type Elemento } from '../admin/teste-componente.ts';

// B2b-2 (26/12/2026): convites na lista de espera na aba Convites e no detalhe. Telas reais, sem DOM.
const c = (id: string, prazo = '2029-01-01T12:00') => ({ id, buffet: 'Buffet Teste', funcao: 'Monitor', tarefas: '', inicio: '2029-01-02T15:00', fim: '2029-01-02T19:00', prazo,
  valorCentavos: 18000, compensacaoCentavos: null, local: { estabelecimento: null, salao: null } });

function telas() {
  const pecas = moduloReal('components/equipe-app/pecas.tsx', { './AppEquipe.module.css': cssFalso }), nada = () => null;
  return carregarComponente('components/equipe-app/Telas.tsx', {
    '@/components/acesso/token': { postarPublico: nada }, '@/lib/equipe/convites-mensagem': { textoValor: (v: number | null) => v === null ? 'A combinar' : 'R$ ' + v / 100, textoCompensacao: String, diaEHora: String },
    '@/lib/equipe-app/codigo': { telefoneBr: (t: string) => t }, '@/lib/equipe-app/textos': { hora: (p: string) => p.slice(11, 16), quando: (a: string, b: string) => a + ' a ' + b, lugar: () => '' },
    '@/lib/equipe-app/endereco-texto': { ENDERECO_VAZIO: {}, textoEndereco: nada }, './AppEquipe.module.css': cssFalso, './Entrada': { ColarLink: nada }, './CamposEndereco': { CamposEndereco: nada },
    './ExcluirConta': { ExcluirConta: nada }, './pecas': pecas });
}
const sub = (a: unknown) => elementos(a).find(n => typeof n.props.sub === 'string')!.props.sub;
const d = (convites: unknown[], espera: unknown[]) => ({ hoje: '2028-12-01', primeiroNome: 'Marina', convites, espera, agenda: [] });

test('aba Convites: a lista de espera aparece depois dos convites para responder, com até quando vale e Ver detalhes', () => {
  const t = telas(), abertos: unknown[] = [];
  const a = t.render('Convites', { d: d([c('c1')], [c('w1', '2029-01-03T18:30'), c('w2')]), abrir: (x: unknown) => abertos.push(x), acao: null });
  const cards = elementos(a).filter(n => n.type === 'section').map(n => texto(n));
  assert.equal(cards.length, 3); assert.match(cards[0], /^Convite novoResponda até 01\/01, 12:00/);
  assert.match(cards[1], /^Na lista de esperaAté 03\/01, 18:30MonitorBuffet Teste/); assert.match(cards[1], /Se abrir uma vaga, o buffet manda um convite novo\./);
  assert.equal(sub(a), 'Você tem 1 convite para responder.', 'a espera não conta como convite para responder');
  const ver = elementos(a).filter(n => n.type === 'button' && texto(n) === 'Ver detalhes') as Elemento[];
  assert.equal(ver.length, 2); assert.equal(ver[0].props['aria-label'], 'Ver detalhes da lista de espera: Monitor, Buffet Teste, 2029-01-02T15:00 a 2029-01-02T19:00', 'cada botão diz o que abre');
  (ver[0].props.onClick as () => void)(); assert.equal((abertos[0] as { id: string }).id, 'w1');
});

test('B2b-3: convite de chamada com as vagas preenchidas fica entre os para responder e avisa que aceitar leva à lista de espera', () => {
  const t = telas();
  const a = t.render('Convites', { d: d([{ ...c('c1'), cheia: true }, c('c2')], []), abrir() {}, acao: null });
  const cards = elementos(a).filter(n => n.type === 'section').map(n => texto(n));
  assert.equal(cards.length, 2); assert.match(cards[0], /^Convite novoResponda até/);
  assert.match(cards[0], /As vagas já foram preenchidas\. Se aceitar, você entra na lista de espera\./);
  assert.doesNotMatch(cards[1], /preenchidas/, 'só o convite cheio avisa');
  assert.equal(sub(a), 'Você tem 2 convites para responder.', 'o convite cheio conta como para responder');
});

test('só na espera: sem o "Tudo em dia"; sem nada: o "Tudo em dia" volta', () => {
  const t = telas();
  const a = t.render('Convites', { d: d([], [c('w1')]), abrir() {}, acao: null }), so = texto(a);
  assert.doesNotMatch(so, /Tudo em dia/); assert.equal(sub(a), 'Nenhum convite esperando resposta.'); assert.match(so, /Na lista de espera/);
  assert.match(texto(t.render('Convites', { d: d([], []), abrir() {}, acao: null })), /Tudo em dia/);
});

test('detalhe: na espera, em cima vai até quando a fila vale; respondido, nada', () => {
  const t = telas(), voltar = () => {};
  assert.match(texto(t.render('Detalhe', { f: c('w1'), voltar, naEspera: true })), /Na lista de espera até 01\/01, 12:00/);
  assert.match(texto(t.render('Detalhe', { f: c('c1'), voltar })), /Responda até 01\/01, 12:00/);
  const r = texto(t.render('Detalhe', { f: c('w1'), voltar, naEspera: true, respondido: true }));
  assert.doesNotMatch(r, /lista de espera até|Responda até/);
});

test('dois cartões de espera da mesma função e buffet: o "Ver detalhes" de cada um diz a data da festa', () => {
  const outra = { ...c('w2'), inicio: '2029-02-09T15:00', fim: '2029-02-09T19:00' };
  const a = telas().render('Convites', { d: d([], [c('w1'), outra]), abrir: () => {}, acao: null });
  const rotulos = (elementos(a).filter(n => n.type === 'button' && texto(n) === 'Ver detalhes') as Elemento[]).map(b => b.props['aria-label']);
  assert.equal(rotulos.length, 2); assert.notEqual(rotulos[0], rotulos[1]); assert.match(String(rotulos[1]), /2029-02-09T15:00/);
});
