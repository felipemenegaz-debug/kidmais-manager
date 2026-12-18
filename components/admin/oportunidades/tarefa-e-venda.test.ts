import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarComponente, cssFalso, elementos, texto, achar, talvez } from '../teste-componente.ts';

const id='00000000-0000-4000-8000-000000000001';
const tarefaId='00000000-0000-4000-8000-000000000002';
const responsavelId='00000000-0000-4000-8000-000000000003';
const hoje='2026-12-18';
const negocio={id,tipo:'FECHAMENTO',nome:'Festa sintética',etapa:'Sinal',status:'AGUARDANDO_PAGAMENTO',href:'/admin/fechamentos/'+id+'/revisao',
  proxima:null,valor:'4500',responsavelId,sugerirPerda:false};
const tarefa={id:tarefaId,tipo:'Ligar',data:hoje,responsavelId,observacao:'Observação da tarefa já feita'};
const financeiroHref='/admin/contratos?contratoId='+id+'#financeiro';
const verificacao={estado:'A_CONFERIR',assinaturas:'BILATERAL',reserva:'PENDENTE',financeiro:'PARCIAL',sinal:'RECEBIDO',acao:{tipo:'CONFERIR_VENDA'}};
const dadosBase={podeEditar:true,gestao:true,podeConferirVenda:true,hoje,usuarioId:responsavelId,responsaveis:[{id:responsavelId,nome:'Responsável'}],
  contadores:{fechadas:1,perdidas:0,fechadasSemData:1}};
const clicar=(e:ReturnType<typeof achar>)=>(e.props.onClick as ()=>void|Promise<void>)();

function interfaceSintetica({dados={},detalhe,enviar}:{dados?:object;detalhe?:object;enviar?:(url:string,corpo:unknown)=>Promise<unknown>}={}){
  const enviados:Array<{url:string;corpo:unknown}>=[];
  const urls:string[]=[];
  const c=carregarComponente('components/admin/oportunidades/Oportunidades.tsx',{
    'next/link':{default:'a'},'./oportunidades.module.css':cssFalso,'./MotivoPerda':{MotivoPerda:()=>null},
    '../SinaisAguardando':{useSinaisAguardando:()=>[]},
    '../marketing/comum':{
      EstadoCarga:()=>null,
      useMarketing:(url:string|null)=>{
        if(!url) return {};
        urls.push(url);
        if(url.endsWith('/conferir')) return {dados:detalhe??null,dadosDe:detalhe?url:null,carregando:!detalhe,falha:null,recarregar:()=>{}};
        const fechadas=url.includes('visao=confirmadas');
        const fechado={...negocio,status:'CONFIRMADO',etapa:'Fechada',valor:null,
          verificacaoVenda:{...verificacao,estado:'CONFIRMADA',reserva:'CONFIRMADA',financeiro:'ESTORNADO',acao:{tipo:'ABRIR_PAGAMENTOS',href:financeiroHref}}};
        const itens=fechadas?(url.includes('inicio=25')?[{...fechado,confirmadaEm:null}]:[{...fechado,confirmadaEm:'2026-12-18T00:30:00Z'}]):[
          {...negocio,verificacaoVenda:verificacao},
          {...negocio,id:'contato',tipo:'CONTATO',nome:'Contato sintético',etapa:'Novo contato',status:'NOVO',proxima:tarefa},
        ];
        return {dados:{...dadosBase,itens,mais:fechadas&&!url.includes('inicio=25'),...dados},dadosDe:url,carregando:false,falha:null,recarregar:()=>{}};
      },
      enviarMarketing:async(url:string,corpo:unknown)=>{enviados.push({url,corpo});return enviar?.(url,corpo);},
    },
  });
  return {...c,enviados,urls};
}

test('concluir tarefa envia somente a tarefa esperada e deixa retorno como opção',async()=>{
 const c=interfaceSintetica();
 await clicar(achar(c.render(),'button','Concluir tarefa de Contato sintético'));
 const painel=elementos(c.render()).find(e=>e.type===c.modulo.JanelaAcao);
 assert.equal(painel?.props.modo,'concluir');
 const modal=interfaceSintetica();
 const render=()=>modal.render('JanelaAcao',painel!.props);
 assert(achar(render(),'label','Agendar retorno'));
 assert.equal(talvez(render(),'label','Data'),undefined);
 assert.doesNotMatch(texto(render()),/Registrar perda|Conferir fechamento/);
 await (achar(render(),'form').props.onSubmit as (e:unknown)=>Promise<void>)({preventDefault(){}});
 assert.deepEqual(modal.enviados,[{url:'/api/admin/oportunidades',corpo:{acao:'concluir',alvo:{tipo:'CONTATO',id:'contato'},esperada:tarefaId}}]);
});

