import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarModulo } from '../acessos/teste-carregador.ts';

/** Uso da página (saída por falta de uso, 22/12/2026): módulo real, com relógio, armazenamento e eventos controlados. */
type Uso = typeof import('./uso-da-pagina.ts');
const MIN = 60_000, INICIO = 1_800_000_000_000;
const reais = { data: Date.now, pagina: performance.now };
let agora = INICIO, desvio = -INICIO;
/** performance.now(): segue o tempo real, inclusive quando o relógio do computador é acertado. */
const naPagina = () => agora + desvio;
/** Acerta o relógio do computador: a hora muda sem passar tempo. */
function acertarRelogio(ms: number) { agora += ms; desvio -= ms; }
let temporizadores: Array<{ id: number; em: number; fn: () => void }> = [], proximo = 1;
/** Passa o tempo disparando os temporizadores das abas; `agora += x` só muda a hora. */
function avancar(ms: number) {
    const fim = naPagina() + ms;
    for (;;) {
        const [t] = temporizadores.filter((x) => x.em <= fim).sort((a, b) => a.em - b.em);
        if (!t) break;
        temporizadores = temporizadores.filter((x) => x !== t);
        agora += Math.max(0, t.em - naPagina());
        t.fn();
    }
    agora += fim - naPagina();
}
test.beforeEach(() => { agora = INICIO; desvio = -INICIO; temporizadores = []; Date.now = () => agora; performance.now = naPagina; });
test.after(() => { Date.now = reais.data; performance.now = reais.pagina; });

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
        setTimeout: (fn: () => void, ms: number) => { temporizadores.push({ id: proximo, em: naPagina() + ms, fn }); return proximo++; }, clearTimeout: (id: number) => { temporizadores = temporizadores.filter((t) => t.id !== id); } };
    const usar = () => { g.window = janela; Object.defineProperty(g, 'localStorage', typeof armazenamento === 'function'
        ? { configurable: true, get: armazenamento as () => unknown } : { configurable: true, writable: true, value: armazenamento }); };
    usar();
    const mod = carregarModulo('lib/http/uso-da-pagina.ts', {}) as unknown as Uso;
    const emitir = (tipo: string, evento: object = { isTrusted: true }) => { usar(); for (const f of ouvintes.get(tipo) ?? []) f(evento); };
    return { mod, emitir, opcoes, ouvintes, storage: () => emitir('storage', { key: mod.CHAVE_DO_USO }) };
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
    assert.deepEqual([...a.ouvintes.keys()].sort(), ['keydown', 'pagehide', 'pointerdown', 'storage', 'touchmove', 'wheel']);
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

