import type { DbExecutor } from '../../db/contracts.ts';
import { consentimentoDoCookie, fbclidDoCookie, COOKIE_FBCLID, lerCookie } from './consentimento.ts';
import { registrarLeadDoPedido, urlOrigemCanonica, type SinaisDoPedido } from './fila.ts';

/**
 * Chamado pela rota do pedido público DEPOIS da resposta (after), numa transação própria. Qualquer falha (147 ausente,
 * banco ocupado) é engolida: o pedido da família já foi gravado e a resposta já saiu. O event_id do Lead é determinístico
 * (eventIdDe('Lead', pedido)); a rota o devolve ao pixel sem esperar esta gravação.
 */
export function sinaisDaRequisicao(cabecalhos: { cookie: string | null; ip: string | null; navegador: string | null }, agoraMs = Date.now()): SinaisDoPedido {
  const fbclid = fbclidDoCookie(lerCookie(cabecalhos.cookie, COOKIE_FBCLID));
  return {
    consentiu: consentimentoDoCookie(cabecalhos.cookie) === 'aceito',
    fbcCookie: lerCookie(cabecalhos.cookie, '_fbc'),
    fbpCookie: lerCookie(cabecalhos.cookie, '_fbp'),
    fbclid: fbclid?.fbclid ?? null,
    fbclidEmMs: fbclid?.ms ?? null,
    ip: cabecalhos.ip,
    navegador: cabecalhos.navegador,
    agoraMs,
  };
}

/**
 * URL pública da página que fez o pedido (Referer), só do mesmo host da requisição e sem consulta nem fragmento.
 * Sem Referer confiável, usa a origem configurada e o código já verificado pela rota.
 */
export function urlDoPedidoPublico(referer: string | null, host: string | null, origem: string | null = null, codigoEmpresa: string | null = null) {
  const url = urlOrigemCanonica(referer);
  const alvo = host?.split(',')[0].trim().toLowerCase();
  if (url && new URL(url).host === alvo) return url;
  const base = urlOrigemCanonica(origem);
  if (!base) return null;
  const caminho = codigoEmpresa ? `/b/${encodeURIComponent(codigoEmpresa)}/fechamento` : '/fechamento';
  return urlOrigemCanonica(new URL(caminho, base).href);
}

export async function registrarLeadPublico(
  transacao: <T>(fn: (tx: DbExecutor) => Promise<T>) => Promise<T>,
  empresaId: string, fechamentoId: string, sinais: SinaisDoPedido, urlOrigem: string | null,
  log: (m: string) => void = (m) => console.warn(m),
) {
  if (!sinais.consentiu || !urlOrigem) return null;
  try {
    return await transacao(async (tx) => {
      const { rows } = await tx.query<{ ok: boolean }>("SELECT to_regclass('public.meta_capi_eventos') IS NOT NULL AS ok");
      if (!rows[0]?.ok) return null;
      return registrarLeadDoPedido(tx, empresaId, fechamentoId, sinais, urlOrigem);
    });
  } catch {
    // Sem detalhe: o erro pode carregar dados do pedido.
    log('[meta] Lead do pedido público não registrado.');
    return null;
  }
}
