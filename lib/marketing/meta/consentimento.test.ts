// Meta (147): aviso de cookies — leitura do consentimento e do fbclid, cookies gravados e o que o servidor deduz.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { consentimentoDoCookie, cookieDeConsentimento, cookieDoFbclid, fbclidDoCookie, lerCookie } from './consentimento.ts';
import { registrarLeadPublico, sinaisDaRequisicao, urlDoPedidoPublico } from './lead-publico.ts';

test('consentimento: só aceito/recusado; sem cookie = não decidiu', () => {
  assert.equal(consentimentoDoCookie(null), null);
  assert.equal(consentimentoDoCookie('a=1; iafest_consentimento=aceito'), 'aceito');
  assert.equal(consentimentoDoCookie('iafest_consentimento=recusado'), 'recusado');
  assert.equal(consentimentoDoCookie('iafest_consentimento=talvez'), null);
  assert.equal(lerCookie('x=%E0%A4%A', 'x'), null);
});

test('cookies gravados: 180 dias de escolha, fbclid só no formato, Secure em https', () => {
  assert.equal(cookieDeConsentimento('aceito', true), 'iafest_consentimento=aceito; Path=/; Max-Age=15552000; SameSite=Lax; Secure');
  assert.equal(cookieDoFbclid('IwAR_abc123XYZ', 1764633600000, false), 'iafest_fbclid=IwAR_abc123XYZ.1764633600000; Path=/; Max-Age=7776000; SameSite=Lax');
  assert.equal(cookieDoFbclid('a;b=c', 1, false), null);
  assert.deepEqual(fbclidDoCookie('IwAR_abc123XYZ.1764633600000'), { fbclid: 'IwAR_abc123XYZ', ms: 1764633600000 });
  assert.equal(fbclidDoCookie('IwAR_abc123XYZ'), null);
});

test('servidor: sem Aceitar não há consentimento, mesmo com cookies da Meta presentes', () => {
  const s = sinaisDaRequisicao({ cookie: '_fbp=fb.1.1764633600000.1; iafest_fbclid=IwAR_abc123XYZ.1764633600000', ip: '1.2.3.4', navegador: 'UA' }, 1);
  assert.equal(s.consentiu, false);
  const a = sinaisDaRequisicao({ cookie: 'iafest_consentimento=aceito; _fbp=fb.1.1764633600000.1; iafest_fbclid=IwAR_abc123XYZ.1764633600000', ip: null, navegador: null }, 1);
  assert.equal(a.consentiu, true);
  assert.equal(a.fbclid, 'IwAR_abc123XYZ');
  assert.equal(a.fbclidEmMs, 1764633600000);
  assert.equal(a.fbpCookie, 'fb.1.1764633600000.1');
});

test('componente: um único caminho de ativação carrega o SDK após consultar o cookie', () => {
  const fonte = readFileSync('components/marketing/meta/PixelMeta.tsx', 'utf8');
  assert.equal(fonte.match(/'https:\/\/connect\.facebook\.net/g)?.length, 1);
  assert.equal(fonte.match(/document\.createElement\('script'\)/g)?.length, 1);
  assert.equal(fonte.match(/carregarSdk\(scriptSrc\)/g)?.length, 1);
  assert.match(fonte, /if \(decisao !== 'aceito' \|\| !aceitoAgora\(\)\) return;\s+guardarFbclid\(\);\s+void carregarSdk/);
  assert.doesNotMatch(fonte, /fbq\.queue\.push/);
});

test('URL do pedido: só do mesmo host, sem consulta', () => {
  assert.equal(urlDoPedidoPublico('https://iafest.com.br/b/kidmais/fechamento?fbclid=x&email=a', 'iafest.com.br'), 'https://iafest.com.br/b/kidmais/fechamento');
  assert.equal(urlDoPedidoPublico('https://outro.com/b/kidmais/fechamento', 'iafest.com.br'), null);
  assert.equal(urlDoPedidoPublico(null, 'iafest.com.br'), null);
  assert.equal(urlDoPedidoPublico('https://iafest.com.br/x', null), null);
  assert.equal(urlDoPedidoPublico(null, 'host-nao-confiavel.example', 'https://iafest.com.br', 'outro-buffet'),
    'https://iafest.com.br/b/outro-buffet/fechamento');
  assert.equal(urlDoPedidoPublico('https://outro.com/x', 'iafest.com.br', 'https://iafest.com.br'), 'https://iafest.com.br/fechamento');
  assert.equal(urlDoPedidoPublico(null, 'iafest.com.br', 'invalida'), null);
});

test('Lead público sem consentimento nem abre transação', async () => {
  let abriu = false;
  const r = await registrarLeadPublico(async () => { abriu = true; return null as never; }, '11111111-1111-4111-8111-111111111111', 'p',
    sinaisDaRequisicao({ cookie: null, ip: null, navegador: null }, 1), 'https://iafest.com.br/fechamento');
  assert.equal(r, null);
  assert.equal(abriu, false);
});

test('componente: eventos só com trackSingle no pixel da página, conferindo o Aceitar na hora de sair; ids por ocorrência', () => {
  const fonte = readFileSync('components/marketing/meta/PixelMeta.tsx', 'utf8');
  assert.equal(fonte.match(/fbq!?\('track',/g), null);
  assert.match(fonte, /!ativa\(\) \|\| !fbq\?\.callMethod \|\| !aceitoAgora\(\)/);
  assert.ok(fonte.includes("executar('trackSingle', pixelId, p.evento"));
  assert.match(fonte, /if \(!pageViewEmitido\)[\s\S]*?'trackSingle', pixelId, 'PageView'[\s\S]*?pageViewEmitido = true/);
  assert.ok(fonte.includes('useLayoutEffect(() => pagina.entrar(), [pagina])'));
  for (const [arquivo, prefixo] of [['components/disponibilidade/DisponibilidadePublica.tsx', 'view'], ['components/fechamento/FechamentoWizard.tsx', 'checkout']]) {
    const tela = readFileSync(arquivo, 'utf8');
    assert.ok(tela.includes(`idDeOcorrenciaMeta("${prefixo}")`), arquivo);
    assert.ok(tela.includes('const eventoMeta = useEventoMeta();'), arquivo);
  }
});
