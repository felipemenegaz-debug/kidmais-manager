import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement,type ComponentType} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {carregarModulo} from '../../../lib/acessos/teste-carregador.ts';
import {celulaTexto,taxaTexto,urlConversao,valorTexto,nomeDaLinhaConversao,unidadeTexto} from '../../../lib/marketing/conversao-ui.ts';

const SEM={indisponivel:'SEM_PERMISSAO_FINANCEIRO'} as const;
const taxa=(n:number,d:number)=>({numerador:n,denominador:d,valor:d>=10&&d>0?n/d:null,semDados:d===0,basePequena:d>0&&d<10});
function linha(chave:string,tipo:string,extra:Record<string,unknown>,ind:Record<string,unknown>,taxas?:Record<string,unknown>){
  return {chave,tipo,campanhaId:null,campanhaNome:null,comoConheceu:null,porOndeChegou:[],indicadores:ind,...(taxas?{taxas}:{}),...extra};
}
function resumo(valores:boolean){
  const v=(c:number)=>valores?c:SEM;
  const safraInd={contatos:{unidade:'PESSOA',quantidade:3},proposta:{unidade:'PESSOA',quantidade:2},assinaram:{unidade:'PESSOA',quantidade:2},
    cancelaram:{unidade:'PESSOA',quantidade:0},emAberto:{unidade:'PESSOA',quantidade:1},perdidas:{unidade:'PESSOA',quantidade:0},
    contratos:{unidade:'CONTRATO',quantidade:2,valorCentavos:v(500000),semValor:0},recebidoLiquido:{unidade:'LANCAMENTO',quantidade:1,valorCentavos:v(100000)}};
  const movInd={propostas:{unidade:'OPORTUNIDADE',quantidade:2},contratos:{unidade:'CONTRATO',quantidade:2,valorCentavos:v(500000),semValor:0},
    cancelamentos:{unidade:'CONTRATO',quantidade:0,valorCentavos:v(0)},recebidoLiquido:{unidade:'LANCAMENTO',quantidade:1,valorCentavos:v(100000)},
    recebidoSemContratoVinculado:{unidade:'SINAL',quantidade:0,valorCentavos:v(0)}};
  const taxas={contatoProposta:taxa(2,3),propostaContrato:taxa(2,2),contatoContrato:taxa(2,3)};
  const camp=linha('campanha:c1','CAMPANHA',{campanhaId:'c1',campanhaNome:'Dezembro',porOndeChegou:['WHATSAPP']},safraInd,taxas);
  return {filtros:{de:'2026-12-01',ate:'2026-12-31',unidadeId:null,referencia:'2026-12-31'},lidoEm:'2026-12-03T12:00:00.000Z',
    versaoDefinicoes:'conversao-campanha/2026-12-03.3',universo:'contatos registrados',medidoDesde:'2026-10-01',notas:['Nota da referência.'],
    permissoes:{valores},cobertura:{parcial:true,motivos:[{codigo:'CONVERSAS_WHATSAPP_SEM_CARTAO',quantidade:4,descricao:'Conversas sem cartão.'},{codigo:'ANTERIOR_A_MEDICAO',quantidade:0,descricao:'Não aparece.'}]},
    safra:{leitura:'SAFRA',unidades:{},linhas:[camp],total:linha('total','TOTAL',{},safraInd,taxas)},
    movimento:{leitura:'MOVIMENTO',unidades:{},linhas:[linha('campanha:c1','CAMPANHA',{campanhaId:'c1',campanhaNome:'Dezembro'},movInd)],total:linha('total','TOTAL',{},movInd)},
    lacunas:{semDataDeAssinatura:{quantidade:1,valorCentavos:v(70000),itens:[{tipo:'CONTRATO',id:'ct9',nome:'Família Importada',data:null,oportunidadeIds:['o9'],importado:true,valorCentavos:v(70000)}]},
      semCampanha:{quantidade:1,itens:[{id:'k5',alvoTipo:'CONTATO',nome:'Contato sem origem',data:'2026-12-05',linha:'NAO_REGISTRADA'}]}},
    correcoesDepoisDoPeriodo:{quantidade:1,itens:[{id:'x1',alvoTipo:'CONTATO',data:'2027-01-02',registradoEm:'2027-01-02T10:00:00Z',motivo:'link errado',autor:null,
      anterior:{campanhaId:null,campanhaNome:null,origemCodigo:'INSTAGRAM'},nova:{campanhaId:'c1',campanhaNome:'Dezembro',origemCodigo:'INSTAGRAM'}}]}};
}
function carregar(dados:unknown,urls:string[]=[]){
  const origens:Array<{alvoTipo:string;alvoId:string}>=[];
  const modulo=carregarModulo('components/admin/marketing/ConversaoCampanha.tsx',{
    'marketing.module.css':{},OrigemPainel:(p:{alvoTipo:string;alvoId:string})=>{origens.push(p);return null;},
    comum:{EstadoCarga:()=>null,useMarketing:(url:string)=>{urls.push(url);return {dados,falha:null,carregando:false,recarregar:()=>{}};}},
  });
  return {modulo,origens};
}

