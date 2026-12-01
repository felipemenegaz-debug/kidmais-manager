import { createRequire } from 'node:module';
import { inspect } from 'node:util';
import { carregarModulo } from '../acessos/teste-carregador.ts';

/**
 * Só para testes: carrega as rotas de consulta com guarda, paywall, wrappers de erro e consulta.ts REAIS, e dublês apenas
 * no banco, na sessão e nos serviços. Nunca abre banco. Usado por consultas-post.test.ts e consultas-rotas.test.ts.
 */
const req = createRequire(import.meta.url);
const { NextRequest } = req('next/server') as { NextRequest: new (url: string, init?: RequestInit) => Request & { nextUrl: URL } };

export const ORIGEM = 'http://localhost:3000';
const TOKEN = 'a'.repeat(43);
export const SESSAO = { id: 's1', usuario_id: 'u1', nome: 'Pessoa', cargo: null, papel: 'REPRESENTANTE_AUTORIZADO', empresa_ativa_id: 'e1' };

export type Nivel = 'COMPLETO' | 'SOMENTE_LEITURA' | 'BLOQUEADO';
export type Cenario = { semSessao?: boolean; nivel: Nivel; concedido: boolean; erroServico?: unknown; erroTenant?: unknown };
export type Chamada = { nome: string; args: unknown[] };
export type Modulo = Record<string, unknown>;
export type Manipulador = (r: unknown) => Promise<Response>;
export type Rota = Record<string, Manipulador>;

export type Ambiente = {
    cenario: Cenario;
    chamadas: Chamada[];
    ordem: string[];
    auditorias: unknown[];
    rota(arquivo: string): Rota;
    modulo(arquivo: string): Modulo;
    classes: {
        ClienteServiceError: new (code: string, message: string, status: number, details?: unknown) => Error;
        PacoteAdminError: new (code: string, message: string, status: number, details?: unknown) => Error;
        ConviteError: new (message: string, status: number) => Error;
        AcessoServiceError: new (code: string, message: string, status: number, details?: unknown) => Error;
    };
};

const RESULTADOS: Record<string, unknown> = {
    listarContratosPaginados: { itens: [], proximoCursor: null, contagens: {} },
    listarContratosImportados: [],
    listarFestasParaConvite: [],
    listarConvites: [],
    buscarClientesCrm: [],
    listarClientesCrm: [],
    situacaoPrivacidade: { conversas: [], arquivos: [] },
    listarEmpresas: { itens: [], total: 0, porPagina: 25 },
    listarInteressadas: { itens: [], total: 0, porPagina: 25 },
    buscarNaCentral: [],
};

