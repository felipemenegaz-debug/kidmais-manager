import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { carregarComponente } from '../../../components/admin/teste-componente.ts';
import * as core from './core.ts';
import * as transporte from './transporte.ts';
import * as arquivos from './arquivos.ts';
import * as multiempresa from './multiempresa.ts';
import * as avisoEquipe from './aviso-equipe.ts';
import * as motivoFalha from './motivo-falha.ts';
import * as oportunidade from './walle/oportunidade.ts';
import * as campanhaWallE from './walle/campanha.ts';
import * as perguntaOrigem from './walle/pergunta-origem.ts';
import type { Conversa, Mensagem } from './service.ts';
import type { DependenciasWorker } from './worker.ts';

const agora = new Date();
const conversa: Conversa = {id:'c',empresa_id:'e',ambiente:'staging',contato:'5561999999999',estado:'IA',responsavel_id:null,nao_contatar:false,versao:3,ultima_entrada_em:agora.toISOString(),interesse:{data:null,convidados:null}};
const mensagem: Mensagem = {id:'m',conversa_id:'c',empresa_id:'e',ambiente:'staging',direcao:'SAIDA',origem_id:'entrada',autor_usuario_id:null,texto:'Resposta aprovada',estado:'PENDENTE',versao_conversa:3,criada_em:agora.toISOString()};
const modoRegras={ativo:false}; const audioLigado={ativo:true}; const com144={ativo:true}; const com082={ativo:false}; const outraOpera={ativo:false}; let limpezas=0; const capturasDoFunil:string[]=[]; const correlacoes:string[]=[];
type Cfg = {ativo:boolean;nome:string;perguntas:{id:string;pergunta:string;resposta:string}[];limites:{respostasPor24h:number}};
const RELEITURA_ESTADO = "SELECT m.estado,to_jsonb(m)->>'motivo_cancelamento' AS motivo FROM whatsapp_atendimento_mensagens m WHERE m.id=$1 FOR UPDATE";
const { existeEntradaPosteriorTratada } = carregarComponente('lib/whatsapp/atendimento/service.ts', {
  'node:crypto': {}, '../../db/postgres.ts': {}, '../../saas/provar-tenant.ts': {},
  './configuracao.ts': {}, './teto-mensal.ts': {}, './core.ts': {}, './arquivos.ts': {}, './aviso-equipe.ts': {},
  './walle/entendimento.ts': {}, '../../satisfacao/supressao.ts': {}, '../../marketing/automacoes/preferencias.ts': {}, './multiempresa.ts': {}, './origem-chegada.ts': {}, '../../marketing/protocolo-whatsapp.ts': {},
}).modulo as typeof import('./service.ts');
function carregar(consulta: (sql: string, args?: unknown[]) => Promise<{rows: unknown[]}>, ativo=true, permitido=true, limite=20, cfg?: (travar:boolean)=>Cfg|null) {
  const query = async (sql: string, args?: unknown[]) => { const r = await consulta(sql, args); return sql === RELEITURA_ESTADO && !r.rows.length ? { rows: [{ estado: 'PROCESSANDO' }] } : r; };
  return carregarComponente('lib/whatsapp/atendimento/worker.ts', {
    '../../db/postgres.ts':{db:()=>({query}),withTransaction:async(fn:(tx:unknown)=>unknown)=>fn({query})},
    './configuracao.ts':{entendimentoSoRegras:()=>modoRegras.ativo,ambienteAtendimento:()=> 'staging',empresaPiloto:()=> 'e',atendimentoAtivo:()=>ativo,contatoPermitido:()=>permitido,origemMidia:()=>null,audioAtivo:()=>audioLigado.ativo},
    './arquivos.ts':arquivos,
    // Wall-e A1: outraOpera simula outra empresa habilitada (MULTI) sem montar a 117; fora disso, a regra real.
    './multiempresa.ts':{...multiempresa,empresaOperaAtendimento:(...a:Parameters<typeof multiempresa.empresaOperaAtendimento>)=>outraOpera.ativo?Promise.resolve(true):multiempresa.empresaOperaAtendimento(...a)}, './aviso-equipe.ts': avisoEquipe,
    './core.ts':core,
    './motivo-falha.ts':motivoFalha,
    // Wall-e A1: download do áudio sempre simulado (rede proibida); provas do áudio em lib/ia-persistencia/audio-transcrito.postgres.test.ts.
    './midia-meta.ts':{AudioIndisponivel:class extends Error{},baixarAudioDaEmpresa:async()=>{throw Error('rede real proibida no teste');}},
    // 3b: teto mensal da Meta fora do alcance destas unidades (provado no PostgreSQL em teto-mensal.postgres.test.ts).
    './teto-mensal.ts':{tetoDoMes:async()=>null,contaNoTeto:()=>false,reservarConsumo:async()=>true,tetoMensal:()=>1000},
    // Wall-e 1a: a captura do funil ao fim do lote tem prova própria em PG; aqui só se registra que ela roda depois das tarefas.
    './walle/pergunta-origem.ts': { ...perguntaOrigem, perguntaDeOrigem: async () => null, respostaDeOrigem: async () => null },
    './walle/campanha.ts': {...campanhaWallE, contextoDaCampanha: async () => null}, './walle/oportunidade.ts':{...oportunidade,capturarOportunidadesPendentes:async(_t:unknown,ambiente:string)=>{capturasDoFunil.push(ambiente);return {capturas:0,adiadas:0,falhas:[],resultados:[]};}},
    './service.ts':{existeEntradaPosteriorTratada,encaminharAudioNaoTranscrito:async(tx:{query: (sql:string)=>Promise<unknown>})=>{await tx.query("UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'");},registroDaPausa:(texto:string,em:string)=>({motivo:'PARAR_A_CONFIRMAR',motivos:['PARAR_A_CONFIRMAR'],em,coletado:{data:null,turno:null,convidados:null,pacote:null,unidade:null,tema:null},enviados:[],pendentes:[],ultimaMensagem:texto.slice(0,500)}),configuracao:async(_tx:unknown,_e:string,travar=false)=>cfg?cfg(travar):({ativo:true,nome:'Kidmais',perguntas:[],limites:{respostasPor24h:limite}}),recuperarTrabalhosInterrompidos:async()=>{},limparStatusExpirados:async()=>{limpezas++;},correlacionarStatus:async(_tx:unknown,_e:string,_a:string,id:string)=>{correlacoes.push(id);},tem082:async()=>com082.ativo,tem144:async()=>com144.ativo,suprimirPesquisasDoContato:async()=>{},aplicarControlesDaRecepcao:async()=>false},
    './modelo.ts':{interpretarMensagem:async()=>{throw Error('modelo real proibido no teste');}},
    // Funções puras reais (montagem do conteúdo); a rede continua proibida.
    './transporte.ts':{...transporte,enviarMensagem:async()=>{throw Error('rede real proibida no teste');}},
  }).modulo as {
    mensagemAindaValida(m:Mensagem,c:Conversa,agora?:Date):boolean;
    processarAtendimento(deps: DependenciasWorker):Promise<string>;
    processarLote(deps: {interpretar:()=>Promise<core.Interpretacao>;enviar:()=>Promise<string>},opcoes?:{maxTarefas?:number;prazoMs?:number;relogio?:()=>number}):Promise<{estado:string;tarefas:number}>;
  };
}
test('tomada humana e revisão posterior invalidam resposta automática; novos eventos preservam mensagem do responsável',async()=>{
  const {mensagemAindaValida:valida}=carregar(async()=>({rows:[]}));
  assert.equal(valida(mensagem,conversa,agora),true);
  assert.equal(valida(mensagem,{...conversa,versao:4},agora),false);
  assert.equal(valida(mensagem,{...conversa,estado:'HUMANO',responsavel_id:'u'},agora),false);
  const manual={...mensagem,origem_id:null,autor_usuario_id:'u'};
  const humana={...conversa,estado:'HUMANO' as const,responsavel_id:'u',versao:8};
  assert.equal(valida(manual,humana,agora),true);
  assert.equal(valida({...manual,criada_em:new Date(agora.getTime()-24*3600000).toISOString()},humana,agora),false);
  assert.equal(valida(manual,{...humana,responsavel_id:'outro'},agora),false);
  assert.equal(valida(manual,{...humana,nao_contatar:true},agora),false);
  assert.equal(valida(manual,{...humana,ultima_entrada_em:new Date(agora.getTime()-24*3600000).toISOString()},agora),false);
  // Saída parada na fila além do prazo não sai mais (automática ou humana), mesmo com a janela aberta.
  const velha=new Date(agora.getTime()-16*60000).toISOString();
  assert.equal(valida({...mensagem,criada_em:velha},conversa,agora),false);
  assert.equal(valida({...manual,criada_em:velha},humana,agora),false);
  assert.equal(valida({...mensagem,criada_em:new Date(agora.getTime()-14*60000).toISOString()},conversa,agora),true);
});
test('automação desligada não consulta banco, modelo ou provedor',async()=>{
  const worker=carregar(async()=>{throw Error('banco proibido');},false);
  assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{throw Error('envio proibido');}}),'DESLIGADO');
});
test('assumir conversa entre reserva da tarefa e envio cancela resposta sem chamar provedor',async()=>{
  let leituras=0,envios=0; const estados:unknown[]=[];
  const worker=carregar(async(sql,args)=>{
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[mensagem]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[++leituras===1?conversa:{...conversa,estado:'HUMANO',responsavel_id:'u',versao:4}]};
    if(sql.includes("SET estado=$2")) estados.push(args?.[1]);
    return {rows:[]};
  });
  assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{envios++;return 'id';}}),'CANCELADA');
  assert.equal(envios,0); assert.deepEqual(estados,['PROCESSANDO','CANCELADA']);
});
// M2 (12/10): saída cancelada entre a reserva e a transação de envio (revogação, encerramento, expiração): nada é
// sobrescrito (nenhum ENVIANDO) e o provedor não é chamado.
test('M2: mensagem cancelada entre a reserva e o envio não volta a ENVIANDO nem chama o provedor',async()=>{
  let envios=0; const estados:unknown[]=[];
  const worker=carregar(async(sql,args)=>{
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[mensagem]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    if(sql===RELEITURA_ESTADO) return {rows:[{estado:'CANCELADA'}]};
    if(sql.includes('SET estado=$2')) estados.push(args?.[1]);
    return {rows:[]};
  });
  assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{envios++;return 'id';}}),'CANCELADA');
  assert.equal(envios,0); assert.deepEqual(estados,['PROCESSANDO'],'só a reserva gravou estado; o envio não sobrescreveu o cancelamento');
});
test('timeout do provedor marca entrega incerta e não tenta enviar novamente',async()=>{
  let envios=0; const comandos:string[]=[];
  const worker=carregar(async(sql)=>{
    comandos.push(sql);
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[mensagem]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    return {rows:[]};
  });
  assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{envios++;throw Error('timeout');}}),'ENCAMINHADA');
  assert.equal(envios,1); assert(comandos.some(sql=>sql.includes("THEN 'INCERTO'"))); assert(comandos.some(sql=>sql.includes("estado='AGUARDANDO_HUMANO'")));
});
test('orçamento esgotado ou modelo indisponível: equipe assume e o contato recebe só o texto fixo de encaminhamento',async()=>{
  const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'Qual o horário de vocês?'};
  let envios=0; const comandos:{sql:string;args?:unknown[]}[]=[];
  const worker=carregar(async(sql,args)=>{
    comandos.push({sql,args});
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[entrada]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    return {rows:[]};
  });
  assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('ATENDIMENTO_MODELO_INDISPONIVEL');},enviar:async()=>{envios++;return 'id';}}),'ENCAMINHADA');
  assert.equal(envios,0);
  assert.deepEqual(comandos.find(c=>c.sql.includes("SET estado=$2 WHERE id=$1 AND estado='PROCESSANDO'"))?.args,['m','FALHOU']);
  assert.deepEqual(comandos.find(c=>c.sql.includes("SET estado='AGUARDANDO_HUMANO',versao=$2"))?.args,['c',4]);
  const fixa=comandos.find(c=>c.sql.includes("'SAIDA',$5,'PENDENTE',$6"));
  assert.deepEqual(fixa?.args,['c','e','staging','m',core.MENSAGEM_ENCAMINHAMENTO,4],'só o texto fixo, na nova versão da conversa');
});
test('Astra r3 (R-5, P2-2): sem direito comercial, a piloto não chama o modelo na fase B',async()=>{
  const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'Qual o horário de vocês?'};
  let modelo=0,envios=0; const consultados:string[]=[]; const comandos:{sql:string;args?:unknown[]}[]=[];
  const worker=carregar(async(sql,args)=>{
    comandos.push({sql,args});
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[entrada]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    return {rows:[]};
  });
  const deps={interpretar:async()=>{modelo++;return {intencao:'OUTRO' as const,perguntaId:null,data:null,convidados:null};},enviar:async()=>{envios++;return 'id';},direitoModelo:async(empresa:string)=>{consultados.push(empresa);return false;}};
  assert.equal(await worker.processarAtendimento(deps),'ENCAMINHADA');
  assert.equal(modelo,0,'sem direito: modelo não chamado');
  assert.deepEqual(consultados,['e'],'a piloto (e) também passa pelo direito comercial');
  assert.equal(envios,0);
  const fixa=comandos.find(c=>c.sql.includes("'SAIDA',$5,'PENDENTE',$6"));
  assert.equal(fixa?.args?.[4],core.MENSAGEM_ENCAMINHAMENTO,'segue o caminho fixo de encaminhamento');
});
test('Astra r3 (R-5, P2-2): com direito comercial, a piloto segue chamando o modelo na fase B',async()=>{
  const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'Qual o horário de vocês?'};
  let modelo=0;
  const worker=carregar(async(sql)=>{
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[entrada]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    return {rows:[]};
  });
  await worker.processarAtendimento({interpretar:async()=>{modelo++;return {intencao:'OUTRO' as const,perguntaId:null,data:null,convidados:null};},enviar:async()=>'id',direitoModelo:async()=>true});
  assert.equal(modelo,1,'com direito: modelo chamado');
});
test('falha do modelo depois que um atendente assumiu não cria mensagem automática',async()=>{
  const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'Quanto custa?'};
  let leituras=0; const comandos:{sql:string;args?:unknown[]}[]=[];
  const worker=carregar(async(sql,args)=>{
    comandos.push({sql,args});
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[entrada]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[++leituras===1?conversa:{...conversa,estado:'HUMANO',responsavel_id:'u',versao:4}]};
    return {rows:[]};
  });
  assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('timeout');},enviar:async()=>'id'}),'ENCAMINHADA');
  // 3b r3 (Astra r2, P3): o cancelamento pelo portão é um UPDATE próprio, antes da reserva do teto.
  assert.deepEqual(comandos.find(c=>c.sql.includes("SET estado='CANCELADA' WHERE id=$1 AND estado='PROCESSANDO'"))?.args,['m']);
  assert.equal(comandos.some(c=>c.sql.includes("SET estado=$2 WHERE id=$1 AND estado='PROCESSANDO'")),false,'nenhum estado final além do cancelamento');
  assert.equal(comandos.some(c=>c.sql.includes('INSERT INTO whatsapp_atendimento_mensagens')),false);
});
// M1 (diferença intencional): com o limite esgotado o encaminhamento é em SILÊNCIO — antes saía o texto fixo de
// encaminhamento (MENSAGEM_ENCAMINHAMENTO); agora nenhuma saída é criada.
test('limite de respostas em 24 h encaminha à equipe em silêncio, sem chamar o modelo nem criar o texto fixo',async()=>{
  const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'Mais uma pergunta'};
  let modelo=0; const comandos:{sql:string;args?:unknown[]}[]=[];
  const worker=carregar(async(sql,args)=>{
    comandos.push({sql,args});
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[entrada]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    if(sql.includes('SELECT count(*) AS n')) return {rows:[{n:'3'}]};
    return {rows:[]};
  },true,true,3);
  assert.equal(await worker.processarAtendimento({interpretar:async()=>{modelo++;return {intencao:'OUTRO' as const,perguntaId:null,data:null,convidados:null};},enviar:async()=>'id'}),'ENCAMINHADA');
  assert.equal(modelo,0);
  const contagem=comandos.find(c=>c.sql.includes('SELECT count(*) AS n'))!;
  assert.match(contagem.sql,/direcao='SAIDA' AND autor_usuario_id IS NULL AND estado<>'CANCELADA' AND criada_em > clock_timestamp\(\)-interval '24 hours'/);
  assert.ok(comandos.some(c=>/SET estado='PROCESSADA' WHERE id=\$1 AND estado IN \('PENDENTE','PROCESSANDO'\)/.test(c.sql)&&c.args?.[0]==='m'),'entrada PROCESSADA');
  assert.ok(comandos.some(c=>/SET estado='AGUARDANDO_HUMANO',versao=versao\+1/.test(c.sql)),'conversa à equipe');
  assert.ok(!comandos.some(c=>c.sql.includes('INSERT INTO whatsapp_atendimento_mensagens')),'nenhuma saída criada (nem o texto fixo)');
});
test('ordem: a resposta considera a entrada mais recente pelo horário do evento, mesmo que tenha chegado antes',async()=>{
  // "Oi" chegou por último (versão atual da conversa), mas o evento "Para 40 pessoas" é mais recente.
  const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'Oi',criada_em:new Date(agora.getTime()-60000).toISOString()};
  const comandos:{sql:string;args?:unknown[]}[]=[]; let pedido='';
  const worker=carregar(async(sql,args)=>{
    comandos.push({sql,args});
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[entrada]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    if(sql.includes('SELECT texto,')) return {rows:[{texto:'Para 40 pessoas'},{texto:'Oi'}]};
    return {rows:[]};
  });
  await worker.processarAtendimento({interpretar:async(_e:string,texto:string)=>{pedido=texto;return {intencao:'OUTRO' as const,perguntaId:null,data:null,convidados:null};},enviar:async()=>'id'} as never);
  const historico=comandos.find(c=>c.sql.includes('SELECT texto,'))!;
  assert.doesNotMatch(historico.sql,/criada_em<=/,'não corta entradas mais recentes que chegaram antes');
  assert.match(historico.sql,/ORDER BY criada_em DESC,id DESC LIMIT 8/);
  assert.deepEqual(JSON.parse(pedido).mensagens,['Oi','Para 40 pessoas']);
  assert.equal(JSON.parse(pedido).mensagemAtual,'Para 40 pessoas');
});
test('recusa do provedor termina FALHOU; timeout continua INCERTO; nenhum reenvio',async()=>{
  const casos=[['ATENDIMENTO_ENVIO_RECUSADO',true],['ATENDIMENTO_TRANSPORTE_NAO_CONFIGURADO',true],['ATENDIMENTO_RESULTADO_INCERTO',false]] as const;
  for (const [erro,naoEnviada] of casos) {
    let envios=0; const comandos:{sql:string;args?:unknown[]}[]=[];
    const worker=carregar(async(sql,args)=>{
      comandos.push({sql,args});
      if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
      if(sql.includes('SELECT m.*')) return {rows:[mensagem]};
      if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
      return {rows:[]};
    });
    assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{envios++;throw Error(erro);}}),'ENCAMINHADA');
    assert.equal(envios,1);
    assert.deepEqual(comandos.find(c=>c.sql.includes("THEN 'INCERTO'"))?.args,['m',naoEnviada],erro);
  }
});

