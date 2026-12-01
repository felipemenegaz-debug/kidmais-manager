import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { CONSULTAS_POST, ehConsultaPost } from './consultas-post.ts';
import { ambienteDeRotas, pedido, type Ambiente, type Nivel } from './teste-consultas.ts';

const SINTETICA = '/api/admin/sintetica/consulta';

/** Guarda REAL com lista sintética: prova o ramo sem depender de nenhuma rota. */
function guarda(paywall?: (m: string, c: string) => void) {
    const extras: Record<string, unknown> = {
        'http/consultas-post': { ehConsultaPost: (m: string, c: string) => ehConsultaPost(m, c, new Set([SINTETICA])) },
    };
    if (paywall) extras['assinatura/paywall'] = { exigirAcessoComercial: async (_db: unknown, _s: unknown, m: string, c: string) => paywall(m, c) };
    const a = ambienteDeRotas({}, extras);
    return { a, exigir: a.modulo('lib/http/admin-crm-api.ts').exigirApiAdminCrmDisponivel as (r: unknown) => Promise<unknown> };
}
async function status(p: Promise<unknown>) {
    try { await p; return 200; }
    catch (e) { return (e as { httpStatus?: number }).httpStatus ?? 500; }
}

test('guarda: POST da lista vai ao paywall como GET, antes de liberar; o resto segue o método real', async () => {
    const vistos: Array<[string, string]> = [];
    const { exigir } = guarda((m, c) => { vistos.push([m, c]); });
    await exigir(pedido(SINTETICA));
    await exigir(pedido(`${SINTETICA}?empresaId=e1&outra=1`));
    await exigir(pedido(`${SINTETICA}/vizinha`));
    await exigir(pedido('/api/admin/sintetica'));
    await exigir(pedido(`${SINTETICA}x`));
    await exigir(pedido(SINTETICA, { metodo: 'PATCH' }));
    await exigir(pedido(SINTETICA, { metodo: 'PUT' }));
    await exigir(pedido(SINTETICA, { metodo: 'GET' }));
    assert.deepEqual(vistos, [
        ['GET', SINTETICA], ['GET', SINTETICA], ['POST', `${SINTETICA}/vizinha`], ['POST', '/api/admin/sintetica'], ['POST', `${SINTETICA}x`], ['PATCH', SINTETICA], ['PUT', SINTETICA], ['GET', SINTETICA],
    ]);
});

test('guarda: a recusa comercial impede a liberação, na ordem sessão, atividade, comercial', async () => {
    const { a, exigir } = guarda();
    a.cenario.nivel = 'BLOQUEADO';
    assert.equal(await status(exigir(pedido(SINTETICA))), 402);
    assert.deepEqual(a.ordem, ['sessao', 'atividade', 'comercial']);
});

test('guarda com paywall real: COMPLETO e SOMENTE_LEITURA permitem, BLOQUEADO dá 402; POST vizinho segue como escrita', async () => {
    const { a, exigir } = guarda();
    for (const [nivel, consulta, vizinha] of [['COMPLETO', 200, 200], ['SOMENTE_LEITURA', 200, 402], ['BLOQUEADO', 402, 402]] as Array<[Nivel, number, number]>) {
        a.cenario.nivel = nivel;
        assert.equal(await status(exigir(pedido(SINTETICA))), consulta, `${nivel} consulta`);
        assert.equal(await status(exigir(pedido(`${SINTETICA}/vizinha`))), vizinha, `${nivel} vizinha`);
    }
});

test('guarda: origem e CSRF continuam decididos pelo método real, mesmo na consulta', async () => {
    const { exigir } = guarda();
    assert.equal(await status(exigir(pedido(SINTETICA, { csrf: null }))), 403);
    assert.equal(await status(exigir(pedido(SINTETICA, { csrf: 'errado' }))), 403);
    assert.equal(await status(exigir(pedido(SINTETICA, { origem: 'https://outra.test' }))), 403);
    assert.equal(await status(exigir(pedido(SINTETICA, { origem: null }))), 403);
    assert.equal(await status(exigir(pedido(SINTETICA, { contexto: 'outra-sessao' }))), 409);
});

