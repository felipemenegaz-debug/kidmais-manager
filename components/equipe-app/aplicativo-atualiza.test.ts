import test from 'node:test';
import assert from 'node:assert/strict';
import { achar, carregarComponente, cssFalso, elementos, moduloReal, texto, type Elemento } from '../admin/teste-componente.ts';

// M02-F5b, melhorias de 23/12/2026: convite novo aparece com o aplicativo aberto, e o botão "Atualizar". Componente real, sem DOM.
const convite = (id: string) => ({ id, buffet: 'Buffet Teste', funcao: 'Monitor', inicio: '2029-01-02T15:00', fim: '2029-01-02T19:00', prazo: '2029-01-01T12:00', valorCentavos: 18000 });
const dados = (convites: unknown[], espera: unknown[] = []) => ({ status: 200, corpo: { ok: true, data: { hoje: '2028-12-01', primeiroNome: 'Marina', convites, espera, agenda: [], comHistorico: true } } });
type Resposta = { status: number; corpo: unknown } | Error;

async function montar(t: { mock: { timers: { enable(o: object): void; tick(ms: number): void; reset(): void } }; after(f: () => void): void }, primeira: Resposta = dados([]), codigo: string | null = null) {
  const g = globalThis as Record<string, unknown>, antes = { document: g.document, window: g.window, fetch: g.fetch };
  const e = { visivel: 'visible', leituras: 0, proxima: primeira as Resposta | Promise<Resposta>, segredo: null as string | null, conferencias: 0, preparos: 0, codigo };
  const ouvintes = new Set<() => void>(), daJanela = new Map<string, Set<() => void>>();
  const janela = (n: string) => { if (!daJanela.has(n)) daJanela.set(n, new Set()); return daJanela.get(n)!; };
  g.document = { get visibilityState() { return e.visivel; }, addEventListener: (_t: string, f: () => void) => ouvintes.add(f), removeEventListener: (_t: string, f: () => void) => ouvintes.delete(f) };
  g.window = { addEventListener: (n: string, f: () => void) => janela(n).add(f), removeEventListener: (n: string, f: () => void) => janela(n).delete(f), scrollTo() {}, history: { state: null, back() {}, pushState() {} } };
  g.fetch = async (_u: string, o: { signal: AbortSignal }) => { e.leituras += 1; const r = await Promise.race([e.proxima, new Promise<Error>(f => o.signal.addEventListener('abort', () => f(new Error('corte'))))]); if (r instanceof Error) throw r; return { status: r.status, ok: r.status === 200, json: async () => r.corpo }; };
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const Convites = () => null, Historico = () => null, Agenda = () => null, Perfil = () => null, Detalhe = () => null, SemAcesso = () => null, ContaExcluida = () => null, ResponderConvite = () => null;
  const pecas = moduloReal('components/equipe-app/pecas.tsx', { './AppEquipe.module.css': cssFalso });
  const c = carregarComponente('components/equipe-app/AppEquipe.tsx', {
    '@/components/acesso/token': { postarPublico: () => { e.conferencias += 1; return new Promise(() => {}); } }, '@/lib/equipe-app/textos': { MSG_LIGAR_PARCIAL: '' }, './AppEquipe.module.css': cssFalso,
    './Entrada': { Cadastro: Convites, ConfirmarEntrada: Convites, ENTRADA: '', Pronto: Convites, SemAcesso }, './Pedido': { PedirCadastro: Convites },
    './navegador': { prepararSemInternet: () => { e.preparos += 1; }, trocarCodigo() {}, trocarSegredo() {}, useCodigo: () => e.codigo, useSegredo: () => e.segredo }, './Historico': { Historico }, './ExcluirConta': { ContaExcluida }, './pecas': pecas,
    './Telas': { Agenda, Convites, Detalhe, Perfil }, './ResponderConvite': { ResponderConvite } });
  t.after(() => { c.desmontar(); t.mock.timers.reset(); Object.assign(g, antes); });
  const assentar = async () => { for (let k = 0; k < 4; k += 1) await new Promise(r => setImmediate(r)); };
  const pintar = async () => { let a: unknown; for (let k = 0; k < 3; k += 1) { a = c.render('default', { hoje: '2028-12-01', versoes: {} }); c.efeitos(); await assentar(); } return a; };
  await pintar(); t.mock.timers.tick(0); await assentar();
  const passar = async (ms: number) => { t.mock.timers.tick(ms); await assentar(); return pintar(); };
  const idsDe = (a: unknown) => { const x = elementos(a).find(n => n.type === Convites); return x && (x.props.d as { convites: { id: string }[] }).convites.map(y => y.id); };
  const botao = (a: unknown) => { const acao = elementos(a).find(n => n.type === Convites)!.props.acao as Elemento; return (acao.type as (p: object) => unknown)(acao.props); };
  const conexao = async (n: 'online' | 'offline') => { for (const f of [...janela(n)]) f(); t.mock.timers.tick(0); await assentar(); return pintar(); };
  const semLeitura = (a: unknown) => texto(elementos(a).find(n => n.type === 'p' && n.props.className === 'semLeitura'));
  return { e, c, pintar, passar, assentar, idsDe, botao, ouvintes, SemAcesso, Historico, Perfil, ContaExcluida, conexao, semLeitura, Convites, Detalhe, ResponderConvite };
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
  const m = await montar(t as never); await m.pintar(); let a = await m.passar(59_000);
  const tocar = (x: unknown) => (achar(m.botao(x), 'button').props.onClick as () => void)();
  let soltar!: (r: Resposta) => void; m.e.proxima = new Promise(r => { soltar = r; });
  tocar(a); a = await m.pintar();
  assert.equal(texto(achar(m.botao(a), 'button')), 'Atualizando…'); tocar(a); assert.equal(m.e.leituras, 2, 'o segundo toque não repete');
  t.mock.timers.tick(1_000); await m.assentar(); assert.equal(m.e.leituras, 2, 'o relógio não descarta a leitura pedida');
  soltar(dados([convite('c3')])); await m.assentar(); a = await m.pintar();
  assert.deepEqual(m.idsDe(a), ['c3']); assert.match(texto(m.botao(a)), /^Atualizado às \d{2}h\d{2}Atualizar$/);
  m.e.proxima = new Error('sem rede'); tocar(a); await m.assentar(); a = await m.pintar();
  assert.deepEqual(m.idsDe(a), ['c3'], 'sem rede, fica o que estava'); assert.equal(texto(m.botao(a)), 'Atualizar');
  assert.match(m.semLeitura(a), /^Sem conexão\. Estes dados são das \d{2}h\d{2}\.$/);
  m.e.proxima = { status: 500, corpo: null }; tocar(a); await m.assentar();
  assert.match(m.semLeitura(await m.pintar()), /^Não deu para atualizar\. Estes dados são das \d{2}h\d{2}\.$/, 'falha do servidor não é chamada de falta de conexão');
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

test('caiu a conexão: avisa junto do menu, mantém os dados e relê sozinho quando ela volta', async (t) => {
  const m = await montar(t as never); await m.pintar();
  m.e.proxima = dados([convite('c4')]); await m.passar(60_000);
  let a = await m.conexao('offline');
  assert.deepEqual(m.idsDe(a), ['c4']); assert.match(m.semLeitura(a), /^Sem conexão\. Estes dados são das /); assert.equal(m.e.leituras, 2, 'sem conexão, avisar não consulta');
  const rodape = elementos(a).find(n => n.props.className === 'rodape')!;
  assert.ok(elementos(rodape).some(n => n.props.className === 'semLeitura') && elementos(rodape).some(n => n.type === 'nav'), 'o aviso fica no rodapé, e não empurra a tela');
  m.e.proxima = dados([convite('c5')]); a = await m.conexao('online');
  assert.deepEqual(m.idsDe(a), ['c5']); assert.equal(m.semLeitura(a), ''); assert.equal(m.e.leituras, 3);
});

test('não abriu por falta de conexão: tenta sozinho quando ela volta', async (t) => {
  const m = await montar(t as never, new Error('sem rede'));
  assert.match(texto(await m.pintar()), /Sem conexão\. Confira sua internet/);
  m.e.proxima = dados([convite('c6')]); await m.conexao('online');
  assert.deepEqual(m.idsDe(await m.passar(0)), ['c6']); assert.equal(m.e.leituras, 2);
});

test('leitura que passa de 15 s é demora do servidor, e não falta de conexão', async (t) => {
  const m = await montar(t as never); await m.pintar();
  m.e.proxima = new Promise(() => {}); await m.passar(60_000); assert.equal(m.e.leituras, 2);
  assert.match(m.semLeitura(await m.passar(15_000)), /^Não deu para atualizar\. Estes dados são das /);
});

test('leitura que termina bem depois da queda não apaga o aviso', async (t) => {
  const m = await montar(t as never); await m.pintar();
  let soltar!: (r: Resposta) => void; m.e.proxima = new Promise(r => { soltar = r; }); await m.passar(60_000);
  await m.conexao('offline'); const antes = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true }); t.after(() => Object.defineProperty(globalThis, 'navigator', antes));
  soltar(dados([convite('c7')])); await m.assentar(); const a = await m.pintar();
  assert.deepEqual(m.idsDe(a), ['c7']); assert.match(m.semLeitura(a), /^Sem conexão\./);
});

