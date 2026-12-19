// Roteiro HTTP real da página pública do convite da equipe (M02-F2 r3, P2 do Astra). Roda contra o build de produção
// LOCAL (`next start`) já de pé e o banco de trabalho do cluster DESCARTÁVEL; não sobe nada e não grava nada além do que a
// própria rota grava no POST "ver" do passo 5.
//
// O que prova, por HTTP de verdade (não por leitura de código):
//   1. GET /acesso/equipe responde HTML genérico: título "Convite de trabalho · iA.Fest", noindex/nofollow, no-referrer,
//      sem nome de buffet, função ou valor.
//   2. HEAD /acesso/equipe responde sem corpo.
//   3. GET e HEAD em /api/acesso/equipe respondem 405 sem corpo (a rota só aceita POST).
//   4. Nenhum dos passos 1–3 grava evento: a contagem de LINK_ABERTO no banco não muda (o segredo fica no fragmento #t=,
//      que o navegador nunca manda ao servidor).
//   5. Só o POST "ver" (o toque em "Ver convite") grava a abertura: LINK_ABERTO sobe exatamente 1.
//
// Uso (o roteiro de prova em navegador chama assim; o segredo vem por ARQUIVO e nunca é impresso):
//   ROTEIRO_BASE=http://127.0.0.1:<porta do next> ROTEIRO_ORIGEM=https://<nome do proxy>:<porta>
//   ROTEIRO_BANCO=postgresql://kidmais_descartavel@127.0.0.1:<porta do cluster>/kidmais_pacotes_v1_descartavel
//   ROTEIRO_SEGREDO_ARQUIVO=<arquivo temporário com o segredo de 43 caracteres> ROTEIRO_PROIBIDOS="Buffet X|Monitor"
//   node scripts/equipe-acesso-http.roteiro.mjs
// Sem ROTEIRO_SEGREDO_ARQUIVO o passo 5 é pulado (e dito na saída). Sai com código 1 se qualquer conferência falhar.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { request } from 'node:http';

const exigir = createRequire(import.meta.url);
const { Client } = exigir('pg');
const BASE = process.env.ROTEIRO_BASE, ORIGEM = process.env.ROTEIRO_ORIGEM, BANCO = process.env.ROTEIRO_BANCO;
assert.ok(BASE && /^http:\/\/127\.0\.0\.1:\d+$/.test(BASE), 'ROTEIRO_BASE deve ser http://127.0.0.1:<porta> (só servidor local)');
assert.ok(ORIGEM && /^https:\/\/[a-z0-9.-]+\.test:\d+$/.test(ORIGEM), 'ROTEIRO_ORIGEM deve ser um nome .test local');
// Só o banco de trabalho do cluster descartável, em 127.0.0.1: nunca um banco real.
assert.ok(BANCO && /^postgresql:\/\/kidmais_descartavel@127\.0\.0\.1:\d+\/kidmais_pacotes_v1_descartavel$/.test(BANCO), 'ROTEIRO_BANCO só aceita o cluster descartável local');
const proibidos = (process.env.ROTEIRO_PROIBIDOS || '').split('|').filter(Boolean);
const host = new URL(ORIGEM).host;
// Como o proxy local: Host público e protocolo https.
const cabecalhos = { host, 'x-forwarded-proto': 'https', 'x-forwarded-host': host };

const resultados = [];
const conferir = async (nome, f) => {
  try { const det = await f(); resultados.push({ nome, ok: true, ...(det ? { det } : {}) }); }
  catch (e) { resultados.push({ nome, ok: false, erro: String(e.message).slice(0, 300) }); }
};
// node:http e não fetch: o fetch do Node descarta o cabeçalho Host, e o proxy local manda o Host público.
const pedir = (metodo, caminho, extra = {}) => new Promise((ok, falha) => {
  const u = new URL(BASE + caminho);
  const q = request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method: metodo, headers: { ...cabecalhos, ...(extra.headers || {}) } }, (r) => {
    const partes = []; r.on('data', (c) => partes.push(c));
    r.on('end', () => ok({ status: r.statusCode, tipo: String(r.headers['content-type'] || ''), cache: String(r.headers['cache-control'] || ''), corpo: Buffer.concat(partes) }));
  });
  q.on('error', falha);
  if (extra.body) q.write(extra.body);
  q.end();
});

