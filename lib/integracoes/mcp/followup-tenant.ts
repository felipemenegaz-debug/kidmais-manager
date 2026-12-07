import { exigirRecursoPlano } from '../../assinatura/recursos-plano.ts';
import { decidirPaywall } from '../../assinatura/paywall.ts';
import { lerEstadoComercial } from '../../assinatura/estado.ts';
import { exigirCapacidadeMarketing } from '../../marketing/capacidades.ts';
import { paginaFollowupSchema } from '../../oportunidades/modelo.ts';
import { atualizarFollowup, lerFila } from '../../oportunidades/gestao-followup.ts';
import { responsaveis } from '../../oportunidades/consultas.ts';
import { ocultarTextoLivreParaAssistente } from './ocultar-texto-livre.ts';

import type { DbExecutor } from '../../db/contracts.ts';
import type { TenantComprovado } from '../../saas/provar-tenant.ts';
/** Texto livre visto pelo assistente: o mesmo ocultador da conversão por campanha (e-mail, telefone, CPF, CNPJ, RG). */
const livre = (t: string | null) => t === null ? null : ocultarTextoLivreParaAssistente(t);

/**
 * Follow-up no MCP. Nome, campanha e rascunho são texto livre digitado pela equipe e saem pelo ocultador; motivo, fila,
 * data e ids são da regra. Na escrita, o rascunho devolvido igual ao que o assistente viu mantém o original (com os
 * dados que o assistente não viu); um rascunho com marcas de dado oculto em outro texto é recusado.
 * O responsável só sai se o servidor o aceita na escrita (a mesma lista do seletor do painel): quem perdeu o acesso sai
 * como null, para o assistente escolher outro (por exemplo o usuarioId) em vez de receber a recusa ao gravar.
 */
export async function followupNoTenant(tx:DbExecutor, tenant:TenantComprovado, escrita:boolean, input:unknown) {
  const estado=await lerEstadoComercial(tx,tenant.empresaComprovada);
  if (!decidirPaywall(estado.acesso,escrita?'POST':'GET','/api/mcp').permitido) throw new Error();
  await exigirRecursoPlano(tx,tenant.empresaComprovada,'MARKETING');
  await exigirCapacidadeMarketing(tx,tenant,escrita?'MARKETING_CAMPANHAS_EDITAR':'MARKETING_VISUALIZAR');
  if (escrita) return atualizarFollowup(tx,tenant,input,{rascunhoVisto:ocultarTextoLivreParaAssistente});
  const pagina=paginaFollowupSchema.parse(input);
  const {hoje,total,itens}=await lerFila(tx,tenant,undefined,pagina);
  const elegiveis=new Set((await responsaveis(tx,tenant.empresaComprovada)).map(r=>r.id));
  return {hoje,usuarioId:tenant.usuarioId,total,itens:itens.map(({id,tipo,nome,conversa,responsavelId,rascunho,motivo,fila,campanha,data,versao})=>
    ({id,tipo,nome:livre(nome),conversa,responsavelId:responsavelId && elegiveis.has(responsavelId) ? responsavelId : null,rascunho:livre(rascunho),motivo,fila,campanha:livre(campanha),data,versao}))};
}
