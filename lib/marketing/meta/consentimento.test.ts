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

test('componente: o script da Meta só é inserido em carregarPixel, chamado só depois do Aceitar', () => {
  const fonte = readFileSync('components/marketing/meta/PixelMeta.tsx', 'utf8');
  assert.equal(fonte.match(/'https:\/\/connect\.facebook\.net/g)?.length, 1);
  assert.equal(fonte.match(/document\.createElement\('script'\)/g)?.length, 1);
  const chamadas = [...fonte.matchAll(/carregarPixel\(pixelId, scriptSrc\)/g)].map((m) => fonte.slice(Math.max(0, m.index! - 80), m.index));
  assert.equal(chamadas.length, 2);
  for (const antes of chamadas) assert.match(antes, /aceito/);
});

test('URL do pedido: só do mesmo host, sem consulta', () => {
  assert.equal(urlDoPedidoPublico('https://iafest.com.br/b/kidmais/fechamento?fbclid=x&email=a', 'iafest.com.br'), 'https://iafest.com.br/b/kidmais/fechamento');
  assert.equal(urlDoPedidoPublico('https://outro.com/b/kidmais/fechamento', 'iafest.com.br'), null);
  assert.equal(urlDoPedidoPublico(null, 'iafest.com.br'), null);
  assert.equal(urlDoPedidoPublico('https://iafest.com.br/x', null), null);
});

test('Lead público sem consentimento nem abre transação', async () => {
  let abriu = false;
  const r = await registrarLeadPublico(async () => { abriu = true; return null as never; }, '11111111-1111-4111-8111-111111111111', 'p',
    sinaisDaRequisicao({ cookie: null, ip: null, navegador: null }, 1), null);
  assert.equal(r, null);
  assert.equal(abriu, false);
});

test('componente: eventos só com trackSingle no pixel da página, conferindo o Aceitar na hora de sair; ids por ocorrência', () => {
  const fonte = readFileSync('components/marketing/meta/PixelMeta.tsx', 'utf8');
  assert.equal(fonte.match(/fbq!?\('track',/g), null);
  assert.ok(fonte.includes("w.fbq('trackSingle', pixel, p.evento"));
  assert.match(fonte, /function descarregarPendentes[\s\S]*?!aceitoAgora\(\)\) return;/);
  assert.ok(fonte.includes("if (decisaoDoCookie() === 'aceito' && pixelId)"));
  for (const [arquivo, prefixo] of [['components/disponibilidade/DisponibilidadePublica.tsx', 'view'], ['components/fechamento/FechamentoWizard.tsx', 'checkout']]) {
    const tela = readFileSync(arquivo, 'utf8');
    assert.ok(tela.includes(`idDeOcorrenciaMeta("${prefixo}")`), arquivo);
  }
});
