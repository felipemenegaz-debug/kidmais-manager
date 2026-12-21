import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarComponente, cssFalso, elementos, texto, tique, type Elemento } from '../admin/teste-componente.ts';
import * as comando from '../../lib/equipe/comando-pendente.ts';
import * as dinheiro from '../../lib/equipe/dinheiro.ts';
import * as dominio from '../../lib/equipe/domain.ts';
import * as faixaTexto from '../../lib/equipe/faixa-texto.ts';
import * as mensagem from '../../lib/equipe/convites-mensagem.ts';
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
function montar(c: () => unknown, respostasPost: Array<() => Promise<{ status: number; json: () => Promise<unknown> }>>, eq: unknown = equipe) {
  const posts: Post[] = [];
  const adminFetch = async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'POST') { posts.push({ url, corpo: JSON.parse(init.body!) }); return respostasPost.shift()!(); }
    const data = url.endsWith('/equipe') ? (typeof eq === 'function' ? (eq as () => unknown)() : eq) : url.includes('prestadores') ? { prestadores: [] } : c();
    return { status: 200, json: async () => ({ ok: true, data }) };
  };
  const t = carregarComponente('components/festas/FestaEquipe.tsx', {
    '@/lib/http/admin-fetch': { adminFetch }, '@/lib/festas/ux': ux, '@/lib/equipe/dinheiro': dinheiro, '@/lib/equipe/comando-pendente': comando,
    '@/lib/equipe/domain': dominio, '@/lib/equipe/convites-mensagem': mensagem, '@/lib/equipe/faixa-texto': faixaTexto, './festa.module.css': cssFalso,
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
  assert.match(texto(a), /Gerar link novo faz o link já enviado parar de funcionar/);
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
    assert.equal(zap.props.className, 'button primary');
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
    assert.match(t, /termos mudaram: convide de novo/);
    assert.doesNotMatch(t, /Invalid Date|NaN/);
    // r5 (P3 da Fable): fora do plano não há como convidar de novo; a situação só diz o que aconteceu.
    const fora = convites(false, false);
    Object.assign(fora.vagas[0], { historico, termosMudaramDepoisDoAceite: true });
    const tf = texto(await pronto(montar(() => fora, [], eq)));
    assert.match(tf, /termos mudaram depois do aceite/);
    assert.doesNotMatch(tf, /convide de novo/);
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
function semReservas() { const c = convites(false); Object.assign(c.vagas[0], { reservas: [], oQueFazer: 'Vaga descoberta. Toque em Adicionar reserva para montar a lista, em ordem.' }); return c; }

test('usabilidade: com zero reservas "Adicionar reserva" fica à vista (fora de details), sem "Reservas em ordem (0)"; um botão só por vaga', async () => {
  let a = await pronto(montar(semReservas, []));
  let bs = elementos(a).filter(e => e.type === 'button' && texto(e) === 'Adicionar reserva');
  assert.equal(bs.length, 1);
  assert.equal(bs[0].props['aria-label'], 'Adicionar reserva para Monitor');
  assert.equal(dentroDeDetails(a, bs[0]), false, 'o botão não pode ficar dentro de um bloco recolhido');
  assert.doesNotMatch(texto(a), /Reservas em ordem \(0\)/);
  assert.match(texto(a), /O que fazer agora: Vaga descoberta\. Toque em Adicionar reserva/);
  // Com reservas: a lista aparece, e o botão continua um só e fora dela.
  a = await pronto(montar(() => convites(false), []));
  bs = elementos(a).filter(e => e.type === 'button' && texto(e) === 'Adicionar reserva');
  assert.equal(bs.length, 1);
  assert.equal(dentroDeDetails(a, bs[0]), false);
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
    const avisos = elementos(a).filter(e => e.type === 'p' && e.props.role === 'status' && texto(e) === 'Reserva removida.');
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
    const aviso = elementos(a).find(e => e.type === 'p' && e.props.role === 'status' && texto(e) === 'Vaga criada.'); assert.ok(aviso);
    assert.equal(elementos(a).filter(e => e.type === 'article').some(x => elementos(x).includes(aviso)), false, 'sem vaga: aviso no topo');
    const b = blocoFalso();
    (aviso.props.ref as { current: unknown }).current = b.el; m.t.efeitos();
    assert.equal(b.rolou.length, 1);
  }, { funcao: 'Garçom', tarefas: '', data: '2027-06-05', horaInicio: '15:00', horaFim: '19:00', valor: '' });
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
function comSugestao(extra: object = {}, sug: object = {}) {
  const funcoes = [funcaoSug('monitor', 'Monitor', 2, 1), funcaoSug('garçom', 'Garçom', 1, 0),
    funcaoSug('recreador', 'Recreador', 1, 0, { faltam: 0, ajuste: { motivo: 'TURNO_LONGO', mensagem: 'O turno passa de 16 horas: ajuste a folga na regra.' } })];
  return { ...equipe, ...extra, sugestao: { ok: true, aplicavel: true, podeEditarRegra: true, regraRevisao: 4, convidados: 40, faixa: { de: 1, ate: 50 }, funcoes, faltam: 2, sobram: 0, titularesFaltando: 4, ajustes: 1, ...sug } };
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
    assert.equal(c.regraRevisao, 4);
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
    m = montar(() => convites(false), [], { ...equipe, sugestao: { ok: false, aplicavel: false, regraRevisao: null, convidados: null, motivo: 'PACOTE_NAO_IDENTIFICADO', mensagem: 'O contrato desta festa não identifica o pacote: não há equipe sugerida.' } });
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
