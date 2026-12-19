import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarModulo } from '../../../lib/acessos/teste-carregador.ts';
import { MarketingError } from '../../../lib/marketing/erros.ts';

const ids=Array.from({length:6},(_,n)=>'00000000-0000-4000-8000-00000000000'+(n+1));
const [empresa,ator,alvoId,cliente,tarefa,nova]=ids;
const esperado={acao:'concluir',alvo:{tipo:'CONTATO',id:alvoId},esperada:tarefa};
const proxima={tipo:'WhatsApp',data:'2026-12-18',responsavelId:ator};

function simular(){
  let aberta:string|null=tarefa,feita=false,clienteVinculado:string|null=cliente;
  const gravacoes:string[]=[];
  const historico:Array<{tipoEvento:string;metadata:Record<string,unknown>}>=[];
  const tx={
    async query(sql:string,params:unknown[]=[]){
      const rows=(valores:object[]=[])=>({rows:valores});
      if(sql.includes('to_regclass')) return rows([{ok:true}]);
      if(sql.includes('SELECT cliente_id')) {
        assert.deepEqual(params,[empresa,alvoId]);
        return rows([{status:'EM_ATENDIMENTO',cliente_id:clienteVinculado}]);
      }
      if(sql.includes('k.fechamento_id IS NOT NULL')) return rows();
      if(sql.includes('encerrada_em IS NULL')) return rows(aberta?[{id:aberta,versao:'1'}]:[]);
      if(sql.includes("resultado='FEITA'")&&sql.includes('SELECT')){
        assert.deepEqual(params,[empresa,alvoId,tarefa]);
        return rows(feita?[{resultado:'FEITA'}]:[]);
      }
      if(sql.includes('FROM eventos_historico_cliente')){
        const [,id,anterior,tipo,data,observacao,responsavel]=params;
        assert.equal(id,alvoId);
        assert.match(sql,/entidade_id=\$2::uuid/);
        const evento=historico.find(h=>h.tipoEvento==='OPORTUNIDADE_PROXIMA_ACAO'&&h.metadata.anteriorId===anterior
          &&h.metadata.tipo===tipo&&h.metadata.data===data&&(h.metadata.observacao??'')===observacao&&h.metadata.responsavelId===responsavel);
        return rows(evento?[{id:evento.metadata.acaoId}]:[]);
      }
      if(sql.includes('FROM memberships')) return rows([{}]);
      if(sql.startsWith('UPDATE oportunidades_acoes')&&sql.includes("resultado='FEITA'")){
        assert.deepEqual(params,[empresa,tarefa]);
        feita=true;aberta=null;gravacoes.push('concluir');return rows();
      }
      if(sql.startsWith('INSERT INTO oportunidades_acoes')){
        aberta=nova;gravacoes.push('retorno');return rows([{id:nova}]);
      }
      if(sql.startsWith('UPDATE marketing_contatos SET responsavel_id')){
        gravacoes.push('responsável');return rows();
      }
      throw new Error('SQL não previsto no teste: '+sql);
    },
  };
  const {executarOportunidade}=carregarModulo('lib/oportunidades/service.ts',{
    'pre-reserva/destinacao':{},'saas/provar-tenant':{},'clientes/repositories/auditoria.repository':{},
    'fechamentos/repositories/revisao.repository':{},'fechamentos/services/revisao-operacional.service':{},
    'agenda/trava-configuracao':{},'marketing/contatos':{clienteDoContato(){throw new Error('replay tentou vincular cliente');}},
    'marketing/conversao':{exigirContatoEditavel:async()=>{}},
    'marketing/erros':{MarketingError,conflito:(msg:string)=>{throw new MarketingError('CONFLITO',msg,409);}},
    'oportunidades/perda':{},'contratos/reservas/encerrar':{},
    'clientes/repositories/historico.repository':{registrarEventoHistorico:async(e:typeof historico[number])=>{historico.push(e);}},
  }) as {executarOportunidade:(...args:unknown[])=>Promise<{id:string}>};
  return {
    gravacoes,historico,
    executar:(cmd:object)=>executarOportunidade(tx,empresa,ator,cmd,true),
    semCliente:()=>{clienteVinculado=null;},
    remarcada:()=>{aberta=nova;},
  };
}

test('serviço encerra só a tarefa, registra uma vez e reconhece replay sem cliente atual',async()=>{
  const s=simular();
  assert.deepEqual(await s.executar(esperado),{id:tarefa});
  s.semCliente();
  assert.deepEqual(await s.executar(esperado),{id:tarefa});
  assert.deepEqual(s.gravacoes,['concluir']);
  assert.deepEqual(s.historico.map(h=>h.tipoEvento),['OPORTUNIDADE_ACAO_FEITA']);
  await assert.rejects(s.executar({...esperado,proxima}),{httpStatus:409});
});

test('serviço devolve a próxima tarefa histórica no replay idêntico e recusa outro retorno',async()=>{
  const s=simular(),cmd={...esperado,proxima};
  assert.deepEqual(await s.executar(cmd),{id:nova});
  s.semCliente();
  assert.deepEqual(await s.executar(cmd),{id:nova});
  assert.deepEqual(s.gravacoes,['concluir','retorno','responsável']);
  assert.deepEqual(s.historico.map(h=>h.tipoEvento),['OPORTUNIDADE_ACAO_FEITA','OPORTUNIDADE_PROXIMA_ACAO']);
  await assert.rejects(s.executar({...cmd,proxima:{...proxima,observacao:'Mudança'}}),{httpStatus:409});
});

test('serviço acusa conflito se outra operação já substituiu a tarefa',async()=>{
  const s=simular();
  s.remarcada();
  s.semCliente();
  await assert.rejects(s.executar(esperado),{httpStatus:409});
  assert.deepEqual(s.gravacoes,[]);
});