test('lote esvazia a fila numa chamada: entrada e saída da mesma resposta sem esperar o próximo ciclo',async()=>{
  const fila=[{...mensagem,id:'entrada',direcao:'ENTRADA',origem_id:null,texto:'Onde fica?'},{...mensagem,id:'saida'}];
  let envios=0; limpezas=0; correlacoes.length=0; capturasDoFunil.length=0;
  const worker=carregar(async(sql)=>{
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) { const proxima=fila.shift(); return {rows:proxima?[proxima]:[]}; }
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    return {rows:[]};
  });
  const deps={interpretar:async()=>({intencao:'OUTRO' as const,perguntaId:null,data:null,convidados:null}),enviar:async()=>{envios++;return 'provedor-1';}};
  assert.deepEqual(await worker.processarLote(deps),{estado:'SEM_TAREFA',tarefas:2});
  assert.equal(envios,1); assert.equal(limpezas,1); assert.deepEqual(correlacoes,['provedor-1']);
  // Wall-e 1a: a captura do funil roda uma vez, depois das tarefas do lote, no ambiente do processo.
  assert.deepEqual(capturasDoFunil,['staging']);
});
test('lote para no limite de tarefas ou de tempo e devolve LIMITE para o worker chamar de novo',async()=>{
  const worker=carregar(async(sql)=>{
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[{...mensagem,versao_conversa:99}]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    return {rows:[]};
  });
  const deps={interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{throw Error('envio proibido');}};
  // Mensagens obsoletas são canceladas sem modelo nem envio e não encerram o lote.
  assert.deepEqual(await worker.processarLote(deps,{maxTarefas:3}),{estado:'LIMITE',tarefas:3});
  let t=0; assert.deepEqual(await worker.processarLote(deps,{prazoMs:10,relogio:()=>(t+=6)}),{estado:'LIMITE',tarefas:1});
  capturasDoFunil.length=0;
  assert.deepEqual(await carregar(async()=>{throw Error('banco proibido');},false).processarLote(deps),{estado:'DESLIGADO',tarefas:0});
  assert.deepEqual(capturasDoFunil,[],'atendimento desligado: sem captura do funil');
});
test('destino fora da lista permitida é cancelado antes do provedor',async()=>{
  let envios=0;
  const worker=carregar(async(sql)=>{
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[mensagem]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    return {rows:[]};
  },true,false);
  assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{envios++;return 'id';}}),'CANCELADA');
  assert.equal(envios,0);
});
test('entrada antiga que chega depois de uma mais recente já tratada vira só histórico: sem modelo e sem nova resposta',async()=>{
  const atrasada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'Oi',criada_em:new Date(agora.getTime()-60000).toISOString()};
  let modelo=0; const comandos:{sql:string;args?:unknown[]}[]=[];
  const worker=carregar(async(sql,args)=>{
    comandos.push({sql,args});
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[atrasada]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    if(sql.includes("criada_em>$3 AND estado IN ('PROCESSADA','FALHOU')")) return {rows:[{'?column?':1}]};
    return {rows:[]};
  });
  assert.equal(await worker.processarAtendimento({interpretar:async()=>{modelo++;return {intencao:'OUTRO' as const,perguntaId:null,data:null,convidados:null};},enviar:async()=>'id'}),'PROCESSADA');
  assert.equal(modelo,0);
  assert.deepEqual(comandos.find(c=>c.sql.includes("criada_em>$3 AND estado IN"))?.args,['c','e',atrasada.criada_em]);
  assert.equal(comandos.some(c=>c.sql.includes('INSERT INTO whatsapp_atendimento_mensagens')),false);
});
test('Wall-e A1: nota de voz atrasada após texto já tratado vira só histórico', async () => {
  for (const atrasoMinutos of [1, 16]) {
    const entradaAudio: Mensagem = {
      ...mensagem, direcao: 'ENTRADA', origem_id: null, texto: null, entrada_midia_tipo: 'AUDIO',
      entrada_midia_id: 'midia-1', criada_em: new Date(agora.getTime() - atrasoMinutos * 60_000).toISOString(),
    };
    let estadoMensagem = entradaAudio.estado;
    const comandos: string[] = [];
    const chamadas = { download: 0, transcricao: 0 };
    const worker = carregar(async (sql, args) => {
      comandos.push(sql);
      if (sql.includes('SELECT id FROM empresas')) return { rows: [{ id: 'e' }] };
      if (sql.includes('SELECT m.*')) return { rows: [entradaAudio] };
      if (sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return { rows: [conversa] };
      if (sql.includes("criada_em>$3 AND estado IN ('PROCESSADA','FALHOU')")) {
        assert.deepEqual(args, [conversa.id, conversa.empresa_id, entradaAudio.criada_em]);
        return { rows: [{ '?column?': 1 }] };
      }
      if (sql.startsWith("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA'")) {
        assert.deepEqual(args, [entradaAudio.id]);
        estadoMensagem = 'PROCESSADA';
      }
      if (sql.startsWith('SELECT estado,texto IS NULL AS vazia')) return { rows: [{ estado: 'PROCESSANDO', vazia: true }] };
      return { rows: [] };
    });
    const resultado = await worker.processarAtendimento({
      interpretar: null,
      enviar: async () => { throw new Error('envio proibido'); },
      direitoModelo: async () => true,
      baixarAudio: async () => { chamadas.download++; return { bytes: new Uint8Array([1]), mime: 'audio/ogg' }; },
      direitoAudio: async () => true,
      transcrever: async () => { chamadas.transcricao++; return { ok: false, causa: 'SEM_PRECO' }; },
    });
    assert.equal(resultado, 'PROCESSADA');
    assert.equal(estadoMensagem, 'PROCESSADA');
    assert.deepEqual(chamadas, { download: 0, transcricao: 0 });
    assert.ok(!comandos.some(sql => sql.startsWith('UPDATE whatsapp_atendimento_conversas')));
  }
});
test('outro worker com tarefa ativa na mesma conversa não encerra o lote como fila vazia',async()=>{
  let reservas=0;
  const worker=carregar(async(sql)=>{
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:reservas++<2?[mensagem]:[]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    if(sql.includes("WHERE conversa_id=$1 AND estado IN ('PROCESSANDO','ENVIANDO')")) return {rows:[{id:'outra'}]};
    return {rows:[]};
  });
  assert.deepEqual(await worker.processarLote({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{throw Error('envio proibido');}}),{estado:'SEM_TAREFA',tarefas:2});
});
test('histórico enviado ao modelo fica na sessão atual (24 h antes da última entrada)',async()=>{
  const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'Onde fica?'};
  const comandos:{sql:string;args?:unknown[]}[]=[];
  const worker=carregar(async(sql,args)=>{
    comandos.push({sql,args});
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[entrada]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    return {rows:[]};
  });
  await worker.processarAtendimento({interpretar:async()=>({intencao:'OUTRO' as const,perguntaId:null,data:null,convidados:null}),enviar:async()=>'id'});
  const historico=comandos.find(c=>c.sql.includes('SELECT texto,'))!;
  assert.match(historico.sql,/criada_em > \$3::timestamptz - interval '24 hours'/);
  assert.deepEqual(historico.args,['c','e',conversa.ultima_entrada_em]);
});