test('com o pedido de cadastro na frente, a volta da conexão não mexe na tela', async (t) => {
  const m = await montar(t as never, new Error('sem rede'), 'ABCDEF');
  await m.pintar(); await m.conexao('online'); assert.equal(m.e.leituras, 1);
  m.e.codigo = null; await m.pintar(); m.e.proxima = dados([]); await m.conexao('online'); assert.equal(m.e.leituras, 2, 'sem o pedido, tenta');
});

test('no Histórico, o aviso não dá a hora de outra leitura, e a volta da conexão relê os registros', async (t) => {
  const m = await montar(t as never), hist = (a: unknown) => elementos(a).find(n => n.type === m.Historico)!; let a = await m.pintar();
  (elementos(elementos(a).find(n => n.type === 'nav')).find(n => n.type === 'button' && /Histórico/.test(texto(n)))!.props.onClick as () => void)(); a = await m.pintar();
  const antes = hist(a).props.voltas as number; assert.equal((hist(await m.passar(60_000))).props.voltas, antes, 'releitura comum não recarrega o histórico');
  a = await m.conexao('offline'); assert.equal(m.semLeitura(a), 'Sem conexão. O que aparece aqui pode ter mudado.');
  assert.equal(hist(await m.conexao('online')).props.voltas, antes + 1);
});

