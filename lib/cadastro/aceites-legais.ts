import type { DbExecutor } from '../db/contracts';
import { erroAcesso } from '../acessos/erros.ts';
import type { ContextoRequisicao } from '../acessos/senha-propria.ts';
import { versaoVigente, type DocumentoLegal } from './documentos-legais.ts';
import { arquivarVersoesVigentes, comprovanteInstalado } from '../assinatura/comprovante.ts';

/**
 * Aceite dos Termos de Uso e do Aviso de Privacidade (069, aceites_documentos_legais), compartilhado pelo cadastro
 * público (CADASTRO, NOVA_EMPRESA) e pelo convite da Gestão (CONVITE_GESTAO, 149). Só inserção: a tabela recusa
 * UPDATE e DELETE.
 */
export type OrigemAceite = 'CADASTRO' | 'NOVA_EMPRESA' | 'CONVITE_GESTAO';
export type VersoesAceitas = Record<DocumentoLegal, { versao: string; hash: string }>;

export const MENSAGEM_VERSAO_MUDOU = 'Os termos ou o aviso de privacidade foram atualizados. Recarregue a página e leia a versão atual.';

export function versoesConferem(termosVersao: string, privacidadeVersao: string) {
    return termosVersao === versaoVigente('TERMOS_USO').versao && privacidadeVersao === versaoVigente('PRIVACIDADE').versao;
}
export function exigirVersoesVigentes(termosVersao: string, privacidadeVersao: string) {
    if (!versoesConferem(termosVersao, privacidadeVersao))
        throw erroAcesso('DADOS_INVALIDOS', MENSAGEM_VERSAO_MUDOU, 409);
}

/** Grava os dois aceites (versão, SHA-256 do texto, IP e navegador) na transação do chamador e devolve o que foi gravado. */
export async function registrarAceites(tx: DbExecutor, usuarioId: string, empresaId: string | null, origem: OrigemAceite, ctx: ContextoRequisicao, versoes?: VersoesAceitas) {
    // 096: o texto integral das versões vigentes fica arquivado junto com o aceite (sem a 096, nada muda).
    if (await comprovanteInstalado(tx)) await arquivarVersoesVigentes(tx);
    const gravadas = {} as VersoesAceitas;
    // Instante gravado pelos próprios INSERTs deste aceite (nunca o histórico do usuário), em UTC com segundos.
    let aceitoEm: string | null = null;
    for (const documento of ['TERMOS_USO', 'PRIVACIDADE'] as const) {
        const v = versoes?.[documento] ?? versaoVigente(documento);
        const r = await tx.query<{ t: string }>(`INSERT INTO aceites_documentos_legais (usuario_id, empresa_id, documento, versao, hash_conteudo, origem, ip, user_agent)
                        VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::inet, $8)
                        RETURNING to_char(aceito_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS t`, [usuarioId, empresaId, documento, v.versao, v.hash, origem, ctx.ip, ctx.userAgent?.slice(0, 1000) ?? null]);
        gravadas[documento] = { versao: v.versao, hash: v.hash };
        aceitoEm = r.rows[0]?.t ?? aceitoEm;
    }
    return { versoes: gravadas, aceitoEm };
}

/**
 * A 149 está instalada quando o CHECK de origem admite CONVITE_GESTAO. Sem ela o convite não pede o aceite pela
 * empresa (o INSERT seria recusado pelo CHECK da 069).
 */
export async function origemConviteInstalada(tx: Pick<DbExecutor, 'query'>) {
    return (await tx.query<{ ok: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.aceites_documentos_legais')
                          AND conname = 'aceites_origem_check' AND contype = 'c' AND convalidated
                          AND pg_get_constraintdef(oid) LIKE '%''CONVITE_GESTAO''%') AS ok`)).rows[0]?.ok === true;
}
