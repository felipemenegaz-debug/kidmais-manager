import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { z } from 'zod';
import { carregarModulo } from '../acessos/teste-carregador.ts';
import { montarCorpus } from '../conhecimento/corpus.ts';
import { ambienteDeRotas, comConsole, pedido, type Ambiente, type Nivel, type OpcoesPedido } from './teste-consultas.ts';

/**
 * Testes comuns das rotas de consulta (busca fora da query, §4), com guarda, paywall, wrappers e consulta.ts reais.
 * Termo, marcadores e números são sintéticos.
 */
type Familia = 'api' | 'falhar' | 'responder' | 'privacidade';
type Caso = { nome: string; arquivo: string; url: string; familia: Familia; corpo: Record<string, unknown>; servico: string; cobranca: boolean; tenant: boolean; concessao: boolean };
const CASOS: Caso[] = [
    { nome: 'contratos', arquivo: 'app/api/admin/contratos/lista/route.ts', url: '/api/admin/contratos/lista', familia: 'api', corpo: { busca: 'Maria' }, servico: 'listarContratosPaginados', cobranca: true, tenant: true, concessao: false },
    { nome: 'festas', arquivo: 'app/api/admin/convites/biblioteca/festas/route.ts', url: '/api/admin/convites/biblioteca/festas', familia: 'responder', corpo: { busca: 'Maria' }, servico: 'listarFestasParaConvite', cobranca: true, tenant: false, concessao: false },
    { nome: 'clientes', arquivo: 'app/api/admin/clientes/consulta/route.ts', url: '/api/admin/clientes/consulta', familia: 'api', corpo: { q: 'Maria' }, servico: 'buscarClientesCrm', cobranca: true, tenant: true, concessao: false },
    { nome: 'privacidade', arquivo: 'app/api/admin/atendimento/privacidade/consulta/route.ts', url: '/api/admin/atendimento/privacidade/consulta', familia: 'privacidade', corpo: { contato: '5561900000831' }, servico: 'situacaoPrivacidade', cobranca: true, tenant: false, concessao: false },
    { nome: 'empresas', arquivo: 'app/api/desenvolvedor/empresas/consulta/route.ts', url: '/api/desenvolvedor/empresas/consulta', familia: 'falhar', corpo: { busca: 'Maria' }, servico: 'listarEmpresas', cobranca: false, tenant: false, concessao: true },
    { nome: 'interessadas', arquivo: 'app/api/desenvolvedor/interessadas/consulta/route.ts', url: '/api/desenvolvedor/interessadas/consulta', familia: 'falhar', corpo: { busca: 'Maria' }, servico: 'listarInteressadas', cobranca: false, tenant: false, concessao: true },
    { nome: 'ajuda', arquivo: 'app/api/ajuda/busca/route.ts', url: '/api/ajuda/busca', familia: 'api', corpo: { q: 'Maria' }, servico: 'buscarNaCentral', cobranca: false, tenant: false, concessao: false },
];
const MARCAS = /MARIA_SINTETICA|CPF_12345678901|ATENDIMENTO_MARIA_SINTETICA|texto livre sintético/;
const noStore = (r: Response) => assert.equal(r.headers.get('cache-control'), 'no-store');

function preparar(c: Caso, cenario: Partial<Ambiente['cenario']> = {}) {
    const a = ambienteDeRotas(cenario);
    const rota = a.rota(c.arquivo);
    const postar = (o: OpcoesPedido = {}, sufixo = '') => rota.POST(pedido(`${c.url}${sufixo}`, { corpo: c.corpo, ...o }));
    const servicoRodou = () => a.chamadas.some((x) => x.nome === c.servico);
    return { a, rota, postar, servicoRodou };
}

