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
/** Texto livre visto pelo assistente: o mesmo ocultador da conversão por campanha (e-mail, números de 8 dígitos ou mais e, por último, a camada do Wall-e). */
const livre = (t: string | null) => t === null ? null : ocultarTextoLivreParaAssistente(t);

/**
 * Follow-up no MCP. Nome, campanha e rascunho são texto livre digitado pela equipe e saem pelo ocultador; motivo, fila,
 * data e ids são da regra. Na escrita, o rascunho devolvido igual ao que o assistente viu mantém o original (com os
 * dados que o assistente não viu); um rascunho com marcas de dado oculto em outro texto é recusado.
 * O responsável só sai se o servidor o aceita na escrita (a mesma lista do seletor do painel): quem perdeu o acesso sai
 * como null, para o assistente escolher outro (por exemplo o usuarioId) em vez de receber a recusa ao gravar. semCliente diz
 * que o cartão ainda não tem cliente vinculado: a escrita pelo MCP é recusada até a equipe vincular no painel.
 */
export async function followupNoTenant(tx:DbExecutor, tenant:TenantComprovado, escrita:boolean, input:unknown) {
  const estado=await lerEstadoComercial(tx,tenant.empresaComprovada);
  if (!decidirPaywall(estado.acesso,escrita?'POST':'GET','/api/mcp').permitido) throw new Error();
  await exigirRecursoPlano(tx,tenant.empresaComprovada,'MARKETING');
  await exigirCapacidadeMarketing(tx,tenant,escrita?'MARKETING_CAMPANHAS_EDITAR':'MARKETING_VISUALIZAR');
  // A escrita pelo MCP se limita à ação comercial (rodada 4 do Astra, decisão de Felipe): não cria nem vincula cliente.
  if (escrita) return atualizarFollowup(tx,tenant,input,{rascunhoVisto:ocultarTextoLivreParaAssistente,semCadastro:true,responsavelSoDaAcao:true});
  const pagina=paginaFollowupSchema.parse(input);
  const {hoje,total,itens}=await lerFila(tx,tenant,undefined,pagina);
  const elegiveis=new Set((await responsaveis(tx,tenant.empresaComprovada)).map(r=>r.id));
  // semCliente: o cartão ainda sem cliente vinculado, que a escrita pelo MCP recusa (vincular antes no painel). Só um booleano.
  const semCliente=new Set((await tx.query<{id:string}>(`SELECT id::text FROM marketing_contatos WHERE empresa_id=$1::uuid AND id=ANY($2::uuid[]) AND cliente_id IS NULL
    UNION ALL SELECT id::text FROM fechamentos WHERE empresa_id=$1::uuid AND id=ANY($3::uuid[]) AND cliente_id IS NULL`,
    [tenant.empresaComprovada,itens.filter(i=>i.tipo==='CONTATO').map(i=>i.id),itens.filter(i=>i.tipo==='FECHAMENTO').map(i=>i.id)])).rows.map(r=>r.id));
  return {hoje,usuarioId:tenant.usuarioId,total,itens:itens.map(({id,tipo,nome,conversa,responsavelId,rascunho,motivo,fila,campanha,data,versao})=>
    ({id,tipo,nome:livre(nome),conversa,responsavelId:responsavelId && elegiveis.has(responsavelId) ? responsavelId : null,rascunho:livre(rascunho),motivo,fila,campanha:livre(campanha),data,semCliente:semCliente.has(id),versao}))};
}
