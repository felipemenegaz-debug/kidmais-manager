import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { carregarModulo } from '../acessos/teste-carregador.ts';
import { cssFalso } from '../../components/admin/teste-componente.ts';
import { conteudoVazio } from './site/conteudo.ts';

/**
 * Fase 1 da atribuição de anúncios: os IDs de clique do Google e da Meta atravessam os redirecionamentos do site
 * (link de campanha, apelido → host principal e botão do WhatsApp), por lista fechada e sem tocar a campanha.
 */
const IDS = {
  gclid: 'Cj0KCQjw_A-b1', gbraid: '0AAAAAo_x-1', wbraid: 'CkgKCAj_w-9', gad_source: '1', gad_campaignid: '21987654321', fbclid: 'IwAR0_Abc-XYZ',
};
const CAMPANHA = { id: '33333333-3333-4333-8333-333333333333', codigo: 'nov-centro', utmSource: 'google', utmMedium: 'cpc', origemCodigo: 'GOOGLE' };
const EMPRESA = '22222222-2222-4222-8222-222222222222';
type Resposta = { status: number; headers: Headers };

function rotas(opcoes: { campanha?: typeof CAMPANHA | null } = {}) {
  const cliques: unknown[][] = [];
  const conteudo = { ...conteudoVazio('Buffet Alegria'), contato: { ...conteudoVazio('x').contato, whatsapp: '5561999990000', botaoWhatsapp: true } };
  const site = { empresaId: EMPRESA, estabelecimentoId: null, siteId: 's1', slug: 'alegria', dominioPrincipal: null, conteudo };
  const modulo = carregarModulo('lib/marketing/site/rotas-publicas.ts', {
    'db/postgres': { db: () => ({ query: async () => ({ rows: [], rowCount: 0 }) }) },
    'http/limite-publico': { limitarPublico: async () => false, protocoloPermitido: () => true },
    'marketing/campanhas': { campanhaPorCodigo: async (_tx: unknown, empresa: string, codigo: string) =>
      (empresa === EMPRESA && opcoes.campanha !== null && codigo === CAMPANHA.codigo ? CAMPANHA : null) },
    'site/publico': { sitePublicoPorSlug: async () => site, registrarClique: async (...a: unknown[]) => { cliques.push(a.slice(2)); } },
  }) as { respostaCliqueCampanha(v: unknown, c: string, r: unknown): Promise<Resposta>; respostaWhatsapp(v: unknown, r: unknown): Promise<Resposta> };
  const pedido = (caminho: string, busca: Record<string, string> | string) => ({ headers: new Headers(), nextUrl: new URL(`https://iafest.test${caminho}?${new URLSearchParams(busca)}`) });
  const via = { tipo: 'PLATAFORMA', slug: 'alegria' };
  return {
    cliques,
    clique: async (codigo: string, busca: Record<string, string> | string) => {
      const r = await modulo.respostaCliqueCampanha(via, codigo, pedido(`/s/alegria/c/${codigo}`, busca));
      assert.equal(r.status, 302);
      return new URL(r.headers.get('location')!, 'https://iafest.test');
    },
    whatsapp: async (busca: Record<string, string> | string) => {
      const r = await modulo.respostaWhatsapp(via, pedido('/s/alegria/whatsapp', busca));
      assert.equal(r.status, 302);
      return new URL(r.headers.get('location')!);
    },
  };
}

test('link de campanha: todos os IDs válidos chegam à página, com a UTM e o kc da campanha', async () => {
  const r = rotas();
  const destino = await r.clique('nov-centro', IDS);
  assert.deepEqual(Object.fromEntries(destino.searchParams), { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'nov-centro', kc: 'nov-centro', ...IDS });
  assert.deepEqual(r.cliques, [['CLIQUE_LINK_CAMPANHA', CAMPANHA.id]], 'um clique, da campanha');
});

test('link de campanha: lixo, formato inválido e repetição ambígua não passam; a busca nunca troca a campanha', async () => {
  const r = rotas();
  const destino = await r.clique('nov-centro', 'kc=outra&utm_source=bing&utm_campaign=outra&email=a@b.test&next=https://mal.test'
    + '&gclid=a%20b&gbraid=%3Cscript%3E&wbraid=' + 'x'.repeat(501) + '&gad_source=abc&gad_campaignid=1&gad_campaignid=2&fbclid=a.b');
  assert.deepEqual(Object.fromEntries(destino.searchParams), { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'nov-centro', kc: 'nov-centro' });
  assert.equal(destino.host, 'iafest.test');
});

