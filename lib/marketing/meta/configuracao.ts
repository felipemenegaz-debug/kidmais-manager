import { z } from 'zod';
import type { DbExecutor } from '../../db/contracts.ts';
import type { SessaoAdmin } from '../../autenticacao/service.ts';
import { exigirGestaoNoTenant, type TenantComprovado } from '../../saas/provar-tenant.ts';
import { exigirReautenticacaoPerfil } from '../../perfil/reautenticacao.ts';
import { PacoteAdminError } from '../../comercial/pacotes-admin.ts';
import { registrarAuditoria } from '../../clientes/repositories/auditoria.repository';
import { chaveMetaDisponivel, cifrarTokenMeta, CredencialMetaError, decifrarTokenMeta } from './credencial.ts';
import { escopoDaEmpresaMeta } from './escopo.ts';
import { modoEnvio } from './graph.ts';
import { CODIGO_TESTE_META, MENSAGEM_CODIGO_TESTE, MENSAGEM_PIXEL_ID, PIXEL_ID_META } from './campos.ts';

/**
 * Configurações → Meta, por empresa (147). Só a Gestão lê e grava. O token entra uma vez, sai cifrado para o banco e
 * nunca volta: a leitura devolve só `tokenSalvoEm`. Ligar ou trocar o pixel/token com a integração ligada abre
 * uma nova ativação. `ligado_em` marca desde quando a varredura do sinal e do contrato vale.
 *
 * Concorrência: a linha existente só muda com UPDATE condicionado à versão lida (0 linhas = 409); a primeira gravação é
 * INSERT … ON CONFLICT DO NOTHING (outra aba criou antes = 409). Nunca INSERT … ON CONFLICT DO UPDATE: o CHECK de ligar
 * seria avaliado na linha proposta (sem o token já guardado) antes do conflito.
 */

export type ConfiguracaoMeta = {
  instalada: boolean;
  pixelId: string | null;
  tokenSalvoEm: string | null;
  codigoTeste: string | null;
  ligado: boolean;
  ligadoEm: string | null;
  versao: number;
  guardaSegura: boolean;
  modo: 'SIMULADO' | 'REAL';
};

export async function tabelasMetaInstaladas(tx: DbExecutor) {
  const { rows } = await tx.query<{ ok: boolean }>(
    `SELECT to_regclass('public.meta_capi_configuracoes') IS NOT NULL
        AND to_regclass('public.meta_capi_eventos') IS NOT NULL
        AND to_regclass('public.meta_capi_cursores') IS NOT NULL AS ok`);
  return rows[0]?.ok === true;
}

type Linha = { pixel_id: string | null; token_salvo_em: Date | null; codigo_teste: string | null; ligado: boolean; ligado_em: Date | null; versao: number };

export async function lerConfiguracaoMeta(tx: DbExecutor, tenant: TenantComprovado, env: Record<string, string | undefined> = process.env): Promise<ConfiguracaoMeta> {
  exigirGestaoNoTenant(tenant, 'Somente a Gestão consulta a integração com a Meta.');
  const base = { guardaSegura: chaveMetaDisponivel(env), modo: modoEnvio(env) };
  if (!(await tabelasMetaInstaladas(tx))) {
    return { instalada: false, pixelId: null, tokenSalvoEm: null, codigoTeste: null, ligado: false, ligadoEm: null, versao: 0, ...base };
  }
  await escopoDaEmpresaMeta(tx, tenant.empresaComprovada);
  const { rows } = await tx.query<Linha>(
    `SELECT pixel_id, token_salvo_em, codigo_teste, ligado, ligado_em, versao
       FROM meta_capi_configuracoes WHERE empresa_id=$1`, [tenant.empresaComprovada]);
  const l = rows[0];
  return {
    instalada: true, pixelId: l?.pixel_id ?? null, tokenSalvoEm: l?.token_salvo_em?.toISOString() ?? null, codigoTeste: l?.codigo_teste ?? null,
    ligado: l?.ligado ?? false, ligadoEm: l?.ligado_em?.toISOString() ?? null, versao: l?.versao ?? 0, ...base,
  };
}

const entrada = z.object({
  empresaId: z.string(),
  pixelId: z.string().trim().regex(PIXEL_ID_META, MENSAGEM_PIXEL_ID).nullable(),
  // undefined = manter o token guardado; null = apagar; texto = trocar.
  token: z.string().trim().min(1).max(1024).nullable().optional(),
  codigoTeste: z.string().trim().regex(CODIGO_TESTE_META, MENSAGEM_CODIGO_TESTE).nullable(),
  ligado: z.boolean(),
  versao: z.number().int().nonnegative(),
}).strict();

