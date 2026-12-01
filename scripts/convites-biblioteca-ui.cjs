/* eslint-disable @typescript-eslint/no-require-imports */
// Somente servidor local, respostas sintéticas e imagens públicas da biblioteca.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), sharp = require('sharp');
const base = process.env.CONVITES_TEST_URL || 'http://127.0.0.1:3059';
assert(['localhost', '127.0.0.1'].includes(new URL(base).hostname));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const out = path.resolve('.local-convites-qa/biblioteca'); fs.mkdirSync(out, { recursive: true });
(async () => {
  const foto = await sharp({ create: { width: 240, height: 180, channels: 3, background: '#e6aa94' } }).png().toBuffer();
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const admin of [true, false]) {
      const contexto = { empresas: [{ id: id(2), nome: 'Buffet Teste', papel: 'REPRESENTANTE_AUTORIZADO' }], empresaAtual: { id: id(2), nome: 'Buffet Teste' }, gestaoNaEmpresa: true, plataforma: false, desenvolvedor: false, selecaoNecessaria: false };
      const dados = { conteudo: { tema: 'celebrar', nome: 'Lucas', idade: '5 anos', mensagem: 'Venha comemorar comigo!', data: '2027-04-20', horario: '15:00', local: 'Buffet KidMais', endereco: 'Asa Norte · Brasília', arteId: null, confirmarPresenca: true }, revisao: 1, publicado: false, desatualizado: false, linkPublico: `/convite/${'p'.repeat(43)}`, clienteHabilitado: true, disponiveis: 0, iaDisponivel: false, cotas: { festa: 0, festaUsado: 0, cliente: 0, clienteUsado: 0, empresa: 0, empresaUsado: 0 }, artes: [], respostas: [], familias: [], historico: [] };
      let publicado; const comandos = [], erros = [];
      const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
      await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== new URL(base).origin && !['data:', 'blob:'].includes(url.protocol)) return route.abort();
        if (!url.pathname.startsWith('/api/')) return route.continue();
        let data;
        if (url.pathname === '/api/admin/autenticacao') data = { usuarioId: id(3), sessaoId: id(4), csrf: 'csrf-teste', nome: 'Teste', contexto, comercial: null };
        else if (url.pathname === '/api/admin/configuracoes/perfil-empresa/logo') data = { logoDataUrl: null };
        else if (url.pathname === `/api/convites/publico/${'p'.repeat(43)}`) {
          if (url.searchParams.has('arte')) return route.fulfill({ contentType: 'image/png', body: foto });
          data = { conteudo: publicado };
        }
        else if (['/api/admin/convites', '/api/convites/cliente'].includes(url.pathname)) {
          if (request.method() === 'POST') {
            const b = request.postDataJSON(); comandos.push(b);
            assert(['salvar', 'publicar', 'upload'].includes(b.acao), 'Nenhuma geração paga');
            if (b.acao === 'upload') {
              dados.artes.push({ id: id(10), origem: 'UPLOAD', url: `data:image/png;base64,${foto.toString('base64')}` });
              data = { arteId: id(10) };
            } else {
              dados.conteudo = b.conteudo; dados.revisao++;
              if (b.acao === 'publicar') { publicado = structuredClone(b.conteudo); dados.publicado = true; }
              data = { salvo: true };
            }
          } else data = dados;
        } else { erros.push(`API inesperada: ${url.pathname}`); return route.abort(); }
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, data }) });
      });
      const page = await context.newPage(); page.on('pageerror', e => erros.push(e.message));
      const url = admin ? `${base}/admin/festas/${id(1)}/convite` : `${base}/convites/criar#${'a'.repeat(43)}`;
      await page.goto(url); await page.getByLabel('Nome do aniversariante', { exact: true }).waitFor();
      if (admin) {
        await page.getByRole('button', { name: 'Crie uma arte com IA', exact: true }).click();
        assert(await page.getByRole('textbox', { name: 'Descreva a arte do convite' }).isVisible());
        assert.equal(comandos.length, 0, 'Abrir IA não gera nem salva');
      }
      await page.getByLabel('Nome do aniversariante', { exact: true }).fill('Rascunho preservado');
      await page.getByRole('button', { name: 'Bases neutras', exact: true }).click();
      assert.equal(await page.getByRole('button', { name: /^Planetas/ }).count(), 0);
      assert.equal(await page.getByRole('button', { name: /Base neutra · vários temas/ }).count(), 8);
      await page.getByRole('button', { name: 'Temas', exact: true }).click();
      assert.equal(await page.getByRole('button', { name: /^Planetas/ }).count(), 1);
      assert.equal(await page.getByRole('button', { name: /Base neutra · vários temas/ }).count(), 0);
      assert.equal(await page.getByLabel('Nome do aniversariante', { exact: true }).inputValue(), 'Rascunho preservado');
      assert.equal(comandos.length, 0, 'Filtrar não salva nem altera o convite');
      await page.getByRole('button', { name: 'Com foto', exact: true }).click();
      assert.equal(await page.getByRole('button', { name: /Sua foto em destaque/ }).count(), 3);
      assert.equal(await page.getByRole('button', { name: /Base neutra · vários temas/ }).count(), 0);
      await page.getByRole('button', { name: 'Todos', exact: true }).click();
      await page.getByLabel('Nome do aniversariante', { exact: true }).fill('Lucas');
      for (const [tema, nome] of [['planetas', 'Planetas'], ['arco', 'Arco clássico'], ['ondulada', 'Moldura ondulada'], ['aquarela', 'Aquarela suave'], ['degrade', 'Degradê delicado'], ['geometrica', 'Moldura geométrica'], ['botanica', 'Folhagem delicada'], ['confete', 'Confetes suaves'], ['estrelas', 'Céu de estrelas']]) {
        await page.getByRole('button', { name: new RegExp(`^${nome}`) }).click();
        const preview = page.getByRole('article', { name: 'Prévia do convite' });
        await preview.locator('svg').waitFor();
        assert.equal(await preview.locator('svg text').filter({ hasText: 'Lucas' }).count(), 1);
        await page.getByRole('button', { name: 'Salvar rascunho', exact: true }).click();
        await page.getByRole('status').filter({ hasText: 'Rascunho salvo' }).waitFor();
        assert.equal(dados.conteudo.tema, tema);
        await page.reload(); await page.getByLabel('Nome do aniversariante', { exact: true }).waitFor();
        assert.equal(await page.getByRole('button', { name: new RegExp(`^${nome}`) }).getAttribute('aria-pressed'), 'true');
        const downloaded = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Baixar imagem', exact: true }).click();
        const png = path.join(out, `${admin ? 'buffet' : 'cliente'}-${tema}.png`);
        await (await downloaded).saveAs(png);
        const meta = await sharp(png).metadata(); assert.equal(meta.width, 1080); assert.equal(meta.height, 1800);
        await preview.screenshot({ path: path.join(out, `preview-${admin ? 'buffet' : 'cliente'}-${tema}.png`) });
      }
      await page.locator('input[type="file"]').setInputFiles({ name: 'foto-teste.png', mimeType: 'image/png', buffer: foto });
      await page.getByRole('button', { name: 'Remover imagem do convite', exact: true }).waitFor();
      await page.getByRole('button', { name: /^Arco clássico/ }).click();
      const fundoPreview = page.getByRole('article', { name: 'Prévia do convite' });
      assert.equal(await fundoPreview.locator('svg').getAttribute('viewBox'), '0 0 1080 1440');
      assert.equal(await fundoPreview.locator('svg image').getAttribute('preserveAspectRatio'), 'xMidYMid slice');
      assert.equal(await fundoPreview.locator('svg path').count(), 0, 'Sem moldura adicional');
      const fundoDownload = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Baixar imagem', exact: true }).click();
      const fundoPng = path.join(out, `fundo-${admin ? 'buffet' : 'cliente'}.png`);
      await (await fundoDownload).saveAs(fundoPng);
      const fundoMeta = await sharp(fundoPng).metadata();
      assert.equal(fundoMeta.width, 1080); assert.equal(fundoMeta.height, 1440);
      const fundoPixel = await sharp(fundoPng).extract({ left: 10, top: 10, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
      assert.deepEqual([...fundoPixel], [230, 170, 148], 'A imagem chega às bordas do PNG');
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1100 });
        await fundoPreview.screenshot({ path: path.join(out, `fundo-${admin ? 'buffet' : 'cliente'}-${width}.png`) });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      await page.setViewportSize({ width: 1440, height: 1100 });
      await page.getByRole('button', { name: 'Publicar convite', exact: true }).click();
      await page.getByRole('status').filter({ hasText: 'Convite publicado' }).waitFor();
      const publicoFundo = await context.newPage(); await publicoFundo.goto(`${base}${dados.linkPublico}`);
      await publicoFundo.getByRole('article').locator('svg image').waitFor();
      assert.equal(await publicoFundo.getByRole('article').locator('svg').getAttribute('viewBox'), '0 0 1080 1440');
      await publicoFundo.close();
      await page.getByRole('button', { name: 'Imagem no topo', exact: true }).click();
      assert.equal(await fundoPreview.locator('svg').getAttribute('viewBox'), '0 0 1080 1800');
      await page.getByRole('button', { name: 'Salvar rascunho', exact: true }).click();
      await page.getByRole('status').filter({ hasText: 'Rascunho salvo' }).waitFor();
      await page.reload(); await page.getByRole('button', { name: 'Imagem no topo', exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Imagem no topo', exact: true }).getAttribute('aria-pressed'), 'true');
      const topoDownload = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Baixar imagem', exact: true }).click();
      const topoPng = path.join(out, 'topo-' + (admin ? 'buffet' : 'cliente') + '.png');
      await (await topoDownload).saveAs(topoPng);
      assert.equal((await sharp(topoPng).metadata()).height, 1800);
      await page.getByRole('button', { name: 'Publicar convite', exact: true }).click();
      await page.getByRole('status').filter({ hasText: 'Convite publicado' }).waitFor();
      const publicoTopo = await context.newPage(); await publicoTopo.goto(base + dados.linkPublico);
      await publicoTopo.getByRole('article').locator('svg image').waitFor();
      assert.equal(await publicoTopo.getByRole('article').locator('svg').getAttribute('viewBox'), '0 0 1080 1800');
      await publicoTopo.close();
      await page.getByRole('button', { name: 'Imagem como fundo', exact: true }).click();
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1100 });
        await page.screenshot({path:path.join(out, 'posicao-' + (admin ? 'buffet' : 'cliente') + '-' + width + '.png'),fullPage:true});
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
      await page.setViewportSize({width:1440,height:1100});
      for (const [tema, nome] of [['foto_arco', 'Foto com arco'], ['foto_aquarela', 'Foto com aquarela'], ['foto_degrade', 'Foto com degradê']]) {
        await page.getByRole('button', { name: new RegExp(`^${nome}`) }).click();
        const preview = page.getByRole('article', { name: 'Prévia do convite' });
        assert.equal(await preview.locator('svg image').count(), 1, 'Trocar modelo mantém foto');
        await page.getByRole('button', { name: 'Salvar rascunho', exact: true }).click();
        await page.getByRole('status').filter({ hasText: 'Rascunho salvo' }).waitFor();
        await page.reload(); await preview.locator('svg image').waitFor();
        assert.equal(dados.conteudo.tema, tema); assert.equal(dados.conteudo.arteId, id(10));
        const download = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Baixar imagem', exact: true }).click();
        const png = path.join(out, `${admin ? 'buffet' : 'cliente'}-${tema}.png`);
        await (await download).saveAs(png);
        const meta = await sharp(png).metadata(); assert.equal(meta.width, 1080); assert.equal(meta.height, 1800);
        const pixel = await sharp(png).extract({ left: 540, top: 520, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
        assert.deepEqual([...pixel], [230, 170, 148], 'PNG inclui a foto enviada');
        await page.getByRole('button', { name: 'Publicar convite', exact: true }).click();
        await page.getByRole('status').filter({ hasText: 'Convite publicado' }).waitFor();
        const publicaFoto = await context.newPage(); await publicaFoto.goto(`${base}${dados.linkPublico}`);
        await publicaFoto.getByRole('heading', { name: 'Confirme sua presença' }).waitFor();
        assert.equal(await publicaFoto.locator('main').getAttribute('data-tema'), tema);
        await publicaFoto.getByRole('article').locator('svg image').waitFor();
        await publicaFoto.close();
      }
      assert.equal(await page.getByRole('article', { name: 'Prévia do convite' }).locator('svg image').count(), 1);
      const comFoto = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Baixar imagem', exact: true }).click();
      await (await comFoto).saveAs(path.join(out, `com-foto-${admin ? 'buffet' : 'cliente'}.png`));
      await page.getByRole('button', { name: 'Remover imagem do convite', exact: true }).click();
      assert.equal(await page.getByRole('article', { name: 'Prévia do convite' }).locator('svg image').count(), 0);
      await page.getByLabel('Nome do aniversariante', { exact: true }).fill('Maria Eduarda Aparecida de Albuquerque e Vasconcelos');
      await page.getByRole('textbox', { name: /^Mensagem/ }).fill('Venha comemorar com a nossa família! '.repeat(11));
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      await page.getByRole('article', { name: 'Prévia do convite' }).screenshot({ path: path.join(out, `longo-${admin ? 'buffet' : 'cliente'}.png`) });
      await page.getByRole('button', { name: 'Publicar convite', exact: true }).click();
      await page.getByRole('status').filter({ hasText: 'Convite publicado' }).waitFor();
      const publica = await context.newPage(); await publica.goto(`${base}${dados.linkPublico}`);
      await publica.getByRole('heading', { name: 'Confirme sua presença' }).waitFor();
      assert.equal(await publica.locator('main').getAttribute('data-tema'), 'foto_degrade');
      assert((await publica.getByRole('article', { name: 'Prévia do convite' }).textContent()).includes('Maria Eduarda'));
      await publica.setViewportSize({ width: 390, height: 844 });
      assert(await publica.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert(comandos.every(c => ['salvar', 'publicar', 'upload'].includes(c.acao)));
      assert.equal(dados.disponiveis, 0); assert.deepEqual(erros, []);
      await context.close();
    }
    console.log('PASS biblioteca: buffet/cliente, doze modelos, fundo/topo persistido e PNG, filtros preservam edição, salvar/reabrir, foto no PNG e na publicação, remoção, textos longos, celular e RSVP; nenhum crédito consumido.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
