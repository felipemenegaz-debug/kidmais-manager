/* eslint-disable @typescript-eslint/no-require-imports */
// Comprovante do sinal (plano r3.1, §7): roteiro de navegador LOCAL sobre o build de produção (`next start`), com as
// rotas /api simuladas no próprio navegador. Nada sai de 127.0.0.1 e o banco é um endereço inválido.
// O Painel é a página real /admin/dashboard com os números da vitrine (a prévia /preview-ux é estática no build).
// Cobre: envio pela família, prazo nos dois textos, revisão da Gestão (baixar e marcar conferido), alerta de arquivo
// repetido, comprovante de aceite antigo, selo no Painel, recontagem que falha depois do envio, a chave desligada na família e a
// Gestão sem a 145 instalada (`disponivel: false`). A chave desligada com a 145 instalada fica no roteiro com banco real
// (comprovante-sinal.navegador-real.cjs).
// Uso: npm run build && node --experimental-strip-types --test scripts/comprovante-sinal.navegador.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, before, after } = require('node:test');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const PORTA = 3428;
const origem = 'http://127.0.0.1:' + PORTA;
const saida = process.env.KIDMAIS_EVIDENCIA_DIR || '.local-ux/comprovante-sinal';
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const pedidoId = uuid(1), comprovanteRepetido = uuid(2), comprovanteAntigo = uuid(3), gestaoId = uuid(9), empresaId = uuid(8);
const H = 3_600_000;
let navegador, servidor, prazo, painel;

async function iniciarServidor() {
  if (servidor) return;
  assert(fs.existsSync('.next/BUILD_ID'), 'Faça o build de produção antes do roteiro.');
  assert(!fs.readdirSync('.').some(f => /^\.env(?:$|\.(?:production|local)(?:\.local)?$)/.test(f)), 'Use um clone sem configuração real.');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(path|systemroot|windir|temp|tmp|userprofile|appdata|localappdata|comspec|pathext)$/i.test(k)));
  servidor = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(PORTA)], {
    windowsHide: true, env: { ...env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', KIDMAIS_PREVIEW_UX: '1',
      DATABASE_URL: 'postgresql://local:local@127.0.0.1:1/sintetico' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  servidor.stderr.pipe(process.stderr);
  await new Promise((resolve, reject) => {
    const limite = setTimeout(() => reject(Error('Servidor local demorou para iniciar.')), 30000);
    servidor.once('exit', codigo => { clearTimeout(limite); reject(Error('Servidor encerrou com código ' + codigo)); });
    servidor.once('error', erro => { clearTimeout(limite); reject(erro); });
    servidor.stdout.on('data', dados => { if (dados.toString().includes('Ready')) { clearTimeout(limite); resolve(); } });
  });
}

before(async () => {
  fs.mkdirSync(saida, { recursive: true });
  prazo = await import(pathToFileURL(path.resolve('lib/pre-reserva/prazo-do-sinal.ts')).href);
  painel = (await import(pathToFileURL(path.resolve('lib/financeiro/vitrine.ts')).href)).painelVitrine;
  navegador = await chromium.launch({ channel: 'chrome', headless: true });
});
after(async () => {
  try { await navegador?.close(); }
  finally {
    if (servidor && servidor.exitCode === null && !servidor.signalCode) {
      const encerrado = once(servidor, 'exit');
      servidor.kill();
      await encerrado;
    }
  }
});

/** Contexto com rede presa a 127.0.0.1 e /api respondida pelo `rotas`; o resto (páginas, JS, CSS) vem do build. */
async function contexto(width, rotas) {
  const ctx = await navegador.newContext({ viewport: { width, height: width === 375 ? 812 : 960 }, serviceWorkers: 'block', acceptDownloads: true });
  const naoSimuladas = [];
  await ctx.route(/^https?:\/\//, async route => {
    const u = new URL(route.request().url());
    if (u.origin !== origem) return route.abort();
    if (!u.pathname.startsWith('/api/')) return route.continue();
    const resposta = await rotas(u, route.request());
    if (resposta) return route.fulfill(resposta);
    naoSimuladas.push(u.pathname);
    return route.fulfill({ status: 404, json: { ok: false, codigo: 'NAO_SIMULADA' } });
  });
  const pagina = await ctx.newPage();
  const erros = [];
  pagina.on('pageerror', e => erros.push(e.message));
  pagina.on('dialog', d => d.dismiss());
  return { ctx, pagina, erros, naoSimuladas };
}

