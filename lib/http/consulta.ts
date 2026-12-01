import { ZodError, type z } from 'zod';
import { AcessoServiceError } from '../acessos/erros.ts';
import { ClienteServiceError } from '../clientes/services/errors.ts';
import { PacoteAdminError } from '../comercial/pacotes-admin.ts';
import { ConviteError } from '../convites/domain.ts';
import { RECUSA_PAINEL } from '../desenvolvedor/autorizacao.ts';

/**
 * Consulta com termo no corpo (POST), para dado pessoal não ir em URL. Importado só pelas rotas: se admin-crm-api.ts ou
 * consultas-post.ts passassem a importá-lo, ele entraria no fecho do B-23.
 *
 * Garantia, por estágio: o termo só entra em escopo depois de lerConsulta. Erros de sessão, CSRF, comercial e concessão
 * ocorrem antes e seguem como hoje. Daí em diante, nada do erro original chega à resposta nem ao console: erro conhecido
 * é refeito só com constantes, e o resto vira ErroConsulta. URL de GET antigo, Referer e cabeçalhos existem antes e estão
 * fora desta garantia.
 */
export const LIMITE_CONSULTA_BYTES = 4096;

const DADOS_INVALIDOS = 'Dados inválidos.';
export const MENSAGEM_GET_ANTIGO = 'Atualize a página para buscar.';
export const MENSAGEM_GRANDE_DEMAIS = 'Consulta grande demais.';
export const MENSAGEM_TIPO = 'Envie a consulta em JSON.';

const recusa = (mensagem: string, status: number) => new ClienteServiceError('DADOS_INVALIDOS', mensagem, status);

/** GET com o termo na URL (aba antiga): 410, sem eco. Quem chama confere presença da chave com `has`, sem ler o valor. */
export function recusaGetAntigo() {
    return recusa(MENSAGEM_GET_ANTIGO, 410);
}

async function lerBytes(request: Request) {
    const leitor = request.body?.getReader();
    if (!leitor) return new Uint8Array();
    const partes: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        let parte: ReadableStreamReadResult<Uint8Array>;
        try { parte = await leitor.read(); }
        catch { throw recusa(DADOS_INVALIDOS, 400); }
        if (parte.done) break;
        total += parte.value.byteLength;
        if (total > LIMITE_CONSULTA_BYTES) {
            await leitor.cancel().catch(() => undefined);
            throw recusa(MENSAGEM_GRANDE_DEMAIS, 413);
        }
        partes.push(parte.value);
    }
    const bytes = new Uint8Array(total);
    let posicao = 0;
    for (const parte of partes) { bytes.set(parte, posicao); posicao += parte.byteLength; }
    return bytes;
}

/**
 * Lê o corpo da consulta: conta bytes no fluxo, sem confiar em Content-Length, e valida o objeto original antes de
 * projetar campos. Lança em vez de devolver resposta: o `responder` de convites embrulharia uma Response dentro de `data`.
 * Nenhuma recusa repete texto, chave desconhecida ou `issues`.
 */
export async function lerConsulta<S extends z.ZodType>(request: Request, schema: S): Promise<z.output<S>> {
    if (!/^application\/json\s*(;|$)/i.test(request.headers.get('content-type') ?? '')) throw recusa(MENSAGEM_TIPO, 415);
    const bytes = await lerBytes(request);
    let bruto: unknown;
    try { bruto = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw recusa(DADOS_INVALIDOS, 400); }
    const lido = schema.safeParse(bruto);
    if (!lido.success) throw recusa(DADOS_INVALIDOS, 400);
    return lido.data;
}

export type RotaConsulta = 'contratos' | 'festas' | 'clientes' | 'privacidade' | 'empresas' | 'interessadas' | 'ajuda';

/** Códigos que descrevem a classe da falha, sem dado. Metadado não confiável: serve só para diagnóstico. */
const CATEGORIAS: ReadonlySet<string> = new Set(['42P01', '42703', '42883', '23505', '40001', '40P01', '57014', '53300', '55P03', '08006', '08001', '25P02']);

/**
 * Falha inesperada da consulta. Sem `cause`, `details` ou cópia de `message`, `name` ou `stack` do original. `code` só em
 * 42P01, que `tabelaAusente` precisa para manter o 503 em `falhar` (lib/acessos/http.ts).
 */
export class ErroConsulta extends Error {
    readonly code?: '42P01';
    readonly categoria: string;
    constructor(rota: RotaConsulta, categoria: string) {
        super(`Falha interna na consulta (${rota}).`);
        this.name = `ErroConsulta:${categoria}`;
        this.categoria = categoria;
        if (categoria === '42P01') this.code = '42P01';
    }
}

