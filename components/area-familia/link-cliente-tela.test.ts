import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { achar, carregarComponente, cssFalso, elementos, moduloReal, talvez, texto, tique, type Elemento } from '../admin/teste-componente.ts';

/**
 * Link do cliente nas telas da equipe (D-LC-8 e AF-LK-4): o que cada estado oferece, o registro de cada cópia no servidor e o
 * descarte do endereço que já não vale. Tokens sintéticos.
 */
const ORIGEM = 'https://painel.invalid';
Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin: ORIGEM } } });
let copiados: string[] = [];
let recusarCopia = false;
/** Navegador que aceita texto prometido (Safari e Chrome): a cópia começa no clique e termina quando o texto chega. */
let comecouNoClique = 0;
function aceitarTextoPrometido() {
  Object.assign(globalThis, { ClipboardItem: class { dados: Record<string, Promise<Blob>>; constructor(d: Record<string, Promise<Blob>>) { this.dados = d; } } });
  Object.assign(globalThis.navigator.clipboard, { write: async ([item]: Array<{ dados: Record<string, Promise<Blob>> }>) => {
    comecouNoClique++;
    const t = await (await item.dados['text/plain']).text();
    if (recusarCopia) throw new Error('recusado');
    copiados.push(t);
  } });
}
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: {
  writeText: async (t: string) => { if (recusarCopia) throw new Error('recusado'); copiados.push(t); },
} } });
afterEach(() => {
  copiados = []; recusarCopia = false; comecouNoClique = 0;
  delete (globalThis as { ClipboardItem?: unknown }).ClipboardItem;
  delete (globalThis.navigator.clipboard as { write?: unknown }).write;
});

type Resposta = { status?: number; corpo: Record<string, unknown> };
type Pedido = { url: string; corpo: Record<string, unknown> | null; responder: (r: Resposta) => Promise<void>; falhar: () => Promise<void> };

/** Servidor de mentira: cada pedido fica parado até o teste responder, na ordem que ele quiser. */
function servidor() {
  const pedidos: Pedido[] = [];
  const adminFetch = (url: string, init?: { body?: string }) => new Promise((resolve, reject) => {
    pedidos.push({ url, corpo: init?.body ? JSON.parse(init.body) as Record<string, unknown> : null,
      responder: async (r) => { resolve({ status: r.status ?? 200, json: async () => r.corpo }); await tique(); await tique(); },
      falhar: async () => { reject(new Error('rede')); await tique(); await tique(); } });
  });
  return { pedidos, adminFetch };
}
const ok = (data: unknown): Resposta => ({ corpo: { ok: true, data } });
const recusa = (status: number, codigo: string, erro: string): Resposta => ({ status, corpo: { ok: false, codigo, erro } });

const FESTA = { id: 'f1', data: '2027-03-20', aniversariante: 'Nina', fechaEm: '2027-04-20T02:59:59.000Z' };
const estado = (extra: Record<string, unknown> = {}) => ({
  clienteId: 'c1', recuperacao: 'DISPONIVEL', link: { id: 'l1', geradoEm: '2026-12-10T15:00:00.000Z', geradoPor: 'Ana' },
  funcionaAgora: true, festasAbertas: [FESTA], semArea: null, areaEncerradaEm: null, linksDeFestaAtivos: 0, ...extra,
});

const CARTAO = 'components/area-familia/LinkClienteCartao.tsx';
const ENTREGUE = 'components/area-familia/link-entregue.tsx';
const css = { './LinkClienteCartao.module.css': cssFalso };

