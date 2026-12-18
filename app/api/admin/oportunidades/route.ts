import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { rotaMarketing, lerCorpo, parametroUuid } from '@/lib/marketing/http';
import { esquemaAcaoContato, executarAcaoContato } from '@/lib/marketing/contatos';
import { hojeSaoPaulo } from '@/lib/marketing/utm';
import { podeLerFinanceiro } from '@/lib/financeiro/leitura';
import { comandoSchema } from '@/lib/oportunidades/modelo';
import { executarOportunidade, clienteDoAlvo, exigirSchema } from '@/lib/oportunidades/service';
import { contadoresMes, listarPainel, responsaveis } from '@/lib/oportunidades/consultas';
import { temTriagem, triar } from '@/lib/oportunidades/triagem';
import { sinaisDoPainel } from '@/lib/oportunidades/fila-comercial';
import { temRascunhoFollowup } from '@/lib/oportunidades/service';
import { MarketingError } from '@/lib/marketing/erros';
import { lerOrigens } from '@/lib/marketing/origens';
import { listarCampanhas } from '@/lib/marketing/campanhas';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Reutiliza as permissões e o plano do Marketing: contatos são dados pessoais já protegidos por essa barreira.
export const GET = rota("/api/admin/oportunidades", async function GET(request: NextRequest) {
  return rotaMarketing(request,exigirApiAdminCrmDisponivel,{capacidade:'MARKETING_VISUALIZAR'},async({tx,tenant,capacidades})=>{
    const responsavelId=parametroUuid(request.nextUrl.searchParams.get('responsavelId'));
    if (request.nextUrl.searchParams.has('responsavelId') && !responsavelId) throw new MarketingError('FILTRO_INVALIDO','Responsável inválido.',400);
    const empresaId=tenant.empresaComprovada,hoje=hojeSaoPaulo(),podeEditar=capacidades.includes('MARKETING_CAMPANHAS_EDITAR');
    // "Como conheceu" no Novo contato: as mesmas listas da tela Pedidos e contatos, só para quem registra (sem campanha arquivada).
    const opcoesRegistro=podeEditar?{origens:await lerOrigens(tx,empresaId),campanhas:(await listarCampanhas(tx,empresaId)).map(c=>({id:c.id,nome:c.nome}))}:{};
    const busca=request.nextUrl.searchParams;
    const visao=busca.get('visao')??'ativas',inicio=Number(busca.get('inicio')??0);
    if((visao!=='ativas'&&visao!=='arquivo'&&visao!=='perdas'&&visao!=='confirmadas')||!Number.isInteger(inicio)||inicio<0||inicio>1000000)
      throw new MarketingError('FILTRO_INVALIDO','Página inválida.',400);
    const financeiro=podeLerFinanceiro(tenant),gestao=tenant.papelAtual==='REPRESENTANTE_AUTORIZADO';
    const painel=await listarPainel(tx,empresaId,responsavelId,visao,inicio,{financeiro,gestao:gestao&&podeEditar});
    // O telefone alimenta busca e duplicidade apenas na triagem ativa de quem edita.
    if(!podeEditar||visao!=='ativas') for(const i of painel.itens) delete i.telefone;
    if(visao==='ativas' && await temRascunhoFollowup(tx)){
      const sinais=new Map((await sinaisDoPainel(tx,empresaId,hoje)).map(i=>[i.tipo+i.id,i]));
      for(const i of painel.itens){
        const sinal=sinais.get(i.tipo+i.id);
        if(sinal) Object.assign(i,sinal);
      }
    }
    return {hoje,usuarioId:tenant.usuarioId,podeEditar,gestao,podeConferirVenda:gestao&&podeEditar&&financeiro,
      triagem:await temTriagem(tx),...opcoesRegistro,...painel,responsaveis:await responsaveis(tx,empresaId),contadores:await contadoresMes(tx,empresaId,hoje,responsavelId)};
  });
});
export const POST = rota("/api/admin/oportunidades", async function POST(request: NextRequest) {
  return rotaMarketing(request,exigirApiAdminCrmDisponivel,{capacidade:'MARKETING_CAMPANHAS_EDITAR'},async({tx,tenant})=>{
    const entrada=await lerCorpo(request);
    await exigirSchema(tx);
    if(typeof entrada==='object' && entrada!==null && 'acao' in entrada && entrada.acao==='triagem') return triar(tx,tenant.empresaComprovada,tenant.usuarioId,entrada);
    if (typeof entrada==='object' && entrada!==null && 'acao' in entrada && entrada.acao==='registrar') {
      const acao=esquemaAcaoContato.parse(entrada);
      if (acao.acao!=='registrar') throw new Error('Ação inválida');
      const resultado=await executarAcaoContato(tx,tenant.empresaComprovada,tenant.usuarioId,acao);
      await clienteDoAlvo(tx,tenant.empresaComprovada,{tipo:'CONTATO',id:resultado.id});
      return resultado;
    }
    return executarOportunidade(tx,tenant.empresaComprovada,tenant.usuarioId,comandoSchema.parse(entrada),tenant.papelAtual==='REPRESENTANTE_AUTORIZADO',tenant.membershipId);
  });
});
