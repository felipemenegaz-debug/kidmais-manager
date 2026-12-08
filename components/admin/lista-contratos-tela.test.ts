import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { achar, carregarComponente, cssFalso, elementos, moduloReal, texto, tique } from './teste-componente.ts';
import * as contratoTela from './contrato-tela.ts';
import * as contratoUrl from './contrato-url.ts';
import { SELO } from '../../lib/contratos/situacao-contrato.ts';

/** Lista de contratos (fase 2): filtros, busca, páginas, importados, recusas e resposta atrasada. */
/** F5: o selo vem pronto do servidor; a fixture o monta pela mesma ordem de situacaoDoContrato. */
function seloDe(b: Record<string, unknown>) {
  const ref = b.referencia as { diagnostico?: boolean } | undefined;
  return b.cancelado ? { texto: SELO.CANCELADO, tom: 'neutro' } : b.semVersao ? { texto: SELO.SEM_VERSAO, tom: 'alerta' }
    : ref?.diagnostico ? { texto: SELO.CONFERIR, tom: 'alerta' } : b.alteracao ? { texto: SELO.ALTERACAO, tom: 'alerta' }
    : b.etapaAssinatura ? { texto: SELO[b.etapaAssinatura as 'BUFFET' | 'LIBERAR' | 'CLIENTE'], tom: 'info' }
    : b.status === 'ASSINADO' ? { texto: SELO.ASSINADO, tom: 'ok' } : { texto: SELO.EM_PREPARACAO, tom: 'neutro' };
}
const item = (n: number, x: Record<string, unknown> = {}) => comSelo({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, origem: 'CORE', status: 'ASSINADO', cancelado: false, alteracao: false, aguardandoCliente: false,
  etapaAssinatura: null,
  contratante: `Cliente ${n}`, aniversariante: 'Helena', idade: 6, dataEvento: '2027-04-20', pacote: 'Standard', convidados: 50, valor: 6000,
  referencia: { origem: 'VIGENTE_FLUXO', diagnostico: false }, financeiro: { tipo: 'OK', recebido: '200000', aCobrar: '400000', obrigacao: '600000', encerrada: false }, ...x,
});
function comSelo(b: Record<string, unknown>) { return { ...b, selo: b.selo ?? seloDe(b) }; }
const contagens = { proximas: 2, aguardando: 1, alteracao: 1, todas: 3, canceladas: 0 };
function Link() { return null; }
function MotivoPerda() { return null; }
/** Janela "Cancelar fechamento" real, com o adminFetch do teste. */
const cancelarCom = (adminFetch: unknown) => moduloReal('components/admin/CancelarFechamento.tsx', {
  '@/lib/http/admin-fetch': { adminFetch }, './oportunidades/MotivoPerda': { MotivoPerda }, './CancelarFechamento.module.css': cssFalso,
});
const cancelar = cancelarCom(async () => { throw new Error('rota não usada neste teste'); });

function montar(responder: (url: string, init?: RequestInit) => Promise<Response>, filtroInicial?: contratoUrl.AbaLista, linhaReal = false) {
  const urls: string[] = [], abertos: string[] = [];
  const adminFetch = async (u: string, init?: RequestInit) => { urls.push(u); return responder(u, init); };
  const cancelar = cancelarCom(adminFetch);
  const tela = carregarComponente('components/admin/ListaContratos.tsx', {
    'next/link': { default: Link }, './contratos-ux.module.css': cssFalso, './contrato-tela': contratoTela, './contrato-url': contratoUrl, './CancelarFechamento': cancelar,
    './LinhaReserva': linhaReal ? moduloReal('components/admin/LinhaReserva.tsx', { './contratos-ux.module.css': cssFalso }) : { LinhaReserva: () => null },
    '@/lib/http/admin-fetch': { adminFetch },
  });
  const render = () => tela.render('default', { onAbrir: (s: string) => abertos.push(s), filtroInicial });
  const ciclo = async () => { render(); tela.efeitos(); for (let i = 0; i < 4; i++) await tique(); return render(); };
  return { urls, abertos, render, ciclo, efeitos: () => tela.efeitos() };
}
const ok = (data: object) => Response.json({ ok: true, data: { paraGerar: [], ...data } });