test('concluir com retorno revela campos obrigatórios e descarta observação da tarefa feita',async()=>{
 const c=interfaceSintetica();
 const render=()=>c.render('JanelaAcao',{item:{...negocio,proxima:tarefa},modo:'concluir',dados:dadosBase,fechar(){},salvo(){}});
 (achar(render(),'input').props.onChange as (e:unknown)=>void)({target:{checked:true}});
 assert.equal(elementos(render()).find(e=>e.type==='input'&&e.props.type==='date')?.props.required,true);
 assert.equal(achar(render(),'textarea').props.value,'');
 assert(achar(render(),'button','Concluir e agendar'));
 await (achar(render(),'form').props.onSubmit as (e:unknown)=>Promise<void>)({preventDefault(){}});
 assert.deepEqual(c.enviados[0].corpo,{acao:'concluir',alvo:{tipo:'FECHAMENTO',id},esperada:tarefaId,
   proxima:{tipo:'Ligar',data:hoje,observacao:'',responsavelId}});
});

test('cartão sem tarefa abre conferência e Fechadas pagina pela consulta, incluindo legado sem data',async()=>{
 const c=interfaceSintetica();
 const linha=elementos(c.render()).find(e=>e.type==='article'&&e.props.id===id);
 assert.equal(talvez(linha,'button','Feito'),undefined);
 await clicar(achar(linha,'button','Conferir fechamento'));
 const janela=elementos(c.render()).find(e=>e.type===c.modulo.ConferenciaFechamento);
 assert.equal(janela?.props.podeConcluir,true);
 assert.equal(c.enviados.length,0);

 await clicar(achar(c.render(),'button','Fechadas'));
 assert.match(texto(c.render()),/17\/12\/2026/);
 assert.match(texto(c.render()),/Estorno ou devolução/);
 assert.equal(talvez(c.render(),'button','Concluir tarefa'),undefined);
 await clicar(achar(c.render(),'button','Próxima'));
 assert.match(texto(c.render()),/Sem data de confirmação/);
 assert.equal(c.urls.at(-1),'/api/admin/oportunidades?visao=confirmadas&inicio=25');
});

test('conferência oculta dados financeiros e ação sem autorização; saldo usa Pagamentos do contrato',()=>{
 const olhar=(verificacaoVenda:object,podeConcluir:boolean)=>interfaceSintetica().render('ConferenciaFechamento',{
   item:{...negocio,verificacaoVenda},podeConcluir,fechar(){},salvo(){},
 });
 const leitura=olhar({estado:null,assinaturas:'BILATERAL',reserva:'INDISPONIVEL',financeiro:null,sinal:null,acao:null},false);
 assert.match(texto(leitura),/Assinatura de ambas as partes/);
 assert.doesNotMatch(texto(leitura),/Financeiro|pagamentos|Conferir e concluir/);
 const financeiro=olhar({...verificacao,acao:{tipo:'ABRIR_PAGAMENTOS',href:financeiroHref}},true);
 assert.equal(achar(financeiro,'a','Ver pagamentos e saldo').props.href,financeiroHref);
 assert.equal(talvez(financeiro,'button','Conferir e concluir'),undefined);
 const passada=olhar({...verificacao,estado:'REVISAO_HUMANA',acao:{tipo:'REVISAR_FECHAMENTO',href:negocio.href}},true);
 assert.equal(achar(passada,'a','Abrir revisão da negociação').props.href,negocio.href);
 assert.equal(talvez(passada,'button','Conferir e concluir'),undefined);
 assert.equal(talvez(olhar(verificacao,false),'button','Conferir e concluir'),undefined);
});

test('conferência envia um POST por vez e mantém o erro de divergência visível',async()=>{
 let rejeitar!:(e:Error)=>void;
 const c=interfaceSintetica({enviar:()=>new Promise((_resolve,reject)=>{rejeitar=reject;})});
 let salvos=0;
 const render=()=>c.render('ConferenciaFechamento',{item:{...negocio,verificacaoVenda:verificacao},podeConcluir:true,fechar(){},salvo(){salvos++;}});
 const botao=achar(render(),'button','Conferir e concluir');
 assert.match(texto(render()),/conflito definitivo na reserva/);
 const primeira=clicar(botao);
 await clicar(botao);
 assert.deepEqual(c.enviados,[{url:'/api/admin/oportunidades/'+id+'/conferir',corpo:{}}]);
 assert.equal(achar(render(),'button','Conferindo…').props.disabled,true);
 rejeitar(new Error('O fechamento já não está apto para confirmação.'));
 await primeira;
 assert.match(texto(render()),/já não está apto/);
 assert.equal(salvos,0);
});


test('confirmação bem-sucedida leva o operador ao histórico Fechadas',async()=>{
 const painel=interfaceSintetica();
 const linha=elementos(painel.render()).find(e=>e.type==='article'&&e.props.id===id);
 await clicar(achar(linha,'button','Conferir fechamento'));
 const modal=elementos(painel.render()).find(e=>e.type===painel.modulo.ConferenciaFechamento);
 assert(modal);
 const conferencia=interfaceSintetica({enviar:async()=>({estado:'CONFIRMADA'})});
 await clicar(achar(conferencia.render('ConferenciaFechamento',modal.props),'button','Conferir e concluir'));
 const tela=painel.render();
 assert.match(texto(tela),/Venda confirmada/);
 assert.equal(achar(tela,'button','Fechadas').props['aria-pressed'],true);
 assert.equal(painel.urls.at(-1),'/api/admin/oportunidades?visao=confirmadas&inicio=0');
});


