import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as agenda from '../../../lib/agenda/disponibilidade.ts';
import * as periodos from '../../fechamento/periodos.ts';
import * as preReserva from '../../../lib/pre-reserva/apresentacao-admin.ts';
import * as formulario from './formulario.ts';
import * as mensagens from './mensagens.ts';
import * as posConclusao from './pos-conclusao.ts';
import { entradaPropostaSchema, prepararSchema, type EntradaProposta } from '../../../lib/fechamentos/propostas/esquemas.ts';
import { ESCOPO, FIXO, LIVRE, servico as servicoDaAgenda } from '../../../lib/disponibilidade/services/duracao-pacote-livre.test-apoio.ts';
import { achar, carregarComponente, cssFalso, elementos, moduloReal, talvez, texto, tique, type Elemento } from '../teste-componente.ts';

/**
 * Fechamento negociado, etapa 3 (telas do painel): botão e lista da Agenda, editor (papéis, link uma vez, erros) e a
 * chave desligada. Mesma técnica de pre-reserva-telas.test.ts: componente real, hooks isolados, sem DOM.
 */

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const ok = (data: unknown, status = 200) => Response.json({ ok: true, data }, { status });
const falha = (status: number, codigo: string, erro: string) => Response.json({ ok: false, codigo, erro, detalhes: null }, { status });

/** Etapa 3 r4: estado da proposta (situação, versão vigente, marca do rascunho; r5: geração do link), como o servidor devolve. */
type EstadoT = { situacao: string; versaoVigenteId: string | null; marcaRascunho: string | null; geracaoLink: string | null };
const marca = (n: number) => n.toString(16).padStart(64, '0');
const MARCA_CRIADA = marca(1);
/** r5: geração do link de uma proposta publicada nos detalhes fixos (a mesma em toda leitura). */
const GERACAO_FIXA = marca(0x900);
const estadoDe = (situacao: string, extra: Partial<EstadoT> = {}): EstadoT => ({
  situacao, versaoVigenteId: situacao === 'RASCUNHO' ? null : V1, marcaRascunho: situacao === 'RASCUNHO' ? MARCA_CRIADA : null,
  geracaoLink: situacao === 'RASCUNHO' ? null : GERACAO_FIXA, ...extra,
});
const criadaOk = (status = 200, extra: Record<string, unknown> = {}) => ok({ propostaId: ID, estado: estadoDe('RASCUNHO'), marcaCriacao: MARCA_CRIADA, ...extra }, status);

const propostasDaData = (adminFetch: Fetch) => moduloReal('components/admin/fechamentos-negociados/PropostasDaData.tsx', {
  '@/lib/http/admin-fetch': { adminFetch },
});

// ------------------------------------------------------------------------------------------------------------------
// Agenda

function carregarAgenda(daData: (u: URL) => Promise<Response>, pedidas: string[] = [], extra: Record<string, unknown> = {}) {
  const adminFetch: Fetch = async (url) => {
    const u = new URL(url, 'http://localhost');
    pedidas.push(`${u.pathname}${u.search}`);
    if (u.pathname === '/api/admin/propostas-fechamento/da-data') return daData(u);
    const inicio = u.searchParams.get('inicio') ?? '2026-12-01';
    const horarios = [{ ajusteMinutos: 0, inicio: '16:00', fim: '20:00', status: 'DISPONIVEL' }];
    return Response.json({ ...extra, dias: [inicio, inicio.replace(/-01$/, '-02')].map((data) => ({
      data, periodos: [{ configuracaoId: 'turno', codigo: 'TURNO_1', horarios }],
    })) });
  };
  return carregarComponente('components/admin/AdminDisponibilidade.tsx', {
    '@/lib/pre-reserva/apresentacao-admin': preReserva,
    './SaloesDoDia': { SaloesDoDia: () => null },
    './fechamentos-negociados/PropostasDaData': propostasDaData(adminFetch),
    './CausasDaIndisponibilidade': { CausasDetalhadas: () => null, resumoDasCausas: () => '', useCausasDoDia: () => () => null },
    './DescontoDaData': { default: () => null },
    './DescontosDoDia': { DescontosDoDia: () => null, linhasDoDia: () => [] },
    '@/components/disponibilidade/desconto-tela': { descontoDoDia: () => null, seloDoCliente: () => null, pixAvistaDoJson: () => null },
    './AdminDisponibilidade.module.css': cssFalso,
    '@/components/fechamento/data': { PACOTES: [] },
    '@/components/fechamento/periodos': periodos,
    '@/lib/agenda/disponibilidade': agenda,
    '@/lib/comercial/descontos-dia': {},
    '@/lib/comercial/promocoes-pacote': { campoPromocoes: () => ({}) },
    '@/lib/http/admin-fetch': { adminFetch },
  });
}

type Tela = ReturnType<typeof carregarComponente>;

async function abrirAgenda(tela: Tela, props: object) {
  tela.render('default', props);
  tela.efeitos();
  await tique();
  tela.render('default', props);
  tela.efeitos();
  await tique();
}

async function abrirDia(tela: Tela, props: object, sufixo: string) {
  const dia = elementos(tela.render('default', props)).find((e) => e.type === 'button' && String((e as { key?: string }).key).endsWith(sufixo));
  assert.ok(dia, `dia ${sufixo}`);
  (dia.props.onClick as () => void)();
  tela.render('default', props);
  tela.efeitos();
}

function filhosDoAside(arvore: unknown) {
  const aside = elementos(arvore).find((e) => e.type === 'aside');
  assert.ok(aside);
  const filhos = ([] as unknown[]).concat(aside.props.children as unknown[]);
  return filhos;
}

function posicaoDoBotao(arvore: unknown) {
  return filhosDoAside(arvore).findIndex((f) => f && typeof f === 'object' && texto(f) === 'Criar fechamento negociado');
}

const linhaDaData = (id: string, nomeReferencia: string, situacao: string, inicio: string) =>
  ({ id, nomeReferencia, situacao, inicio, fim: '20:00', salao: null, data: '2026-12-01' });

test('Agenda: "Criar fechamento negociado" fica na MESMA posição antes e depois de escolher a data', async () => {
  const tela = carregarAgenda(async () => ok([]));
  const props = { fechamentoNegociado: true };
  await abrirAgenda(tela, props);
  const antes = tela.render('default', props);
  const posAntes = posicaoDoBotao(antes);
  assert.equal(posAntes, 1, 'logo abaixo do card "Selecione uma data"');
  assert.match(texto(filhosDoAside(antes)[0]), /Selecione uma data/);
  const linkAntes = achar(antes, 'a', 'Criar fechamento negociado');
  assert.equal(linkAntes.props.href, '/admin/fechamentos/negociados/novo', 'sem data: só a unidade (aqui, a única)');

  await abrirDia(tela, props, '-01');
  await tique();
  const depois = tela.render('default', props);
  assert.equal(posicaoDoBotao(depois), posAntes, 'mesma posição');
  assert.match(texto(filhosDoAside(depois)[0]), /Data selecionada/);
  assert.match(texto(filhosDoAside(depois)[2]), /^Disponibilidade física/, 'acima de "Disponibilidade física"');
  const href = String(achar(depois, 'a', 'Criar fechamento negociado').props.href);
  const q = new URL(href, 'http://localhost').searchParams;
  assert.match(q.get('data') ?? '', /-01$/);
  assert.equal(q.get('pacote'), 'pocket');
  assert.equal(q.get('horario'), 'turno');
});

test('Agenda: "Propostas desta data" lista rascunho e emitida com "Revisar proposta", sem depender do pacote', async () => {
  const pedidas: string[] = [];
  const tela = carregarAgenda(async () => ok([
    linhaDaData('aaaaaaaa-0000-4000-8000-000000000001', 'Festa da Bia', 'RASCUNHO', '16:00'),
    linhaDaData('aaaaaaaa-0000-4000-8000-000000000002', 'Festa do Léo', 'EMITIDA', '16:30'),
  ]), pedidas);
  const props = { fechamentoNegociado: true };
  await abrirAgenda(tela, props);
  await abrirDia(tela, props, '-01');
  await tique();
  const arvore = tela.render('default', props);
  const bloco = elementos(arvore).find((e) => 'data-propostas-da-data' in e.props);
  assert.ok(bloco);
  assert.match(texto(bloco), /Propostas desta data/);
  assert.match(texto(bloco), /Festa da Bia · 16:00–20:00Rascunho · Revisar proposta/);
  assert.match(texto(bloco), /Festa do Léo · 16:30–20:00Emitida · Revisar proposta/);
  const links = elementos(bloco).filter((e) => e.type === 'a').map((e) => e.props.href);
  assert.deepEqual(links, ['/admin/fechamentos/negociados/aaaaaaaa-0000-4000-8000-000000000001', '/admin/fechamentos/negociados/aaaaaaaa-0000-4000-8000-000000000002']);
  const daData = pedidas.filter((p) => p.startsWith('/api/admin/propostas-fechamento/da-data'));
  assert.equal(daData.length, 1);
  assert.doesNotMatch(daData[0], /pacote/, 'independente do pacote em foco');
  assert.doesNotMatch(texto(arvore), /aaaaaaaa-/, 'id não aparece como texto');
});

test('Agenda: troca rápida de data não deixa a lista da data anterior', async () => {
  const pendentes = new Map<string, (r: Response) => void>();
  const tela = carregarAgenda((u) => new Promise((resolver) => { pendentes.set(u.searchParams.get('data')!.slice(-2), resolver); }));
  const props = { fechamentoNegociado: true };
  await abrirAgenda(tela, props);
  await abrirDia(tela, props, '-01');
  await abrirDia(tela, props, '-02');
  assert.deepEqual([...pendentes.keys()], ['01', '02']);
  pendentes.get('02')!(ok([linhaDaData('aaaaaaaa-0000-4000-8000-000000000002', 'Proposta Dia Dois', 'EMITIDA', '16:00')]));
  await tique();
  assert.match(texto(tela.render('default', props)), /Proposta Dia Dois/);
  pendentes.get('01')!(ok([linhaDaData('aaaaaaaa-0000-4000-8000-000000000001', 'Proposta Dia Um', 'RASCUNHO', '16:00')]));
  await tique();
  const depois = texto(tela.render('default', props));
  assert.match(depois, /Proposta Dia Dois/);
  assert.doesNotMatch(depois, /Proposta Dia Um/);
});

test('Agenda com a chave desligada: sem botão, sem lista e sem leitura da rota', async () => {
  const pedidas: string[] = [];
  const tela = carregarAgenda(async () => ok([linhaDaData('aaaaaaaa-0000-4000-8000-000000000001', 'Festa da Bia', 'RASCUNHO', '16:00')]), pedidas);
  for (const props of [{}, { fechamentoNegociado: false }]) {
    await abrirAgenda(tela, props);
    assert.equal(talvez(tela.render('default', props), 'a', 'Criar fechamento negociado'), undefined);
    await abrirDia(tela, props, '-01');
    await tique();
    const arvore = tela.render('default', props);
    assert.equal(talvez(arvore, 'a', 'Criar fechamento negociado'), undefined);
    assert.doesNotMatch(texto(arvore), /Propostas desta data|Festa da Bia/);
  }
  assert.equal(pedidas.some((p) => p.includes('propostas-fechamento')), false);
});

// ------------------------------------------------------------------------------------------------------------------
// Editor

const ID = 'bbbbbbbb-0000-4000-8000-000000000001';
const ENDERECO = 'https://painel.exemplo.test/b/buffet-teste';

function conteudo(extra: Record<string, unknown> = {}) {
  return {
    formato: 1, nomeReferencia: 'Festa da Bia', unidade: null, data: '2026-12-20', inicio: '14:00', fim: '18:00',
    configuracaoId: 'cfg', periodoNome: 'Tarde', ajusteMinutos: 0, salao: null,
    pacote: { id: 'p', codigo: 'POCKET', nome: 'Pocket', convidadosMaximos: null },
    convidados: { reais: 20, minimoFaturavel: 20, faturados: 20 }, cobranca: { modo: 'POR_CONVIDADO', centavos: 15000 },
    composicao: { faturados: 20, pacoteCentavos: 300000, adicionaisCentavos: 0, totalCentavos: 300000, descontoPercentual: 5, descontoCentavos: 15000, valorContratoCentavos: 285000 },
    adicionais: [], pacoteComposicao: { inclusos: [], buffet: [], itensEspecificos: [] },
    pagamento: { forma: 'PIX_AVISTA', descontoPercentual: 5, condicaoPix: null },
    referenciaEstrutural: { tabelaNome: 'Tabela 2026', tipoCalculo: 'POR_CONVIDADO', convidadosMin: 30, convidadosMax: 60, categoriaLinha: 'SABADO', valorLinhaCentavos: 12000, categoriaHorario: 'SABADO' },
    validaAte: '2026-12-15T12:00:00.000Z',
    ...extra,
  };
}

function detalhe(situacao: string, extra: Record<string, unknown> = {}) {
  const publicada = situacao !== 'RASCUNHO';
  return {
    id: ID, situacao, nomeReferencia: 'Festa da Bia', criadoEm: '', canceladoEm: null, linkEmitidoEm: publicada ? '2026-12-05' : null,
    fechamentoId: null, enderecoBuffet: ENDERECO,
    vigente: publicada ? { id: 'cccccccc-0000-4000-8000-000000000001', numero: 1, validaAte: '2026-12-15T12:00:00.000Z', motivoInterno: 'Cliente antiga', conteudo: conteudo() } : null,
    rascunho: publicada ? null : { id: 'r', numero: 1, versaoBaseId: null, validaAte: '2026-12-15T12:00:00.000Z', motivoInterno: 'Cliente antiga', conteudo: conteudo() },
    estado: estadoDe(situacao === 'EXPIRADA' ? 'EMITIDA' : situacao),
    versoes: publicada ? [{ id: 'v', numero: 1, publicada: true, publicadoEm: '2026-12-05T10:00:00Z', publicadoPor: 'Gestora Ana', validaAte: '2026-12-15T12:00:00.000Z', valorContratoCentavos: 285000 }] : [],
    ...extra,
  };
}

const agendaDoEditor = () => Response.json({
  unidades: [], pacotes: [{ id: 'POCKET', nome: 'Pocket' }, { id: 'COMPLETA', nome: 'Completa' }],
  dias: [{ data: '2026-12-20', periodos: [{ configuracaoId: 'cfg', nome: 'Tarde', codigo: 'TURNO_1', horarios: [{ inicio: '14:00', fim: '18:00', ajusteMinutos: 0, status: 'DISPONIVEL' }] }] }],
});

function carregarEditor(rotas: (u: URL, init?: RequestInit) => Promise<Response> | undefined, opcoes: { gestao: boolean; confirmar?: boolean; motivo?: string | null }) {
  const pedidas: Array<{ url: string; metodo: string; corpo: unknown }> = [];
  const adminFetch: Fetch = async (url, init) => {
    const u = new URL(url, 'http://localhost');
    pedidas.push({ url: `${u.pathname}${u.search}`, metodo: init?.method ?? 'GET', corpo: init?.body ? JSON.parse(String(init.body)) : null });
    const propria = await rotas(u, init);
    if (propria) return propria;
    if (u.pathname === '/api/admin/disponibilidade') return agendaDoEditor();
    if (u.pathname === '/api/admin/agenda/saloes-do-dia') return ok({ saloes: [] });
    if (u.pathname === '/api/admin/propostas-fechamento/adicionais') return ok({ adicionais: [] });
    // r3 (Astra r2 P1): prévia livre com a assinatura das condições (a publicação/aplicação exige a prévia do formulário atual).
    if (u.pathname === '/api/admin/propostas-fechamento/previa' || u.pathname.endsWith('/previa-revisao-concluida')) return previaLivre();
    return Response.json({ ok: false }, { status: 500 });
  };
  const tela = carregarComponente('components/admin/fechamentos-negociados/EditorNegociado.tsx', {
    'next/link': { default: (p: { children?: unknown }) => p.children ?? null },
    '@/components/JanelaConfirmacao': { dialogo: { confirmar: async () => opcoes.confirmar ?? true, perguntar: async () => opcoes.motivo ?? null } },
    '@/lib/http/admin-fetch': { adminFetch },
    '@/components/fechamento/data': { PACOTES_FECHAMENTO_V1: [] },
    '../PermissoesAdmin': { usePermissoesAdmin: () => ({ gestaoEmpresa: opcoes.gestao, plataforma: false }) },
    '../CausasDaIndisponibilidade': { resumoDasCausas: () => '', useCausasDoDia: () => () => null },
    './PropostasDaData': propostasDaData(adminFetch),
    './mensagens': mensagens,
    './formulario': formulario,
    './pos-conclusao': posConclusao,
    '../revisao-fechamento.module.css': cssFalso,
    './opcoes.module.css': cssFalso,
  });
  return { tela, pedidas };
}

/** r3 (Astra r2 P1): assinatura que as prévias dos servidores de teste devolvem. */
const ASSINATURA = marca(0xa55);
const previaLivre = (extra: Record<string, unknown> = {}, assinatura = ASSINATURA) =>
  ok({ horario: { situacao: 'LIVRE', mensagem: null }, conteudo: conteudo(extra), assinaturaCondicoes: assinatura });

/** r3: depois da releitura que aplica o formulário, publicar/aplicar volta a pedir a prévia; com ela, libera. */
async function liberadaComPrevia(tela: Tela, props: object, rotulo: string) {
  let arvore = await assentar(tela, props);
  assert.equal(achar(arvore, 'button', rotulo).props.disabled, true, `${rotulo}: sem prévia do formulário atual, desabilitado`);
  arvore = await conferir(tela, props);
  assert.equal(achar(arvore, 'button', rotulo).props.disabled, false, `${rotulo}: com a prévia, habilitado`);
  return arvore;
}

/** r3: "Ver prévia" no formulário atual e a árvore nova (publicar/aplicar habilitado pela assinatura). */
async function conferir(tela: Tela, props: object) {
  await clicar(await assentar(tela, props, 1), 'Ver prévia');
  return assentar(tela, props);
}

async function assentar(tela: Tela, props: object, voltas = 4) {
  for (let i = 0; i < voltas; i++) {
    tela.render('default', props);
    tela.efeitos();
    await tique();
  }
  return tela.render('default', props);
}

const clicar = (arvore: unknown, rotulo: string) => (achar(arvore, 'button', rotulo).props.onClick as (e: unknown) => unknown)({ currentTarget: null });

/** Controle (input, select ou textarea) dentro do rótulo que começa com `rotulo`, com o valor e o onChange. */
function campo(arvore: unknown, rotulo: string) {
  const label = elementos(arvore).find((e) => e.type === 'label' && texto(e).startsWith(rotulo));
  assert.ok(label, `rótulo ${rotulo}`);
  const controle = elementos(label.props.children).find((e) => ['input', 'select', 'textarea'].includes(String(e.type)));
  assert.ok(controle, `controle de ${rotulo}`);
  return {
    elemento: controle,
    valor: controle.props.value,
    onChange: (e: { target: { value: string } }) => (controle.props.onChange as (e: unknown) => void)(e),
  };
}

/** Fieldsets do editor: travados (disabled) ou não. */
const travados = (arvore: unknown) => elementos(arvore).filter((e) => e.type === 'fieldset' && e.props.className === 'card').map((e) => e.props.disabled === true);

/** Opções de um select: [valor, texto]. */
const opcoes = (select: Elemento) => elementos(select.props.children).filter((e) => e.type === 'option').map((e) => [e.props.value, texto(e)]);

test('Editor: Equipe salva rascunho, mas não vê "Publicar proposta"; vê "A publicação é feita pela Gestão"', async () => {
  const { tela, pedidas } = carregarEditor((u, init) => {
    if (u.pathname !== `/api/admin/propostas-fechamento/${ID}`) return undefined;
    return Promise.resolve(init?.method === 'PUT' ? ok({ propostaId: ID, versaoId: 'r', numero: 1, conteudoHash: 'h', estado: estadoDe('RASCUNHO', { marcaRascunho: marca(2) }) }) : ok(detalhe('RASCUNHO')));
  }, { gestao: false });
  const props = { propostaId: ID, inicial: null };
  let arvore = await assentar(tela, props);
  assert.ok(achar(arvore, 'button', 'Salvar rascunho'));
  assert.equal(talvez(arvore, 'button', 'Publicar proposta'), undefined);
  assert.equal(talvez(arvore, 'button', 'Publicar revisão'), undefined);
  assert.equal(talvez(arvore, 'button', 'Gerar novo link'), undefined);
  assert.match(texto(arvore), /A publicação é feita pela Gestão/);
  // Equipe cancela o próprio rascunho (o serviço permite); proposta publicada, não.
  assert.ok(achar(arvore, 'button', 'Cancelar proposta'));
  // r2 (Astra P3): aciona "Salvar rascunho" e confere método, corpo e confirmação.
  campo(arvore, 'Nome de referência da cliente').onChange({ target: { value: 'Festa da Bia (equipe)' } });
  arvore = await assentar(tela, props);
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, props);
  const salvas = pedidas.filter((p) => p.metodo !== 'GET' && p.url.startsWith('/api/admin/propostas-fechamento'));
  assert.equal(salvas.length, 1);
  assert.equal(salvas[0].metodo, 'PUT');
  assert.equal(salvas[0].url, `/api/admin/propostas-fechamento/${ID}`);
  const corpo = salvas[0].corpo as Record<string, unknown>;
  assert.equal(corpo.nomeReferencia, 'Festa da Bia (equipe)');
  assert.equal(corpo.pacote, 'POCKET');
  assert.equal(corpo.validaAte, '2026-12-15T12:00:00.000Z');
  assert.equal('chavePublicacao' in corpo, false);
  assert.match(texto(arvore), /Rascunho salvo\./);
  const { tela: emitida, pedidas: pedidasEmitida } = carregarEditor((u) => (u.pathname === `/api/admin/propostas-fechamento/${ID}` ? Promise.resolve(ok(detalhe('EMITIDA'))) : undefined), { gestao: false });
  const arvoreEmitida = await assentar(emitida, props);
  assert.equal(talvez(arvoreEmitida, 'button', 'Cancelar proposta'), undefined);
  assert.equal(talvez(arvoreEmitida, 'button', 'Publicar revisão'), undefined);
  assert.equal(talvez(arvoreEmitida, 'button', 'Gerar novo link'), undefined, 'emitida: Equipe não gera novo link');
  assert.equal(pedidasEmitida.some((p) => p.url.endsWith('/novo-link')), false);
});