/** Texto exato de provar-tenant.ts: conferido em consulta.test.ts contra o erro real. */
export const MENSAGEM_TENANT = 'A sessão administrativa não comprova a empresa autorizada.';
export const MENSAGENS_CONVITE = {
    habilitado: { mensagem: 'Convites ainda não estão disponíveis neste ambiente.', status: 503 },
    permissao: { mensagem: 'Sem permissão para acessar os convites.', status: 403 },
    regularizar: { mensagem: 'O buffet precisa regularizar o acesso ao sistema.', status: 402 },
} as const;
export const CODIGOS_PRIVACIDADE = ['ATENDIMENTO_CONTATO_INVALIDO', 'ATENDIMENTO_ACESSO_NEGADO', 'ATENDIMENTO_AMBIENTE_INVALIDO'] as const;

type Conhecido = { coincide(e: object): boolean; refazer(): Error };

const exato = (e: object, classe: abstract new (...a: never[]) => object) => Object.getPrototypeOf(e) === classe.prototype;
/** Só propriedade própria de dados: um acessor não é chamado, porque poderia lançar outro erro ou devolver algo diferente a cada leitura. */
const dado = (e: object, chave: string) => { const d = Object.getOwnPropertyDescriptor(e, chave); return d && 'value' in d ? d.value as unknown : undefined; };
const campos = (e: object) => ({ code: dado(e, 'code'), message: dado(e, 'message'), httpStatus: dado(e, 'httpStatus'), status: dado(e, 'status') });

const tenant: Conhecido = {
    coincide: (e) => exato(e, PacoteAdminError) && campos(e).code === 'TENANT_NAO_COMPROVADO' && campos(e).message === MENSAGEM_TENANT && campos(e).httpStatus === 403,
    refazer: () => new PacoteAdminError('TENANT_NAO_COMPROVADO', MENSAGEM_TENANT, 403),
};
const convite = (mensagem: string, status: number): Conhecido => ({
    coincide: (e) => exato(e, ConviteError) && campos(e).message === mensagem && campos(e).status === status,
    refazer: () => new ConviteError(mensagem, status),
});
const atendimento = (codigo: string): Conhecido => ({
    coincide: (e) => exato(e, Error) && campos(e).message === codigo,
    refazer: () => new Error(codigo),
});
const painel: Conhecido = {
    coincide: (e) => exato(e, AcessoServiceError) && campos(e).code === 'NAO_ENCONTRADO' && campos(e).message === RECUSA_PAINEL && campos(e).httpStatus === 404,
    refazer: () => new AcessoServiceError('NAO_ENCONTRADO', RECUSA_PAINEL, 404),
};

/** Por valor exato: classe, código, mensagem e status. Só cresce assim, nunca por regex. */
const CONHECIDOS: Record<RotaConsulta, readonly Conhecido[]> = {
    contratos: [tenant],
    clientes: [tenant],
    festas: [...Object.values(MENSAGENS_CONVITE).map((c) => convite(c.mensagem, c.status)), tenant],
    privacidade: [...CODIGOS_PRIVACIDADE.map(atendimento), tenant],
    empresas: [painel],
    interessadas: [painel],
    ajuda: [],
};

/** Onde o wrapper não registra erro desconhecido, comTermo emite uma linha fixa. Nos outros, o wrapper já registra. */
const SEM_LOG_DO_WRAPPER: ReadonlySet<RotaConsulta> = new Set(['festas', 'privacidade']);

function categoriaDe(erro: unknown) {
    const code = typeof erro === 'object' && erro !== null ? dado(erro, 'code') : undefined;
    return typeof code === 'string' && CATEGORIAS.has(code) ? code : 'outro';
}

function classificar(rota: RotaConsulta, erro: unknown): Error | ErroConsulta {
    if (erro instanceof ZodError || erro instanceof SyntaxError) return recusa(DADOS_INVALIDOS, 400);
    if (typeof erro === 'object' && erro !== null) {
        const conhecido = CONHECIDOS[rota].find((c) => c.coincide(erro));
        if (conhecido) return conhecido.refazer();
    }
    return new ErroConsulta(rota, categoriaDe(erro));
}

function refeito(rota: RotaConsulta, erro: unknown): Error {
    // Um Proxy pode lançar até em instanceof ou getPrototypeOf: aqui nada do objeto original escapa.
    let classificado: Error;
    try { classificado = classificar(rota, erro); }
    catch { classificado = new ErroConsulta(rota, 'outro'); }
    if (!(classificado instanceof ErroConsulta)) return classificado;
    const falha = classificado;
    if (SEM_LOG_DO_WRAPPER.has(rota)) console.error(`[consulta] falha interna (${rota}, ${falha.categoria})`);
    return falha;
}

/**
 * Envolve o estágio em que o termo já está em escopo (transação e serviço). O erro original nunca segue: nem o conhecido,
 * que pode trazer `details`, `cause` ou propriedades extras.
 */
export async function comTermo<T>(rota: RotaConsulta, trabalho: () => Promise<T>): Promise<T> {
    try { return await trabalho(); }
    catch (erro) { throw refeito(rota, erro); }
}
