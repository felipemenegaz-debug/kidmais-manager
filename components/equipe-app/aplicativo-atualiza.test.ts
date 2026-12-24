import test from 'node:test';
import assert from 'node:assert/strict';
import { achar, carregarComponente, cssFalso, elementos, moduloReal, texto, type Elemento } from '../admin/teste-componente.ts';

// M02-F5b, melhorias de 23/12/2026: convite novo aparece com o aplicativo aberto, e o botão "Atualizar". Componente real, sem DOM.
const convite = (id: string) => ({ id, buffet: 'Buffet Teste', funcao: 'Monitor', inicio: '2029-01-02T15:00', fim: '2029-01-02T19:00', prazo: '2029-01-01T12:00', valorCentavos: 18000 });
const dados = (convites: unknown[]) => ({ status: 200, corpo: { ok: true, data: { hoje: '2028-12-01', primeiroNome: 'Marina', convites, agenda: [], comHistorico: true } } });
type Resposta = { status: number; corpo: unknown } | Error;

async function montar(t: { mock: { timers: { enable(o: object): void; tick(ms: number): void; reset(): void } }; after(f: () => void): void }) {
  const g = globalThis as Record<string, unknown>, antes = { document: g.document, window: g.window, fetch: g.fetch };
  const e = { visivel: 'visible', leituras: 0, proxima: dados([]) as Resposta | Promise<Resposta>, segredo: null as string | null, conferencias: 0 };
  const ouvintes = new Set<() => void>();
  g.document = { get visibilityState() { return e.visivel; }, addEventListener: (_t: string, f: () => void) => ouvintes.add(f), removeEventListener: (_t: string, f: () => void) => ouvintes.delete(f) };
  g.window = { addEventListener() {}, removeEventListener() {}, scrollTo() {}, history: { state: null, back() {}, pushState() {} } };
  g.fetch = async () => { e.leituras += 1; const r = await e.proxima; if (r instanceof Error) throw r; return { status: r.status, ok: r.status === 200, json: async () => r.corpo }; };
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const Convites = () => null, Agenda = () => null, Perfil = () => null, Detalhe = () => null, SemAcesso = () => null;
  const pecas = moduloReal('components/equipe-app/pecas.tsx', { './AppEquipe.module.css': cssFalso });
  const c = carregarComponente('components/equipe-app/AppEquipe.tsx', {
    '@/components/acesso/token': { postarPublico: () => { e.conferencias += 1; return new Promise(() => {}); } }, '@/lib/equipe-app/textos': { MSG_LIGAR_PARCIAL: '' }, './AppEquipe.module.css': cssFalso,
    './Entrada': { Cadastro: Convites, ConfirmarEntrada: Convites, ENTRADA: '', Pronto: Convites, SemAcesso }, './Pedido': { PedirCadastro: Convites },
    './navegador': { trocarCodigo() {}, trocarSegredo() {}, useCodigo: () => null, useSegredo: () => e.segredo }, './Historico': { Historico: Convites }, './pecas': pecas,
    './Telas': { Agenda, Convites, Detalhe, Perfil } });
  t.after(() => { c.desmontar(); t.mock.timers.reset(); Object.assign(g, antes); });
  const assentar = async () => { for (let k = 0; k < 4; k += 1) await new Promise(r => setImmediate(r)); };
  const pintar = async () => { let a: unknown; for (let k = 0; k < 3; k += 1) { a = c.render('default', { hoje: '2028-12-01', versoes: {} }); c.efeitos(); await assentar(); } return a; };
  await pintar(); t.mock.timers.tick(0); await assentar();
  const passar = async (ms: number) => { t.mock.timers.tick(ms); await assentar(); return pintar(); };
  const idsDe = (a: unknown) => { const x = elementos(a).find(n => n.type === Convites); return x && (x.props.d as { convites: { id: string }[] }).convites.map(y => y.id); };
  const botao = (a: unknown) => { const acao = elementos(a).find(n => n.type === Convites)!.props.acao as Elemento; return (acao.type as (p: object) => unknown)(acao.props); };
  return { e, c, pintar, passar, assentar, idsDe, botao, ouvintes, SemAcesso };
}