function montarCartao(inicial: Record<string, unknown> | null, confirma = true) {
  const s = servidor();
  let recargas = 0;
  const perguntas: string[][] = [];
  const vinculo: Record<string, unknown> = { clienteId: 'c1', carregando: false, estado: inicial, erro: '', recarregar: () => { recargas++; } };
  const t = carregarComponente(CARTAO, {
    ...css, './link-entregue': moduloReal(ENTREGUE, css), '@/lib/http/admin-fetch': { adminFetch: s.adminFetch },
    '@/components/JanelaConfirmacao': { dialogo: { confirmar: async (titulo: string, mensagem: string) => { perguntas.push([titulo, mensagem]); return confirma; } } },
  });
  const render = () => { const a = t.render('Cartao', { vinculo }); t.efeitos(); return a; };
  return { ...s, t, vinculo, render, perguntas, recargas: () => recargas };
}
const botoes = (a: unknown) => elementos(a).filter((e) => e.type === 'button').map(texto);
const clicar = async (a: unknown, rotulo: string) => {
  (achar(a, 'button', rotulo).props.onClick as (e: unknown) => void)({ currentTarget: {} }); await tique();
};
/** O que o bloco do endereço mostra (filho não expandido pelo harness). */
function naTela(a: unknown) {
  const e = elementos(a).find((x) => typeof x.type === 'function' && 'entrega' in x.props) as Elemento;
  const bloco = (e.type as (p: unknown) => unknown)(e.props);
  const campo = elementos(bloco).find((x) => x.type === 'input' || x.type === 'textarea');
  return { texto: texto(bloco), valor: (campo?.props.value as string | undefined) ?? null };
}

const GERAR = 'Gerar o link do cliente', NOVO = 'Gerar link novo';
const TRES = ['Copiar mensagem pronta', 'Copiar link', 'Mostrar link'];

test('cada estado oferece só o que funciona nele', () => {
  const casos: Array<[string, Record<string, unknown>, string[], RegExp]> = [
    ['disponível', {}, [...TRES, NOVO], /gerado em 10\/12\/2026 por Ana.*Funciona agora: festa de 20\/03 aberta até 19\/04\..*Ver ou copiar fica registrado/],
    ['sem festa aberta', { funcionaAgora: false, festasAbertas: [] }, [NOVO], /volta a funcionar quando houver uma nova festa/],
    ['sem link', { recuperacao: 'SEM_LINK', link: null, funcionaAgora: false, linksDeFestaAtivos: 1 }, [GERAR], /ainda não gerado.*link de festa já enviado continua/],
    ['sem link e sem festa', { recuperacao: 'SEM_LINK', link: null, funcionaAgora: false, festasAbertas: [] }, [], /poderá ser gerado quando houver/],
    ['link antigo', { recuperacao: 'LINK_ANTIGO' }, [NOVO], /não pode mais ser mostrado/],
  ];
  for (const [nome, extra, esperados, frase] of casos) {
    const a = montarCartao(estado(extra)).render();
    assert.deepEqual(botoes(a), esperados, nome);
    assert.match(texto(a), frase, nome);
  }
  for (const recuperacao of ['INDISPONIVEL', 'SEM_SEGREDO', 'CADASTRO_MESCLADO']) assert.equal(montarCartao(estado({ recuperacao })).render(), null, recuperacao);
  assert.equal(montarCartao(null).render(), null);
});

