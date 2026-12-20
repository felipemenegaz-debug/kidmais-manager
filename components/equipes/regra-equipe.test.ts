import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarComponente, cssFalso, elementos, texto, tique, type Elemento } from '../admin/teste-componente.ts';
import * as protegerSaida from '../admin/modelo-contrato/protegerSaida.ts';
import * as domain from '../../lib/equipe/domain.ts';
import * as dinheiro from '../../lib/equipe/dinheiro.ts';
import * as regraCalculo from '../../lib/equipe/regra-calculo.ts';
import * as regraSchema from '../../lib/equipe/regra-schema.ts';

// M02-F1c.1 r2: tela da regra de equipe com o componente real (RegraEquipe.tsx) e hooks isolados.
// P2 do Fable: alteração não salva não some sem pergunta ao trocar de pacote nem ao sair pelo link; P3 da tela juntos.

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const LISTA = { disponivel: true, podeEditar: true, veValores: true, pacotes: [
  { id: P1, nome: 'Completa', codigo: null, ativo: true, temRegra: true, revisao: 1, faixas: 1 },
  { id: P2, nome: 'Pocket', codigo: null, ativo: true, temRegra: false, revisao: 0, faixas: 0 },
] };
const regraDe = (antes = 60, depois = 60) => ({ disponivel: true, podeEditar: true, veValores: true, regra: { revisao: 1,
  funcoes: [{ chave: 'monitor', rotulo: 'Monitor', minutosAntes: antes, minutosDepois: depois, valorCentavos: 15000 }],
  faixas: [{ de: 1, ate: 50, quantidades: [{ chave: 'monitor', quantidade: 2 }] }] } });

type Resposta = { status?: number; corpo?: unknown; falha?: Error };
type Pedido = { url: string; metodo: string };

function montarTela(opcoes: { detalhe?: (id: string) => Resposta; gravar?: () => Resposta; lista?: () => Resposta } = {}) {
  const pedidos: Pedido[] = [];
  const confirmacoes: Array<{ titulo: string; mensagem: string }> = [];
  const respostasDialogo: boolean[] = [];
  const empurrados: string[] = [];
  const doc: Record<string, (ev: unknown) => void> = {};
  const jan: Record<string, (ev: unknown) => void> = {};
  const pendentes: Array<() => void> = [];
  let segurarRecarga = false;
  const anteriores = { document: (globalThis as { document?: unknown }).document, window: (globalThis as { window?: unknown }).window };
  (globalThis as { document?: unknown }).document = {
    addEventListener: (t: string, fn: (ev: unknown) => void) => { doc[t] = fn; },
    removeEventListener: (t: string, fn: (ev: unknown) => void) => { if (doc[t] === fn) delete doc[t]; },
  };
  (globalThis as { window?: unknown }).window = {
    location: { origin: 'https://app.teste', pathname: '/admin/equipes/regra', search: '', href: 'https://app.teste/admin/equipes/regra' },
    addEventListener: (t: string, fn: (ev: unknown) => void) => { jan[t] = fn; },
    removeEventListener: (t: string, fn: (ev: unknown) => void) => { if (jan[t] === fn) delete jan[t]; },
  };
  const responder = (r: Resposta) => {
    if (r.falha) throw r.falha;
    return Response.json(r.corpo ?? { ok: false, erro: 'x' }, { status: r.status ?? 200 });
  };
  const adminFetch = async (url: string, init?: RequestInit) => {
    pedidos.push({ url, metodo: init?.method ?? 'GET' });
    if (init?.method === 'POST') return responder(opcoes.gravar?.() ?? { corpo: { ok: true, data: { revisao: 2 } } });
    if (segurarRecarga) await new Promise<void>((resolve) => pendentes.push(resolve));
    const id = new URL(url, 'https://app.teste').searchParams.get('pacoteId');
    if (!id) return responder(opcoes.lista?.() ?? { corpo: { ok: true, data: LISTA } });
    return responder(opcoes.detalhe?.(id) ?? { corpo: { ok: true, data: id === P1 ? regraDe() : { ...regraDe(), regra: null } } });
  };
  const dialogo = { confirmar: async (titulo: string, mensagem: string) => { confirmacoes.push({ titulo, mensagem }); return respostasDialogo.shift() ?? false; } };
  const router = { push: (destino: string) => { empurrados.push(destino); } };
  const c = carregarComponente('components/equipes/RegraEquipe.tsx', {
    'next/link': { default: (p: { children?: unknown }) => p.children },
    'next/navigation': { useRouter: () => router },
    '@/components/JanelaConfirmacao': { dialogo },
    '@/components/admin/modelo-contrato/protegerSaida': protegerSaida,
    '@/lib/http/admin-fetch': { adminFetch },
    '@/lib/equipe/domain': domain,
    '@/lib/equipe/dinheiro': dinheiro,
    '@/lib/equipe/regra-calculo': regraCalculo,
    '@/lib/equipe/regra-schema': regraSchema,
    '@/components/festas/festa.module.css': cssFalso,
    './regra.module.css': cssFalso,
  });
  let arvore: unknown = null;
  const ciclo = async (voltas = 4) => {
    for (let i = 0; i < voltas; i++) { arvore = c.render(); c.efeitos(); await tique(); }
    arvore = c.render();
    return arvore;
  };
  const todos = () => elementos(arvore);
  const select = () => todos().find((e) => e.type === 'select')!;
  const inputDe = (valor: string) => todos().find((e) => e.type === 'input' && e.props.value === valor);
  const botao = (rotulo: string) => todos().find((e) => e.type === 'button' && (texto(e) === rotulo || e.props['aria-label'] === rotulo));
  const digitar = (e: Elemento | undefined, valor: string) => { assert.ok(e, 'campo existe'); (e.props.onChange as (ev: unknown) => void)({ target: { value: valor } }); };
  const previa = () => texto(todos().find((e) => e.props['data-previa'] === '') ?? null);
  const clicarLink = (href: string) => {
    const ev = { defaultPrevented: false, button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, prevenido: false, parado: false,
      preventDefault() { this.prevenido = true; }, stopPropagation() { this.parado = true; },
      target: { closest: () => ({ getAttribute: (n: string) => (n === 'href' ? href : null), hasAttribute: () => false, closest: () => null }) } };
    doc.click?.(ev);
    return ev;
  };
  return {
    c, ciclo, todos, select, inputDe, botao, digitar, previa, clicarLink, pedidos, confirmacoes, respostasDialogo, empurrados, doc, jan,
    segurar: (s: boolean) => { segurarRecarga = s; }, soltar: () => { while (pendentes.length) pendentes.shift()!(); },
    fim: () => { c.desmontar(); Object.assign(globalThis, anteriores); },
  };
}

