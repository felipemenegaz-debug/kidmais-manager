import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarModulo } from '../acessos/teste-carregador.ts';

/** Uso da página (saída por falta de uso, 22/12/2026): módulo real, com relógio, armazenamento e eventos controlados. */
type Uso = typeof import('./uso-da-pagina.ts');
const MIN = 60_000, INICIO = 1_800_000_000_000;
const relogioReal = Date.now;
let agora = INICIO;
let temporizadores: Array<{ id: number; em: number; fn: () => void }> = [], proximo = 1;
/** Passa o tempo disparando os temporizadores das abas; `agora += x` só muda a hora. */
function avancar(ms: number) {
    const fim = agora + ms;
    for (;;) {
        const [t] = temporizadores.filter((x) => x.em <= fim).sort((a, b) => a.em - b.em);
        if (!t) break;
        temporizadores = temporizadores.filter((x) => x !== t);
        agora = Math.max(agora, t.em);
        t.fn();
    }
    agora = fim;
}
test.beforeEach(() => { agora = INICIO; temporizadores = []; Date.now = () => agora; });
test.after(() => { Date.now = relogioReal; });

function armazem() {
    const dados = new Map<string, string>(), gravacoes: Array<[string, string]> = [];
    return { dados, gravacoes, api: { getItem: (k: string) => dados.get(k) ?? null, setItem: (k: string, v: string) => { gravacoes.push([k, v]); dados.set(k, v); } } };
}
/** Uma aba: módulo próprio; `armazenamento` é compartilhado quando o mesmo objeto é passado. */
function abrirAba(armazenamento: unknown = armazem().api) {
    const ouvintes = new Map<string, Array<(e: unknown) => void>>();
    const opcoes = new Map<string, unknown>();
    const g = globalThis as Record<string, unknown>;
    const janela = { addEventListener: (t: string, f: (e: unknown) => void, o: unknown) => { ouvintes.set(t, [...ouvintes.get(t) ?? [], f]); opcoes.set(t, o); }, removeEventListener() {},
        setTimeout: (fn: () => void, ms: number) => { temporizadores.push({ id: proximo, em: agora + ms, fn }); return proximo++; }, clearTimeout: (id: number) => { temporizadores = temporizadores.filter((t) => t.id !== id); } };
    const documento = { visibilityState: 'visible' };
    const usar = () => { g.window = janela; g.document = documento; Object.defineProperty(g, 'localStorage', typeof armazenamento === 'function'
        ? { configurable: true, get: armazenamento as () => unknown } : { configurable: true, writable: true, value: armazenamento }); };
    usar();
    const mod = carregarModulo('lib/http/uso-da-pagina.ts', {}) as unknown as Uso;
    const emitir = (tipo: string, evento: object = { isTrusted: true }) => { usar(); for (const f of ouvintes.get(tipo) ?? []) f(evento); };
    return { mod, emitir, documento, opcoes, ouvintes, storage: () => emitir('storage', { key: mod.CHAVE_DO_USO }) };
}

test('o carregamento conta; 59,999 s sem marca e 60 s com marca', () => {
    const { mod } = abrirAba();
    assert.deepEqual(mod.cabecalhoDaLeitura(), {});
    agora += 59_999;
    assert.equal(mod.leituraSemUso(), false);
    assert.deepEqual(mod.cabecalhoDaLeitura(), {});
    agora += 1;
    assert.equal(mod.leituraSemUso(), true);
    assert.deepEqual(mod.cabecalhoDaLeitura(), { 'x-kidmais-sem-uso': '1' });
});

test('clique, tecla, roda e toque contam; evento não confiável, scroll, foco e mouse parado não', () => {
    for (const tipo of ['pointerdown', 'keydown', 'wheel', 'touchmove']) {
        const a = abrirAba();
        agora += 2 * MIN;
        a.emitir(tipo, { isTrusted: false });
        assert.equal(a.mod.leituraSemUso(), true, `${tipo} de script`);
        a.emitir(tipo);
        assert.equal(a.mod.leituraSemUso(), false, tipo);
        assert.deepEqual(a.opcoes.get(tipo), { capture: true, passive: true }, tipo);
    }
    const a = abrirAba();
    agora += 2 * MIN;
    for (const tipo of ['scroll', 'focus', 'focusin', 'mousemove', 'pointermove', 'visibilitychange', 'pageshow']) a.emitir(tipo);
    assert.equal(a.mod.leituraSemUso(), true);
    assert.deepEqual([...a.ouvintes.keys()].sort(), ['keydown', 'pagehide', 'pointerdown', 'storage', 'touchmove', 'visibilitychange', 'wheel']);
});

