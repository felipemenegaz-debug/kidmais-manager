import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { carregarComponente, cssFalso, elementos, texto, tique } from '../admin/teste-componente.ts';
import { carregarModulo } from '../../lib/acessos/teste-carregador.ts';
import * as dinheiro from '../../lib/equipe/dinheiro.ts';

// Textos sem o aplicativo quando a chave dele está desligada e atalho da lista da festa para a ficha da pessoa.

const ANA = '11111111-1111-4111-8111-111111111111', BIA = '22222222-2222-4222-8222-222222222222';
const pessoa = (id: string, nome: string, ativo = true) => ({ id, tipo: 'PESSOA', nome, telefone: null, funcoes: ['Garçom'], ativo, revisao: 1, valorPadraoCentavos: null });

function montar(props: Record<string, unknown>, prestadores = [pessoa(ANA, 'Ana'), pessoa(BIA, 'Bia')]) {
  const pedidos: string[] = [], levou: string[] = [], nada = { __esModule: true, default: () => null };
  const t = carregarComponente('components/equipes/Profissionais.tsx', {
    'next/link': nada, '@/components/equipe-app/AcessoAplicativo': nada, './HistoricoProfissional': nada, './PedidosDeCadastro': nada, './RemoverDados': nada,
    '@/lib/http/admin-fetch': { adminFetch: async (url: string) => { pedidos.push(url); return url.includes('/notas') ? Response.json({}, { status: 404 }) : Response.json({ ok: true, data: { podeOperar: true, veValores: true, prestadores } }); } },
    '@/lib/equipe/dinheiro': dinheiro, '@/lib/equipe-app/codigo': { telefoneBr: (x: unknown) => x }, '@/lib/festas/ux': { erroHumano: (x: string) => x }, '@/lib/equipe-app/historico-texto': { notaEscrita: String },
    '@/components/equipe-app/ItemHistorico': { Placar: () => null }, '@/components/festas/festa.module.css': cssFalso, './profissionais.module.css': cssFalso,
  });
  const carregar = async () => {
    const antes = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { getElementById: (id: string) => prestadores.some(p => id === 'profissional-' + p.id) ? { scrollIntoView: () => levou.push(id), focus: () => levou.push('foco') } : null } });
    try { for (let k = 0; k < 3; k++) { t.render('default', props); t.efeitos(); for (let i = 0; i < 5; i++) await tique(); } return t.render('default', props); }
    finally { if (antes) Object.defineProperty(globalThis, 'document', antes); else delete (globalThis as { document?: unknown }).document; }
  };
  return { t, pedidos, levou, carregar };
}
const abertos = (tela: unknown) => elementos(tela).filter(e => e.type === 'button' && e.props['aria-expanded'] === true).map(e => e.props.id);

test('Profissionais: sem a chave do aplicativo o texto não fala dele; com a chave, segue como antes', async () => {
  const sem = montar({}), com = montar({ comAplicativo: true });
  assert.doesNotMatch(texto(await sem.carregar()), /aplicativo/i);
  assert.match(texto(await com.carregar()), /dar acesso ao aplicativo/);
  sem.t.desmontar(); com.t.desmontar();
});

test('atalho: a ficha pedida já vem aberta e a tela vai até ela uma vez só; sem atalho, nada abre', async () => {
  const m = montar({ pessoaInicial: BIA }), livre = montar({});
  assert.deepEqual(abertos(await m.carregar()), ['profissional-' + BIA]);
  // Relê a lista (marcar inativos): a ficha continua aberta e a tela não volta a pular.
  const marcar = elementos(await m.carregar()).find(e => e.props.type === 'checkbox')!;
  (marcar.props.onChange as (e: object) => void)({ target: { checked: true } });
  assert.deepEqual(abertos(await m.carregar()), ['profissional-' + BIA]);
  assert.ok(m.pedidos.includes('/api/admin/equipe/prestadores?inativos=1'), 'releu mesmo');
  assert.deepEqual(m.levou, ['profissional-' + BIA, 'foco']);
  assert.deepEqual([abertos(await livre.carregar()), livre.levou], [[], []]);
  m.t.desmontar(); livre.t.desmontar();
});

test('atalho de quem está inativo pede a lista com inativos; pessoa fora da lista tem aviso do que fazer', async () => {
  const m = montar({ pessoaInicial: BIA, inativosInicial: true }, [pessoa(BIA, 'Bia', false)]), fora = montar({ pessoaInicial: BIA }, []);
  await m.carregar();
  assert.ok(m.pedidos.includes('/api/admin/equipe/prestadores?inativos=1'));
  const tela = texto(await fora.carregar());
  assert.match(tela, /não está nesta lista/); assert.doesNotMatch(tela, /Nenhum profissional cadastrado/);
  m.t.desmontar(); fora.t.desmontar();
});

test('depois de remover os dados, nenhum clique traz de volta o aviso de pessoa fora da lista', async () => {
  const lista = [pessoa(ANA, 'Ana'), pessoa(BIA, 'Bia')], m = montar({ pessoaInicial: BIA }, lista);
  const remover = elementos(await m.carregar()).find(e => typeof e.props.aoRemover === 'function')!;
  lista.pop();
  (remover.props.aoRemover as (t: string) => void)('Dados removidos.');
  const tela = await m.carregar();
  assert.match(texto(tela), /Dados removidos\./);
  (elementos(tela).find(e => e.type === 'button' && texto(e) === 'Cadastrar profissional')!.props.onClick as () => void)();
  assert.doesNotMatch(texto(await m.carregar()), /não está nesta lista/);
  m.t.desmontar();
});

test('páginas: passam a chave do aplicativo e só aceitam um id válido no atalho', async () => {
  const raiz = process.cwd(), antes = { e: process.env.EQUIPE_ENABLED, a: process.env.EQUIPE_APP_ENABLED };
  type El = { props: Record<string, unknown> };
  const deps = { 'next/server': { connection: async () => undefined }, 'lib/equipe/service': { equipeLigada: () => true },
    'components/equipes/Profissionais': { __esModule: true, default: () => null }, 'components/equipes/ListaEquipes': { __esModule: true, default: () => null } };
  const prof = carregarModulo(resolve(raiz, 'app/admin/equipes/profissionais/page.tsx'), deps) as { default(p: object): Promise<El> };
  const lista = carregarModulo(resolve(raiz, 'app/admin/equipes/page.tsx'), deps) as { default(): Promise<El> };
  const abrir = async (q: object) => (await prof.default({ searchParams: Promise.resolve(q) })).props;
  try {
    process.env.EQUIPE_ENABLED = 'true'; delete process.env.EQUIPE_APP_ENABLED;
    assert.equal((await abrir({ pessoa: 'ABCDEF12-1111-4111-8111-111111111111' })).pessoaInicial, 'abcdef12-1111-4111-8111-111111111111');
    assert.deepEqual(await abrir({ pessoa: ANA, inativos: '1' }), { comAplicativo: false, pessoaInicial: ANA, inativosInicial: true });
    for (const pessoa of ['x', [ANA, BIA], undefined]) assert.equal((await abrir({ pessoa })).pessoaInicial, null);
    assert.equal((await lista.default()).props.comAplicativo, false);
    process.env.EQUIPE_APP_ENABLED = 'true';
    assert.equal((await abrir({})).comAplicativo, true); assert.equal((await lista.default()).props.comAplicativo, true);
  } finally {
    for (const [k, v] of [['EQUIPE_ENABLED', antes.e], ['EQUIPE_APP_ENABLED', antes.a]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
