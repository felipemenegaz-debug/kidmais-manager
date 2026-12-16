import assert from 'node:assert/strict';
import test from 'node:test';
import * as guia from '../../../lib/marketing/canais-guia.ts';
import * as campanhasUi from '../../../lib/marketing/campanhas-ui.ts';
import * as apresentacao from '../../../lib/marketing/apresentacao.ts';
import { carregarComponente, cssFalso, elementos, texto } from '../teste-componente.ts';

const LINK = 'https://iafest.test/s/alegria/c/google-busca';
const campanha = (extra: Record<string, unknown> = {}) => ({ id: 'c1', codigo: 'google-busca', nome: 'Busca Google', canal: 'GOOGLE', status: 'ATIVA', link: LINK, siteId: 's', destinoExterno: false, linkNoAr: true, ultimoClique: null, ...extra });
function tela(mudar: Record<string, unknown> = {}, enviar?: (padrao: unknown) => Promise<unknown>) {
  const enviados: Array<[string, unknown]> = [];
  const dados = { sites: [{ id: 's', slug: 'alegria', unidadeId: null, publicado: true, formulario: true, whatsapp: 'ATENDIDO' }], campanhas: [campanha()], siteExterno: null,
    whatsapp: { conectado: true, recebe: true, rastreio: true }, chegadas: { anuncioMeta: null, site: null }, capacidades: ['MARKETING_VISUALIZAR', 'MARKETING_CAMPANHAS_EDITAR'], ...mudar };
  const resultado = { situacao: 'LIGADO', mensagem: 'Funciona: quem usar este endereço é ligado à campanha Busca Google.', campanha: { nome: 'Busca Google', status: 'ATIVA' }, formulario: 'CAMPANHA', whatsapp: 'CAMPANHA', reconhecidos: ['gclid'], descartados: [] };
  const h = carregarComponente('components/admin/marketing/MarketingCanais.tsx', {
    'next/link': { default: 'a' }, '@/lib/marketing/canais-guia': guia, '@/lib/marketing/campanhas-ui': campanhasUi, '@/lib/marketing/apresentacao': apresentacao,
    '../AdminPrimaryButton': { AdminPrimaryButton: 'button' },
    './comum': { CabecalhoMarketing: 'header', EstadoCarga: 'div', useMarketing: () => ({ dados, falha: null, carregando: false, recarregar: () => undefined }), enviarMarketing: async (u: string, c: unknown) => { enviados.push([u, c]); return enviar ? enviar(resultado) : { resultado }; } },
    './marketing.module.css': cssFalso,
  });
  const render = () => h.render('default', {});
  const botao = (rotulo: string) => elementos(render()).find((e) => e.type === 'button' && (texto(e) === rotulo || e.props['aria-label'] === rotulo));
  return { render, botao, clicar: (rotulo: string) => (botao(rotulo)!.props.onClick as () => void)(), enviados };
}

test('guia: todo canal tem destino e passos; só anúncio da Meta direto para o WhatsApp dispensa link', () => {
  assert.equal(new Set(guia.GUIA_CANAIS.map((c) => c.id)).size, guia.GUIA_CANAIS.length);
  const cobertos = new Set(guia.GUIA_CANAIS.flatMap((c) => [...c.canais]));
  for (const c of campanhasUi.CANAIS_CAMPANHA_UI) if (c !== 'OUTRO') assert.ok(cobertos.has(c), c);
  const semLink = guia.GUIA_CANAIS.flatMap((c) => Object.entries(c.destinos).filter(([, g]) => !g!.usaLink).map(([d]) => `${c.id}/${d}`));
  assert.deepEqual(semLink, ['meta-ads/WHATSAPP']);
  for (const c of guia.GUIA_CANAIS) for (const g of Object.values(c.destinos)) assert.ok(g!.passos.length && g!.oQueCopiar && g!.oQueAparece, c.id);
});