test('lista: linhas legíveis, contagens nos filtros, abrir contrato e importado, carregar mais acumula', async () => {
  const m = montar(async (u) => {
    if (u.includes('cursor=')) return ok({ itens: [item(3)], proximoCursor: null, contagens, importados: [] });
    return ok({ itens: [item(1, { alteracao: true }), item(2, { financeiro: { tipo: 'CONFERIR' }, referencia: { origem: 'VIGENTE_FLUXO', diagnostico: false } })], proximoCursor: 'abc', contagens,
      importados: [{ id: '00000000-0000-4000-8000-0000000000aa', nome: 'Importado', data_evento: '2026-12-01', pacote: 'Histórico', convidados: 40 }] });
  });
  const r = await m.ciclo();
  assert.equal(m.urls[0], '/api/admin/contratos/lista?filtro=proximas');
  const t = texto(r);
  // Componente filho (pagamento) é expandido à parte pelo simulador.
  const pagamentos = elementos(r).filter(e => typeof e.type === 'function' && (e.type as { name: string }).name === 'Pagamento').map(e => texto((e.type as (p: unknown) => unknown)(e.props)).replace(/\u00a0/g, ' '));
  assert.deepEqual(pagamentos, ['R$ 2.000,00 de R$ 6.000,00 · a cobrar R$ 4.000,00', 'Conferir pagamentos']);
  // Linha em conferência não mostra valor (L-2).
  const valores = elementos(r).filter(e => e.type === 'strong' && e.props.className === 'valorLinha').map(e => texto(e).replace(/\u00a0/g, ' '));
  assert.deepEqual(valores, ['R$ 6.000,00', '—']);
  assert.match(t, /Aniversário de Helena · 6 anos/); assert.match(t, /Alteração em andamento/);
  assert.match(t, /Próximas festas · 2/); assert.match(t, /Importados em conferência · 1/);
  assert.doesNotMatch(t, /ref\.|EM_ELABORACAO|ASSINADO/);
  assert.doesNotMatch(t, /Conferir data/, 'datas válidas não pedem conferência');
  (elementos(r).filter(e => e.type === 'button' && /Cliente 1/.test(texto(e)))[0].props.onClick as () => void)();
  assert.deepEqual(m.abertos, ['00000000-0000-4000-8000-000000000001']);
  (achar(r, 'button', 'Carregar mais').props.onClick as () => void)(); await m.ciclo();
  assert.match(m.urls.at(-1)!, /filtro=proximas&cursor=abc/);
  assert.equal(elementos(m.render()).filter(e => e.type === 'button' && /Cliente \d/.test(texto(e))).length, 3, 'acumula a página seguinte');
  (achar(m.render(), 'button', /^Importados em conferência/).props.onClick as () => void)(); await m.ciclo();
  (elementos(m.render()).find(e => e.type === 'button' && /Importado — em conferência/.test(texto(e)))!.props.onClick as () => void)();
  assert.equal(m.abertos.at(-1), 'importacao:00000000-0000-4000-8000-0000000000aa');
});

test('lista: data anômala no snapshot (P3-R1) mostra "Conferir data" no lugar da data, sem esconder a situação', async () => {
  const anomala = { dataEvento: null, dataInvalida: true };
  const m = montar(async () => ok({ itens: [
    item(1, { ...anomala, cancelado: true }), item(2, { ...anomala, alteracao: true }), item(3, { ...anomala, aguardandoCliente: true, etapaAssinatura: 'BUFFET', status: 'AGUARDANDO_ASSINATURA' }),
    item(4, anomala), item(5), item(6, { dataEvento: null }),
  ], proximoCursor: null, contagens, importados: [] }));
  const r = await m.ciclo();
  const linhas = elementos(r).filter(e => e.type === 'button' && /Cliente \d/.test(texto(e))).map(texto);
  assert.equal(linhas.length, 6);
  for (const [i, situacao] of [[0, /Cancelado/], [1, /Alteração em andamento/], [2, /Falta o buffet assinar/], [3, /Assinado/]] as const) {
    assert.match(linhas[i], situacao, 'situação preservada'); assert.match(linhas[i], /Conferir data/); assert.doesNotMatch(linhas[i], /2027|abril|Data não informada/);
  }
  assert.doesNotMatch(linhas[4], /Conferir data/);
  assert.match(linhas[5], /Data não informada/); assert.doesNotMatch(linhas[5], /Conferir data/, 'data ausente não é anômala');
});