test('Editor: Gestão publica; o link aparece UMA vez e some ao reabrir a proposta', async () => {
  let situacao = 'RASCUNHO';
  const rotas = (u: URL) => {
    if (u.pathname === `/api/admin/propostas-fechamento/${ID}`) return Promise.resolve(ok(detalhe(situacao)));
    if (u.pathname === `/api/admin/propostas-fechamento/${ID}/publicar`) {
      situacao = 'EMITIDA';
      return Promise.resolve(ok({ propostaId: ID, versaoId: 'x', numero: 1, conteudoHash: 'h', situacao: 'EMITIDA', token: 'SEGREDO-UNICO-123', repetida: false, estado: estadoDe('EMITIDA') }));
    }
    return undefined;
  };
  const { tela, pedidas } = carregarEditor(rotas, { gestao: true });
  const props = { propostaId: ID, inicial: null };
  let arvore = await assentar(tela, props);
  assert.equal(talvez(arvore, 'button', 'Publicar revisão'), undefined);
  arvore = await conferir(tela, props);
  await clicar(arvore, 'Publicar proposta');
  arvore = await assentar(tela, props);
  const publicacao = pedidas.find((p) => p.url.endsWith('/publicar'));
  assert.ok(publicacao);
  const corpo = publicacao.corpo as Record<string, unknown>;
  assert.deepEqual(corpo.estadoEsperado, estadoDe('RASCUNHO'), 'r4: leva o estado que a tela leu');
  assert.equal('versaoBaseEsperada' in corpo, false);
  assert.match(String(corpo.chavePublicacao), /^[A-Za-z0-9_.:-]{16,200}$/);
  assert.equal(corpo.pacote, 'POCKET');
  assert.deepEqual(corpo.cobranca, { modo: 'POR_CONVIDADO', valorPorConvidadoCentavos: 15000 });
  const quadro = elementos(arvore).find((e) => 'data-link-unico' in e.props);
  assert.ok(quadro, 'quadro do link');
  const campo = elementos(quadro).find((e) => e.type === 'input');
  assert.equal(campo?.props.value, `${ENDERECO}/proposta#SEGREDO-UNICO-123`);
  assert.ok(achar(quadro, 'button', 'Copiar link'));
  assert.match(texto(quadro), /não será mostrado de novo/);
  // Depois de publicar: "Publicar revisão" e "Gerar novo link".
  assert.ok(achar(arvore, 'button', 'Publicar revisão'));
  assert.ok(achar(arvore, 'button', 'Gerar novo link'));

  // Reabrir a proposta (tela nova): sem link, com "Gerar novo link".
  const { tela: reaberta } = carregarEditor(rotas, { gestao: true });
  const depois = await assentar(reaberta, props);
  assert.equal(elementos(depois).find((e) => 'data-link-unico' in e.props), undefined);
  assert.doesNotMatch(texto(depois), /SEGREDO-UNICO-123/);
  assert.equal(elementos(depois).some((e) => Object.values(e.props).some((v) => typeof v === 'string' && v.includes('SEGREDO-UNICO-123'))), false);
  assert.ok(achar(depois, 'button', 'Gerar novo link'));
  assert.match(texto(depois), /Histórico de versões/);
  assert.match(texto(depois), /Gestora Ana/);
});

test('Editor: "Gerar novo link" pede confirmação ("o link anterior deixa de funcionar") e mostra o link novo uma vez', async () => {
  const rotas = (u: URL) => {
    if (u.pathname === `/api/admin/propostas-fechamento/${ID}`) return Promise.resolve(ok(detalhe('EMITIDA')));
    if (u.pathname === `/api/admin/propostas-fechamento/${ID}/novo-link`) return Promise.resolve(ok({ propostaId: ID, token: 'NOVO-SEGREDO', estado: estadoDe('EMITIDA') }));
    return undefined;
  };
  const recusado = carregarEditor(rotas, { gestao: true, confirmar: false });
  const props = { propostaId: ID, inicial: null };
  await clicar(await assentar(recusado.tela, props), 'Gerar novo link');
  assert.equal(recusado.pedidas.some((p) => p.url.endsWith('/novo-link')), false, 'sem confirmação, nada muda');
  const fonte = readFileSync('components/admin/fechamentos-negociados/EditorNegociado.tsx', 'utf8');
  assert.match(fonte, /O link anterior deixa de funcionar/);

  const aceito = carregarEditor(rotas, { gestao: true, confirmar: true });
  await clicar(await assentar(aceito.tela, props), 'Gerar novo link');
  const arvore = await assentar(aceito.tela, props);
  const quadro = elementos(arvore).find((e) => 'data-link-unico' in e.props);
  assert.ok(quadro);
  assert.equal(elementos(quadro).find((e) => e.type === 'input')?.props.value, `${ENDERECO}/proposta#NOVO-SEGREDO`);
});

test('Editor: erro do serviço vira frase simples, sem código técnico, e o que foi digitado fica', async () => {
  let previas = 0;
  const rotas = (u: URL) => {
    if (u.pathname === `/api/admin/propostas-fechamento/${ID}`) return Promise.resolve(ok(detalhe('EMITIDA')));
    if (u.pathname === `/api/admin/propostas-fechamento/${ID}/revisar`) return Promise.resolve(falha(409, 'HORARIO_NAO_DISPONIVEL', 'texto técnico do serviço'));
    if (u.pathname === '/api/admin/propostas-fechamento/previa') {
      return Promise.resolve(++previas === 1 ? previaLivre() : ok({ horario: { situacao: 'OCUPADO', mensagem: 'Horário já reservado.' }, conteudo: null, assinaturaCondicoes: null }));
    }
    return undefined;
  };
  const { tela } = carregarEditor(rotas, { gestao: true });
  const props = { propostaId: ID, inicial: null };
  let arvore = await assentar(tela, props);
  const nome = elementos(arvore).find((e) => e.type === 'input' && e.props.value === 'Festa da Bia') as Elemento;
  (nome.props.onChange as (e: unknown) => void)({ target: { value: 'Festa da Bia (editada)' } });
  arvore = await assentar(tela, props);
  arvore = await conferir(tela, props);
  await clicar(arvore, 'Publicar revisão');
  arvore = await assentar(tela, props);
  const alerta = elementos(arvore).find((e) => e.props.role === 'alert');
  assert.ok(alerta);
  assert.match(texto(alerta), /horário está ocupado/);
  assert.doesNotMatch(texto(arvore), /HORARIO_NAO_DISPONIVEL|texto técnico|409/);
  assert.ok(elementos(arvore).some((e) => e.type === 'input' && e.props.value === 'Festa da Bia (editada)'), 'o que foi digitado continua');

  await clicar(arvore, 'Ver prévia');
  arvore = await assentar(tela, props);
  assert.match(texto(arvore), /Horário ocupado: Horário já reservado\./);
  assert.ok(elementos(arvore).some((e) => e.type === 'input' && e.props.value === 'Festa da Bia (editada)'), 'horário ocupado não apaga o formulário');
});

test('mensagens: códigos do serviço em português simples; desconhecido vira frase genérica', () => {
  const { mensagemDoErro, MENSAGEM_GENERICA } = mensagens;
  const casos: Array<[number, string, RegExp]> = [
    [409, 'PROPOSTA_ALTERADA', /mudou desde que você a abriu\. Para não gravar por cima, abra a versão atual\./],
    [409, 'PROPOSTA_REVISADA', /mudou desde que você a abriu/],
    [400, 'VALIDADE_NO_PASSADO', /validade da proposta precisa estar no futuro/],
    [400, 'VALIDADE_APOS_EVENTO', /antes do início da festa/],
    [409, 'HORARIO_NAO_DISPONIVEL', /horário está ocupado/],
    [409, 'BUFFET_SEM_OPCOES_SUFICIENTES', /buffet deste pacote/],
    [409, 'CATEGORIA_HORARIO_NAO_CONFIGURADA', /categoria de preço/],
    [409, 'UNIDADE_INVALIDA', /unidade ativa/],
  ];
  for (const [status, codigo, esperado] of casos) {
    const m = mensagemDoErro(status, { codigo, erro: `texto técnico ${codigo}` });
    assert.match(m, esperado);
    assert.doesNotMatch(m, new RegExp(codigo));
  }
  assert.equal(mensagemDoErro(409, { codigo: 'PACOTE_SEM_LINHA_NA_TABELA', erro: 'O pacote Pocket não tem nenhuma linha na tabela.' }), 'O pacote Pocket não tem nenhuma linha na tabela.');
  assert.equal(mensagemDoErro(500, { codigo: 'ERRO_INTERNO', erro: 'stack' }), MENSAGEM_GENERICA);
  assert.equal(mensagemDoErro(0, null), MENSAGEM_GENERICA);
  assert.match(mensagemDoErro(403, { codigo: 'PAPEL_NAO_AUTORIZADO', erro: 'x' }), /Gestão/);
});

test('formulário: entrada das rotas, link da proposta e comparação com a tabela', () => {
  const f = { ...formulario.formularioVazio({ data: '2026-12-20', pacote: 'pocket' }), nomeReferencia: ' Bia ', horario: formulario.horarioDe('cfg', '14:00', '18:00', 0),
    convidados: '20', valor: '1.234,56', motivoInterno: 'Cliente antiga', formaPagamento: 'PIX_PARCELADO' as const, pixParcelas: '3' };
  const r = formulario.entradaDoFormulario(f);
  assert.ok('entrada' in r);
  assert.equal(r.entrada.nomeReferencia, 'Bia');
  assert.equal(r.entrada.minimoFaturavel, 20, 'mínimo vazio = convidados');
  assert.deepEqual(r.entrada.cobranca, { modo: 'POR_CONVIDADO', valorPorConvidadoCentavos: 123456 });
  assert.deepEqual(r.entrada.condicaoPix, { entradaCentavos: null, parcelaCentavos: null, quantidadeParcelas: 3 });
  assert.equal(r.entrada.unidadeId, null);
  const fechado = formulario.entradaDoFormulario({ ...f, cobranca: 'VALOR_FECHADO', formaPagamento: 'PIX_AVISTA' });
  assert.ok('entrada' in fechado);
  assert.deepEqual(fechado.entrada.cobranca, { modo: 'VALOR_FECHADO', valorCentavos: 123456 });
  assert.equal('condicaoPix' in fechado.entrada, false);
  const vazio = formulario.entradaDoFormulario(formulario.formularioVazio());
  assert.ok('faltando' in vazio && vazio.faltando.includes('nome de referência'));
  assert.equal(formulario.linkDaProposta(ENDERECO, 'abc'), `${ENDERECO}/proposta#abc`);
  assert.equal(formulario.linkDaProposta(null, 'abc'), null);
  assert.equal(formulario.idDoPacoteNaLista('POCKET', [{ id: 'pocket' }]), 'pocket');
  assert.equal(formulario.idDoPacoteNaLista('POCKET', [{ id: 'POCKET' }]), 'POCKET');
  const ref = { tabelaNome: 'T', tipoCalculo: 'POR_CONVIDADO', convidadosMin: 30, convidadosMax: 60, categoriaLinha: 'SAB', valorLinhaCentavos: 12000, categoriaHorario: 'SAB' };
  const frases = formulario.comparacaoComTabela(ref, 20, { modo: 'POR_CONVIDADO', centavos: 15000 }, 'Pocket').join(' ');
  // r2 (Astra P2): descreve só a linha devolvida (tabela, faixa, categoria); sem "não tem preço" nem "mais próxima".
  assert.match(frases, /^Linha de referência da tabela "T" para o Pocket: R\$\s?120,00 por convidado na faixa de 30 a 60 convidados, categoria de horário SAB\./);
  assert.match(frases, /Esta proposta tem 20 convidados, fora da faixa desta linha\./);
  assert.match(frases, /acima desta linha em R\$\s?30,00/);
  assert.doesNotMatch(frases, /não tem preço|mais próxima|sem preço/);
  const dentro = formulario.comparacaoComTabela(ref, 40, { modo: 'POR_CONVIDADO', centavos: 12000 }, 'Pocket');
  assert.equal(dentro.length, 1, 'dentro da faixa, mesma categoria e mesmo valor: só a linha');
  const outraCategoria = formulario.comparacaoComTabela({ ...ref, categoriaHorario: 'DOM' }, 40, { modo: 'POR_CONVIDADO', centavos: 12000 }, 'Pocket').join(' ');
  assert.match(outraCategoria, /O horário desta festa é da categoria DOM; a linha de referência é da categoria SAB\./);
  const aberta = formulario.comparacaoComTabela({ ...ref, tipoCalculo: 'FIXO', convidadosMin: 1, convidadosMax: null }, 40, { modo: 'VALOR_FECHADO', centavos: 250000 }, 'Completa').join(' ');
  assert.match(aberta, /pelo pacote a partir de 1 convidado, categoria de horário SAB\./);
  assert.doesNotMatch(aberta, /faixa de a partir/);
});

test('chave desligada: as três páginas, executadas, chamam notFound antes de montar a tela; ligada, montam', async () => {
  // r2 (Astra P3): a página real é executada (não mais expressão regular sobre o fonte), com next/server, next/navigation
  // e a chave simulados. notFound lança, como no Next; a tela montada é um marcador.
  const NAO_ENCONTRADO = new Error('NEXT_NOT_FOUND');
  const casos = [
    { arquivo: 'app/admin/fechamentos/negociados/page.tsx', tela: '@/components/admin/fechamentos-negociados/ListaNegociados', props: {} },
    { arquivo: 'app/admin/fechamentos/negociados/novo/page.tsx', tela: '@/components/admin/fechamentos-negociados/EditorNegociado', props: { searchParams: Promise.resolve({ data: '2026-12-20' }) } },
    { arquivo: 'app/admin/fechamentos/negociados/[propostaId]/page.tsx', tela: '@/components/admin/fechamentos-negociados/EditorNegociado', props: { params: Promise.resolve({ propostaId: ID }) } },
  ];
  for (const caso of casos) {
    for (const ligada of [false, true]) {
      const ordem: string[] = [];
      const Marcador = () => null;
      const pagina = carregarComponente(caso.arquivo, {
        'next/server': { connection: async () => { ordem.push('connection'); } },
        'next/navigation': { notFound: () => { ordem.push('notFound'); throw NAO_ENCONTRADO; } },
        '@/lib/fechamentos/propostas/http': { fechamentoNegociadoLigado: () => { ordem.push('chave'); return ligada; } },
        '@/lib/fechamentos/propostas/conjunto': { orcamentoOpcoesLigado: () => true },
        [caso.tela]: { default: Marcador },
      });
      const executar = (pagina.modulo.default as (p: object) => Promise<{ type: unknown; props: Record<string, unknown> }>)(caso.props);
      if (!ligada) {
        await assert.rejects(executar, (e) => e === NAO_ENCONTRADO, caso.arquivo);
        assert.deepEqual(ordem, ['connection', 'chave', 'notFound'], `${caso.arquivo}: chave lida na requisição`);
      } else {
        const arvore = await executar;
        assert.equal(arvore.type, Marcador, caso.arquivo);
        assert.deepEqual(ordem, ['connection', 'chave']);
        if (caso.tela.endsWith('EditorNegociado')) assert.equal(arvore.props.opcoesLigadas, true, `${caso.arquivo}: a chave das opções vai para a tela`);
      }
    }
  }
});

test('chave desligada: menu e Agenda pelo booleano lido no servidor', () => {
  assert.match(readFileSync('app/admin/disponibilidade/page.tsx', 'utf8'), /<AdminDisponibilidade fechamentoNegociado=\{fechamentoNegociadoLigado\(\)\} \/>/);
  assert.match(readFileSync('app/api/admin/autenticacao/route.ts', 'utf8'), /fechamentoNegociado: fechamentoNegociadoLigado\(\),/);
  assert.match(readFileSync('components/admin/AdminShell.tsx', 'utf8'), /fechamentoNegociado: b\.data\.recursos\?\.fechamentoNegociado === true/);
});

// ------------------------------------------------------------------------------------------------------------------
// r2 (Astra r1): versão-base, corridas do editor, criação idempotente, horário por pacote, adicionais, unidades,
// listas, formulário e mensagens.

const API = '/api/admin/propostas-fechamento';
const V1 = 'cccccccc-0000-4000-8000-000000000001';
const V2 = 'cccccccc-0000-4000-8000-000000000002';
const F1 = 'ffffffff-0000-4000-8000-000000000001';
const PROPS_ID = { propostaId: ID, inicial: null };

