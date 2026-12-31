import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as jsx from 'react/jsx-runtime';
import { carregarModulo } from '../../lib/acessos/teste-carregador.ts';
import { achar, carregarComponente, cssFalso, elementos, texto, tique, type Elemento } from './teste-componente.ts';

/**
 * Aviso de falta de uso e leitura periódica do menu (22/12/2026): AvisoSemUso, AdminShell e lib/http/uso-da-pagina.ts reais,
 * com relógio, temporizadores, eventos e <dialog> controlados pelo teste.
 */
type Uso = typeof import('../../lib/http/uso-da-pagina.ts');
type Evento = { isTrusted: boolean };
const SEG = 1000, MIN = 60 * SEG, INICIO = 1_800_000_000_000;
const g = globalThis as unknown as Record<string, unknown>;
const antes = { window: g.window, document: g.document, fetch: g.fetch, agora: Date.now, naPagina: performance.now };
test.after(() => { Object.assign(g, { window: antes.window, document: antes.document, fetch: antes.fetch }); Date.now = antes.agora; performance.now = antes.naPagina; });

/** Página com relógio próprio: `avancar` dispara os temporizadores na ordem; `suspender` só passa a hora. */
function pagina() {
    let agora = INICIO, proximo = 1;
    const temporizadores = new Map<number, { em: number; cada: number | null; fn: () => void }>();
    const ouvintes: Array<{ tipo: string; fn: (e: unknown) => void }> = [], armazenado = new Map<string, string>(), classes = new Set<string>(), idas: string[] = [];
    const registrar = (tipo: string, fn: (e: unknown) => void) => { ouvintes.push({ tipo, fn }); };
    const retirar = (tipo: string, fn: (e: unknown) => void) => { const i = ouvintes.findIndex((o) => o.tipo === tipo && o.fn === fn); if (i >= 0) ouvintes.splice(i, 1); };
    const campo = { nome: 'campo', isConnected: true, focus() { doc.activeElement = campo; } };
    const doc = { activeElement: campo as unknown, addEventListener: registrar, removeEventListener: retirar, documentElement: { classList: {
        toggle: (c: string, liga: boolean) => { if (liga) classes.add(c); else classes.delete(c); }, remove: (c: string) => { classes.delete(c); } } } };
    const agendar = (cada: boolean) => (fn: () => void, ms: number) => { temporizadores.set(proximo, { em: agora + ms, cada: cada ? ms : null, fn }); return proximo++; };
    const cancelar = (id: number) => { temporizadores.delete(id); };
    Date.now = () => agora;
    performance.now = () => agora - INICIO;
    g.document = doc;
    Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: { getItem: (k: string) => armazenado.get(k) ?? null, setItem: (k: string, v: string) => { armazenado.set(k, v); } } });
    g.window = { addEventListener: registrar, removeEventListener: retirar, setInterval: agendar(true), setTimeout: agendar(false), clearTimeout: cancelar, clearInterval: cancelar,
        location: { pathname: '/admin/atendimento', search: '', replace: (d: string) => { idas.push(d); } } };
    const uso = carregarModulo('lib/http/uso-da-pagina.ts', {}) as unknown as Uso;
    const avancar = (ms: number) => {
        const fim = agora + ms;
        for (;;) {
            const [id, t] = [...temporizadores].filter(([, x]) => x.em <= fim).sort((a, b) => a[1].em - b[1].em)[0] ?? [];
            if (!t) break;
            agora = Math.max(agora, t.em);
            if (t.cada === null) temporizadores.delete(id!); else t.em = agora + t.cada;
            t.fn();
        }
        agora = fim;
    };
    const emitir = (tipo: string, e: object = { isTrusted: true } satisfies Evento) => { for (const o of [...ouvintes]) if (o.tipo === tipo) o.fn({ type: tipo, ...e }); };
    return { uso, doc, campo, classes, idas, ouvintes, temporizadores, avancar, emitir, suspender: (ms: number) => { agora += ms; },
        /** Outra aba encerrada, com módulo e eventos próprios e o mesmo armazenamento. */
        abaB: () => {
            const janela = g.window as object;
            g.window = { ...janela, addEventListener() {}, removeEventListener() {} };
            const b = carregarModulo('lib/http/uso-da-pagina.ts', {}) as unknown as Uso;
            g.window = janela;
            b.acompanharUso(() => {});
            return b;
        },
        gravado: () => armazenado.get(uso.CHAVE_DO_USO),
        outraAba: () => { armazenado.set(uso.CHAVE_DO_USO, String(agora)); emitir('storage', { key: uso.CHAVE_DO_USO }); } };
}
type Pagina = ReturnType<typeof pagina>;