export async function prepararConfiguracaoMeta(
  tx: DbExecutor, tenant: TenantComprovado, sessao: SessaoAdmin, raw: unknown, env: Record<string, string | undefined> = process.env,
) {
  exigirGestaoNoTenant(tenant, 'Somente a Gestão grava a integração com a Meta.');
  // 05/12/2026: o "Dados inválidos." genérico não dizia qual campo estava errado (o navegador tinha posto o e-mail no
  // código de teste). Os campos que a pessoa digita devolvem a própria mensagem; o resto continua genérico.
  const lido = entrada.safeParse(raw);
  if (!lido.success) {
    // Só as mensagens nossas (formato do campo); tipo errado ou campo a mais mantém o genérico, sem texto do zod em inglês.
    const campo = lido.error.issues.find((i) => i.message === MENSAGEM_CODIGO_TESTE || i.message === MENSAGEM_PIXEL_ID);
    throw new PacoteAdminError('META_DADOS_INVALIDOS', campo?.message ?? 'Dados inválidos.', 400);
  }
  const dados = lido.data;
  const empresa = tenant.empresaComprovada;
  if (dados.empresaId !== empresa) {
    throw new PacoteAdminError('META_EMPRESA', 'A empresa ativa mudou. Confira a configuração antes de salvar.', 409);
  }
  const antes = await lerConfiguracaoMeta(tx, tenant, env);
  if (!antes.instalada) throw new PacoteAdminError('META_INDISPONIVEL', 'A integração com a Meta ainda não está disponível neste ambiente.', 503);
  exigirReautenticacaoPerfil(sessao);
  if (dados.versao !== antes.versao) throw new PacoteAdminError('META_VERSAO', 'Atualize a tela antes de salvar.', 409);

  try {
    const token = typeof dados.token === 'string' ? cifrarTokenMeta(dados.token, empresa, env) : dados.token;
    const gravacao: Gravacao = {
      empresa, versaoLida: antes.versao, pixelId: dados.pixelId, token, manter: token === undefined,
      codigoTeste: dados.codigoTeste, ligado: dados.ligado, usuarioId: tenant.usuarioId,
    };
    if (!dados.ligado) return { gravacao, conferencia: null };
    // 09/12/2026 (production): o token da Kidmais envia eventos (/events) mas a Meta nega a leitura do conjunto
    // (erro 100), e reconferir a cada salvamento travava até apagar o código de teste. Só confere o que mudou:
    // ligar agora, ID novo ou token novo. Com o mesmo ID e o token guardado, não há credencial nova para conferir.
    if (antes.ligado && dados.pixelId === antes.pixelId && dados.token === undefined) return { gravacao, conferencia: null };

    const pixelId = dados.pixelId;
    const tokenParaConferir = pixelId && (dados.token === undefined
      ? antes.tokenSalvoEm && await lerTokenGuardado(tx, empresa, antes.versao, env)
      : dados.token);
    if (!pixelId || !tokenParaConferir) {
      throw new PacoteAdminError('META_INCOMPLETA', 'Para ligar, informe o ID do conjunto de dados e cole o token.', 409);
    }
    return { gravacao, conferencia: { pixelId, token: tokenParaConferir } };
  } catch (erro) {
    if (erro instanceof CredencialMetaError) throw new PacoteAdminError(`META_${erro.code}`, erro.message, erro.httpStatus);
    throw erro;
  }
}

type TokenCifrado = ReturnType<typeof cifrarTokenMeta>;

// Lê o token na mesma versão já conferida: se outra aba gravou entre as duas leituras, é META_VERSAO (não META_INCOMPLETA).
async function lerTokenGuardado(tx: DbExecutor, empresa: string, versao: number, env: Record<string, string | undefined>) {
  const { rows: [token] } = await tx.query<TokenCifrado>(
    `SELECT token_cifrado AS cifrado, token_iv AS iv, token_tag AS tag, token_chave_versao AS versao
       FROM meta_capi_configuracoes WHERE empresa_id=$1 AND versao=$2 AND token_cifrado IS NOT NULL`, [empresa, versao]);
  if (!token) throw new PacoteAdminError('META_VERSAO', 'Outra pessoa salvou a integração agora. Atualize a tela antes de salvar.', 409);
  return decifrarTokenMeta(token, empresa, env);
}