test('outra aba: o uso dela vale nesta, com e sem o evento storage; só a hora é gravada, no máximo a cada 5 s', () => {
    const s = armazem();
    const a = abrirAba(s.api), b = abrirAba(s.api);
    agora += 5 * MIN;
    b.emitir('keydown');
    a.storage();
    assert.equal(a.mod.leituraSemUso(), false);
    agora += 5 * MIN;
    b.emitir('keydown');
    assert.equal(a.mod.leituraSemUso(), false, 'lê do armazenamento mesmo sem o evento');
    const antes = s.gravacoes.length;
    for (let i = 0; i < 4; i++) { agora += 1_000; b.emitir('keydown'); }
    assert.equal(s.gravacoes.length, antes, 'menos de 5 s desde a última gravação');
    agora += 1_000;
    b.emitir('keydown');
    assert.equal(s.gravacoes.length, antes + 1);
    for (const [chave, valor] of s.gravacoes) { assert.equal(chave, a.mod.CHAVE_DO_USO); assert.match(valor, /^\d{13}$/); }
    agora += MIN;
    assert.equal(a.mod.leituraSemUso(), true);
    assert.equal(b.mod.leituraSemUso(), true);
});

test('hora mais antiga ou texto inválido de outra aba não mudam nada', () => {
    const s = armazem();
    const a = abrirAba(s.api);
    agora += 10 * MIN;
    for (const valor of [String(INICIO - MIN), 'abc', '', '-5', 'NaN', 'Infinity']) {
        s.dados.set(a.mod.CHAVE_DO_USO, valor);
        a.storage();
        assert.equal(a.mod.situacaoDoUso().restanteMs, 20 * MIN, valor);
    }
});

test('armazenamento indisponível ou recusando gravação: vale a própria aba', () => {
    const recusa = { getItem: () => null, setItem: () => { throw new Error('cheio'); } };
    for (const armazenamento of [() => { throw new Error('bloqueado'); }, undefined, recusa]) {
        const a = abrirAba(armazenamento);
        agora += 2 * MIN;
        assert.equal(a.mod.leituraSemUso(), true);
        a.emitir('pointerdown');
        assert.equal(a.mod.leituraSemUso(), false);
        agora += MIN;
        assert.equal(a.mod.leituraSemUso(), true);
    }
});

test('relógio para trás: a hora no futuro conta como agora e a contagem recomeça dali, inclusive a de outra aba', () => {
    const s = armazem();
    const a = abrirAba(s.api);
    agora -= 60 * MIN;
    assert.equal(a.mod.leituraSemUso(), false);
    agora += MIN;
    assert.equal(a.mod.leituraSemUso(), true, 'não fica em uso até o relógio alcançar a hora antiga');
    s.dados.set(a.mod.CHAVE_DO_USO, String(agora + 90 * MIN));
    a.storage();
    assert.equal(a.mod.leituraSemUso(), false);
    agora += MIN;
    assert.equal(a.mod.leituraSemUso(), true, 'a hora futura guardada vale uma vez só');
});

test('fases: 27:59, 28:00, 29:59 e 30:00', () => {
    const { mod } = abrirAba();
    const em = (ms: number) => { agora = INICIO + ms; return mod.situacaoDoUso(); };
    assert.deepEqual(em(28 * MIN - 1), { fase: 'em-uso', restanteMs: 2 * MIN + 1 });
    assert.deepEqual(em(28 * MIN), { fase: 'aviso', restanteMs: 2 * MIN });
    assert.deepEqual(em(30 * MIN - 1), { fase: 'aviso', restanteMs: 1 });
    assert.deepEqual(em(30 * MIN), { fase: 'encerrada', restanteMs: 0 });
});

