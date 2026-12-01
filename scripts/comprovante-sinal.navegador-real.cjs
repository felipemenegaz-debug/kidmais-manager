/* eslint-disable @typescript-eslint/no-require-imports */
// Comprovante do sinal (plano r3.1, §7; Astra r1 P2-5): roteiro de navegador LOCAL com banco real, build de produção
// (`next start`) atrás de um proxy TLS local, sem nenhuma rota simulada. O banco é o de trabalho do cluster descartável
// (porta 55498), restaurado do modelo 145 e semeado por comprovante-sinal.semente.ts.
// Duas rodadas no mesmo banco e com o mesmo cookie da família:
//   chave ligada (controle): a família vê o bloco de envio e o GET do comprovante responde 200;
//   chave desligada (145 instalada): a família não vê o bloco e GET/POST respondem 404, mas a Gestão ainda vê o selo,
//   lista, baixa e marca como conferido o comprovante já enviado.
// Uso (cluster kidmais_descartavel iniciado, build feito):
//   KIDMAIS_PG_BIN=... KIDMAIS_POSTGRES_DESCARTAVEL=kidmais_pacotes_v1_descartavel KIDMAIS_DESCARTAVEL_PORTA=55498
//   KIDMAIS_DESCARTAVEL_AUTORIZACAO=127.0.0.1:55498/kidmais_pacotes_v1_descartavel PLAYWRIGHT_MODULE=...
//   node --experimental-strip-types --test scripts/comprovante-sinal.navegador-real.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { test, before, after } = require('node:test');
const { spawn, spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const receita = require('./regressao-v1-postgres-receita.cjs');

const PORTA_WEB = 3431, PORTA_TLS = 3443, NOME = 'comprovante-real.example.test';
const BASE = `https://${NOME}:${PORTA_TLS}`, INTERNO = `http://127.0.0.1:${PORTA_WEB}`;
const saida = process.env.KIDMAIS_EVIDENCIA_DIR || '.local-ux/comprovante-sinal-real';
const SENHA = 'sintetica-' + randomBytes(12).toString('hex');
const PEPPER = 'pepper-sintetico-' + randomBytes(12).toString('hex');
const SEGREDO = randomBytes(32).toString('hex');
const espera = ms => new Promise(r => setTimeout(r, ms));
let navegador, proxy, porta, admin, ids, semente;

function certificado() {
  const dir = path.join(saida, 'tls');
  fs.mkdirSync(dir, { recursive: true });
  const chave = path.join(dir, 'chave.pem'), cert = path.join(dir, 'cert.pem');
  if (!fs.existsSync(cert)) {
    const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=' + NOME,
      '-addext', 'subjectAltName=DNS:' + NOME, '-keyout', chave, '-out', cert], { stdio: 'ignore', windowsHide: true });
    assert.equal(r.status, 0, 'openssl gera o certificado de teste');
  }
  return { key: fs.readFileSync(chave), cert: fs.readFileSync(cert) };
}

function ambiente(chave) {
  const env = {};
  for (const k of ['SystemRoot', 'SYSTEMROOT', 'WINDIR', 'PATH', 'Path', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA'])
    if (process.env[k]) env[k] = process.env[k];
  // RENDER e KIDMAIS_DEPLOY_ENV só acionam a política de origem HTTPS, como no proxy do Render; não há chave de terceiro.
  return Object.assign(env, {
    NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', DATABASE_URL: `postgresql://kidmais_descartavel@127.0.0.1:${porta}/${receita.TRABALHO[0]}`,
    DATABASE_SSL: 'false', ADMIN_AUTH_SECRET: SEGREDO, ADMIN_AUTH_ORIGIN: BASE, SITE_URL: BASE, RENDER: 'true', KIDMAIS_DEPLOY_ENV: 'staging',
    FESTA_ENABLED: 'true', EMAIL_PROVIDER: 'desativado', IDENTIDADE_OTP_PEPPER: PEPPER, AGENDA_PUBLICA_EMPRESA_ID: ids.empresa,
    ...(chave ? { PRE_RESERVA_COMPROVANTE: 'on' } : {}),
  });
}

async function subir(chave) {
  const log = fs.openSync(path.join(saida, `next-${chave ? 'ligada' : 'desligada'}.log`), 'a');
  const filho = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(PORTA_WEB)],
    { env: ambiente(chave), stdio: ['ignore', log, log], windowsHide: true });
  for (let n = 0; n < 240; n++) {
    if (filho.exitCode !== null) throw Error('servidor encerrou');
    if (await fetch(`${INTERNO}/api/admin/autenticacao`).then(r => r.status < 500).catch(() => false)) return filho;
    await espera(500);
  }
  throw Error('servidor não iniciou');
}