test('Para gerar vem antes de Aguardando assinatura e abre a revisão pelo link', async () => {
  const href = '/admin/fechamentos/fechamento-sintetico/revisao';
  const aba = contratoUrl.listaDaUrl(new URLSearchParams('filtro=para-gerar')).aba;
  const m = montar(async (u) => ok({
    itens: [item(1)], proximoCursor: 'abc', contagens, importados: [],
    paraGerar: u.includes('busca=') ? [] : [{
      id: 'fechamento-sintetico', cliente: 'Cliente do fechamento', data: '2027-04-20', inicio: '11:00:00', fim: '15:00:00',
      pacote: 'Standard', convidados: 40, situacao: 'Aguardando contrato', acao: { href },
    }],
  }), aba);
  const r = await m.ciclo();
  assert.deepEqual(m.urls, ['/api/admin/contratos/lista?filtro=todas']);
  const abas = elementos(r).filter(e => e.type === 'button' && 'aria-pressed' in e.props);
  const aguardando = abas.findIndex(e => /^Aguardando assinatura/.test(texto(e)));
  assert.ok(aguardando > 0);
  assert.equal(texto(abas[aguardando - 1]), 'Para gerar · 1');
  assert.equal(abas[aguardando - 1].props['aria-pressed'], true);
  assert.match(texto(r), /Cliente do fechamento.*20 de abril de 2027.*11:00–15:00.*Standard.*40 convidados.*Aguardando contrato/);
  const link = elementos(r).find(e => e.type === Link && texto(e) === 'Gerar contrato');
  assert.equal(link?.props.href, href);
  assert.equal(link?.props.onClick, undefined);
  assert.doesNotMatch(texto(r), /Carregar mais|Cliente 1/);

  (achar(r, 'input', '').props.onChange as (e: unknown) => void)({ target: { value: 'Helena' } });
  (achar(m.render(), 'form', /Buscar/).props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
  assert.match(texto(await m.ciclo()), /Nenhum fechamento encontrado para esta busca\./);
  assert.equal(m.urls.at(-1), '/api/admin/contratos/lista?filtro=todas&busca=Helena');

  const vazia = montar(async () => ok({ itens: [], proximoCursor: null, contagens, importados: [] }), aba);
  assert.match(texto(await vazia.ciclo()), /Nenhum fechamento esperando contrato\./);
});

const fechamento = (n: number, x: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, clienteId: 'cl-sintetico', cliente: `Fechamento ${n}`, data: '2027-04-20',
  inicio: '11:00:00', fim: '15:00:00', pacote: 'Standard', convidados: 40, situacao: 'Aguardando contrato', status: 'AGUARDANDO_CONTRATO',
  contratoId: null, acao: { href: `/admin/fechamentos/${n}/revisao` }, ...x,
});
const botoesCancelar = (arvore: unknown) => elementos(arvore).filter(e => e.type === 'button' && texto(e) === 'Cancelar fechamento');
/** Preenche e envia a janela; o foco do aviso usa um elemento falso no ref (o teste não tem DOM). */
function cancelarPelaJanela(m: ReturnType<typeof montar>, motivo: string, observacao?: string) {
  (achar(m.render(), 'button', 'Cancelar fechamento').props.onClick as (e: object) => void)({ currentTarget: null });
  (achar(achar(m.render(), 'dialog'), MotivoPerda).props.aoMudar as (v: string) => void)(motivo);
  if (observacao !== undefined) (achar(achar(m.render(), 'dialog'), 'textarea').props.onChange as (e: object) => void)({ target: { value: observacao } });
  (achar(achar(m.render(), 'dialog'), 'form').props.onSubmit as (e: object) => void)({ preventDefault() {} });
}

test('Para gerar: "Cancelar fechamento" só com a permissão do servidor, em AGUARDANDO_CONTRATO, com cliente e sem contrato; cancela, tira a linha, foca o aviso e relê', async () => {
  const cancelavel = fechamento(1), aprovado = fechamento(2, { status: 'APROVADO', situacao: 'Proposta aprovada' });
  const comContrato = fechamento(3, { contratoId: 'c-sintetico' }), semCliente = fechamento(4, { clienteId: null });
  let cancelado = false;
  const envios: Array<{ url: string; corpo: unknown }> = [];
  const m = montar(async (u, init) => {
    if (init?.method === 'POST') {
      envios.push({ url: u, corpo: JSON.parse(String(init.body)) });
      cancelado = true;
      return Response.json({ ok: true, data: {} });
    }
    const paraGerar = cancelado ? [aprovado, comContrato, semCliente] : [cancelavel, aprovado, comContrato, semCliente];
    return ok({ itens: [], proximoCursor: null, contagens, importados: [], paraGerar, podeCancelarFechamento: true });
  }, 'para-gerar');
  const r = await m.ciclo();
  const linhas = elementos(r).filter(e => e.type === 'li').map(texto);
  assert.equal(linhas.length, 4);
  assert.match(linhas[0], /Fechamento 1.*Gerar contrato.*Cancelar fechamento/);
  assert.doesNotMatch(linhas[1], /Cancelar fechamento/, 'APROVADO o servidor recusa');
  assert.doesNotMatch(linhas[2], /Cancelar fechamento/, 'com contrato: "Mais → Cancelar contratação" na tela do contrato');
  assert.doesNotMatch(linhas[3], /Cancelar fechamento/, 'sem cliente a revisão também não oferece');
  assert.equal(botoesCancelar(r).length, 1);

  (achar(r, 'button', 'Cancelar fechamento').props.onClick as (e: object) => void)({ currentTarget: null });
  assert.match(texto(achar(m.render(), 'dialog')), /Cancelar fechamento\?O cancelamento é definitivo/);
  cancelarPelaJanela(m, 'Data ocupada', 'Teste do dono');
  await tique();
  assert.deepEqual(envios, [{ url: `/api/admin/fechamentos/${cancelavel.id}/recusar`, corpo: { motivo: 'Data ocupada', observacao: 'Teste do dono' } }]);
  const aviso = achar(m.render(), 'p', 'Fechamento cancelado.');
  assert.equal(aviso.props.role, 'status');
  assert.equal(aviso.props.tabIndex, -1);
  let focos = 0;
  (aviso.props.ref as { current: unknown }).current = { focus: () => { focos++; } };
  m.efeitos();
  assert.equal(focos, 1, 'foco no aviso depois do cancelamento');
  const depois = await m.ciclo();
  assert.doesNotMatch(texto(depois), /Fechamento 1/);
  assert.equal(m.urls.filter(u => u.startsWith('/api/admin/contratos/lista')).length, 2, 'lista relida depois do cancelamento');
  assert.match(texto(depois), /Para gerar · 3/);
});