function montarAviso(p: Pagina, lerSessao: (semMarca: boolean) => Promise<boolean> = async () => true) {
    const c = carregarComponente('components/admin/AvisoSemUso.tsx', { '@/lib/http/uso-da-pagina': p.uso, './AvisoSemUso.module.css': cssFalso });
    const botao = { nome: 'botao' };
    const dialogo = { open: false, topo: 0, fechou: 0,
        showModal() { assert.equal(this.open, false, 'showModal com a janela aberta lança'); this.open = true; this.topo++; p.doc.activeElement = botao; },
        close() { this.open = false; this.fechou++; p.doc.activeElement = null; },
        contains: (x: unknown) => x === botao };
    const desenhar = () => {
        const arvore = c.render('default', { lerSessao });
        (elementos(arvore)[0].props.ref as { current: unknown }).current = dialogo;
        c.efeitos();
        return arvore;
    };
    const tela = () => { desenhar(); const arvore = desenhar(); return { arvore, aberto: dialogo.open, titulo: dialogo.open ? texto(elementos(arvore).find((e) => e.type === 'h2')) : null, opaco: p.classes.has('coberto') }; };
    const clicar = () => { (achar(tela().arvore, 'button').props.onClick as () => void)(); };
    tela();
    return { c, dialogo, tela, clicar };
}
const PERGUNTA = 'Você ainda está aí?', ENCERRADA = 'Sessão encerrada por falta de uso';
/** Gesto inteiro (apertar e soltar) e a espera de fechar. */
const gesto = (p: Pagina, tipo: 'pointer' | 'key' = 'pointer') => { p.emitir(`${tipo}down`); p.emitir(`${tipo}up`); p.avancar(250); };

test('27:59 nada; 28:00 a pergunta com contagem; 30:00 encerrada e opaca', () => {
    const p = pagina(), a = montarAviso(p);
    p.avancar(28 * MIN - SEG);
    assert.equal(a.tela().aberto, false);
    p.avancar(SEG);
    let t = a.tela();
    assert.deepEqual([t.titulo, t.opaco], [PERGUNTA, false]);
    assert.match(texto(t.arvore), /2:00/);
    p.avancar(61 * SEG);
    t = a.tela();
    assert.match(texto(t.arvore), /0:59/);
    p.avancar(59 * SEG - 1);
    assert.equal(a.tela().titulo, PERGUNTA);
    p.avancar(1);
    t = a.tela();
    assert.deepEqual([t.titulo, t.opaco], [ENCERRADA, true]);
    assert.doesNotMatch(texto(t.arvore), /\d:\d\d/);
    assert.equal(a.dialogo.topo, 1, 'a mesma janela segue aberta');
});

test('leitor de tela: a contagem fica fora; o título muda numa região anunciada', () => {
    const p = pagina(), a = montarAviso(p);
    p.avancar(28 * MIN);
    const { arvore } = a.tela();
    const [dialogo] = elementos(arvore);
    const contagem = elementos(arvore).find((e) => texto(e) === '2:00' && e.type === 'p')!;
    assert.equal(contagem.props['aria-hidden'], 'true');
    const regioes = elementos(arvore).filter((e) => e.props['aria-live'] || e.props.role);
    assert.deepEqual(regioes.map((e) => texto(e)), [PERGUNTA]);
    assert.equal(dialogo.props['aria-labelledby'], achar(arvore, 'h2').props.id);
    const descricao = elementos(arvore).find((e) => e.props.id === dialogo.props['aria-describedby'])!;
    assert.doesNotMatch(texto(descricao), /\d:\d\d/);
});