test('trocar de pacote com alteração não salva pergunta; recusar mantém o digitado e não carrega o outro pacote', async () => {
  const t = montarTela();
  try {
    await t.ciclo();
    assert.equal(t.select().props.value, P1);
    assert.equal(t.doc.click, undefined, 'sem alteração, nenhum link é interceptado');
    // Sem alteração: troca direto, sem perguntar.
    (t.select().props.onChange as (ev: unknown) => void)({ target: { value: P2 }, currentTarget: null });
    await t.ciclo();
    assert.equal(t.select().props.value, P2);
    assert.equal(t.confirmacoes.length, 0);
    (t.select().props.onChange as (ev: unknown) => void)({ target: { value: P1 }, currentTarget: null });
    await t.ciclo();

    t.digitar(t.inputDe('Monitor'), 'Monitor de salão');
    await t.ciclo();
    const antes = t.pedidos.filter((p) => p.url.includes(P2)).length;
    t.respostasDialogo.push(false);
    (t.select().props.onChange as (ev: unknown) => void)({ target: { value: P2 }, currentTarget: null });
    await t.ciclo();
    assert.deepEqual(t.confirmacoes.at(-1), { titulo: 'Descartar alterações', mensagem: 'A regra deste pacote tem alterações que não foram salvas. Trocar de pacote descarta o que foi digitado.' });
    assert.equal(t.select().props.value, P1, 'recusou: continua no pacote');
    assert.ok(t.inputDe('Monitor de salão'), 'recusou: o digitado continua');
    assert.equal(t.pedidos.filter((p) => p.url.includes(P2)).length, antes, 'recusou: o outro pacote nem é lido');

    t.respostasDialogo.push(true);
    (t.select().props.onChange as (ev: unknown) => void)({ target: { value: P2 }, currentTarget: null });
    await t.ciclo();
    assert.equal(t.select().props.value, P2, 'confirmou: troca e descarta');
    assert.equal(t.inputDe('Monitor de salão'), undefined);
  } finally { t.fim(); }
});