test('Editor: prévia com campo mudado no meio é descartada; mudar o horário tira o aviso de horário ocupado', async () => {
  let responder: (r: Response) => void = () => undefined;
  const rotas = (u: URL) => {
    if (u.pathname === `${API}/${ID}`) return Promise.resolve(ok(detalhe('RASCUNHO')));
    if (u.pathname === `${API}/previa`) return new Promise<Response>((r) => { responder = r; });
    return undefined;
  };
  const { tela } = carregarEditor(rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  const pedido = clicar(arvore, 'Ver prévia');
  arvore = await assentar(tela, PROPS_ID);
  assert.deepEqual(travados(arvore), [false, false, false, false], 'a prévia não trava os campos');
  campo(arvore, 'Convidados reais').onChange({ target: { value: '25' } });
  responder(ok({ horario: { situacao: 'OCUPADO', mensagem: 'Horário já reservado.' }, conteudo: conteudo() }));
  await pedido;
  arvore = await assentar(tela, PROPS_ID);
  assert.doesNotMatch(texto(arvore), /Horário ocupado/, 'resposta de formulário antigo descartada');
  assert.match(texto(arvore), /Use "Ver prévia"/);
  assert.equal(campo(arvore, 'Convidados reais').valor, '25');

  const segundo = clicar(arvore, 'Ver prévia');
  responder(ok({ horario: { situacao: 'OCUPADO', mensagem: 'Horário já reservado.' }, conteudo: conteudo() }));
  await segundo;
  arvore = await assentar(tela, PROPS_ID);
  assert.match(texto(arvore), /Horário ocupado: Horário já reservado\./);
  campo(arvore, 'Horário').onChange({ target: { value: formulario.horarioDe('cfg', '14:00', '18:00', 0) } });
  arvore = await assentar(tela, PROPS_ID);
  assert.doesNotMatch(texto(arvore), /Horário ocupado/, 'seleção mudou: aviso invalidado');
});

test('Editor: publicar trava os campos até a releitura aplicar o resultado', async () => {
  let situacao = 'RASCUNHO';
  let segurarDetalhe = false;
  let liberarPublicacao: () => void = () => undefined;
  let liberarDetalhe: () => void = () => undefined;
  const publicadaComEdicao = () => detalhe('EMITIDA', {
    vigente: { id: V1, numero: 1, validaAte: '2026-12-15T12:00:00.000Z', motivoInterno: 'Cliente antiga', conteudo: conteudo({ nomeReferencia: 'Festa da Bia (editada)' }) },
  });
  const rotas = (u: URL) => {
    if (u.pathname === `${API}/${ID}`) {
      if (!segurarDetalhe) return Promise.resolve(ok(situacao === 'RASCUNHO' ? detalhe('RASCUNHO') : publicadaComEdicao()));
      return new Promise<Response>((r) => { liberarDetalhe = () => r(ok(publicadaComEdicao())); });
    }
    if (u.pathname === `${API}/${ID}/publicar`) {
      return new Promise<Response>((r) => { liberarPublicacao = () => { situacao = 'EMITIDA'; r(ok({ propostaId: ID, versaoId: V1, token: 'T-123', estado: estadoDe('EMITIDA') })); }; });
    }
    return undefined;
  };
  const { tela } = carregarEditor(rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  assert.deepEqual(travados(arvore), [false, false, false, false]);
  campo(arvore, 'Nome de referência').onChange({ target: { value: 'Festa da Bia (editada)' } });
  arvore = await assentar(tela, PROPS_ID);
  arvore = await conferir(tela, PROPS_ID);
  const pedido = clicar(arvore, 'Publicar proposta');
  arvore = await assentar(tela, PROPS_ID);
  assert.deepEqual(travados(arvore), [true, true, true, true], 'enviando: campos travados');
  assert.equal(achar(arvore, 'button', 'Salvar rascunho').props.disabled, true);
  segurarDetalhe = true;
  liberarPublicacao();
  await pedido;
  arvore = await assentar(tela, PROPS_ID);
  assert.deepEqual(travados(arvore), [true, true, true, true], 'releitura pendente: ainda travados');
  liberarDetalhe();
  arvore = await assentar(tela, PROPS_ID);
  assert.deepEqual(travados(arvore), [false, false, false, false]);
  assert.equal(campo(arvore, 'Nome de referência').valor, 'Festa da Bia (editada)');
  assert.ok(achar(arvore, 'button', 'Publicar revisão'));
});

test('Editor novo: criação com chave de intenção; resposta perdida e repetição devolvem a MESMA proposta', async () => {
  let posts = 0;
  const rotas = (u: URL, init?: RequestInit) => {
    if (u.pathname === API && init?.method === 'POST') {
      posts += 1;
      return Promise.resolve(posts === 1 ? Response.json({ ok: false }, { status: 502 }) : criadaOk(200, { repetida: true }));
    }
    if (u.pathname === `${API}/${ID}`) return Promise.resolve(init?.method === 'PUT' ? ok({ propostaId: ID, versaoId: 'r', numero: 1, estado: estadoDe('RASCUNHO', { marcaRascunho: marca(2) }) }) : ok(detalhe('RASCUNHO')));
    return undefined;
  };
  const { tela, pedidas } = carregarEditor(rotas, { gestao: true });
  const props = { propostaId: null, inicial: { unidadeId: '', data: '2026-12-20', pacote: 'POCKET', configuracaoId: 'cfg' } };
  let arvore = await assentar(tela, props);
  campo(arvore, 'Nome de referência').onChange({ target: { value: 'Bia 1' } });
  campo(arvore, 'Convidados reais').onChange({ target: { value: '20' } });
  campo(arvore, 'Valor por convidado').onChange({ target: { value: '150,00' } });
  campo(arvore, 'Motivo interno').onChange({ target: { value: 'Cliente antiga' } });
  arvore = await assentar(tela, props);
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, props);
  assert.match(texto(arvore), /Não foi possível concluir agora/);
  campo(arvore, 'Nome de referência').onChange({ target: { value: 'Bia 2' } });
  arvore = await assentar(tela, props);
  await clicar(arvore, 'Salvar rascunho');
  await assentar(tela, props);
  const criacoes = pedidas.filter((p) => p.url === API && p.metodo === 'POST').map((p) => p.corpo as Record<string, unknown>);
  assert.equal(criacoes.length, 2);
  assert.match(String(criacoes[0].chaveIntencao), /^[A-Za-z0-9_.:-]{16,200}$/);
  assert.equal(criacoes[1].chaveIntencao, criacoes[0].chaveIntencao, 'mesma chave na repetição');
  assert.deepEqual(criacoes[1], criacoes[0], 'mesma entrada na repetição (a da 1ª tentativa)');
  assert.equal(criacoes[0].nomeReferencia, 'Bia 1');
  const puts = pedidas.filter((p) => p.metodo === 'PUT');
  assert.equal(puts.length, 1, 'a entrada atual vai por cima da proposta já criada');
  assert.equal(puts[0].url, `${API}/${ID}`);
  assert.equal((puts[0].corpo as Record<string, unknown>).nomeReferencia, 'Bia 2');
  assert.equal('chaveIntencao' in (puts[0].corpo as Record<string, unknown>), false);
  assert.deepEqual((puts[0].corpo as Record<string, unknown>).estadoEsperado, estadoDe('RASCUNHO'), 'r4: o PUT leva o estado do rascunho criado');
});

/**
 * 30/12/2026: no horário livre, ajusteMinutos = minutos desde 00:00 (15:00 = 900). Caminho inteiro: horários do serviço real
 * da agenda → editor real → esquemas reais da prévia e da criação → revalidação real do horário na gravação.
 */
for (const { modo, inicio, fim, ajuste } of [
  { modo: 'LIVRE', inicio: '15:00', fim: '19:00', ajuste: 900 },
  { modo: 'LIVRE', inicio: '19:30', fim: '23:30', ajuste: 1170 },
  { modo: 'FIXO', inicio: '15:00', fim: '19:00', ajuste: 0 },
] as const) {
  test(`Editor → serviço: horário ${modo} às ${inicio} passa pela prévia, pela criação e pela revalidação`, async (t) => {
    // A entrada exige UUID; as configurações simuladas usam apelidos.
    const cfg = modo === 'LIVRE' ? LIVRE : FIXO;
    const apelido = cfg.id;
    cfg.id = 'aaaaaaaa-0000-4000-8000-000000000001';
    t.after(() => { cfg.id = apelido; });
    const { m, tx } = servicoDaAgenda(modo, 240);
    const data = '2026-12-20';
    const aceitas: string[] = [];
    const revalidar = async (rota: string, e: EntradaProposta) => {
      await m.revalidarHorarioSelecionado({
        data: e.data, configuracaoId: e.configuracaoId, inicio: e.inicio, fim: e.fim, ajusteMinutos: e.ajusteMinutos,
        pacoteCodigo: 'POCKET', incluirCombinados: true, convidados: e.convidados,
      }, tx, ESCOPO);
      aceitas.push(rota);
    };
    const rotas = async (u: URL, init?: RequestInit) => {
      if (u.pathname === '/api/admin/disponibilidade') {
        const dia = await m.consultarDisponibilidadeData(data, tx, undefined, ESCOPO, { duracaoMinutos: 240 });
        return Response.json({ unidades: [], pacotes: [{ id: 'POCKET', nome: 'Pocket' }], dias: [{ data, periodos: dia.periodos }] });
      }
      const corpo = init?.body ? JSON.parse(String(init.body)) as unknown : null;
      if (u.pathname === `${API}/previa`) { await revalidar('previa', entradaPropostaSchema.parse(corpo)); return previaLivre(); }
      if (u.pathname === API && init?.method === 'POST') { await revalidar('criacao', prepararSchema.parse(corpo)); return criadaOk(201); }
      if (u.pathname === `${API}/${ID}`) return ok(detalhe('RASCUNHO'));
      if (u.pathname === '/api/admin/agenda/saloes-do-dia') return ok({ saloes: [] });
      return ok({ adicionais: [] });
    };
    const { tela, pedidas } = carregarEditor(rotas, { gestao: true });
    const props = { propostaId: null, inicial: { unidadeId: '', data, pacote: 'POCKET', configuracaoId: '' } };
    let arvore = await assentar(tela, props);
    const opcao = opcoes(campo(arvore, 'Horário').elemento).find(([, rotulo]) => String(rotulo).startsWith(`${inicio}–${fim}`));
    assert.ok(opcao, 'horário oferecido na lista da tela');
    campo(arvore, 'Horário').onChange({ target: { value: String(opcao[0]) } });
    campo(arvore, 'Nome de referência').onChange({ target: { value: 'Bia' } });
    campo(arvore, 'Convidados reais').onChange({ target: { value: '20' } });
    campo(arvore, 'Valor por convidado').onChange({ target: { value: '150,00' } });
    campo(arvore, 'Motivo interno').onChange({ target: { value: 'Cliente antiga' } });
    arvore = await assentar(tela, props);
    await clicar(arvore, 'Ver prévia');
    arvore = await assentar(tela, props);
    await clicar(arvore, 'Salvar rascunho');
    await assentar(tela, props);
    const enviados = pedidas.filter((p) => p.metodo === 'POST').map((p) => (p.corpo as EntradaProposta).ajusteMinutos);
    assert.deepEqual(enviados, [ajuste, ajuste], 'a tela envia o ajuste do horário escolhido');
    assert.deepEqual(aceitas, ['previa', 'criacao'], 'esquema e agenda aceitam as duas entradas');
  });
}

test('Editor novo: recusa definitiva na criação descarta a intenção; a próxima tentativa usa chave nova', async () => {
  let posts = 0;
  const rotas = (u: URL, init?: RequestInit) => {
    if (u.pathname === API && init?.method === 'POST') {
      posts += 1;
      return Promise.resolve(posts === 1 ? falha(409, 'HORARIO_NAO_DISPONIVEL', 'x') : criadaOk());
    }
    if (u.pathname === `${API}/${ID}`) return Promise.resolve(ok(detalhe('RASCUNHO')));
    return undefined;
  };
  const { tela, pedidas } = carregarEditor(rotas, { gestao: true });
  const props = { propostaId: null, inicial: { unidadeId: '', data: '2026-12-20', pacote: 'POCKET', configuracaoId: 'cfg' } };
  let arvore = await assentar(tela, props);
  campo(arvore, 'Nome de referência').onChange({ target: { value: 'Bia' } });
  campo(arvore, 'Convidados reais').onChange({ target: { value: '20' } });
  campo(arvore, 'Valor por convidado').onChange({ target: { value: '150' } });
  campo(arvore, 'Motivo interno').onChange({ target: { value: 'Cliente antiga' } });
  arvore = await assentar(tela, props);
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, props);
  await clicar(arvore, 'Salvar rascunho');
  const criacoes = pedidas.filter((p) => p.url === API && p.metodo === 'POST').map((p) => p.corpo as Record<string, unknown>);
  assert.equal(criacoes.length, 2);
  assert.notEqual(criacoes[1].chaveIntencao, criacoes[0].chaveIntencao);
});

test('Editor: trocar para pacote com outra duração reconfere o horário; sem o intervalo, pede nova escolha antes do envio', async () => {
  const rotas = (u: URL, init?: RequestInit) => {
    if (u.pathname === `${API}/${ID}`) return Promise.resolve(init?.method === 'PUT' ? ok({ propostaId: ID, versaoId: 'r', numero: 1, estado: estadoDe('RASCUNHO', { marcaRascunho: marca(2) }) }) : ok(detalhe('RASCUNHO')));
    if (u.pathname === '/api/admin/disponibilidade' && u.searchParams.get('pacote') === 'COMPLETA') {
      return Promise.resolve(Response.json({
        unidades: [], pacotes: [{ id: 'POCKET', nome: 'Pocket' }, { id: 'COMPLETA', nome: 'Completa' }],
        dias: [{ data: '2026-12-20', periodos: [{ configuracaoId: 'cfg', nome: 'Tarde', codigo: 'TURNO_1', horarios: [{ inicio: '14:00', fim: '19:00', ajusteMinutos: 0, status: 'DISPONIVEL' }] }] }],
      }));
    }
    return undefined;
  };
  const { tela, pedidas } = carregarEditor(rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  assert.equal(campo(arvore, 'Horário').valor, formulario.horarioDe('cfg', '14:00', '18:00', 0));
  campo(arvore, 'Pacote').onChange({ target: { value: 'COMPLETA' } });
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(campo(arvore, 'Horário').valor, '', 'seleção limpa: 14:00–18:00 não existe na Completa');
  assert.ok(elementos(arvore).find((e) => 'data-horario-sumiu' in e.props));
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, PROPS_ID);
  assert.match(texto(arvore), /Confira: o horário escolhido não existe no pacote novo/);
  assert.equal(pedidas.some((p) => p.metodo === 'PUT'), false, 'nada é enviado com o horário antigo');
  campo(arvore, 'Horário').onChange({ target: { value: formulario.horarioDe('cfg', '14:00', '19:00', 0) } });
  arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Salvar rascunho');
  await assentar(tela, PROPS_ID);
  const put = pedidas.find((p) => p.metodo === 'PUT');
  assert.ok(put);
  assert.equal((put.corpo as Record<string, unknown>).pacote, 'COMPLETA');
  assert.equal((put.corpo as Record<string, unknown>).fim, '19:00');
});