test('conta excluída no Perfil: mostra a despedida e para de consultar', async (t) => {
  const m = await montar(t as never); let a = await m.pintar();
  (elementos(elementos(a).find(n => n.type === 'nav')).find(n => n.type === 'button' && /Perfil/.test(texto(n)))!.props.onClick as () => void)(); a = await m.pintar();
  (elementos(a).find(n => n.type === m.Perfil)!.props.aoExcluir as () => void)(); a = await m.pintar();
  assert.ok(elementos(a).some(n => n.type === m.ContaExcluida)); assert.ok(!elementos(a).some(n => n.type === 'nav'));
  const n = m.e.leituras; await m.passar(300_000); assert.equal(m.e.leituras, n);
});

test('queda no meio da resposta conta como falta de conexão', async (t) => {
  const m = await montar(t as never); await m.pintar(); const antes = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true }); t.after(() => Object.defineProperty(globalThis, 'navigator', antes));
  m.e.proxima = { status: 200, corpo: null }; assert.match(m.semLeitura(await m.passar(60_000)), /^Sem conexão\./);
});

test('não abriu e o navegador não avisa a volta: tenta sozinho, cada vez mais espaçado, só na tela', async (t) => {
  const m = await montar(t as never, new Error('sem rede')); await m.pintar(); let n = 1;
  for (const s of [5, 10, 20, 40, 60, 60]) { await m.passar(s * 1000 - 1); assert.equal(m.e.leituras, n, 'antes de ' + s); await m.passar(1); n += 1; assert.equal(m.e.leituras, n, 'em ' + s); }
  m.e.visivel = 'hidden'; await m.passar(300_000); assert.equal(m.e.leituras, n);
  m.e.visivel = 'visible'; m.e.proxima = dados([convite('c8')]); assert.deepEqual(m.idsDe(await m.passar(60_000)), ['c8']);
});

test('não abriu, com internet lenta: espera a tentativa em andamento e aceita a resposta que demora', async (t) => {
  const m = await montar(t as never, new Error('sem rede')); await m.pintar();
  let soltar!: (r: Resposta) => void; m.e.proxima = new Promise(r => { soltar = r; });
  await m.passar(5_000); assert.equal(m.e.leituras, 2); await m.passar(9_000); await m.conexao('online'); assert.equal(m.e.leituras, 2, 'nenhuma leitura por cima da que está em andamento');
  soltar(dados([convite('c9')])); await m.assentar(); assert.deepEqual(m.idsDe(await m.pintar()), ['c9']);
});

