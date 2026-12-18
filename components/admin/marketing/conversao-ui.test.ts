import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement,type ComponentType} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {carregarModulo} from '../../../lib/acessos/teste-carregador.ts';
import {autoriaTexto,canaisTexto,celulaTexto,devolverFoco,itemTexto,levarAoDetalhe,linksDaTaxa,prefereMenosMovimento,semValorTexto,taxaTexto,urlConversao,valorTexto,nomeDaLinhaConversao,nomeDaOrigemCorrigida,unidadeTexto} from '../../../lib/marketing/conversao-ui.ts';

const SEM={indisponivel:'SEM_PERMISSAO_FINANCEIRO'} as const;
const taxa=(n:number,d:number)=>({numerador:n,denominador:d,valor:d>=10&&d>0?n/d:null,semDados:d===0,basePequena:d>0&&d<10});
function linha(chave:string,tipo:string,extra:Record<string,unknown>,ind:Record<string,unknown>,taxas?:Record<string,unknown>){
  return {chave,tipo,campanhaId:null,campanhaNome:null,comoConheceu:null,porOndeChegou:[],indicadores:ind,...(taxas?{taxas}:{}),...extra};
}
function resumo(valores:boolean){
  const v=(c:number)=>valores?c:SEM;
  const safraInd={contatos:{unidade:'PESSOA',quantidade:3},proposta:{unidade:'PESSOA',quantidade:2},assinaram:{unidade:'PESSOA',quantidade:2},
    cancelaram:{unidade:'PESSOA',quantidade:0},emAberto:{unidade:'PESSOA',quantidade:1},arquivadas:{unidade:'PESSOA',quantidade:0},perdidas:{unidade:'PESSOA',quantidade:0},
    contratos:{unidade:'CONTRATO',quantidade:2,valorCentavos:v(500000),semValor:1},recebidoLiquido:{unidade:'LANCAMENTO',quantidade:1,valorCentavos:v(100000)},
    pedidosBrutos:{unidade:'PEDIDO',quantidade:5},pedidos:{unidade:'PEDIDO',quantidade:4},propostaRegistrada:{unidade:'PESSOA',quantidade:1},propostaIdentificadaNaConversa:{unidade:'PESSOA',quantidade:1},
    propostaInferidaPelaEtapa:{unidade:'PESSOA',quantidade:0},cancelamentos:{unidade:'CONTRATO',quantidade:2,valorCentavos:v(80000),semValor:1}};
  const movInd={propostas:{unidade:'OPORTUNIDADE',quantidade:2},contratos:{unidade:'CONTRATO',quantidade:2,valorCentavos:v(500000),semValor:0},
    cancelamentos:{unidade:'CONTRATO',quantidade:0,valorCentavos:v(0)},recebidoLiquido:{unidade:'LANCAMENTO',quantidade:1,valorCentavos:v(100000)},
    recebidoSemContratoVinculado:{unidade:'SINAL',quantidade:0,valorCentavos:v(0)},recebimentos:{unidade:'LANCAMENTO',quantidade:3,valorCentavos:v(150000)},
    estornos:{unidade:'LANCAMENTO',quantidade:1,valorCentavos:v(30000)},devolucoes:{unidade:'LANCAMENTO',quantidade:1,valorCentavos:v(20000)}};
  const taxas={contatoProposta:taxa(2,3),propostaContrato:taxa(2,2),contatoContrato:taxa(2,3)};
  const camp=linha('campanha:c1','CAMPANHA',{campanhaId:'c1',campanhaNome:'Dezembro',porOndeChegou:['WHATSAPP']},safraInd,taxas);
  return {filtros:{de:'2026-12-01',ate:'2026-12-31',unidadeId:null,referencia:'2026-12-31'},lidoEm:'2026-12-03T12:00:00.000Z',
    versaoDefinicoes:'conversao-campanha/2026-12-03.4',universo:'contatos registrados',medidoDesde:'2026-10-01',notas:['Nota da referência.'],
    permissoes:{valores},cobertura:{parcial:true,motivos:[{codigo:'CONVERSAS_WHATSAPP_SEM_CARTAO',quantidade:4,descricao:'Conversas sem cartão.'},{codigo:'ANTERIOR_A_MEDICAO',quantidade:0,descricao:'Não aparece.'}]},
    safra:{leitura:'SAFRA',unidades:{},linhas:[camp],total:linha('total','TOTAL',{},safraInd,taxas)},
    movimento:{leitura:'MOVIMENTO',unidades:{},linhas:[linha('campanha:c1','CAMPANHA',{campanhaId:'c1',campanhaNome:'Dezembro'},movInd)],total:linha('total','TOTAL',{},movInd)},
    lacunas:{semDataDeAssinatura:{quantidade:1,valorCentavos:v(70000),semValor:2,itens:[{tipo:'CONTRATO',id:'ct9',nome:'Família Importada',data:null,oportunidadeIds:['o9'],importado:true,valorCentavos:v(70000)}]},
      semCampanha:{quantidade:1,itens:[{id:'k5',alvoTipo:'CONTATO',nome:'Contato sem origem',data:'2026-12-05',linha:'NAO_REGISTRADA'}]}},
    correcoesDepoisDoPeriodo:{quantidade:1,observacao:'A lista mostra as alterações, não reconstrói o crédito de cada data.',itens:[{id:'x1',alvoTipo:'CONTATO',data:'2027-01-02',registradoEm:'2027-01-02T10:00:00Z',motivo:'link errado',autor:null,
      anterior:{campanhaId:null,campanhaNome:null,origemCodigo:'INSTAGRAM'},nova:{campanhaId:'c1',campanhaNome:'Dezembro',origemCodigo:'INSTAGRAM'}}]}};
}
// Rodada 2 (classe 6): `dadosDe` é a URL a que os dados respondem; por padrão, a mesma pedida (resposta atual).
function carregar(dados:unknown,urls:string[]=[],dadosDe:(url:string)=>string|null=(url)=>url){
  const origens:Array<{alvoTipo:string;alvoId:string}>=[];
  const modulo=carregarModulo('components/admin/marketing/ConversaoCampanha.tsx',{
    'marketing.module.css':{},OrigemPainel:(p:{alvoTipo:string;alvoId:string})=>{origens.push(p);return null;},
    comum:{EstadoCarga:()=>null,useMarketing:(url:string)=>{urls.push(url);return {dados,dadosDe:dadosDe(url),falha:null,carregando:false,recarregar:()=>{}};}},
  });
  return {modulo,origens};
}

