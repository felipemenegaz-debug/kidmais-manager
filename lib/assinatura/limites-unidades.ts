import type { DbExecutor } from '../db/contracts';
import { lerEstadoComercial, type EstadoComercial } from './estado.ts';
import { empresaIsenta, schemaPlanosInstalado } from './ofertas.ts';

/**
 * Unidades por empresa (U1, migration 138): só LEITURA. A liberação é gravada apenas pelo painel do desenvolvedor
 * (lib/desenvolvedor/empresas.ts). Nenhum caminho de pagamento, oferta, webhook, reconciliação ou login chama este módulo:
 * só a ficha da plataforma e "Meu plano", e só com UNIDADES_MULTIPLAS=true.
 */
/**
 * Limite do plano (informativo): null = sem limite (só a empresa isenta). Premium inclui 3 unidades; acima disso, cada unidade
 * é extra (R$ 147/mês) e entra pela liberação da plataforma (decisão de Felipe, 02/12/2026, que substitui a de 01/12 com
 * unidades ilimitadas). O limite não é permissão: criar continua exigindo a liberação ativa da plataforma (pode_criar) e
 * uso < unidades autorizadas.
 */
export const LIMITE_UNIDADES: Readonly<Record<'essencial' | 'profissional' | 'premium', number | null>> =
    Object.freeze({ essencial: 1, profissional: 1, premium: 3 });
/** Limite do teste vigente. Questão aberta com Felipe (01/12/2026): continua 2 até ele decidir; os testes leem esta constante. */
export const LIMITE_UNIDADES_TESTE = 2;
export const TABELA_UNIDADES = 'empresa_unidades_liberacao';

type Ambiente = Record<string, string | undefined>;
export const unidadesLigadas = (env: Ambiente = process.env) => env.UNIDADES_MULTIPLAS === 'true';

export type EstadoUnidades = 'SEM_ASSINATURA' | 'ISENTA' | 'CONTRATO' | 'TESTE_VIGENTE' | 'TESTE_VENCIDO' | 'SEM_PLANO_CONFIRMADO';
export type Liberacao = { podeCriar: boolean; unidades: number; revisao: number; atualizadoEm: string };
export type ResolucaoUnidades =
    | {
        estado: EstadoUnidades; situacaoGravada: string | null; plano: string | null; limitePlano: number | null;
        liberacao: Liberacao | null; uso: number; acimaDoPlano: boolean; permiteCriar: boolean;
    }
    | { estado: 'INDISPONIVEL' };

/** Motivo da troca: a mesma regra de aparar e medir do CHECK kidmais_138_motivo_ck (ver unidades-motivo.ts). */
export { normalizarMotivo, tamanhoEmPontos, motivoValido, MOTIVO_MIN, MOTIVO_MAX, MOTIVO_MAX_UTF16 } from './unidades-motivo.ts';

const SAVEPOINT = 'kidmais_unidades';
/** SQLSTATE do erro do PostgreSQL (mesma regra do registro de migrations), ou null. */
const sqlstateDe = (e: unknown) => {
    const x = e as { severity?: unknown; code?: unknown } | null;
    return typeof x?.severity === 'string' && typeof x?.code === 'string' && /^[0-9A-Z]{5}$/.test(x.code) ? x.code : null;
};
/** Erro que não se recupera com ROLLBACK TO: sem SQLSTATE (programação), conexão (08), desligamento (57P01–57P03), FATAL/PANIC. */
const fatal = (e: unknown) => {
    const c = sqlstateDe(e);
    const sev = (e as { severity?: unknown } | null)?.severity;
    return !c || c.startsWith('08') || ['57P01', '57P02', '57P03'].includes(c) || sev === 'FATAL' || sev === 'PANIC';
};

