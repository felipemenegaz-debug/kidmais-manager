import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {carregarModulo} from '../acessos/teste-carregador.ts';
import type {DbExecutor} from '../db/contracts.ts';

const empresa=randomUUID(),usuario=randomUUID(),id=randomUUID(),outro=randomUUID();
const ref={id,versao:'32',esperada:null};
const pedido={acao:'triagem',operacao:'arquivar',contatos:[ref]};
function cenario(status='NOVO',opcoes:{estadoEnvio?:string;antiga?:boolean;superada?:boolean;promessa?:string;privado?:boolean;acao?:string;ausente?:boolean;outro?:boolean;semSchema?:boolean;
  telefoneJaAtivo?:boolean;
  original?:{estabelecimento_id?:string;telefone?:string;status?:string}}={}){
  const auditorias:unknown[]=[],gravados:unknown[]=[];
  const api=carregarModulo('lib/oportunidades/triagem.ts',{
    'marketing/contatos':{chaveTravaTelefone:(e:string,t:string)=>e+'|'+t, variantesTelefone:(t:string)=>[t,'55'+t]},
    'marketing/conversao':{exigirContatoEditavel:async()=>{if(opcoes.privado)throw Error('anonimizado');}},
    'oportunidades/fila-comercial':{FRASE_RETORNO_EQUIPE:'retorno',sqlDataPrometida:()=>'data',sinaisDoPainel:async(_tx:unknown,_e:string,_dia:string,_ids:string[],_agora:number,emEnvio:string[])=>[{id,promessa:opcoes.promessa??null,aguardar:!!emEnvio?.length&&!opcoes.superada}]},
    'oportunidades/service':{temRascunhoFollowup:async()=>true,acaoAberta:async()=>opcoes.acao?{id:opcoes.acao,versao:'98'}:undefined},
    'clientes/repositories/auditoria.repository':{registrarAuditoria:async(a:unknown)=>auditorias.push(a)},
  }) as typeof import('./triagem.ts');
  const tx={query:async(sql:string,args:unknown[])=>{
    if(sql.includes('pg_constraint'))return {rows:[{ok:!opcoes.semSchema}]};
    if(sql.includes('pg_advisory_xact_lock')){assert.equal(args[0],empresa+'|61999990000');return {rows:[]};}
    if (sql.includes("to_regclass('public.whatsapp_atendimento_oportunidades')")) return { rows: [{ok:true}] };
    assert.equal(args[0],empresa);
    if (sql.includes('JOIN unnest')) {
      assert.deepEqual(args.slice(1,3),[[id,id],['61999990000','5561999990000']]);
      assert.match(sql,/restaurado.id<>k.id/);
      assert.ok(sql.includes('w.ambiente IS DISTINCT FROM $4::text'));
      return { rows: [{ok:opcoes.telefoneJaAtivo}] };
    }
    if(sql.includes('SELECT DISTINCT telefone'))return {rows:[{telefone:'61999990000'}]};
    assert.match(sql,/empresa_id=\$1/);
    if(sql.includes('FOR UPDATE OF cv NOWAIT'))return {rows:opcoes.estadoEnvio?[{id:outro}]:[]};
    if(sql.includes('FOR UPDATE OF m NOWAIT')){
      assert.match(sql,/m\.direcao='SAIDA'/);
      assert.deepEqual(args[2],[outro]);
      assert.match(sql,/interval '1 hour'/);
      return {rows:[{id:randomUUID(),estado:opcoes.estadoEnvio,recente:!opcoes.antiga}]};
    }
    assert.match(sql,/fechamento_id IS NULL/);
    if(sql.includes('FOR UPDATE')){
      const linha={id,status,versao:'32',cliente_id:null,telefone:'61999990000',estabelecimento_id:'unidade-A'};
      return {rows:opcoes.ausente?[]:opcoes.outro?[linha,{...linha,id:outro,...opcoes.original}]:[linha]};
    }
    assert.match(sql,/UPDATE marketing_contatos SET status/);
    assert.doesNotMatch(sql,/perda|cliente_id|oportunidades_acoes/);
    gravados.push(args[2]);
    return {rows:[{versao:'33'}]};
  }} as unknown as DbExecutor;
  return {api,gravados,auditorias,executar:(entrada:unknown)=>api.triar(tx,empresa,usuario,entrada)};
}
test('arquivar e restaurar preservam o estágio, sem gravar perda, criar cliente ou concluir ação',async()=>{
  for(const inicial of ['NOVO','EM_ATENDIMENTO']){
    const c=cenario(inicial);
    const r=await c.executar(pedido);
    assert.deepEqual(r.alterados,[{...ref,versao:'33'}]);
    assert.equal(c.auditorias.length,1);
    assert.equal('clienteId' in (c.auditorias[0] as object),false);
    const status=c.gravados[0] as string;
    assert.equal(c.api.destino(status,'restaurar'),inicial);
    assert.throws(()=>c.api.destino(status,'arquivar'));
  }
});
test('triagem recusa lote incompleto, outra empresa, versão antiga, ação nova, anonimização e schema pendente',async()=>{
  for(const [c,p] of [
    [cenario(),{...pedido,contatos:[ref,{...ref,id:outro}]}],
    [cenario('NOVO',{ausente:true}),pedido],[cenario(),{...pedido,contatos:[{...ref,versao:'12'}]}],
    [cenario('NOVO',{acao:randomUUID()}),pedido],[cenario('NOVO',{privado:true}),pedido],
    [cenario('NOVO',{semSchema:true}),pedido],[cenario('DESCARTADO'),pedido],[cenario('CONVERTIDO'),pedido],
    [cenario(),{...pedido,contatos:[ref,ref]}],[cenario(),{...pedido,empresaId:outro}],
    [cenario(),{...pedido,operacao:'duplicado',original:id}],
    [cenario(),{...pedido,contatos:Array.from({length:26},()=>({...ref,id:randomUUID()}))}],
  ] as const){
    await assert.rejects(c.executar(p));
    assert.deepEqual(c.gravados,[]);assert.deepEqual(c.auditorias,[]);
  }
});
test('triagem recusa saída em trânsito e revisão da mesma ação, até no desfazer',async()=>{
  for(const estadoEnvio of ['PENDENTE','ENVIANDO','INCERTO']){
    const c=cenario('NOVO',{estadoEnvio});
    await assert.rejects(c.executar(pedido),/retorno em envio.*posição 1/);
    for(const ajuste of [{antiga:true},{superada:true}]){
      const liberado=cenario('NOVO',{estadoEnvio,...ajuste});
      await liberado.executar(pedido);
      assert.deepEqual(liberado.gravados,['ARQUIVADO']);
    }
    assert.deepEqual(c.gravados,[]);
  }
  const acao=randomUUID();
  for(const operacao of ['arquivar','restaurar']){
    const c=cenario(operacao==='arquivar'?'NOVO':'ARQUIVADO',{acao});
    const enviar=(versaoAcao?:string)=>c.executar({...pedido,operacao,contatos:[{...ref,esperada:acao,versaoAcao}]});
    await assert.rejects(enviar());
    await assert.rejects(enviar('97'));
    assert.deepEqual(c.gravados,[]);
    await enviar('98');assert.equal(c.gravados.length,1);
  }
});
test('nova promessa e troca de promessa bloqueiam a triagem até a releitura',async()=>{
  const promessa=randomUUID(), c=cenario('NOVO',{promessa});
  await assert.rejects(c.executar(pedido),/retorno combinado mudou/);
  await assert.rejects(c.executar({...pedido,contatos:[{...ref,promessa:randomUUID()}]}),/retorno combinado mudou/);
  assert.deepEqual(c.gravados,[]);
  await c.executar({...pedido,contatos:[{...ref,promessa}]});
  assert.deepEqual(c.gravados,['ARQUIVADO']);
});
test('lote valida os contatos e grava um registro de auditoria para cada um',async()=>{
  const c=cenario('NOVO',{outro:true});
  const contatos=Array.from({length:26},()=>({...ref,id:randomUUID()}));
  assert.equal(c.api.pedidoTriagem.safeParse({...pedido,contatos:contatos.slice(0,25)}).success,true);
  assert.equal(c.api.pedidoTriagem.safeParse({...pedido,contatos}).success,false);
  await c.executar({...pedido,contatos:[ref,{...ref,id:outro}]});
  assert.deepEqual(c.gravados,['ARQUIVADO','ARQUIVADO']);assert.equal(c.auditorias.length,2);
});
test('duplicidade referencia o original sem alterar seu registro',async()=>{
  const c=cenario('NOVO',{outro:true});
  await c.executar({...pedido,operacao:'duplicado',original:outro});
  assert.deepEqual(c.gravados,['DUPLICADO']);
  assert.equal((c.auditorias[0] as {dadosDepois:{originalId:string}}).dadosDepois.originalId,outro);
});
test('duplicidade rejeita outra unidade, identidade diferente e original inativo',async()=>{
  for(const original of [{estabelecimento_id:'unidade-B'},{telefone:'61999991111'},{status:'ARQUIVADO'}]){
    const c=cenario('NOVO',{outro:true,original});
    await assert.rejects(c.executar({...pedido,operacao:'duplicado',original:outro}),/contato ativo da mesma unidade/);
    assert.deepEqual(c.gravados,[]);
    assert.deepEqual(c.auditorias,[]);
  }
});
test('spam só vale para novos e aceita lote. Atender e duplicar exigem um contato novo',async()=>{
  const c=cenario();
  assert.equal(c.api.destino('NOVO','atender'),'EM_ATENDIMENTO');
  assert.equal(c.api.destino('NOVO','spam'),'SPAM');
  for(const estado of ['SPAM','DUPLICADO'])assert.equal(c.api.destino(estado,'restaurar'),'NOVO');
  for(const operacao of ['atender','spam','duplicado'] as const){
    assert.throws(()=>c.api.destino('EM_ATENDIMENTO',operacao));
    const entrada={...pedido,operacao,contatos:[ref,{...ref,id:outro}],original:operacao==='duplicado'?randomUUID():undefined};
    assert.equal(c.api.pedidoTriagem.safeParse(entrada).success,operacao==='spam');
  }
});

