import { isClienteServiceError } from "../clientes/services/errors.ts";
import type { DbExecutor } from "../db/contracts.ts";
import { withTransacaoLeitura } from "../db/postgres.ts";
import { executarNoTenantLeituraConferida, type SessaoParaTenant, type TenantLido } from "../saas/provar-tenant.ts";
import { consultarSessao } from "./service.ts";

/** Sessão relida na transação; `null` quando deixou de valer depois da guarda. Erro de banco continua subindo. */
async function relerSessao(token: string, tx: DbExecutor) {
  try {
    return await consultarSessao(token, tx);
  } catch (erro) {
    if (isClienteServiceError(erro) && erro.code === "AUTENTICACAO_ADMINISTRATIVA") return null;
    throw erro;
  }
}

/**
 * Leitura do painel SEM travar usuário, empresa e membership: uma transação REPEATABLE READ READ ONLY que relê a sessão
 * pelo token, confere que é a mesma que a guarda da rota aceitou, prova a empresa e executa o `work` no mesmo instantâneo.
 *
 * Só para GET/HEAD que não grava nem trava nada: o banco recusa escrita e FOR UPDATE/SHARE (25006), mas NÃO recusa
 * pg_advisory_lock. As rotas que a usam estão listadas em lib/arquitetura/leituras-sem-trava.test.ts. Quem grava, ou
 * precisa que o papel e o vínculo valham até o commit, usa withTenantTransaction.
 */
export async function withTenantLeitura<T>(
  sessaoAceita: SessaoParaTenant,
  token: string,
  empresaSolicitada: string | null | undefined,
  work: (tx: DbExecutor, tenant: TenantLido) => Promise<T>,
): Promise<T> {
  return withTransacaoLeitura(async (tx) =>
    executarNoTenantLeituraConferida(tx, sessaoAceita, await relerSessao(token, tx), empresaSolicitada, work));
}
