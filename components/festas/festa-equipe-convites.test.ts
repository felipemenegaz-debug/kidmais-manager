import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarComponente, cssFalso, elementos, texto, tique, type Elemento } from '../admin/teste-componente.ts';
import * as comando from '../../lib/equipe/comando-pendente.ts';
import * as dinheiro from '../../lib/equipe/dinheiro.ts';
import * as dominio from '../../lib/equipe/domain.ts';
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
    const data = url.endsWith('/equipe') ? eq : url.includes('prestadores') ? { prestadores: [] } : c();
    return { status: 200, json: async () => ({ ok: true, data }) };
  };
  const t = carregarComponente('components/festas/FestaEquipe.tsx', {
    '@/lib/http/admin-fetch': { adminFetch }, '@/lib/festas/ux': ux, '@/lib/equipe/dinheiro': dinheiro, '@/lib/equipe/comando-pendente': comando,
    '@/lib/equipe/domain': dominio, '@/lib/equipe/convites-mensagem': mensagem, './festa.module.css': cssFalso,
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
  const ed = { getBoundingClientRect: () => ({ height: altura }), scrollIntoView: (o: unknown) => { visto.rolou.push(o); },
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