for (const c of CASOS) {
    test(`${c.nome}: sucesso, no-store e cabeçalhos, com o termo só no corpo`, async () => {
        const { a, postar } = preparar(c);
        const r = await postar();
        assert.equal(r.status, 200); noStore(r);
        assert.equal((await r.json() as { ok: boolean }).ok, true);
        assert.equal(a.chamadas.filter((x) => x.nome === c.servico).length, 1);
        if (c.familia === 'responder') {
            assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
            assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
        }
    });

    test(`${c.nome}: sessão, CSRF, origem e contexto recusam antes de ler o corpo e sem chamar o serviço`, async () => {
        const recusas: Array<[Partial<Ambiente['cenario']>, OpcoesPedido, number]> = [
            [{ semSessao: true }, {}, 401], [{}, { csrf: null }, 403], [{}, { csrf: 'errado' }, 403], [{}, { origem: 'https://outra.test' }, 403], [{}, { origem: null }, 403], [{}, { contexto: 'sessao-antiga' }, 409],
        ];
        for (const [cenario, o, esperado] of recusas) {
            // Corpo inválido prova que a guarda vem antes: se ele fosse lido primeiro, viria 400.
            const { postar, servicoRodou } = preparar(c, cenario);
            const r = await postar({ ...o, bruto: '{invalido', });
            assert.equal(r.status, esperado, JSON.stringify([cenario, o]));
            noStore(r);
            assert.equal(servicoRodou(), false);
        }
    });

    test(`${c.nome}: situação comercial ${c.cobranca ? 'dá 402 só no BLOQUEADO' : 'não se aplica'}`, async () => {
        for (const [nivel, esperado] of [['COMPLETO', 200], ['SOMENTE_LEITURA', 200], ['BLOQUEADO', c.cobranca ? 402 : 200]] as Array<[Nivel, number]>) {
            const { postar, servicoRodou } = preparar(c, { nivel });
            const r = await postar();
            assert.equal(r.status, esperado, nivel);
            noStore(r);
            assert.equal(servicoRodou(), esperado === 200, nivel);
        }
    });

    test(`${c.nome}: empresaId, chave desconhecida, tipos e JSON inválido dão 400 sem eco`, async () => {
        const invalidos: OpcoesPedido[] = [
            { corpo: { ...c.corpo, empresaId: 'MARIA_SINTETICA' } }, { corpo: { ...c.corpo, MARIA_SINTETICA: 1 } }, { bruto: '{"a":' }, { bruto: '[]' }, { bruto: '"MARIA_SINTETICA"' }, { bruto: new Uint8Array([0x7b, 0xff, 0x7d]) },
        ];
        for (const o of invalidos) {
            const { postar, servicoRodou } = preparar(c);
            const { valor: r, linhas } = await comConsole(() => postar(o));
            const texto = await r.text();
            assert.equal(r.status, 400, JSON.stringify(o));
            noStore(r);
            assert.doesNotMatch(texto, MARCAS); assert.doesNotMatch(linhas.join(), MARCAS);
            assert.equal(servicoRodou(), false);
        }
    });

    test(`${c.nome}: 4096 bytes passam, 4097 dão 413; tipo errado dá 415`, async () => {
        const base = JSON.stringify(c.corpo);
        const { postar, servicoRodou } = preparar(c);
        assert.equal((await postar({ bruto: base + ' '.repeat(4096 - base.length) })).status, 200);
        assert.equal(servicoRodou(), true);
        const grande = preparar(c);
        const r413 = await grande.postar({ bruto: base + ' '.repeat(4097 - base.length) });
        assert.equal(r413.status, 413); noStore(r413);
        assert.match(await r413.text(), /Consulta grande demais\./);
        assert.equal(grande.servicoRodou(), false);
        const tipo = preparar(c);
        const r415 = await tipo.postar({ tipo: 'text/plain' });
        assert.equal(r415.status, 415); noStore(r415);
        assert.match(await r415.text(), /Envie a consulta em JSON\./);
        assert.equal(tipo.servicoRodou(), false);
    });

    test(`${c.nome}: marcador no erro do serviço não chega à resposta nem ao console; contagem de logs conforme a família`, async () => {
        const { a, postar } = preparar(c);
        const { ClienteServiceError, PacoteAdminError, ConviteError, AcessoServiceError } = a.classes;
        const contaminados: unknown[] = [
            new Error('MARIA_SINTETICA'), new Error('CPF_12345678901'), new Error('ATENDIMENTO_MARIA_SINTETICA'), new Error('texto livre sintético'), new TypeError('MARIA_SINTETICA'),
            Object.assign(new Error('x'), { name: 'MARIA_SINTETICA' }), Object.assign(new Error('x'), { code: 'MARIA_SINTETICA' }), Object.assign(new Error('x'), { details: { n: 'MARIA_SINTETICA' } }),
            Object.assign(new Error('x'), { cause: new Error('MARIA_SINTETICA') }), Object.assign(new Error('x'), { stack: 'MARIA_SINTETICA' }), Object.assign(new Error('x'), { MARIA_SINTETICA: 1 }),
            new ClienteServiceError('MARIA_SINTETICA', 'x', 400), new ClienteServiceError('DADOS_INVALIDOS', 'MARIA_SINTETICA', 400), new ClienteServiceError('DADOS_INVALIDOS', 'x', 400, { nome: 'MARIA_SINTETICA' }),
            new PacoteAdminError('MARIA_SINTETICA', 'x', 403), new PacoteAdminError('TENANT_NAO_COMPROVADO', 'MARIA_SINTETICA', 403), new ConviteError('MARIA_SINTETICA', 403), new AcessoServiceError('NAO_ENCONTRADO', 'MARIA_SINTETICA', 404),
            'MARIA_SINTETICA', { message: 'MARIA_SINTETICA' },
        ];
        for (const erro of contaminados) {
            a.cenario.erroServico = erro;
            const { valor: r, linhas } = await comConsole(() => postar());
            const texto = await r.text();
            assert.ok(r.status >= 500, `${String(erro)}: status ${r.status}`);
            noStore(r);
            assert.doesNotMatch(texto, MARCAS, String(erro));
            assert.doesNotMatch(linhas.join('\n'), MARCAS, String(erro));
            assert.equal(linhas.length, 1, `uma linha de log: ${String(erro)}`);
        }
        const { valor: zod } = await comConsole(async () => {
            a.cenario.erroServico = z.object({ MARIA_SINTETICA: z.string({ error: 'MARIA_SINTETICA' }) }).safeParse({}).error;
            return postar();
        });
        assert.equal(zod.status, 400); assert.doesNotMatch(await zod.text(), MARCAS);
    });

    test(`${c.nome}: legítimo com marcador em details, cause, name, stack ou extra responde igual ao limpo`, async () => {
        const { a, postar } = preparar(c);
        const { PacoteAdminError, ConviteError, AcessoServiceError } = a.classes;
        const legitimos: Array<[() => Error, number]> = [];
        const tenant = () => new PacoteAdminError('TENANT_NAO_COMPROVADO', 'A sessão administrativa não comprova a empresa autorizada.', 403);
        if (c.nome === 'contratos' || c.nome === 'clientes' || c.nome === 'festas' || c.nome === 'privacidade') legitimos.push([tenant, 403]);
        if (c.nome === 'festas') legitimos.push([() => new ConviteError('Sem permissão para acessar os convites.', 403), 403], [() => new ConviteError('O buffet precisa regularizar o acesso ao sistema.', 402), 402], [() => new ConviteError('Convites ainda não estão disponíveis neste ambiente.', 503), 503]);
        if (c.nome === 'privacidade') legitimos.push([() => new Error('ATENDIMENTO_CONTATO_INVALIDO'), 400], [() => new Error('ATENDIMENTO_ACESSO_NEGADO'), 403], [() => new Error('ATENDIMENTO_AMBIENTE_INVALIDO'), 503]);
        if (c.concessao) legitimos.push([() => new AcessoServiceError('NAO_ENCONTRADO', 'Recurso não encontrado.', 404), 404]);
        for (const [criar, status] of legitimos) {
            a.cenario.erroServico = criar();
            const { valor: limpo, linhas: logsLimpo } = await comConsole(() => postar());
            const textoLimpo = await limpo.text();
            assert.equal(limpo.status, status);
            assert.deepEqual(logsLimpo, [], 'reconstruído não registra');
            noStore(limpo);
            for (const contaminar of [
                (e: Error) => Object.assign(e, { details: { n: 'MARIA_SINTETICA' } }), (e: Error) => Object.assign(e, { cause: new Error('MARIA_SINTETICA') }), (e: Error) => Object.assign(e, { name: 'MARIA_SINTETICA' }),
                (e: Error) => Object.assign(e, { stack: 'MARIA_SINTETICA' }), (e: Error) => Object.assign(e, { termo: 'MARIA_SINTETICA' }),
            ]) {
                a.cenario.erroServico = contaminar(criar());
                const { valor: r, linhas } = await comConsole(() => postar());
                assert.equal(r.status, status);
                assert.equal(await r.text(), textoLimpo, 'mesma resposta do limpo');
                assert.deepEqual(linhas, []);
            }
        }
    });
}

