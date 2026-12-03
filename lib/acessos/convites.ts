import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { DbExecutor } from '../db/contracts';
import { withTransaction as withTransactionPadrao } from '../db/postgres';
import { registrarAuditoria as registrarAuditoriaPadrao } from '../clientes/repositories/auditoria.repository';
import { consumirLimite, prazoDoLimite } from '../autenticacao/service.ts';
import { consumirOrigem } from './limite-origem.ts';
import { conferirSenha as conferirSenhaPadrao, criarHashSenha as criarHashSenhaPadrao, hashToken } from '../autenticacao/senha.ts';
import { nomePapelSistema, type NivelSistema } from '../autenticacao/papeis.ts';
import { concederPerfilFesta, inserirIdentidadeNeutra, marcarAtor } from '../autenticacao/usuarios.ts';
import { erroAcesso, isAcessoServiceError } from './erros.ts';
import { criarEnviarEmail, linkComToken, mensagemComprovanteAceite, mensagemConvite, origemPublica, type EnviarEmail } from './email.ts';
import { avaliarAceiteEmpresa, declaracaoAuditada, MENSAGEM_DADOS_MUDARAM, MENSAGEM_EMPRESA_INCOMPLETA, MENSAGEM_EXIGENCIA_MUDOU, paraTela, type AceiteEmpresaTela, type DeclaracaoAuditada } from './aceite-empresa.ts';
import { MENSAGEM_VERSAO_MUDOU, registrarAceites, versoesConferem } from '../cadastro/aceites-legais.ts';
import { validarNovaSenha, type ContextoRequisicao } from './senha-propria.ts';
import { mascararEmail, nomeObrigatorio } from './validacao.ts';
import { exigirVaga } from '../assinatura/limites-usuarios.ts';

/**
 * Convite de acesso a UMA empresa (063, convites_acesso).
 *
 * - Criado só pelo painel do desenvolvedor (provisionamento ou ficha da empresa). Não cria usuário nem vínculo.
 * - Token de 32 bytes; só o hash fica no banco; o link leva o token no fragmento (#). Validade de 7 dias.
 * - Reenvio gera token novo (o link anterior deixa de valer), com intervalo mínimo e limite de envios.
 * - Aceite: e-mail sem conta define nome e senha (identidade com papel global neutro); e-mail com conta confirma com
 *   a senha atual (limite compartilhado com o login). Cria/ativa só a membership da empresa do convite.
 * - O envio acontece depois do commit e o resultado real (enviado / não enviado e por quê) volta para a tela.
 */
export const VALIDADE_CONVITE_DIAS = 7;
export const INTERVALO_REENVIO_SEGUNDOS = 60;
export const MAXIMO_ENVIOS = 10;
const REGRA_ORIGEM_CONVITE = { namespace: 'convite', janelaSegundos: 900, limite: 30 } as const;

export type PapelConvite = 'ADMINISTRATIVO' | 'REPRESENTANTE_AUTORIZADO';
export type ConvitesDeps = {
    withTransaction: typeof withTransactionPadrao;
    registrarAuditoria: typeof registrarAuditoriaPadrao;
    criarHashSenha: typeof criarHashSenhaPadrao;
    conferirSenha: typeof conferirSenhaPadrao;
    enviarEmail: EnviarEmail;
    gerarToken: () => string;
};
export function convitesDepsPadrao(): ConvitesDeps {
    return {
        withTransaction: withTransactionPadrao,
        registrarAuditoria: registrarAuditoriaPadrao,
        criarHashSenha: criarHashSenhaPadrao,
        conferirSenha: conferirSenhaPadrao,
        enviarEmail: criarEnviarEmail(),
        gerarToken: () => randomBytes(32).toString('base64url'),
    };
}

export type ResultadoEnvioConvite = { enviado: true; destino: string } | { enviado: false; destino: string; motivo: string };

type LinhaConvite = {
    id: string; empresa_id: string; email: string; nome_sugerido: string | null; papel: PapelConvite; status: 'PENDENTE' | 'ACEITO' | 'CANCELADO';
    expira_em: string; expirado: boolean; envios: number; ultimo_envio_em: string | null; criado_por: string; criado_em: string;
    aceito_em: string | null; cancelado_em: string | null;
};

const COLUNAS = `c.id, c.empresa_id, c.email, c.nome_sugerido, c.papel, c.status, c.expira_em::text, (c.status = 'PENDENTE' AND c.expira_em <= clock_timestamp()) AS expirado,
  c.envios, c.ultimo_envio_em::text, c.criado_por, c.criado_em::text, c.aceito_em::text, c.cancelado_em::text`;

