import type { DbExecutor } from '../../db/contracts.ts';
import { CODIGO_EMPRESA_PUBLICA } from '../../http/empresas-publicas.ts';
import { consentimentoDoCookie, fbclidDoCookie, COOKIE_FBCLID, lerCookie } from './consentimento.ts';
import { registrarLeadDoPedido, urlOrigemCanonica, type SinaisDoPedido } from './fila.ts';

/**
 * Chamado pela rota do pedido público DEPOIS da resposta (after), numa transação própria. Qualquer falha (147 ausente,
 * banco ocupado) é engolida: o pedido da família já foi gravado e a resposta já saiu. O event_id do Lead é determinístico
 * (eventIdDe('Lead', pedido)); a rota o devolve ao pixel sem esperar esta gravação.
 */
export function sinaisDaRequisicao(cabecalhos: { cookie: string | null; ip: string | null; navegador: string | null }): SinaisDoPedido {
  return {
    consentiu: consentimentoDoCookie(cabecalhos.cookie) === 'aceito',
    fbcCookie: lerCookie(cabecalhos.cookie, '_fbc'),
    fbpCookie: lerCookie(cabecalhos.cookie, '_fbp'),
    clique: fbclidDoCookie(lerCookie(cabecalhos.cookie, COOKIE_FBCLID)),
    ip: cabecalhos.ip,
    navegador: cabecalhos.navegador,
  };
}

/**
 * URL canônica de fechamento, a partir da origem configurada e do código da empresa do pedido.
 */
export function urlDoPedidoPublico(origem: string | null, codigoEmpresa: string | null) {
  const base = urlOrigemCanonica(origem);
  if (!base || !codigoEmpresa || !CODIGO_EMPRESA_PUBLICA.test(codigoEmpresa)) return null;
  return urlOrigemCanonica(new URL(`/b/${codigoEmpresa}/fechamento`, base).href);
}

export async function registrarLeadPublico(
  transacao: <T>(fn: (tx: DbExecutor) => Promise<T>) => Promise<T>,
  empresaId: string, fechamentoId: string, sinais: SinaisDoPedido, origem: string | null,
  log: (m: string) => void = (m) => console.warn(m),
) {
  if (!sinais.consentiu) return null;
  try {
    return await transacao(async (tx) => {
      const { rows } = await tx.query<{ ok: boolean }>("SELECT to_regclass('public.meta_capi_eventos') IS NOT NULL AS ok");
      if (!rows[0]?.ok) return null;
      const empresa = (await tx.query<{ codigo: string }>('SELECT codigo FROM public.empresas WHERE id=$1', [empresaId])).rows[0];
      const urlOrigem = urlDoPedidoPublico(origem, empresa?.codigo ?? null);
      if (!urlOrigem) return null;
      return registrarLeadDoPedido(tx, empresaId, fechamentoId, sinais, urlOrigem);
    });
  } catch {
    // Sem detalhe: o erro pode carregar dados do pedido.
    log('[meta] Lead do pedido público não registrado.');
    return null;
  }
}