test('Editor: adicionais pela rota do fechamento negociado (sem teto de 1.000); falha de carga ≠ catálogo vazio', async () => {
  const rotas = (u: URL) => {
    if (u.pathname === `${API}/${ID}`) return Promise.resolve(ok(detalhe('RASCUNHO')));
    if (u.pathname === `${API}/adicionais`) {
      return Promise.resolve(u.searchParams.get('convidados') === '20' ? falha(409, 'PRECO_INDISPONIVEL', 'x') : ok({ adicionais: [] }));
    }
    return undefined;
  };
  const { tela, pedidas } = carregarEditor(rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  assert.ok(pedidas.some((p) => p.url === `${API}/adicionais?pacote=POCKET&data=2026-12-20&convidados=20`));
  assert.ok(elementos(arvore).find((e) => 'data-adicionais-erro' in e.props), 'falha aparece como falha');
  assert.equal(elementos(arvore).find((e) => 'data-adicionais-vazio' in e.props), undefined);
  campo(arvore, 'Convidados reais').onChange({ target: { value: '2000' } });
  arvore = await assentar(tela, PROPS_ID);
  assert.ok(pedidas.some((p) => p.url === `${API}/adicionais?pacote=POCKET&data=2026-12-20&convidados=2000`), 'acima de 1.000 também consulta');
  assert.ok(elementos(arvore).find((e) => 'data-adicionais-vazio' in e.props), 'catálogo vazio aparece como vazio');
  assert.equal(elementos(arvore).find((e) => 'data-adicionais-erro' in e.props), undefined);
  assert.equal(pedidas.some((p) => p.url.startsWith('/api/admin/fechamentos/adicionais')), false);
});

test('Editor: regime de várias unidades — principal pelo nome (unidade nula na escrita) e filial pelo id', async () => {
  const rotas = (u: URL, init?: RequestInit) => {
    if (u.pathname === `${API}/${ID}`) return Promise.resolve(init?.method === 'PUT' ? ok({ propostaId: ID, versaoId: 'r', numero: 1, estado: estadoDe('RASCUNHO', { marcaRascunho: marca(2) }) }) : ok(detalhe('RASCUNHO')));
    if (u.pathname === '/api/admin/disponibilidade') {
      return Promise.resolve(Response.json({
        regime: { principalNome: 'Matriz' }, unidades: [{ id: F1, nome: 'Filial Norte' }], pacotes: [{ id: 'POCKET', nome: 'Pocket' }],
        dias: [{ data: '2026-12-20', periodos: [{ configuracaoId: 'cfg', nome: 'Tarde', codigo: 'TURNO_1', horarios: [{ inicio: '14:00', fim: '18:00', ajusteMinutos: 0, status: 'DISPONIVEL' }] }] }],
      }));
    }
    return undefined;
  };
  const { tela, pedidas } = carregarEditor(rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  const unidade = campo(arvore, 'Unidade');
  assert.deepEqual(opcoes(unidade.elemento), [['', 'Matriz'], [F1, 'Filial Norte']], 'só as opções efetivas, sem "Escolha a unidade"');
  assert.equal(unidade.valor, '');
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal((pedidas.filter((p) => p.metodo === 'PUT')[0].corpo as Record<string, unknown>).unidadeId, null, 'principal = unidade nula');
  campo(arvore, 'Unidade').onChange({ target: { value: F1 } });
  arvore = await assentar(tela, PROPS_ID);
  campo(arvore, 'Horário').onChange({ target: { value: formulario.horarioDe('cfg', '14:00', '18:00', 0) } });
  arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Salvar rascunho');
  await assentar(tela, PROPS_ID);
  assert.equal((pedidas.filter((p) => p.metodo === 'PUT')[1].corpo as Record<string, unknown>).unidadeId, F1);
  assert.ok(pedidas.some((p) => p.url.startsWith('/api/admin/disponibilidade?') && p.url.includes(`unidadeId=${F1}`)));
});

test('Agenda: no regime, a vista da principal consulta as propostas da data com PRINCIPAL; fora dele, sem unidade', async () => {
  const casos: Array<[Record<string, unknown>, string | null]> = [
    [{ regime: { principalNome: 'Matriz' }, unidades: [{ id: F1, nome: 'Filial Norte' }] }, 'unidadeId=PRINCIPAL'],
    [{}, null],
  ];
  for (const [extra, esperado] of casos) {
    const pedidas: string[] = [];
    const tela = carregarAgenda(async () => ok([]), pedidas, extra);
    const props = { fechamentoNegociado: true };
    await abrirAgenda(tela, props);
    await abrirDia(tela, props, '-01');
    await tique();
    const daData = pedidas.filter((p) => p.startsWith(`${API}/da-data`));
    assert.equal(daData.length, 1, JSON.stringify(daData));
    if (esperado) assert.match(daData[0], new RegExp(esperado)); else assert.doesNotMatch(daData[0], /unidadeId/);
  }
});

test('Agenda: proposta vencida aparece como "Expirada" com "Revisar proposta" para informar nova validade', async () => {
  const tela = carregarAgenda(async () => ok([linhaDaData('aaaaaaaa-0000-4000-8000-000000000003', 'Festa da Cris', 'EXPIRADA', '16:00')]));
  const props = { fechamentoNegociado: true };
  await abrirAgenda(tela, props);
  await abrirDia(tela, props, '-01');
  await tique();
  const bloco = elementos(tela.render('default', props)).find((e) => 'data-propostas-da-data' in e.props);
  assert.ok(bloco);
  assert.match(texto(bloco), /Festa da Cris · 16:00–20:00Expirada \(informe nova validade\) · Revisar proposta/);
  assert.equal(elementos(bloco).find((e) => e.type === 'a')?.props.href, '/admin/fechamentos/negociados/aaaaaaaa-0000-4000-8000-000000000003');
});

test('Lista: filtro de unidade no regime (Todas, principal pelo nome, filiais) e "Ver mais" com mais de 50, preservando filtros', async () => {
  const todas = Array.from({ length: 120 }, (_, i) => ({
    id: `cccccccc-0000-4000-8000-000000000${String(i).padStart(3, '0')}`, situacao: 'EMITIDA', nomeReferencia: `Festa ${i}`,
    data: '2026-12-20', inicio: '14:00', fim: '18:00', unidade: null, salao: null, pacote: { nome: 'Pocket' }, convidados: 20,
    valorContratoCentavos: 100000, validaAte: '2026-12-15T12:00:00.000Z',
  }));
  const pedidas: string[] = [];
  const adminFetch: Fetch = async (url) => {
    const u = new URL(url, 'http://localhost');
    pedidas.push(`${u.pathname}${u.search}`);
    if (u.pathname === '/api/admin/disponibilidade') return Response.json({ regime: { principalNome: 'Matriz' }, unidades: [{ id: F1, nome: 'Filial Norte' }] });
    const apos = u.searchParams.get('apos');
    const inicio = apos ? todas.findIndex((p) => p.id === apos) + 1 : 0;
    return ok(todas.slice(inicio, inicio + Number(u.searchParams.get('limite') ?? 50)));
  };
  const tela = carregarComponente('components/admin/fechamentos-negociados/ListaNegociados.tsx', {
    'next/link': { default: (p: { children?: unknown }) => p.children ?? null },
    '@/lib/http/admin-fetch': { adminFetch },
    './PropostasDaData': propostasDaData(adminFetch),
    './mensagens': mensagens,
    './formulario': formulario,
    './pos-conclusao': posConclusao,
    '../revisao-fechamento.module.css': cssFalso,
  });
  const cartoes = (arvore: unknown) => elementos(elementos(arvore).find((e) => 'data-lista-negociados' in e.props)).filter((e) => e.type === 'section').length;
  let arvore = await assentar(tela, {});
  assert.deepEqual(opcoes(campo(arvore, 'Unidade').elemento), [['', 'Todas'], ['PRINCIPAL', 'Matriz'], [F1, 'Filial Norte']]);
  campo(arvore, 'Situação').onChange({ target: { value: 'EMITIDA' } });
  arvore = await assentar(tela, {});
  assert.equal(cartoes(arvore), 50);
  await clicar(arvore, 'Ver mais');
  arvore = await assentar(tela, {});
  assert.equal(cartoes(arvore), 100);
  const continuacao = pedidas.filter((p) => p.includes('apos='));
  assert.equal(continuacao.length, 1);
  const q = new URL(continuacao[0], 'http://localhost').searchParams;
  assert.equal(q.get('apos'), todas[49].id);
  assert.equal(q.get('situacao'), 'EMITIDA', 'filtro preservado');
  assert.equal(q.get('limite'), '51');
  await clicar(arvore, 'Ver mais');
  arvore = await assentar(tela, {});
  assert.equal(cartoes(arvore), 120);
  assert.equal(talvez(arvore, 'button', 'Ver mais'), undefined, 'acabou: sem "Ver mais"');
  campo(arvore, 'Unidade').onChange({ target: { value: 'PRINCIPAL' } });
  arvore = await assentar(tela, {});
  assert.ok(pedidas.some((p) => p.includes('unidadeId=PRINCIPAL') && p.includes('situacao=EMITIDA') && !p.includes('apos=')), 'filtro novo recomeça a lista');
  assert.equal(cartoes(arvore), 50);
});

test('mensagens: 409 de código desconhecido nunca mostra o texto do servidor', () => {
  const { mensagemDoErro, MENSAGEM_CONFLITO } = mensagens;
  const tecnico = 'duplicate key value violates unique constraint "propostas_fechamento_pkey" (SQLSTATE 23505)';
  assert.equal(mensagemDoErro(409, { codigo: 'ALGO_NOVO', erro: tecnico }), MENSAGEM_CONFLITO);
  assert.equal(mensagemDoErro(409, { erro: tecnico }), MENSAGEM_CONFLITO);
  assert.doesNotMatch(MENSAGEM_CONFLITO, /constraint|SQLSTATE|ALGO_NOVO/);
  assert.match(mensagemDoErro(409, { codigo: 'INTENCAO_JA_USADA', erro: tecnico }), /já foi criada com outros dados/);
});

test('formulário: dinheiro só nos formatos aceitos, conferidos antes de tirar separadores', () => {
  const casos: Array<[string, number | 'invalido' | 'vazio']> = [
    ['1.234', 123400], ['1.234,56', 123456], ['1.234.567,8', 123456780], ['1234,56', 123456], ['1234,5', 123450],
    ['1234.56', 123456], ['12.34', 1234], ['1234', 123400], ['R$ 1.234,56', 123456], ['', 'vazio'],
    ['1.2,34', 'invalido'], ['12.34.56', 'invalido'], ['1,234', 'invalido'], ['1.23.456', 'invalido'], ['12,3,4', 'invalido'],
    ['1.234,567', 'invalido'], ['abc', 'invalido'], ['-10', 'invalido'],
  ];
  for (const [entrada, esperado] of casos) {
    const lido = formulario.lerDinheiro(entrada);
    if (esperado === 'vazio') assert.ok('vazio' in lido, entrada);
    else if (esperado === 'invalido') assert.ok('invalido' in lido, entrada);
    else assert.deepEqual(lido, { centavos: esperado }, entrada);
  }
  const base = { ...formulario.formularioVazio({ data: '2026-12-20', pacote: 'POCKET' }), nomeReferencia: 'Bia', horario: formulario.horarioDe('cfg', '14:00', '18:00', 0),
    convidados: '20', motivoInterno: 'Cliente antiga' };
  const r = formulario.entradaDoFormulario({ ...base, valor: '1.2,34' });
  assert.ok('faltando' in r && r.faltando.some((f) => /^valor por convidado \(valor em reais/.test(f)), JSON.stringify(r));
});

test('formulário: Pix parcelado distingue vazio de inválido e aponta o campo', () => {
  const base = { ...formulario.formularioVazio({ data: '2026-12-20', pacote: 'POCKET' }), nomeReferencia: 'Bia', horario: formulario.horarioDe('cfg', '14:00', '18:00', 0),
    convidados: '20', valor: '150', motivoInterno: 'Cliente antiga', formaPagamento: 'PIX_PARCELADO' as const };
  const faltando = (extra: Partial<formulario.Formulario>) => {
    const r = formulario.entradaDoFormulario({ ...base, ...extra });
    return 'faltando' in r ? r.faltando : [];
  };
  assert.deepEqual(faltando({ pixEntrada: '10,5x' }), ['entrada do Pix parcelado (valor em reais, ex.: 500,00)']);
  assert.deepEqual(faltando({ pixParcelas: '2.5' }), ['quantidade de parcelas do Pix (número inteiro de 1 a 60)']);
  assert.deepEqual(faltando({ pixParcelas: '61' }), ['quantidade de parcelas do Pix (número inteiro de 1 a 60)']);
  assert.deepEqual(faltando({ pixParcela: '0' }), ['valor da parcela do Pix (valor em reais acima de zero, ex.: 250,00)']);
  assert.deepEqual(faltando({ pixEntrada: '99.999.999.999,99' }), ['entrada do Pix parcelado (valor em reais, ex.: 500,00)'], 'acima do limite');
  const vazia = formulario.entradaDoFormulario(base);
  assert.ok('entrada' in vazia && !('condicaoPix' in vazia.entrada), 'tudo vazio = sem condição negociada');
  const completa = formulario.entradaDoFormulario({ ...base, pixEntrada: '0', pixParcela: '1.000,00', pixParcelas: '3' });
  assert.ok('entrada' in completa);
  assert.deepEqual(completa.entrada.condicaoPix, { entradaCentavos: 0, parcelaCentavos: 100000, quantidadeParcelas: 3 });
});

test('formulário: escolhas gravadas num adicional são preservadas ao revisar só a validade (rascunho e publicada)', () => {
  const adicionalComEscolhas = { codigo: 'DOCES', nome: 'Doces finos', quantidade: 1, valorTotalCentavos: 1000, escolhas: ['item-a', 'item-b'] };
  const publicada = conteudo({ adicionais: [adicionalComEscolhas] }) as unknown as formulario.ConteudoCongelado;
  const rascunho = conteudo({
    adicionais: [adicionalComEscolhas],
    entrada: { nomeReferencia: 'Festa da Bia', data: '2026-12-20', configuracaoId: 'cfg', inicio: '14:00', fim: '18:00', ajusteMinutos: 0, pacote: 'POCKET',
      convidados: 20, minimoFaturavel: 20, cobranca: { modo: 'POR_CONVIDADO', valorPorConvidadoCentavos: 15000 },
      adicionais: [{ codigo: 'DOCES', quantidade: 1, escolhas: ['item-a', 'item-b'] }], formaPagamento: 'PIX_AVISTA', validaAte: '2026-12-15T12:00:00.000Z', motivoInterno: 'Cliente antiga' },
  }) as unknown as formulario.ConteudoCongelado;
  for (const c of [publicada, rascunho]) {
    const f = formulario.formularioDaProposta(c, 'Cliente antiga', '2026-12-15T12:00:00.000Z', [{ id: 'POCKET' }]);
    assert.deepEqual(f.adicionais[0].escolhas, ['item-a', 'item-b']);
    const r = formulario.entradaDoFormulario({ ...f, validaAte: '2026-12-18T23:59' });
    assert.ok('entrada' in r, JSON.stringify(r));
    assert.deepEqual(r.entrada.adicionais, [{ codigo: 'DOCES', quantidade: 1, escolhas: ['item-a', 'item-b'] }]);
    assert.equal(r.entrada.validaAte, '2026-12-19T02:59:00.000Z');
  }
});

test('formulário e editor: validade no horário de Brasília, o mesmo instante com o processo em UTC, Tóquio ou São Paulo', async () => {
  const original = process.env.TZ;
  try {
    for (const fuso of ['UTC', 'Asia/Tokyo', 'America/Sao_Paulo']) {
      process.env.TZ = fuso;
      assert.equal(formulario.validadeIso('2026-12-15T09:00'), '2026-12-15T12:00:00.000Z', fuso);
      assert.equal(formulario.validadeLocal('2026-12-15T12:00:00.000Z'), '2026-12-15T09:00', fuso);
      assert.equal(formulario.validadeLocal('2026-12-16T02:30:00.000Z'), '2026-12-15T23:30', `${fuso}: o dia é o de Brasília`);
      assert.equal(formulario.validadePadrao(new Date('2026-12-05T02:30:00.000Z')), '2026-12-07T23:59', `${fuso}: +3 dias a partir de 04/12 em Brasília`);
      assert.equal(formulario.validadeIso('2026-02-30T10:00'), '', 'data inexistente');
      assert.equal(formulario.validadeIso('2026-12-15 09:00'), '', 'fora do formato');
    }
    process.env.TZ = 'UTC';
    const { tela } = carregarEditor((u) => (u.pathname === `${API}/${ID}` ? Promise.resolve(ok(detalhe('RASCUNHO'))) : undefined), { gestao: true });
    const arvore = await assentar(tela, PROPS_ID);
    assert.equal(campo(arvore, 'Validade da proposta (horário de Brasília)').valor, '2026-12-15T09:00', 'navegador em UTC mostra o horário de Brasília');
  } finally {
    if (original === undefined) delete process.env.TZ; else process.env.TZ = original;
  }
});

// ------------------------------------------------------------------------------------------------------------------
// Etapa 3 r3 (Astra r2) e r4 (Astra r3): estado esperado, resultado incerto em toda gravação, releitura com "Tentar de novo", dinheiro.

const PROPS_NOVA = { propostaId: null, inicial: { unidadeId: '', data: '2026-12-20', pacote: 'POCKET', configuracaoId: 'cfg' } };

async function preencherNova(tela: Tela, nome = 'Bia') {
  let arvore = await assentar(tela, PROPS_NOVA);
  campo(arvore, 'Nome de referência').onChange({ target: { value: nome } });
  campo(arvore, 'Convidados reais').onChange({ target: { value: '20' } });
  campo(arvore, 'Valor por convidado').onChange({ target: { value: '150,00' } });
  campo(arvore, 'Motivo interno').onChange({ target: { value: 'Cliente antiga' } });
  arvore = await assentar(tela, PROPS_NOVA);
  return arvore;
}

test('r3 P2: corpo ilegível depois do 201 e resposta sem propostaId válido são INCERTOS; a repetição usa a mesma chave e não duplica', async () => {
  let posts = 0;
  const criadas = new Set<string>();
  const rotas = (u: URL, init?: RequestInit) => {
    if (u.pathname === API && init?.method === 'POST') {
      posts += 1;
      criadas.add(String((JSON.parse(String(init.body)) as Record<string, unknown>).chaveIntencao));
      if (posts === 1) return Promise.resolve(new Response('{"ok":true,"da', { status: 201, headers: { 'Content-Type': 'application/json' } }));
      if (posts === 2) return Promise.resolve(ok({ propostaId: 'nao-e-um-id' }, 201));
      return Promise.resolve(criadaOk(200, { repetida: true }));
    }
    if (u.pathname === `${API}/${ID}`) return Promise.resolve(ok(detalhe('RASCUNHO')));
    return undefined;
  };
  const { tela, pedidas } = carregarEditor(rotas, { gestao: true });
  let arvore = await preencherNova(tela);
  for (let i = 0; i < 2; i++) {
    await clicar(arvore, 'Salvar rascunho');
    arvore = await assentar(tela, PROPS_NOVA);
    assert.match(texto(arvore), /Não foi possível confirmar o resultado/, `tentativa ${i + 1}: incerto`);
    assert.doesNotMatch(texto(arvore), /Rascunho salvo/);
    assert.deepEqual(travados(arvore), [false, false, false, false], 'controles liberados');
    assert.equal(achar(arvore, 'button', 'Salvar rascunho').props.disabled, false);
    assert.equal(campo(arvore, 'Nome de referência').valor, 'Bia', 'a entrada fica');
  }
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, PROPS_ID);
  const criacoes = pedidas.filter((p) => p.url === API && p.metodo === 'POST').map((p) => p.corpo);
  assert.equal(criacoes.length, 3);
  assert.deepEqual(criacoes[1], criacoes[0]);
  assert.deepEqual(criacoes[2], criacoes[0], 'mesma chave e mesma entrada nas três');
  assert.equal(criadas.size, 1, 'uma intenção só: o servidor devolve a mesma proposta');
  assert.match(texto(arvore), /Rascunho salvo/);
});

test('r3 P2 / r4: id recuperado pela repetição e PUT incerto: o formulário local fica na tela e o salvamento repete no mesmo id, com o mesmo estado', async () => {
  let posts = 0;
  let puts = 0;
  const rotas = (u: URL, init?: RequestInit) => {
    if (u.pathname === API && init?.method === 'POST') {
      posts += 1;
      return Promise.resolve(posts === 1 ? Response.json({ ok: false }, { status: 502 }) : criadaOk(200, { repetida: true }));
    }
    if (u.pathname === `${API}/${ID}` && init?.method === 'PUT') {
      puts += 1;
      return Promise.resolve(puts === 1 ? falha(500, 'ERRO_INTERNO', 'x') : ok({ propostaId: ID, versaoId: 'r', numero: 1, estado: estadoDe('RASCUNHO', { marcaRascunho: marca(2) }) }));
    }
    if (u.pathname === `${API}/${ID}`) return Promise.resolve(ok(detalhe('RASCUNHO')));
    return undefined;
  };
  const { tela, pedidas } = carregarEditor(rotas, { gestao: true });
  let arvore = await preencherNova(tela, 'Bia 1');
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, PROPS_NOVA);
  campo(arvore, 'Nome de referência').onChange({ target: { value: 'Bia 2' } });
  arvore = await assentar(tela, PROPS_NOVA);
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(campo(arvore, 'Nome de referência').valor, 'Bia 2', 'a releitura não trocou o digitado pelo gravado (Festa da Bia)');
  assert.ok(elementos(arvore).some((e) => e.props.role === 'alert'), 'o erro aparece');
  assert.doesNotMatch(texto(arvore), /Rascunho salvo/);
  assert.deepEqual(travados(arvore), [false, false, false, false]);
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(pedidas.filter((p) => p.url === API && p.metodo === 'POST').length, 2, 'nenhuma criação nova');
  const regravacoes = pedidas.filter((p) => p.metodo === 'PUT');
  assert.equal(regravacoes.length, 2);
  assert.equal(regravacoes[1].url, `${API}/${ID}`, 'mesmo id');
  assert.equal((regravacoes[1].corpo as Record<string, unknown>).nomeReferencia, 'Bia 2');
  assert.deepEqual((regravacoes[0].corpo as Record<string, unknown>).estadoEsperado, estadoDe('RASCUNHO'), 'estado do rascunho criado');
  assert.deepEqual((regravacoes[1].corpo as Record<string, unknown>).estadoEsperado, estadoDe('RASCUNHO'), 'PUT incerto não muda o estado da tela');
  assert.match(texto(arvore), /Rascunho salvo/);
  assert.equal(campo(arvore, 'Nome de referência').valor, 'Bia 2');
});

test('r3 P2: falha do GET depois de publicar: link na memória e visível, "Tentar de novo" e publicação bloqueada até a leitura aplicar', async () => {
  let leituras = 0;
  let situacao = 'RASCUNHO';
  const rotas = (u: URL, init?: RequestInit) => {
    if (u.pathname === API && init?.method === 'POST') return Promise.resolve(criadaOk(201));
    if (u.pathname === `${API}/${ID}/publicar`) {
      situacao = 'EMITIDA';
      return Promise.resolve(ok({ propostaId: ID, versaoId: V1, numero: 1, token: 'T-NOVO', repetida: false, enderecoBuffet: ENDERECO, estado: estadoDe('EMITIDA') }));
    }
    if (u.pathname === `${API}/${ID}`) {
      leituras += 1;
      return Promise.resolve(leituras === 1 ? falha(503, 'INDISPONIVEL', 'x') : ok(detalhe(situacao)));
    }
    return undefined;
  };
  const { tela } = carregarEditor(rotas, { gestao: true });
  let arvore = await preencherNova(tela);
  arvore = await conferir(tela, PROPS_NOVA);
  await clicar(arvore, 'Publicar proposta');
  arvore = await assentar(tela, PROPS_ID);
  const link = () => elementos(elementos(arvore).find((e) => 'data-link-unico' in e.props)).find((e) => e.type === 'input')?.props.value;
  assert.equal(link(), `${ENDERECO}/proposta#T-NOVO`, 'link visível com o endereço vindo da publicação');
  assert.ok(achar(arvore, 'button', 'Tentar de novo'));
  assert.equal(achar(arvore, 'button', 'Publicar revisão').props.disabled, true, 'sem a leitura, nada de publicar');
  assert.deepEqual(travados(arvore), [true, true, true, true], 'o formulário fica visível e travado');
  await clicar(arvore, 'Tentar de novo');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(link(), `${ENDERECO}/proposta#T-NOVO`, 'o link continua na tela');
  assert.equal(talvez(arvore, 'button', 'Tentar de novo'), undefined);
  arvore = await liberadaComPrevia(tela, PROPS_ID, 'Publicar revisão');
});

test('r3 P2: releitura com corpo ilegível depois de publicar a revisão: campos e publicação travados, "Tentar de novo" libera', async () => {
  let leituras = 0;
  const rotas = (u: URL) => {
    if (u.pathname === `${API}/${ID}/revisar`) return Promise.resolve(ok({ propostaId: ID, versaoId: V2, numero: 2, token: null, estado: estadoDe('EMITIDA', { versaoVigenteId: V2 }) }));
    if (u.pathname === `${API}/${ID}`) {
      leituras += 1;
      if (leituras === 2) return Promise.resolve(new Response('<html>proxy</html>', { status: 200 }));
      return Promise.resolve(ok(detalhe('EMITIDA', leituras > 2 ? { vigente: { id: V2, numero: 2, validaAte: '2026-12-15T12:00:00.000Z', motivoInterno: 'Cliente antiga', conteudo: conteudo() } } : {})));
    }
    return undefined;
  };
  const { tela } = carregarEditor(rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  arvore = await conferir(tela, PROPS_ID);
  await clicar(arvore, 'Publicar revisão');
  arvore = await assentar(tela, PROPS_ID);
  assert.ok(achar(arvore, 'button', 'Tentar de novo'));
  assert.equal(achar(arvore, 'button', 'Publicar revisão').props.disabled, true);
  assert.deepEqual(travados(arvore), [true, true, true, true]);
  await clicar(arvore, 'Tentar de novo');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(talvez(arvore, 'button', 'Tentar de novo'), undefined);
  arvore = await liberadaComPrevia(tela, PROPS_ID, 'Publicar revisão');
  assert.deepEqual(travados(arvore), [false, false, false, false]);
});

test('r3 P2: salvar, novo link e cancelar com resposta sem corpo válido = incerto, nunca sucesso nem tela presa', async () => {
  let leituras = 0;
  const rotas = (u: URL, init?: RequestInit) => {
    if (u.pathname === `${API}/${ID}` && init?.method === 'PUT') return Promise.resolve(ok({}));
    if (u.pathname === `${API}/${ID}/novo-link`) return Promise.resolve(new Response('', { status: 200 }));
    if (u.pathname === `${API}/${ID}/cancelar`) return Promise.resolve(ok({ propostaId: ID }));
    if (u.pathname === `${API}/${ID}`) { leituras += 1; return Promise.resolve(ok(detalhe('EMITIDA'))); }
    return undefined;
  };
  const { tela } = carregarEditor(rotas, { gestao: true, confirmar: true, motivo: 'Cliente desistiu' });
  let arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, PROPS_ID);
  assert.match(texto(arvore), /Não foi possível confirmar o resultado/);
  assert.doesNotMatch(texto(arvore), /Rascunho salvo/);
  assert.equal(achar(arvore, 'button', 'Salvar rascunho').props.disabled, false);

  await clicar(arvore, 'Gerar novo link');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(elementos(arvore).find((e) => 'data-link-unico' in e.props), undefined, 'sem token válido, sem link');
  assert.match(texto(arvore), /Não foi possível confirmar se o novo link foi gerado/);
  assert.equal(achar(arvore, 'button', 'Gerar novo link').props.disabled, false);

  const antes = leituras;
  await clicar(arvore, 'Cancelar proposta');
  arvore = await assentar(tela, PROPS_ID);
  assert.doesNotMatch(texto(arvore), /Proposta cancelada\./);
  assert.match(texto(arvore), /Não foi possível confirmar o resultado/);
  assert.ok(leituras > antes, 'a releitura mostra a situação real');
  assert.equal(achar(arvore, 'button', 'Cancelar proposta').props.disabled, false);
});

test('r3 P2: dinheiro — vazio só em branco; um prefixo "R$" opcional e um número inteiro; no valor e no Pix', () => {
  const casos: Array<[string, number | 'invalido' | 'vazio']> = [
    ['', 'vazio'], ['   ', 'vazio'], ['R$', 'invalido'], ['R$ ', 'invalido'], ['10R$50', 'invalido'], ['10 R$', 'invalido'],
    ['R$ R$ 10', 'invalido'], ['R$  10', 'invalido'], ['1 234', 'invalido'], ['1.234, 56', 'invalido'], ['US$ 10', 'invalido'], ['$10', 'invalido'],
    ['R$10', 1000], ['R$ 10,50', 1050], [' R$ 1.234,56 ', 123456], ['10', 1000],
  ];
  for (const [entrada, esperado] of casos) {
    const lido = formulario.lerDinheiro(entrada);
    if (esperado === 'vazio') assert.ok('vazio' in lido, JSON.stringify(entrada));
    else if (esperado === 'invalido') assert.ok('invalido' in lido, JSON.stringify(entrada));
    else assert.deepEqual(lido, { centavos: esperado }, entrada);
  }
  const base = { ...formulario.formularioVazio({ data: '2026-12-20', pacote: 'POCKET' }), nomeReferencia: 'Bia', horario: formulario.horarioDe('cfg', '14:00', '18:00', 0),
    convidados: '20', valor: '150', motivoInterno: 'Cliente antiga' };
  const faltando = (extra: Partial<formulario.Formulario>) => {
    const r = formulario.entradaDoFormulario({ ...base, ...extra });
    return 'faltando' in r ? r.faltando : [];
  };
  assert.deepEqual(faltando({ valor: 'R$' }), ['valor por convidado (valor em reais acima de zero, ex.: 1.234,56)'], 'R$ sozinho não é vazio');
  assert.deepEqual(faltando({ cobranca: 'VALOR_FECHADO', valor: '10R$50' }), ['valor fechado (valor em reais acima de zero, ex.: 1.234,56)']);
  assert.deepEqual(faltando({ valor: '   ' }), ['valor por convidado']);
  const pix = { formaPagamento: 'PIX_PARCELADO' as const };
  assert.deepEqual(faltando({ ...pix, pixEntrada: 'R$' }), ['entrada do Pix parcelado (valor em reais, ex.: 500,00)']);
  assert.deepEqual(faltando({ ...pix, pixParcela: '10R$50' }), ['valor da parcela do Pix (valor em reais acima de zero, ex.: 250,00)']);
  const ok = formulario.entradaDoFormulario({ ...base, ...pix, valor: 'R$ 150,00', pixEntrada: 'R$ 500', pixParcela: 'R$250,00', pixParcelas: '3' });
  assert.ok('entrada' in ok, JSON.stringify(ok));
  assert.deepEqual(ok.entrada.cobranca, { modo: 'POR_CONVIDADO', valorPorConvidadoCentavos: 15000 });
  assert.deepEqual(ok.entrada.condicaoPix, { entradaCentavos: 50000, parcelaCentavos: 25000, quantidadeParcelas: 3 });
});

// ------------------------------------------------------------------------------------------------------------------
// Etapa 3 r4 (Astra r3, troca de desenho): estado esperado em toda gravação; conflito = quadro único.

/**
 * Etapa 3 r4: servidor compartilhado por várias sessões, com a regra nova do serviço: toda gravação traz o
 * `estadoEsperado` (situação, versão vigente, marca do rascunho) e, se ele não for o estado atual, recebe 409
 * PROPOSTA_ALTERADA sem gravar nada. `outraSalva`/`outraPublica` simulam a outra aba gravando direto.
 */
type Versao4 = { id: string; numero: number; nome: string; motivo: string; valor: number };
type Rascunho4 = { nome: string; motivo: string; valor: number; marca: string };
function servidorR4(inicio: 'RASCUNHO' | 'EMITIDA' | 'VAZIO' = 'EMITIDA') {
  let marcas = 10;
  const s = {
    existe: inicio !== 'VAZIO',
    situacao: inicio === 'EMITIDA' ? 'EMITIDA' : 'RASCUNHO',
    versoes: (inicio === 'EMITIDA' ? [{ id: V1, numero: 1, nome: 'Festa da Bia', motivo: 'Cliente antiga', valor: 15000 }] : []) as Versao4[],
    rascunho: (inicio === 'RASCUNHO' ? { nome: 'Festa da Bia', motivo: 'Cliente antiga', valor: 15000, marca: marca(marcas) } : null) as Rascunho4 | null,
    token: 'T-0', tokens: 0, chave: null as string | null, marcaCriacao: null as string | null,
    // r5: geração do link (muda na primeira publicação e em cada rotação).
    geracao: (inicio === 'EMITIDA' ? marca(0x500) : null) as string | null,
    aceitas: 0, recusadas: 0, perderCriacao: 0, depoisDaRepeticao: null as null | (() => void),
  };
  const vigente = () => s.versoes[s.versoes.length - 1] ?? null;
  const estado = (): EstadoT => ({ situacao: s.situacao, versaoVigenteId: vigente()?.id ?? null, marcaRascunho: s.rascunho?.marca ?? null, geracaoLink: s.geracao });
  const rotacionar = () => { s.tokens += 1; s.token = `T-${s.tokens}`; s.geracao = marca(0x500 + s.tokens); };
  const daVersao = (v: { nome: string; motivo: string; valor: number }) => ({
    validaAte: '2026-12-15T12:00:00.000Z', motivoInterno: v.motivo,
    conteudo: conteudo({ nomeReferencia: v.nome, cobranca: { modo: 'POR_CONVIDADO', centavos: v.valor } }),
  });
  const det = () => {
    const v = vigente();
    return detalhe(s.situacao, {
      vigente: v && { id: v.id, numero: v.numero, ...daVersao(v) },
      rascunho: s.rascunho && { id: 'r', numero: (v?.numero ?? 0) + 1, versaoBaseId: v?.id ?? null, ...daVersao(s.rascunho) },
      versoes: s.versoes.map((x) => ({ id: x.id, numero: x.numero, publicada: true, publicadoEm: '2026-12-05T10:00:00Z', publicadoPor: 'Gestora Ana', validaAte: '2026-12-15T12:00:00.000Z', valorContratoCentavos: 285000 })),
      estado: estado(),
    });
  };
  const confere = (corpo: Record<string, unknown>) => {
    const e = corpo.estadoEsperado as EstadoT | undefined;
    const atual = estado();
    return Boolean(e) && Object.keys(e!).length === 4 && e!.situacao === atual.situacao && e!.versaoVigenteId === atual.versaoVigenteId && e!.marcaRascunho === atual.marcaRascunho
      && e!.geracaoLink === atual.geracaoLink;
  };
  const alterada = () => { s.recusadas += 1; return Promise.resolve(falha(409, 'PROPOSTA_ALTERADA', 'estado esperado difere (detalhe técnico)')); };
  const valorDe = (corpo: Record<string, unknown>) => (corpo.cobranca as { valorPorConvidadoCentavos: number }).valorPorConvidadoCentavos;
  const salvar = (nome: string, motivo: string, valor: number) => { marcas += 1; s.rascunho = { nome, motivo, valor, marca: marca(marcas) }; };
  const publicar = (nome: string, motivo: string, valor: number) => {
    const numero = (vigente()?.numero ?? 0) + 1;
    s.versoes.push({ id: `cccccccc-0000-4000-8000-00000000000${numero}`, numero, nome, motivo, valor });
    s.rascunho = null;
    const primeira = s.situacao === 'RASCUNHO';
    s.situacao = 'EMITIDA';
    if (primeira) rotacionar();
    return primeira;
  };
  const rotas = (u: URL, init?: RequestInit): Promise<Response> | undefined => {
    const corpo = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    if (u.pathname === API && init?.method === 'POST') {
      if (!s.existe) {
        s.existe = true;
        s.chave = String(corpo.chaveIntencao);
        salvar(String(corpo.nomeReferencia), String(corpo.motivoInterno), valorDe(corpo));
        s.marcaCriacao = s.rascunho!.marca;
        s.aceitas += 1;
        if (s.perderCriacao > 0) { s.perderCriacao -= 1; return Promise.resolve(Response.json({ ok: false }, { status: 502 })); }
        return Promise.resolve(ok({ propostaId: ID, repetida: false, estado: estado(), marcaCriacao: s.marcaCriacao }, 201));
      }
      assert.equal(corpo.chaveIntencao, s.chave, 'repetição com a mesma chave de intenção');
      const resposta = ok({ propostaId: ID, repetida: true, estado: estado(), marcaCriacao: s.marcaCriacao });
      s.depoisDaRepeticao?.();
      return Promise.resolve(resposta);
    }
    if (!s.existe || !u.pathname.startsWith(`${API}/${ID}`)) return undefined;
    if (u.pathname === `${API}/${ID}`) {
      if ((init?.method ?? 'GET') === 'GET') return Promise.resolve(ok(det()));
      if (!confere(corpo)) return alterada();
      salvar(String(corpo.nomeReferencia), String(corpo.motivoInterno), valorDe(corpo));
      s.aceitas += 1;
      return Promise.resolve(ok({ propostaId: ID, versaoId: 'r', numero: (vigente()?.numero ?? 0) + 1, estado: estado() }));
    }
    if (u.pathname === `${API}/${ID}/publicar` || u.pathname === `${API}/${ID}/revisar`) {
      if (!confere(corpo)) return alterada();
      const primeira = publicar(String(corpo.nomeReferencia), String(corpo.motivoInterno), valorDe(corpo));
      s.aceitas += 1;
      return Promise.resolve(ok({ propostaId: ID, versaoId: vigente()!.id, numero: vigente()!.numero, token: primeira ? s.token : null, enderecoBuffet: ENDERECO, repetida: false, estado: estado() }));
    }
    if (u.pathname === `${API}/${ID}/novo-link`) {
      if (!confere(corpo)) return alterada();
      rotacionar();
      s.aceitas += 1;
      return Promise.resolve(ok({ propostaId: ID, token: s.token, enderecoBuffet: ENDERECO, estado: estado() }));
    }
    if (u.pathname === `${API}/${ID}/cancelar`) {
      if (!confere(corpo)) return alterada();
      s.situacao = 'CANCELADA';
      s.aceitas += 1;
      return Promise.resolve(ok({ propostaId: ID, situacao: 'CANCELADA', estado: estado() }));
    }
    return undefined;
  };
  return {
    rotas, s, estado, vigente,
    outraSalva: (nome: string, valor = 15000) => salvar(nome, 'Outra aba', valor),
    outraPublica: (nome: string, valor = 15000) => publicar(nome, 'Outra aba', valor),
    /** r5: outra pessoa gera um novo link (só a geração e o token mudam). */
    outraRotaciona: () => rotacionar(),
    /** r5: outra aba cancela (a proposta vira terminal). */
    outraCancela: () => { s.situacao = 'CANCELADA'; },
    /** O que está gravado (sem os contadores): igual antes e depois de uma recusa. */
    retrato: () => JSON.stringify({ situacao: s.situacao, versoes: s.versoes, rascunho: s.rascunho, token: s.token }),
  };
}

const conflitoDe = (arvore: unknown) => elementos(arvore).find((e) => 'data-conflito' in e.props);
const TEXTO_CONFLITO = 'Esta proposta mudou desde que você a abriu. Para não gravar por cima, abra a versão atual.';
const linkNaTela = (arvore: unknown) => elementos(elementos(arvore).find((e) => 'data-link-unico' in e.props)).find((e) => e.type === 'input')?.props.value;

/** Quadro do conflito (r4): um botão só, o digitado visível e travado, nenhuma gravação disponível, nenhuma outra mensagem. */
function conferirQuadro(arvore: unknown, digitado: string, rotulo: string) {
  const quadro = conflitoDe(arvore);
  assert.ok(quadro, `${rotulo}: quadro do conflito`);
  assert.ok(texto(quadro).includes(TEXTO_CONFLITO), `${rotulo}: texto do quadro`);
  assert.deepEqual(elementos(quadro).filter((e) => e.type === 'button').map((b) => texto(b)), ['Abrir a versão atual'], `${rotulo}: um botão`);
  assert.equal(campo(arvore, 'Nome de referência').valor, digitado, `${rotulo}: o digitado continua visível`);
  assert.deepEqual(travados(arvore), [true, true, true, true], `${rotulo}: formulário travado`);
  for (const b of ['Ver prévia', 'Salvar rascunho', 'Publicar proposta', 'Publicar revisão', 'Gerar novo link', 'Cancelar proposta']) {
    const botao = talvez(arvore, 'button', b);
    if (botao) assert.equal(botao.props.disabled, true, `${rotulo}: ${b} desabilitado`);
  }
  assert.equal(elementos(arvore).filter((e) => e.props.role === 'alert').length, 1, `${rotulo}: só o quadro, sem "Recarregue a página"`);
  assert.doesNotMatch(texto(arvore), /Recarregue a página|PROPOSTA_ALTERADA|detalhe técnico|Manter o que eu digitei|Recarregar a versão atual/);
  assert.equal(elementos(arvore).some((e) => 'data-diferencas' in e.props || 'data-reconciliacao' in e.props), false, `${rotulo}: sem tabela de diferenças`);
}

type Servidor4 = ReturnType<typeof servidorR4>;
const ACOES_R4: Array<{ acao: string; inicio: 'RASCUNHO' | 'EMITIDA'; outra: (srv: Servidor4) => unknown; botao: string; caminho: string }> = [
  { acao: 'salvar rascunho', inicio: 'RASCUNHO', outra: (srv) => srv.outraPublica('Festa (outra aba)'), botao: 'Salvar rascunho', caminho: '' },
  { acao: 'publicar', inicio: 'RASCUNHO', outra: (srv) => srv.outraSalva('Festa (outra aba)'), botao: 'Publicar proposta', caminho: '/publicar' },
  { acao: 'revisar', inicio: 'EMITIDA', outra: (srv) => srv.outraPublica('Festa (outra aba)'), botao: 'Publicar revisão', caminho: '/revisar' },
  { acao: 'novo link', inicio: 'EMITIDA', outra: (srv) => srv.outraSalva('Festa (outra aba)'), botao: 'Gerar novo link', caminho: '/novo-link' },
  { acao: 'cancelar', inicio: 'RASCUNHO', outra: (srv) => srv.outraPublica('Festa (outra aba)'), botao: 'Cancelar proposta', caminho: '/cancelar' },
];

test('r4: conflito em cada uma das cinco gravações: quadro único, digitado visível e travado, nada gravado; "Abrir a versão atual" aplica o servidor', async () => {
  for (const c of ACOES_R4) {
    const srv = servidorR4(c.inicio);
    const beto = carregarEditor(srv.rotas, { gestao: true, confirmar: true, motivo: 'Cliente desistiu' });
    let arvore = await assentar(beto.tela, PROPS_ID);
    const lido = srv.estado();
    campo(arvore, 'Nome de referência').onChange({ target: { value: 'Festa (Beto)' } });
    arvore = await assentar(beto.tela, PROPS_ID);
    c.outra(srv);
    const antes = srv.retrato();
    const aceitas = srv.s.aceitas;
    if (c.botao.startsWith('Publicar')) arvore = await conferir(beto.tela, PROPS_ID);
    await clicar(arvore, c.botao);
    arvore = await assentar(beto.tela, PROPS_ID);
    const escritas = beto.pedidas.filter((p) => p.metodo !== 'GET' && p.url.startsWith(API) && !p.url.endsWith('/previa'));
    assert.deepEqual(escritas.map((p) => p.url), [`${API}/${ID}${c.caminho}`], c.acao);
    assert.deepEqual((escritas[0].corpo as Record<string, unknown>).estadoEsperado, lido, `${c.acao}: leva o estado que a tela leu`);
    assert.equal(srv.s.recusadas, 1, `${c.acao}: 409`);
    assert.equal(srv.s.aceitas, aceitas, `${c.acao}: nada aceito`);
    assert.equal(srv.retrato(), antes, `${c.acao}: nada gravado`);
    conferirQuadro(arvore, 'Festa (Beto)', c.acao);
    if (c.acao === 'cancelar') assert.equal(srv.s.situacao, 'EMITIDA', 'cancelar da tela velha: a proposta segue EMITIDA, com o mesmo link');

    await clicar(arvore, 'Abrir a versão atual');
    arvore = await assentar(beto.tela, PROPS_ID);
    assert.equal(conflitoDe(arvore), undefined, `${c.acao}: quadro fechado`);
    assert.equal(campo(arvore, 'Nome de referência').valor, 'Festa (outra aba)', `${c.acao}: formulário da versão atual`);
    assert.deepEqual(travados(arvore), [false, false, false, false]);
    assert.match(texto(arvore), /Formulário recarregado com a versão atual\./);
    // A próxima gravação parte do estado atual e passa.
    campo(arvore, 'Nome de referência').onChange({ target: { value: 'Festa (Beto, de novo)' } });
    arvore = await assentar(beto.tela, PROPS_ID);
    await clicar(arvore, 'Salvar rascunho');
    arvore = await assentar(beto.tela, PROPS_ID);
    assert.equal(srv.s.rascunho?.nome, 'Festa (Beto, de novo)', `${c.acao}: depois de abrir, salva`);
    assert.match(texto(arvore), /Rascunho salvo\./);
  }
});

test('r4 P1: Novo com resposta perdida; outra aba publica; a repetição abre o quadro sem reaplicar o formulário nem gravar por cima', async () => {
  for (const botao of ['Salvar rascunho', 'Publicar proposta']) {
    const srv = servidorR4('VAZIO');
    srv.s.perderCriacao = 1;
    const { tela, pedidas } = carregarEditor(srv.rotas, { gestao: true });
    let arvore = await preencherNova(tela, 'Bia');
    if (botao.startsWith('Publicar')) arvore = await conferir(tela, PROPS_NOVA);
    await clicar(arvore, botao);
    arvore = await assentar(tela, PROPS_NOVA);
    assert.match(texto(arvore), /Não foi possível concluir agora/, `${botao}: criação incerta`);
    // A outra aba abre a proposta pela lista e publica com outro preço.
    srv.outraPublica('Bia (outra aba)', 20000);
    await clicar(arvore, botao);
    arvore = await assentar(tela, PROPS_NOVA);
    conferirQuadro(arvore, 'Bia', botao);
    assert.equal(campo(arvore, 'Valor por convidado').valor, '150,00', `${botao}: o preço digitado continua visível`);
    const escritas = pedidas.filter((p) => p.metodo !== 'GET' && p.url.startsWith(API) && !p.url.endsWith('/previa'));
    assert.deepEqual(escritas.map((p) => `${p.metodo} ${p.url}`), [`POST ${API}`, `POST ${API}`], `${botao}: só as duas criações, sem PUT nem publicação`);
    assert.equal(srv.s.versoes.length, 1);
    assert.equal(srv.vigente()?.valor, 20000, `${botao}: o preço da outra aba fica`);
    await clicar(arvore, 'Abrir a versão atual');
    arvore = await assentar(tela, PROPS_NOVA);
    assert.equal(conflitoDe(arvore), undefined);
    assert.equal(campo(arvore, 'Nome de referência').valor, 'Bia (outra aba)');
    assert.equal(campo(arvore, 'Valor por convidado').valor, formulario.reaisDe(20000));
    arvore = await liberadaComPrevia(tela, PROPS_NOVA, 'Publicar revisão');
  }

  // O PUT complementar (entrada mudou entre as tentativas) recebe 409 porque a outra aba salvou nesse meio: mesmo quadro.
  const srv = servidorR4('VAZIO');
  srv.s.perderCriacao = 1;
  const { tela, pedidas } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await preencherNova(tela, 'Bia 1');
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, PROPS_NOVA);
  campo(arvore, 'Nome de referência').onChange({ target: { value: 'Bia 2' } });
  arvore = await assentar(tela, PROPS_NOVA);
  srv.s.depoisDaRepeticao = () => srv.outraSalva('Bia (outra aba)');
  const criado = srv.estado();
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, PROPS_NOVA);
  const puts = pedidas.filter((p) => p.metodo === 'PUT');
  assert.equal(puts.length, 1);
  assert.deepEqual((puts[0].corpo as Record<string, unknown>).estadoEsperado, criado, 'o PUT leva o estado do rascunho criado');
  assert.equal(srv.s.rascunho?.nome, 'Bia (outra aba)', 'o rascunho da outra aba fica');
  conferirQuadro(arvore, 'Bia 2', 'PUT complementar');
});

