import { exigirRecursoPlano } from '../../assinatura/recursos-plano.ts';
import { decidirPaywall } from '../../assinatura/paywall.ts';
import { lerEstadoComercial } from '../../assinatura/estado.ts';
import { exigirCapacidadeMarketing } from '../../marketing/capacidades.ts';
import { paginaFollowupSchema } from '../../oportunidades/modelo.ts';
import { atualizarFollowup, lerFila } from '../../oportunidades/gestao-followup.ts';

import type { DbExecutor } from '../../db/contracts.ts';
import type { TenantComprovado } from '../../saas/provar-tenant.ts';
export async function followupNoTenant(tx:DbExecutor, tenant:TenantComprovado, escrita:boolean, input:unknown) {
  const estado=await lerEstadoComercial(tx,tenant.empresaComprovada);
  if (!decidirPaywall(estado.acesso,escrita?'POST':'GET','/api/mcp').permitido) throw new Error();
  await exigirRecursoPlano(tx,tenant.empresaComprovada,'MARKETING');
  await exigirCapacidadeMarketing(tx,tenant,escrita?'MARKETING_CAMPANHAS_EDITAR':'MARKETING_VISUALIZAR');
  if (escrita) return atualizarFollowup(tx,tenant,input);
  const {hoje,itens}=await lerFila(tx,tenant);
  const {inicio,limite}=paginaFollowupSchema.parse(input);
  return {hoje,usuarioId:tenant.usuarioId,total:itens.length,itens:itens.slice(inicio,inicio+limite).map(({id,tipo,nome,conversa,responsavelId,rascunho,motivo,campanha,data,versao})=>
    ({id,tipo,nome,conversa,responsavelId,rascunho,motivo,campanha,data,versao}))};
}