test('ehConsultaPost: método e caminho exatos, sem prefixo, sufixo, barra, caixa ou query', () => {
    const lista = new Set(['/a/b']);
    assert.equal(ehConsultaPost('POST', '/a/b', lista), true);
    for (const [m, c] of [['post', '/a/b'], ['GET', '/a/b'], ['PATCH', '/a/b'], ['POST', '/a/b/'], ['POST', '/a/b/c'], ['POST', '/a'], ['POST', '/a/b?x=1'], ['POST', '/A/B']]) assert.equal(ehConsultaPost(m, c, lista), false, `${m} ${c}`);
});

/** Contrato das rotas de consulta. Sem "se o arquivo existir": a lista fecha aqui. */
type ContratoRota = { caminho: string; arquivo: string; exports: string[]; admin: boolean; alvos: string[] };
const CONTRATO_ROTAS: ContratoRota[] = [
    { caminho: '/api/admin/contratos/lista', arquivo: 'app/api/admin/contratos/lista/route.ts', exports: ['GET', 'POST'], admin: true, alvos: ['listarContratosPaginados', 'listarContratosImportados'] },
    { caminho: '/api/admin/convites/biblioteca/festas', arquivo: 'app/api/admin/convites/biblioteca/festas/route.ts', exports: ['POST'], admin: true, alvos: ['listarFestasParaConvite'] },
    { caminho: '/api/admin/clientes/consulta', arquivo: 'app/api/admin/clientes/consulta/route.ts', exports: ['POST'], admin: true, alvos: ['buscarClientesCrm'] },
    { caminho: '/api/admin/atendimento/privacidade/consulta', arquivo: 'app/api/admin/atendimento/privacidade/consulta/route.ts', exports: ['POST'], admin: true, alvos: ['situacaoPrivacidade'] },
    { caminho: '/api/desenvolvedor/empresas/consulta', arquivo: 'app/api/desenvolvedor/empresas/consulta/route.ts', exports: ['POST'], admin: false, alvos: ['listarEmpresas'] },
    { caminho: '/api/desenvolvedor/interessadas/consulta', arquivo: 'app/api/desenvolvedor/interessadas/consulta/route.ts', exports: ['POST'], admin: false, alvos: ['listarInteressadas'] },
    { caminho: '/api/ajuda/busca', arquivo: 'app/api/ajuda/busca/route.ts', exports: ['POST'], admin: false, alvos: ['buscarNaCentral', 'carregarCorpusAprovado'] },
];
/** Infraestrutura comum: guarda, leitura do corpo, tenant, respostas e utilidades sem efeito de negócio. */
const INFRA = new Set([
    'exigirApiAdminCrmDisponivel', 'rotaDesenvolvedor', 'consultarSessao', 'tokenAdmin', 'verificarOrigem', 'hashToken', 'authError', 'lerConsulta', 'comTermo', 'withTenantTransaction',
    'apiErrorResponse', 'jsonNoStore', 'responder', 'habilitado', 'ambienteFesta', 'respostaPrivacidade', 'erroPrivacidade', 'interpretarBusca', 'decodificarCursor', 'hojeBrasilia', 'recusaGetAntigo', 'z', 'NextResponse',
]);
const METODOS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

function metodosExportados(fonte: ts.SourceFile) {
    const nomes: string[] = [];
    fonte.forEachChild((n) => {
        const exportado = ts.canHaveModifiers(n) && ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
        if (ts.isFunctionDeclaration(n) && exportado && n.name) nomes.push(n.name.text);
        if (ts.isVariableStatement(n) && exportado) for (const d of n.declarationList.declarations) if (ts.isIdentifier(d.name)) nomes.push(d.name.text);
        if (ts.isExportDeclaration(n) && n.exportClause && ts.isNamedExports(n.exportClause)) for (const e of n.exportClause.elements) nomes.push(e.name.text);
    });
    return nomes.filter((n) => METODOS.has(n)).sort();
}

/**
 * Alvos das chamadas do handler POST, pelo símbolo importado (com alias resolvido). Rejeita `tx.query`, `db().query`, chamada
 * computada, `import()` e `require`. Contrato de regressão dos handlers planejados, não prova universal de ausência de SQL transitivo.
 */