test('depois dos 30 min, com o aviso na página: uso comum e relógio para trás não reabrem; o botão reabre', () => {
    const s = armazem();
    const a = abrirAba(s.api);
    let avisos = 0;
    const parar = a.mod.acompanharUso(() => { avisos++; });
    // Computador que acorda: o primeiro toque chega antes de qualquer conferência do relógio.
    agora += 45 * MIN;
    const gravadas = s.gravacoes.length;
    a.emitir('pointerdown');
    assert.equal(avisos, 1, 'o aviso é chamado na hora');
    assert.equal(a.mod.situacaoDoUso().fase, 'encerrada');
    assert.equal(a.mod.leituraSemUso(), true);
    assert.equal(s.gravacoes.length, gravadas, 'as outras abas não recebem esse uso');
    agora -= 40 * MIN;
    assert.equal(a.mod.situacaoDoUso().fase, 'encerrada');
    a.emitir('keydown');
    assert.equal(a.mod.situacaoDoUso().fase, 'encerrada');
    a.mod.registrarUso();
    assert.equal(a.mod.situacaoDoUso().fase, 'em-uso');
    assert.equal(a.mod.leituraSemUso(), false);
    parar();
});

test('depois dos 30 min, o uso de outra aba reabre; sem o aviso na página (login), o uso comum conta', () => {
    const s = armazem();
    const a = abrirAba(s.api), b = abrirAba(s.api);
    const parar = a.mod.acompanharUso(() => {});
    agora += 31 * MIN;
    assert.equal(a.mod.situacaoDoUso().fase, 'encerrada');
    b.emitir('keydown'); // b não tem o aviso: conta, como na tela de login
    assert.equal(b.mod.situacaoDoUso().fase, 'em-uso');
    a.storage();
    assert.equal(a.mod.situacaoDoUso().fase, 'em-uso');
    parar();
});

// ---------------------------------------------------------------- r2

test('duas abas: o último uso dentro dos 5 s chega à outra no fim do intervalo, com a hora real e uma gravação só', () => {
    const s = armazem();
    const a = abrirAba(s.api), b = abrirAba(s.api);
    avancar(6_000);
    a.emitir('keydown'); // grava na hora
    const [base, antes] = [agora, s.gravacoes.length];
    for (const espera of [1_000, 2_000, 1_000]) { avancar(espera); a.emitir('keydown'); }
    avancar(999);
    assert.equal(s.gravacoes.length, antes);
    avancar(1);
    assert.deepEqual(s.gravacoes.slice(antes), [[a.mod.CHAVE_DO_USO, String(base + 4_000)]]);
    b.storage();
    avancar(58_999);
    assert.equal(b.mod.leituraSemUso(), false, '59,999 s desde o último uso');
    avancar(1);
    assert.equal(b.mod.leituraSemUso(), true);
    assert.equal(s.gravacoes.length, antes + 1);
});

test('uso contínuo: no máximo uma gravação a cada 5 s', () => {
    const s = armazem();
    const a = abrirAba(s.api);
    const antes = s.gravacoes.length;
    for (let i = 0; i < 100; i++) { avancar(300); a.emitir('wheel'); }
    assert.ok(s.gravacoes.length - antes <= 6 && s.gravacoes.length - antes >= 5, String(s.gravacoes.length - antes));
});

test('página saindo ou escondida grava o pendente na hora; à vista ou sem pendente, não', () => {
    for (const saida of ['pagehide', 'visibilitychange']) {
        const s = armazem(), base = agora;
        const a = abrirAba(s.api);
        avancar(2_000);
        a.emitir('keydown');
        a.emitir('visibilitychange');
        assert.equal(s.gravacoes.length, 1, 'à vista');
        a.documento.visibilityState = 'hidden';
        avancar(500);
        a.emitir(saida);
        assert.equal(s.gravacoes.at(-1)![1], String(base + 2_000), saida);
        a.emitir(saida);
        avancar(10_000);
        assert.equal(s.gravacoes.length, 2, 'uma vez só');
    }
});

