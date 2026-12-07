
import type { McpServer } from '@modelcontextprotocol/server';
import type { DependenciasFerramentasMcp, EventoFerramenta, PrincipalMcp } from './ferramentas.ts';
import { mcpAtivo, empresaNoPilotoMcp } from './config.ts';
import { inteligenciaAtiva } from '../../inteligencia/flags.ts';
import { atualizarMcpSchema, paginaFollowupSchema } from '../../oportunidades/modelo.ts';

export function registrarFollowup(servidor:McpServer, principal:PrincipalMcp|null, deps:DependenciasFerramentasMcp) {
  if (!principal || !mcpAtivo(deps.env) || !inteligenciaAtiva(deps.env) || !empresaNoPilotoMcp(deps.env,principal.empresaId)) return;
  for (const escrita of [false,true]) {
    const scopes = escrita ? ['oportunidades:read','oportunidades:write'] as const : ['oportunidades:read'] as const;
    if (!scopes.every(s=>principal.escopos.includes(s))) continue;
    const nome=escrita?'iafest_atualizar_followup':'iafest_listar_followup';
    servidor.registerTool(nome,{
      description:escrita
        ?'Salva revisão, adiamento ou conclusão da ação comercial do cartão usando a versão consultada; não cria nem vincula cadastro de cliente: cartão com semCliente true é recusado até a equipe vincular o cliente no painel. O responsável precisa ter acesso à empresa: se o cartão veio com responsavelId null, informe outro (por exemplo o usuarioId da consulta). O responsável informado vale só para a ação aberta e o do contato ou da negociação não muda; como a consulta mostra o responsável da ação aberta, depois da troca ela mostra o novo responsável, embora o cartão continue com o anterior. Para manter o rascunho, devolva-o como foi lido (null, se veio null, mantém o cartão sem rascunho); um texto novo não pode conter as marcas de dado oculto.'
        :'Consulta a fila comercial desta empresa. Cada cartão traz a fila (Propostas a retomar ou Follow-up), o motivo, a data, o responsável (o da ação aberta; sem ação aberta, o do contato ou da negociação; null se não há ou se ele perdeu o acesso), semCliente (true quando ainda não há cliente vinculado; a atualização pelo assistente fica para depois do vínculo no painel) e a versão para atualização. Telefone, e-mail e documento escritos no nome, na campanha e no rascunho são ocultados automaticamente; a ocultação pode não reconhecer todos os formatos.',
      inputSchema:escrita?atualizarMcpSchema:paginaFollowupSchema,
      annotations:{readOnlyHint:!escrita,destructiveHint:false,openWorldHint:false},
      _meta:{securitySchemes:[{type:'oauth2',scopes}]}
    },async (input:unknown)=>{
      const inicio = performance.now();
      const evento:EventoFerramenta={usuarioId:principal.usuarioId,empresaId:principal.empresaId,concessaoId:principal.concessaoId,
        clientId:principal.clientId,capacidade:nome,resultado:'FALHA',codigo:'INDISPONIVEL',itens:0,duracaoMs:0};
      try {
        const resultado = await deps.withTenantTransaction({usuario_id:principal.usuarioId,papel:principal.papel},principal.empresaId,async(tx,tenant)=>{
          if (tenant.empresaComprovada!==principal.empresaId || tenant.usuarioId!==principal.usuarioId ||
              ![principal.papel,tenant.papelAtual].every(p=>['ADMINISTRATIVO','REPRESENTANTE_AUTORIZADO'].includes(p)) ||
              !await deps.concessaoVigente(tx,principal)) throw new Error();
          if (!deps.followup) throw new Error();
          return deps.followup(tx,tenant,escrita,input);
        });
        evento.itens='itens' in resultado && resultado.itens ? resultado.itens.length : 1;
        evento.resultado=evento.itens?'OK':'SEM_DADOS';
        evento.codigo=evento.resultado;
        return {content:[{type:'text' as const,text:JSON.stringify(resultado)}]};
      } catch { return {isError:true,content:[{type:'text' as const,text:'Operação indisponível. Confira a permissão e consulte a versão atual da fila.'}]}; }
      finally { evento.duracaoMs=Math.round(performance.now()-inicio); try {deps.registrar(evento);} catch { /* A auditoria não altera a resposta. */ } }
    });
  }
}