export async function salvarConfiguracaoMeta(
  tx: DbExecutor, tenant: TenantComprovado, gravacao: Gravacao, env: Record<string, string | undefined> = process.env,
  recusaDaMeta?: Error,
) {
  exigirGestaoNoTenant(tenant, 'Somente a Gestão grava a integração com a Meta.');
  const { empresa, versaoLida, manter, token } = gravacao;
  if (empresa !== tenant.empresaComprovada) {
    throw new PacoteAdminError('META_EMPRESA', 'A empresa ativa mudou. Confira a configuração antes de salvar.', 409);
  }
  const antes = await lerConfiguracaoMeta(tx, tenant, env);
  if (versaoLida !== antes.versao) throw new PacoteAdminError('META_VERSAO', 'Atualize a tela antes de salvar.', 409);
  // A recusa definitiva da Meta só vale depois de a versão conferir: outra aba que salvou primeiro ganha o META_VERSAO.
  if (recusaDaMeta) throw recusaDaMeta;
  const { rows } = await gravarConfiguracao(tx, gravacao);
  if (!rows.length) throw new PacoteAdminError('META_VERSAO', 'Outra pessoa salvou a integração agora. Atualize a tela antes de salvar.', 409);

  const depois = await lerConfiguracaoMeta(tx, tenant, env);
  // Auditoria sem o token: só o fato de ter sido trocado ou apagado.
  const resumo = (c: ConfiguracaoMeta) => ({ pixelId: c.pixelId, temToken: c.tokenSalvoEm !== null, codigoTeste: c.codigoTeste !== null, ligado: c.ligado });
  await registrarAuditoria({ atorTipo: 'USUARIO', usuarioId: tenant.usuarioId, acao: 'META_CAPI_CONFIGURADA',
    entidadeTipo: 'EMPRESA', entidadeId: empresa,
    dadosAntes: resumo(antes), dadosDepois: { ...resumo(depois), token: manter ? 'MANTIDO' : token ? 'TROCADO' : 'APAGADO' }, origem: 'CRM_INTERNO' }, tx);
  return { ...depois, versao: rows[0]?.versao ?? depois.versao };
}

type Gravacao = {
  empresa: string; versaoLida: number; pixelId: string | null; manter: boolean;
  token: TokenCifrado | null | undefined;
  codigoTeste: string | null; ligado: boolean; usuarioId: string;
};

/** Devolve a linha gravada; nenhuma linha = outra gravação venceu (versão mudou ou a linha foi criada por outra aba). */
export async function gravarConfiguracao(tx: DbExecutor, g: Gravacao) {
  const t = g.token ?? null;
  if (g.versaoLida === 0) {
    return tx.query<{ versao: number }>(`
      INSERT INTO meta_capi_configuracoes (empresa_id, pixel_id, token_cifrado, token_iv, token_tag, token_chave_versao, token_salvo_em,
        codigo_teste, ligado, ligado_em, ativacao, atualizado_por)
      VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $3::bytea IS NULL THEN NULL ELSE clock_timestamp() END,
        $7, $8, CASE WHEN $8 THEN clock_timestamp() END, CASE WHEN $8 THEN 1 ELSE 0 END, $9)
      ON CONFLICT (empresa_id) DO NOTHING
      RETURNING versao`,
    [g.empresa, g.pixelId, t?.cifrado ?? null, t?.iv ?? null, t?.tag ?? null, t?.versao ?? null, g.codigoTeste, g.ligado, g.usuarioId]);
  }
  // O SET compara com os valores da linha atual. A troca de destino ou token segue o mesmo reinício de religar.
  const reinicia = '($10 AND (NOT ligado OR pixel_id IS DISTINCT FROM $3 OR NOT $4))';
  return tx.query<{ versao: number }>(`
    UPDATE meta_capi_configuracoes SET
      pixel_id = $3,
      token_cifrado = CASE WHEN $4 THEN token_cifrado ELSE $5 END,
      token_iv = CASE WHEN $4 THEN token_iv ELSE $6 END,
      token_tag = CASE WHEN $4 THEN token_tag ELSE $7 END,
      token_chave_versao = CASE WHEN $4 THEN token_chave_versao ELSE $8 END,
      token_salvo_em = CASE WHEN $4 THEN token_salvo_em WHEN $5::bytea IS NULL THEN NULL ELSE clock_timestamp() END,
      codigo_teste = $9,
      ligado = $10,
      ligado_em = CASE WHEN NOT $10 THEN NULL WHEN ${reinicia} THEN clock_timestamp() ELSE ligado_em END,
      ativacao = CASE WHEN ${reinicia} THEN ativacao + 1 ELSE ativacao END,
      varrido_em = CASE WHEN ${reinicia} THEN '-infinity'::timestamptz ELSE varrido_em END,
      erro_credencial = CASE WHEN $10 AND NOT ${reinicia} THEN erro_credencial END,
      atualizado_por = $11, atualizado_em = clock_timestamp(), versao = versao + 1
     WHERE empresa_id = $1 AND versao = $2
    RETURNING versao`,
  [g.empresa, g.versaoLida, g.pixelId, g.manter, t?.cifrado ?? null, t?.iv ?? null, t?.tag ?? null, t?.versao ?? null, g.codigoTeste, g.ligado, g.usuarioId]);
}