const banco = new Client({ connectionString: BANCO });
await banco.connect();
const abertos = async () => Number((await banco.query("SELECT count(*) AS n FROM festa_equipe_convite_eventos WHERE tipo = 'LINK_ABERTO'")).rows[0].n);
const eventos = async () => Number((await banco.query('SELECT count(*) AS n FROM festa_equipe_convite_eventos')).rows[0].n);
try {
  const antes = { abertos: await abertos(), eventos: await eventos() };

  await conferir('1. GET /acesso/equipe: HTML genérico, sem indexação e sem Referer', async () => {
    const r = await pedir('GET', '/acesso/equipe');
    assert.equal(r.status, 200);
    assert.match(r.tipo, /^text\/html/);
    const html = r.corpo.toString('utf8');
    assert.match(html, /<title>Convite de trabalho · iA\.Fest<\/title>/);
    assert.match(html, /<meta name="robots" content="noindex, nofollow"\s*\/?>/);
    assert.match(html, /<meta name="referrer" content="no-referrer"\s*\/?>/);
    assert.match(html, /Você recebeu um convite para trabalhar em uma festa/);
    for (const p of proibidos) assert.ok(!html.includes(p), 'GET não traz: ' + p);
    assert.doesNotMatch(html, /R\$\s?\d/, 'GET não traz valor');
    return { status: r.status, tipo: r.tipo, bytes: r.corpo.length };
  });

  await conferir('2. HEAD /acesso/equipe: sem corpo', async () => {
    const r = await pedir('HEAD', '/acesso/equipe');
    assert.equal(r.status, 200);
    assert.equal(r.corpo.length, 0);
    return { status: r.status, bytes: r.corpo.length };
  });

  await conferir('3. GET e HEAD em /api/acesso/equipe: 405 sem corpo', async () => {
    const det = {};
    for (const m of ['GET', 'HEAD']) {
      const r = await pedir(m, '/api/acesso/equipe');
      assert.equal(r.status, 405, m);
      if (m === 'HEAD') assert.equal(r.corpo.length, 0);
      for (const p of proibidos) assert.ok(!r.corpo.toString('utf8').includes(p), m + ' não traz: ' + p);
      det[m] = { status: r.status, bytes: r.corpo.length };
    }
    return det;
  });

  await conferir('4. Nada gravado por GET e HEAD (nenhum evento, nenhum LINK_ABERTO)', async () => {
    const depois = { abertos: await abertos(), eventos: await eventos() };
    assert.deepEqual(depois, antes);
    return { antes, depois };
  });

  const arquivo = process.env.ROTEIRO_SEGREDO_ARQUIVO;
  if (!arquivo) resultados.push({ nome: '5. POST ver grava a abertura', ok: true, det: 'PULADO: sem ROTEIRO_SEGREDO_ARQUIVO' });
  else await conferir('5. Só o POST "ver" grava a abertura (LINK_ABERTO +1)', async () => {
    const segredo = readFileSync(arquivo, 'utf8').trim();
    assert.match(segredo, /^[A-Za-z0-9_-]{43}$/, 'arquivo do segredo no formato certo');
    // GET e HEAD da página com o fragmento: o fragmento não sai do navegador; aqui o caminho é o mesmo e nada muda.
    await pedir('GET', '/acesso/equipe'); await pedir('HEAD', '/acesso/equipe');
    assert.equal(await abertos(), antes.abertos, 'ainda sem abertura antes do POST');
    const r = await pedir('POST', '/api/acesso/equipe', { headers: { 'content-type': 'application/json', origin: ORIGEM, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ acao: 'ver', segredo }) });
    assert.equal(r.status, 200);
    // r5 (P3 do Astra): a resposta com os detalhes do convite nunca fica em cache.
    assert.match(r.cache, /(^|,\s*)no-store(\s*,|$)/, 'POST ver com Cache-Control: no-store');
    const j = JSON.parse(r.corpo.toString('utf8'));
    assert.equal(j.data?.situacao, 'ABERTA');
    assert.ok(!r.corpo.toString('utf8').includes(segredo), 'a resposta não devolve o segredo');
    const depois = await abertos();
    assert.equal(depois, antes.abertos + 1);
    return { status: r.status, cache: r.cache, abertosAntes: antes.abertos, abertosDepois: depois };
  });
} finally { await banco.end(); }

for (const r of resultados) console.log((r.ok ? 'OK    ' : 'FALHOU') + ' ' + r.nome + (r.det ? ' ' + JSON.stringify(r.det) : '') + (r.erro ? ' :: ' + r.erro : ''));
const falhas = resultados.filter(r => !r.ok).length;
console.log(`roteiro HTTP: ${resultados.length - falhas} de ${resultados.length} conferências OK`);
process.exitCode = falhas ? 1 : 0;
