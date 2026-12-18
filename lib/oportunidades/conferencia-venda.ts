import type { DbExecutor } from '../db/contracts';
import type { TenantComprovado } from '../saas/provar-tenant';
import { fechamentoPertenceAoTenant } from '../contratos/services/contrato-tenant';
import { podeLerFinanceiro } from '../financeiro/leitura';
import { naoEncontrado } from '../marketing/erros';
import { vendaNoAmbiente } from './escopo-venda';
import { conferirVendaExistente, type ConferenciaVendaInput } from '../pagamentos/services/pagamento.service';
import { consultarEstadosVenda } from './estado-venda';

export async function consultarVendaDaOportunidade(tx: DbExecutor, tenant: TenantComprovado, fechamentoId: string) {
  const alvo = { empresaId: tenant.empresaComprovada, fechamentoId };
  if (!await fechamentoPertenceAoTenant(tx, alvo.empresaId, fechamentoId) || !await vendaNoAmbiente(tx, alvo)) naoEncontrado();
  const estados = await consultarEstadosVenda(tx, alvo.empresaId, [fechamentoId], {
    financeiro: podeLerFinanceiro(tenant), gestao: tenant.papelAtual === 'REPRESENTANTE_AUTORIZADO',
  }, true);
  return estados.get(fechamentoId) ?? naoEncontrado();
}

/** A rota já provou o tenant e a capacidade de Marketing na mesma transação. O comando também exige gestão. */
export async function conferirVendaDaOportunidade(
  tx: DbExecutor, tenant: TenantComprovado, input: ConferenciaVendaInput,
) {
  const alvo = { empresaId: tenant.empresaComprovada, fechamentoId: input.fechamentoId };
  if (!await fechamentoPertenceAoTenant(tx, alvo.empresaId, alvo.fechamentoId) || !await vendaNoAmbiente(tx, alvo)) naoEncontrado();
  return { estado: await conferirVendaExistente(tx, tenant, input) };
}
