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
    const contato=await post(op,{acao:'registrar',nome:'Contato remarcado',telefone:'11999990011',canal:'TELEFONE',chave:randomUUID()});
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
    // Banco sem a 148 (sem a coluna): remarcar pela tela funciona como antes.
    await c.query('SAVEPOINT sem_coluna');
    await c.query('ALTER TABLE oportunidades_acoes DROP COLUMN rascunho_followup');
    await tela('agendar',a7.id);
    const a8=(await c.query<{id:string}>('SELECT id::text FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2 AND encerrada_em IS NULL',[e,alvo.id])).rows[0];
    assert.ok(a8 && a8.id!==a7.id);
    assert.equal((await c.query('SELECT resultado FROM oportunidades_acoes WHERE id=$1',[a7.id])).rows[0].resultado,'SUBSTITUIDA');
    await c.query('ROLLBACK TO sem_coluna');
  } finally {await c.query('ROLLBACK');await encerrarDescartavel(c);}
});