function analisarHandler(texto: string) {
    const fonte = ts.createSourceFile('route.ts', texto, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
    const importados = new Map<string, string>();
    fonte.forEachChild((n) => {
        if (!ts.isImportDeclaration(n) || !n.importClause) return;
        const c = n.importClause;
        if (c.name) importados.set(c.name.text, 'default');
        if (c.namedBindings && ts.isNamedImports(c.namedBindings)) for (const e of c.namedBindings.elements) importados.set(e.name.text, (e.propertyName ?? e.name).text);
        if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) importados.set(c.namedBindings.name.text, '*');
    });
    const alvos = new Set<string>(), problemas: string[] = [];
    let achou = false;
    const raiz = (e: ts.Expression): ts.Expression => {
        if (ts.isPropertyAccessExpression(e) || ts.isCallExpression(e) || ts.isNonNullExpression(e) || ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) return raiz(e.expression);
        return e;
    };
    const visitar = (n: ts.Node) => {
        if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
            const alvo = n.expression;
            if (alvo.kind === ts.SyntaxKind.ImportKeyword) problemas.push('import() dinâmico');
            else if (ts.isElementAccessExpression(alvo)) problemas.push(`chamada computada: ${alvo.getText()}`);
            else if (ts.isIdentifier(alvo)) {
                if (alvo.text === 'require' || alvo.text === 'eval') problemas.push(`chamada dinâmica: ${alvo.text}`);
                if (importados.has(alvo.text)) alvos.add(importados.get(alvo.text)!);
            }
            else {
                const r = raiz(alvo);
                const nome = ts.isIdentifier(r) ? r.text : '';
                if (nome === 'tx' || nome === 'db') problemas.push(`SQL direto: ${alvo.getText()}`);
                if (nome && importados.has(nome)) alvos.add(importados.get(nome)!);
            }
        }
        ts.forEachChild(n, visitar);
    };
    fonte.forEachChild((n) => {
        if (ts.isFunctionDeclaration(n) && n.name?.text === 'POST') { achou = true; visitar(n); }
    });
    if (!achou) problemas.push('sem handler POST');
    return { metodos: metodosExportados(fonte), alvos: [...alvos], problemas };
}

test('CONTRATO_ROTAS: exatamente os 4 caminhos admin da lista e os 7 endpoints, nenhum caminho de desenvolvedor ou ajuda na lista', () => {
    assert.equal(CONTRATO_ROTAS.length, 7);
    assert.deepEqual(CONTRATO_ROTAS.filter((r) => r.admin).map((r) => r.caminho).sort(), [...CONSULTAS_POST].sort());
    assert.equal(CONSULTAS_POST.size, 4);
    for (const r of CONTRATO_ROTAS) assert.equal(r.arquivo, `app${r.caminho}/route.ts`);
});

test('CONTRATO_ROTAS: cada rota exporta só os métodos previstos e chama só seus alvos de leitura', () => {
    for (const r of CONTRATO_ROTAS) {
        assert.ok(existsSync(r.arquivo), r.arquivo);
        const { metodos, alvos, problemas } = analisarHandler(readFileSync(r.arquivo, 'utf8'));
        assert.deepEqual(metodos, [...r.exports].sort(), `${r.caminho}: métodos`);
        assert.deepEqual(problemas, [], r.caminho);
        const permitidos = new Set([...INFRA, ...r.alvos]);
        assert.deepEqual(alvos.filter((a) => !permitidos.has(a)), [], `${r.caminho}: chamada fora da lista`);
        for (const alvo of r.alvos) assert.ok(alvos.includes(alvo), `${r.caminho}: ${alvo} não é chamado`);
    }
});

