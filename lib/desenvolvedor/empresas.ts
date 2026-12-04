import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { DbExecutor } from '../db/contracts';
import type { SessaoAdmin } from '../autenticacao/service.ts';
import { travarUsuariosNaOrdem } from '../saas/provar-tenant.ts';
import { marcarAtor } from '../autenticacao/usuarios.ts';
import { nomePapelSistema } from '../autenticacao/papeis.ts';
import { erroAcesso, isAcessoServiceError, violacaoUnica, type AcessoErroCodigo } from '../acessos/erros.ts';
import { CODIGO_EMPRESA, emailObrigatorio, mascararEmail, nomeObrigatorio, normalizarDocumentoFiscal, normalizarTelefone, observacoes, sugerirCodigoEmpresa, textoOpcional } from '../acessos/validacao.ts';
import { documentoVigente, documentoVinculado, exigirNomeCivil, travarDocumento } from '../assinatura/documento-contratante.ts';
import { criarConviteNaTransacao, enviarConvite, listarConvitesDaEmpresa, type ResultadoEnvioConvite } from '../acessos/convites.ts';
import { criarEnviarEmail, situacaoEmail, type EnviarEmail } from '../acessos/email.ts';
import { encerrarSessoesSemAcesso, exigirDesenvolvedorNaTransacao, exigirReautenticacaoRecente } from './autorizacao.ts';
import { auditarPainel, diferencas, type ContextoPainel } from './auditoria.ts';
import { buscarSemelhantes, painelDepsPadrao, type PainelDeps } from './interessadas.ts';
import { pendenciasImplantacao } from './implantacao.ts';
import { comercialDaEmpresa, comercialResumo } from './comercial.ts';
import { representacaoDaEmpresa } from './representacao.ts';
import { concede, MOTIVO_MAX, MOTIVO_MIN, motivoValido, normalizarMotivo, resolverUnidades, sondarLiberacao, unidadesLigadas } from '../assinatura/limites-unidades.ts';

/**
 * Contratantes: empresas provisionadas (tabela `empresas`, ciclo no guard) + cadastro administrativo (063).
 *
 * "Em implantação" (D5) = empresa ATIVA com implantação não concluída: o responsável consegue entrar e configurar.
 * Provisionar = empresa PROVISIONAMENTO→ATIVA + cadastro + interessada CONVERTIDA + convite do responsável, numa
 * transação; o e-mail do convite sai depois do commit e o resultado real volta para a tela. Nenhum usuário é criado.
 * Suspender preserva todos os dados; o acesso cai na hora (provarTenant só aceita empresa ATIVA) e as sessões de
 * quem fica sem nenhum outro acesso são encerradas. Reativar devolve ATIVA.
 */
export type EmpresasDeps = PainelDeps & { enviarEmail: EnviarEmail; gerarToken: () => string };
export function empresasDepsPadrao(): EmpresasDeps {
    return { ...painelDepsPadrao, enviarEmail: criarEnviarEmail(), gerarToken: () => randomBytes(32).toString('base64url') };
}

export type StatusEmpresa = 'PROVISIONAMENTO' | 'ATIVA' | 'SUSPENSA' | 'DESATIVADA';
export type Implantacao = 'AGUARDANDO_PRIMEIRO_ACESSO' | 'EM_CONFIGURACAO' | 'CONCLUIDA';
export const ROTULO_IMPLANTACAO: Record<Implantacao, string> = {
    AGUARDANDO_PRIMEIRO_ACESSO: 'Aguardando primeiro acesso', EM_CONFIGURACAO: 'Em configuração', CONCLUIDA: 'Implantação concluída',
};
export type Situacao = 'EM_IMPLANTACAO' | 'ATIVA' | 'SUSPENSA' | 'DESATIVADA' | 'EM_PROVISIONAMENTO';
export const ROTULO_SITUACAO: Record<Situacao, string> = {
    EM_IMPLANTACAO: 'Em implantação', ATIVA: 'Ativa', SUSPENSA: 'Suspensa', DESATIVADA: 'Desativada', EM_PROVISIONAMENTO: 'Em provisionamento',
};
export function situacaoEmpresa(status: StatusEmpresa, implantacao: Implantacao | null): Situacao {
    if (status === 'SUSPENSA') return 'SUSPENSA';
    if (status === 'DESATIVADA') return 'DESATIVADA';
    if (status === 'PROVISIONAMENTO') return 'EM_PROVISIONAMENTO';
    return implantacao && implantacao !== 'CONCLUIDA' ? 'EM_IMPLANTACAO' : 'ATIVA';
}

type LinhaEmpresa = {
    id: string; codigo: string; nome: string; status: StatusEmpresa; criado_em: string; atualizado_em: string;
    cad_empresa: string | null; nome_empresarial: string | null; documento_fiscal: string | null; responsavel_nome: string | null; email: string | null;
    telefone: string | null; observacoes: string | null; interessada_id: string | null; implantacao: Implantacao | null; implantacao_concluida_em: string | null;
    cad_revisao: number | null; membros_ativos: number; convites_pendentes: number; uso?: string | null;
};
const COLUNAS = `e.id, e.codigo, e.nome, e.status, e.criado_em::text, e.atualizado_em::text, c.empresa_id AS cad_empresa, c.nome_empresarial, c.documento_fiscal,
  c.responsavel_nome, c.email, c.telefone, c.observacoes, c.interessada_id, c.implantacao, c.implantacao_concluida_em::text, c.revisao::int AS cad_revisao,
  (SELECT count(*)::int FROM memberships m WHERE m.empresa_id = e.id AND m.status = 'ATIVA') AS membros_ativos,
  (SELECT count(*)::int FROM convites_acesso v WHERE v.empresa_id = e.id AND v.status = 'PENDENTE' AND v.expira_em > clock_timestamp()) AS convites_pendentes`;
const FROM = 'FROM empresas e LEFT JOIN plataforma_empresas_cadastro c ON c.empresa_id = e.id';

export type EmpresaResumo = {
    id: string; codigo: string; nome: string; status: StatusEmpresa; situacao: Situacao; situacaoRotulo: string; criadoEm: string;
    implantacao: Implantacao | null; implantacaoRotulo: string | null; responsavelNome: string | null; email: string | null;
    membrosAtivos: number; convitesPendentes: number; temCadastro: boolean;
    /** 134: CLIENTE (padrão, inclusive sem a 134) ou INTERNA (teste, demonstração, suporte). */
    uso: UsoEmpresa;
};
export type UsoEmpresa = 'CLIENTE' | 'INTERNA';
/** A 134 pode ainda não estar aplicada (o código sobe antes dela): sem a tabela, toda empresa conta como CLIENTE. */
async function usoInstalado(tx: DbExecutor) {
    return (await tx.query<{ ok: boolean }>(`SELECT to_regclass('public.plataforma_empresas_uso') IS NOT NULL AS ok`)).rows[0]?.ok === true;
}
/** Expressão do uso de `e` (sem a 134, a constante: a consulta nunca cita a tabela ausente). */
const usoSql = (instalado: boolean) => instalado ? `COALESCE((SELECT u.uso FROM plataforma_empresas_uso u WHERE u.empresa_id = e.id), 'CLIENTE')` : `'CLIENTE'`;
/** Na lista: junção pela PK da 134 (uma leitura por empresa); sem a 134, nada a juntar e a constante. */
const usoJuncao = (instalado: boolean) => instalado ? 'LEFT JOIN plataforma_empresas_uso u ON u.empresa_id = e.id' : '';
const usoDaJuncao = (instalado: boolean) => instalado ? `COALESCE(u.uso, 'CLIENTE')` : `'CLIENTE'`;