test('contratos: mapeia busca e cursor inválidos no 400 local, sem transação; empresaId só vem da query', async () => {
    const c = CASOS[0];
    for (const corpo of [{ busca: 'x' }, { busca: 'a'.repeat(81) }, { cursor: '@@@' }]) {
        const { a, postar } = preparar(c);
        const r = await postar({ corpo });
        assert.equal(r.status, 400); noStore(r);
        assert.deepEqual(await r.json(), { ok: false, erro: 'Busca ou página inválida.', codigo: 'DADOS_INVALIDOS' });
        assert.deepEqual(a.chamadas, [], 'sem transação');
    }
    const { a, postar } = preparar(c);
    assert.equal((await postar({ corpo: {} }, '?empresaId=e9')).status, 200);
    assert.deepEqual(a.chamadas[0], { nome: 'withTenantTransaction', args: ['e9'] });
    const pagina = a.chamadas.find((x) => x.nome === 'listarContratosPaginados')!;
    assert.equal(pagina.args[1], 'e1', 'empresa comprovada, nunca do corpo');
    const filtro = preparar(c);
    assert.equal((await filtro.postar({ corpo: { filtro: 'MARIA_SINTETICA' } })).status, 200);
    assert.equal((filtro.a.chamadas.find((x) => x.nome === 'listarContratosPaginados')!.args[2] as { filtro: string }).filtro, 'proximas');
    for (const corpo of [{ busca: 1 }, { filtro: 1 }, { cursor: {} }]) assert.equal((await preparar(c).postar({ corpo })).status, 400);
    const data = preparar(c);
    assert.equal((await data.postar({ corpo: { busca: '20/04/2027' } })).status, 200);
    assert.equal((data.a.chamadas.find((x) => x.nome === 'listarContratosPaginados')!.args[2] as { busca: { data: string } }).busca.data, '2027-04-20');
    // Lista inicial: sem busca nem cursor abre; com cursor, nada de importados.
    const abre = preparar(c);
    assert.equal((await abre.postar({ corpo: {} })).status, 200);
    assert.ok(abre.a.chamadas.some((x) => x.nome === 'listarContratosImportados'));
});

