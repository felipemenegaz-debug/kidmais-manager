// Meta (147): aviso de cookies — leitura do consentimento e do fbclid, cookies gravados e o que o servidor deduz.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { DbExecutor } from '../../db/contracts.ts';
import { consentimentoDoCookie, cookieDeConsentimento, cookieDoFbclid, fbclidDoCookie, lerCookie, sdkMetaPodeUsarPagina } from './consentimento.ts';
import { sinaisParaGravar } from './fila.ts';
import { registrarLeadPublico, sinaisDaRequisicao, urlDoPedidoPublico } from './lead-publico.ts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const PEDIDO = '33333333-3333-4333-8333-333333333333';
const PIXEL = '123456789012';
const CLIQUE = 'IwAR_abc123XYZ';
const MS = 1764633600000;

test('consentimento: só aceito/recusado; sem cookie = não decidiu', () => {
  assert.equal(consentimentoDoCookie(null), null);
  assert.equal(consentimentoDoCookie('a=1; iafest_consentimento=aceito'), 'aceito');
  assert.equal(consentimentoDoCookie('iafest_consentimento=recusado'), 'recusado');
  assert.equal(consentimentoDoCookie('iafest_consentimento=talvez'), null);
  assert.equal(lerCookie('x=%E0%A4%A', 'x'), null);
});

test('cookies gravados: 180 dias de escolha, fbclid só no formato, Secure em https', () => {
  assert.equal(cookieDeConsentimento('aceito', true), 'iafest_consentimento=aceito; Path=/; Max-Age=15552000; SameSite=Lax; Secure');
  assert.equal(cookieDoFbclid(A, PIXEL, CLIQUE, MS, false), `iafest_fbclid=${A}.${PIXEL}.${CLIQUE}.${MS}; Path=/; Max-Age=7776000; SameSite=Lax`);
  assert.equal(cookieDoFbclid(A, PIXEL, 'a;b=c', MS, false), null);
  assert.deepEqual(fbclidDoCookie(`${A}.${PIXEL}.${CLIQUE}.${MS}`), { empresaId: A, pixelId: PIXEL, fbclid: CLIQUE, ms: MS });
  assert.equal(fbclidDoCookie(`${CLIQUE}.${MS}`), null);
  assert.ok(cookieDoFbclid(A, PIXEL, 'a'.repeat(500), MS, false));
  assert.equal(cookieDoFbclid(A, PIXEL, 'a'.repeat(501), MS, false), null);
});

test('servidor: sem Aceitar não há consentimento, mesmo com cookies da Meta presentes', () => {
  const s = sinaisDaRequisicao({ cookie: '_fbp=fb.1.1764633600000.1', ip: '1.2.3.4', navegador: 'UA' });
  assert.equal(s.consentiu, false);
});

test('anúncio de A, visita direta e pedido em B: nenhum dos cookies de clique de A entra no Lead de B', () => {
  const capturado = cookieDoFbclid(A, PIXEL, CLIQUE, MS, true)!.split(';')[0];
  const fbc = `fb.2.${MS + 1}.${CLIQUE}`;
  const cookie = `iafest_consentimento=aceito; ${capturado}; _fbc=${fbc}; _fbp=fb.1.${MS}.1`;
  const s = sinaisDaRequisicao({ cookie, ip: null, navegador: null });
  assert.equal(sinaisParaGravar(s, A, PIXEL)?.fbc, fbc);
  assert.equal(sinaisParaGravar(s, B, PIXEL)?.fbc, null);
  assert.equal(sinaisParaGravar(s, A, '555555')?.fbc, null);
  assert.equal(sinaisParaGravar({ ...s, clique: null }, A, PIXEL)?.fbc, null);
  assert.equal(sinaisParaGravar({ ...s, fbcCookie: `fb.1.${MS}.CliqueHerdado` }, A, PIXEL)?.fbc, `fb.1.${MS}.${CLIQUE}`);
  assert.equal(s.fbpCookie, `fb.1.${MS}.1`);
});

