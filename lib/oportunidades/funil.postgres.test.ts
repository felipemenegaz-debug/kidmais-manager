import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {conectarDescartavel,encerrarDescartavel} from '../comercial/postgres-descartavel.ts';
import {empresa,cliente,comercial,fechamento,contratoAssinado,vincular,SENHA_FALSA,carregarComBanco,pedido,type Resposta,executor} from '../marketing/harness-postgres.ts';
import type {Oportunidade,Comando} from './modelo.ts';
import type {RelatorioFunil} from './consultas.ts';
import type {MensagemEmail} from '../acessos/email.ts';
import {travarConfiguracaoAgenda} from '../agenda/trava-configuracao.ts';

type Rota={GET:(r:unknown)=>Promise<Resposta>;POST:(r:unknown)=>Promise<Resposta>};
// Regressões da revisão Astra R1: dados reais no PostgreSQL autorizado, sem transporte externo.
for (const caso of ['contato recorrente','conversão sem responsável','conversão com responsável A'] as const) {
 test(`Astra R1: ${caso}`,{timeout:180000},async(t)=>{
  if(process.env.KIDMAIS_POSTGRES_DESCARTAVEL!=='kidmais_pacotes_v1_descartavel'){t.skip('postgres-descartavel: opt-in ausente');return;}
  const c=await conectarDescartavel();
  try {
   await c.query('BEGIN');
   const e=await empresa(c,'Empresa R1 sintética'),tx=executor(c);
   const pessoa=async(nome:string,papel:'REPRESENTANTE_AUTORIZADO'|'ADMINISTRATIVO'='REPRESENTANTE_AUTORIZADO')=>{
    const u=(await c.query<{id:string}>("INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo) VALUES($1,$2,$3,$4,true) RETURNING id::text",[randomUUID()+'@funil.test',nome,SENHA_FALSA,papel])).rows[0].id;
    return vincular(c,e,u,papel);
   };
   const a=await pessoa('A'),b=await pessoa('B'),leitor=await pessoa('Leitor','ADMINISTRATIVO');
   await c.query("INSERT INTO marketing_membership_capacidades(empresa_id,membership_id,capacidade,concedido_por,motivo) VALUES($1,$2,'MARKETING_VISUALIZAR',$3,'Teste leitor')",[e,leitor.membership,a.usuario]);
   let sessao=a.sessao;
   const cache=new Map(),carregar=<T,>(p:string)=>carregarComBanco(p,c,()=>sessao,{},cache) as T;
   const rota=carregar<Rota>('app/api/admin/oportunidades/route.ts');
   type Dados={id:string;hoje:string;podeEditar:boolean;itens:Oportunidade[];contadores:{fechadas:number;perdidas:number}};
   const chamar=async(body?:unknown,responsavel?:string)=>{
    const r=await (body?rota.POST:rota.GET)(pedido('http://127.0.0.1:3000/api/admin/oportunidades'+(responsavel?'?responsavelId='+responsavel:''),body));
    return {status:r.status,j:await r.json()};
   };
   const ok=async(body?:unknown,responsavel?:string)=>{const r=await chamar(body,responsavel);assert.equal(r.status,200,JSON.stringify(r.j));return r.j.data as Dados;};
   const cli=await cliente(c,e,'Cliente recorrente sintético','11988880999'),base=await comercial(c,e);
   await travarConfiguracaoAgenda(tx,e,{modo:'COMPARTILHADA',linha:'KEY_SHARE'});
   const antigo=caso==='contato recorrente'?await fechamento(c,e,base,cli,{data:'2025-01-01',status:'CONFIRMADO',atualizadoHaDias:600}):null;
   if(antigo) await c.query("UPDATE fechamentos SET confirmada_em='2025-01-01' WHERE id=$1",[antigo]);
   const novo=async()=> (await ok({acao:'registrar',nome:'Contato recorrente sintético',telefone:'11988880999',canal:'TELEFONE',chave:randomUUID()})).id;
   const k=await novo(),hoje=(await ok()).hoje;
   if(caso==='contato recorrente') assert((await ok()).itens.some(i=>i.id===k),'histórico confirmado não oculta o contato sem vínculo');
   const acao=(await ok({acao:'agendar',alvo:{tipo:'CONTATO',id:k},esperada:null,proxima:{tipo:'Ligar',data:hoje,responsavelId:b.usuario}})).id;
   if(caso==='contato recorrente') {
    await ok({acao:'perder',alvo:{tipo:'CONTATO',id:k},esperada:acao,perda:{motivo:'Preço'}});
    assert.equal((await ok(undefined,b.usuario)).contadores.perdidas,1);
    assert.equal((await c.query('SELECT status FROM fechamentos WHERE id=$1',[antigo])).rows[0].status,'CONFIRMADO');
    // O caminho antigo de descarte também permite o retorno sem vínculo.
    const outro=await novo();
    const contatos=carregar<{executarAcaoContato(tx:unknown,e:string,u:string,v:unknown):Promise<unknown>}>('lib/marketing/contatos.ts');
    await assert.rejects(contatos.executarAcaoContato(tx,e,a.usuario,{acao:'status',id:outro,status:'DESCARTADO',perda:{motivo:'Outro',observacao:'   '}}));
    await contatos.executarAcaoContato(tx,e,a.usuario,{acao:'status',id:outro,status:'DESCARTADO',perda:{motivo:'Outro',observacao:'Motivo sintético do teste'}});
    const retorno=await novo(),proxima=(await ok({acao:'agendar',alvo:{tipo:'CONTATO',id:retorno},esperada:null,proxima:{tipo:'WhatsApp',data:hoje,responsavelId:b.usuario}})).id;
    const novaNegociacao=await fechamento(c,e,base,cli,{data:'2027-09-02'});
    const conversao=carregar<{herdarAcoesDoContato(tx:unknown,f:string):Promise<void>}>('lib/oportunidades/conversao.ts');
    await conversao.herdarAcoesDoContato(tx,novaNegociacao);
    assert.equal((await c.query('SELECT fechamento_id FROM marketing_contatos WHERE id=$1',[retorno])).rows[0].fechamento_id,novaNegociacao,'retorno convertido fica vinculado à negociação nova');
    assert.equal((await ok()).itens.find(i=>i.id===novaNegociacao)?.proxima?.id,proxima);
    assert(!(await ok()).itens.some(i=>i.id===retorno));
    assert.equal((await c.query('SELECT status FROM fechamentos WHERE id=$1',[antigo])).rows[0].status,'CONFIRMADO');
   } else {
    const outroContato=await novo(),outraAcao=(await ok({acao:'agendar',alvo:{tipo:'CONTATO',id:outroContato},esperada:null,proxima:{tipo:'WhatsApp',data:'2099-01-01',responsavelId:b.usuario}})).id;
    const f=await fechamento(c,e,base,cli,{data:'2027-09-01'});
    if(caso==='conversão com responsável A') await c.query('UPDATE fechamentos SET usuario_responsavel_id=$2 WHERE id=$1',[f,a.usuario]);
    const contatos=carregar<{executarAcaoContato(tx:unknown,e:string,u:string,v:unknown):Promise<unknown>}>('lib/marketing/contatos.ts');
    await contatos.executarAcaoContato(tx,e,a.usuario,{acao:'vincular-negociacao',id:k,fechamentoId:f});
    const dono=caso==='conversão sem responsável'?b.usuario:a.usuario;
    assert.equal((await c.query('SELECT usuario_responsavel_id FROM fechamentos WHERE id=$1',[f])).rows[0].usuario_responsavel_id,dono,'negociação define responsável após conversão');
    assert.equal((await c.query('SELECT responsavel_id FROM oportunidades_acoes WHERE id=$1',[acao])).rows[0].responsavel_id,dono,'ação transferida acompanha a negociação');
    const dados=await ok(undefined,dono),item=dados.itens.find(i=>i.id===f)!;
    assert(item);assert.equal(item.responsavelId,dono);assert.equal(item.proxima?.responsavelId,dono);assert.equal(item.proxima?.data,hoje,'Para hoje usa o mesmo cartão');
    assert(!dados.itens.some(i=>i.id===k),'vínculo explícito retira o contato');
    assert.equal((await ok()).itens.find(i=>i.id===outroContato)?.proxima?.id,outraAcao,'conversão não encerra outro contato sem vínculo do mesmo cliente');
    const outroDono=dono===b.usuario?a.usuario:b.usuario;
    assert(!(await ok(undefined,outroDono)).itens.some(i=>i.id===f));
    const evento=(await c.query("SELECT metadata FROM eventos_historico_cliente WHERE cliente_id=$1 AND tipo_evento='OPORTUNIDADE_ACAO_CONVERTIDA'",[cli])).rows[0].metadata;
    assert.equal(evento.responsavelAcaoAnterior,b.usuario);assert.equal(evento.responsavelNegociacaoAnterior,caso==='conversão sem responsável'?null:a.usuario);assert.equal(evento.responsavelId,dono);
    // Critérios antigos (decisão de Felipe, 09/12/2026): com a ação aberta de OUTRO responsável, a lista, o filtro e o
    // destinatário do resumo seguem o responsável da AÇÃO (o mesmo da fila comercial e do MCP), não o do cartão.
    await c.query('UPDATE oportunidades_acoes SET responsavel_id=$2 WHERE id=$1',[acao,outroDono]);
    const divergente=(await ok(undefined,outroDono)).itens.find(i=>i.id===f);
    assert.equal(divergente?.responsavelId,outroDono,'responsável exibido é o da ação aberta');assert.equal(divergente?.proxima?.responsavelId,outroDono);
    assert(!(await ok(undefined,dono)).itens.some(i=>i.id===f),'o filtro pelo dono do cartão não traz a ação de outro responsável');
    const resumo=carregar<{enviarResumosDiarios(d:unknown):Promise<{enviados:number;falhas:number}>}>('lib/oportunidades/resumo.ts'),enviados:MensagemEmail[]=[];
    const resultado=await resumo.enviarResumosDiarios({transacao:async<T,>(fn:(x:unknown)=>Promise<T>)=>fn(tx),env:{OPORTUNIDADES_RESUMO_EMAIL:'true'},enviar:async(m:MensagemEmail)=>{enviados.push(m);return {provedor:'arquivo',idExterno:null};}});
    assert.equal(resultado.falhas,0);assert.equal(enviados.length,1);assert(enviados[0].idempotencia?.includes(outroDono),'resumo vai para o responsável da ação');
    assert(enviados[0].assunto.includes('Empresa R1 sintética'));assert(enviados[0].texto.startsWith('iA.Fest — Empresa R1 sintética'));
    await c.query("UPDATE fechamentos SET status='CONFIRMADO' WHERE id=$1",[f]);
    assert.equal((await ok(undefined,dono)).contadores.fechadas,1);assert.equal((await ok(undefined,outroDono)).contadores.fechadas,0);
    await c.query("UPDATE fechamentos SET status='RASCUNHO' WHERE id=$1",[f]);
    await ok({acao:'perder',alvo:{tipo:'FECHAMENTO',id:f},esperada:acao,perda:{motivo:'Outro',observacao:'Motivo sintético do teste'}});
    assert.equal((await ok(undefined,dono)).contadores.perdidas,1);assert.equal((await ok(undefined,outroDono)).contadores.perdidas,0);
   }
   sessao=leitor.sessao;assert.equal((await ok()).podeEditar,false);assert.equal((await chamar({acao:'perder',alvo:{tipo:'CONTATO',id:k},esperada:null,perda:{motivo:'Outro',observacao:'Motivo sintético do teste'}})).status,403);
   await c.query('ROLLBACK');
  } finally {await encerrarDescartavel(c);}
 });
}
test('funil real: ciclo, isolamento A/B, perdas, histórico, relatórios e assinatura', {timeout:180000},async(t)=>{
 if(process.env.KIDMAIS_POSTGRES_DESCARTAVEL!=='kidmais_pacotes_v1_descartavel'){t.skip('postgres-descartavel: opt-in ausente');return;}
 const c=await conectarDescartavel();
 try{
  await c.query('BEGIN');
  const a=await empresa(c,'Funil A sintética'),b=await empresa(c,'Funil B sintética');
  const pessoa=async(e:string,papel:'REPRESENTANTE_AUTORIZADO'|'ADMINISTRATIVO'='REPRESENTANTE_AUTORIZADO')=>{
   const u=(await c.query<{id:string}>("INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo) VALUES($1,'Responsável sintético',$2,'REPRESENTANTE_AUTORIZADO',true) RETURNING id::text",[randomUUID()+'@funil.test',SENHA_FALSA])).rows[0].id;
   return vincular(c,e,u,papel);
  };
  const pa=await pessoa(a),pb=await pessoa(b);let sessao=pa.sessao;
  const cache=new Map(),carregar=<T,>(p:string)=>carregarComBanco(p,c,()=>sessao,{},cache) as T;
  const rota=carregar<Rota>('app/api/admin/oportunidades/route.ts');
  const consultas=carregar<{relatorioFunil(tx:unknown,e:string,de:string,ate:string,u:null):Promise<RelatorioFunil>}>('lib/oportunidades/consultas.ts');
  async function chamar(body?:unknown){const r=await (body?rota.POST:rota.GET)(pedido('http://127.0.0.1:3000/api/admin/oportunidades',body));return {status:r.status,j:await r.json()};}
  async function ok(body?:unknown){const r=await chamar(body);assert.equal(r.status,200,JSON.stringify(r.j));return r.j.data as {id:string;itens:Oportunidade[];hoje:string;contadores:{perdidas:number;fechadas:number}};}
  const semAcesso=await pessoa(a,'ADMINISTRATIVO');sessao=semAcesso.sessao;assert.equal((await chamar()).status,403,'papel global não contorna permissão na empresa');sessao=pa.sessao;
  const novo=async(nome:string)=>(await ok({acao:'registrar',nome,telefone:'11988880001',canal:'TELEFONE',chave:randomUUID()})).id;
  const ca=await novo('Contato A sintético');sessao=pb.sessao;const cb=await novo('Contato B sintético');
  const dadosB=await ok();assert.equal(dadosB.itens.length,1);assert.equal(dadosB.itens[0].id,cb);assert(!JSON.stringify(dadosB).includes(ca));
  const hoje=dadosB.hoje;
  const agendar=(id:string,u:string,esperada:string|null=null):Comando=>({acao:'agendar',alvo:{tipo:'CONTATO',id},esperada,proxima:{tipo:'Ligar',data:hoje,responsavelId:u}});
  const ab=(await ok(agendar(cb,pb.usuario))).id;
  sessao=pa.sessao;
  assert.equal((await chamar(agendar(cb,pa.usuario))).status,404,'A não edita oportunidade B');
  assert.equal((await chamar(agendar(ca,pb.usuario))).status,404,'responsável B recusado');
  const aa=(await ok(agendar(ca,pa.usuario))).id;
  assert.equal((await chamar(agendar(ca,pa.usuario))).status,409,'concorrência otimista');
  await c.query('SAVEPOINT concluir_sem_retorno');
  const concluir={acao:'concluir',alvo:{tipo:'CONTATO',id:ca},esperada:aa};
  assert.equal((await ok(concluir)).id,aa);
  assert.equal((await ok(concluir)).id,aa,'retry sem criar retorno');
  assert.equal((await ok()).itens.find(i=>i.id===ca)?.proxima,null);
  assert.equal((await c.query("SELECT count(*)::int AS n FROM eventos_historico_cliente WHERE entidade_id=$1 AND tipo_evento='OPORTUNIDADE_ACAO_FEITA'",[ca])).rows[0].n,1);
  await c.query('ROLLBACK TO SAVEPOINT concluir_sem_retorno');
  await c.query('RELEASE SAVEPOINT concluir_sem_retorno');

  await c.query('SAVEPOINT concluir_apos_remarcar');
  const remarcada=(await ok(agendar(ca,pa.usuario,aa))).id;
  assert.equal((await chamar(concluir)).status,409,'a tarefa anterior foi substituída');
  assert.equal((await ok()).itens.find(i=>i.id===ca)?.proxima?.id,remarcada);
  await c.query('ROLLBACK TO SAVEPOINT concluir_apos_remarcar');
  await c.query('RELEASE SAVEPOINT concluir_apos_remarcar');
  const concluirEAgendar={...concluir,proxima:{tipo:'WhatsApp',data:hoje,responsavelId:pa.usuario}};
  const seguinte=(await ok(concluirEAgendar)).id;
  assert.equal((await ok(concluirEAgendar)).id,seguinte,'o mesmo retorno é devolvido no retry');
  assert.equal((await chamar({...concluirEAgendar,proxima:{...concluirEAgendar.proxima,tipo:'Visita'}})).status,409);
  await c.query('SAVEPOINT concluir_replay_sem_cliente');
  await c.query("UPDATE marketing_contatos SET cliente_id=NULL,vinculo_cliente='SEM_CLIENTE' WHERE id=$1",[ca]);
  assert.equal((await ok(concluirEAgendar)).id,seguinte);
  assert.equal((await c.query('SELECT cliente_id FROM marketing_contatos WHERE id=$1',[ca])).rows[0].cliente_id,null,'replay não vincula cliente');
  await c.query('ROLLBACK TO SAVEPOINT concluir_replay_sem_cliente');
  await c.query('RELEASE SAVEPOINT concluir_replay_sem_cliente');
  const concluidas=(await c.query("SELECT count(*)::int AS n FROM oportunidades_acoes WHERE empresa_id=$1 AND resultado='FEITA'",[a])).rows[0].n;assert.equal(concluidas,1);
  assert.equal((await chamar({acao:'perder',alvo:{tipo:'CONTATO',id:ca},esperada:seguinte,perda:{motivo:''}})).status,400);
  assert.equal((await chamar({acao:'perder',alvo:{tipo:'CONTATO',id:ca},esperada:seguinte,perda:{motivo:'Outro',observacao:'   '}})).status,400);
  await ok({acao:'perder',alvo:{tipo:'CONTATO',id:ca},esperada:seguinte,perda:{motivo:'Preço',observacao:'Dado sintético'}});
  assert.equal((await ok()).contadores.perdidas,1);
  const perdasA=await consultas.relatorioFunil(executor(c),a,hoje,hoje,null);assert.equal(perdasA.perdas[0].motivo,'Preço');assert.equal(perdasA.perdas[0].quantidade,1);
  const perdasB=await consultas.relatorioFunil(executor(c),b,hoje,hoje,null);assert.equal(perdasB.perdas.length,0,'motivo não vaza para B');
  const resumo=carregar<{enviarResumosDiarios(d:unknown):Promise<{enviados:number;falhas:number}>}>('lib/oportunidades/resumo.ts');
  const enviados:MensagemEmail[]=[];
  const deps={transacao:async<T,>(fn:(tx:unknown)=>Promise<T>)=>fn(executor(c)),env:{OPORTUNIDADES_RESUMO_EMAIL:'true'},enviar:async(m:MensagemEmail)=>{enviados.push(m);return {provedor:'arquivo',idExterno:null};}};
  assert.equal((await resumo.enviarResumosDiarios(deps)).enviados,1);assert.equal(enviados.length,1);
  assert(enviados[0].texto.includes('Contato B sintético'));assert(!enviados[0].texto.includes('Contato A sintético'));
  assert.equal((await resumo.enviarResumosDiarios(deps)).enviados,0,'resumo é diário e idempotente');
  // P3 (10/12): responsável sem MARKETING_VISUALIZAR na empresa, pelo caminho real da prova de acesso, é ignorado, não falha.
  await c.query('SAVEPOINT sem_marketing');
  const cSem=await novo('Contato sem Marketing sintético');
  await c.query("INSERT INTO oportunidades_acoes(empresa_id,contato_id,responsavel_id,tipo,data,criada_por) VALUES($1,$2,$3,'Ligar',$5::date,$4)",[a,cSem,semAcesso.usuario,pa.usuario,hoje]);
  const r=await resumo.enviarResumosDiarios(deps) as {enviados:number;falhas:number;ignorados:number};
  assert.deepEqual([r.enviados,r.falhas,r.ignorados],[0,0,1],'sem Marketing: ignorado');assert.equal(enviados.length,1);
  // Responsável que saiu da empresa (usuário desativado): a prova do tenant recusa (TENANT_NAO_COMPROVADO); também é ignorado.
  const saiu=await pessoa(a),cSaiu=await novo('Contato de quem saiu sintético');
  await c.query("INSERT INTO oportunidades_acoes(empresa_id,contato_id,responsavel_id,tipo,data,criada_por) VALUES($1,$2,$3,'Ligar',$5::date,$4)",[a,cSaiu,saiu.usuario,pa.usuario,hoje]);
  await c.query('UPDATE usuarios_administrativos SET ativo=false WHERE id=$1',[saiu.usuario]);
  const r2=await resumo.enviarResumosDiarios(deps) as {enviados:number;falhas:number;ignorados:number};
  assert.deepEqual([r2.enviados,r2.falhas,r2.ignorados],[0,0,2],'quem saiu da empresa: ignorado');assert.equal(enviados.length,1);
  await c.query('ROLLBACK TO SAVEPOINT sem_marketing');
  sessao=pb.sessao;const bDepois=await ok();assert.equal(bDepois.itens[0].proxima?.id,ab,'ação B preservada');assert.equal(bDepois.contadores.perdidas,0);
  assert.equal((await chamar({acao:'perder',alvo:{tipo:'CONTATO',id:ca},esperada:null,perda:{motivo:'Outro',observacao:'Motivo sintético do teste'}})).status,404);
  await c.query('SAVEPOINT fk');
  await assert.rejects(c.query("INSERT INTO oportunidades_acoes(empresa_id,contato_id,responsavel_id,tipo,data,criada_por) VALUES($1,$2,$3,'Ligar',current_date,$3)",[b,ca,pb.usuario]),/fora da empresa/);await c.query('ROLLBACK TO SAVEPOINT fk');
  sessao=pa.sessao;
  const cli=await cliente(c,a,'Negociação sintética','11988880004'),base=await comercial(c,a);
  await travarConfiguracaoAgenda(executor(c),a,{modo:'COMPARTILHADA',linha:'KEY_SHARE'});
  const f=await fechamento(c,a,base,cli,{data:'2027-06-01',atualizadoHaDias:15});
  let item=(await ok()).itens.find(i=>i.id===f)!;assert(item.sugerirPerda);assert.equal(item.etapa,'Proposta');
  await c.query("UPDATE fechamentos SET status='AGUARDANDO_CONTRATO' WHERE id=$1",[f]);
  await c.query("UPDATE fechamentos SET status='CONTRATO_ASSINADO' WHERE id=$1",[f]);
  await c.query("UPDATE fechamentos SET status='CONFIRMADO' WHERE id=$1",[f]);
  assert.equal((await ok()).contadores.fechadas,1);
  const rel=await consultas.relatorioFunil(executor(c),a,hoje,hoje,null);for(const l of rel.conversoes.slice(1)){assert.equal(l.base,1);assert.equal(l.convertidas,1);}
  const assinado=await fechamento(c,a,base,cli,{data:'2027-06-02',status:'AGUARDANDO_CONTRATO'});await contratoAssinado(c,assinado,4500,null);
  assert.equal((await chamar({acao:'perder',alvo:{tipo:'FECHAMENTO',id:assinado},esperada:null,perda:{motivo:'Outro',observacao:'Motivo sintético do teste'}})).status,409,'assinatura real bloqueia mesmo com fechamento em estado antigo');
  const n=(await c.query("SELECT count(*)::int AS n FROM eventos_historico_cliente WHERE cliente_id=(SELECT cliente_id FROM marketing_contatos WHERE id=$1) AND tipo_evento LIKE 'OPORTUNIDADE_%'",[ca])).rows[0].n;assert.equal(n,4,'2 mudanças + conclusão + perda');
  item=(await ok()).itens.find(i=>i.id===assinado)!;assert(item);
  const contatoTransferir=await novo('Contato que virou proposta');
  const acaoTransferir=(await ok(agendar(contatoTransferir,pa.usuario))).id;
  const clienteTransferir=(await c.query<{cliente_id:string}>('SELECT cliente_id FROM marketing_contatos WHERE id=$1',[contatoTransferir])).rows[0].cliente_id;
  await travarConfiguracaoAgenda(executor(c),a,{modo:'COMPARTILHADA',linha:'KEY_SHARE'});
  const novaNegociacao=await fechamento(c,a,base,clienteTransferir,{data:'2027-07-01'});
  const conversao=carregar<{herdarAcoesDoContato(tx:unknown,f:string):Promise<void>}>('lib/oportunidades/conversao.ts');
  await conversao.herdarAcoesDoContato(executor(c),novaNegociacao);
  const novoItem=(await ok()).itens.find(i=>i.id===novaNegociacao)!;assert.equal(novoItem.proxima?.id,acaoTransferir,'próximo passo acompanha a negociação');
  assert(!(await ok()).itens.some(i=>i.id===contatoTransferir),'contato convertido não duplica cartão');
  await c.query('SAVEPOINT unica');
  await assert.rejects(c.query("INSERT INTO oportunidades_acoes(empresa_id,fechamento_id,responsavel_id,tipo,data,criada_por) VALUES($1,$2,$3,'Ligar',current_date,$3)",[a,novaNegociacao,pa.usuario]),/duplicate key/);await c.query('ROLLBACK TO SAVEPOINT unica');
  await c.query(`INSERT INTO festa_membership_capacidades(empresa_id,membership_id,capacidade,concedido_por,motivo)
   SELECT $1,$2,'FESTA_CORRIGIR',$3,'Fixture de cancelamento' WHERE NOT EXISTS(SELECT 1 FROM festa_membership_capacidades WHERE empresa_id=$1 AND membership_id=$2 AND capacidade='FESTA_CORRIGIR' AND revogado_em IS NULL)`,[a,pa.membership,pa.usuario]);
  await travarConfiguracaoAgenda(executor(c),a,{modo:'COMPARTILHADA',linha:'KEY_SHARE'});
  const antesAssinatura=await fechamento(c,a,base,cli,{data:'2027-08-01',status:'AGUARDANDO_CONTRATO'});
  const contratoAberto=(await c.query<{id:string}>("INSERT INTO contratos(fechamento_id,status) VALUES($1,'AGUARDANDO_ASSINATURA') RETURNING id::text",[antesAssinatura])).rows[0].id;
  await ok({acao:'perder',alvo:{tipo:'FECHAMENTO',id:antesAssinatura},esperada:null,perda:{motivo:'Data ocupada'}});
  assert.equal((await c.query('SELECT status FROM contratos WHERE id=$1',[contratoAberto])).rows[0].status,'CANCELADO');
  assert.equal((await c.query('SELECT perda_motivo FROM fechamentos WHERE id=$1',[antesAssinatura])).rows[0].perda_motivo,'Data ocupada');
  await c.query('ROLLBACK');
 }finally{await encerrarDescartavel(c);}
});
// Critérios antigos (Astra r10; escolha de Felipe em 09/12/2026): o Funil usa os critérios da fila comercial e do painel
// de Marketing. (1) "Sugerir perda" conta as ações concluídas no contato vinculado à negociação; (2) o filtro de unidade
// do relatório do Funil (perdas, base do contato, marcos) e da lista de contatos usa a unidade EFETIVA da oportunidade:
// a da negociação; sem ela (NULL = toda a empresa), a do contato vinculado.
test('critérios antigos: sugerir perda pelo contato vinculado e unidade efetiva no relatório e na lista',{timeout:180000},async(t)=>{
 if(process.env.KIDMAIS_POSTGRES_DESCARTAVEL!=='kidmais_pacotes_v1_descartavel'){t.skip('postgres-descartavel: opt-in ausente');return;}
 const c=await conectarDescartavel();
 try{
  await c.query('BEGIN');
  const e=await empresa(c,'Funil critérios sintética'),tx=executor(c);
  const u=(await c.query<{id:string}>("INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo) VALUES($1,'Responsável critérios',$2,'REPRESENTANTE_AUTORIZADO',true) RETURNING id::text",[randomUUID()+'@funil.test',SENHA_FALSA])).rows[0].id;
  const p=await vincular(c,e,u,'REPRESENTANTE_AUTORIZADO');
  const cache=new Map(),carregar=<T,>(arq:string)=>carregarComBanco(arq,c,()=>p.sessao,{},cache) as T;
  const rota=carregar<Rota>('app/api/admin/oportunidades/route.ts');
  const consultas=carregar<{relatorioFunil(tx:unknown,e:string,de:string,ate:string,u:string|null,ambiente?:string|null):Promise<RelatorioFunil>}>('lib/oportunidades/consultas.ts');
  const contatos=carregar<{executarAcaoContato(tx:unknown,e:string,u:string,v:unknown):Promise<unknown>;listarContatos(tx:unknown,e:string,f:{unidadeId?:string|null}):Promise<Array<{id:string}>>}>('lib/marketing/contatos.ts');
  const ok=async(body?:unknown)=>{const r=await (body?rota.POST:rota.GET)(pedido('http://127.0.0.1:3000/api/admin/oportunidades',body)),j=await r.json();assert.equal(r.status,200,JSON.stringify(j));return j.data as {id:string;hoje:string;itens:Oportunidade[]};};
  const hoje=(await ok()).hoje,base=await comercial(c,e);
  const unidade=async(codigo:string)=>(await c.query<{id:string}>("INSERT INTO estabelecimentos(empresa_id,codigo,nome,status) VALUES($1::uuid,$2,$3,'SUSPENSO') RETURNING id::text",[e,codigo+'-'+randomUUID().slice(0,6),'Unidade '+codigo])).rows[0].id;
  const U1=await unidade('c1'),U2=await unidade('c2');
  let dia=0;
  // Contato registrado e negociação do mesmo cliente, vinculados pelo caminho real do Marketing.
  const oportunidade=async(nome:string,telefone:string,unidadeContato:string|null,unidadeNegociacao:string|null,diasParada=0,antesDoVinculo?:(k:string)=>Promise<void>,canal='TELEFONE')=>{
   const k=(await ok({acao:'registrar',nome,telefone,canal,chave:randomUUID()})).id;
   const cli=(await c.query<{cliente_id:string}>('SELECT cliente_id::text FROM marketing_contatos WHERE id=$1',[k])).rows[0].cliente_id;
   await c.query('UPDATE marketing_contatos SET estabelecimento_id=$2::uuid WHERE id=$1',[k,unidadeContato]);
   if(antesDoVinculo) await antesDoVinculo(k);
   await travarConfiguracaoAgenda(tx,e,{modo:'COMPARTILHADA',linha:'KEY_SHARE'});
   const f=await fechamento(c,e,base,cli,{data:'2027-11-1'+(dia++),atualizadoHaDias:diasParada});
   // Unidade fictícia (sem habilitação de agenda): a 062 recusaria; como na conversão por campanha, só este UPDATE sem gatilhos.
   await c.query('SET session_replication_role = replica');
   try{await c.query('UPDATE fechamentos SET estabelecimento_id=$2::uuid WHERE id=$1',[f,unidadeNegociacao]);}finally{await c.query('SET session_replication_role = origin');}
   await contatos.executarAcaoContato(tx,e,u,{acao:'vincular-negociacao',id:k,fechamentoId:f});
   assert.equal((await c.query('SELECT fechamento_id::text AS f FROM marketing_contatos WHERE id=$1',[k])).rows[0].f,f);
   return {k,f};
  };

  // (1) Sugerir perda: negociação parada há 15 dias, mas com uma ação FEITA hoje no contato vinculado (antes da
  // conversão; a concluída fica com o contato_id, como na fila comercial). Antes contava só a negociação.
  const parada=await oportunidade('Contato parado sintético','11988880201',null,null,15);
  const ativa=await oportunidade('Contato ativo sintético','11988880202',null,null,15,async(k)=>{
   const primeira=(await ok({acao:'agendar',alvo:{tipo:'CONTATO',id:k},esperada:null,proxima:{tipo:'Ligar',data:hoje,responsavelId:u}})).id;
   await ok({acao:'concluir',alvo:{tipo:'CONTATO',id:k},esperada:primeira,proxima:{tipo:'WhatsApp',data:hoje,responsavelId:u}});
  });
  assert.equal((await c.query("SELECT count(*)::int AS n FROM oportunidades_acoes WHERE contato_id=$1 AND resultado='FEITA'",[ativa.k])).rows[0].n,1,'a concluída fica no contato');
  const itens=(await ok()).itens;
  assert.equal(itens.find(i=>i.id===parada.f)?.sugerirPerda,true,'sem ação concluída, parada há 15 dias sugere perda');
  assert.equal(itens.find(i=>i.id===ativa.f)?.sugerirPerda,false,'a ação feita no contato vinculado conta como movimento da negociação');
  assert.equal(itens.find(i=>i.id===ativa.f)?.proxima?.tipo,'WhatsApp','a ação aberta passou para a negociação');

  // (2) Unidade efetiva. A: negociação sem unidade, contato em U1 ⇒ U1. B: negociação em U2, contato em U1 ⇒ U2.
  // A nasce no WhatsApp para poder virar cartão do Wall-e no item (3) (a 132 exige o canal; a 085 o torna imutável).
  const A=await oportunidade('Contato A sintético','11988880203',U1,null,0,undefined,'WHATSAPP'),B=await oportunidade('Contato B sintético','11988880204',U1,U2);
  await ok({acao:'perder',alvo:{tipo:'FECHAMENTO',id:A.f},esperada:null,perda:{motivo:'Preço'}});
  await ok({acao:'perder',alvo:{tipo:'FECHAMENTO',id:B.f},esperada:null,perda:{motivo:'Data ocupada'}});
  for(const [f,etapa] of [[A.f,'Proposta'],[A.f,'Contrato'],[B.f,'Proposta']] as const)
   await c.query('INSERT INTO oportunidades_marcos(empresa_id,fechamento_id,etapa) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[e,f,etapa]);
  const motivos=(r:RelatorioFunil)=>r.perdas.reduce<Record<string,number>>((m,l)=>({...m,[l.motivo]:(m[l.motivo]??0)+l.quantidade}),{});
  const r1=await consultas.relatorioFunil(tx,e,hoje,hoje,U1),r2=await consultas.relatorioFunil(tx,e,hoje,hoje,U2),todas=await consultas.relatorioFunil(tx,e,hoje,hoje,null);
  assert.deepEqual(motivos(r1),{'Preço':1},'U1: a perda da negociação sem unidade conta pela unidade do contato');
  assert.deepEqual(motivos(r2),{'Data ocupada':1},'U2: a unidade da negociação prevalece sobre a do contato');
  assert.deepEqual(motivos(todas),{'Preço':1,'Data ocupada':1},'"Todas" não muda');
  assert.equal(r1.conversoes[0].base,1,'U1: só o contato A (o B segue a negociação em U2)');assert.equal(r2.conversoes[0].base,1,'U2: o contato B');
  assert.equal(todas.conversoes[0].base,4,'"Todas": os quatro contatos de hoje');
  const pc=(r:RelatorioFunil)=>r.conversoes.find(l=>l.de==='Proposta')!;
  assert.deepEqual([pc(r1).base,pc(r1).convertidas],[1,1],'U1: marcos da negociação A');assert.deepEqual([pc(r2).base,pc(r2).convertidas],[1,0],'U2: marcos da negociação B');
  const ids=async(unidadeId:string|null)=>(await contatos.listarContatos(tx,e,{unidadeId})).map(k=>k.id).sort();
  assert.deepEqual(await ids(U1),[A.k],'lista de contatos em U1: pela unidade efetiva');
  assert.deepEqual(await ids(U2),[B.k],'lista de contatos em U2: o contato B pela negociação');
  assert.deepEqual(await ids(null),[parada.k,ativa.k,A.k,B.k].sort(),'"Todas" não muda');

  // (3) Corte de ambiente do contato vinculado (P3 da revisão de 09/12): o contato A vira cartão do Wall-e de production.
  // Neste deploy (staging) ele não fornece unidade: a perda e os marcos da negociação A (sem unidade própria) saem de U1.
  // No modelo 122 (sem a 132) a suíte roda sem este item, para o ramo sem a tabela do Wall-e seguir coberto.
  if((await c.query("SELECT to_regclass('public.whatsapp_atendimento_oportunidades') IS NOT NULL AS tem")).rows[0].tem){
  await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id) VALUES($1::uuid,'production',$2::uuid)",[e,A.k]);
  const naStaging=await consultas.relatorioFunil(tx,e,hoje,hoje,U1,'staging'),naProduction=await consultas.relatorioFunil(tx,e,hoje,hoje,U1,'production');
  assert.deepEqual(motivos(naStaging),{},'staging: o cartão de production não leva a perda da negociação A para U1');
  assert.deepEqual([pc(naStaging).base,pc(naStaging).convertidas],[0,0],'staging: os marcos da negociação A saem de U1');
  assert.equal(naStaging.conversoes[0].base,0,'staging: o próprio cartão de production não conta como contato');
  assert.deepEqual(motivos(naProduction),{'Preço':1},'production: o mesmo contato segue levando a perda para U1');
  assert.deepEqual([pc(naProduction).base,pc(naProduction).convertidas],[1,1],'production: marcos da negociação A em U1');
  assert.equal(naProduction.conversoes[0].base,1,'production: o cartão conta como contato de U1');
  assert.deepEqual(motivos(await consultas.relatorioFunil(tx,e,hoje,hoje,null,'staging')),{'Preço':1,'Data ocupada':1},'"Todas": a perda da negociação continua contada');
  }

  // (4) Perda do PRÓPRIO contato vinculado: contato em U1, negociação em U2 ⇒ a perda do contato conta em U2.
  // Hoje nenhum caminho do sistema chega a este estado: o vínculo converte o contato (CONVERTIDO), o Marketing e o Funil
  // recusam perder contato convertido (é a recusa provada abaixo) e a 122 só aceita perda em contato DESCARTADO. O teste
  // prova as duas recusas e só então monta a linha por UPDATE, para o ramo do relatório que a lê continuar coberto se ela existir.
  const C=await oportunidade('Contato C sintético','11988880205',U1,U2);
  await assert.rejects(contatos.executarAcaoContato(tx,e,u,{acao:'status',id:C.k,status:'DESCARTADO',perda:{motivo:'Parou de responder'}}),{code:'MARKETING_CONTATO_CONVERTIDO'},'Marketing: contato convertido não é perdido');
  const recusa=await rota.POST(pedido('http://127.0.0.1:3000/api/admin/oportunidades',{acao:'perder',alvo:{tipo:'CONTATO',id:C.k},esperada:null,perda:{motivo:'Parou de responder'}}));
  assert.equal(recusa.status,409);assert.match(JSON.stringify(await recusa.json()),/já foi encerrada/,'Funil: contato convertido não é perdido');
  await c.query("UPDATE marketing_contatos SET status='DESCARTADO',perda_motivo='Parou de responder',perdida_em=clock_timestamp() WHERE id=$1",[C.k]);
  assert.deepEqual(motivos(await consultas.relatorioFunil(tx,e,hoje,hoje,U2,'staging')),{'Data ocupada':1,'Parou de responder':1},'U2: a perda do contato segue a unidade da negociação');
  assert.equal(motivos(await consultas.relatorioFunil(tx,e,hoje,hoje,U1,'staging'))['Parou de responder'],undefined,'U1: a unidade do contato não prevalece');
  await c.query('ROLLBACK');
 }finally{await encerrarDescartavel(c);}
});
// Bloco B item 9 (staging 15/11, erro 79F76F26/KD114): "Feito" e próximo passo numa negociação e o vínculo manual de um
// contato a uma negociação gravam em fechamentos. Fixture COMITADA e entrada em transação NOVA, sem trava herdada (como
// em staging): a 114 só deixa gravar se a própria entrada travar a configuração da agenda.
test('KD114: agendar/concluir na negociação e vincular contato sem trava herdada',{timeout:180000},async(t)=>{
 if(process.env.KIDMAIS_POSTGRES_DESCARTAVEL!=='kidmais_pacotes_v1_descartavel'){t.skip('postgres-descartavel: opt-in ausente');return;}
 const c=await conectarDescartavel();
 try{
  await c.query('BEGIN');
  const e=await empresa(c,'Funil KD114 sintética');
  const u=(await c.query<{id:string}>("INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo) VALUES($1,'Responsável KD114',$2,'REPRESENTANTE_AUTORIZADO',true) RETURNING id::text",[randomUUID()+'@funil.test',SENHA_FALSA])).rows[0].id;
  const p=await vincular(c,e,u,'REPRESENTANTE_AUTORIZADO');
  const cli=await cliente(c,e,'Cliente KD114 sintético','11988880114'),base=await comercial(c,e);
  await travarConfiguracaoAgenda(executor(c),e,{modo:'COMPARTILHADA',linha:'KEY_SHARE'});
  const negociacao=await fechamento(c,e,base,cli,{data:'2027-10-01'}),destino=await fechamento(c,e,base,cli,{data:'2027-10-02'});
  await c.query('COMMIT');
  await c.query('BEGIN');
  const travas=async()=>(await c.query<{n:number}>(`SELECT count(*)::int AS n FROM pg_locks l WHERE l.locktype='advisory' AND l.pid=pg_backend_pid() AND l.objsubid=1
    AND ((l.classid::bigint<<32)|l.objid::bigint)=hashtextextended('kidmais:agenda-config:'||$1::text,0)`,[e])).rows[0].n;
  assert.equal(await travas(),0,'a entrada começa sem a configuração travada');
  const cache=new Map(),carregar=<T,>(arq:string)=>carregarComBanco(arq,c,()=>p.sessao,{},cache) as T;
  const rota=carregar<Rota>('app/api/admin/oportunidades/route.ts');
  const ok=async(body:unknown)=>{const r=await rota.POST(pedido('http://127.0.0.1:3000/api/admin/oportunidades',body)),j=await r.json();assert.equal(r.status,200,JSON.stringify(j));return j.data as {id:string;hoje:string};};
  const hoje=(await (await rota.GET(pedido('http://127.0.0.1:3000/api/admin/oportunidades'))).json()).data!.hoje as string;
  assert.equal(await travas(),0,'a leitura do Funil não trava a configuração');
  const primeira=(await ok({acao:'agendar',alvo:{tipo:'FECHAMENTO',id:negociacao},esperada:null,proxima:{tipo:'Ligar',data:hoje,responsavelId:u}})).id;
  // Astra P3: "Feito" em transação própria (o harness usa savepoints; na mesma transação herdaria a trava do agendar).
  await c.query('COMMIT');
  await c.query('BEGIN');
  assert.equal(await travas(),0,'o concluir começa sem a trava do agendar');
  const segunda=(await ok({acao:'concluir',alvo:{tipo:'FECHAMENTO',id:negociacao},esperada:primeira,proxima:{tipo:'WhatsApp',data:hoje,responsavelId:u}})).id;
  assert.equal((await c.query("SELECT resultado FROM oportunidades_acoes WHERE id=$1",[primeira])).rows[0].resultado,'FEITA');
  assert.equal((await c.query('SELECT fechamento_id::text FROM oportunidades_acoes WHERE id=$1 AND encerrada_em IS NULL',[segunda])).rows[0].fechamento_id,negociacao);
  assert.equal((await c.query('SELECT usuario_responsavel_id::text AS r FROM fechamentos WHERE id=$1',[negociacao])).rows[0].r,u);
  await c.query('ROLLBACK');
  // Vínculo manual numa transação nova, sem configuração travada.
  await c.query('BEGIN');
  const k=(await ok({acao:'registrar',nome:'Contato KD114 sintético',telefone:'11988880114',canal:'TELEFONE',chave:randomUUID()})).id;
  const acao=(await ok({acao:'agendar',alvo:{tipo:'CONTATO',id:k},esperada:null,proxima:{tipo:'Ligar',data:hoje,responsavelId:u}})).id;
  assert.equal(await travas(),0,'ações em contato não travam a configuração');
  await c.query('COMMIT');
  await c.query('BEGIN');
  assert.equal(await travas(),0);
  // Astra P3: o vínculo manual pelo POST real do Marketing (rotaMarketing → tenant em FOR UPDATE → serviço).
  const marketing=carregar<Rota>('app/api/admin/marketing/contatos/route.ts');
  const vinculo=await marketing.POST(pedido('http://127.0.0.1:3000/api/admin/marketing/contatos',{acao:'vincular-negociacao',id:k,fechamentoId:destino}));
  assert.equal(vinculo.status,200,JSON.stringify(await vinculo.json()));
  assert.equal((await c.query('SELECT fechamento_id::text FROM oportunidades_acoes WHERE id=$1',[acao])).rows[0].fechamento_id,destino,'ação transferida para a negociação');
  assert.equal((await c.query('SELECT usuario_responsavel_id::text AS r FROM fechamentos WHERE id=$1',[destino])).rows[0].r,u);
  await c.query('ROLLBACK');
 }finally{await c.query('ROLLBACK').catch(()=>{});await encerrarDescartavel(c);}
});