test('contratos: 42P01 cai no erro fixo, tenant reconstruído pelo mesmo envelope', async () => {
    const c = CASOS[0];
    const { a, postar } = preparar(c);
    a.cenario.erroTenant = Object.assign(new Error('relation "marketing_x" does not exist'), { code: '42P01' });
    const { valor: r, linhas } = await comConsole(() => postar());
    assert.equal(r.status, 500); assert.equal(linhas.length, 1, 'como desconhecido');
    assert.equal(((await r.json()) as { codigo: string }).codigo, 'ERRO_INTERNO');
});

test('clientes: q com trim, vazio 400, limit com a fórmula de hoje (fração aceita), tipos errados 400, offset recusado', async () => {
    const c = CASOS[2];
    const args = async (corpo: Record<string, unknown>) => {
        const { a, postar } = preparar(c);
        const r = await postar({ corpo });
        assert.equal(r.status, 200, JSON.stringify(corpo));
        return a.chamadas.find((x) => x.nome === 'buscarClientesCrm')!.args;
    };
    assert.deepEqual((await args({ q: '  Maria  ' })).slice(0, 4), ['Maria', 'e1', 50, false]);
    for (const [limit, esperado] of [[0, 50], [-5, 1], [999, 200], [10, 10], [2.5, 2.5]] as const) assert.equal((await args({ q: 'a', limit }))[2], esperado, String(limit));
    assert.equal((await args({ q: '123.456.789-01', incluirInativos: true }))[3], true);
    assert.equal((await args({ q: 'a@b.test' }))[0], 'a@b.test');
    assert.equal((await args({ q: '(61) 90000-0000' }))[0], '(61) 90000-0000');
    for (const corpo of [{ q: '' }, { q: '   ' }, {}, { q: 1 }, { q: 'a', limit: '10' }, { q: 'a', incluirInativos: 'true' }, { q: 'a', offset: 1 }]) {
        const { postar, servicoRodou } = preparar(c);
        assert.equal((await postar({ corpo })).status, 400, JSON.stringify(corpo));
        assert.equal(servicoRodou(), false);
    }
});

