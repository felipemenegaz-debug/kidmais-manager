/* eslint-disable @typescript-eslint/no-require-imports */
/** E2E opt-in da agenda do cliente com pacote e horário na mesma tela (28/12/2026), com PostgreSQL DESCARTÁVEL e dados
 * sintéticos (modelo 185). Restaura SOMENTE o banco sintético do runner. Nenhum .env, banco real, e-mail, provedor ou
 * serviço Render. Execute com os três KIDMAIS_* de autorização do descartável, KIDMAIS_PLAYWRIGHT_MODULE e Chrome.
 * KIDMAIS_AGENDA_UI_MODO=start usa o build de produção já gerado (.next); sem ele, next dev.
 *
 * Endereço atual (catálogo Kidmais): Primeiro horário 11:00, Noite 17:00, Noite 2 18:00 (±90) e Noite 3 19:00; o
 * Essencial não é vendido na Noite. Buffet com três salões: a etapa de salões entre a agenda e os extras.
 *   - quinta com 60 convidados: Essencial às 11:00 e 18:00, nunca às 17:00; todo horário mostrado é aceito pela cotação
 *     com o MESMO preço do cartão; pacote + horário → orçamento direto nos extras; voltar mantém data, pacote e início;
 *   - pacote que mudou entre a agenda e o orçamento: nada avança em silêncio;
 *   - endereço antigo sem pacote abre a etapa Pacote; endereço com início que pertence a outro horário volta para a agenda;
 *   - cadastro com dois horários e a Noite (17:00) até as 19:00: 17:00, 18:00 e 19:00 à venda, com o orçamento aceitando;
 *   - /saloes recebe o pacote (só os salões em que ele é vendido) e o leva ao orçamento;
 *   - selo do dia e cartões com o Pix à vista somado: até 25% na quinta, até 10% no sábado, sem cobrir o número do dia;
 *   - teclado, 390 px, sem rolagem lateral.
 */
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const receita = require('./regressao-v1-postgres-receita.cjs');

const PORTA_WEB = 3187;
const producao = process.env.KIDMAIS_AGENDA_UI_MODO === 'start';
const MODELO = '185';