test('componente: um único caminho de ativação carrega o SDK após consultar o cookie', () => {
  const fonte = readFileSync('components/marketing/meta/PixelMeta.tsx', 'utf8');
  assert.equal(fonte.match(/'https:\/\/connect\.facebook\.net/g)?.length, 1);
  assert.equal(fonte.match(/document\.createElement\('script'\)/g)?.length, 1);
  assert.equal(fonte.match(/carregarSdk\(scriptSrc\)/g)?.length, 1);
  assert.match(fonte, /function ativar\(\) \{\s+if \(!ativa\(\) \|\| !aceitoAgora\(\) \|\| !atribuicaoSegura\(\)\) return;/);
  assert.match(fonte, /if \(aguardandoSdk \|\| tentativasSdk >= 2\) return;/);
  assert.ok(fonte.includes("window.addEventListener('online', pagina.ativar)"));
  assert.doesNotMatch(fonte, /fbq\.queue\.push/);
});

test('SDK em host compartilhado: bloqueia clique alheio, _fbc sem vínculo e _fbp preexistente', () => {
  const capturado = cookieDoFbclid(A, PIXEL, CLIQUE, MS, true)!.split(';')[0];
  const fbc = `_fbc=fb.1.${MS}.${CLIQUE}`;
  const cookies = `${capturado}; ${fbc}`;
  assert.equal(sdkMetaPodeUsarPagina('', PIXEL, B), true);
  assert.equal(sdkMetaPodeUsarPagina(cookies, PIXEL, A), true);
  assert.equal(sdkMetaPodeUsarPagina(cookies, '999999', A), false);
  assert.equal(sdkMetaPodeUsarPagina(cookies, PIXEL, B), false);
  assert.equal(sdkMetaPodeUsarPagina(capturado, PIXEL, B), false);
  assert.equal(sdkMetaPodeUsarPagina(fbc, PIXEL, B), false);
  assert.equal(sdkMetaPodeUsarPagina(`${cookies}; ${fbc}`, PIXEL, A), false);
  assert.equal(sdkMetaPodeUsarPagina(`${cookies}.cauda`, PIXEL, A), false);
  assert.equal(sdkMetaPodeUsarPagina(`${capturado}; _fbc=fb.1.${MS}.outroClique`, PIXEL, A), false);
  assert.equal(sdkMetaPodeUsarPagina(`_fbp=fb.1.${MS}.1`, PIXEL, B), false);

  const fonte = readFileSync('components/marketing/meta/PixelMeta.tsx', 'utf8');
  assert.match(fonte, /atribuicaoSegura\(\) \{ return sdkMetaPodeUsarPagina\(document\.cookie, pixelId, empresaIdDeCaptura\)/);
  assert.match(fonte, /executar\('set', 'firstPartyCookies', false, pixelId\)[\s\S]*?executar\('init', pixelId\)/);
});

test('URL do pedido: origem configurada e fechamento da empresa comprovada', async () => {
  assert.equal(urlDoPedidoPublico('https://iafest.com.br/x?fbclid=x#a', 'outro-buffet'), 'https://iafest.com.br/b/outro-buffet/fechamento');
  assert.equal(urlDoPedidoPublico('https://iafest.com.br', '../outra-empresa'), null);
  assert.equal(urlDoPedidoPublico('https://iafest.com.br', null), null);
  assert.equal(urlDoPedidoPublico('invalida', 'outro-buffet'), null);

  const tx = { async query(sql: string, valores: unknown[]) {
    if (sql.includes('to_regclass')) return { rows: [{ ok: true }] };
    if (sql.includes('FROM public.empresas')) {
      assert.deepEqual(valores, [B]);
      return { rows: [{ codigo: 'outro-buffet' }] };
    }
    if (sql.includes('SELECT ligado')) return { rows: [{ ligado: true, pixel_id: PIXEL }] };
    if (sql.includes('INSERT INTO meta_capi_eventos')) assert.deepEqual(valores, [B, PEDIDO, `lead-${PEDIDO}`, 'https://iafest.com.br/b/outro-buffet/fechamento', PIXEL]);
    return { rows: [] };
  } } as unknown as DbExecutor;
  assert.equal(await registrarLeadPublico((fn) => fn(tx), B, PEDIDO,
    sinaisDaRequisicao({ cookie: 'iafest_consentimento=aceito', ip: null, navegador: null }), 'https://iafest.com.br'), `lead-${PEDIDO}`);
  const rota = readFileSync('app/api/fechamentos/route.ts', 'utf8');
  assert.match(rota, /empresaMeta = escopo\.empresaId;[\s\S]*after\(\(\) => registrarLeadPublico\(withTransaction, empresaMeta, pedidoMeta, sinaisMeta, origem\)\)/);
  assert.doesNotMatch(rota, /headers\.get\("(referer|host|x-forwarded-host)"\)/);
});

test('Lead público sem consentimento nem abre transação', async () => {
  let abriu = false;
  const r = await registrarLeadPublico(async () => { abriu = true; return null as never; }, '11111111-1111-4111-8111-111111111111', 'p',
    sinaisDaRequisicao({ cookie: null, ip: null, navegador: null }), 'https://iafest.com.br');
  assert.equal(r, null);
  assert.equal(abriu, false);
});

test('componente: eventos só com trackSingle no pixel da página, conferindo o Aceitar na hora de sair; ids por ocorrência', () => {
  const fonte = readFileSync('components/marketing/meta/PixelMeta.tsx', 'utf8');
  assert.equal(fonte.match(/fbq!?\('track',/g), null);
  assert.match(fonte, /!ativa\(\) \|\| !fbq\?\.callMethod \|\| !aceitoAgora\(\) \|\| !atribuicaoSegura\(\)/);
  assert.ok(fonte.includes("executar('trackSingle', pixelId, p.evento"));
  assert.match(fonte, /if \(!pageViewEmitido\)[\s\S]*?'trackSingle', pixelId, 'PageView'[\s\S]*?pageViewEmitido = true/);
  assert.ok(fonte.includes('useLayoutEffect(() => pagina.entrar(), [pagina])'));
  for (const [arquivo, prefixo] of [['components/disponibilidade/DisponibilidadePublica.tsx', 'view'], ['components/fechamento/FechamentoWizard.tsx', 'checkout']]) {
    const tela = readFileSync(arquivo, 'utf8');
    assert.ok(tela.includes(`idDeOcorrenciaMeta("${prefixo}")`), arquivo);
    assert.ok(tela.includes('const eventoMeta = useEventoMeta();'), arquivo);
  }
});