test('r4 P2: 404 na releitura depois de gravação confirmada mantém o link e oferece "Tentar de novo"; só o 404 da abertura é "inexistente"', async () => {
  // a) Novo → publicar → GET 404 → GET 200.
  {
    const srv = servidorR4('VAZIO');
    let leituras = 0;
    const rotas = (u: URL, init?: RequestInit) => {
      if (u.pathname === `${API}/${ID}` && (init?.method ?? 'GET') === 'GET' && ++leituras === 1) return Promise.resolve(falha(404, 'PROPOSTA_NAO_ENCONTRADA', 'x'));
      return srv.rotas(u, init);
    };
    const { tela } = carregarEditor(rotas, { gestao: true });
    let arvore = await preencherNova(tela);
    arvore = await conferir(tela, PROPS_NOVA);
    await clicar(arvore, 'Publicar proposta');
    arvore = await assentar(tela, PROPS_NOVA);
    assert.equal(linkNaTela(arvore), `${ENDERECO}/proposta#T-1`, 'o link continua visível');
    assert.ok(elementos(arvore).find((e) => 'data-falha-leitura' in e.props), 'falha de leitura, não "inexistente"');
    assert.ok(achar(arvore, 'button', 'Tentar de novo'));
    assert.equal(achar(arvore, 'button', 'Publicar revisão').props.disabled, true);
    await clicar(arvore, 'Tentar de novo');
    arvore = await assentar(tela, PROPS_NOVA);
    assert.equal(linkNaTela(arvore), `${ENDERECO}/proposta#T-1`);
    assert.equal(talvez(arvore, 'button', 'Tentar de novo'), undefined);
    arvore = await liberadaComPrevia(tela, PROPS_NOVA, 'Publicar revisão');
    assert.deepEqual(travados(arvore), [false, false, false, false]);
  }
  // b) Proposta aberta pela lista → revisar → GET 404 → GET 200.
  {
    const srv = servidorR4('EMITIDA');
    let leituras = 0;
    const rotas = (u: URL, init?: RequestInit) => {
      if (u.pathname === `${API}/${ID}` && (init?.method ?? 'GET') === 'GET' && ++leituras === 2) return Promise.resolve(falha(404, 'PROPOSTA_NAO_ENCONTRADA', 'x'));
      return srv.rotas(u, init);
    };
    const { tela } = carregarEditor(rotas, { gestao: true });
    let arvore = await assentar(tela, PROPS_ID);
    campo(arvore, 'Nome de referência').onChange({ target: { value: 'Festa v2' } });
    arvore = await assentar(tela, PROPS_ID);
    arvore = await conferir(tela, PROPS_ID);
    await clicar(arvore, 'Publicar revisão');
    arvore = await assentar(tela, PROPS_ID);
    assert.ok(achar(arvore, 'button', 'Tentar de novo'));
    assert.doesNotMatch(texto(arvore), /^Proposta não encontrada\.$/m);
    await clicar(arvore, 'Tentar de novo');
    arvore = await assentar(tela, PROPS_ID);
    assert.equal(campo(arvore, 'Nome de referência').valor, 'Festa v2');
    arvore = await liberadaComPrevia(tela, PROPS_ID, 'Publicar revisão');
  }
  // c) 404 na abertura: inexistente, sem "Tentar de novo".
  {
    const { tela } = carregarEditor((u) => (u.pathname === `${API}/${ID}` ? Promise.resolve(falha(404, 'PROPOSTA_NAO_ENCONTRADA', 'x')) : undefined), { gestao: true });
    const arvore = await assentar(tela, PROPS_ID);
    assert.match(texto(arvore), /Proposta não encontrada\./);
    assert.equal(talvez(arvore, 'button', 'Tentar de novo'), undefined);
  }
});

test('r4 P3: segunda rotação com resposta perdida depois de uma bem-sucedida: o link anterior sai da área de cópia', async () => {
  const perdas: Array<[string, () => Response]> = [['corpo vazio', () => new Response('', { status: 200 })], ['502', () => Response.json({ ok: false }, { status: 502 })]];
  for (const [nome, perdida] of perdas) {
    const srv = servidorR4('EMITIDA');
    let rotacoes = 0;
    const rotas = (u: URL, init?: RequestInit) => {
      const r = srv.rotas(u, init);
      if (u.pathname === `${API}/${ID}/novo-link` && ++rotacoes === 2) return r!.then(() => perdida());
      return r;
    };
    const { tela, pedidas } = carregarEditor(rotas, { gestao: true, confirmar: true });
    let arvore = await assentar(tela, PROPS_ID);
    await clicar(arvore, 'Gerar novo link');
    arvore = await assentar(tela, PROPS_ID);
    assert.equal(linkNaTela(arvore), `${ENDERECO}/proposta#T-1`, `${nome}: 1ª rotação`);
    await clicar(arvore, 'Gerar novo link');
    arvore = await assentar(tela, PROPS_ID);
    assert.equal(srv.s.token, 'T-2', `${nome}: o servidor trocou o link`);
    assert.equal(elementos(arvore).find((e) => 'data-link-unico' in e.props), undefined, `${nome}: o link anterior saiu da área de cópia`);
    assert.equal(elementos(arvore).some((e) => Object.values(e.props).some((v) => typeof v === 'string' && v.includes('#T-1'))), false);
    assert.match(texto(arvore), /gere de novo para receber um link válido/);
    assert.equal(achar(arvore, 'button', 'Gerar novo link').props.disabled, false);
    // r5: a rotação perdida mudou a geração no servidor; gerar de novo a partir da tela antiga = 409 e o quadro (nada gravado).
    await clicar(arvore, 'Gerar novo link');
    arvore = await assentar(tela, PROPS_ID);
    assert.equal(srv.s.token, 'T-2', `${nome}: a terceira tentativa não troca o link`);
    assert.ok(conflitoDe(arvore), `${nome}: quadro`);
    await clicar(arvore, 'Abrir a versão atual');
    arvore = await assentar(tela, PROPS_ID);
    await clicar(arvore, 'Gerar novo link');
    arvore = await assentar(tela, PROPS_ID);
    assert.equal(linkNaTela(arvore), `${ENDERECO}/proposta#T-3`, `${nome}: nova geração mostra o link válido`);
    const geracoes = pedidas.filter((p) => p.url.endsWith('/novo-link')).map((p) => ((p.corpo as Record<string, unknown>).estadoEsperado as EstadoT).geracaoLink);
    assert.deepEqual(geracoes, [marca(0x500), marca(0x501), marca(0x501), marca(0x502)], 'cada rotação leva a geração que a tela viu');
  }
});

// ------------------------------------------------------------------------------------------------------------------
// Etapa 3 r5 (Astra r4): geração do link no estado; link preso à geração; Novo com conflito e situação terminal.

test('r5 P1: a rotação muda a geração do link; quem não viu a rotação recebe o quadro (salvar e publicar revisão)', async () => {
  for (const botao of ['Salvar rascunho', 'Publicar revisão']) {
    const srv = servidorR4('EMITIDA');
    const ana = carregarEditor(srv.rotas, { gestao: true });
    let arvore = await assentar(ana.tela, PROPS_ID);
    const lido = srv.estado();
    assert.match(String(lido.geracaoLink), /^[0-9a-f]{64}$/);
    campo(arvore, 'Nome de referência').onChange({ target: { value: 'Festa (Ana)' } });
    arvore = await assentar(ana.tela, PROPS_ID);
    srv.outraRotaciona();
    assert.notEqual(srv.estado().geracaoLink, lido.geracaoLink, 'a rotação muda só a geração');
    assert.deepEqual({ ...srv.estado(), geracaoLink: null }, { ...lido, geracaoLink: null });
    const antes = srv.retrato();
    if (botao.startsWith('Publicar')) arvore = await conferir(ana.tela, PROPS_ID);
    await clicar(arvore, botao);
    arvore = await assentar(ana.tela, PROPS_ID);
    assert.equal(srv.s.recusadas, 1, `${botao}: 409`);
    assert.equal(srv.retrato(), antes, `${botao}: nada gravado`);
    conferirQuadro(arvore, 'Festa (Ana)', botao);
  }
});

