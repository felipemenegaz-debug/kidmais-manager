import test from 'node:test';
import assert from 'node:assert/strict';
import {autoriaDaPromessa,classificar,dataPrometida,filaDoItem,type Sinal} from './fila-comercial.ts';
import {AGORA_SEQUENCIAS,HOJE_SEQUENCIAS,SEQUENCIAS} from './fila-comercial-sequencias.ts';

test('autoria da promessa: decide a frase do compromisso, não outra frase da mesma mensagem',()=>{
  // Saída da equipe: a promessa vale mesmo com "pode me" em outra frase.
  assert.equal(autoriaDaPromessa('SAIDA','Você pode me mandar os detalhes. Eu te retorno amanhã.'),true);
  assert.equal(autoriaDaPromessa('SAIDA','Eu te retorno amanhã.'),true);
  // Pedido na frase do compromisso: numa saída é a equipe pedindo para ser chamada, não promessa da equipe.
  assert.equal(autoriaDaPromessa('SAIDA','Pode me ligar amanhã.'),false);
  assert.equal(autoriaDaPromessa('SAIDA','Tudo certo. Me chame sexta-feira'),false);
  // Entrada: só o pedido do cliente na frase do compromisso; a promessa do próprio cliente não vira retorno da equipe.
  assert.equal(autoriaDaPromessa('ENTRADA','Obrigado. Pode me ligar amanhã.'),true);
  assert.equal(autoriaDaPromessa('ENTRADA','Pode me mandar o preço. Eu te retorno amanhã.'),false);
  assert.equal(autoriaDaPromessa('ENTRADA','Eu te retorno amanhã.'),false);
  // Sem data explícita no fim, nenhuma das duas.
  assert.equal(autoriaDaPromessa('SAIDA','Eu te retorno amanhã. Pode me mandar os detalhes?'),false);
  assert.equal(autoriaDaPromessa('ENTRADA','Pode me ligar?'),false);
});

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

test('tabela de sequências: promessa, saída e entrada em ordens e datas diferentes dão o motivo e a fila esperados',()=>{
  const erradas=SEQUENCIAS.flatMap(([nome,s,motivo,fila])=>{
    const m=classificar(s,HOJE_SEQUENCIAS,AGORA_SEQUENCIAS), f=m?filaDoItem(s,m):null;
    return m===motivo&&f===fila?[]:[`${nome}: ${m}/${f} (esperado ${motivo}/${fila})`];
  });
  assert.deepEqual(erradas,[]);
  assert.ok(new Set(SEQUENCIAS.map(([,,m])=>m)).size===5,'a tabela cobre os quatro motivos e o fora da fila');
});
