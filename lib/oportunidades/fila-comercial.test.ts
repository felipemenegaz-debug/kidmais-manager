import test from 'node:test';
import assert from 'node:assert/strict';
import {classificar,dataPrometida,type Sinal} from './fila-comercial.ts';

const agora=Date.parse('2026-12-02T15:00:00Z'), hoje='2026-12-02';
const horas=(n:number)=>new Date(agora-n*3600000).toISOString();
test('promessas usam o dia da conversa e distinguem a data da festa',()=>{
  assert.equal(dataPrometida('Te retorno amanhã.','2026-12-31'),'2027-01-01');
  assert.equal(dataPrometida('Me chame sexta-feira','2026-12-02'),'2026-12-04');
  assert.equal(dataPrometida('Vou te ligar dia 12/12/2026','2026-12-02'),'2026-12-12');
  assert.equal(dataPrometida('A festa é amanhã','2026-12-02'),null);
  assert.equal(dataPrometida('Não te retorno amanhã','2026-12-02'),null);
});
const vazio:Sinal={entrada:null,saida:null,feita:null,data:null,proposta:null};
const casos:[string,Partial<Sinal>,string|null][]=[
  ['retorno vencido',{data:'2026-12-01'},'Retorno vencido'],
  ['retorno para hoje',{data:hoje},'Retorno para hoje'],
  ['entrada sem resposta',{entrada:horas(2)},'Mensagem aguardando resposta'],
  ['entrada recente',{entrada:horas(0.5)},null],
  ['já respondida',{entrada:horas(5),saida:horas(3)},null],
  ['retorno combinado para depois',{entrada:horas(8),data:'2026-12-04'},null],
  ['retorno de hoje respondido',{data:hoje,saida:horas(2)},null],
  ['resposta anterior ao agendamento não cumpre',{data:'2026-12-01',saida:horas(5),acaoCriadaEm:horas(4)},'Retorno vencido'],
  ['resposta posterior ao agendamento cumpre',{data:'2026-12-01',saida:horas(3),acaoCriadaEm:horas(4)},null],
  ['enviada e sem retorno',{proposta:horas(50),feita:horas(50)},'Proposta aguardando cliente'],
  ['proposta recente',{proposta:horas(40)},null],
  ['ação posterior concluída',{proposta:horas(50),feita:horas(20)},null],
  ['cliente respondeu à proposta',{proposta:horas(50),entrada:horas(3)},'Mensagem aguardando resposta'],
];
for(const [nome,sinal,esperado] of casos) test(nome,()=>assert.equal(classificar({...vazio,...sinal},hoje,agora),esperado));