test('aos 28 min, qualquer uso fecha e o foco volta para onde estava', () => {
    for (const tipo of ['pointer', 'key'] as const) {
        const p = pagina(), a = montarAviso(p);
        p.avancar(28 * MIN);
        assert.equal(a.tela().aberto, true);
        gesto(p, tipo);
        assert.equal(a.tela().aberto, false, tipo);
        assert.equal(p.doc.activeElement, p.campo, 'foco devolvido');
    }
    for (const tipo of ['wheel', 'touchmove']) {
        const p = pagina(), a = montarAviso(p);
        p.avancar(28 * MIN);
        a.tela();
        p.emitir(tipo);
        p.avancar(250);
        assert.equal(a.tela().aberto, false, tipo);
    }
    const p = pagina(), a = montarAviso(p);
    p.avancar(28 * MIN);
    for (const tipo of ['scroll', 'focus', 'pointermove']) p.emitir(tipo);
    p.emitir('keydown', { isTrusted: false });
    p.avancar(SEG);
    assert.equal(a.tela().titulo, PERGUNTA, 'scroll, foco, mouse e evento de script não fecham');
});

test('a janela só fecha depois de soltar: o resto do gesto não chega à tela de baixo', () => {
    const p = pagina(), a = montarAviso(p);
    p.avancar(28 * MIN);
    a.tela();
    p.emitir('keydown');
    p.avancar(3 * SEG);
    assert.equal(a.tela().aberto, true, 'tecla ainda apertada');
    p.emitir('keyup');
    p.avancar(249);
    assert.equal(a.tela().aberto, true);
    p.avancar(1);
    assert.equal(a.tela().aberto, false);
});

test('aos 30 min, uso comum não fecha nem conta; uso de outra aba fecha', () => {
    const p = pagina(), a = montarAviso(p);
    p.avancar(30 * MIN);
    a.tela();
    for (const tipo of ['pointer', 'key'] as const) gesto(p, tipo);
    p.emitir('wheel');
    p.avancar(5 * SEG);
    let t = a.tela();
    assert.deepEqual([t.titulo, t.opaco], [ENCERRADA, true]);
    assert.equal(p.uso.leituraSemUso(), true);
    p.outraAba();
    p.avancar(250);
    t = a.tela();
    assert.deepEqual([t.aberto, t.opaco], [false, false]);
    assert.equal(p.doc.activeElement, p.campo);
});

test('aos 28 min, uso de outra aba também fecha', () => {
    const p = pagina(), a = montarAviso(p);
    p.avancar(29 * MIN);
    a.tela();
    p.outraAba();
    p.avancar(250);
    assert.equal(a.tela().aberto, false);
});

test('computador suspenso: ao acordar com mais de 30 min já aparece encerrada, antes do próximo segundo', () => {
    for (const evento of ['visibilitychange', 'focus', 'pageshow', 'pointerdown']) {
        const p = pagina(), a = montarAviso(p);
        p.avancar(MIN);
        p.suspender(3 * 60 * MIN);
        p.emitir(evento);
        const t = a.tela();
        assert.deepEqual([t.titulo, t.opaco], [ENCERRADA, true], evento);
    }
});

test('"Continuar" aos 28 e aos 30 min: uma leitura só; aceita, fecha', async () => {
    for (const minutos of [28, 30]) {
        const p = pagina();
        const chamadas: Array<[boolean, boolean]> = [];
        let responder!: (v: boolean) => void;
        const a = montarAviso(p, (semMarca) => { chamadas.push([semMarca, p.uso.leituraSemUso()]); return new Promise((r) => { responder = r; }); });
        p.avancar(minutos * MIN);
        a.tela();
        p.emitir('pointerdown');
        p.emitir('pointerup');
        a.clicar();
        a.clicar();
        // Aos 28 min o uso já foi registrado; aos 30 a página segue sem uso, e só esta leitura sai sem a marca.
        assert.deepEqual(chamadas, [minutos === 30 ? [true, true] : [false, false]]);
        p.avancar(2 * SEG);
        let t = a.tela();
        assert.equal(t.aberto, true, 'espera a resposta');
        assert.equal(t.opaco, minutos === 30);
        assert.equal(achar(t.arvore, 'button').props['aria-disabled'], true);
        responder(true);
        await tique();
        p.avancar(250);
        t = a.tela();
        assert.deepEqual([t.aberto, t.opaco], [false, false], `${minutos} min`);
        assert.equal(p.doc.activeElement, p.campo);
    }
});