for (const permissao of [false, undefined]) {
  test(`Para gerar: sem a permissão do servidor (podeCancelarFechamento ${permissao}) não há botão`, async () => {
    const m = montar(async () => ok({ itens: [], proximoCursor: null, contagens, importados: [], paraGerar: [fechamento(1)],
      ...(permissao === undefined ? {} : { podeCancelarFechamento: permissao }) }), 'para-gerar');
    const r = await m.ciclo();
    assert.match(texto(r), /Fechamento 1.*Gerar contrato/);
    assert.equal(botoesCancelar(r).length, 0);
  });
}

test('Para gerar: botões desligados enquanto envia e relê; releitura que falha mantém a página e mostra só o erro', async () => {
  let liberarPost: (r: Response) => void = () => {};
  let falharLeitura = false, liberarLeitura: (r: Response) => void = () => {};
  const m = montar(async (_u, init) => {
    if (init?.method === 'POST') return new Promise<Response>((resolve) => { liberarPost = resolve; });
    const resposta = ok({ itens: [], proximoCursor: null, contagens, importados: [], paraGerar: [fechamento(1), fechamento(2)], podeCancelarFechamento: true });
    if (!falharLeitura) return resposta;
    return new Promise<Response>((resolve) => { liberarLeitura = resolve; });
  }, 'para-gerar');
  await m.ciclo();
  cancelarPelaJanela(m, 'Preço');
  await tique();
  assert.deepEqual(botoesCancelar(m.render()).map(b => b.props.disabled), [true, true], 'desligados durante o envio');
  falharLeitura = true;
  liberarPost(Response.json({ ok: true, data: {} }));
  for (let i = 0; i < 4; i++) await tique();
  m.render(); m.efeitos(); await tique();
  assert.deepEqual(botoesCancelar(m.render()).map(b => b.props.disabled), [true], 'desligado durante a releitura');
  liberarLeitura(Response.json({ ok: false, erro: 'Falha ao reler os contratos.' }, { status: 500 }));
  for (let i = 0; i < 4; i++) await tique();
  const depois = m.render();
  assert.equal(achar(depois, 'p', 'Falha ao reler os contratos.').props.role, 'alert');
  assert.equal(achar(depois, 'p', 'Fechamento cancelado.').props.role, 'status');
  assert.match(texto(depois), /Fechamento 2.*Gerar contrato/, 'a página atual continua na tela');
  assert.doesNotMatch(texto(depois), /Fechamento 1/);
  assert.deepEqual(botoesCancelar(depois).map(b => b.props.disabled), [false]);
});

for (const status of [403, 409, 503]) {
  test(`Para gerar: cancelamento recusado (HTTP ${status}) mostra a mensagem do servidor como alerta e mantém a linha`, async () => {
    const m = montar(async (_u, init) => init?.method === 'POST'
      ? Response.json({ ok: false, erro: `Servidor recusou ${status}.` }, { status })
      : ok({ itens: [], proximoCursor: null, contagens, importados: [], paraGerar: [fechamento(1)], podeCancelarFechamento: true }), 'para-gerar');
    await m.ciclo();
    cancelarPelaJanela(m, 'Preço');
    await tique();
    const depois = await m.ciclo();
    assert.equal(achar(depois, 'p', `Servidor recusou ${status}.`).props.role, 'alert');
    assert.match(texto(depois), /Fechamento 1/);
    assert.doesNotMatch(texto(depois), /Fechamento cancelado/);
  });
}

