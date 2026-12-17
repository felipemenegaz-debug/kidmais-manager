/**
 * Conexão do buffet com o provedor Pix (166): conectar, desconectar e apagar a credencial depois da drenagem.
 * - Só a Gestão da empresa comprovada, com reautenticação recente (mesma regra da chave Pix estática).
 * - A credencial é validada no provedor FORA da transação (conta e chave Pix ativa) e gravada cifrada; o banco só vê bytes.
 * - O código e o token do webhook são devolvidos UMA vez; o banco guarda só o hash.
 * - Desconectar não apaga nada: marca as cobranças abertas para cancelar e encerra a emissão. Webhook e conciliação
 *   continuam até não haver cobrança aberta; só então a credencial é apagada (apagarCredenciaisDrenadas).
 */
import { randomBytes } from 'node:crypto';
import type { DbExecutor } from '../../../db/contracts';
import type { SessaoAdmin } from '../../../autenticacao/service';
import { registrarAuditoria } from '../../../clientes/repositories/auditoria.repository';
import { PacoteAdminError } from '../../../comercial/pacotes-admin.ts';
import { exigirReautenticacaoPerfil } from '../../../perfil/reautenticacao.ts';
import { executarNoTenant } from '../../../saas/provar-tenant';
import { ambienteDaChave, ambientePermitido, criarProvedorAsaas } from '../provedor/asaas.ts';
import { ProvedorPixError, type AmbienteProvedor, type ProvedorCodigo, type ProvedorPix } from '../provedor/contrato.ts';
import { cifrarCredencialPix, decifrarCredencialPix } from '../provedor/credencial.ts';
import { falsoPermitido, simuladorLocal } from '../provedor/falso.ts';
import { escopoPix, pixProvedorInstalado, sha256, type DepsPix } from './banco.ts';

function erro(code: string, message: string, status: number): never {
  throw new PacoteAdminError(code, message, status);
}

export type LinhaConexao = {
  id: string; empresa_id: string; versao: number; provedor: ProvedorCodigo; ambiente: AmbienteProvedor; conta_id: string;
  credencial_cifrada: Buffer | null; credencial_iv: Buffer | null; credencial_tag: Buffer | null; chave_versao: number | null;
  webhook_token_hash: string; estado: 'ATIVA' | 'DESCONECTADA' | 'COM_ERRO';
};

export const COLUNAS_CONEXAO = `id::text, empresa_id::text, versao, provedor, ambiente, conta_id, credencial_cifrada, credencial_iv, credencial_tag,
  chave_versao, webhook_token_hash, estado`;

export async function conexaoPorId(tx: DbExecutor, empresaId: string, conexaoId: string) {
  await escopoPix(tx, empresaId);
  return (await tx.query<LinhaConexao>(`SELECT ${COLUNAS_CONEXAO} FROM empresa_pix_provedor WHERE id = $1::uuid AND empresa_id = $2::uuid`, [conexaoId, empresaId])).rows[0] ?? null;
}

export async function conexaoAtiva(tx: DbExecutor, empresaId: string) {
  await escopoPix(tx, empresaId);
  return (await tx.query<LinhaConexao>(`SELECT ${COLUNAS_CONEXAO} FROM empresa_pix_provedor WHERE empresa_id = $1::uuid AND estado = 'ATIVA'`, [empresaId])).rows[0] ?? null;
}

/** Adaptador da conexão: mesma API Asaas para ASAAS e FALSO (este só local, sobre o simulador). */
export function provedorDaConexao(conexao: LinhaConexao, deps: DepsPix): ProvedorPix {
  if (!conexao.credencial_cifrada || !conexao.credencial_iv || !conexao.credencial_tag || !conexao.chave_versao) throw new ProvedorPixError('NAO_ENVIADO');
  if (conexao.provedor === 'FALSO' && !falsoPermitido(deps.env)) throw new ProvedorPixError('NAO_ENVIADO');
  const credencial = decifrarCredencialPix({ cifrado: conexao.credencial_cifrada, iv: conexao.credencial_iv, tag: conexao.credencial_tag, versao: conexao.chave_versao }, conexao.empresa_id, deps.env);
  const fetch = deps.fetch ?? (conexao.provedor === 'FALSO' ? simuladorLocal().fetch : (url: string, init: RequestInit) => globalThis.fetch(url, init));
  return criarProvedorAsaas({ ambiente: conexao.ambiente, credencial, fetch, env: deps.env });
}