test('relógio para trás: a hora no futuro conta como agora e a contagem recomeça dali; a de outra aba é ignorada', () => {
    const s = armazem();
    const a = abrirAba(s.api);
    acertarRelogio(-60 * MIN);
    assert.equal(a.mod.leituraSemUso(), false);
    agora += MIN;
    assert.equal(a.mod.leituraSemUso(), true, 'não fica em uso até o relógio alcançar a hora antiga');
    s.dados.set(a.mod.CHAVE_DO_USO, String(agora + 90 * MIN));
    a.storage();
    assert.equal(a.mod.leituraSemUso(), true, 'hora futura de outra aba não conta');
    agora += 90 * MIN;
    assert.equal(a.mod.leituraSemUso(), true, 'nem quando o relógio a alcança');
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
    acertarRelogio(-40 * MIN);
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

test('esconder a aba não antecipa a gravação; a página saindo antecipa, uma vez só', () => {
    const s = armazem(), a = abrirAba(s.api);
    const instantes: number[] = [];
    const seguir = (ms: number) => { for (let i = 0; i < ms; i += 100) { const n = s.gravacoes.length; avancar(100); if (s.gravacoes.length > n) instantes.push(agora - INICIO); } };
    seguir(2_000);
    a.emitir('keydown');
    seguir(500);
    (globalThis as Record<string, unknown>).document = { visibilityState: 'hidden' };
    a.emitir('visibilitychange');
    assert.equal(s.gravacoes.length, 1);
    seguir(10_000);
    assert.deepEqual(instantes, [5_000]);
    assert.equal(s.gravacoes[1][1], String(INICIO + 2_000));

    a.emitir('keydown'); // 12,5 s: grava na hora
    seguir(1_000);
    a.emitir('keydown');
    seguir(500);
    a.emitir('pagehide');
    assert.equal(s.gravacoes.length, 4);
    assert.equal(s.gravacoes[3][1], String(INICIO + 13_500), 'a hora do uso, antes dos 5 s');
    a.emitir('pagehide');
    seguir(10_000);
    assert.equal(s.gravacoes.length, 4);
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

test('relógio atrasado: uso novo de outra aba reabre a opaca; hora repetida, futura ou com 30 min não', () => {
    // conferiu: a aba opaca já tinha notado o relógio antes de ler qualquer hora nova.
    for (const recuo of [5 * MIN, 45 * MIN, 24 * 60 * MIN]) for (const conferiu of [false, true]) {
        acertarRelogio(INICIO - agora);
        const s = armazem();
        const a = abrirAba(s.api), b = abrirAba(s.api);
        avancar(10 * MIN);
        a.emitir('keydown');
        const parar = [a.mod.acompanharUso(() => {}), b.mod.acompanharUso(() => {})];
        avancar(30 * MIN);
        for (const x of [a, b]) assert.equal(x.mod.situacaoDoUso().fase, 'encerrada');
        const ultimo = INICIO + 10 * MIN;
        acertarRelogio(ultimo - recuo - agora);
        if (conferiu) assert.equal(a.mod.situacaoDoUso().fase, 'encerrada');
        a.storage();
        assert.equal(a.mod.situacaoDoUso().fase, 'encerrada', 'repetida');
        for (const invalida of [agora + 1_001, ultimo - 1, ultimo, agora - 30 * MIN]) {
            s.dados.set(a.mod.CHAVE_DO_USO, String(invalida));
            a.storage();
            assert.equal(a.mod.situacaoDoUso().fase, 'encerrada', `inválida ${invalida - agora}`);
        }
        b.mod.registrarUso();
        a.storage();
        assert.equal(a.mod.situacaoDoUso().fase, 'em-uso', `recuo ${recuo} conferiu ${conferiu}`);
        for (const p of parar) p();
    }
    // Sem nada lido entre o recuo e o uso remoto: o caso do parecer.
    acertarRelogio(INICIO - agora);
    const s = armazem();
    const a = abrirAba(s.api), b = abrirAba(s.api);
    const parar = a.mod.acompanharUso(() => {});
    avancar(30 * MIN);
    assert.equal(a.mod.situacaoDoUso().fase, 'encerrada');
    acertarRelogio(-40 * MIN);
    b.mod.registrarUso();
    a.storage();
    assert.equal(a.mod.situacaoDoUso().fase, 'em-uso');
    parar();
});

// ---------------------------------------------------------------- r3

/** A usa aos 2 s e é suspensa com a gravação pendente; B chega aos 30 min e fica coberta. */
function pendenteSuspenso() {
    const s = armazem();
    const a = abrirAba(s.api), b = abrirAba(s.api);
    const parar = [a.mod.acompanharUso(() => {}), b.mod.acompanharUso(() => {})];
    avancar(2_000);
    a.emitir('keydown');
    agora += 30 * MIN; // sem disparar os temporizadores
    b.storage();
    assert.equal(b.mod.situacaoDoUso().fase, 'encerrada');
    return { s, a, b, uso: INICIO + 2_000, parar: () => { for (const p of parar) p(); } };
}

test('uso pendente velho não é publicado, com o relógio recuado para antes, para 20 min ou para poucos segundos depois do uso', () => {
    for (const hora of [-30 * MIN, 0, 1, 3_000, 10_000, 20 * MIN]) for (const saida of ['temporizador', 'pagehide']) {
        acertarRelogio(INICIO - agora);
        temporizadores = [];
        const { s, a, b, uso, parar } = pendenteSuspenso();
        const antes = s.gravacoes.length;
        acertarRelogio(uso + hora - agora);
        if (saida === 'pagehide') a.emitir('pagehide'); else avancar(0);
        b.storage();
        assert.equal(s.gravacoes.length, antes, `${saida} ${hora}`);
        assert.equal(b.mod.situacaoDoUso().fase, 'encerrada');
        assert.equal(b.mod.leituraSemUso(), true);
        parar();
    }
});

test('uso pendente: publicado até 10 s pelos dois relógios, não depois', () => {
    for (const [real, relogio, publica] of [[10_000, 10_000, true], [10_001, 10_000, false], [10_000, 10_001, false], [6_000, 0, true], [6_000, -1, false]] as const) {
        acertarRelogio(INICIO - agora);
        temporizadores = [];
        const s = armazem(), a = abrirAba(s.api);
        avancar(1_000);
        a.emitir('keydown');
        agora += real;
        acertarRelogio(relogio - real);
        avancar(0);
        assert.equal(s.gravacoes.length, publica ? 2 : 1, `real ${real} relógio ${relogio}`);
    }
});

test('relógio recuado 1 h e "Continuar" aceito em B: A coberta reabre ao retomar 12 s ou 10 min depois', () => {
    for (const espera of [12_000, 10 * MIN, 30 * MIN - 1, 30 * MIN]) for (const viuORecuo of [false, true]) {
        acertarRelogio(INICIO - agora);
        const s = armazem();
        const a = abrirAba(s.api), b = abrirAba(s.api);
        const parar = [a.mod.acompanharUso(() => {}), b.mod.acompanharUso(() => {})];
        avancar(30 * MIN);
        for (const x of [a, b]) assert.equal(x.mod.situacaoDoUso().fase, 'encerrada');
        acertarRelogio(-60 * MIN);
        if (viuORecuo) assert.equal(a.mod.situacaoDoUso().fase, 'encerrada');
        b.mod.registrarUso();
        avancar(espera);
        assert.equal(a.mod.situacaoDoUso().fase, espera === 30 * MIN ? 'encerrada' : espera > 28 * MIN ? 'aviso' : 'em-uso', String(espera));
        for (const p of parar) p();
    }
});

test('aba coberta: hora futura já lida não reabre quando o relógio a alcança', () => {
    const s = armazem(), a = abrirAba(s.api);
    const parar = a.mod.acompanharUso(() => {});
    avancar(30 * MIN);
    s.dados.set(a.mod.CHAVE_DO_USO, String(agora + 5 * MIN));
    a.storage();
    avancar(6 * MIN);
    a.storage();
    assert.equal(a.mod.situacaoDoUso().fase, 'encerrada');
    parar();
});

test('hora até 1 s adiantada vem do relógio da outra aba e reabre a coberta, contando como agora; mais do que isso, não', () => {
    for (const [adiantada, fase] of [[1, 'em-uso'], [1_000, 'em-uso'], [1_001, 'encerrada']] as const) {
        const s = armazem(), a = abrirAba(s.api);
        const parar = a.mod.acompanharUso(() => {});
        avancar(30 * MIN);
        s.dados.set(a.mod.CHAVE_DO_USO, String(agora + adiantada));
        a.storage();
        assert.deepEqual(a.mod.situacaoDoUso(), { fase, restanteMs: fase === 'em-uso' ? 30 * MIN : 0 }, String(adiantada));
        parar();
    }
});

test('relógio para a frente e de volta em segundos: a aba que ficou coberta não publica o uso pendente', () => {
    const s = armazem();
    const a = abrirAba(s.api), b = abrirAba(s.api);
    const parar = [a.mod.acompanharUso(() => {}), b.mod.acompanharUso(() => {})];
    avancar(2_000);
    a.emitir('keydown');
    acertarRelogio(31 * MIN);
    for (const x of [a, b]) assert.equal(x.mod.situacaoDoUso().fase, 'encerrada');
    acertarRelogio(-31 * MIN);
    const antes = s.gravacoes.length;
    avancar(5_000);
    assert.equal(s.gravacoes.length, antes);
    for (const x of [a, b]) assert.equal(x.mod.situacaoDoUso().fase, 'encerrada');
    for (const p of parar) p();
});

/**
 * Sequências aleatórias (semente fixa) de 2 ou 3 abas: uso, "Continuar" com resposta pendente, suspensão, relógio para trás e
 * para a frente, armazenamento falhando e páginas saindo. SEQUENCIAS_DE_USO aumenta a quantidade.
 */
test('sequências aleatórias: aba coberta só reabre por "Continuar" aceito nela ou por uso real de outra aba não coberta', () => {
    let semente = 20_261_222;
    const sorte = () => { semente = (semente + 0x6D2B79F5) | 0; let t = Math.imul(semente ^ semente >>> 15, 1 | semente); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4_294_967_296; };
    const um = <T,>(lista: readonly T[]) => lista[Math.floor(sorte() * lista.length)];
    const contas = { reaberturas: 0, continuar: 0, atrasadas: 0 };
    for (let n = Number(process.env.SEQUENCIAS_DE_USO ?? 300); n > 0; n--) {
        const inicio = semente, passos: string[] = [];
        acertarRelogio(INICIO - agora);
        temporizadores = [];
        /** Usos reais aceitos em abas não cobertas, pela hora gravada. */
        type Uso1 = { aba: number; hora: string; em: number };
        const usos: Uso1[] = [];
        const guardado = { valor: null as string | null, uso: null as Uso1 | null, le: true, grava: true };
        type Aba = ReturnType<typeof abrirAba> & { i: number; dorme: boolean; coberta: boolean; lidos: Set<Uso1 | null>; ultimo: string | null; gravouEm: number; clicou: number | null; relogios: typeof temporizadores };
        const abas: Aba[] = [];
        let atual = 0, saindo = false;
        /** O módulo engole o erro de `setItem`: a violação fica anotada e é cobrada quando ele devolve o controle ao teste. */
        const violacoes: string[] = [];
        const semViolacao = () => assert.deepEqual(violacoes, []);
        const falha = (texto: string) => `${texto}; semente ${inicio}; ${passos.join(' | ')}`;
        const armazenamento = {
            getItem: () => { if (!guardado.le) throw new Error('bloqueado'); if (abas[atual]) { abas[atual].lidos.add(guardado.uso); abas[atual].ultimo = guardado.valor; } return guardado.valor; },
            setItem: (_: string, v: string) => {
                const uso = usos.findLast((u) => u.aba === atual && u.hora === v) ?? null, aba = abas[atual];
                if (!uso) violacoes.push(falha(`aba ${atual} gravou ${v} sem uso dela`));
                else if (naPagina() - uso.em > 10_000) violacoes.push(falha(`aba ${atual} gravou uso de ${naPagina() - uso.em} ms atrás`));
                if (aba) {
                    if (aba.coberta) violacoes.push(falha(`aba ${atual} coberta gravou`));
                    if (!saindo && naPagina() - aba.gravouEm < 5_000) violacoes.push(falha(`aba ${atual} gravou antes dos 5 s`));
                    aba.gravouEm = naPagina();
                }
                if (!guardado.grava) throw new Error('cheio');
                if (aba) {
                    aba.lidos.add(uso);
                    aba.ultimo = v;
                }
                guardado.valor = v;
                guardado.uso = uso;
            },
        };
        /** Roda na aba `i` com os temporizadores dela e confere a cobertura antes e depois. */
        const na = (i: number, fn: (a: Aba) => void, aceito = false) => {
            atual = i;
            const a = abas[i];
            temporizadores = a.relogios;
            const conhecidos = new Set(a.lidos);
            let ultimo = a.ultimo;
            const olhar = (motivo: boolean) => {
                a.emitir('nada'); // só troca os globais para os desta aba
                const coberta = a.mod.situacaoDoUso().fase === 'encerrada';
                if (a.coberta && !coberta) {
                    contas.reaberturas++;
                    if (motivo) contas.continuar++;
                    else {
                        const { uso } = guardado;
                        assert.ok(uso && uso.aba !== i && !conhecidos.has(uso), falha(`aba ${i} reabriu sem uso novo de outra aba`));
                        if (naPagina() - uso.em >= 30 * MIN) contas.atrasadas++;
                    }
                }
                a.coberta = coberta;
                assert.equal(a.mod.leituraSemUso() || !coberta, true, falha('coberta com leitura sem marca'));
                // O inverso: uso válido e ainda não lido de outra aba não deixa esta coberta.
                const novo = guardado.le && guardado.uso && guardado.uso.aba !== i && !conhecidos.has(guardado.uso) && guardado.valor !== ultimo;
                const idade = agora - Number(guardado.valor);
                if (novo && idade >= 0 && idade < 30 * MIN) assert.equal(coberta, false, falha(`aba ${i} ignorou uso de outra aba`));
            };
            olhar(false);
            for (const u of a.lidos) conhecidos.add(u);
            ultimo = a.ultimo;
            fn(a);
            semViolacao();
            olhar(aceito);
            semViolacao();
            a.relogios = temporizadores;
        };
        const usar = (i: number) => na(i, (a) => { if (!a.coberta) usos.push({ aba: i, hora: String(agora), em: naPagina() }); a.emitir('keydown'); });
        for (let i = um([2, 2, 3]); i > 0; i--) {
            atual = abas.length;
            temporizadores = [];
            usos.push({ aba: atual, hora: String(agora), em: naPagina() });
            const a = abrirAba(armazenamento);
            semViolacao();
            a.mod.acompanharUso(() => {});
            abas.push({ ...a, i: atual, dorme: false, coberta: false, lidos: new Set([guardado.uso]), ultimo: guardado.valor, gravouEm: naPagina(), clicou: null, relogios: temporizadores });
        }
        const passar = (ms: number) => {
            agora += ms;
            for (const a of abas) if (!a.dorme) na(a.i, () => { for (const t of temporizadores.filter((x) => x.em <= naPagina())) { temporizadores = temporizadores.filter((x) => x !== t); t.fn(); } });
        };
        for (let passo = 0; passo < 40; passo++) {
            const i = Math.floor(sorte() * abas.length), acao = um(['uso', 'uso', 'uso', 'tempo', 'tempo', 'tempo', 'longo', 'dorme', 'acorda', 'relogio', 'relogio', 'volta', 'armazem', 'clica', 'clica', 'aceita', 'aceita', 'recusa', 'sai']);
            const a = abas[i];
            const ms = acao === 'tempo' ? um([1, 500, 2_000, 4_999, 5_000, 9_000, 12_000, 61_000]) : acao === 'longo' ? um([10, 28, 29, 30, 31, 90]) * MIN + um([-1, 0, 1, 2_000])
                : acao === 'relogio' ? um([-1, 1]) * um([1, 500, 3_000, 11_000, MIN, 20 * MIN, 30 * MIN, 31 * MIN, 60 * MIN, 24 * 60 * MIN]) : 0;
            passos.push(`${acao} ${ms || i}`);
            if (acao === 'tempo' || acao === 'longo') passar(ms);
            else if (acao === 'relogio') acertarRelogio(ms);
            // Leva o relógio para perto de um uso já feito: é onde uma hora velha parece nova.
            else if (acao === 'volta') { const u = um(usos); acertarRelogio(Number(u.hora) + um([-1, 0, 1, 2_000, 9_000, 20 * MIN]) - agora); }
            else if (acao === 'armazem') { guardado.le = sorte() < .7; guardado.grava = guardado.le && sorte() < .8; }
            else if (acao === 'dorme') a.dorme = true;
            else if (acao === 'acorda') { for (const x of abas) x.dorme = false; passar(0); }
            else if (a.dorme) continue;
            else if (acao === 'uso') usar(i);
            else if (acao === 'clica') { usar(i); if (a.coberta) a.clicou ??= naPagina(); }
            else if (acao === 'sai') { saindo = true; na(i, (x) => x.emitir('pagehide')); saindo = false; }
            else if (a.clicou !== null) {
                const aceita = acao === 'aceita' && naPagina() - a.clicou < 15_000;
                a.clicou = null;
                if (aceita) na(i, (x) => { usos.push({ aba: i, hora: String(agora), em: naPagina() }); x.coberta = false; x.mod.registrarUso(); contas.reaberturas++; contas.continuar++; }, true);
            }
        }
    }
    if (process.env.SEQUENCIAS_DE_USO) console.log(JSON.stringify(contas));
    assert.ok(contas.continuar > 0 && contas.reaberturas > contas.continuar, JSON.stringify(contas));
});
