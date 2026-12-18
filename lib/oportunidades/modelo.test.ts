import test from 'node:test';
import assert from 'node:assert/strict';
import {comandoSchema,etapaDoEstado,perdaSchema} from './modelo.ts';
import {carregarModulo} from '../acessos/teste-carregador.ts';
const id='00000000-0000-4000-8000-000000000001';
test('etapas seguem exclusivamente o estado real',()=>{
 for(const s of ['NOVO','EM_ATENDIMENTO'])assert.equal(etapaDoEstado(s,true),'Novo contato');
 for(const s of ['RASCUNHO','AGUARDANDO_APROVACAO','APROVADO'])assert.equal(etapaDoEstado(s),'Proposta');
 assert.equal(etapaDoEstado('AGUARDANDO_CONTRATO'),'Contrato');
 for(const s of ['CONTRATO_ASSINADO','AGUARDANDO_PAGAMENTO'])assert.equal(etapaDoEstado(s),'Sinal');
 for(const s of ['CONFIRMADO','CANCELADO','RECUSADO','EXPIRADO'])assert.equal(etapaDoEstado(s),null);
});
test('conclusão aceita retorno opcional e validado; perda exige motivo fixo',()=>{
 const base={acao:'concluir',alvo:{tipo:'CONTATO',id},esperada:id};
 assert.deepEqual(comandoSchema.parse(base),base);
 assert.equal(comandoSchema.safeParse({...base,esperada:null}).success,false);
 assert.equal(comandoSchema.safeParse({...base,proxima:null}).success,false);
 assert.equal(comandoSchema.safeParse({...base,perda:{motivo:'Preço'}}).success,false);
 assert.equal(comandoSchema.safeParse({...base,acao:'agendar'}).success,false);
 assert.equal(comandoSchema.safeParse({...base,proxima:{tipo:'Ligar',data:'2026-02-30',responsavelId:id}}).success,false);
 assert.equal(comandoSchema.safeParse({...base,proxima:{tipo:'Ligar',data:'2026-11-14',responsavelId:id}}).success,true);
 for(const entrada of [{},{motivo:'Porque sim'},{motivo:''}])assert.equal(perdaSchema.safeParse(entrada).success,false);
 assert.equal(perdaSchema.safeParse({motivo:'Preço'}).success,true);
});
test('resumo desligado não consulta nem envia; mensagem escapa texto do cliente',async()=>{
 const mod=carregarModulo('lib/oportunidades/resumo.ts',{'saas/provar-tenant':{},'oportunidades/consultas':{},'assinatura/recursos-plano':{},'marketing/capacidades':{}}) as {
 enviarResumosDiarios(d:unknown):Promise<unknown>;mensagemResumo(...a:unknown[]):{html:string;texto:string;assunto:string;idempotencia:string};};
 let chamadas=0;
 assert.deepEqual(await mod.enviarResumosDiarios({env:{},transacao:()=>{chamadas++;},enviar:()=>{chamadas++;}}),{desligado:true,enviados:0,falhas:0,ignorados:0});
 assert.equal(chamadas,0);
 const m=mod.mensagemResumo('sintetico@example.test',id,id,'2026-11-14',[{nome:'<img src=x>',proxima:{data:'2026-11-13',tipo:'Ligar'}}],'Buffet <Aurora>');
 assert(m.texto.includes('Atrasada'));assert(!m.html.includes('<img'));assert(m.html.includes('&lt;img'));
 assert(m.assunto.includes('Buffet <Aurora>'));assert(m.texto.startsWith('iA.Fest — Buffet <Aurora>'));assert(m.html.includes('Buffet &lt;Aurora&gt;'));
 assert.equal(m.idempotencia,`oportunidades/${id}/${id}/2026-11-14`);
});
test('resumo: responsável sem Marketing, empresa fora do plano ou responsável que saiu da empresa é ignorado, não falha',async()=>{
 const mod=carregarModulo('lib/oportunidades/resumo.ts',{'saas/provar-tenant':{},'oportunidades/consultas':{},'assinatura/recursos-plano':{},'marketing/capacidades':{}}) as {
 enviarResumosDiarios(d:unknown):Promise<{enviados:number;falhas:number;ignorados:number}>;semAcessoAoResumo(e:unknown):boolean;};
 const erro=(code?:string)=>Object.assign(new Error('sintético'),code?{code}:{});
 const recusas:Record<string,Error>={u1:erro('MARKETING_SEM_PERMISSAO'),u2:erro('RECURSO_FORA_DO_PLANO'),u5:erro('TENANT_NAO_COMPROVADO'),u3:erro('OUTRO_ERRO'),u4:erro()};
 let envios=0;
 const r=await mod.enviarResumosDiarios({env:{OPORTUNIDADES_RESUMO_EMAIL:'true'},enviar:async()=>{envios++;},
  transacao:async(fn:(tx:unknown)=>Promise<unknown>)=>fn({query:async()=>({rows:Object.keys(recusas).map(u=>({empresa_id:id,usuario_id:u}))})}),
  tenant:async(sessao:{usuario_id:string})=>{throw recusas[sessao.usuario_id];}});
 assert.deepEqual({enviados:r.enviados,falhas:r.falhas,ignorados:r.ignorados},{enviados:0,falhas:2,ignorados:3});
 assert.equal(envios,0);
 assert.equal(mod.semAcessoAoResumo(null),false);assert.equal(mod.semAcessoAoResumo('MARKETING_SEM_PERMISSAO'),false);
});