// Resposta publicada revogada (removida ou corrigida) não pode sair com o texto antigo.
const FAQ_ANTIGA='Endereço antigo revogado.', FAQ_NOVA='Endereço corrigido e aprovado.';
const comFaq=(resposta:string|null):Cfg=>({ativo:true,nome:'Kidmais',perguntas:resposta?[{id:'endereco',pergunta:'Onde fica?',resposta}]:[],limites:{respostasPor24h:20}});
for (const [caso,vigente,esperado] of [['corrigida',comFaq(FAQ_NOVA),FAQ_NOVA],['removida',comFaq(null),null]] as const) {
  test(`resposta publicada ${caso} durante a chamada ao modelo: a saída usa a configuração vigente, travada`,async()=>{
    const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'Onde fica?'};
    const comandos:{sql:string;args?:unknown[]}[]=[]; const leituras:boolean[]=[];
    const worker=carregar(async(sql,args)=>{
      comandos.push({sql,args});
      if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
      if(sql.includes('SELECT m.*')) return {rows:[entrada]};
      if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
      return {rows:[]};
    },true,true,20,travar=>{leituras.push(travar);return travar?vigente:comFaq(FAQ_ANTIGA);});
    assert.equal(await worker.processarAtendimento({interpretar:async()=>({intencao:'DUVIDA' as const,perguntaId:'endereco',data:null,convidados:null}),enviar:async()=>'id'}),'PROCESSADA');
    assert.ok(leituras.includes(true),'a gravação relê a configuração com trava');
    const saida=comandos.find(c=>c.sql.includes("'SAIDA',$5,'PENDENTE',$6"));
    assert.notEqual(saida?.args?.[4],FAQ_ANTIGA,'texto revogado não é gravado');
    if (esperado) assert.equal(saida?.args?.[4],esperado);
    else assert.doesNotMatch(String(saida?.args?.[4]),/Endereço/,'sem a resposta removida: mensagem padrão de encaminhamento');
  });
}
test('saída automática pendente gerada antes de a configuração mudar é cancelada sem chamar o provedor',async()=>{
  const pendente={...mensagem,texto:FAQ_ANTIGA};
  let envios=0; const comandos:{sql:string;args?:unknown[]}[]=[]; const leituras:boolean[]=[];
  const worker=carregar(async(sql,args)=>{
    comandos.push({sql,args});
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[pendente]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    if(sql.includes('c.atualizada_em > m.criada_em')) return {rows:[{'?column?':1}]};
    return {rows:[]};
  },true,true,20,travar=>{leituras.push(travar);return comFaq(null);});
  assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{envios++;return 'id';}}),'CANCELADA');
  assert.equal(envios,0,'texto revogado não chega ao provedor');
  assert.ok(leituras.includes(true));
  assert.deepEqual(comandos.find(c=>c.sql.includes('c.atualizada_em > m.criada_em'))?.args,['m','e','staging']);
  assert.deepEqual(comandos.filter(c=>c.sql.includes('SET estado=$2,iniciada_em')).map(c=>c.args?.[1]),['PROCESSANDO','CANCELADA'],'reservada e depois cancelada antes do envio');
  // A IA conduzia e a resposta seria enviada: a conversa vai para a equipe (nova versão invalida trabalho automático).
  assert.deepEqual(comandos.filter(c=>c.sql.includes("SET estado='AGUARDANDO_HUMANO',versao=versao+1")).map(c=>c.args),[['c']]);
});
test('mensagem humana e encaminhamento fixo não dependem das respostas publicadas: a revogação não os cancela',async()=>{
  for (const m of [{...mensagem,origem_id:null,autor_usuario_id:'u'},{...mensagem,texto:core.MENSAGEM_ENCAMINHAMENTO,fonte:{origem:'ENCAMINHAMENTO_FIXO'}}]) {
    let envios=0; const comandos:string[]=[];
    const conv=m.autor_usuario_id?{...conversa,estado:'HUMANO' as const,responsavel_id:'u'}:{...conversa,estado:'AGUARDANDO_HUMANO' as const};
    const worker=carregar(async(sql)=>{
      comandos.push(sql);
      if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
      if(sql.includes('SELECT m.*')) return {rows:[m]};
      if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conv]};
      if(sql.includes('FROM usuarios_administrativos')) return {rows:[{id:'u'}]};
      if(sql.includes('c.atualizada_em > m.criada_em')) return {rows:[{'?column?':1}]};
      return {rows:[]};
    });
    assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{envios++;return 'id';}}),'SUBMETIDA');
    assert.equal(envios,1);
    assert.equal(comandos.some(sql=>sql.includes('c.atualizada_em > m.criada_em')),false,'nem consulta a revogação');
  }
});

// Astra r3 (r4): o texto exato do encaminhamento SEM a origem gravada (FAQ da fase B, base sem a 082) passa pela revogação.
test('texto do encaminhamento sem origem gravada: a revogação é consultada e cancela',async()=>{
  let envios=0; const comandos:string[]=[];
  const worker=carregar(async(sql)=>{
    comandos.push(sql);
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[{...mensagem,texto:core.MENSAGEM_ENCAMINHAMENTO,fonte:null}]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[{...conversa,estado:'AGUARDANDO_HUMANO' as const}]};
    if(sql.includes('c.atualizada_em > m.criada_em')) return {rows:[{'?column?':1}]};
    return {rows:[]};
  });
  await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{envios++;return 'id';}});
  assert.equal(comandos.some(sql=>sql.includes('c.atualizada_em > m.criada_em')),true,'consulta a revogação');
  assert.equal(envios,0,'não sai');
});

test('saída revogada com a conversa já com a equipe: estado e responsável humanos são preservados',async()=>{
  for (const conv of [{...conversa,estado:'AGUARDANDO_HUMANO' as const},{...conversa,estado:'HUMANO' as const,responsavel_id:'u'},{...conversa,estado:'ENCERRADA' as const}]) {
    let envios=0; const comandos:string[]=[];
    const worker=carregar(async(sql)=>{
      comandos.push(sql);
      if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
      if(sql.includes('SELECT m.*')) return {rows:[{...mensagem,texto:FAQ_ANTIGA}]};
      if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conv]};
      if(sql.includes('c.atualizada_em > m.criada_em')) return {rows:[{'?column?':1}]};
      return {rows:[]};
    });
    assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{envios++;return 'id';}}),'CANCELADA',conv.estado);
    assert.equal(envios,0);
    assert.equal(comandos.some(sql=>sql.includes('UPDATE whatsapp_atendimento_conversas')),false,`${conv.estado}: conversa intocada`);
  }
});
test('saída inválida por outro motivo (entrada nova pendente) não é escalada pela revogação',async()=>{
  const comandos:string[]=[];
  const worker=carregar(async(sql)=>{
    comandos.push(sql);
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[{...mensagem,texto:FAQ_ANTIGA}]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[{...conversa,versao:4}]};
    if(sql.includes('c.atualizada_em > m.criada_em')) return {rows:[{'?column?':1}]};
    return {rows:[]};
  });
  assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>'id'}),'CANCELADA');
  assert.equal(comandos.some(sql=>sql.includes('UPDATE whatsapp_atendimento_conversas')),false,'a entrada nova segue para a IA');
});
test('configuração alterada depois da marcação ENVIANDO não retém o envio já iniciado (comportamento documentado)',async()=>{
  // A trava só cobre até o COMMIT que marca ENVIANDO; o POST ocorre depois. Uma alteração nesse intervalo não é
  // consultada de novo: a mensagem sai com o texto lido e termina SUBMETIDA.
  let alterada=false, envios=0; const comandos:string[]=[];
  const worker=carregar(async(sql)=>{
    comandos.push(sql);
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[{...mensagem,texto:FAQ_ANTIGA}]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    if(sql.includes('c.atualizada_em > m.criada_em')) return {rows:alterada?[{'?column?':1}]:[]};
    return {rows:[]};
  });
  assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{alterada=true;envios++;return 'gs-1';}}),'SUBMETIDA');
  assert.equal(envios,1);
  assert.equal(comandos.filter(sql=>sql.includes('c.atualizada_em > m.criada_em')).length,1,'revogação conferida uma vez, antes do POST');
  assert(comandos.some(sql=>sql.includes("SET estado='SUBMETIDA'")));
});

// 081: foto/vídeo do atendente saem pelo mesmo caminho (mesmas travas); o conteúdo vem da própria linha.
const midia = {...mensagem,origem_id:null,autor_usuario_id:'u',texto:'Salgados da casa',midia_tipo:'IMAGEM' as const,midia_url:'https://cdn.exemplo.test/salgados.jpg'};
function workerMidia(conv: Conversa, m: Mensagem = midia) {
  return carregar(async(sql)=>{
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[m]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conv]};
    if(sql.includes('FROM usuarios_administrativos')) return {rows:[{id:'u'}]};
    return {rows:[]};
  });
}
test('081: foto do atendente vai ao transporte como conteúdo IMAGEM (URL e legenda da linha), uma única vez',async()=>{
  const enviados: transporte.ConteudoSaida[]=[];
  const r=await workerMidia({...conversa,estado:'HUMANO',responsavel_id:'u'}).processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async(_c:string,conteudo:transporte.ConteudoSaida)=>{enviados.push(conteudo);return 'gs-midia';}} as never);
  assert.equal(r,'SUBMETIDA');
  assert.deepEqual(enviados,[{tipo:'IMAGEM',url:'https://cdn.exemplo.test/salgados.jpg',legenda:'Salgados da casa'}]);
});
test('081: PARAR, janela de 24 h vencida e conversa fora do atendente cancelam a foto antes do provedor',async()=>{
  const vencida=new Date(agora.getTime()-25*60*60*1000).toISOString();
  for (const conv of [{...conversa,estado:'HUMANO' as const,responsavel_id:'u',nao_contatar:true},{...conversa,estado:'HUMANO' as const,responsavel_id:'u',ultima_entrada_em:vencida},{...conversa,estado:'HUMANO' as const,responsavel_id:'outro'},{...conversa,estado:'IA' as const}]) {
    let envios=0;
    const r=await workerMidia(conv).processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{envios++;return 'id';}});
    assert.equal(r,'CANCELADA',JSON.stringify({nao_contatar:conv.nao_contatar,estado:conv.estado,responsavel:conv.responsavel_id}));
    assert.equal(envios,0);
  }
});