async function parar(filho) {
  if (!filho || filho.exitCode !== null) return;
  spawnSync('taskkill', ['/pid', String(filho.pid), '/T', '/F'], { windowsHide: true });
  for (let n = 0; n < 40; n++) { if (!(await fetch(`${INTERNO}/`).then(() => true).catch(() => false))) return; await espera(250); }
}

async function contexto(width) {
  const ctx = await navegador.newContext({ viewport: { width, height: width === 375 ? 812 : 960 }, ignoreHTTPSErrors: true, acceptDownloads: true, serviceWorkers: 'block' });
  ctx.setDefaultTimeout(30000); ctx.setDefaultNavigationTimeout(120000);
  // Nada sai do proxy local.
  await ctx.route(/^https?:\/\//, route => new URL(route.request().url()).origin === BASE ? route.continue() : route.abort());
  await ctx.addInitScript(() => { try { sessionStorage.setItem('kidmais-agenda-assistente-depois', '1'); } catch { /* sem armazenamento */ } });
  const pagina = await ctx.newPage();
  const erros = [];
  pagina.on('pageerror', e => erros.push(e.message));
  pagina.on('dialog', d => d.dismiss());
  return { ctx, pagina, erros };
}

async function familia(width) {
  const c = await contexto(width);
  await c.ctx.addCookies([{ name: '__Secure-kmpedido-' + ids.empresa, value: ids.token, domain: NOME, path: '/api/meu-pedido',
    secure: true, httpOnly: true, sameSite: 'Lax' }]);
  return c;
}

async function entrarGestao() {
  const c = await contexto(1440);
  await c.pagina.goto(`${BASE}/admin/login`);
  await c.pagina.getByLabel('Email', { exact: true }).fill(ids.email);
  await c.pagina.getByLabel('Senha', { exact: true }).fill(SENHA);
  const resposta = c.pagina.waitForResponse(r => new URL(r.url()).pathname === '/api/admin/autenticacao' && r.request().method() === 'POST');
  await c.pagina.getByRole('button', { name: 'Entrar', exact: true }).click();
  assert.equal((await resposta).status(), 200, 'login da Gestão');
  await c.pagina.waitForURL(u => !u.pathname.includes('/login'));
  return c;
}

async function foto(pagina, nome) {
  assert(await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'sem rolagem lateral: ' + nome);
  await pagina.screenshot({ path: path.join(saida, nome + '.png'), fullPage: true });
}

before(async () => {
  assert(fs.existsSync('.next/BUILD_ID'), 'Faça o build de produção antes do roteiro.');
  assert(!fs.readdirSync('.').some(f => /^\.env(?:$|\.(?:production|local)(?:\.local)?$)/.test(f)), 'Use um clone sem configuração real.');
  fs.mkdirSync(saida, { recursive: true });
  ({ porta, admin } = await receita.conectarAdmin(process.env));
  if (!(await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [receita.MODELOS['145'].banco])).rows.length)
    await receita.construirModelo(admin, porta, '145');
  await receita.restaurar(admin, receita.TRABALHO[0], '145');
  const { criarHashSenha } = await import(pathToFileURL(path.resolve('lib/autenticacao/senha.ts')).href);
  semente = await import(pathToFileURL(path.resolve('scripts/comprovante-sinal.semente.ts')).href);
  ids = await semente.semear(await criarHashSenha(SENHA), PEPPER);
  const tls = certificado();
  proxy = https.createServer(tls, (q, r) => {
    const saidaProxy = http.request({ host: '127.0.0.1', port: PORTA_WEB, method: q.method, path: q.url,
      headers: { ...q.headers, 'x-forwarded-proto': 'https', 'x-forwarded-host': q.headers.host } }, v => { r.writeHead(v.statusCode, v.headers); v.pipe(r); });
    saidaProxy.on('error', () => { if (!r.headersSent) r.writeHead(502); r.end(); });
    q.pipe(saidaProxy);
  });
  await new Promise(r => proxy.listen(PORTA_TLS, '127.0.0.1', r));
  navegador = await chromium.launch({ headless: true, channel: 'chrome', args: [`--host-resolver-rules=MAP ${NOME} 127.0.0.1`] });
});

after(async () => {
  await navegador?.close().catch(() => undefined);
  if (proxy) { proxy.closeAllConnections?.(); await new Promise(r => proxy.close(r)); }
  await admin?.end().catch(() => undefined);
});

