import type { Papel } from "../autenticacao/service.ts";
import { PacoteAdminError } from "../comercial/pacotes-admin.ts";
import type { TenantComprovado } from "../saas/provar-tenant.ts";

/**
 * Porta ÚNICA de leitura de valores financeiros em reais (GET do Financeiro, Painel, Copiloto e Marketing).
 *
 * Hoje as rotas de leitura do Financeiro (`consultarFinanceiro` sem recurso de plano: /api/admin/financeiro e
 * contas a receber) exigem sessão administrativa com paywall (`exigirApiAdminCrmDisponivel`), tenant comprovado e um
 * papel de membership administrativo. A sessão e o tenant ficam com cada canal (rota, Copiloto, MCP); o que é
 * decidido AQUI é o papel na empresa comprovada. Limitação conhecida: não existe permissão financeira por usuário;
 * quando existir, ela entra nesta função e vale para todos os canais de uma vez.
 */
export const PAPEIS_LEITURA_FINANCEIRA: readonly Papel[] = ["ADMINISTRATIVO", "REPRESENTANTE_AUTORIZADO"];

export function podeLerFinanceiro(tenant: Pick<TenantComprovado, "papelAtual">): boolean {
  return (PAPEIS_LEITURA_FINANCEIRA as readonly string[]).includes(tenant.papelAtual);
}

export function exigirLeituraFinanceira(tenant: Pick<TenantComprovado, "papelAtual">): void {
  if (!podeLerFinanceiro(tenant)) throw new PacoteAdminError("PAPEL_NAO_AUTORIZADO", "Seu acesso nesta empresa não inclui o Financeiro.", 403);
}
