import test from 'node:test';
import assert from 'node:assert/strict';
import {carregarComponente,cssFalso,elementos,texto,tique} from '../teste-componente.ts';
const contato=(n:number)=>({id:String(n),tipo:'CONTATO',nome:'Pessoa '+n,telefone:'6199900'+String(n).padStart(4,'0'),status:'NOVO',versao:'42',etapa:'Novo contato',valor:null,proxima:null,href:'/admin',responsavelId:null,sugerirPerda:true});
function painel(itens:unknown[],podeEditar=true,comprovantes:string[]=[]){
  let dados={itens,podeEditar,gestao:true,triagem:true,hoje:'2026-12-12',responsaveis:[],contadores:{perdidas:0,fechadas:0}};
  const enviados:unknown[]=[];
  const c=carregarComponente('components/admin/oportunidades/Oportunidades.tsx',{
    'next/link':{default:'a'},'./oportunidades.module.css':cssFalso,'./MotivoPerda':{MotivoPerda:()=>null},
    '../SinaisAguardando':{useSinaisAguardando:()=>comprovantes.map(fechamentoId=>({fechamentoId}))},
    '../marketing/comum':{EstadoCarga:()=>null,useMarketing:(url:string)=>({dados,dadosDe:url,carregando:false,falha:null,recarregar:()=>{},setDados:(fn:(d:typeof dados)=>typeof dados)=>{dados=fn(dados);}}),
    enviarMarketing:async(_url:string,p:{contatos:unknown[]})=>{enviados.push(p);return {alterados:p.contatos};}},
  });
  const arvore=()=>elementos(c.render());
  const clicar=(rotulo:string)=>{
    const b=arvore().find(e=>e.type==='button'&&texto(e).startsWith(rotulo));
    assert(b,rotulo);assert(!b.props.disabled);(b.props.onClick as ()=>void)();
  };
  return {arvore,clicar,enviados,NovoContato:c.modulo.NovoContato,conteudo:()=>texto(c.render()),linhas:()=>arvore().filter(e=>e.type==='article')};
}
test('cadastro manual confirma em Entrada, mantém a busca e abre o contato certo mesmo com homônimos',()=>{
  const nome='Nome repetido';
  const itens=[
    contato(1),
    {...contato(2),nome,status:'EM_ATENDIMENTO',etapa:'Em atendimento',dataEvento:'2027-01-01'},
    {...contato(3),nome,status:'EM_ATENDIMENTO',etapa:'Em atendimento',dataEvento:'2027-01-02'},
  ];
  const p=painel(itens);
  p.clicar('Entrada');
  const busca=()=>p.arvore().find(e=>e.type==='input'&&e.props.type==='search')!;
  (busca().props.onChange as (e:unknown)=>void)({target:{value:'Pessoa 1'}});
  p.clicar('Novo contato');
  const formulario=p.arvore().find(e=>e.type===p.NovoContato)!;
  (formulario.props.salvo as (contato:{id:string;nome:string})=>void)({id:'3',nome});
  assert.match(p.conteudo(),/Contato registrado na etapa Em atendimento/);
  assert.equal(busca().props.value,'Pessoa 1');
  assert.deepEqual(p.linhas().map(i=>i.props.id),['1']);
  p.clicar('Ver contato');
  assert.equal(busca().props.value,nome);
  assert.deepEqual(p.linhas().map(i=>i.props.id),['2','3']);
  const detalhe=p.arvore().find(e=>e.props.titulo===nome)!;
  assert.match(texto(detalhe),/02\/01\/2027/);
  assert.doesNotMatch(p.conteudo(),/Contato registrado na etapa/);
});
test('consulta sem edição só oferece nome e o bloqueio mantém a campanha sem sugerir contato',()=>{
  const p=painel([{...contato(1),naoContatar:true,campanha:'Visita sintética'}],false);
  assert.equal(p.arvore().find(e=>e.type==='input'&&e.props.type==='search')!.props.placeholder,'Nome');
  assert.match(p.conteudo(),/Não contatar/);
  assert.match(p.conteudo(),/Visita sintética/);
  assert.doesNotMatch(p.conteudo(),/Revisar contato|Primeiro atendimento/);
});
test('Não contatar preserva tipo, prazo e atraso da ação manual no cartão e na linha',()=>{
  const pessoa={...contato(1),status:'EM_ATENDIMENTO',etapa:'Em atendimento',naoContatar:true,
    proxima:{id:'a',tipo:'Visita',data:'2026-12-11',responsavelId:'u'}};
  const p=painel([pessoa]);
  for(const aba of ['Todas','Funil']){
    p.clicar(aba);
    assert.match(texto(p.linhas()[0]),/Não contatar · Visita · 11\/12\/2026 · atrasada/);
  }
  const futura=painel([{...pessoa,proxima:{...pessoa.proxima,data:'2026-12-15'}}]);
  futura.clicar('Todas');
  assert.match(texto(futura.linhas()[0]),/Não contatar · Visita · 15\/12\/2026/);
  assert.doesNotMatch(texto(futura.linhas()[0]),/atrasada/);
});
test('atraso independe de prioridade de mensagem ou comprovante',()=>{
  const vencida={tipo:'Ligar',data:'2026-12-11',id:'a'};
  const p=painel([{...contato(1),motivo:'Mensagem aguardando resposta',proxima:vencida},
    {...contato(2),tipo:'FECHAMENTO',status:'APROVADO',proxima:vencida},contato(3)],true,['2']);
  const filtro=p.arvore().find(e=>e.type==='select'&&texto(e).includes('Atrasadas'))!;
  (filtro.props.onChange as (e:unknown)=>void)({target:{value:'vencido'}});
  assert.deepEqual(p.linhas().map(l=>l.props.id),['2','1']);
});
test('duplicidade só oferece a mesma unidade',()=>{
  const a={...contato(1),estabelecimentoId:'a'};
  const b={...contato(2),telefone:a.telefone,estabelecimentoId:'b'};
  const p=painel([a,b]);p.clicar('Pessoa 1');assert.doesNotMatch(p.conteudo(),/Possível duplicidade/);
  const q=painel([a,{...b,estabelecimentoId:'a'}]);q.clicar('Pessoa 1');assert.match(q.conteudo(),/Possível duplicidade/);
});
for(const n of [24,100,500])test('fila com '+n+' contatos tem no máximo 12 linhas e quadro limitado por etapa',()=>{
  const itens=Array.from({length:n},(_,i)=>contato(i));
  const p=painel(itens);
  assert.equal(p.linhas().length,12);
  p.clicar('Próxima');assert.equal(p.linhas()[0].props.id,'12');
  p.clicar('Entrada');assert.equal(p.linhas()[0].props.id,'0');
  const b=painel(itens.map(i=>({...i,status:'EM_ATENDIMENTO',etapa:'Em atendimento'})));
  b.clicar('Funil');assert.equal(b.linhas().length,5);b.clicar('Ver todas');assert.equal(b.linhas().length,12);
});
test('lote da Entrada fica na página visível e permite cancelar antes de gravar',async()=>{
  const p=painel(Array.from({length:25},(_,n)=>contato(n)));
  p.clicar('Entrada');
  function selecionar(){
    const caixa=p.arvore().find(e=>e.type==='input'&&e.props.type==='checkbox'&&!e.props['aria-label']);
    assert(caixa);
    (caixa.props.onChange as (e:unknown)=>void)({target:{checked:true}});
  }
  selecionar();
  p.clicar('Arquivar selecionados (12)');
  assert.equal(p.enviados.length,0);
  p.clicar('Voltar');
  p.clicar('Próxima');
  assert.doesNotMatch(p.conteudo(),/Arquivar selecionados/);
  selecionar();
  p.clicar('Arquivar selecionados (12)');
  p.clicar('Confirmar');
  await tique();
  const referencias=Array.from({length:12},(_,n)=>({id:String(n+12),versao:'42',esperada:null}));
  assert.deepEqual(p.enviados,[{acao:'triagem',operacao:'arquivar',contatos:referencias,original:undefined}]);
  assert.deepEqual(p.linhas().map(l=>l.props.id),['24']);
  p.clicar('Desfazer');
  await tique();
  assert.deepEqual(p.enviados[1],{acao:'triagem',operacao:'restaurar',contatos:referencias,original:undefined});
});
test('arquivo em um clique e desfazer enviam apenas referências, sem passar por Feito ou perda',async()=>{
  const p=painel([contato(1)]);p.clicar('Arquivar');await tique();
  assert.equal(p.linhas().length,0);p.clicar('Desfazer');await tique();
  assert.deepEqual(p.enviados,['arquivar','restaurar'].map(operacao=>({acao:'triagem',operacao,contatos:[{id:'1',versao:'42',esperada:null}],original:undefined})));
  assert(!painel([contato(1)],false).conteudo().includes('Arquivar'));
});
test('recarga entre seleção e confirmação não pode arquivar um contato que mudou de página',()=>{
  const itens=Array.from({length:13},(_,i)=>contato(i));
  const p=painel(itens);
  const caixa=p.arvore().find(e=>e.type==='input'&&e.props.type==='checkbox'&&!e.props['aria-label'])!;
  (caixa.props.onChange as (e:unknown)=>void)({target:{checked:true}});
  p.clicar('Arquivar selecionados (12)');
  itens.unshift(contato(99));
  p.clicar('Confirmar');
  assert.deepEqual(p.enviados,[]);
  assert.match(p.conteudo(),/A lista mudou/);
  assert.doesNotMatch(p.conteudo(),/Arquivar selecionados/);
});
test('a ação em aberto mantém data e versão próprias no detalhe e na confirmação',async()=>{
  const p=painel([{...contato(1),proxima:{tipo:'Visita',data:'2026-12-11',id:'a'},versaoAcao:'77',
    retorno:'2026-12-11',dataPromessa:'2026-12-13',promessa:'p',motivo:'Mensagem aguardando resposta'}]);
  p.clicar('Pessoa 1');
  assert.match(p.conteudo(),/Visita em 11\/12\/2026/);
  assert.match(p.conteudo(),/WhatsApp · 13\/12\/2026/);
  p.clicar('Arquivar');p.clicar('Confirmar');await tique();
  assert.deepEqual(p.enviados,[{acao:'triagem',operacao:'arquivar',contatos:[{id:'1',versao:'42',esperada:'a',versaoAcao:'77',promessa:'p'}],original:undefined}]);
});
test('compromisso exige confirmação e Sinal assinado não admite arquivar nem perder',()=>{
  const p=painel([{...contato(1),proxima:{tipo:'Ligar',data:'2026-12-12',id:'a'}}]);
  p.clicar('Arquivar');assert.equal(p.enviados.length,0);assert.match(p.conteudo(),/Há retorno agendado/);
  const s=painel([{...contato(2),tipo:'FECHAMENTO',status:'CONTRATO_ASSINADO',etapa:'Sinal'}]);
  s.clicar('Pessoa 2');assert.doesNotMatch(s.conteudo(),/Registrar perda|Parou de responder|Arquivar/);
});
test('retorno pelo WhatsApp exige confirmação e a versão vista acompanha o arquivo',async()=>{
  const p=painel([{...contato(1),retorno:'2026-12-12',promessa:'mensagem-1'}]);
  p.clicar('Arquivar');assert.match(p.conteudo(),/Há retorno agendado/);
  assert.equal(p.enviados.length,0);p.clicar('Confirmar');await tique();
  assert.deepEqual(p.enviados,[{acao:'triagem',operacao:'arquivar',contatos:[{id:'1',versao:'42',esperada:null,promessa:'mensagem-1'}],original:undefined}]);
});
test('busca por telefone e mensagem pendente antes de contato sem tarefa',()=>{
  const p=painel([contato(1),{...contato(2),motivo:'Mensagem aguardando resposta'}]);
  assert.equal(p.linhas()[0].props.id,'2');
  const busca=p.arvore().find(e=>e.type==='input'&&e.props.type==='search')!;
  (busca.props.onChange as (e:unknown)=>void)({target:{value:'(61) 99900-0001'}});
  p.clicar('Entrada');
  assert.equal(p.linhas().length,1);assert.equal(p.linhas()[0].props.id,'1');
  p.clicar('Limpar filtros');assert.equal(p.linhas().length,2);
});