test('conversão: dois blocos com unidades, números clicáveis, "2 de 3", cobertura, lacunas e correções',()=>{
  const urls:string[]=[];
  const {modulo}=carregar(resumo(true),urls);
  const html=renderToStaticMarkup(createElement(modulo.default as ComponentType<Record<string,unknown>>,{consulta:'de=2026-12-01&ate=2026-12-31',origens:[],
    cliques:[{chave:'campanha:c1',campanhaId:'c1',nome:'Dezembro',cliquesLink:7,cliquesWhatsapp:2,orcamentoCentavos:100000}]}));
  assert.deepEqual(urls,['/api/admin/marketing/conversao?de=2026-12-01&ate=2026-12-31']);
  for(const t of ['Contatos que entraram no período','O que aconteceu no período','Medido desde 01/10/2026','Universo: contatos registrados',
    'Cobertura parcial','4 · Conversas sem cartão.','3 pessoas','2 propostas','2 contratos','1 lançamento','2 de 3','chegou por WHATSAPP',
    'Sem data de assinatura','Família Importada','Contato sem origem','Informar origem e campanha','Atribuições corrigidas depois do período',
    'link errado','Como conheceu','Por onde chegou','Campanha</dt>','7 cliques no link','2 cliques no WhatsApp','conversao-campanha/2026-12-03.3','Nota da referência.']) {
    assert.ok(html.includes(t),t);
  }
  assert.ok(html.includes('R$'),'com permissão mostra reais');
  assert.ok(!html.includes('Não aparece.'),'motivo zerado não entra no aviso');
  assert.ok(!html.includes('Valores em reais ocultos'));
  // custo estimado usa a mesma contagem de contratos do bloco de movimento (2): R$ 1.000,00 / 2.
  assert.match(html,/custo por contrato\*: R\$\s?500,00/);
  assert.ok(html.match(/class="numero"|<button type="button"[^>]*aria-label="[^"]*Ver lista"/g)!.length>=20,'números clicáveis');
  // A tabela antiga "Por campanha e origem" não existe mais neste componente.
  assert.ok(!html.includes('Por campanha e origem'));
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
  assert.ok(!html.includes('O que falta para os números ficarem completos'));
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
  assert.deepEqual(celulaTexto({unidade:'CONTRATO',quantidade:1,valorCentavos:SEM}),{quantidade:'1 contrato',valor:'sem acesso ao Financeiro'});
  assert.equal(urlConversao(''),'/api/admin/marketing/conversao');
  assert.equal(nomeDaLinhaConversao({tipo:'ORIGEM',campanhaNome:null,comoConheceu:'INSTAGRAM'},[{codigo:'INSTAGRAM',rotulo:'Instagram'}]),'Instagram');
  assert.equal(nomeDaLinhaConversao({tipo:'NAO_REGISTRADA',campanhaNome:null,comoConheceu:null},[]),'Origem não registrada');
});
