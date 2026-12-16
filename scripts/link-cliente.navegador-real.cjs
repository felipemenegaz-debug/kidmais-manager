/* eslint-disable @typescript-eslint/no-require-imports */
// Link do cliente da área da família (161, fatia F2): roteiro de navegador LOCAL com banco real, build de produção
// (`next start`) atrás de um proxy TLS local, sem nenhuma rota simulada. O banco é o de trabalho do cluster descartável,
// restaurado do modelo 161 e semeado por link-cliente.semente.ts. A infraestrutura é a de comprovante-sinal.navegador-real.cjs.
//   chave ligada: cartão na festa e na ficha (gerar, mostrar, copiar, gerar novo), segundo responsável, link antigo, cliente
//   sem festa aberta e operador sem cartão;  chave desligada: a festa segue com o link por festa e a ficha não mostra nada.
// Token e endereço do link nunca vão para mensagem de erro, log ou captura: as comparações viram sim/não e o campo é coberto.
// Uso (cluster kidmais_descartavel iniciado, build feito):
//   KIDMAIS_PG_BIN=... KIDMAIS_POSTGRES_DESCARTAVEL=kidmais_pacotes_v1_descartavel KIDMAIS_DESCARTAVEL_PORTA=<porta>
//   KIDMAIS_DESCARTAVEL_AUTORIZACAO=127.0.0.1:<porta>/kidmais_pacotes_v1_descartavel PLAYWRIGHT_MODULE=...
//   node --experimental-strip-types --test scripts/link-cliente.navegador-real.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const https = require('node:https');
const { test, before, after } = require('node:test');
const { spawn, spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const receita = require('./regressao-v1-postgres-receita.cjs');

// A porta do Next é escolhida livre a cada subida e o proxy só encaminha depois de confirmar que quem escuta é o filho.
const PORTA_TLS = 3444, NOME = 'link-cliente-real.example.test', MODELO = '161';
const BASE = `https://${NOME}:${PORTA_TLS}`;
let PORTA_WEB = 0;
const interno = () => `http://127.0.0.1:${PORTA_WEB}`;
const saida = process.env.KIDMAIS_EVIDENCIA_DIR || '.local-ux/link-cliente-real';
const SENHA = 'sintetica-' + randomBytes(12).toString('hex');
const PEPPER = 'pepper-sintetico-' + randomBytes(12).toString('hex');
const SEGREDO = randomBytes(32).toString('hex');
const SEGREDO_LINK = randomBytes(32);
const espera = ms => new Promise(r => setTimeout(r, ms));
let navegador, proxy, porta, admin, ids, semente, hashToken;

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
    EMAIL_PROVIDER: 'desativado', IDENTIDADE_OTP_PEPPER: PEPPER, AGENDA_PUBLICA_EMPRESA_ID: ids.empresa,
    AREA_FAMILIA_ENABLED: 'true', AREA_FAMILIA_LINK_SEGREDO: SEGREDO_LINK.toString('base64'),
    ...(chave ? { AREA_FAMILIA_LINK_CLIENTE_ENABLED: 'true' } : {}),
  });
}