function resumo(l: LinhaEmpresa): EmpresaResumo {
    const situacao = situacaoEmpresa(l.status, l.implantacao);
    return {
        id: l.id, codigo: l.codigo, nome: l.nome, status: l.status, situacao, situacaoRotulo: ROTULO_SITUACAO[situacao], criadoEm: l.criado_em,
        implantacao: l.implantacao, implantacaoRotulo: l.implantacao ? ROTULO_IMPLANTACAO[l.implantacao] : null, responsavelNome: l.responsavel_nome,
        email: l.email, membrosAtivos: l.membros_ativos, convitesPendentes: l.convites_pendentes, temCadastro: Boolean(l.cad_empresa),
        uso: l.uso === 'INTERNA' ? 'INTERNA' : 'CLIENTE',
    };
}

const filtrosSchema = z.object({
    busca: z.string().max(120).optional().transform((v) => (v ?? '').trim()),
    // EM_USO (23/11/2026, pedido de Felipe): clientes não desativadas — é o filtro com que a tela de Contratantes abre.
    // Com a 134 (D-INT-1), as marcadas como INTERNA também ficam fora; INTERNAS = internas não desativadas.
    situacao: z.enum(['TODAS', 'EM_USO', 'INTERNAS', 'EM_IMPLANTACAO', 'ATIVA', 'SUSPENSA', 'DESATIVADA', 'AGUARDANDO_PRIMEIRO_ACESSO', 'EM_CONFIGURACAO']).optional().default('TODAS'),
    pagina: z.coerce.number().int().min(1).max(1000).optional().default(1),
}).strict();

export async function listarEmpresas(sessao: SessaoAdmin, raw: unknown, deps: PainelDeps = painelDepsPadrao) {
    const filtros = filtrosSchema.parse(raw);
    const porPagina = 25;
    return deps.withTransaction(async (tx) => {
        await exigirDesenvolvedorNaTransacao(tx, sessao);
        const termo = filtros.busca ? `%${filtros.busca.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%` : null;
        // CNPJ e telefone ficam só com dígitos no cadastro: "97.310.458/0001-89" também encontra (3+ dígitos, como em interessadas).
        const digitos = filtros.busca.replace(/\D/g, '');
        const instalado = await usoInstalado(tx);
        const uso = usoDaJuncao(instalado);
        const busca = `($1::text IS NULL OR lower(e.nome) LIKE $1 OR e.codigo LIKE $1 OR lower(coalesce(c.nome_empresarial, '')) LIKE $1
              OR coalesce(c.email, '') LIKE $1 OR lower(coalesce(c.responsavel_nome, '')) LIKE $1 OR coalesce(c.documento_fiscal, '') LIKE $1
              OR ($3::text <> '' AND (coalesce(c.documento_fiscal, '') LIKE '%' || $3 || '%' OR coalesce(c.telefone, '') LIKE '%' || $3 || '%')))`;
        const naSituacao = `(CASE $2::text
                WHEN 'TODAS' THEN true
                WHEN 'EM_USO' THEN e.status <> 'DESATIVADA' AND ${uso} = 'CLIENTE'
                WHEN 'INTERNAS' THEN e.status <> 'DESATIVADA' AND ${uso} = 'INTERNA'
                WHEN 'EM_IMPLANTACAO' THEN e.status = 'ATIVA' AND c.implantacao IN ('AGUARDANDO_PRIMEIRO_ACESSO', 'EM_CONFIGURACAO')
                WHEN 'ATIVA' THEN e.status = 'ATIVA' AND (c.implantacao IS NULL OR c.implantacao = 'CONCLUIDA')
                WHEN 'AGUARDANDO_PRIMEIRO_ACESSO' THEN e.status = 'ATIVA' AND c.implantacao = 'AGUARDANDO_PRIMEIRO_ACESSO'
                WHEN 'EM_CONFIGURACAO' THEN e.status = 'ATIVA' AND c.implantacao = 'EM_CONFIGURACAO'
                ELSE e.status = $2::text END)`;
        // Astra r1 (P2): página, total e as contagens do aviso numa única consulta = um snapshot só. Assim uma empresa
        // marcada como interna por outra pessoa no meio da leitura não aparece na lista E no aviso ao mesmo tempo.
        // base = empresas que batem com a busca, já com o uso classificado uma vez; desativadas e internas com a mesma
        // busca (as duas contagens não se sobrepõem: interna desativada conta só como desativada).
        const params = [termo, filtros.situacao, digitos.length >= 3 ? digitos : '', (filtros.pagina - 1) * porPagina];
        const linhas = (await tx.query<LinhaEmpresa & { total: number; desativadas: number; internas: number }>(
            `WITH base AS MATERIALIZED (
               SELECT e.id, e.status, e.atualizado_em AS ordem, ${uso} AS uso, ${naSituacao} AS no_filtro
                 ${FROM} ${usoJuncao(instalado)} WHERE ${busca})
             SELECT t.total, t.desativadas, t.internas, p.*
               FROM (SELECT (count(*) FILTER (WHERE no_filtro))::int AS total,
                            (count(*) FILTER (WHERE status = 'DESATIVADA'))::int AS desativadas,
                            (count(*) FILTER (WHERE status <> 'DESATIVADA' AND uso = 'INTERNA'))::int AS internas FROM base) t
               LEFT JOIN LATERAL (
                 SELECT ${COLUNAS}, b.uso, b.ordem AS ordem_lista FROM base b JOIN empresas e ON e.id = b.id
                   LEFT JOIN plataforma_empresas_cadastro c ON c.empresa_id = e.id
                  WHERE b.no_filtro ORDER BY b.ordem DESC, b.id LIMIT ${porPagina} OFFSET $4) p ON true
              ORDER BY p.ordem_lista DESC, p.id`, params)).rows;
        const cont = linhas[0] ?? { total: 0, desativadas: 0, internas: 0 };
        const total = cont.total;
        const desativadasOcultas = filtros.situacao === 'EM_USO' ? cont.desativadas : 0;
        const internasOcultas = filtros.situacao === 'EM_USO' && instalado ? cont.internas : 0;
        const pagina = linhas.filter((l) => l.id != null);
        // E5: plano e situação comercial por empresa (sem a 067, "sem cobrança").
        const itens = [];
        for (const l of pagina)
            itens.push({ ...resumo(l), comercial: await comercialResumo(tx, l.id) });
        return { itens, total, pagina: filtros.pagina, porPagina, desativadasOcultas, internasOcultas, usoDisponivel: instalado };
    });
}

export type MembroPainel = {
    usuarioId: string; nome: string; email: string; papel: string; nivel: string; statusVinculo: 'PENDENTE' | 'ATIVA' | 'SUSPENSA' | 'REVOGADA';
    contaAtiva: boolean; membershipId: string; vinculoDesde: string; atualizadoEm: string; outrasEmpresasAtivas: number;
};

