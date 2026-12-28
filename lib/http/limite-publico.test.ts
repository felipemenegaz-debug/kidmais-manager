import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { carregarModulo } from '../acessos/teste-carregador.ts';

type Limitador = { verificar(origem: string, grupo: 'LEITURA' | 'PEDIDO', empresa?: string | null): number | null; protocolo(origem: string | null, site: string): number | null; cadastroDeEquipe(origem: string | null, empresaId: string): number | null };
const { criarLimitador } = carregarModulo('lib/http/limite-publico.ts', {}) as { criarLimitador(agora: () => number, maximoEntidades?: number): Limitador };

test('leitura: 120 por minuto por origem; outra origem não é afetada; libera na janela seguinte', () => {
    let agora = 0;
    const l = criarLimitador(() => agora);
    for (let i = 0; i < 120; i++) assert.equal(l.verificar('1.1.1.1', 'LEITURA'), null);
    const espera = l.verificar('1.1.1.1', 'LEITURA');
    assert.ok(espera !== null && espera > 0 && espera <= 60);
    assert.equal(l.verificar('2.2.2.2', 'LEITURA'), null);
    agora = 60_000;
    assert.equal(l.verificar('1.1.1.1', 'LEITURA'), null);
});

test('pedido: 10 por hora por origem e 60 por hora por endereço de empresa; leitura e pedido têm baldes separados', () => {
    const l = criarLimitador(() => 0);
    for (let i = 0; i < 10; i++) assert.equal(l.verificar('1.1.1.1', 'PEDIDO', 'buffet-a'), null);
    assert.ok(l.verificar('1.1.1.1', 'PEDIDO', 'buffet-a')! > 0);
    assert.equal(l.verificar('1.1.1.1', 'LEITURA'), null);
    const m = criarLimitador(() => 0);
    for (let i = 0; i < 60; i++) assert.equal(m.verificar(`10.0.0.${i}`, 'PEDIDO', 'buffet-a'), null);
    assert.ok(m.verificar('10.0.1.1', 'PEDIDO', 'buffet-a')! > 0, 'teto por empresa');
    assert.equal(m.verificar('10.0.1.1', 'PEDIDO', 'buffet-b'), null, 'outra empresa não é afetada');
});

test('rotas públicas aplicam o limite antes de qualquer leitura do pedido ou do banco', () => {
    const rotas: Array<[string, string, string]> = [
        ['app/api/fechamentos/pacotes/route.ts', 'GET', 'LEITURA'], ['app/api/fechamentos/catalogo/route.ts', 'GET', 'LEITURA'],
        ['app/api/fechamentos/adicionais/route.ts', 'GET', 'LEITURA'], ['app/api/fechamentos/cotacao/route.ts', 'POST', 'LEITURA'],
        ['app/api/disponibilidade/route.ts', 'GET', 'LEITURA'], ['app/api/fechamentos/route.ts', 'POST', 'PEDIDO'],
    ];
    for (const [arquivo, metodo, grupo] of rotas) {
        const fonte = readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n');
        assert.match(fonte, new RegExp(`export const ${metodo} = rota\\("[^"]+", async function ${metodo}\\(request: NextRequest\\) \\{\\n  const limite = await limitarPublico\\(request, "${grupo}"\\);\\n  if \\(limite\\) return limite;`), arquivo);
    }
});

test('sem origem confiável: nunca o teto de um IP para todos; baldes por empresa com teto 10×; PEDIDO mantém o teto por empresa', () => {
    const l = criarLimitador(() => 0) as unknown as { verificar(origem: string | null, grupo: 'LEITURA' | 'PEDIDO' | 'IDENTIDADE', empresa?: string | null): number | null };
    for (let i = 0; i < 10; i++) assert.equal(l.verificar(null, 'PEDIDO', 'buffet-a'), null);
    assert.equal(l.verificar(null, 'PEDIDO', 'buffet-a'), null, 'o 11º pedido sem origem na mesma empresa passa');
    assert.equal(l.verificar(null, 'PEDIDO', 'buffet-b'), null, 'outra empresa não é afetada');
    for (let i = 0; i < 49; i++) l.verificar(null, 'PEDIDO', 'buffet-a');
    assert.ok(l.verificar(null, 'PEDIDO', 'buffet-a')! > 0, 'teto por empresa (60/h) continua contra abuso');
    assert.equal(l.verificar(null, 'PEDIDO', 'buffet-b'), null);
    assert.equal(l.verificar('1.1.1.1', 'PEDIDO', 'buffet-b'), null, 'origem conhecida tem balde próprio');
    for (let i = 0; i < 1200; i++) assert.equal(l.verificar(null, 'LEITURA', 'buffet-c'), null);
    assert.ok(l.verificar(null, 'LEITURA', 'buffet-c')! > 0, 'leitura sem origem: 1200/min por empresa');
    assert.equal(l.verificar(null, 'LEITURA', 'buffet-d'), null);
    for (let i = 0; i < 200; i++) assert.equal(l.verificar(null, 'IDENTIDADE'), null);
    assert.ok(l.verificar(null, 'IDENTIDADE')! > 0, 'identidade sem origem e sem empresa: teto global alto (200/h)');
});