// Porta que o sistema acabou de dar como livre em 127.0.0.1.
function portaLivre() {
  return new Promise((ok, falha) => {
    const s = net.createServer().once('error', falha);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

// PIDs que escutam na porta (netstat do Windows) e a árvore de processos do filho.
function donosDaPorta(p) {
  const r = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true });
  return [...new Set(r.stdout.split(/\r?\n/).map(l => l.trim().split(/\s+/))
    .filter(c => c[1] === `127.0.0.1:${p}` && c[3] === 'LISTENING').map(c => Number(c[4])))];
}
function arvore(raiz) {
  const r = spawnSync('powershell', ['-NoProfile', '-Command',
    'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }'], { encoding: 'utf8', windowsHide: true });
  const pais = r.stdout.split(/\r?\n/).map(l => l.trim().split(' ').map(Number)).filter(c => c.length === 2);
  const nos = new Set([raiz]);
  for (let mudou = true; mudou;) { mudou = false; for (const [pid, pai] of pais) if (nos.has(pai) && !nos.has(pid)) { nos.add(pid); mudou = true; } }
  return nos;
}

async function subir(chave) {
  PORTA_WEB = await portaLivre();
  assert.deepEqual(donosDaPorta(PORTA_WEB), [], 'porta do Next livre antes de subir');
  const filho = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(PORTA_WEB)],
    { env: ambiente(chave), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  // A saída do servidor fica só em memória: nenhuma linha dela vai para o disco. `close` avisa que tudo foi lido.
  filho.saida = '';
  filho.lido = new Promise(ok => filho.once('close', () => ok(true)));
  for (const fluxo of [filho.stdout, filho.stderr]) fluxo.setEncoding('utf8').on('data', d => { filho.saida += d; });
  try {
    for (let n = 0; n < 240; n++) {
      if (filho.exitCode !== null) throw Error('servidor encerrou');
      if (await fetch(`${interno()}/api/admin/autenticacao`).then(r => r.status < 500).catch(() => false)) {
        // Só libera o proxy se quem escuta for o filho (ou processo dele) e ele seguir vivo.
        const donos = donosDaPorta(PORTA_WEB), meus = arvore(filho.pid);
        assert(donos.length > 0 && donos.every(pid => meus.has(pid)), `porta ${PORTA_WEB} com outro processo: ${donos}`);
        assert.equal(filho.exitCode, null, 'servidor vivo depois da prontidão');
        return filho;
      }
      await espera(500);
    }
    throw Error('servidor não iniciou');
  } catch (e) {
    // Falha na subida: encerra o filho aqui, porque o finally do teste não recebe este processo.
    await parar(filho);
    throw e;
  }
}

async function parar(filho) {
  if (!filho) return;
  if (filho.exitCode === null) {
    spawnSync('taskkill', ['/pid', String(filho.pid), '/T', '/F'], { windowsHide: true });
    for (let n = 0; n < 40 && filho.exitCode === null; n++) await espera(250);
  }
  for (let n = 0; n < 40; n++) { if (donosDaPorta(PORTA_WEB).length === 0) return; await espera(250); }
  throw Error(`porta ${PORTA_WEB} ainda ocupada depois de encerrar o servidor`);
}

async function contexto(width) {
  const ctx = await navegador.newContext({ viewport: { width, height: width === 375 ? 812 : 960 }, ignoreHTTPSErrors: true, acceptDownloads: true, serviceWorkers: 'block' });
  ctx.setDefaultTimeout(30000); ctx.setDefaultNavigationTimeout(120000);
  // Nada sai do proxy local.
  await ctx.route(/^https?:\/\//, route => new URL(route.request().url()).origin === BASE ? route.continue() : route.abort());
  // A cópia fica na página: a área de transferência desta máquina não é tocada. Vale a regra do Safari: só aceita a cópia
  // começada dentro do clique, mesmo que o texto chegue depois.
  await ctx.addInitScript(() => {
    window.__copiados = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async t => { if (window.event?.type !== 'click') throw Error('fora do clique'); window.__copiados.push(t); },
      write: async ([item]) => {
        if (window.event?.type !== 'click') throw Error('fora do clique');
        window.__copiados.push(await (await item.getType('text/plain')).text());
      },
    } });
    try { sessionStorage.setItem('kidmais-agenda-assistente-depois', '1'); } catch { /* sem armazenamento */ } });
  const pagina = await ctx.newPage();
  const erros = [];
  pagina.on('pageerror', () => erros.push('erro de página')); // sem a mensagem, que poderia trazer o endereço
  pagina.on('dialog', d => d.dismiss());
  return { ctx, pagina, erros };
}

async function entrar(email, width = 1440) {
  const c = await contexto(width);
  await c.pagina.goto(`${BASE}/admin/login`);
  await c.pagina.getByLabel('Email', { exact: true }).fill(email);
  await c.pagina.getByLabel('Senha', { exact: true }).fill(SENHA);
  const resposta = c.pagina.waitForResponse(r => new URL(r.url()).pathname === '/api/admin/autenticacao' && r.request().method() === 'POST');
  await c.pagina.getByRole('button', { name: 'Entrar', exact: true }).click();
  assert.equal((await resposta).status(), 200, 'login');
  await c.pagina.waitForURL(u => !u.pathname.includes('/login'));
  return c;
}

