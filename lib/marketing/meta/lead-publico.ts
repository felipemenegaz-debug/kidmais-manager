import { CODIGO_EMPRESA_PUBLICA } from '../../http/empresas-publicas.ts';
import { registrar } from '../../log/registro.ts';
import { escopoDaEmpresaMeta } from './escopo.ts';
import { registrarLeadDoPedido, urlOrigemCanonica, type Transacao } from './fila.ts';
import type { HashesContato } from './payload.ts';

/** Identifica a ativação da empresa para apresentar o aceite opcional no fechamento. */
export async function ativacaoMetaPublica(transacao: Transacao, empresaId: string | undefined) {
  if (!empresaId) return undefined;
  try {
    return await transacao(async (tx) => {
      await escopoDaEmpresaMeta(tx, empresaId);
      const { rows } = await tx.query<{ ativacao: number }>(
        'SELECT ativacao FROM meta_capi_configuracoes WHERE empresa_id=$1 AND ligado', [empresaId]);
      return rows[0]?.ativacao;
    });
  } catch {
    return undefined;
  }
}

/**
 * URL canônica de fechamento, a partir da origem configurada e do código da empresa do pedido.
 */
export function urlDoPedidoPublico(origem: string | null, codigoEmpresa: string | null) {
  const base = urlOrigemCanonica(origem);
  if (!base || !codigoEmpresa || !CODIGO_EMPRESA_PUBLICA.test(codigoEmpresa)) return null;
  return urlOrigemCanonica(new URL(`/b/${codigoEmpresa}/fechamento`, base).href);
}

/** Executado depois da resposta. Uma falha na integração não interfere no pedido. */
export async function registrarLeadPublico(
  transacao: Transacao,
  empresaId: string, fechamentoId: string, consentimento: number | undefined, hashesContato: HashesContato, origem: string | null,
  fbc?: string,
  log: (m: string) => void = () => registrar('[meta]', 'lead do pedido público não registrado', {}, 'aviso'),
) {
  if (consentimento === undefined) return null;
  try {
    return await transacao(async (tx) => {
      const { rows } = await tx.query<{ ok: boolean }>("SELECT to_regclass('public.meta_capi_eventos') IS NOT NULL AS ok");
      if (!rows[0]?.ok) return null;
      const empresa = (await tx.query<{ codigo: string }>('SELECT codigo FROM public.empresas WHERE id=$1', [empresaId])).rows[0];
      const urlOrigem = urlDoPedidoPublico(origem, empresa?.codigo ?? null);
      if (!urlOrigem) return null;
      return registrarLeadDoPedido(tx, empresaId, fechamentoId, consentimento, hashesContato, urlOrigem, fbc);
    });
  } catch {
    // Sem detalhe: o erro pode carregar dados do pedido.
    log('[meta] Lead do pedido público não registrado.');
    return null;
  }
}