test('abertura cortada no meio da resposta também tenta sozinha', async (t) => {
  const m = await montar(t as never, { status: 200, corpo: null }); await m.pintar(); m.e.proxima = dados([convite('c10')]); assert.deepEqual(m.idsDe(await m.passar(5_000)), ['c10']);
});

test('a tela sem conexão fica pronta já na primeira visita, antes de entrar na conta', async (t) => {
  const m = await montar(t as never, { status: 401, corpo: { ok: false } }); await m.pintar(); assert.equal(m.e.preparos, 1);
});

test('erro respondido pelo servidor ao abrir não fica repetindo sozinho', async (t) => {
  const m = await montar(t as never, { status: 500, corpo: null }); await m.pintar(); await m.passar(300_000); assert.equal(m.e.leituras, 1);
});

test('registro da tela sem conexão: uma vez só; se falhou, a leitura seguinte tenta de novo', async (t) => {
  const antes = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!, pedidos: unknown[][] = []; let falhar = true; const g = globalThis as Record<string, unknown>, janela = g.window;
  g.window = { addEventListener() {} }; Object.defineProperty(globalThis, 'navigator', { value: { serviceWorker: { register: async (...a: unknown[]) => { pedidos.push(a); if (falhar) throw new Error('queda'); } } }, configurable: true });
  t.after(() => { Object.defineProperty(globalThis, 'navigator', antes); g.window = janela; });
  const n = carregarComponente('components/equipe-app/navegador.ts', { '@/lib/equipe-app/codigo': { aoChegar() {} } }).modulo as { prepararSemInternet: () => void }, assentar = () => new Promise(r => setImmediate(r));
  n.prepararSemInternet(); n.prepararSemInternet(); await assentar(); assert.equal(pedidos.length, 1);
  falhar = false; n.prepararSemInternet(); await assentar(); n.prepararSemInternet(); await assentar(); assert.equal(pedidos.length, 2);
  assert.deepEqual(pedidos[1], ['/equipe-app/sw.js', { scope: '/equipe-app', updateViaCache: 'none' }]);
});

// B2b (26/12/2026): responder ao convite dentro do aplicativo. O resultado fica à vista mesmo depois de a releitura tirar o convite da lista.
test('convite respondido no detalhe: relê na hora e o resultado continua na tela até voltar', async (t) => {
  const m = await montar(t as never, dados([convite('c1')])); let a = await m.pintar();
  (elementos(a).find(n => n.type === m.Convites)!.props.abrir as (c: unknown) => void)(convite('c1')); a = await m.pintar();
  let d = elementos(a).find(n => n.type === m.Detalhe)!;
  assert.equal((d.props.f as { id: string }).id, 'c1'); assert.equal(d.props.respondido, false);
  const r = d.props.resposta as Elemento; assert.equal(r.type, m.ResponderConvite); assert.equal(r.props.ofertaId, 'c1'); assert.equal((r as unknown as { key: string }).key, 'c1');
  m.e.proxima = dados([]); const antes = m.e.leituras;
  (r.props.aoResponder as () => void)(); await m.assentar(); a = await m.pintar();
  assert.equal(m.e.leituras, antes + 1, 'respondeu: relê a lista na hora');
  d = elementos(a).find(n => n.type === m.Detalhe)!;
  assert.ok(d, 'o detalhe não fecha quando o convite sai da lista'); assert.equal(d.props.respondido, true);
  assert.match(texto(elementos(a).find(n => n.type === 'nav')), /^ConvitesAgenda/, 'a contagem do menu já saiu');
  a = await m.passar(60_000); assert.ok(elementos(a).find(n => n.type === m.Detalhe), 'a releitura do minuto também não fecha');
  (d.props.voltar as () => void)(); a = await m.pintar();
  assert.ok(!elementos(a).find(n => n.type === m.Detalhe)); assert.ok(elementos(a).find(n => n.type === m.Convites));
});