test('"Continuar" sem a sessão confirmada (recusa, falha ou demora): segue opaca, uso comum não fecha, e dá para tentar de novo', async () => {
    const respostas: Array<() => Promise<boolean>> = [async () => false, async () => { throw new Error('rede'); }, () => new Promise(() => {}), async () => true];
    const p = pagina(), a = montarAviso(p, () => respostas.shift()!());
    p.avancar(30 * MIN);
    for (let i = 0; i < 3; i++) {
        a.clicar();
        await tique();
        p.avancar(15 * SEG);
        await tique();
        gesto(p);
        const t = a.tela();
        assert.deepEqual([t.titulo, t.opaco], [ENCERRADA, true], `tentativa ${i}`);
        assert.match(texto(t.arvore), /Não foi possível confirmar a sessão/);
        assert.equal(achar(t.arvore, 'button').props['aria-disabled'], false);
        assert.equal(p.uso.leituraSemUso(), true);
    }
    a.clicar();
    await tique();
    p.avancar(250);
    assert.equal(a.tela().aberto, false);
});

test('encerrada: Esc não fecha, e outra janela aberta por cima perde o topo', () => {
    const p = pagina(), a = montarAviso(p);
    p.avancar(30 * MIN);
    const [dialogo] = elementos(a.tela().arvore);
    let evitou = false;
    (dialogo.props.onCancel as (e: object) => void)({ preventDefault: () => { evitou = true; } });
    assert.equal(evitou, true);
    a.dialogo.close(); // segundo Esc: o navegador fecha mesmo assim
    (dialogo.props.onClose as () => void)();
    assert.equal(a.dialogo.open, true);
    const topo = a.dialogo.topo;
    p.avancar(3 * SEG);
    assert.equal(a.dialogo.topo, topo, 'com o foco na janela, nada muda');
    p.doc.activeElement = null;
    p.avancar(SEG);
    assert.deepEqual([a.dialogo.open, a.dialogo.topo], [true, topo + 1]);
});

test('fora da tela: nada fica ligado, a cobertura sai e o uso comum volta a contar', () => {
    const p = pagina();
    const ligados = p.ouvintes.length;
    const a = montarAviso(p);
    p.avancar(30 * MIN);
    assert.equal(a.tela().opaco, true);
    a.c.desmontar();
    assert.equal(p.classes.size, 0);
    assert.equal(p.temporizadores.size, 0);
    assert.equal(p.ouvintes.length, ligados);
    p.emitir('keydown');
    assert.equal(p.uso.leituraSemUso(), false);
});