export type ConviteResumo = {
    id: string; email: string; nomeSugerido: string | null; papel: PapelConvite; nivel: string;
    situacao: 'PENDENTE' | 'EXPIRADO' | 'ACEITO' | 'CANCELADO'; expiraEm: string; envios: number; ultimoEnvioEm: string | null;
    criadoEm: string; aceitoEm: string | null; canceladoEm: string | null;
};

export function resumoConvite(c: LinhaConvite): ConviteResumo {
    return {
        id: c.id, email: c.email, nomeSugerido: c.nome_sugerido, papel: c.papel, nivel: nomePapelSistema(c.papel),
        situacao: c.status === 'PENDENTE' && c.expirado ? 'EXPIRADO' : c.status, expiraEm: c.expira_em, envios: c.envios,
        ultimoEnvioEm: c.ultimo_envio_em, criadoEm: c.criado_em, aceitoEm: c.aceito_em, canceladoEm: c.cancelado_em,
    };
}

export async function listarConvitesDaEmpresa(tx: DbExecutor, empresaId: string) {
    const linhas = (await tx.query<LinhaConvite>(`SELECT ${COLUNAS} FROM convites_acesso c WHERE c.empresa_id = $1::uuid ORDER BY c.criado_em DESC LIMIT 200`, [empresaId])).rows;
    return linhas.map(resumoConvite);
}

/**
 * Cria o convite dentro da transação do chamador (que já provou a autoridade de desenvolvedor e travou a empresa).
 * Recusa quando a pessoa já tem vínculo nesta empresa (ativo, desativado ou removido) ou já há convite pendente válido.
 * Convite pendente vencido do mesmo e-mail é cancelado e substituído.
 */
export async function criarConviteNaTransacao(tx: DbExecutor, deps: Pick<ConvitesDeps, 'gerarToken'>, input: {
    empresaId: string; email: string; nomeSugerido: string | null; papel: PapelConvite; criadoPor: string;
}) {
    const empresa = (await tx.query<{ status: string }>('SELECT status FROM empresas WHERE id = $1::uuid FOR UPDATE', [input.empresaId])).rows[0];
    if (!empresa)
        throw erroAcesso('NAO_ENCONTRADO', 'Empresa não encontrada.', 404);
    if (empresa.status !== 'ATIVA')
        throw erroAcesso('CONFLITO', 'Só uma empresa ativa recebe convites. Reative a empresa antes.', 409);
    const vinculo = (await tx.query<{ status: string }>(
        `SELECT m.status FROM memberships m JOIN usuarios_administrativos u ON u.id = m.usuario_id
          WHERE m.empresa_id = $1::uuid AND u.email = $2 FOR UPDATE OF m`, [input.empresaId, input.email])).rows[0];
    if (vinculo?.status === 'ATIVA')
        throw erroAcesso('CONFLITO', 'Esta pessoa já tem acesso ativo a esta empresa.', 409);
    if (vinculo?.status === 'SUSPENSA')
        throw erroAcesso('CONFLITO', 'O vínculo desta pessoa com a empresa está desativado. Reative o vínculo em vez de convidar.', 409);
    if (vinculo?.status === 'REVOGADA')
        throw erroAcesso('CONFLITO', 'O acesso desta pessoa a esta empresa foi removido definitivamente e não pode ser reaberto.', 409);
    const pendente = (await tx.query<LinhaConvite>(`SELECT ${COLUNAS} FROM convites_acesso c WHERE c.empresa_id = $1::uuid AND c.email = $2 AND c.status = 'PENDENTE' FOR UPDATE`, [input.empresaId, input.email])).rows[0];
    if (pendente && !pendente.expirado)
        throw erroAcesso('CONFLITO', 'Já existe convite pendente para este e-mail nesta empresa. Use "Reenviar".', 409, { conviteId: pendente.id });
    await exigirVaga(tx, input.empresaId);
    if (pendente)
        await tx.query("UPDATE convites_acesso SET status = 'CANCELADO', cancelado_por = $2 WHERE id = $1", [pendente.id, input.criadoPor]);
    const token = deps.gerarToken();
    const criado = (await tx.query<{ id: string; expira_em: string }>(
        `INSERT INTO convites_acesso (empresa_id, email, nome_sugerido, papel, token_hash, expira_em, criado_por)
         VALUES ($1::uuid, $2, $3, $4, $5, clock_timestamp() + make_interval(days => $6::int), $7) RETURNING id, expira_em::text`,
        [input.empresaId, input.email, input.nomeSugerido, input.papel, hashToken(token), VALIDADE_CONVITE_DIAS, input.criadoPor])).rows[0];
    return { id: criado.id, token, expiraEm: criado.expira_em, substituiu: pendente?.id ?? null };
}