test('Aguardando assinatura mostra a etapa de cada contrato e respeita a situação prioritária', async () => {
  const etapas = ['BUFFET', 'LIBERAR', 'CLIENTE'];
  const emAssinatura = { aguardandoCliente: true, status: 'AGUARDANDO_ASSINATURA', etapaAssinatura: 'CLIENTE' };
  const m = montar(async () => ok({
    itens: [
      ...etapas.map((etapaAssinatura, i) => item(i + 1, { ...emAssinatura, etapaAssinatura })),
      item(4, { ...emAssinatura, cancelado: true }),
      item(5, { ...emAssinatura, referencia: { origem: 'SEM_VERSAO_VALIDA', diagnostico: true } }),
      item(6, { ...emAssinatura, alteracao: true }),
    ], proximoCursor: null, contagens, importados: [],
  }), 'aguardando');
  const linhas = elementos(await m.ciclo()).filter(e => e.type === 'button' && /Cliente \d/.test(texto(e))).map(texto);
  assert.equal(linhas.length, 6);
  for (const [i, rotulo] of ['Falta o buffet assinar', 'Falta liberar para a cliente', 'Falta a cliente assinar', 'Cancelado', 'Conferir', 'Alteração em andamento'].entries()) {
    assert.ok(linhas[i].includes(rotulo), linhas[i]);
  }
  for (const linha of linhas.slice(3)) assert.doesNotMatch(linha, /Falta a cliente assinar/);
});

test('lista: busca vai ao servidor, 400 vira orientação, filtro trocado descarta resposta atrasada', async () => {
  let liberar: (() => void) | null = null;
  const m = montar(async (u) => {
    if (u.includes('busca=x')) return Response.json({ ok: false, erro: 'Busca ou página inválida.' }, { status: 400 });
    if (u.includes('filtro=todas')) { await new Promise<void>(r => { liberar = r; }); return ok({ itens: [item(9, { contratante: 'Atrasado' })], proximoCursor: null, contagens, importados: [] }); }
    return ok({ itens: [item(1)], proximoCursor: null, contagens, importados: [] });
  });
  await m.ciclo();
  // Busca curta demais: orientação ao usuário.
  const form = elementos(m.render()).find(e => e.type === 'form')!;
  (elementos(m.render()).find(e => e.type === 'input')!.props.onChange as (e: unknown) => void)({ target: { value: 'x' } });
  (elementos(m.render()).find(e => e.type === 'form')!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} }); void form;
  await m.ciclo();
  assert.match(m.urls.at(-1)!, /busca=x/); assert.match(texto(m.render()), /Use de 2 a 80 caracteres/);
  // Limpa a busca e troca para "Todas" (resposta segura), depois volta a "Próximas": a resposta atrasada de "Todas" é descartada.
  (achar(m.render(), 'button', 'Limpar').props.onClick as () => void)(); await m.ciclo();
  (achar(m.render(), 'button', /^Todas/).props.onClick as () => void)(); m.render(); m.efeitos(); await tique();
  (achar(m.render(), 'button', /^Próximas festas/).props.onClick as () => void)(); await m.ciclo();
  liberar!(); await m.ciclo(); await m.ciclo();
  assert.doesNotMatch(texto(m.render()), /Atrasado/); assert.match(texto(m.render()), /Cliente 1/);
});

test('O-1: a lista abre com o filtro da URL e a busca da memória e avisa cada troca para gravá-las', async () => {
  const urls: string[] = [], trocas: Array<[string, string]> = [];
  const tela = carregarComponente('components/admin/ListaContratos.tsx', {
    'next/link': { default: Link }, './contratos-ux.module.css': cssFalso, './contrato-tela': contratoTela, './contrato-url': contratoUrl, './CancelarFechamento': cancelar, './LinhaReserva': { LinhaReserva: () => null },
    '@/lib/http/admin-fetch': { adminFetch: async (u: string) => { urls.push(u); return ok({ itens: [item(1)], proximoCursor: null, contagens, importados: [] }); } },
  });
  const render = () => tela.render('default', { onAbrir() {}, filtroInicial: 'todas', buscaInicial: 'lucas', onFiltro: (a: string, b: string) => trocas.push([a, b]) });
  render(); tela.efeitos(); for (let i = 0; i < 4; i++) await tique();
  let r = render();
  assert.equal(urls[0], '/api/admin/contratos/lista?filtro=todas&busca=lucas');
  assert.equal(achar(r, 'input', '').props.value, 'lucas', 'o campo mostra a busca restaurada');
  assert.equal(elementos(r).find(e => e.type === 'button' && /^Todas/.test(texto(e)))!.props['aria-pressed'], true);
  (elementos(r).find(e => e.type === 'button' && /^Canceladas/.test(texto(e)))!.props.onClick as () => void)();
  r = render(); (achar(r, 'button', 'Limpar').props.onClick as () => void)();
  assert.deepEqual(trocas, [['canceladas', 'lucas'], ['canceladas', '']]);
});

test('O-2: contrato cancelado aparece como "Cancelado", mesmo sem versão de referência válida; o valor continua oculto', async () => {
  const sem = { referencia: { origem: 'SEM_VERSAO_VALIDA', diagnostico: true } };
  const m = montar(async () => ok({ itens: [item(1, { ...sem, cancelado: true, status: 'CANCELADO' }), item(2, sem)], proximoCursor: null, contagens, importados: [] }));
  const r = await m.ciclo();
  const linhas = elementos(r).filter(e => e.type === 'button' && /Cliente \d/.test(texto(e))).map(texto);
  assert.match(linhas[0], /Cancelado/); assert.doesNotMatch(linhas[0], /Conferir/);
  assert.match(linhas[1], /Conferir/, 'sem versão válida e ativo continua "Conferir"');
  const valores = elementos(r).filter(e => e.type === 'strong' && e.props.className === 'valorLinha').map(texto);
  assert.deepEqual(valores, ['—', '—']);
});