function cnpjSintetico() {
  let d = Array.from(randomBytes(8), (n) => n % 10).join('') + '0001';
  for (const pesos of [[5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]]) {
    const resto = [...d].reduce((soma, n, i) => soma + Number(n) * pesos[i], 0) % 11;
    d += resto < 2 ? '0' : String(11 - resto);
  }
  assert.notEqual(d, '20119900000160');
  return d;
}
const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function principal() {
  const base = `http://localhost:${PORTA_WEB}`;
  for (const nome of ['.env', '.env.local', '.env.development', '.env.development.local', '.env.production', '.env.production.local']) if (fs.existsSync(nome)) throw Error('E2E_RECUSA_ARQUIVO_ENV');
  await new Promise((resolve, reject) => {
    const prova = require('node:net').createServer();
    prova.once('error', () => reject(Error('E2E_PORTA_WEB_OCUPADA')));
    prova.listen(PORTA_WEB, '127.0.0.1', () => prova.close(resolve));
  });
  const playwright = require(process.env.KIDMAIS_PLAYWRIGHT_MODULE || 'playwright');
  const sharp = require('sharp');
  const { carregarModulo } = await import('../lib/acessos/teste-carregador.ts');
  const { porta, admin } = await receita.conectarAdmin(process.env);
  let client, servidor, browser, ultima;
  const relatorios = path.resolve(process.env.KIDMAIS_AGENDA_UI_RELATORIOS || '.local-agenda-cliente-ui');
  fs.mkdirSync(relatorios, { recursive: true });
  const logfile = fs.openSync(path.join(relatorios, 'next.log'), 'a');
  const resultados = [];
  const errosDaTela = [];
  try {
    const existe = (await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [receita.MODELOS[MODELO].banco])).rows.length > 0;
    if (!existe) await receita.construirModelo(admin, porta, MODELO);
    await receita.restaurar(admin, receita.TRABALHO[0], MODELO);
    client = await receita.conectar(porta, receita.TRABALHO[0]);
    const um = async (sql, v = []) => (await client.query(sql, v)).rows[0];
    const servicos = carregarModulo('lib/agenda/salao-apresentacao.ts', { 'db/postgres': { db: () => client, withTransaction: async (w) => w(client) } }, new Map());
    const { normalizarWebp } = carregarModulo('lib/imagens/normalizar-webp.ts', {}, new Map());
    const transacao = async (fn) => { await client.query('BEGIN'); try { const r = await fn(); await client.query('COMMIT'); return r; } catch (e) { await client.query('ROLLBACK'); throw e; } };

    async function buffet(nome) {
      const empresa = await um(`INSERT INTO empresas(codigo,nome,status) VALUES($1,$2,'PROVISIONAMENTO') RETURNING id, codigo`, [`sd-${randomBytes(3).toString('hex')}`, nome]);
      await client.query("UPDATE empresas SET status='ATIVA' WHERE id=$1", [empresa.id]);
      const usuario = (await um(`INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel) VALUES($1,'Gestão SD UI',$2,'ADMINISTRATIVO') RETURNING id`,
        [`gestao-sd-${randomBytes(3).toString('hex')}@exemplo.test`, `scrypt$v=1$N=131072$r=8$p=1$${'A'.repeat(22)}==$${'B'.repeat(86)}==`])).id;
      const m = (await um(`INSERT INTO memberships(empresa_id,usuario_id,status,vigente_desde,papel) VALUES($1,$2,'PENDENTE',clock_timestamp(),'REPRESENTANTE_AUTORIZADO') RETURNING id`, [empresa.id, usuario])).id;
      await client.query("UPDATE memberships SET status='ATIVA' WHERE id=$1", [m]);
      await client.query("INSERT INTO financeiro_categorias(empresa_id,tipo,nome) VALUES($1,'DESPESA','Homologação')", [empresa.id]);
      await client.query("INSERT INTO assinatura_isencoes(empresa_id,documento_verificado,motivo,concedida_por) VALUES($1,$2,'E2E sintético S-D',$3)", [empresa.id, cnpjSintetico(), usuario]);
      await client.query(`INSERT INTO agenda_escopo_config (empresa_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por)
                          VALUES ($1, 'FIXO', 'POR_SALAO', NULL, 0, $2)`, [empresa.id, usuario]);
      const tarde = (await um(`INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, tolerancia_inicio_minutos, passo_inicio_minutos,
          ordem_exibicao, empresa_id, capacidade) VALUES ('TARDE_SD_UI', 'Tarde', '15:00', '19:00', 0, 30, 1, $1, 1) RETURNING id::text AS id`, [empresa.id])).id;
      for (let d = 1; d <= 7; d++) {
        await client.query(`INSERT INTO regras_categoria_horario (dia_semana, configuracao_agenda_id, categoria_horario, vigencia_inicio) VALUES ($1, $2, 'PADRAO', '2020-01-01')`, [d, tarde]);
      }
      const ctx = { empresaId: empresa.id, usuarioId: usuario, requestId: require('node:crypto').randomUUID() };
      return { empresa, usuario, tarde, ctx };
    }
    async function salaoPronto(b, nome, capacidade, ordem) {
      const s = (await um(`INSERT INTO agenda_saloes (empresa_id, nome, capacidade_convidados, ordem) VALUES ($1, $2, $3, $4) RETURNING id`, [b.empresa.id, nome, capacidade, ordem])).id;
      const v0 = (await um(`SELECT conteudo_versao AS v FROM agenda_saloes WHERE id = $1`, [s])).v;
      const campos = { convidadosMinimo: null, convidadosSentados: Math.round(capacidade * 0.6), areaM2: capacidade, idadeMin: 2, idadeMax: 10,
        frase: `${nome}: espaço amplo e iluminado`, outraFestaSimultanea: true, exclusivos: ['ENTRADA', 'BRINQUEDOS'], fotosReferencia: '2026-09' };
      let r = await transacao(() => servicos.salvarApresentacao(client, b.ctx, s, v0, campos, [
        { grupo: 'BRINCADEIRAS', proprio: 'Pula-pula gigante', destaque: true },
        { grupo: 'CONFORTO', proprio: `Climatização ${nome}`, destaque: true },
      ]));
      for (let i = 0; i < 6; i++) {
        const cor = { r: (i * 40 + capacidade) % 255, g: (i * 70) % 255, b: (capacidade * 3) % 255 };
        const img = await normalizarWebp(await sharp({ create: { width: 640, height: 480, channels: 3, background: cor } }).png().toBuffer());
        r = await transacao(() => servicos.adicionarFoto(client, b.ctx, s, r.conteudoVersao, img, `${nome} — ambiente ${i + 1}`));
      }
      await transacao(() => servicos.confirmarDeclaracao(client, b.ctx, s, r.conteudoVersao));
      return s;
    }
    async function pacote(b, codigo, nome, min, max, saloes) {
      const p = (await um(`INSERT INTO pacotes(empresa_id,codigo,nome,descricao,duracao_minutos,convidados_minimos,convidados_maximos,ordem_exibicao,ativo,vigente)
          VALUES($1,$2,$3,'Pacote sintético da S-D',240,$4,$5,(SELECT COALESCE(MAX(ordem_exibicao),0)+1 FROM pacotes),true,true) RETURNING id`, [b.empresa.id, codigo, nome, min, max])).id;
      for (const s of saloes) await client.query(`INSERT INTO pacote_saloes (pacote_id, salao_id) VALUES ($1, $2)`, [p, s]);
      return p;
    }
    async function precos(b, pacotes) {
      const tabela = (await um(`INSERT INTO tabelas_preco (codigo, nome, vigencia_inicio, ativa, empresa_id) VALUES ($1, 'Tabela SD UI', '2020-01-01', false, $2) RETURNING id`,
        [`tsd-${randomBytes(3).toString('hex')}`, b.empresa.id])).id;
      for (const [p, valor, min, max] of pacotes) {
        await client.query(`INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, convidados_max, tipo_calculo, valor, categoria_horario) VALUES ($1, $2, $3, $4, 'FIXO', $5, 'PADRAO')`, [tabela, p, min, max, valor]);
        const escopo = (await um(`INSERT INTO tabela_preco_escopos (tabela_preco_id, pacote_id, categoria_horario, cobertura_continua) VALUES ($1, $2, 'PADRAO', true) RETURNING id`, [tabela, p])).id;
        await client.query(`INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max) VALUES ($1, $2, $3)`, [escopo, min, max]);
        for (let d = 1; d <= 7; d++) await client.query(`INSERT INTO regras_disponibilidade_pacote (pacote_id, dia_semana, configuracao_agenda_id, estado, vigencia_inicio) VALUES ($1, $2, $3, 'DISPONIVEL', '2020-01-01')`, [p, d, b.tarde]);
      }
      await client.query(`UPDATE tabelas_preco SET publicada_em = clock_timestamp() WHERE id = $1`, [tabela]);
    }

    const A = await buffet('Buffet Três Salões UI');
    const pequeno = await salaoPronto(A, 'Pequeno', 50, 1);
    const medio = await salaoPronto(A, 'Médio', 100, 2);
    const grande = await salaoPronto(A, 'Grande', 150, 3);
    const compacta = await pacote(A, 'SD_COMPACTA', 'Festa Compacta UI', 20, 100, [medio]);
    const ampla = await pacote(A, 'SD_GRANDE', 'Festa Grande UI', 30, 150, []);
    await precos(A, [[compacta, 1500, 20, 100], [ampla, 3000, 30, 150]]);

    // ===== Dona do endereço atual: catálogo V1 do modelo e os quatro horários da agenda real =====
    const dona = await um("SELECT id, codigo FROM empresas WHERE codigo='kidmais'");
    const novoHorario = async (codigo, nome, inicio, fim, antes, depois, ordem, base) => {
      const c = (await um(`INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, tolerancia_inicio_minutos, tolerancia_inicio_depois_minutos,
          passo_inicio_minutos, ordem_exibicao, empresa_id, capacidade) VALUES ($1,$2,$3,$4,$5,$6,30,$7,$8,1) RETURNING id::text AS id`, [codigo, nome, inicio, fim, antes, depois, ordem, dona.id])).id;
      await client.query(`INSERT INTO regras_categoria_horario (dia_semana, configuracao_agenda_id, categoria_horario, vigencia_inicio)
        SELECT r.dia_semana, $1, r.categoria_horario, '2020-01-01' FROM regras_categoria_horario r JOIN configuracao_agenda c ON c.id=r.configuracao_agenda_id WHERE c.codigo=$2 AND c.empresa_id IS NULL`, [c, base]);
      return c;
    };
    const h1 = await novoHorario('TURNO_1', 'Primeiro horário', '11:00', '15:00', 30, 30, 1, 'TURNO_1');
    const h2 = await novoHorario('TURNO_2', 'Noite', '17:00', '21:00', 30, 30, 2, 'TURNO_2');
    const h3 = await novoHorario('HORARIO_3', 'Noite 2', '18:00', '22:00', 90, 90, 3, 'TURNO_2');
    const h4 = await novoHorario('HORARIO_4', 'Noite 3', '19:00', '23:00', 90, 30, 4, 'TURNO_2');
    const vende = { COMPACTA: [h1, h2], ESSENCIAL: [h1, h3], COMPLETA: [h1, h2, h3, h4], PREMIUM: [h1, h2] };
    for (const [codigo, horarios] of Object.entries(vende)) for (const h of [h1, h2, h3, h4]) for (let d = 1; d <= 7; d++) {
      await client.query(`INSERT INTO regras_disponibilidade_pacote (pacote_id, dia_semana, configuracao_agenda_id, estado, vigencia_inicio)
        SELECT id, $2, $3, $4, '2020-01-01' FROM pacotes WHERE codigo=$1 AND empresa_id=$5`, [codigo, d, h, horarios.includes(h) ? 'DISPONIVEL' : 'INDISPONIVEL', dona.id]);
    }
    // Tabela publicada com os preços do modelo (a do modelo não está publicada).
    const tabela = (await um(`INSERT INTO tabelas_preco (codigo, nome, vigencia_inicio, ativa, empresa_id) VALUES ('tagenda-ui', 'Tabela agenda UI', '2020-01-01', false, $1) RETURNING id`, [dona.id])).id;
    const copiados = await client.query(`INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, convidados_max, tipo_calculo, valor, categoria_horario)
      SELECT $1, pp.pacote_id, pp.convidados_min, pp.convidados_max, pp.tipo_calculo, pp.valor, pp.categoria_horario FROM precos_pacote pp JOIN tabelas_preco t ON t.id=pp.tabela_preco_id
       WHERE t.codigo='COMERCIAL_2026_09_EXTRAS_V3' RETURNING pacote_id, categoria_horario, convidados_min, convidados_max`, [tabela]);
    const escopos = new Map();
    for (const p of copiados.rows) {
      const k = p.pacote_id + p.categoria_horario;
      if (!escopos.has(k)) escopos.set(k, (await um(`INSERT INTO tabela_preco_escopos (tabela_preco_id, pacote_id, categoria_horario, cobertura_continua) VALUES ($1, $2, $3, false) RETURNING id`, [tabela, p.pacote_id, p.categoria_horario])).id);
      await client.query('INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max) VALUES ($1, $2, $3)', [escopos.get(k), p.convidados_min, p.convidados_max]);
    }
    await client.query('UPDATE tabelas_preco SET publicada_em = clock_timestamp() WHERE id = $1', [tabela]);
    // Pix à vista de 10% somado ao desconto do dia (177), como a Kidmais.
    assert.equal((await client.query('UPDATE empresa_regras_pagamento SET pix_avista_percentual = 10, pix_avista_soma_dia = true WHERE empresa_id = $1', [dona.id])).rowCount, 1);
    // Quinta-feira daqui a pelo menos 20 dias.
    const hoje = new Date();
    const quinta = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + 20);
    while (quinta.getDay() !== 4) quinta.setDate(quinta.getDate() + 1);
    const Q = isoLocal(quinta);

    const env = { ...process.env, DATABASE_URL: `postgresql://kidmais_descartavel@127.0.0.1:${porta}/${receita.TRABALHO[0]}`,
      DATABASE_SSL: 'false', ADMIN_AUTH_SECRET: randomBytes(32).toString('hex'), ADMIN_AUTH_ORIGIN: base,
      COTACAO_PUBLICA_POR_EMPRESA: 'true', SALOES_PUBLICOS: 'true', EMAIL_PROVIDER: 'desativado', NODE_ENV: producao ? 'production' : 'development', AGENDA_PUBLICA_EMPRESA_ID: dona.id, NEXT_TELEMETRY_DISABLED: '1' };
    for (const k of ['RESEND_API_KEY', 'EMAIL_REMETENTE', 'EMAIL_ARQUIVO_DIR', 'OPENAI_API_KEY', 'CONVITES_OPENAI_API_KEY', 'CONVITES_GEMINI_API_KEY', 'GUPSHUP_API_KEY', 'AI_PROVIDER_PRIMARY', 'AI_PROVIDER_ECONOMY', 'KIDMAIS_DEPLOY_ENV', 'RENDER', 'RENDER_SERVICE_ID', 'RENDER_EXTERNAL_HOSTNAME',
      'RECUPERACAO_SENHA_ATIVA', 'ASAAS_API_KEY', 'ASAAS_WEBHOOK_TOKEN']) delete env[k];
    servidor = spawn(process.execPath, ['node_modules/next/dist/bin/next', producao ? 'start' : 'dev', '--hostname', '127.0.0.1', '--port', String(PORTA_WEB)],
      { cwd: process.cwd(), env, stdio: ['ignore', logfile, logfile], windowsHide: true });
    for (let n = 0; n < 240; n++) {
      if (servidor.exitCode !== null) throw Error('SERVIDOR_LOCAL_ENCERROU');
      if (await fetch(`${base}/api/admin/autenticacao`).then(r => r.status < 500).catch(() => false)) break;
      if (n === 239) throw Error('SERVIDOR_LOCAL_NAO_INICIOU');
      await new Promise(r => setTimeout(r, 500));
    }
    browser = await playwright.chromium.launch({ headless: true, channel: process.env.KIDMAIS_PLAYWRIGHT_CHANNEL || 'chrome' });
    const mesesAte = (d) => (d.getFullYear() - hoje.getFullYear()) * 12 + d.getMonth() - hoje.getMonth();
    const pagina = async (viewport) => {
      const contexto = await browser.newContext({ viewport, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
      contexto.setDefaultTimeout(90000);
      const page = ultima = await contexto.newPage();
      page.on('pageerror', (e) => { errosDaTela.push(`${e.message} ${String(e.stack).split('\n')[1] ?? ''}`); });
      return { contexto, page };
    };
    const semRolagemLateral = async (page, onde) => {
      const [sw, iw] = await page.evaluate(() => [document.scrollingElement.scrollWidth, window.innerWidth]);
      assert.ok(sw <= iw + 1, `${onde}: rolagem lateral (${sw} > ${iw})`);
    };
    const botaoDia = (page, d) => page.locator('button').filter({ has: page.locator('strong', { hasText: new RegExp(`^${d.getDate()}$`) }) }).first();
    const foto = (page, nome) => page.screenshot({ path: path.join(relatorios, `${nome}.png`), fullPage: true });
    const tituloPacotes = (page) => page.getByRole('heading', { name: 'Escolha o pacote e o horário' });
    const cartao = (page, nome) => page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: nome, exact: true }) });
    const reais = (texto) => Number(texto.replace(/[^\d,]/g, '').replace(',', '.'));
    const naEtapaExtras = async (page) => {
      await page.getByRole('heading', { name: 'Extras', exact: true }).waitFor();
      await page.getByText('Etapa 2 de 4', { exact: true }).waitFor();
    };
    async function abrirDia(page, prefixo, convidados, d) {
      await page.goto(`${base}${prefixo}/disponibilidade?convidados=${convidados}`);
      for (let i = 0; i < mesesAte(d); i++) await page.getByRole('button', { name: 'Próximo mês' }).click();
      await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
      await botaoDia(page, d).click();
      await tituloPacotes(page).waitFor();
    }

    // Selo do dia: todo dia à venda tem o selo certo, dia sem venda não tem; dentro da célula e sem tocar no número.
    async function conferirSelos(page, semana, fimDeSemana) {
      const dias = await page.locator('button[aria-label]').filter({ has: page.locator('strong') }).evaluateAll((bs) => bs.map((b) => {
        const faixa = document.createRange();
        faixa.selectNodeContents(b.querySelector('strong'));
        const n = faixa.getBoundingClientRect(), c = b.getBoundingClientRect(), em = b.querySelector('em'), e = em?.getBoundingClientRect();
        return { rotulo: b.getAttribute('aria-label'), selo: em?.textContent ?? null,
          cobre: e ? e.left < n.right && e.right > n.left && e.top < n.bottom && e.bottom > n.top : false,
          fora: e ? e.left < c.left - 0.5 || e.right > c.right + 0.5 || e.top < c.top - 0.5 || e.bottom > c.bottom + 0.5 : false };
      }));
      const aVenda = dias.filter((x) => /, disponível/.test(x.rotulo));
      const deSemana = aVenda.filter((x) => /^(segunda|terça|quarta|quinta)/i.test(x.rotulo));
      const doFim = aVenda.filter((x) => /^(sexta|sábado|domingo)/i.test(x.rotulo));
      assert.equal(deSemana.length + doFim.length, aVenda.length, JSON.stringify(dias.slice(0, 5)));
      assert.ok(deSemana.length >= 4 && ['sexta', 'sábado', 'domingo'].every((d) => doFim.some((x) => x.rotulo.toLowerCase().startsWith(d))), 'faltam dias à venda no mês');
      assert.deepEqual(deSemana.filter((x) => x.selo !== semana), [], `segunda a quinta: ${semana}`);
      assert.deepEqual(doFim.filter((x) => x.selo !== fimDeSemana), [], `sexta a domingo: ${fimDeSemana}`);
      assert.deepEqual(dias.filter((x) => !/, disponível/.test(x.rotulo) && x.selo), [], 'dia sem venda não tem selo');
      assert.deepEqual(dias.filter((x) => x.cobre || x.fora), [], 'selo sobre o número ou fora da célula');
    }

    for (const [nome, viewport] of [['desktop', { width: 1440, height: 1000 }], ['celular', { width: 390, height: 844 }]]) {
      const { contexto, page } = await pagina(viewport);
      await abrirDia(page, '', 60, quinta);
      await foto(page, `${nome}-1-pacotes`);
      await semRolagemLateral(page, `${nome} pacotes`);
      const texto = await page.locator('main').innerText();
      assert.doesNotMatch(texto, /Noite 2|Noite 3|Parcial/i, 'sem nome interno de horário');
      assert.doesNotMatch(texto, /não cadastrada/i);
      const chips = (n) => cartao(page, n).getByRole('group', { name: /Horários de início/ }).getByRole('button').allInnerTexts();
      assert.deepEqual((await chips('Festa Essencial')).map((t) => t.slice(0, 5)), ['11:00', '18:00'], 'Essencial na Noite 2, nunca às 17:00');
      assert.deepEqual((await chips('Festa Completa')).map((t) => t.slice(0, 5)), ['11:00', '17:00', '18:00', '19:00']);

      await conferirSelos(page, 'até 25%', 'até 10%');
      assert.match(texto, /Economize 15% escolhendo de segunda a quinta\. Pague à vista no Pix e ganhe mais 10%\./);
      const essencial = (await cartao(page, 'Festa Essencial').innerText()).replace(/\u00a0/g, ' ');
      const [, tabelaCheia] = /Valor de tabela: *\s*R\$ ([\d.,]+)/.exec(essencial);
      const [, valorPix, pctPix] = /À vista no Pix: R\$ ([\d.,]+) \((\d+)% de desconto\)/.exec(essencial);
      assert.deepEqual([reais(valorPix), pctPix], [Math.round(reais(tabelaCheia) * 75) / 100, '25']);
      resultados.push(`${nome}: selo até 25% na semana e até 10% no fim de semana; Essencial à vista no Pix R$ ${valorPix}`);

      // Todo horário mostrado é aceito pela cotação, com o preço do cartão.
      const dia = (await (await fetch(`${base}/api/disponibilidade?data=${Q}&convidados=60`)).json()).data;
      const catalogo = (await (await fetch(`${base}/api/fechamentos/pacotes?convidados=60&data=${Q}`)).json()).pacotes;
      const verMais = page.getByRole('button', { name: /^Ver mais/ });
      if (await verMais.count()) await verMais.click();
      const cotar = async (codigo, periodo, h) => {
        const r = await fetch(`${base}/api/fechamentos/cotacao`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          pacote: codigo.toLowerCase(), dataFesta: Q, configuracaoId: periodo.configuracaoId, ajusteHorario: String(h.ajusteMinutos), horarioInicio: h.inicio, horarioFim: h.fim,
          convidados: 60, adicionaisSelecionados: [], adicionaisQuantidades: {} }) });
        const corpo = await r.json();
        assert.equal(r.status, 200, `${codigo} ${h.inicio}: ${JSON.stringify(corpo)}`);
        return corpo.data.valor;
      };
      // Todos os cartões com horário, inclusive os de "Ver mais".
      const titulos = await page.getByRole('listitem').filter({ has: page.getByRole('group', { name: /Horários de início/ }) }).getByRole('heading').allInnerTexts();
      assert.deepEqual([...titulos].sort(), ['Festa Completa', 'Festa Essencial', 'Festa Premium'], 'a Compacta não comporta 60');
      let conferidos = 0;
      for (const titulo of titulos) {
        const { codigo } = catalogo.find((p) => p.nome === titulo) ?? assert.fail(titulo);
        const rotulos = await cartao(page, titulo).getByRole('group', { name: /Horários de início/ }).getByRole('button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label')));
        assert.ok(rotulos.length > 0, titulo);
        for (const rotulo of rotulos) {
          const [, inicio, valor] = /início às (\d\d:\d\d), (.+)$/.exec(rotulo);
          const periodo = dia.periodos.find((p) => p.horarioInicioPadrao === inicio);
          const h = periodo.horarios.find((x) => x.inicio === inicio);
          assert.equal(reais(valor), await cotar(codigo, periodo, h), rotulo);
          conferidos++;
        }
      }
      resultados.push(`${nome}: Essencial às 11:00 e 18:00 (nunca 17:00); ${conferidos} horários mostrados aceitos pela cotação com o mesmo preço`);

      // Escolha, ajuste de 30 minutos e orçamento direto nos extras.
      await cartao(page, 'Festa Essencial').getByRole('button', { name: /início às 18:00/ }).click();
      const ajuste = page.getByRole('group', { name: 'Ajustar o início em até 30 minutos' });
      assert.deepEqual(await ajuste.getByRole('button').allInnerTexts(), ['17:30', '18:00', '18:30']);
      await ajuste.getByRole('button', { name: '18:30' }).click();
      await page.getByText('18:30 às 22:30', { exact: true }).waitFor();
      const continuar = page.getByRole('button', { name: /^Continuar para extras/ });
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await foto(page, `${nome}-2-escolhido`);
      const precoNaTela = reais(/R\$[\s\u00a0][\d.,]+/.exec(await page.locator('[aria-live="polite"]').innerText())[0]);
      await continuar.click();
      await page.waitForURL((u) => u.pathname === '/fechamento');
      const url = new URL(page.url());
      const ajustado = dia.periodos.find((p) => p.configuracaoId === url.searchParams.get('configuracaoId'));
      assert.equal(precoNaTela, await cotar('ESSENCIAL', ajustado, ajustado.horarios.find((h) => h.inicio === '18:30' && String(h.ajusteMinutos) === url.searchParams.get('ajuste'))), 'início ajustado: mesmo preço na cotação');
      assert.deepEqual([url.searchParams.get('pacote'), url.searchParams.get('inicio'), url.searchParams.get('convidados')], ['ESSENCIAL', '18:30', '60']);
      await naEtapaExtras(page);
      await foto(page, `${nome}-3-extras`);
      await semRolagemLateral(page, `${nome} extras`);
      resultados.push(`${nome}: Essencial 18:30 → orçamento abre nos extras (R$ ${precoNaTela})`);

      // Voltar do navegador: a mesma data, o mesmo pacote e o mesmo início.
      await page.goBack();
      await tituloPacotes(page).waitFor();
      await page.getByText('18:30 às 22:30', { exact: true }).waitFor();
      assert.equal(await cartao(page, 'Festa Essencial').getByRole('button', { name: /início às 18:30/ }).getAttribute('aria-pressed'), 'true');
      resultados.push(`${nome}: voltar mantém data, pacote e início`);

      // Endereço que ficou velho: pacote que não é vendido naquele horário → etapa Pacote com o motivo.
      const antigo = new URL(url);
      antigo.searchParams.set('configuracaoId', h2); antigo.searchParams.set('codigoPeriodo', 'TURNO_2');
      for (const [k, v] of [['inicio', '17:00'], ['fim', '21:00'], ['ajuste', '0']]) antigo.searchParams.set(k, v);
      await page.goto(antigo.href);
      await page.getByRole('heading', { name: 'Escolha o pacote', exact: true }).waitFor();
      await page.getByRole('alert').filter({ hasText: 'Este pacote não está disponível comercialmente' }).first().waitFor();
      await foto(page, `${nome}-4-pacote-mudou`);
      antigo.searchParams.delete('pacote');
      await page.goto(antigo.href);
      await page.getByRole('heading', { name: 'Escolha o pacote', exact: true }).waitFor();
      antigo.searchParams.set('configuracaoId', h3); antigo.searchParams.set('codigoPeriodo', 'HORARIO_3'); antigo.searchParams.set('ajuste', '-60');
      await page.goto(antigo.href);
      const volta = new URL(await page.getByRole('link', { name: 'Voltar para disponibilidade' }).getAttribute('href'), base);
      assert.deepEqual([volta.searchParams.get('convidados'), volta.searchParams.get('data')], ['60', Q], 'a volta não perde convidados nem data');
      resultados.push(`${nome}: pacote não vendido no horário ou endereço sem pacote → etapa Pacote; início de outro horário → volta à agenda`);
      await contexto.close();
    }

    // ===== Sem a opção de somar (padrão): 15% e depois 10% = 23,5%, também na célula estreita =====
    await client.query('UPDATE empresa_regras_pagamento SET pix_avista_soma_dia = false WHERE empresa_id = $1', [dona.id]);
    for (const [nome, viewport] of [['desktop', { width: 1440, height: 1000 }], ['celular', { width: 390, height: 844 }]]) {
      const { contexto, page } = await pagina(viewport);
      await abrirDia(page, '', 60, quinta);
      await foto(page, `${nome}-7-cascata`);
      await conferirSelos(page, 'até 23,5%', 'até 10%');
      await page.getByText('ganhe mais 10% sobre o valor já com desconto', { exact: false }).waitFor();
      resultados.push(`${nome}: Pix em cascata → até 23,5% na semana, dentro da célula`);
      await contexto.close();
    }
    await client.query('UPDATE empresa_regras_pagamento SET pix_avista_soma_dia = true WHERE empresa_id = $1', [dona.id]);

    // ===== Só com o teclado =====
    {
      const { contexto, page } = await pagina({ width: 1440, height: 1000 });
      await abrirDia(page, '', 60, quinta);
      const alvo = cartao(page, 'Festa Completa').getByRole('button', { name: /início às 19:00/ });
      const focado = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '');
      for (let n = 0; n < 60 && !/Festa Completa, início às 19:00/.test(await focado()); n++) await page.keyboard.press('Tab');
      assert.match(await focado(), /Festa Completa, início às 19:00/);
      await page.keyboard.press('Space');
      assert.equal(await alvo.getAttribute('aria-pressed'), 'true');
      assert.match(await focado(), /Festa Completa, início às 19:00/, 'o foco não se perde ao escolher');
      for (let n = 0; n < 60 && !/^Continuar para extras/.test(await focado()); n++) await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await page.waitForURL((u) => u.pathname === '/fechamento' && u.searchParams.get('pacote') === 'COMPLETA');
      resultados.push('teclado: Tab até o horário, Espaço escolhe, foco mantido, Enter continua');
      await contexto.close();
    }

    // ===== Buffet com três salões: a etapa de salões recebe o pacote =====
    for (const [nome, viewport] of [['desktop', { width: 1440, height: 1000 }], ['celular', { width: 390, height: 844 }]]) {
      const { contexto, page } = await pagina(viewport);
      const prefixo = `/b/${A.empresa.codigo}`;
      await abrirDia(page, prefixo, 80, quinta);
      assert.doesNotMatch(await page.locator('main').innerText(), /kidmais/i);
      await foto(page, `${nome}-5-buffet`);
      await cartao(page, 'Festa Compacta UI').getByRole('button', { name: /início às 15:00/ }).click();
      await page.getByRole('button', { name: 'Continuar →', exact: true }).click();
      await page.waitForURL(/\/saloes\?.*pacote=SD_COMPACTA/);
      await page.getByRole('heading', { name: 'Conheça os salões' }).waitFor();
      await page.getByRole('article', { name: 'Médio' }).waitFor();
      assert.equal(await page.getByRole('article', { name: 'Grande' }).count(), 0, 'a Compacta não é vendida no Grande');
      await foto(page, `${nome}-6-saloes`);
      await page.getByRole('button', { name: 'Continuar com Médio →' }).click();
      await page.waitForURL((u) => u.pathname === `${prefixo}/orcamento` && u.searchParams.get('salao') === medio && u.searchParams.get('pacote') === 'SD_COMPACTA');
      await naEtapaExtras(page);
      resultados.push(`${nome}: buffet com salões → Compacta mostra só o Médio e o orçamento abre nos extras`);
      await contexto.close();
    }

    // ===== Só dois horários, a Noite de 16:30 a 19:00 (production em 30/12/2026): vale a margem do cadastro =====
    await client.query('UPDATE configuracao_agenda SET ativo = false WHERE id = ANY($1::uuid[])', [[h3, h4]]);
    await client.query('UPDATE configuracao_agenda SET tolerancia_inicio_depois_minutos = 120 WHERE id = $1', [h2]);
    await client.query("UPDATE regras_disponibilidade_pacote SET estado = 'DISPONIVEL' WHERE configuracao_agenda_id = $1 AND pacote_id = (SELECT id FROM pacotes WHERE codigo = 'ESSENCIAL' AND empresa_id = $2)", [h2, dona.id]);
    for (const [nome, viewport] of [['desktop', { width: 1440, height: 1000 }], ['celular', { width: 390, height: 844 }]]) {
      const { contexto, page } = await pagina(viewport);
      await abrirDia(page, '', 60, quinta);
      const essencial = cartao(page, 'Festa Essencial');
      const botoes = essencial.getByRole('group', { name: /Horários de início/ }).getByRole('button');
      assert.deepEqual((await botoes.allInnerTexts()).map((t) => t.slice(0, 5)), ['11:00', '17:00', '18:00', '19:00']);
      const ajuste = page.getByRole('group', { name: 'Ajustar o início em até 30 minutos' });
      await essencial.getByRole('button', { name: /início às 18:00/ }).click();
      assert.deepEqual(await ajuste.getByRole('button').allInnerTexts(), ['18:00', '18:30']);
      await ajuste.getByRole('button', { name: '18:30' }).click();
      assert.deepEqual((await botoes.allInnerTexts()).map((t) => t.slice(0, 5)), ['11:00', '17:00', '18:30', '19:00']);
      assert.equal(await botoes.and(page.locator('[aria-pressed="true"]')).count(), 1, 'um botão marcado');
      await foto(page, `${nome}-8-margem`);
      await essencial.getByRole('button', { name: /início às 19:00/ }).click();
      await page.getByText('19:00 às 23:00', { exact: true }).waitFor();
      assert.equal(await ajuste.count(), 0);
      await semRolagemLateral(page, `${nome} margem`);
      const precoNaTela = reais(/R\$[\s\u00a0][\d.,]+/.exec(await page.locator('[aria-live="polite"]').innerText())[0]);
      const dia = (await (await fetch(`${base}/api/disponibilidade?data=${Q}&convidados=60`)).json()).data;
      const noite = dia.periodos.find((p) => p.configuracaoId === h2);
      for (const inicio of ['16:30', '17:00', '17:30', '18:00', '18:30', '19:00']) {
        const h = noite.horarios.find((x) => x.inicio === inicio);
        const r = await fetch(`${base}/api/fechamentos/cotacao`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pacote: 'essencial', dataFesta: Q, configuracaoId: h2,
          ajusteHorario: String(h.ajusteMinutos), horarioInicio: h.inicio, horarioFim: h.fim, convidados: 60, adicionaisSelecionados: [], adicionaisQuantidades: {} }) });
        const corpo = await r.json();
        assert.deepEqual([r.status, corpo.data?.valor], [200, precoNaTela], `${inicio}: ${JSON.stringify(corpo)}`);
      }
      await page.getByRole('button', { name: /^Continuar para extras/ }).click();
      await page.waitForURL((u) => u.pathname === '/fechamento' && u.searchParams.get('inicio') === '19:00' && u.searchParams.get('ajuste') === '120');
      await naEtapaExtras(page);
      await page.goBack();
      await page.getByText('19:00 às 23:00', { exact: true }).waitFor();
      resultados.push(`${nome}: Noite até as 19:00 → 17:00, 18:00 e 19:00 à venda; seis inícios aceitos na cotação; 19:00 abre os extras e a volta mantém`);
      await contexto.close();
    }
    // Horário global com regra e preço: sem preço depois de substituído pelos do buffet; com preço enquanto é herdado.
    const global = (await um("SELECT c.id::text AS id FROM configuracao_agenda c WHERE c.codigo='TURNO_1' AND c.empresa_id IS NULL")).id;
    await client.query(`INSERT INTO regras_disponibilidade_pacote (pacote_id, dia_semana, configuracao_agenda_id, estado, vigencia_inicio)
      SELECT p.id, 4, $1, 'DISPONIVEL', '2020-01-01' FROM pacotes p WHERE p.codigo='COMPLETA' AND p.empresa_id=$2
       AND NOT EXISTS (SELECT 1 FROM regras_disponibilidade_pacote r WHERE r.pacote_id=p.id AND r.dia_semana=4 AND r.configuracao_agenda_id=$1 AND r.ativo)`, [global, dona.id]);
    const precoGlobal = async () => (await (await fetch(`${base}/api/fechamentos/pacotes?convidados=60&data=${Q}&configuracoes=${global},${h1}`)).json()).pacotes.find((p) => p.codigo === 'COMPLETA').precosPorHorario;
    const substituido = await precoGlobal();
    assert.equal(substituido[global], null);
    assert.ok(substituido[h1].liquido > 0);
    await client.query('UPDATE configuracao_agenda SET ativo = false WHERE id = ANY($1::uuid[])', [[h1, h2, h3, h4]]);
    const herdado = await precoGlobal();
    assert.ok(herdado[global].liquido > 0);
    assert.equal(herdado[h1], null);
    resultados.push('rota de pacotes: horário global só tem preço enquanto é herdado');
    assert.deepEqual(errosDaTela, [], 'nenhum erro de JavaScript nas telas');
    fs.writeFileSync(path.join(relatorios, 'resultados.json'), JSON.stringify({ quinta: Q, saloes: { pequeno, medio, grande }, resultados }, null, 2));
    for (const r of resultados) console.log(`OK ${r}`);
    console.log('E2E_AGENDA_CLIENTE_OK');
  } catch (erro) {
    if (ultima && !ultima.isClosed()) await ultima.screenshot({ path: path.join(relatorios, 'falha.png'), fullPage: true }).catch(() => undefined);
    throw erro;
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    if (servidor && servidor.exitCode === null) servidor.kill();
    if (client) await client.end().catch(() => undefined);
    await admin.end().catch(() => undefined);
  }
}

principal().catch((erro) => {
  console.error(erro instanceof Error ? erro.stack : String(erro));
  process.exit(1);
});