export async function membrosDaEmpresa(tx: DbExecutor, empresaId: string): Promise<MembroPainel[]> {
    const linhas = (await tx.query<{ usuario_id: string; nome: string; email: string; papel: string; status: MembroPainel['statusVinculo']; ativo: boolean; membership_id: string; criado_em: string; atualizado_em: string; outras: number }>(
        `SELECT u.id AS usuario_id, u.nome, u.email, m.papel, m.status, u.ativo, m.id AS membership_id, m.criado_em::text, m.atualizado_em::text,
                (SELECT count(*)::int FROM memberships o JOIN empresas oe ON oe.id = o.empresa_id
                  WHERE o.usuario_id = u.id AND o.empresa_id <> m.empresa_id AND o.status = 'ATIVA' AND oe.status = 'ATIVA') AS outras
           FROM memberships m JOIN usuarios_administrativos u ON u.id = m.usuario_id
          WHERE m.empresa_id = $1::uuid ORDER BY (m.status = 'ATIVA') DESC, (m.status = 'SUSPENSA') DESC, u.nome`, [empresaId])).rows;
    return linhas.map((l) => ({
        usuarioId: l.usuario_id, nome: l.nome, email: l.email, papel: l.papel, nivel: nomePapelSistema(l.papel), statusVinculo: l.status,
        contaAtiva: l.ativo, membershipId: l.membership_id, vinculoDesde: l.criado_em, atualizadoEm: l.atualizado_em, outrasEmpresasAtivas: l.outras,
    }));
}

/** Atividade administrativa da empresa: só metadados de auditoria (ação, ator, horário, resultado). */
export async function atividadeDaEmpresa(tx: DbExecutor, empresaId: string, limite = 30) {
    return (await tx.query<{ id: string; acao: string; origem: string; criado_em: string; ator: string | null; resultado: string | null }>(
        `SELECT a.id, a.acao, a.origem, a.criado_em::text, u.nome AS ator, a.dados_depois->>'resultado' AS resultado
           FROM auditoria a LEFT JOIN usuarios_administrativos u ON u.id = a.usuario_id
          WHERE (a.entidade_tipo = 'EMPRESA' AND a.entidade_id = $1::uuid)
             OR (a.origem IN ('PAINEL_DESENVOLVEDOR', 'CONVITE_PUBLICO') AND a.dados_depois->>'empresaId' = $1::text)
             OR (a.entidade_tipo = 'MEMBERSHIP' AND a.entidade_id IN (SELECT id FROM memberships WHERE empresa_id = $1::uuid))
          ORDER BY a.criado_em DESC LIMIT $2`, [empresaId, limite])).rows;
}

/** A empresa nasceu pelo cadastro público (069)? Sem a 069 instalada, nunca. */
async function criadaPeloCadastroPublico(tx: DbExecutor, empresaId: string) {
    if ((await tx.query<{ t: string | null }>("SELECT to_regclass('public.cadastros_empresas') AS t")).rows[0]?.t == null)
        return false;
    return (await tx.query('SELECT 1 FROM cadastros_empresas WHERE empresa_id = $1::uuid', [empresaId])).rows.length > 0;
}

export type OrigemCadastro = 'INTERESSADA' | 'CADASTRO_PUBLICO' | 'DIRETO';

function detalhe(l: LinhaEmpresa) {
    return {
        ...resumo(l), atualizadoEm: l.atualizado_em,
        cadastro: l.cad_empresa ? {
            nomeEmpresarial: l.nome_empresarial, documentoFiscal: l.documento_fiscal, responsavelNome: l.responsavel_nome, email: l.email,
            telefone: l.telefone, observacoes: l.observacoes, interessadaId: l.interessada_id, implantacao: l.implantacao,
            implantacaoConcluidaEm: l.implantacao_concluida_em, revisao: l.cad_revisao, origem: null as OrigemCadastro | null,
        } : null,
    };
}

/** WhatsApp da empresa (083), só leitura para o painel. `null` enquanto a 083 não existe no banco. */
async function whatsappDaEmpresa(tx: DbExecutor, empresaId: string) {
    const instalada = (await tx.query<{ ok: boolean }>(`SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
        AND table_name = 'whatsapp_conexoes' AND column_name = 'empresa_id') AS ok`)).rows[0]?.ok === true;
    if (!instalada) return null;
    const c = (await tx.query<{ numero_exibicao: string; nome_verificado: string; meta_validada_em: string }>(
        `SELECT numero_exibicao, nome_verificado, meta_validada_em::text FROM whatsapp_conexoes
          WHERE empresa_id = $1::uuid AND status = 'CONFIGURADA' ORDER BY criada_em DESC LIMIT 1`, [empresaId])).rows[0];
    return { conectado: Boolean(c), numeroExibicao: c?.numero_exibicao ?? null, nomeVerificado: c?.nome_verificado ?? null, conectadoEm: c?.meta_validada_em ?? null };
}

/**
 * Último aceite dos Termos com esta empresa (qualquer origem: cadastro público, nova empresa ou convite da Gestão, 149),
 * com o Aviso de Privacidade gravado junto e o nome de quem aceitou. `null` = sem aceite registrado.
 */
export async function aceiteDaEmpresa(tx: Pick<DbExecutor, 'query'>, empresaId: string) {
    // Sem a 069 (bancos antigos), não há aceite a mostrar: a ficha segue como antes.
    if ((await tx.query<{ ok: boolean }>("SELECT to_regclass('public.aceites_documentos_legais') IS NOT NULL AS ok")).rows[0]?.ok !== true)
        return null;
    const a =(await tx.query<{ termos: string; privacidade: string | null; aceito_em: string; nome: string | null; origem: string }>(
        `SELECT t.versao AS termos, p.versao AS privacidade, to_json(t.aceito_em) #>> '{}' AS aceito_em, u.nome, t.origem
           FROM aceites_documentos_legais t
           JOIN usuarios_administrativos u ON u.id = t.usuario_id
           LEFT JOIN LATERAL (SELECT p.versao FROM aceites_documentos_legais p
                               WHERE p.empresa_id = t.empresa_id AND p.usuario_id = t.usuario_id AND p.origem = t.origem AND p.documento = 'PRIVACIDADE'
                                 AND p.aceito_em BETWEEN t.aceito_em - interval '1 minute' AND t.aceito_em + interval '1 minute'
                               ORDER BY abs(extract(epoch FROM p.aceito_em - t.aceito_em)) LIMIT 1) p ON true
          WHERE t.empresa_id = $1::uuid AND t.documento = 'TERMOS_USO'
          ORDER BY t.aceito_em DESC LIMIT 1`, [empresaId])).rows[0];
    if (!a) return null;
    // Comprovante do aceite pelo convite da Gestão, procurado em qualquer caso (um aceite posterior de outra origem não
    // esconde a pendência). Pendência aberta mais antiga primeiro; sem nenhuma aberta, o convite enviado por último
    // (pela data do resultado enviado, não da abertura).
    const p = (await tx.query<{ convite_id: string; enviado: boolean }>(
        `SELECT convite_id, enviado_em IS NOT NULL AS enviado FROM (
            SELECT p.entidade_id::text AS convite_id, p.criado_em AS aberta_em,
                   (SELECT max(r.criado_em) FROM auditoria r WHERE r.acao = 'ACEITE_EMPRESA_COMPROVANTE' AND r.entidade_tipo = 'CONVITE_ACESSO'
                      AND r.entidade_id = p.entidade_id AND r.dados_depois ->> 'enviado' = 'true') AS enviado_em
              FROM convites_acesso c JOIN auditoria p ON p.entidade_tipo = 'CONVITE_ACESSO' AND p.entidade_id = c.id AND p.acao = 'ACEITE_EMPRESA_COMPROVANTE_PENDENTE'
             WHERE c.empresa_id = $1::uuid) x
          ORDER BY enviado_em IS NOT NULL, CASE WHEN enviado_em IS NULL THEN aberta_em END ASC NULLS LAST, enviado_em DESC LIMIT 1`, [empresaId])).rows[0];
    return { termosVersao: a.termos, privacidadeVersao: a.privacidade, aceitoEm: a.aceito_em, nome: a.nome, origem: a.origem,
        comprovante: p ? { conviteId: p.convite_id, enviado: p.enviado } : null };
}

