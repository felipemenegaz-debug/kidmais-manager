import {
  entradaDetalheConversao, entradaResumoConversao, exigirLeituraConversao, lerConversaoNoTenant, mascararConversaoParaIa, paraPedido,
} from '../../marketing/conversao-canais.ts';

import type { DbExecutor } from '../../db/contracts.ts';
import type { TenantComprovado } from '../../saas/provar-tenant.ts';

/**
 * Conversão por campanha no MCP (F2), já dentro do tenant comprovado: plano MARKETING + MARKETING_VISUALIZAR e a mesma
 * leitura do painel e do Copiloto. `valores` chega decidido pelo canal (escopo financeiro:read + porta financeira).
 * Texto livre (nomes) sai pelo ocultador de dados pessoais dos canais de IA; autor e motivo das correções não saem:
 * MCP = mascararConversaoParaIa(painel).
 */
export async function conversaoNoTenant(
  tx:DbExecutor, tenant:TenantComprovado, detalhe:boolean, input:unknown, opcoes:{valores:boolean; agora:Date},
) {
  const entrada=(detalhe?entradaDetalheConversao:entradaResumoConversao).parse(input ?? {});
  await exigirLeituraConversao(tx,tenant);
  return mascararConversaoParaIa(await lerConversaoNoTenant(tx,tenant,paraPedido(entrada),opcoes));
}