/** Gera token novo para um convite pendente desta empresa (vencido ou não), respeitando intervalo e limite de envios. */
export async function renovarConviteNaTransacao(tx: DbExecutor, deps: Pick<ConvitesDeps, 'gerarToken'>, empresaId: string, conviteId: string) {
    await tx.query('SELECT id FROM empresas WHERE id=$1::uuid FOR UPDATE', [empresaId]);
    const c = (await tx.query<LinhaConvite & { segundos_desde_envio: number | null }>(
        `SELECT ${COLUNAS}, extract(epoch FROM clock_timestamp() - c.ultimo_envio_em)::int AS segundos_desde_envio
           FROM convites_acesso c WHERE c.id = $1::uuid AND c.empresa_id = $2::uuid FOR UPDATE`, [conviteId, empresaId])).rows[0];
    if (!c)
        throw erroAcesso('NAO_ENCONTRADO', 'Convite não encontrado nesta empresa.', 404);
    if (c.status !== 'PENDENTE')
        throw erroAcesso('CONFLITO', c.status === 'ACEITO' ? 'Este convite já foi aceito.' : 'Este convite foi cancelado. Crie um novo.', 409);
    if (c.segundos_desde_envio !== null && c.segundos_desde_envio < INTERVALO_REENVIO_SEGUNDOS) {
        const aguardar = INTERVALO_REENVIO_SEGUNDOS - c.segundos_desde_envio;
        throw erroAcesso('LIMITE_TENTATIVAS', `Aguarde ${aguardar} segundos para reenviar.`, 429, { retryAfterSegundos: aguardar });
    }
    if (c.envios >= MAXIMO_ENVIOS)
        throw erroAcesso('LIMITE_TENTATIVAS', 'Este convite atingiu o limite de envios. Cancele e crie um novo.', 429);
    await exigirVaga(tx, empresaId, c.expirado ? 1 : 0);
    const token = deps.gerarToken();
    const renovado = (await tx.query<{ expira_em: string }>(
        `UPDATE convites_acesso SET token_hash = $2, expira_em = clock_timestamp() + make_interval(days => $3::int) WHERE id = $1 RETURNING expira_em::text`,
        [c.id, hashToken(token), VALIDADE_CONVITE_DIAS])).rows[0];
    return { id: c.id, email: c.email, papel: c.papel, token, expiraEm: renovado.expira_em };
}

export async function cancelarConviteNaTransacao(tx: DbExecutor, empresaId: string, conviteId: string, atorId: string) {
    const c = (await tx.query<LinhaConvite>(`SELECT ${COLUNAS} FROM convites_acesso c WHERE c.id = $1::uuid AND c.empresa_id = $2::uuid FOR UPDATE`, [conviteId, empresaId])).rows[0];
    if (!c)
        throw erroAcesso('NAO_ENCONTRADO', 'Convite não encontrado nesta empresa.', 404);
    if (c.status !== 'PENDENTE')
        throw erroAcesso('CONFLITO', c.status === 'ACEITO' ? 'Este convite já foi aceito; desative o vínculo se necessário.' : 'Este convite já está cancelado.', 409);
    await tx.query("UPDATE convites_acesso SET status = 'CANCELADO', cancelado_por = $2 WHERE id = $1", [c.id, atorId]);
    return { id: c.id, email: c.email, papel: c.papel };
}

/**
 * Envia o e-mail de um convite já gravado e, só se o provedor aceitar, conta o envio.
 * Nunca lança: devolve o resultado real para a tela e para a auditoria.
 */
export async function enviarConvite(deps: Pick<ConvitesDeps, 'withTransaction' | 'enviarEmail'>, input: { conviteId: string; email: string; empresaNome: string; papel: PapelConvite; token: string }): Promise<ResultadoEnvioConvite> {
    const destino = mascararEmail(input.email);
    try {
        const mensagem = mensagemConvite({ para: input.email, empresa: input.empresaNome, papel: nomePapelSistema(input.papel), link: linkComToken('/acesso/convite', input.token), validadeDias: VALIDADE_CONVITE_DIAS });
        await deps.enviarEmail(mensagem);
    }
    catch (error) {
        const motivo = isAcessoServiceError(error) ? error.message : 'Falha inesperada no envio. Nada foi enviado.';
        return { enviado: false, destino, motivo };
    }
    await deps.withTransaction((tx) => tx.query("UPDATE convites_acesso SET envios = envios + 1, ultimo_envio_em = clock_timestamp() WHERE id = $1 AND status = 'PENDENTE'", [input.conviteId]));
    return { enviado: true, destino };
}

