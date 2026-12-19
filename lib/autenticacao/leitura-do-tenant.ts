import { exigirAcessoComercial } from "../assinatura/paywall.ts";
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
 * Sessão sem empresa escolhida: a guarda confere a situação comercial da única empresa da pessoa, e com duas não confere
 * nenhuma. Se os vínculos mudam entre a guarda e esta transação, a empresa provada aqui pode ser uma que ninguém conferiu.
 * Por isso, nesse caso, a regra do paywall (402 ASSINATURA_NECESSARIA) é aplicada de novo, à empresa provada e no mesmo
 * instantâneo. Com empresa escolhida a guarda já conferiu exatamente ela, e nada é consultado a mais.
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
  return withTransacaoLeitura(async (tx) => {
    const relida = await relerSessao(token, tx);
    return executarNoTenantLeituraConferida(tx, sessaoAceita, relida, empresaSolicitada, async (_tx, tenant) => {
      // Método e caminho de uma leitura comum: nenhuma rota desta função é isenta do paywall (leituras-sem-trava.test.ts).
      if (!relida?.empresa_ativa_id) {
        await exigirAcessoComercial(tx, { usuario_id: tenant.usuarioId, empresa_ativa_id: tenant.empresaComprovada }, "GET", "/api/admin");
      }
      return work(tx, tenant);
    });
  });
}