test('sair pelo link com alteração não salva pergunta; fechar a aba tem o aviso do navegador', async () => {
  const t = montarTela();
  try {
    await t.ciclo();
    assert.equal(t.jan.beforeunload, undefined, 'sem alteração, sem aviso ao fechar');
    t.digitar(t.inputDe('60'), '90');
    await t.ciclo();
    const aoFechar = t.jan.beforeunload as ((ev: unknown) => void) | undefined;
    assert.ok(aoFechar, 'alteração não salva: aviso ao fechar ou recarregar');
    const fechar = { prevenido: false, returnValue: 'x', preventDefault() { this.prevenido = true; } };
    aoFechar(fechar);
    assert.equal(fechar.prevenido, true);
    assert.equal(fechar.returnValue, '');

    t.respostasDialogo.push(false);
    const recusado = t.clicarLink('/admin/equipes');
    await t.ciclo();
    assert.equal(recusado.prevenido, true, 'o link "Voltar às equipes" não navega sozinho');
    assert.equal(t.confirmacoes.at(-1)?.mensagem, 'A regra deste pacote tem alterações que não foram salvas. Sair desta página descarta o que foi digitado.');
    assert.deepEqual(t.empurrados, [], 'recusou: fica na página');
    assert.ok(t.inputDe('90'), 'recusou: o digitado continua');

    t.respostasDialogo.push(true);
    t.clicarLink('/admin/equipes');
    await t.ciclo();
    assert.deepEqual(t.empurrados, ['/admin/equipes'], 'confirmou: sai');

    const ancora = t.clicarLink('#topo');
    assert.equal(ancora.prevenido, false, 'âncora na mesma página não pergunta');
  } finally { t.fim(); }
});

test('salvar não troca a página por "Carregando" e o formulário deixa de estar alterado', async () => {
  const t = montarTela();
  try {
    await t.ciclo();
    t.digitar(t.inputDe('60'), '90');
    await t.ciclo();
    t.segurar(true);
    await (t.botao('Salvar regra')!.props.onClick as () => Promise<void>)();
    await t.ciclo();
    const pagina = texto(t.todos()[0]);
    assert.doesNotMatch(pagina, /Carregando os pacotes|Carregando a regra/, 'a recarga acontece por baixo');
    assert.match(pagina, /Regra salva\./);
    assert.equal(t.botao('Atualizando…')?.props.disabled, true, 'salvar fica bloqueado até a regra voltar');
    t.segurar(false); t.soltar();
    await t.ciclo();
    assert.ok(t.botao('Salvar regra'));
    assert.equal(t.jan.beforeunload, undefined, 'depois de salvo e relido, não há alteração pendente');
  } finally { t.fim(); }
});

test('r3 (P3 do Fable): logo depois de salvar nada conta como alterado e os campos ficam travados até a regra voltar', async () => {
  const t = montarTela();
  try {
    await t.ciclo();
    t.digitar(t.inputDe('60'), '90');
    await t.ciclo();
    assert.ok(t.jan.beforeunload, 'alterado antes de salvar');
    t.segurar(true);
    await (t.botao('Salvar regra')!.props.onClick as () => Promise<void>)();
    await t.ciclo();
    assert.ok(t.botao('Atualizando…'), 'a releitura ainda não chegou');
    // Nada a perder: sair pelo link não pergunta e fechar a aba não avisa.
    assert.equal(t.jan.beforeunload, undefined, 'sem aviso ao fechar durante a releitura');
    assert.equal(t.doc.click, undefined, 'links não são interceptados durante a releitura');
    const n = t.confirmacoes.length;
    t.respostasDialogo.push(false);
    (t.select().props.onChange as (ev: unknown) => void)({ target: { value: P2 }, currentTarget: null });
    await t.ciclo();
    assert.equal(t.confirmacoes.length, n, 'trocar de pacote não pergunta');
    (t.select().props.onChange as (ev: unknown) => void)({ target: { value: P1 }, currentTarget: null });
    await t.ciclo();
    // Campos da regra travados durante "Atualizando…" (o que fosse digitado seria trocado pela releitura); a prévia segue livre.
    const t2 = montarTela();
    try {
      await t2.ciclo();
      t2.digitar(t2.inputDe('60'), '90');
      await t2.ciclo();
      t2.segurar(true);
      await (t2.botao('Salvar regra')!.props.onClick as () => Promise<void>)();
      await t2.ciclo();
      assert.ok(t2.botao('Atualizando…'));
      const daRegra = t2.todos().filter((e) => e.type === 'input' && e.props.type !== 'date' && e.props.type !== 'time' && e.props.placeholder !== 'Não informado');
      assert.ok(daRegra.length >= 5, 'função, folgas, valor, faixa e quantidade');
      assert.deepEqual(daRegra.filter((e) => e.props.disabled !== true).map((e) => e.props.value), [], 'todos os campos da regra travados');
      for (const rotulo of ['Adicionar função', 'Adicionar faixa', 'Remover a função Monitor', 'Remover a faixa de 1 a 50 convidados']) {
        assert.equal(t2.botao(rotulo)?.props.disabled, true, `${rotulo} travado`);
      }
      assert.notEqual(t2.todos().find((e) => e.type === 'input' && e.props.placeholder === 'Não informado')?.props.disabled, true, 'a prévia continua editável');
      t2.segurar(false); t2.soltar();
      await t2.ciclo();
      assert.ok(t2.botao('Salvar regra'));
      assert.equal(t2.inputDe('60')?.props.disabled, false, 'releitura chegou (o servidor falso devolve 60): campos liberados');
    } finally { t2.fim(); }
  } finally { t.fim(); }
});