// ---------------------------------------------------------------------------------------------------------------
// Fluxo público (quem recebeu o link)
// ---------------------------------------------------------------------------------------------------------------

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export type ConsultaConvite =
    | { situacao: 'INVALIDO' }
    | { situacao: 'PENDENTE' | 'EXPIRADO' | 'ACEITO' | 'CANCELADO' | 'EMPRESA_INDISPONIVEL'; empresa: string; email: string; nivel: string; contaExistente: boolean;
        /** Só no convite pendente do primeiro representante, com a 149 instalada: a tela pede o aceite pela empresa. */
        aceiteEmpresa?: AceiteEmpresaTela };

/** Consulta para a tela de aceite. Só quem tem o token vê empresa e e-mail do convite. */
export async function consultarConvite(raw: unknown, ctx: ContextoRequisicao, deps: Pick<ConvitesDeps, 'withTransaction'> = convitesDepsPadrao()): Promise<ConsultaConvite> {
    const token = tokenSchema.safeParse((raw as { token?: unknown } | null)?.token);
    return deps.withTransaction(async (tx) => {
        // Sem IP confiável, a janela é a do próprio link (nunca uma chave que tranque todo mundo).
        const recusa = await consumirOrigem(tx, ctx.ip, REGRA_ORIGEM_CONVITE, { porIdentificador: token.success ? hashToken(token.data) : 'TOKEN_MALFORMADO' });
        if (recusa)
            throw erroAcesso('LIMITE_TENTATIVAS', 'Muitas tentativas. Aguarde alguns minutos.', 429, recusa.aguardar ? { retryAfterSegundos: recusa.aguardar } : undefined);
        if (!token.success)
            return { situacao: 'INVALIDO' as const };
        const c = (await tx.query<LinhaConvite & { empresa_nome: string; empresa_status: string; conta: boolean }>(
            `SELECT ${COLUNAS}, e.nome AS empresa_nome, e.status AS empresa_status,
                    EXISTS (SELECT 1 FROM usuarios_administrativos u WHERE u.email = c.email) AS conta
               FROM convites_acesso c JOIN empresas e ON e.id = c.empresa_id WHERE c.token_hash = $1`, [hashToken(token.data)])).rows[0];
        if (!c)
            return { situacao: 'INVALIDO' as const };
        const situacao = c.status === 'PENDENTE' && c.empresa_status !== 'ATIVA' ? 'EMPRESA_INDISPONIVEL' as const : resumoConvite(c).situacao;
        const aceite = situacao === 'PENDENTE' ? await avaliarAceiteEmpresa(tx, c) : null;
        return { situacao, empresa: c.empresa_nome, email: c.email, nivel: nomePapelSistema(c.papel), contaExistente: c.conta, ...(aceite ? { aceiteEmpresa: paraTela(aceite) } : {}) };
    });
}

const aceiteSchema = z.object({
    token: tokenSchema,
    nome: nomeObrigatorio(2, 120).optional(),
    senha: z.string().max(512),
    confirmacao: z.string().max(512).optional(),
    // Aceite pela empresa. Só é conferido quando o servidor decide que este convite o exige; senão é ignorado (inclusive
    // `false`). O selo é o que a consulta emitiu para a razão social, o documento e os textos que a tela mostrou.
    aceiteEmpresa: z.boolean().optional(),
    termosVersao: z.string().max(40).optional(),
    privacidadeVersao: z.string().max(40).optional(),
    seloAceite: z.string().max(64).optional(),
}).strict();

export type ResultadoComprovante = { enviado: true; destino: string } | { enviado: false; destino: string; motivo: string };
export type AtorComprovante = { origem: string; atorTipo: 'SISTEMA' } | { origem: string; atorTipo: 'USUARIO'; usuarioId: string };

/** Pendência do comprovante: gravada na MESMA transação do aceite; resolvida só por um resultado `enviado: true`. */
export const ACAO_COMPROVANTE_PENDENTE = 'ACEITE_EMPRESA_COMPROVANTE_PENDENTE';
export const ACAO_COMPROVANTE_RESULTADO = 'ACEITE_EMPRESA_COMPROVANTE';

type FonteComprovante = { email: string; empresa_id: string; usuario_id: string; declaracao: DeclaracaoAuditada | null };