type Contexto = { requestId: string; ip?: string | null; userAgent?: string | null };
const GESTAO = 'REPRESENTANTE_AUTORIZADO';

/** Conecta a conta do provedor do buffet. Devolve código e token do webhook uma única vez. */
export async function conectarProvedorPix(deps: DepsPix, sessao: SessaoAdmin, empresaSolicitada: string | null | undefined,
  entrada: { credencial: string; provedor?: ProvedorCodigo }, ctx: Contexto) {
  const credencial = String(entrada.credencial ?? '').trim();
  const provedor: ProvedorCodigo = entrada.provedor === 'FALSO' ? 'FALSO' : 'ASAAS';
  const exigir = async (tx: DbExecutor) => executarNoTenant(tx, sessao, empresaSolicitada, async (t, tenant) => {
    if (tenant.papelAtual !== GESTAO) erro('PIX_SEM_PERMISSAO', 'Somente a Gestão desta empresa conecta a conta de recebimento Pix.', 403);
    exigirReautenticacaoPerfil(sessao);
    if (!await pixProvedorInstalado(t)) erro('PIX_INDISPONIVEL', 'O recebimento automático por Pix ainda não está disponível neste ambiente.', 503);
    return tenant;
  });
  const tenant = await deps.transacao(exigir);
  const empresaId = tenant.empresaComprovada;

  let ambiente: AmbienteProvedor;
  if (provedor === 'FALSO') {
    if (!falsoPermitido(deps.env)) erro('PIX_PROVEDOR_INVALIDO', 'Provedor de teste indisponível neste ambiente.', 400);
    ambiente = 'LOCAL';
  } else {
    const declarado = ambienteDaChave(credencial);
    if (!declarado || !ambientePermitido(declarado, deps.env)) erro('PIX_CREDENCIAL_INVALIDA', 'Confira a chave de API: ela não vale para este ambiente.', 400);
    ambiente = declarado;
  }
  // Rede fora da transação: valida a credencial, descobre a conta e exige chave Pix ativa.
  const provisoria = criarProvedorAsaas({ ambiente, credencial, fetch: deps.fetch ?? (provedor === 'FALSO' ? simuladorLocal().fetch : (u, i) => globalThis.fetch(u, i)), env: deps.env });
  let conta: string;
  try {
    conta = await provisoria.conta();
    if (!await provisoria.temChavePixAtiva()) erro('PIX_SEM_CHAVE', 'Cadastre uma chave Pix na conta do provedor antes de conectar.', 409);
  } catch (e) {
    if (e instanceof ProvedorPixError) erro('PIX_CREDENCIAL_INVALIDA', 'Não foi possível validar a conta com esta chave de API.', 400);
    throw e;
  }
  const cifrada = cifrarCredencialPix(credencial, empresaId, deps.env);
  const codigo = randomBytes(24).toString('base64url');
  const token = randomBytes(32).toString('base64url');

  const conexaoId = await deps.transacao((tx) => executarNoTenant(tx, sessao, empresaId, async (t, revalidado) => {
    if (revalidado.papelAtual !== GESTAO) erro('PIX_SEM_PERMISSAO', 'Somente a Gestão desta empresa conecta a conta de recebimento Pix.', 403);
    await escopoPix(t, empresaId);
    if (await conexaoAtiva(t, empresaId)) erro('PIX_JA_CONECTADO', 'Já existe uma conta conectada. Desconecte antes de conectar outra.', 409);
    const versao = Number((await t.query<{ v: number }>('SELECT coalesce(max(versao), 0) + 1 AS v FROM empresa_pix_provedor WHERE empresa_id = $1::uuid', [empresaId])).rows[0].v);
    const id = (await t.query<{ id: string }>(
      `INSERT INTO empresa_pix_provedor (empresa_id, versao, provedor, ambiente, conta_id, credencial_cifrada, credencial_iv, credencial_tag, chave_versao,
         webhook_codigo_hash, webhook_token_hash, criado_por)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::uuid) RETURNING id::text`,
      [empresaId, versao, provedor, ambiente, conta, cifrada.cifrado, cifrada.iv, cifrada.tag, cifrada.versao, sha256(codigo), sha256(token), sessao.usuario_id])).rows[0].id;
    await registrarAuditoria({
      atorTipo: 'USUARIO', usuarioId: sessao.usuario_id, acao: 'PIX_PROVEDOR_CONECTADO', entidadeTipo: 'EMPRESA_PIX_PROVEDOR', entidadeId: id,
      dadosAntes: null, dadosDepois: { empresaId, provedor, ambiente, versao },
      origem: 'ADMIN_PIX', requestId: ctx.requestId, ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null,
    }, t);
    return id;
  }));
  return { conexaoId, codigoWebhook: codigo, tokenWebhook: token, ambiente };
}