test('159: reversão preserva estados em uso e recompõe a restrição original após restauração', {timeout:180000},async t=>{
  if(process.env.KIDMAIS_POSTGRES_DESCARTAVEL!=='kidmais_pacotes_v1_descartavel'){t.skip('postgres-descartavel: opt-in ausente');return;}
  const c=await conectarDescartavel();
  const {readFileSync}=await import('node:fs');
  const sql=(p:string)=>readFileSync('database/'+p,'utf8').replace(/^BEGIN;\s*$/m,'').replace(/^COMMIT;\s*$/m,'');
  const up=sql('migrations/20261212_159_triagem_oportunidades.sql');
  const down=sql('rollback/20261212_159_triagem_oportunidades_down.sql');
  const pre=sql('checks/20261212_159_precheck.sql'),pos=sql('checks/20261212_159_postcheck.sql');
  const restricoes=async()=>(await c.query(`SELECT conname,pg_get_constraintdef(oid) AS definicao,convalidated
    FROM pg_constraint WHERE conrelid='public.marketing_contatos'::regclass ORDER BY conname`)).rows;
  try{
    await c.query('BEGIN');
    const antes=await restricoes();
    await c.query(pre);
    await c.query(up);
    await c.query(pos);
    const emp=await empresa(c,'Buffet de reversão');
    const id=(await c.query(`INSERT INTO marketing_contatos(empresa_id,canal_atendimento,nome,telefone,chave_idempotencia,vinculo_cliente)
      VALUES($1,'TELEFONE','Contato sintético','11988887777',$2,'SEM_CLIENTE') RETURNING id`,[emp,randomUUID()])).rows[0].id;
    for(const status of ['ARQUIVADO','ARQUIVADO_ATENDIMENTO','SPAM','DUPLICADO']){
      await c.query('UPDATE marketing_contatos SET status=$2 WHERE id=$1',[id,status]);
      await c.query('SAVEPOINT protecao_159');
      await assert.rejects(c.query(down),{code:'23514',constraint:'marketing_contatos_status'});
      await c.query('ROLLBACK TO SAVEPOINT protecao_159');
      await c.query('RELEASE SAVEPOINT protecao_159');
      await c.query(pos);
      assert.deepEqual((await c.query('SELECT status FROM marketing_contatos WHERE id=$1',[id])).rows,[{status}]);
    }
    await c.query("UPDATE marketing_contatos SET status='NOVO' WHERE id=$1",[id]);
    await c.query(down);
    await c.query(pre);
    assert.deepEqual(await restricoes(),antes);
    await c.query(up);
    await c.query(pos);
    assert.deepEqual((await c.query('SELECT status FROM marketing_contatos WHERE id=$1',[id])).rows,[{status:'NOVO'}]);
  }finally{await c.query('ROLLBACK');await encerrarDescartavel(c);}
});