test('pendente atrasado não reabre outra aba nem passa por cima de uso mais novo', () => {
    const s = armazem();
    const a = abrirAba(s.api), b = abrirAba(s.api);
    const parar = [a.mod.acompanharUso(() => {}), b.mod.acompanharUso(() => {})];
    avancar(1_000);
    a.emitir('keydown');
    agora += 40 * MIN; // suspenso com a gravação pendente
    assert.equal(b.mod.situacaoDoUso().fase, 'encerrada');
    avancar(0);
    a.emitir('pagehide');
    b.storage();
    assert.equal(b.mod.situacaoDoUso().fase, 'encerrada');
    for (const p of parar) p();

    const s2 = armazem();
    const c = abrirAba(s2.api), d = abrirAba(s2.api);
    agora += 1_000;
    c.emitir('keydown');
    agora += 10_000; // temporizador de c atrasado
    d.emitir('keydown');
    const novo = s2.dados.get(d.mod.CHAVE_DO_USO);
    c.emitir('pagehide');
    assert.equal(s2.dados.get(d.mod.CHAVE_DO_USO), novo);
});

test('relógio atrasado: uso novo de outra aba reabre a opaca; hora repetida ou antiga não', () => {
    // conferiu: a aba opaca já tinha notado o relógio antes de ler qualquer hora nova.
    for (const recuo of [5 * MIN, 45 * MIN, 24 * 60 * MIN]) for (const conferiu of [false, true]) {
        agora = INICIO;
        const s = armazem();
        const a = abrirAba(s.api), b = abrirAba(s.api);
        avancar(10 * MIN);
        a.emitir('keydown');
        const parar = [a.mod.acompanharUso(() => {}), b.mod.acompanharUso(() => {})];
        avancar(30 * MIN);
        for (const x of [a, b]) assert.equal(x.mod.situacaoDoUso().fase, 'encerrada');
        const ultimo = INICIO + 10 * MIN;
        agora = ultimo - recuo;
        if (conferiu) assert.equal(a.mod.situacaoDoUso().fase, 'encerrada');
        a.storage();
        assert.equal(a.mod.situacaoDoUso().fase, 'encerrada', 'repetida');
        for (const antiga of [agora - MIN, agora - 20_000, ultimo - 1, ultimo]) {
            s.dados.set(a.mod.CHAVE_DO_USO, String(antiga));
            a.storage();
            assert.equal(a.mod.situacaoDoUso().fase, 'encerrada', `antiga ${antiga - agora}`);
        }
        b.mod.registrarUso();
        a.storage();
        assert.equal(a.mod.situacaoDoUso().fase, 'em-uso', `recuo ${recuo} conferiu ${conferiu}`);
        for (const p of parar) p();
    }
    // Sem nada lido entre o recuo e o uso remoto: o caso do parecer.
    agora = INICIO;
    const s = armazem();
    const a = abrirAba(s.api), b = abrirAba(s.api);
    const parar = a.mod.acompanharUso(() => {});
    avancar(30 * MIN);
    assert.equal(a.mod.situacaoDoUso().fase, 'encerrada');
    agora = INICIO - 10 * MIN;
    b.mod.registrarUso();
    a.storage();
    assert.equal(a.mod.situacaoDoUso().fase, 'em-uso');
    parar();
});

test('relógio atrasado: uso remoto gravado até 5 s depois, com o ajuste no meio, ainda reabre', () => {
    const s = armazem();
    const a = abrirAba(s.api), b = abrirAba(s.api);
    const parar = a.mod.acompanharUso(() => {});
    avancar(30 * MIN);
    assert.equal(a.mod.situacaoDoUso().fase, 'encerrada');
    agora = INICIO + 1_000; // dentro dos 5 s da gravação de b: a dele fica pendente
    b.emitir('keydown');
    avancar(500);
    assert.equal(a.mod.situacaoDoUso().fase, 'encerrada');
    avancar(5_000);
    a.storage();
    assert.equal(a.mod.situacaoDoUso().fase, 'em-uso');
    parar();
});