test('convite novo aparece em um minuto com o aplicativo aberto, e o menu mostra quantos esperam', async (t) => {
  const m = await montar(t as never);
  assert.deepEqual(m.idsDe(await m.pintar()), []); assert.equal(m.e.leituras, 1);
  m.e.proxima = dados([convite('c1')]);
  assert.deepEqual(m.idsDe(await m.passar(59_000)), [], 'antes do minuto, nada muda'); assert.equal(m.e.leituras, 1);
  const a = await m.passar(1_000);
  assert.deepEqual(m.idsDe(a), ['c1']); assert.equal(m.e.leituras, 2);
  assert.match(texto(elementos(a).find(n => n.type === 'nav')), /Convites1, 1 para responder/);
  assert.equal(texto(elementos(a).find(n => n.type === 'p' && n.props.role === 'status')), '1 convite para responder.');
});

test('fora da tela não consulta; ao voltar, relê na hora', async (t) => {
  const m = await montar(t as never); await m.pintar();
  m.e.visivel = 'hidden'; await m.passar(300_000); assert.equal(m.e.leituras, 1);
  m.e.visivel = 'visible'; m.e.proxima = dados([convite('c2')]); for (const f of m.ouvintes) f(); await m.assentar();
  assert.deepEqual(m.idsDe(await m.pintar()), ['c2']); assert.equal(m.e.leituras, 2);
});

test('Atualizar relê na hora, não repete enquanto lê e mostra a hora só quando deu certo', async (t) => {
  const m = await montar(t as never); let a = await m.pintar();
  const tocar = (x: unknown) => (achar(m.botao(x), 'button').props.onClick as () => void)();
  let soltar!: (r: Resposta) => void; m.e.proxima = new Promise(r => { soltar = r; });
  tocar(a); a = await m.pintar();
  assert.equal(texto(achar(m.botao(a), 'button')), 'Atualizando…'); tocar(a); assert.equal(m.e.leituras, 2, 'o segundo toque não repete');
  t.mock.timers.tick(60_000); await m.assentar(); assert.equal(m.e.leituras, 2, 'o relógio não descarta a leitura pedida');
  soltar(dados([convite('c3')])); await m.assentar(); a = await m.pintar();
  assert.deepEqual(m.idsDe(a), ['c3']); assert.match(texto(m.botao(a)), /^Atualizado às \d{2}h\d{2}Atualizar$/);
  m.e.proxima = new Error('sem rede'); tocar(a); await m.assentar(); a = await m.pintar();
  assert.deepEqual(m.idsDe(a), ['c3'], 'sem rede, fica o que estava'); assert.equal(texto(m.botao(a)), 'Atualizar');
  assert.ok(elementos(a).some(n => n.props.role === 'status' && /Não deu para atualizar agora/.test(texto(n))));
});

test('acesso encerrado durante a espera tira da tela; com link na mão, a releitura não atropela a conferência', async (t) => {
  const m = await montar(t as never); await m.pintar();
  m.e.segredo = 'x'.repeat(43); const comLink = await m.pintar(); await m.passar(0); assert.equal(m.e.conferencias, 1);
  (achar(m.botao(comLink), 'button').props.onClick as () => void)(); await m.assentar(); assert.equal(m.e.leituras, 1, 'nem o botão descarta a conferência do link');
  await m.passar(180_000); assert.equal(m.e.leituras, 1, 'nenhuma releitura com o link aberto');
  m.e.segredo = null; await m.pintar(); m.e.proxima = { status: 401, corpo: { ok: false, erro: 'Seu acesso terminou.' } };
  const a = await m.passar(60_000);
  assert.ok(elementos(a).some(n => n.type === m.SemAcesso)); const n = m.e.leituras;
  await m.passar(300_000); assert.equal(m.e.leituras, n, 'fora da conta, para de consultar');
});