async function foto(pagina, width, nome) {
  assert(await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'sem rolagem lateral: ' + nome);
  // O cartão esconde o excesso (overflow), então a rolagem da página não basta: nenhum texto, campo ou botão passa da borda.
  const cortados = await pagina.evaluate(() => [...document.querySelectorAll('p, label, input, button, a, h1, h2, h3, dt, dd, strong, span')]
    .filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > innerWidth + 1; })
    .map(e => e.tagName + ':' + (e.textContent || e.getAttribute('type') || '').trim().slice(0, 40)));
  assert.deepEqual(cortados, [], 'nada cortado na borda: ' + nome);
  await pagina.screenshot({ path: path.join(saida, width + '-' + nome + '.png'), fullPage: true });
}

const ok = data => ({ json: { ok: true, data } });

function pedidoDaFamilia(agora, aceitoEm, inicioEvento) {
  const aceite = { sequencia: 2, sinalCentavos: 50000, aceitoEm: aceitoEm.toISOString(), inicioEvento: inicioEvento.toISOString(),
    fimEvento: new Date(inicioEvento.getTime() + 4 * H).toISOString(), salao: 'Salão principal',
    recebedor: { nome: 'Buffet Aurora', cidade: 'São Paulo' }, termos: { versao: 'v1', texto: 'Termos de exemplo.' } };
  return {
    id: pedidoId, protocolo: 'KM-00000001', status: 'AGUARDANDO_CONTRATO',
    data: inicioEvento.toISOString().slice(0, 10), inicio: '16:00:00', fim: '20:00:00', unidade: 'Centro', salao: 'Salão principal',
    oferta: { disponivel: false, motivo: 'ACEITE_EXISTENTE' },
    preReserva: { aceite, aguardandoConferencia: true, novoAceiteNecessario: false, garantia: null, dinheiro: [], mensagemConferencia: null,
      prazoSinal: prazo.textoDoPrazo(prazo.prazoDoSinal(aceitoEm, inicioEvento), agora) },
  };
}

