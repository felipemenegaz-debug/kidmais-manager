/* eslint-disable @typescript-eslint/no-require-imports */
// B-16 (plano rev. 4.1, §6 e §8 item 3): o verificador da barreira contra um PostgreSQL 18 DESCARTÁVEL real.
// Casos N-1…N-17c e E-2, cada um num banco próprio criado e removido pelo teste; mais a medição local de L (E-6 local).
// Exige KIDMAIS_B16_PG=127.0.0.1:<porta ≥ 55500> com o papel kidmais_descartavel (superusuário do cluster sintético) e
// max_prepared_transactions > 0. Sem a variável, os testes são pulados com o motivo. Nunca usa DATABASE_URL nem PG*.
// Resultados esperados (§6): DO = detecção obrigatória; BB = bloqueio; LA = lacuna aceita (só registra o comportamento).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Client } = require('pg');
const b = require('./barreira-drenagem.cjs');

for (const k of Object.keys(process.env)) if (/^PG/.test(k) || /DATABASE_URL$/i.test(k)) delete process.env[k];
const ALVO = /^127\.0\.0\.1:(\d{5})$/.exec(process.env.KIDMAIS_B16_PG ?? '');
const PULAR = !ALVO || Number(ALVO[1]) < 55500 ? 'defina KIDMAIS_B16_PG=127.0.0.1:<porta do cluster descartável>' : false;
const PORTA = ALVO ? Number(ALVO[1]) : 0;
const PAPEL = 'kidmais_descartavel';
// PG 18: sessão aberta e ociosa publica as estatísticas em até ~10 s (intervalo ocioso do pgstat); L local com margem.
const L_MS = Number(process.env.KIDMAIS_B16_L_MS ?? 11000);
// Janela de DRENAGEM encurtada só no descartável (em staging/production é fixa em 120 s).
const JANELA_S = Number(process.env.KIDMAIS_B16_JANELA_S ?? 2);
const RELATORIO = process.env.KIDMAIS_B16_RELATORIO;
const registro = [];

const conectar = async (database, extra = {}) => { const c = new Client({ host: '127.0.0.1', port: PORTA, user: PAPEL, database, ...extra }); c.on('error', () => undefined); await c.connect(); return c; };
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
let admin;
let seq = 0;

const SEMENTE = `
CREATE TABLE a (id serial PRIMARY KEY, v int NOT NULL DEFAULT 0);
CREATE TABLE b (id serial PRIMARY KEY, v int NOT NULL DEFAULT 0);
INSERT INTO a (v) SELECT g FROM generate_series(1, 5) g;
INSERT INTO b (v) SELECT g FROM generate_series(1, 5) g;
CREATE SEQUENCE s_cache CACHE 20;
CREATE TABLE whatsapp_atendimento_mensagens (id serial PRIMARY KEY, estado text NOT NULL);
CREATE TABLE marketing_automacao_execucoes (id serial PRIMARY KEY, estado text NOT NULL);
CREATE TABLE convite_geracoes (id serial PRIMARY KEY, estado text NOT NULL);
INSERT INTO marketing_automacao_execucoes (estado) VALUES ('ENTREGUE'), ('AGENDADA');
INSERT INTO convite_geracoes (estado) VALUES ('CONCLUIDA');`;