test('privacidade: contato obrigatório; vazio vai ao serviço como vazio e não vira "recentes"', async () => {
    const c = CASOS[3];
    const { a, postar } = preparar(c);
    assert.equal((await postar({ corpo: { contato: '' } })).status, 200);
    assert.deepEqual(a.chamadas[0].args[1], { contato: '' }, 'o serviço real recusa: não é nulo');
    for (const corpo of [{}, { contato: null }, { contato: 5561900000831 }]) assert.equal((await preparar(c).postar({ corpo })).status, 400);
    const { a: b, postar: p2 } = preparar(c);
    b.cenario.erroServico = new Error('ATENDIMENTO_CONTATO_INVALIDO');
    const r = await p2({ corpo: { contato: 'abc' } });
    assert.equal(r.status, 400); assert.equal(((await r.json()) as { codigo: string }).codigo, 'ATENDIMENTO_CONTATO_INVALIDO');
});

test('festas: ausente vira vazio e lista; ordem habilitado, ambiente, guarda e só depois o serviço', async () => {
    const c = CASOS[1];
    const { a, postar } = preparar(c);
    assert.equal((await postar({ corpo: {} })).status, 200);
    assert.equal(a.chamadas[0].args[1], '');
    assert.deepEqual(a.ordem.slice(0, 4), ['habilitado', 'ambienteFesta', 'sessao', 'atividade']);
    assert.equal(a.ordem.at(-1), 'listarFestasParaConvite');
    const corpo400 = preparar(c);
    const r = await corpo400.postar({ bruto: '{' });
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { ok: false, erro: 'Confira os campos do convite.' });
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
});

for (const c of CASOS.filter((x) => x.concessao)) {
    test(`${c.nome}: sem concessão 404 auditado, antes de ler o corpo; busca vazia 400; serviço real valida limites`, async () => {
        const { a, postar, servicoRodou } = preparar(c, { concedido: false });
        const r = await postar({ bruto: '{invalido' });
        assert.equal(r.status, 404);
        assert.deepEqual(await r.json(), { ok: false, erro: 'Recurso não encontrado.', codigo: 'NAO_ENCONTRADO', detalhes: null });
        assert.equal(a.auditorias.length, 1);
        assert.equal(servicoRodou(), false);
        for (const corpo of [{}, { busca: '' }, { busca: '   ' }, { busca: 1 }, { busca: 'a', pagina: '1' }]) assert.equal((await preparar(c).postar({ corpo })).status, 400, JSON.stringify(corpo));
        const { a: b, postar: p2 } = preparar(c);
        assert.equal((await p2({ corpo: { busca: 'Maria', pagina: 2 } })).status, 200);
        assert.deepEqual(b.chamadas[0].args[1], { busca: 'Maria', pagina: 2 });
        // 42P01: 503 do wrapper, sem log (ramo anterior ao console.error).
        const { a: d, postar: p3 } = preparar(c);
        d.cenario.erroServico = Object.assign(new Error('MARIA_SINTETICA'), { code: '42P01' });
        const { valor: r503, linhas } = await comConsole(() => p3());
        assert.equal(r503.status, 503); assert.deepEqual(linhas, []);
        assert.doesNotMatch(await r503.text(), MARCAS);
    });

    test(`${c.nome}: limites reais do serviço (121 caracteres, página 0 e 1001) dão 400 sem eco`, async () => {
        const arquivoServico = c.nome === 'empresas' ? 'lib/desenvolvedor/empresas.ts' : 'lib/desenvolvedor/interessadas.ts';
        const servico = c.nome === 'empresas' ? 'listarEmpresas' : 'listarInteressadas';
        const base = ambienteDeRotas();
        const real = (base.modulo('lib/desenvolvedor/autorizacao.ts'), await import('../acessos/teste-carregador.ts')).carregarModulo(arquivoServico, { 'db/postgres': { db: () => ({ query: async () => ({ rows: [] }) }), withTransaction: async () => { throw new Error('não deveria abrir transação'); } } });
        const a = ambienteDeRotas({}, { [`desenvolvedor/${c.nome}`]: { [servico]: real[servico] } });
        const rota = a.rota(c.arquivo);
        for (const corpo of [{ busca: 'a'.repeat(121) }, { busca: 'Maria', pagina: 0 }, { busca: 'Maria', pagina: 1001 }, { busca: 'Maria', pagina: 1.5 }, { busca: 'Maria', [c.nome === 'empresas' ? 'situacao' : 'status']: 'MARIA_SINTETICA' }]) {
            const { valor: r, linhas } = await comConsole(() => rota.POST(pedido(c.url, { corpo })));
            const texto = await r.text();
            assert.equal(r.status, 400, JSON.stringify(corpo).slice(0, 60));
            assert.deepEqual(JSON.parse(texto), { ok: false, erro: 'Dados inválidos.', codigo: 'DADOS_INVALIDOS', detalhes: null });
            assert.deepEqual(linhas, []);
        }
    });
}