test('mostra só campanha ativa do canal escolhido e troca o destino junto com o canal', () => {
  const t = tela({ campanhas: [campanha(), campanha({ id: 'c2', nome: 'Pausada', status: 'PAUSADA' }), campanha({ id: 'c3', nome: 'Stories', canal: 'INSTAGRAM' })] });
  let s = texto(t.render());
  assert.match(s, /Busca Google/); assert.doesNotMatch(s, /Pausada|Stories/);
  t.clicar('Anúncios no Facebook e Instagram');
  s = texto(t.render());
  assert.match(s, /Nada: não há link para colar/); assert.doesNotMatch(s, /google-busca|Nenhuma campanha ativa/);
  t.clicar('Para o site');
  assert.match(texto(t.render()), /Stories/);
});

test('estado real: nada é dito pronto sem confirmação do servidor', () => {
  const t = tela({ whatsapp: { conectado: true, recebe: false, rastreio: false }, sites: [{ id: 's', slug: 'alegria', unidadeId: null, publicado: true, formulario: true, whatsapp: 'NAO_ATENDIDO' }] });
  assert.match(texto(t.render()), /WhatsApp do site é outro número/);
  assert.match(texto(tela({ sites: [{ id: 's', slug: 'alegria', unidadeId: null, publicado: true, formulario: true, whatsapp: 'SEM_RECEPCAO' }] }).render()), /Conversas do site ainda não chegam/);
  t.clicar('Anúncios no Facebook e Instagram');
  const s = texto(t.render());
  assert.match(s, /Conversas ainda não chegam/); assert.match(s, /Origem das conversas indisponível/); assert.doesNotMatch(s, /Conversas chegando/);
  assert.match(texto(tela({ sites: [] }).render()), /Site fora do ar/);
});

test('o domínio cadastrado não encobre o destino fora do ar e o aviso antecede a cópia de teste', () => {
  const dados = { siteExterno: 'buffet.test', campanhas: [campanha({ siteId: 'rascunho', linkNoAr: false })] };
  const t = tela(dados), s = texto(t.render());
  assert.doesNotMatch(s, /Pronto|Site próprio|Pedidos feitos pelo formulário/);
  assert.match(s, /Site fora do ar.*escolha buffet\.test.*Site de destino.*google-busca.*Copiar para teste/);
  assert.equal(t.botao('Copiar para teste de Busca Google')?.props['aria-describedby'], 'destino-c1');
  const leitura = texto(tela({ ...dados, capacidades: ['MARKETING_VISUALIZAR'] }).render());
  assert.match(leitura, /Peça à Gestão/);
  assert.doesNotMatch(leitura, /edite a campanha|Abrir Campanhas/);
});

test('site próprio e interno no mesmo canal respeitam a escolha de cada campanha', () => {
  const externa = campanha({ id: 'c2', nome: 'Externa', link: 'https://buffet.test/?campaign_id=c2', siteId: null, destinoExterno: true });
  const propria = texto(tela({ siteExterno: 'buffet.test', campanhas: [externa] }).render());
  assert.match(propria, /Conferir.*Site próprio.*precisa enviar a origem.*Copiar link/);
  assert.doesNotMatch(propria, /Pronto|Site fora do ar|Pedidos feitos pelo formulário/);
  const mista = tela({ siteExterno: 'buffet.test', campanhas: [externa, campanha({ linkNoAr: false })] });
  assert.ok(mista.botao('Copiar link de Externa'));
  assert.ok(mista.botao('Copiar para teste de Busca Google'));
  assert.doesNotMatch(texto(mista.render()), /Pronto/);
  mista.clicar('Anúncios no Facebook e Instagram');
  assert.doesNotMatch(texto(mista.render()), /Site próprio|Site fora do ar|Copiar para teste/);
});