test('festa da agenda: o detalhe não traz a parte de responder', async (t) => {
  const esc = { id: 'e1', buffet: 'Buffet Teste', funcao: 'Monitor', inicio: '2029-01-02T15:00', fim: '2029-01-02T19:00', valorCentavos: 18000, mudou: false };
  const m = await montar(t as never, { status: 200, corpo: { ok: true, data: { hoje: '2028-12-01', primeiroNome: 'Marina', convites: [], espera: [], agenda: [esc], comHistorico: false, pessoa: {}, aparelhos: [] } } }); let a = await m.pintar();
  (elementos(a).find(n => n.type === m.Convites)!.props.abrir as (c: unknown) => void)(esc); a = await m.pintar();
  const d = elementos(a).find(n => n.type === m.Detalhe)!; assert.equal(d.props.resposta, false);
});

// B2b-2 (26/12/2026): convites na lista de espera aparecem no aplicativo, para a pessoa ver e sair depois.
test('convite na lista de espera: o detalhe abre com a marca da fila e a parte de responder; o menu não conta a espera', async (t) => {
  const m = await montar(t as never, dados([convite('c1')], [convite('w1')])); let a = await m.pintar();
  assert.match(texto(elementos(a).find(n => n.type === 'nav')), /Convites1, 1 para responder/, 'só o convite aberto conta');
  const abrir = (x: unknown) => (elementos(x).find(n => n.type === m.Convites)!.props.abrir as (c: unknown) => void);
  abrir(a)(convite('w1')); a = await m.pintar();
  let d = elementos(a).find(n => n.type === m.Detalhe)!;
  assert.equal((d.props.f as { id: string }).id, 'w1'); assert.equal(d.props.naEspera, true);
  const r = d.props.resposta as Elemento; assert.equal(r.type, m.ResponderConvite); assert.equal(r.props.ofertaId, 'w1');
  // Saiu da espera: a releitura tira da lista, e o resultado fica à vista até voltar.
  m.e.proxima = dados([convite('c1')]); (r.props.aoResponder as () => void)(); await m.assentar(); a = await m.pintar();
  d = elementos(a).find(n => n.type === m.Detalhe)!; assert.ok(d); assert.equal(d.props.respondido, true);
  (d.props.voltar as () => void)(); a = await m.pintar();
  abrir(a)(convite('c1')); a = await m.pintar();
  assert.equal(elementos(a).find(n => n.type === m.Detalhe)!.props.naEspera, false, 'convite aberto não leva a marca da fila');
});

test('aceitou com as vagas cheias: o convite passa para a espera e o detalhe continua aberto', async (t) => {
  const m = await montar(t as never, dados([convite('c1')])); let a = await m.pintar();
  (elementos(a).find(n => n.type === m.Convites)!.props.abrir as (c: unknown) => void)(convite('c1')); a = await m.pintar();
  const r = elementos(a).find(n => n.type === m.Detalhe)!.props.resposta as Elemento;
  m.e.proxima = dados([], [convite('c1')]); (r.props.aoResponder as () => void)(); await m.assentar(); a = await m.pintar();
  const d = elementos(a).find(n => n.type === m.Detalhe)!; assert.equal((d.props.f as { id: string }).id, 'c1'); assert.equal(d.props.naEspera, true);
  assert.equal(((d.props.resposta as Elemento) as unknown as { key: string }).key, 'c1', 'a mesma resposta continua montada');
});

// B2b-3 (r2 do Astra, P2): o menu continua contando os convites para responder e diz quantos deles levam à lista de espera,
// também com outra aba aberta.
test('menu com um convite cheio e outro livre: conta os dois e avisa que um leva à lista de espera, em qualquer aba', async (t) => {
  const m = await montar(t as never, dados([{ ...convite('c1'), cheia: true }, convite('c2')])); let a = await m.pintar();
  const menu = (x: unknown) => texto(elementos(x).find(n => n.type === 'nav'));
  assert.match(menu(a), /Convites2, 2 para responder, 1 leva à lista de espera1 leva à espera/);
  (elementos(a).find(n => n.type === 'button' && texto(n).startsWith('Agenda'))!.props.onClick as () => void)(); a = await m.pintar();
  assert.ok(elementos(a).find(n => n.type === m.Convites) === undefined, 'a aba Agenda está aberta');
  assert.match(menu(a), /Convites2, 2 para responder, 1 leva à lista de espera1 leva à espera/);
  m.e.proxima = dados([convite('c2')]); a = await m.passar(60_000);
  assert.match(menu(a), /Convites1, 1 para responder(?!,)/); assert.doesNotMatch(menu(a), /com espera/, 'sem convite cheio, sem aviso');
});