test('ajuda: exige sessão, sem cobrança, sem empresa ativa, sem gravar atividade', async () => {
    const c = CASOS[6];
    const { a, postar } = preparar(c, { nivel: 'BLOQUEADO' });
    const r = await postar();
    assert.equal(r.status, 200);
    assert.ok(!a.ordem.includes('atividade') && !a.ordem.includes('comercial'), a.ordem.join());
    assert.deepEqual(a.chamadas[0].args.slice(1), ['2026-11-06', 'Maria']);
    const vazio = preparar(c);
    assert.equal((await vazio.postar({ corpo: { q: '' } })).status, 200, 'o serviço devolve [] no vazio');
    for (const corpo of [{}, { q: 1 }]) assert.equal((await preparar(c).postar({ corpo })).status, 400);
});

/** GET antigo: a recusa não depende do valor nem o repete. */
type Antigo = { nome: string; arquivo: string; url: string; chave: string; cobranca: boolean; concessao: boolean; semChave?: { sufixo: string; servico: string; args?: unknown[] } };
const ANTIGOS: Antigo[] = [
    { nome: 'contratos', arquivo: 'app/api/admin/contratos/lista/route.ts', url: '/api/admin/contratos/lista', chave: 'busca', cobranca: true, concessao: false },
    { nome: 'biblioteca', arquivo: 'app/api/admin/convites/biblioteca/route.ts', url: '/api/admin/convites/biblioteca', chave: 'busca', cobranca: true, concessao: false, semChave: { sufixo: '', servico: 'listarConvites' } },
    { nome: 'clientes', arquivo: 'app/api/admin/clientes/route.ts', url: '/api/admin/clientes', chave: 'q', cobranca: true, concessao: false, semChave: { sufixo: '?limit=10', servico: 'listarClientesCrm' } },
    { nome: 'privacidade', arquivo: 'app/api/admin/atendimento/privacidade/route.ts', url: '/api/admin/atendimento/privacidade', chave: 'contato', cobranca: true, concessao: false, semChave: { sufixo: '', servico: 'situacaoPrivacidade' } },
    { nome: 'empresas', arquivo: 'app/api/desenvolvedor/empresas/route.ts', url: '/api/desenvolvedor/empresas', chave: 'busca', cobranca: false, concessao: true, semChave: { sufixo: '?situacao=ATIVA&pagina=2', servico: 'listarEmpresas', args: [{ situacao: 'ATIVA', pagina: '2' }] } },
    { nome: 'interessadas', arquivo: 'app/api/desenvolvedor/interessadas/route.ts', url: '/api/desenvolvedor/interessadas', chave: 'busca', cobranca: false, concessao: true, semChave: { sufixo: '?status=ABERTAS', servico: 'listarInteressadas', args: [{ status: 'ABERTAS', pagina: undefined }] } },
];
const SERVICOS_DE_BUSCA = ['buscarClientesCrm', 'listarFestasParaConvite', 'listarContratosPaginados', 'listarContratosImportados', 'situacaoPrivacidade', 'listarEmpresas', 'listarInteressadas', 'listarConvites', 'listarClientesCrm'];

