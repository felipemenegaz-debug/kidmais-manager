import { z } from 'zod';
import type { DbExecutor } from '../../db/contracts';
import type { SessaoAdmin } from '../../autenticacao/service.ts';
import { registrarAuditoria as registrarAuditoriaPadrao } from '../../clientes/repositories/auditoria.repository';
import { PacoteAdminError } from '../../comercial/pacotes-admin.ts';
import type { TenantComprovado } from '../../saas/provar-tenant.ts';
import { PRAZO_QUITACAO_MAXIMO_DIAS, PRAZO_QUITACAO_PADRAO_DIAS } from '../services/prazo-quitacao.ts';
import { linhaPrazoQuitacao, prazoQuitacaoInstalado } from './prazo-quitacao-leitura.ts';

/**
 * Prazo de quitação do Pix parcelado da empresa (176, D-BX-5): "quitar até N dias antes da festa".
 *
 * - Tabela própria, separada da chave Pix: remover a chave não apaga o prazo.
 * - Vale só para contrato NOVO: o número é copiado para a versão quando o contrato nasce (contrato.repository). Mudar aqui
 *   não mexe em contrato já gerado.
 * - Só a Gestão altera, com versão e auditoria. Sem senha: não muda para onde vai o dinheiro nem contrato existente.
 */
export type PrazoQuitacaoDeps = { registrarAuditoria: typeof registrarAuditoriaPadrao };
const padrao: PrazoQuitacaoDeps = { registrarAuditoria: registrarAuditoriaPadrao };

const alterarSchema = z.object({
  dias: z.number().int().min(0).max(PRAZO_QUITACAO_MAXIMO_DIAS),
  versao: z.number().int().positive().nullable(),
}).strict();

function erro(code: string, message: string, status: number): never {
  throw new PacoteAdminError(code, message, status);
}

export async function consultarPrazoQuitacao(tx: DbExecutor, tenant: TenantComprovado) {
  const podeEditar = tenant.papelAtual === 'REPRESENTANTE_AUTORIZADO';
  if (!await prazoQuitacaoInstalado(tx)) return { instalado: false as const, dias: null, versao: null, podeEditar };
  const linha = await linhaPrazoQuitacao(tx, tenant.empresaComprovada);
  return { instalado: true as const, dias: linha?.dias ?? PRAZO_QUITACAO_PADRAO_DIAS, versao: linha?.versao ?? null, podeEditar };
}

export async function alterarPrazoQuitacao(tx: DbExecutor, tenant: TenantComprovado, sessao: SessaoAdmin, raw: unknown,
  ctx: { requestId: string; ip?: string | null; userAgent?: string | null }, deps: PrazoQuitacaoDeps = padrao) {
  const input = alterarSchema.parse(raw);
  if (tenant.papelAtual !== 'REPRESENTANTE_AUTORIZADO')
    erro('PRAZO_QUITACAO_SEM_PERMISSAO', 'Somente a Gestão desta empresa altera o prazo de quitação.', 403);
  if (!await prazoQuitacaoInstalado(tx))
    erro('PRAZO_QUITACAO_INDISPONIVEL', 'O prazo de quitação ainda não está disponível neste ambiente.', 503);
  const empresaId = tenant.empresaComprovada;
  // A prova do tenant já segura a empresa FOR UPDATE: duas alterações da mesma empresa nunca correm juntas.
  const antes = await linhaPrazoQuitacao(tx, empresaId);
  const conflito = () => erro('PRAZO_QUITACAO_VERSAO', 'O prazo foi alterado por outra pessoa. Atualize a página e confira antes de salvar.', 409);
  if ((antes?.versao ?? null) !== input.versao) conflito();
  if (antes?.dias === input.dias) return { dias: antes.dias, versao: antes.versao };
  const depois = (antes
    ? await tx.query<{ dias: number; versao: number }>(
      `UPDATE empresa_pix_prazo_quitacao SET dias = $3, versao = versao + 1, atualizado_por = $4::uuid, atualizado_em = clock_timestamp()
        WHERE empresa_id = $1::uuid AND versao = $2 RETURNING dias, versao`, [empresaId, antes.versao, input.dias, sessao.usuario_id])
    : await tx.query<{ dias: number; versao: number }>(
      `INSERT INTO empresa_pix_prazo_quitacao (empresa_id, dias, atualizado_por) VALUES ($1::uuid, $2, $3::uuid)
       ON CONFLICT (empresa_id) DO NOTHING RETURNING dias, versao`, [empresaId, input.dias, sessao.usuario_id])).rows[0];
  if (!depois) conflito();
  await deps.registrarAuditoria({
    atorTipo: 'USUARIO', usuarioId: sessao.usuario_id, acao: 'PIX_PRAZO_QUITACAO_ALTERADO', entidadeTipo: 'EMPRESA_PIX_PRAZO_QUITACAO', entidadeId: empresaId,
    dadosAntes: { empresaId, dias: antes?.dias ?? PRAZO_QUITACAO_PADRAO_DIAS, versao: antes?.versao ?? null },
    dadosDepois: { empresaId, dias: depois.dias, versao: depois.versao },
    origem: 'ADMIN_PIX', requestId: ctx.requestId, ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null,
  }, tx);
  return { dias: depois.dias, versao: depois.versao };
}