test('data passada exige detalhe autorizado, quitação e caixa individual antes do POST',async()=>{
 const passada={...verificacao,estado:'REVISAO_HUMANA',financeiro:'QUITADO'};
 const item={...negocio,verificacaoVenda:{...passada,acao:{tipo:'REVISAR_FECHAMENTO',href:negocio.href}}};
 const props={item,podeConcluir:true,fechar(){},salvo(){}};
 const c=interfaceSintetica({detalhe:passada});
 const render=()=>c.render('ConferenciaFechamento',props);
 const inicial=render();
 assert.equal(c.urls.at(-1),'/api/admin/oportunidades/'+id+'/conferir');
 assert.match(texto(inicial),/A data da festa já passou/);
 assert.match(texto(inicial),/registrada hoje, sem marcar a festa como realizada/);
 assert.match(texto(inicial),/contada separadamente em Festas anteriores confirmadas neste mês/);
 const aceite=achar(inicial,'input');
 assert.equal(aceite.props.checked,false);
 const desabilitado=achar(inicial,'button','Conferir e concluir');
 assert.equal(desabilitado.props.disabled,true);
 await clicar(desabilitado);
 assert.deepEqual(c.enviados,[]);
 (aceite.props.onChange as (e:unknown)=>void)({target:{checked:true}});
 const confirmado=achar(render(),'button','Conferir e concluir');
 assert.equal(confirmado.props.disabled,false);
 await clicar(confirmado);
 assert.deepEqual(c.enviados,[{url:'/api/admin/oportunidades/'+id+'/conferir',corpo:{confirmarDataPassada:true}}]);

 const bloqueios=[
   interfaceSintetica().render('ConferenciaFechamento',{...props,item:{...item,verificacaoVenda:passada}}),
   interfaceSintetica({detalhe:passada}).render('ConferenciaFechamento',{...props,podeConcluir:false}),
   interfaceSintetica({detalhe:{...passada,financeiro:'PARCIAL'}}).render('ConferenciaFechamento',props),
   interfaceSintetica({detalhe:{...passada,acao:item.verificacaoVenda.acao}}).render('ConferenciaFechamento',props),
 ];
 for(const arvore of bloqueios) {
   assert.equal(talvez(arvore,'button','Conferir e concluir'),undefined);
   assert(!elementos(arvore).some(e=>e.type==='input'));
 }
});


test('rodapé exibe o contador de festas anteriores separado apenas quando positivo',()=>{
 for(const [fechadasAnteriores,rotulo] of [
   [undefined,null],[0,null],[1,'1 festa anterior confirmada neste mês'],[3,'3 festas anteriores confirmadas neste mês'],
 ] as const){
   const c=interfaceSintetica({dados:{contadores:{fechadas:2,fechadasSemData:1,perdidas:1,fechadasAnteriores}}});
   const rodape=texto(achar(c.render(),'footer'));
   assert.match(rodape,/2 fechadas no mês/);
   assert.match(rodape,/1 sem data de confirmação/);
   if(rotulo) assert(rodape.includes(rotulo),rotulo);
   else assert.doesNotMatch(rodape,/anterior(?:es)? confirmada/);
 }
});

test('conferência passada com saldo em aberto dá acesso aos pagamentos autorizados ou a Contas a receber',()=>{
 const item={...negocio,verificacaoVenda:{...verificacao,estado:'REVISAO_HUMANA'}};
 const props={item,podeConcluir:true,fechar(){},salvo(){}};
 const aberto={...verificacao,estado:'REVISAO_HUMANA',financeiro:'PARCIAL'};
 const render=(detalhe:object)=>interfaceSintetica({detalhe}).render('ConferenciaFechamento',props);
 const direcionado=render({...aberto,acao:{tipo:'ABRIR_PAGAMENTOS',href:financeiroHref}});
 assert.match(texto(direcionado),/Quite o saldo no Financeiro/);
 assert.equal(achar(direcionado,'a','Abrir pagamentos para receber').props.href,financeiroHref);
 assert.equal(talvez(direcionado,'a','Abrir Contas a receber'),undefined);
 assert.equal(talvez(direcionado,'button','Conferir e concluir'),undefined);

 const fallback=render({...aberto,financeiro:'ESTORNADO',acao:{tipo:'REVISAR_FECHAMENTO',href:negocio.href}});
 assert.match(texto(fallback),/Estorno ou devolução/);
 assert.equal(achar(fallback,'a','Abrir Contas a receber').props.href,'/admin/financeiro/contas-receber');
 assert.equal(achar(fallback,'a','Abrir revisão da negociação').props.href,negocio.href);

 const semFinanceiro=render({...aberto,financeiro:null,sinal:null,acao:{tipo:'REVISAR_FECHAMENTO',href:negocio.href}});
 assert.match(texto(semFinanceiro),/exige quitação integral/);
 assert.doesNotMatch(texto(semFinanceiro),/Quite o saldo|Abrir Contas a receber|Abrir pagamentos para receber/);
});
