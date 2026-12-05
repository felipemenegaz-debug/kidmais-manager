import { resumoComercialDaEmpresa } from '../assinatura/paywall.ts';
import type { DbExecutor } from '../db/contracts.ts';
import { MarketingError } from '../marketing/erros.ts';
import type { TenantComprovado } from '../saas/provar-tenant.ts';
import { exigirSchema } from './service.ts';

/**
 * Cancelar fechamento (05/12/2026): a parte da condição que vale para a empresa inteira, igual nas três rotas que
 * oferecem o botão (revisão do fechamento, "Em contratação" e Contratos → "Para gerar"). Gestão
 * (REPRESENTANTE_AUTORIZADO), acesso comercial COMPLETO e Oportunidades instaladas. Uma leitura por resposta, nunca
 * por item. Não autoriza nada: quem decide é recusarPedido na rota /recusar.
 *
 *   null          → não oferecer (sem Gestão ou sem acesso completo).
 *   'INDISPONIVEL' → Oportunidades fora deste ambiente (a revisão avisa; as listas não mostram o botão).
 *   'DISPONIVEL'  → oferecer; o item ainda precisa estar AGUARDANDO_CONTRATO, com cliente e (nas listas) sem contrato.
 */
export async function cancelamentoNaEmpresa(tx: DbExecutor, tenant: Pick<TenantComprovado, 'empresaComprovada' | 'papelAtual'>) {
  if (tenant.papelAtual !== 'REPRESENTANTE_AUTORIZADO') return null;
  if ((await resumoComercialDaEmpresa(tx, tenant.empresaComprovada)).nivel !== 'COMPLETO') return null;
  try {
    await exigirSchema(tx);
    return 'DISPONIVEL' as const;
  } catch (e) {
    if (e instanceof MarketingError && e.code === 'OPORTUNIDADES_INDISPONIVEIS') return 'INDISPONIVEL' as const;
    throw e;
  }
}

/** Booleano das listas: só com a empresa em 'DISPONIVEL'. */
export async function podeCancelarFechamentoNaEmpresa(tx: DbExecutor, tenant: Pick<TenantComprovado, 'empresaComprovada' | 'papelAtual'>) {
  return (await cancelamentoNaEmpresa(tx, tenant)) === 'DISPONIVEL';
}