test('r5 P3: o link da tela fica preso à geração que o emitiu: some com detalhe de outra geração; fica com a mesma geração ou leitura que falhou', async () => {
  const srv = servidorR4('EMITIDA');
  let falharLeitura = false;
  const rotas = (u: URL, init?: RequestInit) => {
    if (falharLeitura && u.pathname === `${API}/${ID}` && (init?.method ?? 'GET') === 'GET') { falharLeitura = false; return Promise.resolve(falha(500, 'ERRO_INTERNO', 'x')); }
    return srv.rotas(u, init);
  };
  const ana = carregarEditor(rotas, { gestao: true, confirmar: true });
  let arvore = await assentar(ana.tela, PROPS_ID);
  await clicar(arvore, 'Gerar novo link');
  arvore = await assentar(ana.tela, PROPS_ID);
  assert.equal(linkNaTela(arvore), `${ENDERECO}/proposta#T-1`, 'Ana tem o link na tela');
  // Mesma geração: salvar o rascunho relê o detalhe e o link continua.
  campo(arvore, 'Nome de referência').onChange({ target: { value: 'Festa (Ana)' } });
  arvore = await assentar(ana.tela, PROPS_ID);
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(ana.tela, PROPS_ID);
  assert.match(texto(arvore), /Rascunho salvo\./);
  assert.equal(linkNaTela(arvore), `${ENDERECO}/proposta#T-1`, 'mesma geração: o link continua');
  // Beto gera outro link. Ana salva: 409 e o quadro.
  srv.outraRotaciona();
  campo(arvore, 'Nome de referência').onChange({ target: { value: 'Festa (Ana 2)' } });
  arvore = await assentar(ana.tela, PROPS_ID);
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(ana.tela, PROPS_ID);
  conferirQuadro(arvore, 'Festa (Ana 2)', 'Ana depois da rotação de Beto');
  // A releitura pedida falha: nada confirmado, o link continua.
  falharLeitura = true;
  await clicar(arvore, 'Abrir a versão atual');
  arvore = await assentar(ana.tela, PROPS_ID);
  assert.ok(elementos(arvore).find((e) => 'data-falha-leitura' in e.props), 'falha de leitura');
  assert.equal(linkNaTela(arvore), `${ENDERECO}/proposta#T-1`, 'leitura que falhou: o link continua');
  // A releitura confirma outra geração: o link de Ana sai da área de cópia.
  await clicar(arvore, 'Tentar de novo');
  arvore = await assentar(ana.tela, PROPS_ID);
  assert.equal(conflitoDe(arvore), undefined);
  assert.equal(elementos(arvore).find((e) => 'data-link-unico' in e.props), undefined, 'outra geração: o link antigo saiu');
  assert.equal(elementos(arvore).some((e) => Object.values(e.props).some((v) => typeof v === 'string' && v.includes('#T-1'))), false);
  assert.equal(achar(arvore, 'button', 'Gerar novo link').props.disabled, false);
});

test('r5 P3: Novo com o quadro aberto; a leitura seguinte acha a proposta CANCELADA: quadro e formulário travado até o clique, resumo só depois', async () => {
  const srv = servidorR4('VAZIO');
  srv.s.perderCriacao = 1;
  const { tela, pedidas } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await preencherNova(tela, 'Bia');
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, PROPS_NOVA);
  assert.match(texto(arvore), /Não foi possível concluir agora/);
  // A outra aba cancela o rascunho criado; a repetição da criação devolve o estado CANCELADA.
  srv.outraCancela();
  await clicar(arvore, 'Salvar rascunho');
  arvore = await assentar(tela, PROPS_NOVA);
  // A leitura do detalhe (que acompanha a proposta assumida) já chegou com CANCELADA.
  assert.ok(pedidas.some((p) => p.metodo === 'GET' && p.url === `${API}/${ID}`), 'a leitura de acompanhamento aconteceu');
  conferirQuadro(arvore, 'Bia', 'Novo com conflito e proposta cancelada');
  assert.equal(elementos(arvore).some((e) => 'data-historico' in e.props), false);
  assert.doesNotMatch(texto(arvore), /Esta proposta foi cancelada\. Ela fica só para consulta\./);
  const escritas = pedidas.filter((p) => p.metodo !== 'GET' && p.url.startsWith(API));
  assert.deepEqual(escritas.map((p) => `${p.metodo} ${p.url}`), [`POST ${API}`, `POST ${API}`], 'só as duas criações');
  // Só depois do clique: o resumo terminal.
  await clicar(arvore, 'Abrir a versão atual');
  arvore = await assentar(tela, PROPS_NOVA);
  assert.equal(conflitoDe(arvore), undefined);
  assert.match(texto(arvore), /Esta proposta foi cancelada\. Ela fica só para consulta\./);
  assert.equal(elementos(arvore).some((e) => e.type === 'fieldset'), false, 'sem formulário');
});

// ------------------------------------------------------------------------------------------------------------------
// Etapa 5: proposta concluída — "Revisar condições" (Gestão), Equipe só consulta, estados bloqueados com caminho,
// conflito e recusa no meio, e a situação do pedido na lista.

const FECH = 'dddddddd-0000-4000-8000-000000000001';
const CONTRATO = 'eeeeeeee-0000-4000-8000-000000000001';
const FESTA = 'abababab-0000-4000-8000-000000000001';
const pedidoDe = (situacao: string, extra: Record<string, unknown> = {}) => ({ situacao, fechamentoId: FECH, fechamentoStatus: 'AGUARDANDO_CONTRATO', contratoId: null, festaId: null, ...extra });

/** Servidor da concluída: GET do detalhe, prévia e revisar-concluida (com a situação do pedido mutável). */
function servidorConcluida(opcoes: { unidades?: boolean; pedido?: Record<string, unknown>; rascunho?: Record<string, unknown>;
  salaoEfetivo?: Record<string, unknown>; salaoVigente?: Record<string, unknown> } = {}) {
  const s = {
    pedido: opcoes.pedido ?? pedidoDe('REVISAVEL'),
    vigente: { id: V1, conteudo: conteudo({ ...(opcoes.unidades ? { unidade: { id: F1, nome: 'Filial Norte' } } : {}), ...(opcoes.salaoVigente ? { salao: opcoes.salaoVigente } : {}) }) },
    numero: 1, revisoes: [] as Array<Record<string, unknown>>, recusa: null as Response | null, buffet: 'LIMPO',
    // r2: leituras do detalhe que falham (contador) e as rotas de prévia pedidas.
    falharLeituras: 0, leituras: 0, previas: [] as string[],
    // r3: assinatura da prévia e a resposta de CONDICOES_MUDARAM (uma vez) no próximo POST.
    assinatura: ASSINATURA, condicoesMudaram: null as Record<string, unknown> | null,
  };
  const estado = () => estadoDe('CONCLUIDA', { versaoVigenteId: s.vigente.id, geracaoLink: GERACAO_FIXA });
  const rotas = (u: URL, init?: RequestInit) => {
    if (u.pathname === `${API}/${ID}` && (init?.method ?? 'GET') === 'GET') {
      s.leituras += 1;
      if (s.falharLeituras > 0) { s.falharLeituras -= 1; return Promise.resolve(falha(500, 'ERRO_INTERNO', 'Falha temporária.')); }
      return Promise.resolve(ok(detalhe('CONCLUIDA', { fechamentoId: FECH, pedido: s.pedido, estado: estado(), ...(opcoes.rascunho ? { rascunho: opcoes.rascunho } : {}),
        ...(opcoes.salaoEfetivo ? { salaoEfetivo: opcoes.salaoEfetivo } : {}),
        vigente: { id: s.vigente.id, numero: s.numero, validaAte: s.vigente.conteudo.validaAte, motivoInterno: 'Cliente antiga', conteudo: s.vigente.conteudo } })));
    }
    if (u.pathname === `${API}/previa` || u.pathname === `${API}/${ID}/previa-revisao-concluida`) {
      s.previas.push(u.pathname);
      const corpo = JSON.parse(String(init?.body));
      return Promise.resolve(ok({ horario: { situacao: 'LIVRE', mensagem: null }, assinaturaCondicoes: s.assinatura, conteudo: conteudo({
        unidade: s.vigente.conteudo.unidade, convidados: { reais: Number(corpo.convidados), minimoFaturavel: Number(corpo.convidados), faturados: Number(corpo.convidados) },
        composicao: { ...conteudo().composicao, faturados: Number(corpo.convidados), valorContratoCentavos: 400000 },
      }) }));
    }
    if (u.pathname === `${API}/${ID}/revisar-concluida`) {
      const corpo = JSON.parse(String(init?.body));
      s.revisoes.push(corpo);
      if (s.recusa) return Promise.resolve(s.recusa);
      if (JSON.stringify(corpo.estadoEsperado) !== JSON.stringify(estado())) return Promise.resolve(falha(409, 'PROPOSTA_ALTERADA', 'A proposta mudou.'));
      if (s.condicoesMudaram) {
        const previa = s.condicoesMudaram;
        s.condicoesMudaram = null;
        s.assinatura = String(previa.assinaturaCondicoes);
        return Promise.resolve(Response.json({ ok: false, codigo: 'CONDICOES_MUDARAM', erro: 'As condições mudaram desde a prévia.', detalhes: { previa } }, { status: 409 }));
      }
      if (corpo.assinaturaCondicoes !== s.assinatura) return Promise.resolve(falha(409, 'CONDICOES_MUDARAM', 'assinatura antiga'));
      s.numero += 1;
      s.vigente = { id: V2, conteudo: conteudo({ unidade: s.vigente.conteudo.unidade, convidados: { reais: Number(corpo.convidados), minimoFaturavel: Number(corpo.convidados), faturados: Number(corpo.convidados) } }) };
      return Promise.resolve(ok({ propostaId: ID, versaoId: V2, numero: s.numero, conteudoHash: 'h', situacao: 'CONCLUIDA', fechamentoId: FECH, buffet: s.buffet, repetida: false, estado: estado() }));
    }
    if (opcoes.unidades && u.pathname === '/api/admin/disponibilidade') {
      return Promise.resolve(Response.json({
        regime: null, unidades: [{ id: F1, nome: 'Filial Norte' }, { id: 'ffffffff-0000-4000-8000-000000000002', nome: 'Filial Sul' }], pacotes: [{ id: 'POCKET', nome: 'Pocket' }],
        dias: [{ data: '2026-12-20', periodos: [{ configuracaoId: 'cfg', nome: 'Tarde', codigo: 'TURNO_1', horarios: [{ inicio: '14:00', fim: '18:00', ajusteMinutos: 0, status: 'DISPONIVEL' }] }] }],
      }));
    }
    return undefined;
  };
  return { s, rotas, estado };
}

const quadroConcluidaDe = (arvore: unknown) => elementos(arvore).find((e) => 'data-concluida' in e.props);
const escritasDe = (pedidas: Array<{ url: string; metodo: string; corpo: unknown }>) => pedidas.filter((p) => p.metodo !== 'GET' && p.url.startsWith(API) && !p.url.endsWith('/previa') && !p.url.endsWith('/previa-revisao-concluida'));

test('Etapa 5: Gestão entra em "Revisar condições": aviso, unidade e nome travados, diferença na prévia, POST revisar-concluida e aviso do buffet', async () => {
  const srv = servidorConcluida({ unidades: true });
  const { tela, pedidas } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  // Consulta: sem formulário, com a situação do pedido e o botão.
  assert.equal(elementos(arvore).some((e) => e.type === 'fieldset'), false, 'concluída abre em consulta');
  const quadro = quadroConcluidaDe(arvore);
  assert.ok(quadro);
  assert.equal(quadro.props['data-situacao-pedido'], 'REVISAVEL');
  assert.match(texto(quadro), /Situação do pedido: Aguardando contrato\./);
  assert.equal(elementos(quadro).find((e) => 'data-caminho-pedido' in e.props)?.props.href, `/admin/fechamentos/${FECH}/revisao`);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  const aviso = elementos(arvore).find((e) => 'data-revisar-condicoes' in e.props);
  assert.ok(aviso, 'aviso do modo');
  assert.match(texto(aviso), /link dela continua como concluído/);
  assert.match(texto(aviso), /unidade e o nome de referência não mudam/);
  assert.equal(campo(arvore, 'Nome de referência').elemento.props.readOnly, true, 'nome travado');
  const unidade = campo(arvore, 'Unidade');
  assert.equal(unidade.elemento.props.disabled, true, 'unidade travada');
  assert.equal(unidade.valor, F1);
  assert.equal(talvez(arvore, 'button', 'Salvar rascunho'), undefined, 'sem rascunho no modo');
  assert.equal(talvez(arvore, 'button', 'Cancelar proposta'), undefined);
  assert.equal(talvez(arvore, 'button', 'Gerar novo link'), undefined);
  campo(arvore, 'Convidados reais').onChange({ target: { value: '30' } });
  arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Ver prévia');
  arvore = await assentar(tela, PROPS_ID);
  const dif = elementos(arvore).find((e) => 'data-diferenca' in e.props);
  assert.deepEqual(srv.s.previas, [`${API}/${ID}/previa-revisao-concluida`], 'r2: a prévia da concluída usa a rota de contexto');
  assert.ok(dif, 'diferença na prévia');
  assert.match(texto(dif), /O que muda no pedido/);
  assert.match(texto(dif), /Convidados: 20 → 30/);
  assert.match(texto(dif), /Valor do contrato: R\$\s?2\.850,00 → R\$\s?4\.000,00/);
  arvore = await conferir(tela, PROPS_ID);
  await clicar(arvore, 'Aplicar a revisão ao pedido');
  arvore = await assentar(tela, PROPS_ID);
  const escritas = escritasDe(pedidas);
  assert.deepEqual(escritas.map((p) => p.url), [`${API}/${ID}/revisar-concluida`]);
  const corpo = escritas[0].corpo as Record<string, unknown>;
  assert.deepEqual(corpo.estadoEsperado, estadoDe('CONCLUIDA', { versaoVigenteId: V1, geracaoLink: GERACAO_FIXA }));
  assert.equal(corpo.unidadeId, F1, 'a unidade vai igual');
  assert.equal(corpo.nomeReferencia, 'Festa da Bia');
  assert.match(String(corpo.chavePublicacao), /^pub-/);
  assert.equal(corpo.convidados, 30);
  assert.match(texto(arvore), /Condições revisadas\. O pedido foi atualizado e o link da cliente continua como concluído\. As escolhas do buffet não valem para as novas condições e voltaram a pendente\./);
  assert.equal(elementos(arvore).some((e) => e.type === 'fieldset'), false, 'volta à consulta');
  assert.match(texto(arvore), /Situação: Concluída/);
});

test('Etapa 5: buffet preservado e "Sair sem revisar" não grava nada', async () => {
  const srv = servidorConcluida();
  srv.s.buffet = 'PRESERVADO';
  const { tela, pedidas } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  campo(arvore, 'Convidados reais').onChange({ target: { value: '99' } });
  arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Sair sem revisar');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(elementos(arvore).some((e) => e.type === 'fieldset'), false);
  assert.equal(escritasDe(pedidas).length, 0, 'sair não grava');
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(campo(arvore, 'Convidados reais').valor, '20', 'o digitado antes de sair foi descartado');
  arvore = await conferir(tela, PROPS_ID);
  await clicar(arvore, 'Aplicar a revisão ao pedido');
  arvore = await assentar(tela, PROPS_ID);
  assert.match(texto(arvore), /As escolhas do buffet da cliente continuam valendo\./);
});

test('Etapa 5: Equipe só consulta a concluída revisável ("feita pela Gestão"), sem botão nem formulário', async () => {
  const srv = servidorConcluida();
  const { tela, pedidas } = carregarEditor(srv.rotas, { gestao: false });
  const arvore = await assentar(tela, PROPS_ID);
  assert.equal(talvez(arvore, 'button', 'Revisar condições'), undefined);
  assert.ok(elementos(arvore).some((e) => 'data-revisao-gestao' in e.props));
  assert.match(texto(arvore), /A revisão das condições é feita pela Gestão\./);
  assert.equal(elementos(arvore).some((e) => e.type === 'fieldset'), false);
  assert.equal(escritasDe(pedidas).length, 0);
});

test('Etapa 5: estados bloqueados explicam e levam ao caminho (pedido, contrato, festa); sem "Revisar condições"', async () => {
  const casos: Array<{ pedido: Record<string, unknown>; rotulo: RegExp; explica: RegExp; caminho: [string, string] | null }> = [
    { pedido: pedidoDe('PRE_RESERVA_EM_CURSO'), rotulo: /Pré-reserva em andamento/, explica: /trate pelo pedido/, caminho: ['Abrir o pedido', `/admin/fechamentos/${FECH}/revisao`] },
    { pedido: pedidoDe('CONTRATO_EMITIDO', { contratoId: CONTRATO, seloContrato: { texto: 'Falta o buffet assinar', tom: 'info' } }), rotulo: /Situação do pedido: Falta o buffet assinar./, explica: /tela do contrato/, caminho: ['Abrir o contrato', `/admin/contratos?contratoId=${CONTRATO}`] },
    { pedido: pedidoDe('CONTRATO_EM_ASSINATURA', { contratoId: CONTRATO, seloContrato: { texto: 'Falta a cliente assinar', tom: 'info' } }), rotulo: /Situação do pedido: Falta a cliente assinar./, explica: /está em assinatura/, caminho: ['Abrir o contrato', `/admin/contratos?contratoId=${CONTRATO}`] },
    { pedido: pedidoDe('CONTRATO_ASSINADO', { contratoId: CONTRATO, festaId: FESTA, seloContrato: { texto: 'Assinado', tom: 'ok' } }), rotulo: /Situação do pedido: Assinado./, explica: /seguem pela festa/, caminho: ['Abrir a festa', `/admin/festas/${FESTA}`] },
    // Resposta sem o selo (servidor anterior): o texto próprio da situação continua.
    { pedido: pedidoDe('CONTRATO_EM_ASSINATURA', { contratoId: CONTRATO }), rotulo: /Situação do pedido: Contrato em assinatura./, explica: /está em assinatura/, caminho: ['Abrir o contrato', `/admin/contratos?contratoId=${CONTRATO}`] },
    { pedido: pedidoDe('CANCELADO', { fechamentoStatus: 'CANCELADO' }), rotulo: /Pedido cancelado/, explica: /foi cancelado/, caminho: ['Abrir o pedido', `/admin/fechamentos/${FECH}/revisao`] },
    // Astra r1 P2: contrato cancelado mostra o selo da lista de contratos; pedido cancelado com contrato ativo não mostra "Assinado".
    { pedido: pedidoDe('CANCELADO', { contratoId: CONTRATO, seloContrato: { texto: 'Cancelado', tom: 'neutro' } }), rotulo: /Situação do pedido: Cancelado\./, explica: /foi cancelado/, caminho: ['Abrir o pedido', `/admin/fechamentos/${FECH}/revisao`] },
    { pedido: pedidoDe('CANCELADO', { fechamentoStatus: 'CANCELADO', contratoId: CONTRATO, seloContrato: { texto: 'Assinado', tom: 'ok' } }), rotulo: /Situação do pedido: Pedido cancelado\./, explica: /foi cancelado/, caminho: ['Abrir o pedido', `/admin/fechamentos/${FECH}/revisao`] },
  ];
  for (const c of casos) {
    for (const gestao of [true, false]) {
      const srv = servidorConcluida({ pedido: c.pedido });
      const { tela } = carregarEditor(srv.rotas, { gestao });
      const arvore = await assentar(tela, PROPS_ID);
      const quadro = quadroConcluidaDe(arvore);
      assert.ok(quadro, `${c.pedido.situacao}`);
      assert.match(texto(quadro), c.rotulo);
      assert.match(texto(quadro), c.explica);
      assert.equal(talvez(arvore, 'button', 'Revisar condições'), undefined, `${c.pedido.situacao}: sem revisão`);
      assert.equal(elementos(arvore).some((e) => 'data-revisao-gestao' in e.props), false);
      const link = elementos(quadro).find((e) => 'data-caminho-pedido' in e.props);
      assert.deepEqual(link ? [texto(link), link.props.href] : null, c.caminho, `${c.pedido.situacao}: caminho`);
    }
  }
});

test('Etapa 5: pedido bloqueado no meio (REVISAO_POS_CONCLUSAO_BLOQUEADA) sai do modo, mostra o motivo e o caminho do contrato', async () => {
  const srv = servidorConcluida();
  const { tela } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  // Outra pessoa gera o contrato.
  srv.s.pedido = pedidoDe('CONTRATO_EMITIDO', { contratoId: CONTRATO });
  srv.s.recusa = Response.json({ ok: false, codigo: 'REVISAO_POS_CONCLUSAO_BLOQUEADA', erro: 'O contrato deste pedido já foi gerado.', detalhes: { situacaoFechamento: 'CONTRATO_EMITIDO', fechamentoId: FECH, contratoId: CONTRATO, festaId: null } }, { status: 409 });
  arvore = await conferir(tela, PROPS_ID);
  await clicar(arvore, 'Aplicar a revisão ao pedido');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(srv.s.revisoes.length, 1);
  assert.equal(elementos(arvore).some((e) => e.type === 'fieldset'), false, 'saiu do modo');
  assert.match(texto(arvore), /O contrato deste pedido já foi gerado\./);
  assert.equal(elementos(arvore).find((e) => 'data-caminho-pedido' in e.props)?.props.href, `/admin/contratos?contratoId=${CONTRATO}`);
  assert.equal(talvez(arvore, 'button', 'Revisar condições'), undefined);
  assert.equal(srv.s.numero, 1, 'nada gravado');
});

test('Etapa 5: conflito na revisão da concluída abre "Abrir a versão atual"; depois, a revisão parte da versão nova', async () => {
  const srv = servidorConcluida();
  const { tela, pedidas } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  campo(arvore, 'Convidados reais').onChange({ target: { value: '25' } });
  arvore = await assentar(tela, PROPS_ID);
  // Outra aba revisou: versão vigente nova.
  srv.s.vigente = { id: V2, conteudo: conteudo({ convidados: { reais: 40, minimoFaturavel: 40, faturados: 40 } }) };
  srv.s.numero = 2;
  arvore = await conferir(tela, PROPS_ID);
  await clicar(arvore, 'Aplicar a revisão ao pedido');
  arvore = await assentar(tela, PROPS_ID);
  const quadro = conflitoDe(arvore);
  assert.ok(quadro, 'quadro do conflito');
  assert.deepEqual(elementos(quadro).filter((e) => e.type === 'button').map((b) => texto(b)), ['Abrir a versão atual']);
  assert.equal(campo(arvore, 'Convidados reais').valor, '25', 'o digitado continua visível');
  assert.equal(srv.s.numero, 2, 'nada gravado por cima');
  await clicar(arvore, 'Abrir a versão atual');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(conflitoDe(arvore), undefined);
  // Continua no modo, com a versão atual aplicada; a revisão seguinte leva o estado novo.
  assert.ok(elementos(arvore).some((e) => 'data-revisar-condicoes' in e.props), 'continua em "Revisar condições"');
  assert.equal(campo(arvore, 'Convidados reais').valor, '40', 'formulário da versão atual');
  arvore = await conferir(tela, PROPS_ID);
  await clicar(arvore, 'Aplicar a revisão ao pedido');
  arvore = await assentar(tela, PROPS_ID);
  const ultima = escritasDe(pedidas).at(-1)!;
  assert.equal((ultima.corpo as { estadoEsperado: { versaoVigenteId: string } }).estadoEsperado.versaoVigenteId, V2);
  assert.match(texto(arvore), /Condições revisadas\./);
});

