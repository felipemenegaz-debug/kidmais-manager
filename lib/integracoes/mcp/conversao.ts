import type { McpServer } from '@modelcontextprotocol/server';
import { ITENS_AUDITORIA_MAX, type DependenciasFerramentasMcp, type EventoFerramenta, type PrincipalMcp } from './ferramentas.ts';
import { mcpAtivo, empresaNoPilotoMcp } from './config.ts';
import { inteligenciaAtiva } from '../../inteligencia/flags.ts';
import { podeLerFinanceiro } from '../../financeiro/leitura.ts';
import { entradaDetalheConversao, entradaResumoConversao } from '../../marketing/conversao-canais.ts';

export const FERRAMENTAS_CONVERSAO = ['iafest_consultar_conversao_campanhas','iafest_detalhar_conversao_campanhas'] as const;

/**
 * Conversão por campanha no MCP (F2), no padrão de `registrarFollowup`: piloto, concessão, tenant e auditoria do evento.
 * - Contagens: escopo oportunidades:read (sem ele a ferramenta nem aparece) + plano MARKETING + MARKETING_VISUALIZAR.
 * - Valores em reais: escopo financeiro:read E a porta financeira única (`podeLerFinanceiro`); sem os dois, indisponível.
 * - O canal não soma nem divide: devolve o JSON do módulo da F1 como está.
 */
export function registrarConversao(servidor:McpServer, principal:PrincipalMcp|null, deps:DependenciasFerramentasMcp) {
  if (!principal || !mcpAtivo(deps.env) || !inteligenciaAtiva(deps.env) || !empresaNoPilotoMcp(deps.env,principal.empresaId)) return;
  if (!principal.escopos.includes('oportunidades:read')) return;
  const scopes = ['oportunidades:read'] as const;
  for (const detalhe of [false,true]) {
    const nome=detalhe?FERRAMENTAS_CONVERSAO[1]:FERRAMENTAS_CONVERSAO[0];
    servidor.registerTool(nome,{
      description:detalhe
        ?'Lista que reproduz um número da conversão por campanha (leitura SAFRA ou MOVIMENTO, indicador e linha), com nome, data e identificadores. Com a permissão financeiro:read e acesso ao financeiro nesta empresa, cada contrato, recebimento ou estorno traz também o valor (valorCentavos); sem as duas, nenhum valor.'
        :'Conversão por campanha no período: contatos que entraram (safra) e o que aconteceu no período (movimento), por campanha e origem. Valores em reais só com financeiro:read.',
      inputSchema:detalhe?entradaDetalheConversao:entradaResumoConversao,
      annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
      _meta:{securitySchemes:[{type:'oauth2',scopes}]}
    },async (input:unknown)=>{
      const inicio = performance.now();
      const evento:EventoFerramenta={usuarioId:principal.usuarioId,empresaId:principal.empresaId,concessaoId:principal.concessaoId,
        clientId:principal.clientId,capacidade:nome,resultado:'FALHA',codigo:'INDISPONIVEL',itens:0,duracaoMs:0};
      try {
        const resultado = await deps.withTenantTransaction({usuario_id:principal.usuarioId,papel:principal.papel},principal.empresaId,async(tx,tenant)=>{
          if (tenant.empresaComprovada!==principal.empresaId || tenant.usuarioId!==principal.usuarioId ||
              ![principal.papel,tenant.papelAtual].every(p=>['ADMINISTRATIVO','REPRESENTANTE_AUTORIZADO'].includes(p)) ||
              !await deps.concessaoVigente(tx,principal) ||
              !await deps.leituraComercialPermitida(tx,tenant.empresaComprovada)) throw new Error();
          if (!deps.conversao) throw new Error();
          const valores=principal.escopos.includes('financeiro:read') && podeLerFinanceiro(tenant);
          return deps.conversao(tx,tenant,detalhe,input,{valores,agora:deps.agora()});
        });
        // Teto do CHECK da auditoria (itens <= 10000), como nas outras ferramentas (Astra r10): a contagem auditada nunca
        // impede a gravação do evento nem a marca de último uso da concessão; a resposta segue completa.
        evento.itens=Math.min('itens' in resultado ? resultado.itens.length : resultado.safra.linhas.length + resultado.movimento.linhas.length, ITENS_AUDITORIA_MAX);
        evento.resultado=evento.itens?'OK':'SEM_DADOS';
        evento.codigo=evento.resultado;
        return {content:[{type:'text' as const,text:JSON.stringify(resultado)}]};
      } catch { return {isError:true,content:[{type:'text' as const,text:'Consulta indisponível. Confira a permissão de Marketing, o período (AAAA-MM-DD) e a unidade.'}]}; }
      finally { evento.duracaoMs=Math.round(performance.now()-inicio); try {deps.registrar(evento);} catch { /* A auditoria não altera a resposta. */ } }
    });
  }
}
