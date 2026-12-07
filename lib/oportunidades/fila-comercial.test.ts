import test from 'node:test';
import assert from 'node:assert/strict';
import {autoriaDaPromessa,classificar,dataDoItem,dataPrometida,filaDoItem,PRIORIDADE_FILA,promessaVigente,type Sinal} from './fila-comercial.ts';
import {saidaDaEquipe,saidaResponde} from './mensagem-proposta.ts';
import {AGORA_MENSAGENS,AGORA_SEQUENCIAS,AGORA_TABELA,AUTORIA_X_ESTADO,ciclo,esperadoDoCiclo,HOJE_MENSAGENS,HOJE_SEQUENCIAS,HOJE_TABELA,PROMESSAS_EM_MENSAGENS,SEQUENCIAS,SEQUENCIAS_DA_PASSAGEM,sinalDasMensagens,sinalDasSaidas,TABELA,type MensagemAutoria,type Operacao} from './fila-comercial-sequencias.test-apoio.ts';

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

test('promessa nas mensagens (Astra r7): data inválida não ocupa o lugar da promessa válida anterior',()=>{
  const erradas=PROMESSAS_EM_MENSAGENS.flatMap(({nome,mensagens,data,prometidaEm,motivo,fila})=>{
    const p=promessaVigente(mensagens), s=sinalDasMensagens(mensagens,p);
    const m=classificar(s,HOJE_MENSAGENS,AGORA_MENSAGENS), f=m?filaDoItem(s,m):null;
    return p.data===data&&p.prometidaEm===prometidaEm&&m===motivo&&f===fila?[]:[`${nome}: ${JSON.stringify(p)} ${m}/${f}`];
  });
  assert.deepEqual(erradas,[]);
  // A ordem das mensagens na entrada não muda a escolha.
  for (const {mensagens,data} of PROMESSAS_EM_MENSAGENS) assert.equal(promessaVigente([...mensagens].reverse()).data,data);
});

test('produto cartesiano (Astra r6): promessa × proposta × entrada × ação dão o motivo e a fila da ESPEC',()=>{
  assert.equal(TABELA.length,5*4*3*4);
  const erradas=TABELA.flatMap(({nome,sinal,motivo,fila})=>{
    const m=classificar(sinal,HOJE_TABELA,AGORA_TABELA), f=m?filaDoItem(sinal,m):null;
    return m===motivo&&f===fila?[]:[`${nome}: ${m}/${f} (ESPEC ${motivo}/${fila})`];
  });
  assert.deepEqual(erradas,[]);
  const combinacoes=new Set(TABELA.map(({motivo,fila})=>`${motivo}/${fila}`));
  for (const c of ['Retorno vencido/Follow-up','Retorno vencido/Propostas a retomar','Retorno para hoje/Follow-up','Retorno para hoje/Propostas a retomar',
    'Mensagem aguardando resposta/Follow-up','Proposta aguardando cliente/Propostas a retomar','null/null']) assert.ok(combinacoes.has(c),c);
});

test('promessa cumprida não encerra a avaliação: a proposta posterior continua candidata (Astra r6)',()=>{
  const linha=TABELA.find(({fatos:f})=>f.promessa==='cumprida'&&f.proposta==='depois, mais de 48 h'&&f.entrada==='nenhuma'&&f.acao==='nenhuma')!;
  assert.deepEqual([classificar(linha.sinal,HOJE_TABELA,AGORA_TABELA),linha.fila],['Proposta aguardando cliente','Propostas a retomar']);
});

test('a data do item vem da situação escolhida: só retorno pendente leva a data do compromisso',()=>{
  for (const {sinal} of TABELA) {
    const m=classificar(sinal,HOJE_TABELA,AGORA_TABELA);
    assert.equal(dataDoItem(m,sinal.data),m==='Retorno vencido'||m==='Retorno para hoje'?sinal.data:null);
  }
  assert.deepEqual(PRIORIDADE_FILA.map(([,m])=>m),[null,null,'Retorno vencido','Retorno para hoje','Mensagem aguardando resposta','Proposta aguardando cliente']);
});

test('ciclos de escrita: revisar, adiar e concluir seguidos de releitura',()=>{
  const erradas:string[]=[];
  let ciclos=0;
  for (const {nome,fatos,motivo} of TABELA) {
    if (motivo===null) continue;
    for (const op of ['revisar','adiar','concluir'] as Operacao[]) {
      ciclos++;
      const depois=classificar(ciclo(fatos,motivo,op),HOJE_TABELA,AGORA_TABELA), esperado=esperadoDoCiclo(motivo,op,fatos.acao!=='nenhuma');
      if (depois!==esperado) erradas.push(`${nome} → ${op}: ${depois} (esperado ${esperado})`);
      // Revisar mensagem nova nunca a transforma em retorno vencido.
      if (op==='revisar'&&motivo==='Mensagem aguardando resposta'&&depois==='Retorno vencido') erradas.push(`${nome}: mensagem virou retorno vencido`);
    }
  }
  assert.deepEqual(erradas,[]);
  assert.ok(ciclos>100,`${ciclos} ciclos`);
});

test('autoria da saída (Astra r10, opção A): a equipe sempre responde; o Wall-e só com a conversa em IA',()=>{
  assert.deepEqual([saidaDaEquipe({autorUsuarioId:'u',fonte:null}),saidaDaEquipe({autorUsuarioId:null,fonte:{tipo:'APP_WHATSAPP'}}),
    saidaDaEquipe({autorUsuarioId:null,fonte:{tipo:'WALLE'}}),saidaDaEquipe({autorUsuarioId:null,fonte:null}),saidaDaEquipe({autorUsuarioId:null,fonte:{}})],
    [true,true,false,false,false]);
  const walle={autorUsuarioId:null,fonte:{tipo:'WALLE'}}, eco={autorUsuarioId:null,fonte:{tipo:'APP_WHATSAPP'}};
  assert.deepEqual(['IA','AGUARDANDO_HUMANO','HUMANO'].map((e)=>[saidaResponde(walle,e),saidaResponde(eco,e)]),[[true,true],[false,true],[false,true]]);
  const agora=Date.now(), hoje='2026-12-02';
  const erradas=AUTORIA_X_ESTADO.flatMap((l)=>{
    const s=sinalDasSaidas(l.mensagens,agora,l.estado,saidaResponde), m=classificar(s,hoje,agora), f=m?filaDoItem(s,m):null;
    return m===l.motivo&&f===l.fila?[]:[`${l.nome}: ${m}/${f}`];
  });
  assert.deepEqual(erradas,[]);
  assert.equal(AUTORIA_X_ESTADO.length,40);
  assert.ok(AUTORIA_X_ESTADO.some((l)=>l.motivo===null)&&AUTORIA_X_ESTADO.some((l)=>l.motivo!==null),'a tabela tem os dois lados');
  // As sequências (i) a (iv): passar para humano, assumir, responder e devolver ao robô, passo a passo.
  for(const [nome,passos] of Object.entries(SEQUENCIAS_DA_PASSAGEM)){
    const mensagens:MensagemAutoria[]=[];
    for(const passo of passos){
      if(passo.nova) mensagens.push(passo.nova);
      assert.equal(classificar(sinalDasSaidas(mensagens,agora,passo.estado,saidaResponde),hoje,agora),passo.motivo,`${nome}: ${passo.passo}`);
    }
  }
});