/**
 * F2: envia o comprovante de um convite JÁ aceito, montado só com a declaração gravada na transação do aceite
 * (empresa, razão social, documento, versões e instante), com a chave idempotente do convite. Usado logo depois do
 * commit e no reenvio pelo Painel. O convite fica travado (FOR UPDATE) do envio até o registro do resultado: tentativas
 * simultâneas entram em fila e, havendo `enviado: true` gravado, devolvem esse sucesso sem chamar o provedor de novo.
 * Não lança por falha de envio (pode lançar se nem a leitura funcionar); `null` = este convite não tem aceite pela
 * empresa. Se o resultado não gravar junto com o envio, há mais uma tentativa; se nem assim, a pendência segue aberta
 * e o reenvio repete a mesma chave idempotente no provedor.
 */
export async function processarComprovanteAceite(deps: Pick<ConvitesDeps, 'withTransaction' | 'registrarAuditoria' | 'enviarEmail'>, conviteId: string, ctx: ContextoRequisicao, ator: AtorComprovante): Promise<ResultadoComprovante | null> {
    const idempotencia = `aceite-convite:${conviteId}`;
    let resultado: ResultadoComprovante | null = null;
    let registro: Parameters<ConvitesDeps['registrarAuditoria']>[0] | null = null;
    try {
        const saida = await deps.withTransaction(async (tx) => {
            const f = (await tx.query<FonteComprovante>(
                `SELECT c.email, c.empresa_id, c.aceito_usuario_id AS usuario_id, a.dados_depois -> 'aceiteEmpresa' AS declaracao
                   FROM convites_acesso c
                   JOIN LATERAL (SELECT dados_depois FROM auditoria WHERE acao = 'CONVITE_ACEITO' AND entidade_tipo = 'CONVITE_ACESSO' AND entidade_id = c.id
                                  ORDER BY criado_em DESC LIMIT 1) a ON true
                  WHERE c.id = $1::uuid AND c.status = 'ACEITO' FOR UPDATE OF c`, [conviteId])).rows[0];
            const d = f?.declaracao;
            if (!f || !d?.empresa || !d.aceitoEm)
                return { nulo: true as const };
            const destino = mascararEmail(f.email);
            // Comando SEPARADO, depois da trava: em READ COMMITTED cada comando lê o que já foi confirmado. Um reenvio
            // concorrente que esperou a trava enxerga aqui o resultado gravado pelo primeiro (no mesmo comando da trava,
            // o EXISTS usaria a foto anterior à espera).
            const jaEnviado = (await tx.query<{ ja_enviado: boolean }>(
                `SELECT EXISTS (SELECT 1 FROM auditoria r WHERE r.acao = '${ACAO_COMPROVANTE_RESULTADO}' AND r.entidade_tipo = 'CONVITE_ACESSO'
                                  AND r.entidade_id = $1::uuid AND r.dados_depois ->> 'enviado' = 'true') AS ja_enviado`, [conviteId])).rows[0]?.ja_enviado === true;
            if (jaEnviado)
                return { nulo: false as const, resultado: { enviado: true as const, destino } };
            try {
                await deps.enviarEmail({ ...mensagemComprovanteAceite({
                    para: f.email, empresa: d.empresa, razaoSocial: d.razaoSocial ?? d.empresa, documento: d.documento,
                    aceitoEm: d.aceitoEm, termos: d.termos, privacidade: d.privacidade, origem: origemPublica(),
                }), idempotencia });
                resultado = { enviado: true, destino };
            }
            catch (error) {
                resultado = { enviado: false, destino, motivo: isAcessoServiceError(error) ? error.message : 'Falha inesperada no envio. Nada foi enviado.' };
            }
            registro = {
                atorTipo: ator.atorTipo, usuarioId: ator.atorTipo === 'USUARIO' ? ator.usuarioId : null, acao: ACAO_COMPROVANTE_RESULTADO, entidadeTipo: 'CONVITE_ACESSO', entidadeId: conviteId,
                dadosDepois: { empresaId: f.empresa_id, usuarioId: f.usuario_id, enviado: resultado.enviado, destino, motivo: resultado.enviado ? null : resultado.motivo, idempotencia },
                origem: ator.origem, requestId: ctx.requestId, ip: ctx.ip, userAgent: ctx.userAgent,
            };
            await deps.registrarAuditoria(registro, tx);
            return { nulo: false as const, resultado };
        });
        return saida.nulo ? null : saida.resultado;
    }
    catch (error) {
        // Falhou antes do envio (leitura, trava): nada foi enviado; quem chamou decide (o aceite já está gravado).
        if (!resultado || !registro)
            throw error;
    }
    // O envio aconteceu, mas o resultado não gravou junto: mais uma tentativa, só da auditoria.
    const pendente = registro;
    try {
        await deps.withTransaction((tx) => deps.registrarAuditoria(pendente, tx));
    }
    catch {
        console.warn(`[acessos] resultado do comprovante do convite ${conviteId} não foi registrado; a pendência segue aberta no Painel.`);
    }
    return resultado;
}