test('resposta a caminho (rede lenta): a releitura que termina antes dela não fecha o detalhe; sem resposta dada, fecha', async (t) => {
  const m = await montar(t as never, dados([convite('c1')])); let a = await m.pintar();
  (elementos(a).find(n => n.type === m.Convites)!.props.abrir as (c: unknown) => void)(convite('c1')); a = await m.pintar();
  let r = elementos(a).find(n => n.type === m.Detalhe)!.props.resposta as Elemento;
  (r.props.aoEnviar as (s: boolean) => void)(true); m.e.proxima = dados([]);
  a = await m.passar(60_000);
  const d = elementos(a).find(n => n.type === m.Detalhe);
  assert.ok(d, 'a releitura do minuto, com o convite já fora da lista, não fecha o detalhe durante o envio'); assert.equal(d!.props.respondido, false, 'o prazo continua até a resposta chegar');
  r = d!.props.resposta as Elemento; (r.props.aoEnviar as (s: boolean) => void)(false); a = await m.pintar();
  assert.ok(!elementos(a).find(n => n.type === m.Detalhe), 'o envio acabou sem resposta e o convite saiu: o detalhe fecha');
});

test('dois envios sobrepostos: a resposta atrasada do primeiro convite não tira a guarda do segundo', async (t) => {
  const m = await montar(t as never, dados([convite('c1'), convite('c2')])); let a = await m.pintar();
  const abrir = (id: string) => (elementos(a).find(n => n.type === m.Convites)!.props.abrir as (c: unknown) => void)(convite(id));
  const resposta = () => elementos(a).find(n => n.type === m.Detalhe)!.props.resposta as Elemento;
  abrir('c1'); a = await m.pintar(); const r1 = resposta(); (r1.props.aoEnviar as (s: boolean) => void)(true);
  (elementos(a).find(n => n.type === m.Detalhe)!.props.voltar as () => void)(); a = await m.pintar();
  abrir('c2'); a = await m.pintar(); const r2 = resposta(); assert.equal(r2.props.ofertaId, 'c2'); (r2.props.aoEnviar as (s: boolean) => void)(true);
  (r1.props.aoEnviar as (s: boolean) => void)(false); m.e.proxima = dados([]);
  a = await m.passar(60_000);
  const d = elementos(a).find(n => n.type === m.Detalhe);
  assert.ok(d, 'a chegada da resposta de c1 não fecha o detalhe de c2 na releitura'); assert.equal((d!.props.f as { id: string }).id, 'c2');
  (resposta().props.aoEnviar as (s: boolean) => void)(false); a = await m.pintar();
  assert.ok(!elementos(a).find(n => n.type === m.Detalhe), 'acabou o envio de c2 sem resposta: o detalhe fecha');
});

test('resposta atrasada do primeiro convite depois de o segundo já ter resultado: o detalhe do segundo continua', async (t) => {
  const m = await montar(t as never, dados([convite('c1'), convite('c2')])); let a = await m.pintar();
  const abrir = (id: string) => (elementos(a).find(n => n.type === m.Convites)!.props.abrir as (c: unknown) => void)(convite(id));
  const detalhe = () => elementos(a).find(n => n.type === m.Detalhe)!;
  abrir('c1'); a = await m.pintar(); const r1 = detalhe().props.resposta as Elemento; (r1.props.aoEnviar as (s: boolean) => void)(true);
  (detalhe().props.voltar as () => void)(); a = await m.pintar();
  abrir('c2'); a = await m.pintar(); const r2 = detalhe().props.resposta as Elemento;
  m.e.proxima = dados([convite('c1')]); (r2.props.aoResponder as () => void)(); await m.assentar(); a = await m.pintar();
  assert.equal(detalhe().props.respondido, true, 'c2 respondido');
  m.e.proxima = dados([]); (r1.props.aoResponder as () => void)(); (r1.props.aoEnviar as (s: boolean) => void)(false); await m.assentar(); a = await m.pintar();
  const d = elementos(a).find(n => n.type === m.Detalhe);
  assert.ok(d, 'a resposta atrasada de c1 não fecha o detalhe de c2'); assert.equal((d!.props.f as { id: string }).id, 'c2'); assert.equal(d!.props.respondido, true);
  a = await m.passar(60_000); assert.ok(elementos(a).find(n => n.type === m.Detalhe), 'nem a releitura do minuto');
});