test('spam em lote preserva o limite, as versões e a etapa NOVO de todos antes de gravar', async () => {
  const contatos=[ref,{...ref,id:outro}];
  const req={...pedido,operacao:'spam',contatos};
  const validos=cenario('NOVO',{outro:true});
  assert.equal(validos.api.pedidoTriagem.safeParse({...req,contatos:Array.from({length:25},()=>({...ref,id:randomUUID()}))}).success,true);
  assert.equal(validos.api.pedidoTriagem.safeParse({...req,contatos:Array.from({length:26},()=>({...ref,id:randomUUID()}))}).success,false);
  await validos.executar(req);
  assert.deepEqual(validos.gravados,['SPAM','SPAM']);
  for (const [c,entrada] of [
    [cenario('NOVO',{outro:true,original:{status:'EM_ATENDIMENTO'}}),req],
    [cenario('NOVO',{outro:true}),{...req,contatos:[ref,{...contatos[1],versao:'999'}]}],
    [cenario('NOVO',{outro:true,estadoEnvio:'ENVIANDO'}),req],
  ] as const) {
    await assert.rejects(c.executar(entrada));
    assert.deepEqual(c.gravados,[]);
  }
});

test('Teste, Fornecedor e Engano são arquivos auditados e reversíveis; motivo não cabe em spam ou restauração', async () => {
  for (const motivo of ['TESTE','FORNECEDOR','ENGANO']) {
    const c=cenario('EM_ATENDIMENTO');
    await c.executar({...pedido,motivo});
    assert.deepEqual(c.gravados,['ARQUIVADO_ATENDIMENTO']);
    assert.equal((c.auditorias[0] as {acao:string}).acao,'OPORTUNIDADE_TRIAGEM');
    assert.deepEqual((c.auditorias[0] as {dadosDepois:unknown}).dadosDepois,
      {status:'ARQUIVADO_ATENDIMENTO',empresaId:empresa,originalId:undefined,motivo});
    for (const operacao of ['spam','restaurar']) assert.equal(c.api.pedidoTriagem.safeParse({...pedido,operacao,motivo}).success,false);
  }
});

test('restaurar sinaliza outro ativo com o telefone e só altera status e auditoria do pedido selecionado',async()=>{
  const c=cenario('ARQUIVADO_ATENDIMENTO',{telefoneJaAtivo:true});
  const resultado=await c.executar({...pedido,operacao:'restaurar'});
  assert.deepEqual(resultado,{alterados:[{...ref,versao:'33'}],telefoneJaAtivo:true});
  assert.deepEqual(c.gravados,['EM_ATENDIMENTO']);
  assert.equal(c.auditorias.length,1);
});