test('conversão: dois blocos com unidades, números clicáveis, "2 de 3", cobertura, lacunas e correções',()=>{
  const urls:string[]=[];
  const {modulo}=carregar(resumo(true),urls);
  const html=renderToStaticMarkup(createElement(modulo.default as ComponentType<Record<string,unknown>>,{consulta:'de=2026-12-01&ate=2026-12-31',origens:[],
    cliques:[{chave:'campanha:c1',campanhaId:'c1',nome:'Dezembro',cliquesLink:7,cliquesWhatsapp:2,orcamentoCentavos:100000}],
    periodoDosCliques:{de:'2026-12-01',ate:'2026-12-31',unidadeId:null},editarOrigemContato:true}));
  assert.deepEqual(urls,['/api/admin/marketing/conversao?de=2026-12-01&ate=2026-12-31']);
  for(const t of ['Quem entrou em contato no período','Fechado e recebido no período','Medido desde 01/10/2026 · números de hoje',
    'Conta só o que foi registrado no sistema.','O que fica de fora','4 conversas do WhatsApp no período que não viraram cartão.','3 pessoas','2 propostas','2 contratos','1 lançamento','2 de 3','chegou por WhatsApp',
    'Sem data de assinatura','Família Importada','Contato sem origem','Informar origem e campanha','Para completar os números','Origens corrigidas depois do período',
    'link errado','De onde veio</dt>','Fechado e recebido</dt>','Cliques</dt>','Mais detalhes','7 cliques no link','2 cliques no WhatsApp','conversao-campanha/2026-12-03.4','Nota da referência.']) {
    assert.ok(html.includes(t),t);
  }
  assert.ok(html.includes('R$'),'com permissão mostra reais');
  assert.ok(!html.includes('Não aparece.')&&!html.includes('antes da medição, sem origem'),'motivo zerado não entra no aviso');
  for(const t of ['Universo','Recebido líquido','Cobertura sempre parcial','Situação de hoje']) assert.ok(!html.includes(t),`sem “${t}” na tela`);
  assert.ok(!html.includes('Valores em reais ocultos'));
  // custo estimado usa a mesma contagem de contratos do bloco de movimento (2): R$ 1.000,00 / 2.
  assert.match(html,/custo por contrato\*: R\$\s?500,00/);
  assert.ok(html.match(/class="numero"|<button type="button"[^>]*aria-label="[^"]*Ver lista"/g)!.length>=20,'números clicáveis');
  // A tabela antiga "Por campanha e origem" não existe mais neste componente.
  assert.ok(!html.includes('Por campanha e origem'));
});

test('rodada 2 (classe 6): resposta de outra URL não aparece; cliques de outro período não entram no custo',()=>{
  const props={consulta:'de=2026-12-01&ate=2026-12-31',origens:[],cliques:[{chave:'campanha:c1',campanhaId:'c1',nome:'Dezembro',cliquesLink:7,cliquesWhatsapp:2,orcamentoCentavos:100000}]};
  const velho=renderToStaticMarkup(createElement(carregar(resumo(true),[],()=> '/api/admin/marketing/conversao?de=2026-11-01&ate=2026-11-30').modulo.default as ComponentType<Record<string,unknown>>,props));
  assert.ok(!velho.includes('Quem entrou em contato no período'),'dados da URL anterior não ficam sob o filtro novo');
  const outro=renderToStaticMarkup(createElement(carregar(resumo(true)).modulo.default as ComponentType<Record<string,unknown>>,
    {...props,periodoDosCliques:{de:'2026-11-01',ate:'2026-11-30',unidadeId:null}}));
  assert.ok(outro.includes('Quem entrou em contato no período'));
  assert.ok(!outro.includes('7 cliques no link')&&!/custo por contrato/.test(outro),'cliques de outro período não aparecem');
});

test('conversão sem Financeiro: nenhum R$ (nem R$ 0), texto claro e contagens completas',()=>{
  const {modulo}=carregar(resumo(false));
  const html=renderToStaticMarkup(createElement(modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  assert.ok(!html.includes('R$'),'nenhum valor em reais');
  assert.ok(html.includes('Valores em reais ocultos'));
  assert.ok(html.includes('sem acesso ao Financeiro'));
  assert.ok(html.includes('3 pessoas'));
});

test('conversão sem dados: "Sem dados no período" e sem lacunas',()=>{
  const r=resumo(true) as Record<string,unknown> & {safra:{linhas:unknown[]};movimento:{linhas:unknown[]};lacunas:Record<string,{quantidade:number;itens:unknown[]}>;correcoesDepoisDoPeriodo:{quantidade:number}};
  r.safra.linhas=[];r.movimento.linhas=[];r.lacunas.semDataDeAssinatura={quantidade:0,itens:[]};r.lacunas.semCampanha={quantidade:0,itens:[]};r.correcoesDepoisDoPeriodo.quantidade=0;
  const {modulo}=carregar(r);
  const html=renderToStaticMarkup(createElement(modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  assert.equal(html.split('Sem dados no período.').length-1,2);
  assert.ok(!html.includes('Para completar os números'));
});

test('detalhe: lista do número clicado, com a mesma consulta e o pedido, sem R$ quando oculto',()=>{
  for(const valores of [true,false]) {
    const urls:string[]=[];
    const det={...resumo(valores),leitura:'SAFRA',indicador:'contratos',linha:'campanha:c1',unidade:'CONTRATO',quantidade:2,valorCentavos:valores?500000:SEM,
      itens:[{tipo:'CONTRATO',id:'ct1',nome:'Família Um',data:'2026-12-10',oportunidadeIds:['o1'],valorCentavos:valores?300000:SEM},
        {tipo:'CONTRATO',id:'ct2',nome:'Família Dois',data:'2026-12-11',oportunidadeIds:['o2'],valorCentavos:valores?200000:SEM}]};
    const {modulo}=carregar(det,urls);
    const html=renderToStaticMarkup(createElement(modulo.Detalhe as ComponentType<Record<string,unknown>>,{consulta:'de=2026-12-01&ate=2026-12-31',
      pedido:{leitura:'SAFRA',indicador:'contratos',linha:'campanha:c1',titulo:'Contratos · Dezembro'},fechar:()=>{}}));
    assert.deepEqual(urls,['/api/admin/marketing/conversao/detalhe?de=2026-12-01&ate=2026-12-31&leitura=SAFRA&indicador=contratos&linha=campanha%3Ac1']);
    for(const t of ['Contratos · Dezembro','2 contratos','Família Um','10/12/2026','Família Dois','Fechar lista']) assert.ok(html.includes(t),t);
    assert.equal(html.includes('R$'),valores);
    assert.equal(html.includes('sem acesso ao Financeiro'),!valores);
  }
});

test('apresentação: valor nunca vira R$ 0 sem permissão; taxa pequena só "n de d"; sem base é "sem dados"',()=>{
  assert.equal(valorTexto(SEM),'sem acesso ao Financeiro');
  assert.equal(valorTexto(null),'sem valor registrado');
  assert.equal(valorTexto(undefined),null);
  assert.match(valorTexto(0)!,/R\$\s?0,00/);
  assert.equal(taxaTexto(taxa(2,3)),'2 de 3');
  assert.equal(taxaTexto(taxa(0,0)),'sem dados');
  assert.equal(taxaTexto(undefined),'sem dados');
  assert.match(taxaTexto(taxa(5,10)),/^50%.*\(5 de 10\)$/);
  assert.equal(unidadeTexto('PESSOA',1),'1 pessoa');
  assert.equal(unidadeTexto('OPORTUNIDADE',2),'2 propostas');
  assert.deepEqual(celulaTexto({unidade:'CONTRATO',quantidade:1,valorCentavos:SEM}),{quantidade:'1 contrato',valor:'sem acesso ao Financeiro',semValor:null});
  assert.deepEqual(celulaTexto({unidade:'CONTRATO',quantidade:3,valorCentavos:100,semValor:2}).semValor,'2 itens sem valor registrado');
  assert.equal(urlConversao(''),'/api/admin/marketing/conversao');
  assert.equal(nomeDaLinhaConversao({tipo:'ORIGEM',campanhaNome:null,comoConheceu:'INSTAGRAM'},[{codigo:'INSTAGRAM',rotulo:'Instagram'}]),'Instagram');
  assert.equal(nomeDaLinhaConversao({tipo:'NAO_REGISTRADA',campanhaNome:null,comoConheceu:null},[]),'Sem origem informada');
  assert.equal(nomeDaLinhaConversao({tipo:'DESCONHECIDA',campanhaNome:null,comoConheceu:null},[]),'Origem desconhecida');
  assert.equal(nomeDaLinhaConversao({tipo:'ANTERIOR_A_MEDICAO',campanhaNome:null,comoConheceu:null},[]),'De antes da medição');
  // Fable r9: correções depois do período mostram o nome, não o código.
  assert.equal(nomeDaOrigemCorrigida({campanhaNome:null,origemCodigo:'INSTAGRAM'},[{codigo:'INSTAGRAM',rotulo:'Instagram'}]),'Instagram');
  assert.equal(nomeDaOrigemCorrigida({campanhaNome:null,origemCodigo:'DESCONHECIDA'},[]),'Origem desconhecida');
  assert.equal(nomeDaOrigemCorrigida({campanhaNome:'Dezembro',origemCodigo:'INSTAGRAM'},[]),'Dezembro');
  // 16/12/2026: anúncio da Meta fica fora da lista de escolha (só o sistema grava), mas a tela mostra o nome, não META_ANUNCIO.
  assert.equal(nomeDaLinhaConversao({tipo:'ORIGEM',campanhaNome:null,comoConheceu:'META_ANUNCIO'},[]),'Anúncio da Meta (Facebook ou Instagram)');
  assert.equal(nomeDaOrigemCorrigida({campanhaNome:null,origemCodigo:'META_ANUNCIO'},[]),'Anúncio da Meta (Facebook ou Instagram)');
});

test('Mais detalhes: indicadores fora da tabela com listas, níveis de proposta separados, zeros numa linha, taxas que abrem as listas',()=>{
  const {modulo}=carregar(resumo(true));
  const html=renderToStaticMarkup(createElement(modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  for(const t of ['<details','<summary>Mais detalhes</summary>','Pedidos registrados','Pedidos válidos',
    'aria-label="Pedidos registrados · Total: 5 pedidos. Ver lista">5</button>',
    'aria-label="Pedidos válidos · Total: 4 pedidos. Ver lista">4</button>',
    'aria-label="Proposta enviada · registrada · Total: 1 pessoa. Ver lista">1</button>',
    'aria-label="Proposta enviada · vista na conversa · Dezembro: 1 pessoa. Ver lista">1</button>',
    'aria-label="Em aberto · Total: 1 pessoa. Ver lista">1</button>',
    'aria-label="Recebimentos · Total: 3 lançamentos. Ver lista">3</button>','aria-label="Estornos · Total: 1 lançamento. Ver lista">1</button>',
    'aria-label="Devoluções · Total: 1 lançamento. Ver lista">1</button>',
    // Zeros: a proposta sem registro de envio continua distinguível, na linha "Sem ocorrências".
    'Sem ocorrências no período: Cancelaram, Arquivadas, Perdidas e Proposta enviada · sem registro de envio.',
    'Sem ocorrências no período: Cancelamentos e Sinal sem contrato.',
    '1 item sem valor registrado','2 itens sem valor registrado','por autor não registrado, 02/01/2027',
    'Contato → proposta · Dezembro: ver os 2 de “Com proposta” (numerador da taxa). Ver lista">2</button> de ',
    'Contato → proposta · Dezembro: ver os 3 de “Contatos” (denominador da taxa). Ver lista">3</button>']) assert.ok(html.includes(t),t);
  assert.ok(!html.includes('aria-label="Cancelaram'),'indicador zerado não vira botão de lista vazia');
  // Duas taxas em "Mais detalhes" × 2 linhas × numerador e denominador (8), mais a taxa principal na tabela
  // (2 linhas × 2) e no cartão do Total (2).
  assert.equal((html.match(/aria-label="[^"]*\((numerador|denominador) da taxa\)\. Ver lista"/g)??[]).length,14);
  assert.ok(!/>ver os? \d/.test(html),'sem os links "ver os N" visíveis');
  assert.ok(!/>numerador<|>denominador</.test(html),'sem as palavras técnicas visíveis');
  assert.ok(!html.includes('Medição ausente'));
  const com=resumo(true) as ReturnType<typeof resumo>&{correcoesDepoisDoPeriodo:{itens:Array<Record<string,unknown>>}};
  (com.correcoesDepoisDoPeriodo.itens[0] as Record<string,unknown>).autor='Gestora Ana';
  const html2=renderToStaticMarkup(createElement(carregar(com).modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  assert.ok(html2.includes('por Gestora Ana, 02/01/2027'));
});

test('rodada 1 (P2-h): sem primeiro contato o cabeçalho avisa que não há medição',()=>{
  const r={...resumo(true),medidoDesde:null};
  const html=renderToStaticMarkup(createElement(carregar(r).modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  assert.ok(html.includes('Medição ausente.'));
  assert.ok(!html.includes('Medido desde'));
});

test('rodada 1 (P2-a, P1-6): lista com nível da proposta, "sem data" na inferida e outras em aberto',()=>{
  const det={...resumo(true),leitura:'SAFRA',indicador:'proposta',linha:'total',unidade:'PESSOA',quantidade:2,
    itens:[{tipo:'PESSOA',id:'p1',nome:'Família Um',data:'2026-12-10',nivel:'REGISTRADA',oportunidadeIds:['o1']},
      {tipo:'PESSOA',id:'p2',nome:'Família Dois',data:null,nivel:'INFERIDA_PELA_ETAPA',oportunidadeIds:['o2'],outrasEmAberto:2}]};
  const html=renderToStaticMarkup(createElement(carregar(det).modulo.Detalhe as ComponentType<Record<string,unknown>>,{consulta:'',
    pedido:{leitura:'SAFRA',indicador:'proposta',linha:'total',titulo:'Proposta enviada · Total'},fechar:()=>{}}));
  assert.ok(html.includes('Família Um · 10/12/2026 · proposta registrada'));
  assert.ok(html.includes('Família Dois · sem data · proposta sem registro de envio · 2 outras em aberto'));
  const br=(d:string)=>d.split('-').reverse().join('/');
  assert.equal(itemTexto({nome:'A',data:'2026-12-01',outrasEmAberto:1},br),'A · 01/12/2026 · 1 outra em aberto');
  assert.equal(semValorTexto(0),null);
  assert.equal(autoriaTexto({autor:null,registradoEm:'2027-01-02T10:00:00Z'}),'autor não registrado, 02/01/2027, 07:00');
});

test('números de hoje no cabeçalho e no glossário; trilha com a observação; contratos cancelados com subtotal e contagem sem valor por linha',()=>{
  const {modulo}=carregar(resumo(true));
  const html=renderToStaticMarkup(createElement(modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  for(const t of ['Medido desde 01/10/2026 · números de hoje','Os números mostram os registros como estão hoje',
    'A lista mostra as alterações, não reconstrói o crédito de cada data.','acompanhada até hoje']) assert.ok(html.includes(t),t);
  assert.ok(!html.includes('data de referência'));
  assert.equal((html.match(/<dt>/g)??[]).length,6,'glossário com no máximo 6 itens');
  const ini=html.indexOf('<strong>Contratos cancelados</strong>');
  assert.ok(ini>0);
  const bloco=html.slice(ini,html.indexOf('</li>',ini));
  assert.match(bloco,/Total: <button[^>]*aria-label="Contratos cancelados · Total: 2 contratos\. Ver lista">2<\/button> · subtotal <button[^>]*aria-label="Valor de contratos cancelados · Total: R\$\s?800,00 \(subtotal\), 2 contratos\. Ver lista">R\$\s?800,00<\/button> · 1 item sem valor registrado/);
  // Por linha (campanha) e no total: subtotal e contagem sem valor.
  assert.equal((bloco.match(/subtotal <button[^>]*>R\$\s?800,00<\/button> · 1 item sem valor registrado/g)??[]).length,2,'Total + Dezembro');
  assert.ok(bloco.includes('Dezembro:'));
});

test('tabela simplificada: 5 colunas além do nome, células só com o número, Total destacado sem "chegou por", zeros sem R$ 0,00',()=>{
  const r=resumo(true) as ReturnType<typeof resumo>&{movimento:{total:{indicadores:Record<string,unknown>}}};
  const {modulo}=carregarModulo2(r);
  const html=renderToStaticMarkup(createElement(modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  const safra=html.slice(html.indexOf('id="t-safra"'),html.indexOf('id="t-movimento"'));
  const cab=safra.slice(safra.indexOf('<thead>'),safra.indexOf('</thead>'));
  assert.deepEqual([...cab.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m)=>m[1]),['De onde veio','Contatos','Com proposta','Fecharam','Valor dos contratos','Conversão']);
  const mov=html.slice(html.indexOf('id="t-movimento"'));
  const cabMov=mov.slice(mov.indexOf('<thead>'),mov.indexOf('</thead>'));
  assert.deepEqual([...cabMov.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m)=>m[1]),['De onde veio','Propostas enviadas','Contratos assinados','Recebido']);
  assert.ok(safra.includes('aria-label="Contatos · Dezembro: 3 pessoas. Ver lista">3</button>'),'célula só com o número; unidade no nome acessível');
  assert.ok(!/>\d+ pessoas?</.test(safra),'sem "pessoas" repetido nas células');
  // Resumo do Total em cartões: mesmos botões da linha Total.
  for(const t of ['Fecharam contrato','aria-label="Contatos · Total: 3 pessoas. Ver lista">3</button>','de contato a contrato']) assert.ok(safra.includes(t),t);
  assert.match(safra,/class="linhaTotal"><td><strong>Total<\/strong><\/td>/);
  assert.ok(safra.includes('chegou por WhatsApp'));
  // Zeros no movimento: recebido zerado mostra "—", nunca "R$ 0,00" nem "0 lançamentos".
  const z=resumo(true) as unknown as {movimento:{linhas:Array<{indicadores:Record<string,unknown>}>;total:{indicadores:Record<string,unknown>}}};
  for(const ind of [z.movimento.total.indicadores,z.movimento.linhas[0].indicadores]) ind.recebidoLiquido={unidade:'LANCAMENTO',quantidade:0,valorCentavos:0};
  const h2=renderToStaticMarkup(createElement(carregarModulo2(z).modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  const mov2=h2.slice(h2.indexOf('id="t-movimento"'),h2.indexOf('Mais detalhes',h2.indexOf('id="t-movimento"')));
  assert.ok(!/R\$\s?0,00/.test(mov2)&&!mov2.includes('0 lançamentos'),'zero sem R$ 0,00');
  assert.ok(mov2.includes('<span class="muted">—</span>'));
});

function carregarModulo2(dados:unknown){
  return {modulo:carregarModulo('components/admin/marketing/ConversaoCampanha.tsx',{'marketing.module.css':{linhaTotal:'linhaTotal',muted:'muted'},OrigemPainel:()=>null,
    comum:{EstadoCarga:()=>null,useMarketing:(url:string)=>({dados,dadosDe:url,falha:null,carregando:false,recarregar:()=>{}})}})};
}

// ---------- Homologação visual (03/12): canal com rótulo, links da taxa, rolagem e foco da lista ----------

test('homologação: "chegou por" usa os rótulos do cadastro; código desconhecido vira "Outro"; repetidos uma vez',()=>{
  assert.equal(canaisTexto(['FORMULARIO_SITE']),'Formulário do site');
  assert.equal(canaisTexto(['WHATSAPP','FORMULARIO_SITE']),'WhatsApp, Formulário do site');
  assert.equal(canaisTexto(['CANAL_NOVO','OUTRO','EMAIL']),'Outro, E-mail');
  assert.equal(canaisTexto([]),'');
  const {modulo}=carregar(resumo(true));
  const html=renderToStaticMarkup(createElement(modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  assert.ok(html.includes('chegou por WhatsApp'));
  assert.ok(!html.includes('WHATSAPP'),'nenhum código cru na tela');
});

test('homologação: legenda da taxa vira "ver os N" com nome acessível completo; sem base não há link',()=>{
  const l=linksDaTaxa(taxa(3,4),'contatoProposta','Instagram');
  assert.deepEqual(l.map((k)=>[k.papel,k.indicador,k.texto]),[['numerador','proposta','ver os 3'],['denominador','contatos','ver os 4']]);
  assert.equal(l[0].rotuloAcessivel,'Contato → proposta · Instagram: ver os 3 de “Com proposta” (numerador da taxa). Ver lista');
  assert.equal(l[1].rotuloAcessivel,'Contato → proposta · Instagram: ver os 4 de “Contatos” (denominador da taxa). Ver lista');
  assert.deepEqual(linksDaTaxa(taxa(1,2),'propostaContrato','X').map((k)=>[k.indicador,k.texto]),[['assinaram','ver o 1'],['proposta','ver os 2']]);
  assert.deepEqual(linksDaTaxa(taxa(0,0),'contatoContrato','X'),[]);
  assert.deepEqual(linksDaTaxa(undefined,'contatoContrato','X'),[]);
  const {modulo}=carregar(resumo(true));
  const html=renderToStaticMarkup(createElement(modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  assert.ok(html.includes('(numerador da taxa). Ver lista">2</button> de <button'),'numerador e denominador são os próprios números da taxa');
});

function elementoFalso(eventos:string[],nome:string,conectado=true){
  return {isConnected:conectado,focus:(o?:{preventScroll?:boolean})=>eventos.push(`foco:${nome}${o?.preventScroll?':sem-rolar':''}`),
    scrollIntoView:(o:{behavior:string;block:string})=>eventos.push(`rolar:${nome}:${o.behavior}:${o.block}`)};
}

test('homologação: levarAoDetalhe rola e foca o título (sem animação com prefers-reduced-motion); devolverFoco só se o número segue na página',()=>{
  const ev:string[]=[];
  const reduzido={matchMedia:(q:string)=>({matches:q==='(prefers-reduced-motion: reduce)'})};
  const normal={matchMedia:()=>({matches:false})};
  assert.equal(prefereMenosMovimento(reduzido),true);
  assert.equal(prefereMenosMovimento(normal),false);
  assert.equal(prefereMenosMovimento(null),false);
  levarAoDetalhe(elementoFalso(ev,'titulo'),normal);
  levarAoDetalhe(elementoFalso(ev,'titulo'),reduzido);
  assert.deepEqual(ev,['rolar:titulo:smooth:start','foco:titulo:sem-rolar','rolar:titulo:auto:start','foco:titulo:sem-rolar']);
  ev.length=0;
  devolverFoco(elementoFalso(ev,'numero'));
  devolverFoco(elementoFalso(ev,'sumiu',false));
  devolverFoco(null);
  assert.doesNotThrow(()=>levarAoDetalhe(null));
  assert.deepEqual(ev,['foco:numero']);
  // Marcação: título focável e região educada com o estado da carga.
  const det={...resumo(true),leitura:'SAFRA',indicador:'contratos',linha:'campanha:c1',unidade:'CONTRATO',quantidade:2,valorCentavos:500000,itens:[]};
  const comClasse=carregarModulo('components/admin/marketing/ConversaoCampanha.tsx',{'marketing.module.css':{srOnly:'srOnly'},OrigemPainel:()=>null,
    comum:{EstadoCarga:()=>null,useMarketing:(url:string)=>({dados:det,dadosDe:url,falha:null,carregando:false,recarregar:()=>{}})}});
  const html=renderToStaticMarkup(createElement(comClasse.Detalhe as ComponentType<Record<string,unknown>>,{consulta:'',
    pedido:{leitura:'SAFRA',indicador:'contratos',linha:'campanha:c1',titulo:'Contratos · Dezembro'},fechar:()=>{}}));
  assert.match(html,/<h2 id="t-detalhe" tabindex="-1">Contratos · Dezembro<\/h2>/);
  assert.match(html,/<p class="srOnly" aria-live="polite">Lista carregada: 2 contratos\.<\/p>/);
});

/**
 * Dublê mínimo do React para a fiação de foco e rolagem (o projeto não tem DOM de teste): hooks por componente e ordem,
 * efeitos rodados depois de cada renderização, `ref` de elemento ligado a um elemento falso e remontagem pela `key`.
 */
function montar(dados:unknown,detalhe:unknown,eventos:string[],urls:string[]=[],extra:{OrigemPainel?:(p:Record<string,unknown>)=>null;props?:Record<string,unknown>}={}){
  const slots=new Map<string,unknown>();const efeitos:Array<()=>void>=[];let atual={nome:'',i:0};
  const chave=()=>`${atual.nome}:${atual.i++}`;
  const react={
    useState:(ini:unknown)=>{const k=chave();if(!slots.has(k))slots.set(k,ini);return [slots.get(k),(v:unknown)=>slots.set(k,v)];},
    useRef:(ini:unknown)=>{const k=chave();if(!slots.has(k))slots.set(k,{current:ini});return slots.get(k);},
    useEffect:(fn:()=>void,deps:unknown[])=>{const k=chave();const antes=slots.get(k) as unknown[]|undefined;
      if(!antes||antes.length!==deps.length||deps.some((d,i)=>d!==antes[i])){slots.set(k,deps);efeitos.push(fn);}},
  };
  const modulo=carregarModulo('components/admin/marketing/ConversaoCampanha.tsx',{react,'marketing.module.css':{srOnly:'srOnly'},OrigemPainel:extra.OrigemPainel??(()=>null),
    comum:{EstadoCarga:()=>null,useMarketing:(url:string)=>(urls.push(url),{dados:url.includes('/detalhe')?detalhe:dados,dadosDe:url,falha:null,carregando:false,recarregar:()=>{}})}});
  const chaves=new Map<string,unknown>();
  type No={type:unknown;key?:unknown;props:Record<string,unknown>};
  let arvore:unknown=null;
  const expandir=(n:unknown,vistos:Set<string>):unknown=>{
    if(n===null||n===undefined||typeof n!=='object')return n;
    if(Array.isArray(n))return n.map((x)=>expandir(x,vistos));
    const no=n as No;
    if(typeof no.type==='function'){
      const nome=(no.type as {name:string}).name;vistos.add(nome);
      if(chaves.has(nome)&&chaves.get(nome)!==no.key)for(const k of [...slots.keys()])if(k.startsWith(nome+':'))slots.delete(k);
      chaves.set(nome,no.key);atual={nome,i:0};
      return expandir((no.type as (p:unknown)=>unknown)(no.props),vistos);
    }
    const ref=no.props?.ref as {current:unknown}|undefined;
    if(ref&&typeof ref==='object')ref.current=elementoFalso(eventos,`${String(no.type)}#${String(no.props.id??'')}`);
    return {type:no.type,props:{...no.props,children:expandir(no.props?.children,vistos)}};
  };
  const renderizar=()=>{
    const vistos=new Set<string>();
    arvore=expandir({type:modulo.default,key:null,props:{consulta:'',origens:[],...extra.props}},vistos);
    for(const nome of [...chaves.keys()])if(!vistos.has(nome)){chaves.delete(nome);for(const k of [...slots.keys()])if(k.startsWith(nome+':'))slots.delete(k);}
    while(efeitos.length)efeitos.shift()!();
  };
  const botoes=()=>{const out:No[]=[];const andar=(n:unknown)=>{if(!n||typeof n!=='object')return;if(Array.isArray(n)){n.forEach(andar);return;}
    const no=n as No;if(no.type==='button')out.push(no);andar(no.props?.children);};andar(arvore);return out;};
  const botao=(f:(b:No)=>boolean)=>{const b=botoes().find(f);assert.ok(b,'botão não encontrado');return b!;};
  const texto=(b:No)=>String(Array.isArray(b.props.children)?b.props.children.join(''):b.props.children);
  const status=()=>{const out:string[]=[];const andar=(n:unknown)=>{if(!n||typeof n!=='object')return;if(Array.isArray(n)){n.forEach(andar);return;}
    const no=n as No;if(no.props?.role==='status')out.push(String(no.props.children??''));andar(no.props?.children);};andar(arvore);return out;};
  return {renderizar,botao,botoes,texto,status,temDetalhe:()=>chaves.has('Detalhe')};
}

test('homologação: abrir a lista rola e foca o título; trocar de indicador repete; "Fechar lista" devolve o foco ao número',()=>{
  const ev:string[]=[];
  const det={...resumo(true),leitura:'SAFRA',indicador:'contatos',linha:'campanha:c1',unidade:'PESSOA',quantidade:3,itens:[]};
  const m=montar(resumo(true),det,ev);
  m.renderizar();
  assert.deepEqual(ev,[],'nada rola nem recebe foco antes do clique');
  const numero=elementoFalso(ev,'numero-contatos');
  (m.botao((b)=>String(b.props['aria-label']).startsWith('Contatos · Dezembro: 3 pessoas')).props.onClick as (e:unknown)=>void)({currentTarget:numero});
  m.renderizar();
  assert.ok(m.temDetalhe());
  assert.deepEqual(ev,['rolar:h2#t-detalhe:smooth:start','foco:h2#t-detalhe:sem-rolar']);
  ev.length=0;
  m.renderizar();
  assert.deepEqual(ev,[],'re-renderizar a mesma lista não rola de novo');
  const link=elementoFalso(ev,'link-taxa');
  const verOs=m.botao((b)=>String(b.props['aria-label']).startsWith('Contato → proposta · Dezembro: ver os 2 de “Com proposta”'));
  assert.equal(m.texto(verOs),'2');
  (verOs.props.onClick as (e:unknown)=>void)({currentTarget:link});
  m.renderizar();
  assert.deepEqual(ev,['rolar:h2#t-detalhe:smooth:start','foco:h2#t-detalhe:sem-rolar'],'outro indicador: rola e foca de novo');
  ev.length=0;
  (m.botao((b)=>m.texto(b)==='Fechar lista').props.onClick as ()=>void)();
  m.renderizar();
  assert.equal(m.temDetalhe(),false);
  assert.deepEqual(ev,['foco:link-taxa'],'o foco volta ao link que abriu a lista');
});

test('taxa principal e valores em "Mais detalhes": cada botão abre a lista do seu indicador na sua linha',()=>{
  const ev:string[]=[];const urls:string[]=[];
  const det={...resumo(true),leitura:'SAFRA',indicador:'contatos',linha:'total',unidade:'PESSOA',quantidade:3,itens:[]};
  const m=montar(resumo(true),det,ev,urls);
  m.renderizar();
  const destino=(rotulo:string)=>{
    const achados=m.botoes().filter((b)=>String(b.props['aria-label']).replace(/\s/g,' ')===rotulo);
    assert.ok(achados.length>0,`botão “${rotulo}”`);
    return achados.map((b)=>{
      urls.length=0;
      (b.props.onClick as (e:unknown)=>void)({currentTarget:elementoFalso(ev,'b')});
      m.renderizar();
      const u=urls.find((x)=>x.includes('/detalhe'));
      assert.ok(u,`“${rotulo}” abre uma lista`);
      const p=new URL(u!,'http://x').searchParams;
      return `${p.get('leitura')}|${p.get('indicador')}|${p.get('linha')}`;
    });
  };
  // Tabela (Dezembro e Total) e cartão do Total: "[2] de [3]"; numerador = assinaram, denominador = contatos.
  assert.deepEqual(destino('Contato → contrato · Dezembro: ver os 2 de “Fecharam” (numerador da taxa). Ver lista'),['SAFRA|assinaram|campanha:c1']);
  assert.deepEqual(destino('Contato → contrato · Dezembro: ver os 3 de “Contatos” (denominador da taxa). Ver lista'),['SAFRA|contatos|campanha:c1']);
  assert.deepEqual(destino('Contato → contrato · Total: ver os 2 de “Fecharam” (numerador da taxa). Ver lista'),['SAFRA|assinaram|total','SAFRA|assinaram|total'],'cartão e tabela');
  assert.deepEqual(destino('Contato → contrato · Total: ver os 3 de “Contatos” (denominador da taxa). Ver lista'),['SAFRA|contatos|total','SAFRA|contatos|total'],'cartão e tabela');
  // "Mais detalhes": o valor em reais abre a mesma lista que a contagem ao lado.
  assert.deepEqual(destino('Valor de contratos cancelados · Dezembro: R$ 800,00 (subtotal), 2 contratos. Ver lista'),['SAFRA|cancelamentos|campanha:c1']);
  assert.deepEqual(destino('Contratos cancelados · Dezembro: 2 contratos. Ver lista'),['SAFRA|cancelamentos|campanha:c1']);
  assert.deepEqual(destino('Valor de recebimentos · Total: R$ 1.500,00, 3 lançamentos. Ver lista'),['MOVIMENTO|recebimentos|total']);
  assert.deepEqual(destino('Valor de estornos · Total: R$ 300,00, 1 lançamento. Ver lista'),['MOVIMENTO|estornos|total']);
});

test('sem Financeiro, o valor em "Mais detalhes" continua texto e não vira botão',()=>{
  const html=renderToStaticMarkup(createElement(carregar(resumo(false)).modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  assert.ok(!html.includes('aria-label="Valor de'),'nenhum botão de valor');
  assert.ok(!/R\$/.test(html),'nenhum valor em reais');
});

test('cabeçalho mostra a data dos números: "números de hoje, dd/mm/aaaa" pela referência da leitura',()=>{
  const base=resumo(true);
  const html=renderToStaticMarkup(createElement(carregar({...base,filtros:{...base.filtros,referencia:'2026-12-04'}}).modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  assert.ok(html.includes('Medido desde 01/10/2026 · números de hoje, 04/12/2026'));
});

test('medição ausente com movimento no período: a data dos números continua no cabeçalho',()=>{
  const base=resumo(true);
  const r={...base,medidoDesde:null,filtros:{...base.filtros,referencia:'2026-12-04'}};
  const html=renderToStaticMarkup(createElement(carregar(r).modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  assert.ok(html.includes('Medição ausente.'));
  assert.ok(html.includes('aria-label="Contratos assinados · Total: 2 contratos. Ver lista"'),'o movimento do período aparece');
  assert.ok(html.includes('<p>Números de hoje, 04/12/2026</p>'));
  assert.ok(!html.includes('Medido desde'));
});

test('sem Financeiro, com orçamento, contratos e o mesmo período, não há custo por contrato nem valor em reais',()=>{
  const props={consulta:'de=2026-12-01&ate=2026-12-31',origens:[],periodoDosCliques:{de:'2026-12-01',ate:'2026-12-31',unidadeId:null},
    cliques:[{chave:'campanha:c1',campanhaId:'c1',nome:'Dezembro',cliquesLink:7,cliquesWhatsapp:2,orcamentoCentavos:100000},
      {chave:'campanha:c2',campanhaId:'c2',nome:'Só orçamento',cliquesLink:0,cliquesWhatsapp:0,orcamentoCentavos:50000}]};
  const sem=renderToStaticMarkup(createElement(carregar(resumo(false)).modulo.default as ComponentType<Record<string,unknown>>,props));
  assert.ok(sem.includes('7 cliques no link'),'os cliques continuam');
  assert.ok(!sem.includes('custo por contrato')&&!sem.includes('custo estimado')&&!sem.includes('Estimativa'),'sem estimativa');
  assert.ok(!sem.includes('Só orçamento'),'linha que só teria o orçamento não aparece');
  assert.ok(!/R\$/.test(sem),'nenhum valor em reais');
  const com=renderToStaticMarkup(createElement(carregar(resumo(true)).modulo.default as ComponentType<Record<string,unknown>>,props));
  assert.match(com,/custo por contrato\*: R\$\s?500,00/,'com Financeiro a estimativa segue igual');
});

test('rodada 3 do Astra (P3): só MARKETING_VISUALIZAR não abre o editor de origem do CONTATO; o da negociação continua',()=>{
  const r=resumo(true) as ReturnType<typeof resumo>&{lacunas:{semCampanha:{quantidade:number;itens:unknown[]}}};
  r.lacunas.semCampanha={quantidade:2,itens:[{id:'k5',alvoTipo:'CONTATO',nome:'Contato sem origem',data:'2026-12-05',linha:'NAO_REGISTRADA',anonimizado:false},
    {id:'f6',alvoTipo:'FECHAMENTO',nome:'Negociação sem origem',data:'2026-12-06',linha:'NAO_REGISTRADA',anonimizado:false}]};
  const {modulo}=carregar(r);
  const tela=(editarOrigemContato?:boolean)=>renderToStaticMarkup(createElement(modulo.default as ComponentType<Record<string,unknown>>,{consulta:'de=2026-12-01&ate=2026-12-31',origens:[],
    ...(editarOrigemContato===undefined?{}:{editarOrigemContato})}));
  const botoes=(html:string)=>(html.match(/Informar origem e campanha/g)??[]).length;
  for(const so of [tela(),tela(false)]){
    assert.equal(botoes(so),1,'só o botão da negociação');
    const contato=so.slice(so.indexOf('Contato sem origem'),so.indexOf('Negociação sem origem'));
    assert.ok(contato.includes('a origem do contato é informada por quem edita campanhas')&&!contato.includes('<button'),'contato sem botão');
    assert.ok(so.slice(so.indexOf('Negociação sem origem')).includes('Informar origem e campanha'),'negociação com botão');
  }
  assert.equal(botoes(tela(true)),2,'com MARKETING_CAMPANHAS_EDITAR, os dois');
  assert.ok(!tela(true).includes('informada por quem edita campanhas'));
});

test('conversão: a explicação da soma das linhas só aparece quando a soma de uma coluna de pessoas passa do Total',()=>{
  const NOTA='O Total conta cada pessoa uma vez. Quem tem contatos ou negociações com origens ou campanhas diferentes aparece em mais de uma linha; por isso a soma das linhas pode passar do Total.';
  const render=(dados:unknown)=>renderToStaticMarkup(createElement(carregar(dados).modulo.default as ComponentType<Record<string,unknown>>,{consulta:'',origens:[]}));
  const base=resumo(true);
  assert.ok(!render(base).includes('O Total conta cada pessoa uma vez'),'linhas que somam o Total: sem a frase');
  // A mesma pessoa em duas linhas (cartões com origens diferentes): 2 + 2 nas linhas, 3 pessoas no Total.
  const ind=(q:number)=>({...base.safra.linhas[0].indicadores,contatos:{unidade:'PESSOA',quantidade:q}});
  const duas={...base,safra:{...base.safra,linhas:[{...base.safra.linhas[0],indicadores:ind(2)},
    {...base.safra.linhas[0],chave:'origem:aaaaaaaaaaaa',tipo:'ORIGEM',campanhaId:null,campanhaNome:null,comoConheceu:'INDICACAO',indicadores:ind(2)}]}};
  const html=render(duas);
  assert.equal(html.split(NOTA).length-1,1,'uma vez, no bloco de quem entrou em contato');
  assert.ok(html.indexOf(NOTA)>html.indexOf('Quem entrou em contato no período')&&html.indexOf(NOTA)<html.indexOf('Fechado e recebido no período'),'logo depois da tabela dos contatos');
});

// Fable P3 (ajustes, 12/12/2026): outra pessoa registrou a origem antes. O item de "Para completar os números" sai da lista
// na releitura e o aviso do painel sumiria com ele: a conversão anuncia o conflito na própria região role="status".
test('conflito de origem em "Para completar os números": anúncio na conversão, distinto de "Origem salva."',()=>{
  const ev:string[]=[];
  const paineis:Array<Record<string,unknown>>=[];
  const m=montar(resumo(true),null,ev,[],{OrigemPainel:(p)=>{paineis.push(p);return null;},props:{editarOrigemContato:true}});
  m.renderizar();
  assert.deepEqual(m.status(),['']);
  (m.botao((b)=>m.texto(b)==='Informar origem e campanha').props.onClick as ()=>void)();
  m.renderizar();
  const painel=paineis.at(-1)!;
  assert.equal(painel.alvoId,'k5');
  (painel.aoConflito as ()=>void)();
  m.renderizar();
  assert.deepEqual(m.status(),['Outra pessoa acabou de registrar a origem. Os números foram atualizados.']);
  (painel.aoSalvar as ()=>void)();
  m.renderizar();
  assert.deepEqual(m.status(),['Origem salva.']);
});