/** Desconecta: encerra a emissão e marca as cobranças abertas para cancelar. A credencial fica até a drenagem. */
export async function desconectarProvedorPix(deps: DepsPix, sessao: SessaoAdmin, empresaSolicitada: string | null | undefined, ctx: Contexto) {
  return deps.transacao((tx) => executarNoTenant(tx, sessao, empresaSolicitada, async (t, tenant) => {
    if (tenant.papelAtual !== GESTAO) erro('PIX_SEM_PERMISSAO', 'Somente a Gestão desta empresa desconecta a conta de recebimento Pix.', 403);
    exigirReautenticacaoPerfil(sessao);
    if (!await pixProvedorInstalado(t)) erro('PIX_INDISPONIVEL', 'O recebimento automático por Pix ainda não está disponível neste ambiente.', 503);
    const empresaId = tenant.empresaComprovada;
    await escopoPix(t, empresaId);
    const conexao = (await t.query<{ id: string }>(`SELECT id::text FROM empresa_pix_provedor WHERE empresa_id = $1::uuid AND estado <> 'DESCONECTADA' FOR UPDATE`, [empresaId])).rows[0];
    if (!conexao) erro('PIX_NAO_CONECTADO', 'Nenhuma conta de recebimento Pix conectada.', 404);
    await t.query(
      `UPDATE empresa_pix_provedor SET estado = 'DESCONECTADA', desconectado_por = $2::uuid, desconectado_em = clock_timestamp() WHERE id = $1::uuid`,
      [conexao.id, sessao.usuario_id]);
    const marcadas = (await t.query(
      `UPDATE parcela_cobrancas_pix SET estado = CASE WHEN estado = 'ATIVA' THEN 'CANCELANDO' ELSE estado END, cancelar = true,
              motivo_cancelamento = coalesce(motivo_cancelamento, 'DESCONECTADA')
        WHERE conexao_id = $1::uuid AND estado IN ('CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO') AND NOT (cancelar AND estado <> 'ATIVA')`, [conexao.id])).rowCount ?? 0;
    await registrarAuditoria({
      atorTipo: 'USUARIO', usuarioId: sessao.usuario_id, acao: 'PIX_PROVEDOR_DESCONECTADO', entidadeTipo: 'EMPRESA_PIX_PROVEDOR', entidadeId: conexao.id,
      dadosAntes: { estado: 'ATIVA' }, dadosDepois: { estado: 'DESCONECTADA', cobrancasParaCancelar: marcadas },
      origem: 'ADMIN_PIX', requestId: ctx.requestId, ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null,
    }, t);
    return { conexaoId: conexao.id, cobrancasParaCancelar: marcadas };
  }));
}

/** Apaga a credencial das conexões desconectadas sem cobrança aberta nem CONFERIR ainda pagável (o gatilho da 166 recusa se ainda houver). */
export async function apagarCredenciaisDrenadas(tx: DbExecutor, empresaId: string) {
  await escopoPix(tx, empresaId);
  const r = await tx.query(
    `UPDATE empresa_pix_provedor c SET credencial_cifrada = NULL, credencial_iv = NULL, credencial_tag = NULL, chave_versao = NULL,
            credencial_apagada_em = clock_timestamp()
      WHERE c.empresa_id = $1::uuid AND c.estado = 'DESCONECTADA' AND c.credencial_cifrada IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM parcela_cobrancas_pix p WHERE p.conexao_id = c.id
          AND (p.estado IN ('CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO') OR (p.estado = 'CONFERIR' AND p.encerrada_no_provedor_em IS NULL)))`, [empresaId]);
  return r.rowCount ?? 0;
}
