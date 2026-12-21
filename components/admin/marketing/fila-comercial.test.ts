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
    'marketing.module.css':{},OrigemPainel:()=>null, 'next/link':'a', PropostaPedido:()=>null,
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
      './OrigemPainel': {default: () => null}, 'next/link': {default: 'a'}, './PropostaPedido': {default: () => null}, './TriagemContatos': {useTriagemContatos: () => ({})}, './marketing.module.css': {default: {}},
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

test('responsável antigo que perdeu o acesso: o cartão pede a escolha e só grava com quem o servidor aceita', async () => {
  const {carregarComponente, elementos, texto} = await import('../teste-componente.ts');
  const enviados: Array<Record<string, unknown>> = [];
  const anterior = (globalThis as {window?: unknown}).window;
  (globalThis as {window?: unknown}).window = new EventTarget();
  try {
    const h = carregarComponente('components/admin/marketing/FilaComercial.tsx', {
      './OrigemPainel': {default: () => null}, 'next/link': {default: 'a'}, './PropostaPedido': {default: () => null}, './TriagemContatos': {useTriagemContatos: () => ({})}, './marketing.module.css': {default: {}},
      './atribuicao-alterada': {useRecarregarComAtribuicao: () => undefined},
      '@/lib/marketing/apresentacao': {dataBr: (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')},
      './comum': {EstadoCarga: () => null, useMarketing: () => ({}), enviarMarketing: async (_u: string, corpo: Record<string, unknown>) => { enviados.push(corpo); return {}; }},
    });
    // Quem usa o painel ('gestor') não é elegível; o único disponível é o substituto 's'.
    const dados = {editar: true, usuarioId: 'gestor', responsaveis: [{id: 's', nome: 'Substituto'}], hoje: '2026-12-02', itens: []};
    const item = {id: '00000000-0000-4000-8000-000000000002', nome: 'Contato', tipo: 'CONTATO', fila: 'Follow-up', motivo: 'Retorno vencido',
      versao: 'v1', rascunho: 'Oi', responsavelId: 'ex-membro', campanha: null, responsavel: 'Ex-membro', conversa: null};
    const props = {item, dados, atualizar: () => undefined, confirmar: () => undefined};
    const arvore = () => elementos(h.render('Cartao', props));
    const botao = (rotulo: string) => arvore().find((e) => e.type === 'button' && texto(e) === rotulo)!;
    const seletor = () => arvore().find((e) => e.type === 'select')!;
    assert.equal(seletor().props.value, '', 'não começa com o ex-membro escondido no estado nem troca sem aviso');
    assert.ok(arvore().some((e) => e.type === 'option' && e.props.value === '' && texto(e) === 'Escolha o responsável'));
    for (const rotulo of ['Salvar revisão', 'Adiar', 'Concluir']) assert.equal(botao(rotulo).props.disabled, true, rotulo);
    (seletor().props.onChange as (e: {target: {value: string}}) => void)({target: {value: 's'}});
    assert.equal(seletor().props.value, 's');
    assert.ok(!arvore().some((e) => e.type === 'option' && e.props.value === ''), 'a opção vazia some depois da escolha');
    assert.equal(botao('Salvar revisão').props.disabled, false);
    assert.equal(botao('Concluir').props.disabled, false);
    await (botao('Concluir').props.onClick as () => Promise<void>)();
    assert.deepEqual(enviados.map((e) => [e.operacao, e.responsavelId]), [['concluir', 's']]);
  } finally {
    (globalThis as {window?: unknown}).window = anterior;
  }
});

test('Astra r10: cartão sem responsável pede a escolha, mesmo com quem usa o painel elegível, e não grava ninguém sem ela', async () => {
  const {carregarComponente, elementos, texto} = await import('../teste-componente.ts');
  const enviados: Array<Record<string, unknown>> = [];
  const anterior = (globalThis as {window?: unknown}).window;
  (globalThis as {window?: unknown}).window = new EventTarget();
  try {
    const h = carregarComponente('components/admin/marketing/FilaComercial.tsx', {
      './OrigemPainel': {default: () => null}, 'next/link': {default: 'a'}, './PropostaPedido': {default: () => null}, './TriagemContatos': {useTriagemContatos: () => ({})}, './marketing.module.css': {default: {}},
      './atribuicao-alterada': {useRecarregarComAtribuicao: () => undefined},
      '@/lib/marketing/apresentacao': {dataBr: (iso: string) => iso},
      './comum': {EstadoCarga: () => null, useMarketing: () => ({}), enviarMarketing: async (_u: string, corpo: Record<string, unknown>) => { enviados.push(corpo); return {}; }},
    });
    // A conversa foi assumida por 'atendente', mas o cartão não tem responsável: a leitura traz null.
    const dados = {editar: true, usuarioId: 'u', responsaveis: [{id: 'u', nome: 'Equipe'}, {id: 'atendente', nome: 'Atendente'}], hoje: '2026-12-02', itens: []};
    const item = {id: '00000000-0000-4000-8000-000000000003', nome: 'Contato', tipo: 'CONTATO', fila: 'Follow-up', motivo: 'Mensagem aguardando resposta',
      versao: 'v1', rascunho: null, responsavelId: null, campanha: null, responsavel: null, conversa: 'cv'};
    const props = {item, dados, atualizar: () => undefined, confirmar: () => undefined};
    const arvore = () => elementos(h.render('Cartao', props));
    const botao = (rotulo: string) => arvore().find((e) => e.type === 'button' && texto(e) === rotulo)!;
    const seletor = () => arvore().find((e) => e.type === 'select')!;
    assert.ok(arvore().some((e) => e.type === 'p' && texto(e).includes('Sem responsável')), 'o cartão mostra sem responsável');
    assert.equal(seletor().props.value, '', 'não começa com quem usa o painel nem com quem assumiu a conversa');
    assert.ok(arvore().some((e) => e.type === 'option' && e.props.value === '' && texto(e) === 'Escolha o responsável'));
    for (const rotulo of ['Salvar revisão', 'Adiar', 'Concluir']) {
      assert.equal(botao(rotulo).props.disabled, true, rotulo);
    }
    assert.equal(enviados.length, 0, 'nada gravado sem escolha');
    (seletor().props.onChange as (e: {target: {value: string}}) => void)({target: {value: 'u'}});
    await (botao('Salvar revisão').props.onClick as () => Promise<void>)();
    assert.deepEqual(enviados.map((e) => [e.operacao, e.responsavelId]), [['revisar', 'u']], 'só grava quem foi escolhido');
  } finally {
    (globalThis as {window?: unknown}).window = anterior;
  }
});

test('Fable r9: o modelo é só placeholder; sem edição o cartão devolve o rascunho salvo (null continua null)', async () => {
  const {carregarComponente, elementos} = await import('../teste-componente.ts');
  const enviados: Array<Record<string, unknown>> = [];
  const anterior = (globalThis as {window?: unknown}).window;
  (globalThis as {window?: unknown}).window = new EventTarget();
  try {
    const deps = {
      './OrigemPainel': {default: () => null}, 'next/link': {default: 'a'}, './PropostaPedido': {default: () => null}, './TriagemContatos': {useTriagemContatos: () => ({})}, './marketing.module.css': {default: {}},
      './atribuicao-alterada': {useRecarregarComAtribuicao: () => undefined},
      '@/lib/marketing/apresentacao': {dataBr: (iso: string) => iso},
      './comum': {EstadoCarga: () => null, useMarketing: () => ({}), enviarMarketing: async (_u: string, corpo: Record<string, unknown>) => { enviados.push(corpo); return {}; }},
    };
    const dados = {editar: true, usuarioId: 'u', responsaveis: [{id: 'u', nome: 'Equipe'}], hoje: '2026-12-02', itens: []};
    const base = {id: '00000000-0000-4000-8000-000000000001', nome: 'Contato', tipo: 'CONTATO', fila: 'Follow-up', motivo: 'Retorno para hoje',
      versao: 'v1', responsavelId: 'u', campanha: null, responsavel: 'Equipe', conversa: null};
    const cenario = (rascunho: string | null) => {
      const h = carregarComponente('components/admin/marketing/FilaComercial.tsx', deps);
      const props = {item: {...base, rascunho}, dados, atualizar: () => undefined, confirmar: () => undefined};
      const campo = () => elementos(h.render('Cartao', props)).find((e) => e.type === 'textarea')!;
      const salvar = () => (elementos(h.render('Cartao', props)).find((e) => e.type === 'button' && e.props.children === 'Salvar revisão')!.props.onClick as () => Promise<void>)();
      return {campo, salvar};
    };
    const vazio = cenario(null);
    assert.equal(vazio.campo().props.value, '');
    assert.equal(vazio.campo().props.placeholder, 'Olá! Estou retomando nossa conversa. Como posso ajudar?');
    await vazio.salvar();
    assert.equal(enviados.at(-1)!.rascunho, null, 'sem edição: null, o servidor mantém NULL');
    (vazio.campo().props.onChange as (e: object) => void)({target: {value: 'Texto novo'}});
    await vazio.salvar();
    assert.equal(enviados.at(-1)!.rascunho, 'Texto novo');

    const salvo = cenario('Oi');
    assert.equal(salvo.campo().props.value, 'Oi');
    (salvo.campo().props.onChange as (e: object) => void)({target: {value: 'Oi  '}});
    await salvo.salvar();
    assert.equal(enviados.at(-1)!.rascunho, 'Oi', 'só espaço a mais não conta como edição');
  } finally {
    (globalThis as {window?: unknown}).window = anterior;
  }
});

test('origem salva pelo cartão da fila: anúncio "Origem salva." e, depois da releitura, o foco volta ao botão do cartão (ou ao título)', async () => {
  const {carregarComponente, elementos, texto} = await import('../teste-componente.ts');
  const anteriorJanela = (globalThis as {window?: unknown}).window, anteriorDoc = (globalThis as {document?: unknown}).document;
  (globalThis as {window?: unknown}).window = new EventTarget();
  const focados: string[] = [];
  let existeBotao = true;
  const corpo = {};
  const doc: {body: object; activeElement: object | null; querySelector: (s: string) => unknown; getElementById: (id: string) => unknown} = {
    body: corpo, activeElement: corpo,
    querySelector: (seletor: string) => existeBotao ? {focus: () => { focados.push(seletor); }} : null,
    getElementById: (id: string) => ({focus: () => { focados.push('#' + id); }}),
  };
  (globalThis as {document?: unknown}).document = doc;
  try {
    const item = {id: '00000000-0000-4000-8000-000000000001', nome: 'Contato', tipo: 'CONTATO', fila: 'Follow-up', motivo: 'Retorno para hoje',
      versao: 'v1', rascunho: null, responsavelId: 'u', campanha: null, responsavel: 'Equipe', conversa: null};
    const leitura = {dados: {editar: true, usuarioId: 'u', responsaveis: [{id: 'u', nome: 'Equipe'}], hoje: '2026-12-02', itens: [item]}, falha: null, carregando: false, recarregar: () => undefined};
    const OrigemPainel = () => null;
    const h = carregarComponente('components/admin/marketing/FilaComercial.tsx', {
      './OrigemPainel': {default: OrigemPainel}, 'next/link': {default: 'a'}, './PropostaPedido': {default: () => null}, './TriagemContatos': {useTriagemContatos: () => ({})}, './marketing.module.css': {default: {}},
      './atribuicao-alterada': {useRecarregarComAtribuicao: () => undefined},
      '@/lib/marketing/apresentacao': {dataBr: (iso: string) => iso},
      './comum': {EstadoCarga: () => null, useMarketing: () => leitura, enviarMarketing: async () => ({})},
    });
    const render = () => { const arvore = h.render('default', {noCopiloto: true}); h.efeitos(); return arvore; };
    const cartao = () => elementos(render()).find((e) => typeof e.type === 'function' && (e.type as {name: string}).name === 'Cartao')!;
    const status = () => elementos(render()).filter((e) => e.props.role === 'status').map(texto);
    const titulo = elementos(render()).find((e) => e.type === 'h2')!;
    assert.equal(titulo.props.tabIndex, -1, 'o título recebe foco por programa');
    const marca = cartao().props.marcaOrigem as string;
    assert.ok(marca.endsWith(':' + item.id));
    assert.deepEqual(focados, [], 'sem origem salva, nada muda de foco');
    // O cartão liga o botão e o painel de origem ao que a fila passou.
    const h2 = carregarComponente('components/admin/marketing/FilaComercial.tsx', {
      './OrigemPainel': {default: OrigemPainel}, 'next/link': {default: 'a'}, './PropostaPedido': {default: () => null}, './TriagemContatos': {useTriagemContatos: () => ({})}, './marketing.module.css': {default: {}},
      './atribuicao-alterada': {useRecarregarComAtribuicao: () => undefined},
      '@/lib/marketing/apresentacao': {dataBr: (iso: string) => iso},
      './comum': {EstadoCarga: () => null, useMarketing: () => ({}), enviarMarketing: async () => ({})},
    });
    let salvas = 0;
    let conflitos = 0;
    const propsCartao = {item, dados: leitura.dados, atualizar: () => undefined, confirmar: () => undefined, marcaOrigem: marca, aoSalvarOrigem: () => { salvas++; }, aoConflitoOrigem: () => { conflitos++; }};
    const botaoOrigem = () => elementos(h2.render('Cartao', propsCartao)).find((e) => e.type === 'button' && texto(e) === 'Origem e campanha')!;
    assert.equal(botaoOrigem().props['data-origem-de'], marca);
    assert.equal(botaoOrigem().props['aria-expanded'], false);
    (botaoOrigem().props.onClick as () => void)();
    assert.equal(botaoOrigem().props['aria-expanded'], true);
    const painel = elementos(h2.render('Cartao', propsCartao)).find((e) => e.type === OrigemPainel)!;
    (painel.props.aoSalvar as () => void)();
    assert.equal(salvas, 1);
    (painel.props.aoConflito as () => void)();
    assert.equal(conflitos, 1, 'Fable P3 (ajustes): o conflito do painel chega à fila');
    // Origem salva: a fila anuncia e espera a releitura para devolver o foco.
    (cartao().props.aoSalvarOrigem as () => void)();
    leitura.carregando = true;
    assert.deepEqual(status(), [''], 'região sempre montada, vazia durante a releitura');
    assert.deepEqual(focados, [], 'durante a releitura o foco espera');
    leitura.carregando = false;
    assert.deepEqual(status(), ['Origem salva.'], 'anúncio em role="status" quando a releitura termina');
    assert.deepEqual(focados, ['[data-origem-de="' + marca + '"]'], 'foco no botão "Origem e campanha" do mesmo cartão');
    render();
    assert.equal(focados.length, 1, 'uma vez só');
    // Cartão saiu da fila na releitura: o foco vai ao título da fila.
    (cartao().props.aoSalvarOrigem as () => void)();
    leitura.carregando = true; render();
    existeBotao = false; leitura.carregando = false; render();
    assert.equal(focados.length, 2);
    assert.equal(focados[1], '#' + String(titulo.props.id));
    // Segunda origem salva em seguida, mesmo texto: a região esvazia e volta a ter o aviso, então o leitor reanuncia.
    existeBotao = true;
    (cartao().props.aoSalvarOrigem as () => void)();
    leitura.carregando = true;
    assert.deepEqual(status(), ['']);
    // A pessoa já levou o teclado a outro campo durante a releitura: o foco não é puxado de volta.
    doc.activeElement = {};
    leitura.carregando = false;
    assert.deepEqual(status(), ['Origem salva.']);
    assert.equal(focados.length, 2, 'foco em uso não é tomado');
    // O pedido de foco foi consumido: outra releitura, sem gravação e já com o foco no corpo, não puxa o foco.
    doc.activeElement = corpo;
    leitura.carregando = true; render();
    assert.deepEqual(status(), ['Origem salva.'], 'releitura sem gravação não esvazia nem reanuncia o aviso antigo');
    leitura.carregando = false; render();
    assert.deepEqual(status(), ['Origem salva.']);
    assert.equal(focados.length, 2, 'pedido de foco consumido');
    // Aviso de gravação do cartão (revisar, adiar, concluir): mesmo caminho, vazio só na releitura que segue a gravação.
    (cartao().props.confirmar as (t: string) => void)('Revisão salva.');
    leitura.carregando = true;
    assert.deepEqual(status(), ['']);
    leitura.carregando = false;
    assert.deepEqual(status(), ['Revisão salva.']);
    leitura.carregando = true;
    assert.deepEqual(status(), ['Revisão salva.'], 'Atualizar depois de salvar não repete o aviso');
    leitura.carregando = false; render();
    // Sem elemento ativo (foco perdido de vez), o foco volta ao botão do cartão.
    doc.activeElement = null;
    (cartao().props.aoSalvarOrigem as () => void)();
    leitura.carregando = true; render();
    leitura.carregando = false; render();
    assert.equal(focados.length, 3);
    // Fable P3 (ajustes): conflito de origem (outra pessoa registrou antes) é anunciado pela fila, que fica montada mesmo
    // quando o cartão sai da lista na releitura; o foco segue o mesmo caminho da origem salva.
    (cartao().props.aoConflitoOrigem as () => void)();
    leitura.carregando = true;
    assert.deepEqual(status(), ['']);
    existeBotao = false; leitura.carregando = false;
    assert.deepEqual(status(), ['Outra pessoa acabou de registrar a origem. A fila foi atualizada.']);
    assert.equal(focados.length, 4);
    assert.equal(focados[3], '#' + String(titulo.props.id), 'cartão saiu da lista: foco no título da fila');
  } finally {
    (globalThis as {window?: unknown}).window = anteriorJanela;
    (globalThis as {document?: unknown}).document = anteriorDoc;
  }
});