test('CSS da encerrada: fundo opaco na janela inteira e o resto da página invisível', () => {
    const css = readFileSync('components/admin/AvisoSemUso.module.css', 'utf8');
    assert.match(css, /\.aviso\[data-encerrada=true\] \{[^}]*width: 100%;[^}]*height: 100dvh;[^}]*background: #090D1B; \}/);
    assert.match(css, /\.aviso\[data-encerrada=true\]::backdrop \{ background: #090D1B; \}/);
    assert.match(css, /\.coberto body \*:not\(\.aviso, \.aviso \*\) \{ visibility: hidden !important; \}/);
});

for (const desfecho of ['aceita', 'recusada', 'rede', 'prazo'] as const) test(`tela opaca, tecla 6 s depois do "Continuar" e resposta pendente: ${desfecho}, em duas abas`, async () => {
    const p = pagina();
    let resolver!: (v: boolean) => void, rejeitar!: (e: Error) => void;
    const a = montarAviso(p, () => new Promise((r, x) => { resolver = r; rejeitar = x; }));
    const b = p.abaB();
    p.avancar(30 * MIN);
    a.tela();
    const gravado = p.gravado();
    const intactas = (quando: string) => {
        assert.equal(p.gravado(), gravado, `${quando}: nada gravado`);
        assert.equal(p.uso.leituraSemUso(), true, `${quando}: as outras leituras seguem marcadas`);
        assert.equal(p.uso.situacaoDoUso().fase, 'encerrada', quando);
        assert.equal(b.situacaoDoUso().fase, 'encerrada', `${quando}: a outra aba`);
        assert.deepEqual([a.tela().titulo, a.tela().opaco], [ENCERRADA, true], quando);
    };
    p.emitir('pointerdown');
    p.emitir('pointerup');
    a.clicar();
    intactas('depois do clique');
    p.avancar(6 * SEG);
    gesto(p, 'key');
    p.avancar(5 * SEG);
    intactas('tecla com a resposta pendente');
    if (desfecho === 'aceita') resolver(true);
    if (desfecho === 'recusada') resolver(false);
    if (desfecho === 'rede') rejeitar(new TypeError('Failed to fetch'));
    if (desfecho === 'prazo') p.avancar(4 * SEG);
    await tique();
    if (desfecho === 'aceita') {
        assert.notEqual(p.gravado(), gravado);
        assert.equal(b.situacaoDoUso().fase, 'em-uso');
        p.avancar(250);
        assert.equal(a.tela().aberto, false);
        return;
    }
    gesto(p, 'key');
    p.avancar(6 * SEG);
    intactas('depois do desfecho');
    assert.match(texto(a.tela().arvore), /Não foi possível confirmar a sessão/);
    resolver(true); // resposta atrasada
    await tique();
    p.avancar(6 * SEG);
    intactas('resposta atrasada');
});

test('uso de outra aba durante a conferência que falha: esta aba reabre por ele', async () => {
    const p = pagina();
    let resolver!: (v: boolean) => void;
    const a = montarAviso(p, () => new Promise((r) => { resolver = r; }));
    p.avancar(30 * MIN);
    a.clicar();
    p.outraAba();
    resolver(false);
    await tique();
    p.avancar(250);
    assert.equal(a.tela().aberto, false);
});

test('"Continuar" aos 28 min acionado sem gesto (leitor de tela): registra o uso antes da leitura', async () => {
    const p = pagina();
    const marcas: boolean[] = [];
    const a = montarAviso(p, async () => { marcas.push(p.uso.leituraSemUso()); return true; });
    p.avancar(28 * MIN);
    a.tela();
    a.clicar();
    assert.deepEqual(marcas, [false]);
    await tique();
    p.avancar(250);
    assert.equal(a.tela().aberto, false);
});

// ---------------------------------------------------------------- AdminShell

const marcaDe = (nome: string) => Object.assign(function Marca() { return null; }, { displayName: nome });
const contextoFalso = () => ({ Provider: function Provider(p: { children?: unknown }) { return p.children; } });

function montarShell(p: Pagina, opcoes: { vitrine?: boolean; caminho?: string } = {}) {
    const Aviso = marcaDe('AvisoSemUso'), telaInteira = contextoFalso();
    const pedidos: Array<string | null> = [];
    const estado = { usuario: 'u1' as string | null, rede: true, status: 200 };
    g.fetch = async (url: string, init: RequestInit) => {
        assert.equal(url, '/api/admin/autenticacao');
        pedidos.push(new Headers(init.headers).get('x-kidmais-sem-uso'));
        if (!estado.rede) throw new TypeError('Failed to fetch');
        if (estado.status !== 200) return { status: estado.status, json: async () => ({ ok: false, erro: 'x' }) };
        return { status: 200, json: async () => ({ ok: true, data: estado.usuario ? { usuarioId: estado.usuario, nome: 'Ana', sessaoId: 's1', csrf: 'c', recursos: {}, comercial: { nivel: 'ATIVO' },
            contexto: { empresas: [{ id: 'e1', nome: 'Buffet', papel: 'X' }], empresaAtual: { id: 'e1', nome: 'Buffet' }, gestaoNaEmpresa: true, plataforma: false, desenvolvedor: false, selecaoNecessaria: false } } : { usuarioId: null, csrf: 'c' } }) };
    };
    const rotas: string[] = [];
    const roteador = { replace: (d: string) => { rotas.push(d); }, push() {} };
    const caminho = opcoes.caminho ?? '/admin/atendimento';
    const shell = carregarComponente('components/admin/AdminShell.tsx', {
        'next/navigation': { usePathname: () => caminho, useRouter: () => roteador },
        'next/link': { default: marcaDe('Link') },
        '@/lib/http/admin-fetch': { adminFetch: async () => ({}), trocarEmpresaAtiva: async () => ({}) },
        '@/lib/http/contexto-empresa-cliente': { encerrarBuscasDaAba() {}, marcaDaSessao: () => 0, registrarContextoEmpresa: () => true, reiniciarContextoEmpresa() {}, saidaDaSessaoEmAndamento: () => false, sessaoObsoletaDesde: () => false },
        '@/lib/enderecos/cliente': { conferirLeituraDaSessao: async (l: { resposta?: { json: () => unknown }; erro?: unknown }) => { if (!l.resposta) throw l.erro; return l.resposta.json(); }, enderecoFinal: () => false },
        './shell.module.css': cssFalso, './tokens.module.css': cssFalso, './admin.module.css': cssFalso,
        './AdminIcon': { AdminIcon: marcaDe('AdminIcon') },
        '@/lib/admin/navegacao': { itemAtivo: () => false, itensNavegacao: () => [] },
        './sair': { lembrarCsrf() {}, sairDaSessao: async () => {} },
        './PermissoesAdmin': { PermissoesAdminContext: contextoFalso() },
        './tela-inteira': { TelaInteiraContext: telaInteira },
        './inteligencia/PerguntarKidmais': { BotaoPerguntarKidmais: marcaDe('B'), PerguntarKidmaisProvider: marcaDe('P') },
        './LogoEmpresa': { default: marcaDe('LogoEmpresa'), LogoEmpresaContext: contextoFalso(), MarcaEmpresa: marcaDe('MarcaEmpresa'), useLogoEmpresa: () => null },
        './AvisoContexto': { default: marcaDe('AvisoContexto') }, './AvisoSemUso': { default: Aviso }, '@/lib/http/uso-da-pagina': p.uso,
        './AvisoComercial': { default: marcaDe('AvisoComercial') }, './ExportacaoDados': { ExportacaoEmpresasSuspensas: marcaDe('E') },
        '@/lib/suporte/rota': { ROTA_AJUDA: '/admin/ajuda' }, '@/lib/suporte/ajuda-da-tela': { artigoDaRota: () => null, rotaDaAjuda: () => false },
        '@/lib/financeiro/calculos': { hojeBrasilia: () => '2026-12-22' }, './ajuda/CodigoSuporte': { EmpresaSuporteContext: contextoFalso() },
        './AssistenteAgenda': { AssistenteAgendaPendente: marcaDe('A') },
        '@/lib/http/retorno-login': { CONSENTIMENTO_MCP: '/admin/conexoes-ia/autorizar', loginDestaPagina: () => '/admin/login' },
    });
    const props = { children: jsx.jsx('main', { id: 'dados' }), ...(opcoes.vitrine ? { vitrine: { nome: 'Vitrine', caminho } } : {}) };
    const desenhar = async () => { shell.render('default', props); shell.efeitos(); for (let i = 0; i < 5; i++) await tique(); return shell.render('default', props); };
    const aviso = (arvore: unknown) => elementos(arvore).find((e) => e.type === Aviso) as Elemento | undefined;
    /** O que a tela filha recebe para pedir a tela inteira. */
    const acionador = (arvore: unknown) => elementos(arvore).find((e) => e.type === telaInteira.Provider)!.props.value as (ativa: boolean) => void;
    return { pedidos, estado, rotas, desenhar, aviso, acionador };
}

test('menu: a leitura de 15 s leva a marca depois de 60 s sem uso, com o Atendimento aberto; com uso, não leva', async () => {
    const p = pagina(), s = montarShell(p);
    await s.desenhar();
    assert.deepEqual(s.pedidos, [null]);
    p.avancar(MIN);
    assert.deepEqual(s.pedidos, [null, null, null, null, '1'], '0, 15, 30, 45 e 60 s');
    p.emitir('focus');
    assert.equal(s.pedidos.at(-1), '1', 'voltar à janela não é uso');
    p.emitir('keydown');
    p.avancar(15 * SEG);
    assert.equal(s.pedidos.at(-1), null);
    await tique();
});

test('aviso só no painel com sessão carregada: nem na vitrine, nem no login, nem antes da sessão', async () => {
    const p = pagina();
    const painel = montarShell(p);
    const arvore = await painel.desenhar();
    assert.ok(painel.aviso(arvore));
    const vitrine = montarShell(p, { vitrine: true }), login = montarShell(p, { caminho: '/admin/login' }), semSessao = montarShell(p);
    assert.equal(vitrine.aviso(await vitrine.desenhar()), undefined);
    assert.equal(login.aviso(await login.desenhar()), undefined);
    semSessao.estado.usuario = null;
    assert.equal(semSessao.aviso(await semSessao.desenhar()), undefined);
});

test('"Continuar" usa a leitura do painel: aceita diz true; recusada ou sem resposta vai ao login e não diz', async () => {
    const p = pagina(), s = montarShell(p);
    const ler = s.aviso(await s.desenhar())!.props.lerSessao as (semMarca: boolean) => Promise<boolean>;
    p.avancar(2 * MIN);
    s.pedidos.length = 0;
    assert.equal(await ler(true), true);
    assert.deepEqual(s.pedidos, [null], 'a do botão sai sem a marca');
    p.emitir('focus');
    assert.deepEqual(s.pedidos, [null, '1'], 'a seguinte volta a levar');
    assert.equal(await ler(false), true);
    assert.equal(s.pedidos.at(-1), '1');
    assert.deepEqual([p.idas, s.rotas], [[], []]);
    s.estado.rede = false;
    assert.equal(await ler(true), false);
    assert.deepEqual(s.rotas, ['/admin/login']);
    Object.assign(s.estado, { rede: true, usuario: null });
    assert.equal(await ler(true), false);
    assert.deepEqual(p.idas, ['/admin/login']);
    assert.equal(s.aviso(await s.desenhar()), undefined, 'a tela com dados sai');
});

test('tela inteira (porta da festa): sem menu por cima; internet que cai e sistema fora não levam ao login; sessão encerrada leva', async () => {
    const p = pagina(), s = montarShell(p);
    let arvore = await s.desenhar();
    const partes = () => { const de = (t: string) => elementos(arvore).filter((e) => (e.type as { displayName?: string })?.displayName === t).length;
        return [elementos(arvore).find((e) => e.type === 'aside')!.props.hidden, elementos(arvore).filter((e) => e.props['aria-controls'] === 'menu-admin').length, de('AvisoComercial'), de('A'), elementos(arvore).filter((e) => e.props.id === 'dados').length]; };
    assert.deepEqual(partes(), [false, 1, 1, 1, 1]);
    s.acionador(arvore)(true);
    arvore = await s.desenhar();
    assert.deepEqual(partes(), [true, 0, 0, 0, 1], 'só a tela da porta');
    const ler = s.aviso(arvore)!.props.lerSessao as (semMarca: boolean) => Promise<boolean>;
    s.estado.rede = false;
    assert.equal(await ler(true), false);
    Object.assign(s.estado, { rede: true, status: 503 });
    assert.equal(await ler(true), false);
    assert.deepEqual([s.rotas, p.idas], [[], []]);
    s.estado.status = 401;
    assert.equal(await ler(true), false);
    assert.deepEqual(p.idas, ['/admin/login']);
    // Fora dela, tudo volta a ser como antes.
    const outro = montarShell(p); arvore = await outro.desenhar();
    outro.acionador(arvore)(true); outro.acionador(await outro.desenhar())(false); arvore = await outro.desenhar();
    assert.deepEqual(partes(), [false, 1, 1, 1, 1]);
    outro.estado.status = 503;
    await (outro.aviso(arvore)!.props.lerSessao as (semMarca: boolean) => Promise<boolean>)(true);
    assert.deepEqual(p.idas, ['/admin/login', '/admin/login']);
});