export function ambienteDeRotas(cenarioInicial: Partial<Cenario> = {}, extras: Record<string, unknown> = {}): Ambiente {
    delete process.env.ADMIN_AUTH_ORIGIN;
    process.env.CONVITES_ENABLED = 'true';
    const cenario: Cenario = { nivel: 'COMPLETO', concedido: true, ...cenarioInicial };
    const chamadas: Chamada[] = [], ordem: string[] = [], auditorias: unknown[] = [];
    const cache = new Map<string, Modulo>();
    const erros = carregarModulo('lib/clientes/services/errors.ts', {}, cache);
    const ClienteServiceError = erros.ClienteServiceError as Ambiente['classes']['ClienteServiceError'];
    const banco = {
        async query(sql: string) {
            ordem.push(/UPDATE sessoes_administrativas/.test(sql) ? 'atividade' : 'sql');
            if (/plataforma_desenvolvedores/.test(sql)) return { rows: cenario.concedido ? [{ id: 'd' }] : [], rowCount: cenario.concedido ? 1 : 0 };
            return { rows: [], rowCount: 0 };
        },
    };
    const servico = (nome: string) => async (...args: unknown[]) => {
        chamadas.push({ nome, args });
        ordem.push(nome);
        if (cenario.erroServico !== undefined) throw cenario.erroServico;
        return RESULTADOS[nome] ?? null;
    };
    const proibido = (nome: string) => async () => { chamadas.push({ nome, args: [] }); throw new Error(`não deveria chamar ${nome}`); };
    const senha = carregarModulo('lib/autenticacao/senha.ts', {}, cache) as { hashToken(t: string): string };
    const dbl: Record<string, unknown> = {
        'db/postgres': { db: () => banco, withTransaction: async (fn: (tx: unknown) => unknown) => fn(banco) },
        'autenticacao/service': {
            authError: (message = 'Autenticação administrativa necessária.', status = 401, details?: unknown) => new ClienteServiceError('AUTENTICACAO_ADMINISTRATIVA', message, status, details),
            consultarSessao: async (token: string) => {
                ordem.push('sessao');
                if (cenario.semSessao || token !== TOKEN) throw new ClienteServiceError('AUTENTICACAO_ADMINISTRATIVA', 'Autenticação administrativa necessária.', 401);
                return { ...SESSAO, csrf_hash: senha.hashToken('csrf-ok') };
            },
        },
        'assinatura/estado': { lerEstadoComercial: async () => { ordem.push('comercial'); return { acesso: { nivel: cenario.nivel, motivo: 'TESTE_ENCERRADO', ate: null } }; } },
        'saas/provar-tenant': {
            withTenantTransaction: async (_s: unknown, empresaId: unknown, fn: (tx: unknown, t: unknown) => unknown) => {
                chamadas.push({ nome: 'withTenantTransaction', args: [empresaId] });
                ordem.push('tenant');
                if (cenario.erroTenant !== undefined) throw cenario.erroTenant;
                return fn(banco, { empresaComprovada: 'e1' });
            },
        },
        'contratos/services/lista-contratos': { ...carregarModulo('lib/contratos/services/lista-contratos.ts', { 'db/postgres': { db: () => banco } }), listarContratosPaginados: servico('listarContratosPaginados') },
        'contratos/importados': { listarContratosImportados: servico('listarContratosImportados') },
        'financeiro/calculos': { hojeBrasilia: () => '2026-11-06' },
        'festas/service': { ambienteFesta: async () => { ordem.push('ambienteFesta'); } },
        'convites/biblioteca': { listarFestasParaConvite: servico('listarFestasParaConvite'), listarConvites: servico('listarConvites'), operarBiblioteca: proibido('operarBiblioteca') },
        'convites/service': { habilitado: () => { ordem.push('habilitado'); }, limitarHttp: async () => undefined },
        'clientes/services': { ...erros, buscarClientesCrm: servico('buscarClientesCrm'), listarClientesCrm: servico('listarClientesCrm'), cadastrarClienteInterno: servico('cadastrarClienteInterno') },
        'whatsapp/atendimento/privacidade': {
            situacaoPrivacidade: servico('situacaoPrivacidade'), configurarRetencao: proibido('configurarRetencao'), definirExpiracaoArquivo: proibido('definirExpiracaoArquivo'),
            excluirConversaAPedido: proibido('excluirConversaAPedido'), reativarArquivo: proibido('reativarArquivo'), revogarArquivo: proibido('revogarArquivo'), trocarLinkArquivo: proibido('trocarLinkArquivo'),
        },
        'desenvolvedor/empresas': { listarEmpresas: servico('listarEmpresas'), previaProvisionamento: proibido('previaProvisionamento'), provisionarContratante: proibido('provisionarContratante') },
        'desenvolvedor/interessadas': { listarInteressadas: servico('listarInteressadas') },
        'clientes/repositories/auditoria.repository': { registrarAuditoria: async (a: unknown) => { auditorias.push(a); } },
        'conhecimento/carregar': { carregarCorpusAprovado: () => ({ documentos: [] }) },
        'suporte/central': { buscarNaCentral: servico('buscarNaCentral') },
        ...extras,
    };
    const modulo = (arquivo: string) => carregarModulo(arquivo, dbl, cache);
    return {
        cenario, chamadas, ordem, auditorias, modulo,
        rota: (arquivo) => modulo(arquivo) as unknown as Rota,
        get classes() {
            return {
                ClienteServiceError,
                PacoteAdminError: modulo('lib/comercial/pacotes-admin.ts').PacoteAdminError,
                ConviteError: modulo('lib/convites/domain.ts').ConviteError,
                AcessoServiceError: modulo('lib/acessos/erros.ts').AcessoServiceError,
            } as Ambiente['classes'];
        },
    };
}

export type OpcoesPedido = { metodo?: string; corpo?: unknown; bruto?: string | Uint8Array<ArrayBuffer>; tipo?: string | null; csrf?: string | null; origem?: string | null; contexto?: string | null };

/** NextRequest novo a cada chamada: a guarda guarda a sessão em WeakMap por request. */
export function pedido(url: string, o: OpcoesPedido = {}) {
    const metodo = o.metodo ?? 'POST';
    const escrita = !['GET', 'HEAD'].includes(metodo);
    const headers = new Headers({ cookie: `kidmais_admin_dev=${TOKEN}`, host: 'localhost:3000' });
    if (o.contexto) headers.set('x-kidmais-sessao', o.contexto);
    const origem = o.origem === undefined ? (escrita ? ORIGEM : null) : o.origem;
    if (origem) headers.set('origin', origem);
    const csrf = o.csrf === undefined ? (escrita ? 'csrf-ok' : null) : o.csrf;
    if (csrf) headers.set('x-csrf-token', csrf);
    const tipo = o.tipo === undefined ? (escrita ? 'application/json' : null) : o.tipo;
    if (tipo) headers.set('content-type', tipo);
    const init: { method: string; headers: Headers; body?: string | Uint8Array<ArrayBuffer> } = { method: metodo, headers };
    if (escrita) init.body = o.bruto ?? JSON.stringify(o.corpo ?? {});
    return new NextRequest(`${ORIGEM}${url}`, init);
}

/** Tudo o que foi ao console durante `fn`, já como texto (com profundidade, propriedades ocultas e `cause`). */
export async function comConsole<T>(fn: () => Promise<T>): Promise<{ valor: T; linhas: string[] }> {
    const linhas: string[] = [];
    const c = console as unknown as Record<string, (...a: unknown[]) => void>;
    const originais = Object.fromEntries(['error', 'warn', 'log', 'info', 'debug'].map((m) => [m, c[m]]));
    for (const m of Object.keys(originais)) c[m] = (...a: unknown[]) => { linhas.push(a.map((x) => (typeof x === 'string' ? x : inspect(x, { depth: 8, showHidden: true }))).join(' ')); };
    try { return { valor: await fn(), linhas }; }
    finally { for (const [m, f] of Object.entries(originais)) c[m] = f; }
}