// Revisão final (M4): validade explícita das entradas pendentes (15 min); vencida vai à equipe sem resposta automática.
test('entrada pendente além de 15 min vence; saída usa o próprio prazo; o limite é exclusivo',async()=>{
  const {entradaVencida,PRAZO_ENTRADA_MS}=carregar(async()=>({rows:[]})) as unknown as {entradaVencida(m:{direcao:string;criada_em:string},agora?:Date):boolean;PRAZO_ENTRADA_MS:number};
  assert.equal(PRAZO_ENTRADA_MS,15*60000);
  const em=(min:number)=>new Date(agora.getTime()-min*60000).toISOString();
  assert.equal(entradaVencida({direcao:'ENTRADA',criada_em:em(14)},agora),false);
  assert.equal(entradaVencida({direcao:'ENTRADA',criada_em:em(15)},agora),false);
  assert.equal(entradaVencida({direcao:'ENTRADA',criada_em:em(16)},agora),true);
  assert.equal(entradaVencida({direcao:'SAIDA',criada_em:em(60)},agora),false,'saída tem o próprio prazo (mensagemAindaValida)');
});
test('entrada vencida na reserva: equipe sem resposta, sem modelo, Wall-e nem provedor; nenhuma saída criada',async()=>{
  const vencida={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'quanto custa?',criada_em:new Date(Date.now()-16*60000).toISOString()};
  const comandos:{sql:string;args?:unknown[]}[]=[];
  const worker=carregar(async(sql,args)=>{
    comandos.push({sql,args});
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[vencida]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    return {rows:[]};
  });
  const r=await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{throw Error('envio proibido');}});
  assert.equal(r,'VENCIDA');
  assert.ok(comandos.some(c=>/SET estado='PROCESSADA' WHERE id=\$1 AND estado IN \('PENDENTE','PROCESSANDO'\)/.test(c.sql)&&c.args?.[0]==='m'),'entrada PROCESSADA');
  assert.ok(comandos.some(c=>/SET estado='AGUARDANDO_HUMANO',versao=versao\+1/.test(c.sql)&&/estado='IA'/.test(c.sql)),'conversa para a equipe, versão nova');
  assert.ok(comandos.some(c=>/SET estado='CANCELADA'[\s\S]*direcao='SAIDA' AND estado='PENDENTE' AND autor_usuario_id IS NULL/.test(c.sql)),'só saídas automáticas na fila são canceladas');
  assert.ok(!comandos.some(c=>/INSERT INTO whatsapp_atendimento_mensagens/.test(c.sql)),'nenhuma saída criada (nem o texto fixo)');
  assert.ok(!comandos.some(c=>/SET estado=\$2,iniciada_em/.test(c.sql)),'não vira PROCESSANDO');
});
// Revisão final (M3): automação global desligada esvazia a fila para a equipe, sem modelo nem envio.
test('automação global desligada: fila vai para a equipe sem modelo nem envio; com o atendimento desligado não consulta o banco',async()=>{
  type Lote={processarLote(d:unknown,o?:unknown):Promise<{estado:string;tarefas:number}>};
  const proibido={interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{throw Error('envio proibido');}};
  const desligado=carregar(async()=>{throw Error('banco proibido');},false) as unknown as Lote;
  assert.deepEqual(await desligado.processarLote(proibido,{semAutomacao:true}),{estado:'DESLIGADO',tarefas:0});
  const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'oi',criada_em:agora.toISOString()};
  const automatica={...mensagem,id:'s1'}; // saída automática na fila, conversa com a IA
  const humana={...mensagem,id:'s2',autor_usuario_id:'u'};
  const fila=[entrada,automatica]; const comandos:{sql:string;args?:unknown[]}[]=[];
  const worker=carregar(async(sql,args)=>{
    comandos.push({sql,args});
    if(sql.includes('SELECT m.*')) { assert.match(sql,/m\.direcao='ENTRADA' OR m\.autor_usuario_id IS NULL/,'saída do atendente fica de fora'); return {rows:fila.length?[fila.shift()]:[]}; }
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    return {rows:[]};
  }) as unknown as Lote;
  const r=await worker.processarLote(proibido,{semAutomacao:true});
  assert.deepEqual(r,{estado:'DESLIGADO',tarefas:2});
  assert.ok(comandos.some(c=>/SET estado='PROCESSADA' WHERE id=\$1/.test(c.sql)&&c.args?.[0]==='m'),'entrada encaminhada');
  assert.ok(comandos.some(c=>/SET estado='CANCELADA' WHERE id=\$1 AND estado='PENDENTE'/.test(c.sql)&&c.args?.[0]==='s1'),'saída automática cancelada');
  assert.ok(!comandos.some(c=>c.args?.includes(humana.id)),'saída do atendente não é tocada');
  assert.ok(!comandos.some(c=>/INSERT INTO whatsapp_atendimento_mensagens/.test(c.sql)),'nada criado');
});
test('composition root: a chave global da IA chega ao processador como semAutomacao (o Core não lê a chave)',()=>{
  const raiz=readFileSync('app/api/admin/inteligencia/whatsapp/modelo.ts','utf8');
  assert.match(raiz,/semAutomacao: !inteligenciaAtiva\(process\.env\)/);
  assert.doesNotMatch(raiz,/if \(!inteligenciaAtiva\(process\.env\)\) return \{ estado: 'DESLIGADO'/,'não devolve DESLIGADO deixando a fila esperando');
  assert.doesNotMatch(readFileSync('lib/whatsapp/atendimento/worker.ts','utf8'),/INTELIGENCIA_ENABLED|process\.env/);
});

// Proteção final: modo regras impede o modelo em TODOS os caminhos do atendimento. Neste stub a 082 está ausente
// (tem082=false): a fase B é o caminho exercido — o mesmo de "Wall-e desligado na tela".
test('modo regras: a fase B nunca chama o modelo (porta presente ou nula), encaminha com o texto fixo; PARAR segue sem modelo',async()=>{
  const cenarios:[string,boolean,boolean][]=[['regras com porta passada',true,true],['regras com porta nula',true,false],['modo modelo com porta nula',false,false]];
  for (const [rotulo,regras,comPorta] of cenarios) {
    modoRegras.ativo=regras;
    try {
      const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'quanto custa a festa?'};
      let modelo=0; const comandos:{sql:string;args?:unknown[]}[]=[];
      const worker=carregar(async(sql,args)=>{
        comandos.push({sql,args});
        if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
        if(sql.includes('SELECT m.*')) return {rows:[entrada]};
        if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
        if(sql.includes('SELECT texto,')) return {rows:[{texto:'quanto custa a festa?'}]};
        return {rows:[]};
      });
      const interpretar=comPorta?async()=>{modelo++;return {intencao:'OUTRO' as const,perguntaId:null,data:null,convidados:null};}:null;
      assert.equal(await worker.processarAtendimento({interpretar,enviar:async()=>{throw Error('envio proibido');}} as never),'ENCAMINHADA',rotulo);
      assert.equal(modelo,0,`${rotulo}: modelo não chamado`);
      assert.equal(comandos.find(c=>c.sql.includes("'SAIDA',$5,'PENDENTE',$6"))?.args?.[4],core.MENSAGEM_ENCAMINHAMENTO,`${rotulo}: só o texto fixo`);
    } finally { modoRegras.ativo=false; }
  }
  // PARAR em modo regras: comando direto, sem modelo; a conversa encerra e nada é respondido.
  modoRegras.ativo=true;
  try {
    const parar={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'não quero receber mais nada de vocês'};
    let modelo=0; const comandos:{sql:string;args?:unknown[]}[]=[];
    const worker=carregar(async(sql,args)=>{
      comandos.push({sql,args});
      if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
      if(sql.includes('SELECT m.*')) return {rows:[parar]};
      if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
      if(sql.includes('SELECT texto,')) return {rows:[{texto:parar.texto}]};
      return {rows:[]};
    });
    assert.equal(await worker.processarAtendimento({interpretar:async()=>{modelo++;throw Error('modelo');},enviar:async()=>{throw Error('envio proibido');}}),'PROCESSADA');
    assert.equal(modelo,0,'PARAR: modelo não chamado');
    assert.ok(comandos.some(c=>/SET interesse=\$2::jsonb,estado=\$3,nao_contatar=nao_contatar OR \$4/.test(c.sql)&&c.args?.[2]==='ENCERRADA'&&c.args?.[3]===true),'PARAR encerra e bloqueia');
    assert.ok(!comandos.some(c=>c.sql.includes("'SAIDA',$5,'PENDENTE',$6")),'PARAR: nenhuma resposta');
  } finally { modoRegras.ativo=false; }
});
test('modo regras é conferido a cada uso: o worker lê a variável do canal (não a chave da IA) e a composition root não monta o modelo',()=>{
  const worker=readFileSync('lib/whatsapp/atendimento/worker.ts','utf8');
  assert.match(worker,/if \(!comando && \(entendimentoSoRegras\(\) \|\| !deps\.interpretar\)\) return await encaminharSemModelo/);
  const porta=readFileSync('lib/whatsapp/atendimento/walle/porta.ts','utf8');
  assert.match(porta,/const modelo = entender && !entendimentoSoRegras\(\) && !dadoSensivel\(e\.texto\) && \(!opcoes\.direitoModelo \|\| await ler\(\(ex\) => opcoes\.direitoModelo!\(e\.empresa, ex\)\)\) \? entender : null;/);
  // Astra r3 (R-5, P2-2): direito comercial antes do modelo, inclusive para a piloto; leitura que falha nega o modelo.
  // Fatia 10a (Astra r1, P2-3): pelo executor da porta (pool na fila; transação somente leitura no teste).
  assert.match(porta,/export async function direitoModeloAtendimento\(empresaId: string, ex: DbExecutor = db\(\)\) \{\n  return direitoAtendimentoWhatsApp\(ex, empresaId\)\.catch\(\(\) => false\);/);
  const raiz=readFileSync('app/api/admin/inteligencia/whatsapp/modelo.ts','utf8');
  assert.match(raiz,/interpretar: comModelo \? interpretarMensagem : null, entender: comModelo \? entenderComModelo : null/);
  // E-ME1: o envio leva a empresa dona da saída (alvo) para enviarPelaEmpresa.
  assert.match(raiz,/processarLote\(\{interpretar:portas\.interpretar,enviar:\(contato, conteudo, alvo\) => enviarPelaEmpresa\(contato, conteudo, \{ alvo \}\),wallE:portaWallE\(portas\.entender\),direitoModelo:direitoModeloAtendimento,/);
  // Fatia 10a: a fila e a caixa "Testar o Wall-e" usam a mesma composição; só a caixa liga o modo sem efeito.
  assert.match(raiz,/function portaWallE\(entender: [^,]+, semEfeito = false\) \{\n\s*return criarPortaWallE\(entender, \{ sinais: sinaisJev, direitoModelo: direitoModeloAtendimento, \.\.\.\(semEfeito \? \{ semEfeito: true \} : \{\}\) \}\);/);
  // Fatia 8: a porta do aviso vem da rota do processador (fora da pasta da IA) e só existe com o e-mail configurado.
  assert.match(raiz,/direitoModelo:direitoModeloAtendimento,direitoAudio:direitoAudioModeloAtendimento,avisoEquipe,\n    \.\.\.\(portas\.transcrever \? \{ transcrever: portas\.transcrever, transcricaoDisponivel: portas\.transcricaoDisponivel \} : \{\}\) \}/);
  // Wall-e A1: a porta da transcrição só existe no modo modelo (no modo regras nem é montada).
  assert.match(raiz,/\.\.\.\(comModelo \? \{ transcrever: transcreverAudioAtendimento, transcricaoDisponivel: \(\) => transcricaoDisponivelNoAmbiente\(env\) \} : \{\}\)/);
  const rotaProcessar=readFileSync('app/api/integracoes/gupshup/atendimento/processar/route.ts','utf8');
  assert.match(rotaProcessar,/const avisoEquipe = situacaoEmail\(\)\.configurado \? \{ enviar: criarEnviarEmail\(\), origem: \(\) => origemPublica\(\) \} : undefined;\n\s*return Response\.json\(await processarFilaAtendimento\(avisoEquipe\)/);
});

// Correção da pausa: a pausa reconhecida pelas regras vem antes do limite diário; nada sai, nem o texto fixo.
test('pausa antes do limite diário esgotado: nenhuma saída, conversa à equipe, sem modelo',async()=>{
  const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'por enquanto não precisa me mandar mais nada, depois eu chamo vocês'};
  let modelo=0; const comandos:{sql:string;args?:unknown[]}[]=[];
  const worker=carregar(async(sql,args)=>{
    comandos.push({sql,args});
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[entrada]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    if(sql.includes('SELECT texto,')) return {rows:[{texto:entrada.texto}]};
    if(sql.includes('SELECT count(*) AS n')) return {rows:[{n:'3'}]};
    return {rows:[]};
  },true,true,3);
  assert.equal(await worker.processarAtendimento({interpretar:async()=>{modelo++;return {intencao:'OUTRO' as const,perguntaId:null,data:null,convidados:null};},enviar:async()=>{throw Error('envio proibido');}}),'PROCESSADA');
  assert.equal(modelo,0,'sem modelo');
  assert.ok(!comandos.some(c=>c.sql.includes('INSERT INTO whatsapp_atendimento_mensagens')),'nenhuma saída criada (nem o texto fixo)');
  assert.ok(!comandos.some(c=>c.sql.includes('SELECT count(*) AS n')),'a pausa é tratada antes de contar o limite');
  assert.ok(comandos.some(c=>/SET estado='AGUARDANDO_HUMANO',versao=versao\+1/.test(c.sql)),'conversa à equipe');
});

// E-ME1 (§2.1/§2.4, casos 6, 7 e E): empresa NÃO piloto no modo MULTI (chave + tabelas da 117 simuladas).
const mensagemB: Mensagem = {...mensagem,id:'mb',conversa_id:'cb',empresa_id:'b'};
const conversaB: Conversa = {...conversa,id:'cb',empresa_id:'b'};
function bancoMulti(isencao:()=>boolean, registro:{sql:string;args?:unknown[]}[]) {
  return async (sql:string,args?:unknown[]) => {
    registro.push({sql,args});
    if(sql.includes("to_regclass('public.whatsapp_atendimento_rodizio')")) return {rows:[{rodizio:true,colisoes:true,comercial:true}]};
    // Wall-e A1 r5: tentativas de trava consultiva (notas de voz da empresa, limpeza) obtidas.
    if(sql.includes('pg_try_advisory_xact_lock')) return {rows:[{ok:true}]};
    if(sql.includes('LEFT JOIN whatsapp_atendimento_rodizio')) return {rows:[{empresa_id:'b'}]};
    if(sql.includes('FROM whatsapp_conexoes')) return {rows:[{'?column?':1}]};
    if(sql.includes('AS instalado074')) return {rows:[{instalado074:true}]};
    if(sql.includes('FROM assinatura_isencoes')) return {rows:[{isenta:isencao()}]};
    if(sql.includes('SELECT id FROM empresas')) return {rows:[{id:'b'}]};
    if(sql.includes('SELECT m.*')) return {rows:[mensagemB]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversaB]};
    return {rows:[]};
  };
}
test('E-ME1: outra empresa no MULTI sai pela identidade dela (alvo) e trava o identificador antes de gravá-lo',async()=>{
  const antes=process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA; process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA='true';
  try {
    const registro:{sql:string;args?:unknown[]}[]=[]; const alvos:unknown[]=[];
    const worker=carregar(bancoMulti(()=>true,registro));
    const enviar=(async(_c:string,_m:unknown,alvo:unknown)=>{alvos.push(alvo);return 'wamid.B1';}) as never;
    assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar}),'SUBMETIDA');
    assert.deepEqual(alvos,[{empresaId:'b',ambiente:'staging',conversaId:'cb',saidaId:'mb',piloto:false}]);
    const trava=registro.findIndex(r=>r.sql.includes('pg_advisory_xact_lock')&&r.args?.[0]==='wa-prov:staging:wamid.B1');
    const submetida=registro.findIndex(r=>r.sql.includes("SET estado='SUBMETIDA'"));
    assert.ok(trava>=0&&trava<submetida,'trava por identificador antes de gravar SUBMETIDA');
    assert.ok(registro.some(r=>r.sql.includes('INSERT INTO whatsapp_atendimento_rodizio')),'vez registrada no rodízio');
  } finally { if(antes===undefined) delete process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA; else process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA=antes; }
});
test('E-ME1 caso 7: leitura transitória do direito antes de ENVIANDO devolve a tarefa à fila, sem enviar nem fechar',async()=>{
  const antes=process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA; process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA='true';
  try {
    const registro:{sql:string;args?:unknown[]}[]=[]; let leituras=0, envios=0;
    // 1ª leitura (reserva) concede; 2ª (antes de ENVIANDO) falha: transitório.
    const worker=carregar(bancoMulti(()=>{ if(++leituras>1) throw new Error('falha de leitura'); return true; },registro));
    assert.equal(await worker.processarAtendimento({interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>{envios++;return 'x';}}),'ADIADA');
    assert.equal(envios,0,'nada enviado');
    assert.ok(registro.some(r=>r.sql.includes("SET estado='PENDENTE',iniciada_em=NULL")),'tarefa devolvida (PENDENTE)');
    assert.ok(!registro.some(r=>/SET estado=CASE WHEN estado='ENVIANDO'/.test(r.sql)),'não vira FALHOU/INCERTO');
  } finally { if(antes===undefined) delete process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA; else process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA=antes; }
});
test('E-ME1: mensagem e conversa de empresas (ou ambientes) diferentes nunca são válidas juntas',()=>{
  const {mensagemAindaValida:valida}=carregar(async()=>({rows:[]}));
  assert.equal(valida(mensagem,conversa,agora),true);
  assert.equal(valida({...mensagem,empresa_id:'b'},conversa,agora),false);
  assert.equal(valida({...mensagem,ambiente:'production'},conversa,agora),false);
});