export async function obterEmpresa(sessao: SessaoAdmin, id: string, deps: PainelDeps = painelDepsPadrao, env: Record<string, string | undefined> = process.env) {
    const uuid = z.string().uuid().parse(id);
    return deps.withTransaction(async (tx) => {
        await exigirDesenvolvedorNaTransacao(tx, sessao);
        const instalado = await usoInstalado(tx);
        const l = (await tx.query<LinhaEmpresa>(`SELECT ${COLUNAS}, ${usoSql(instalado)} AS uso ${FROM} WHERE e.id = $1::uuid`, [uuid])).rows[0];
        if (!l)
            throw erroAcesso('NAO_ENCONTRADO', 'Empresa não encontrada.', 404);
        const email = situacaoEmail();
        const empresa = detalhe(l);
        if (empresa.cadastro)
            empresa.cadastro.origem = l.interessada_id ? 'INTERESSADA' : await criadaPeloCadastroPublico(tx, uuid) ? 'CADASTRO_PUBLICO' : 'DIRETO';
        // U1 (138): só com UNIDADES_MULTIPLAS=true. Tabela ausente = campo omitido (ficha idêntica à de hoje); leitura que falha =
        // { estado: 'INDISPONIVEL' } (aviso, sem botão), protegida por savepoint: as leituras abaixo seguem na mesma transação.
        const unidades = unidadesLigadas(env) ? await resolverUnidades(tx, uuid) : null;
        return {
            empresa,
            membros: await membrosDaEmpresa(tx, uuid),
            convites: await listarConvitesDaEmpresa(tx, uuid),
            atividade: await atividadeDaEmpresa(tx, uuid),
            // Pendências reais de implantação (D5): só para contratante ativa com cadastro administrativo.
            implantacao: l.status === 'ATIVA' && l.cad_empresa ? await pendenciasImplantacao(tx, uuid) : null,
            envioEmail: { configurado: email.configurado, motivo: email.motivo },
            comercial: await comercialDaEmpresa(tx, uuid),
            representacao: await representacaoDaEmpresa(tx, uuid),
            whatsapp: await whatsappDaEmpresa(tx, uuid),
            aceite: await aceiteDaEmpresa(tx, uuid),
            usoDisponivel: instalado,
            ...(unidades ? { unidades } : {}),
        };
    });
}

// ---------------------------------------------------------------------------------------------------------------
// Provisionamento
// ---------------------------------------------------------------------------------------------------------------

const provisionarSchema = z.object({
    interessadaId: z.string().uuid().nullish(),
    nome: nomeObrigatorio(2, 160),
    codigo: z.string().trim().toLowerCase().max(64).optional(),
    nomeEmpresarial: textoOpcional(200),
    documentoFiscal: z.string().max(40).nullish(),
    responsavelNome: nomeObrigatorio(2, 120),
    email: emailObrigatorio,
    telefone: z.string().max(40).nullish(),
    observacoes,
    confirmar: z.boolean().optional(),
}).strict();

function dadosProvisionamento(raw: unknown) {
    const input = provisionarSchema.parse(raw);
    exigirNomeCivil(normalizarDocumentoFiscal(input.documentoFiscal), input.nomeEmpresarial);
    const codigo = input.codigo || sugerirCodigoEmpresa(input.nome);
    if (!CODIGO_EMPRESA.test(codigo))
        throw erroAcesso('DADOS_INVALIDOS', 'Código inválido: use letras minúsculas, números e hífen (4 a 64 caracteres, começando por letra).', 400, { campo: 'codigo' });
    if (`${codigo}\n${input.nome}`.toLocaleLowerCase('pt-BR').includes('kidmais'))
        throw erroAcesso('DADOS_INVALIDOS', 'O painel não provisiona a marca Kidmais.', 400, { campo: 'nome' });
    return {
        ...input, codigo,
        documentoFiscal: normalizarDocumentoFiscal(input.documentoFiscal),
        telefone: normalizarTelefone(input.telefone),
        nomeEmpresarial: input.nomeEmpresarial ?? null,
        observacoes: input.observacoes ?? null,
        interessadaId: input.interessadaId ?? null,
    };
}
type DadosProvisionamento = ReturnType<typeof dadosProvisionamento>;