test('análise do handler: reprova ligar uma consulta a escrita, SQL direto, chamada computada ou alias', () => {
    const base = readFileSync('app/api/admin/clientes/consulta/route.ts', 'utf8');
    const contrato = CONTRATO_ROTAS.find((r) => r.caminho === '/api/admin/clientes/consulta')!;
    const permitidos = new Set([...INFRA, ...contrato.alvos]);
    const fora = (t: string) => { const a = analisarHandler(t); return { extra: a.alvos.filter((x) => !permitidos.has(x)), problemas: a.problemas }; };
    assert.deepEqual(fora(base), { extra: [], problemas: [] });
    const escrita = base.split('import { buscarClientesCrm } from').join('import { buscarClientesCrm, cadastrarClienteInterno } from').split('buscarClientesCrm(q,').join('cadastrarClienteInterno(q,');
    assert.deepEqual(fora(escrita).extra, ['cadastrarClienteInterno']);
    const alias = base.split('import { buscarClientesCrm } from').join('import { cadastrarClienteInterno as buscar } from').split('buscarClientesCrm(q,').join('buscar(q,');
    assert.deepEqual(fora(alias).extra, ['cadastrarClienteInterno'], 'alias resolvido pelo símbolo');
    assert.match(fora(base.split('buscarClientesCrm(q,').join("tx.query('UPDATE clientes SET x=1', q,")).problemas.join(), /SQL direto/);
    assert.match(fora(base.split('buscarClientesCrm(q,').join("(tx as never)['query'](q,")).problemas.join(), /chamada computada/);
    assert.match(fora(base.split('buscarClientesCrm(q,').join("(await import('x')).f(q,")).problemas.join(), /import\(\) dinâmico/);
    assert.deepEqual(analisarHandler('export function GET() {}').problemas, ['sem handler POST']);
    assert.deepEqual(analisarHandler('export const POST = 1; export { x as PATCH };').metodos, ['PATCH', 'POST']);
});

test('as rotas pais continuam com o POST de escrita, e o GET dos pais deixa de chamar a busca', () => {
    const pais: Array<[string, RegExp]> = [
        ['app/api/admin/clientes/route.ts', /buscarClientesCrm/],
        ['app/api/admin/convites/biblioteca/route.ts', /listarFestasParaConvite/],
    ];
    for (const [arquivo, proibido] of pais) {
        const t = readFileSync(arquivo, 'utf8');
        assert.doesNotMatch(t, proibido, arquivo);
        assert.match(t, /export (async )?function POST/, arquivo);
    }
    for (const arquivo of ['app/api/admin/atendimento/privacidade/route.ts', 'app/api/desenvolvedor/empresas/route.ts', 'app/api/desenvolvedor/interessadas/route.ts'])
        assert.match(readFileSync(arquivo, 'utf8'), /export async function POST/, arquivo);
});

test('consulta.ts fica fora do fecho do B-23: só as rotas o importam, nunca a guarda nem a lista', () => {
    for (const arquivo of ['lib/http/admin-crm-api.ts', 'lib/http/consultas-post.ts', 'lib/http/admin-fetch.ts'])
        assert.doesNotMatch(readFileSync(arquivo, 'utf8'), /from ['"][^'"]*\/consulta(\.ts)?['"]/, arquivo);
    assert.equal(/^import /m.test(readFileSync('lib/http/consultas-post.ts', 'utf8')), false, 'consultas-post.ts não importa nada');
});

/** Prova de execução: a consulta real chama o serviço de leitura e nenhuma de escrita. */
test('execução: cada consulta admin roda com SOMENTE_LEITURA, chamando só leitura', async () => {
    const corpos: Record<string, unknown> = {
        '/api/admin/contratos/lista': {}, '/api/admin/convites/biblioteca/festas': {}, '/api/admin/clientes/consulta': { q: 'Maria' }, '/api/admin/atendimento/privacidade/consulta': { contato: '5561900000831' },
    };
    for (const r of CONTRATO_ROTAS.filter((x) => x.admin)) {
        const a: Ambiente = ambienteDeRotas({ nivel: 'SOMENTE_LEITURA' });
        const resposta = await a.rota(r.arquivo).POST(pedido(r.caminho, { corpo: corpos[r.caminho] }));
        assert.equal(resposta.status, 200, r.caminho);
        const chamados = a.chamadas.map((c) => c.nome).filter((n) => n !== 'withTenantTransaction');
        assert.deepEqual([...new Set(chamados)].sort(), [...r.alvos].sort(), r.caminho);
    }
});