test('Etapa 5: lista mostra a situação do pedido só nas concluídas', async () => {
  const itens = [
    { id: 'cccccccc-0000-4000-8000-000000000101', situacao: 'CONCLUIDA', pedido: pedidoDe('REVISAVEL') },
    { id: 'cccccccc-0000-4000-8000-000000000102', situacao: 'CONCLUIDA', pedido: pedidoDe('CONTRATO_ASSINADO', { contratoId: CONTRATO, seloContrato: { texto: 'Assinado', tom: 'ok' } }) },
    { id: 'cccccccc-0000-4000-8000-000000000104', situacao: 'CONCLUIDA', pedido: pedidoDe('CONTRATO_EM_ASSINATURA', { contratoId: CONTRATO, seloContrato: { texto: 'Falta liberar para a cliente', tom: 'info' } }) },
    { id: 'cccccccc-0000-4000-8000-000000000103', situacao: 'EMITIDA', pedido: null },
  ].map((p, i) => ({ ...p, nomeReferencia: `Festa ${i}`, data: '2026-12-20', inicio: '14:00', fim: '18:00', unidade: null, salao: null,
    pacote: { nome: 'Pocket' }, convidados: 20, valorContratoCentavos: 100000, validaAte: '2026-12-15T12:00:00.000Z' }));
  const adminFetch: Fetch = async (url) => (new URL(url, 'http://localhost').pathname === '/api/admin/disponibilidade' ? Response.json({ unidades: [] }) : ok(itens));
  const tela = carregarComponente('components/admin/fechamentos-negociados/ListaNegociados.tsx', {
    'next/link': { default: (p: { children?: unknown }) => p.children ?? null },
    '@/lib/http/admin-fetch': { adminFetch },
    './PropostasDaData': propostasDaData(adminFetch),
    './mensagens': mensagens,
    './formulario': formulario,
    './pos-conclusao': posConclusao,
    '../revisao-fechamento.module.css': cssFalso,
  });
  const arvore = await assentar(tela, {});
  const situacoes = elementos(arvore).filter((e) => 'data-situacao-pedido' in e.props).map((e) => [e.props['data-situacao-pedido'], texto(e)]);
  assert.deepEqual(situacoes, [['REVISAVEL', 'PedidoAguardando contrato'], ['CONTRATO_ASSINADO', 'PedidoAssinado'], ['CONTRATO_EM_ASSINATURA', 'PedidoFalta liberar para a cliente']]);
});

// ------------------------------------------------------------------------------------------------------------------
// Etapa 5 r2 (Astra r1): rascunho anterior à conclusão, falha de leitura depois de sair/aplicar, conflito com uma só
// saída na tela inteira, bloqueio que some antes da releitura e a condição Pix na diferença.

/** Botões habilitados na tela inteira: sem `disabled` e fora de fieldset travado. */
function acoesHabilitadas(node: unknown, travado = false): string[] {
  if (Array.isArray(node)) return node.flatMap((n) => acoesHabilitadas(n, travado));
  if (!node || typeof node !== 'object') return [];
  const e = node as Elemento;
  const trava = travado || (e.type === 'fieldset' && e.props.disabled === true);
  const proprio = e.type === 'button' && !trava && e.props.disabled !== true ? [texto(e)] : [];
  return [...proprio, ...acoesHabilitadas(e.props?.children, trava)];
}

const RASCUNHO_ANTIGO = {
  id: 'cccccccc-0000-4000-8000-000000000009', numero: 2, versaoBaseId: V1, validaAte: '2026-12-15T12:00:00.000Z', motivoInterno: 'Rascunho de outra pessoa',
  conteudo: conteudo({ nomeReferencia: 'Nome do rascunho', convidados: { reais: 77, minimoFaturavel: 77, faturados: 77 }, cobranca: { modo: 'POR_CONVIDADO', centavos: 9900 } }),
};

test('r2 P1: concluída com rascunho anterior abre e revisa só a vigente; o rascunho não entra no formulário nem no POST', async () => {
  const srv = servidorConcluida({ rascunho: RASCUNHO_ANTIGO });
  const { tela, pedidas } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(campo(arvore, 'Nome de referência').valor, 'Festa da Bia', 'nome da vigente');
  assert.equal(campo(arvore, 'Convidados reais').valor, '20', 'convidados da vigente');
  campo(arvore, 'Convidados reais').onChange({ target: { value: '30' } });
  arvore = await assentar(tela, PROPS_ID);
  arvore = await conferir(tela, PROPS_ID);
  await clicar(arvore, 'Aplicar a revisão ao pedido');
  arvore = await assentar(tela, PROPS_ID);
  const escritas = escritasDe(pedidas);
  assert.deepEqual(escritas.map((p) => p.url), [`${API}/${ID}/revisar-concluida`]);
  const corpo = escritas[0].corpo as Record<string, unknown>;
  assert.equal(corpo.nomeReferencia, 'Festa da Bia');
  assert.equal(corpo.convidados, 30);
  assert.deepEqual(corpo.cobranca, { modo: 'POR_CONVIDADO', valorPorConvidadoCentavos: 15000 }, 'preço da vigente, não o do rascunho');
  assert.equal(corpo.motivoInterno, 'Cliente antiga');
  assert.match(texto(arvore), /Condições revisadas\./);
});

test('r2 P2: a releitura falha depois de aplicar; "Tentar de novo" relê sem reenviar o POST', async () => {
  const srv = servidorConcluida();
  const { tela, pedidas } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  campo(arvore, 'Convidados reais').onChange({ target: { value: '30' } });
  arvore = await assentar(tela, PROPS_ID);
  srv.s.falharLeituras = 1;
  arvore = await conferir(tela, PROPS_ID);
  await clicar(arvore, 'Aplicar a revisão ao pedido');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(srv.s.revisoes.length, 1);
  const quadro = elementos(arvore).find((e) => 'data-falha-leitura' in e.props);
  assert.ok(quadro, 'falha de leitura visível na consulta');
  assert.match(texto(quadro), /Não foi possível carregar a proposta\./);
  assert.equal(achar(arvore, 'button', 'Revisar condições').props.disabled, true, 'revisar travado enquanto a leitura falha');
  assert.deepEqual(acoesHabilitadas(arvore), ['Tentar de novo']);
  const leituras = srv.s.leituras;
  await clicar(arvore, 'Tentar de novo');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(srv.s.leituras, leituras + 1, 'releu');
  assert.equal(escritasDe(pedidas).length, 1, 'sem novo POST');
  assert.equal(elementos(arvore).some((e) => 'data-falha-leitura' in e.props), false);
  assert.equal(achar(arvore, 'button', 'Revisar condições').props.disabled, false);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(campo(arvore, 'Convidados reais').valor, '30', 'formulário da versão aplicada');
});

test('r2 P2: a releitura falha depois de "Sair sem revisar"; "Tentar de novo" relê e nada é gravado', async () => {
  const srv = servidorConcluida();
  const { tela, pedidas } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  campo(arvore, 'Convidados reais').onChange({ target: { value: '99' } });
  arvore = await assentar(tela, PROPS_ID);
  srv.s.falharLeituras = 1;
  await clicar(arvore, 'Sair sem revisar');
  arvore = await assentar(tela, PROPS_ID);
  assert.ok(elementos(arvore).some((e) => 'data-falha-leitura' in e.props), 'falha de leitura visível');
  assert.equal(achar(arvore, 'button', 'Revisar condições').props.disabled, true);
  await clicar(arvore, 'Tentar de novo');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(elementos(arvore).some((e) => 'data-falha-leitura' in e.props), false);
  assert.equal(escritasDe(pedidas).length, 0, 'nada gravado');
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(campo(arvore, 'Convidados reais').valor, '20', 'o digitado foi descartado');
});

test('r2 P3: com o conflito aberto, a única ação habilitada da tela inteira é "Abrir a versão atual"', async () => {
  const srv = servidorConcluida();
  const { tela } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  srv.s.vigente = { id: V2, conteudo: conteudo({ convidados: { reais: 40, minimoFaturavel: 40, faturados: 40 } }) };
  srv.s.numero = 2;
  arvore = await conferir(tela, PROPS_ID);
  await clicar(arvore, 'Aplicar a revisão ao pedido');
  arvore = await assentar(tela, PROPS_ID);
  assert.ok(conflitoDe(arvore));
  assert.equal(talvez(arvore, 'button', 'Sair sem revisar'), undefined, 'sem "Sair sem revisar" durante o conflito');
  assert.deepEqual(acoesHabilitadas(arvore), ['Abrir a versão atual']);
});

test('r2 P3: recusa REVISAO_POS_CONCLUSAO_BLOQUEADA com o pedido revisável de novo na releitura: sai do modo e o digitado não volta', async () => {
  const srv = servidorConcluida();
  const { tela } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  campo(arvore, 'Convidados reais').onChange({ target: { value: '33' } });
  arvore = await assentar(tela, PROPS_ID);
  // O comprovante em análise bloqueou a revisão; antes da releitura, a equipe o recusou e o pedido voltou a revisável.
  srv.s.recusa = Response.json({ ok: false, codigo: 'REVISAO_POS_CONCLUSAO_BLOQUEADA', erro: 'Há uma pré-reserva em andamento neste pedido.', detalhes: { situacaoFechamento: 'PRE_RESERVA_EM_CURSO', fechamentoId: FECH } }, { status: 409 });
  arvore = await conferir(tela, PROPS_ID);
  await clicar(arvore, 'Aplicar a revisão ao pedido');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(elementos(arvore).some((e) => e.type === 'fieldset'), false, 'saiu do modo');
  assert.match(texto(arvore), /Há uma pré-reserva em andamento neste pedido\./);
  assert.equal(achar(arvore, 'button', 'Revisar condições').props.disabled, false, 'pode revisar de novo');
  srv.s.recusa = null;
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(campo(arvore, 'Convidados reais').valor, '20', 'condições em vigor, não o digitado recusado');
});

test('r2 P3: a diferença mostra a condição Pix (entrada, parcelas) mesmo com o total igual', () => {
  const pixDe = (entrada: number, qtd: number, parcela: number) => ({ forma: 'PIX_PARCELADO', descontoPercentual: 0, condicaoPix: { entradaCentavos: entrada, quantidadeParcelas: qtd, parcelaCentavos: parcela } });
  const antes = conteudo({ pagamento: pixDe(100000, 2, 92500) }) as unknown as formulario.ConteudoCongelado;
  const depois = conteudo({ pagamento: pixDe(50000, 3, 78333) }) as unknown as formulario.ConteudoCongelado;
  const linhas = formulario.diferencaDasCondicoes(antes, depois);
  assert.equal(linhas.length, 1);
  assert.match(linhas[0], /^Condição Pix: entrada R\$\s?1\.000,00, 2 × R\$\s?925,00 → entrada R\$\s?500,00, 3 × R\$\s?783,33$/);
  const semPix = conteudo() as unknown as formulario.ConteudoCongelado;
  assert.match(formulario.diferencaDasCondicoes(semPix, antes).find((l) => l.startsWith('Condição Pix')) ?? '', /^Condição Pix: sem condição Pix → entrada/);
});

// ---------------------------------------------------------------------------------------------------------------------------
// r3 (Astra r2): publicar/aplicar só com a prévia do formulário atual; 409 CONDICOES_MUDARAM; salão da equipe; adicionais.

test('r3 P1: Publicar proposta só com a prévia do formulário atual; editar depois da prévia desabilita; a publicação leva a assinatura', async () => {
  const rotas = (u: URL, init?: RequestInit) => {
    if (u.pathname === API && init?.method === 'POST') return Promise.resolve(criadaOk(201));
    if (u.pathname === `${API}/${ID}/publicar`) return Promise.resolve(ok({ propostaId: ID, versaoId: V1, numero: 1, token: 'T-1', repetida: false, enderecoBuffet: ENDERECO, estado: estadoDe('EMITIDA') }));
    if (u.pathname === `${API}/${ID}`) return Promise.resolve(ok(detalhe('EMITIDA')));
    return undefined;
  };
  const { tela, pedidas } = carregarEditor(rotas, { gestao: true });
  let arvore = await preencherNova(tela);
  assert.equal(achar(arvore, 'button', 'Publicar proposta').props.disabled, true, 'sem prévia, desabilitado');
  assert.ok(elementos(arvore).some((e) => 'data-previa-pendente' in e.props), 'a tela diz que falta a prévia');
  arvore = await conferir(tela, PROPS_NOVA);
  assert.equal(achar(arvore, 'button', 'Publicar proposta').props.disabled, false, 'com a prévia, habilitado');
  assert.equal(elementos(arvore).some((e) => 'data-previa-pendente' in e.props), false);
  // Editar depois da prévia invalida a prévia e a assinatura.
  campo(arvore, 'Convidados reais').onChange({ target: { value: '25' } });
  arvore = await assentar(tela, PROPS_NOVA);
  assert.equal(achar(arvore, 'button', 'Publicar proposta').props.disabled, true, 'editar depois da prévia desabilita');
  assert.ok(elementos(arvore).some((e) => 'data-previa-pendente' in e.props));
  // Mesmo que o clique chegue (o teste chama onClick direto), nada é publicado sem a prévia.
  await clicar(arvore, 'Publicar proposta');
  arvore = await assentar(tela, PROPS_NOVA);
  assert.equal(pedidas.some((p) => p.url.endsWith('/publicar')), false, 'nenhum POST de publicação sem prévia');
  assert.match(texto(arvore), /Use "Ver prévia" e confira os valores antes de publicar./);
  arvore = await conferir(tela, PROPS_NOVA);
  await clicar(arvore, 'Publicar proposta');
  arvore = await assentar(tela, PROPS_ID);
  const pub = pedidas.filter((p) => p.url.endsWith('/publicar'));
  assert.equal(pub.length, 1);
  assert.equal((pub[0].corpo as Record<string, unknown>).assinaturaCondicoes, ASSINATURA, 'a publicação leva a assinatura da prévia');
  assert.equal((pub[0].corpo as Record<string, unknown>).convidados, 25, 'com o formulário conferido');
});

test('r3 P1: Publicar revisão (emitida): editar depois da prévia desabilita; a revisão leva a assinatura', async () => {
  const rotas = (u: URL) => {
    if (u.pathname === `${API}/${ID}/revisar`) return Promise.resolve(ok({ propostaId: ID, versaoId: V2, numero: 2, token: null, estado: estadoDe('EMITIDA', { versaoVigenteId: V2 }) }));
    if (u.pathname === `${API}/${ID}`) return Promise.resolve(ok(detalhe('EMITIDA')));
    return undefined;
  };
  const { tela, pedidas } = carregarEditor(rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  assert.equal(achar(arvore, 'button', 'Publicar revisão').props.disabled, true);
  arvore = await conferir(tela, PROPS_ID);
  assert.equal(achar(arvore, 'button', 'Publicar revisão').props.disabled, false);
  campo(arvore, 'Motivo interno').onChange({ target: { value: 'Outro motivo' } });
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(achar(arvore, 'button', 'Publicar revisão').props.disabled, true, 'editar depois da prévia desabilita');
  arvore = await conferir(tela, PROPS_ID);
  await clicar(arvore, 'Publicar revisão');
  await assentar(tela, PROPS_ID);
  const rev = pedidas.filter((p) => p.url.endsWith('/revisar'));
  assert.equal(rev.length, 1);
  assert.equal((rev[0].corpo as Record<string, unknown>).assinaturaCondicoes, ASSINATURA);
});

test('r3 P1: concluída — 409 CONDICOES_MUDARAM mostra os valores novos, nada aplicado; só o novo clique confirma, com a assinatura nova', async () => {
  const srv = servidorConcluida();
  const NOVA = marca(0xb0b);
  srv.s.condicoesMudaram = {
    horario: { situacao: 'LIVRE', mensagem: null }, assinaturaCondicoes: NOVA,
    conteudo: conteudo({ convidados: { reais: 30, minimoFaturavel: 30, faturados: 30 },
      composicao: { ...conteudo().composicao, faturados: 30, descontoPercentual: 10, valorContratoCentavos: 360000 },
      pagamento: { forma: 'PIX_AVISTA', descontoPercentual: 10, condicaoPix: null } }),
  };
  const { tela, pedidas } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(achar(arvore, 'button', 'Aplicar a revisão ao pedido').props.disabled, true, 'sem prévia, aplicar desabilitado');
  campo(arvore, 'Convidados reais').onChange({ target: { value: '30' } });
  arvore = await conferir(tela, PROPS_ID);
  assert.equal(achar(arvore, 'button', 'Aplicar a revisão ao pedido').props.disabled, false);
  campo(arvore, 'Convidados reais').onChange({ target: { value: '31' } });
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(achar(arvore, 'button', 'Aplicar a revisão ao pedido').props.disabled, true, 'editar depois da prévia desabilita aplicar');
  campo(arvore, 'Convidados reais').onChange({ target: { value: '30' } });
  arvore = await conferir(tela, PROPS_ID);
  await clicar(arvore, 'Aplicar a revisão ao pedido');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(srv.s.numero, 1, 'nada aplicado');
  assert.equal(srv.s.revisoes.length, 1);
  assert.equal(srv.s.revisoes[0].assinaturaCondicoes, ASSINATURA, 'o 1º POST levou a assinatura da prévia conferida');
  const quadro = elementos(arvore).find((e) => 'data-condicoes-mudaram' in e.props);
  assert.ok(quadro, 'quadro das condições que mudaram');
  assert.match(texto(quadro), /As condições mudaram desde a prévia/);
  assert.match(texto(quadro), /Nada foi gravado/);
  assert.match(texto(quadro), /Valor do contrato: R\$\s?4\.000,00 → R\$\s?3\.600,00/, 'os valores novos');
  assert.match(texto(quadro), /Forma de pagamento|Desconto/, 'o desconto que mudou');
  assert.equal(elementos(arvore).some((e) => e.type === 'fieldset'), true, 'continua no modo de revisão');
  const confirmar = achar(arvore, 'button', 'Confirmar os valores novos: aplicar a revisão ao pedido');
  assert.equal(confirmar.props.disabled, false, 'pede a confirmação nova');
  await clicar(arvore, 'Confirmar os valores novos: aplicar a revisão ao pedido');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(srv.s.revisoes.length, 2);
  assert.equal(srv.s.revisoes[1].assinaturaCondicoes, NOVA, 'a confirmação leva a assinatura nova');
  assert.equal(srv.s.numero, 2, 'aplicada depois da confirmação');
  assert.equal(elementos(arvore).some((e) => 'data-condicoes-mudaram' in e.props), false);
  assert.equal(escritasDe(pedidas).length, 2);
});

test('r3 P1: concluída — editar depois do 409 descarta os valores novos e volta a pedir a prévia', async () => {
  const srv = servidorConcluida();
  srv.s.condicoesMudaram = { horario: { situacao: 'LIVRE', mensagem: null }, assinaturaCondicoes: marca(0xc0c),
    conteudo: conteudo({ composicao: { ...conteudo().composicao, valorContratoCentavos: 390000 } }) };
  const { tela } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  campo(arvore, 'Convidados reais').onChange({ target: { value: '30' } });
  arvore = await conferir(tela, PROPS_ID);
  await clicar(arvore, 'Aplicar a revisão ao pedido');
  arvore = await assentar(tela, PROPS_ID);
  assert.ok(elementos(arvore).some((e) => 'data-condicoes-mudaram' in e.props));
  campo(arvore, 'Convidados reais').onChange({ target: { value: '32' } });
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(elementos(arvore).some((e) => 'data-condicoes-mudaram' in e.props), false, 'a edição descarta o quadro');
  assert.equal(achar(arvore, 'button', 'Aplicar a revisão ao pedido').props.disabled, true, 'e volta a pedir a prévia');
  assert.equal(srv.s.numero, 1);
});

test('r3 P2: salão atribuído pela equipe — mostrado na consulta e no editor, seletor travado, troca pela Agenda', async () => {
  const PEQUENO = { id: 'eeeeeeee-0000-4000-8000-00000000000a', nome: 'Pequeno' };
  const srv = servidorConcluida({ salaoVigente: PEQUENO, salaoEfetivo: { id: 'eeeeeeee-0000-4000-8000-00000000000b', nome: 'Médio', origem: 'EQUIPE' } });
  const { tela } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  const consulta = elementos(quadroConcluidaDe(arvore)).find((e) => 'data-salao-equipe' in e.props);
  assert.ok(consulta, 'salão do pedido na consulta');
  assert.match(texto(consulta), /Salão do pedido: Médio, atribuído pela equipe \(a troca é feita pela Agenda\)\./);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  const travado = elementos(arvore).find((e) => 'data-salao-travado' in e.props);
  assert.ok(travado, 'seletor do salão travado');
  assert.equal(travado.props.disabled, true);
  assert.equal(travado.props.value, 'eeeeeeee-0000-4000-8000-00000000000b', 'mostra o salão efetivo, não a preferência da proposta');
  assert.doesNotMatch(texto(travado), /Pequeno/);
  const nota = elementos(arvore).filter((e) => 'data-salao-equipe' in e.props).map(texto).join(' ');
  assert.match(nota, /Salão Médio, atribuído pela equipe\. Ele não muda por esta revisão; para trocar o salão, use a Agenda\./);
  const outros = elementos(arvore).filter((e) => e.type === 'select' && !('data-salao-travado' in e.props) && elementos(e).some((o) => o.type === 'option' && texto(o) === 'Pequeno'));
  assert.equal(outros.length, 0, 'sem seletor livre do salão');
});

test('r3 P2: salão da proposta (sem atribuição da equipe) não trava nada', async () => {
  const srv = servidorConcluida({ salaoEfetivo: { id: 'eeeeeeee-0000-4000-8000-00000000000a', nome: 'Pequeno', origem: 'PROPOSTA' } });
  const { tela } = carregarEditor(srv.rotas, { gestao: true });
  let arvore = await assentar(tela, PROPS_ID);
  assert.equal(elementos(arvore).some((e) => 'data-salao-equipe' in e.props), false);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, PROPS_ID);
  assert.equal(elementos(arvore).some((e) => 'data-salao-travado' in e.props || 'data-salao-equipe' in e.props), false);
});

