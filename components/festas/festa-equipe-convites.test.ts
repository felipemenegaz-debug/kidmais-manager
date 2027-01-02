import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarComponente, cssFalso, elementos, texto, tique, type Elemento } from '../admin/teste-componente.ts';
import * as comando from '../../lib/equipe/comando-pendente.ts';
import * as dinheiro from '../../lib/equipe/dinheiro.ts';
import * as dominio from '../../lib/equipe/domain.ts';
import * as faixaTexto from '../../lib/equipe/faixa-texto.ts';
import * as mensagem from '../../lib/equipe/convites-mensagem.ts';
import * as chamar from '../../lib/equipe/chamar.ts';
import * as chamadaTela from '../../lib/equipe/chamada-tela.ts';
import * as dominioConvites from '../../lib/equipe/convites-dominio.ts';
import * as ux from '../../lib/festas/ux.ts';

/**
 * Convites da equipe na tela da festa (M02-F2, r2): rótulos com o nome, aviso antes de "Gerar link novo", resultado
 * incerto repetido sem segredo (Fable r1 P2), copiar sem área de transferência, versão da lista nos comandos e nota de
 * recarga que some. Tudo com a regra de envio real (lib/equipe/comando-pendente.ts).
 */
const VAGA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', OFERTA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', RES = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const LISTA = 'f'.repeat(64);
const equipe = {
  festaId: 'f1', versaoId: 'v1', horarioFesta: { data: '2027-06-05', inicio: '15:00', fim: '19:00' }, horarioInformado: true, cancelada: false, removida: false,
  podeOperar: true, veValores: true, pendentes: { descobertas: 1, aRevisar: 0, conflitos: 0 }, previsto: { vagasDescobertas: 1 }, eventos: [],
  vagas: [{ id: VAGA, revisao: 3, funcao: 'Monitor', tarefas: '', inicio: '2027-06-05T15:00', fim: '2027-06-05T19:00', encerrada: false, encerradaMotivo: null,
    foraDoHorario: false, revisar: null, titular: null, historico: [] }],
};
const reserva = (aprovacaoVale: boolean) => ({ id: RES, prestadorId: 'p1', nome: 'Ana Souza', telefone: '61999990000', ordem: 1, ativo: true, aprovada: true, aprovacaoVale, jaConvidado: !aprovacaoVale,
  valorCentavos: 18000, compensacaoCentavos: 0 });
function convites(comConvite: boolean, noPlano = true) {
  return { instalado: true, convitesNoPlano: noPlano, veValores: true, podeOperar: true, buffet: 'Buffet Sintético', vagas: [{
    vagaId: VAGA, revisao: 3, lista: LISTA, funcao: 'Monitor', inicio: '2027-06-05T15:00', fim: '2027-06-05T19:00', encerrada: false, revisarTurno: false,
    situacao: comConvite ? 'AGUARDANDO' : 'DESCOBERTA', oQueFazer: null, reservas: [reserva(!comConvite)], proxima: null,
    convite: comConvite ? { id: OFERTA, prestadorId: 'p1', nome: 'Ana Souza', telefone: '61999990000', prazo: '2027-06-04T15:00:00.000Z', emissoes: 1, linkAbertoEm: null } : null,
    historico: [],
  }] };
}

type Post = { url: string; corpo: Record<string, unknown> };
function montar(c: () => unknown, respostasPost: Array<() => Promise<{ status: number; json: () => Promise<unknown> }>>, eq: unknown = equipe, prestadores: unknown[] = [], recusa: (url: string) => boolean = () => false) {
  const posts: Post[] = [];
  const adminFetch = async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'POST') { posts.push({ url, corpo: JSON.parse(init.body!) }); return respostasPost.shift()!(); }
    if (recusa(url)) return { status: 503, json: async () => ({ ok: false, erro: 'Indisponível.' }) };
    const data = url.endsWith('/equipe') ? (typeof eq === 'function' ? (eq as () => unknown)() : eq) : url.includes('prestadores') ? { prestadores } : c();
    return { status: 200, json: async () => ({ ok: true, data: await data }) };
  };
  const t = carregarComponente('components/festas/FestaEquipe.tsx', {
    '@/lib/http/admin-fetch': { adminFetch }, '@/lib/festas/ux': ux, '@/lib/equipe/dinheiro': dinheiro, '@/lib/equipe/comando-pendente': comando,
    '@/lib/equipe/domain': dominio, '@/lib/equipe/convites-mensagem': mensagem, '@/lib/equipe/chamar': chamar, '@/lib/equipe/chamada-tela': chamadaTela, '@/lib/equipe/faixa-texto': faixaTexto, './festa.module.css': cssFalso,
    'next/link': { default: (p: { children?: unknown }) => p.children },
  });
  return { t, posts, render: () => t.render('default', { festaId: 'f1' }) };
}
const ok = (data: unknown) => async () => ({ status: 200, json: async () => ({ ok: true, data }) });
const botao = (a: unknown, rotulo: string) => elementos(a).find(e => e.type === 'button' && (texto(e) === rotulo || e.props['aria-label'] === rotulo)) as Elemento | undefined;
async function pronto(m: ReturnType<typeof montar>) { m.render(); m.t.efeitos(); await tique(); await tique(); return m.render(); }
async function clicar(m: ReturnType<typeof montar>, rotulo: string) {
  const b = botao(m.render(), rotulo); assert.ok(b, 'botão ' + rotulo); (b.props.onClick as () => void)();
  for (let i = 0; i < 6; i++) await tique();
  m.t.efeitos(); return m.render();
}

test('rótulos com o nome em Aprovar, Convidar e Remover; aviso ao lado de "Gerar link novo"', async () => {
  let a = await pronto(montar(() => convites(false), []));
  for (const r of ['Aprovar de novo Ana Souza', 'Convidar Ana Souza', 'Remover Ana Souza']) assert.ok(botao(a, r), r);
  a = await pronto(montar(() => convites(true), []));
  assert.ok(botao(a, 'Gerar link novo'));
  assert.match(texto(a), /Gerar link novo faz o link anterior parar de funcionar/);
  assert.match(texto(a), /sem compensação/, 'compensação zero aparece como "sem compensação"');
});

test('resultado incerto repetido sem segredo: no Gerar link novo explica que o link já tinha sido trocado (Fable r2 P3)', async () => {
  const m = montar(() => convites(true), [
    async () => { throw new Error('rede'); },
    ok({ vagaId: VAGA, ofertaId: OFERTA, prazo: '2027-06-04T15:00:00.000Z', repetido: true }),
  ]);
  await pronto(m);
  let a = await clicar(m, 'Gerar link novo');
  assert.match(texto(a), /Não foi possível confirmar se o comando foi salvo/);
  a = await clicar(m, 'Tentar de novo');
  assert.equal(m.posts.length, 2);
  assert.equal(m.posts[1].corpo.chave, m.posts[0].corpo.chave, 'mesma chave na repetição');
  assert.match(texto(a), /O link já tinha sido trocado\. Toque em Gerar link novo para montar a mensagem\./);
  assert.doesNotMatch(texto(a), /já estava criado/);
  assert.doesNotMatch(texto(a), /Mensagem pronta/);
  // Na criação o texto continua o do convite criado.
  const fonte = (await import('node:fs')).readFileSync('components/festas/FestaEquipe.tsx', 'utf8');
  assert.match(fonte, /e\.corpo\.acao === 'gerar_link' \? MSG_REPETIDO_LINK_TROCADO : MSG_REPETIDO_SEM_LINK/);
});

test('r3: Gerar link novo com o prazo vencido no servidor avisa que nada foi gerado e não mostra mensagem', async () => {
  const m = montar(() => convites(true), [ok({ vagaId: VAGA, ofertaId: OFERTA, vencida: true })]);
  await pronto(m);
  const a = await clicar(m, 'Gerar link novo');
  assert.match(texto(a), /O convite venceu antes do comando: nenhum link novo foi gerado/);
  assert.doesNotMatch(texto(a), /Mensagem pronta/);
});

test('r3: o prazo do convite aparece em dd/mm às hh:mm', async () => {
  const m = montar(() => convites(true), []);
  const a = await pronto(m);
  assert.match(texto(a), /04\/06 às 12:00/);
});

