import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement,type ComponentType} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {carregarModulo} from '../../../lib/acessos/teste-carregador.ts';

for(const editar of [false,true]) test('Fila comercial mostra pendência e controles conforme edição '+editar,()=>{
  const dados={editar,usuarioId:'u',responsaveis:[{id:'u',nome:'Equipe'}],hoje:'2026-12-02',
    itens:[{id:'k',nome:'Contato de teste',tipo:'CONTATO',fila:'Follow-up',motivo:'Retorno vencido',data:'2026-12-04',versao:'v1',
      rascunho:'Confirmar a visita?',campanha:'Dezembro',responsavel:'Equipe',conversa:'cv'}]};
  const modulo=carregarModulo('components/admin/marketing/FilaComercial.tsx',{
    'marketing.module.css':{},OrigemPainel:()=>null, 'next/link':'a',
    comum:{EstadoCarga:()=>null,useMarketing:(url:string)=>({dados:url.includes('?resumo')?{contagens:{'Follow-up':1,'Propostas a retomar':0},mensagens:0,vencidos:1,paraHoje:0}:dados})}
  });
  const html=renderToStaticMarkup(createElement(modulo.default as ComponentType));
  for(const rotulo of ['Retorno vencido','Contato de teste','Equipe','Dezembro','Propostas a retomar','/admin/atendimento?conversa=cv','/admin/oportunidades#k']) assert.ok(html.includes(rotulo),rotulo);
  for(const rotulo of ['Confirmar a visita?','Salvar revisão','Adiar','Concluir','Origem e campanha']) assert.equal(html.includes(rotulo),editar,rotulo);
  assert.ok(html.includes('Retorno vencido 04/12/2026')&&!html.includes('2026-12-04'),'data do retorno no formato do Brasil');
  const resumo=renderToStaticMarkup(createElement(modulo.ResumoComercial as ComponentType));
  assert.match(resumo,/Follow-up · 1/); assert.match(resumo,/Propostas a retomar · 0/);
});

test('salvar a revisão sem mudar nada libera o mesmo cartão: depois da releitura, Concluir ainda funciona', async () => {
  const {carregarComponente, elementos, texto} = await import('../teste-componente.ts');
  const enviados: Array<Record<string, unknown>> = [];
  const anterior = (globalThis as {window?: unknown}).window;
  const janela = new EventTarget();
  let releituras = 0;
  janela.addEventListener('iafest:followup', () => { releituras++; });
  (globalThis as {window?: unknown}).window = janela;
  try {
    const h = carregarComponente('components/admin/marketing/FilaComercial.tsx', {
      './OrigemPainel': {default: () => null}, 'next/link': {default: 'a'}, './marketing.module.css': {default: {}},
      './atribuicao-alterada': {useRecarregarComAtribuicao: () => undefined},
      '@/lib/marketing/apresentacao': {dataBr: (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')},
      './comum': {EstadoCarga: () => null, useMarketing: () => ({}), enviarMarketing: async (_u: string, corpo: Record<string, unknown>) => { enviados.push(corpo); return {}; }},
    });
    const dados = {editar: true, usuarioId: 'u', responsaveis: [{id: 'u', nome: 'Equipe'}], hoje: '2026-12-02', itens: []};
    const item = {id: '00000000-0000-4000-8000-000000000001', nome: 'Contato', tipo: 'CONTATO', fila: 'Follow-up', motivo: 'Retorno para hoje',
      versao: 'v1', rascunho: 'Oi', responsavelId: 'u', campanha: null, responsavel: 'Equipe', conversa: null};
    const props = {item, dados, atualizar: () => undefined, confirmar: () => undefined};
    const botao = (rotulo: string) => elementos(h.render('Cartao', props)).find((e) => e.type === 'button' && texto(e) === rotulo)!;
    const fieldset = () => elementos(h.render('Cartao', props)).find((e) => e.type === 'fieldset')!;
    assert.equal(fieldset().props.disabled, false);
    await (botao('Salvar revisão').props.onClick as () => Promise<void>)();
    assert.equal(releituras, 1, 'a fila relê');
    // A releitura devolve a mesma versão: o mesmo cartão continua montado e precisa estar livre.
    assert.equal(fieldset().props.disabled, false, 'o cartão não fica preso em ocupado depois do sucesso');
    await (botao('Concluir').props.onClick as () => Promise<void>)();
    assert.deepEqual(enviados.map((e) => e.operacao), ['revisar', 'concluir']);
    assert.equal(fieldset().props.disabled, false);
  } finally {
    (globalThis as {window?: unknown}).window = anterior;
  }
});