before(async () => {
  assert(fs.existsSync('.next/BUILD_ID'), 'Faça o build de produção antes do roteiro.');
  assert(!fs.readdirSync('.').some(f => /^\.env(?:$|\.(?:production|local)(?:\.local)?$)/.test(f)), 'Use um clone sem configuração real.');
  fs.mkdirSync(saida, { recursive: true });
  ({ porta, admin } = await receita.conectarAdmin(process.env));
  if (!(await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [receita.MODELOS[MODELO].banco])).rows.length)
    await receita.construirModelo(admin, porta, MODELO);
  await receita.restaurar(admin, receita.TRABALHO[0], MODELO);
  const { criarHashSenha } = await import(pathToFileURL(path.resolve('lib/autenticacao/senha.ts')).href);
  semente = await import(pathToFileURL(path.resolve('scripts/link-cliente.semente.ts')).href);
  ids = await semente.semear(await criarHashSenha(SENHA), PEPPER, SEGREDO_LINK);
  ({ hashTokenArea: hashToken } = await import(pathToFileURL(path.resolve('lib/area-familia/tokens.ts')).href));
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

async function foto(pagina, nome) {
  assert(await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'sem rolagem lateral: ' + nome);
  const campos = pagina.locator('input[readonly], textarea[readonly]');
  await pagina.screenshot({ path: path.join(saida, nome + '.png'), fullPage: true, mask: [campos], maskColor: '#444' });
}

const doCliente = c => `/api/admin/clientes/${c.clienteId}/area-familia`;
const daFesta = c => `/api/admin/festas/${c.festaId}/area-familia`;
/** Clica e devolve a resposta do servidor à ação, exigindo o status. */
async function acionar(pagina, alvo, rota, status = 200) {
  const espera = pagina.waitForResponse(r => new URL(r.url()).pathname === rota && r.request().method() === 'POST');
  await alvo.click();
  const r = await espera;
  assert.equal(r.status(), status, 'ação em ' + rota);
  const { data } = await r.json();
  if (data?.caminho) tokens.push(data.caminho.split('#')[1]);
  return data;
}
async function gerarNovo(pagina, cartao, rota) {
  await cartao.getByRole('button', { name: 'Gerar link novo' }).click();
  const janela = pagina.getByRole('dialog', { name: 'Gerar link novo' });
  const pergunta = await janela.locator('p').innerText();
  return { pergunta, data: await acionar(pagina, janela.getByRole('button', { name: 'Gerar link novo' }), rota) };
}
const noCampo = async escopo => escopo.getByLabel(/^Link da área/).inputValue();
/** Espera o campo do próprio cartão exibir o endereço que a resposta trouxe (antes dela ele pode mostrar o anterior). */
async function campoCom(escopo, data) {
  for (let n = 0; n < 120; n++) {
    if (await escopo.getByLabel(/^Link da área/).count() && await noCampo(escopo) === BASE + data.caminho) return BASE + data.caminho;
    await espera(250);
  }
  assert.fail('o cartão não mostrou o endereço da resposta');
}
const ultimoCopiado = pagina => pagina.evaluate(() => window.__copiados.at(-1) ?? null);
const formato = url => new RegExp('^' + BASE.replaceAll('.', '\\.') + '/b/[a-z0-9-]+/minha-festa#[A-Za-z0-9_-]{43}$').test(url);
const igual = (x, y, rotulo) => assert.ok(x === y, rotulo); // sem mostrar os valores
const artigo = (pagina, papel) => pagina.getByRole('article').filter({ has: pagina.getByRole('heading', { name: new RegExp('^' + papel) }) });
const ficha = pagina => pagina.getByRole('article').filter({ hasText: 'Área da família' });
async function abrir(pagina, caminho, rota) {
  const leitura = pagina.waitForResponse(r => new URL(r.url()).pathname === rota && r.request().method() === 'GET', { timeout: 90000 });
  await pagina.goto(BASE + caminho);
  return (await leitura).status();
}
const tokens = [];
const guardar = url => { assert.ok(formato(url), 'endereço no formato da área'); tokens.push(url.split('#')[1]); return url; };
/**
 * Token conhecido ou qualquer sequência onde caiba um (43 ou mais caracteres base64url, mesmo colada a um prefixo). Cobre o
 * token que o servidor criou e o navegador nunca recebeu. A pasta do projeto sai antes: o nome dela também é longo.
 */
const SUSPEITA = /[A-Za-z0-9_-]{43,}/g;
const semPasta = texto => [process.cwd(), process.cwd().replaceAll('\\', '/'), pathToFileURL(process.cwd()).href]
  .reduce((a, p) => a.replaceAll(p, '.'), String(texto));
const limpar = texto => tokens.reduce((a, t) => a.replaceAll(t, '[oculto]'), semPasta(texto)).replace(SUSPEITA, '[oculto]');
const temToken = texto => tokens.some(t => texto.includes(t)) || semPasta(texto).search(SUSPEITA) >= 0;
/** Roda o cenário com o servidor no ar; passe ou falhe, confere toda a saída dele e grava só o resultado da conferência. */
async function cenario(chave, passos) {
  const servidor = await subir(chave);
  let falha;
  // O diagnóstico do Playwright pode citar o campo com o endereço: a falha também sai limpa.
  try { await passos(); } catch (e) { falha = limpar(e.stack ?? e); } finally { await parar(servidor); }
  const completa = await Promise.race([servidor.lido, espera(15000).then(() => false)]);
  const problema = !completa ? 'a saída do servidor não terminou de ser lida' : temToken(servidor.saida) ? 'há token na saída do servidor' : null;
  fs.writeFileSync(path.join(saida, `next-${chave ? 'ligada' : 'desligada'}.txt`),
    `linhas do servidor conferidas: ${servidor.saida.split('\n').length}\nresultado: ${problema ?? 'nenhum token'}\n`);
  if (falha) throw Error(falha + (problema ? '\nE ' + problema + '.' : ''));
  assert.ok(!problema, problema ?? '');
}

test('chave ligada: cartão na festa e na ficha, segundo responsável, link antigo, sem festa aberta e operador', () => cenario(true, async () => {
  const g = await entrar(ids.gestao);
  const p = g.pagina;
  try {
    // Festa: o contratante ainda não tem link; gerar mostra, copiar entrega o mesmo.
    assert.equal(await abrir(p, '/admin/festas/' + ids.semLink.festaId, doCliente(ids.semLink)), 200);
    const contratante = artigo(p, 'Contratante');
    await contratante.getByText('ainda não gerado').waitFor();
    await acionar(p, contratante.getByRole('button', { name: 'Gerar o link do cliente' }), doCliente(ids.semLink));
    await contratante.getByLabel(/^Link da área/).waitFor();
    const primeiro = guardar(await noCampo(contratante));
    await contratante.getByText('Funciona agora: festa de').waitFor();
    await contratante.scrollIntoViewIfNeeded();
    await foto(p, '1440-festa-link-do-cliente');
    await acionar(p, contratante.getByRole('button', { name: 'Copiar link', exact: true }), doCliente(ids.semLink));
    await contratante.getByText('Link copiado.').waitFor();
    igual(await ultimoCopiado(p), primeiro, 'copiar entrega o mesmo link');
    assert.equal(await contratante.getByLabel(/^Link da área/).count(), 0, 'copiado não fica na tela');
    await acionar(p, contratante.getByRole('button', { name: 'Copiar mensagem pronta' }), doCliente(ids.semLink));
    await contratante.getByText('Mensagem copiada.').waitFor();
    assert.ok((await ultimoCopiado(p)).startsWith('Olá! Este é o link da área da sua festa: ' + primeiro + '\n'), 'mensagem pronta com o link');
    assert.deepEqual((await semente.lerBanco(ids.empresa, ids.semLink.clienteId)).trilha.slice(-3),
      ['LINK_GERADO:PRIMEIRO_LINK:cliente', 'LINK_VISTO:COPIAR_LINK:cliente', 'LINK_VISTO:COPIAR_MENSAGEM:cliente']);

    // Segundo responsável: gerar, mostrar e copiar o mesmo link da festa dele.
    const segundo = artigo(p, 'Segundo responsável');
    await acionar(p, segundo.getByRole('button', { name: 'Gerar link', exact: true }), daFesta(ids.semLink));
    await segundo.getByLabel(/^Link da área/).waitFor();
    const doSegundo = guardar(await noCampo(segundo));
    await segundo.getByRole('button', { name: 'Esconder' }).click();
    assert.equal(await segundo.getByLabel(/^Link da área/).count(), 0);
    await acionar(p, segundo.getByRole('button', { name: 'Mostrar link' }), daFesta(ids.semLink));
    await segundo.getByLabel(/^Link da área/).waitFor();
    igual(await noCampo(segundo), doSegundo, 'mostrar devolve o mesmo link do segundo');
    await acionar(p, segundo.getByRole('button', { name: 'Copiar link', exact: true }), daFesta(ids.semLink));
    await segundo.getByText('Link copiado.').waitFor();
    igual(await ultimoCopiado(p), doSegundo, 'copiar entrega o mesmo link do segundo');

    // Ficha (outra aba): o mesmo link; gerar novo troca, e a festa aberta na primeira aba não fica com o velho.
    await acionar(p, contratante.getByRole('button', { name: 'Mostrar link' }), doCliente(ids.semLink));
    await contratante.getByLabel(/^Link da área/).waitFor();
    const f = await g.ctx.newPage();
    f.on('pageerror', () => g.erros.push('erro na ficha'));
    assert.equal(await abrir(f, '/clientes/' + ids.semLink.clienteId, doCliente(ids.semLink)), 200);
    const cartao = ficha(f);
    await cartao.getByRole('button', { name: 'Mostrar link' }).waitFor();
    assert.equal(await cartao.getByRole('link').getAttribute('href'), '/admin/festas/' + ids.semLink.festaId);
    await acionar(f, cartao.getByRole('button', { name: 'Mostrar link' }), doCliente(ids.semLink));
    await cartao.getByLabel(/^Link da área/).waitFor();
    igual(await noCampo(cartao), primeiro, 'a ficha mostra o mesmo link da festa');
    const troca = await gerarNovo(f, cartao, doCliente(ids.semLink));
    assert.match(troca.pergunta, /^O link atual deixa de funcionar\./);
    const novo = guardar(await campoCom(cartao, troca.data));
    assert.ok(novo !== primeiro, 'o link trocou');
    const banco = await semente.lerBanco(ids.empresa, ids.semLink.clienteId);
    assert.deepEqual(banco.links.map(l => l.ativo), [false, true]);
    igual(banco.links[0].hash.trim(), hashToken(primeiro.split('#')[1]), 'o revogado é o primeiro');
    igual(banco.links[1].hash.trim(), hashToken(novo.split('#')[1]), 'o ativo é o da tela');
    await foto(f, '1440-ficha-link-novo');
    // Primeira aba, ainda com o link velho na tela: copiar entrega o novo e o velho some.
    await acionar(p, contratante.getByRole('button', { name: 'Copiar link', exact: true }), doCliente(ids.semLink));
    await contratante.getByText('Link copiado.').waitFor();
    igual(await ultimoCopiado(p), novo, 'a aba antiga copia o link em vigor');
    assert.equal(await contratante.getByLabel(/^Link da área/).count(), 0, 'o endereço velho saiu da tela');

    // Link antigo: explica e só oferece gerar novo; depois volta a mostrar.
    assert.equal(await abrir(f, '/clientes/' + ids.antigo.clienteId, doCliente(ids.antigo)), 200);
    await cartao.getByText('Este link não pode mais ser mostrado.').waitFor();
    assert.deepEqual(await cartao.getByRole('button').allInnerTexts(), ['Gerar link novo']);
    await foto(f, '1440-ficha-link-antigo');
    await gerarNovo(f, cartao, doCliente(ids.antigo));
    await cartao.getByRole('button', { name: 'Mostrar link' }).waitFor();
    guardar(await noCampo(cartao));

    // Sem festa aberta: o texto explica, só gerar novo, e o novo não tem endereço a mostrar ainda.
    assert.equal(await abrir(f, '/clientes/' + ids.fechada.clienteId, doCliente(ids.fechada)), 200);
    await cartao.getByText('o link volta a funcionar quando houver uma nova festa').waitFor();
    assert.deepEqual(await cartao.getByRole('button').allInnerTexts(), ['Gerar link novo']);
    const semFesta = await gerarNovo(f, cartao, doCliente(ids.fechada));
    igual(semFesta.data.caminho, null, 'cliente sem festa aberta não recebe endereço');
    await cartao.getByText('Ele poderá ser copiado quando houver uma festa com a área aberta.').waitFor();
    assert.equal(await cartao.locator('input[readonly]').count(), 0);
    await foto(f, '1440-ficha-sem-festa-aberta');

    // Celular.
    const m = await g.ctx.newPage();
    await m.setViewportSize({ width: 375, height: 812 });
    await abrir(m, '/clientes/' + ids.semLink.clienteId, doCliente(ids.semLink));
    await ficha(m).getByRole('button', { name: 'Mostrar link' }).waitFor();
    // O atalho de ajuda (float) precisa estar na tela: era ao lado dele que a ficha encolhia.
    await m.locator('[data-ajuda-da-tela]').waitFor();
    assert.equal(await m.evaluate(() => document.documentElement.clientWidth - document.querySelector('main').getBoundingClientRect().width), 0, 'a ficha ocupa a largura da tela');
    await foto(m, '375-ficha');
    await abrir(m, '/admin/festas/' + ids.semLink.festaId, doCliente(ids.semLink));
    await artigo(m, 'Contratante').getByRole('button', { name: 'Mostrar link' }).waitFor();
    await foto(m, '375-festa');
    assert.equal(g.erros.length, 0, 'sem erro de página');
  } finally { await g.ctx.close(); }

  // Operador: o servidor recusa e a ficha não mostra a seção nem erro.
  const o = await entrar(ids.operador);
  try {
    assert.equal(await abrir(o.pagina, '/clientes/' + ids.semLink.clienteId, doCliente(ids.semLink)), 403);
    await o.pagina.getByText('Ana Sem Link').first().waitFor();
    await o.pagina.waitForTimeout(500);
    assert.equal(await ficha(o.pagina).count(), 0);
    assert.equal(o.erros.length, 0, 'sem erro de página');
  } finally { await o.ctx.close(); }
}));

test('chave desligada: a festa segue com o link por festa e a ficha não mostra a seção', () => cenario(false, async () => {
  const g = await entrar(ids.gestao);
  const p = g.pagina;
  try {
    assert.equal(await abrir(p, '/admin/festas/' + ids.antigo.festaId, doCliente(ids.antigo)), 200);
    const contratante = artigo(p, 'Contratante');
    await acionar(p, contratante.getByRole('button', { name: 'Gerar link', exact: true }), daFesta(ids.antigo));
    await p.getByText('aparece só agora').waitFor();
    await p.getByRole('button', { name: 'Copiar link', exact: true }).click();
    await p.getByText('Link copiado.').waitFor();
    guardar(await ultimoCopiado(p));
    assert.equal(await p.getByText('Link do cliente').count(), 0);
    await foto(p, '1440-festa-chave-desligada');
    assert.equal(await abrir(p, '/clientes/' + ids.antigo.clienteId, doCliente(ids.antigo)), 200);
    await p.getByText('Bia Link Antigo').first().waitFor();
    await p.waitForTimeout(500);
    assert.equal(await ficha(p).count(), 0);
    assert.equal(g.erros.length, 0, 'sem erro de página');
  } finally { await g.ctx.close(); }
}));