/**
 * Roda \`fn\` dentro de UM savepoint. Sucesso: RELEASE. Erro recuperável da consulta (com SQLSTATE): ROLLBACK TO + RELEASE e
 * devolve INDISPONIVEL; a transação de quem chamou segue utilizável. Erro fatal, sem SQLSTATE, ou falha do próprio
 * ROLLBACK TO/RELEASE: propagado (plano U1 §10.10).
 */
async function protegido<T>(tx: DbExecutor, fn: () => Promise<T>): Promise<T | 'INDISPONIVEL'> {
    await tx.query(`SAVEPOINT ${SAVEPOINT}`);
    let valor: T;
    try {
        valor = await fn();
    }
    catch (erro) {
        if (fatal(erro)) throw erro;
        await tx.query(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`);
        await tx.query(`RELEASE SAVEPOINT ${SAVEPOINT}`);
        return 'INDISPONIVEL';
    }
    await tx.query(`RELEASE SAVEPOINT ${SAVEPOINT}`);
    return valor;
}

async function lerLiberacao(tx: DbExecutor, empresaId: string): Promise<{ tabela: false } | { tabela: true; liberacao: Liberacao | null }> {
    const ok = (await tx.query<{ ok: boolean }>(`SELECT to_regclass('public.${TABELA_UNIDADES}') IS NOT NULL AS ok`)).rows[0]?.ok === true;
    if (!ok) return { tabela: false };
    const l = (await tx.query<{ pode_criar: boolean; unidades_autorizadas: number; revisao: number; atualizado_em: string }>(
        `SELECT pode_criar, unidades_autorizadas, revisao,
                to_char(atualizado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS atualizado_em
           FROM ${TABELA_UNIDADES} WHERE empresa_id = $1::uuid`, [empresaId])).rows[0];
    return { tabela: true, liberacao: l ? { podeCriar: l.pode_criar === true, unidades: Number(l.unidades_autorizadas), revisao: Number(l.revisao), atualizadoEm: l.atualizado_em } : null };
}

/**
 * Sondagem protegida da 138 (passos 1 e 2 do resolvedor), usada pelo painel ANTES da trava da empresa:
 * null = tabela ausente; 'INDISPONIVEL' = leitura falhou (ex.: sem SELECT); senão a linha (ou null sem linha).
 */
export async function sondarLiberacao(tx: DbExecutor, empresaId: string): Promise<{ liberacao: Liberacao | null } | null | 'INDISPONIVEL'> {
    const r = await protegido(tx, () => lerLiberacao(tx, empresaId));
    if (r === 'INDISPONIVEL') return r;
    return r.tabela ? { liberacao: r.liberacao } : null;
}

/** Situações que permitem a liberação: isenta, contrato Premium confirmado e teste vigente. */
export const concede = (r: { estado: EstadoUnidades; plano: string | null }) =>
    r.estado === 'ISENTA' || r.estado === 'TESTE_VIGENTE' || (r.estado === 'CONTRATO' && r.plano === 'premium');

type Classificacao = { estado: EstadoUnidades; situacaoGravada: string | null; plano: string | null; limitePlano: number | null } | 'INDISPONIVEL';

async function classificar(tx: DbExecutor, empresaId: string, estado: EstadoComercial): Promise<Classificacao> {
    if (!estado.instalado) return { estado: 'SEM_ASSINATURA', situacaoGravada: null, plano: null, limitePlano: 1 };
    if (!await schemaPlanosInstalado(tx)) return 'INDISPONIVEL';
    const linha = (await tx.query<{ situacao: string; teste_fim: string | null; plano: string | null }>(
        `SELECT a.situacao, to_char(a.teste_fim AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS teste_fim, c.plano
           FROM empresa_assinaturas a
           LEFT JOIN assinatura_contratacoes c ON c.id = a.contratacao_atual_id AND c.empresa_id = a.empresa_id AND c.estado = 'CONFIRMADA'
          WHERE a.empresa_id = $1::uuid`, [empresaId])).rows[0];
    const situacaoGravada = linha?.situacao ?? null;
    const plano = linha?.plano === null || linha?.plano === undefined ? null : String(linha.plano).toLowerCase();
    // §3: contrato confirmado de plano fora do mapa é INDISPONIVEL antes de tudo, inclusive da isenção.
    if (plano !== null && !Object.hasOwn(LIMITE_UNIDADES, plano)) return 'INDISPONIVEL';
    // ISENTA antes da linha de assinatura (F2/F5) e do contrato conhecido; a situação gravada é lida aqui dentro, no mesmo
    // savepoint (§10.6).
    if (await empresaIsenta(tx, empresaId)) return { estado: 'ISENTA', situacaoGravada, plano: null, limitePlano: null };
    if (!linha) return { estado: 'SEM_ASSINATURA', situacaoGravada: null, plano: null, limitePlano: 1 };
    if (plano !== null)
        return { estado: 'CONTRATO', situacaoGravada, plano, limitePlano: LIMITE_UNIDADES[plano as keyof typeof LIMITE_UNIDADES] };
    if (linha.situacao === 'TESTE') {
        // O mesmo instante do estado comercial: nenhuma segunda leitura do relógio. teste_fim = agora já é vencido.
        const vigente = linha.teste_fim !== null && Date.parse(estado.agora) < Date.parse(linha.teste_fim);
        return vigente
            ? { estado: 'TESTE_VIGENTE', situacaoGravada, plano: null, limitePlano: LIMITE_UNIDADES_TESTE }
            : { estado: 'TESTE_VENCIDO', situacaoGravada, plano: null, limitePlano: 1 };
    }
    return { estado: 'SEM_PLANO_CONFIRMADO', situacaoGravada, plano: null, limitePlano: 1 };
}

/**
 * Situação de unidades da empresa, numa leitura só e dentro de UM savepoint (sondagem, linha, estado comercial quando não
 * vem pronto, isenção, plano e contagem). null = tabela 138 ausente, ou (com soComLinha) empresa sem linha de liberação.
 * Não grava nada e não recusa nada: a recusa ao criar unidade nasce na U2.
 */
export async function resolverUnidades(tx: DbExecutor, empresaId: string, opcoes: { estado?: EstadoComercial; soComLinha?: boolean } = {}): Promise<ResolucaoUnidades | null> {
    const r = await protegido(tx, async (): Promise<ResolucaoUnidades | null> => {
        const lida = await lerLiberacao(tx, empresaId);
        if (!lida.tabela) return null;
        if (!lida.liberacao && opcoes.soComLinha) return null;
        const estado = opcoes.estado ?? await lerEstadoComercial(tx, empresaId);
        const c = await classificar(tx, empresaId, estado);
        if (c === 'INDISPONIVEL') return { estado: 'INDISPONIVEL' };
        const contagem = (await tx.query<{ n: string | number }>(
            `SELECT count(*) AS n FROM estabelecimentos WHERE empresa_id = $1::uuid AND status <> 'DESATIVADO'`, [empresaId])).rows[0];
        const uso = Math.max(1, Number(contagem?.n ?? 0));
        const liberacao = lida.liberacao;
        const permite = concede(c);
        // §10.14: enquanto a situação permite e há linha, o teto informativo é o maior entre o limite do plano e o autorizado,
        // MESMO revogada (revogar só desliga a criação: podeCriar decide permiteCriar, não o teto); quando a situação não
        // permite, só o limite do plano. Sem limite (isenta) nunca está acima.
        const teto = c.limitePlano === null ? null
            : permite && liberacao ? Math.max(c.limitePlano, liberacao.unidades) : c.limitePlano;
        return {
            ...c, liberacao, uso,
            acimaDoPlano: teto !== null && uso > teto,
            permiteCriar: liberacao !== null && liberacao.podeCriar && estado.acesso.nivel === 'COMPLETO' && uso < liberacao.unidades && permite,
        };
    });
    return r === 'INDISPONIVEL' ? { estado: 'INDISPONIVEL' } : r;
}