test('link novo: copiar sem área de transferência mostra a nota; WhatsApp é botão', async () => {
  const g = globalThis as { window?: unknown };
  const antes = g.window;
  g.window = { location: { origin: 'http://localhost:3000' }, confirm: () => true };
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
  try {
    const m = montar(() => convites(true), [ok({ vagaId: VAGA, ofertaId: OFERTA, prazo: '2027-06-04T15:00:00.000Z', segredo: 'S'.repeat(43) })]);
    await pronto(m);
    let a = await clicar(m, 'Gerar link novo');
    assert.match(texto(a), /Mensagem pronta/);
    assert.match(texto(a), /acesso\/equipe#t=S{43}/);
    const zap = elementos(a).find(e => e.type === 'a' && texto(e) === 'Abrir no WhatsApp')!;
    assert.equal(zap.props.className, 'button primary destaque');
    a = await clicar(m, 'Copiar mensagem');
    assert.match(texto(a), /Não foi possível copiar: selecione o texto acima\./);
  } finally {
    g.window = antes;
    if (nav) Object.defineProperty(globalThis, 'navigator', nav);
  }
});

test('r3: comandos da lista levam a versão vista e a revisão da vaga; criar convite leva a aprovação vista', async () => {
  const g = globalThis as { window?: unknown };
  const antes = g.window;
  g.window = { location: { origin: 'http://localhost:3000' }, confirm: () => true };
  try {
    const m = montar(() => convites(false), [ok({ vagaId: VAGA, reservaId: RES })]);
    await pronto(m);
    await clicar(m, 'Remover Ana Souza');
    assert.equal(m.posts[0].corpo.acao, 'remover_reserva');
    assert.equal(m.posts[0].corpo.lista, LISTA);
    assert.equal(m.posts[0].corpo.revisao, 3, 'remover leva a revisão da vaga');
  } finally { g.window = antes; }
  const fonte = (await import('node:fs')).readFileSync('components/festas/FestaEquipe.tsx', 'utf8');
  assert.match(fonte, /acao: 'aprovar_reserva', \.\.\.base, vagaId: form\.vaga\.id, revisao: form\.vaga\.revisao, lista: listaDaVaga\(form\.vaga\.id\)/);
  assert.match(fonte, /acao: 'adicionar_reserva', \.\.\.base, vagaId: form\.vaga\.id, revisao: revisaoDaVaga\(form\.vaga\.id, form\.vaga\.revisao\), lista: listaDaVaga\(form\.vaga\.id\)/);
  assert.match(fonte, /acao: 'reordenar_reservas', revisao: c\.revisao, lista: c\.lista/);
  assert.match(fonte, /acao: 'criar_oferta', \.\.\.base, vagaId: form\.vaga\.id, revisao: form\.vaga\.revisao, reservaId: form\.reserva\.id, aprovacao: form\.reserva\.aprovacao/);
});

test('Essencial com convite aberto: só o aviso do topo e o botão de revogar (sem gerar link nem convidar)', async () => {
  const a = await pronto(montar(() => convites(true, false), []));
  // r7 (P3 da Fable): texto neutro, serve também para quem escolheu Profissional ou Premium e ainda não tem a assinatura confirmada.
  assert.match(texto(a), /Reservas e convites com link valem nos planos Profissional e Premium com a assinatura confirmada\. Por enquanto, escale direto na vaga; o histórico de convites continua visível\./);
  assert.doesNotMatch(texto(a), /No seu plano/);
  assert.ok(botao(a, 'Revogar convite de Ana Souza'));
  assert.equal(botao(a, 'Gerar link novo'), undefined);
  assert.equal(botao(a, 'Convidar Ana Souza'), undefined);
});

test('r4 (P2 da Fable): datas do histórico em dd/mm às hh:mm de São Paulo com texto do Postgres, ISO e local; inválida aparece como veio (fuso da máquina ≠ São Paulo)', async () => {
  const tz = process.env.TZ;
  process.env.TZ = 'Asia/Tokyo';
  try {
    assert.notEqual(new Date('2027-06-01T18:30:00Z').getHours(), 15, 'o fuso do teste não é o de São Paulo');
    const historico = [
      { id: 'h1', nome: 'Ana Souza', estado: 'ACEITE_ENCERRADO', criadoEm: '2027-06-01 18:30:00.123456+00', motivoFim: 'Os termos da vaga mudaram depois do aceite.' },
      { id: 'h2', nome: 'Bia Lima', estado: 'RECUSADA', criadoEm: '2027-06-02T16:45', motivoFim: null },
      { id: 'h3', nome: 'Caio Reis', estado: 'VENCIDA', criadoEm: '2027-06-03T12:05:00.000Z', motivoFim: null },
      { id: 'h4', nome: 'Davi Melo', estado: 'REVOGADA', criadoEm: 'data-estragada', motivoFim: null },
    ];
    const c = convites(false);
    Object.assign(c.vagas[0], { historico, termosMudaramDepoisDoAceite: true });
    const eq = { ...equipe, eventos: [{ tipo: 'VAGA_CRIADA', em: '2027-06-01T13:00:00.000Z', usuario: 'Gestão', vagaId: VAGA, prestadorId: null, dados: {}, valores: null },
      { tipo: 'VAGA_ATUALIZADA', em: '2027-06-01T18:30:00.000Z', usuario: 'Gestão', vagaId: VAGA, prestadorId: null,
        dados: { titularEncerrado: { prestadorId: 'p1', nome: 'Ana Souza' }, motivo: 'Os termos da vaga mudaram depois do aceite.' }, valores: null }] };
    const a = await pronto(montar(() => c, [], eq));
    const t = texto(a);
    assert.match(t, /01\/06 às 15:30 · Ana Souza · aceito, deixou de valer \(Os termos da vaga mudaram depois do aceite\.\)/);
    // r5 (P3 da Fable): o histórico da equipe diz de quem era o aceite que deixou de valer.
    assert.match(t, /Gestão · aceite de Ana deixou de valer · motivo: Os termos da vaga mudaram depois do aceite\./);
    assert.match(t, /02\/06 às 16:45 · Bia Lima/);
    assert.match(t, /03\/06 às 09:05 · Caio Reis/);
    assert.match(t, /data-estragada · Davi Melo/);
    assert.match(t, /01\/06 às 10:00/, 'evento da equipe (ISO do servidor) no horário de São Paulo');
    assert.match(t, /Vaga descoberta: os termos mudaram depois do aceite\. Convide de novo\./);
    assert.doesNotMatch(t, /Invalid Date|NaN/);
    // r5 (P3 da Fable): fora do plano não há como convidar de novo; a situação só diz o que aconteceu.
    const fora = convites(false, false);
    Object.assign(fora.vagas[0], { historico, termosMudaramDepoisDoAceite: true });
    const tf = texto(await pronto(montar(() => fora, [], eq)));
    assert.match(tf, /Vaga descoberta: os termos mudaram depois do aceite\./);
    assert.doesNotMatch(tf, /[Cc]onvide de novo/);
  } finally {
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
});

test('r4 (P3 da Fable): avisos que voltam depois de "Salvar mesmo assim" dizem que os conflitos mudaram (r6: vale também para a mesma escala em outro horário)', async () => {
  const fonte = (await import('node:fs')).readFileSync('components/festas/FestaEquipe.tsx', 'utf8');
  assert.match(fonte, /\{estado\.novo \? MSG_CONFLITO_NOVO : 'Confira antes de salvar:'\}/);
  assert.equal(comando.MSG_CONFLITO_NOVO, 'Os conflitos de horário mudaram depois da sua confirmação. Confira de novo.');
});

test('r6 (P3 da Fable): o aviso do aceite que encerra só diz "convide de novo" quando os convites estão no plano', async () => {
  const fs = await import('node:fs');
  // O servidor (F1, que não conhece o plano) não promete convite; a tela acrescenta a frase só com os convites no plano.
  const servico = fs.readFileSync('lib/equipe/service.ts', 'utf8');
  const aviso = servico.slice(servico.indexOf('const avisoAceiteEncerra'), servico.indexOf('function revisaoPendente'));
  assert.match(aviso, /o aceite deixa de valer e a vaga fica descoberta\. `/);
  assert.doesNotMatch(aviso, /mensagem:[^;]*convide de novo/);
  assert.match(aviso, /O sistema não avisa/);
  const tela = fs.readFileSync('components/festas/FestaEquipe.tsx', 'utf8');
  assert.match(tela, /\{a\.mensagem\}\{a\.tipo === 'ACEITE_ENCERRA' && convites\?\.instalado && convites\.convitesNoPlano \? ' Depois de salvar, convide de novo\.' : ''\}/);
});

/** Usabilidade (20/12, teste de Felipe em staging): "Adicionar reserva" à vista com a lista vazia; o formulário aberto vem para a vista com foco. */
const dentroDeDetails = (a: unknown, alvo: Elemento) => elementos(a).filter(e => e.type === 'details').some(d => elementos(d).includes(alvo));
function semReservas() { const c = convites(false); Object.assign(c.vagas[0], { reservas: [], oQueFazer: 'Toque em Adicionar reserva para montar a lista, em ordem.' }); return c; }

test('tela A: com zero reservas a ação à vista é "Chamar pelo WhatsApp"; "Adicionar reserva" continua existindo, um só por vaga, dentro de "Mais opções"', async () => {
  let a = await pronto(montar(semReservas, []));
  const destaque = botao(a, 'Chamar pelo WhatsApp'); assert.ok(destaque);
  assert.equal(dentroDeDetails(a, destaque), false, 'a ação de destaque não pode ficar dentro de um bloco recolhido');
  let bs = elementos(a).filter(e => e.type === 'button' && texto(e) === 'Adicionar reserva');
  assert.equal(bs.length, 1);
  assert.equal(bs[0].props['aria-label'], 'Adicionar reserva para Monitor');
  assert.equal(dentroDeDetails(a, bs[0]), true, 'o que é raro fica em Mais opções');
  assert.doesNotMatch(texto(a), /Reservas em ordem \(0\)/);
  // Com reservas: a lista aparece em Mais opções, e o botão continua um só.
  a = await pronto(montar(() => convites(false), []));
  bs = elementos(a).filter(e => e.type === 'button' && texto(e) === 'Adicionar reserva');
  assert.equal(bs.length, 1);
  assert.match(texto(a), /Reservas em ordem \(1\)/);
  // Fora do plano ou sem poder operar: sem botão.
  assert.equal(botao(await pronto(montar(() => convites(false, false), [])), 'Adicionar reserva'), undefined);
});

type Falso = { rolou: unknown[]; focos: Array<unknown>; seletores: string[] };
function editorFalso(altura: number, comCampo = true) {
  const visto: Falso = { rolou: [], focos: [], seletores: [] };
  const no = (nome: string) => ({ focus: (o: unknown) => { visto.focos.push([nome, o]); } });
  // A rolagem tem de ser na section do editor (scroll-margin-top); rolar o form é o erro que o teste pega.
  const secao = { getBoundingClientRect: () => ({ height: altura }), scrollIntoView: (o: unknown) => { visto.rolou.push(o); } };
  const ed = { getBoundingClientRect: () => ({ height: altura }), scrollIntoView: () => { visto.rolou.push('rolou o form'); }, closest: (sel: string) => (sel === 'section' ? secao : null),
    querySelector: (sel: string) => { visto.seletores.push(sel); return sel.startsWith('input') ? (comCampo ? no('campo') : null) : no('botao'); } };
  return { ed, visto };
}

test('usabilidade: abrir "Aprovar" rola o formulário para a vista e foca o primeiro campo; trocar de alvo repete; mesmo alvo não repete', async () => {
  const g = globalThis as { window?: unknown };
  const antes = g.window;
  let reduz = false;
  g.window = { location: { origin: 'http://localhost:3000' }, confirm: () => true, innerHeight: 800, matchMedia: (q: string) => ({ matches: reduz && q === '(prefers-reduced-motion: reduce)' }) };
  try {
    const m = montar(() => convites(false), []);
    await pronto(m);
    const abrir = async (rotulo: string, altura: number, comCampo = true) => {
      const a = await clicar(m, rotulo);
      const f = elementos(a).find(e => e.type === 'form' && e.props.ref) as Elemento; assert.ok(f, 'formulário aberto');
      const { ed, visto } = editorFalso(altura, comCampo);
      (f.props.ref as { current: unknown }).current = ed; m.t.efeitos();
      return { a, visto };
    };
    let r = await abrir('Aprovar de novo Ana Souza', 400);
    assert.match(texto(r.a), /Aprovar reserva de Ana Souza/);
    assert.deepEqual(r.visto.rolou, [{ block: 'center', behavior: 'smooth' }]);
    assert.deepEqual(r.visto.focos, [['campo', { preventScroll: true }]]);
    assert.match(r.visto.seletores[0], /^input:not\(\[type=hidden\]\):not\(:disabled\),select:not\(:disabled\),textarea:not\(:disabled\)$/);
    // Novo render com o mesmo alvo (por exemplo, ao digitar): não rola nem tira o foco de onde está.
    m.render(); m.t.efeitos();
    assert.equal(r.visto.rolou.length, 1); assert.equal(r.visto.focos.length, 1);
    // Outro alvo, menos movimento pedido, formulário mais alto que a janela e sem campo livre: começa pelo topo, sem animação, foco no botão.
    reduz = true;
    r = await abrir('Adicionar reserva', 900, false);
    assert.match(texto(r.a), /Adicionar reserva para Monitor/);
    assert.deepEqual(r.visto.rolou, [{ block: 'start', behavior: 'auto' }]);
    assert.deepEqual(r.visto.focos, [['botao', { preventScroll: true }]]);
    assert.equal(r.visto.seletores[1], 'button:not(:disabled)');
    // Tela A: formulário que ocupa quase a janela toda (700 de 800 px) também começa pelo topo, para o título não ficar cortado no celular.
    r = await abrir('Aprovar de novo Ana Souza', 700);
    assert.deepEqual(r.visto.rolou, [{ block: 'start', behavior: 'auto' }]);
    r = await abrir('Adicionar reserva', 660);
    assert.deepEqual(r.visto.rolou, [{ block: 'center', behavior: 'auto' }], 'até 85% da janela continua centralizado');
  } finally { g.window = antes; }
});

test('usabilidade: ao cancelar, o foco volta ao botão que abriu o formulário (se ainda existe e o foco ficou sem dono)', async () => {
  const g = globalThis as { window?: unknown; document?: unknown };
  const antesW = g.window, antesD = g.document;
  let focos = 0;
  const abridor = { isConnected: true, focus: () => { focos++; } };
  const corpo = {};
  const doc = { body: corpo, activeElement: abridor as unknown };
  g.window = { location: { origin: 'http://localhost:3000' }, confirm: () => true, innerHeight: 800 }; g.document = doc;
  try {
    const m = montar(() => convites(false), []);
    await pronto(m);
    await clicar(m, 'Aprovar de novo Ana Souza'); m.t.efeitos();
    assert.equal(focos, 0);
    doc.activeElement = corpo; // o formulário some e o foco cai no corpo da página
    await clicar(m, 'Cancelar'); m.t.efeitos();
    assert.equal(focos, 1, 'foco devolvido ao botão que abriu');
    m.render(); m.t.efeitos();
    assert.equal(focos, 1, 'uma vez só');
    // Se a pessoa já levou o foco para outro lugar, a tela não o toma de volta.
    doc.activeElement = abridor; await clicar(m, 'Aprovar de novo Ana Souza'); m.t.efeitos();
    doc.activeElement = { outro: true }; await clicar(m, 'Cancelar'); m.t.efeitos();
    assert.equal(focos, 1);
    // Botão que saiu da tela: nada a focar.
    doc.activeElement = abridor; await clicar(m, 'Aprovar de novo Ana Souza'); m.t.efeitos();
    abridor.isConnected = false; doc.activeElement = corpo; await clicar(m, 'Cancelar'); m.t.efeitos();
    assert.equal(focos, 1);
  } finally { g.window = antesW; g.document = antesD; }
});

/** Usabilidade, P3 da Fable (20/12): nada do que responde a um clique nasce fora da vista. */
type Janela = { location: { origin: string }; confirm: () => boolean; innerHeight: number; matchMedia?: (q: string) => { matches: boolean } };
async function comJanela(fn: () => Promise<void>, campos: Record<string, string> = {}) {
  const g = globalThis as { window?: unknown; FormData?: unknown };
  const antesW = g.window, antesF = g.FormData;
  g.window = { location: { origin: 'http://localhost:3000' }, confirm: () => true, innerHeight: 800 } satisfies Janela;
  g.FormData = class { has(n: string) { return n in campos; } get(n: string) { return n in campos ? campos[n] : null; } };
  try { await fn(); } finally { g.window = antesW; g.FormData = antesF; }
}
function blocoFalso(altura = 200) {
  const rolou: unknown[] = [], focos: unknown[] = [], seletores: string[] = [];
  const el = { getBoundingClientRect: () => ({ height: altura }), scrollIntoView: (o: unknown) => { rolou.push(o); },
    querySelector: (sel: string) => { seletores.push(sel); return { focus: (o: unknown) => { focos.push(o); } }; } };
  return { el, rolou, focos, seletores };
}
const comRef = (a: unknown, tipo: string, re: RegExp) => elementos(a).find(e => e.type === tipo && e.props.ref && re.test(texto(e))) as Elemento | undefined;
async function salvar(m: ReturnType<typeof montar>) {
  const f = elementos(m.render()).find(e => e.type === 'form' && e.props.ref) as Elemento; assert.ok(f, 'formulário aberto');
  (f.props.onSubmit as (ev: unknown) => void)({ preventDefault: () => undefined, currentTarget: {} });
  for (let i = 0; i < 8; i++) await tique();
  return m.render();
}
const editorDe = (a: unknown) => elementos(a).find(e => e.type === 'section' && /editor/.test(String(e.props.className)));

test('usabilidade (item 1): criar o convite ou gerar link novo traz a "Mensagem pronta" para a vista com foco em Copiar, uma vez por link', async () => {
  await comJanela(async () => {
    // Convidar: o convite só existe depois da recarga; o bloco nasce no cartão da vaga.
    let criado = false;
    const m = montar(() => convites(criado), [async () => { criado = true; return ok({ vagaId: VAGA, ofertaId: OFERTA, prazo: '2027-06-04T15:00:00.000Z', segredo: 'S'.repeat(43) })(); }]);
    await pronto(m);
    await clicar(m, 'Convidar Ana Souza');
    let a = await salvar(m);
    assert.equal(m.posts[0].corpo.acao, 'criar_oferta');
    const bloco = comRef(a, 'div', /^Mensagem pronta/); assert.ok(bloco, 'bloco da mensagem com ref');
    const b = blocoFalso();
    (bloco.props.ref as { current: unknown }).current = b.el; m.t.efeitos();
    assert.deepEqual(b.rolou, [{ block: 'center', behavior: 'smooth' }]);
    assert.deepEqual(b.seletores, ['button:not(:disabled)']);
    assert.deepEqual(b.focos, [{ preventScroll: true }]);
    assert.equal(texto(elementos(bloco).find(e => e.type === 'button')), 'Copiar mensagem', 'o primeiro botão do bloco é Copiar');
    m.render(); m.t.efeitos(); a = await clicar(m, 'Copiar mensagem'); m.t.efeitos();
    assert.equal(b.rolou.length, 1, 'não repete a cada render');
  });
  await comJanela(async () => {
    const m = montar(() => convites(true), [ok({ vagaId: VAGA, ofertaId: OFERTA, prazo: '2027-06-04T15:00:00.000Z', segredo: 'T'.repeat(43) })]);
    await pronto(m);
    const a = await clicar(m, 'Gerar link novo');
    const bloco = comRef(a, 'div', /^Mensagem pronta/); assert.ok(bloco);
    const b = blocoFalso();
    (bloco.props.ref as { current: unknown }).current = b.el; m.t.efeitos();
    assert.equal(b.rolou.length, 1, 'Gerar link novo também rola');
    assert.equal(b.focos.length, 1);
  });
});

test('usabilidade (item 2): com o editor aberto, erro e avisos de conflito são desenhados dentro do cartão do editor e vêm para a vista; sem editor, continuam no topo', async () => {
  await comJanela(async () => {
    const avisos = [{ tipo: 'CONFLITO', mensagem: 'Ana já está em outra festa neste horário.' }];
    const m = montar(() => convites(false), [async () => ({ status: 409, json: async () => ({ ok: false, codigo: 'AVISOS', erro: 'AVISOS', avisos }) })]);
    await pronto(m);
    await clicar(m, 'Aprovar de novo Ana Souza');
    // Valor inválido: erro de validação, sem POST.
    const a = await salvar(m);
    assert.equal(m.posts.length, 0);
    const ed = editorDe(a); assert.ok(ed);
    const alerta = elementos(ed).find(e => e.props.role === 'alert'); assert.ok(alerta, 'o erro fica dentro do cartão do editor');
    assert.equal(elementos(a).filter(e => e.props.role === 'alert').length, 1, 'um erro só na tela');
    const filhos = (ed.props.children as unknown[]).flat().filter(Boolean) as Elemento[];
    assert.equal(filhos[0].type, 'form'); assert.ok(elementos(filhos[1]).includes(alerta), 'logo abaixo do formulário (perto do Salvar)');
    const caixa = filhos[1]; assert.ok(caixa.props.ref);
    const b = blocoFalso();
    (caixa.props.ref as { current: unknown }).current = b.el; m.t.efeitos();
    assert.deepEqual(b.rolou, [{ block: 'nearest', behavior: 'smooth' }]);
    assert.equal(b.focos.length, 0, 'não tira o foco de onde está');
  }, { valorReserva: 'abc', compensacao: '' });
  await comJanela(async () => {
    const avisos = [{ tipo: 'CONFLITO', mensagem: 'Ana já está em outra festa neste horário.' }];
    const m = montar(() => convites(false), [async () => ({ status: 409, json: async () => ({ ok: false, codigo: 'AVISOS', erro: 'AVISOS', avisos }) })]);
    await pronto(m);
    await clicar(m, 'Aprovar de novo Ana Souza');
    const a = await salvar(m);
    assert.equal(m.posts.length, 1);
    const ed = editorDe(a); assert.ok(ed);
    const dlg = elementos(ed).find(e => e.props.role === 'alertdialog'); assert.ok(dlg, 'os avisos ficam dentro do cartão do editor');
    assert.match(texto(dlg), /Ana já está em outra festa/);
    const caixa = elementos(ed).find(e => e.type === 'div' && e.props.ref && elementos(e).includes(dlg))!;
    const b = blocoFalso();
    (caixa.props.ref as { current: unknown }).current = b.el; m.t.efeitos();
    assert.equal(b.rolou.length, 1, 'os avisos vêm para a vista');
  }, { valorReserva: '180,00', compensacao: '' });
  // Sem editor aberto (comando rápido recusado): o erro continua no topo, fora de qualquer cartão de vaga, e também vem para a vista.
  await comJanela(async () => {
    const m = montar(() => convites(false), [async () => ({ status: 409, json: async () => ({ ok: false, erro: 'A lista mudou. Atualize a tela.' }) })]);
    await pronto(m);
    const a = await clicar(m, 'Remover Ana Souza');
    assert.equal(editorDe(a), undefined);
    const alerta = elementos(a).find(e => e.props.role === 'alert'); assert.ok(alerta);
    assert.equal(elementos(a).filter(e => e.type === 'article').some(x => elementos(x).includes(alerta)), false);
    const raiz = a as Elemento; const filhos = (raiz.props.children as unknown[]).flat().filter(Boolean) as Elemento[];
    const caixa = filhos.find(e => elementos(e).includes(alerta))!;
    assert.ok(filhos.indexOf(caixa) < filhos.findIndex(e => e.type === 'article'), 'acima das vagas, como antes');
    const b = blocoFalso();
    (caixa.props.ref as { current: unknown }).current = b.el; m.t.efeitos();
    assert.equal(b.rolou.length, 1);
  });
});

test('usabilidade (itens 3 e 4): clicar de novo no mesmo botão com o formulário já aberto rola e foca de novo; a rolagem é na section do editor', async () => {
  await comJanela(async () => {
    const m = montar(() => convites(false), []);
    await pronto(m);
    const a = await clicar(m, 'Adicionar reserva');
    const f = elementos(a).find(e => e.type === 'form' && e.props.ref) as Elemento;
    const { ed, visto } = editorFalso(400);
    (f.props.ref as { current: unknown }).current = ed; m.t.efeitos();
    assert.deepEqual(visto.rolou, [{ block: 'center', behavior: 'smooth' }], 'rolou a section, não o form');
    assert.equal(visto.focos.length, 1);
    await clicar(m, 'Adicionar reserva'); m.t.efeitos();
    assert.deepEqual(visto.rolou, [{ block: 'center', behavior: 'smooth' }, { block: 'center', behavior: 'smooth' }], 'segundo clique no mesmo botão rola de novo');
    assert.equal(visto.focos.length, 2, 'e foca de novo');
    m.render(); m.t.efeitos();
    assert.equal(visto.rolou.length, 2, 'render sem clique não rola');
  });
  // O segundo clique não pode trocar o botão que abriu pelo campo que recebeu o foco: ao fechar, o foco volta ao botão.
  const g = globalThis as { document?: unknown };
  const antesD = g.document;
  let voltas = 0;
  const botaoQueAbriu = { isConnected: true, focus: () => { voltas++; } };
  const corpo = {};
  const doc = { body: corpo, activeElement: botaoQueAbriu as unknown };
  g.document = doc;
  try {
    await comJanela(async () => {
      const m = montar(() => convites(false), []);
      await pronto(m);
      const a = await clicar(m, 'Adicionar reserva');
      const f = elementos(a).find(e => e.type === 'form' && e.props.ref) as Elemento;
      const campo = { isConnected: false, focus: () => { doc.activeElement = campo; } };
      (f.props.ref as { current: unknown }).current = { closest: () => null, getBoundingClientRect: () => ({ height: 300 }), scrollIntoView: () => undefined, querySelector: () => campo };
      m.t.efeitos();
      doc.activeElement = botaoQueAbriu; // a pessoa clica de novo no mesmo botão
      await clicar(m, 'Adicionar reserva'); m.t.efeitos();
      assert.equal(doc.activeElement, campo, 'o foco foi para o campo');
      doc.activeElement = corpo; await clicar(m, 'Cancelar'); m.t.efeitos();
      assert.equal(voltas, 1, 'foco devolvido ao botão que abriu, não ao campo que sumiu');
    });
  } finally { g.document = antesD; }
});

test('usabilidade (item 5): o aviso verde de um comando da vaga nasce no cartão dela e vem para a vista; comando sem vaga continua no topo', async () => {
  await comJanela(async () => {
    const m = montar(() => convites(false), [ok({ vagaId: VAGA, reservaId: RES })]);
    await pronto(m);
    const a = await clicar(m, 'Remover Ana Souza');
    const avisos = elementos(a).filter(e => e.type === 'p' && 'data-aviso' in e.props && texto(e) === 'Reserva removida.');
    assert.equal(avisos.length, 1, 'um aviso só');
    const cartao = elementos(a).find(e => e.type === 'article' && e.props['aria-label'] === 'Vaga Monitor')!;
    assert.ok(elementos(cartao).includes(avisos[0]), 'dentro do cartão da vaga, perto de onde a pessoa clicou');
    assert.ok(avisos[0].props.ref);
    const b = blocoFalso();
    (avisos[0].props.ref as { current: unknown }).current = b.el; m.t.efeitos();
    assert.deepEqual(b.rolou, [{ block: 'nearest', behavior: 'smooth' }]);
    assert.equal(b.focos.length, 0);
    m.render(); m.t.efeitos();
    assert.equal(b.rolou.length, 1, 'uma vez por aviso');
  });
  await comJanela(async () => {
    const m = montar(() => convites(false), [ok({ vagaId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' })]);
    await pronto(m);
    await clicar(m, 'Nova vaga');
    const a = await salvar(m);
    assert.equal(m.posts[0].corpo.acao, 'criar_vaga');
    const aviso = elementos(a).find(e => e.type === 'p' && 'data-aviso' in e.props && texto(e) === 'Vaga criada.'); assert.ok(aviso); assert.equal(aviso.props.role, undefined, 'quem fala é a área fixa');
    assert.equal(elementos(a).filter(e => e.type === 'article').some(x => elementos(x).includes(aviso)), false, 'sem vaga: aviso no topo');
    const b = blocoFalso();
    (aviso.props.ref as { current: unknown }).current = b.el; m.t.efeitos();
    assert.equal(b.rolou.length, 1);
  }, { funcao: 'Garçom', tarefas: '', data: '2027-06-05', horaInicio: '15:00', horaFim: '19:00', valor: '' });
});

test('P3 (g) de 28/12: depois de um comando, o aviso verde diz "Atualizando a equipe…" até a releitura voltar; o resumo fica ocupado', async () => {
  await comJanela(async () => {
    let lenta = false; let soltar = () => undefined as void;
    const eq = () => (lenta ? new Promise(r => { soltar = () => { lenta = false; r(equipe); }; }) : equipe);
    const m = montar(() => convites(false), [ok({ vagaId: VAGA, reservaId: RES })], eq);
    await pronto(m);
    lenta = true;
    let a = await clicar(m, 'Remover Ana Souza');
    const aviso = () => elementos(a).find(e => e.type === 'p' && 'data-aviso' in e.props && texto(e).startsWith('Reserva removida.'))!;
    assert.equal(texto(aviso()), 'Reserva removida. Atualizando a equipe…', 'enquanto a equipe relê');
    const resumo = () => elementos(a).find(e => e.props['aria-label'] === 'Resumo da equipe');
    assert.ok(resumo()); assert.equal(resumo()!.props['aria-busy'], true);
    soltar();
    for (let i = 0; i < 6; i++) await tique();
    a = m.render();
    assert.equal(texto(aviso()), 'Reserva removida.', 'depois da releitura, só o aviso');
    assert.ok(resumo()); assert.equal(resumo()!.props['aria-busy'], undefined);
  });
});

test('leitor de tela (30/12): a área do aviso existe vazia antes do comando, recebe o texto e é a única que fala', async () => {
  await comJanela(async () => {
    let solta: () => void = () => undefined; const espera = new Promise<void>(r => { solta = r; });
    const m = montar(() => convites(false), [ok({ vagaId: VAGA, reservaId: RES }), async () => { await espera; return ok({ vagaId: VAGA, reservaId: RES })(); }]);
    let a: unknown = await pronto(m);
    const anuncio = () => { const xs = elementos(a).filter(e => 'data-anuncio' in e.props); assert.equal(xs.length, 1, 'uma área só, sempre montada'); assert.equal(xs[0].props.role, 'status'); return texto(xs[0]); };
    assert.equal(anuncio(), '', 'montada e vazia antes de qualquer comando');
    a = await clicar(m, 'Remover Ana Souza');
    assert.equal(anuncio(), 'Reserva removida.');
    const comTexto = elementos(a).filter(e => e.props.role === 'status' && texto(e) === 'Reserva removida.');
    assert.equal(comTexto.length, 1, 'o aviso verde não tem role: o texto é anunciado uma vez só');
    // O mesmo aviso de novo: durante o envio a área diz "Enviando…" (só ela tem role), e depois o texto entra outra vez.
    const b = botao(a, 'Remover Ana Souza'); assert.ok(b); (b.props.onClick as () => void)();
    a = m.render(); assert.equal(anuncio(), 'Enviando… aguarde a resposta.');
    const enviando = elementos(a).filter(e => e.type === 'p' && texto(e) === 'Enviando… aguarde a resposta.');
    assert.equal(enviando.length, 2, 'a área fixa e a mensagem à vista');
    assert.equal(enviando.filter(e => e.props.role === 'status').length, 1, 'anunciado uma vez só');
    solta(); for (let i = 0; i < 8; i++) await tique();
    a = m.render(); assert.equal(anuncio(), 'Reserva removida.');
  });
});

test('releitura que falha depois de um comando certo: o aviso verde fica, o erro diz que não recarregou e "Recarregar a equipe" lê de novo', async () => {
  await comJanela(async () => {
    let falhar = false;
    const eq = () => (falhar ? Promise.reject(new Error('rede')) : equipe);
    const m = montar(() => convites(false), [ok({ vagaId: VAGA, reservaId: RES })], eq);
    await pronto(m);
    falhar = true;
    let a = await clicar(m, 'Remover Ana Souza');
    assert.ok(elementos(a).some(e => e.type === 'p' && 'data-aviso' in e.props && texto(e) === 'Reserva removida.'), 'o comando deu certo e o aviso fica, sem "Atualizando"');
    const alerta = elementos(a).find(e => e.props.role === 'alert');
    assert.ok(alerta); assert.match(texto(alerta), /O comando foi salvo, mas não foi possível recarregar a equipe/);
    assert.ok(botao(alerta, 'Recarregar a equipe'), 'a saída fica à mão, dentro do alerta');
    a = await clicar(m, 'Recarregar a equipe');
    const alerta2 = elementos(a).find(e => e.props.role === 'alert');
    assert.ok(alerta2 && botao(alerta2, 'Recarregar a equipe'), 'falhou de novo: erro e botão continuam');
    assert.match(texto(alerta2!), /Não foi possível recarregar a equipe agora/);
    assert.ok(elementos(a).some(e => e.type === 'p' && 'data-aviso' in e.props && texto(e) === 'Reserva removida.'), 'e o aviso que confirma o salvo também');
    falhar = false;
    a = await clicar(m, 'Recarregar a equipe');
    assert.equal(elementos(a).some(e => e.props.role === 'alert'), false, 'recarregou: o erro some');
    assert.equal(botao(a, 'Recarregar a equipe'), undefined);
    assert.equal(elementos(a).some(e => texto(e) === 'Reserva removida.'), false, 'o aviso antigo não volta ao lado da recarga');
  });
  // P2 da Fable r2: o erro que some (abrir um formulário) não rola a tela até o aviso antigo.
  await comJanela(async () => {
    const m2 = montar(() => convites(false), [ok({ vagaId: VAGA, reservaId: RES })], (() => { let n = 0; return () => (n++ ? Promise.reject(new Error('rede')) : equipe); })());
    await pronto(m2);
    let a = await clicar(m2, 'Remover Ana Souza');
    assert.ok(elementos(a).some(e => e.props.role === 'alert'));
    const avisoP = elementos(a).find(e => e.type === 'p' && 'data-aviso' in e.props && texto(e) === 'Reserva removida.')!;
    const b = blocoFalso();
    (avisoP.props.ref as { current: unknown }).current = b.el;
    a = await clicar(m2, 'Convidar Ana Souza');
    m2.t.efeitos(); a = m2.render(); m2.t.efeitos();
    assert.equal(elementos(a).some(e => e.props.role === 'alert'), false, 'abrir o formulário limpa o erro');
    assert.equal(b.rolou.length, 0, 'e não rola até o aviso que já estava na tela');
  });
});

test('usabilidade (item 6): a Gestão lê "aguardando sua aprovação" e "depois que você aprovar"; o operador continua lendo "da Gestão"', async () => {
  await comJanela(async () => {
    const pendente = () => { const c = convites(false); Object.assign(c.vagas[0].reservas[0], { aprovada: false, aprovacaoVale: false, jaConvidado: false }); return c; };
    let m = montar(pendente, []);
    await pronto(m);
    let a = await clicar(m, 'Adicionar reserva');
    assert.match(texto(a), /Ana Souza · aguardando sua aprovação/);
    assert.match(texto(a), /Ela só recebe convite depois que você aprovar valor e compensação\./);
    assert.doesNotMatch(texto(a), /aprovação da Gestão|a Gestão aprovar/);
    m = montar(pendente, [], { ...equipe, veValores: false });
    await pronto(m);
    a = await clicar(m, 'Adicionar reserva');
    assert.match(texto(a), /Ana Souza · aguardando aprovação da Gestão/);
    assert.match(texto(a), /Ela só recebe convite depois que a Gestão aprovar valor e compensação\./);
  });
});

/** M02-F1c.2: equipe sugerida na festa (bloco, criar as que faltam com seleção, 409 de tela antiga, quem só consulta). */
const funcaoSug = (chave: string, rotulo: string, exigidas: number, abertas: number, extra: object = {}) => ({ chave, rotulo, exigidas, abertas,
  faltam: Math.max(0, exigidas - abertas), sobram: Math.max(0, abertas - exigidas), titularesFaltando: exigidas, inicioLocal: '2027-06-05T14:00', fimLocal: '2027-06-05T20:00',
  foraDoHorario: true, ajuste: null, ...extra });
const REGRA = '77777777-7777-4777-8777-777777777777';
function comSugestao(extra: object = {}, sug: object = {}) {
  const funcoes = [funcaoSug('monitor', 'Monitor', 2, 1), funcaoSug('garçom', 'Garçom', 1, 0),
    funcaoSug('recreador', 'Recreador', 1, 0, { faltam: 0, ajuste: { motivo: 'TURNO_LONGO', mensagem: 'O turno passa de 16 horas: ajuste a folga na regra.' } })];
  return { ...equipe, ...extra, sugestao: { ok: true, aplicavel: true, podeEditarRegra: true, regraId: REGRA, regraRevisao: 4, convidados: 40, faixa: { de: 1, ate: 50 }, funcoes, faltam: 2, sobram: 0, titularesFaltando: 4, ajustes: 1, ...sug } };
}
const MSG_MUDOU_TELA = 'A equipe sugerida mudou desde que a tela foi aberta (outra pessoa criou vagas ou mudou a regra). Atualize a tela.';

test('equipe sugerida: bloco com a diferença por função, motivo do ajuste e link da regra; criar manda a prévia e a seleção, sem centavos', async () => {
  await comJanela(async () => {
    const m = montar(() => convites(false), [ok({ vagaIds: ['x'], criadas: 1 })], comSugestao());
    let a = await pronto(m);
    const t = texto(a);
    assert.match(t, /Equipe sugerida/);
    assert.match(t, /para 40 convidados \(faixa de 1 a 50\)/);
    assert.match(t, /Monitor: a regra pede 2, a festa tem 1 vaga aberta · falta 1 vaga/);
    assert.match(t, /Garçom: a regra pede 1, a festa tem 0 vagas abertas · falta 1 vaga/);
    assert.match(t, /Recreador: .*não dá para criar.*O turno passa de 16 horas/);
    // r2 (P3-1 da Fable): a folga da regra tem texto neutro; "passa do horário" fica para o aviso do comando.
    assert.match(t, /Monitor: .*turno 14:00 às 20:00 \(com a folga da regra\)/);
    assert.doesNotMatch(t, /passa do horário da festa/);
    assert.match(t, /Ver ou mudar a regra de equipe por pacote/);
    // r2 (P3-4 da Fable): o aviso de ajuste usa a classe da folha de estilo, sem estilo embutido.
    const aviso = elementos(a).find(e => e.type === 'span' && /passa de 16 horas/.test(texto(e)));
    assert.ok(aviso && String(aviso.props.className).includes('sugestaoAjuste') && aviso.props.style === undefined, 'aviso sem style embutido');
    a = await clicar(m, 'Criar as vagas que faltam');
    const campos = elementos(a).filter(e => e.type === 'input' && String(e.props.name).startsWith('criar:'));
    assert.deepEqual(campos.map(e => [e.props.name, e.props.max, e.props.defaultValue]), [['criar:monitor', 1, 1], ['criar:garçom', 1, 1]], 'função com ajuste não vira campo');
    a = await salvar(m);
    assert.equal(m.posts.length, 1);
    const c = m.posts[0].corpo;
    assert.equal(c.acao, 'aplicar_sugestao');
    assert.deepEqual([c.regraId, c.regraRevisao], [REGRA, 4]);
    assert.deepEqual(c.previa, [{ chave: 'monitor', faltam: 1 }, { chave: 'garçom', faltam: 1 }], 'a prévia é só das funções criáveis (como previaDe no servidor)');
    assert.deepEqual(c.selecao, [{ chave: 'monitor', quantidade: 1 }, { chave: 'garçom', quantidade: 0 }]);
    assert.equal(typeof c.chave, 'string');
    assert.doesNotMatch(JSON.stringify(c), /entavos/);
    assert.match(texto(a), /1 vaga criada pela equipe sugerida, sem valor/);
  }, { 'criar:monitor': '1', 'criar:garçom': '0' });
});

test('M02-F1c.3: faixa sem teto aparece como "de 51 em diante"; o link da regra segue quem pode editá-la, não quem vê valores', async () => {
  await comJanela(async () => {
    let t = texto(await pronto(montar(() => convites(false), [], comSugestao({}, { convidados: 80, faixa: { de: 51, ate: 32767 } }))));
    assert.match(t, /para 80 convidados \(faixa de 51 em diante\)/);
    assert.doesNotMatch(t, /32767/);
    t = texto(await pronto(montar(() => convites(false), [], comSugestao({ veValores: true }, { podeEditarRegra: false }))));
    assert.match(t, /Ver a regra de equipe por pacote/, 'vê valores, mas não edita a regra');
    assert.doesNotMatch(t, /Ver ou mudar/);
    t = texto(await pronto(montar(() => convites(false), [], comSugestao({ veValores: false }, { podeEditarRegra: true }))));
    assert.match(t, /Ver ou mudar a regra de equipe por pacote/, 'edita a regra, mesmo sem ver valores na festa');
  });
});

test('equipe sugerida: escolher zero ou mais do que falta não envia nada', async () => {
  for (const campos of [{ 'criar:monitor': '0', 'criar:garçom': '0' }, { 'criar:monitor': '2', 'criar:garçom': '0' }, { 'criar:monitor': '1.5', 'criar:garçom': '0' }]) {
    await comJanela(async () => {
      const m = montar(() => convites(false), [], comSugestao());
      await pronto(m);
      await clicar(m, 'Criar as vagas que faltam');
      const a = await salvar(m);
      assert.equal(m.posts.length, 0, JSON.stringify(campos));
      assert.match(texto(a), /Escolha ao menos uma vaga para criar\.|no máximo o que falta/);
    }, campos);
  }
});

test('equipe sugerida: 409 de tela antiga mostra "Recarregar a equipe"; recarregar reabre o formulário com o que falta agora', async () => {
  await comJanela(async () => {
    let atual: object = comSugestao();
    // A leitura da equipe devolve o estado do momento: a outra aba já criou tudo quando esta recarrega.
    const m = montar(() => convites(false), [async () => ({ status: 409, json: async () => ({ ok: false, erro: MSG_MUDOU_TELA }) })], () => atual);
    await pronto(m);
    await clicar(m, 'Criar as vagas que faltam');
    let a = await salvar(m);
    assert.match(texto(a), /A equipe sugerida mudou desde que a tela foi aberta/);
    assert.ok(botao(a, 'Recarregar a equipe'), 'botão de recarregar');
    atual = comSugestao({}, { faltam: 0, funcoes: [funcaoSug('monitor', 'Monitor', 2, 2), funcaoSug('garçom', 'Garçom', 1, 1)], ajustes: 0 });
    a = await clicar(m, 'Recarregar a equipe');
    for (let i = 0; i < 6; i++) await tique();
    m.t.efeitos(); a = m.render();
    assert.ok(elementos(a).some(e => e.type === 'h3' && texto(e) === 'Criar as vagas que faltam'), 'o formulário reabre');
    assert.match(texto(a), /Não falta mais nenhuma vaga pela regra\./);
    assert.match(texto(a), /As vagas abertas já cobrem o que a regra pede\./);
    assert.equal(m.posts.length, 1, 'nada é reenviado sozinho');
  }, { 'criar:monitor': '1', 'criar:garçom': '1' });
});

test('equipe sugerida: quem só consulta vê sem botão; sem a 170 avisa que criar não está disponível; motivo sem sugestão; sem a 169 não há bloco', async () => {
  await comJanela(async () => {
    let m = montar(() => convites(false), [], comSugestao({ podeOperar: false, veValores: false }, { aplicavel: false, podeEditarRegra: false }));
    let a = await pronto(m);
    assert.match(texto(a), /Só quem opera a festa cria as vagas que faltam\./);
    // r2 (P3-3 da Fable): quem não é Gestão não muda a regra; o link só diz "Ver".
    assert.match(texto(a), /Ver a regra de equipe por pacote/);
    assert.doesNotMatch(texto(a), /Ver ou mudar a regra/);
    assert.equal(botao(a, 'Criar as vagas que faltam'), undefined);
    m = montar(() => convites(false), [], comSugestao({}, { aplicavel: false }));
    a = await pronto(m);
    assert.match(texto(a), /Criar as vagas sugeridas ainda não está disponível/);
    assert.equal(botao(a, 'Criar as vagas que faltam'), undefined);
    m = montar(() => convites(false), [], { ...equipe, sugestao: { ok: false, aplicavel: false, regraId: null, regraRevisao: null, convidados: null, motivo: 'PACOTE_NAO_IDENTIFICADO', mensagem: 'O contrato desta festa não identifica o pacote: não há equipe sugerida.' } });
    a = await pronto(m);
    assert.match(texto(a), /não identifica o pacote/);
    assert.equal(botao(a, 'Criar as vagas que faltam'), undefined);
    m = montar(() => convites(false), [], { ...equipe, sugestao: null });
    a = await pronto(m);
    assert.doesNotMatch(texto(a), /Equipe sugerida/);
  });
});

test('equipe sugerida: um aviso de horário para o lote; "Salvar mesmo assim" reenvia com nova chave e o aviso verde diz quantas o servidor criou', async () => {
  await comJanela(async () => {
    const aviso = { tipo: 'FORA_DO_HORARIO', mensagem: 'O turno passa do horário da festa (15:00–19:00). Monitor: 14:00–20:00; Garçom: 14:00–20:00.' };
    const m = montar(() => convites(false), [async () => ({ status: 409, json: async () => ({ ok: false, codigo: 'AVISOS', erro: 'Confira os avisos.', avisos: [aviso] }) }), ok({ vagaIds: ['x', 'y'], criadas: 2 })], comSugestao());
    await pronto(m);
    await clicar(m, 'Criar as vagas que faltam');
    let a = await salvar(m);
    assert.match(texto(a), /Monitor: 14:00–20:00; Garçom: 14:00–20:00/);
    a = await clicar(m, 'Salvar mesmo assim');
    for (let i = 0; i < 6; i++) await tique();
    a = m.render();
    assert.equal(m.posts.length, 2);
    assert.equal(m.posts[0].corpo.confirmarAvisos, undefined);
    assert.equal(m.posts[1].corpo.confirmarAvisos, true);
    assert.notEqual(m.posts[0].corpo.chave, m.posts[1].corpo.chave);
    assert.deepEqual(m.posts[1].corpo.selecao, m.posts[0].corpo.selecao);
    assert.match(texto(a), /2 vagas criadas pela equipe sugerida, com os avisos conferidos, sem valor/);
  }, { 'criar:monitor': '1', 'criar:garçom': '1' });
});

test('r2 (P2-2 do Astra): função só nas vagas da festa aparece como sobra, sem turno, fora da prévia e da seleção', async () => {
  await comJanela(async () => {
    const funcoes = [funcaoSug('monitor', 'Monitor', 2, 1),
      funcaoSug('cozinha', 'Cozinha', 0, 2, { soNaFesta: true, inicioLocal: '', fimLocal: '', foraDoHorario: false, titularesFaltando: 0 })];
    const m = montar(() => convites(false), [ok({ vagaIds: ['x'], criadas: 1 })], comSugestao({}, { funcoes, faltam: 1, sobram: 2, ajustes: 0 }));
    let a = await pronto(m);
    const t = texto(a);
    assert.match(t, /Cozinha: a regra não pede, a festa tem 2 vagas abertas · 2 vagas a mais que a regra/);
    assert.doesNotMatch(t, /Cozinha[^·]*·[^·]*· turno/);
    assert.match(t, /Há vagas a mais do que a regra pede/);
    a = await clicar(m, 'Criar as vagas que faltam');
    const campos = elementos(a).filter(e => e.type === 'input' && String(e.props.name).startsWith('criar:'));
    assert.deepEqual(campos.map(e => e.props.name), ['criar:monitor']);
    await salvar(m);
    assert.deepEqual(m.posts[0].corpo.previa, [{ chave: 'monitor', faltam: 1 }]);
    assert.deepEqual(m.posts[0].corpo.selecao, [{ chave: 'monitor', quantidade: 1 }]);
  }, { 'criar:monitor': '1' });
});

test('r2 (P3-2 da Fable): o histórico resume o lote pelo rótulo gravado no recibo', async () => {
  await comJanela(async () => {
    const recibo = { regraRevisao: 4, faixa: { de: 1, ate: 50 }, convidados: 40, avisos: [],
      funcoes: [{ funcao: 'Monitor Bilíngue', faltavam: 2, pedidas: 2 }, { funcao: 'Garçom', faltavam: 1, pedidas: 0 }], resultado: { vagaIds: ['a', 'b'], criadas: 2 } };
    const eq = { ...equipe, eventos: [{ tipo: 'SUGESTAO_APLICADA', em: '2027-06-01T13:00:00.000Z', usuario: 'Gestão', vagaId: null, prestadorId: null, dados: recibo, valores: null }] };
    const m = montar(() => convites(false), [], eq);
    const a = await pronto(m);
    assert.match(texto(a), /Monitor Bilíngue 2/);
    assert.doesNotMatch(texto(a), /Garçom 0|monitor bil/);
  });
});

/**
 * Tela A (21/12/2026, simplificação escolhida por Felipe): resumo do topo, uma ação de destaque por situação, "Chamar pelo
 * WhatsApp" encadeando os comandos que já existem, "Avisar pelo WhatsApp" sem link e "Mais opções".
 */
const P2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', RES2 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const APROV0 = '11111111-1111-4111-8111-111111111111', APROV = '99999999-9999-4999-8999-999999999999';
const cadastro = [
  { id: 'p1', tipo: 'PESSOA', nome: 'Ana Souza', telefone: '61999990000', funcoes: ['Monitor'], ativo: true, revisao: 1, valorPadraoCentavos: 17000 },
  { id: P2, tipo: 'PESSOA', nome: 'Bia Lima', telefone: null, funcoes: [], ativo: true, revisao: 1, valorPadraoCentavos: 15000 },
];
type ReservaFalsa = { id: string; prestadorId: string; nome: string; telefone: string | null; ordem: number; ativo: boolean; aprovada: boolean; aprovacaoVale: boolean; jaConvidado: boolean;
  aprovacao: string | null; valorCentavos?: number | null; compensacaoCentavos?: number | null };
const anaAprovada = (): ReservaFalsa => ({ id: RES, prestadorId: 'p1', nome: 'Ana Souza', telefone: '61999990000', ordem: 1, ativo: true, aprovada: true, aprovacaoVale: true, jaConvidado: false,
  aprovacao: APROV0, valorCentavos: 18000, compensacaoCentavos: 0 });
const biaPendente = (): ReservaFalsa => ({ id: RES2, prestadorId: P2, nome: 'Bia Lima', telefone: null, ordem: 1, ativo: true, aprovada: false, aprovacaoVale: false, jaConvidado: false, aprovacao: null });

/** Servidor de mentira com estado: cada comando muda o que a próxima leitura devolve (versão da lista, aprovação, convite). */
function servidor(reservas: ReservaFalsa[], gestao = true) {
  const st = { reservas, lista: 'a'.repeat(64), revisao: 3, convite: null as null | Record<string, unknown>, n: 0 };
  const mudaLista = () => { st.n++; st.lista = String(st.n).repeat(64); };
  const ler = () => {
    const prox = st.convite ? null : st.reservas.find(r => r.aprovacaoVale && !r.jaConvidado) ?? null;
    return { instalado: true, convitesNoPlano: true, veValores: gestao, podeOperar: true, buffet: 'Buffet Sintético', vagas: [{
      vagaId: VAGA, revisao: st.revisao, lista: st.lista, funcao: 'Monitor', inicio: '2027-06-05T15:00', fim: '2027-06-05T19:00', encerrada: false, revisarTurno: false,
      situacao: st.convite ? 'AGUARDANDO' : 'DESCOBERTA', oQueFazer: null, proxima: prox ? { reservaId: prox.id, nome: prox.nome } : null, convite: st.convite, historico: [],
      reservas: st.reservas.map(r => { const c: ReservaFalsa = { ...r }; if (!gestao) { delete c.valorCentavos; delete c.compensacaoCentavos; } return c; }),
    }] };
  };
  const executar = (corpo: Record<string, unknown>) => {
    if (corpo.acao === 'adicionar_reserva') { st.reservas.push({ ...biaPendente(), ordem: st.reservas.length + 1 }); mudaLista(); return { vagaId: VAGA, reservaId: RES2 }; }
    const r = st.reservas.find(x => x.id === corpo.reservaId)!;
    if (corpo.acao === 'aprovar_reserva') {
      Object.assign(r, { aprovada: true, aprovacaoVale: true, aprovacao: APROV, valorCentavos: corpo.valorCentavos, compensacaoCentavos: corpo.compensacaoCentavos }); mudaLista();
      return { vagaId: VAGA, reservaId: r.id };
    }
    st.convite = { id: OFERTA, prestadorId: r.prestadorId, nome: r.nome, telefone: r.telefone, prazo: '2027-06-04T15:00:00.000Z', emissoes: 1, linkAbertoEm: null }; st.revisao++;
    return { vagaId: VAGA, ofertaId: OFERTA, prazo: '2027-06-04T15:00:00.000Z', revisao: st.revisao, segredo: 'S'.repeat(43) };
  };
  return { st, ler, executar };
}
type Resposta = () => Promise<{ status: number; json: () => Promise<unknown> }>;
/** Monta a tela sobre o servidor de mentira; `especiais` troca a resposta do POST de índice n (falha, aviso, rede). */
function comServidor(srv: ReturnType<typeof servidor>, eq: unknown = equipe, especiais: Record<number, Resposta> = {}, recusa?: (url: string) => boolean) {
  const fila: Resposta[] = [];
  const m = montar(srv.ler, fila, eq, cadastro, recusa);
  for (let i = 0; i < 10; i++) fila.push(async () => { const n = m.posts.length - 1; return especiais[n] ? especiais[n]() : ok(srv.executar(m.posts[n].corpo))(); });
  return m;
}
async function assentar(m: ReturnType<typeof montar>) { for (let i = 0; i < 60; i++) await tique(); m.render(); m.t.efeitos(); return m.render(); }
async function escolher(m: ReturnType<typeof montar>, prestadorId: string) {
  const sel = elementos(m.render()).find(e => e.type === 'select' && e.props.name === 'prestadorId' && e.props.onChange) as Elemento; assert.ok(sel, 'select do profissional');
  (sel.props.onChange as (ev: unknown) => void)({ target: { value: prestadorId } });
  return m.render();
}
const acoes = (m: ReturnType<typeof montar>) => m.posts.map(p => p.corpo.acao);
const campo = (a: unknown, nome: string) => elementos(a).find(e => (e.type === 'input' || e.type === 'select') && e.props.name === nome);
const CAMPOS = { valorChamar: '150,00', compensacaoChamar: '', prazoMinutos: '1440' };

const topo = (arv: unknown) => { const r = elementos(arv).find(e => e.props.role === 'status' && e.props['aria-label'] === 'Resumo da equipe'); assert.ok(r, 'resumo'); return elementos(r).filter(e => e.type === 'li' || e.type === 'p').map(texto); };
test('proposta C: resumo do topo em uma frase; pendências só quando existem', async () => {
  const titular = { designacaoId: 'd1', prestadorId: 'p1', nome: 'Ana Souza', tipo: 'PESSOA', desde: '2027-06-01T10:00', valorCentavos: 18000, aConfirmar: false, conflitos: [] };
  const v = equipe.vagas[0];
  const eq = { ...equipe, pendentes: { descobertas: 2, aRevisar: 0, conflitos: 0, aConfirmar: 0 }, vagas: [{ ...v, id: 'v-a', titular }, { ...v, id: 'v-b' }, { ...v, id: 'v-c' }, { ...v, id: 'v-d', encerrada: true, encerradaMotivo: 'sobrou' }] };
  const base = convites(true).vagas[0];
  const c = () => ({ ...convites(false), vagas: [{ ...base, vagaId: 'v-a', situacao: 'COBERTA', convite: null }, { ...base, vagaId: 'v-b' }, { ...base, vagaId: 'v-c', situacao: 'DESCOBERTA', convite: null },
    { ...base, vagaId: 'v-d', situacao: 'ENCERRADA', encerrada: true, convite: null }] });
  let a = await pronto(montar(c, [], eq));
  assert.deepEqual(topo(a), ['1 de 3 vagas preenchidas · faltam 2', '1 aguardando resposta', '1 vaga sem ninguém chamado'], 'a vaga encerrada não conta');
  assert.doesNotMatch(texto(a), /Pendências:|vaga\(s\)|turno\(s\)|valor\(es\)/);
  // Pendências maiores que zero aparecem; as zeradas, não.
  a = await pronto(montar(c, [], { ...eq, pendentes: { descobertas: 2, aRevisar: 1, conflitos: 2, aConfirmar: 1 } }));
  assert.deepEqual(topo(a), ['1 de 3 vagas preenchidas · faltam 2', '1 aguardando resposta', '1 vaga sem ninguém chamado', '1 turno a revisar', '2 conflitos de horário', '1 valor a confirmar']);
  // Sem a 168 (convites não instalados): ninguém aguarda; quem não tem titular está sem ninguém.
  a = await pronto(montar(() => ({ instalado: false, convitesNoPlano: false, vagas: [] }), [], eq));
  assert.deepEqual(topo(a), ['1 de 3 vagas preenchidas · faltam 2'], 'sem convites, ninguém aguarda');
});

test('tela A (itens 2, 3 e 5): uma ação de destaque por situação; o resto fica em "Mais opções" e nada some', async () => {
  // Descoberta, no plano: "Chamar pelo WhatsApp" em destaque e "Escalar direto" ao lado, os dois fora de recolhível.
  let a = await pronto(montar(() => convites(false), []));
  const chamarB = botao(a, 'Chamar pelo WhatsApp')!, escalar = botao(a, 'Escalar direto')!;
  assert.equal(chamarB.props.className, 'primary destaque'); assert.equal(chamarB.props['aria-label'], 'Chamar pelo WhatsApp: Monitor');
  assert.notEqual(escalar.props.className, 'primary destaque');
  assert.equal(dentroDeDetails(a, chamarB), false); assert.equal(dentroDeDetails(a, escalar), false);
  assert.equal(elementos(a).filter(e => e.type === 'button' && e.props.className === 'primary destaque').length, 1, 'uma ação de destaque só no cartão');
  const mais = elementos(a).find(e => e.type === 'details' && e.props.className === 'maisOpcoes')!; assert.ok(mais, 'Mais opções');
  assert.equal(mais.props.open, undefined, 'fechado');
  for (const r of ['Alterar vaga', 'Encerrar vaga', 'Adicionar reserva', 'Aprovar de novo Ana Souza', 'Convidar Ana Souza', 'Remover Ana Souza', 'Subir Ana Souza', 'Descer Ana Souza']) {
    const b = elementos(mais).find(e => e.type === 'button' && (texto(e) === r || e.props['aria-label'] === r)); assert.ok(b, r + ' em Mais opções');
  }
  assert.match(texto(a), /Vaga descoberta\./);
  assert.doesNotMatch(texto(a), /Situação:/);
  // Convite aguardando, sem o link à mão (página recarregada): "Gerar link novo" é a ação de destaque, com a explicação; Revogar em Mais opções.
  a = await pronto(montar(() => convites(true), []));
  const gerar = botao(a, 'Gerar link novo')!;
  assert.equal(gerar.props.className, 'primary destaque'); assert.equal(dentroDeDetails(a, gerar), false);
  assert.match(texto(a), /Aguardando Ana Souza até 04\/06 às 12:00/);
  assert.match(texto(a), /Gerar link novo faz o link anterior parar de funcionar/);
  assert.equal(botao(a, 'Chamar pelo WhatsApp'), undefined);
  const revogar = botao(a, 'Revogar convite de Ana Souza')!; assert.equal(dentroDeDetails(a, revogar), true);
  assert.ok(botao(a, 'Escalar direto'), 'escalar direto continua alcançável com convite aguardando'); assert.equal(dentroDeDetails(a, botao(a, 'Escalar direto')!), true);
  // Turno a revisar: a ação de destaque é revisar.
  const rev = { mudou: ['data'], antes: { data: '2027-06-05' }, depois: { data: '2027-06-06' } };
  a = await pronto(montar(() => convites(false), [], { ...equipe, vagas: [{ ...equipe.vagas[0], revisar: rev }] }));
  assert.equal(botao(a, 'Revisar turno')!.props.className, 'primary destaque');
  assert.equal(botao(a, 'Chamar pelo WhatsApp'), undefined);
});

test('tela A (item 3): com o link à mão, a "Mensagem pronta" é o destaque (Copiar e Abrir no WhatsApp) e "Gerar link novo" vai para Mais opções', async () => {
  await comJanela(async () => {
    const m = montar(() => convites(true), [ok({ vagaId: VAGA, ofertaId: OFERTA, prazo: '2027-06-04T15:00:00.000Z', segredo: 'S'.repeat(43) })]);
    await pronto(m);
    const a = await clicar(m, 'Gerar link novo');
    const bloco = comRef(a, 'div', /^Mensagem pronta/)!; assert.ok(bloco);
    assert.equal(dentroDeDetails(a, bloco), false);
    assert.equal(elementos(bloco).find(e => e.type === 'a')!.props.className, 'button primary destaque');
    const gerar = botao(a, 'Gerar link novo')!; assert.equal(dentroDeDetails(a, gerar), true); assert.notEqual(gerar.props.className, 'primary destaque');
  });
});

test('tela A (item 2): fora do plano dos convites ou sem a 168, a vaga descoberta tem "Escalar" como hoje, sem "Chamar pelo WhatsApp"', async () => {
  for (const c of [() => convites(false, false), () => ({ instalado: false, convitesNoPlano: true, vagas: [] }), () => ({ instalado: false, convitesNoPlano: false, vagas: [] })]) {
    const m = montar(c, []);
    let a = await pronto(m);
    assert.equal(botao(a, 'Chamar pelo WhatsApp'), undefined);
    assert.equal(botao(a, 'Escalar direto'), undefined);
    const escalar = botao(a, 'Escalar')!; assert.ok(escalar, 'Escalar');
    assert.equal(escalar.props.className, 'primary destaque'); assert.equal(dentroDeDetails(a, escalar), false);
    a = await clicar(m, 'Escalar');
    assert.match(texto(a), /Escalar Monitor/, 'abre o formulário de escalar de sempre');
  }
  // Sem poder operar: nenhuma ação.
  const a = await pronto(montar(() => convites(false), [], { ...equipe, podeOperar: false }));
  assert.equal(botao(a, 'Chamar pelo WhatsApp'), undefined); assert.equal(botao(a, 'Escalar'), undefined);
});

test('tela A (item 2): o formulário único vem com a reserva aprovada e o valor dela; outra pessoa traz o valor da vaga ou o padrão do cadastro', async () => {
  await comJanela(async () => {
    const m = comServidor(servidor([anaAprovada()]));
    await pronto(m);
    let a = await clicar(m, 'Chamar pelo WhatsApp');
    const ed = editorDe(a)!; assert.ok(ed, 'formulário aberto');
    const cartao = elementos(a).find(e => e.type === 'article' && e.props['aria-label'] === 'Vaga Monitor')!;
    assert.ok(elementos(cartao).includes(ed), 'o formulário abre dentro do cartão da vaga');
    assert.match(texto(ed), /Chamar pelo WhatsApp: Monitor/);
    assert.equal(campo(a, 'prestadorId')!.props.value, 'p1', 'a reserva aprovada e válida vem escolhida');
    assert.equal(campo(a, 'valorChamar')!.props.defaultValue, '180', 'valor da reserva');
    assert.equal(campo(a, 'prazoMinutos')!.props.defaultValue, '1440', 'prazo padrão de 24 horas');
    const comp = elementos(ed).find(e => e.type === 'details')!; assert.match(texto(comp), /^Compensação se o buffet dispensar/); assert.equal(comp.props.open, false);
    assert.equal(texto(elementos(ed).find(e => e.type === 'button' && e.props.type === 'submit')), 'Criar convite');
    assert.match(texto(ed), /Ana Souza \(Monitor\) · valor aprovado/);
    // Outra pessoa, fora da lista: sem valor na vaga, vale o padrão do profissional.
    a = await escolher(m, P2);
    assert.equal(campo(a, 'valorChamar')!.props.defaultValue, '150');
  }, CAMPOS);
  // Com valor na vaga, ele ganha do padrão do profissional.
  await comJanela(async () => {
    const m = comServidor(servidor([]), { ...equipe, vagas: [{ ...equipe.vagas[0], valorCentavos: 16000 }] });
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp');
    assert.equal(campo(m.render(), 'prestadorId')!.props.value, '', 'sem reserva aprovada, ninguém vem escolhido');
    assert.equal(campo(await escolher(m, P2), 'valorChamar')!.props.defaultValue, '160');
  }, CAMPOS);
});

test('tela A (item 2): "Chamar pelo WhatsApp" encadeia adicionar reserva → aprovar → criar convite, cada um com a própria chave e com o que a recarga trouxe', async () => {
  // Partida 1: a pessoa ainda não é reserva. Três comandos.
  await comJanela(async () => {
    const srv = servidor([]);
    const m = comServidor(srv);
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp'); await escolher(m, P2);
    await salvar(m);
    const a = await assentar(m);
    assert.deepEqual(acoes(m), ['adicionar_reserva', 'aprovar_reserva', 'criar_oferta']);
    const [p0, p1, p2] = m.posts.map(p => p.corpo);
    for (const p of m.posts) { assert.match(p.url, /\/equipe\/convites$/); assert.equal(p.corpo.versaoId, 'v1'); assert.equal(p.corpo.vagaId, VAGA); }
    assert.equal(new Set(m.posts.map(p => p.corpo.chave)).size, 3, 'uma chave de repetição por comando');
    assert.deepEqual([p0.prestadorId, p0.lista, p0.revisao], [P2, 'a'.repeat(64), 3]);
    assert.deepEqual([p1.reservaId, p1.lista, p1.revisao, p1.valorCentavos, p1.compensacaoCentavos], [RES2, '1'.repeat(64), 3, 15000, 0], 'aprovar leva a lista que a recarga trouxe');
    assert.deepEqual([p2.reservaId, p2.aprovacao, p2.revisao, p2.prazoMinutos, p2.valorCentavos, p2.compensacaoCentavos], [RES2, APROV, 3, 1440, 15000, 0], 'o convite leva a aprovação que a recarga trouxe');
    assert.equal(editorDe(a), undefined, 'formulário fechado no fim');
    assert.match(texto(a), /Mensagem pronta/); assert.match(texto(a), /acesso\/equipe#t=S{43}/);
    assert.match(texto(a), /Aguardando Bia Lima até 04\/06 às 12:00/);
    assert.match(texto(a), /Convite criado para Bia Lima\. Copie a mensagem ou abra no WhatsApp para enviar\./);
    assert.ok(botao(a, 'Copiar mensagem')); assert.ok(elementos(a).find(e => e.type === 'a' && texto(e) === 'Abrir no WhatsApp'));
  }, CAMPOS);
  // Partida 2: já é reserva, sem aprovação. Dois comandos.
  await comJanela(async () => {
    const m = comServidor(servidor([biaPendente()]));
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp'); await escolher(m, P2);
    await salvar(m); const a = await assentar(m);
    assert.deepEqual(acoes(m), ['aprovar_reserva', 'criar_oferta']);
    assert.equal(m.posts[1].corpo.aprovacao, APROV);
    assert.match(texto(a), /Mensagem pronta/);
  }, CAMPOS);
  // Partida 3: reserva aprovada e válida, mesmo valor. Um comando só.
  await comJanela(async () => {
    const m = comServidor(servidor([anaAprovada()]));
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp');
    await salvar(m); const a = await assentar(m);
    assert.deepEqual(acoes(m), ['criar_oferta']);
    assert.deepEqual([m.posts[0].corpo.reservaId, m.posts[0].corpo.aprovacao, m.posts[0].corpo.valorCentavos], [RES, APROV0, 18000]);
    assert.match(texto(a), /Mensagem pronta/);
  }, { ...CAMPOS, valorChamar: '180,00' });
  // Partida 3 com outro valor ou outra compensação: a aprovação que existe não serve; aprova de novo e convida.
  await comJanela(async () => {
    const m = comServidor(servidor([anaAprovada()]));
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp');
    await salvar(m); await assentar(m);
    assert.deepEqual(acoes(m), ['aprovar_reserva', 'criar_oferta']);
    assert.deepEqual([m.posts[0].corpo.valorCentavos, m.posts[0].corpo.compensacaoCentavos, m.posts[1].corpo.aprovacao], [20000, 5000, APROV]);
  }, { valorChamar: '200,00', compensacaoChamar: '50,00', prazoMinutos: '2880' });
  // Valor vazio ou inválido: erro no formulário, nenhum comando.
  await comJanela(async () => {
    const m = comServidor(servidor([]));
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp'); await escolher(m, P2);
    const a = await salvar(m);
    assert.equal(m.posts.length, 0);
    assert.match(texto(elementos(editorDe(a)).find(e => e.props.role === 'alert')), /Informe o valor\./);
  }, { ...CAMPOS, valorChamar: '' });
});

test('tela A (item 2): falha no meio para a chamada, mostra o erro no formulário e deixa a tela coerente; salvar de novo continua de onde parou', async () => {
  await comJanela(async () => {
    const srv = servidor([]);
    const m = comServidor(srv, equipe, { 1: async () => ({ status: 409, json: async () => ({ ok: false, erro: 'Profissional inativo: reative o cadastro antes de aprovar.' }) }) });
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp'); await escolher(m, P2);
    await salvar(m);
    let a = await assentar(m);
    assert.deepEqual(acoes(m), ['adicionar_reserva', 'aprovar_reserva'], 'parou no comando que falhou: nenhum convite');
    const ed = editorDe(a)!; assert.ok(ed, 'o formulário continua aberto');
    assert.match(texto(elementos(ed).find(e => e.props.role === 'alert')), /Profissional inativo/);
    assert.doesNotMatch(texto(a), /Mensagem pronta/);
    assert.match(texto(a), /Reservas em ordem \(1\)/, 'a reserva que entrou aparece no cartão');
    assert.match(texto(a), /Bia Lima · aguardando sua aprovação/);
    assert.equal(campo(a, 'prestadorId')!.props.value, P2, 'a pessoa escolhida continua no formulário');
    assert.equal(elementos(ed).find(e => e.type === 'fieldset')!.props.disabled, false, 'formulário liberado para tentar de novo');
    // De novo: não repete o que já foi salvo.
    await salvar(m); a = await assentar(m);
    assert.deepEqual(acoes(m), ['adicionar_reserva', 'aprovar_reserva', 'aprovar_reserva', 'criar_oferta']);
    assert.notEqual(m.posts[2].corpo.chave, m.posts[1].corpo.chave, 'comando novo, chave nova');
    assert.equal(m.posts[2].corpo.lista, '1'.repeat(64));
    assert.match(texto(a), /Mensagem pronta/);
  }, CAMPOS);
  // Resultado incerto no primeiro comando: "Tentar de novo" repete com a mesma chave e a chamada segue até o convite.
  await comJanela(async () => {
    const m = comServidor(servidor([]), equipe, { 0: async () => { throw new Error('rede'); } });
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp'); await escolher(m, P2);
    await salvar(m);
    let a = await assentar(m);
    assert.equal(m.posts.length, 1);
    assert.match(texto(a), /Não foi possível confirmar se o comando foi salvo/);
    await clicar(m, 'Tentar de novo'); a = await assentar(m);
    assert.deepEqual(acoes(m), ['adicionar_reserva', 'adicionar_reserva', 'aprovar_reserva', 'criar_oferta']);
    assert.equal(m.posts[1].corpo.chave, m.posts[0].corpo.chave);
    assert.match(texto(a), /Mensagem pronta/);
  }, CAMPOS);
  // Cancelar enquanto a equipe recarrega entre dois comandos: a chamada acaba ali, sem enviar o próximo.
  await comJanela(async () => {
    const srv = servidor([]);
    // A leitura depois do primeiro comando demora: é a janela em que a pessoa consegue cancelar.
    let lenta = false; let soltar = () => undefined as void;
    const ler = () => (lenta ? new Promise(r => { soltar = () => r(srv.ler()); }) : srv.ler());
    const m = comServidor({ ...srv, ler: ler as typeof srv.ler });
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp'); await escolher(m, P2);
    lenta = true;
    const f = elementos(m.render()).find(e => e.type === 'form' && e.props.ref) as Elemento;
    (f.props.onSubmit as (ev: unknown) => void)({ preventDefault: () => undefined, currentTarget: {} });
    for (let i = 0; i < 10; i++) await tique();
    assert.deepEqual(acoes(m), ['adicionar_reserva']);
    assert.equal(elementos(editorDe(m.render())).find(e => e.type === 'fieldset')!.props.disabled, true, 'formulário travado enquanto recarrega entre dois comandos');
    lenta = false;
    const cancelar = botao(m.render(), 'Cancelar')!; (cancelar.props.onClick as () => void)();
    soltar();
    const a = await assentar(m);
    assert.deepEqual(acoes(m), ['adicionar_reserva'], 'nada mais é enviado depois de cancelar');
    assert.equal(editorDe(a), undefined);
    assert.match(texto(a), /Reservas em ordem \(1\)/);
  }, CAMPOS);
});

test('tela A (item 2): o aviso de conflito do convite continua pedindo confirmação dentro de "Chamar pelo WhatsApp"', async () => {
  await comJanela(async () => {
    const visto = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa|2027-06-05T18:00:00.000Z|2027-06-05T22:00:00.000Z';
    const avisos = [{ tipo: 'CONFLITO', mensagem: 'Ana já está em outra festa neste horário.', conflitoVisto: visto }];
    const m = comServidor(servidor([anaAprovada()]), equipe, { 0: async () => ({ status: 409, json: async () => ({ ok: false, codigo: 'AVISOS', erro: 'AVISOS', avisos }) }) });
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp');
    await salvar(m);
    let a = await assentar(m);
    const dlg = elementos(editorDe(a)).find(e => e.props.role === 'alertdialog')!; assert.ok(dlg, 'os avisos aparecem no formulário');
    assert.match(texto(dlg), /Ana já está em outra festa/);
    assert.doesNotMatch(texto(a), /Mensagem pronta/);
    await clicar(m, 'Salvar mesmo assim'); a = await assentar(m);
    assert.deepEqual(acoes(m), ['criar_oferta', 'criar_oferta']);
    assert.equal(m.posts[1].corpo.confirmarAvisos, true); assert.deepEqual(m.posts[1].corpo.conflitosVistos, [visto]);
    assert.match(texto(a), /Mensagem pronta/);
  }, { ...CAMPOS, valorChamar: '180,00' });
});

test('tela A (item 2): quem não é da Gestão não manda valor nem aprova: cria o convite só com a reserva aprovada; senão põe na lista e lê que a Gestão precisa aprovar', async () => {
  const operador = { ...equipe, veValores: false };
  // Reserva já aprovada: um comando, sem valor.
  await comJanela(async () => {
    const m = comServidor(servidor([anaAprovada()], false), operador);
    await pronto(m);
    let a = await clicar(m, 'Chamar pelo WhatsApp');
    assert.equal(campo(a, 'valorChamar'), undefined, 'sem campo de valor'); assert.equal(campo(a, 'compensacaoChamar'), undefined);
    assert.equal(campo(a, 'prestadorId')!.props.value, 'p1');
    assert.match(texto(editorDe(a)), /O convite usa o valor e a compensação aprovados pela Gestão\./);
    assert.doesNotMatch(texto(a), /R\$/);
    await salvar(m); a = await assentar(m);
    assert.deepEqual(acoes(m), ['criar_oferta']);
    assert.equal('valorCentavos' in m.posts[0].corpo, false); assert.equal('compensacaoCentavos' in m.posts[0].corpo, false);
    assert.match(texto(a), /Mensagem pronta/);
  }, { prazoMinutos: '1440' });
  // Pessoa fora da lista: o formulário diz o que vai acontecer, adiciona a reserva e para.
  await comJanela(async () => {
    const m = comServidor(servidor([], false), operador);
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp');
    let a = await escolher(m, P2);
    const ed = editorDe(a)!;
    assert.match(texto(ed), /A Gestão precisa aprovar o valor antes do convite\. Por enquanto, Bia Lima entra na lista de reservas\./);
    assert.equal(texto(elementos(ed).find(e => e.type === 'button' && e.props.type === 'submit')), 'Adicionar à lista de reservas');
    assert.equal(campo(a, 'prazoMinutos'), undefined, 'sem prazo: nenhum convite sai agora');
    await salvar(m); a = await assentar(m);
    assert.deepEqual(acoes(m), ['adicionar_reserva'], 'nenhum comando de aprovar nem de convidar');
    assert.equal(editorDe(a), undefined);
    const avisos = elementos(a).filter(e => 'data-aviso' in e.props && texto(e) === 'Bia Lima entrou na lista de reservas. A Gestão precisa aprovar o valor antes do convite.');
    assert.equal(avisos.length, 1);
    assert.ok(elementos(elementos(a).find(e => e.type === 'article')).includes(avisos[0]), 'no cartão da vaga');
    assert.doesNotMatch(texto(a), /Mensagem pronta/);
  }, { prazoMinutos: '1440' });
  // Pessoa já na lista, sem aprovação: só a explicação, sem botão que daria erro.
  await comJanela(async () => {
    const m = comServidor(servidor([biaPendente()], false), operador);
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp');
    const a = await escolher(m, P2);
    const ed = editorDe(a)!;
    assert.match(texto(ed), /A Gestão precisa aprovar o valor antes do convite\. Bia Lima já está na lista de reservas/);
    assert.equal(elementos(ed).find(e => e.type === 'button' && e.props.type === 'submit'), undefined);
    assert.ok(botao(a, 'Cancelar'));
    // Mesmo que o envio chegue por outro caminho (Enter), nada sai.
    await salvar(m); await assentar(m);
    assert.equal(m.posts.length, 0);
  }, { prazoMinutos: '1440' });
});

const titularAna = { designacaoId: 'd1', prestadorId: 'p1', nome: 'Ana Souza', tipo: 'PESSOA', desde: '2027-06-01T10:00', valorCentavos: 18000, aConfirmar: false, conflitos: [] };
const equipeCoberta = (extra: object = {}) => ({ ...equipe, pendentes: { descobertas: 0, aRevisar: 0, conflitos: 0 }, vagas: [{ ...equipe.vagas[0], titular: { ...titularAna, ...extra } }] });
function convitesCoberta(situacao: 'COBERTA' | 'ACEITA', reservas: unknown[] = []) {
  const c = convites(false); Object.assign(c.vagas[0], { situacao, reservas, historico: situacao === 'ACEITA'
    ? [{ id: 'h1', nome: 'Ana Souza', estado: 'ACEITA', criadoEm: '2027-06-02T09:00', prazo: '2027-06-04T15:00:00.000Z', encerradaEm: '2027-06-03T10:00', motivoFim: null }] : [] });
  return c;
}
const AVISO_ANA = 'Olá, Ana! Buffet Sintético confirma você como Monitor no dia 05/06, das 15:00 às 19:00.';

test('tela A (item 4): vaga coberta tem "Avisar pelo WhatsApp" com texto sem link e sem aceite; copiar não manda nada ao servidor', async () => {
  const g = globalThis as { window?: unknown };
  const antesW = g.window; g.window = { location: { origin: 'http://localhost:3000' }, confirm: () => true };
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const copiados: string[] = [];
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t: string) => { copiados.push(t); } } }, configurable: true });
  try {
    const m = montar(() => convitesCoberta('COBERTA'), [], equipeCoberta(), cadastro);
    let a = await pronto(m);
    const avisar = elementos(a).find(e => e.type === 'a' && texto(e) === 'Avisar pelo WhatsApp')!; assert.ok(avisar, 'Avisar pelo WhatsApp');
    assert.equal(avisar.props.className, 'button primary destaque'); assert.equal(dentroDeDetails(a, avisar), false);
    assert.equal(avisar.props['aria-label'], 'Avisar pelo WhatsApp: Ana Souza');
    assert.equal(avisar.props.href, mensagem.linkWhatsApp('61999990000', AVISO_ANA), 'wa.me com o telefone do cadastro e o texto pronto');
    assert.match(String(avisar.props.href), /^https:\/\/wa\.me\/5561999990000\?text=/);
    assert.doesNotMatch(decodeURIComponent(String(avisar.props.href)), /acesso\/equipe|#t=|http:\/\/|responda|aceit/i, 'sem link e sem aceite');
    assert.equal(avisar.props.target, '_blank'); assert.equal(avisar.props.rel, 'noopener noreferrer');
    assert.match(texto(a), /Titular: Ana Souza/);
    assert.match(texto(a), /Escalado direto: não há link nem aceite\./);
    assert.ok(texto(a).includes('o sistema não envia nem registra'), 'a tela diz que o aviso não é enviado nem registrado');
    assert.ok(texto(a).includes(AVISO_ANA), 'o texto do aviso fica à vista');
    assert.doesNotMatch(texto(a), /Aceitou pelo link|Mensagem pronta/);
    assert.equal(botao(a, 'Chamar pelo WhatsApp'), undefined); assert.equal(botao(a, 'Escalar direto'), undefined);
    for (const r of ['Trocar titular', 'Remover titular', 'Alterar valor', 'Alterar vaga', 'Encerrar vaga']) assert.equal(dentroDeDetails(a, botao(a, r)!), true, r + ' em Mais opções');
    a = await clicar(m, 'Copiar mensagem de aviso para Ana Souza');
    assert.deepEqual(copiados, [AVISO_ANA]);
    assert.equal(m.posts.length, 0, 'o sistema não envia nem registra nada');
    assert.equal(texto(botao(a, 'Copiar mensagem de aviso para Ana Souza')), 'Copiada');
    // Sem telefone em lugar nenhum: rodada 2 (P3-8), o WhatsApp não abre vazio (teste próprio mais abaixo).
    a = await pronto(montar(() => convitesCoberta('COBERTA'), [], equipeCoberta()));
    assert.equal(elementos(a).find(e => e.type === 'a' && texto(e) === 'Avisar pelo WhatsApp'), undefined);
    // Fora do plano e sem a 168: o aviso também existe (só usa o que a tela já tem); a frase do link não aparece.
    a = await pronto(montar(() => ({ instalado: false, convitesNoPlano: false, vagas: [] }), [], equipeCoberta(), cadastro));
    const semBuffet = elementos(a).find(e => e.type === 'a' && texto(e) === 'Avisar pelo WhatsApp')!;
    assert.match(decodeURIComponent(String(semBuffet.props.href)), /Olá, Ana! Confirmamos você como Monitor no dia 05\/06, das 15:00 às 19:00\.$/);
    assert.doesNotMatch(texto(a), /não há link nem aceite/);
    // Valor a confirmar: a pendência da Gestão fica à vista, ao lado do aviso.
    a = await pronto(montar(() => convitesCoberta('COBERTA'), [], equipeCoberta({ aConfirmar: true, valorCentavos: null }), cadastro));
    assert.equal(dentroDeDetails(a, botao(a, 'Confirmar valor')!), false);
    // Quem só consulta não ganha a ação.
    a = await pronto(montar(() => convitesCoberta('COBERTA'), [], { ...equipeCoberta(), podeOperar: false }, cadastro));
    assert.equal(elementos(a).find(e => e.type === 'a' && texto(e) === 'Avisar pelo WhatsApp'), undefined);
  } finally { g.window = antesW; if (nav) Object.defineProperty(globalThis, 'navigator', nav); }
});

test('tela A (item 4): titular que aceitou pelo link mostra a data do aceite; vaga coberta com reservas explica e não põe Aprovar nem Convidar em destaque', async () => {
  let a = await pronto(montar(() => convitesCoberta('ACEITA'), [], equipeCoberta(), cadastro));
  assert.match(texto(a), /Aceitou pelo link em 03\/06 às 10:00\./);
  assert.doesNotMatch(texto(a), /Escalado direto/);
  assert.ok(elementos(a).find(e => e.type === 'a' && texto(e) === 'Avisar pelo WhatsApp'));
  // Coberta com reserva aprovada (o caso em que Felipe travou).
  a = await pronto(montar(() => convitesCoberta('COBERTA', [reserva(true)]), [], equipeCoberta(), cadastro));
  assert.match(texto(a), /Vaga coberta: as reservas só são chamadas se a vaga ficar descoberta\./);
  assert.equal(botao(a, 'Convidar Ana Souza'), undefined, 'sem Convidar com a vaga coberta');
  const aprovar = botao(a, 'Aprovar de novo Ana Souza')!; assert.ok(aprovar, 'Aprovar continua alcançável');
  assert.equal(dentroDeDetails(a, aprovar), true); assert.notEqual(aprovar.props.className, 'primary destaque');
  assert.equal(elementos(a).filter(e => e.type === 'button' && e.props.className === 'primary destaque').length, 0, 'o único destaque é o link de avisar');
  // Sem reservas, a frase não aparece.
  a = await pronto(montar(() => convitesCoberta('COBERTA'), [], equipeCoberta(), cadastro));
  assert.doesNotMatch(texto(a), /as reservas só são chamadas/);
});

test('tela A (item 7): rótulos acessíveis com a função ou a pessoa e ordem lógica (situação, ação de destaque, depois Mais opções)', async () => {
  const a = await pronto(montar(() => convites(false), []));
  const cartao = elementos(a).find(e => e.type === 'article')!;
  const ordem = elementos(cartao);
  const destaque = botao(cartao, 'Chamar pelo WhatsApp')!, mais = ordem.find(e => e.type === 'details' && e.props.className === 'maisOpcoes')!;
  assert.ok(ordem.indexOf(destaque) < ordem.indexOf(mais), 'a ação de destaque vem antes de Mais opções na tabulação');
  assert.equal(elementos(mais).find(e => e.type === 'summary')!.props['aria-label'], 'Mais opções: Monitor');
  for (const b of elementos(cartao).filter(e => e.type === 'button' && !/^[↑↓]$/.test(texto(e)))) {
    const rotulo = String(b.props['aria-label'] ?? '');
    assert.ok(rotulo.includes('Monitor') || rotulo.includes('Ana Souza'), 'rótulo com a função ou a pessoa: ' + texto(b));
    assert.ok(rotulo.toLowerCase().includes(texto(b).toLowerCase().split(' ')[0]), 'o rótulo começa pelo texto visível: ' + texto(b));
  }
  const fonte = (await import('node:fs')).readFileSync('components/festas/festa.module.css', 'utf8');
  assert.match(fonte, /\.page \.maisOpcoes>summary\{min-height:44px/, 'alvo de toque confortável no recolhível');
  // O destaque precisa vencer a regra geral dos botões da página (.page button:not(.cta)), senão a ação principal fica igual às outras.
  assert.match(fonte, /\.page button\.destaque:not\(\.cta\),\.page a\.button\.destaque\{background:var\(--admin-primary/);
});

/**
 * Tela A, rodada 2 (21/12/2026): achados da Fable na revisão da tela A (1 P2 de texto e 10 P3). Um teste por correção de
 * comportamento; cada um falha sem a correção.
 */
const alertasDe = (a: unknown) => elementos(a).filter(e => e.props.role === 'alert');
const cartaoDe = (a: unknown) => elementos(a).find(e => e.type === 'article' && e.props['aria-label'] === 'Vaga Monitor')!;
const pintados = (a: unknown) => elementos(a).filter(e => /destaque/.test(String(e.props.className ?? '')));

test('rodada 2 (P2-1): convite aguardando sem o link à mão: a frase não manda enviar o que não está na tela nem aponta "Gerar link novo" para Mais opções; o destaque é "Gerar link novo"', async () => {
  const frase = dominioConvites.oQueFazer('AGUARDANDO', { noPlano: true, gestao: true, opera: true, pendente: false, proxima: null, aprovadas: 1, reservas: 1, prazo: '04/06 às 12:00' });
  assert.equal(frase, 'Aguardando resposta até 04/06 às 12:00. Se a mensagem ainda não foi enviada, mande pelo WhatsApp. Para revogar o convite, abra Mais opções.');
  const c = () => { const x = convites(true); Object.assign(x.vagas[0], { oQueFazer: frase }); return x; };
  const a = await pronto(montar(c, []));
  const cartao = cartaoDe(a);
  assert.ok(texto(cartao).includes('O que fazer agora: ' + frase), 'a frase aparece no cartão');
  const gerar = botao(cartao, 'Gerar link novo')!;
  assert.equal(gerar.props.className, 'primary destaque'); assert.equal(dentroDeDetails(a, gerar), false);
  assert.doesNotMatch(texto(a), /Mensagem pronta/, 'sem o link à mão não há mensagem na tela');
  assert.doesNotMatch(String(frase), /Em Mais opções você gera/);
  assert.equal(dentroDeDetails(a, botao(a, 'Revogar convite de Ana Souza')!), true, 'revogar está onde a frase diz');
  // A Gestão com a vaga descoberta e ninguém na lista: a frase só repetiria o botão; a linha "O que fazer agora" não aparece.
  const semFrase = dominioConvites.oQueFazer('DESCOBERTA', { noPlano: true, gestao: true, opera: true, pendente: false, proxima: null, aprovadas: 0, reservas: 0, prazo: null });
  assert.equal(semFrase, null);
  const b = await pronto(montar(() => { const x = convites(false); Object.assign(x.vagas[0], { reservas: [], oQueFazer: semFrase }); return x; }, []));
  assert.doesNotMatch(texto(b), /O que fazer agora/); assert.ok(botao(b, 'Chamar pelo WhatsApp'));
});

test('rodada 2 (P3-1): recarga que falha entre dois comandos é tentada de novo; se falhar outra vez, a tela se declara antiga e oferece "Recarregar a equipe"', async () => {
  const comFalhas = () => {
    const srv = servidor([]); const ctl = { falhas: 0 };
    const ler = () => { if (ctl.falhas > 0) { ctl.falhas--; throw new Error('rede'); } return srv.ler(); };
    return { m: comServidor({ ...srv, ler: ler as typeof srv.ler }), ctl };
  };
  // Uma falha só: a segunda tentativa lê e a chamada segue até o convite.
  await comJanela(async () => {
    const { m, ctl } = comFalhas();
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp'); await escolher(m, P2);
    ctl.falhas = 1;
    await salvar(m); const a = await assentar(m);
    assert.equal(ctl.falhas, 0);
    assert.deepEqual(acoes(m), ['adicionar_reserva', 'aprovar_reserva', 'criar_oferta'], 'a segunda tentativa de recarga salvou a chamada');
    assert.match(texto(a), /Mensagem pronta/);
  }, CAMPOS);
  // Duas falhas: para, diz a verdade (o próximo salvar seria recusado) e oferece recarregar.
  await comJanela(async () => {
    const { m, ctl } = comFalhas();
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp'); await escolher(m, P2);
    ctl.falhas = 3;
    await salvar(m); let a = await assentar(m);
    assert.equal(ctl.falhas, 1, 'duas tentativas de recarga');
    assert.deepEqual(acoes(m), ['adicionar_reserva'], 'nenhum comando sai sobre a tela antiga');
    const ed = editorDe(a)!; assert.ok(ed, 'o formulário continua aberto');
    const alerta = alertasDe(ed).find(e => texto(e).startsWith(chamar.MSG_CHAMADA_SEM_RECARGA))!; assert.ok(alerta, 'o motivo aparece no formulário');
    assert.match(chamar.MSG_CHAMADA_SEM_RECARGA, /Toque em Recarregar a equipe e, depois, em Chamar pelo WhatsApp de novo\.$/);
    assert.ok(botao(alerta, 'Recarregar a equipe'), 'a tela oferece recarregar');
    // Recarregar que falha de novo: a tela continua antiga, com o botão à mão.
    a = await clicar(m, 'Recarregar a equipe'); a = await assentar(m);
    assert.equal(ctl.falhas, 0);
    assert.equal(editorDe(a), undefined);
    const topo = alertasDe(a).find(e => texto(e).startsWith(chamar.MSG_SEM_RECARGA))!; assert.ok(topo, 'a falha da recarga é dita');
    assert.ok(botao(topo, 'Recarregar a equipe'));
    assert.doesNotMatch(texto(a), /Reservas em ordem \(1\)/, 'a tela ainda não leu o que foi salvo');
    // Recarregar que lê: a reserva salva aparece e a chamada pode recomeçar de onde parou.
    a = await clicar(m, 'Recarregar a equipe'); a = await assentar(m);
    assert.match(texto(a), /Reservas em ordem \(1\)/);
    assert.equal(alertasDe(a).length, 0);
    await clicar(m, 'Chamar pelo WhatsApp'); await escolher(m, P2);
    await salvar(m); a = await assentar(m);
    assert.deepEqual(acoes(m), ['adicionar_reserva', 'aprovar_reserva', 'criar_oferta'], 'o que já foi salvo não se repete');
    assert.equal(m.posts[1].corpo.lista, '1'.repeat(64), 'com a lista que a recarga trouxe');
  }, CAMPOS);
});

test('rodada 2 (P3-2): o formulário "Escalar" diz que não haverá convite nem aceite e aponta "Chamar pelo WhatsApp", só com os convites no plano e instalados', async () => {
  await comJanela(async () => {
    const m = montar(() => convites(false), [], equipe, cadastro);
    await pronto(m);
    let a = await clicar(m, 'Escalar direto');
    assert.match(texto(editorDe(a)), /Escalar Monitor/);
    assert.ok(texto(editorDe(a)).includes('Escalar direto põe a pessoa na vaga agora, sem convite e sem aceite. Para ela confirmar pelo link, use Chamar pelo WhatsApp.'));
    // Fora do plano ou sem a 168: a linha falaria de um recurso que a pessoa não tem.
    for (const c of [() => convites(false, false), () => ({ instalado: false, convitesNoPlano: true, vagas: [] })]) {
      const f = montar(c, [], equipe, cadastro); await pronto(f);
      a = await clicar(f, 'Escalar');
      assert.match(texto(editorDe(a)), /Escalar Monitor/); assert.doesNotMatch(texto(a), /sem convite e sem aceite/);
    }
    // Trocar titular não é escalar direto de vaga descoberta: sem a linha.
    const t = montar(() => convitesCoberta('COBERTA'), [], equipeCoberta(), cadastro); await pronto(t);
    a = await clicar(t, 'Trocar titular: Monitor');
    assert.match(texto(editorDe(a)), /Trocar titular de Monitor/); assert.doesNotMatch(texto(a), /sem convite e sem aceite/);
  });
});

test('rodada 2 (P3-3): o formulário "Chamar" só promete a mensagem pronta quando o envio vai criar convite, e fala "Depois de criar o convite"', async () => {
  const promessa = /Depois de criar o convite, a mensagem pronta aparece aqui/;
  const operador = { ...equipe, veValores: false };
  await comJanela(async () => {
    // Gestão: sempre cria convite.
    let m = comServidor(servidor([anaAprovada()])); await pronto(m);
    let a = await clicar(m, 'Chamar pelo WhatsApp');
    assert.match(texto(editorDe(a)), promessa); assert.doesNotMatch(texto(a), /Depois de salvar, a mensagem/);
    // Operador com reserva aprovada: cria convite.
    m = comServidor(servidor([anaAprovada()], false), operador); await pronto(m);
    a = await clicar(m, 'Chamar pelo WhatsApp');
    assert.match(texto(editorDe(a)), promessa);
    // Operador, pessoa fora da lista (vai só para a lista) e pessoa na lista sem aprovação (só explica): sem promessa.
    for (const reservas of [[], [biaPendente()]]) {
      m = comServidor(servidor(reservas, false), operador); await pronto(m);
      a = await clicar(m, 'Chamar pelo WhatsApp');
      assert.match(texto(editorDe(a)), promessa, 'antes de escolher a pessoa, a explicação geral aparece');
      a = await escolher(m, P2);
      assert.match(texto(editorDe(a)), /A Gestão precisa aprovar o valor antes do convite\./);
      assert.doesNotMatch(texto(editorDe(a)), /mensagem pronta/, 'nenhuma mensagem pronta é prometida quando nenhum convite sai');
    }
  }, { prazoMinutos: '1440' });
});

test('rodada 2 (P3-4): com o formulário da vaga aberto, o único botão pintado do cartão é o do formulário', async () => {
  await comJanela(async () => {
    const m = comServidor(servidor([anaAprovada()]));
    let a = await pronto(m);
    assert.deepEqual(pintados(cartaoDe(a)).map(texto), ['Chamar pelo WhatsApp']);
    a = await clicar(m, 'Chamar pelo WhatsApp');
    assert.deepEqual(pintados(cartaoDe(a)).map(texto), ['Criar convite'], 'um destaque só: o Salvar do formulário');
    const chamarB = botao(cartaoDe(a), 'Chamar pelo WhatsApp: Monitor')!; assert.ok(chamarB, 'o botão continua existindo'); assert.equal(chamarB.props.className, undefined);
    // Fechou o formulário: o destaque volta ao cartão.
    a = await clicar(m, 'Cancelar');
    assert.deepEqual(pintados(cartaoDe(a)).map(texto), ['Chamar pelo WhatsApp']);
    // Vaga coberta com um formulário dela aberto: o link de avisar também apaga.
    const t = montar(() => convitesCoberta('COBERTA'), [], equipeCoberta(), cadastro); await pronto(t);
    a = await clicar(t, 'Remover titular: Monitor');
    assert.deepEqual(pintados(cartaoDe(a)).map(texto), ['Salvar']);
    assert.equal(elementos(a).find(e => e.type === 'a' && texto(e) === 'Avisar pelo WhatsApp')!.props.className, 'button');
  }, CAMPOS);
});

test('rodada 2 (P3-5): fora do plano com convite antigo aguardando, "Escalar direto" fica à vista, como diz o aviso do topo', async () => {
  const a = await pronto(montar(() => convites(true, false), []));
  assert.match(texto(a), /Por enquanto, escale direto na vaga/);
  const bs = elementos(a).filter(e => e.type === 'button' && e.props['aria-label'] === 'Escalar direto: Monitor');
  assert.equal(bs.length, 1, 'um botão só');
  assert.equal(dentroDeDetails(a, bs[0]), false, 'fora de Mais opções'); assert.equal(bs[0].props.className, 'primary destaque');
  const revogar = botao(a, 'Revogar convite de Ana Souza')!; assert.ok(revogar); assert.equal(dentroDeDetails(a, revogar), false);
  assert.match(texto(a), /Aguardando Ana Souza até 04\/06 às 12:00/);
});

test('rodada 2 (P3-6) e proposta C: o resumo do topo omite "aguardando resposta" quando a festa não tem convites (fora do plano ou sem a 168)', async () => {
  const v = equipe.vagas[0];
  const eq = { ...equipe, vagas: [{ ...v, id: 'v-a', titular: titularAna }, { ...v, id: 'v-b' }] };
  const vagasC = (comConvite: boolean) => [{ ...convites(false).vagas[0], vagaId: 'v-a', situacao: 'COBERTA' }, { ...convites(comConvite).vagas[0], vagaId: 'v-b' }];
  assert.deepEqual(topo(await pronto(montar(() => ({ instalado: false, convitesNoPlano: false, vagas: [] }), [], eq))), ['1 de 2 vagas preenchidas · falta 1']);
  assert.deepEqual(topo(await pronto(montar(() => ({ ...convites(false, false), vagas: vagasC(false) }), [], eq))), ['1 de 2 vagas preenchidas · falta 1'], 'fora do plano');
  // Zeros não aparecem; fora do plano com convite antigo aguardando, a etiqueta aparece para a conta fechar.
  assert.deepEqual(topo(await pronto(montar(() => ({ ...convites(false), vagas: vagasC(false) }), [], eq))), ['1 de 2 vagas preenchidas · falta 1']);
  assert.deepEqual(topo(await pronto(montar(() => ({ ...convites(false, false), vagas: vagasC(true) }), [], eq))), ['1 de 2 vagas preenchidas · falta 1', '1 aguardando resposta']);
});

test('rodada 2 (P3-7): o aviso diz "<Buffet> confirma você como…"; cadastro que não é pessoa é chamado pelo nome inteiro, no aviso e na mensagem do convite', async () => {
  await comJanela(async () => {
    const link = (a: unknown) => decodeURIComponent(String(elementos(a).find(e => e.type === 'a' && texto(e) === 'Avisar pelo WhatsApp')!.props.href));
    let a = await pronto(montar(() => convitesCoberta('COBERTA'), [], equipeCoberta(), cadastro));
    assert.match(link(a), /text=Olá, Ana! Buffet Sintético confirma você como Monitor no dia 05\/06, das 15:00 às 19:00\.$/);
    assert.doesNotMatch(texto(a), /na equipe d[oa] /);
    // Fornecedor: nome inteiro.
    a = await pronto(montar(() => convitesCoberta('COBERTA'), [], equipeCoberta({ nome: 'Som e Luz Ltda', tipo: 'FORNECEDOR' }), cadastro));
    assert.match(link(a), /text=Olá, Som e Luz Ltda! Buffet Sintético confirma você como Monitor/);
    assert.ok(texto(a).includes('Olá, Som e Luz Ltda! Buffet Sintético confirma você'), 'o texto à vista é o mesmo');
    // Mensagem do convite: mesma saudação, pelo tipo do cadastro.
    const fornecedor = [{ ...cadastro[0], tipo: 'FORNECEDOR', nome: 'Som e Luz Ltda' }, cadastro[1]];
    const c = () => { const x = convites(true); Object.assign(x.vagas[0].convite!, { nome: 'Som e Luz Ltda' }); return x; };
    const resp = () => ok({ vagaId: VAGA, ofertaId: OFERTA, prazo: '2027-06-04T15:00:00.000Z', segredo: 'S'.repeat(43) });
    let m = montar(c, [resp()], equipe, fornecedor); await pronto(m);
    assert.match(texto(await clicar(m, 'Gerar link novo')), /Olá, Som e Luz Ltda! Buffet Sintético convida você para trabalhar como Monitor/);
    // Pessoa (ou cadastro fora da lista carregada): primeiro nome, como antes.
    m = montar(() => convites(true), [resp()], equipe, cadastro); await pronto(m);
    assert.match(texto(await clicar(m, 'Gerar link novo')), /Olá, Ana! Buffet Sintético convida você/);
  });
});

test('rodada 2 (P3-8): "Avisar pelo WhatsApp" sem telefone no cadastro não abre o WhatsApp vazio: diz por quê e destaca Copiar', async () => {
  // Sem telefone em lugar nenhum (cadastro sem telefone e nenhuma reserva com telefone).
  const semTel = [{ ...cadastro[0], telefone: null }, cadastro[1]];
  for (const lista of [semTel, [] as typeof cadastro, [{ ...cadastro[0], telefone: '123' }]]) {
    const a = await pronto(montar(() => convitesCoberta('COBERTA'), [], equipeCoberta(), lista));
    const cartao = cartaoDe(a);
    assert.equal(elementos(cartao).filter(e => e.type === 'a').length, 0, 'nenhum link para o wa.me sem número');
    assert.doesNotMatch(JSON.stringify(elementos(cartao).map(e => e.props.href ?? '')), /wa\.me/);
    const avisar = elementos(cartao).find(e => e.type === 'button' && texto(e) === 'Avisar pelo WhatsApp')!; assert.ok(avisar);
    assert.equal(avisar.props.disabled, true); assert.equal(avisar.props.onClick, undefined);
    assert.ok(texto(cartao).includes('(sem telefone no cadastro: copie a mensagem)'));
    assert.deepEqual(pintados(cartao).map(texto), ['Copiar mensagem'], 'o destaque passa para Copiar');
    assert.ok(texto(cartao).includes('Olá, Ana! Buffet Sintético confirma você'), 'o texto continua à vista para copiar');
  }
  // Com telefone só na lista de reservas da vaga: o link existe.
  const a = await pronto(montar(() => convitesCoberta('COBERTA', [reserva(true)]), [], equipeCoberta(), []));
  assert.match(String(elementos(a).find(e => e.type === 'a' && texto(e) === 'Avisar pelo WhatsApp')!.props.href), /^https:\/\/wa\.me\/5561999990000\?text=/);
  assert.doesNotMatch(texto(a), /sem telefone no cadastro/);
});

test('rodada 2 (P3-9): falha ao copiar (aviso e mensagem pronta) aparece no cartão da vaga, ao lado do texto, e não no topo', async () => {
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const noCartaoSoNele = (a: unknown) => {
    const todos = alertasDe(a).filter(e => texto(e) === 'Não foi possível copiar: selecione o texto acima.');
    assert.equal(todos.length, 1, 'um aviso só');
    assert.ok(elementos(cartaoDe(a)).includes(todos[0]), 'dentro do cartão da vaga');
    return todos[0];
  };
  try {
    // Sem área de transferência (aviso da vaga coberta).
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
    await comJanela(async () => {
      const m = montar(() => convitesCoberta('COBERTA'), [], equipeCoberta(), cadastro); await pronto(m);
      const a = await clicar(m, 'Copiar mensagem de aviso para Ana Souza');
      const alerta = noCartaoSoNele(a), ordem = elementos(cartaoDe(a));
      const textoAviso = ordem.find(e => e.type === 'p' && texto(e).includes('Olá, Ana! Buffet Sintético confirma você'))!;
      assert.ok(ordem.indexOf(textoAviso) < ordem.indexOf(alerta), '"o texto acima" está mesmo acima');
    });
    // Área de transferência que recusa (mensagem pronta do convite).
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async () => { throw new Error('negado'); } } }, configurable: true });
    await comJanela(async () => {
      const m = montar(() => convites(true), [ok({ vagaId: VAGA, ofertaId: OFERTA, prazo: '2027-06-04T15:00:00.000Z', segredo: 'S'.repeat(43) })]); await pronto(m);
      await clicar(m, 'Gerar link novo');
      const a = await clicar(m, 'Copiar mensagem');
      const alerta = noCartaoSoNele(a);
      assert.ok(elementos(comRef(a, 'div', /^Mensagem pronta/)).includes(alerta), 'dentro do bloco da mensagem pronta');
    });
  } finally { if (nav) Object.defineProperty(globalThis, 'navigator', nav); }
});

test('rodada 2 (P3-10): as setas de ordem das reservas ficam num grupo só, lado a lado também a 360 px', async () => {
  const a = await pronto(montar(() => convites(false), []));
  const grupo = elementos(a).find(e => e.type === 'span' && e.props.className === 'setas')!; assert.ok(grupo, 'grupo das setas');
  assert.deepEqual(elementos(grupo).filter(e => e.type === 'button').map(e => e.props['aria-label']), ['Subir Ana Souza', 'Descer Ana Souza']);
  const fonte = (await import('node:fs')).readFileSync('components/festas/festa.module.css', 'utf8');
  assert.match(fonte, /\.setas\{display:flex;gap:8px\}\.page \.setas>button\{flex:1 1 0;min-width:48px/);
});

/** Tela B2 (Fable r12 P3): com a 175 a equipe aparece por função; sem ela, a tela A como antes. */
const G = (n: number) => `${String(n).padStart(8, '0')}-dddd-4ddd-8ddd-dddddddddddd`;
const equipeB2 = { ...equipe, vagas: [1, 2, 3].map(n => ({ ...equipe.vagas[0], id: G(n), funcao: 'Garçom' })) };
const convitesB2 = (chamada = true) => ({ ...convites(false), vagas: [], chamadaInstalada: chamada, chamadas: [], ultimaFesta: null });
const prestadoresB2 = [
  { id: 'p1', tipo: 'PESSOA', nome: 'Ana Souza', telefone: '61999990000', funcoes: ['Garçom'], ativo: true, revisao: 1 },
  { id: 'p2', tipo: 'PESSOA', nome: 'Bia Lima', telefone: '61999990001', funcoes: ['Garçom'], ativo: true, revisao: 1 },
];
test('B2: linha por função, sem os botões da tela A; chamar_pessoas vira fila só na memória; painel reaberto zera os marcados', async () => {
  await comJanela(async () => {
    const m = montar(() => convitesB2(), [ok({ vagaId: G(1), chamadaId: 'c1', revisao: 4, prazo: '2027-06-04T15:00:00.000Z',
      convites: [{ ofertaId: 'o1', prestadorId: 'p1', nome: 'Ana', segredo: 'A'.repeat(43) }, { ofertaId: 'o2', prestadorId: 'p2', nome: 'Bia', segredo: 'B'.repeat(43) }] })], equipeB2, prestadoresB2);
    let a = await pronto(m);
    assert.match(texto(a), /Garçom0 de 3|Garçom 0 de 3/);
    for (const r of ['Aprovar', 'Convidar', 'Adicionar reserva', 'Chamar pelo WhatsApp', 'Nova vaga']) assert.equal(botao(a, r), undefined, r + ' não aparece na B2');
    assert.equal(elementos(a).filter(e => e.type === 'li' && texto(e) === '3 vagas sem ninguém').length, 1);
    a = await clicar(m, 'Chamar pessoas: Garçom');
    const caixas = () => elementos(m.render()).filter(e => e.type === 'input' && e.props.type === 'checkbox');
    assert.equal(caixas().length, 2);
    for (const i of [0, 1]) { (caixas()[i].props.onChange as () => void)(); await tique(); }
    a = await salvar(m);
    assert.equal(m.posts[0].corpo.acao, 'chamar_pessoas');
    assert.deepEqual(m.posts[0].corpo.pessoas, ['p1', 'p2']);
    assert.equal(m.posts[0].corpo.vagaId, G(1));
    assert.match(texto(a), /0 de 2 abertas ou copiadas/);
    assert.match(texto(a), /acesso\/equipe#t=A{43}/);
    assert.ok(botao(a, 'Uma para o grupo'));
    a = await clicar(m, 'Chamar pessoas: Garçom');
    assert.ok(caixas().every(c => !c.props.checked), 'marcados zerados ao reabrir');
  }, { prazoMinutos: '1440' });
  // Sem a 175: cartões da tela A.
  const a = await pronto(montar(() => convitesB2(false), [], equipeB2, prestadoresB2));
  assert.equal(botao(a, 'Chamar pessoas: Garçom'), undefined);
  assert.ok(botao(a, 'Nova vaga'));
});

test('atalho para a ficha: outra aba, com o nome no rótulo, também para quem só consulta', async () => {
  const p = (id: string, nome: string, ativo: boolean) => ({ id, tipo: 'PESSOA', nome, telefone: null, funcoes: ['Monitor'], ativo, revisao: 1 });
  for (const podeOperar of [true, false]) {
    const m = montar(() => convites(false), [], { ...equipe, podeOperar }, [p('p1', 'Ana Souza', true), p('p2', 'Bia Lima', false)]);
    const links = elementos(await pronto(m)).filter(e => e.props['data-link-ficha'] === '').map(e => [e.props.href, e.props.target, e.props['aria-label'], texto(e)]);
    assert.deepEqual(links, [
      ['/admin/equipes/profissionais?pessoa=p1', '_blank', 'Abrir a ficha de Ana Souza em outra aba', 'Abrir a ficha'],
      ['/admin/equipes/profissionais?pessoa=p2&inativos=1', '_blank', 'Abrir a ficha de Bia Lima em outra aba', 'Abrir a ficha'],
    ]);
  }
});

/** Proposta C, parte 1 (27/12/2026): contagem com as chamadas, uma linha por pessoa, função completa recolhida e "Mais". */
const conviteC = (n: number, nome: string, estado: string, extra: object = {}) => ({ ofertaId: 'of' + n, prestadorId: 'p' + n, nome, telefone: '6199999000' + n, estado, prazo: '2027-06-04T15:00:00.000Z',
  criadoEm: '2027-06-01T10:00', encerradaEm: null, motivoFim: null, linkAbertoEm: null, emissoes: 1, escaladaDireto: false, vagaOcupada: null, aceiteEncerrado: null, ...extra });
const chamadaC = (convitesDela: unknown[]) => ({ chamadaId: 'c1', vagaId: G(2), funcao: 'Garçom', vagas: [G(1), G(2), G(3)], livres: 2, aguardandoResposta: 0, ativa: true, convites: convitesDela, espera: [], primeiraDaEspera: null, aviso: null });
const equipeC = { ...equipeB2, pendentes: { descobertas: 2, aRevisar: 0, conflitos: 0 }, vagas: equipeB2.vagas.map((v, i) => i ? v : { ...v, titular: titularAna }) };
const linhaDe = (a: unknown, nome: string) => elementos(a).find(e => e.type === 'li' && texto(e).startsWith(nome + ' · '));

test('proposta C: o topo conta quem foi chamado em lote; Lembrar fica na linha de quem não respondeu e Gerar link novo em "Mais"; sem legenda nem "enviada"', async () => {
  await comJanela(async () => {
    const m = montar(() => ({ ...convitesB2(), chamadas: [chamadaC([conviteC(2, 'Bia Lima', 'ABERTA'), conviteC(3, 'Caio Reis', 'RECUSADA'), conviteC(4, 'Duda Melo', 'VENCIDA')])] }), [], equipeC, prestadoresB2);
    const a = await pronto(m);
    assert.deepEqual(topo(a), ['1 de 3 vagas preenchidas · faltam 2', '1 aguardando resposta', '1 vaga sem ninguém chamado']);
    const bia = linhaDe(a, 'Bia Lima')!;
    const lembrar = elementos(bia).find(e => e.type === 'a' && texto(e) === 'Lembrar')!;
    assert.match(String(lembrar.props.href), /wa\.me/);
    assert.equal(dentroDeDetails(a, lembrar), false, 'Lembrar à vista');
    assert.equal(dentroDeDetails(a, elementos(bia).find(e => e.props['aria-label'] === 'Gerar link novo: Bia Lima')!), true);
    assert.match(texto(linhaDe(a, 'Caio Reis')), /recusou$/);
    assert.match(texto(linhaDe(a, 'Duda Melo')), /não respondeu no prazo$/);
    assert.equal(elementos(linhaDe(a, 'Ana Souza')!).filter(e => e.type === 'button' || e.type === 'a').length, 0, 'confirmada e sem pendência: nenhum botão');
    assert.equal(elementos(a).some(e => e.props['aria-label'] === 'Legenda das etiquetas'), false);
    assert.doesNotMatch(texto(a), /enviad[ao]s?\b/);
    // O que saiu da vista continua em "Mais".
    for (const r of ['Cadastrar profissional']) assert.equal(dentroDeDetails(a, botao(a, r)!), true, r);
    const mais = elementos(a).find(e => e.type === 'details' && e.props['data-mais'] === '')!;
    assert.match(texto(mais), /não cria contas a pagar[\s\S]*Profissionais \(2\)[\s\S]*Histórico da equipe/);
  });
});

test('proposta C: função completa nasce recolhida com os nomes à vista; valor a confirmar abre a função e o formulário aparece na linha da pessoa', async () => {
  await comJanela(async () => {
    const completa = (extra: object = {}) => ({ ...equipeC, vagas: [{ ...equipeC.vagas[0], titular: { ...titularAna, ...extra } }] });
    let m = montar(() => convitesB2(), [], completa(), prestadoresB2);
    let a = await pronto(m);
    assert.deepEqual(topo(a), ['Equipe completa: 1 vaga preenchida']);
    const corpo = (arv: unknown) => elementos(elementos(arv).find(e => e.type === 'article' && e.props['aria-label'] === 'Função Garçom')).find(e => e.type === 'div' && 'hidden' in e.props)!;
    assert.equal(corpo(a).props.hidden, true);
    assert.ok(elementos(a).some(e => e.type === 'p' && texto(e) === 'Ana Souza'), 'nome à vista');
    assert.equal(botao(a, 'Ver detalhes: Garçom')!.props['aria-expanded'], false);
    a = await clicar(m, 'Ver detalhes: Garçom');
    assert.equal(corpo(a).props.hidden, false);
    assert.equal(botao(a, 'Recolher: Garçom')!.props['aria-expanded'], true);
    m = montar(() => convitesB2(), [], completa({ aConfirmar: true }), prestadoresB2);
    a = await pronto(m);
    assert.equal(corpo(a).props.hidden, false, 'com pendência fica aberta');
    assert.equal(botao(a, 'Recolher: Garçom'), undefined);
    const naLinha = elementos(linhaDe(a, 'Ana Souza')!).find(e => e.type === 'button' && texto(e) === 'Confirmar valor')!;
    (naLinha.props.onClick as (e?: unknown) => void)({ currentTarget: null });
    await tique(); a = m.render();
    const editores = elementos(a).filter(e => e.type === 'section' && /editor/.test(String(e.props.className)));
    assert.equal(editores.length, 1, 'um formulário só');
    assert.ok(elementos(linhaDe(a, 'Ana Souza')!).includes(editores[0]), 'na linha da pessoa');
  });
});

test('proposta C: a regra do pacote só fica à vista quando há vaga a criar; sem nenhuma vaga na festa, o motivo aparece logo', async () => {
  await comJanela(async () => {
    const bloco = (a: unknown) => elementos(a).find(e => e.type === 'section' && /^Equipe sugerida/.test(texto(e)))!;
    let a = await pronto(montar(() => convites(false), [], comSugestao()));
    assert.equal(dentroDeDetails(a, botao(a, 'Criar as vagas que faltam')!), false);
    assert.equal(dentroDeDetails(a, bloco(a)), true);
    const sem = { ok: false, aplicavel: false, regraId: null, regraRevisao: null, convidados: null, motivo: 'PACOTE_NAO_IDENTIFICADO', mensagem: 'O contrato desta festa não identifica o pacote: não há equipe sugerida.' };
    a = await pronto(montar(() => convites(false), [], { ...equipe, vagas: [], sugestao: sem }));
    assert.ok(bloco(a), 'o bloco existe');
    assert.match(texto(bloco(a)), /não identifica o pacote/);
    assert.equal(dentroDeDetails(a, bloco(a)), false);
    assert.doesNotMatch(texto(elementos(a).find(e => e.type === 'summary' && /^Mais:/.test(texto(e)))), /pacote/);
  });
});

test('proposta C (Astra): função completa com convite sem resposta fica aberta com Lembrar; dois turnos da mesma pessoa são identificados e cada valor vai para a vaga certa', async () => {
  await comJanela(async () => {
    const cheia = { ...equipeC, vagas: [{ ...equipeC.vagas[0] }] };
    let m = montar(() => ({ ...convitesB2(), chamadas: [{ ...chamadaC([conviteC(2, 'Bia Lima', 'ABERTA')]), vagaId: G(1), vagas: [G(1)], livres: 0 }] }), [], cheia, prestadoresB2);
    let a = await pronto(m);
    assert.equal(botao(a, 'Ver detalhes: Garçom'), undefined, 'não recolhe');
    assert.ok(elementos(linhaDe(a, 'Bia Lima')!).some(e => e.type === 'a' && texto(e) === 'Lembrar'));
    const t = { ...titularAna, aConfirmar: true };
    const dois = { ...equipeC, vagas: [{ ...equipeC.vagas[0], titular: t }, { ...equipeC.vagas[1], inicio: '2027-06-05T10:00', fim: '2027-06-05T14:00', titular: { ...t, designacaoId: 'd2' } }] };
    for (const [hora, vaga] of [['10:00', G(2)], ['15:00', G(1)]] as const) {
      m = montar(() => convitesB2(), [ok({})], dois, prestadoresB2);
      a = await pronto(m);
      const bs = elementos(linhaDe(a, 'Ana Souza')!).filter(e => e.type === 'button' && texto(e) === 'Confirmar valor');
      assert.equal(bs.length, 2);
      const doTurno = bs.filter(b => String(b.props['aria-label']).includes(hora));
      assert.equal(doTurno.length, 1, hora);
      (doTurno[0].props.onClick as (e?: unknown) => void)({ currentTarget: null });
      await tique(); a = m.render();
      assert.ok(texto(editorDe(a)).includes(hora));
      await salvar(m);
      assert.equal(m.posts[0].corpo.vagaId, vaga);
    }
  }, { valor: '150,00' });
});

const filaAberta = async (respostas: Resposta[], estadoDaBia = () => 'ABERTA', daBia: () => object = () => ({}), daChamada: () => object = () => ({})) => {
  const vivos = () => ({ ...convitesB2(), chamadas: [{ ...chamadaC([conviteC(1, 'Ana Souza', 'ABERTA'), conviteC(2, 'Bia Lima', estadoDaBia(), daBia()), conviteC(3, 'Caio Reis', 'ABERTA')]), ...daChamada() }] });
  const m = montar(vivos, [ok({ vagaId: G(1), chamadaId: 'c1', revisao: 4, prazo: '2027-06-04T15:00:00.000Z',
    convites: [{ ofertaId: 'of1', prestadorId: 'p1', nome: 'Ana', segredo: 'A'.repeat(43) }, { ofertaId: 'of2', prestadorId: 'p2', nome: 'Bia', segredo: 'B'.repeat(43) },
      { ofertaId: 'of3', prestadorId: 'p3', nome: 'Caio', segredo: 'C'.repeat(43) }] }), ...respostas],
    equipeB2, [...prestadoresB2, { ...prestadoresB2[0], id: 'p9', nome: 'Zeca Dias' }]);
  await pronto(m);
  const a = await clicar(m, 'Chamar pessoas: Garçom');
  (elementos(a).find(e => e.type === 'input' && e.props.type === 'checkbox')!.props.onChange as () => void)(); await tique();
  assert.match(texto(await salvar(m)), /#t=B{43}/);
  return m;
};
const depoisDoLink = async (m: Awaited<ReturnType<typeof filaAberta>>) => { await clicar(m, 'Gerar link novo: Bia Lima'); for (let i = 0; i < 6; i++) await tique(); return m.render(); };

test('proposta C (Astra): link novo com a lista de mensagens aberta troca o link também na lista; Lembrar volta depois de abrir', async () => {
  await comJanela(async () => {
    const m = await filaAberta([ok({ vagaId: G(2), ofertaId: 'of2', segredo: 'N'.repeat(43), prazo: '2027-06-04T15:00:00.000Z' })]);
    const lembrar = () => elementos(linhaDe(m.render(), 'Bia Lima')!).find(e => e.type === 'a' && texto(e) === 'Lembrar');
    assert.equal(lembrar(), undefined, 'mensagem ainda por mandar');
    const a = await depoisDoLink(m);
    assert.doesNotMatch(texto(a), /#t=B{43}/, 'o link que deixou de valer some de toda a tela');
    assert.match(texto(elementos(a).find(e => e.type === 'section' && /^Mensagens para mandar/.test(String(e.props['aria-label'])))), /#t=N{43}/);
    const abrirNovo = elementos(linhaDe(a, 'Bia Lima')!).find(e => e.type === 'a' && texto(e) === 'Abrir no WhatsApp')!;
    (abrirNovo.props.onClick as () => void)(); await tique();
    assert.ok(lembrar(), 'Lembrar volta');
  }, { prazoMinutos: '1440' });
});

test('proposta C (Astra r2): sem link novo à mão (repetição, vencido, encerrado ou resposta perdida) o anterior sai da lista; recusa do servidor não mexe nela', async () => {
  await comJanela(async () => {
    const casos: Array<[string, Resposta, boolean]> = [
      ['repetido', ok({ vagaId: G(2), ofertaId: 'of2', repetido: true }), false],
      ['vencida', ok({ vagaId: G(2), ofertaId: 'of2', vencida: true }), false],
      ['encerrada', ok({ encerrada: true, motivo: 'a vaga mudou' }), false],
      ['resposta perdida', async () => { throw new Error('rede'); }, false],
      ['recusa', async () => ({ status: 409, json: async () => ({ ok: false, codigo: 'CONFLITO', erro: 'Não foi possível.' }) }), true],
    ];
    for (const [nome, resposta, fica] of casos) {
      const a = await depoisDoLink(await filaAberta([resposta]));
      const lista = elementos(a).find(e => e.type === 'section' && /^Mensagens para mandar/.test(String(e.props['aria-label'])));
      assert.match(texto(lista), /#t=A{43}/, nome + ': a mensagem da Ana fica');
      assert.equal(/#t=B{43}/.test(JSON.stringify(elementos(a).map(e => [texto(e), e.props.href ?? '']))), fica, nome);
    }
  }, { prazoMinutos: '1440' });
});

test('proposta C (Astra r2): mesma pessoa em primeiro na espera de dois turnos: cada botão diz o turno e reabre a oferta certa', async () => {
  await comJanela(async () => {
    const dois = { ...equipeB2, vagas: [{ ...equipeB2.vagas[0] }, { ...equipeB2.vagas[1], inicio: '2027-06-05T10:00', fim: '2027-06-05T14:00' }] };
    const espera = (n: number, oferta: string) => ({ ...chamadaC([conviteC(2, 'Bia Lima', 'ESPERA', { ofertaId: oferta })]), chamadaId: 'c' + n, vagaId: G(n), vagas: [G(n)],
      espera: [{ ofertaId: oferta, prestadorId: 'p2', nome: 'Bia Lima', desde: '2027-06-01T10:00', podeReabrir: true }] });
    for (const [hora, vaga, oferta] of [['15:00', G(1), 'e1'], ['10:00', G(2), 'e2']] as const) {
      const m = montar(() => ({ ...convitesB2(), chamadas: [espera(1, 'e1'), espera(2, 'e2')] }), [ok({ vagaId: vaga, ofertaId: oferta, segredo: 'R'.repeat(43), prazo: '2027-06-04T15:00:00.000Z' })], dois, prestadoresB2);
      const bs = elementos(linhaDe(await pronto(m), 'Bia Lima')!).filter(e => e.type === 'button' && String(e.props['aria-label']).includes(hora));
      assert.equal(bs.length, 1, hora);
      (bs[0].props.onClick as (e?: unknown) => void)({ currentTarget: null }); for (let i = 0; i < 6; i++) await tique();
      assert.deepEqual([m.posts[0].corpo.acao, m.posts[0].corpo.vagaId, m.posts[0].corpo.ofertaId], ['reabrir_espera', vaga, oferta]);
    }
  });
});

/** Área de transferência falsa: guarda o que foi copiado de verdade; `falha` recusa a cópia. */
async function comArea(fn: (copiados: string[], area: { falha: boolean }) => Promise<void>) {
  const antes = Object.getOwnPropertyDescriptor(globalThis, 'navigator'), copiados: string[] = [], area = { falha: false };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (t: string) => { if (area.falha) throw new Error('negada'); copiados.push(t); } } } });
  try { await fn(copiados, area); } finally { if (antes) Object.defineProperty(globalThis, 'navigator', antes); else delete (globalThis as { navigator?: unknown }).navigator; }
}
const links = (t: string) => [...t.matchAll(/#t=([A-Z])/g)].map(x => x[1]);
const naFila = (a: unknown, rotulo: RegExp) => elementos(elementos(a).find(e => e.type === 'section' && /^Mensagens para mandar/.test(String(e.props['aria-label'])))).find(e => e.type === 'button' && rotulo.test(texto(e)))!;
const acionar = async (e: Elemento) => { (e.props.onClick as (x?: unknown) => void)({ currentTarget: null }); for (let i = 0; i < 6; i++) await tique(); };

test('proposta C (Astra r3): resposta perdida ao gerar o link apaga só o de Bia; "Tentar de novo" devolve Bia às cópias; "Copiada" some quando o texto muda', async () => {
  await comJanela(() => comArea(async copiados => {
    const m = await filaAberta([async () => { throw new Error('rede'); }, ok({ vagaId: G(2), ofertaId: 'of2', segredo: 'N'.repeat(43), prazo: '2027-06-04T15:00:00.000Z' })]);
    await acionar(naFila(m.render(), /^Copiar todas$/));
    assert.ok(naFila(m.render(), /^Copiadas$/));
    await clicar(m, 'Gerar link novo: Bia Lima');
    assert.match(texto(m.render()), /Sem link que valha: Bia\./);
    await acionar(naFila(m.render(), /^Copiar todas$/));
    await acionar(naFila(m.render(), /^Uma para o grupo$/));
    await acionar(naFila(m.render(), /^Copiar mensagem$/));
    await clicar(m, 'Tentar de novo');
    assert.doesNotMatch(texto(m.render()), /Sem link que valha/);
    await acionar(naFila(m.render(), /^Copiar mensagem$/));
    await acionar(naFila(m.render(), /^Uma por pessoa$/));
    await acionar(naFila(m.render(), /^Copiar todas$/));
    assert.deepEqual(copiados.map(links), [['A', 'B', 'C'], ['A', 'C'], ['A', 'C'], ['A', 'N', 'C'], ['A', 'N', 'C']]);
  }), { prazoMinutos: '1440' });
});

test('proposta C (Astra r3): convite que saiu de "aguardando" e foi reaberto em outra sessão não traz o link antigo de volta', async () => {
  await comJanela(async () => {
    let estado = 'ABERTA';
    const mais = ok({ vagaIds: ['x'] });
    const m = await filaAberta([mais, mais], () => estado);
    estado = 'ESPERA'; await clicar(m, 'Mais uma vaga de Garçom'); for (let i = 0; i < 6; i++) await tique();
    assert.deepEqual(links(texto(m.render())), ['A', 'C']);
    estado = 'ABERTA'; await clicar(m, 'Mais uma vaga de Garçom'); for (let i = 0; i < 6; i++) await tique();
    assert.deepEqual(links(texto(m.render())), ['A', 'C']);
    assert.match(texto(m.render()), /Sem link que valha: Bia\./);
  }, { prazoMinutos: '1440' });
});

test('proposta C (Astra r3): com o grupo escolhido e uma só mensagem restante, volta a mensagem individual com o telefone da pessoa', async () => {
  await comJanela(async () => {
    const perdida = async () => { throw new Error('rede'); };
    const m = await filaAberta([ok({ vagaId: G(2), ofertaId: 'of2', vencida: true }), perdida]);
    await acionar(naFila(m.render(), /^Uma para o grupo$/));
    await clicar(m, 'Gerar link novo: Bia Lima'); for (let i = 0; i < 6; i++) await tique();
    await clicar(m, 'Gerar link novo: Caio Reis'); for (let i = 0; i < 6; i++) await tique();
    const a = m.render();
    assert.doesNotMatch(texto(a), /Olá, pessoal!/);
    const abrir = elementos(a).find(e => e.type === 'a' && e.props['aria-label'] === 'Abrir no WhatsApp: Ana')!;
    assert.match(String(abrir.props.href), /wa\.me\/5561999990000/);
  }, { prazoMinutos: '1440' });
});

test('proposta C (Astra r3): copiar pelo cartão em "Vagas desta função" devolve Lembrar à linha; cópia negada não', async () => {
  await comJanela(() => comArea(async (_, area) => {
    const c = () => ({ ...convitesB2(), vagas: [{ ...convites(true).vagas[0], vagaId: G(1) }] });
    const m = montar(c, [ok({ vagaId: G(1), ofertaId: OFERTA, segredo: 'N'.repeat(43), prazo: '2027-06-04T15:00:00.000Z' })], equipeB2, prestadoresB2);
    await pronto(m);
    await acionar(elementos(linhaDe(m.render(), 'Ana Souza')!).find(e => e.type === 'button' && texto(e) === 'Gerar link novo')!);
    const lembrar = () => elementos(linhaDe(m.render(), 'Ana Souza')!).some(e => e.type === 'a' && texto(e) === 'Lembrar');
    const doCartao = () => elementos(elementos(m.render()).find(e => e.type === 'article' && e.props['aria-label'] === 'Vaga Garçom')).find(e => e.type === 'button' && texto(e) === 'Copiar mensagem')!;
    assert.equal(lembrar(), false);
    area.falha = true; await acionar(doCartao());
    assert.equal(lembrar(), false, 'cópia negada');
    area.falha = false; await acionar(doCartao());
    assert.equal(lembrar(), true);
  }));
});

test('proposta C: o topo diz de onde vem o número de vagas, só com a regra lida e com vaga por preencher', async () => {
  const v = equipe.vagas[0], titular = { designacaoId: 'd1', prestadorId: 'p1', nome: 'Ana Souza', tipo: 'PESSOA', desde: '2027-06-01T10:00', valorCentavos: 18000, aConfirmar: false, conflitos: [] };
  const sugestao = { ok: true, aplicavel: true, regraId: 'r', regraRevisao: 1, convidados: 50, faixa: { de: 20, ate: 50 }, faltam: 0, sobram: 0, ajustes: 0, funcoes: [funcaoSug('garçom', 'Garçom', 2, 2)] };
  const origem = async (eq: object) => elementos(await pronto(montar(convitesB2, [], eq as typeof equipe, prestadoresB2))).find(e => e.type === 'p' && 'data-origem-vagas' in e.props);
  const falta = { ...equipe, vagas: [{ ...v, id: 'v-a', titular }, { ...v, id: 'v-b', titular: null }] };
  const p = await origem({ ...falta, sugestao });
  assert.match(texto(p), /^A regra do pacote pede 2 pessoas para 50 convidados\. Ver a regra$/);
  assert.equal(await origem({ ...falta, sugestao: null }), undefined, 'sem regra');
  assert.equal(await origem({ ...falta, vagas: [{ ...v, id: 'v-a', titular }], sugestao }), undefined, 'equipe completa');
});

const reler = async (m: Awaited<ReturnType<typeof filaAberta>>) => { await clicar(m, 'Mais uma vaga de Garçom'); for (let i = 0; i < 6; i++) await tique(); };
const maisUmaOk = () => ok({ vagaIds: ['x'] });
const lembrarDe = (a: unknown, nome: string) => elementos(linhaDe(a, nome)!).some(e => e.type === 'a' && texto(e) === 'Lembrar');

test('proposta C (Astra r4): link de Bia trocado em outra aba, com o convite ainda aguardando, sai das cópias; o gerado aqui fica', async () => {
  await comJanela(() => comArea(async copiados => {
    let emissoes = 1;
    const m = await filaAberta([maisUmaOk(), ok({ vagaId: G(2), ofertaId: 'of2', segredo: 'N'.repeat(43), prazo: '2027-06-04T15:00:00.000Z' }), maisUmaOk()], undefined, () => ({ emissoes }));
    emissoes = 2; await reler(m);
    assert.match(texto(m.render()), /Sem link que valha: Bia\./);
    await acionar(naFila(m.render(), /^Copiar todas$/));
    emissoes = 3; await depoisDoLink(m); await reler(m);
    await acionar(naFila(m.render(), /^Copiar todas$/));
    assert.deepEqual(copiados.map(links), [['A', 'C'], ['A', 'N', 'C']]);
  }), { prazoMinutos: '1440' });
});

test('proposta C (Astra r4): enquanto o link novo não chega, o anterior não entra em nenhuma cópia; recusa do servidor o devolve', async () => {
  for (const recusa of [false, true]) await comJanela(() => comArea(async copiados => {
    let soltar!: () => void; const espera = new Promise<void>(r => { soltar = r; });
    const m = await filaAberta([async () => { await espera; return recusa ? { status: 409, json: async () => ({ ok: false, codigo: 'CONFLITO', erro: 'Não foi possível.' }) }
      : ok({ vagaId: G(2), ofertaId: 'of2', segredo: 'N'.repeat(43), prazo: '2027-06-04T15:00:00.000Z' })(); }]);
    await acionar(naFila(m.render(), /^Copiar todas$/));
    await clicar(m, 'Gerar link novo: Bia Lima');
    assert.match(texto(m.render()), /Gerando o link novo de Bia\./);
    assert.equal(lembrarDe(m.render(), 'Bia Lima'), false);
    await acionar(naFila(m.render(), /^Uma para o grupo$/));
    await acionar(naFila(m.render(), /^Copiar mensagem$/));
    soltar(); for (let i = 0; i < 8; i++) await tique();
    assert.doesNotMatch(texto(m.render()), /Gerando o link novo/);
    await acionar(naFila(m.render(), /^Copiar mensagem$/));
    assert.deepEqual(copiados.map(links), [['A', 'B', 'C'], ['A', 'C'], ['A', recusa ? 'B' : 'N', 'C']]);
  }), { prazoMinutos: '1440' });
});

test('proposta C (Astra r4): a mensagem do grupo usa os lugares livres de agora, depois de acrescentar e de preencher', async () => {
  await comJanela(() => comArea(async copiados => {
    let livres = 1;
    const m = await filaAberta([maisUmaOk(), maisUmaOk()], undefined, undefined, () => ({ livres }));
    await acionar(naFila(m.render(), /^Uma para o grupo$/));
    await acionar(naFila(m.render(), /^Copiar mensagem$/));
    livres = 2; await reler(m); await acionar(naFila(m.render(), /^Copiar mensagem$/));
    livres = 0; await reler(m); await acionar(naFila(m.render(), /^Copiar mensagem$/));
    assert.match(copiados[0], /precisa de 1 pessoa /); assert.match(copiados[1], /precisa de 2 pessoas /); assert.match(copiados[2], /já foram preenchidas/);
  }), { prazoMinutos: '1440' });
});

test('proposta C (Astra r4): resposta perdida e repetição sem segredo: Bia fica fora das duas cópias e sem Lembrar', async () => {
  await comJanela(() => comArea(async copiados => {
    const m = await filaAberta([async () => { throw new Error('rede'); }, ok({ vagaId: G(2), ofertaId: 'of2', repetido: true })]);
    await clicar(m, 'Gerar link novo: Bia Lima'); for (let i = 0; i < 6; i++) await tique();
    assert.equal(lembrarDe(m.render(), 'Bia Lima'), false);
    await clicar(m, 'Tentar de novo'); for (let i = 0; i < 6; i++) await tique();
    await acionar(naFila(m.render(), /^Copiar todas$/));
    await acionar(naFila(m.render(), /^Uma para o grupo$/));
    await acionar(naFila(m.render(), /^Copiar mensagem$/));
    assert.deepEqual(copiados.map(links), [['A', 'C'], ['A', 'C']]);
    assert.equal(lembrarDe(m.render(), 'Bia Lima'), false);
    assert.equal(lembrarDe(m.render(), 'Ana Souza'), true);
  }), { prazoMinutos: '1440' });
});

test('proposta C (Astra r5): reabrir a espera traz uma oferta nova, e a mensagem continua depois da releitura', async () => {
  await comJanela(() => comArea(async copiados => {
    // O servidor revoga a oferta da espera e insere outra (id novo, emissão 1): convites-chamada.ts, reabrirEspera.
    let reaberta = false;
    const chamadas = () => [reaberta ? chamadaC([conviteC(2, 'Bia Lima', 'REVOGADA'), conviteC(2, 'Bia Lima', 'ABERTA', { ofertaId: 'nova' })])
      : { ...chamadaC([conviteC(2, 'Bia Lima', 'ESPERA')]), espera: [{ ofertaId: 'of2', prestadorId: 'p2', nome: 'Bia Lima', desde: '2027-06-01T10:00', podeReabrir: true }] }];
    const m = montar(() => ({ ...convitesB2(), chamadas: chamadas() }), [async () => { reaberta = true; return ok({ vagaId: G(2), ofertaId: 'nova', ofertaAnterior: 'of2', segredo: 'R'.repeat(43), prazo: '2027-06-04T15:00:00.000Z' })(); }], equipeB2, prestadoresB2);
    await pronto(m);
    await acionar(elementos(linhaDe(m.render(), 'Bia Lima')!).find(e => e.type === 'button' && /^Reabrir convite/.test(texto(e)))!);
    await acionar(elementos(linhaDe(m.render(), 'Bia Lima')!).find(e => e.type === 'button' && texto(e) === 'Copiar mensagem')!);
    assert.deepEqual(copiados.map(links), [['R']]);
    assert.doesNotMatch(texto(m.render()), /trocado em outra aba/);
  }));
});

test('proposta C (Astra r5): sem fila local, link trocado fora avisa na linha, troca a instrução de copiar e esconde Lembrar', async () => {
  await comJanela(async () => {
    let emissoes = 1;
    const m = montar(() => ({ ...convitesB2(), chamadas: [chamadaC([conviteC(2, 'Bia Lima', 'ABERTA', { emissoes })])] }),
      [async () => { emissoes = 3; return ok({ vagaId: G(2), ofertaId: 'of2', segredo: 'N'.repeat(43), prazo: '2027-06-04T15:00:00.000Z' })(); },
        async () => { emissoes = 4; return ok({ vagaId: G(2), ofertaId: 'of2', segredo: 'M'.repeat(43), prazo: '2027-06-04T15:00:00.000Z' })(); }], equipeB2, prestadoresB2);
    await pronto(m);
    await clicar(m, 'Gerar link novo: Bia Lima'); for (let i = 0; i < 6; i++) await tique();
    assert.match(texto(linhaDe(m.render(), 'Bia Lima')), /trocado em outra aba ou por outra pessoa/);
    assert.doesNotMatch(texto(m.render()), /Copie a mensagem|#t=/);
    assert.equal(lembrarDe(m.render(), 'Bia Lima'), false);
    await clicar(m, 'Gerar link novo: Bia Lima'); for (let i = 0; i < 6; i++) await tique();
    assert.deepEqual(links(texto(linhaDe(m.render(), 'Bia Lima'))), ['M']);
    assert.doesNotMatch(texto(m.render()), /trocado em outra aba/);
  });
});

test('proposta C (Astra r5): duas Anas no grupo: com o link de uma pendente, a outra continua com o nome completo', async () => {
  await comJanela(() => comArea(async copiados => {
    const pessoas = [['p1', 'Ana Souza', 'A'], ['p2', 'Ana Lima', 'B'], ['p3', 'Caio Reis', 'C']] as const;
    const cad = pessoas.map(([id, nome]) => ({ ...prestadoresB2[0], id, nome }));
    const m = montar(() => ({ ...convitesB2(), chamadas: [chamadaC(pessoas.map(([, nome], i) => conviteC(i + 1, nome, 'ABERTA')))] }),
      [ok({ vagaId: G(1), chamadaId: 'c1', revisao: 4, prazo: '2027-06-04T15:00:00.000Z', convites: pessoas.map(([id, nome, s], i) => ({ ofertaId: 'of' + (i + 1), prestadorId: id, nome: nome.split(' ')[0], segredo: s.repeat(43) })) }),
        async () => { throw new Error('rede'); }], equipeB2, [...cad, { ...prestadoresB2[0], id: 'p9', nome: 'Zeca Dias' }]);
    await pronto(m);
    const a = await clicar(m, 'Chamar pessoas: Garçom');
    (elementos(a).find(e => e.type === 'input' && e.props.type === 'checkbox')!.props.onChange as () => void)(); await tique();
    await salvar(m);
    await acionar(naFila(m.render(), /^Uma para o grupo$/));
    await clicar(m, 'Gerar link novo: Ana Lima'); for (let i = 0; i < 6; i++) await tique();
    await acionar(naFila(m.render(), /^Copiar mensagem$/));
    assert.match(copiados[0], /\nAna Souza: \S+\nCaio: /); assert.deepEqual(copiados.map(links), [['A', 'C']]);
  }), { prazoMinutos: '1440' });
});

test('proposta C (Astra r5): todas as vagas encerradas e sem sugestão possível: o motivo aparece fora de "Mais"', async () => {
  const eq = { ...equipeB2, vagas: equipeB2.vagas.map(v => ({ ...v, titular: null, encerrada: true, encerradaMotivo: 'sobrou' })),
    sugestao: { ok: false, aplicavel: false, regraId: null, regraRevisao: null, convidados: null, motivo: 'SEM_PACOTE', mensagem: 'Pacote não identificado.' } };
  const a = await pronto(montar(convitesB2, [], eq as unknown as typeof equipe, prestadoresB2));
  const mais = elementos(a).find(e => e.type === 'details' && 'data-mais' in e.props);
  assert.match(texto(a), /Pacote não identificado\./); assert.doesNotMatch(texto(mais), /Pacote não identificado/);
});

/** Texto da área que o leitor de tela lê (uma só, sempre montada). */
const anuncioDe = (a: unknown) => { const xs = elementos(a).filter(e => 'data-anuncio' in e.props); assert.equal(xs.length, 1); assert.equal(xs[0].props.role, 'status'); return texto(xs[0]); };
const ENVIANDO = 'Enviando… aguarde a resposta.';

test('leitor de tela (31/12): "Gerando o link novo de…" é lido pela área fixa, uma vez só; na lista fica só para a vista', async () => {
  await comJanela(async () => {
    let soltar!: () => void; const espera = new Promise<void>(r => { soltar = r; });
    const m = await filaAberta([async () => { await espera; return ok({ vagaId: G(2), ofertaId: 'of2', segredo: 'N'.repeat(43), prazo: '2027-06-04T15:00:00.000Z' })(); }]);
    let a = await clicar(m, 'Gerar link novo: Bia Lima');
    const gerando = /^Gerando o link novo de Bia\. Até lá, fica fora das mensagens\.$/;
    assert.match(anuncioDe(a), gerando);
    const ps = elementos(a).filter(e => e.type === 'p' && gerando.test(texto(e)));
    assert.equal(ps.length, 2, 'a área fixa e a frase à vista na lista');
    assert.equal(ps.filter(e => e.props.role === 'status').length, 1, 'anunciado uma vez só');
    soltar(); for (let i = 0; i < 8; i++) await tique();
    a = m.render(); assert.doesNotMatch(anuncioDe(a), /Gerando|Enviando/);
  }, { prazoMinutos: '1440' });
});

test('leitor de tela (31/12): reabrir o convite de quem foi para a espera diz "Enviando…", não "Gerando o link novo"', async () => {
  await comJanela(async () => {
    let estado = 'ABERTA', soltar!: () => void; const espera = new Promise<void>(r => { soltar = r; });
    const naEspera = () => (estado === 'ESPERA' ? { espera: [{ ofertaId: 'of2', prestadorId: 'p2', nome: 'Bia Lima', desde: '2027-06-01T10:00', podeReabrir: true }] } : {});
    const m = await filaAberta([ok({ vagaIds: ['x'] }), async () => { await espera; return ok({ vagaId: G(2), ofertaId: 'nova', segredo: 'R'.repeat(43), prazo: '2027-06-04T15:00:00.000Z' })(); }], () => estado, undefined, naEspera);
    estado = 'ESPERA'; await clicar(m, 'Mais uma vaga de Garçom');
    await acionar(elementos(linhaDe(m.render(), 'Bia Lima')!).find(e => e.type === 'button' && /^Reabrir convite/.test(texto(e)))!);
    const a = m.render();
    assert.equal(m.posts.at(-1)!.corpo.acao, 'reabrir_espera');
    assert.equal(anuncioDe(a), ENVIANDO); assert.doesNotMatch(texto(a), /Gerando o link novo/);
    soltar(); for (let i = 0; i < 8; i++) await tique();
  }, { prazoMinutos: '1440' });
});

test('leitor de tela (31/12): na chamada com três comandos o "Enviando…" não sai da área entre um e outro; fechar o formulário o tira', async () => {
  await comJanela(async () => {
    const srv = servidor([]); let segurar = false; const presas: Array<() => void> = [];
    const eq = () => (segurar ? new Promise(r => { presas.push(() => r(equipe)); }) : equipe);
    const m = comServidor(srv, eq);
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp'); await escolher(m, P2);
    segurar = true;
    await salvar(m);
    // Cada recarga entre comandos fica presa: o texto continua o mesmo, então nada novo é anunciado.
    for (const feitos of [['adicionar_reserva'], ['adicionar_reserva', 'aprovar_reserva']]) {
      for (let i = 0; i < 20; i++) await tique();
      assert.deepEqual(acoes(m), feitos); assert.equal(presas.length, 1, 'parada na recarga');
      assert.equal(anuncioDe(m.render()), ENVIANDO);
      presas.shift()!();
    }
    for (let i = 0; i < 20; i++) await tique();
    assert.deepEqual(acoes(m), ['adicionar_reserva', 'aprovar_reserva', 'criar_oferta']);
    segurar = false; presas.shift()!();
    assert.match(anuncioDe(await assentar(m)), /^Convite criado para Bia Lima\./);
  }, CAMPOS);
  await comJanela(async () => {
    const srv = servidor([]); let segurar = false; let soltar: () => void = () => undefined;
    const m = comServidor(srv, () => (segurar ? new Promise(r => { soltar = () => r(equipe); }) : equipe));
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp'); await escolher(m, P2);
    segurar = true;
    await salvar(m);
    assert.equal(anuncioDe(m.render()), ENVIANDO);
    assert.equal(anuncioDe(await clicar(m, 'Cancelar')), '', 'a chamada acabou ali: nada mais está sendo enviado');
    segurar = false; soltar();
    assert.equal(anuncioDe(await assentar(m)), ''); assert.deepEqual(acoes(m), ['adicionar_reserva']);
  }, CAMPOS);
});

test('cancelar a chamada enquanto a equipe recarrega: se a recarga falha, a tela diz o que ficou salvo e oferece "Recarregar a equipe"; se lê, não há erro', async () => {
  for (const [feitos, salvo] of [[1, 'Bia Lima entrou na lista de reservas.'], [2, 'Valor de Bia Lima aprovado.']] as const) for (const falha of ['rede', 'recusa', null] as const) await comJanela(async () => {
    // A releitura depois do comando `feitos` fica presa; quando solta, falha na rede, traz os convites recusados ou lê tudo.
    let prender = false, cair = false, leituras = 0, soltar: () => void = () => undefined;
    const eq = () => { if (cair) throw new Error('rede'); if (!prender || m.posts.length !== feitos) return equipe; leituras++; return new Promise((sim, nao) => { soltar = () => (falha === 'rede' ? nao(new Error('rede')) : sim(equipe)); }); };
    const m = comServidor(servidor([]), eq, {}, url => prender && falha === 'recusa' && m.posts.length === feitos && /\/convites$/.test(url));
    await pronto(m);
    await clicar(m, 'Chamar pelo WhatsApp'); await escolher(m, P2);
    prender = true;
    await salvar(m); for (let i = 0; i < 40; i++) await tique();
    assert.equal(m.posts.length, feitos); assert.equal(leituras, 1, 'parada na recarga');
    assert.equal(alertasDe(await clicar(m, 'Cancelar')).length, 0);
    soltar();
    let a = await assentar(m);
    assert.equal(leituras, 1, 'cancelada: não tenta ler de novo sozinha');
    assert.equal(m.posts.length, feitos, 'cancelada: nenhum outro comando sai');
    assert.equal(editorDe(a), undefined);
    if (falha === null) { assert.equal(alertasDe(a).length, 0); assert.equal(anuncioDe(a), ''); assert.match(texto(a), /Reservas em ordem \(1\)/); return; }
    const alerta = alertasDe(a)[0]; assert.ok(alerta, falha + ': a tela avisa');
    assert.equal(anuncioDe(a), salvo); assert.match(texto(alerta), /O comando foi salvo, mas não foi possível recarregar a equipe: a tela ainda mostra os dados de antes/);
    assert.ok(botao(alerta, 'Recarregar a equipe'));
    // Recarregar que falha de novo: a tela continua dizendo o que ficou salvo e o botão continua à mão.
    cair = true;
    await clicar(m, 'Recarregar a equipe'); a = await assentar(m);
    assert.equal(anuncioDe(a), salvo); assert.ok(botao(alertasDe(a)[0], 'Recarregar a equipe'));
    prender = false; cair = false;
    await clicar(m, 'Recarregar a equipe'); a = await assentar(m);
    assert.equal(alertasDe(a).length, 0); assert.equal(anuncioDe(a), ''); assert.match(texto(a), /Reservas em ordem \(1\)/);
  }, CAMPOS);
});

test('releitura recusada pelo servidor (ok: false), em qualquer das três leituras, também oferece "Recarregar a equipe"', async () => {
  for (const qual of [/\/equipe$/, /prestadores/, /\/convites$/]) await comJanela(async () => {
    let recusar = false;
    const m = montar(() => convites(false), [ok({ vagaId: VAGA, reservaId: RES })], equipe, [], url => recusar && qual.test(url));
    await pronto(m);
    recusar = true;
    let a = await clicar(m, 'Remover Ana Souza');
    let alerta = elementos(a).find(e => e.props.role === 'alert');
    assert.ok(alerta, String(qual)); assert.match(texto(alerta), /O comando foi salvo, mas não foi possível recarregar a equipe/);
    assert.ok(botao(alerta, 'Recarregar a equipe'));
    a = await clicar(m, 'Recarregar a equipe');
    alerta = elementos(a).find(e => e.props.role === 'alert');
    assert.ok(alerta && botao(alerta, 'Recarregar a equipe'), 'recusou de novo: o botão continua');
    recusar = false;
    a = await clicar(m, 'Recarregar a equipe');
    assert.equal(elementos(a).some(e => e.props.role === 'alert'), false);
    assert.equal(botao(a, 'Recarregar a equipe'), undefined);
  });
});

test('leitor de tela (31/12): a área esvazia quando o envio termina em erro, em avisos ou sem confirmação', async () => {
  const finais: Array<[string, Resposta]> = [
    ['erro', async () => ({ status: 409, json: async () => ({ ok: false, codigo: 'CONFLITO', erro: 'Não foi possível.' }) })],
    ['avisos', async () => ({ status: 409, json: async () => ({ ok: false, codigo: 'AVISOS', erro: 'Confira', avisos: [{ tipo: 'CONFLITO', mensagem: 'Já tem outra festa.' }] }) })],
    ['incerto', async () => { throw new Error('rede'); }],
  ];
  for (const [nome, final] of finais) await comJanela(async () => {
    let soltar!: () => void; const espera = new Promise<void>(r => { soltar = r; });
    const m = montar(() => convites(false), [async () => { await espera; return final(); }]);
    await pronto(m);
    assert.equal(anuncioDe(await clicar(m, 'Remover Ana Souza')), ENVIANDO, nome);
    soltar(); for (let i = 0; i < 8; i++) await tique();
    const a = m.render();
    assert.equal(anuncioDe(a), '', nome);
    assert.ok(elementos(a).some(e => /^alert/.test(String(e.props.role ?? ''))), nome + ': quem fala agora é o alerta');
  });
});