test('O-1 (revisão): a URL que muda com a lista montada (ex.: menu "Contratos") reaplica filtro e busca, sem laço nem leitura dupla', async () => {
  const urls: string[] = [], trocas: Array<[string, string]> = [];
  const tela = carregarComponente('components/admin/ListaContratos.tsx', {
    'next/link': { default: Link }, './contratos-ux.module.css': cssFalso, './contrato-tela': contratoTela, './contrato-url': contratoUrl, './CancelarFechamento': cancelar, './LinhaReserva': { LinhaReserva: () => null },
    '@/lib/http/admin-fetch': { adminFetch: async (u: string) => { urls.push(u); return ok({ itens: [item(1)], proximoCursor: null, contagens, importados: [] }); } },
  });
  let props = { filtroInicial: 'todas', buscaInicial: 'Helena' };
  // Como o ContratoAdmin: cada onFiltro grava na URL e volta como props no render seguinte.
  const onFiltro = (a: string, b: string) => { trocas.push([a, b]); props = { filtroInicial: a, buscaInicial: b }; };
  const ciclo = async () => { tela.render('default', { onAbrir() {}, onFiltro, ...props }); tela.efeitos(); for (let i = 0; i < 4; i++) await tique(); tela.render('default', { onAbrir() {}, onFiltro, ...props }); tela.efeitos(); for (let i = 0; i < 4; i++) await tique(); return tela.render('default', { onAbrir() {}, onFiltro, ...props }); };
  let r = await ciclo();
  assert.deepEqual(urls.splice(0), ['/api/admin/contratos/lista?filtro=todas&busca=Helena']);
  // Mudança externa da URL, sem desmontar: aplica, lê uma vez, não devolve onFiltro (sem laço com o router).
  props = { filtroInicial: 'canceladas', buscaInicial: 'Theo' }; r = await ciclo();
  assert.deepEqual(urls.splice(0), ['/api/admin/contratos/lista?filtro=canceladas&busca=Theo']);
  assert.equal(achar(r, 'input', '').props.value, 'Theo');
  assert.equal(elementos(r).find(e => e.type === 'button' && /^Canceladas/.test(texto(e)))!.props['aria-pressed'], true);
  // Menu "Contratos" (URL sem parâmetros): volta ao padrão.
  props = { filtroInicial: 'proximas', buscaInicial: '' }; r = await ciclo();
  assert.deepEqual(urls.splice(0), ['/api/admin/contratos/lista?filtro=proximas']);
  assert.equal(achar(r, 'input', '').props.value, '');
  assert.deepEqual(trocas, [], 'mudança externa não regrava a URL');
  // Troca feita pela própria lista: grava a URL e lê uma única vez (as props que voltam iguais não releem).
  (elementos(r).find(e => e.type === 'button' && /^Todas/.test(texto(e)))!.props.onClick as () => void)();
  r = await ciclo();
  assert.deepEqual(trocas, [['todas', '']]); assert.deepEqual(urls.splice(0), ['/api/admin/contratos/lista?filtro=todas']);
});

test('O-1: a primeira busca na lista padrão não se perde enquanto a URL muda, não relê e o menu limpa', async () => {
  const urls: string[] = [], trocas: Array<[string, string]> = [];
  const tela = carregarComponente('components/admin/ListaContratos.tsx', {
    'next/link': { default: Link }, './contratos-ux.module.css': cssFalso, './contrato-tela': contratoTela, './contrato-url': contratoUrl, './CancelarFechamento': cancelar, './LinhaReserva': { LinhaReserva: () => null },
    '@/lib/http/admin-fetch': { adminFetch: async (u: string) => { urls.push(u); return ok({ itens: [item(1)], proximoCursor: null, contagens, importados: [] }); } },
  });
  let props = { filtroInicial: 'proximas', buscaInicial: '' };
  const onFiltro = (a: string, b: string) => { trocas.push([a, b]); };
  const render = () => tela.render('default', { onAbrir() {}, onFiltro, ...props });
  const ciclo = async () => { for (let v = 0; v < 2; v++) { render(); tela.efeitos(); for (let i = 0; i < 4; i++) await tique(); } return render(); };
  let r = await ciclo();
  assert.deepEqual(urls.splice(0), ['/api/admin/contratos/lista?filtro=proximas']);
  (achar(r, 'input', '').props.onChange as (e: { target: { value: string } }) => void)({ target: { value: ' lucas ' } });
  r = tela.render('default', { onAbrir() {}, onFiltro, ...props });
  (elementos(r).find(e => e.type === 'form')!.props.onSubmit as (e: { preventDefault(): void }) => void)({ preventDefault() {} });
  // URL ainda sem `filtro`: a prop segue vazia, e a busca feita continua valendo.
  r = await ciclo();
  assert.deepEqual(trocas, [['proximas', 'lucas']]);
  assert.deepEqual(urls.splice(0), ['/api/admin/contratos/lista?filtro=proximas&busca=lucas']);
  assert.equal(achar(r, 'input', '').props.value, ' lucas ');
  // A URL chega (`filtro=proximas`) e a memória vira prop: nada muda e nada é relido.
  props = { filtroInicial: 'proximas', buscaInicial: 'lucas' }; r = await ciclo();
  assert.deepEqual(urls.splice(0), []);
  // Menu "Contratos": sem `filtro`, a prop volta vazia e a lista limpa.
  props = { filtroInicial: 'proximas', buscaInicial: '' }; r = await ciclo();
  assert.deepEqual(urls.splice(0), ['/api/admin/contratos/lista?filtro=proximas']);
  assert.equal(achar(r, 'input', '').props.value, '');
  assert.equal(trocas.length, 1, 'mudança externa não regrava a URL');
});