test('link de campanha arquivada ou desconhecida: página sem campanha, mas com os IDs de clique', async () => {
  const r = rotas();
  for (const codigo of ['nao-existe', 'X!']) {
    const destino = await r.clique(encodeURIComponent(codigo), { ...IDS, kc: 'nov-centro', email: 'a@b.test' });
    assert.equal(destino.pathname, '/s/alegria/');
    assert.deepEqual(Object.fromEntries(destino.searchParams), IDS);
  }
  assert.equal((await r.clique('nao-existe', '')).search, '', 'sem ID, o endereço continua limpo');
  assert.equal(r.cliques.length, 0);
});

test('botão do WhatsApp da página leva kc e IDs à rota própria; sem IDs o link não muda', () => {
  const mod = carregarModulo('components/marketing/site/SitePublicoPagina.tsx', {
    'site-publico.module.css': cssFalso, 'site/FormularioOrcamento': { __esModule: true, default: (p: { captura: object }) => createElement('form', { 'data-captura': JSON.stringify(p.captura) }) },
  }) as { default: (p: unknown) => unknown };
  const conteudo = { ...conteudoVazio('Buffet Alegria'), contato: { ...conteudoVazio('x').contato, whatsapp: '5561999990000', botaoWhatsapp: true }, pacotes: [], versao: 1, publicadoEm: null };
  const render = (extra: object) => renderToStaticMarkup(createElement(mod.default as never, { conteudo, urlImagem: (id: string) => id, base: '/s/alegria', acaoFormulario: '/x', datasLivres: null, captura: { kc: 'nov-centro' }, ...extra }));
  const link = (html: string) => new URL(/href="([^"]*\/whatsapp[^"]*)"/.exec(html)![1].replace(/&amp;/g, '&'), 'https://iafest.test');
  assert.equal(link(render({})).href, 'https://iafest.test/s/alegria/whatsapp?kc=nov-centro');
  const html = render({ identificadores: IDS });
  assert.deepEqual(Object.fromEntries(link(html).searchParams), { kc: 'nov-centro', ...IDS });
  assert.match(html, /data-captura="\{&quot;kc&quot;:&quot;nov-centro&quot;\}"/, 'o corpo do formulário não ganha campos (esquema estrito)');
});

test('apelido → host principal: preserva IDs, UTM e kc válidos; descarta o resto', async () => {
  const canonica = 'https://buffet.test/';
  const pagina = carregarModulo('components/marketing/site/PaginaPublica.tsx', {
    'next/navigation': { permanentRedirect: (destino: string) => { throw new Error(destino); } },
    'lib/db/postgres': { db: () => assert.fail('não consulta banco') },
    'lib/marketing/site/rotas-publicas': { resolverPagina: async () => ({ site: {}, redirecionarPara: canonica }) },
    'lib/marketing/site/seo': {}, 'lib/marketing/sugestoes': {},
    'components/marketing/site/SitePublicoPagina': 'Site', 'components/marketing/meta/CapturarCliqueMeta': 'Captura',
  }).default as (p: unknown) => Promise<unknown>;
  const ir = async (parametros: Record<string, string | string[]>) => {
    try { await pagina({ via: { tipo: 'DOMINIO', host: 'www.buffet.test' }, parametros }); } catch (e) { return new URL((e as Error).message); }
    return assert.fail('deveria redirecionar');
  };
  const campanha = { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'nov-centro', kc: 'nov-centro' };
  const destino = await ir({ ...campanha, ...IDS, email: 'a@b.test', next: 'https://mal.test' });
  assert.equal(destino.origin, 'https://buffet.test');
  assert.deepEqual(Object.fromEntries(destino.searchParams), { ...campanha, ...IDS });
  assert.equal((await ir({ kc: ['a-um', 'a-dois'], gclid: ['x', 'y'], utm_source: '<b>' })).href, canonica, 'ambíguo e inválido não passam');
});