const pedidoNaTela = pagina => pagina.getByText(/KM-|Aguardando/).first();
// Pela própria página (DNS mapeado no Chrome, Origin e Sec-Fetch-Site reais), não pelo cliente HTTP do Playwright.
const naPagina = (pagina, metodo) => pagina.evaluate(async ([url, metodo]) => {
  const corpo = new FormData();
  corpo.append('arquivo', new Blob(['%PDF-1.4\n%%EOF\n'], { type: 'application/pdf' }), 'c.pdf');
  corpo.append('aceiteSequencia', '1');
  corpo.append('chaveIdempotencia', crypto.randomUUID());
  const r = await fetch(url, { method: metodo, credentials: 'same-origin', cache: 'no-store', ...(metodo === 'POST' ? { body: corpo } : {}) });
  return { status: r.status, json: await r.json().catch(() => null) };
}, [`/api/meu-pedido/${ids.pedido}/comprovante`, metodo]);

test('chave ligada (controle): a família vê o bloco e o GET do comprovante responde 200 com o envio', async () => {
  const servidor = await subir(true);
  try {
    const { ctx, pagina, erros } = await familia(375);
    try {
      await pagina.goto(`${BASE}/meu-pedido`);
      await pagina.locator('[data-bloco="enviar-comprovante"]').waitFor({ timeout: 90000 });
      await pagina.getByText('Você já enviou 1 comprovante para esta oferta.').waitFor();
      const r = await naPagina(pagina, 'GET');
      assert.equal(r.status, 200);
      assert.equal(r.json.data.envios.length, 1);
      await foto(pagina, '375-familia-chave-ligada');
      assert.deepEqual(erros, []);
    } finally { await ctx.close(); }
  } finally { await parar(servidor); }
});

test('chave desligada com a 145 instalada: família sem bloco e 404; Gestão vê o selo, lista, baixa e marca conferido', async () => {
  const servidor = await subir(false);
  try {
    const f = await familia(375);
    try {
      // O bloco pergunta à rota ao montar: com a chave desligada a resposta é 404 e ele não aparece.
      const consulta = f.pagina.waitForResponse(r => new URL(r.url()).pathname === `/api/meu-pedido/${ids.pedido}/comprovante`, { timeout: 90000 });
      await f.pagina.goto(`${BASE}/meu-pedido`);
      assert.equal((await consulta).status(), 404);
      await pedidoNaTela(f.pagina).waitFor({ timeout: 90000 });
      await f.pagina.waitForTimeout(500);
      assert.equal(await f.pagina.locator('[data-bloco="enviar-comprovante"]').count(), 0);
      assert.equal((await naPagina(f.pagina, 'GET')).status, 404);
      assert.equal((await naPagina(f.pagina, 'POST')).status, 404);
      assert.equal(await semente.contarComprovantes(ids.pedido), 1, 'o POST recusado não gravou nada');
      await foto(f.pagina, '375-familia-chave-desligada-real');
      assert.deepEqual(f.erros, []);
    } finally { await f.ctx.close(); }

    const g = await entrarGestao();
    try {
      await g.pagina.goto(`${BASE}/admin/dashboard`);
      const selo = g.pagina.getByRole('link').filter({ hasText: 'Sinal aguardando conferência' });
      await selo.waitFor({ timeout: 90000 });
      assert.equal(await selo.getAttribute('href'), `/admin/fechamentos/${ids.pedido}/revisao`);
      await g.pagina.goto(`${BASE}/admin/fechamentos/${ids.pedido}/revisao`);
      const bloco = g.pagina.locator('[data-bloco="comprovantes-do-sinal"]');
      await bloco.waitFor({ timeout: 90000 });
      const item = bloco.getByRole('listitem').first();
      const [download] = await Promise.all([g.pagina.waitForEvent('download'), item.getByRole('button', { name: 'Baixar comprovante' }).click()]);
      assert.match(download.suggestedFilename(), /\.pdf$/);
      assert.match(fs.readFileSync(await download.path(), 'latin1'), /^%PDF-1\.4/);
      assert.equal((await semente.lerConferencia(ids.comprovante)).conferido_em, null);
      await item.getByRole('button', { name: 'Marcar como conferido' }).click();
      await item.getByText(/^Marcado como conferido por Gestão Real em /).waitFor();
      const conferencia = await semente.lerConferencia(ids.comprovante);
      assert.ok(conferencia.conferido_em instanceof Date);
      assert.ok(conferencia.conferido_por);
      await bloco.scrollIntoViewIfNeeded();
      await foto(g.pagina, '1440-gestao-chave-desligada-real');
      assert.deepEqual(g.erros, []);
    } finally { await g.ctx.close(); }
  } finally { await parar(servidor); }
});