const RECUSA_GENERICA = 'Não foi possível aceitar o convite com estes dados.';

export async function aceitarConvite(raw: unknown, ctx: ContextoRequisicao, deps: ConvitesDeps = convitesDepsPadrao()) {
    const parsed = aceiteSchema.safeParse(raw);
    if (!parsed.success)
        throw erroAcesso('DADOS_INVALIDOS', 'Dados inválidos.', 400);
    const input = parsed.data;
    // Conta nova: só a validação barata aqui. O hash (scrypt) é calculado depois do limite por origem e só para
    // convite válido de e-mail sem conta — token falso ou excesso de tentativas nunca custa um scrypt.
    if (input.confirmacao !== undefined)
        validarNovaSenha(input.senha, input.confirmacao);
    const resultado = await deps.withTransaction(async (tx) => {
        const recusa = await consumirOrigem(tx, ctx.ip, REGRA_ORIGEM_CONVITE, { porIdentificador: hashToken(input.token) });
        if (recusa)
            return { tipo: 'limite' as const, aguardar: recusa.aguardar };
        const inicial = (await tx.query<LinhaConvite>(`SELECT ${COLUNAS} FROM convites_acesso c WHERE c.token_hash = $1`, [hashToken(input.token)])).rows[0];
        if (!inicial || inicial.status !== 'PENDENTE' || inicial.expirado) return { tipo: 'link' as const };
        // Usuário → empresa → convite: não segurar o convite antes de disputar a trava de vagas.
        const conta = (await tx.query<{ id: string; senha_hash: string; ativo: boolean }>('SELECT id, senha_hash, ativo FROM usuarios_administrativos WHERE email = $1 FOR UPDATE', [inicial.email])).rows[0];
        const empresa = (await tx.query<{ nome: string; status: string }>('SELECT nome, status FROM empresas WHERE id = $1 FOR UPDATE', [inicial.empresa_id])).rows[0];
        const c = (await tx.query<LinhaConvite>(`SELECT ${COLUNAS} FROM convites_acesso c WHERE c.token_hash = $1 FOR UPDATE`, [hashToken(input.token)])).rows[0];
        if (!c || c.status !== 'PENDENTE' || c.expirado)
            return { tipo: 'link' as const };
        if (c.empresa_id!==inicial.empresa_id || c.email!==inicial.email) return { tipo: 'link' as const };
        if (empresa?.status !== 'ATIVA')
            return { tipo: 'empresa' as const };
        // F1 (149): o primeiro representante aceita os textos legais em nome da empresa. Decidido aqui, com a empresa e
        // o convite travados; o que o navegador mandou só vale como a marcação da caixa e as versões que ele viu.
        const aceiteEmpresa = await avaliarAceiteEmpresa(tx, { ...c, empresa_nome: empresa.nome }, { travar: true });
        if (aceiteEmpresa) {
            if (aceiteEmpresa.bloqueio)
                return { tipo: 'empresa-incompleta' as const };
            // A tela não mostrou a caixa (sem selo): a exigência apareceu depois que ela foi aberta (ex.: o representante
            // ativo deixou de estar ativo). Pedir para marcar uma caixa que não está na tela não teria saída: 409 e recarga.
            if (input.seloAceite === undefined)
                return { tipo: 'exigencia-mudou' as const };
            if (input.aceiteEmpresa !== true)
                return { tipo: 'aceite-empresa' as const };
            if (!versoesConferem(input.termosVersao ?? '', input.privacidadeVersao ?? ''))
                return { tipo: 'versao' as const };
            // Razão social, documento ou textos mudaram depois que a tela foi aberta: a marcação não vale para eles.
            if (input.seloAceite !== aceiteEmpresa.selo)
                return { tipo: 'dados-mudaram' as const };
        }
        let usuarioId: string;
        let contaNova = false;
        if (conta) {
            // Conta existente: prova de posse pela senha atual; a janela é a MESMA do login (5 por 15 min por e-mail).
            if (!await consumirLimite(tx, 'IDENTIFICADOR', c.email, { janelaSegundos: 900, limite: 5 }))
                return { tipo: 'limite' as const, aguardar: await prazoDoLimite(tx, 'IDENTIFICADOR', c.email) };
            if (!await deps.conferirSenha(input.senha, conta.senha_hash) || !conta.ativo) {
                await deps.registrarAuditoria({ atorTipo: 'SISTEMA', acao: 'CONVITE_ACEITE_RECUSADO', entidadeTipo: 'CONVITE_ACESSO', entidadeId: c.id,
                    dadosDepois: { empresaId: c.empresa_id, resultado: 'RECUSADO', motivo: 'CREDENCIAL' }, origem: 'CONVITE_PUBLICO', requestId: ctx.requestId, ip: ctx.ip, userAgent: ctx.userAgent }, tx);
                return { tipo: 'credencial' as const };
            }
            usuarioId = conta.id;
        }
        else {
            if (input.confirmacao === undefined || !input.nome)
                return { tipo: 'conta-nova-incompleta' as const };
            usuarioId = await inserirIdentidadeNeutra(tx, c.email, { nome: input.nome }, await deps.criarHashSenha(input.senha));
            contaNova = true;
        }
        await marcarAtor(tx, usuarioId);
        const vinculo = (await tx.query<{ id: string; status: string; papel: string }>('SELECT id, status, papel FROM memberships WHERE empresa_id = $1 AND usuario_id = $2 FOR UPDATE', [c.empresa_id, usuarioId])).rows[0];
        if (vinculo && vinculo.status !== 'PENDENTE' && vinculo.status !== 'ATIVA')
            return { tipo: 'vinculo' as const, status: vinculo.status };
        // Vínculo ATIVO é preservado com o papel que já tem. Com o aceite pela empresa em jogo, esse papel não é o de
        // representante (senão a empresa já teria representante e o aceite não seria pedido): a declaração em nome da
        // empresa não pode ser gravada por quem continuará com outro papel.
        if (aceiteEmpresa && vinculo?.status === 'ATIVA' && vinculo.papel !== c.papel)
            return { tipo: 'papel-conflito' as const };
        // Aceitar troca a reserva válida pelo vínculo, sem somar duas vezes.
        if (vinculo?.status !== 'ATIVA') await exigirVaga(tx, c.empresa_id, 0);
        let membershipId = vinculo?.id;
        if (!membershipId) {
            membershipId = (await tx.query<{ id: string }>(
                `INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), $3) RETURNING id`,
                [c.empresa_id, usuarioId, c.papel])).rows[0].id;
        }
        if (vinculo?.status !== 'ATIVA') {
            await tx.query('UPDATE memberships SET papel = $3 WHERE id = $1 AND empresa_id = $2', [membershipId, c.empresa_id, c.papel]);
            await tx.query("UPDATE memberships SET status = 'ATIVA' WHERE id = $1 AND empresa_id = $2", [membershipId, c.empresa_id]);
            await concederPerfilFesta(tx, c.empresa_id, membershipId, (c.papel === 'REPRESENTANTE_AUTORIZADO' ? 'GESTAO' : 'EQUIPE') as NivelSistema, c.criado_por);
        }
        // O hash/prova de senha pode atravessar a expiração. Conferir no banco ao concluir;
        // lançar dentro da transação desfaz também a identidade/vínculo criados nesta tentativa.
        const aceito = await tx.query(`UPDATE convites_acesso SET status = 'ACEITO', aceito_usuario_id = $2, membership_id = $3
            WHERE id = $1 AND status = 'PENDENTE' AND expira_em > clock_timestamp() RETURNING id`, [c.id, usuarioId, membershipId]);
        if (aceito.rowCount !== 1)
            throw erroAcesso('LINK_INVALIDO', 'Este convite é inválido, já foi usado ou expirou. Peça um novo convite.', 410);
        const implantacao = (await tx.query<{ implantacao: string }>(
            `UPDATE plataforma_empresas_cadastro SET implantacao = 'EM_CONFIGURACAO', atualizado_por = $2
              WHERE empresa_id = $1 AND implantacao = 'AGUARDANDO_PRIMEIRO_ACESSO' RETURNING implantacao`, [c.empresa_id, usuarioId])).rows[0];
        // Mesma transação do aceite do convite: ou os dois ficam gravados, ou nenhum.
        let declaracao: DeclaracaoAuditada | null = null;
        if (aceiteEmpresa) {
            const { versoes, aceitoEm } = await registrarAceites(tx, usuarioId, c.empresa_id, 'CONVITE_GESTAO', ctx);
            if (!aceitoEm)
                throw new Error('Aceite gravado sem instante.');
            declaracao = declaracaoAuditada(aceiteEmpresa, versoes, { empresa: empresa.nome, aceitoEm });
        }
        await deps.registrarAuditoria({
            atorTipo: 'USUARIO', usuarioId, acao: 'CONVITE_ACEITO', entidadeTipo: 'CONVITE_ACESSO', entidadeId: c.id,
            dadosDepois: { empresaId: c.empresa_id, membershipId, papel: c.papel, contaNova, vinculoJaAtivo: vinculo?.status === 'ATIVA', implantacao: implantacao?.implantacao ?? null,
                aceiteEmpresa: declaracao, resultado: 'SUCESSO' },
            origem: 'CONVITE_PUBLICO', requestId: ctx.requestId, ip: ctx.ip, userAgent: ctx.userAgent,
        }, tx);
        if (declaracao) {
            // Pendência durável do comprovante, na mesma transação: se o processo cair depois do commit, ela continua
            // aberta (sem resultado `enviado: true`) e o Painel mostra o reenvio.
            await deps.registrarAuditoria({
                atorTipo: 'SISTEMA', acao: ACAO_COMPROVANTE_PENDENTE, entidadeTipo: 'CONVITE_ACESSO', entidadeId: c.id,
                dadosDepois: { empresaId: c.empresa_id, usuarioId, idempotencia: `aceite-convite:${c.id}` },
                origem: 'CONVITE_PUBLICO', requestId: ctx.requestId, ip: ctx.ip, userAgent: ctx.userAgent,
            }, tx);
        }
        return { tipo: 'ok' as const, empresa: empresa.nome, contaNova, conviteId: c.id, comAceiteEmpresa: declaracao !== null, destino: mascararEmail(c.email) };
    });
    switch (resultado.tipo) {
        case 'ok': {
            if (!resultado.comAceiteEmpresa)
                return { aceito: true as const, empresa: resultado.empresa, contaNova: resultado.contaNova };
            // O aceite já está gravado: nenhuma falha daqui em diante pode virar erro na resposta. A pendência segue aberta.
            const pendente = { enviado: false as const, destino: resultado.destino, motivo: 'Não foi possível preparar o comprovante agora. O aceite está registrado e a equipe iA.Fest pode reenviá-lo.' };
            const envio = await processarComprovanteAceite(deps, resultado.conviteId, ctx, { origem: 'CONVITE_PUBLICO', atorTipo: 'SISTEMA' })
                .catch(() => pendente) ?? pendente;
            return { aceito: true as const, empresa: resultado.empresa, contaNova: resultado.contaNova, aceiteEmpresa: { registrado: true as const, comprovante: envio } };
        }
        case 'empresa-incompleta': throw erroAcesso('CONFLITO', MENSAGEM_EMPRESA_INCOMPLETA, 409);
        case 'aceite-empresa': throw erroAcesso('DADOS_INVALIDOS', 'Para aceitar o convite, marque a caixa de aceite dos Termos de Uso e do Aviso de Privacidade em nome da empresa.', 400);
        case 'versao': throw erroAcesso('DADOS_INVALIDOS', MENSAGEM_VERSAO_MUDOU, 409);
        case 'dados-mudaram': throw erroAcesso('DADOS_INVALIDOS', MENSAGEM_DADOS_MUDARAM, 409);
        case 'exigencia-mudou': throw erroAcesso('CONFLITO', MENSAGEM_EXIGENCIA_MUDOU, 409);
        case 'papel-conflito': throw erroAcesso('CONFLITO', 'Você já tem acesso a esta empresa com outro nível. Peça à equipe iA.Fest para ajustar o seu acesso antes de aceitar em nome da empresa.', 409);
        case 'limite': throw erroAcesso('LIMITE_TENTATIVAS', 'Muitas tentativas. Aguarde 15 minutos e tente novamente.', 429, resultado.aguardar ? { retryAfterSegundos: resultado.aguardar } : undefined);
        case 'link': throw erroAcesso('LINK_INVALIDO', 'Este convite é inválido, já foi usado ou expirou. Peça um novo convite.', 410);
        case 'empresa': throw erroAcesso('CONFLITO', 'O acesso a esta empresa está indisponível no momento.', 409);
        case 'conta-nova-incompleta': throw erroAcesso('DADOS_INVALIDOS', 'Informe seu nome, a senha e a confirmação para criar o acesso.', 400);
        case 'vinculo': throw erroAcesso('CONFLITO', resultado.status === 'SUSPENSA' ? 'Seu acesso a esta empresa está desativado. Fale com o responsável.' : 'Seu acesso a esta empresa foi removido e não pode ser reaberto por convite.', 409);
        default: throw erroAcesso('DADOS_INVALIDOS', RECUSA_GENERICA, 400);
    }
}
