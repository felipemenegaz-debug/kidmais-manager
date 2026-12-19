import type { NextRequest } from "next/server";
import type { DbExecutor } from "../db/contracts.ts";
import type { SessaoAdmin } from "../autenticacao/service.ts";
import { withTenantLeitura } from "../autenticacao/leitura-do-tenant.ts";
import { exigirRecursoPlano } from "../assinatura/recursos-plano.ts";
import { tokenAdmin } from "../http/admin-crm-api.ts";
import { apiErrorResponse, jsonNoStore } from "../http/api-response.ts";
import { withTenantTransaction, type TenantComprovado, type TenantLido } from "../saas/provar-tenant.ts";
import { capacidadesDoTenant, exigirCapacidadeMarketing, type CapacidadeMarketing } from "./capacidades.ts";
import { MarketingError } from "./erros.ts";

/**
 * Molde das APIs administrativas de Marketing. Ordem fixa, igual às demais APIs:
 *   1. guarda administrativa recebida da rota (exigirApiAdminCrmDisponivel: sessão, CSRF, origem, paywall);
 *   2. transação de tenant (empresa SEMPRE da sessão comprovada; nada do navegador escolhe empresa);
 *   3. plano (MARKETING), exceto origem manual do CRM (`plano: false`);
 *   4. capacidade de Marketing (Gestão tem todas; Equipe precisa de concessão), exceto origem manual.
 */
type Contexto<Tenant> = { tx: DbExecutor; tenant: Tenant; sessao: SessaoAdmin; capacidades: CapacidadeMarketing[] };
export type ContextoMarketing = Contexto<TenantComprovado>;
export type ContextoMarketingLeitura = Contexto<TenantLido>;
type OpcoesMarketing = { capacidade: CapacidadeMarketing | null; plano?: boolean };
export type Guarda = (request: NextRequest) => Promise<SessaoAdmin>;

/** Passos 3 e 4 do molde (plano, depois capacidade), iguais na transação travada e na de leitura. */
async function contextoNoTenant<Tenant extends TenantComprovado | TenantLido>(
  tx: DbExecutor, tenant: Tenant, sessao: SessaoAdmin, opcoes: OpcoesMarketing,
): Promise<Contexto<Tenant>> {
  if (opcoes.plano !== false) await exigirRecursoPlano(tx, tenant.empresaComprovada, "MARKETING");
  const capacidades = opcoes.capacidade ? await exigirCapacidadeMarketing(tx, tenant, opcoes.capacidade) : await capacidadesDoTenant(tx, tenant).catch(() => []);
  return { tx, tenant, sessao, capacidades };
}

export async function rotaMarketing<T>(
  request: NextRequest,
  guarda: Guarda,
  opcoes: OpcoesMarketing,
  work: (ctx: ContextoMarketing) => Promise<T>,
) {
  return rotaMarketingDepois(request, guarda, opcoes, work, async (data) => data);
}

/**
 * Mesmo molde em duas fases: `work` roda na transação de tenant (guarda, plano, capacidade, SQL); `depois` roda só
 * depois do COMMIT, já sem conexão presa, e recebe apenas o que a fase 1 devolveu (rede externa vai aqui).
 */
export async function rotaMarketingDepois<T, R>(
  request: NextRequest,
  guarda: Guarda,
  opcoes: OpcoesMarketing,
  work: (ctx: ContextoMarketing) => Promise<T>,
  depois: (resultado: T) => Promise<R>,
) {
  try {
    const sessao = await guarda(request);
    const fase1 = await withTenantTransaction(sessao, null, async (tx, tenant) => work(await contextoNoTenant(tx, tenant, sessao, opcoes)));
    return jsonNoStore({ ok: true, data: await depois(fase1) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/**
 * Variante de rotaMarketing/rotaMarketingDepois SÓ PARA GET/HEAD que não grava: mesma ordem e mesmas recusas, na transação
 * de leitura sem travas (withTenantLeitura). Lista fechada das rotas: lib/arquitetura/leituras-sem-trava.test.ts.
 */
export async function rotaMarketingLeitura<T>(
  request: NextRequest,
  guarda: Guarda,
  opcoes: OpcoesMarketing,
  work: (ctx: ContextoMarketingLeitura) => Promise<T>,
  depois: (resultado: T) => Promise<unknown> = async (resultado) => resultado,
) {
  try {
    const sessao = await guarda(request);
    const fase1 = await withTenantLeitura(sessao, tokenAdmin(request), null, async (tx, tenant) => work(await contextoNoTenant(tx, tenant, sessao, opcoes)));
    return jsonNoStore({ ok: true, data: await depois(fase1) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** Corpo JSON com limite (64 KB por padrão; o rascunho do site usa 256 KB). */
export async function lerCorpo(request: NextRequest, limite = 64_000): Promise<unknown> {
  const texto = await request.text();
  if (texto.length > limite) throw new MarketingError("MARKETING_CORPO_GRANDE", "Conteúdo grande demais.", 413);
  try { return texto ? JSON.parse(texto) : {}; } catch { throw new SyntaxError("JSON inválido"); }
}

export function parametroUuid(valor: string | null) {
  return valor && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor) ? valor : null;
}

export function parametroData(valor: string | null) {
  return valor && /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor : null;
}
