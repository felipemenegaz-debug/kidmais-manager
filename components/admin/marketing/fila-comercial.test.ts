import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement,type ComponentType} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {carregarModulo} from '../../../lib/acessos/teste-carregador.ts';

for(const editar of [false,true]) test('Fila comercial mostra pendência e controles conforme edição '+editar,()=>{
  const dados={editar,usuarioId:'u',responsaveis:[{id:'u',nome:'Equipe'}],hoje:'2026-12-02',
    itens:[{id:'k',nome:'Contato de teste',tipo:'CONTATO',fila:'Follow-up',motivo:'Retorno vencido',versao:'v1',
      rascunho:'Confirmar a visita?',campanha:'Dezembro',responsavel:'Equipe',conversa:'cv'}]};
  const modulo=carregarModulo('components/admin/marketing/FilaComercial.tsx',{
    'marketing.module.css':{},OrigemPainel:()=>null, 'next/link':'a',
    comum:{EstadoCarga:()=>null,useMarketing:(url:string)=>({dados:url.includes('?resumo')?{contagens:{'Follow-up':1,'Propostas a retomar':0},mensagens:0,vencidos:1,paraHoje:0}:dados})}
  });
  const html=renderToStaticMarkup(createElement(modulo.default as ComponentType));
  for(const rotulo of ['Retorno vencido','Contato de teste','Equipe','Dezembro','Propostas a retomar','/admin/atendimento?conversa=cv','/admin/oportunidades#k']) assert.ok(html.includes(rotulo),rotulo);
  for(const rotulo of ['Confirmar a visita?','Salvar revisão','Adiar','Concluir','Origem e campanha']) assert.equal(html.includes(rotulo),editar,rotulo);
  const resumo=renderToStaticMarkup(createElement(modulo.ResumoComercial as ComponentType));
  assert.match(resumo,/Follow-up · 1/); assert.match(resumo,/Propostas a retomar · 0/);
});