test('O-1: o termo da busca não vai para a URL da página nem para o histórico; na aba, só pelo módulo com sessão e prazo', () => {
  for (const arquivo of ['components/admin/ListaContratos.tsx', 'components/admin/ContratoAdmin.tsx', 'components/admin/contrato-url.ts']) {
    const fonte = readFileSync(arquivo, 'utf8');
    // Acesso direto ao armazenamento fica proibido aqui: a aba é usada só por lib/http/busca-na-aba.ts (decisão de 08/11/2026).
    assert.doesNotMatch(fonte, /sessionStorage|localStorage|indexedDB/, arquivo);
    assert.equal(fonte.includes("params.set('busca'"), false, arquivo);
  }
  const contrato = readFileSync('components/admin/ContratoAdmin.tsx', 'utf8');
  assert.match(contrato, /useState\(\(\)=>lerBuscaDaAba\(TELA_BUSCA\)\)/, 'lido ao montar a tela');
  assert.match(contrato, /if \(listaComBusca && !usoProprio\) setBuscaLista\(lerBuscaDaAba\(TELA_BUSCA\)\);/, 'relido a cada retorno à lista em uso');
  assert.equal((contrato.match(/lerBuscaDaAba\(/g) ?? []).length, 2, 'só esses dois pontos de leitura');
  assert.match(contrato, /setBuscaLista\(busca\); setUsoProprio\(true\); guardarBuscaNaAba\(TELA_BUSCA, busca\); window\.history\.replaceState\(null, /, 'gravado junto com a memória; o estado do histórico fica nulo');
  assert.equal((contrato.match(/guardarBuscaNaAba\(/g) ?? []).length, 2, 'dois pontos de gravação: a busca da lista e o "Ver todos os contratos" (F5)');
  assert.match(contrato, /onLimparCliente=\{\(aba, busca\) => \{ setBuscaLista\(busca\); setUsoProprio\(true\); guardarBuscaNaAba\(TELA_BUSCA, busca\);/, 'Ver todos grava a busca atual');
});

test('O-1: a recarga do bfcache fica só na tela de contratos', () => {
  const contrato = readFileSync('components/admin/ContratoAdmin.tsx', 'utf8');
  assert.match(contrato, /if \(e\.persisted\) window\.location\.reload\(\);/);
  assert.match(contrato, /window\.removeEventListener\('pageshow', restaurada\)/, 'ao sair da tela de contratos, a recarga deixa de valer');
  assert.doesNotMatch(readFileSync('components/admin/AdminShell.tsx', 'utf8'), /pageshow/, 'o painel inteiro não recarrega');
});

test('F1a: sem versão para assinar aparece com o selo próprio (não "Cancelado" nem "Conferir"); cancelado de verdade continua "Cancelado"', async () => {
  const sem = { referencia: { origem: 'SEM_VERSAO_VALIDA', diagnostico: true } };
  const m = montar(async () => ok({ itens: [
    item(1, { ...sem, status: 'AGUARDANDO_ASSINATURA', aguardandoCliente: true, semVersao: true }),
    item(2, { ...sem, status: 'CANCELADO', cancelado: true, semVersao: false }),
    item(3, { status: 'AGUARDANDO_ASSINATURA', aguardandoCliente: true, etapaAssinatura: 'CLIENTE', semVersao: false }),
    item(4, { semVersao: false }),
  ], proximoCursor: null, contagens, importados: [] }), 'aguardando');
  const linhas = elementos(await m.ciclo()).filter(e => e.type === 'button' && /Cliente \d/.test(texto(e))).map(texto);
  assert.match(linhas[0], /Sem versão para assinar/); assert.doesNotMatch(linhas[0], /Cancelado|Conferir|Falta a cliente assinar/);
  assert.match(linhas[1], /Cancelado/); assert.doesNotMatch(linhas[1], /Sem versão para assinar/);
  assert.match(linhas[2], /Falta a cliente assinar/); assert.match(linhas[3], /Assinado/);
});

test('F5 (P3 do Astra): trocar a cliente apaga as contagens da cliente anterior, durante o carregamento e no erro', async () => {
  const C1 = '00000000-0000-4000-8000-0000000000c1', C2 = '00000000-0000-4000-8000-0000000000c2';
  let resposta: 'ok' | 'pendente' | 'falha' = 'ok';
  const adminFetch = async (u: string) => {
    if (resposta === 'pendente') return new Promise<Response>(() => {});
    if (resposta === 'falha') return Response.json({ ok: false, erro: 'Falha simulada.' }, { status: 500 });
    return ok({ itens: [item(1)], proximoCursor: null, contagens: { proximas: 7, aguardando: 7, alteracao: 7, todas: 7, canceladas: 7 }, importados: [], cliente: { id: u.includes(C1) ? C1 : C2, nome: 'Cliente 1' } });
  };
  const tela = carregarComponente('components/admin/ListaContratos.tsx', {
    'next/link': { default: Link }, './contratos-ux.module.css': cssFalso, './contrato-tela': contratoTela, './contrato-url': contratoUrl, './CancelarFechamento': cancelar, './LinhaReserva': { LinhaReserva: () => null },
    '@/lib/http/admin-fetch': { adminFetch },
  });
  let clienteId = C1;
  const render = () => tela.render('default', { onAbrir() {}, filtroInicial: 'todas', clienteId, onLimparCliente() {} });
  const ciclo = async () => { render(); tela.efeitos(); for (let i = 0; i < 4; i++) await tique(); return render(); };
  const abas = (r: unknown) => texto(achar(r, 'div', /Próximas/));
  assert.match(abas(await ciclo()), /7/, 'contagens da cliente 1');
  resposta = 'pendente'; clienteId = C2;
  assert.doesNotMatch(abas(await ciclo()), /7/, 'carregando a cliente 2: sem as contagens da 1');
  clienteId = C1; resposta = 'ok'; await ciclo();
  resposta = 'falha'; clienteId = C2;
  const r = await ciclo();
  assert.match(texto(r), /Falha simulada|Não foi possível/);
  assert.doesNotMatch(abas(r), /7/, 'erro na cliente 2: sem as contagens da 1');
});

test('Etapa 5: Para gerar de base NEGOCIADA mostra "Revisar proposta" ao lado de "Gerar contrato"; os demais, não', async () => {
  const proposta = '/admin/fechamentos/negociados/aaaaaaaa-0000-4000-8000-0000000000aa';
  const aba = contratoUrl.listaDaUrl(new URLSearchParams('filtro=para-gerar')).aba;
  const m = montar(async () => ok({ itens: [], proximoCursor: null, contagens, importados: [],
    paraGerar: [fechamento(1, { revisarProposta: { titulo: 'Revisar proposta', href: proposta } }), fechamento(2)] }), aba);
  const r = await m.ciclo();
  const links = elementos(r).filter(e => e.type === Link && e.props.href !== '/clientes?acao=fechamento').map(e => [texto(e), e.props.href]);
  assert.deepEqual(links, [
    ['Gerar contrato', '/admin/fechamentos/1/revisao'], ['Revisar proposta', proposta],
    ['Gerar contrato', '/admin/fechamentos/2/revisao'],
  ]);
});

test('F4b (r1, Fable P2): a linha mostra o prazo da reserva com o selo de véspera; vencida em alerta; sem reserva, nada', async () => {
  const m = montar(async () => ok({ itens: [
    item(1, { reserva: { texto: 'Horário reservado até 11/12 12:00', selo: 'Vence amanhã', vencida: false } }),
    item(2, { reserva: { texto: 'Reserva vencida em 08/12 10:00', selo: null, vencida: true } }),
    item(3),
  ], proximoCursor: null, contagens, importados: [] }), undefined, true);
  const r = await m.ciclo();
  const linhas = elementos(r).filter(e => typeof e.type === 'function' && (e.type as { name: string }).name === 'LinhaReserva')
    .map(e => (e.type as (p: unknown) => { props: Record<string, unknown> })(e.props));
  assert.equal(linhas.length, 2, 'só os contratos com reserva');
  assert.deepEqual(linhas.map(l => texto(l)), ['Horário reservado até 11/12 12:00 Vence amanhã', 'Reserva vencida em 08/12 10:00']);
  assert.deepEqual(linhas.map(l => l.props['data-vencida']), [undefined, true]);
  assert.deepEqual(linhas.map(l => l.props.className), ['discreto', 'alertaTexto']);
});