test('mensagens do buffet: sem rede, 403 ao gravar, campos só com dígitos, convidados inteiros', async () => {
  const semRede = montarTela({ lista: () => ({ falha: new TypeError('Failed to fetch') }) });
  try {
    await semRede.ciclo();
    const pagina = texto(semRede.todos()[0]);
    assert.match(pagina, /Não foi possível falar com o servidor\. Confira a conexão e tente de novo\./);
    assert.doesNotMatch(pagina, /Failed to fetch/);
  } finally { semRede.fim(); }

  const t = montarTela({ gravar: () => ({ status: 403, corpo: { ok: false, erro: 'Capacidade necessária: FESTA_CONSULTAR.' } }) });
  try {
    await t.ciclo();
    await (t.botao('Salvar regra')!.props.onClick as () => Promise<void>)();
    await t.ciclo();
    assert.match(texto(t.todos()[0]), /Só a Gestão altera a regra de equipe\. Peça ajuda à Gestão\./);
    assert.doesNotMatch(texto(t.todos()[0]), /Capacidade necessária/);

    // O 1º campo numérico é "Antes (min)" da função Monitor.
    const antes = () => t.todos().filter((e) => e.type === 'input' && e.props.inputMode === 'numeric')[0];
    for (const valor of ['1e1', '0x10', '+5', '1.5', ' ']) {
      t.digitar(antes(), valor);
      await t.ciclo();
      assert.equal(antes().props.value, valor);
      assert.match(t.previa(), /folga/i, `"${valor}" não é número de minutos`);
      assert.doesNotMatch(t.previa(), /2 × Monitor/, `"${valor}" não vira vaga`);
    }
    t.digitar(antes(), '10');
    await t.ciclo();
    assert.match(t.previa(), /2 × Monitor/, 'só dígitos: vale');

    const convidados = () => t.todos().find((e) => e.type === 'input' && e.props.placeholder === 'Não informado');
    t.digitar(convidados(), '40.5');
    await t.ciclo();
    assert.match(t.previa(), /Informe o número de convidados como número inteiro\./);
    t.digitar(convidados(), '');
    await t.ciclo();
    assert.match(t.previa(), /Número de convidados não informado/);
  } finally { t.fim(); }
});

test('faixas com nome acessível, prévia com véspera e ajuste de folga, data do exemplo em São Paulo', async () => {
  const t = montarTela({ detalhe: () => ({ corpo: { ok: true, data: regraDe(720, 700) } }) });
  try {
    await t.ciclo();
    const legenda = t.todos().find((e) => e.type === 'legend');
    assert.equal(texto(legenda), 'Faixa de 1 a 50 convidados');
    assert.ok(t.botao('Remover a faixa de 1 a 50 convidados'), '"Remover faixa" diz qual');
    const data = t.todos().find((e) => e.type === 'input' && e.props.type === 'date')!;
    assert.equal(data.props.value, domain.localSaoPaulo(new Date()).slice(0, 10));

    // 720 min antes e 700 depois numa festa das 14:00 às 18:00: 27 h 40 min, a F1 não grava. Fica como ajuste, com a quantidade.
    assert.match(t.previa(), /2 × Monitor: ajuste a folga/);
    assert.match(t.previa(), /Uma vaga precisa durar menos de 24 horas/);
    assert.ok(t.todos().some((e) => e.props['data-ajustes'] === ''));
  } finally { t.fim(); }

  const v = montarTela();
  try {
    await v.ciclo();
    v.digitar(v.todos().find((e) => e.type === 'input' && e.props.type === 'date'), '2026-12-19');
    // r3: um ciclo entre os campos (cada onChange parte do exemplo renderizado); sem ele a data voltava a ser hoje e o
    // teste só passava no dia 19/12.
    await v.ciclo();
    v.digitar(v.todos().find((e) => e.type === 'input' && e.props.type === 'time' && e.props.value === '14:00'), '00:30');
    await v.ciclo();
    v.digitar(v.todos().find((e) => e.type === 'input' && e.props.type === 'time' && e.props.value === '18:00'), '03:00');
    await v.ciclo();
    assert.match(v.previa(), /2 × Monitor23:30 \(começa na véspera, 18\/12\) às 04:00/);
    v.digitar(v.todos().find((e) => e.type === 'input' && e.props.type === 'time' && e.props.value === '03:00'), '00:30');
    await v.ciclo();
    assert.match(v.previa(), /A festa começa e termina no mesmo horário/);
  } finally { v.fim(); }
});
