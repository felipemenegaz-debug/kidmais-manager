import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from '../comercial/postgres-descartavel.ts';
import { empresa, vincular, SENHA_FALSA, carregarComBanco, pedido, executor, type Resposta } from '../marketing/harness-postgres.ts';
import type { ItemFila } from './gestao-followup.ts';

test('Follow-up persistente: revisar, recusar versão antiga, adiar e concluir na mesma oportunidade',async t=>{
  if (!process.env.KIDMAIS_POSTGRES_DESCARTAVEL) return t.skip('Somente em cluster descartável.');
  const c=await conectarDescartavel();
  try {
    await c.query('BEGIN');
    const e=await empresa(c,'Buffet sintético');
    const u=(await c.query("INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo) VALUES($1,'Equipe teste',$2,'REPRESENTANTE_AUTORIZADO',true) RETURNING id",[randomUUID()+'@teste.invalid',SENHA_FALSA])).rows[0].id;
    const {sessao,membership}=await vincular(c,e,u,'REPRESENTANTE_AUTORIZADO');
    type Rota={GET:(r:unknown)=>Promise<Resposta>;POST:(r:unknown)=>Promise<Resposta>};
    const carregar=(nome:string)=>carregarComBanco('app/api/admin/'+nome+'/route.ts',c,()=>sessao) as Rota;
    const op=carregar('oportunidades'), fila=carregar('marketing/followup');
    async function post(rota:Rota,body:unknown,status=200) {
      const r=await rota.POST(pedido('http://127.0.0.1:3000/api/admin/teste',body)), j=await r.json();
      assert.equal(r.status,status,JSON.stringify(j));return j.data;
    }
    async function ler(){
      const r=await fila.GET(pedido('http://127.0.0.1:3000/api/admin/marketing/followup'));
      const j=await r.json();assert.equal(r.status,200,JSON.stringify(j));return j.data as {itens:ItemFila[];hoje:string};
    }
    const contato=await post(op,{acao:'registrar',nome:'Contato sintético',telefone:'11999990001',canal:'TELEFONE',chave:randomUUID()});
    const alvo={tipo:'CONTATO',id:contato!.id};
    const hoje=(await ler()).hoje;
    await post(op,{acao:'agendar',alvo,esperada:null,proxima:{tipo:'WhatsApp',data:hoje,responsavelId:u}});
    const item=(await ler()).itens[0];assert.equal(item.motivo,'Retorno para hoje');
    const revisar={operacao:'revisar',alvo,rascunho:'Texto revisado',responsavelId:u,versao:item.versao};
    const {followupNoTenant}=carregarComBanco('lib/integracoes/mcp/followup-tenant.ts',c,()=>sessao) as typeof import('../integracoes/mcp/followup-tenant.ts');
    const tenant={empresaComprovada:e,usuarioId:u,membershipId:membership,papelAtual:sessao.papel};
    await followupNoTenant(executor(c),tenant,true,revisar);
    await post(fila,revisar,409);
    const outra=await empresa(c,'Outro buffet sintético');
    const vinculoB=await vincular(c,outra,u,'REPRESENTANTE_AUTORIZADO');
    const outraRota=carregarComBanco('app/api/admin/marketing/followup/route.ts',c,()=>vinculoB.sessao) as Rota;
    const vistaB=await outraRota.GET(pedido('http://127.0.0.1:3000/api/admin/marketing/followup'));
    assert.deepEqual((await vistaB.json()).data?.itens,[]);
    await post(outraRota,revisar,404);
    const revisado=(await ler()).itens[0];assert.equal(revisado.rascunho,'Texto revisado');
    await post(fila,{...revisar,operacao:'adiar',data:'2099-01-01',versao:revisado.versao});
    assert.equal((await ler()).itens.length,0);
    const aberta=(await c.query('SELECT id FROM oportunidades_acoes WHERE empresa_id=$1 AND encerrada_em IS NULL',[e])).rows[0];
    await post(op,{acao:'agendar',alvo,esperada:aberta.id,proxima:{tipo:'WhatsApp',data:hoje,responsavelId:u}});
    await post(fila,{...revisar,operacao:'concluir',versao:(await ler()).itens[0].versao});
    assert.equal((await ler()).itens.length,0);
    assert.equal((await c.query("SELECT count(*) FROM oportunidades_acoes WHERE empresa_id=$1 AND resultado='FEITA'",[e])).rows[0].count,'1');
    const anterior=process.env.KIDMAIS_DEPLOY_ENV;
    t.after(()=>{if(anterior===undefined) delete process.env.KIDMAIS_DEPLOY_ENV; else process.env.KIDMAIS_DEPLOY_ENV=anterior;});
    process.env.KIDMAIS_DEPLOY_ENV='staging'; // Só o discriminador do vínculo em dados sintéticos.
    const campanha=(await c.query(`INSERT INTO marketing_campanhas
      (empresa_id,codigo,nome,canal,origem_codigo,inicio,utm_source,utm_medium,criada_por,atualizada_por)
      VALUES ($1,'camp-teste','Campanha sintética','INSTAGRAM','INSTAGRAM',current_date,'instagram','social',$2,$2) RETURNING id`,[e,u])).rows[0].id;
    const whatsapp=await post(op,{acao:'registrar',nome:'WhatsApp sintético',telefone:'11999990002',canal:'WHATSAPP',
      origemCodigo:'INSTAGRAM',campanhaId:campanha,chave:randomUUID()});
    const cv=(await c.query("INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato) VALUES ($1,'staging','5511999990002') RETURNING id",[e])).rows[0].id;
    await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES ($1,'staging',$2,$3)",[e,whatsapp!.id,cv]);
    await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,externa_id,estado,versao_conversa,criada_em)
      VALUES($1,'staging',$2,'ENTRADA','sintetica','PROCESSADA',0,now()-interval '4 hours')`,[e,cv]);
    const pendente=(await ler()).itens[0];
    assert.equal(pendente.conversa,cv);assert.equal(pendente.motivo,'Mensagem aguardando resposta');assert.equal(pendente.campanha,'Campanha sintética');
    await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,estado,versao_conversa,criada_em,fonte)
      VALUES($1,'staging',$2,'SAIDA','ENTREGUE',0,now()-interval '2 hours','{"tipo":"APP_WHATSAPP","id":"teste"}')`,[e,cv]);
    assert.equal((await ler()).itens.length,0);
    await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,estado,versao_conversa,criada_em,fonte)
      VALUES($1,'staging',$2,'SAIDA','Te retorno amanhã.','ENTREGUE',0,now()-interval '2 days','{"tipo":"APP_WHATSAPP","id":"promessa"}')`,[e,cv]);
    assert.equal((await ler()).itens.length,0,'a resposta mais recente da equipe cumpriu a promessa anterior');
    await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,estado,versao_conversa,criada_em,fonte)
      VALUES($1,'staging',$2,'SAIDA','Te retorno hoje.','ENTREGUE',0,now()-interval '70 minutes','{"tipo":"APP_WHATSAPP","id":"para-hoje"}')`,[e,cv]);
    assert.match((await ler()).itens[0].motivo,/Retorno (vencido|para hoje)/);
    await c.query("UPDATE whatsapp_atendimento_conversas SET nao_contatar=true,estado='ENCERRADA' WHERE id=$1",[cv]);
    const whatsappProposta=await post(op,{acao:'registrar',nome:'Proposta via WhatsApp',telefone:'11999990004',canal:'WHATSAPP',chave:randomUUID()});
    const conversaProposta=(await c.query("INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato) VALUES ($1,'staging','5511999990004') RETURNING id",[e])).rows[0].id;
    await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES ($1,'staging',$2,$3)",[e,whatsappProposta!.id,conversaProposta]);
    await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,estado,versao_conversa,criada_em,autor_usuario_id)
      VALUES($1,'staging',$2,'SAIDA','Segue a proposta da festa.','ENTREGUE',0,now()-interval '3 days',$3)`,[e,conversaProposta,u]);
    assert.equal((await ler()).itens[0].fila,'Propostas a retomar');
    const enviado=await post(op,{acao:'registrar',nome:'Proposta sintética',telefone:'11999990003',canal:'TELEFONE',chave:randomUUID()});
    await c.query(`INSERT INTO oportunidades_acoes(empresa_id,contato_id,responsavel_id,tipo,data,criada_por,criada_em,encerrada_em,resultado)
      VALUES($1,$2,$3,'Enviar proposta',current_date-4,$3,now()-interval '5 days',now()-interval '4 days','FEITA')`,[e,enviado!.id,u]);
    const propostas=(await ler()).itens;assert.equal(propostas.length,2);assert.ok(propostas.every(p=>p.fila==='Propostas a retomar'));
    const usuarioLeitor=(await c.query("INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo) VALUES($1,'Leitor',$2,'ADMINISTRATIVO',true) RETURNING id",[randomUUID()+'@teste.invalid',SENHA_FALSA])).rows[0].id;
    const leitor=await vincular(c,e,usuarioLeitor,'ADMINISTRATIVO');
    await c.query("INSERT INTO marketing_membership_capacidades(empresa_id,membership_id,capacidade,concedido_por,motivo) VALUES($1,$2,'MARKETING_VISUALIZAR',$3,'Teste de leitura')",[e,leitor.membership,u]);
    const rotaLeitor=carregarComBanco('app/api/admin/marketing/followup/route.ts',c,()=>leitor.sessao) as Rota;
    await post(rotaLeitor,revisar,403);
    // Rollback em fases: com rascunho gravado, a validação da fase 2 recusa e nada muda; sem ele, as três fases desfazem a 148.
    const fase=(n:string)=>semTransacaoExplicita(readFileSync(`database/rollback/20261202_148_mcp_followup_down_${n}.sql`,'utf8'));
    await c.query('SAVEPOINT verificar_down');
    await c.query(fase('1_restricoes'));
    await assert.rejects(c.query(fase('2_validar')),(e)=>(e as {code?:string;constraint?:string}).code==='23514'
      && (e as {constraint?:string}).constraint==='oportunidades_acoes_rascunho_vazio_check');
    await c.query('ROLLBACK TO verificar_down');
    // Fase 3 com restrição homônima validada de outra expressão (aceita rascunho preenchido): recusa, e a coluna e o
    // rascunho ficam. O mesmo para a restrição de escopos de uma tabela OAuth.
    const rascunhoGravado=async()=>(await c.query("SELECT count(*)::int AS n FROM oportunidades_acoes WHERE empresa_id=$1 AND rascunho_followup='Texto revisado'",[e])).rows[0].n;
    const antesDaTroca=await rascunhoGravado();
    assert.ok(antesDaTroca>=1);
    // Só as validações OAuth da fase 2 (a do rascunho recusaria pela linha gravada); a homônima entra já validada.
    const validarOAuth=fase('2_validar').split('\n').filter(l=>l.startsWith('ALTER TABLE public.mcp_oauth_')).join('\n');
    for (const [homonima,tabela] of [
      [`ALTER TABLE oportunidades_acoes DROP CONSTRAINT oportunidades_acoes_rascunho_vazio_check;
        ALTER TABLE oportunidades_acoes ADD CONSTRAINT oportunidades_acoes_rascunho_vazio_check CHECK (rascunho_followup IS NULL OR rascunho_followup <> '');`,'oportunidades_acoes'],
      [`ALTER TABLE mcp_oauth_pedidos DROP CONSTRAINT mcp_oauth_pedidos_escopos_126_check;
        ALTER TABLE mcp_oauth_pedidos ADD CONSTRAINT mcp_oauth_pedidos_escopos_126_check CHECK (cardinality(escopos) >= 1);`,'mcp_oauth_pedidos'],
    ]) {
      await c.query('SAVEPOINT homonima');
      await c.query(fase('1_restricoes'));
      await c.query(validarOAuth);
      await c.query(homonima);
      await assert.rejects(c.query(fase('3_troca')),new RegExp(`148 down: restrição da fase 1 ausente, alterada ou não validada em ${tabela}`),tabela);
      await c.query('ROLLBACK TO homonima');
      assert.equal((await c.query("SELECT count(*)::int AS n FROM pg_attribute WHERE attrelid='oportunidades_acoes'::regclass AND attname='rascunho_followup' AND NOT attisdropped")).rows[0].n,1);
      assert.equal(await rascunhoGravado(),antesDaTroca,'a recusa preserva o rascunho');
    }
    await c.query('ROLLBACK');
    await c.query('BEGIN');
    for (const n of ['1_restricoes','2_validar','3_troca']) await c.query(fase(n));
    assert.equal((await c.query("SELECT count(*) FROM pg_attribute WHERE attrelid='oportunidades_acoes'::regclass AND attname='rascunho_followup' AND NOT attisdropped")).rows[0].count,'0');
  } finally {await c.query('ROLLBACK');await encerrarDescartavel(c);}
});

test('Follow-up: remarcar pela tela leva o rascunho para a nova ação; concluir não leva; adiar pela fila grava o que a fila mandou; sem a coluna remarca como antes',async t=>{
  if (!process.env.KIDMAIS_POSTGRES_DESCARTAVEL) return t.skip('Somente em cluster descartável.');
  const c=await conectarDescartavel();
  try {
    await c.query('BEGIN');
    const e=await empresa(c,'Buffet sintético remarcar');
    const u=(await c.query("INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo) VALUES($1,'Equipe teste',$2,'REPRESENTANTE_AUTORIZADO',true) RETURNING id",[randomUUID()+'@teste.invalid',SENHA_FALSA])).rows[0].id;
    const {sessao}=await vincular(c,e,u,'REPRESENTANTE_AUTORIZADO');
    type Rota={GET:(r:unknown)=>Promise<Resposta>;POST:(r:unknown)=>Promise<Resposta>};
    const carregar=(nome:string)=>carregarComBanco('app/api/admin/'+nome+'/route.ts',c,()=>sessao) as Rota;
    const op=carregar('oportunidades'), fila=carregar('marketing/followup');
    async function post(rota:Rota,body:unknown,status=200) {
      const r=await rota.POST(pedido('http://127.0.0.1:3000/api/admin/teste',body)), j=await r.json();
      assert.equal(r.status,status,JSON.stringify(j));return j.data;
    }
    async function ler(){
      const r=await fila.GET(pedido('http://127.0.0.1:3000/api/admin/marketing/followup'));
      const j=await r.json();assert.equal(r.status,200,JSON.stringify(j));return j.data as {itens:ItemFila[];hoje:string};
    }
    // Canal WhatsApp: o vínculo do Wall-e (132) da anonimização abaixo exige cartão de conversa (o canal é imutável pela 085).
    const contato=await post(op,{acao:'registrar',nome:'Contato remarcado',telefone:'11999990011',canal:'WHATSAPP',chave:randomUUID()});
    const alvo={tipo:'CONTATO',id:contato!.id};
    const hoje=(await ler()).hoje;
    const aberta=async()=>(await c.query<{id:string;r:string|null}>('SELECT id::text,rascunho_followup AS r FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2 AND encerrada_em IS NULL',[e,alvo.id])).rows[0];
    const resultado=async(id:string)=>(await c.query<{resultado:string;r:string|null}>('SELECT resultado,rascunho_followup AS r FROM oportunidades_acoes WHERE id=$1',[id])).rows[0];
    const tela=async(acao:'agendar'|'concluir',esperada:string,data=hoje)=>post(op,{acao,alvo,esperada,proxima:{tipo:'WhatsApp',data,responsavelId:u}});
    const pelaFila=async(operacao:'revisar'|'adiar',rascunho:string)=>{
      const item=(await ler()).itens.find(i=>i.id===alvo.id)!;
      await post(fila,{operacao,alvo,rascunho,responsavelId:u,versao:item.versao,...(operacao==='adiar'?{data:'2099-01-01'}:{})});
    };
    await post(op,{acao:'agendar',alvo,esperada:null,proxima:{tipo:'WhatsApp',data:hoje,responsavelId:u}});
    await pelaFila('revisar','Rascunho da equipe');
    // Remarcar pela tela: a ação aberta vira SUBSTITUIDA (com o rascunho dela) e a nova nasce com o mesmo rascunho.
    const a1=await aberta();assert.equal(a1.r,'Rascunho da equipe');
    await tela('agendar',a1.id);
    const a2=await aberta();
    assert.notEqual(a2.id,a1.id);
    assert.equal(a2.r,'Rascunho da equipe','o rascunho segue a ação remarcada');
    assert.deepEqual(await resultado(a1.id),{resultado:'SUBSTITUIDA',r:'Rascunho da equipe'});
    // Adiar pela fila: vale o rascunho que a fila mandou, não o copiado da ação substituída.
    await pelaFila('adiar','Texto do adiar');
    const a3=await aberta();
    assert.equal(a3.r,'Texto do adiar');
    assert.equal((await resultado(a2.id)).resultado,'SUBSTITUIDA');
    await tela('agendar',a3.id);
    const a4=await aberta();assert.equal(a4.r,'Texto do adiar');
    // Rascunho vazio de propósito pela fila: fica vazio, não volta o anterior.
    await pelaFila('adiar','');
    const a5=await aberta();assert.equal(a5.r,'');
    await tela('agendar',a5.id);
    const a6=await aberta();assert.equal(a6.r,'');
    await pelaFila('revisar','Rascunho antes de concluir');
    // Concluir pela tela: a ação feita guarda o rascunho dela e a próxima nasce sem rascunho.
    await tela('concluir',a6.id);
    const a7=await aberta();
    assert.equal(a7.r,null,'concluir não leva o rascunho');
    assert.deepEqual(await resultado(a6.id),{resultado:'FEITA',r:'Rascunho antes de concluir'});
    // Rodada 4 do Astra (P1): a exclusão a pedido do titular pelo Wall-e apaga o rascunho de TODAS as ações do cartão:
    // a aberta, as SUBSTITUIDAS pelo adiar/remarcar (que guardam o seu) e a FEITA. Rascunho com telefone e observação.
    const {anonimizarOportunidadesDaConversa}=await import('../whatsapp/atendimento/walle/oportunidade.ts');
    const textos=async()=>(await c.query<{resultado:string|null;r:string|null;o:string|null}>(
      'SELECT resultado,rascunho_followup AS r,observacao AS o FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2 ORDER BY criada_em,id',[e,alvo.id])).rows;
    const conversaDoTitular=async()=>{
      const cv=(await c.query<{id:string}>("INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato) VALUES ($1,'staging','5511999990011') RETURNING id::text",[e])).rows[0].id;
      await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES ($1,'staging',$2,$3)",[e,alvo.id,cv]);
      return cv;
    };
    await c.query('SAVEPOINT anonimizar');
    await pelaFila('revisar','Ligar para a Carla no 11 98888-7777');
    const comTelefone=await aberta();
    await pelaFila('adiar','Ligar para a Carla no 11 98888-7777');
    assert.deepEqual(await resultado(comTelefone.id),{resultado:'SUBSTITUIDA',r:'Ligar para a Carla no 11 98888-7777'},'a substituída guarda o rascunho');
    assert.equal((await aberta()).r,'Ligar para a Carla no 11 98888-7777','a nova nasce com ele');
    await c.query("UPDATE oportunidades_acoes SET observacao='Observação com o nome da Carla' WHERE empresa_id=$1 AND contato_id=$2",[e,alvo.id]);
    const antes=await textos();
    assert.ok(antes.length>=8 && antes.filter(x=>x.r!==null && x.r!=='').length>=4,'controle: várias ações com rascunho, abertas e encerradas');
    const cvTitular=await conversaDoTitular();
    const anon=await anonimizarOportunidadesDaConversa(executor(c),e,'staging',cvTitular,'5511999990011');
    assert.equal(anon.anonimizados+anon.revisar,1,JSON.stringify(anon));
    const depois=await textos();
    assert.equal(depois.length,antes.length);
    assert.deepEqual(depois.map(x=>[x.r,x.o]),depois.map(()=>[null,null]),'rascunho e observação apagados em todas as ações');
    assert.doesNotMatch(JSON.stringify((await c.query('SELECT * FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2',[e,alvo.id])).rows),/Carla|98888/);
    await c.query('ROLLBACK TO anonimizar');
    // Banco sem a 148 (sem a coluna): remarcar pela tela funciona como antes.
    await c.query('SAVEPOINT sem_coluna');
    await c.query('ALTER TABLE oportunidades_acoes DROP COLUMN rascunho_followup');
    await tela('agendar',a7.id);
    const a8=(await c.query<{id:string}>('SELECT id::text FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2 AND encerrada_em IS NULL',[e,alvo.id])).rows[0];
    assert.ok(a8 && a8.id!==a7.id);
    assert.equal((await c.query('SELECT resultado FROM oportunidades_acoes WHERE id=$1',[a7.id])).rows[0].resultado,'SUBSTITUIDA');
    // Rodada 4 do Astra (P1): sem a coluna, a anonimização do Wall-e segue apagando só a observação, sem erro.
    await c.query("UPDATE oportunidades_acoes SET observacao='Observação antes da 148' WHERE empresa_id=$1 AND contato_id=$2",[e,alvo.id]);
    const anon147=await anonimizarOportunidadesDaConversa(executor(c),e,'staging',await conversaDoTitular(),'5511999990011');
    assert.equal(anon147.anonimizados+anon147.revisar,1,JSON.stringify(anon147));
    assert.equal((await c.query("SELECT count(*)::int AS n FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2 AND observacao IS NOT NULL",[e,alvo.id])).rows[0].n,0);
    await c.query('ROLLBACK TO sem_coluna');
  } finally {await c.query('ROLLBACK');await encerrarDescartavel(c);}
});

test('Follow-up: revisar a ação aberta registra a troca de responsável e a mudança do rascunho no histórico; o MCP devolve a cópia oculta de um rascunho no limite',async t=>{
  if (!process.env.KIDMAIS_POSTGRES_DESCARTAVEL) return t.skip('Somente em cluster descartável.');
  const c=await conectarDescartavel();
  try {
    await c.query('BEGIN');
    const e=await empresa(c,'Buffet sintético histórico');
    const novoUsuario=async(nome:string)=>(await c.query("INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo) VALUES($1,$2,$3,'REPRESENTANTE_AUTORIZADO',true) RETURNING id::text",[randomUUID()+'@teste.invalid',nome,SENHA_FALSA])).rows[0].id as string;
    const u=await novoUsuario('Equipe A'), u2=await novoUsuario('Equipe B');
    const {sessao,membership}=await vincular(c,e,u,'REPRESENTANTE_AUTORIZADO');
    await vincular(c,e,u2,'REPRESENTANTE_AUTORIZADO');
    type Rota={GET:(r:unknown)=>Promise<Resposta>;POST:(r:unknown)=>Promise<Resposta>};
    const carregar=(nome:string)=>carregarComBanco('app/api/admin/'+nome+'/route.ts',c,()=>sessao) as Rota;
    const op=carregar('oportunidades'), fila=carregar('marketing/followup');
    async function post(rota:Rota,body:unknown,status=200) {
      const r=await rota.POST(pedido('http://127.0.0.1:3000/api/admin/teste',body)), j=await r.json();
      assert.equal(r.status,status,JSON.stringify(j));return j.data;
    }
    async function ler(){
      const r=await fila.GET(pedido('http://127.0.0.1:3000/api/admin/marketing/followup'));
      const j=await r.json();assert.equal(r.status,200,JSON.stringify(j));return j.data as {itens:ItemFila[];hoje:string};
    }
    const contato=await post(op,{acao:'registrar',nome:'Contato do histórico',telefone:'11999990021',canal:'TELEFONE',chave:randomUUID()});
    const alvo={tipo:'CONTATO' as const,id:contato!.id as string};
    const hoje=(await ler()).hoje;
    await post(op,{acao:'agendar',alvo,esperada:null,proxima:{tipo:'WhatsApp',data:hoje,responsavelId:u}});
    const acao=(await c.query<{id:string}>('SELECT id::text FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2 AND encerrada_em IS NULL',[e,alvo.id])).rows[0].id;
    const revisoes=async()=>(await c.query<{usuario_id:string;metadata:Record<string,unknown>;detalhe:string|null}>(
      "SELECT usuario_id::text,metadata,detalhe FROM eventos_historico_cliente WHERE entidade_id=$1 AND tipo_evento='OPORTUNIDADE_ACAO_REVISADA' ORDER BY criado_em,id",[alvo.id])).rows;
    const pelaFila=async(operacao:'revisar'|'adiar'|'concluir',rascunho:string,responsavelId:string)=>{
      const item=(await ler()).itens.find(i=>i.id===alvo.id)!;
      await post(fila,{operacao,alvo,rascunho,responsavelId,versao:item.versao,...(operacao==='adiar'?{data:'2099-01-01'}:{})});
    };
    // Troca de responsável (A → B) e rascunho novo pela fila: um registro, com autor, ação e troca; sem o texto do rascunho.
    await pelaFila('revisar','Texto sigiloso da equipe',u2);
    let r=await revisoes();
    assert.equal(r.length,1);
    assert.equal(r[0].usuario_id,u);
    assert.deepEqual(r[0].metadata,{acaoId:acao,responsavelAnteriorId:u,responsavelAlvoAnteriorId:u,responsavelId:u2,rascunhoAlterado:true});
    assert.equal(r[0].detalhe,null);
    assert.doesNotMatch(JSON.stringify(r[0]),/sigiloso/,'o texto do rascunho fica só no campo próprio');
    assert.equal((await c.query('SELECT responsavel_id::text AS r FROM marketing_contatos WHERE id=$1',[alvo.id])).rows[0].r,u2);
    // Salvar de novo sem mudar nada não cria registro; só o rascunho mudando cria, sem troca de responsável.
    await pelaFila('revisar','Texto sigiloso da equipe',u2);
    assert.equal((await revisoes()).length,1,'sem mudança, sem registro');
    await pelaFila('revisar','Outro texto',u2);
    r=await revisoes();
    assert.equal(r.length,2);
    // Tudo roda numa transação só: criado_em (now()) empata e o id é aleatório, então a ordem não serve; acha pelo conteúdo.
    const segunda=r.find(x=>x.metadata.responsavelAnteriorId===u2);
    assert.ok(segunda,JSON.stringify(r));
    assert.deepEqual(segunda.metadata,{acaoId:acao,responsavelAnteriorId:u2,responsavelAlvoAnteriorId:u2,responsavelId:u2,rascunhoAlterado:true});

    // MCP: original no limite (1000) com um telefone; a cópia oculta que o assistente lê passa de 1000.
    const {followupNoTenant}=carregarComBanco('lib/integracoes/mcp/followup-tenant.ts',c,()=>sessao) as typeof import('../integracoes/mcp/followup-tenant.ts');
    const {atualizarSchema,atualizarMcpSchema}=await import('./modelo.ts');
    const tenant={empresaComprovada:e,usuarioId:u,membershipId:membership,papelAtual:sessao.papel};
    const original='a'.repeat(991)+' 34567890';
    assert.equal(original.length,1000);
    await pelaFila('revisar',original,u2);
    const antesMcp=(await revisoes()).length;
    const lerMcp=async()=>{
      const lido=await followupNoTenant(executor(c),tenant,false,{}) as {itens:Array<{id:string;rascunho:string|null;versao:string}>};
      return lido.itens.find(i=>i.id===alvo.id)!;
    };
    const visto=await lerMcp();
    assert.match(visto.rascunho!,/\[número omitido\]$/);
    assert.ok(visto.rascunho!.length>1000,'a cópia oculta passa do limite');
    const entrada=(operacao:'revisar'|'adiar'|'concluir',versao:string)=>({operacao,alvo,rascunho:visto.rascunho,responsavelId:u2,versao,...(operacao==='adiar'?{data:'2099-01-01'}:{})});
    assert.equal(atualizarSchema.safeParse(entrada('revisar',visto.versao)).success,false,'o painel continua com 1000');
    assert.equal(atualizarMcpSchema.safeParse(entrada('revisar',visto.versao)).success,true,'o MCP aceita a cópia que leu');
    assert.equal(atualizarMcpSchema.safeParse({...entrada('revisar',visto.versao),extra:1}).success,false,'entrada estrita');
    const rascunhoAberto=async()=>(await c.query<{id:string;r:string|null}>('SELECT id::text,rascunho_followup AS r FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2 AND encerrada_em IS NULL',[e,alvo.id])).rows[0];
    // Revisar devolvendo a cópia: mantém o original, nada muda, sem registro.
    await followupNoTenant(executor(c),tenant,true,entrada('revisar',visto.versao));
    assert.equal((await rascunhoAberto()).r,original);
    assert.equal((await revisoes()).length,antesMcp);
    // Texto novo acima de 1000 (sem marca): recusado, nada muda.
    await c.query('SAVEPOINT longo');
    await assert.rejects(followupNoTenant(executor(c),tenant,true,{...entrada('revisar',(await lerMcp()).versao),rascunho:'b'.repeat(1001)}),
      (x:unknown)=>(x as {code?:string}).code==='RASCUNHO_LONGO');
    await c.query('ROLLBACK TO longo');
    assert.equal((await rascunhoAberto()).r,original);
    // Texto novo com marca de dado oculto: recusado.
    await c.query('SAVEPOINT marca');
    await assert.rejects(followupNoTenant(executor(c),tenant,true,{...entrada('revisar',(await lerMcp()).versao),rascunho:'Ligar no [número omitido]'}),/dados ocultos/);
    await c.query('ROLLBACK TO marca');
    // Rodada 3 do Astra (varredura): o responsável que perdeu o acesso não volta ao assistente como se valesse; com ele a
    // escrita seria recusada. O cartão sai com null e a gravação com quem tem acesso (o usuarioId da consulta) funciona.
    await c.query('SAVEPOINT exmembro');
    assert.equal((await followupNoTenant(executor(c),tenant,false,{}) as {itens:Array<{id:string;responsavelId:string|null}>}).itens.find(i=>i.id===alvo.id)!.responsavelId,u2,'controle: com acesso, sai');
    await c.query('UPDATE usuarios_administrativos SET ativo=false WHERE id=$1',[u2]);
    const lidoSemAcesso=await followupNoTenant(executor(c),tenant,false,{}) as {usuarioId:string;itens:Array<{id:string;responsavelId:string|null;versao:string}>};
    const semAcesso=lidoSemAcesso.itens.find(i=>i.id===alvo.id)!;
    assert.equal(semAcesso.responsavelId,null,'o ex-membro não sai como responsável');
    await assert.rejects(followupNoTenant(executor(c),tenant,true,entrada('revisar',semAcesso.versao)),/Responsável indisponível/);
    await followupNoTenant(executor(c),tenant,true,{...entrada('revisar',semAcesso.versao),responsavelId:lidoSemAcesso.usuarioId});
    assert.equal((await c.query('SELECT responsavel_id::text AS r FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2 AND encerrada_em IS NULL',[e,alvo.id])).rows[0].r,u,'gravou na ação com quem tem acesso');
    assert.equal((await c.query('SELECT responsavel_id::text AS r FROM marketing_contatos WHERE id=$1',[alvo.id])).rows[0].r,u2,'Astra r7: pelo MCP, o responsável do contato não muda');
    await c.query('ROLLBACK TO exmembro');
    // Astra r7: revisar pelo MCP com outro responsável elegível troca só o da ação; o do contato fica. O histórico registra
    // a troca da ação. Depois, pelo painel, a mesma troca continua levando o contato junto.
    await c.query('SAVEPOINT soacao');
    const responsaveis=async()=>(await c.query<{acao:string;contato:string}>(`SELECT a.responsavel_id::text AS acao,k.responsavel_id::text AS contato
      FROM oportunidades_acoes a JOIN marketing_contatos k ON k.id=a.contato_id WHERE a.empresa_id=$1 AND a.contato_id=$2 AND a.encerrada_em IS NULL`,[e,alvo.id])).rows[0];
    assert.deepEqual(await responsaveis(),{acao:u2,contato:u2});
    const revisoesAntes=(await revisoes()).length;
    const versaoPainelAntes=(await ler()).itens.find(i=>i.id===alvo.id)!.versao;
    await followupNoTenant(executor(c),tenant,true,{...entrada('revisar',(await lerMcp()).versao),responsavelId:u});
    assert.deepEqual(await responsaveis(),{acao:u,contato:u2},'MCP: só a ação muda de responsável');
    const pelaMcp=(await revisoes()).find(x=>x.metadata.responsavelAnteriorId===u2&&x.metadata.responsavelId===u);
    assert.deepEqual(pelaMcp?.metadata,{acaoId:(await rascunhoAberto()).id,responsavelAnteriorId:u2,responsavelAlvoAnteriorId:u2,responsavelId:u,rascunhoAlterado:false});
    assert.equal((await revisoes()).length,revisoesAntes+1);
    // Astra r8 (versão): a troca só da ação pelo MCP, com o rascunho mantido, muda a versão; o painel aberto antes dela
    // recebe 409 ao salvar e nada muda.
    const noPainel=(await ler()).itens.find(i=>i.id===alvo.id)!;
    assert.notEqual(noPainel.versao,versaoPainelAntes,'a troca só da ação muda a versão');
    await c.query('SAVEPOINT obsoleta');
    await post(fila,{operacao:'revisar',alvo,rascunho:original,responsavelId:u2,versao:versaoPainelAntes},409);
    await c.query('ROLLBACK TO obsoleta');
    assert.deepEqual(await responsaveis(),{acao:u,contato:u2},'a gravação com a versão anterior não devolve a ação');
    // Astra r8 (decisão de Felipe): com ação aberta, a fila mostra o responsável da AÇÃO, no painel (campo exibido e valor
    // inicial do seletor) e no MCP. Salvar pelo painel sem mexer no seletor mantém o novo, e o painel leva o contato junto.
    assert.deepEqual([noPainel.responsavelId,noPainel.responsavel],[u,'Equipe A'],'painel: o responsável da ação');
    assert.equal((await followupNoTenant(executor(c),tenant,false,{}) as {itens:Array<{id:string;responsavelId:string|null}>}).itens.find(i=>i.id===alvo.id)!.responsavelId,u,'MCP: o responsável da ação');
    await c.query('SAVEPOINT ciclo');
    await post(fila,{operacao:'revisar',alvo,rascunho:original,responsavelId:noPainel.responsavelId,versao:noPainel.versao});
    assert.deepEqual(await responsaveis(),{acao:u,contato:u},'painel sem mexer no seletor: mantém o novo na ação e leva o contato');
    await c.query('ROLLBACK TO ciclo');
    // Adiar pelo MCP com outro responsável: a ação nova nasce com ele, o contato fica.
    await followupNoTenant(executor(c),tenant,true,{...entrada('adiar',(await lerMcp()).versao),responsavelId:u});
    assert.deepEqual(await responsaveis(),{acao:u,contato:u2},'MCP adiar: a nova ação com o informado, o contato igual');
    await c.query('ROLLBACK TO soacao');
    await c.query('SAVEPOINT painel');
    await pelaFila('revisar',original,u);
    assert.deepEqual(await responsaveis(),{acao:u,contato:u},'painel: a ação e o contato mudam juntos, como antes');
    await c.query('ROLLBACK TO painel');
    // Adiar devolvendo a cópia: a nova ação nasce com o original.
    const antesAdiar=(await rascunhoAberto()).id;
    await followupNoTenant(executor(c),tenant,true,entrada('adiar',(await lerMcp()).versao));
    const adiada=await rascunhoAberto();
    assert.notEqual(adiada.id,antesAdiar);
    assert.equal(adiada.r,original);
    // Concluir devolvendo a cópia (a ação adiada saiu da fila de hoje: volta para hoje pela tela, que leva o rascunho).
    await post(op,{acao:'agendar',alvo,esperada:adiada.id,proxima:{tipo:'WhatsApp',data:hoje,responsavelId:u2}});
    const reaberta=await rascunhoAberto();
    assert.equal(reaberta.r,original);
    await followupNoTenant(executor(c),tenant,true,entrada('concluir',(await lerMcp()).versao));
    const feita=(await c.query<{resultado:string;r:string}>('SELECT resultado,rascunho_followup AS r FROM oportunidades_acoes WHERE id=$1',[reaberta.id])).rows[0];
    assert.deepEqual(feita,{resultado:'FEITA',r:original});
  } finally {await c.query('ROLLBACK');await encerrarDescartavel(c);}
});

test('Follow-up: o MCP não cria nem vincula cliente; cartão sem cliente é recusado no revisar, adiar e concluir e o painel continua vinculando',async t=>{
  if (!process.env.KIDMAIS_POSTGRES_DESCARTAVEL) return t.skip('Somente em cluster descartável.');
  const c=await conectarDescartavel();
  try {
    await c.query('BEGIN');
    const e=await empresa(c,'Buffet sintético sem cliente');
    const u=(await c.query("INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo) VALUES($1,'Equipe teste',$2,'REPRESENTANTE_AUTORIZADO',true) RETURNING id::text",[randomUUID()+'@teste.invalid',SENHA_FALSA])).rows[0].id as string;
    const {sessao,membership}=await vincular(c,e,u,'REPRESENTANTE_AUTORIZADO');
    type Rota={GET:(r:unknown)=>Promise<Resposta>;POST:(r:unknown)=>Promise<Resposta>};
    const op=carregarComBanco('app/api/admin/oportunidades/route.ts',c,()=>sessao) as Rota;
    const r=await op.POST(pedido('http://127.0.0.1:3000/api/admin/teste',{acao:'registrar',nome:'Contato sem cliente',telefone:'11999990031',canal:'TELEFONE',chave:randomUUID()}));
    const contato=(await r.json()).data as {id:string};
    assert.equal(r.status,200);
    // Ação de hoje gravada direto (como a do Wall-e): o cartão entra na fila sem cliente vinculado.
    await c.query("UPDATE marketing_contatos SET cliente_id=NULL,vinculo_cliente='SEM_CLIENTE' WHERE id=$1",[contato.id]);
    await c.query("INSERT INTO oportunidades_acoes(empresa_id,contato_id,responsavel_id,tipo,data,criada_por) VALUES($1,$2,$3,'WhatsApp',(now() AT TIME ZONE 'America/Sao_Paulo')::date,$3)",[e,contato.id,u]);
    const alvo={tipo:'CONTATO' as const,id:contato.id};
    const {followupNoTenant}=carregarComBanco('lib/integracoes/mcp/followup-tenant.ts',c,()=>sessao) as typeof import('../integracoes/mcp/followup-tenant.ts');
    const tenant={empresaComprovada:e,usuarioId:u,membershipId:membership,papelAtual:sessao.papel};
    type ItemMcp={id:string;rascunho:string|null;versao:string;semCliente:boolean};
    const lerMcp=async()=>((await followupNoTenant(executor(c),tenant,false,{}) as {itens:ItemMcp[]}).itens.find(i=>i.id===alvo.id)!);
    const contagem=async()=>(await c.query<{cl:number;vinculo:string|null}>(
      'SELECT (SELECT count(*)::int FROM clientes WHERE empresa_id=$1) AS cl,(SELECT cliente_id::text FROM marketing_contatos WHERE id=$2) AS vinculo',[e,alvo.id])).rows[0];
    const acoes=async()=>(await c.query<{id:string;resultado:string|null;r:string|null}>('SELECT id::text,resultado,rascunho_followup AS r FROM oportunidades_acoes WHERE contato_id=$1 ORDER BY id',[alvo.id])).rows;
    const visto=await lerMcp();
    assert.equal(visto.semCliente,true,'a listagem indica o cartão sem cliente');
    const antes=await contagem(), acoesAntes=await acoes();
    assert.equal(antes.vinculo,null);
    for (const operacao of ['revisar','adiar','concluir'] as const) {
      await c.query('SAVEPOINT sem_cliente');
      await assert.rejects(followupNoTenant(executor(c),tenant,true,{operacao,alvo,rascunho:'Rascunho pelo assistente',responsavelId:u,versao:visto.versao,...(operacao==='adiar'?{data:'2099-01-01'}:{})}),
        (x:unknown)=>(x as {code?:string;status?:number}).code==='OPORTUNIDADE_SEM_CLIENTE' && /Vincule o cliente no painel/.test(String((x as Error).message)),operacao);
      await c.query('RELEASE SAVEPOINT sem_cliente');
      assert.deepEqual(await contagem(),antes,operacao+': nenhum cliente criado nem vinculado');
      assert.deepEqual(await acoes(),acoesAntes,operacao+': nenhuma ação alterada');
    }
    // O painel continua vinculando (comportamento atual) e, com o cliente vinculado, o MCP volta a gravar.
    const hoje=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
    const painel=await op.POST(pedido('http://127.0.0.1:3000/api/admin/teste',{acao:'agendar',alvo,esperada:acoesAntes[0].id,proxima:{tipo:'WhatsApp',data:hoje,responsavelId:u}}));
    const corpoPainel=await painel.json();
    assert.equal(painel.status,200,JSON.stringify(corpoPainel));
    const vinculado=await contagem();
    assert.notEqual(vinculado.vinculo,null,'o painel vinculou o cliente');
    const comCliente=await lerMcp();
    assert.equal(comCliente.semCliente,false);
    await followupNoTenant(executor(c),tenant,true,{operacao:'revisar',alvo,rascunho:'Rascunho pelo assistente',responsavelId:u,versao:comCliente.versao});
    assert.equal((await c.query<{r:string}>('SELECT rascunho_followup AS r FROM oportunidades_acoes WHERE contato_id=$1 AND encerrada_em IS NULL',[alvo.id])).rows[0].r,'Rascunho pelo assistente');
    assert.deepEqual(await contagem(),vinculado,'o MCP não mexe no cadastro');
  } finally {await c.query('ROLLBACK');await encerrarDescartavel(c);}
});

test('Follow-up: UUID em maiúsculas (assistente ou painel) acha o mesmo cartão e não vira troca de responsável',async t=>{
  if (!process.env.KIDMAIS_POSTGRES_DESCARTAVEL) return t.skip('Somente em cluster descartável.');
  const c=await conectarDescartavel();
  try {
    await c.query('BEGIN');
    const e=await empresa(c,'Buffet sintético maiúsculas');
    // UUIDs com letra por construção (um UUID só com dígitos é igual em maiúsculas e não exercitaria nada): o do responsável é
    // informado no INSERT; o do contato é sorteado pelo servidor, então registra-se outro até sair um com letra.
    const u=(await c.query("INSERT INTO usuarios_administrativos(id,email,nome,senha_hash,papel,ativo) VALUES($3,$1,'Equipe teste',$2,'REPRESENTANTE_AUTORIZADO',true) RETURNING id::text",[randomUUID()+'@teste.invalid',SENHA_FALSA,'a'+randomUUID().slice(1)])).rows[0].id as string;
    const {sessao,membership}=await vincular(c,e,u,'REPRESENTANTE_AUTORIZADO');
    type Rota={GET:(r:unknown)=>Promise<Resposta>;POST:(r:unknown)=>Promise<Resposta>};
    const carregar=(nome:string)=>carregarComBanco('app/api/admin/'+nome+'/route.ts',c,()=>sessao) as Rota;
    const op=carregar('oportunidades'), fila=carregar('marketing/followup');
    const post=async(rota:Rota,body:unknown)=>{
      const r=await rota.POST(pedido('http://127.0.0.1:3000/api/admin/teste',body)), j=await r.json();
      assert.equal(r.status,200,JSON.stringify(j));return j.data;
    };
    let id='';
    for (let n=0; !/[a-f]/.test(id); n++)
      id=(await post(op,{acao:'registrar',nome:'Contato em maiúsculas',telefone:'119999901'+String(n).padStart(2,'0'),canal:'TELEFONE',chave:randomUUID()}))!.id as string;
    assert.notEqual(id.toUpperCase(),id,'o id tem letras');
    assert.notEqual(u.toUpperCase(),u,'o responsável tem letras');
    const hoje=(await (await fila.GET(pedido('http://127.0.0.1:3000/api/admin/marketing/followup'))).json()).data!.hoje as string;
    await post(op,{acao:'agendar',alvo:{tipo:'CONTATO',id},esperada:null,proxima:{tipo:'WhatsApp',data:hoje,responsavelId:u}});
    const {followupNoTenant}=carregarComBanco('lib/integracoes/mcp/followup-tenant.ts',c,()=>sessao) as typeof import('../integracoes/mcp/followup-tenant.ts');
    const tenant={empresaComprovada:e,usuarioId:u,membershipId:membership,papelAtual:sessao.papel};
    const lerMcp=async()=>((await followupNoTenant(executor(c),tenant,false,{}) as {itens:Array<{id:string;versao:string}>}).itens.find(i=>i.id===id)!);
    const revisoes=async()=>(await c.query<{metadata:Record<string,unknown>}>(
      "SELECT metadata FROM eventos_historico_cliente WHERE entidade_id=$1 AND tipo_evento='OPORTUNIDADE_ACAO_REVISADA'",[id])).rows;
    const aberta=async()=>(await c.query<{id:string;responsavel:string;rascunho:string|null}>(
      'SELECT id::text,responsavel_id::text AS responsavel,rascunho_followup AS rascunho FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2 AND encerrada_em IS NULL',[e,id])).rows;
    const maiusculas={alvo:{tipo:'CONTATO' as const,id:id.toUpperCase()},responsavelId:u.toUpperCase()};
    // Assistente, sem mudar nada: antes da correção o cartão "não existia" na fila (409 falso).
    const acaoAntes=await aberta();
    assert.deepEqual(await followupNoTenant(executor(c),tenant,true,{operacao:'revisar',...maiusculas,rascunho:null,versao:(await lerMcp()).versao}),{registrada:true});
    assert.deepEqual(await aberta(),acaoAntes,'mesma ação, mesmo responsável (em minúsculas no banco)');
    assert.equal((await revisoes()).length,0,'mesmo responsável em maiúsculas não é troca: nada no histórico');
    // Assistente, com rascunho novo: um registro, sem troca fictícia de responsável.
    await followupNoTenant(executor(c),tenant,true,{operacao:'revisar',...maiusculas,rascunho:'Rascunho do assistente',versao:(await lerMcp()).versao});
    const r=await revisoes();
    assert.equal(r.length,1);
    assert.deepEqual(r[0].metadata,{acaoId:acaoAntes[0].id,responsavelAnteriorId:u,responsavelAlvoAnteriorId:u,responsavelId:u,rascunhoAlterado:true});
    // Painel: a mesma entrada em maiúsculas pela rota.
    await post(fila,{operacao:'revisar',...maiusculas,rascunho:'Rascunho do assistente',versao:(await lerMcp()).versao});
    assert.equal((await revisoes()).length,1,'sem mudança, sem registro');
    // Adiar em maiúsculas cria a ação substituta do mesmo cartão, com o responsável gravado em minúsculas.
    await followupNoTenant(executor(c),tenant,true,{operacao:'adiar',data:'2099-01-01',...maiusculas,rascunho:null,versao:(await lerMcp()).versao});
    const adiada=await aberta();
    assert.equal(adiada.length,1);
    assert.notEqual(adiada[0].id,acaoAntes[0].id);
    assert.deepEqual([adiada[0].responsavel,adiada[0].rascunho],[u,'Rascunho do assistente']);
  } finally {await c.query('ROLLBACK');await encerrarDescartavel(c);}
});