// Fatia 9 (Astra r4 da fatia 8): previsão de retorno pelo horário VIGENTE, com relógio fixo (deps.agora).
// Domingo 29/11/2026 10h em São Paulo; a equipe abre na segunda às 9h.
const domingo = () => new Date('2026-11-29T10:00:00-03:00');
const horarioSeg = (inicio: string) => ({ seg: { inicio, fim: '18:00' } });
const cfgComHorario = (inicio: string) => () => ({ativo:true,nome:'Kidmais',perguntas:[],limites:{respostasPor24h:20},horarioEquipe:horarioSeg(inicio)});
type DepsComRelogio = Parameters<ReturnType<typeof carregar>['processarAtendimento']>[0];
// Segunda 10h (dentro do horário): sem previsão. Os dois relógios juntos provam que a frase usa deps.agora, não a hora real.
const segunda10 = () => new Date('2026-11-30T10:00:00-03:00');
test('P-F8-2: pedido direto «atendente» na fase B, fora do horário: a resposta diz quando a equipe volta',async()=>{
  for (const [relogio,esperado] of [[domingo,'Vou encaminhar seu pedido para um atendente. Sua mensagem foi encaminhada fora do horário de atendimento: a equipe responde na segunda-feira a partir das 9h.'],[segunda10,'Vou encaminhar seu pedido para um atendente. A resposta dependerá do horário da equipe.']] as const) {
  const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'atendente'};
  const comandos:{sql:string;args?:unknown[]}[]=[];
  const worker=carregar(async(sql,args)=>{
    comandos.push({sql,args});
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[entrada]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
    if(sql.includes("'SAIDA',$5,'PENDENTE',$6")) return {rows:[{id:'s'}]};
    return {rows:[]};
  },true,true,20,cfgComHorario('09:00'));
  const deps={interpretar:async()=>{throw Error('IA proibida');},enviar:async()=>'id',agora:relogio} as unknown as DepsComRelogio;
  assert.equal(await worker.processarAtendimento(deps),'PROCESSADA');
  const saida=comandos.find(c=>c.sql.includes("'SAIDA',$5,'PENDENTE',$6"));
  assert.equal(saida?.args?.[4],esperado);
  assert.equal(comandos.find(c=>c.sql.includes('SET interesse=$2::jsonb'))?.args?.[2],'AGUARDANDO_HUMANO');
  }
});
test('P-F8-2: contingência sem a 082 usa o horário salvo (antes descartado); sem horário, o texto antigo exato',async()=>{
  for (const [cfg,esperado,relogio] of [[cfgComHorario('09:00'),core.mensagemEncaminhamento(horarioSeg('09:00'),domingo()),domingo],[cfgComHorario('09:00'),core.MENSAGEM_ENCAMINHAMENTO,segunda10],[undefined,core.MENSAGEM_ENCAMINHAMENTO,domingo]] as const) {
    const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'Qual o horário de vocês?'};
    const comandos:{sql:string;args?:unknown[]}[]=[];
    const worker=carregar(async(sql,args)=>{
      comandos.push({sql,args});
      if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
      if(sql.includes('SELECT m.*')) return {rows:[entrada]};
      if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
      return {rows:[]};
    },true,true,20,cfg);
    const deps={interpretar:async()=>{throw Error('ATENDIMENTO_MODELO_INDISPONIVEL');},enviar:async()=>'id',agora:relogio} as unknown as DepsComRelogio;
    assert.equal(await worker.processarAtendimento(deps),'ENCAMINHADA');
    const fixa=comandos.find(c=>c.sql.includes("'SAIDA',$5,'PENDENTE',$6"));
    assert.equal(fixa?.args?.[4],esperado);
  }
  assert.match(core.mensagemEncaminhamento(horarioSeg('09:00'),domingo()),/na segunda-feira a partir das 9h\.$/);
});
test('P-F8-3/P-F8-4: contingência isenta é recomposta no despacho com o horário vigente e o relógio do envio',async()=>{
  const casos=[
    // Enfileirada prometendo 9h; a equipe corrigiu para 14h antes do despacho.
    {composta:core.mensagemEncaminhamento(horarioSeg('09:00'),domingo()),inicio:'14:00',envio:domingo,esperado:core.mensagemEncaminhamento(horarioSeg('14:00'),domingo())},
    // Composta segunda 08h59 (fora), enviada 09h01 (dentro): sai o texto sem previsão.
    {composta:core.mensagemEncaminhamento(horarioSeg('09:00'),new Date('2026-11-30T08:59:00-03:00')),inicio:'09:00',envio:()=>new Date('2026-11-30T09:01:00-03:00'),esperado:core.MENSAGEM_ENCAMINHAMENTO},
  ];
  assert.match(casos[0].esperado,/a partir das 14h\.$/);
  for (const caso of casos) {
    const comandos:{sql:string;args?:unknown[]}[]=[]; const enviados:unknown[]=[];
    const m={...mensagem,texto:caso.composta,fonte:{origem:'ENCAMINHAMENTO_FIXO'}};
    const worker=carregar(async(sql,args)=>{
      comandos.push({sql,args});
      if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
      if(sql.includes('SELECT m.*')) return {rows:[m]};
      if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[{...conversa,estado:'AGUARDANDO_HUMANO' as const}]};
      if(sql.includes('c.atualizada_em > m.criada_em')) return {rows:[{'?column?':1}]};
      return {rows:[]};
    },true,true,20,cfgComHorario(caso.inicio));
    const deps={interpretar:async()=>{throw Error('IA proibida');},enviar:async(_c:string,conteudo:unknown)=>{enviados.push(conteudo);return 'id';},agora:caso.envio} as unknown as DepsComRelogio;
    assert.equal(await worker.processarAtendimento(deps),'SUBMETIDA','a isenção continua: a mudança da configuração não a revoga');
    assert.equal(comandos.some(c=>c.sql.includes('c.atualizada_em > m.criada_em')),false);
    assert.equal(enviados.length,1);
    assert.equal((enviados[0] as {texto?:string}).texto,caso.esperado,'o provedor recebe o texto recomposto');
    assert.deepEqual(comandos.find(c=>c.sql.includes('SET texto=$2'))?.args,['m',caso.esperado],'o texto gravado acompanha o enviado');
    assert.doesNotMatch(caso.esperado,/Agora estamos/);
  }
});
// Fatia 9 r2 (Astra r1, P-F9-3): um único instante por tarefa. A data da festa e a previsão usam o mesmo relógio (deps.agora,
// lido uma vez). Datas longe do relógio real nos dois sentidos: um mutante que use o relógio do sistema erra uma delas.
test('P-F9-3: data da festa e previsão no mesmo instante da tarefa (deps.agora lido uma vez)',async()=>{
  const casos=[
    // Relógio da tarefa: domingo 02/06/2030 10h; a festa em 01/06/2030 já passou (no relógio do sistema, ainda não).
    {agora:'2030-06-02T10:00:00-03:00',data:'2030-06-01',esperado:'Essa data já passou. Qual é a data desejada para a festa, incluindo o ano?',estado:'IA'},
    // Relógio da tarefa: domingo 05/01/2020 10h; a festa em 10/01/2020 ainda vem (no relógio do sistema, já passou).
    {agora:'2020-01-05T10:00:00-03:00',data:'2020-01-10',esperado:'Registrei seu interesse para 10/01/2020 e 40 pessoas. Vou encaminhar para a equipe conferir disponibilidade, pacote e valores. A data ainda não está reservada. Sua mensagem foi encaminhada fora do horário de atendimento: a equipe responde na segunda-feira a partir das 9h.',estado:'AGUARDANDO_HUMANO'},
  ];
  for (const caso of casos) {
    const entrada={...mensagem,direcao:'ENTRADA',origem_id:null,texto:'quero uma festa'};
    const comandos:{sql:string;args?:unknown[]}[]=[];
    const worker=carregar(async(sql,args)=>{
      comandos.push({sql,args});
      if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
      if(sql.includes('SELECT m.*')) return {rows:[entrada]};
      if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[conversa]};
      if(sql.includes("'SAIDA',$5,'PENDENTE',$6")) return {rows:[{id:'s'}]};
      return {rows:[]};
    },true,true,20,cfgComHorario('09:00'));
    let leituras=0;
    const deps={interpretar:async()=>({intencao:'INTERESSE' as const,perguntaId:null,data:caso.data,convidados:40}),enviar:async()=>'id',agora:()=>{leituras++;return new Date(caso.agora);}} as unknown as DepsComRelogio;
    assert.equal(await worker.processarAtendimento(deps),'PROCESSADA');
    assert.equal(comandos.find(c=>c.sql.includes("'SAIDA',$5,'PENDENTE',$6"))?.args?.[4],caso.esperado);
    assert.equal(comandos.find(c=>c.sql.includes('SET interesse=$2::jsonb'))?.args?.[2],caso.estado);
    assert.equal(leituras,1,'um único instante por tarefa');
  }
});
// Fatia 9 r3 (Astra r2, P-F9-4): o despacho lê o relógio DEPOIS das travas. A tarefa começa segunda 08h59 (fora do horário,
// abertura às 9h) e a trava da configuração (FOR SHARE) só é obtida às 09h01: a contingência sai SEM previsão.
test('P-F9-4: despacho que espera a trava de 08h59 a 09h01 não promete a abertura (relógio lido depois das travas)',async()=>{
  const comandos:{sql:string;args?:unknown[]}[]=[]; const enviados:unknown[]=[];
  const composta=core.mensagemEncaminhamento(horarioSeg('09:00'),new Date('2026-11-30T08:58:00-03:00'));
  assert.match(composta,/a partir das 9h\.$/);
  let hora='2026-11-30T08:59:00-03:00'; let travas=0;
  const m={...mensagem,texto:composta,fonte:{origem:'ENCAMINHAMENTO_FIXO'}};
  const worker=carregar(async(sql,args)=>{
    comandos.push({sql,args});
    if(sql.includes("SELECT id FROM empresas")) return {rows:[{id:'e'}]};
    if(sql.includes('SELECT m.*')) return {rows:[m]};
    if(sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return {rows:[{...conversa,estado:'AGUARDANDO_HUMANO' as const}]};
    return {rows:[]};
  },true,true,20,(travar)=>{ if(travar){ travas++; hora='2026-11-30T09:01:00-03:00'; } return cfgComHorario('09:00')(); });
  const deps={interpretar:async()=>{throw Error('IA proibida');},enviar:async(_c:string,conteudo:unknown)=>{enviados.push(conteudo);return 'id';},agora:()=>new Date(hora)} as unknown as DepsComRelogio;
  assert.equal(await worker.processarAtendimento(deps),'SUBMETIDA');
  assert.ok(travas>=1,'a trava da configuração foi obtida no despacho');
  assert.equal((enviados[0] as {texto?:string}).texto,core.MENSAGEM_ENCAMINHAMENTO,'o provedor recebe o texto sem previsão');
  assert.deepEqual(comandos.find(c=>c.sql.includes('SET texto=$2'))?.args,['m',core.MENSAGEM_ENCAMINHAMENTO],'o texto gravado acompanha o enviado');
});

// Wall-e A1 (fechamento): a composition root diz, sem rede, se a transcrição pode acontecer (adaptador, chave, modelo,
// porMinuto). Indisponível ⇒ equipe com causa própria e o áudio NUNCA é baixado da Meta; disponível ⇒ o download acontece.
test('Wall-e A1: transcrição indisponível não baixa o áudio (causa TRANSCRICAO_INDISPONIVEL); disponível baixa', async () => {
  const entradaAudio = { ...mensagem, id: 'ma', direcao: 'ENTRADA', origem_id: null, texto: null, entrada_midia_tipo: 'AUDIO', entrada_midia_id: 'midia-1' } as Mensagem;
  const rodar = async (disponivel: boolean | undefined) => {
    const baixados: string[] = [], causas: string[] = [], transcritos: string[] = [];
    const worker = carregar(async (sql) => {
      if (sql.includes('SELECT id FROM empresas')) return { rows: [{ id: 'e' }] };
      if (sql.includes('SELECT m.*')) return { rows: [entradaAudio] };
      if (sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return { rows: [conversa] };
      if (sql.startsWith('SELECT estado,texto IS NULL AS vazia')) return { rows: [{ estado: sql.endsWith('FOR UPDATE') ? 'CANCELADA' : 'PROCESSANDO', vazia: true }] };
      return { rows: [] };
    });
    const aviso = console.warn;
    console.warn = (...a: unknown[]) => { if (String(a[0]).includes('áudio não transcrito')) causas.push((s => JSON.parse(s.slice(s.indexOf('{'))).falha)(String(a[0]))); };
    try {
      await worker.processarAtendimento({
        interpretar: async () => { throw Error('IA proibida'); }, enviar: async () => { throw Error('envio proibido'); }, direitoModelo: async () => true,
        ...(disponivel === undefined ? {} : { transcricaoDisponivel: () => disponivel }),
        baixarAudio: async (_e: string, id: string) => { baixados.push(id); return { bytes: new Uint8Array([1]), mime: 'audio/ogg' }; },
        direitoAudio: async () => true,
        transcrever: async (e: string) => { transcritos.push(e); return { ok: false, causa: 'SEM_PRECO' }; },
      } as never);
    } finally { console.warn = aviso; }
    return { baixados, causas, transcritos };
  };
  assert.deepEqual(await rodar(false), { baixados: [], causas: ['TRANSCRICAO_INDISPONIVEL'], transcritos: [] }, 'indisponível: nem download nem transcrição');
  assert.deepEqual(await rodar(true), { baixados: ['midia-1'], causas: ['SEM_PRECO'], transcritos: ['e'] }, 'disponível: baixa e transcreve');
  // Sem a checagem (composições antigas e harness): a porta decide, como antes.
  assert.deepEqual((await rodar(undefined)).baixados, ['midia-1']);
  // Chave do áudio desligada: nem a checagem importa, nada é baixado.
  audioLigado.ativo = false;
  try { assert.deepEqual(await rodar(true), { baixados: [], causas: ['DESLIGADO'], transcritos: [] }); } finally { audioLigado.ativo = true; }
  // Sem a 144 no banco (rollback depois da reserva): nada é baixado nem transcrito; a equipe recebe o áudio.
  com144.ativo = false;
  try { assert.deepEqual(await rodar(true), { baixados: [], causas: ['SEM_144'], transcritos: [] }); } finally { com144.ativo = true; }
});

// Wall-e A1 (fechamento): o resultado do áudio só é aplicado se a entrada AINDA está PROCESSANDO na transação curta.
// Já resolvida por outro caminho (cancelada, assumida, processada) ⇒ cancela sem passar a conversa para a equipe.
test('Wall-e A1: entrada que deixou de estar PROCESSANDO durante a transcrição não é encaminhada à equipe', async () => {
  const entradaAudio = { ...mensagem, id: 'ma', direcao: 'ENTRADA', origem_id: null, texto: null, entrada_midia_tipo: 'AUDIO', entrada_midia_id: 'midia-1' } as Mensagem;
  const rodar = async (estado: string) => {
    const comandos: string[] = [];
    const worker = carregar(async (sql) => {
      comandos.push(sql);
      if (sql.includes('SELECT id FROM empresas')) return { rows: [{ id: 'e' }] };
      if (sql.includes('SELECT m.*')) return { rows: [entradaAudio] };
      if (sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return { rows: [conversa] };
      if (sql.startsWith('SELECT estado,texto IS NULL AS vazia')) return { rows: [{ estado, vazia: true }] };
      return { rows: [] };
    });
    const aviso = console.warn;
    console.warn = () => {};
    try {
      await worker.processarAtendimento({
        interpretar: async () => { throw Error('IA proibida'); }, enviar: async () => { throw Error('envio proibido'); }, direitoModelo: async () => true,
        transcricaoDisponivel: () => false,
        baixarAudio: async () => { throw Error('download proibido'); },
        direitoAudio: async () => true,
        transcrever: async () => { throw Error('transcrição proibida'); },
      } as never);
    } finally { console.warn = aviso; }
    return {
      paraEquipe: comandos.some((s) => s.includes("UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'")),
      cancelada: comandos.some((s) => s.startsWith("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id=$1 AND estado='PROCESSANDO'")),
    };
  };
  assert.deepEqual(await rodar('PROCESSANDO'), { paraEquipe: true, cancelada: false }, 'ainda PROCESSANDO: a equipe recebe o áudio');
  for (const estado of ['CANCELADA', 'PROCESSADA', 'PENDENTE']) assert.deepEqual(await rodar(estado), { paraEquipe: false, cancelada: true }, estado);
});

// Wall-e A1 (fechamento): o áudio é baixado e transcrito com a empresa DONA da entrada, nunca com a piloto do ambiente.
test('Wall-e A1: download e transcrição usam a empresa da entrada (não a piloto)', async (t) => {
  const OUTRA = 'outra-empresa';
  const entradaAudio = { ...mensagem, id: 'mo', empresa_id: OUTRA, direcao: 'ENTRADA', origem_id: null, texto: null, entrada_midia_tipo: 'AUDIO', entrada_midia_id: 'midia-9' } as Mensagem;
  const baixados: string[] = [], transcritos: string[] = [], direitos: string[] = [];
  outraOpera.ativo = true;
  t.after(() => { outraOpera.ativo = false; });
  const worker = carregar(async (sql) => {
    if (sql.includes('SELECT id FROM empresas')) return { rows: [{ id: OUTRA }] };
    if (sql.includes('SELECT m.*')) return { rows: [entradaAudio] };
    if (sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return { rows: [{ ...conversa, empresa_id: OUTRA }] };
    if (sql.startsWith('SELECT estado,texto IS NULL AS vazia')) return { rows: [{ estado: sql.endsWith('FOR UPDATE') ? 'CANCELADA' : 'PROCESSANDO', vazia: true }] };
    return { rows: [] };
  });
  const aviso = console.warn;
  console.warn = () => {};
  try {
    await worker.processarAtendimento({
      interpretar: async () => { throw Error('IA proibida'); }, enviar: async () => { throw Error('envio proibido'); },
      direitoModelo: async (e: string) => { direitos.push(e); return true; },
      baixarAudio: async (e: string, id: string) => { baixados.push(`${e}:${id}`); return { bytes: new Uint8Array([1]), mime: 'audio/ogg' }; },
      direitoAudio: async () => true,
      transcrever: async (e: string) => { transcritos.push(e); return { ok: false, causa: 'SEM_PRECO' }; },
    } as never);
  } finally { console.warn = aviso; }
  assert.deepEqual(direitos, [OUTRA, OUTRA]);
  assert.deepEqual(baixados, [`${OUTRA}:midia-9`]);
  assert.deepEqual(transcritos, [OUTRA]);
});

test('D-WE-2: plano com o atendimento e sem o áudio entrega a nota à equipe sem baixar nem transcrever', async () => {
  for (const direitoAudio of [async () => false, undefined]) {
    const entrada: Mensagem = { ...mensagem, direcao: 'ENTRADA', origem_id: null, texto: null, entrada_midia_tipo: 'AUDIO', entrada_midia_id: 'midia-1' };
    const comandos: string[] = [], chamadas = { baixar: 0, transcrever: 0 };
    const worker = carregar(async (sql) => {
      comandos.push(sql);
      if (sql.includes('SELECT id FROM empresas')) return { rows: [{ id: 'e' }] };
      if (sql.includes('SELECT m.*')) return { rows: [entrada] };
      if (sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return { rows: [conversa] };
      if (sql.startsWith('SELECT estado,texto IS NULL AS vazia')) return { rows: [{ estado: 'PROCESSANDO', vazia: true }] };
      return { rows: [] };
    });
    const resultado = await worker.processarAtendimento({
      interpretar: null, enviar: async () => { throw new Error('envio proibido'); }, direitoModelo: async () => true, direitoAudio,
      baixarAudio: async () => { chamadas.baixar++; return { bytes: new Uint8Array([1]), mime: 'audio/ogg' }; },
      transcrever: async () => { chamadas.transcrever++; return { ok: true, texto: 'não deveria existir' }; },
    });
    assert.equal(resultado, 'ENCAMINHADA');
    assert.deepEqual(chamadas, { baixar: 0, transcrever: 0 }, 'nada baixado nem transcrito');
    assert.ok(comandos.some((sql) => sql.includes("UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'")));
    assert.ok(!comandos.some((sql) => sql.includes("texto_origem='TRANSCRICAO_AUDIO'")));
  }
});

test('Wall-e A1: revogação durante o download ou a transcrição entrega à equipe sem gravar texto', async () => {
  for (const etapa of ['download', 'transcrição'] as const) {
    const entrada: Mensagem = { ...mensagem, direcao: 'ENTRADA', origem_id: null, texto: null, entrada_midia_tipo: 'AUDIO', entrada_midia_id: 'midia-1' };
    const comandos: string[] = [];
    let direito = true, chamadas = 0, consultasRevogadas = 0;
    const worker = carregar(async (sql) => {
      comandos.push(sql);
      if (sql.includes('SELECT id FROM empresas')) return { rows: [{ id: 'e' }] };
      if (sql.includes('SELECT m.*')) return { rows: [entrada] };
      if (sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return { rows: [conversa] };
      if (sql.startsWith('SELECT estado,texto IS NULL AS vazia')) return { rows: [{ estado: 'PROCESSANDO', vazia: true }] };
      return { rows: [] };
    });
    const resultado = await worker.processarAtendimento({
      interpretar: null, enviar: async () => { throw new Error('envio proibido'); },
      direitoModelo: async (empresa, ex) => {
        assert.equal(empresa, entrada.empresa_id);
        assert.ok(ex, 'direito consultado com executor explícito');
        if (!direito) consultasRevogadas++;
        return direito;
      },
      baixarAudio: async () => {
        if (etapa === 'download') direito = false;
        return { bytes: new Uint8Array([1]), mime: 'audio/ogg' };
      },
      direitoAudio: async () => true,
      transcrever: async () => {
        chamadas++;
        direito = false;
        return { ok: true, texto: 'texto após revogação' };
      },
    });
    assert.equal(resultado, 'ENCAMINHADA');
    assert.equal(chamadas, etapa === 'download' ? 0 : 1);
    assert.equal(consultasRevogadas, 1);
    assert.ok(comandos.some((sql) => sql.includes("UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'")));
    assert.ok(!comandos.some((sql) => sql.includes("texto_origem='TRANSCRICAO_AUDIO'")));
  }
});

// Wall-e A1 r3 (Astra r2, P1): empresa NÃO piloto no MULTI que perde o direito entre a recepção da nota e a reserva.
// Recusa definitiva (C4 = false) ⇒ a nota pendente vira PROCESSADA (o gatilho da 144 apaga o id) e a conversa vai para a
// equipe; nada é baixado. Falha transitória na leitura do direito ⇒ nada é encaminhado (a empresa fica para o próximo ciclo).
test('Wall-e A1 r3: sem direito (definitivo) no MULTI encaminha a nota pendente; falha transitória não encaminha', async (t) => {
  const antes = process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA; process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA = 'true';
  t.after(() => { if (antes === undefined) delete process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA; else process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA = antes; });
  const notaB = { ...mensagemB, direcao: 'ENTRADA', origem_id: null, texto: null, entrada_midia_tipo: 'AUDIO', entrada_midia_id: 'midia-b' } as Mensagem;
  const rodar = async (direito: () => boolean, tentativas: { reserva?: boolean; limpeza?: boolean } = {}) => {
    const registro: { sql: string; args?: unknown[] }[] = [], baixados: string[] = [];
    const base = bancoMulti(direito, registro);
    const worker = carregar(async (sql, args) => {
      // Wall-e A1 r5: tentativa compartilhada da reserva (wa-audio) e tentativa da limpeza (wa-audio-limpeza).
      if (sql.includes('pg_try_advisory_xact_lock_shared')) { registro.push({ sql, args }); return { rows: [{ ok: tentativas.reserva ?? true }] }; }
      if (sql.includes('pg_try_advisory_xact_lock(')) { registro.push({ sql, args }); return { rows: [{ ok: tentativas.limpeza ?? true }] }; }
      if (sql.includes('SELECT m.*')) { registro.push({ sql, args }); return { rows: [notaB] }; }
      if (sql.includes("SET estado='PROCESSADA'") && sql.includes('RETURNING id')) { registro.push({ sql, args }); return { rows: [{ id: notaB.id }] }; }
      if (sql.includes('SET entrada_midia_id=NULL')) { registro.push({ sql, args }); return { rows: [] }; }
      return base(sql, args);
    });
    const resultado = await worker.processarAtendimento({
      interpretar: async () => { throw Error('IA proibida'); }, enviar: async () => { throw Error('envio proibido'); }, direitoModelo: async () => true,
      baixarAudio: async (_e: string, id: string) => { baixados.push(id); return { bytes: new Uint8Array([1]), mime: 'audio/ogg' }; },
      direitoAudio: async () => true,
      transcrever: async () => { throw Error('transcrição proibida'); },
    } as never);
    const tem = (trecho: string) => registro.some((r) => r.sql.includes(trecho));
    // Wall-e A1 r4 (Astra r3, P1): o UPDATE em massa (sem LIMIT, sem SKIP LOCKED) desta empresa e ambiente, antes dos lotes.
    const massa = registro.findIndex((r) => r.sql.includes('SET entrada_midia_id=NULL'));
    const lotes = registro.findIndex((r) => r.sql.includes('SELECT m.*'));
    const m = massa >= 0 ? registro[massa] : null;
    // Wall-e A1 r5 (Astra r4): a limpeza roda DEPOIS da reserva (trava do rodízio liberada: novo BEGIN), com a tentativa da
    // limpeza, a trava EXCLUSIVA das notas de voz da empresa (chave com ambiente e empresa) e a recusa relida, nesta ordem,
    // antes do UPDATE em massa.
    const ix = (f: (r: { sql: string; args?: unknown[] }) => boolean) => registro.findIndex(f);
    const rodizio = ix((r) => r.args?.[0] === 'wa-rodizio:staging');
    const tentativaReserva = ix((r) => r.sql.includes('pg_try_advisory_xact_lock_shared') && r.args?.[0] === 'wa-audio:staging:b');
    const tentativaLimpeza = ix((r) => r.sql.includes('pg_try_advisory_xact_lock(') && r.args?.[0] === 'wa-audio-limpeza:staging:b');
    const exclusiva = ix((r) => /pg_advisory_xact_lock\(hashtextextended/.test(r.sql) && r.args?.[0] === 'wa-audio:staging:b');
    const releitura = registro.findLastIndex((r) => r.sql.includes('FROM assinatura_isencoes'));
    // (A transação própria, fora da trava do rodízio, é provada no PostgreSQL: audio-multiempresa.postgres.test.ts.)
    const ordemDaLimpeza = massa < 0 ? null
      : rodizio >= 0 && rodizio < tentativaReserva && tentativaReserva < tentativaLimpeza
        && tentativaLimpeza < exclusiva && exclusiva < releitura && releitura < massa;
    return {
      resultado, baixados, ordemDaLimpeza,
      idsApagados: !!m && m.args?.[0] === 'b' && m.args?.[1] === 'staging' && !/LIMIT|SKIP LOCKED|conversa/i.test(m.sql)
        && m.sql.includes("estado='PENDENTE'") && m.sql.includes("entrada_midia_tipo='AUDIO'") && m.sql.includes('texto IS NULL') && m.sql.includes("direcao='ENTRADA'")
        && (lotes < 0 || massa < lotes),
      selecaoDasNotas: registro.some((r) => r.sql.includes("m.entrada_midia_tipo='AUDIO'") && r.sql.includes('m.texto IS NULL') && r.args?.[0] === 'b'),
      processada: tem("SET estado='PROCESSADA' WHERE id=$1 AND estado='PENDENTE' RETURNING id"),
      paraEquipe: tem("UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'"),
      reservada: tem('iniciada_em=clock_timestamp()'),
    };
  };
  // Sem isenção, contrato, teste nem assinatura: SEM_INFORMACAO ⇒ false (definitivo).
  const nada = { resultado: 'SEM_TAREFA', baixados: [], ordemDaLimpeza: null, idsApagados: false, selecaoDasNotas: false, processada: false, paraEquipe: false, reservada: false };
  assert.deepEqual(await rodar(() => false), { resultado: 'ENCAMINHADA', baixados: [], ordemDaLimpeza: true, idsApagados: true, selecaoDasNotas: true, processada: true, paraEquipe: true, reservada: false });
  // Leitura do direito que falha: transitória (SAVEPOINT desfeito), nada apagado, encaminhado nem reservado.
  assert.deepEqual(await rodar(() => { throw new Error('falha de leitura'); }), nada);
  // Sem a 144 (sem marca de áudio): nada a concluir nem apagar; a empresa só é pulada.
  com144.ativo = false;
  try { assert.deepEqual(await rodar(() => false), nada); } finally { com144.ativo = true; }
  // r5: limpeza da empresa em curso (exclusiva obtida ou na fila) ⇒ a reserva não obtém a compartilhada e pula a empresa,
  // sem ler o direito nem limpar.
  assert.deepEqual(await rodar(() => false, { reserva: false }), nada);
  // r5: outra limpeza da mesma empresa em curso ⇒ esta desiste sem esperar a exclusiva nem limpar.
  assert.deepEqual(await rodar(() => false, { limpeza: false }), nada);
  // r5: o direito volta entre a reserva e a limpeza ⇒ a releitura sob a exclusiva vê o direito e nada é limpo.
  let leituras = 0;
  assert.deepEqual(await rodar(() => ++leituras > 1), nada);
  assert.equal(leituras, 2, 'a limpeza releu o direito');
});

// Wall-e A1 r3 (Astra r2, P1): contato retirado da lista de permitidos entre a recepção e a reserva ⇒ ZERO downloads e a
// nota vai para a equipe (causa ENTRADA_OU_CONTATO_REVOGADO). Entrada que já não está PROCESSANDO, já tem texto, ou
// conversa nova/ausente também não é baixada.
test('Wall-e A1 r3: contato não permitido ou entrada fora de PROCESSANDO antes do download não baixa nada', async () => {
  const entradaAudio = { ...mensagem, id: 'ma', direcao: 'ENTRADA', origem_id: null, texto: null, entrada_midia_tipo: 'AUDIO', entrada_midia_id: 'midia-1' } as Mensagem;
  const rodar = async (permitido: boolean, linhaAntes: { estado: string; vazia: boolean }, conversaAntes: Conversa | null = conversa) => {
    const baixados: string[] = [], causas: string[] = [], comandos: string[] = [];
    let leiturasConversa = 0;
    const worker = carregar(async (sql) => {
      comandos.push(sql);
      if (sql.includes('SELECT id FROM empresas')) return { rows: [{ id: 'e' }] };
      if (sql.includes('SELECT m.*')) return { rows: [entradaAudio] };
      // 1ª leitura: reserva; 2ª: revalidação antes do download; as demais voltam à conversa intacta.
      if (sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) { leiturasConversa++; return { rows: leiturasConversa === 2 ? (conversaAntes ? [conversaAntes] : []) : [conversa] }; }
      if (sql.startsWith('SELECT estado,texto IS NULL AS vazia')) return { rows: [sql.endsWith('FOR UPDATE') ? { estado: 'PROCESSANDO', vazia: true } : linhaAntes] };
      return { rows: [] };
    }, true, permitido);
    const aviso = console.warn;
    console.warn = (...a: unknown[]) => { if (String(a[0]).includes('áudio não transcrito')) causas.push((s => JSON.parse(s.slice(s.indexOf('{'))).falha)(String(a[0]))); };
    try {
      await worker.processarAtendimento({
        interpretar: async () => { throw Error('IA proibida'); }, enviar: async () => { throw Error('envio proibido'); }, direitoModelo: async () => true,
        baixarAudio: async (_e: string, id: string) => { baixados.push(id); return { bytes: new Uint8Array([1]), mime: 'audio/ogg' }; },
        direitoAudio: async () => true,
        transcrever: async () => ({ ok: false, causa: 'SEM_PRECO' }),
      } as never);
    } finally { console.warn = aviso; }
    return { baixados, causas, paraEquipe: comandos.some((s) => s.includes("UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'")) };
  };
  const processando = { estado: 'PROCESSANDO', vazia: true };
  assert.deepEqual(await rodar(false, processando), { baixados: [], causas: ['ENTRADA_OU_CONTATO_REVOGADO'], paraEquipe: true }, 'contato retirado: nenhum download');
  assert.deepEqual((await rodar(true, { estado: 'CANCELADA', vazia: true })).baixados, [], 'entrada já fora de PROCESSANDO');
  assert.deepEqual((await rodar(true, { estado: 'PROCESSANDO', vazia: false })).baixados, [], 'entrada já com texto');
  assert.deepEqual((await rodar(true, processando, { ...conversa, versao: 4 })).baixados, [], 'conversa com versão nova');
  assert.deepEqual((await rodar(true, processando, null)).baixados, [], 'conversa ausente');
  // Controle: tudo vigente ⇒ baixa.
  assert.deepEqual(await rodar(true, processando), { baixados: ['midia-1'], causas: ['SEM_PRECO'], paraEquipe: true });
});

// Wall-e A1 r3 (Astra r2, P2): empresa suspensa durante o download ou a transcrição, com a entrada ainda PROCESSANDO na
// conversa certa ⇒ passagem por áudio não transcrito (nada de CANCELADA silenciosa), sem gravar o texto.
test('Wall-e A1 r3: empresa suspensa durante o download ou a transcrição encaminha à equipe sem gravar texto', async () => {
  for (const etapa of ['download', 'transcrição'] as const) {
    const entrada = { ...mensagem, direcao: 'ENTRADA', origem_id: null, texto: null, entrada_midia_tipo: 'AUDIO', entrada_midia_id: 'midia-1' } as Mensagem;
    const comandos: string[] = [];
    let suspensa = false;
    const worker = carregar(async (sql) => {
      comandos.push(sql);
      if (sql.includes('SELECT id FROM empresas')) return { rows: suspensa ? [] : [{ id: 'e' }] };
      if (sql.includes('SELECT m.*')) return { rows: [entrada] };
      if (sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return { rows: [conversa] };
      if (sql.startsWith('SELECT estado,texto IS NULL AS vazia')) return { rows: [{ estado: 'PROCESSANDO', vazia: true }] };
      return { rows: [] };
    });
    const aviso = console.warn;
    console.warn = () => {};
    let resultado: string;
    try {
      resultado = await worker.processarAtendimento({
        interpretar: async () => { throw Error('IA proibida'); }, enviar: async () => { throw Error('envio proibido'); }, direitoModelo: async () => true,
        baixarAudio: async () => { if (etapa === 'download') suspensa = true; return { bytes: new Uint8Array([1]), mime: 'audio/ogg' }; },
        direitoAudio: async () => true,
        transcrever: async () => { suspensa = true; return { ok: true, texto: 'texto depois da suspensão' }; },
      } as never);
    } finally { console.warn = aviso; }
    assert.equal(resultado, 'ENCAMINHADA', etapa);
    assert.ok(comandos.some((s) => s.includes("UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'")), etapa + ': equipe');
    assert.ok(comandos.some((s) => s.startsWith("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1 AND empresa_id=$2")), etapa + ': PROCESSADA');
    assert.ok(!comandos.some((s) => s.startsWith("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id=$1 AND estado='PROCESSANDO' AND empresa_id")), etapa + ': não cancela');
    assert.ok(!comandos.some((s) => s.includes("texto_origem='TRANSCRICAO_AUDIO'")), etapa + ': sem texto');
  }
});

test('Wall-e A1 r3: versão nova da conversa (entrada nova) durante a transcrição não grava o texto; a nota vai para a equipe', async () => {
  for (const versaoNova of [false, true]) {
    const entrada = { ...mensagem, direcao: 'ENTRADA', origem_id: null, texto: null, entrada_midia_tipo: 'AUDIO', entrada_midia_id: 'midia-1' } as Mensagem;
    const comandos: string[] = [];
    let atual = conversa;
    const worker = carregar(async (sql) => {
      comandos.push(sql);
      if (sql.includes('SELECT id FROM empresas')) return { rows: [{ id: 'e' }] };
      if (sql.includes('SELECT m.*')) return { rows: [entrada] };
      if (sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return { rows: [atual] };
      if (sql.startsWith('SELECT estado,texto IS NULL AS vazia')) return { rows: [{ estado: 'PROCESSANDO', vazia: true }] };
      return { rows: [] };
    });
    const aviso = console.warn;
    console.warn = () => {};
    let resultado: string;
    try {
      resultado = await worker.processarAtendimento({
        interpretar: async () => { throw Error('IA proibida'); }, enviar: async () => { throw Error('envio proibido'); }, direitoModelo: async () => true,
        baixarAudio: async () => ({ bytes: new Uint8Array([1]), mime: 'audio/ogg' }),
        direitoAudio: async () => true,
        transcrever: async () => { if (versaoNova) atual = { ...conversa, versao: Number(conversa.versao) + 1 }; return { ok: true, texto: 'quero orçamento' }; },
      } as never);
    } finally { console.warn = aviso; }
    const gravou = comandos.some((s) => s.includes("texto_origem='TRANSCRICAO_AUDIO'"));
    if (!versaoNova) { assert.equal(gravou, true, 'controle: mesma versão grava o texto'); continue; }
    assert.equal(resultado, 'ENCAMINHADA', 'versão nova: encaminhada');
    assert.equal(gravou, false, 'versão nova: texto não gravado');
    assert.ok(comandos.some((s) => s.startsWith("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1 AND empresa_id=$2")), 'versão nova: PROCESSADA');
    assert.ok(comandos.some((s) => s.includes("UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'")), 'versão nova: equipe');
  }
});
test('Wall-e A1 (D-TA-2): aviso de transcrição na resposta automática da fase B, só para nota de voz transcrita e só enquanto devido', async () => {
  const resposta = 'Vou encaminhar seu pedido para um atendente. A resposta dependerá do horário da equipe.';
  const NOTA = { texto: 'quero falar com alguém', texto_origem: 'TRANSCRICAO_AUDIO' }, DIGITADA = { texto: 'quero falar com alguém', texto_origem: null };
  // `historico`: linhas da leitura do histórico (ORDER BY criada_em DESC: a primeira é a mais recente pelo horário do evento).
  const casos = [
    { nome: 'primeira nota transcrita', origem: 'TRANSCRICAO_AUDIO', historico: [NOTA], anterior: false, audio: true, m144: true, m082: true, aviso: true },
    { nome: 'aviso já aceito pelo provedor', origem: 'TRANSCRICAO_AUDIO', historico: [NOTA], anterior: true, audio: true, m144: true, m082: true, aviso: false },
    { nome: 'mensagem digitada', origem: null, historico: [DIGITADA], anterior: false, audio: true, m144: true, m082: true, aviso: false },
    { nome: 'chave do áudio desligada', origem: 'TRANSCRICAO_AUDIO', historico: [NOTA], anterior: false, audio: false, m144: true, m082: true, aviso: false },
    { nome: '144 ausente', origem: 'TRANSCRICAO_AUDIO', historico: [NOTA], anterior: false, audio: true, m144: false, m082: true, aviso: false },
    { nome: '082 ausente (sem fonte para a marca)', origem: 'TRANSCRICAO_AUDIO', historico: [NOTA], anterior: false, audio: true, m144: true, m082: false, aviso: false },
    // r2 (achado 1): a tarefa é da última a CHEGAR, mas a resposta é à mais recente pelo horário do evento; o aviso segue a resposta.
    { nome: 'ordem invertida: a digitada (evento anterior) disparou, a respondida é a nota', origem: null, historico: [NOTA, { ...DIGITADA, texto: 'oi' }], anterior: false, audio: true, m144: true, m082: true, aviso: true },
    { nome: 'ordem invertida: a nota (evento anterior) disparou, a respondida é a digitada', origem: 'TRANSCRICAO_AUDIO', historico: [DIGITADA, { ...NOTA, texto: 'oi' }], anterior: false, audio: true, m144: true, m082: true, aviso: false },
    { nome: 'histórico vazio: vale a própria entrada', origem: 'TRANSCRICAO_AUDIO', historico: [], anterior: false, audio: true, m144: true, m082: true, aviso: true },
  ] as const;
  try {
    for (const caso of casos) {
      audioLigado.ativo = caso.audio; com144.ativo = caso.m144; com082.ativo = caso.m082;
      const entrada = { ...mensagem, direcao: 'ENTRADA', origem_id: null, texto: 'quero falar com alguém', texto_origem: caso.origem } as Mensagem;
      const comandos: { sql: string; args?: unknown[] }[] = [];
      const worker = carregar(async (sql, args) => {
        comandos.push({ sql, args });
        if (sql.includes('SELECT id FROM empresas')) return { rows: [{ id: 'e' }] };
        if (sql.includes('SELECT m.*')) return { rows: [entrada] };
        if (sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return { rows: [conversa] };
        if (sql.includes('SELECT texto,')) return { rows: caso.historico.map((h) => ({ ...h })) };
        if (sql.includes("fonte->>'avisoTranscricao'='true'")) return { rows: caso.anterior ? [{ '?column?': 1 }] : [] };
        return { rows: [] };
      });
      await worker.processarAtendimento({ interpretar: async () => ({ intencao: 'HUMANO' as const, perguntaId: null, data: null, convidados: null }), enviar: async () => 'id', direitoModelo: async () => true });
      const leitura = comandos.find((c) => c.sql.includes('SELECT texto,'))!;
      assert.match(leitura.sql, /SELECT texto,id,to_jsonb\(m\)->>'texto_origem' AS texto_origem FROM whatsapp_atendimento_mensagens m /, `${caso.nome}: origem lida na mesma linha, sem citar a coluna da 144`);
      const saida = comandos.find((c) => c.sql.includes("'SAIDA',$5,'PENDENTE',$6"));
      assert.equal(saida?.args?.[4], caso.aviso ? `${core.AVISO_TRANSCRICAO}\n\n${resposta}` : resposta, caso.nome);
      // r2 (achados 2 e 3): a saída com o aviso leva a marca em `fonte`; sem o aviso, a fase B continua sem `fonte`.
      assert.equal(saida?.args?.[6], caso.aviso ? JSON.stringify({ avisoTranscricao: true }) : undefined, `${caso.nome}: marca do aviso`);
      assert.equal(/,fonte\) VALUES/.test(saida!.sql), caso.aviso, `${caso.nome}: coluna fonte só com o aviso`);
      const consulta = comandos.find((c) => c.sql.includes("fonte->>'avisoTranscricao'='true'"));
      // A conferência só roda quando a entrada RESPONDIDA é nota transcrita, com a chave, a 082 e a 144; olha só saídas
      // automáticas aceitas pelo provedor e com a marca (nunca o começo do texto).
      const respondida = caso.historico.length ? caso.historico[0].texto_origem : caso.origem;
      assert.equal(!!consulta, respondida !== null && caso.audio && caso.m144 && caso.m082, `${caso.nome}: conferência do aviso anterior`);
      if (consulta) {
        assert.deepEqual(consulta.args, ['c', 'e', 'staging'], `${caso.nome}: escopo da conversa`);
        assert.match(consulta.sql, /direcao='SAIDA'\s+AND autor_usuario_id IS NULL AND estado IN \('SUBMETIDA','ENTREGUE'\) AND fonte->>'avisoTranscricao'='true' LIMIT 1/, `${caso.nome}: só saída automática aceita e marcada`);
        assert.doesNotMatch(consulta.sql, /starts_with/, `${caso.nome}: o começo do texto não conta`);
      }
    }
  } finally { audioLigado.ativo = true; com144.ativo = true; com082.ativo = false; }
});
test('Wall-e A1 r2 (achado 3): chave do áudio revalidada no despacho — saída marcada sai sem o aviso e o texto gravado acompanha', async () => {
  const A = core.AVISO_TRANSCRICAO, R = 'Temos o sábado livre.', marca = { avisoTranscricao: true };
  const foto = { midia_tipo: 'IMAGEM' as const, midia_url: 'https://cdn.exemplo.test/salgados.jpg' };
  const casos = [
    { nome: 'texto marcado, chave desligada', m: { texto: `${A}\n\n${R}`, fonte: marca }, audio: false, enviado: { tipo: 'TEXTO', texto: R }, regravado: R },
    { nome: 'texto marcado, chave ligada', m: { texto: `${A}\n\n${R}`, fonte: marca }, audio: true, enviado: { tipo: 'TEXTO', texto: `${A}\n\n${R}` }, regravado: undefined },
    { nome: 'mesmo começo sem a marca, chave desligada', m: { texto: `${A}\n\n${R}`, fonte: null }, audio: false, enviado: { tipo: 'TEXTO', texto: `${A}\n\n${R}` }, regravado: undefined },
    { nome: 'marca com outras chaves (Wall-e), chave desligada', m: { texto: `${A}\n\n${R}`, fonte: { tipo: 'WALLE', fontes: [], ...marca } }, audio: false, enviado: { tipo: 'TEXTO', texto: R }, regravado: R },
    { nome: 'foto sem legenda original, chave desligada', m: { ...foto, texto: A, fonte: marca }, audio: false, enviado: { tipo: 'IMAGEM', url: foto.midia_url, legenda: null }, regravado: null },
    { nome: 'foto com legenda, chave desligada', m: { ...foto, texto: `${A}\n\nSalgados`, fonte: marca }, audio: false, enviado: { tipo: 'IMAGEM', url: foto.midia_url, legenda: 'Salgados' }, regravado: 'Salgados' },
    { nome: 'saída da equipe com a marca (não é do worker), chave desligada', m: { texto: `${A}\n\n${R}`, fonte: marca, autor_usuario_id: 'u', origem_id: null }, audio: false, enviado: { tipo: 'TEXTO', texto: `${A}\n\n${R}` }, regravado: undefined, equipe: true },
  ];
  try {
    for (const caso of casos) {
      audioLigado.ativo = caso.audio;
      const saida = { ...mensagem, ...caso.m } as Mensagem;
      const conv = caso.equipe ? { ...conversa, estado: 'HUMANO' as const, responsavel_id: 'u' } : conversa;
      const comandos: { sql: string; args?: unknown[] }[] = [];
      const worker = carregar(async (sql, args) => {
        comandos.push({ sql, args });
        if (sql.includes('SELECT id FROM empresas')) return { rows: [{ id: 'e' }] };
        if (sql.includes('SELECT m.*')) return { rows: [saida] };
        if (sql.includes('SELECT * FROM whatsapp_atendimento_conversas')) return { rows: [conv] };
        if (sql.includes('FROM usuarios_administrativos')) return { rows: [{ id: 'u' }] };
        return { rows: [] };
      });
      const enviados: unknown[] = [];
      assert.equal(await worker.processarAtendimento({ interpretar: async () => { throw Error('IA proibida'); }, enviar: async (_c: string, conteudo: unknown) => { enviados.push(conteudo); return 'gs-1'; } } as never), 'SUBMETIDA', caso.nome);
      assert.deepEqual(enviados, [caso.enviado], `${caso.nome}: o que vai ao provedor`);
      const regravacao = comandos.filter((c) => c.sql.includes("SET texto=$2,fonte=NULLIF(fonte-'avisoTranscricao','{}'::jsonb) WHERE id=$1 AND estado='PROCESSANDO'"));
      assert.deepEqual(regravacao.map((c) => c.args), caso.regravado === undefined ? [] : [['m', caso.regravado]], `${caso.nome}: texto e marca gravados iguais ao envio`);
      // A regravação vem antes de ENVIANDO (na mesma transação travada).
      if (regravacao.length) assert.ok(comandos.indexOf(regravacao[0]) < comandos.findIndex((c) => c.sql.includes('SET estado=$2,iniciada_em=clock_timestamp()') && c.args?.[1] === 'ENVIANDO'), `${caso.nome}: antes de ENVIANDO`);
    }
  } finally { audioLigado.ativo = true; }
});