for (const width of [375, 1440]) test('família: prazo futuro, envio do comprovante e prazo passado em ' + width + ' px', async () => {
  await iniciarServidor();
  const agora = new Date();
  let pedido = pedidoDaFamilia(agora, new Date(agora.getTime() - H), new Date(agora.getTime() + 20 * 24 * H));
  const envios = [], corpos = [];
  const { ctx, pagina, erros, naoSimuladas } = await contexto(width, async (u, req) => {
    if (u.pathname === '/api/meu-pedido') return { json: { ok: true, data: { pedidos: [pedido], expiraEm: new Date(Date.now() + 30 * 60_000).toISOString() } }, headers: { Date: new Date().toUTCString() } };
    if (u.pathname === `/api/meu-pedido/${pedidoId}/comprovante`) {
      if (req.method() === 'POST') {
        corpos.push(req.postDataBuffer()?.toString('latin1') ?? '');
        envios.push({ enviadoEm: new Date().toISOString(), aceiteSequencia: 2 });
        return { status: 202, json: { ok: true, data: { recebido: true, mensagem: 'Comprovante recebido. O buffet confere no extrato e confirma o sinal.' } } };
      }
      return ok({ envios });
    }
    return null;
  });
  try {
    await pagina.goto(origem + '/meu-pedido');
    const blocoPrazo = pagina.locator('[data-bloco="prazo-do-sinal"]');
    await blocoPrazo.waitFor();
    const futuro = pedido.preReserva.prazoSinal;
    assert.equal(futuro.vencido, false);
    assert.equal(await blocoPrazo.innerText(), futuro.texto);
    assert.match(futuro.texto, /^Pague o sinal até \d{2}\/\d{2} às \d{2}:\d{2} e envie o comprovante aqui\./);
    await foto(pagina, width, 'familia-prazo-futuro');

    await pagina.getByLabel(/Envie o comprovante do Pix/).setInputFiles({ name: 'comprovante.pdf', mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n% comprovante de exemplo\n%%EOF\n') });
    await pagina.getByRole('button', { name: 'Enviar comprovante', exact: true }).click();
    await pagina.getByRole('status').filter({ hasText: 'Comprovante recebido.' }).waitFor();
    assert.equal(corpos.length, 1);
    for (const campo of ['arquivo', 'aceiteSequencia', 'chaveIdempotencia']) assert.match(corpos[0], new RegExp(`name="${campo}"`), campo);
    assert.match(corpos[0], /name="aceiteSequencia"\r\n\r\n2\r\n/);
    await foto(pagina, width, 'familia-enviado');

    // Aceite feito ontem para uma festa daqui a 30 h: o prazo (início − 24 h ou aceite + 24 h) já passou.
    pedido = pedidoDaFamilia(agora, new Date(agora.getTime() - 30 * H), new Date(agora.getTime() + 30 * H));
    assert.equal(pedido.preReserva.prazoSinal.vencido, true);
    await pagina.reload();
    await blocoPrazo.waitFor();
    assert.equal(await blocoPrazo.innerText(), prazo.TEXTO_PRAZO_PASSADO);
    assert.equal(await pagina.getByText('Você já enviou 1 comprovante para esta oferta.').count(), 1);
    await foto(pagina, width, 'familia-prazo-passado');
    assert.deepEqual(erros, []);
    assert.deepEqual(naoSimuladas.filter(p => p.includes('comprovante')), []);
  } finally { await ctx.close(); }
});

test('família: a recontagem falha depois do 202 e o recibo continua na tela', async () => {
  await iniciarServidor();
  const agora = new Date();
  const pedido = pedidoDaFamilia(agora, new Date(agora.getTime() - H), new Date(agora.getTime() + 20 * 24 * H));
  let enviado = false;
  const { ctx, pagina, erros } = await contexto(375, async (u, req) => {
    if (u.pathname === '/api/meu-pedido') return { json: { ok: true, data: { pedidos: [pedido], expiraEm: new Date(Date.now() + 30 * 60_000).toISOString() } }, headers: { Date: new Date().toUTCString() } };
    if (u.pathname === `/api/meu-pedido/${pedidoId}/comprovante`) {
      if (req.method() === 'POST') { enviado = true; return { status: 202, json: { ok: true, data: { recebido: true } } }; }
      return enviado ? { status: 503, json: { ok: false, codigo: 'PRE_RESERVA_INDISPONIVEL' } } : ok({ envios: [] });
    }
    return null;
  });
  try {
    await pagina.goto(origem + '/meu-pedido');
    await pagina.getByLabel(/Envie o comprovante do Pix/).setInputFiles({ name: 'comprovante.pdf', mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
    const recontagem = pagina.waitForResponse(r => r.url().endsWith('/comprovante') && r.request().method() === 'GET' && r.status() === 503);
    await pagina.getByRole('button', { name: 'Enviar comprovante', exact: true }).click();
    await recontagem;
    await pagina.waitForTimeout(300);
    await pagina.getByRole('status').filter({ hasText: 'Comprovante recebido.' }).waitFor();
    assert.equal(await pagina.locator('[data-bloco="enviar-comprovante"]').count(), 1);
    await foto(pagina, 375, 'familia-recontagem-falhou');
    assert.deepEqual(erros, []);
  } finally { await ctx.close(); }
});

test('família com a chave desligada: sem bloco de envio e sem prazo', async () => {
  await iniciarServidor();
  const agora = new Date();
  const pedido = pedidoDaFamilia(agora, new Date(agora.getTime() - H), new Date(agora.getTime() + 20 * 24 * H));
  const { ctx, pagina, erros } = await contexto(375, async u => {
    if (u.pathname === '/api/meu-pedido') return { json: { ok: true, data: { pedidos: [pedido], expiraEm: new Date(Date.now() + 30 * 60_000).toISOString() } }, headers: { Date: new Date().toUTCString() } };
    if (u.pathname === `/api/meu-pedido/${pedidoId}/comprovante`) return { status: 404, json: { ok: false, codigo: 'NAO_ENCONTRADA' } };
    return null;
  });
  try {
    await pagina.goto(origem + '/meu-pedido');
    await pagina.getByText('Aceite registrado. Aguardando conferência do sinal.').waitFor();
    await pagina.waitForLoadState('networkidle');
    assert.equal(await pagina.locator('[data-bloco="enviar-comprovante"]').count(), 0);
    assert.equal(await pagina.locator('[data-bloco="prazo-do-sinal"]').count(), 0);
    await foto(pagina, 375, 'familia-chave-desligada');
    assert.deepEqual(erros, []);
  } finally { await ctx.close(); }
});

function revisao() {
  return {
    fechamento: { id: pedidoId, status: 'AGUARDANDO_CONTRATO', clienteId: uuid(5), dataEvento: '2099-09-30', horarioInicio: '16:00:00',
      horarioFim: '20:00:00', convidados: 70, temaFesta: 'Fundo do mar', formaPagamentoPretendida: 'PIX', valorTabela: 9800,
      valorNegociado: 9800, valorAprovado: null },
    aprovacoes: [],
    preReserva: { sequencia: 2, sinalCentavos: 50000, aceitoEm: new Date(Date.now() - 2 * H).toISOString(), inicio: '2099-09-30T19:00:00.000Z',
      fim: '2099-09-30T23:00:00.000Z', unidade: 'Centro', salao: 'Salão principal', recebedor: 'Buffet Aurora', garantiaAte: null, garantia: null, destinos: [] },
  };
}

const sessaoGestao = ok({ usuarioId: gestaoId, sessaoId: 'local', nome: 'Gestão', papel: 'REPRESENTANTE_AUTORIZADO',
  contexto: { empresaAtual: { id: empresaId, nome: 'Buffet Aurora', papel: 'REPRESENTANTE_AUTORIZADO' }, empresas: [], gestaoNaEmpresa: true, selecaoNecessaria: false },
  csrf: 'simulado' });

for (const width of [375, 1440]) test('Gestão: selo no Painel, revisão com alertas, baixar e marcar conferido em ' + width + ' px', async () => {
  await iniciarServidor();
  const base = `/api/admin/fechamentos/${pedidoId}/comprovantes`;
  const enviadoEm = new Date(Date.now() - 3 * H).toISOString();
  const conferidos = new Set(), marcacoes = [], downloads = [];
  const lista = () => ok({ disponivel: true, aceiteAtual: 2, frase: 'Confira no extrato do banco antes de confirmar', comprovantes: [
    { id: comprovanteRepetido, enviadoEm, aceiteSequencia: 2, tipo: 'application/pdf', tamanho: 48_000, alertas: ['ARQUIVO_REPETIDO'],
      conferidoEm: conferidos.has(comprovanteRepetido) ? new Date().toISOString() : null, conferidoPor: conferidos.has(comprovanteRepetido) ? 'Gestão' : null },
    { id: comprovanteAntigo, enviadoEm, aceiteSequencia: 1, tipo: 'image/png', tamanho: 2_400_000, alertas: ['OFERTA_ANTERIOR'], conferidoEm: null, conferidoPor: null },
  ] });
  const { ctx, pagina, erros } = await contexto(width, async (u, req) => {
    switch (u.pathname) {
      case '/api/admin/autenticacao': return sessaoGestao;
      case '/api/admin/dashboard': return ok(painel);
      case '/api/admin/pre-reserva/sinais-aguardando': return ok([{ fechamentoId: pedidoId, cliente: 'Cliente Exemplo', desde: enviadoEm, comprovantes: 2 }]);
      case `/api/admin/fechamentos/${pedidoId}/revisao`: return ok(revisao());
      case base: return lista();
      case `${base}/${comprovanteRepetido}/arquivo`:
        downloads.push(u.pathname);
        return { status: 200, body: Buffer.from('%PDF-1.4\n%%EOF\n'), headers: { 'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="comprovante-aceite-2.pdf"', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' } };
      case `${base}/${comprovanteRepetido}/conferido`:
        assert.equal(req.method(), 'POST');
        marcacoes.push(u.pathname);
        conferidos.add(comprovanteRepetido);
        return ok({ marcado: true });
      default: return null;
    }
  });
  try {
    await pagina.goto(origem + '/admin/dashboard');
    const selo = pagina.getByRole('link').filter({ hasText: 'Sinal aguardando conferência' });
    await selo.waitFor();
    assert.equal(await selo.getAttribute('href'), `/admin/fechamentos/${pedidoId}/revisao`);
    assert.match(await selo.innerText(), /Cliente Exemplo · 2 comprovantes/);
    await selo.scrollIntoViewIfNeeded();
    await foto(pagina, width, 'gestao-painel-selo');

    await pagina.goto(origem + `/admin/fechamentos/${pedidoId}/revisao`);
    const bloco = pagina.locator('[data-bloco="comprovantes-do-sinal"]');
    await bloco.waitFor();
    assert.equal(await bloco.getByRole('note').filter({ hasText: 'Arquivo repetido.' }).count(), 1);
    assert.equal(await bloco.getByRole('note').filter({ hasText: 'Oferta anterior.' }).count(), 1);
    assert.match(await bloco.innerText(), /Aceite nº 1/);
    assert.match(await bloco.innerText(), /Confira no extrato do banco antes de confirmar/);
    await bloco.scrollIntoViewIfNeeded();
    await foto(pagina, width, 'gestao-revisao-alertas');

    const primeiro = bloco.getByRole('listitem').first();
    const [download] = await Promise.all([pagina.waitForEvent('download'), primeiro.getByRole('button', { name: 'Baixar comprovante' }).click()]);
    assert.equal(download.suggestedFilename(), 'comprovante-aceite-2.pdf');
    assert.deepEqual(downloads.length, 1);
    await primeiro.getByRole('button', { name: 'Marcar como conferido' }).click();
    await primeiro.getByText(/^Marcado como conferido por Gestão em /).waitFor();
    assert.equal(await primeiro.getByRole('button', { name: 'Marcar como conferido' }).count(), 0);
    assert.equal(marcacoes.length, 1);
    // A marcação não preenche nem envia o formulário de confirmação do sinal.
    assert.equal(await pagina.getByRole('status').filter({ hasText: /Sinal confirmado/ }).count(), 0);
    await foto(pagina, width, 'gestao-revisao-conferido');
    assert.deepEqual(erros, []);
  } finally { await ctx.close(); }
});

test('Gestão sem a 145 instalada (disponivel: false): sem selo e sem bloco de comprovantes; a revisão segue como hoje', async () => {
  await iniciarServidor();
  const { ctx, pagina, erros } = await contexto(1440, async u => {
    switch (u.pathname) {
      case '/api/admin/autenticacao': return sessaoGestao;
      case '/api/admin/dashboard': return ok(painel);
      case '/api/admin/pre-reserva/sinais-aguardando': return ok([]);
      case `/api/admin/fechamentos/${pedidoId}/revisao`: return ok(revisao());
      case `/api/admin/fechamentos/${pedidoId}/comprovantes`: return ok({ disponivel: false });
      default: return null;
    }
  });
  try {
    await pagina.goto(origem + '/admin/dashboard');
    await pagina.getByRole('heading', { name: 'Precisa de atenção' }).waitFor();
    await pagina.waitForLoadState('networkidle');
    assert.equal(await pagina.getByText('Sinal aguardando conferência').count(), 0);
    await pagina.goto(origem + `/admin/fechamentos/${pedidoId}/revisao`);
    await pagina.getByRole('heading', { name: 'Revisar condição comercial' }).waitFor();
    await pagina.getByText('Cliente e festa').waitFor();
    await pagina.waitForLoadState('networkidle');
    assert.equal(await pagina.locator('[data-bloco="comprovantes-do-sinal"]').count(), 0);
    await foto(pagina, 1440, 'gestao-sem-145');
    assert.deepEqual(erros, []);
  } finally { await ctx.close(); }
});