test('site indisponível não gera QR para impressão e campanha sem site não oferece cópia', () => {
  const t = tela({ campanhas: [campanha({ canal: 'OFFLINE', linkNoAr: false })] });
  t.clicar('Panfleto, banner e fachada');
  assert.ok(t.botao('Copiar para teste de Busca Google'));
  assert.equal(t.botao('Baixar QR code de Busca Google'), undefined);
  assert.match(texto(t.render()), /teste o endereço no passo 4/);
  assert.doesNotMatch(texto(t.render()), /Onde usar|O que copiar/);
  const sem = tela({ sites: [], campanhas: [campanha({ siteId: null, link: null, linkNoAr: false })] });
  assert.doesNotMatch(texto(sem.render()), /Pronto|Copiar link|Copiar para teste/);
});

test('um destino fora do ar não oculta a falta de meios de contato de outro site do canal', () => {
  const t = tela({
    sites: [{ id: 's', publicado: true, formulario: false, whatsapp: 'SEM_BOTAO' }, { id: 'r', publicado: false }],
    campanhas: [campanha(), campanha({ id: 'c2', nome: 'Rascunho', siteId: 'r', linkNoAr: false })],
  });
  const s = texto(t.render());
  assert.match(s, /Site fora do ar/);
  assert.match(s, /Site sem formulário e sem botão de WhatsApp/);
  assert.doesNotMatch(s, /O pedido enviado pelo formulário do site chega ligado/);
  assert.ok(t.botao('Copiar link de Busca Google'));
  assert.ok(t.botao('Copiar para teste de Rascunho'));
});

test('sem campanha: quem edita recebe o caminho, quem só vê recebe a orientação', () => {
  assert.match(texto(tela({ campanhas: [] }).render()), /Crie uma em Campanhas/);
  const s = texto(tela({ campanhas: [], capacidades: ['MARKETING_VISUALIZAR'] }).render());
  assert.match(s, /Peça à Gestão/); assert.doesNotMatch(s, /Crie uma em Campanhas/);
});

test('teste do endereço: POST com o endereço no corpo, nunca na URL, e resultado em linguagem simples', async () => {
  const t = tela(), endereco = `${LINK}?gclid=abc`;
  const campo = elementos(t.render()).find((e) => e.type === 'input')!;
  (campo.props.onChange as (e: unknown) => void)({ target: { value: endereco } });
  const form = elementos(t.render()).find((e) => e.type === 'form')!;
  await (form.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
  assert.deepEqual(t.enviados, [['/api/admin/marketing/canais', { endereco }]]);
  const s = texto(t.render());
  assert.match(s, /Funciona: quem usar/); assert.match(s, /Formulário do site: ligado à campanha/);
});

test('formulário desativado: a tela não promete o pedido e avisa quando não há por onde receber', () => {
  const site = (whatsapp: string, formulario: boolean) => texto(tela({ sites: [{ id: 's', slug: 'alegria', unidadeId: null, publicado: true, formulario, whatsapp }] }).render());
  assert.match(site('ATENDIDO', true), /Pedidos feitos pelo formulário são ligados/);
  assert.doesNotMatch(site('ATENDIDO', false), /Pedidos feitos pelo formulário|Só o formulário do site/);
  assert.match(site('ATENDIDO', false), /formulário está desativado/);
  assert.match(site('SEM_BOTAO', true), /Só o formulário do site liga/);
  const nenhum = site('SEM_BOTAO', false);
  assert.match(nenhum, /Site sem formulário e sem botão de WhatsApp/); assert.doesNotMatch(nenhum, /Só o formulário do site liga/);
});

test('endereço editado com o teste em andamento: a resposta do endereço anterior não aparece', async () => {
  for (const falhar of [false, true]) {
    let responder!: () => void;
    const t = tela({}, (resultado) => new Promise((ok, erro) => { responder = () => falhar ? erro(new Error('falha do antigo')) : ok({ resultado }); }));
    const digitar = (value: string) => (elementos(t.render()).find((e) => e.type === 'input')!.props.onChange as (e: unknown) => void)({ target: { value } });
    digitar(LINK);
    const envio = (elementos(t.render()).find((e) => e.type === 'form')!.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
    digitar(`${LINK}-outro`);
    responder(); await envio;
    assert.doesNotMatch(texto(t.render()), /Funciona: quem usar|falha do antigo/);
  }
});