for (const g of ANTIGOS) {
    test(`GET antigo ${g.nome}: chave vazia, repetida e codificada dão 410 sem eco, GET e HEAD, sem serviço nem transação`, async () => {
        const codificada = encodeURIComponent(g.chave).replace(g.chave[0], `%${g.chave.charCodeAt(0).toString(16)}`);
        for (const sufixo of [`?${g.chave}=`, `?${g.chave}`, `?${g.chave}=MARIA_SINTETICA`, `?${g.chave}=MARIA_SINTETICA&${g.chave}=CPF_12345678901`, `?${codificada}=MARIA_SINTETICA`, `?x=1&${g.chave}=MARIA_SINTETICA`]) {
            for (const metodo of ['GET', 'HEAD']) {
                const a = ambienteDeRotas();
                const rota = a.rota(g.arquivo);
                const manipulador = rota[metodo] ?? rota.GET; // HEAD deriva do GET no Next.
                const { valor: r, linhas } = await comConsole(() => manipulador(pedido(`${g.url}${sufixo}`, { metodo })));
                const texto = await r.text();
                assert.equal(r.status, 410, `${metodo} ${sufixo}`);
                assert.equal(r.headers.get('cache-control'), 'no-store');
                assert.match(texto, /Atualize a página para buscar\./);
                assert.doesNotMatch(texto, MARCAS); assert.doesNotMatch(linhas.join(), MARCAS);
                assert.equal(linhas.length, 0);
                assert.deepEqual(a.chamadas.filter((x) => SERVICOS_DE_BUSCA.includes(x.nome) || x.nome === 'withTenantTransaction'), [], `${metodo} ${sufixo}`);
            }
        }
    });

    test(`GET antigo ${g.nome}: o 410 não passa à frente de sessão, contexto, cobrança ou concessão`, async () => {
        const sufixo = `?${g.chave}=MARIA_SINTETICA`;
        const obter = (c: Partial<Ambiente['cenario']>, o: OpcoesPedido = {}) => ambienteDeRotas(c).rota(g.arquivo).GET(pedido(`${g.url}${sufixo}`, { metodo: 'GET', ...o }));
        assert.equal((await obter({ semSessao: true })).status, 401);
        assert.equal((await obter({}, { contexto: 'sessao-antiga' })).status, 409);
        assert.equal((await obter({ nivel: 'BLOQUEADO' })).status, g.cobranca ? 402 : 410);
        assert.equal((await obter({ nivel: 'SOMENTE_LEITURA' })).status, 410);
        if (g.concessao) assert.equal((await obter({ concedido: false })).status, 404);
    });

    if (g.semChave) {
        const s = g.semChave;
        test(`GET ${g.nome} sem a chave segue igual a hoje`, async () => {
            const a = ambienteDeRotas();
            const r = await a.rota(g.arquivo).GET(pedido(`${g.url}${s.sufixo}`, { metodo: 'GET' }));
            assert.equal(r.status, 200);
            const chamada = a.chamadas.find((x) => x.nome === s.servico);
            assert.ok(chamada, s.servico);
            if (s.args) assert.deepEqual(chamada.args.slice(1), s.args);
        });
    }
}

test('GET da biblioteca: festas=true dá 410 mesmo sem busca; lista de convites sem as chaves não muda', async () => {
    const a = ambienteDeRotas();
    const r = await a.rota('app/api/admin/convites/biblioteca/route.ts').GET(pedido('/api/admin/convites/biblioteca?festas=true', { metodo: 'GET' }));
    assert.equal(r.status, 410);
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    assert.deepEqual(await r.json(), { ok: false, erro: 'Atualize a página para buscar.' });
    assert.deepEqual(a.chamadas, []);
});

test('GET de contratos: sempre 410, sem chave nenhuma, sem serviço', async () => {
    const a = ambienteDeRotas();
    const r = await a.rota('app/api/admin/contratos/lista/route.ts').GET(pedido('/api/admin/contratos/lista', { metodo: 'GET' }));
    assert.equal(r.status, 410);
    assert.deepEqual(a.chamadas, []);
});

test('privacidade GET sem chave: recentes, sem filtro de contato', async () => {
    const a = ambienteDeRotas();
    const r = await a.rota('app/api/admin/atendimento/privacidade/route.ts').GET(pedido('/api/admin/atendimento/privacidade', { metodo: 'GET' }));
    assert.equal(r.status, 200);
    assert.deepEqual(a.chamadas[0].args.length, 1);
});

test('rotas pais: POST de escrita segue como escrita, com 402 em SOMENTE_LEITURA', async () => {
    const a = ambienteDeRotas({ nivel: 'SOMENTE_LEITURA' });
    const r = await a.rota('app/api/admin/clientes/route.ts').POST(pedido('/api/admin/clientes', { corpo: {} }));
    assert.equal(r.status, 402);
    assert.deepEqual(a.chamadas, []);
});