test('mostrar e copiar passam pelo servidor com o motivo certo; copiado não fica na tela', async () => {
  const m = montarCartao(estado());
  await clicar(m.render(), 'Copiar link');
  assert.equal(m.pedidos[0].url, '/api/admin/clientes/c1/area-familia');
  assert.deepEqual(m.pedidos[0].corpo, { acao: 'COPIAR_LINK' });
  assert.equal(achar(m.render(), 'button', 'Mostrar link').props.disabled, true, 'ocupado enquanto espera');
  await m.pedidos[0].responder(ok({ linkId: 'l1', caminho: '/b/minha-festa#t1', geradoAgora: false }));
  assert.deepEqual(copiados, [`${ORIGEM}/b/minha-festa#t1`]);
  assert.deepEqual(naTela(m.render()), { texto: 'Link copiado.', valor: null });
  assert.doesNotMatch(JSON.stringify(m.t.estado()), /#t1/, 'o endereço copiado não fica guardado');

  await clicar(m.render(), 'Copiar mensagem pronta');
  assert.deepEqual(m.pedidos[1].corpo, { acao: 'COPIAR_MENSAGEM' });
  await m.pedidos[1].responder(ok({ linkId: 'l1', caminho: '/b/minha-festa#t1', geradoAgora: false }));
  assert.equal(copiados[1], `Olá! Este é o link da área da sua festa: ${ORIGEM}/b/minha-festa#t1\nAo abrir, confirme seus dados e digite o código que chegará no seu WhatsApp. Não compartilhe este link.`);

  await clicar(m.render(), 'Mostrar link');
  assert.deepEqual(m.pedidos[2].corpo, { acao: 'MOSTRAR' });
  await m.pedidos[2].responder(ok({ linkId: 'l1', caminho: '/b/minha-festa#t1', geradoAgora: false }));
  assert.equal(naTela(m.render()).valor, `${ORIGEM}/b/minha-festa#t1`);
  assert.equal(m.recargas(), 0);
});

test('navegador recusa a cópia: o texto aparece para copiar à mão', async () => {
  recusarCopia = true;
  const m = montarCartao(estado());
  await clicar(m.render(), 'Copiar link');
  await m.pedidos[0].responder(ok({ linkId: 'l1', caminho: '/b/minha-festa#t1', geradoAgora: false }));
  const visto = naTela(m.render());
  assert.match(visto.texto, /Não foi possível copiar automaticamente/);
  assert.equal(visto.valor, `${ORIGEM}/b/minha-festa#t1`);
});

test('a cópia começa no clique, antes da resposta do servidor (regra do Safari)', async () => {
  aceitarTextoPrometido();
  const m = montarCartao(estado());
  await clicar(m.render(), 'Copiar link');
  assert.equal(comecouNoClique, 1, 'começou antes da resposta');
  assert.deepEqual(copiados, []);
  await m.pedidos[0].responder(ok({ linkId: 'l1', caminho: '/b/minha-festa#t1', geradoAgora: false }));
  await tique();
  assert.deepEqual(copiados, [`${ORIGEM}/b/minha-festa#t1`]);
  assert.deepEqual(naTela(m.render()), { texto: 'Link copiado.', valor: null });

  // Recusa do servidor e tela fechada: a cópia começada termina sem copiar nada.
  await clicar(m.render(), 'Copiar link');
  await m.pedidos[1].responder(recusa(409, 'LINK_NAO_RECUPERAVEL', 'Este link não pode ser mostrado.'));
  await clicar(m.render(), 'Copiar mensagem pronta');
  m.t.desmontar();
  await m.pedidos[2].responder(ok({ linkId: 'l1', caminho: '/b/minha-festa#t1', geradoAgora: false }));
  await tique();
  assert.equal(comecouNoClique, 3);
  assert.equal(copiados.length, 1);
});

test('mostrar não mexe na área de transferência; esconder leva o foco ao bloco', async () => {
  aceitarTextoPrometido();
  const m = montarCartao(estado());
  await clicar(m.render(), 'Mostrar link');
  await m.pedidos[0].responder(ok({ linkId: 'l1', caminho: '/b/minha-festa#t1', geradoAgora: false }));
  assert.equal(comecouNoClique, 0);
  const e = elementos(m.render()).find((x) => typeof x.type === 'function' && 'entrega' in x.props) as Elemento;
  const bloco = (e.type as (p: unknown) => Elemento)(e.props);
  assert.equal(bloco.props.tabIndex, -1);
  assert.deepEqual([bloco.props.role, bloco.props['aria-label']], ['group', 'Entrega do link'], 'o bloco que recebe o foco tem nome');
  let focos = 0;
  (achar(bloco, 'button', 'Esconder').props.onClick as (x: unknown) => void)({ currentTarget: { closest: () => ({ focus: () => { focos++; } }) } });
  assert.equal(focos, 1);
  assert.deepEqual(naTela(m.render()), { texto: '', valor: null });
});

test('tentar de novo avisa que está carregando e não repete o pedido', () => {
  const m = montarCartao(null);
  Object.assign(m.vinculo, { erro: 'Falhou.', relendo: false });
  (achar(m.render(), 'button', 'Tentar de novo').props.onClick as () => void)();
  assert.equal(m.recargas(), 1);
  m.vinculo.relendo = true;
  const a = m.render();
  assert.match(texto(a), /Carregando o link…/);
  assert.doesNotMatch(texto(a), /Falhou/);
  (achar(a, 'button', 'Tentar de novo').props.onClick as () => void)();
  assert.equal(m.recargas(), 1);
});

test('AF-LK-4: o endereço some quando o link em vigor passa a ser outro', async () => {
  const m = montarCartao(estado());
  await clicar(m.render(), 'Mostrar link');
  await m.pedidos[0].responder(ok({ linkId: 'l1', caminho: '/b/minha-festa#t1', geradoAgora: false }));
  assert.ok(naTela(m.render()).valor);
  m.vinculo.estado = estado({ link: { id: 'l2', geradoEm: '2026-12-11T15:00:00.000Z', geradoPor: null } });
  assert.equal(naTela(m.render()).valor, null);
});

test('AF-LK-4: resposta que chega com a tela fechada não copia nem guarda nada', async () => {
  const m = montarCartao(estado());
  await clicar(m.render(), 'Copiar link');
  m.t.desmontar();
  await m.pedidos[0].responder(ok({ linkId: 'l1', caminho: '/b/minha-festa#t1', geradoAgora: false }));
  assert.deepEqual(copiados, []);
  assert.doesNotMatch(JSON.stringify(m.t.estado()), /#t1/);
});

test('AF-LK-4: trocar de cliente monta um cartão novo', () => {
  const t = carregarComponente(CARTAO, { ...css, './link-entregue': moduloReal(ENTREGUE, css), '@/lib/http/admin-fetch': { adminFetch: () => undefined } });
  const chave = (clienteId: string) => (t.render('default', { vinculo: { clienteId } }) as { key: string }).key;
  assert.notEqual(chave('c1'), chave('c2'));
});

test('gerar novo: pergunta antes, avisa do que para de funcionar e mostra o link novo só depois da releitura', async () => {
  const recusado = montarCartao(estado(), false);
  await clicar(recusado.render(), NOVO);
  assert.equal(recusado.pedidos.length, 0, 'voltar não gera');
  assert.doesNotMatch(recusado.perguntas[0][1], /por festa/);

  const m = montarCartao(estado({ linksDeFestaAtivos: 2 }));
  await clicar(m.render(), NOVO);
  assert.equal(m.perguntas[0][0], NOVO);
  assert.match(m.perguntas[0][1], /O link atual deixa de funcionar\. Os links antigos enviados por festa também\. Os aparelhos já conectados continuam/);
  assert.deepEqual(m.pedidos[0].corpo, { acao: 'GERAR_NOVO' });
  await m.pedidos[0].responder(ok({ linkId: 'l2', caminho: '/b/minha-festa#t2', geradoAgora: true }));
  assert.equal(m.recargas(), 1);
  assert.equal(naTela(m.render()).valor, null);
  m.vinculo.estado = estado({ link: { id: 'l2', geradoEm: '2026-12-11T15:00:00.000Z', geradoPor: 'Ana' } });
  assert.equal(naTela(m.render()).valor, `${ORIGEM}/b/minha-festa#t2`);
});

test('gerar novo sem festa aberta não tem endereço e diz quando poderá copiar; recusa mostra a frase do servidor e relê', async () => {
  const m = montarCartao(estado({ funcionaAgora: false, festasAbertas: [] }));
  await clicar(m.render(), NOVO);
  await m.pedidos[0].responder(ok({ linkId: 'l2', caminho: null, geradoAgora: true }));
  assert.match(naTela(m.render()).texto, /poderá ser copiado quando houver uma festa com a área aberta/);

  const r = montarCartao(estado());
  await clicar(r.render(), 'Mostrar link');
  await r.pedidos[0].responder(recusa(409, 'LINK_NAO_RECUPERAVEL', 'Este link não pode ser mostrado.'));
  assert.equal(texto(achar(r.render(), 'p', /não pode ser mostrado/)), 'Este link não pode ser mostrado.');
  assert.equal(r.recargas(), 1);
  await clicar(r.render(), 'Mostrar link');
  await r.pedidos[1].falhar();
  assert.match(texto(r.render()), /Confira o link antes de repetir/);
});

test('leitura do link: operador e área desligada ficam sem cartão e sem erro; resposta de outro cliente é descartada', async () => {
  const s = servidor();
  const t = carregarComponente(CARTAO, { ...css, './link-entregue': moduloReal(ENTREGUE, css), '@/lib/http/admin-fetch': { adminFetch: s.adminFetch } });
  const ler = (id: string) => { const v = t.render('useLinkCliente', id as unknown as object) as { carregando: boolean; relendo: boolean; estado: { clienteId: string } | null; erro: string; recarregar: () => void }; t.efeitos(); return v; };
  assert.equal(ler('c1').carregando, true);
  ler('c2');
  await s.pedidos[1].responder(ok(estado({ clienteId: 'c2' })));
  await s.pedidos[0].responder(ok(estado()));
  assert.equal(ler('c2').estado?.clienteId, 'c2');
  assert.equal(ler('c3').estado, null, 'nada do cliente anterior');
  await s.pedidos[2].responder(recusa(403, 'SEM_PERMISSAO', 'Sem permissão.'));
  assert.deepEqual([ler('c3').estado, ler('c3').erro, ler('c3').carregando], [null, '', false]);
  ler('c4'); await s.pedidos[3].responder(recusa(404, 'AREA_FAMILIA_DESLIGADA', 'Não encontrado.'));
  assert.equal(ler('c4').erro, '');
  ler('c5'); await s.pedidos[4].falhar();
  assert.match(ler('c5').erro, /Não foi possível/);
  ler('c5').recarregar();
  assert.equal(ler('c5').relendo, true);
  await s.pedidos[5].falhar();
  assert.equal(ler('c5').relendo, false);
});

// ---- Painel da festa

const SEGUNDO = { id: 'p2', papel: 'SEGUNDO_RESPONSAVEL', nome: 'Bia', whatsappMascarado: '(**) *****-0002', linkAtivoAte: '2027-04-20T02:59:59.000Z', linkAtivoId: 's1' };
const resumo = (segundo: Record<string, unknown> | null = SEGUNDO, contratante: Record<string, unknown> = {}) => ({
  clienteId: 'c1', aberta: true, fechaEm: FESTA.fechaEm, aparelhos: [],
  pessoas: [{ id: 'p1', papel: 'CONTRATANTE', nome: 'Ana', whatsappMascarado: null, linkAtivoAte: null, linkAtivoId: null, ...contratante }, ...(segundo ? [segundo] : [])],
});

async function montarPainel(link: Resposta, dados: unknown = resumo(), gestao = true) {
  const s = servidor();
  const http = { '@/lib/http/admin-fetch': { adminFetch: s.adminFetch } };
  const perguntas: string[] = [];
  const confirmacao = { '@/components/JanelaConfirmacao': { dialogo: { confirmar: async (titulo: string) => { perguntas.push(titulo); return true; } } } };
  const t = carregarComponente('components/festas/AreaFamiliaPainel.tsx', {
    ...http, ...confirmacao, './festa.module.css': cssFalso,
    '@/components/area-familia/link-entregue': moduloReal(ENTREGUE, css),
    '@/components/area-familia/LinkClienteCartao': moduloReal(CARTAO, { ...css, ...http, ...confirmacao, './link-entregue': {} }),
  });
  const render = () => { const a = t.render('default', { festaId: 'f1', gestao }); t.efeitos(); return a; };
  render(); await s.pedidos[0].responder(ok(dados));
  render(); // agora com o cliente: lê o link dele
  const antes = render();
  if (gestao) {
    assert.equal(s.pedidos[1].url, '/api/admin/clientes/c1/area-familia');
    await s.pedidos[1].responder(link);
  }
  const artigo = (a: unknown, papel: string) => elementos(a).find((e) => e.type === 'article' && texto(e).startsWith(papel))!;
  return { ...s, t, render, antes, artigo, perguntas };
}

test('festa: com a função ligada o contratante usa o cartão do cliente, e nunca um link de festa no lugar', async () => {
  const m = await montarPainel(ok(estado()));
  assert.deepEqual(botoes(m.artigo(m.antes, 'Contratante')), [], 'nada a gerar antes de saber o estado');
  const c = m.artigo(m.render(), 'Contratante');
  assert.ok(elementos(c).some((e) => typeof e.type === 'function' && 'vinculo' in e.props));
  assert.deepEqual(botoes(c), []);
  const falha = await montarPainel(recusa(500, 'ERRO', 'Falhou.'));
  assert.deepEqual(botoes(falha.artigo(falha.render(), 'Contratante')), [], 'falha de leitura também não abre o link de festa');
});

test('festa: função desligada ou cadastro juntado mantém o link da festa como hoje', async () => {
  for (const recuperacao of ['INDISPONIVEL', 'SEM_SEGREDO', 'CADASTRO_MESCLADO']) {
    const m = await montarPainel(ok(estado({ recuperacao, link: null })));
    const a = m.render();
    assert.deepEqual(botoes(m.artigo(a, 'Contratante')), ['Gerar link'], recuperacao);
    assert.deepEqual(botoes(m.artigo(a, 'Segundo')), recuperacao === 'CADASTRO_MESCLADO' ? [...TRES, NOVO, 'Remover'] : [NOVO, 'Remover'], recuperacao);
  }
});

test('festa: função ligada depois de a página abrir: o pedido antigo traz o link do cliente, e o cartão assume', async () => {
  const m = await montarPainel(ok(estado({ recuperacao: 'INDISPONIVEL', link: null })));
  await clicar(m.artigo(m.render(), 'Contratante'), 'Gerar link');
  await m.pedidos[2].responder(ok({ caminho: '/b/minha-festa#tc', expiraEm: FESTA.fechaEm }));
  await m.pedidos[3].responder(ok(resumo()));
  const relendo = m.render();
  assert.equal(achar(m.artigo(relendo, 'Contratante'), 'button', 'Gerar link').props.disabled, true, 'não gera de novo enquanto confere o link do cliente');
  assert.equal(achar(m.artigo(relendo, 'Segundo'), 'button', 'Remover').props.disabled, false, 'o resto do painel segue');
  await m.pedidos[4].responder(ok(estado()));
  const c = m.artigo(m.render(), 'Contratante');
  assert.match(texto(c), /um link só para todas as festas/);
  assert.ok(elementos(c).some((e) => typeof e.type === 'function' && 'vinculo' in e.props));
  assert.equal(talvez(m.render(), 'button', 'Fechar'), undefined);

  // O aviso vale até a próxima ação: no cartão do cliente ou no resto do painel.
  const cartao = elementos(c).find((e) => typeof e.type === 'function' && 'vinculo' in e.props)!;
  (cartao.props.aoAgir as () => void)();
  assert.doesNotMatch(texto(m.artigo(m.render(), 'Contratante')), /um link só para todas as festas/);
});

test('cartão: avisa a tela em volta a cada pedido', async () => {
  let avisos = 0;
  const m = montarCartao(estado());
  await clicar(m.t.render('Cartao', { vinculo: m.vinculo, aoAgir: () => { avisos++; } }), 'Copiar link');
  assert.equal(avisos, 1);
});

test('festa só para consulta: a frase de nenhum link vale com a função ligada ou desligada', async () => {
  const m = await montarPainel(ok(estado()), resumo(), false);
  assert.match(texto(m.artigo(m.render(), 'Contratante')), /Nenhum link de festa em vigor\./);
  assert.equal(m.pedidos.length, 1, 'sem gestão, o link do cliente não é lido');
});

test('festa: link de festa gerado some quando deixa de ser o link ativo', async () => {
  const m = await montarPainel(ok(estado({ recuperacao: 'INDISPONIVEL', link: null })));
  await clicar(m.artigo(m.render(), 'Contratante'), 'Gerar link');
  await m.pedidos[2].responder(ok({ linkId: 'x1', caminho: '/b/minha-festa#tx', expiraEm: FESTA.fechaEm }));
  await m.pedidos[3].responder(ok(resumo(SEGUNDO, { id: 'p1', linkAtivoAte: FESTA.fechaEm, linkAtivoId: 'x1' })));
  assert.ok(talvez(m.render(), 'button', 'Fechar'), 'link gerado na tela');
  await clicar(m.artigo(m.render(), 'Segundo'), 'Remover');
  await m.pedidos.at(-1)!.responder(ok({}));
  await m.pedidos.at(-1)!.responder(ok(resumo(null, { id: 'p1', linkAtivoAte: FESTA.fechaEm, linkAtivoId: 'x2' })));
  assert.equal(talvez(m.render(), 'button', 'Fechar'), undefined, 'outro link em vigor: o endereço velho some');
});

test('festa: segundo responsável mostra e copia o link em vigor; gerado de novo, o anterior some', async () => {
  const m = await montarPainel(ok(estado()));
  const segundo = () => m.artigo(m.render(), 'Segundo');
  await clicar(segundo(), 'Copiar link');
  assert.equal(m.pedidos[2].url, '/api/admin/festas/f1/area-familia');
  assert.deepEqual(m.pedidos[2].corpo, { acao: 'MOSTRAR_LINK_SEGUNDO', motivo: 'COPIAR_LINK' });
  await m.pedidos[2].responder(ok({ linkId: 's1', caminho: '/b/minha-festa#ts', expiraEm: FESTA.fechaEm }));
  await m.pedidos[3].responder(ok(resumo()));
  assert.deepEqual(copiados, [`${ORIGEM}/b/minha-festa#ts`]);

  await clicar(segundo(), 'Mostrar link');
  assert.deepEqual(m.pedidos[4].corpo, { acao: 'MOSTRAR_LINK_SEGUNDO', motivo: 'MOSTRAR' });
  await m.pedidos[4].responder(ok({ linkId: 's1', caminho: '/b/minha-festa#ts', expiraEm: FESTA.fechaEm }));
  await m.pedidos[5].responder(ok(resumo()));
  assert.equal(naTela(segundo()).valor, `${ORIGEM}/b/minha-festa#ts`);

  await clicar(segundo(), NOVO);
  assert.deepEqual(m.perguntas, [NOVO]);
  assert.equal(naTela(segundo()).valor, null, 'o anterior some já no pedido');
  await m.pedidos[6].responder(ok({ linkId: 's2', caminho: '/b/minha-festa#ts2', expiraEm: FESTA.fechaEm }));
  await m.pedidos[7].responder(ok(resumo({ ...SEGUNDO, linkAtivoId: 's2' })));
  assert.equal(naTela(segundo()).valor, `${ORIGEM}/b/minha-festa#ts2`);
});

/** Ficha com o cartão e a leitura reais; devolve a tela depois da resposta do servidor. */
async function ficha(resposta: Resposta | null) {
  const s = servidor();
  const t = carregarComponente('components/clientes/AreaFamiliaDoCliente.tsx', {
    'next/link': { default: 'a' }, './Clientes.module.css': cssFalso, './AreaFamiliaDoCliente.module.css': cssFalso,
    '@/components/area-familia/LinkClienteCartao': moduloReal(CARTAO, {
      ...css, './link-entregue': {}, '@/lib/http/admin-fetch': { adminFetch: s.adminFetch }, '@/components/JanelaConfirmacao': { dialogo: {} },
    }),
  });
  assert.equal(t.render('default', { clienteId: 'c1' }), null, 'nada enquanto carrega');
  t.efeitos();
  if (resposta) await s.pedidos[0].responder(resposta); else await s.pedidos[0].falhar();
  return t.render('default', { clienteId: 'c1' });
}
const comCartao = (a: unknown) => elementos(a).some((e) => typeof e.type === 'function' && 'vinculo' in e.props);
const semFesta = (semArea: string, extra: Record<string, unknown> = {}) =>
  ok(estado({ funcionaAgora: false, festasAbertas: [], semArea, ...extra }));
const SEM_LINK = { recuperacao: 'SEM_LINK', link: null };

test('ficha, área ativa: selo, cada festa com o prazo e o botão, e o cartão do link', async () => {
  const outra = { id: 'f2', data: '2027-05-02', aniversariante: '', fechaEm: '2027-06-02T03:00:00.000Z' };
  const a = await ficha(ok(estado({ festasAbertas: [FESTA, outra] })));
  achar(a, 'span', 'Área da família ativa');
  assert.match(texto(a), /20\/03\/2027 · Ninaaberta até 19\/04/);
  assert.match(texto(a), /02\/05\/2027aberta até 02\/06/);
  const links = elementos(a).filter((e) => e.type === 'a');
  assert.deepEqual(links.map((l) => [texto(l), l.props.href, l.props['aria-label']]), [
    ['Abrir a área nesta festa', '/admin/festas/f1', 'Abrir a área nesta festa: 20/03/2027 · Nina'],
    ['Abrir a área nesta festa', '/admin/festas/f2', 'Abrir a área nesta festa: 02/05/2027'],
  ]);
  assert.equal(comCartao(a), true);
  assert.doesNotMatch(texto(a), /ainda não|encerrada|juntado|indisponível/);
});

test('ficha, sem área ativa: o motivo exato; o cartão do link só com link já gerado', async () => {
  const casos: Array<[string, Record<string, unknown>, string]> = [
    ['SEM_CONTRATO', {}, 'Este cliente ainda não tem contrato. A área da família fica disponível depois que o contrato for assinado.'],
    ['CONTRATO_CANCELADO', {}, 'O contrato deste cliente foi cancelado. A área da família fica disponível quando houver um novo contrato assinado.'],
    ['CONTRATO_NAO_ASSINADO', {}, 'Há um contrato deste cliente ainda sem assinatura. A área da família abre depois da assinatura.'],
    ['AREA_ENCERRADA', { areaEncerradaEm: '2026-11-05T03:00:00.000Z' }, 'A área da família deste cliente foi encerrada depois da última festa, em 05/11/2026. Ela volta a abrir quando houver uma nova festa contratada.'],
    ['AREA_ENCERRADA', {}, 'A área da família deste cliente foi encerrada depois da última festa. Ela volta a abrir quando houver uma nova festa contratada.'],
    ['SEM_FESTA_VALIDA', {}, 'O contrato deste cliente está assinado, mas não há uma festa ativa ligada a ele. A área da família abre quando houver uma festa ativa.'],
    ['PRAZO_ENCERRADO', {}, 'O prazo da área da família terminou para o contrato deste cliente. Ela fica disponível quando houver uma nova festa com contrato assinado.'],
  ];
  for (const [motivo, extra, frase] of casos) {
    const a = await ficha(semFesta(motivo, { ...SEM_LINK, ...extra }));
    achar(a, 'span', 'Sem área da família ativa');
    achar(a, 'p', frase);
    assert.equal(talvez(a, 'a', 'Abrir a área nesta festa'), undefined, motivo);
    assert.equal(comCartao(a), false, motivo);
    assert.equal(comCartao(await ficha(semFesta(motivo, extra))), true, `${motivo} com link gerado`);
  }
});

test('ficha, link indisponível ou cadastro juntado: a situação da área continua à vista, sem cartão de link', async () => {
  for (const [recuperacao, frase] of [
    ['INDISPONIVEL', 'O link único do cliente não está disponível neste ambiente: o link é gerado no painel de cada festa.'],
    ['SEM_SEGREDO', 'O link único do cliente não está disponível neste ambiente: o link é gerado no painel de cada festa.'],
    ['CADASTRO_MESCLADO', 'Este cadastro foi juntado a outro: o link da família é gerado no painel de cada festa.'],
  ]) {
    const ativa = await ficha(ok(estado({ recuperacao, funcionaAgora: false })));
    achar(ativa, 'span', 'Área da família ativa');
    achar(ativa, 'a', 'Abrir a área nesta festa');
    achar(ativa, 'p', frase);
    assert.equal(comCartao(ativa), false, recuperacao);
    const sem = await ficha(semFesta('CONTRATO_NAO_ASSINADO', { recuperacao }));
    achar(sem, 'span', 'Sem área da família ativa');
    achar(sem, 'p', /ainda sem assinatura/);
    achar(sem, 'p', frase);
    assert.equal(comCartao(sem), false, recuperacao);
  }
});

test('ficha: quem não é da gestão e a área desligada não veem nada; falha aparece para tentar de novo', async () => {
  assert.equal(await ficha(recusa(403, 'ACESSO_NEGADO', 'Só a gestão.')), null);
  assert.equal(await ficha(recusa(404, 'AREA_FAMILIA_DESLIGADA', 'Recurso indisponível.')), null);
  for (const r of [recusa(500, 'ERRO', 'Falhou.'), null]) {
    const a = await ficha(r);
    assert.equal(comCartao(a), true);
    assert.doesNotMatch(texto(a), /ativa/, 'sem estado, nada é afirmado sobre a área');
  }
});