test('159: arquivar e restaurar pela rota mantém ação e não gera perda ou cliente', {timeout:180000},async t=>{
  if(process.env.KIDMAIS_POSTGRES_DESCARTAVEL!=='kidmais_pacotes_v1_descartavel'){t.skip('postgres-descartavel: opt-in ausente');return;}
  const c=await conectarDescartavel();
  const {readFileSync}=await import('node:fs');
  try{
    await c.query('BEGIN');
    const migration=readFileSync('database/migrations/20261212_159_triagem_oportunidades.sql','utf8');
    await c.query(readFileSync('database/checks/20261212_159_precheck.sql','utf8'));
    await c.query(migration.replace(/^BEGIN;\s*$/m,'').replace(/^COMMIT;\s*$/m,''));
    await c.query(readFileSync('database/checks/20261212_159_postcheck.sql','utf8'));
    const ambiente=process.env.KIDMAIS_DEPLOY_ENV, site=process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID;
    t.after(()=>{
      if(ambiente===undefined)delete process.env.KIDMAIS_DEPLOY_ENV;else process.env.KIDMAIS_DEPLOY_ENV=ambiente;
      if(site===undefined)delete process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID;else process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID=site;
    });
    process.env.KIDMAIS_DEPLOY_ENV='staging';
    const emp=await empresa(c,'Buffet de triagem');
    const u=(await c.query("INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo) VALUES($1,'Comercial',$2,'REPRESENTANTE_AUTORIZADO',true) RETURNING id",[randomUUID()+'@funil.test',SENHA_FALSA])).rows[0].id;
    const a=await vincular(c,emp,u,'REPRESENTANTE_AUTORIZADO');
    const rota=carregarComBanco('app/api/admin/oportunidades/route.ts',c,()=>a.sessao) as Rota;
    const url='http://127.0.0.1:3000/api/admin/oportunidades';
    const ler=async(sufixo='')=>{
      const r=await rota.GET(pedido(url+sufixo));
      assert.equal(r.status,200);
      return (await r.json()).data as {itens:Oportunidade[];contadores:{perdidas:number}};
    };
    const id=(await c.query(`INSERT INTO marketing_contatos(empresa_id,canal_atendimento,nome,telefone,chave_idempotencia,vinculo_cliente)
       VALUES($1,'WHATSAPP','Contato sintético','11988887777',$2,'SEM_CLIENTE') RETURNING id`,[emp,randomUUID()])).rows[0].id;
    const acao=(await c.query(`INSERT INTO oportunidades_acoes(empresa_id,contato_id,responsavel_id,tipo,data,criada_por)
       VALUES($1,$2,$3,'Ligar',current_date,$3) RETURNING id`,[emp,id,u])).rows[0].id;
    const triar=async(operacao:string,i:Oportunidade)=>rota.POST(pedido(url,{acao:'triagem',operacao,contatos:[{id,versao:i.versao,versaoAcao:i.versaoAcao??undefined,esperada:acao,promessa:i.promessa??undefined}]}));
    const antesDaRevisao=(await ler()).itens.find(i=>i.id===id)!;
    await c.query('SAVEPOINT revisao_acao');
    await c.query("UPDATE oportunidades_acoes SET data=data+1 WHERE id=$1",[acao]);
    assert.equal((await triar('arquivar',antesDaRevisao)).status,409,'mesma ação revisada desde a leitura');
    const inicial=(await ler()).itens.find(i=>i.id===id)!;
    assert.notEqual(antesDaRevisao.versaoAcao,inicial.versaoAcao);
    await c.query('RELEASE SAVEPOINT revisao_acao');
    assert.equal((await triar('arquivar',inicial)).status,200);
    assert.equal((await ler()).itens.length,0);
    assert.equal((await ler('?visao=perdas')).itens.length,0);
    const arquivo=await ler('?visao=arquivo');
    assert.equal(arquivo.contadores.perdidas,0);
    assert.equal(arquivo.itens[0].status,'ARQUIVADO');
    assert.equal(arquivo.itens[0].clienteId,null);
    assert.equal(arquivo.itens[0].telefone,undefined);
    const consultas=carregarComBanco('lib/oportunidades/consultas.ts',c,()=>a.sessao) as typeof import('./consultas.ts');
    assert.equal((await consultas.listarOportunidades(executor(c),emp,u)).length,0,'cartão fora da consulta do resumo diário');
    const acaoAntiga=await rota.POST(pedido(url,{acao:'perder',alvo:{id,tipo:'CONTATO'},esperada:acao,perda:{motivo:'Preço'}}));
    assert.equal(acaoAntiga.status,409);
    assert.deepEqual((await c.query('SELECT cliente_id,perdida_em FROM marketing_contatos WHERE id=$1',[id])).rows,[{cliente_id:null,perdida_em:null}]);
    assert.equal((await triar('restaurar',arquivo.itens[0])).status,200);
    assert.equal((await ler()).itens[0].proxima?.id,acao);
    assert.equal((await triar('arquivar',inicial)).status,409,'versão anterior ao arquivo não pode ser reutilizada');
    await c.query('SAVEPOINT opcoes_triagem');
    for(const [op,estado] of [['spam','SPAM'],['duplicado','DUPLICADO'],['atender','EM_ATENDIMENTO']]){
      const original=op==='duplicado'?(await c.query(`INSERT INTO marketing_contatos(empresa_id,canal_atendimento,nome,telefone,chave_idempotencia,vinculo_cliente)
        VALUES($1,'TELEFONE','Original','11988887777',$2,'SEM_CLIENTE') RETURNING id`,[emp,randomUUID()])).rows[0].id:undefined;
      const i=(await ler()).itens.find(item=>item.id===id)!;
      const res=await rota.POST(pedido(url,{acao:'triagem',operacao:op,contatos:[{id,versao:i.versao,esperada:acao,versaoAcao:i.versaoAcao}],original}));
      assert.equal(res.status,200,op);
      const ativos=await consultas.listarOportunidades(executor(c),emp,u);
      assert.equal(ativos.some(i=>i.id===id),op==='atender','só atendimento permanece no resumo');
      assert.deepEqual((await c.query('SELECT status,cliente_id,perdida_em FROM marketing_contatos WHERE id=$1',[id])).rows,[{status:estado,cliente_id:null,perdida_em:null}]);
      await c.query('ROLLBACK TO SAVEPOINT opcoes_triagem');
    }
    await c.query('SAVEPOINT lote_triagem');
    await c.query(`INSERT INTO marketing_contatos(empresa_id,canal_atendimento,nome,telefone,chave_idempotencia,vinculo_cliente)
       SELECT $1,'TELEFONE','Contato de lote '||n,'11988887770',gen_random_uuid()::text,'SEM_CLIENTE' FROM generate_series(1,24) n`,[emp]);
    const contatos=(await ler()).itens.map(i=>({id:i.id,versao:i.versao,versaoAcao:i.versaoAcao??undefined,esperada:i.proxima?.id??null})).sort((a,b)=>a.id.localeCompare(b.id));
    const lote=async(refs:typeof contatos)=>rota.POST(pedido(url,{acao:'triagem',operacao:'arquivar',contatos:refs}));
    assert.equal(contatos.length,25);
    assert.equal((await lote(contatos.map((x,n)=>n===24?{...x,versao:'0'}:x))).status,409);
    assert.equal((await ler()).itens.length,25,'falha no último não arquiva os demais');
    assert.equal((await lote(contatos)).status,200);
    assert.equal((await ler('?visao=arquivo')).itens.length,25);
    assert.equal((await ler()).itens.length,0);
    assert.equal((await ler()).contadores.perdidas,0);
    await c.query('ROLLBACK TO SAVEPOINT lote_triagem');
    assert.equal((await triar('arquivar',(await ler()).itens[0])).status,200);
    if((await c.query("SELECT to_regclass('public.whatsapp_atendimento_oportunidades') AS tabela")).rows[0].tabela){
      const cv=(await c.query("INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato,oportunidade_pendente_em) VALUES($1,'staging','5511988887777',clock_timestamp()) RETURNING id",[emp])).rows[0].id;
      await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES($1,'staging',$2,$3)",[emp,id,cv]);
      const {capturarOportunidade}=carregarComBanco('lib/whatsapp/atendimento/walle/oportunidade.ts',c,()=>a.sessao) as typeof import('../whatsapp/atendimento/walle/oportunidade.ts');
      const tx=executor(c);
      assert.equal(await capturarOportunidade(tx,cv),'IGNORADO','sem nova mensagem não restaura');
      const entrada=async(texto:string,quando:string)=>(await c.query(`INSERT INTO whatsapp_atendimento_mensagens
        (empresa_id,ambiente,conversa_id,direcao,texto,estado,versao_conversa,criada_em,externa_id)
        VALUES($1,'staging',$2,'ENTRADA',$3,'PROCESSADA',0,$4::timestamptz,$5) RETURNING id`,[emp,cv,texto,quando,randomUUID()])).rows[0].id;
      const marcar=async(mensagem:string,campanha?:string)=>c.query(`UPDATE whatsapp_atendimento_conversas
        SET oportunidade_pendente_em=clock_timestamp(),contexto=$2::jsonb WHERE id=$1`,
        [cv,JSON.stringify({pedidoFestaMensagemId:mensagem,campanhaSitePendente:campanha})]);
      const antiga=await entrada('Pedido anterior',new Date(Date.now()-86400000).toISOString());
      await entrada('Obrigado!',new Date(Date.now()+100).toISOString());
      await marcar(antiga);
      assert.equal(await capturarOportunidade(tx,cv),'IGNORADO','agradecimento não renova o pedido anterior ao arquivo');
      await c.query('SAVEPOINT antes_campanhas');
      const campanha=async(codigo:string)=>(await c.query(`INSERT INTO marketing_campanhas
        (empresa_id,codigo,nome,canal,origem_codigo,inicio,utm_source,utm_medium,criada_por,atualizada_por,destino_externo)
        VALUES ($1,$2,$2,'INSTAGRAM','INSTAGRAM','2026-11-01','instagram','social',$3,$3,true) RETURNING id`,[emp,codigo,u])).rows[0].id;
      process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID=emp;
      const primeira=await campanha('triagem-origem');
      const atribuidas=async()=>(await c.query("SELECT campanha_id FROM marketing_atribuicoes WHERE empresa_id=$1 AND alvo_id=$2 AND vigente",[emp,id])).rows;
      const instante=Date.now()+1000;
      const nova=await entrada('Nova consulta para a festa',new Date(instante).toISOString());
      await marcar(nova,primeira);
      assert.equal(await capturarOportunidade(tx,cv),'ATUALIZADO');
      const linhas=await c.query("SELECT id,status,perdida_em FROM marketing_contatos WHERE empresa_id=$1",[emp]);
      assert.deepEqual(linhas.rows,[{id,status:'NOVO',perdida_em:null}]);
      assert.deepEqual(await atribuidas(),[{campanha_id:primeira}]);
      const {sinaisDoPainel}=await import('./fila-comercial.ts');
      const sinal=async(agora=instante+3600000)=>(await sinaisDoPainel(tx,emp,'2030-01-01',[id],agora))[0];
      assert.notEqual((await sinal(instante+3599999)).motivo,'Mensagem aguardando resposta');
      assert.equal((await sinal()).motivo,'Mensagem aguardando resposta');
      await c.query('SAVEPOINT visita');
      await c.query("UPDATE oportunidades_acoes SET tipo='Visita' WHERE id=$1",[acao]);
      const visita=await sinal();
      assert.equal(visita.campanha,'triagem-origem');assert.ok(visita.ultima);assert.equal(visita.motivo,null);
      await c.query('ROLLBACK TO SAVEPOINT visita');
      assert.match(visita.ultima!,/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
      await c.query('SAVEPOINT nao_contatar');
      await c.query("UPDATE whatsapp_atendimento_conversas SET nao_contatar=true WHERE id=$1",[cv]);
      const bloqueada=await sinal();
      assert.equal(bloqueada.naoContatar,true);
      assert.equal(bloqueada.campanha,'triagem-origem');assert.ok(bloqueada.ultima);assert.equal(bloqueada.motivo,null);
      assert.equal((await c.query("SELECT count(*)::int AS n FROM auditoria WHERE entidade_id=$1 AND acao='OPORTUNIDADE_REATIVADA' AND ator_tipo='SISTEMA' AND cliente_id IS NULL",[id])).rows[0].n,1);
      await c.query('ROLLBACK TO SAVEPOINT nao_contatar');
      await c.query('SAVEPOINT conversa_encerrada');
      await c.query("UPDATE whatsapp_atendimento_conversas SET estado='ENCERRADA' WHERE id=$1",[cv]);
      const encerrada=await sinal();
      assert.equal(encerrada.campanha,'triagem-origem');assert.ok(encerrada.ultima);assert.equal(encerrada.motivo,null);
      await c.query('ROLLBACK TO SAVEPOINT conversa_encerrada');
      const semPromessa=(await ler()).itens[0];
      await c.query('SAVEPOINT retorno_em_envio');
      await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,estado,versao_conversa,criada_em,autor_usuario_id)
        VALUES($1,'staging',$2,'SAIDA','Te retorno amanhã','ENVIANDO',0,clock_timestamp(),$3)`,[emp,cv,u]);
      assert.equal((await triar('arquivar',semPromessa)).status,409,'aguarda confirmação do envio da equipe');
      await c.query(`UPDATE whatsapp_atendimento_mensagens SET estado='INCERTO',criada_em=clock_timestamp()-interval '7 days'
        WHERE conversa_id=$1 AND estado='ENVIANDO'`,[cv]);
      assert.equal((await triar('arquivar',semPromessa)).status,200,'incerteza antiga não impede arquivo indefinidamente');
      await c.query('ROLLBACK TO SAVEPOINT retorno_em_envio');
      const promessa=await entrada('Me ligue amanhã',new Date(instante+2000).toISOString());
      assert.equal((await triar('arquivar',semPromessa)).status,409,'mudança só no WhatsApp exige releitura');
      const atual=(await ler()).itens[0];
      assert.equal(atual.promessa,promessa);
      await c.query('SAVEPOINT visita_vencida');
      await c.query("UPDATE oportunidades_acoes SET tipo='Visita', data='2025-01-01' WHERE id=$1",[acao]);
      const agendada=await sinal();
      assert.equal(agendada.retorno,'2025-01-01');
      assert.equal(agendada.promessa,promessa);
      assert.ok(agendada.dataPromessa && agendada.dataPromessa>'2025-01-01');
      await c.query('ROLLBACK TO SAVEPOINT visita_vencida');
      await c.query('SAVEPOINT cumprimento');
      await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,estado,versao_conversa,criada_em,autor_usuario_id)
        VALUES($1,'staging',$2,'SAIDA','Retorno combinado','ENTREGUE',0,clock_timestamp()+interval '2 days',$3)`,[emp,cv,u]);
      assert.equal((await sinal()).retorno,atual.proxima?.data,'tarefa manual continua aberta');
      assert.equal((await sinal()).promessa,null);
      await c.query("UPDATE oportunidades_acoes SET data=current_date+7, criada_em=clock_timestamp()+interval '3 days' WHERE id=$1",[acao]);
      assert.equal((await sinal()).promessa,null,'tarefa posterior não reabre promessa cumprida');
      await c.query("DELETE FROM oportunidades_acoes WHERE id=$1",[acao]);
      assert.equal((await sinal()).retorno,null,'promessa cumprida não volta ao painel');
      await c.query('ROLLBACK TO SAVEPOINT cumprimento');
      assert.equal((await triar('arquivar',atual)).status,200);
      await marcar(await entrada('Novo orçamento',new Date(instante+6000).toISOString()),await campanha('triagem-outra'));
      assert.equal(await capturarOportunidade(tx,cv),'ATUALIZADO');
      assert.deepEqual(await atribuidas(),[{campanha_id:primeira}],'atribuição anterior preservada');
      await c.query('ROLLBACK TO SAVEPOINT antes_campanhas');
      const {anonimizarOportunidadesDaConversa}=carregarComBanco('lib/whatsapp/atendimento/walle/oportunidade.ts',c,()=>a.sessao) as typeof import('../whatsapp/atendimento/walle/oportunidade.ts');
      await c.query(`INSERT INTO auditoria(ator_tipo,usuario_id,acao,entidade_tipo,entidade_id,dados_depois,origem)
        VALUES('USUARIO',$1,'OPORTUNIDADE_TRIAGEM','MARKETING_CONTATO',$2,$3,'CRM_INTERNO')`,[u,randomUUID(),JSON.stringify({empresaId:emp,originalId:id})]);
      assert.deepEqual((await anonimizarOportunidadesDaConversa(tx,emp,'staging',cv,'5511988887777')).revisarIds,[id]);
      const {detalheContato}=carregarComBanco('lib/marketing/contatos.ts',c,()=>a.sessao) as typeof import('../marketing/contatos.ts');
      assert.deepEqual((await detalheContato(tx,emp,id)).registrosParaRevisar,[]);
      const registros=(await detalheContato(tx,emp,id,{revisarPrivacidade:true})).registrosParaRevisar;
      assert.deepEqual(registros.map(r=>[r.tipo,r.texto,r.por]),[['TRIAGEM',null,null]]);

    }
  }finally{await c.query('ROLLBACK');await encerrarDescartavel(c);}
});