type Carregar = (limite: number) => Promise<Array<{ codigo: string; id: string }>>;
type Registro = {
    confirmarEmpresaPublica(c: string, id: string): void;
    empresaPublicaConfirmada(c: string | null): string | null;
    idDaEmpresaPublica(c: string, carregar: Carregar, agora?: number): Promise<string | null>;
    INTERVALO_CARGA_MS: number;
    CAPACIDADE_EMPRESAS_CONFIRMADAS: number;
};
/** Instância nova dos módulos reais (equivale a um processo recém-iniciado: registro vazio). */
function carregarReal() {
    const json = (body: unknown, init?: { status?: number; headers?: Record<string, string> }) => new Response(JSON.stringify(body), { status: init?.status ?? 200, headers: init?.headers });
    const cache = new Map<string, Record<string, unknown>>();
    const registro = carregarModulo('lib/http/empresas-publicas.ts', {}, cache) as unknown as Registro;
    const mod = carregarModulo('lib/http/limite-publico.ts', { 'next/server': { NextResponse: { json } } }, cache) as { limitarPublico(r: unknown, g: string, carregar?: Carregar): Promise<Response | null> };
    return { ...mod, ...registro };
}
/** Carga sintética das empresas ATIVAS, contando as chamadas. */
function cargaDe(ativas: Record<string, string>) {
    const carga = Object.assign(async () => { carga.chamadas += 1; return Object.entries(ativas).map(([codigo, id]) => ({ codigo, id })); }, { chamadas: 0 });
    return carga;
}
async function comAmbiente(env: Record<string, string | undefined>, corpo: () => Promise<void>) {
    const anterior = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    try { await corpo(); } finally {
        for (const [k, v] of Object.entries(anterior)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
}
const pedidoPublico = (empresa: string | null, cabecalhos: Record<string, string> = { 'x-forwarded-for': '177.10.20.30, 104.23.190.11' }) => ({
    headers: { get: (n: string) => cabecalhos[n] ?? null }, url: `https://k.example/api/fechamentos${empresa === null ? '' : `?empresa=${empresa}`}`,
});
const SEM_ORIGEM = { RENDER: 'true', ORIGEM_CLIENTE_BORDA: undefined };
const COM_BORDA = { RENDER: 'true', ORIGEM_CLIENTE_BORDA: 'render-cloudflare-sobrescreve' };

test('limitarPublico real (reprodução da revisão): 10 PEDIDO de A sem CF não dão 429 ao primeiro de B, nem em outra empresa', async () => {
    const { limitarPublico } = carregarReal();
    const carga = cargaDe({ 'buffet-a': 'id-a', 'buffet-b': 'id-b' });
    await comAmbiente(SEM_ORIGEM, async () => {
        for (let i = 0; i < 10; i++) assert.equal(await limitarPublico(pedidoPublico('buffet-a'), 'PEDIDO', carga), null);
        assert.equal(await limitarPublico(pedidoPublico('buffet-a', { 'x-forwarded-for': '189.6.16.247, 104.23.190.11' }), 'PEDIDO', carga), null, 'B na mesma empresa');
        assert.equal(await limitarPublico(pedidoPublico('buffet-b', { 'x-forwarded-for': '189.6.16.247, 104.23.190.11' }), 'PEDIDO', carga), null, 'B em outra empresa');
    });
});

test('P2-R3-1/P2-R4-1: processo recém-iniciado, 20.000 códigos inventados saturam o balde comum — empresa legítima nunca vista e origem nova seguem', async () => {
    const { limitarPublico, empresaPublicaConfirmada } = carregarReal(); // registro vazio: como depois de reinício/deploy
    const carga = cargaDe({ 'buffet-b': 'id-b' });
    await comAmbiente(SEM_ORIGEM, async () => {
        let limitados = 0;
        for (let i = 0; i < 20_000; i++) limitados += await limitarPublico(pedidoPublico(`codigo-falso-${i}`), 'IDENTIDADE', carga) ? 1 : 0;
        assert.equal(limitados, 20_000 - 200, 'inventados dividem UM balde (200/h): a proteção contra abuso continua');
        for (let i = 0; i < 1_300; i++) await limitarPublico(pedidoPublico(`leitura-falsa-${i}`), 'LEITURA', carga);
        for (let i = 0; i < 120; i++) await limitarPublico(pedidoPublico(`pedido-falso-${i}`), 'PEDIDO', carga);
        assert.equal(carga.chamadas, 1, '21.420 códigos desconhecidos custaram UMA carga (intervalo de 30 s), nenhuma consulta por código');
        assert.equal(empresaPublicaConfirmada('buffet-b'), 'id-b', 'a carga reconheceu a empresa legítima sem visita à página');
        for (const grupo of ['IDENTIDADE', 'LEITURA', 'PEDIDO'])
            assert.equal(await limitarPublico(pedidoPublico('buffet-b'), grupo, carga), null, `empresa legítima (nunca vista neste processo) em ${grupo}`);
        assert.equal(await limitarPublico(pedidoPublico(null), 'IDENTIDADE', carga), null, 'endereço padrão tem balde próprio');
    });
    await comAmbiente(COM_BORDA, async () => {
        const origemNova = { 'x-forwarded-for': '189.6.16.247, 104.23.190.11', 'cf-connecting-ip': '189.6.16.247' };
        for (let i = 0; i < 10; i++)
            for (let j = 0; j < 10; j++) await limitarPublico(pedidoPublico(`outro-falso-${i}-${j}`, { 'x-forwarded-for': `8.8.${i}.1, 104.23.190.11`, 'cf-connecting-ip': `8.8.${i}.1` }), 'PEDIDO', carga);
        for (const grupo of ['IDENTIDADE', 'LEITURA', 'PEDIDO'])
            assert.equal(await limitarPublico(pedidoPublico('buffet-b', origemNova), grupo, carga), null, `origem confiável nova em ${grupo} (PEDIDO_EMPRESA da B não é o comum)`);
    });
});

test('P2-R4-1: depois de sair do registro (capacidade), a empresa volta pela carga antes de ser cobrada; intervalo, formato e falha da carga', async () => {
    const { idDaEmpresaPublica, confirmarEmpresaPublica, empresaPublicaConfirmada, INTERVALO_CARGA_MS, CAPACIDADE_EMPRESAS_CONFIRMADAS } = carregarReal();
    const carga = cargaDe({ 'buffet-b': 'id-b' });
    let t = 1_000_000;
    assert.equal(await idDaEmpresaPublica('buffet-b', carga, t), 'id-b');
    for (let i = 0; i <= CAPACIDADE_EMPRESAS_CONFIRMADAS; i++) confirmarEmpresaPublica(`outra-${i}`, `id-${i}`);
    assert.equal(empresaPublicaConfirmada('buffet-b'), null, 'saiu do registro');
    assert.equal(await idDaEmpresaPublica('buffet-b', carga, t + 1), null, 'dentro do intervalo, sem nova consulta');
    assert.equal(carga.chamadas, 1);
    t += INTERVALO_CARGA_MS;
    assert.equal(await idDaEmpresaPublica('buffet-b', carga, t), 'id-b', 'intervalo vencido: a carga a traz de volta');
    assert.equal(carga.chamadas, 2);
    for (const ruim of ['A', 'x', 'buffet_a', '../a', 'a'.repeat(70), 'invalido_1'])
        assert.equal(await idDaEmpresaPublica(ruim, carga, t + 10 * INTERVALO_CARGA_MS), null, ruim);
    assert.equal(carga.chamadas, 2, 'formato inválido nunca consulta');
    const falha = Object.assign(async () => { throw new Error('banco fora'); }, {});
    const novo = carregarReal();
    assert.equal(await novo.idDaEmpresaPublica('buffet-c', falha, t), null, 'falha da carga: desconhecido, sem lançar');
});

test('limitador: chaves só canônicas — pedidos não confirmados ocupam um balde; com origem, um por IP e um teto comum', async () => {
    const l = criarLimitador(() => 0) as unknown as { verificar(o: string | null, g: string, e?: string | null): number | null; tamanho(): number };
    for (let i = 0; i < 1000; i++) l.verificar(null, 'IDENTIDADE', 'empresa-nao-confirmada');
    assert.equal(l.tamanho(), 1, 'mil pedidos não confirmados: um balde');
    for (let i = 0; i < 5; i++) l.verificar(`8.8.8.${i}`, 'PEDIDO', 'empresa-nao-confirmada');
    assert.equal(l.tamanho(), 5 + 1, 'cinco IPs + a MESMA entrada das não confirmadas (contadores juntos)');
    const fonte = readFileSync('lib/http/limite-publico.ts', 'utf8');
    assert.match(fonte, /verificar\(origem, grupo, await chaveDaEmpresaPublica\(/, 'limitarPublico só passa a chave canônica');
});

test('formulário do site: slug inventado não cria balde — o site é resolvido antes e o limite conta pelo id do site', () => {
    const fonte = readFileSync('app/api/publico/marketing/[slug]/contato/route.ts', 'utf8');
    const resolve = fonte.indexOf('await sitePublicoPorSlug(db(), slug)'), limita = fonte.indexOf('limitador.verificar(');
    assert.ok(resolve > 0 && limita > resolve, 'resolve o site antes de limitar');
    assert.ok(fonte.includes('limitador.verificar(ipDaRequisicao(request), "PEDIDO", ' + String.fromCharCode(96) + 'site:' + '$' + '{site.siteId}' + String.fromCharCode(96) + ')'));
    assert.ok(!fonte.includes('site:' + '$' + '{slug'), 'nunca o slug bruto na chave');
});

test('P2-R5-1: com o registro cheio (20.000 empresas usando os três grupos e o teto de PEDIDO), a empresa seguinte segue em todos, inclusive PEDIDO com IP novo', () => {
    const t = 0;
    const l = criarLimitador(() => t) as unknown as { verificar(o: string | null, g: string, e?: string | null): number | null; tamanho(): number };
    const { CAPACIDADE_EMPRESAS_CONFIRMADAS } = carregarModulo('lib/http/empresas-publicas.ts', {}) as { CAPACIDADE_EMPRESAS_CONFIRMADAS: number };
    for (let i = 0; i < CAPACIDADE_EMPRESAS_CONFIRMADAS; i++) {
        const empresa = `empresa:id-${i}`;
        for (const grupo of ['IDENTIDADE', 'LEITURA', 'PEDIDO']) assert.equal(l.verificar(null, grupo, empresa), null);
        const ip = Math.floor(i / 10); // 10 PEDIDO por IP: 2.000 IPs, longe do mapa de IPs
        assert.equal(l.verificar(`8.0.${ip >> 8}.${ip & 255}`, 'PEDIDO', empresa), null);
    }
    l.verificar(null, 'IDENTIDADE', null);
    l.verificar(null, 'IDENTIDADE', 'empresa-nao-confirmada');
    const nova = 'empresa:id-nova';
    for (const grupo of ['IDENTIDADE', 'LEITURA', 'PEDIDO']) assert.equal(l.verificar(null, grupo, nova), null, `empresa nova em ${grupo} sem origem`);
    assert.equal(l.verificar('189.6.16.247', 'PEDIDO', nova), null, 'PEDIDO com IP confiável novo');
    assert.equal(l.tamanho(), CAPACIDADE_EMPRESAS_CONFIRMADAS + 3 + CAPACIDADE_EMPRESAS_CONFIRMADAS / 10 + 1, 'uma entrada por empresa (não três) + endereço padrão, não confirmadas e a nova + os IPs');
    // As cotas vigentes continuam: a empresa 0 já usou 2 de 60 no teto de PEDIDO (um sem origem, um com IP); 58 a mais
    // passam e a seguinte não.
    for (let i = 0; i < 58; i++) assert.equal(l.verificar(`9.0.0.${i}`, 'PEDIDO', 'empresa:id-0'), null);
    assert.ok(l.verificar('9.0.1.1', 'PEDIDO', 'empresa:id-0')! > 0, 'teto de PEDIDO por empresa preservado');
});

test('P2-R5-1: o limite de entradas vem do registro (2× + folga) e, cheio de entradas vigentes, recusa a nova sem apagar cotas', () => {
    const mod = carregarModulo('lib/http/limite-publico.ts', { 'next/server': { NextResponse: { json: () => null } } }) as { MAXIMO_ENTIDADES: number };
    const { CAPACIDADE_EMPRESAS_CONFIRMADAS } = carregarModulo('lib/http/empresas-publicas.ts', {}) as { CAPACIDADE_EMPRESAS_CONFIRMADAS: number };
    assert.equal(mod.MAXIMO_ENTIDADES, 2 * CAPACIDADE_EMPRESAS_CONFIRMADAS + 64);
    let t = 0;
    const l = criarLimitador(() => t, 3) as unknown as { verificar(o: string | null, g: string, e?: string | null): number | null };
    for (const e of ['a', 'b', 'c']) assert.equal(l.verificar(null, 'LEITURA', e), null);
    assert.ok(l.verificar(null, 'LEITURA', 'd')! > 0, 'cheio de entradas vigentes: fail-closed só para a nova');
    assert.equal(l.verificar(null, 'LEITURA', 'a'), null, 'as existentes seguem com a cota delas');
    t = 60_000;
    assert.equal(l.verificar(null, 'LEITURA', 'd'), null, 'janela vencida: entradas vencidas saem e a nova entra');
});

test('P3-R5-2: carga no teto de 20.000 fica marcada e avisada uma vez, sem dado de empresa', async () => {
    const reg = carregarModulo('lib/http/empresas-publicas.ts', {}) as {
        idDaEmpresaPublica(c: string, carregar: (limite: number) => Promise<Array<{ codigo: string; id: string }>>, agora?: number): Promise<string | null>;
        estadoDaCarga(): { noTeto: boolean; capacidade: number };
        INTERVALO_CARGA_MS: number;
    };
    const avisos: string[] = [];
    const original = console.warn;
    console.warn = (m: string) => { avisos.push(m); };
    try {
        const cheia = async (limite: number) => Array.from({ length: limite }, (_, i) => ({ codigo: `empresa-${String(i).padStart(5, '0')}`, id: `id-${i}` }));
        assert.equal(reg.estadoDaCarga().noTeto, false);
        assert.equal(await reg.idDaEmpresaPublica('zz-fora-do-prefixo', cheia, 0), null, 'empresa além do teto: desconhecida');
        assert.deepEqual(reg.estadoDaCarga(), { noTeto: true, capacidade: 20_000 });
        await reg.idDaEmpresaPublica('zz-outra-fora', cheia, reg.INTERVALO_CARGA_MS);
        assert.equal(avisos.length, 1, 'aviso uma vez por processo');
        assert.match(avisos[0], /no teto \(20000\)/);
        assert.doesNotMatch(avisos[0], /empresa-0|id-/);
    } finally { console.warn = original; }
});

// r2 (P2 do Astra r1): cota de ingestão dos cliques do site externo.
test('178: pedido de cadastro do freelancer: 10/h por origem e 60/h por buffet, sem um buffet gastar a cota do outro', () => {
  const l = criarLimitador(() => 0) as unknown as Limitador;
  for (let i = 0; i < 10; i++) assert.equal(l.cadastroDeEquipe('ip1', 'a'), null);
  assert.ok((l.cadastroDeEquipe('ip1', 'b') ?? 0) >= 1, '11º da mesma origem');
  for (let i = 0; i < 50; i++) assert.equal(l.cadastroDeEquipe(null, 'a'), null, `${i + 11}`);
  assert.ok((l.cadastroDeEquipe(null, 'a') ?? 0) >= 1, '61º do buffet, sem origem');
  assert.ok((l.cadastroDeEquipe('ip2', 'a') ?? 0) >= 1, '61º do buffet, com origem');
  assert.equal(l.cadastroDeEquipe(null, 'b'), null, 'outro buffet segue');
  assert.equal(l.verificar('ip1', 'PEDIDO', 'empresa:a'), null, 'pedido de festa tem cota própria');
});

test('162: protocolo do WhatsApp do site: 20/h por origem e site, 200/h por site sem origem, em mapa próprio', () => {
    let t = 0;
    const l = criarLimitador(() => t);
    for (let i = 0; i < 20; i++) assert.equal(l.protocolo('ip1', 's1'), null, `${i + 1}`);
    assert.ok((l.protocolo('ip1', 's1') ?? 0) >= 1, '21º: sem protocolo');
    assert.equal(l.protocolo('ip2', 's1'), null, 'outro visitante segue');
    assert.equal(l.protocolo('ip1', 's2'), null, 'outro site segue');
    assert.equal(l.verificar('ip1', 'LEITURA'), null, 'mapa próprio: a página continua abrindo');
    t = 3_600_000;
    assert.equal(l.protocolo('ip1', 's1'), null, 'janela seguinte libera');
    for (let i = 0; i < 200; i++) assert.equal(l.protocolo(null, 's3'), null);
    assert.ok((l.protocolo(null, 's3') ?? 0) >= 1, 'sem origem: 200 por site');
});

type Ingestao = { ingestao(origem: string | null, campanha: string): number | null; verificar(o: string | null, g: string, e?: string | null): number | null };
const CA = '11111111-1111-4111-8111-111111111111', CB = '22222222-2222-4222-8222-222222222222', CC = '33333333-3333-4333-8333-333333333333', CD = '44444444-4444-4444-8444-444444444444';
test('r2 ingestão: 20/min por origem e campanha, 60/min por origem, 300/min por campanha; a cota de uma campanha não consome a de outra', () => {
    let t = 0;
    const l = criarLimitador(() => t) as unknown as Ingestao;
    for (let i = 0; i < 20; i++) assert.equal(l.ingestao('ip1', CA), null, `A ${i + 1}`);
    assert.ok((l.ingestao('ip1', CA) ?? 0) >= 1, '21ª de A na mesma origem: espera');
    for (let i = 0; i < 20; i++) assert.equal(l.ingestao('ip1', CB), null, `B ${i + 1}: cota própria, não consumida por A`);
    for (let i = 0; i < 19; i++) assert.equal(l.ingestao('ip1', CC), null, `C ${i + 1}`);
    assert.ok((l.ingestao('ip1', CD) ?? 0) >= 1, 'teto por origem (60, contando a recusada de A) alcançado: D espera');
    assert.equal(l.ingestao('ip2', CD), null, 'outra origem segue');
    assert.equal(l.verificar('ip1', 'LEITURA'), null, 'ingestão em mapa próprio: LEITURA da mesma origem segue');
    t = 60_000;
    assert.equal(l.ingestao('ip1', CA), null, 'janela seguinte libera');
    const s = criarLimitador(() => 0) as unknown as Ingestao;
    for (let i = 0; i < 300; i++) assert.equal(s.ingestao(null, CA), null);
    assert.ok((s.ingestao(null, CA) ?? 0) >= 1, 'sem origem: teto de 300 por campanha');
    assert.ok((s.ingestao('ip9', CA) ?? 0) >= 1, 'o teto por campanha vale também com origem');
    assert.equal(s.ingestao(null, CB), null, 'outra campanha segue');
});

test('r2 rota de cliques do site externo: 429 (no-store, Retry-After) antes de qualquer escrita; outra campanha segue', async () => {
    const json = (body: unknown, init?: { status?: number; headers?: Record<string, string> }) => new Response(JSON.stringify(body), { status: init?.status ?? 200, headers: init?.headers });
    const cache = new Map<string, Record<string, unknown>>();
    const gravacoes: string[] = [];
    let transacoes = 0;
    const rota = carregarModulo('app/api/publico/marketing/site-kidmais/evento/route.ts', {
        'next/server': { NextResponse: { json } },
        'lib/db/postgres': { withTransaction: async (w: (tx: unknown) => unknown) => { transacoes += 1; return w({}); } },
        'lib/marketing/site-kidmais': {
            SITE_KIDMAIS: 'https://kidmaisfestas.com', ID_CAMPANHA: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
            empresaDoSiteKidmais: () => '99999999-9999-4999-8999-999999999999',
            registrarCliqueSiteKidmais: async (_tx: unknown, _e: string, campanha: string) => { gravacoes.push(campanha); },
        },
    }, cache) as { POST(r: unknown): Promise<Response> };
    const pedido = (campanha: string) => ({ headers: { get: (n: string) => n === 'origin' ? 'https://kidmaisfestas.com' : null },
        nextUrl: new URL(`https://k.example/api/publico/marketing/site-kidmais/evento?evento=visita&campanha=${campanha}`) });
    await comAmbiente(SEM_ORIGEM, async () => {
        for (let i = 0; i < 300; i++) assert.equal((await rota.POST(pedido(CA))).status, 204);
        const recusa = await rota.POST(pedido(CA));
        assert.equal(recusa.status, 429);
        assert.equal(recusa.headers.get('Cache-Control'), 'no-store');
        assert.ok(Number(recusa.headers.get('Retry-After')) >= 1);
        assert.equal(gravacoes.length, 300, '429 sem escrita');
        assert.equal(transacoes, 300, '429 sem abrir transação');
        assert.equal((await rota.POST(pedido(CB))).status, 204, 'outra campanha segue');
        assert.deepEqual(gravacoes.slice(300), [CB]);
    });
});

test('consulta do código de cadastro: com origem confiável conta antes de ler o pedido e nunca carrega o índice; sem origem, conta por buffet', async () => {
    const pedido = { headers: { get: () => null } };
    type Consulta = { limitarConsultaDeCadastro(r: typeof pedido): Response | null; limitarConsultaSemOrigem(r: typeof pedido, cota: () => Promise<string | null>): Promise<Response | null> };
    const com = (ip: string | null) => carregarModulo('lib/http/limite-publico.ts', { 'lib/acessos/http': { ipDaRequisicao: () => ip }, 'next/server': { NextResponse: { json: (_: unknown, i: ResponseInit) => new Response(null, i) } } }) as unknown as Consulta;
    let cargas = 0; const cota = (id: string | null) => async () => { cargas += 1; return id; };
    const comIp = com('177.10.20.30');
    assert.equal(comIp.limitarConsultaDeCadastro(pedido), null);
    assert.deepEqual([await comIp.limitarConsultaSemOrigem(pedido, cota('a')), cargas], [null, 0]);
    let n = 0; while (!comIp.limitarConsultaDeCadastro(pedido)) assert.ok((n += 1) < 1000);
    const semIp = com(null);
    assert.equal(semIp.limitarConsultaDeCadastro(pedido), null);
    for (let i = 0; i < 200; i++) assert.equal(await semIp.limitarConsultaSemOrigem(pedido, cota('a')), null);
    assert.equal((await semIp.limitarConsultaSemOrigem(pedido, cota('a')))?.status, 429);
    assert.equal(await semIp.limitarConsultaSemOrigem(pedido, cota('b')), null, 'um buffet não gasta a cota do outro');
});

test('IPv6 conta pela rede /64 em todos os limites por origem; outra rede tem a própria conta', () => {
    const l = criarLimitador(() => 0) as unknown as Limitador & { ingestao(ip: string | null, campanha: string): number | null };
    const casos: Array<[number, (ip: string) => number | null]> = [
        [120, (ip) => l.verificar(ip, 'LEITURA')], [10, (ip) => l.verificar(ip, 'PEDIDO')], [20, (ip) => l.ingestao(ip, 'campanha-a')], [20, (ip) => l.protocolo(ip, 'site-a')], [10, (ip) => l.cadastroDeEquipe(ip, 'empresa-a')],
    ];
    for (const [limite, contar] of casos) {
        for (let i = 0; i < limite; i++) assert.equal(contar(`2001:db8:1:2::${(i + 1).toString(16)}`), null);
        assert.ok(contar('2001:db8:1:2:abcd::1')! > 0, 'mesma rede');
        assert.equal(contar('2001:db8:1:3::1'), null, 'outra rede');
    }
});

// Teste de staging de 28/12/2026 (P2): respostas a convite pelo app do freelancer saíram do IDENTIDADE (20/h por IP), que a equipe
// inteira num Wi-Fi dividia com o cadastro. Agora contam à parte: por sessão e por origem.
type ConviteApp = { verificar(origem: string | null, grupo: 'IDENTIDADE'): number | null; conviteDoApp(origem: string | null, sessao: string | null): number | null; tamanho(): number };
test('respostas a convite do app: 60/h por sessão e 300/h por origem, sem tocar no IDENTIDADE da mesma origem', () => {
    let agora = 0;
    const l = criarLimitador(() => agora) as unknown as ConviteApp;
    const IP = '177.10.20.30';
    for (let i = 0; i < 20; i++) assert.equal(l.verificar(IP, 'IDENTIDADE'), null);
    assert.ok(l.verificar(IP, 'IDENTIDADE')! > 0, 'IDENTIDADE da origem esgotado');
    assert.equal(l.conviteDoApp(IP, 'sessao-a'), null, 'com o IDENTIDADE esgotado, a resposta ao convite segue');
    for (let i = 1; i < 60; i++) assert.equal(l.conviteDoApp(IP, 'sessao-a'), null);
    assert.ok(l.conviteDoApp(IP, 'sessao-a')! > 0, '61ª resposta da mesma sessão: 429');
    // Mesma rede, outras pessoas: a sessão esgotada não gastou a cota da origem.
    for (let i = 0; i < 240; i++) assert.equal(l.conviteDoApp(IP, `sessao-${i % 8}-b`), null, `resposta ${i} de outra pessoa no mesmo Wi-Fi`);
    for (let i = 0; i < 10; i++) assert.ok(l.conviteDoApp(IP, 'sessao-a')! > 0);
    assert.ok(l.conviteDoApp(IP, 'sessao-nova')! > 0, 'origem no teto de 300: sessão nova também espera');
    assert.equal(l.conviteDoApp('177.10.20.31', 'sessao-nova'), null, 'outra origem segue');
    const m = criarLimitador(() => 0) as unknown as ConviteApp;
    for (let i = 0; i < 300; i++) assert.equal(m.conviteDoApp(IP, `x${i}`), null);
    assert.ok(m.conviteDoApp(IP, 'y')! > 0);
    assert.equal(m.verificar(IP, 'IDENTIDADE'), null, '300 respostas a convite não gastam o IDENTIDADE (cadastro e CPF)');
    agora = 3_600_000;
    assert.equal(l.conviteDoApp(IP, 'sessao-a'), null, 'janela seguinte libera');
});

test('respostas a convite do app: cookie inventado não cria chave além do teto da origem; sem origem, teto comum 10×', () => {
    const l = criarLimitador(() => 0) as unknown as ConviteApp;
    for (let i = 0; i < 1000; i++) l.conviteDoApp('177.10.20.30', `inventada-${i}`);
    assert.ok(l.tamanho() <= 301, `uma origem cria no máximo 300 chaves de sessão (${l.tamanho()})`);
    assert.equal(l.conviteDoApp('177.10.20.30', null) !== null, true, 'sem cookie válido conta só na origem, já esgotada');
    const s = criarLimitador(() => 0) as unknown as ConviteApp;
    for (let i = 0; i < 3000; i++) assert.equal(s.conviteDoApp(null, `s${i % 50}`), null);
    assert.ok(s.conviteDoApp(null, 'outra')! > 0, 'sem origem: 3.000/h no total');
    const p = criarLimitador(() => 0) as unknown as ConviteApp;
    for (let i = 0; i < 60; i++) assert.equal(p.conviteDoApp(null, 'a'), null);
    assert.ok(p.conviteDoApp(null, 'a')! > 0, 'sem origem: a sessão continua com 60/h');
});

// P3 de 28/12/2026: com o mapa cheio e a chave da própria origem vencida, a limpeza a apaga; ela volta a ser nova e o mapa
// não pode passar do teto (antes chegava a 20.001).
test('respostas a convite do app: a chave vencida da origem, apagada na limpeza, conta como nova e o mapa não passa de 20.000', () => {
    let agora = 0;
    const l = criarLimitador(() => agora) as unknown as ConviteApp;
    assert.equal(l.conviteDoApp('177.10.20.30', null), null);
    agora = 1_000;
    for (let o = 0; o < 200 && l.tamanho() < 20_000; o++) for (let i = 0; i < 299 && l.tamanho() < 20_000; i++) l.conviteDoApp(`10.0.${o >> 8}.${o & 255}`, `o${o}-${i}`);
    assert.equal(l.tamanho(), 20_000, 'o mapa chegou ao teto');
    agora = 3_600_500;
    assert.ok(l.conviteDoApp('177.10.20.30', 'nova')! > 0, 'sem espaço para a origem e a sessão: espera');
    assert.ok(l.tamanho() <= 20_000, `o mapa ficou em ${l.tamanho()}`);
});

// r1 do Astra (P3): com o mapa cheio, a sessão nova é recusada sem gastar a cota da origem já registrada.
test('respostas a convite do app: mapa cheio recusa a sessão nova sem gastar a cota da origem', () => {
    const l = criarLimitador(() => 0) as unknown as ConviteApp;
    for (let k = 1; k <= 5; k++) for (let i = 0; i < 59; i++) assert.equal(l.conviteDoApp('177.10.20.30', `s${k}`), null);
    for (let i = 0; i < 4; i++) assert.equal(l.conviteDoApp('177.10.20.30', 's6'), null);
    for (let o = 0; o < 200 && l.tamanho() < 20_000; o++) for (let i = 0; i < 299 && l.tamanho() < 20_000; i++) l.conviteDoApp(`10.0.${o >> 8}.${o & 255}`, `o${o}-${i}`);
    assert.equal(l.tamanho(), 20_000, 'o mapa chegou ao teto');
    assert.ok(l.conviteDoApp('177.10.20.30', 'nova')! > 0, 'sem espaço para a sessão nova: espera');
    assert.equal(l.conviteDoApp('177.10.20.30', 's1'), null, 'a recusa não gastou a 300ª resposta da origem');
    assert.ok(l.conviteDoApp('177.10.20.30', 's2')! > 0, 'e a origem continua com 300/h');
});

test('rota de convite do app: admissão LEITURA antes de ler o corpo, "ver" sem outro limite, respostas no limite próprio e nunca IDENTIDADE', () => {
    const fonte = readFileSync('app/equipe-app/api/convite/route.ts', 'utf8').replace(/\r\n/g, '\n');
    assert.doesNotMatch(fonte, /IDENTIDADE'\)/);
    // Ordem, não o texto exato: a admissão LEITURA vem antes de ler o corpo, e o limite próprio das respostas vem depois dele.
    const pos = (trecho: string) => { const i = fonte.indexOf(trecho); assert.ok(i >= 0, `falta: ${trecho}`); return i; };
    assert.ok(pos('verificarOrigem(request)') < pos("limitarPublico(request, 'LEITURA')"), 'origem conferida antes da admissão');
    assert.ok(pos("limitarPublico(request, 'LEITURA')") < pos('lerCorpo(request)'), 'admissão antes de ler o corpo');
    assert.ok(pos('lerCorpo(request)') < pos('limitarRespostaDoApp(request)'), 'limite das respostas depois do corpo');
    // A recusa de cada limite é devolvida (r1 do Astra, P3): a da LEITURA antes de ler o corpo; a das respostas logo depois de calculada.
    assert.ok(pos("limitarPublico(request, 'LEITURA')") < pos('if (admissao) return admissao;') && pos('if (admissao) return admissao;') < pos('lerCorpo(request)'), 'a recusa da LEITURA volta antes do corpo');
    assert.ok(pos('limitarRespostaDoApp(request)') < pos('if (limite) return limite;'), 'a recusa do limite das respostas volta');
    assert.match(fonte, /=== 'ver' \? null : limitarRespostaDoApp\(request\)/, '"ver" não passa pelo limite das respostas');
    const entrada = readFileSync('app/equipe-app/api/entrada/route.ts', 'utf8');
    assert.match(entrada, /=== 'ver' \? null : await limitarPublico\(request, 'IDENTIDADE'\)/, 'o cadastro e a entrada continuam no IDENTIDADE (CPF)');
});