/** Banco novo com a semente; espera as estatísticas da semente serem publicadas antes de devolver. */
async function banco() {
  const nome = `b16_${process.pid}_${++seq}`;
  await admin.query(`CREATE DATABASE ${nome}`);
  const c = await conectar(nome);
  await c.query(SEMENTE);
  await c.end();
  await publicado(nome, 'public.a', (x) => x.ins >= 5);
  await semSessoes(nome);
  return nome;
}
async function remover(nome) {
  await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [nome]);
  await admin.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`);
}
/** Espera até a relação mostrar o contador esperado (publicação), visto por outra conexão. */
async function publicado(nome, rel, cond, ms = 20000) {
  const c = await conectar(nome);
  try {
    await c.query("SET stats_fetch_consistency = 'none'");
    const fim = Date.now() + ms;
    for (;;) {
      const r = (await c.query("SELECT n_tup_ins AS ins, n_tup_upd AS upd, n_tup_del AS del FROM pg_stat_user_tables WHERE schemaname || '.' || relname = $1", [rel])).rows[0];
      if (r && cond({ ins: Number(r.ins), upd: Number(r.upd), del: Number(r.del) })) return Date.now();
      if (Date.now() > fim) throw new Error(`não publicado: ${rel}`);
      await esperar(50);
    }
  } finally { await c.end(); }
}
async function semSessoes(nome, ms = 10000) {
  const fim = Date.now() + ms;
  // A conexão do próprio verificador (durante entreLeituras/ganchos) não conta.
  while ((await admin.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND application_name IS DISTINCT FROM 'kidmais-barreira-b16'", [nome])).rows[0].n > 0) {
    if (Date.now() > fim) throw new Error('sessões não encerraram');
    await esperar(50);
  }
}
/** Escreve numa sessão nova, encerra e espera a sessão sumir (a saída publica as estatísticas). */
async function escrever(nome, sql, { rel = 'public.b', antes } = {}) {
  const c = await conectar(nome);
  await c.query(sql);
  await c.end();
  await semSessoes(nome);
  if (rel) await publicado(nome, rel, (x) => x.ins + x.upd + x.del > (antes ?? 5));
}

const env = (nome, extra = {}) => ({ KIDMAIS_BARREIRA_DESCARTAVEL: `127.0.0.1:${PORTA}/${nome}`, ...extra });
const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'b16-cadeia-'));
const rodar = (modo, nome, dir, extra = [], deps = {}, e = {}) => b.principal([modo, '--alvo', 'descartavel', ...(dir ? ['--dir', dir] : []), ...(['natural', 'filas'].includes(modo) ? [] : ['--l-ms', String(L_MS)]),
  ...(modo === 'drenagem' ? ['--janela-s', String(JANELA_S)] : []), ...extra], env(nome, e), deps);
const bloqueada = (r) => r.codigo === 1 && r.saida.motivo === 'CADEIA_BLOQUEADA';
const motivos = (r) => [...(r.saida.julgamento?.falhas ?? []), ...(r.saida.julgamento?.inconclusivos ?? [])].map((x) => x.motivo);
function anotar(caso, esperado, r, extra = {}) {
  registro.push({ caso, esperado, codigo: r.codigo, resultado: r.saida.resultado, motivo: r.saida.motivo ?? motivos(r).join(',') ?? '', informacao: (r.saida.julgamento?.informacao ?? []).map((x) => x.motivo), residuo: (r.saida.julgamento?.residuo ?? []).map((x) => x.motivo), ...extra });
}

async function caso(titulo, fn, timeout = 180000) {
  test(titulo, { skip: PULAR, timeout }, async () => {
    const nome = await banco();
    const dir = pasta();
    try { await fn(nome, dir); } finally { await remover(nome); fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

const casoLongo = (titulo, fn) => caso(titulo, fn, 600000);

test.before(async () => {
  if (PULAR) return;
  admin = await conectar('postgres');
  const r = (await admin.query("SELECT current_setting('cluster_name') AS n, current_setting('max_prepared_transactions')::int AS p, current_setting('server_version_num')::int AS v")).rows[0];
  assert.equal(r.n, PAPEL, 'cluster sintético (cluster_name)');
  assert.ok(r.p > 0, 'max_prepared_transactions > 0');
  assert.ok(r.v >= 150000);
});
test.after(async () => {
  if (admin) await admin.end();
  if (RELATORIO && registro.length) fs.writeFileSync(RELATORIO, JSON.stringify(registro, null, 1));
});

caso('controle: drenagem sem escritor = PASS; rechecar e fechar encadeados PASS; cadeia fechada recusa novas leituras', async (nome, dir) => {
  const r = await rodar('drenagem', nome, dir);
  anotar('controle-drenagem', 'PASS', r);
  assert.equal(r.codigo, 0, JSON.stringify(r.saida));
  assert.equal((await rodar('rechecar', nome, dir)).codigo, 0);
  assert.equal((await rodar('fechar', nome, dir)).codigo, 0);
  const depois = await rodar('rechecar', nome, dir);
  assert.deepEqual([depois.codigo, depois.saida.motivo], [1, 'CADEIA_FECHADA']);
  assert.deepEqual((await rodar('drenagem', nome, dir)).saida.motivo, 'CADEIA_JA_EXISTE');
});

caso('N-1 escrita curta entre as leituras = FALHA (DO)', async (nome, dir) => {
  const r = await rodar('drenagem', nome, dir, [], { entreLeituras: () => escrever(nome, 'UPDATE b SET v = v + 1 WHERE id = 1') });
  anotar('N-1', 'DO', r);
  assert.deepEqual([r.codigo, motivos(r)], [1, ['DML_NO_INTERVALO']]);
});

caso('N-2 rollback e savepoint contam = FALHA (DO)', async (nome, dir) => {
  const r = await rodar('drenagem', nome, dir, [], { entreLeituras: () => escrever(nome, 'BEGIN; INSERT INTO b (v) VALUES (1); ROLLBACK;') });
  anotar('N-2 rollback', 'DO', r);
  // O INSERT desfeito conta no DML e também avança a sequência do serial (as duas detecções são corretas).
  assert.deepEqual([r.codigo, motivos(r)], [1, ['DML_NO_INTERVALO', 'SEQUENCIA_AVANCOU']], JSON.stringify(r.saida));
  assert.ok(bloqueada(await rodar('rechecar', nome, dir)), 'a FALHA bloqueia a cadeia');
  // Savepoint numa cadeia nova (a anterior está bloqueada).
  const dir2 = pasta();
  try {
    const base2 = await rodar('drenagem', nome, dir2);
    assert.equal(base2.codigo, 0, JSON.stringify(base2.saida));
    const r2 = await rodar('rechecar', nome, dir2, [], { entreLeituras: () => escrever(nome, 'BEGIN; SAVEPOINT p; UPDATE a SET v = 0 WHERE id = 1; ROLLBACK TO SAVEPOINT p; COMMIT;', { rel: 'public.a', antes: 5 }) });
    anotar('N-2 savepoint', 'DO', r2);
    assert.deepEqual([r2.codigo, motivos(r2)], [1, ['DML_NO_INTERVALO']], JSON.stringify(r2.saida));
  } finally { fs.rmSync(dir2, { recursive: true, force: true }); }
});

caso('N-3 amostras dentro de uma transação explícita: o verificador recusa', async (nome) => {
  const c = await b.conectar({ host: '127.0.0.1', port: PORTA, user: PAPEL, database: nome });
  try {
    await c.query('BEGIN');
    await assert.rejects(b.amostra(c), (e) => e.resultado === 'RECUSADO' && e.motivo === 'AMOSTRA_EM_TRANSACAO');
    registro.push({ caso: 'N-3', esperado: 'recusa', resultado: 'RECUSADO', motivo: 'AMOSTRA_EM_TRANSACAO' });
  } finally { await c.end(); }
});

caso('N-4 escrita perto do fechamento: renovação ou detecção no intervalo seguinte (DO)', async (nome, dir) => {
  const w = await conectar(nome);
  try {
    const r = await rodar('drenagem', nome, dir, [], { entreLeituras: async () => { await w.query('UPDATE b SET v = v + 1 WHERE id = 2'); } });
    let detectado = r.codigo === 1 && motivos(r).includes('DML_NO_INTERVALO');
    let r2;
    if (!detectado) { r2 = await rodar('rechecar', nome, dir); detectado = r2.codigo === 1 && motivos(r2).includes('DML_NO_INTERVALO'); }
    anotar('N-4', 'DO', r, { renovacoes: r.saida.renovacoes, detectadoNoSeguinte: !!r2 });
    assert.ok(detectado, JSON.stringify({ r: r.saida, r2: r2?.saida }));
  } finally { await w.end(); }
});

caso('N-5 sessão com nome de cron ativa ou em transação = INCONCLUSIVO (sessão estranha; DO)', async (nome, dir) => {
  const cron = await conectar(nome, { application_name: 'kidmais-assinatura-cron' });
  const espera = cron.query('SELECT pg_sleep(60)').catch(() => undefined);
  try {
    await esperar(200);
    const r = await rodar('drenagem', nome, dir);
    anotar('N-5 ativa', 'DO', r);
    assert.deepEqual([r.codigo, r.saida.motivo], [3, 'SESSAO_ESTRANHA_ATIVA']);
  } finally { await admin.query("SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE application_name = 'kidmais-assinatura-cron'"); await espera; }
  await cron.query('BEGIN');
  try {
    const r = await rodar('natural', nome, null, ['--teto-s', '4']);
    anotar('N-5 em transação (natural)', 'DO', r);
    assert.deepEqual([r.codigo, r.saida.motivo], [3, 'NAO_DRENOU_NO_PRAZO'], JSON.stringify(r.saida));
  } finally { await cron.query('ROLLBACK'); await cron.end(); }
});

caso('N-6 escrita de ferramenta: dentro do intervalo FALHA (DO); antes de Sa e depois de Sb ficam fora dele', async (nome, dir) => {
  await escrever(nome, 'UPDATE b SET v = v + 1 WHERE id = 3');
  const r = await rodar('drenagem', nome, dir);
  anotar('N-6 antes', 'PASS', r);
  assert.equal(r.codigo, 0, JSON.stringify(r.saida));
  const r2 = await rodar('rechecar', nome, dir, [], { entreLeituras: () => escrever(nome, 'UPDATE b SET v = v + 1 WHERE id = 3', { antes: 6 }) });
  anotar('N-6 dentro', 'DO', r2);
  assert.deepEqual([r2.codigo, motivos(r2)], [1, ['DML_NO_INTERVALO']]);
});

/** Aplicador simulado: transação com o SQL dado, conjunto lido antes do COMMIT, gravado num arquivo. */
async function aplicador(nome, sql, dir) {
  const c = await conectar(nome);
  try {
    await c.query('BEGIN');
    await c.query(sql);
    const conjunto = await b.conjuntoDaTransacao(c);
    await c.query('COMMIT');
    const f = path.join(dir, 'conjunto.json');
    fs.writeFileSync(f, JSON.stringify(conjunto));
    return f;
  } finally { await c.end(); await semSessoes(nome); }
}

caso('N-7 escrita concorrente durante o aplicador: fora do conjunto FALHA com (a) e bloqueia a cadeia; dentro resíduo; com (c) resíduo (LA)', async (nome, dir) => {
  assert.equal((await rodar('drenagem', nome, dir)).codigo, 0);
  assert.equal((await rodar('aplicador-pre', nome, dir, ['--k', '1'])).codigo, 0);
  const conj = await aplicador(nome, 'INSERT INTO a (v) VALUES (100)', dir);
  await escrever(nome, 'UPDATE b SET v = v + 1 WHERE id = 4');
  const r = await rodar('aplicador-pos', nome, dir, ['--k', '1', '--conjunto', conj]);
  anotar('N-7 fora (a)', 'DO', r);
  assert.deepEqual([r.codigo, motivos(r)], [1, ['DML_FORA_DO_CONJUNTO']]);
  const depois = await rodar('aplicador-pre', nome, dir, ['--k', '2']);
  anotar('N-7 depois da FALHA', 'bloqueio', depois);
  assert.ok(bloqueada(depois), JSON.stringify(depois.saida));
  // Dentro do conjunto e regra (c): cada uma na sua cadeia.
  const dir2 = pasta();
  try {
    assert.equal((await rodar('drenagem', nome, dir2)).codigo, 0);
    assert.equal((await rodar('aplicador-pre', nome, dir2, ['--k', '2'])).codigo, 0);
    const conj2 = await aplicador(nome, 'INSERT INTO a (v) VALUES (101)', dir2);
    await escrever(nome, 'UPDATE a SET v = v + 1 WHERE id = 1', { rel: 'public.a', antes: 7 });
    const r2 = await rodar('aplicador-pos', nome, dir2, ['--k', '2', '--conjunto', conj2]);
    anotar('N-7 dentro (a)', 'LA', r2);
    assert.equal(r2.codigo, 0, JSON.stringify(r2.saida));
    assert.ok(r2.saida.julgamento.residuo.some((x) => x.relacao === 'public.a'));
    assert.equal((await rodar('aplicador-pre', nome, dir2, ['--k', '3'])).codigo, 0);
    await aplicador(nome, 'INSERT INTO a (v) VALUES (102)', dir2);
    await escrever(nome, 'UPDATE b SET v = v + 1 WHERE id = 4', { antes: 6 });
    const r3 = await rodar('aplicador-pos', nome, dir2, ['--k', '3', '--sem-conjunto']);
    anotar('N-7 fora (c)', 'LA', r3);
    assert.equal(r3.codigo, 0, JSON.stringify(r3.saida));
    assert.ok(r3.saida.julgamento.residuo.every((x) => x.motivo === 'DML_SEM_CONJUNTO_REGRA_C'));
  } finally { fs.rmSync(dir2, { recursive: true, force: true }); }
});

caso('N-8 TRUNCATE = FALHA (reescrita; DO)', async (nome, dir) => {
  const r = await rodar('drenagem', nome, dir, [], { entreLeituras: () => escrever(nome, 'TRUNCATE b', { rel: null }) });
  anotar('N-8', 'DO', r);
  assert.equal(r.codigo, 1);
  assert.ok(motivos(r).includes('REESCRITA'), JSON.stringify(motivos(r)));
});

caso('N-9 DDL (coluna, função, GRANT, política) = FALHA de catálogo no intervalo encadeado (DO), cada um numa cadeia', async (nome) => {
  const ddl = [['coluna', 'ALTER TABLE b ADD COLUMN extra int', 'pg_attribute'], ['função', 'CREATE FUNCTION f9() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$', 'pg_proc'],
    ['GRANT', 'GRANT SELECT ON b TO PUBLIC', 'pg_class'], ['política', 'CREATE POLICY p9 ON b USING (true)', 'pg_policy']];
  for (const [rotulo, sql, catalogo] of ddl) {
    const d = pasta();
    try {
      assert.equal((await rodar('drenagem', nome, d)).codigo, 0, rotulo);
      await escrever(nome, sql, { rel: null });
      const r = await rodar('rechecar', nome, d);
      anotar(`N-9 ${rotulo}`, 'DO', r);
      assert.equal(r.codigo, 1, rotulo);
      assert.ok(r.saida.julgamento.falhas.some((x) => x.motivo === 'CATALOGO' && x.catalogo === catalogo), `${rotulo}: ${JSON.stringify(r.saida.julgamento.falhas.map((x) => x.catalogo))}`);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  }
});

caso('N-10 sequência com cache: nextval dentro do cache não aparece (LA)', async (nome, dir) => {
  const w = await conectar(nome);
  try {
    await w.query("SELECT nextval('s_cache')");
    await esperar(L_MS + 200);
    const r = await rodar('drenagem', nome, dir, [], { entreLeituras: async () => { await w.query("SELECT nextval('s_cache')"); } });
    anotar('N-10', 'LA', r, { observado: r.codigo === 0 ? 'nextval dentro do cache não publicado (lacuna)' : 'detectado' });
    assert.equal(r.codigo, 0, JSON.stringify(r.saida));
  } finally { await w.end(); }
});

caso('N-11 transação preparada = FALHA (DO)', async (nome, dir) => {
  try {
    const r = await rodar('drenagem', nome, dir, [], { entreLeituras: () => escrever(nome, "BEGIN; INSERT INTO b (v) VALUES (11); PREPARE TRANSACTION 'b16_n11';", { rel: null }) });
    anotar('N-11', 'DO', r);
    assert.equal(r.codigo, 1);
    assert.ok(motivos(r).includes('TRANSACAO_PREPARADA'), JSON.stringify(motivos(r)));
  } finally { await admin.query("SELECT 1 FROM pg_prepared_xacts WHERE gid = 'b16_n11'").then(async (x) => { if (x.rowCount) { const c = await conectar(nome); await c.query("ROLLBACK PREPARED 'b16_n11'"); await c.end(); } }); }
});

caso('N-12 sessão encerrada de forma anormal = INCONCLUSIVO', async (nome, dir) => {
  const v = await conectar(nome, { application_name: 'b16-vitima' });
  await esperar(L_MS + 200);
  const r = await rodar('drenagem', nome, dir, [], { entreLeituras: async () => {
    await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'b16-vitima'");
    await semSessoes(nome, 120000);
  } });
  await v.end().catch(() => undefined);
  anotar('N-12', 'INCONCLUSIVO', r);
  assert.equal(r.codigo, 3, JSON.stringify(r.saida));
  assert.ok(motivos(r).includes('SESSOES_ENCERRADAS_ANORMALMENTE'));
});

caso('N-13 visibilidade insuficiente (papel sem pg_read_all_stats vendo sessão de outro papel) = INCONCLUSIVO', async (nome, dir) => {
  await admin.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'b16_leitor') THEN CREATE ROLE b16_leitor LOGIN; END IF; END $$");
  const outro = await conectar(nome);
  try {
    const r = await rodar('drenagem', nome, dir, [], {}, { KIDMAIS_BARREIRA_PAPEL: 'b16_leitor' });
    anotar('N-13', 'INCONCLUSIVO', r);
    assert.deepEqual([r.codigo, r.saida.motivo], [3, 'VISIBILIDADE_INSUFICIENTE']);
  } finally { await outro.end(); }
});

caso('N-14 sessão nasce, escreve e encerra entre os contadores e A2: [Sa,Sb] PASS e detecção no intervalo seguinte (DO)', async (nome, dir) => {
  let feito = false;
  const r = await rodar('drenagem', nome, dir, [], { ganchos: { sb: { aposContadores: async () => {
    if (feito) return;
    feito = true;
    const c = await conectar(nome);
    await c.query('UPDATE b SET v = v + 1 WHERE id = 5');
    await c.end();
    await semSessoes(nome);
  } } } });
  anotar('N-14 [Sa,Sb]', 'LA na parte final', r);
  assert.equal(r.codigo, 0, JSON.stringify(r.saida));
  assert.ok(feito);
  await publicado(nome, 'public.b', (x) => x.upd >= 1);
  const r2 = await rodar('rechecar', nome, dir);
  anotar('N-14 seguinte', 'DO', r2);
  assert.deepEqual([r2.codigo, motivos(r2)], [1, ['DML_NO_INTERVALO']]);
});

caso('N-15 catálogo ilegível (sem SELECT em pg_policy) = INCONCLUSIVO', async (nome, dir) => {
  await admin.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'b16_leitor') THEN CREATE ROLE b16_leitor LOGIN; END IF; END $$");
  const c = await conectar(nome);
  await c.query('REVOKE SELECT ON pg_catalog.pg_policy FROM PUBLIC');
  await c.end();
  await semSessoes(nome);
  const r = await rodar('drenagem', nome, dir, [], {}, { KIDMAIS_BARREIRA_PAPEL: 'b16_leitor' });
  anotar('N-15', 'INCONCLUSIVO', r);
  assert.deepEqual([r.codigo, r.saida.motivo], [3, 'CATALOGO_ILEGIVEL']);
});

const MIGRACAO_095_SIMULADA = `
CREATE TABLE nova (id serial PRIMARY KEY, a_id int REFERENCES a(id), criada timestamptz NOT NULL DEFAULT now());
CREATE INDEX nova_a ON nova (a_id);
CREATE FUNCTION nova_trava() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
CREATE TRIGGER nova_trava BEFORE UPDATE ON nova FOR EACH ROW EXECUTE FUNCTION nova_trava();
GRANT SELECT ON nova TO PUBLIC;
INSERT INTO nova (a_id) SELECT id FROM a;
UPDATE a SET v = v + 10 WHERE id = 1;`;

caso('N-16 migration com DDL legítimo sem concorrência: aplicador PASS com a diferença listada; rechecar e fechar PASS (base S_pós)', async (nome, dir) => {
  assert.equal((await rodar('drenagem', nome, dir)).codigo, 0);
  assert.equal((await rodar('aplicador-pre', nome, dir, ['--k', '1'])).codigo, 0);
  const conj = await aplicador(nome, MIGRACAO_095_SIMULADA, dir);
  assert.deepEqual(JSON.parse(fs.readFileSync(conj, 'utf8')).tabelas, ['public.a', 'public.nova']);
  await publicado(nome, 'public.nova', (x) => x.ins >= 5);
  const r = await rodar('aplicador-pos', nome, dir, ['--k', '1', '--conjunto', conj]);
  anotar('N-16 aplicador', 'PASS', r);
  assert.equal(r.codigo, 0, JSON.stringify(r.saida));
  const info = r.saida.julgamento.informacao.map((x) => x.motivo);
  assert.ok(info.includes('CATALOGO_NO_APLICADOR_LACUNA'), JSON.stringify(info));
  const r2 = await rodar('rechecar', nome, dir);
  anotar('N-16 rechecar', 'PASS', r2);
  assert.equal(r2.codigo, 0, JSON.stringify(r2.saida));
  assert.equal((await rodar('fechar', nome, dir)).codigo, 0);
});

const DDL_CONCORRENTE = "CREATE FUNCTION estranha() RETURNS int LANGUAGE sql AS $$ SELECT 2 $$; GRANT SELECT ON b TO PUBLIC;";

caso('N-17 DDL concorrente fora do conjunto durante o aplicador: catálogo como lacuna listada (LA)', async (nome, dir) => {
  assert.equal((await rodar('drenagem', nome, dir)).codigo, 0);
  assert.equal((await rodar('aplicador-pre', nome, dir, ['--k', '1'])).codigo, 0);
  const conj = await aplicador(nome, MIGRACAO_095_SIMULADA, dir);
  await escrever(nome, DDL_CONCORRENTE, { rel: null });
  await publicado(nome, 'public.nova', (x) => x.ins >= 5);
  const r = await rodar('aplicador-pos', nome, dir, ['--k', '1', '--conjunto', conj]);
  anotar('N-17', 'LA', r);
  assert.equal(r.codigo, 0, JSON.stringify(r.saida));
  assert.ok(r.saida.julgamento.informacao.some((x) => x.motivo === 'CATALOGO_NO_APLICADOR_LACUNA' && x.catalogo === 'pg_proc'));
});

caso('N-17b o mesmo DDL publicado depois de S_pós: FALHA no intervalo seguinte (DO)', async (nome, dir) => {
  assert.equal((await rodar('drenagem', nome, dir)).codigo, 0);
  assert.equal((await rodar('aplicador-pre', nome, dir, ['--k', '1'])).codigo, 0);
  const conj = await aplicador(nome, MIGRACAO_095_SIMULADA, dir);
  await publicado(nome, 'public.nova', (x) => x.ins >= 5);
  assert.equal((await rodar('aplicador-pos', nome, dir, ['--k', '1', '--conjunto', conj])).codigo, 0);
  await escrever(nome, DDL_CONCORRENTE, { rel: null });
  const r = await rodar('rechecar', nome, dir);
  anotar('N-17b', 'DO', r);
  assert.equal(r.codigo, 1);
  assert.deepEqual([...new Set(r.saida.julgamento.falhas.map((x) => x.catalogo))].sort(), ['pg_class', 'pg_proc']);
});

caso('N-17c DDL + DML concorrente fora do conjunto durante o aplicador: FALHA (DO)', async (nome, dir) => {
  assert.equal((await rodar('drenagem', nome, dir)).codigo, 0);
  assert.equal((await rodar('aplicador-pre', nome, dir, ['--k', '1'])).codigo, 0);
  const conj = await aplicador(nome, MIGRACAO_095_SIMULADA, dir);
  await escrever(nome, DDL_CONCORRENTE + ' UPDATE b SET v = v + 1 WHERE id = 1;');
  const r = await rodar('aplicador-pos', nome, dir, ['--k', '1', '--conjunto', conj]);
  anotar('N-17c', 'DO', r);
  assert.deepEqual([r.codigo, motivos(r)], [1, ['DML_FORA_DO_CONJUNTO']]);
});

caso('E-2 item preso na janela: filas, natural e rechecar bloqueiam (BB); controle: resolvido pelo módulo, a janela segue', async (nome, dir) => {
  await escrever(nome, "INSERT INTO marketing_automacao_execucoes (estado) VALUES ('PROCESSANDO'); INSERT INTO convite_geracoes (estado) VALUES ('RESERVADA');", { rel: 'public.marketing_automacao_execucoes', antes: 2 });
  const f = await rodar('filas', nome, null);
  anotar('E-2 filas', 'BB', f);
  assert.deepEqual([f.codigo, f.saida.motivo], [3, 'ITENS_EM_PROCESSAMENTO']);
  assert.equal(f.saida.filas.marketing_automacao_execucoes.emProcessamento, 1);
  assert.equal(f.saida.filas.convite_geracoes.emProcessamento, 1);
  assert.equal(f.saida.filas.whatsapp_atendimento_retencao_execucoes.ausente, true, 'tabela ausente = zero com "ausente"');
  const n = await rodar('natural', nome, null, ['--teto-s', '4']);
  anotar('E-2 natural', 'BB', n);
  assert.deepEqual([n.codigo, n.saida.motivo], [3, 'NAO_DRENOU_NO_PRAZO']);
  const d = await rodar('drenagem', nome, dir);
  anotar('E-2 drenagem', 'BB', d);
  assert.equal(d.codigo, 3);
  assert.ok(motivos(d).includes('ITENS_EM_PROCESSAMENTO'));
  // Controle (E2b-LIMPAR fora da janela): a recuperação do módulo leva os itens a estados finais.
  await escrever(nome, "UPDATE marketing_automacao_execucoes SET estado = 'INCERTA' WHERE estado = 'PROCESSANDO'; UPDATE convite_geracoes SET estado = 'INCERTA' WHERE estado = 'RESERVADA';", { rel: 'public.marketing_automacao_execucoes', antes: 3 });
  assert.equal((await rodar('filas', nome, null)).codigo, 0);
  const n2 = await rodar('natural', nome, null, ['--teto-s', '10']);
  anotar('E-2 controle natural', 'PASS', n2);
  assert.equal(n2.codigo, 0, JSON.stringify(n2.saida));
  const dir2 = pasta();
  try { assert.equal((await rodar('drenagem', nome, dir2)).codigo, 0); } finally { fs.rmSync(dir2, { recursive: true, force: true }); }
});

const RETENCAO = 'CREATE TABLE whatsapp_atendimento_retencao_execucoes (id serial PRIMARY KEY, estado text NOT NULL);';

caso('E-2b cada tabela × cada estado em processamento conta (retenção presente); estados finais não contam', async (nome) => {
  await escrever(nome, RETENCAO, { rel: null });
  for (const f of b.FILAS) {
    for (const estado of f.estados) {
      await escrever(nome, `INSERT INTO ${f.tabela} (estado) VALUES ('${estado}')`, { rel: null });
      const r = await rodar('filas', nome, null);
      anotar(`E-2b ${f.tabela}.${estado}`, 'BB', r);
      assert.deepEqual([r.codigo, r.saida.filas[f.tabela].emProcessamento], [3, 1], `${f.tabela}.${estado}`);
      await escrever(nome, `UPDATE ${f.tabela} SET estado = 'FINAL_SIMULADO' WHERE estado = '${estado}'`, { rel: null });
    }
  }
  const r = await rodar('filas', nome, null);
  assert.equal(r.codigo, 0, JSON.stringify(r.saida));
  assert.equal(r.saida.filas.whatsapp_atendimento_retencao_execucoes.ausente, undefined);
});

caso('E-2c item preso bloqueia rechecar, aplicador-pre e fechar (cada um numa cadeia aberta) e a cadeia fica BLOQUEADA', async (nome) => {
  for (const modo of ['rechecar', 'aplicador-pre', 'fechar']) {
    const d = pasta();
    try {
      assert.equal((await rodar('drenagem', nome, d)).codigo, 0, modo);
      await escrever(nome, "INSERT INTO marketing_automacao_execucoes (estado) VALUES ('ENVIANDO')", { rel: null });
      const r = await rodar(modo, nome, d, modo === 'aplicador-pre' ? ['--k', '1'] : []);
      anotar(`E-2c ${modo}`, 'BB', r);
      // O item só aparece numa cadeia aberta por uma escrita: o intervalo reprova pelo DML e acusa também a fila.
      assert.equal(r.codigo, 1, `${modo}: ${JSON.stringify(r.saida)}`);
      assert.ok(motivos(r).includes('ITENS_EM_PROCESSAMENTO') && motivos(r).includes('DML_NO_INTERVALO'), modo);
      await escrever(nome, "UPDATE marketing_automacao_execucoes SET estado = 'INCERTA' WHERE estado = 'ENVIANDO'", { rel: null });
      assert.ok(bloqueada(await rodar('rechecar', nome, d)), `${modo}: cadeia bloqueada mesmo depois de resolvido`);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  }
});

caso('P2-04 search_path do banco sem public ou com homônima vazia antes: a fila real em public continua contada', async (nome) => {
  await escrever(nome, "INSERT INTO marketing_automacao_execucoes (estado) VALUES ('PROCESSANDO')", { rel: null });
  const c = await conectar(nome);
  await c.query('CREATE SCHEMA outro; CREATE TABLE outro.marketing_automacao_execucoes (id serial PRIMARY KEY, estado text NOT NULL);');
  await c.query(`ALTER DATABASE ${nome} SET search_path = pg_catalog`);
  await c.end();
  await semSessoes(nome);
  const r1 = await rodar('filas', nome, null);
  anotar('P2-04 search_path=pg_catalog', 'BB', r1);
  assert.deepEqual([r1.codigo, r1.saida.filas.marketing_automacao_execucoes.emProcessamento], [3, 1], JSON.stringify(r1.saida));
  const c2 = await conectar(nome);
  await c2.query(`ALTER DATABASE ${nome} SET search_path = outro, public`);
  await c2.end();
  await semSessoes(nome);
  const r2 = await rodar('filas', nome, null);
  anotar('P2-04 homônima antes de public', 'BB', r2);
  assert.deepEqual([r2.codigo, r2.saida.filas.marketing_automacao_execucoes.emProcessamento], [3, 1], JSON.stringify(r2.saida));
  // A drenagem também vê a fila real, e a sessão do verificador fica com search_path = pg_catalog.
  const d = pasta();
  try {
    const r3 = await rodar('drenagem', nome, d);
    assert.equal(r3.codigo, 3);
    assert.ok(motivos(r3).includes('ITENS_EM_PROCESSAMENTO'));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

caso('P2-05 transição E3 → E5 → E5b: escrita na cauda depois do último S_pós é pega pelo FECHAR da cadeia do E3; sem ele, a cadeia nova a absorve', async (nome, dir) => {
  // Cadeia do E3.
  assert.equal((await rodar('drenagem', nome, dir)).codigo, 0);
  assert.equal((await rodar('aplicador-pre', nome, dir, ['--k', '1'])).codigo, 0);
  const conj = await aplicador(nome, 'INSERT INTO a (v) VALUES (500)', dir);
  await publicado(nome, 'public.a', (x) => x.ins >= 6);
  assert.equal((await rodar('aplicador-pos', nome, dir, ['--k', '1', '--conjunto', conj])).codigo, 0);
  // Escrita coordenada na cauda: depois do S_pós, antes da troca de cadeia.
  await escrever(nome, 'UPDATE b SET v = v + 1 WHERE id = 2');
  const fechar = await rodar('fechar', nome, dir);
  anotar('P2-05 FECHAR da cadeia do E3', 'DO', fechar);
  assert.deepEqual([fechar.codigo, motivos(fechar)], [1, ['DML_NO_INTERVALO']]);
  // Controle negativo: sem o FECHAR, a drenagem da cadeia nova (E5b) toma a escrita como base e passa.
  await escrever(nome, 'UPDATE b SET v = v + 1 WHERE id = 3', { antes: 6 });
  const d2 = pasta();
  try {
    const nova = await rodar('drenagem', nome, d2);
    anotar('P2-05 cadeia nova sem FECHAR (absorve)', 'controle', nova);
    assert.equal(nova.codigo, 0, 'por isso o FECHAR da cadeia anterior é obrigatório antes da troca');
  } finally { fs.rmSync(d2, { recursive: true, force: true }); }
  // Caminho normal: FECHAR PASS da cadeia 1 e drenagem PASS da cadeia 2.
  const d3 = pasta(), d4 = pasta();
  try {
    assert.equal((await rodar('drenagem', nome, d3)).codigo, 0);
    assert.equal((await rodar('fechar', nome, d3)).codigo, 0);
    assert.equal((await rodar('drenagem', nome, d4)).codigo, 0);
  } finally { fs.rmSync(d3, { recursive: true, force: true }); fs.rmSync(d4, { recursive: true, force: true }); }
});

caso('P3-02 VACUUM (FREEZE) entre as leituras não muda o xmin do catálogo nem os contadores: rechecar PASS', async (nome, dir) => {
  assert.equal((await rodar('drenagem', nome, dir)).codigo, 0);
  const r = await rodar('rechecar', nome, dir, [], { entreLeituras: async () => {
    const c = await conectar(nome);
    await c.query('VACUUM (FREEZE)');
    await c.end();
    await semSessoes(nome);
  } });
  anotar('P3-02 VACUUM FREEZE', 'PASS', r);
  assert.equal(r.codigo, 0, JSON.stringify(r.saida));
});

caso('§4.3(c) sessão anterior ao início da nova instância = FALHA; posterior = PASS', async (nome, dir) => {
  const antiga = await conectar(nome);
  try {
    await esperar(L_MS + 300);
    const r = await rodar('drenagem', nome, dir, ['--instancia-desde', new Date().toISOString()]);
    anotar('4.3c', 'DO', r);
    assert.deepEqual([r.codigo, motivos(r)], [1, ['SESSAO_ANTERIOR_A_INSTANCIA']]);
  } finally { await antiga.end(); }
  await semSessoes(nome);
  const dir2 = pasta();
  try { const r2 = await rodar('drenagem', nome, dir2, ['--instancia-desde', new Date(Date.now() - 60000).toISOString()]); assert.equal(r2.codigo, 0, JSON.stringify(r2.saida)); } finally { fs.rmSync(dir2, { recursive: true, force: true }); }
});

casoLongo('E-6 local: medição de L (escrita → ociosidade → publicação), 20 repetições, sessão que fica aberta', async (nome) => {
  const w = await conectar(nome);
  const amostras = [];
  try {
    for (let i = 0; i < 20; i++) {
      const antes = Number((await admin.query('SELECT 1')).rowCount) && Date.now();
      await w.query('UPDATE b SET v = v + 1 WHERE id = 1');
      const fim = await publicado(nome, 'public.b', (x) => x.upd >= i + 1, 30000);
      amostras.push(fim - antes);
      await esperar(100);
    }
  } finally { await w.end(); }
  const ord = [...amostras].sort((x, y) => x - y);
  registro.push({ caso: 'E-6 local', esperado: 'medição', amostrasMs: amostras, minMs: ord[0], medianaMs: ord[10], maxMs: ord.at(-1) });
  assert.equal(amostras.length, 20);
});
