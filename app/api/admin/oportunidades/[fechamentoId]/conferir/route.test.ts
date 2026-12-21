import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarModulo } from '../../../../../../lib/acessos/teste-carregador.ts';
import { MarketingError } from '../../../../../../lib/marketing/erros.ts';

const fechamentoId='00000000-0000-4000-8000-000000000001';
const responsavelId='00000000-0000-4000-8000-000000000002';
const endpoint='http://localhost/api/admin/oportunidades';
const tx={query(){throw new Error('banco indisponível no teste');}};
const guarda=async()=>({sessao:'sintética'});
const auditoriaRequest={usuarioId:'usuario-da-sessao',origem:'CRM_INTERNO',requestId:'req-sintetico',ip:null,userAgent:'QA sintético'};

function carregarRotas(papelAtual:string,capacidades:string[],estado:string|Error='CONFIRMADA'){
  const tenant={papelAtual,empresaComprovada:'empresa-da-sessao',usuarioId:'ator-da-sessao'};
  const chamadas:unknown[][]=[];
  const fases:string[]=[];
  const ler=papelAtual==='REPRESENTANTE_AUTORIZADO'||papelAtual==='ADMINISTRATIVO';
  const modulos={
    'lib/db/postgres':{db:()=>{throw new Error('sem banco');}},
    'lib/http/admin-crm-api':{exigirApiAdminCrmDisponivel:guarda,contextoCrmDaRequest:()=>auditoriaRequest},
    'lib/http/api-response':{
      jsonNoStore:(dados:unknown)=>Response.json(dados,{headers:{'Cache-Control':'no-store'}}),
      apiErrorResponse:(erro:unknown)=>Response.json({ok:false,erro:(erro as Error).message,detalhes:erro instanceof MarketingError?erro.details:null},{
        status:erro instanceof MarketingError?erro.httpStatus:['ZodError','SyntaxError'].includes((erro as Error).name)?400:500,
        headers:{'Cache-Control':'no-store'},
      }),
    },
    'lib/saas/provar-tenant':{
      withTenantTransaction:async(_sessao:unknown,_empresa:unknown,work:(tx:unknown,tenant:unknown)=>Promise<unknown>)=>{
        fases.push('transação');
        const resultado=await work(tx,tenant);
        fases.push('commit');
        return resultado;
      },
      exigirGestaoNoTenant:(t:typeof tenant,mensagem:string)=>{
        assert.equal(t,tenant);
        if(t.papelAtual!=='REPRESENTANTE_AUTORIZADO') throw new MarketingError('SEM_GESTAO',mensagem,403);
      },
    },
    'lib/assinatura/recursos-plano':{exigirRecursoPlano:async()=>{}},
    'lib/marketing/capacidades':{exigirCapacidadeMarketing:async(_tx:unknown,_t:unknown,cap:string)=>{
      if(!capacidades.includes(cap)) throw new MarketingError('SEM_EDICAO','Capacidade ausente.',403);
      return capacidades;
    }},
    'lib/marketing/erros':{MarketingError,conflito:(msg:string)=>{throw new MarketingError('CONFLITO',msg,409);}},
    'lib/marketing/contatos':{},
    'lib/marketing/origens':{lerOrigens:async()=>[]},
    'lib/marketing/campanhas':{listarCampanhas:async()=>[]},
    'lib/oportunidades/service':{temRascunhoFollowup:async()=>false},
    'lib/oportunidades/triagem':{temTriagem:async()=>false},
    'lib/oportunidades/fila-comercial':{},
    'lib/oportunidades/conferencia-venda':{
      consultarVendaDaOportunidade:async(...args:unknown[])=>{
        chamadas.push(args);
        fases.push('detalhe');
        return {estado:'REVISAO_HUMANA',financeiro:ler?'QUITADO':null,
          acao:papelAtual==='REPRESENTANTE_AUTORIZADO'?{tipo:'CONFERIR_VENDA'}:null};
      },
      conferirVendaDaOportunidade:async(...args:unknown[])=>{
        chamadas.push(args);
        fases.push('core');
        if(estado instanceof Error) throw estado;
        return {estado};
      },
    },
    'lib/oportunidades/consultas':{
      contadoresMes:async()=>({fechadas:1,perdidas:0,fechadasSemData:0}),
      responsaveis:async()=>[],
      listarPainel:async(...args:unknown[])=>{
        chamadas.push(args);
        const opcoes=args[5] as {financeiro:boolean;gestao:boolean};
        return {mais:true,itens:[{id:fechamentoId,telefone:'sintético',valor:opcoes.financeiro?'1000':null,
          verificacaoVenda:{estado:'CONFIRMADA',assinaturas:'BILATERAL',reserva:'CONFIRMADA',
            financeiro:opcoes.financeiro?'PARCIAL':null,sinal:opcoes.financeiro?'RECEBIDO':null,
            acao:opcoes.financeiro?{tipo:'ABRIR_PAGAMENTOS',href:'/admin/contratos?contratoId='+fechamentoId+'#financeiro'}:null}}]};
      },
    },
  };
  type Post=(r:Request,ctx:{params:Promise<{fechamentoId:string}>})=>Promise<Response>;
  type Get=(r:{nextUrl:URL})=>Promise<Response>;
  const {POST,GET:detalhe}=carregarModulo('app/api/admin/oportunidades/[fechamentoId]/conferir/route.ts',modulos) as {POST:Post;GET:Post};
  const {GET}=carregarModulo('app/api/admin/oportunidades/route.ts',modulos) as {GET:Get};
  return {GET,POST,detalhe,chamadas,fases,tenant,ler,auditoria:{...auditoriaRequest,origem:'CONFERENCIA_VENDA',usuarioId:tenant.usuarioId}};
}