/** Busca real sobre corpus sintético: o dublê do serviço não prova o que a rota monta. */
function corpusSintetico() {
    const textos = new Map([
        ['publico.md', '# Público\n\n## Como enviar o xilofone discriminante\n\nPasso a passo publicado.'],
        ['pendente.md', '# Pendente\n\n## Xilofone discriminante pendente\n\nxilofone discriminante'],
        ['empresa.md', '# Empresa\n\n## Xilofone discriminante da empresa\n\nxilofone discriminante'],
        ['futuro.md', '# Futuro\n\n## Xilofone discriminante futuro\n\nxilofone discriminante'],
        ['vencido.md', '# Vencido\n\n## Xilofone discriminante vencido\n\nxilofone discriminante'],
    ]);
    const doc = (id: string, extra: object) => ({ arquivo: `${id}.md`, id, titulo: id, versao: 1, vigenteDesde: '2026-10-01', vigenteAte: null, situacao: 'APROVADO', acl: { tipo: 'PLATAFORMA' }, sha256: createHash('sha256').update(textos.get(`${id}.md`)!, 'utf8').digest('hex'), ...extra });
    return montarCorpus({
        versao: 1,
        documentos: [doc('publico', {}), doc('pendente', { situacao: 'PENDENTE_APROVACAO' }), doc('empresa', { acl: { tipo: 'EMPRESA', empresaId: '11111111-1111-4111-8111-111111111111' } }), doc('futuro', { vigenteDesde: '2027-01-01' }), doc('vencido', { vigenteAte: '2026-10-15' })],
    }, (arquivo) => textos.get(arquivo) ?? null);
}
const buscaReal = () => carregarModulo('lib/suporte/central.ts', {}, new Map());

test('ajuda com busca real: só o publicado e vigente; restrito, pendente, futuro e vencido não aparecem', async () => {
    const a = ambienteDeRotas({}, { 'suporte/central': buscaReal(), 'conhecimento/carregar': { carregarCorpusAprovado: () => corpusSintetico() } });
    const r = await a.rota('app/api/ajuda/busca/route.ts').POST(pedido('/api/ajuda/busca', { corpo: { q: 'xilofone discriminante' } }));
    assert.equal(r.status, 200);
    const corpo = await r.json() as { data: Array<{ id: string; href: string; secao: string }> };
    assert.deepEqual(corpo.data.map((d) => d.id), ['publico']);
    assert.match(corpo.data[0].href, /^\/admin\/ajuda\/publico#secao-\d+$/);
});

test('ajuda com corpus indisponível: lista vazia, e o log do carregador é fixo, sem o termo', async () => {
    const { carregarCorpusAprovado } = carregarModulo('lib/conhecimento/carregar.ts', {}, new Map()) as { carregarCorpusAprovado(pasta?: string): unknown };
    const pasta = join(tmpdir(), `sem-corpus-${process.pid}-${Date.now()}`);
    const a = ambienteDeRotas({}, { 'suporte/central': buscaReal(), 'conhecimento/carregar': { carregarCorpusAprovado: () => carregarCorpusAprovado(pasta) } });
    const rota = a.rota('app/api/ajuda/busca/route.ts');
    const { valor: r, linhas } = await comConsole(() => rota.POST(pedido('/api/ajuda/busca', { corpo: { q: 'MARIA_SINTETICA_CORPUS' } })));
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json() as { data: unknown[] }).data, []);
    assert.deepEqual(linhas, ['[Kidmais MCP] corpus de conhecimento indisponível: LEITURA']);
});

test('destinos de consultaAdmin: cada um tem rota com POST, e toda rota de consulta está na lista', async () => {
    const { DESTINOS_DE_CONSULTA } = carregarModulo('lib/http/admin-fetch.ts', {}, new Map()) as unknown as { DESTINOS_DE_CONSULTA: ReadonlySet<string> };
    assert.deepEqual([...DESTINOS_DE_CONSULTA].sort(), CASOS.map((c) => c.url).sort());
    for (const c of CASOS) assert.equal(`app${c.url}/route.ts`, c.arquivo);
});