// Teste de staging de 28/12/2026 (P2): a recusa enviada em segundo plano falhou e ninguém soube. Avisa com o nome do convite, sem fechar a tela aberta depois.
test('resposta que falhou depois de sair do convite: aviso com o nome dele, sem trocar a tela aberta', async (t) => {
  const m = await montar(t as never, dados([convite('c1'), { ...convite('c2'), funcao: 'Recepção' }])); let a = await m.pintar();
  const abrir = async (id: string) => { const c = (elementos(a).find(n => n.type === m.Convites)!.props.d as { convites: { id: string }[] }).convites.find(x => x.id === id);
    (elementos(a).find(n => n.type === m.Convites)!.props.abrir as (c: unknown) => void)(c); a = await m.pintar(); return elementos(a).find(n => n.type === m.Detalhe)!; };
  const alerta = () => elementos(a).find(n => n.type === 'div' && n.props.role === 'alert' && n.props.className === 'falhas')!;
  let d = await abrir('c1'); const falhar = (d.props.resposta as Elemento).props.aoFalharFora as (f: unknown) => void;
  (d.props.voltar as () => void)(); a = await m.pintar(); d = await abrir('c2');
  falhar({ acao: 'recusar', mensagem: 'Muitas tentativas em pouco tempo. Aguarde um pouco e tente novamente.' }); a = await m.pintar();
  assert.equal(texto(alerta()), 'Não deu para enviar sua recusa do convite Monitor, Buffet Teste, 02/01. Muitas tentativas em pouco tempo. Aguarde um pouco e tente novamente. Abra o convite e tente de novo.Entendi');
  d = elementos(a).find(n => n.type === m.Detalhe)!; assert.equal((d.props.f as { id: string }).id, 'c2', 'a tela aberta depois continua');
  (achar(alerta(), 'button', 'Entendi').props.onClick as () => void)(); a = await m.pintar();
  assert.equal(texto(alerta()), '', 'Entendi tira o aviso');
  falhar({ acao: 'aceitar', mensagem: 'Falha de conexão. Tente novamente.' }); a = await m.pintar();
  assert.match(texto(alerta()), /^Não deu para enviar seu aceite do convite Monitor/);
  (d.props.voltar as () => void)(); a = await m.pintar(); assert.match(texto(alerta()), /seu aceite/, 'continua na lista');
  d = await abrir('c1'); assert.equal(texto(alerta()), '', 'abrir o convite de novo tira o aviso');
  // r1 da Fable (P3): respondeu de novo e deu certo; o convite saiu da lista; a conta saiu do aparelho.
  falhar({ acao: 'recusar', mensagem: 'x' }); a = await m.pintar(); assert.match(texto(alerta()), /sua recusa/);
  ((d.props.resposta as Elemento).props.aoResponder as () => void)(); await m.assentar(); a = await m.pintar();
  assert.equal(texto(alerta()), '', 'a resposta repetida deu certo: o aviso sai');
  (d.props.voltar as () => void)(); a = await m.pintar();
  falhar({ acao: 'recusar', mensagem: 'x' }); a = await m.pintar(); assert.match(texto(alerta()), /sua recusa/);
  m.e.proxima = dados([{ ...convite('c2'), funcao: 'Recepção' }]); a = await m.passar(60_000);
  assert.equal(texto(alerta()), '', 'o convite saiu da lista: o aviso não manda abrir o que não está lá');
  m.e.proxima = dados([convite('c1'), { ...convite('c2'), funcao: 'Recepção' }]); a = await m.passar(60_000);
  falhar({ acao: 'aceitar', mensagem: 'x' }); a = await m.pintar(); assert.match(texto(alerta()), /seu aceite/);
  (achar(elementos(a).find(n => n.type === 'nav'), 'button', /Perfil/).props.onClick as () => void)(); a = await m.pintar();
  (elementos(a).find(n => n.type === m.Perfil)!.props.aoSair as () => void)(); a = await m.pintar();
  const guardados = (m.c.estado() as unknown[]).filter(Array.isArray).flat() as Array<{ texto?: unknown }>;
  assert.ok(!guardados.some(x => typeof x?.texto === 'string' && x.texto.includes('seu aceite')), 'saiu da conta: o aviso não fica guardado para a próxima pessoa');
});