/** 068 instalada (empresa_assinaturas.documento_teste). O painel também roda em schemas anteriores. */
async function assinaturasInstaladas(tx: DbExecutor) {
    return (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.empresa_assinaturas') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

async function conflitosProvisionamento(tx: DbExecutor, d: DadosProvisionamento) {
    const conflitos: string[] = [];
    if ((await tx.query('SELECT 1 FROM empresas WHERE codigo = $1', [d.codigo])).rows.length)
        conflitos.push('Já existe empresa com este código.');
    // Mesma trava e mesma conferência do cadastro público: painel × cadastro público terminam numa única contratante.
    if (d.documentoFiscal) await travarDocumento(tx, d.documentoFiscal);
    if (d.documentoFiscal && await documentoVinculado(tx, d.documentoFiscal))
        conflitos.push('Já existe contratante com este documento.');
    let interessada: { id: string; nome: string; status: string } | null = null;
    if (d.interessadaId) {
        interessada = (await tx.query<{ id: string; nome: string; status: string }>('SELECT id, nome, status FROM plataforma_interessadas WHERE id = $1 FOR UPDATE', [d.interessadaId])).rows[0] ?? null;
        if (!interessada)
            conflitos.push('Interessada não encontrada.');
        else if (interessada.status === 'CONVERTIDA')
            conflitos.push('Esta interessada já foi provisionada.');
        else if (interessada.status === 'DESCARTADA')
            conflitos.push('Interessada descartada: reabra antes de provisionar.');
    }
    else {
        const semelhantes = await buscarSemelhantes(tx, { nome: d.nome, documentoFiscal: d.documentoFiscal, email: d.email, telefone: d.telefone }, null);
        for (const s of semelhantes.bloqueantes)
            if (s.motivo !== 'DOCUMENTO_CONTRATANTE')
                conflitos.push(`Já existe interessada em aberto com o mesmo ${s.motivo === 'DOCUMENTO' ? 'documento' : 'e-mail'} (${s.nome}). Provisione a partir dela.`);
    }
    return { conflitos, interessada };
}

/** Prévia sem escrita: dados normalizados, efeitos da operação e conflitos. A tela confirma com base nela. */
export async function previaProvisionamento(sessao: SessaoAdmin, raw: unknown, deps: PainelDeps = painelDepsPadrao) {
    const d = dadosProvisionamento(raw);
    return deps.withTransaction(async (tx) => {
        await exigirDesenvolvedorNaTransacao(tx, sessao);
        const { conflitos, interessada } = await conflitosProvisionamento(tx, d);
        const contaExistente = (await tx.query('SELECT 1 FROM usuarios_administrativos WHERE email = $1', [d.email])).rows.length > 0;
        const email = situacaoEmail();
        return {
            dados: { nome: d.nome, codigo: d.codigo, nomeEmpresarial: d.nomeEmpresarial, documentoFiscal: d.documentoFiscal, responsavelNome: d.responsavelNome, email: d.email, telefone: d.telefone, observacoes: d.observacoes, interessadaId: d.interessadaId },
            interessada,
            efeitos: [
                `Cria a empresa "${d.nome}" (código ${d.codigo}) já ativa, com a implantação em "Aguardando primeiro acesso".`,
                'Grava o cadastro administrativo (responsável, contatos, documento e observações).',
                interessada ? `Marca a interessada "${interessada.nome}" como contratante.` : 'Não há interessada vinculada.',
                `Cria um convite de Gestão para ${d.email}, válido por 7 dias. Nenhum usuário é criado agora.`,
                contaExistente ? 'Este e-mail já tem conta no iA.Fest: no aceite, a pessoa confirma com a senha atual.' : 'Este e-mail ainda não tem conta: no aceite, a pessoa define nome e senha.',
                email.configurado ? 'O e-mail do convite é enviado logo após a confirmação.' : `O convite fica criado, mas NÃO será enviado: ${email.motivo}`,
            ],
            conflitos,
            podeConfirmar: conflitos.length === 0,
        };
    });
}

export async function provisionarContratante(sessao: SessaoAdmin, raw: unknown, ctx: ContextoPainel, deps: EmpresasDeps = empresasDepsPadrao()) {
    exigirReautenticacaoRecente(sessao);
    const d = dadosProvisionamento(raw);
    if (d.confirmar !== true)
        throw erroAcesso('DADOS_INVALIDOS', 'Confirme a operação depois de revisar os efeitos.', 400);
    let criado: { empresaId: string; conviteId: string; token: string; substituiu: string | null };
    try {
        criado = await deps.withTransaction(async (tx) => {
            await travarUsuariosNaOrdem(tx, [sessao.usuario_id]);
            await exigirDesenvolvedorNaTransacao(tx, sessao);
            await tx.query("SELECT pg_advisory_xact_lock(hashtext('kidmais:plataforma-interessadas'))");
            const { conflitos, interessada } = await conflitosProvisionamento(tx, d);
            if (conflitos.length)
                throw erroAcesso('CONFLITO', conflitos.join(' '), 409, { conflitos });
            await marcarAtor(tx, sessao.usuario_id);
            const empresaId = (await tx.query<{ id: string }>(`INSERT INTO empresas (codigo, nome, status) VALUES ($1, $2, 'PROVISIONAMENTO') RETURNING id::text AS id`, [d.codigo, d.nome])).rows[0].id;
            await tx.query(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [empresaId]);
            await tx.query(
                `INSERT INTO plataforma_empresas_cadastro (empresa_id, nome_empresarial, documento_fiscal, responsavel_nome, email, telefone, observacoes, interessada_id, criado_por, atualizado_por)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
                [empresaId, d.nomeEmpresarial, d.documentoFiscal, d.responsavelNome, d.email, d.telefone, d.observacoes, interessada?.id ?? null, sessao.usuario_id]);
            if (interessada) {
                await tx.query(`UPDATE plataforma_interessadas SET status = 'CONVERTIDA', empresa_id = $2, atualizado_por = $3 WHERE id = $1`, [interessada.id, empresaId, sessao.usuario_id]);
                await auditarPainel(deps.registrarAuditoria, tx, {
                    atorId: sessao.usuario_id, acao: 'INTERESSADA_STATUS_ALTERADO', entidadeTipo: 'PLATAFORMA_INTERESSADA', entidadeId: interessada.id, empresaId, resultado: 'SUCESSO',
                    antes: { status: interessada.status }, depois: { status: 'CONVERTIDA' }, justificativa: 'Provisionada como contratante', ctx,
                });
            }
            const convite = await criarConviteNaTransacao(tx, deps, { empresaId, email: d.email, nomeSugerido: d.responsavelNome, papel: 'REPRESENTANTE_AUTORIZADO', criadoPor: sessao.usuario_id });
            await auditarPainel(deps.registrarAuditoria, tx, {
                atorId: sessao.usuario_id, acao: 'EMPRESA_PROVISIONADA', entidadeTipo: 'EMPRESA', entidadeId: empresaId, empresaId, resultado: 'SUCESSO',
                depois: { codigo: d.codigo, nome: d.nome, status: 'ATIVA', implantacao: 'AGUARDANDO_PRIMEIRO_ACESSO', interessadaId: interessada?.id ?? null, conviteId: convite.id, documentoFiscal: d.documentoFiscal }, ctx,
            });
            await auditarPainel(deps.registrarAuditoria, tx, {
                atorId: sessao.usuario_id, acao: 'CONVITE_CRIADO', entidadeTipo: 'CONVITE_ACESSO', entidadeId: convite.id, empresaId, resultado: 'SUCESSO',
                depois: { email: d.email, papel: 'REPRESENTANTE_AUTORIZADO', responsavelInicial: true }, ctx,
            });
            return { empresaId, conviteId: convite.id, token: convite.token, substituiu: convite.substituiu };
        });
    }
    catch (error) {
        if (violacaoUnica(error))
            throw erroAcesso('CONFLITO', 'Código, documento ou interessada já usados por outro cadastro. Revise e tente de novo.', 409);
        throw error;
    }
    const envio = await enviarConvite(deps, { conviteId: criado.conviteId, email: d.email, empresaNome: d.nome, papel: 'REPRESENTANTE_AUTORIZADO', token: criado.token });
    await registrarEnvio(deps, sessao, ctx, criado.empresaId, criado.conviteId, envio);
    return { empresaId: criado.empresaId, codigo: d.codigo, conviteId: criado.conviteId, envio };
}

/** Registra o resultado real do envio (fora da transação principal, que já foi confirmada). */
export async function registrarEnvio(deps: PainelDeps, sessao: SessaoAdmin, ctx: ContextoPainel, empresaId: string, conviteId: string, envio: ResultadoEnvioConvite) {
    await auditarPainel(deps.registrarAuditoria, undefined, {
        atorId: sessao.usuario_id, acao: envio.enviado ? 'CONVITE_ENVIADO' : 'CONVITE_ENVIO_FALHOU', entidadeTipo: 'CONVITE_ACESSO', entidadeId: conviteId, empresaId,
        resultado: envio.enviado ? 'SUCESSO' : 'FALHA', depois: { destino: envio.destino, motivo: envio.enviado ? null : envio.motivo }, ctx,
    });
}

// ---------------------------------------------------------------------------------------------------------------
// Cadastro, implantação, suspensão e reativação
// ---------------------------------------------------------------------------------------------------------------

const cadastroSchema = z.object({
    nome: nomeObrigatorio(2, 160),
    nomeEmpresarial: textoOpcional(200),
    documentoFiscal: z.string().max(40).nullish(),
    responsavelNome: nomeObrigatorio(2, 160),
    email: emailObrigatorio,
    telefone: z.string().max(40).nullish(),
    observacoes,
    revisao: z.number().int().positive().nullable(),
}).strict();

async function empresaTravada(tx: DbExecutor, empresaId: string) {
    const l = (await tx.query<LinhaEmpresa>(`SELECT ${COLUNAS} ${FROM} WHERE e.id = $1::uuid FOR UPDATE OF e`, [empresaId])).rows[0];
    if (!l)
        throw erroAcesso('NAO_ENCONTRADO', 'Empresa não encontrada.', 404);
    return l;
}

export async function atualizarCadastroEmpresa(sessao: SessaoAdmin, id: string, raw: unknown, ctx: ContextoPainel, deps: PainelDeps = painelDepsPadrao) {
    const empresaId = z.string().uuid().parse(id);
    const input = cadastroSchema.parse(raw);
    const dados = {
        nome: input.nome, nomeEmpresarial: input.nomeEmpresarial ?? null, documentoFiscal: normalizarDocumentoFiscal(input.documentoFiscal),
        responsavelNome: input.responsavelNome, email: input.email, telefone: normalizarTelefone(input.telefone), observacoes: input.observacoes ?? null,
    };
    exigirNomeCivil(dados.documentoFiscal, dados.nomeEmpresarial);
    try {
        return await deps.withTransaction(async (tx) => {
            await exigirDesenvolvedorNaTransacao(tx, sessao);
            const atual = await empresaTravada(tx, empresaId);
            if ((dados.documentoFiscal ?? null) !== (atual.documento_fiscal ?? null)) {
                if (dados.documentoFiscal) {
                    await travarDocumento(tx, dados.documentoFiscal);
                    // Documento de outra contratante (ficha, teste, Fundador ou cadeia de continuidades): recusa (P2-2).
                    if (await documentoVinculado(tx, dados.documentoFiscal, empresaId))
                        throw erroAcesso('CONFLITO', 'Já existe contratante com este documento.', 409, { campo: 'documentoFiscal' });
                }
                // Depois do teste, a identidade fiscal é o par titular + documento VIGENTE (o do teste ou o da última
                // continuidade assistida, 091). Trocar o documento (CPF ↔ CNPJ, CPF A → B, CNPJ A → B) ou apagá-lo na
                // ficha é recusado (P2-2): a troca é a operação "continuidade de documento" do painel comercial (D5).
                const teste = await assinaturasInstaladas(tx)
                    ? (await tx.query<{ documento_teste: string | null }>('SELECT documento_teste FROM empresa_assinaturas WHERE empresa_id = $1::uuid', [empresaId])).rows[0]?.documento_teste ?? null
                    : null;
                const vigente = (await documentoVigente(tx, empresaId, teste)).documento;
                if (vigente && vigente !== dados.documentoFiscal)
                    throw erroAcesso('CONFLITO', 'O teste ou a assinatura desta empresa usa outro documento. A troca de CPF ou CNPJ da contratante é feita pelo atendimento, na continuidade de documento da situação comercial.', 409, { campo: 'documentoFiscal' });
            }
            if ((atual.cad_revisao ?? null) !== input.revisao)
                throw erroAcesso('REVISAO_DESATUALIZADA', 'O cadastro foi alterado por outra pessoa. Recarregue antes de salvar.', 409);
            const antes = { nome: atual.nome, nomeEmpresarial: atual.nome_empresarial, documentoFiscal: atual.documento_fiscal, responsavelNome: atual.responsavel_nome, email: atual.email, telefone: atual.telefone, observacoes: atual.observacoes };
            const mudanca = diferencas(antes, dados, ['nome', 'nomeEmpresarial', 'documentoFiscal', 'responsavelNome', 'email', 'telefone', 'observacoes']);
            if (!mudanca.alterados.length)
                return { alterados: [] as string[] };
            if (dados.nome !== atual.nome) {
                await marcarAtor(tx, sessao.usuario_id);
                await tx.query('UPDATE empresas SET nome = $2 WHERE id = $1', [empresaId, dados.nome]);
            }
            if (atual.cad_empresa) {
                await tx.query(
                    `UPDATE plataforma_empresas_cadastro SET nome_empresarial = $2, documento_fiscal = $3, responsavel_nome = $4, email = $5, telefone = $6, observacoes = $7, atualizado_por = $8 WHERE empresa_id = $1`,
                    [empresaId, dados.nomeEmpresarial, dados.documentoFiscal, dados.responsavelNome, dados.email, dados.telefone, dados.observacoes, sessao.usuario_id]);
            }
            else {
                // Empresa anterior ao painel (ex.: legado): o cadastro nasce agora, com a implantação já concluída.
                await tx.query(
                    `INSERT INTO plataforma_empresas_cadastro (empresa_id, nome_empresarial, documento_fiscal, responsavel_nome, email, telefone, observacoes, implantacao, implantacao_concluida_em, criado_por, atualizado_por)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, 'CONCLUIDA', clock_timestamp(), $8, $8)`,
                    [empresaId, dados.nomeEmpresarial, dados.documentoFiscal, dados.responsavelNome, dados.email, dados.telefone, dados.observacoes, sessao.usuario_id]);
            }
            await auditarPainel(deps.registrarAuditoria, tx, {
                atorId: sessao.usuario_id, acao: atual.cad_empresa ? 'EMPRESA_CADASTRO_ATUALIZADO' : 'EMPRESA_CADASTRO_CRIADO', entidadeTipo: 'EMPRESA', entidadeId: empresaId, empresaId,
                resultado: 'SUCESSO', antes: mudanca.antes, depois: { ...mudanca.depois, alterados: mudanca.alterados }, ctx,
            });
            return { alterados: mudanca.alterados };
        });
    }
    catch (error) {
        if (violacaoUnica(error, 'kidmais_063_cad_documento_uk'))
            throw erroAcesso('DUPLICIDADE', 'Já existe outra contratante com este documento.', 409);
        throw error;
    }
}

const implantacaoSchema = z.object({ implantacao: z.enum(['AGUARDANDO_PRIMEIRO_ACESSO', 'EM_CONFIGURACAO', 'CONCLUIDA']), revisao: z.number().int().positive() }).strict();

export async function alterarImplantacao(sessao: SessaoAdmin, id: string, raw: unknown, ctx: ContextoPainel, deps: PainelDeps = painelDepsPadrao) {
    const empresaId = z.string().uuid().parse(id);
    const input = implantacaoSchema.parse(raw);
    try {
        return await alterarImplantacaoNaTransacao(sessao, empresaId, input, ctx, deps);
    }
    catch (error) {
        // A recusa por pendências é auditada FORA da transação recusada (que foi desfeita), como as recusas de acesso.
        if (isAcessoServiceError(error) && error.code === 'IMPLANTACAO_PENDENTE') {
            const detalhes = error.details as { pendencias?: Array<{ codigo: string }>; implantacaoAtual?: string | null } | undefined;
            await auditarPainel(deps.registrarAuditoria, undefined, {
                atorId: sessao.usuario_id, acao: 'EMPRESA_IMPLANTACAO_RECUSADA', entidadeTipo: 'EMPRESA', entidadeId: empresaId, empresaId, resultado: 'RECUSADO',
                antes: { implantacao: detalhes?.implantacaoAtual ?? null }, depois: { implantacao: input.implantacao, pendencias: (detalhes?.pendencias ?? []).map((p) => p.codigo) }, ctx,
            }).catch(() => undefined);
        }
        throw error;
    }
}

async function alterarImplantacaoNaTransacao(sessao: SessaoAdmin, empresaId: string, input: z.infer<typeof implantacaoSchema>, ctx: ContextoPainel, deps: PainelDeps) {
    return deps.withTransaction(async (tx) => {
        await exigirDesenvolvedorNaTransacao(tx, sessao);
        const atual = await empresaTravada(tx, empresaId);
        if (!atual.cad_empresa)
            throw erroAcesso('CONFLITO', 'Complete o cadastro administrativo da empresa antes.', 409);
        if (atual.cad_revisao !== input.revisao)
            throw erroAcesso('REVISAO_DESATUALIZADA', 'O cadastro foi alterado por outra pessoa. Recarregue antes de salvar.', 409);
        if (atual.implantacao === input.implantacao)
            return { implantacao: input.implantacao, alterado: false };
        // CONCLUÍDA só com os requisitos reais atendidos (Gestão ativa, perfil criado e cadastro aplicado).
        let pendencias: Awaited<ReturnType<typeof pendenciasImplantacao>> | null = null;
        if (input.implantacao === 'CONCLUIDA') {
            pendencias = await pendenciasImplantacao(tx, empresaId);
            if (!pendencias.podeConcluir) {
                const pendentes = pendencias.itens.filter((i) => i.obrigatoria && !i.atendida).map(({ codigo, titulo, detalhe }) => ({ codigo, titulo, detalhe }));
                throw erroAcesso('IMPLANTACAO_PENDENTE', `Há pendência(s) obrigatória(s) antes de concluir a implantação: ${pendentes.map((p) => p.titulo).join('; ')}.`, 409, { pendencias: pendentes, implantacaoAtual: atual.implantacao });
            }
        }
        await tx.query(
            `UPDATE plataforma_empresas_cadastro SET implantacao = $2, implantacao_concluida_em = CASE WHEN $2 = 'CONCLUIDA' THEN clock_timestamp() ELSE NULL END, atualizado_por = $3 WHERE empresa_id = $1`,
            [empresaId, input.implantacao, sessao.usuario_id]);
        await auditarPainel(deps.registrarAuditoria, tx, {
            atorId: sessao.usuario_id, acao: 'EMPRESA_IMPLANTACAO_ALTERADA', entidadeTipo: 'EMPRESA', entidadeId: empresaId, empresaId, resultado: 'SUCESSO',
            antes: { implantacao: atual.implantacao }, depois: { implantacao: input.implantacao, requisitosConferidos: pendencias ? pendencias.itens.filter((i) => i.obrigatoria).map((i) => i.codigo) : null }, ctx,
        });
        return { implantacao: input.implantacao, alterado: true };
    });
}

const situacaoSchema = z.object({ motivo: z.string().trim().min(3, 'Informe o motivo.').max(500), confirmacaoCodigo: z.string().trim().toLowerCase() }).strict();

/** Suspender (ATIVA→SUSPENSA) ou reativar (SUSPENSA→ATIVA). Exige reautenticação, motivo e o código digitado. */
export async function alterarSituacaoEmpresa(sessao: SessaoAdmin, id: string, acao: 'suspender' | 'reativar', raw: unknown, ctx: ContextoPainel, deps: PainelDeps = painelDepsPadrao) {
    exigirReautenticacaoRecente(sessao);
    const empresaId = z.string().uuid().parse(id);
    const input = situacaoSchema.parse(raw);
    return deps.withTransaction(async (tx) => {
        // Ordem de locks dos fluxos de tenant: usuários → empresa → memberships.
        const usuarios = (await tx.query<{ usuario_id: string }>('SELECT usuario_id FROM memberships WHERE empresa_id = $1::uuid', [empresaId])).rows.map((r) => r.usuario_id);
        await travarUsuariosNaOrdem(tx, [...usuarios, sessao.usuario_id]);
        await exigirDesenvolvedorNaTransacao(tx, sessao);
        const atual = await empresaTravada(tx, empresaId);
        if (input.confirmacaoCodigo !== atual.codigo)
            throw erroAcesso('DADOS_INVALIDOS', 'O código digitado não confere com o da empresa.', 400, { campo: 'confirmacaoCodigo' });
        const de = atual.status, para = acao === 'suspender' ? 'SUSPENSA' : 'ATIVA';
        if ((acao === 'suspender' && de !== 'ATIVA') || (acao === 'reativar' && de !== 'SUSPENSA'))
            throw erroAcesso('CONFLITO', acao === 'suspender' ? 'Só uma empresa ativa pode ser suspensa.' : 'Só uma empresa suspensa pode ser reativada.', 409);
        await marcarAtor(tx, sessao.usuario_id);
        await tx.query('UPDATE empresas SET status = $2 WHERE id = $1', [empresaId, para]);
        const sessoes = acao === 'suspender' ? await encerrarSessoesSemAcesso(tx, usuarios) : { usuarios: 0, sessoes: 0 };
        await auditarPainel(deps.registrarAuditoria, tx, {
            atorId: sessao.usuario_id, acao: acao === 'suspender' ? 'EMPRESA_SUSPENSA' : 'EMPRESA_REATIVADA', entidadeTipo: 'EMPRESA', entidadeId: empresaId, empresaId, resultado: 'SUCESSO',
            antes: { status: de }, depois: { status: para, usuariosComSessaoEncerrada: sessoes.usuarios, sessoesEncerradas: sessoes.sessoes }, justificativa: input.motivo, ctx,
        });
        return { status: para, sessoesEncerradas: sessoes.sessoes, usuariosDesconectados: sessoes.usuarios };
    });
}

const usoSchema = z.object({ uso: z.enum(['CLIENTE', 'INTERNA']), motivo: z.string().trim().min(3, 'Informe o motivo.').max(500) }).strict();

/**
 * 134 (23/11/2026, D-INT-1): marca a contratante como CLIENTE ou INTERNA (teste, demonstração, suporte). Só muda a lista
 * do painel; acesso, cobrança e dados da empresa não mudam. Motivo obrigatório; a troca vai para a auditoria.
 */
export async function alterarUsoEmpresa(sessao: SessaoAdmin, id: string, raw: unknown, ctx: ContextoPainel, deps: PainelDeps = painelDepsPadrao) {
    const empresaId = z.string().uuid().parse(id);
    const input = usoSchema.parse(raw);
    return deps.withTransaction(async (tx) => {
        await exigirDesenvolvedorNaTransacao(tx, sessao);
        if (!await usoInstalado(tx))
            throw erroAcesso('CONFLITO', 'A marcação Cliente/Interna ainda não está disponível neste ambiente (migration 134 pendente).', 409);
        await empresaTravada(tx, empresaId);
        const de = (await tx.query<{ uso: UsoEmpresa }>('SELECT uso FROM plataforma_empresas_uso WHERE empresa_id = $1::uuid FOR UPDATE', [empresaId])).rows[0]?.uso ?? 'CLIENTE';
        if (de === input.uso)
            return { uso: de, alterado: false };
        await tx.query(
            `INSERT INTO plataforma_empresas_uso (empresa_id, uso, atualizado_por) VALUES ($1, $2, $3)
             ON CONFLICT (empresa_id) DO UPDATE SET uso = EXCLUDED.uso, atualizado_por = EXCLUDED.atualizado_por, atualizado_em = clock_timestamp()`,
            [empresaId, input.uso, sessao.usuario_id]);
        await auditarPainel(deps.registrarAuditoria, tx, {
            atorId: sessao.usuario_id, acao: 'EMPRESA_USO_ALTERADO', entidadeTipo: 'EMPRESA', entidadeId: empresaId, empresaId, resultado: 'SUCESSO',
            antes: { uso: de }, depois: { uso: input.uso }, justificativa: input.motivo, ctx,
        });
        return { uso: input.uso, alterado: true };
    });
}

export { mascararEmail };

/** Motivo: uma normalização só (aparar nas pontas, como o btrim do CHECK), medido em pontos de código (5 a 500); grava o normalizado. */
// Mesma regra do formulário e do CHECK da 138 (motivoValido): 5 a 250 pontos de código, que cabem inteiros na auditoria.
const motivoUnidades = z.string().transform(normalizarMotivo).refine(motivoValido, `Informe o motivo (${MOTIVO_MIN} a ${MOTIVO_MAX} caracteres).`);
const revisaoUnidades = z.number().int().min(0).max(2147483646);
const unidadesSchema = z.discriminatedUnion('operacao', [
    z.object({ operacao: z.literal('conceder'), revisao: revisaoUnidades, motivo: motivoUnidades, unidades: z.number().int().min(1).max(2147483647) }).strict(),
    z.object({ operacao: z.literal('revogar'), revisao: revisaoUnidades, motivo: motivoUnidades }).strict(),
]);
/**
 * Códigos das recusas da U1. Ficam fora de AcessoErroCodigo de propósito, como COBRANCA_TRAVADA (lib/assinatura/trava-cobranca.ts):
 * lib/acessos/erros.ts tem o hash fixado pelo executor de e-mail de production. Em execução é um AcessoServiceError comum.
 */
const codigoUnidades = (c: 'UNIDADES_DESLIGADAS' | 'UNIDADES_NAO_DISPONIVEIS' | 'UNIDADES_REVISAO_ALTERADA' | 'UNIDADES_SITUACAO_NAO_PERMITE' | 'UNIDADES_SEM_LIBERACAO') =>
    c as unknown as AcessoErroCodigo;
export const MENSAGEM_UNIDADES_SITUACAO = 'Registre a isenção ou contrate o Premium para liberar unidades.';
const MENSAGEM_UNIDADES_REVISAO = 'A liberação mudou desde que a ficha foi aberta. Recarregue e confira.';
const MENSAGEM_UNIDADES_INDISPONIVEIS = 'A liberação de unidades não está disponível neste ambiente agora.';
type LinhaUnidades = { pode_criar: boolean; unidades_autorizadas: number; revisao: number };
const estadoUnidades = (l: LinhaUnidades) => ({ podeCriar: l.pode_criar === true, unidades: Number(l.unidades_autorizadas), revisao: Number(l.revisao) });

/**
 * U1 (138, plano técnico simplificado §4 e §10): concede ou revoga a criação de unidades da contratante. Só o painel grava.
 * Ordem: desenvolvedor (404) → senha recente (403) → chave UNIDADES_MULTIPLAS → sondagem protegida da 138 ANTES da trava
 * (409 UNIDADES_NAO_DISPONIVEIS) → trava da empresa (404) → revisão relida depois da trava (409 UNIDADES_REVISAO_ALTERADA) →
 * conceder: elegibilidade pelo resolvedor no mesmo instante; revogar: precisa haver liberação ativa → grava → auditoria.
 * Idempotência só por revisão: repetir um POST já aplicado leva a revisão velha e recebe 409. `conceder` só grava
 * pode_criar = true; desligar é exclusivo de `revogar`, que mantém o número autorizado. A espera curta pela trava da empresa
 * durante uma alteração válida do painel é aceita (§10.8).
 */
export async function alterarUnidadesEmpresa(sessao: SessaoAdmin, id: string, raw: unknown, ctx: ContextoPainel, deps: PainelDeps = painelDepsPadrao,
    env: Record<string, string | undefined> = process.env) {
    const empresaId = z.string().uuid().parse(id);
    const input = unidadesSchema.parse(raw);
    return deps.withTransaction(async (tx) => {
        await exigirDesenvolvedorNaTransacao(tx, sessao);
        exigirReautenticacaoRecente(sessao);
        if (!unidadesLigadas(env))
            throw erroAcesso(codigoUnidades('UNIDADES_DESLIGADAS'), 'A liberação de unidades está desligada neste ambiente.', 409);
        const sondagem = await sondarLiberacao(tx, empresaId);
        if (sondagem === null || sondagem === 'INDISPONIVEL')
            throw erroAcesso(codigoUnidades('UNIDADES_NAO_DISPONIVEIS'), MENSAGEM_UNIDADES_INDISPONIVEIS, 409);
        await empresaTravada(tx, empresaId);
        const linha = (await tx.query<LinhaUnidades>(
            'SELECT pode_criar, unidades_autorizadas, revisao FROM empresa_unidades_liberacao WHERE empresa_id = $1::uuid', [empresaId])).rows[0];
        const antes = linha ? estadoUnidades(linha) : null;
        if ((antes?.revisao ?? 0) !== input.revisao)
            throw erroAcesso(codigoUnidades('UNIDADES_REVISAO_ALTERADA'), MENSAGEM_UNIDADES_REVISAO, 409);
        if (input.operacao === 'conceder') {
            const r = await resolverUnidades(tx, empresaId);
            if (r === null || r.estado === 'INDISPONIVEL')
                throw erroAcesso(codigoUnidades('UNIDADES_NAO_DISPONIVEIS'), MENSAGEM_UNIDADES_INDISPONIVEIS, 409);
            if (!concede(r))
                throw erroAcesso(codigoUnidades('UNIDADES_SITUACAO_NAO_PERMITE'), MENSAGEM_UNIDADES_SITUACAO, 409);
        }
        else if (!antes || !antes.podeCriar) {
            throw erroAcesso(codigoUnidades('UNIDADES_SEM_LIBERACAO'), 'Esta empresa não tem liberação de unidades para revogar.', 409);
        }
        const podeCriar = input.operacao === 'conceder';
        const unidades = input.operacao === 'conceder' ? input.unidades : (antes as { unidades: number }).unidades;
        const gravada = antes
            ? (await tx.query<LinhaUnidades>(
                `UPDATE empresa_unidades_liberacao SET pode_criar = $2, unidades_autorizadas = $3, revisao = revisao + 1, atualizado_por = $4::uuid,
                        atualizado_em = clock_timestamp(), motivo = $5
                  WHERE empresa_id = $1::uuid AND revisao = $6 RETURNING pode_criar, unidades_autorizadas, revisao`,
                [empresaId, podeCriar, unidades, sessao.usuario_id, input.motivo, antes.revisao])).rows[0]
            : (await tx.query<LinhaUnidades>(
                `INSERT INTO empresa_unidades_liberacao (empresa_id, pode_criar, unidades_autorizadas, revisao, atualizado_por, motivo)
                 VALUES ($1::uuid, $2, $3, 1, $4::uuid, $5) RETURNING pode_criar, unidades_autorizadas, revisao`,
                [empresaId, podeCriar, unidades, sessao.usuario_id, input.motivo])).rows[0];
        if (!gravada)
            throw erroAcesso(codigoUnidades('UNIDADES_REVISAO_ALTERADA'), MENSAGEM_UNIDADES_REVISAO, 409);
        const depois = estadoUnidades(gravada);
        await auditarPainel(deps.registrarAuditoria, tx, {
            // A ação é escolhida pela transição efetivamente gravada (§10.9).
            atorId: sessao.usuario_id, acao: depois.podeCriar ? 'EMPRESA_UNIDADES_LIBERADAS' : 'EMPRESA_UNIDADES_REVOGADAS', entidadeTipo: 'EMPRESA',
            entidadeId: empresaId, empresaId, resultado: 'SUCESSO', antes, depois, justificativa: input.motivo, ctx,
        });
        return depois;
    });
}