test('r3 P3: a diferença compara adicionais pela identidade e mostra preço unitário e total, mesmo com o total igual', () => {
  const ad = (adicionalId: string, nome: string, quantidade: number, unit: number) =>
    ({ adicionalId, codigo: nome.toUpperCase(), nome, quantidade, quantidadeCobrada: quantidade, valorUnitarioCentavos: unit, valorTotalCentavos: quantidade * unit });
  const antes = conteudo({ adicionais: [ad('a1', 'Balões', 2, 10000), ad('a2', 'Mágico', 1, 30000)] }) as unknown as formulario.ConteudoCongelado;
  const depois = conteudo({ adicionais: [ad('a1', 'Balões', 2, 15000), ad('a2', 'Mágico', 1, 20000)] }) as unknown as formulario.ConteudoCongelado;
  const linhas = formulario.diferencaDasCondicoes(antes, depois);
  assert.equal(linhas.length, 2, 'os dois itens mudaram, embora o total (R$ 500,00) seja o mesmo');
  assert.match(linhas[0], /^Adicional Balões: 2 × R\$\s?100,00 = R\$\s?200,00 → 2 × R\$\s?150,00 = R\$\s?300,00$/);
  assert.match(linhas[1], /^Adicional Mágico: 1 × R\$\s?300,00 = R\$\s?300,00 → 1 × R\$\s?200,00 = R\$\s?200,00$/);
  // Mesmo nome e quantidade, outro adicional (identidade diferente): retirado e incluído.
  const outro = conteudo({ adicionais: [ad('a9', 'Balões', 2, 10000), ad('a2', 'Mágico', 1, 30000)] }) as unknown as formulario.ConteudoCongelado;
  const troca = formulario.diferencaDasCondicoes(antes, outro);
  assert.equal(troca.length, 2);
  assert.match(troca.join('\n'), /Adicional Balões: 2 × R\$\s?100,00 = R\$\s?200,00 → retirado/);
  assert.match(troca.join('\n'), /Adicional Balões: não incluído → 2 × R\$\s?100,00 = R\$\s?200,00/);
  assert.deepEqual(formulario.diferencaDasCondicoes(antes, antes), [], 'sem mudança, nada');
});

// ------------------------------------------------------------------------------------------------------------------
// Orçamento com 2 ou 3 opções (186): montar, prévia, publicar, revisar e ver a escolha; valor com o preço da tabela.

const PROPS_NOVO = { propostaId: null, inicial: { unidadeId: '', data: '2026-12-20', pacote: 'POCKET', configuracaoId: 'cfg' }, opcoesLigadas: true };
const PACOTES = [{ id: 'POCKET', nome: 'Festa Pocket' }, { id: 'COMPLETA', nome: 'Completa' }, { id: 'LUXO', nome: 'Luxo' }];
const precos = (u: URL) => (u.pathname === `${API}/preco-tabela`
  ? ok({ preco: u.searchParams.get('pacote') === 'POCKET' ? { modo: 'POR_CONVIDADO', centavos: 12000 } : { modo: 'VALOR_FECHADO', centavos: 480000 } }) : null);
const opcaoGravada = (nome: string, recomendada: boolean, numero: number, extra: Record<string, unknown> = {}) =>
  ({ versaoId: `cccccccc-0000-4000-8000-00000000000${numero}`, numero, nome, recomendada, conteudo: conteudo(extra) });
const DUAS = [opcaoGravada('Pocket', false, 1), opcaoGravada('Completa', true, 2, { pacote: { id: 'q', codigo: 'COMPLETA', nome: 'Completa', convidadosMaximos: null },
  cobranca: { modo: 'VALOR_FECHADO', centavos: 480000 }, composicao: { ...conteudo().composicao, pacoteCentavos: 480000, totalCentavos: 480000, valorContratoCentavos: 456000 } })];
const abas = (arvore: unknown) => elementos(arvore).filter((e) => e.type === 'button' && 'data-opcao' in e.props);
/** Depois da primeira leitura, o preço da tabela espera a digitação parar (300 ms). */
async function comPreco(tela: Tela, props: object) {
  await assentar(tela, props, 1);
  await new Promise((pronto) => { setTimeout(pronto, 330); });
  return assentar(tela, props);
}
const comAtributo = (arvore: unknown, nome: string) => elementos(arvore).filter((e) => nome in e.props);

test('Opções: formulário — oferecer, abrir, trocar pacote, recomendar e retirar; com uma só restando volta a ser um pacote', () => {
  const um = { ...formulario.formularioVazio({ pacote: 'POCKET' }, true), valor: '100,00', valorAuto: false };
  const duas = formulario.adicionarOpcao(um, PACOTES);
  assert.deepEqual(duas.opcoes.map((o) => [o.nome, o.pacote, o.valor, o.valorAuto]), [['Pocket', 'POCKET', '100,00', false], ['Completa', 'COMPLETA', '', true]]);
  assert.deepEqual([duas.aberta, duas.recomendada, duas.pacote], [1, 0, 'COMPLETA'], 'abre a nova; a recomendada continua a primeira');
  const editada = formulario.comMudanca(duas, { valor: '200,00', valorAuto: false });
  assert.deepEqual(editada.opcoes.map((o) => o.valor), ['100,00', '200,00'], 'só a aberta muda');
  assert.equal(formulario.abrirOpcao(editada, 0).valor, '100,00');
  assert.equal(formulario.comMudanca(editada, { convidados: '30' }).opcoes, editada.opcoes, 'campo comum não mexe nas opções');
  const trocada = formulario.trocarPacote(editada, 'LUXO', PACOTES, true);
  assert.deepEqual([trocada.opcoes[1].nome, trocada.opcoes[1].valor, trocada.opcoes[1].valorAuto], ['Luxo', '', true], 'nome automático e valor da tabela acompanham o pacote');
  const nomeada = { ...editada, opcoes: editada.opcoes.map((o, i) => (i === 1 ? { ...o, nome: 'A nossa favorita' } : o)) };
  assert.equal(formulario.trocarPacote(nomeada, 'LUXO', PACOTES, true).opcoes[1].nome, 'A nossa favorita', 'nome digitado fica');
  const tres = formulario.adicionarOpcao(duas, PACOTES);
  assert.equal(tres.opcoes.length, 3);
  assert.equal(formulario.adicionarOpcao(tres, PACOTES), tres, 'no máximo 3');
  const semA = formulario.retirarOpcao({ ...formulario.abrirOpcao(tres, 0), recomendada: 2 });
  assert.deepEqual([semA.opcoes.map((o) => o.nome), semA.recomendada, semA.pacote], [['Completa', 'Luxo'], 1, 'COMPLETA'], 'a recomendada segue a mesma opção');
  const so = formulario.retirarOpcao(semA);
  assert.deepEqual([so.opcoes, so.pacote], [[], 'LUXO'], 'uma só = proposta de um pacote');
});

test('Opções: entrada do conjunto sem os campos do pacote único; o que falta diz de qual opção é', () => {
  const base = { ...formulario.formularioVazio({ data: '2026-12-20', pacote: 'POCKET' }), nomeReferencia: 'Bia', horario: formulario.horarioDe('cfg', '14:00', '18:00', 0),
    convidados: '20', motivoInterno: 'Cliente antiga', valor: '100,00' };
  const f = formulario.comMudanca(formulario.adicionarOpcao(base, PACOTES), { valor: '4.800,00', valorAuto: false });
  const r = formulario.entradaDoFormulario({ ...f, recomendada: 1 });
  assert.ok('entrada' in r);
  assert.deepEqual(r.entrada.opcoes, [
    { nome: 'Pocket', pacote: 'POCKET', cobranca: { modo: 'POR_CONVIDADO', valorPorConvidadoCentavos: 10000 }, adicionais: [] },
    { nome: 'Completa', pacote: 'COMPLETA', cobranca: { modo: 'VALOR_FECHADO', valorCentavos: 480000 }, adicionais: [] },
  ]);
  assert.equal(r.entrada.recomendada, 1);
  for (const k of ['pacote', 'cobranca', 'adicionais', 'fim']) assert.equal(k in r.entrada, false, `${k} é de cada opção ou calculado no servidor`);
  const falta = formulario.entradaDoFormulario({ ...f, opcoes: [f.opcoes[0], { ...f.opcoes[1], nome: 'pocket', valor: '' }] });
  assert.ok('faltando' in falta);
  assert.ok(falta.faltando.some((x) => x.startsWith('opção B: nome repetido')));
  assert.ok(falta.faltando.includes('opção B: valor fechado'));
});

test('Opções: mensagens mantêm qual opção tem o problema; texto técnico continua fora', () => {
  const { mensagemDoErro } = mensagens;
  assert.equal(mensagemDoErro(409, { codigo: 'HORARIO_NAO_DISPONIVEL', erro: 'Opção B, Completa: Horário tomado.' }),
    'Opção B, Completa: Este horário está ocupado na agenda. Escolha outro horário ou outra data.');
  assert.match(mensagemDoErro(409, { codigo: 'OPCOES_DESLIGADAS', erro: 'x' }), /mais de uma opção não estão disponíveis/);
  assert.match(mensagemDoErro(409, { codigo: 'SEM_SALAO_COMUM', erro: 'x' }), /serve a todas as opções/);
});

test('Opções com a chave desligada: nada de opções nem leitura do preço da tabela; o valor começa vazio', async () => {
  const { tela, pedidas } = carregarEditor(async (u) => precos(u) as Response, { gestao: true });
  const props = { ...PROPS_NOVO, opcoesLigadas: undefined };
  let arvore = await assentar(tela, props);
  campo(arvore, 'Convidados reais').onChange({ target: { value: '20' } });
  arvore = await assentar(tela, props);
  assert.equal(comAtributo(arvore, 'data-oferecer-opcoes').length, 0);
  assert.equal(pedidas.some((p) => p.url.includes('preco-tabela')), false);
  assert.equal(campo(arvore, 'Valor por convidado').valor, '');
});

test('Valor da tabela: vem preenchido, muda com os convidados cobrados, respeita o digitado e volta com "Usar este preço"', async () => {
  const { tela, pedidas } = carregarEditor(async (u) => precos(u) as Response, { gestao: true });
  let arvore = await assentar(tela, PROPS_NOVO);
  campo(arvore, 'Convidados reais').onChange({ target: { value: '20' } });
  arvore = await assentar(tela, PROPS_NOVO);
  assert.equal(campo(arvore, 'Valor por convidado').valor, '120,00');
  assert.match(texto(comAtributo(arvore, 'data-preco-tabela')[0]), /R\$\s?120,00 por convidado \(em uso\)/);
  for (const v of ['4', '40']) campo(arvore, 'Mínimo faturável').onChange({ target: { value: v } });
  arvore = await comPreco(tela, PROPS_NOVO);
  assert.equal(pedidas.filter((p) => p.url.includes('preco-tabela')).length, 2, 'uma leitura por parada na digitação');
  assert.ok(pedidas.at(-1) && pedidas.some((p) => p.url.includes('preco-tabela') && p.url.includes('convidados=20&cobrados=40')), 'preço dos convidados cobrados');
  campo(arvore, 'Valor por convidado').onChange({ target: { value: '99,00' } });
  arvore = await assentar(tela, PROPS_NOVO);
  campo(arvore, 'Convidados reais').onChange({ target: { value: '50' } });
  arvore = await comPreco(tela, PROPS_NOVO);
  assert.equal(campo(arvore, 'Valor por convidado').valor, '99,00', 'digitado não é sobrescrito');
  await clicar(arvore, 'Usar este preço');
  arvore = await assentar(tela, PROPS_NOVO);
  assert.equal(campo(arvore, 'Valor por convidado').valor, '120,00');
});

test('Valor da tabela: sem preço ou leitura que falha deixa o campo vazio e explica', async () => {
  for (const [resposta, aviso] of [[() => ok({ preco: null }), /não tem preço para este pacote/], [() => Response.json({ ok: false }, { status: 500 }), /Não foi possível ler o preço/]] as const) {
    const { tela } = carregarEditor(async (u) => (u.pathname === `${API}/preco-tabela` ? resposta() : null) as Response, { gestao: true });
    let arvore = await assentar(tela, PROPS_NOVO);
    campo(arvore, 'Convidados reais').onChange({ target: { value: '20' } });
    arvore = await assentar(tela, PROPS_NOVO);
    assert.equal(campo(arvore, 'Valor por convidado').valor, '');
    assert.match(texto(comAtributo(arvore, 'data-preco-tabela')[0]), aviso);
  }
});

test('Valor da tabela: depois de uma falha, "Tentar de novo" lê outra vez', async () => {
  let falhar = true;
  const { tela } = carregarEditor(async (u) => (falhar && u.pathname === `${API}/preco-tabela` ? Response.json({ ok: false }, { status: 500 }) : precos(u)) as Response, { gestao: true });
  campo(await assentar(tela, PROPS_NOVO), 'Convidados reais').onChange({ target: { value: '20' } });
  const arvore = await assentar(tela, PROPS_NOVO);
  falhar = false;
  await clicar(arvore, 'Tentar de novo');
  assert.equal(campo(await comPreco(tela, PROPS_NOVO), 'Valor por convidado').valor, '120,00');
});

test('Opções: o que falta numa opção abre essa opção; adicionar, recomendar e retirar são anunciados', async () => {
  const { tela } = carregarEditor(async (u) => (u.pathname === `${API}/preco-tabela` ? ok({ preco: null }) : null) as Response, { gestao: true });
  const anuncio = (arvore: unknown) => texto(comAtributo(arvore, 'data-aviso-opcoes')[0]);
  await clicar(await assentar(tela, PROPS_NOVO), 'Oferecer 2 ou 3 opções');
  let arvore = await assentar(tela, PROPS_NOVO);
  assert.equal(anuncio(arvore), 'Opção B adicionada. O orçamento tem 2 opções.');
  await clicar(arvore, 'Ver prévia');
  arvore = await assentar(tela, PROPS_NOVO);
  assert.match(texto(arvore), /Confira:.*opção A: valor por convidado/);
  assert.deepEqual(abas(arvore).map((e) => e.props['aria-pressed']), [true, false], 'abre a primeira com falta');
  (abas(arvore)[1].props.onClick as () => void)();
  await clicar(await assentar(tela, PROPS_NOVO), 'Marcar como recomendada');
  arvore = await assentar(tela, PROPS_NOVO);
  assert.equal(anuncio(arvore), 'Opção B marcada como recomendada.');
  await clicar(arvore, 'Retirar esta opção');
  assert.equal(anuncio(await assentar(tela, PROPS_NOVO)), 'Opção B retirada. A proposta voltou a ter um pacote só.');
});

/** Com opções, a prévia traz uma assinatura por opção, em sequência. */
const DAS_DUAS = marca(0xa55) + marca(0xb66);

test('Opções: montar duas, ver a prévia de cada uma e a recusa abrir a opção com o problema; trocar de opção mantém a prévia', async () => {
  const enviados: Array<Record<string, unknown>> = [];
  let recusar = true;
  const { tela } = carregarEditor(async (u, init) => {
    if (u.pathname === `${API}/previa`) {
      enviados.push(JSON.parse(String(init?.body)));
      if (recusar) return Response.json({ ok: false, codigo: 'CONVIDADOS_ACIMA_DO_PACOTE', erro: 'Opção A, Pocket: O pacote Pocket comporta até 10 convidados.', detalhes: { opcao: 0 } }, { status: 409 });
      return ok({ horario: { situacao: 'LIVRE', mensagem: null }, conteudo: DUAS[1].conteudo, assinaturaCondicoes: DAS_DUAS, opcoes: DUAS });
    }
    return precos(u) as Response;
  }, { gestao: true });
  let arvore = await assentar(tela, PROPS_NOVO);
  campo(arvore, 'Nome de referência').onChange({ target: { value: 'Bia' } });
  campo(await assentar(tela, PROPS_NOVO, 1), 'Convidados reais').onChange({ target: { value: '20' } });
  campo(await assentar(tela, PROPS_NOVO, 1), 'Motivo interno').onChange({ target: { value: 'Cliente antiga' } });
  await clicar(await assentar(tela, PROPS_NOVO), 'Oferecer 2 ou 3 opções');
  arvore = await assentar(tela, PROPS_NOVO);
  assert.deepEqual(abas(arvore).map((e) => e.props['aria-pressed']), [false, true]);
  assert.match(texto(abas(arvore)[0]), /Opção A.*Recomendada/);
  arvore = await comPreco(tela, PROPS_NOVO);
  assert.equal(campo(arvore, 'Valor fechado').valor, '4800,00', 'a cobrança acompanha a linha da tabela');
  await clicar(arvore, 'Ver prévia');
  arvore = await assentar(tela, PROPS_NOVO);
  assert.match(texto(arvore), /Opção A, Pocket: O pacote Pocket comporta até 10 convidados\./);
  assert.deepEqual(abas(arvore).map((e) => e.props['aria-pressed']), [true, false], 'abre a opção com o problema');
  assert.equal((enviados[0].opcoes as unknown[]).length, 2);
  recusar = false;
  await clicar(arvore, 'Ver prévia');
  arvore = await assentar(tela, PROPS_NOVO);
  assert.equal(comAtributo(arvore, 'data-previa-opcao').length, 2);
  assert.match(texto(arvore), /Só a opção escolhida vira pedido\. As outras ficam no histórico\./);
  (abas(arvore)[1].props.onClick as () => void)();
  arvore = await assentar(tela, PROPS_NOVO);
  assert.equal(comAtributo(arvore, 'data-previa-opcao').length, 2, 'olhar outra opção não descarta a prévia');
  await clicar(arvore, 'Marcar como recomendada');
  arvore = await assentar(tela, PROPS_NOVO);
  assert.equal(comAtributo(arvore, 'data-previa-opcao').length, 0, 'mudar o orçamento descarta');
  await clicar(arvore, 'Retirar esta opção');
  arvore = await assentar(tela, PROPS_NOVO);
  assert.equal(abas(arvore).length, 0);
  assert.equal(campo(arvore, 'Pacote').valor, 'POCKET');
});

test('Opções: rascunho com conjunto reabre com as opções gravadas e publica as duas de uma vez', async () => {
  let publicado: Record<string, unknown> | null = null;
  const base = detalhe('RASCUNHO') as Record<string, unknown> & { rascunho: Record<string, unknown> };
  const { tela } = carregarEditor(async (u, init) => {
    if (u.pathname === `${API}/${ID}`) return ok({ ...base, conjunto: null, rascunho: { ...base.rascunho, conteudo: DUAS[1].conteudo, opcoes: DUAS } });
    if (u.pathname === `${API}/previa`) return ok({ horario: { situacao: 'LIVRE', mensagem: null }, conteudo: DUAS[1].conteudo, assinaturaCondicoes: DAS_DUAS, opcoes: DUAS });
    if (u.pathname === `${API}/${ID}/publicar`) { publicado = JSON.parse(String(init?.body)); return Response.json({ ok: false, codigo: 'X' }, { status: 409 }); }
    return precos(u) as Response;
  }, { gestao: true });
  const props = { ...PROPS_ID, opcoesLigadas: true };
  let arvore = await assentar(tela, props);
  assert.deepEqual(abas(arvore).map((e) => e.props['aria-pressed']), [false, true], 'abre na recomendada');
  assert.equal(campo(arvore, 'Nome que a família vê').valor, 'Completa');
  assert.equal(achar(arvore, 'button', 'Publicar com 2 opções').props.disabled, true, 'só com a prévia');
  arvore = await conferir(tela, props);
  await clicar(arvore, 'Publicar com 2 opções');
  await assentar(tela, props);
  assert.ok(publicado);
  const enviado = publicado as Record<string, unknown>;
  assert.deepEqual((enviado.opcoes as Array<{ nome: string }>).map((o) => o.nome), ['Pocket', 'Completa']);
  assert.equal(enviado.recomendada, 1);
  assert.equal(enviado.assinaturaCondicoes, DAS_DUAS);
});

test('Opções: concluída mostra o que a família escolheu e as não escolhidas; a revisão é só da escolhida', async () => {
  const base = detalhe('CONCLUIDA') as Record<string, unknown> & { vigente: Record<string, unknown> };
  const { tela } = carregarEditor(async (u) => (u.pathname === `${API}/${ID}`
    ? ok({ ...base, vigente: { ...base.vigente, id: DUAS[1].versaoId, conteudo: DUAS[1].conteudo }, conjunto: { escolhidaId: DUAS[1].versaoId, opcoes: DUAS },
      pedido: pedidoDe('REVISAVEL') }) : precos(u) as Response), { gestao: true });
  const props = { ...PROPS_ID, opcoesLigadas: true };
  let arvore = await assentar(tela, props);
  assert.match(texto(comAtributo(arvore, 'data-escolha')[0]), /^A família escolheu a opção B, Completa, por R\$\s?4\.560,00\. O pedido foi criado só com ela\.$/);
  const enviadas = texto(comAtributo(arvore, 'data-opcoes-enviadas')[0]);
  assert.match(enviadas, /A\. Pocket Não escolhida.*B\. Completa Escolhida/);
  await clicar(arvore, 'Revisar condições');
  arvore = await assentar(tela, props);
  assert.equal(abas(arvore).length, 0);
  assert.equal(comAtributo(arvore, 'data-oferecer-opcoes').length, 0);
  assert.equal(campo(arvore, 'Pacote').valor, 'COMPLETA');
});

test('Opções: revisada depois da escolha, a frase guarda o valor escolhido e mostra o atual', async () => {
  const base = detalhe('CONCLUIDA') as Record<string, unknown> & { vigente: Record<string, unknown> };
  const { tela } = carregarEditor(async (u) => (u.pathname === `${API}/${ID}`
    ? ok({ ...base, vigente: { ...base.vigente, id: V1, conteudo: { ...DUAS[1].conteudo, composicao: { ...conteudo().composicao, valorContratoCentavos: 440000 } } },
      conjunto: { escolhidaId: DUAS[1].versaoId, opcoes: DUAS }, pedido: pedidoDe('REVISAVEL') }) : precos(u) as Response), { gestao: true });
  const frase = texto(comAtributo(await assentar(tela, { ...PROPS_ID, opcoesLigadas: true }), 'data-escolha')[0]);
  assert.match(frase, /por R\$\s?4\.560,00\..*revisadas depois; valor atual: R\$\s?4\.400,00\./);
});
