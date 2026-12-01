/* eslint-disable @typescript-eslint/no-require-imports */
// Conferência local com a vitrine existente; bloqueia APIs e origens externas.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'C:/Users/Glass/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

const raiz = path.resolve(__dirname, '../../..');
const base = 'http://localhost:3694';
const keep = ['PATH', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'NUMBER_OF_PROCESSORS', 'OS', 'PROCESSOR_ARCHITECTURE', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData'];
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => keep.some(name => name.toLowerCase() === key.toLowerCase())));
Object.assign(env, { NEXT_TELEMETRY_DISABLED: '1', KIDMAIS_PREVIEW_UX: '1' });
const fd = fs.openSync(path.join(__dirname, 'servidor.log'), 'w');
const servidor = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', 'localhost', '--port', '3694'], { cwd: raiz, env, stdio: ['ignore', fd, fd], windowsHide: true });
const encerrado = new Promise(resolve => servidor.once('close', resolve));
const normalizar = valor => valor.replace(/\s+/g, ' ').trim();
let navegador;
const resultados = [];
const bloqueadas = [];
const erros = [];

async function campo(cartao, rotulo, esperado) {
  const par = cartao.locator('dl > div').filter({ has: cartao.page().locator('dt', { hasText: new RegExp(`^${rotulo}$`) }) });
  assert.equal(await par.count(), 1, rotulo);
  assert.equal(normalizar(await par.locator('dd').innerText()), esperado, rotulo);
  assert(await par.locator('dd').isVisible(), `${rotulo} visível`);
}

async function main() {
  let pronto = false;
  for (let tentativa = 0; tentativa < 60; tentativa++) {
    if (servidor.exitCode !== null) throw new Error('Servidor encerrou antes de ficar pronto');
    try {
      const resposta = await fetch(`${base}/preview-ux/financeiro?tela=receber`);
      if (resposta.ok) { pronto = true; break; }
    } catch { /* servidor ainda iniciando */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert(pronto, 'Servidor local pronto');
  navegador = await chromium.launch({ channel: 'msedge', headless: true });
  const contexto = await navegador.newContext();
  await contexto.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== base || url.pathname.startsWith('/api/')) {
      bloqueadas.push(`${route.request().method()} ${url.origin}${url.pathname}`);
      return route.abort();
    }
    return route.continue();
  });
  const pagina = await contexto.newPage();
  pagina.on('pageerror', erro => erros.push(erro.message));
  const tabelas = {};
  for (const largura of [1280, 400, 320]) {
    await pagina.setViewportSize({ width: largura, height: 900 });
    for (const tela of ['receber', 'pagar', 'fluxo']) {
      await pagina.goto(`${base}/preview-ux/financeiro?tela=${tela}`, { waitUntil: 'networkidle' });
      await pagina.getByRole('heading', { level: 1 }).waitFor();
      assert(await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${tela}/${largura}: sem rolagem horizontal`);
      const tabela = pagina.locator('main table');
      const cartoes = pagina.locator('main article').filter({ has: pagina.locator('dl') });
      if (largura > 800) {
        assert(await tabela.isVisible(), `${tela}: tabela desktop`);
        assert(!(await cartoes.first().isVisible()), `${tela}: cartões ocultos no desktop`);
        tabelas[tela] = await tabela.locator('tbody tr').evaluateAll(linhas => linhas.map(linha => Array.from(linha.querySelectorAll('td')).slice(0, -1).map(celula => celula.textContent.replace(/\s+/g, ' ').trim())));
      } else {
        assert(!(await tabela.isVisible()), `${tela}: tabela oculta no celular`);
        assert(await cartoes.first().isVisible(), `${tela}: cartões visíveis`);
        const valores = await cartoes.evaluateAll(cards => cards.map(card => Array.from(card.querySelectorAll('dd')).map(dd => dd.textContent.replace(/\s+/g, ' ').trim())));
        assert.deepEqual(valores, tabelas[tela], `${tela}: nenhum dado da tabela perdido no celular`);
        if (tela === 'receber') {
          const parcial = cartoes.filter({ hasText: 'Parcialmente pago' });
          await campo(parcial, 'Vencimento', '2026-03-28');
          await campo(parcial, 'Valor', 'R$ 15.000,00');
          await campo(parcial, 'Saldo', 'R$ 10.000,00');
        }
        if (tela === 'pagar') {
          await campo(cartoes.first(), 'Vencimento', '2026-03-10');
          await campo(cartoes.first(), 'Valor', 'R$ 8.000,00');
          await campo(cartoes.first(), 'Saldo', 'R$ 8.000,00');
        }
        if (tela === 'fluxo') {
          await campo(cartoes.first(), 'Entrada', 'R$ 20.000,00');
          await campo(cartoes.first(), 'Saldo', 'R$ 35.000,00');
          await campo(cartoes.nth(1), 'Saída', 'R$ 8.000,00');
          await campo(cartoes.nth(1), 'Saldo', '—');
        }
      }
      if (largura !== 320) await pagina.screenshot({ path: path.join(__dirname, `${tela}-${largura}.png`), fullPage: true });
      resultados.push({ tela, largura, resultado: 'PASS' });
    }
  }
  await pagina.setViewportSize({ width: 400, height: 900 });
  await pagina.goto(`${base}/preview-ux/financeiro?tela=receber`, { waitUntil: 'networkidle' });
  await pagina.getByRole('button', { name: 'A receber', exact: true }).click();
  const parcial = pagina.locator('main article').filter({ has: pagina.locator('dl'), hasText: 'Parcialmente pago' });
  await campo(parcial, 'Saldo', 'R$ 10.000,00');
  await parcial.screenshot({ path: path.join(__dirname, 'receber-parcial-400.png') });
  await parcial.getByRole('button', { name: 'Registrar', exact: true }).click();
  assert.equal(await pagina.getByLabel('Valor recebido', { exact: true }).inputValue(), '10000.00');
  await pagina.getByRole('button', { name: 'Voltar', exact: true }).click();
  resultados.push({ tela: 'receber', largura: 400, resultado: 'PASS', detalhe: 'Filtro parcial e abertura/cancelamento do formulário preservam saldo; nenhuma confirmação de pagamento.' });
  assert.deepEqual(erros, [], 'Sem erros JavaScript');
  assert.deepEqual(bloqueadas, [], 'Vitrine não tentou acessar APIs nem origens externas');
  fs.writeFileSync(path.join(__dirname, 'resultado-ui.json'), JSON.stringify({ instanteUTC: new Date().toISOString(), runtime: process.version, resultados, erros, bloqueadas }, null, 2) + '\n');
  console.log(`PASS: ${resultados.length} conferências; desktop, 400 e 320 px; dados sintéticos; sem APIs, banco ou envio.`);
}

main().catch(erro => { console.error(erro); process.exitCode = 1; }).finally(async () => {
  if (navegador) await navegador.close();
  servidor.kill();
  await encerrado;
  fs.closeSync(fd);
});