test('GET encaminha a permissão financeira da sessão e lê Fechadas sem acionar o Core',async()=>{
 for(const papel of ['REPRESENTANTE_AUTORIZADO','ADMINISTRATIVO','COMERCIAL']){
   const r=carregarRotas(papel,['MARKETING_VISUALIZAR','MARKETING_CAMPANHAS_EDITAR']);
   const resposta=await r.GET({nextUrl:new URL(endpoint+'?visao=confirmadas&inicio=25&responsavelId='+responsavelId)});
   assert.equal(resposta.status,200);
   assert.equal(resposta.headers.get('Cache-Control'),'no-store');
   const {data}=await resposta.json();
   const gestao=papel==='REPRESENTANTE_AUTORIZADO';
   assert.deepEqual(r.chamadas,[[tx,r.tenant.empresaComprovada,responsavelId,'confirmadas',25,{financeiro:r.ler,gestao}]]);
   assert.deepEqual(r.fases,['transação','commit']);
   assert.equal(data.podeConferirVenda,gestao);
   assert.equal(data.itens[0].telefone,undefined);
   if(!r.ler){
     assert.deepEqual([data.itens[0].valor,data.itens[0].verificacaoVenda.financeiro,data.itens[0].verificacaoVenda.sinal,data.itens[0].verificacaoVenda.acao],[null,null,null,null]);
     assert.doesNotMatch(JSON.stringify(data),/#financeiro|PARCIAL|RECEBIDO|1000/);
   }
 }
});

test('POST exige edição e Gestão; aceita corpo vazio e envia o contexto de auditoria do servidor',async()=>{
 const editar=['MARKETING_CAMPANHAS_EDITAR'];
 const context={params:Promise.resolve({fechamentoId})};
 const requisicao=()=>new Request(endpoint+'/'+fechamentoId+'/conferir?empresaId=outra',{method:'POST'});
 for(const [papel,capacidades] of [['ADMINISTRATIVO',editar],['COMERCIAL',editar],['REPRESENTANTE_AUTORIZADO',['MARKETING_VISUALIZAR']]] as const){
   const r=carregarRotas(papel,[...capacidades]);
   assert.equal((await r.POST(requisicao(),context)).status,403);
   assert.equal(r.chamadas.length,0);
 }
 const r=carregarRotas('REPRESENTANTE_AUTORIZADO',editar);
 assert.equal((await r.POST(requisicao(),{params:Promise.resolve({fechamentoId:'inválido'})})).status,400);
 assert.equal(r.chamadas.length,0);
 const resultado=await r.POST(requisicao(),context);
 assert.equal(resultado.status,200);
 assert.deepEqual(await resultado.json(),{ok:true,data:{estado:'CONFIRMADA'}});
 assert.deepEqual(r.chamadas,[[tx,r.tenant,{fechamentoId,auditoria:r.auditoria}]]);
});

test('POST relata divergência após commit da tentativa oficial',async()=>{
 const r=carregarRotas('REPRESENTANTE_AUTORIZADO',['MARKETING_CAMPANHAS_EDITAR'],'CONFLITO_AGENDA');
 const resultado=await r.POST(new Request(endpoint,{method:'POST'}),{params:Promise.resolve({fechamentoId})});
 assert.equal(resultado.status,409);
 const corpo=await resultado.json();
 assert.match(corpo.erro,/conflito de agenda/);
 assert.deepEqual(corpo.detalhes,{estado:'CONFLITO_AGENDA'});
 assert.deepEqual(r.fases,['transação','core','commit']);
});


test('serialização da consulta de Venda preserva histórico e omite evidência financeira sem acesso',async()=>{
 const {consultarEstadosVenda}=carregarModulo('lib/oportunidades/estado-venda.ts',{
   'lib/pagamentos/services/confirmacao-venda-leitura':{
     lerVinculosVenda:async()=>[{id:fechamentoId,status:'CONFIRMADO',contrato_id:fechamentoId,contrato_status:'ASSINADO',pagamentos:[responsavelId],reserva:'CONFIRMADA'}],
     lerResumoFinanceiroVenda:async()=>{throw new Error('consulta financeira indevida');},
     lerFatosDaVenda:async(_tx:unknown,_v:unknown,financeiro:boolean)=>{
       assert.equal(financeiro,false);
       return {status:'CONFIRMADO',bilateral:true};
     },
   },
 }) as {consultarEstadosVenda:(...args:unknown[])=>Promise<Map<string,unknown>>};
 const saida=await consultarEstadosVenda(tx,'empresa-da-sessao',[fechamentoId],{financeiro:false,gestao:false});
 assert.deepEqual(saida.get(fechamentoId),{
   estado:'CONFIRMADA',assinaturas:'BILATERAL',reserva:'CONFIRMADA',sinal:null,financeiro:null,
   acao:{tipo:'ABRIR_CONTRATO',href:'/admin/contratos?contratoId='+fechamentoId},
 });
});


test('GET do detalhe consulta o tenant sem tentar confirmar e exige capacidade de edição para o CTA',async()=>{
 const contexto={params:Promise.resolve({fechamentoId})};
 for(const [capacidades,status,acao] of [
   [[],403,undefined],
   [['MARKETING_VISUALIZAR'],200,null],
   [['MARKETING_VISUALIZAR','MARKETING_CAMPANHAS_EDITAR'],200,{tipo:'CONFERIR_VENDA'}],
 ] as const){
   const r=carregarRotas('REPRESENTANTE_AUTORIZADO',[...capacidades]);
   const resposta=await r.detalhe(new Request(endpoint+'/'+fechamentoId+'/conferir'),contexto);
   assert.equal(resposta.status,status);
   if(status===200){
     assert.deepEqual((await resposta.json()).data,{estado:'REVISAO_HUMANA',financeiro:'QUITADO',acao});
     assert.deepEqual(r.chamadas,[[tx,r.tenant,fechamentoId]]);
     assert.deepEqual(r.fases,['transação','detalhe','commit']);
   }else assert.deepEqual(r.chamadas,[]);
 }
});

test('POST de data passada aceita somente true literal e rejeita informações extras de auditoria',async()=>{
 const r=carregarRotas('REPRESENTANTE_AUTORIZADO',['MARKETING_CAMPANHAS_EDITAR']);
 const contexto={params:Promise.resolve({fechamentoId})};
 const enviar=(body:string)=>r.POST(new Request(endpoint+'/'+fechamentoId+'/conferir',{method:'POST',body}),contexto);
 for(const body of ['null','{','{"confirmarDataPassada":false}','{"confirmarDataPassada":"true"}',
   '{"confirmarDataPassada":null}','{"confirmarDataPassada":true,"auditoria":{"usuarioId":"outro"}}']){
   assert.equal((await enviar(body)).status,400,body);
 }
 assert.deepEqual(r.chamadas,[]);
 assert.equal((await enviar('{}')).status,200);
 assert.equal((await enviar('{"confirmarDataPassada":true}')).status,200);
 assert.deepEqual(r.chamadas,[
   [tx,r.tenant,{fechamentoId,auditoria:r.auditoria}],
   [tx,r.tenant,{fechamentoId,confirmarDataPassada:true,auditoria:r.auditoria}],
 ]);
});

test('POST apresenta deadlock 40P01 como conflito amigável e não refaz a transação',async()=>{
 const erro=Object.assign(new Error('deadlock detected'),{code:'40P01'});
 const r=carregarRotas('REPRESENTANTE_AUTORIZADO',['MARKETING_CAMPANHAS_EDITAR'],erro);
 const resposta=await r.POST(new Request(endpoint,{method:'POST'}),{params:Promise.resolve({fechamentoId})});
 assert.equal(resposta.status,409);
 assert.match((await resposta.json()).erro,/Atualize o cartão e tente novamente/);
 assert.deepEqual(r.fases,['transação','core']);
});


test('serviço de Oportunidades repassa a confirmação individual e a trilha de auditoria ao serviço de pagamento',async()=>{
 const tenant={empresaComprovada:'empresa-da-sessao',usuarioId:'ator-da-sessao',papelAtual:'REPRESENTANTE_AUTORIZADO'};
 const auditoria={...auditoriaRequest,origem:'CONFERENCIA_VENDA',usuarioId:tenant.usuarioId};
 const chamadas:unknown[][]=[];
 const {conferirVendaDaOportunidade}=carregarModulo('lib/oportunidades/conferencia-venda.ts',{
   'lib/contratos/services/contrato-tenant':{fechamentoPertenceAoTenant:async()=>true},
   'lib/oportunidades/escopo-venda':{vendaNoAmbiente:async()=>true},
   'lib/oportunidades/estado-venda':{},
   'lib/pagamentos/services/pagamento.service':{conferirVendaExistente:async(...args:unknown[])=>{
     chamadas.push(args);
     return 'CONFIRMADA';
   }},
 }) as {conferirVendaDaOportunidade:(...args:unknown[])=>Promise<unknown>};
 const input={fechamentoId,confirmarDataPassada:true,auditoria};
 assert.deepEqual(await conferirVendaDaOportunidade(tx,tenant,input),{estado:'CONFIRMADA'});
 assert.deepEqual(chamadas,[[tx,tenant,input]]);
});

test('conferência anterior recusada explica a exigência de quitação e devolve o estado do Core',async()=>{
 const r=carregarRotas('REPRESENTANTE_AUTORIZADO',['MARKETING_CAMPANHAS_EDITAR'],'REVISAO_HUMANA');
 const resposta=await r.POST(new Request(endpoint,{method:'POST',body:'{"confirmarDataPassada":true}'}),{params:Promise.resolve({fechamentoId})});
 assert.equal(resposta.status,409);
 const corpo=await resposta.json();
 assert.match(corpo.erro,/exige quitação integral/);
 assert.match(corpo.erro,/Confira o saldo no Financeiro/);
 assert.deepEqual(corpo.detalhes,{estado:'REVISAO_HUMANA'});
});
