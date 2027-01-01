/* eslint-disable @typescript-eslint/no-require-imports */
// Aplicador genérico de PRODUÇÃO (120, 121, 110, 111, 115 e 123) com cliente simulado que só CONFIRMA no COMMIT e descarta no
// ROLLBACK: lista fechada com os hashes dos 3 SQL de cada id, sentinelas tiradas do precheck, molduras, estado
// (ausente/presente/parcial e a 115 idempotente), trava de alvo e identidade de produção, conferência só leitura, UMA
// transação precheck → corpo → postcheck → COMMIT, falha de check (RAISE e linha `aprovado`), situação do COMMIT
// (NAO_COMMITADA / CONFIRMADO / DESFEITA_PELO_SERVIDOR / INDETERMINADO), marcador por id, disco cheio e códigos 0/1/2/3.
// Sem rede nem banco. PENDENTE (não existe aqui): prova em PostgreSQL real descartável da cadeia 120 → 121 → 110 → 111 → 115.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const g = require('./migration-generico-production.cjs');
const prd = require('./conexao-production.cjs');
const molde = require('./migration-100-production.cjs');

const raiz = path.resolve(__dirname, '..');
const URL_PROD = 'postgresql://usuario:SENHA_FALSA@dpg-dak750gae00c73fudmg0-a:5432/kidmais_production';
const ENV_PROD = Object.freeze({RENDER: 'true', RENDER_SERVICE_ID: 'srv-dak77m2d0e5s73b8rkkg', KIDMAIS_DEPLOY_ENV: 'production', DATABASE_SSL: 'true',
  DATABASE_SSL_REJECT_UNAUTHORIZED: 'false', DATABASE_URL: URL_PROD});
const ENV_STG = Object.freeze({RENDER: 'true', RENDER_SERVICE_ID: 'srv-daif418ae00c73e8k2gg', KIDMAIS_DEPLOY_ENV: 'staging', DATABASE_SSL: 'false',
  DATABASE_URL: 'postgresql://usuario:SENHA_FALSA@dpg-daidko3m8hqs73ce4jt0-a:5432/kidmais_staging_1z91'});
const ID_PROD = Object.freeze({db: 'kidmais_production', tls: true, tls_versao: 'TLSv1.3', servidor_privado: true});
const CONEXAO = Object.freeze({banco: 'kidmais_production', tls: true, tlsVersao: 'TLSv1.3', servidorPrivado: true});
const BACKUP = 'dump 2026-11-12T03:00Z sha 1234abcd PITR';
const lf = a => fs.readFileSync(path.join(raiz, a), 'utf8').replace(/\r\n/g, '\n');
const sha = s => createHash('sha256').update(s).digest('hex');
const erroPg = (code, msg = 'erro simulado') => Object.assign(new Error(msg), {code, severity: 'ERROR'});
const erroNode = (code, syscall = 'write') => Object.assign(new Error(code + ' simulado'), {code, errno: -32, syscall});
const arquivo = (id, etapa) => g.MIGRATIONS[id].arquivos.find(a => a[0] === etapa)[1];
const linhaEstado = (id, criados, removidos = false, {proibidos = () => false, origem = () => true} = {}) => Object.fromEntries([
  ...g.MIGRATIONS[id].criados.map((_, i) => ['c' + i, typeof criados === 'function' ? criados(i) : criados]),
  ...g.MIGRATIONS[id].removidos.map((_, i) => ['r' + i, removidos]),
  ...g.MIGRATIONS[id].proibidos.map((_, i) => ['p' + i, proibidos(i)]), ...g.MIGRATIONS[id].origem.map((_, i) => ['o' + i, origem(i)])]);

/**
 * Cliente simulado transacional. O corpo da migration deixa o estado PENDENTE; 'COMMIT' confirma; 'ROLLBACK' descarta.
 * Opções: situacao inicial ('ausente' | 'presente' | linha explícita), falharEm (trecho → `erro`), falharCommit ({erro} ou
 * {rollback: true}), aprovado (valor da coluna `aprovado` que o check devolve), naoCompleta (o COMMIT não deixa os objetos).
 */
const PRIV_OK = Object.freeze({schema_create: true, sem_posse: [], sem_references: [], sem_posse_funcoes: [], sem_execute: [], sem_lock: [], sem_select: []});
/** A consulta de privilégios cita os nomes dos privilégios entre aspas ('UPDATE', 'DELETE', 'TRUNCATE'); fora disso, nenhum comando de escrita. */
const semPrivilegioCitado = q => q.replace(/'(UPDATE|DELETE|TRUNCATE|SELECT|REFERENCES|EXECUTE|CREATE|USAGE)'/g, "''");
// Sucessora de estado (126 → 148): por padrão intocada, com a origem como a 126 está (ausente = CHECKs da 105 = origem fora).
function clienteFalso(id, {situacao = 'ausente', identidade = ID_PROD, falharEm, erro, falharCommit, aprovado, naoCompleta, privilegios = PRIV_OK, sucessora, trecho = false} = {}) {
  const corpos = g.carregar(raiz, id);
  const log = []; let ro = false, emTransacao = false, pendente = false, commits = 0;
  const presente = () => linhaEstado(id, true, false);
  const atual = {linha: situacao === 'ausente' ? linhaEstado(id, false, g.MIGRATIONS[id].removidos.length > 0) : situacao === 'presente' ? presente() : situacao};
  const C = class {
    on() {} async connect() {} async end() {}
    async query(sql) {
      if (sql === 'BEGIN TRANSACTION READ ONLY') ro = true;
      if (sql === 'BEGIN') emTransacao = true;
      log.push({sql, ro, emTransacao});
      if (falharEm && sql.includes(falharEm)) throw erro ?? erroPg('P0001', 'falha simulada em ' + falharEm);
      if (sql === 'ROLLBACK') { ro = false; emTransacao = false; pendente = false; return {rows: [], command: 'ROLLBACK'}; }
      if (sql === 'COMMIT') {
        commits++;
        if (falharCommit?.rollback) { emTransacao = false; pendente = false; return {rows: [], command: 'ROLLBACK'}; }
        if (falharCommit?.erro) throw falharCommit.erro;
        if (pendente && !naoCompleta) atual.linha = presente();
        emTransacao = false; pendente = false; return {rows: [], command: 'COMMIT'};
      }
      if (sql === prd.SQL_IDENTIDADE) return {rows: [identidade]};
      if (sql === g.sqlEstado(id)) return {rows: [{...atual.linha}]};
      const suc = g.SUCESSORA_DE_ESTADO[id];
      if (suc && sql === g.sqlEstado(suc)) return {rows: [sucessora ?? linhaEstado(suc, false, false, {origem: () => atual.linha.c0 === true})]};
      // 125: a sucessora de trecho (160) ausente no cenário base; o teste próprio cobre presente e parcial.
      const tr = g.SUCESSORA_DE_TRECHO[id];
      const viaDoTrecho = tr && g.sucessorasDeTrecho(tr).find(t => sql === g.sqlEstado(t.via));
      if (viaDoTrecho) return {rows: [linhaEstado(viaDoTrecho.via, trecho)]};
      if (tr && trecho && sql === g.aplicarTrechos(corpos.postcheck, tr, id)) return [{rows: [], command: 'DO'}, {rows: [{banco: 'kidmais_production', aprovado: true}], command: 'SELECT'}];
      if (sql === g.sqlPrivilegios(id)) return {rows: [{...privilegios}]};
      if (sql === corpos.migration) { assert.ok(emTransacao && !ro, 'migration só na transação de escrita'); pendente = true; return [{rows: [], command: 'SET'}, {rows: [], command: 'CREATE'}]; }
      if (suc && sql === g.carregar(raiz, suc).postcheck) return [{rows: [], command: 'DO'}, {rows: [{aprovado: true}], command: 'SELECT'}];
      if (sql === corpos.precheck || sql === corpos.postcheck) {
        // 120, 121 e 123 terminam com SELECT … true AS aprovado (consulta de várias instruções = lista de resultados).
        return aprovado === undefined ? [{rows: [], command: 'DO'}] : [{rows: [], command: 'DO'}, {rows: [{banco: 'kidmais_production', aprovado}], command: 'SELECT'}];
      }
      for (const [, arq] of g.MIGRATIONS[id].arquivos) assert.notEqual(sql, lf(arq), 'o arquivo com a própria moldura nunca é enviado');
      return {rows: [], command: 'SET'};
    }
  };
  C.log = log; C.atual = atual; C.corpos = corpos; C.commits = () => commits;
  return C;
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'generico-prod-'));
const semDisco = () => {};
const conferir = id => ['--conferir', id];
const aplicar = id => ['--aplicar-autorizado', id, '--backup', BACKUP];
const marcador = (dir, id) => JSON.parse(fs.readFileSync(path.join(dir, g.marcadorDe(id)), 'utf8'));

test('lista fechada: só 120, 121, 110, 111, 115, 123, 124, 125, 126, 127, 128 (130 a 136, 138 a 140, 143 a 145, 147, 149, 150, 148, 151, 152, 153, 146, 154 e 156 só definidas, pelo registro), na ordem do inventário; hash LF fixado dos 3 SQL de cada uma; nenhum down', async () => {
  assert.deepEqual([...g.IDS], ['120', '121', '110', '111', '115', '123', '124', '125', '126', '127', '128']);
  assert.deepEqual([...g.SO_PELO_REGISTRO], ['130', '131', '132', '133', '134', '135', '136', '138', '139', '140', '143', '144', '145', '147', '149', '150', '148', '151', '152', '153', '146', '154', '155', '156', '157', '158', '159', '160', '161', '162', '163', '164', '165', '167', '168', '169', '166', '170', '172', '171', '173', '177', '176', '178', '180', '175', '181', '182', '183', '185', '186', '187', '188', '189', '190']);
  assert.deepEqual(Object.keys(g.MIGRATIONS).sort(), [...g.IDS, ...g.SO_PELO_REGISTRO].sort());
  for (const id of [...g.IDS, ...g.SO_PELO_REGISTRO]) {
    const d = g.MIGRATIONS[id];
    assert.deepEqual(d.arquivos.map(a => a[0]), ['precheck', 'migration', 'postcheck'], id);
    for (const [etapa, arq, hash] of d.arquivos) {
      assert.equal(sha(lf(arq)), hash, arq);
      assert.match(arq, new RegExp(`^database/(checks|migrations)/\\d{8}_${id}_`), arq); assert.ok(!arq.includes('rollback') && !arq.includes('_down'), arq);
      assert.equal(arq.startsWith('database/migrations/'), etapa === 'migration');
    }
    assert.ok(Object.isFrozen(d) && Object.isFrozen(d.arquivos) && Object.isFrozen(d.criados), id);
  }
  // Na mesma ordem relativa do inventário aprovado (approvedFiles).
  const {approvedFiles} = await import('./production/check-migrations.mjs');
  const doInventario = approvedFiles.map(f => f.split('_')[1]).filter(id => g.IDS.includes(id));
  assert.deepEqual(doInventario, [...g.IDS]);
  for (const id of g.IDS) assert.ok(approvedFiles.includes(path.basename(arquivo(id, 'migration'))), id);
  // Nenhuma delas tem aplicador próprio de production (se ganhar um, sai do genérico). A 123, a 124, a 125 e a 126 têm só o adaptador
  // de STAGING, que reaproveita este núcleo (scripts/migration-12x-staging.cjs); qualquer outro arquivo migration-<id>* continua
  // recusado. (lib/area-familia/migration-125.postgres.test.ts e lib/integracoes/oauth/migration-126.postgres.test.ts ficam fora de scripts/.)
  const permitidos = {'123': ['migration-123-staging.cjs', 'migration-123-staging.test.cjs'],
    '124': ['migration-124-staging.cjs', 'migration-124-staging.test.cjs'],
    '125': ['migration-125-staging.cjs', 'migration-125-staging.test.cjs'],
    '126': ['migration-126-staging.cjs', 'migration-126-staging.test.cjs'],
    '127': ['migration-127-staging.cjs', 'migration-127-staging.test.cjs'],
    '128': ['migration-128-staging.cjs', 'migration-128-staging.test.cjs']};
  for (const id of g.IDS) assert.deepEqual(fs.readdirSync(__dirname).filter(n => n.startsWith(`migration-${id}`) && !(permitidos[id] ?? []).includes(n)), [], id);
  for (const fora of ['118', '112', '098', '099', '105', '116', '0', '', 'constructor', '__proto__', '120 ', undefined, 120])
    assert.throws(() => g.planoEtapas(fora, {situacao: 'ausente'}), /MIGRATION_FORA_DA_LISTA/, String(fora));
});

test('sentinelas do estado: cada nome vem do precheck da própria migration; estado ausente / presente / parcial; 115 idempotente', () => {
  for (const id of g.IDS) {
    const pre = lf(arquivo(id, 'precheck')), d = g.MIGRATIONS[id];
    for (const [nome] of [...d.criados, ...d.removidos]) for (const parte of nome.split('.')) assert.ok(pre.includes(`'${parte}'`) || pre.includes(`'public.${parte}'`), `${id}: ${nome} não aparece no precheck`);
    const sql = g.sqlEstado(id);
    assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|TRUNCATE)\b/);
    assert.match(sql, new RegExp(`^/\\* estado-${id} \\*/ SELECT `));
    assert.equal(g.lerEstado(id, linhaEstado(id, false)).situacao, 'ausente');
    assert.equal(g.lerEstado(id, linhaEstado(id, true)).situacao, 'presente');
    assert.throws(() => g.lerEstado(id, {}), /ESTADO_ILEGIVEL/); assert.throws(() => g.lerEstado(id, {...linhaEstado(id, true), c0: 'sim'}), /ESTADO_ILEGIVEL/);
    assert.deepEqual(g.planoEtapas(id, g.lerEstado(id, linhaEstado(id, false))), ['precheck', 'migration', 'postcheck']);
    assert.deepEqual(g.planoEtapas(id, g.lerEstado(id, linhaEstado(id, true))), ['postcheck']);
  }
  for (const id of ['120', '121', '110', '111', '123', '124', '125', '126', '127', '128', '130', '131']) {
    const s = g.lerEstado(id, linhaEstado(id, i => i === 0));
    assert.equal(s.situacao, 'parcial'); assert.equal(s.divergencias.length, g.MIGRATIONS[id].criados.length - 1);
    assert.throws(() => g.planoEtapas(id, s), new RegExp(`APLICACAO_PARCIAL_${id} falta `));
  }
  // 115: índice novo ausente = ausente (com ou sem o da 054); novo presente e o da 054 ainda presente = intermediário
  // aplicável (a subida é idempotente e o precheck decide); novo presente sem o da 054 = presente.
  assert.equal(g.MIGRATIONS['115'].idempotente, true);
  for (const id of ['120', '121', '110', '111', '123', '124', '125', '126', '127', '128', '130', '131', '132', '133', '134', '135', '136', '138', '139', '140', '143', '144', '145', '147', '149', '150', '148', '151', '152', '153', '146', '154', '155', '156', '157', '158', '159', '160', '161', '162', '163', '164', '165', '167', '168', '169', '166', '170', '172', '171', '173', '177', '176', '178', '180', '175', '181', '182', '183', '185', '186', '187', '188', '189', '190']) assert.notEqual(g.MIGRATIONS[id].idempotente, true);
  assert.equal(g.lerEstado('115', {c0: false, r0: true}).situacao, 'ausente'); assert.equal(g.lerEstado('115', {c0: false, r0: false}).situacao, 'ausente');
  const meio = g.lerEstado('115', {c0: true, r0: true});
  assert.equal(meio.situacao, 'parcial'); assert.deepEqual(meio.divergencias, ['sobra fechamentos_054_empresa_idx']);
  assert.deepEqual(g.planoEtapas('115', meio), ['precheck', 'migration', 'postcheck']);
  assert.equal(g.lerEstado('115', {c0: true, r0: false}).situacao, 'presente');
  const m115 = lf(arquivo('115', 'migration'));
  assert.match(m115, /^CREATE INDEX IF NOT EXISTS fechamentos_115_empresa_data_idx/m); assert.match(m115, /^DROP INDEX IF EXISTS public\.fechamentos_054_empresa_idx;$/m);
});

test('molduras: migration sem o BEGIN e sem o COMMIT do arquivo; checks sem a própria moldura; formas inesperadas recusam; falha sinalizada por RAISE', () => {
  for (const id of g.IDS) {
    const m = lf(arquivo(id, 'migration')), c = g.corpoMigration(m, 'm');
    assert.doesNotMatch(c, /^(BEGIN;|COMMIT;)$/m, id); assert.ok(m.endsWith(c + 'COMMIT;\n'), id + ': só a moldura sai');
    assert.ok(c.startsWith("SET LOCAL lock_timeout = '5s';\nSET LOCAL statement_timeout = '60s';\nSET LOCAL search_path = public, pg_catalog;\n"), id + ': prazos e search_path do próprio SQL');
    assert.equal(m.slice(0, m.indexOf('BEGIN;\n')).split('\n').filter(l => l !== '' && !l.startsWith('--')).length, 0, id + ': só comentários antes do BEGIN');
    for (const etapa of ['precheck', 'postcheck']) {
      const s = lf(arquivo(id, etapa)), corpo = g.corpoCheck(s, etapa);
      assert.doesNotMatch(corpo, /^(BEGIN TRANSACTION READ ONLY;|ROLLBACK;|COMMIT;|BEGIN;)$/m, `${id} ${etapa}`);
      assert.match(corpo, /^DO \$\$/m, `${id} ${etapa}: bloco DO`); assert.match(corpo, /RAISE EXCEPTION/, `${id} ${etapa}: falha por RAISE`);
      assert.ok(s.includes(corpo), `${id} ${etapa}: o corpo é um trecho literal do arquivo`);
    }
    assert.deepEqual(g.carregar(raiz, id), {precheck: g.corpoCheck(lf(arquivo(id, 'precheck')), 'p'), migration: c, postcheck: g.corpoCheck(lf(arquivo(id, 'postcheck')), 'p')});
  }
  // Postchecks sem moldura (110, 111 e 115) vão inteiros; os com moldura (120, 121 e 123) terminam na linha `aprovado`.
  for (const id of ['110', '111', '115']) assert.equal(g.corpoCheck(lf(arquivo(id, 'postcheck')), 'p'), lf(arquivo(id, 'postcheck')));
  for (const id of ['120', '121', '123', '124', '125', '126']) for (const etapa of ['precheck', 'postcheck']) assert.match(g.corpoCheck(lf(arquivo(id, etapa)), 'p'), /true AS aprovado;\n$/);
  const m = lf(arquivo('120', 'migration'));
  for (const ruim of [m + 'COMMIT;\n', m.replace('BEGIN;\n', ''), m.replace('BEGIN;\n', 'BEGIN;\nBEGIN;\n'), m + '-- x\n', 'SELECT 1;\n' + m, m.replace('COMMIT;\n', 'ROLLBACK;\nCOMMIT;\n'), m.replace('BEGIN;\n', 'BEGIN;\nSAVEPOINT a;\n')])
    assert.throws(() => g.corpoMigration(ruim, 'x'), /TRANSACAO_INESPERADA/);
  const p = lf(arquivo('120', 'precheck'));
  for (const ruim of [p.replace('ROLLBACK;\n', 'COMMIT;\n'), p.replace('ROLLBACK;\n', ''), p + 'SELECT 1;\n', p.replace('BEGIN TRANSACTION READ ONLY;\n', 'BEGIN;\n'), 'SELECT 1;\n' + p, p.replace('ROLLBACK;\n', 'ROLLBACK;\nROLLBACK;\n')])
    assert.throws(() => g.corpoCheck(ruim, 'x'), /MOLDURA_INESPERADA/);
  // Linha `aprovado`: só true passa; resultado único ou lista; sem a coluna vale a ausência de exceção.
  assert.doesNotThrow(() => g.exigirAprovado([{rows: []}, {rows: [{aprovado: true}]}], 'x')); assert.doesNotThrow(() => g.exigirAprovado({rows: [{n: 1}]}, 'x'));
  assert.doesNotThrow(() => g.exigirAprovado(undefined, 'x'));
  for (const v of [false, null, 't', 1]) assert.throws(() => g.exigirAprovado([{rows: []}, {rows: [{aprovado: v}]}], 'postcheck 120'), /CHECK_REPROVADO postcheck 120/);
});

test('alvo e identidade de produção iguais aos do molde, com a rigidez dos adaptadores recentes; argumentos; plano sem conexão', async () => {
  assert.deepEqual(g.ALVO, molde.ALVO); assert.equal(g.SQL_IDENTIDADE, molde.SQL_IDENTIDADE);
  assert.equal(g.DIR, '/opt/render/project/src/data/promocao-generico-producao');
  const o = g.alvo(ENV_PROD, '120');
  assert.equal(o.application_name, 'kidmais-migration-120-production'); assert.deepEqual(o.ssl, {rejectUnauthorized: false, minVersion: 'TLSv1.2'});
  assert.ok(!Object.hasOwn(o, 'connectionString') && !JSON.stringify(o).includes('SENHA_FALSA')); assert.equal(o.password, 'SENHA_FALSA');
  for (const [delta, erro] of [[{RENDER: undefined}, /FORA_DO_RENDER/], [{RENDER_SERVICE_ID: 'srv-daif418ae00c73e8k2gg'}, /SERVICO_RECUSADO/], [{KIDMAIS_DEPLOY_ENV: 'staging'}, /AMBIENTE_RECUSADO/],
    [{DATABASE_SSL: 'false'}, /TLS_OBRIGATORIO/], [{DATABASE_URL: URL_PROD.replace('kidmais_production', 'kidmais_staging_1z91')}, /BANCO_RECUSADO/],
    [{DATABASE_URL: URL_PROD.replace('dpg-dak750gae00c73fudmg0-a', 'dpg-daidko3m8hqs73ce4jt0-a')}, /HOST_RECUSADO/], [{DATABASE_URL: URL_PROD.replace(':5432/', ':6543/')}, /PORTA_RECUSADA/],
    [{DATABASE_URL: URL_PROD + '?sslmode=disable'}, /CONNECTION_QUERY_REJECTED/], [{DATABASE_URL: URL_PROD + '#'}, /CONNECTION_QUERY_REJECTED/], [{DATABASE_URL: 'nao-e-url'}, /URL_RECUSADA/],
    [{DATABASE_URL: URL_PROD.replace('usuario', 'usuario%00options')}, /CREDENCIAL_COM_CONTROLE/], ...g.PG_HERDADAS_RECUSADAS.map(n => [{[n]: 'x'}, new RegExp('AMBIENTE_PG_RECUSADO ' + n)])])
    assert.throws(() => g.alvo({...ENV_PROD, ...delta}, '120'), erro, JSON.stringify(delta));
  assert.throws(() => g.alvo(ENV_STG, '120'), /SERVICO_RECUSADO/); assert.throws(() => g.alvo(ENV_PROD, '118'), /MIGRATION_FORA_DA_LISTA/);
  assert.deepEqual(g.identidade(ID_PROD), CONEXAO); assert.throws(() => g.identidade({...ID_PROD, tls: false}), /SEM_TLS/);
  assert.throws(() => g.exigirDisco(path.join(os.tmpdir(), 'nao-existe-generico-prod')), /DISCO_PERSISTENTE_AUSENTE/);
  assert.deepEqual(g.modo([]), {modo: 'plano'}); assert.deepEqual(g.modo(conferir('110')), {modo: 'conferir', id: '110'});
  assert.deepEqual(g.modo(aplicar('115')), {modo: 'aplicar', id: '115', backup: BACKUP});
  for (const [argv, erro] of [[['--conferir'], /ARGUMENTOS_RECUSADOS/], [['--conferir', '118'], /MIGRATION_FORA_DA_LISTA/], [['--conferir', '120', '121'], /ARGUMENTOS_RECUSADOS/],
    [['--aplicar-autorizado', '120'], /BACKUP_OBRIGATORIO/], [['--aplicar-autorizado', '120', '--backup', 'x;rm'], /BACKUP_INVALIDO/], [['--aplicar-autorizado', '099', '--backup', BACKUP], /MIGRATION_FORA_DA_LISTA/],
    [['--conferir-120'], /ARGUMENTOS_RECUSADOS/], [['--aplicar-autorizado', '--backup', BACKUP, '120'], /BACKUP_OBRIGATORIO/]])
    assert.throws(() => g.modo(argv), erro, JSON.stringify(argv));
  const {codigo, saida} = await g.principal([], {});
  assert.equal(codigo, 0); assert.equal(saida.conecta, false); assert.equal(saida.ambiente, 'production'); assert.deepEqual(saida.alvo, g.ALVO); assert.equal(saida.registro, g.DIR);
  assert.deepEqual(saida.migrations.map(m => m.id), [...g.IDS]);
  for (const m of saida.migrations) { assert.deepEqual(m.arquivos.map(a => a.sha256), g.MIGRATIONS[m.id].arquivos.map(a => a[2])); assert.equal(m.marcador, `migration-${m.id}.json`); }
  assert.ok(saida.nuncaExecuta.includes('down de qualquer migration') && !JSON.stringify(saida.migrations).includes('rollback'));
  assert.ok(!saida.ordem.some(x => /staging/.test(x)) && saida.ordem.some(x => /backup restaurável de production .*PITR/.test(x)));
});

test('147: pré e pós exigem todos os resultados booleanos verdadeiros', () => {
  assert.doesNotThrow(() => g.exigirAprovado({rows: [{sem_relacoes_147: true, registro_145: true}]}, 'precheck 147', '147'));
  assert.throws(() => g.exigirAprovado({rows: [{sem_relacoes_147: false, registro_145: null}]}, 'precheck 147', '147'),
    /CHECK_REPROVADO precheck 147: sem_relacoes_147, registro_145/);
  assert.throws(() => g.exigirAprovado({rows: []}, 'postcheck 147', '147'), /CHECK_REPROVADO postcheck 147/);
  const resultado = {rows: [{indices_externos_conferidos: false, chave_fechamentos: null}]};
  assert.deepEqual(g.avaliarCheck147(resultado), {aprovado: false, motivo: 'indices_externos_conferidos, chave_fechamentos'});
});

test('148: sentinelas não exigem CHECK validado (entram NOT VALID); conferem a expressão exata, em vigor, na tabela certa', () => {
  const d = g.MIGRATIONS['148'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['oportunidades_acoes.rascunho_followup', 'oportunidades_acoes_rascunho_followup_check',
    'mcp_oauth_pedidos_escopos_check', 'mcp_oauth_concessoes_escopos_check', 'mcp_oauth_tokens_escopos_check']);
  assert.deepEqual(d.removidos, []);
  // Nenhuma sentinela criada da 148 pede convalidated nem compara pg_get_constraintdef (que ganha " NOT VALID" no fim): o VALIDATE é
  // passo posterior opcional, fora do aplicador; validada ou não, a 148 está presente. (A origem é a definição validada da 126.)
  for (const [, expr] of [...d.criados, ...d.proibidos]) assert.doesNotMatch(expr, /convalidated|pg_get_constraintdef/);
  for (const [, expr] of d.criados.slice(1)) {
    assert.match(expr, /pg_get_expr\(c\.conbin, c\.conrelid\) = '/);
    assert.match(expr, /coalesce\(\(to_jsonb\(c\) ->> 'conenforced'\)::boolean, true\)/);
    assert.match(expr, /c\.conrelid = to_regclass\('public\.(mcp_oauth_(pedidos|concessoes|tokens)|oportunidades_acoes)'\)/);
  }
  // A expressão é a mesma que o postcheck da 148 confere (pós e sentinelas não podem divergir).
  const pos = lf(arquivo('148', 'postcheck'));
  for (const [, expr] of d.criados.slice(1)) assert.ok(pos.includes(expr.match(/pg_get_expr\(c\.conbin, c\.conrelid\) = ('.*')\)$/)[1]), expr);
  assert.ok(!d.arquivos.some(([, a]) => a.includes('rollback') || a.includes('_down')));
  assert.deepEqual(d.privilegios.alteradas, ['mcp_oauth_concessoes', 'mcp_oauth_pedidos', 'mcp_oauth_tokens', 'oportunidades_acoes']);
  assert.equal(d.privilegios.criaNoSchema, false);
  assert.equal(g.lerEstado('148', linhaEstado('148', i => i === 0)).situacao, 'parcial');
});

test('148: CHECK auxiliar do rollback presente = parcial; origem da 126 ausente ou alterada antes da aplicação = parcial', () => {
  const d = g.MIGRATIONS['148'];
  const AUX = ['mcp_oauth_pedidos_escopos_126_check', 'mcp_oauth_concessoes_escopos_126_check', 'mcp_oauth_tokens_escopos_126_check',
    'oportunidades_acoes_rascunho_vazio_check'];
  assert.deepEqual(d.proibidos.map(([nome]) => nome), AUX);
  // Os nomes são os que a fase 1 cria e o _down_desistir tira.
  const fase1 = lf('database/rollback/20261202_148_mcp_followup_down_1_restricoes.sql');
  const desistir = lf('database/rollback/20261202_148_mcp_followup_down_desistir.sql');
  for (const nome of AUX) assert.ok(desistir.includes(nome), nome);
  for (const nome of ['_escopos_126_check', 'oportunidades_acoes_rascunho_vazio_check']) assert.ok(fase1.includes(nome), nome);
  for (const [nome, expr] of d.proibidos) assert.match(expr, new RegExp(`conname = '${nome}'`));
  // Origem: os 3 CHECKs de escopos com a definição validada da 126, a mesma que o precheck da 148 exige.
  assert.deepEqual(d.origem.map(([nome]) => nome), ['mcp_oauth_pedidos_escopos_check', 'mcp_oauth_concessoes_escopos_check', 'mcp_oauth_tokens_escopos_check']);
  assert.deepEqual(d.origem, g.MIGRATIONS['126'].criados);
  const pre = lf(arquivo('148', 'precheck'));
  for (const [nome] of d.origem) assert.ok(pre.includes(`'${nome}'`), nome);
  assert.ok(pre.includes(`'${g.MIGRATIONS['126'].criados[0][1].match(/pg_get_constraintdef\(oid\) = '(.*)'\)$/)[1]}'`));

  // Presente normal (CHECKs NOT VALID ou validados: a sentinela não distingue) = presente, com ou sem a origem.
  assert.equal(g.lerEstado('148', linhaEstado('148', true, false, {origem: () => false})).situacao, 'presente');
  // Fase 1 do rollback: os 5 criados continuam, os 4 auxiliares existem = parcial.
  const f1 = g.lerEstado('148', linhaEstado('148', true, false, {proibidos: () => true, origem: () => false}));
  assert.equal(f1.situacao, 'parcial');
  assert.deepEqual(f1.divergencias, AUX.map(n => 'sobra ' + n));
  assert.throws(() => g.planoEtapas('148', f1), /APLICACAO_PARCIAL_148/);
  // Fase 2 interrompida (só parte dos auxiliares sobrou, um de cada vez): parcial.
  for (let k = 0; k < AUX.length; k++)
    assert.deepEqual(g.lerEstado('148', linhaEstado('148', true, false, {proibidos: i => i === k})).divergencias, ['sobra ' + AUX[k]]);
  // Depois do _down_desistir (auxiliares fora): presente de novo.
  assert.equal(g.lerEstado('148', linhaEstado('148', true)).situacao, 'presente');
  // Antes da aplicação: origem íntegra = ausente; um CHECK da 126 ausente ou alterado (sentinela falsa) = parcial.
  assert.equal(g.lerEstado('148', linhaEstado('148', false)).situacao, 'ausente');
  for (let k = 0; k < 3; k++) {
    const s = g.lerEstado('148', linhaEstado('148', false, false, {origem: i => i !== k}));
    assert.equal(s.situacao, 'parcial');
    assert.deepEqual(s.divergencias, ['origem fora do formato ' + d.origem[k][0]]);
    assert.throws(() => g.planoEtapas('148', s), /APLICACAO_PARCIAL_148/);
  }
  // Sem proibidos nem origem, as demais seguem como eram.
  for (const id of g.IDS.filter(i => i !== '148')) { assert.deepEqual(g.MIGRATIONS[id].proibidos, []); assert.deepEqual(g.MIGRATIONS[id].origem, []); }
});

test('154: sucessora de postcheck da 153 (153 → 154; as cadeias de corpo por objeto seguem à parte); sentinelas da 153 sobrevivem à 154; criados e removidos da 154 pelos pré e pós', async () => {
  assert.deepEqual({...g.SUCESSORA_DE_POSTCHECK}, {'153': '154'});
  assert.equal(g.EVIDENCIA_POR_OBJETO['153'], undefined); assert.equal(g.EVIDENCIA_POR_OBJETO['154'], undefined);
  const d153 = g.MIGRATIONS['153'], d154 = g.MIGRATIONS['154'];
  // Nada que a 154 remove é sentinela da 153 (senão a 153 ficaria parcial com a 154 presente e a evidência vigente nunca seria lida).
  const removidos154 = new Set(d154.removidos.map(([nome]) => nome));
  assert.deepEqual(d153.criados.map(([nome]) => nome), ['empresa_promocoes_pagamento', 'kidmais153_ativas_idx']);
  for (const [nome] of d153.criados) assert.ok(!removidos154.has(nome), nome);
  assert.deepEqual(d154.criados.map(([nome]) => nome), ['empresa_promocoes_pagamento.pacote_percentual', 'empresa_promocoes_pagamento.dias_semana',
    'empresa_promocoes_pagamento.base', 'kidmais154_promocao_sem_sobreposicao()', 'kidmais154_percentuais', 'kidmais154_dias', 'kidmais154_base',
    'fechamento_revisoes.desconto_titulo']);
  assert.deepEqual([...removidos154], ['kidmais153_promocao_sem_sobreposicao()', 'kidmais153_percentuais']);
  // Nomes das sentinelas: todos no precheck da própria migration; o postcheck da 154 confere a ausência dos removidos.
  for (const id of ['153', '154']) {
    const pre = lf(arquivo(id, 'precheck'));
    for (const [nome] of [...g.MIGRATIONS[id].criados, ...g.MIGRATIONS[id].removidos]) for (const parte of nome.split('.')) assert.ok(pre.includes(`'${parte}'`) || pre.includes(`'public.${parte}'`), `${id}: ${nome}`);
    assert.equal(g.lerEstado(id, linhaEstado(id, false)).situacao, 'ausente', id);
    assert.equal(g.lerEstado(id, linhaEstado(id, true)).situacao, 'presente', id);
  }
  const pos154 = lf(arquivo('154', 'postcheck'));
  for (const nome of ['kidmais153_promocao_sem_sobreposicao()', 'kidmais153_sem_sobreposicao']) assert.ok(pos154.includes(nome), nome);
  // Removido ainda presente com os criados = parcial; um criado só = parcial.
  assert.equal(g.lerEstado('154', linhaEstado('154', true, true)).situacao, 'parcial');
  assert.equal(g.lerEstado('154', linhaEstado('154', i => i === 0)).situacao, 'parcial');
  // Astra r1 P2: o DROP FUNCTION da 153 exige a posse dela; declarada, a falta de posse recusa antes da reserva (o registro confere
  // os privilégios logo antes de RESERVANDO), não no meio da transação da migration.
  assert.deepEqual(d154.privilegios, {criaNoSchema: true, alteradas: ['empresa_promocoes_pagamento', 'fechamento_revisoes'], funcoes: ['kidmais153_promocao_sem_sobreposicao()'], referenciadas: [], executadas: [], bloqueadas: [], lidas: []});
  assert.ok(g.sqlPrivilegios('154').includes("ARRAY['kidmais153_promocao_sem_sobreposicao()']::text[]"));
  assert.match(g.lerPrivilegios('154', {...PRIV_OK, sem_posse_funcoes: ['kidmais153_promocao_sem_sobreposicao()']}).faltas.join('; '), /^posse da função kidmais153_promocao_sem_sobreposicao\(\)$/);
  const registro = fs.readFileSync(path.resolve(__dirname, 'registro-migrations-banco.cjs'), 'utf8');
  assert.ok(registro.indexOf('gen.sqlPrivilegios(id)') > 0 && registro.indexOf('gen.sqlPrivilegios(id)') < registro.indexOf("'RESERVANDO'"), 'privilégios antes da reserva');
  // Resolvedor: com a 154 presente, a 153 é conferida pelos arquivos da 154; 154 ausente = os da própria 153; parcial = falha.
  const raiz = path.resolve(__dirname, '..');
  const linhaDe = situacao => async sql => { assert.match(sql, /^\/\* estado-154 \*\//); return linhaEstado('154', situacao === 'presente'); };
  const viaPres = await g.corposVigentes(linhaDe('presente'), raiz, '153');
  assert.equal(viaPres.via, '154'); assert.equal(viaPres.corpos.postcheck, g.carregar(raiz, '154').postcheck);
  const semVia = await g.corposVigentes(linhaDe('ausente'), raiz, '153');
  assert.equal(semVia.via, undefined); assert.equal(semVia.corpos.postcheck, g.carregar(raiz, '153').postcheck);
  const parcial = await g.corposVigentes(async () => linhaEstado('154', i => i === 0), raiz, '153');
  assert.match(parcial.falha, /^SUCESSORA_PARCIAL 154 /);
});

test('125 com a sucessora de trecho 160 (Astra r1 da fidelidade 3b): presente = postcheck da 125 com o CHECK da 160; ausente = histórico; parcial = recusa', async () => {
  assert.deepEqual(Object.keys(g.SUCESSORA_DE_TRECHO).sort(), ['125', '167', '170', '171', '175']);
  assert.ok(!Array.isArray(g.SUCESSORA_DE_TRECHO['125']) && !Array.isArray(g.SUCESSORA_DE_TRECHO['171']) && !Array.isArray(g.SUCESSORA_DE_TRECHO['170']) && !Array.isArray(g.SUCESSORA_DE_TRECHO['175']), 'só a 167 tem mais de uma via');
  const t = g.SUCESSORA_DE_TRECHO['125'];
  assert.equal(t.via, '160');
  const raiz = path.resolve(__dirname, '..');
  const pos125 = g.carregar(raiz, '125').postcheck, pos160 = g.carregar(raiz, '160').postcheck;
  // As duas pontas: o literal antigo existe uma vez no postcheck da 125 e o novo, uma vez no da 160 (mesma definição que o banco devolve).
  assert.equal(pos125.split(t.de).length, 2); assert.equal(pos160.split(t.para).length, 2);
  assert.ok(t.para.includes("''LEMBRETE_AUTORIZADO''::text, ''LEMBRETE_DESLIGADO''::text]"));
  const linhaDe = sit => async sql => { assert.match(sql, /^\/\* estado-160 \*\//); return linhaEstado('160', sit === 'presente'); };
  const com = await g.corposVigentes(linhaDe('presente'), raiz, '125');
  assert.equal(com.via, '160');
  assert.ok(!com.corpos.postcheck.includes(t.de) && com.corpos.postcheck.includes(t.para), 'só o CHECK trocado');
  assert.equal(com.corpos.postcheck.replace(t.para, t.de), pos125, 'o resto das provas da 125 continua igual');
  assert.equal(com.corpos.precheck, g.carregar(raiz, '125').precheck);
  const sem = await g.corposVigentes(linhaDe('ausente'), raiz, '125');
  assert.equal(sem.via, undefined); assert.equal(sem.corpos.postcheck, pos125);
  const parcial = await g.corposVigentes(async () => linhaEstado('160', i => i === 0), raiz, '125');
  assert.match(parcial.falha, /^SUCESSORA_PARCIAL 160 /);
  // Astra r3: aplicar com a 125 e a 160 já presentes = nada aplicado, postcheck vigente (CHECK ampliado), JA_APLICADA.
  const dir = tmp();
  try {
    const A = clienteFalso('125', {situacao: 'presente', aprovado: true, trecho: true});
    const r = await g.principal(aplicar('125'), ENV_PROD, {Client: A, dir, disco: semDisco});
    assert.equal(r.codigo, 0, JSON.stringify(r.saida)); assert.equal(r.saida.resultado, 'JA_APLICADA_POSTCHECK_PASS');
    assert.ok(A.log.some(l => l.sql === com.corpos.postcheck) && !A.log.some(l => [A.corpos.postcheck, A.corpos.migration, 'COMMIT'].includes(l.sql)));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('167 com as sucessoras de trecho 170 (P2-5 do Astra, M02-F1c.2 r2) e 182 (B1b-2): cada trecho só com a sua via presente; qualquer via parcial = recusa; registro delega igual', async () => {
  const lista = g.SUCESSORA_DE_TRECHO['167'];
  assert.ok(Array.isArray(lista) && Object.isFrozen(lista) && lista.every(Object.isFrozen));
  assert.deepEqual(lista.map(t => t.via), ['170', '182', '185']);
  const [t170, t182] = lista;
  const raiz = path.resolve(__dirname, '..');
  const pos167 = g.carregar(raiz, '167').postcheck, pos170 = g.carregar(raiz, '170').postcheck, pos182 = g.carregar(raiz, '182').postcheck;
  // As duas pontas de cada trecho: o literal antigo uma vez no postcheck da 167 e o novo uma vez no da sucessora, na prova da tabela certa.
  for (const [t, pos, idSuc, tabela] of [[t170, pos170, '170', 'festa_equipe_eventos'], [t182, pos182, '182', 'festa_vagas']]) {
    assert.equal(pos167.split(t.de).length, 2, idSuc); assert.equal(pos.split(t.para).length, 2, idSuc);
    assert.match(pos167.slice(pos167.indexOf(t.de)), new RegExp("^[^\\n]*\\n\\s*RAISE EXCEPTION '167: restrições de " + tabela + " divergentes'"), idSuc);
    assert.match(pos.slice(pos.indexOf(t.para)), new RegExp("^[^\\n]*\\n\\s*RAISE EXCEPTION '" + idSuc + ": restrições de " + tabela + " divergentes'"), idSuc);
  }
  assert.notEqual(t170.de, t182.de);
  // Linha de estado por via: cada via lida uma vez; nenhuma outra consulta.
  const lerCom = sits => { const lidas = []; const ler = async sql => {
    const m = sql.match(/^\/\* estado-(\d+) \*\//); assert.ok(m && Object.hasOwn(sits, m[1]), sql.slice(0, 40)); lidas.push(m[1]);
    const sit = sits[m[1]];
    // Parcial: a 170 sem o criado e sem a origem (o CHECK de tipos fora das duas listas); a 182 com o nome do CHECK e outra definição.
    if (sit === 'parcial') return m[1] === '182' ? linhaEstado('182', i => i === 0) : linhaEstado(m[1], false, false, {origem: () => false});
    return linhaEstado(m[1], sit === 'presente');
  }; ler.lidas = lidas; return ler; };
  const volta = (pc, ts) => ts.reduce((acc, t) => acc.replace(t.para, t.de), pc);
  // 170 e 182 presentes: os dois trechos.
  const ambas = lerCom({'170': 'presente', '182': 'presente', '185': 'ausente'});
  const com = await g.corposVigentes(ambas, raiz, '167');
  assert.equal(com.via, '170,182'); assert.deepEqual(ambas.lidas, ['170', '182', '185']);
  assert.ok(!com.corpos.postcheck.includes(t170.de) && !com.corpos.postcheck.includes(t182.de));
  assert.equal(volta(com.corpos.postcheck, [t170, t182]), pos167, 'o resto das provas da 167 continua igual');
  // Só a 170: só o trecho dela (o hash de festa_vagas continua o histórico da 167).
  const so170 = await g.corposVigentes(lerCom({'170': 'presente', '182': 'ausente', '185': 'ausente'}), raiz, '167');
  assert.equal(so170.via, '170');
  assert.ok(so170.corpos.postcheck.includes(t182.de) && !so170.corpos.postcheck.includes(t170.de));
  assert.equal(volta(so170.corpos.postcheck, [t170]), pos167);
  // Só a 182: só o trecho dela (o hash de festa_equipe_eventos continua o histórico da 167).
  const so182 = await g.corposVigentes(lerCom({'170': 'ausente', '182': 'presente', '185': 'ausente'}), raiz, '167');
  assert.equal(so182.via, '182');
  assert.ok(so182.corpos.postcheck.includes(t170.de) && !so182.corpos.postcheck.includes(t182.de));
  assert.equal(volta(so182.corpos.postcheck, [t182]), pos167);
  // Nenhuma: o histórico.
  const sem = await g.corposVigentes(lerCom({'170': 'ausente', '182': 'ausente', '185': 'ausente'}), raiz, '167');
  assert.equal(sem.via, undefined); assert.equal(sem.corpos.postcheck, pos167);
  // Qualquer via parcial recusa, com a outra presente ou ausente.
  for (const sits of [{'170': 'presente', '182': 'parcial', '185': 'ausente'}, {'170': 'ausente', '182': 'parcial', '185': 'ausente'}]) {
    const p = await g.corposVigentes(lerCom(sits), raiz, '167');
    assert.match(p.falha, /^SUCESSORA_PARCIAL 182 \(falta kidmais182_vagas_minuto_check \(definição exata, validada\)\)/); assert.equal(p.corpos, undefined);
  }
  for (const sits of [{'170': 'parcial', '182': 'presente', '185': 'ausente'}, {'170': 'parcial', '182': 'ausente', '185': 'ausente'}]) {
    const p = await g.corposVigentes(lerCom(sits), raiz, '167');
    assert.match(p.falha, /^SUCESSORA_PARCIAL 170 /); assert.equal(p.corpos, undefined);
  }
  // Registro: o mesmo resolvedor.
  const reg = require('./registro-migrations-banco.cjs');
  const r = await reg._teste.corposVigentes(lerCom({'170': 'presente', '182': 'presente', '185': 'ausente'}), raiz, '167', g.carregar(raiz, '167'));
  assert.equal(r.via, '170,182'); assert.equal(r.corpos.postcheck, com.corpos.postcheck);
});

test('167 e 170 com a sucessora de trecho 185 (limpeza por prazo): na 167 o trecho parte do hash da 170; parcial = recusa; 185 sem a 170 = recusa', async () => {
  const raiz = path.resolve(__dirname, '..');
  const pos = id => g.carregar(raiz, id).postcheck;
  const t170 = g.SUCESSORA_DE_TRECHO['170'], [da170,, da185] = g.SUCESSORA_DE_TRECHO['167'];
  assert.deepEqual([t170.via, da185.via], ['185', '185']);
  const [colunas, restricoes] = g.trechosDe(da185);
  assert.deepEqual([restricoes.de, restricoes.para], [t170.de, t170.para]); assert.equal(restricoes.de, da170.para, 'encadeia no hash que a 170 deixou');
  for (const [id, hash, prova] of [['167', colunas.de, 'colunas de festa_equipe_eventos'], ['185', colunas.para, 'colunas de festa_equipe_eventos'],
    ['170', restricoes.de, 'restrições de festa_equipe_eventos'], ['185', restricoes.para, 'restrições de festa_equipe_eventos']]) {
    assert.equal(pos(id).split(hash).length, 2, id + ' ' + prova);
    assert.match(pos(id).slice(pos(id).indexOf(hash)), new RegExp("^[^\\n]*\\n\\s*RAISE EXCEPTION '" + id + ": " + prova + " divergentes"), id);
  }
  const ler = sits => async sql => { const id = sql.match(/^\/\* estado-(\d+) \*\//)[1]; assert.ok(Object.hasOwn(sits, id), id); return linhaEstado(id, sits[id]); };
  const com = await g.corposVigentes(ler({'170': true, '182': true, '185': true}), raiz, '167');
  assert.equal(com.via, '170,182,185');
  assert.ok(com.corpos.postcheck.includes(colunas.para) && com.corpos.postcheck.includes(restricoes.para));
  assert.ok(![colunas.de, restricoes.de, da170.de].some(h => com.corpos.postcheck.includes(h)));
  // Production hoje: sem o aplicativo (182 ausente), com a 170 e a 185.
  assert.equal((await g.corposVigentes(ler({'170': true, '182': false, '185': true}), raiz, '167')).via, '170,185');
  const so = await g.corposVigentes(ler({'185': true}), raiz, '170');
  assert.equal(so.via, '185'); assert.equal(so.corpos.postcheck.replace(t170.para, t170.de), pos('170'), 'o resto das provas da 170 continua igual');
  const sem = await g.corposVigentes(ler({'185': false}), raiz, '170');
  assert.equal(sem.via, undefined); assert.equal(sem.corpos.postcheck, pos('170'));
  assert.match((await g.corposVigentes(ler({'185': i => i === 0}), raiz, '170')).falha, /^SUCESSORA_PARCIAL 185 \(falta kidmais185_eventos_autor_check \(definição exata, validada\)\)/);
  assert.match((await g.corposVigentes(ler({'170': true, '182': true, '185': i => i === 0}), raiz, '167')).falha, /^SUCESSORA_PARCIAL 185 /);
  await assert.rejects(g.corposVigentes(ler({'170': false, '182': true, '185': true}), raiz, '167'), /TRECHO_DA_SUCESSORA_AUSENTE 167/);
});
test('175 com a sucessora de trecho 181 (B1b r1, P2 do Astra): presente = os dois hashes de restrições da 181; ausente = histórico; parcial = recusa; registro delega igual', async () => {
  const t = g.SUCESSORA_DE_TRECHO['175'];
  assert.equal(t.via, '181'); assert.equal(g.trechosDe(t).length, 2);
  const raiz = path.resolve(__dirname, '..');
  const pos175 = g.carregar(raiz, '175').postcheck, pos181 = g.carregar(raiz, '181').postcheck;
  const tabelas = ['festa_vaga_aceites', 'festa_equipe_convite_eventos'];
  g.trechosDe(t).forEach(({de, para}, k) => {
    assert.equal(pos175.split(de).length, 2); assert.equal(pos181.split(para).length, 2);
    // Cada trecho é a prova do conjunto de restrições da tabela certa, nas duas pontas.
    assert.match(pos175.slice(pos175.indexOf(de)), new RegExp('^[^\\n]*\\n\\s*RAISE EXCEPTION .175: restrições de ' + tabelas[k] + ' divergentes'));
    assert.match(pos181.slice(pos181.indexOf(para)), new RegExp('^[^\\n]*\\n\\s*RAISE EXCEPTION .181: restrições de ' + tabelas[k] + ' divergentes'));
  });
  const linhaDe = sit => async sql => { assert.match(sql, /^\/\* estado-181 \*\//); return linhaEstado('181', sit === 'presente'); };
  const com = await g.corposVigentes(linhaDe('presente'), raiz, '175');
  assert.equal(com.via, '181');
  let volta = com.corpos.postcheck;
  for (const {de, para} of g.trechosDe(t)) volta = volta.replace(para, de);
  assert.equal(volta, pos175, 'o resto das provas da 175 continua igual');
  const sem = await g.corposVigentes(linhaDe('ausente'), raiz, '175');
  assert.equal(sem.via, undefined); assert.equal(sem.corpos.postcheck, pos175);
  const parcial = await g.corposVigentes(async () => linhaEstado('181', false, false, {origem: () => false}), raiz, '175');
  assert.match(parcial.falha, /^SUCESSORA_PARCIAL 181 /);
  const reg = require('./registro-migrations-banco.cjs');
  const r = await reg._teste.corposVigentes(linhaDe('presente'), raiz, '175', g.carregar(raiz, '175'));
  assert.equal(r.via, '181'); assert.equal(r.corpos.postcheck, com.corpos.postcheck);
});

test('126 com a sucessora de estado 148 (P2-2 do Astra r1 do recorte): presente = pelo postcheck da 148; tocada e não presente = recusa; intocada = a 126 decide', async () => {
  assert.deepEqual({...g.SUCESSORA_DE_ESTADO}, {'126': '148'});
  // As sentinelas da 148 nos escopos têm o MESMO nome das da 126 (é por isso que a 126 lê ausente com a 148 presente).
  assert.deepEqual(g.MIGRATIONS['148'].criados.slice(2).map(([n]) => n), g.MIGRATIONS['126'].criados.map(([n]) => n));
  const c148 = g.carregar(raiz, '148');
  const AUSENTE126 = linhaEstado('126', false), PRESENTE148 = linhaEstado('148', true, false, {origem: () => false});
  // 148 presente (CHECKs validados ou não: a sentinela não distingue): conferir = JA_APLICADA pelo postcheck da 148, sem precheck nem privilégios.
  const P = clienteFalso('126', {situacao: AUSENTE126, sucessora: PRESENTE148, aprovado: true});
  const x = await g.principal(conferir('126'), ENV_PROD, {Client: P});
  assert.equal(x.codigo, 0, JSON.stringify(x.saida)); assert.equal(x.saida.resultado, 'JA_APLICADA_POSTCHECK_PASS');
  assert.deepEqual(x.saida.checks, {vigente: '148', postcheck: 'PASS'});
  assert.equal(x.saida.estado.situacao, 'presente'); assert.equal(x.saida.estado.propria, 'ausente'); assert.equal(x.saida.estado.vigente, '148');
  assert.ok(P.log.some(l => l.sql === c148.postcheck) && !P.log.some(l => [P.corpos.precheck, P.corpos.postcheck, P.corpos.migration, g.sqlPrivilegios('126')].includes(l.sql)));
  assert.ok(P.log.every(l => l.ro || l.sql === 'ROLLBACK'), 'tudo em READ ONLY');
  // Aplicar com a 148 presente: nada aplicado, só o postcheck da 148 (READ ONLY), JA_APLICADA.
  const dir = tmp();
  try {
    const A = clienteFalso('126', {situacao: AUSENTE126, sucessora: PRESENTE148, aprovado: true});
    const a = await g.principal(aplicar('126'), ENV_PROD, {Client: A, dir, disco: semDisco});
    assert.equal(a.codigo, 0, JSON.stringify(a.saida)); assert.equal(a.saida.resultado, 'JA_APLICADA_POSTCHECK_PASS'); assert.deepEqual(a.saida.commits, {});
    assert.ok(!A.log.some(l => ['BEGIN', 'COMMIT', A.corpos.migration, A.corpos.precheck].includes(l.sql)) && A.log.some(l => l.sql === c148.postcheck));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  // Postcheck da 148 reprovado = RECUSARIA (a sucessora é a evidência, não um atalho).
  const R = clienteFalso('126', {situacao: AUSENTE126, sucessora: PRESENTE148, falharEm: c148.postcheck, erro: erroPg('P0001', '148 postcheck: coluna ausente')});
  const r = await g.principal(conferir('126'), ENV_PROD, {Client: R});
  assert.equal(r.codigo, 3); assert.match(r.saida.motivo, /148 postcheck: coluna ausente/);
  // 148 tocada e não presente: deriva num CHECK, fase 1 do rollback (auxiliares), só a coluna = RECUSARIA SUCESSORA_PARCIAL, sem precheck.
  for (const [nome, linha148, re] of [
    ['deriva', linhaEstado('148', i => i !== 4, false, {origem: () => false}), /^SUCESSORA_PARCIAL 148 \(falta mcp_oauth_tokens_escopos_check\)/],
    ['fase 1', linhaEstado('148', true, false, {proibidos: () => true, origem: () => false}), /^SUCESSORA_PARCIAL 148 \(sobra mcp_oauth_pedidos_escopos_126_check/],
    ['só a coluna', linhaEstado('148', i => i === 0, false, {origem: () => false}), /^SUCESSORA_PARCIAL 148 /]]) {
    const C = clienteFalso('126', {situacao: AUSENTE126, sucessora: linha148, aprovado: true});
    const c = await g.principal(conferir('126'), ENV_PROD, {Client: C});
    assert.equal(c.codigo, 3, nome); assert.equal(c.saida.resultado, 'RECUSARIA', nome); assert.match(c.saida.motivo, re, nome);
    assert.ok(!C.log.some(l => [C.corpos.precheck, C.corpos.postcheck, c148.postcheck].includes(l.sql)), nome);
    const d = tmp();
    try {
      await assert.rejects(g.principal(aplicar('126'), ENV_PROD, {Client: clienteFalso('126', {situacao: AUSENTE126, sucessora: linha148}), dir: d, disco: semDisco}), /SUCESSORA_PARCIAL 148/, nome);
      assert.ok(!fs.existsSync(path.join(d, g.marcadorDe('126'))), nome + ': sem marcador');
    } finally { fs.rmSync(d, {recursive: true, force: true}); }
  }
  // 148 intocada: com a origem fora (antes da 126) = PRONTA_PARA_APLICAR; com a origem íntegra (126 presente) = postcheck da própria 126.
  const pronta = await g.principal(conferir('126'), ENV_PROD, {Client: clienteFalso('126', {situacao: AUSENTE126, sucessora: linhaEstado('148', false, false, {origem: () => false}), aprovado: true})});
  assert.equal(pronta.saida.resultado, 'PRONTA_PARA_APLICAR');
  const propria = clienteFalso('126', {situacao: 'presente', aprovado: true});
  const j = await g.principal(conferir('126'), ENV_PROD, {Client: propria});
  assert.equal(j.saida.resultado, 'JA_APLICADA_POSTCHECK_PASS'); assert.deepEqual(j.saida.checks, {postcheck: 'PASS'});
  assert.ok(propria.log.some(l => l.sql === propria.corpos.postcheck) && !propria.log.some(l => l.sql === c148.postcheck));
  // Parcial da própria 126 (sucessora intocada) continua recusando como antes.
  const parcial = await g.principal(conferir('126'), ENV_PROD, {Client: clienteFalso('126', {situacao: linhaEstado('126', i => i === 0)})});
  assert.match(parcial.saida.motivo, /^APLICACAO_PARCIAL_126/);
  // Só a 126 tem sucessora de estado.
  for (const id of g.IDS.filter(i => i !== '126')) assert.equal(g.SUCESSORA_DE_ESTADO[id], undefined);
});

test('130 a 136, 138 a 140, 143 a 145, 147, 149, 150, 148, 151, 152, 153 e 146: APLICAR recusado com ID_PELO_REGISTRO antes de qualquer conexão (modo, executar e aplicarNoCliente); MIGRATIONS preservadas', async () => {
  const Proibido = class { constructor() { assert.fail('não pode conectar'); } };
  for (const id of ['130', '131', '132', '133', '134', '135', '136', '138', '139', '140', '143', '144', '145', '147', '149', '150', '148', '151', '152', '153', '146', '154', '155', '156', '157', '158', '159', '160', '161', '162', '163', '164', '165', '167', '168', '169', '166', '170', '172', '171', '173', '177', '176', '178', '180', '175', '181', '182', '183', '185', '186', '187', '188', '189', '190']) {
    assert.throws(() => g.modo(['--aplicar-autorizado', id, '--backup', 'dump 2026-11-21T03:00Z PITR']), new RegExp('ID_PELO_REGISTRO ' + id + ': aplicar só por scripts/registro-migrations-banco.cjs'));
    await assert.rejects(g.principal(['--aplicar-autorizado', id, '--backup', 'dump 2026-11-21T03:00Z PITR'], ENV_PROD, {Client: Proibido}), new RegExp('ID_PELO_REGISTRO ' + id));
    await assert.rejects(g.executar({env: ENV_PROD, id, backup: 'dump 2026-11-21T03:00Z PITR', Client: Proibido, disco: () => assert.fail('não pode olhar o disco')}), /ID_PELO_REGISTRO/);
    await assert.rejects(g.aplicarNoCliente({query: () => assert.fail('não pode enviar SQL')}, {id}), /ID_PELO_REGISTRO/);
    assert.equal(g.carregar(path.resolve(__dirname, '..'), id).migration.length > 100, true, 'SQL revisado continua carregável');
  }
});

for (const id of g.IDS) {
  const comAprovado = ['120', '121', '123', '124', '125', '126', '127', '128', '130', '131'].includes(id) ? true : undefined;

  test(`${id}: conferência só leitura, nada no disco: ausente = precheck e PRONTA_PARA_APLICAR; presente = postcheck e JA_APLICADA; identidade errada = FALHA`, async () => {
    const gravacoes = [], orig = {w: fs.writeFileSync, m: fs.mkdirSync};
    fs.writeFileSync = (...a) => { gravacoes.push(String(a[0])); return orig.w(...a); }; fs.mkdirSync = (...a) => { gravacoes.push(String(a[0])); return orig.m(...a); };
    try {
      const P = clienteFalso(id, {aprovado: comAprovado});
      const x = await g.principal(conferir(id), ENV_PROD, {Client: P});
      assert.equal(x.codigo, 0, JSON.stringify(x.saida)); assert.equal(x.saida.resultado, 'PRONTA_PARA_APLICAR'); assert.deepEqual(x.saida.conexao, CONEXAO);
      assert.deepEqual(x.saida.checks, {precheck: 'PASS'}); assert.deepEqual(x.saida.plano, ['precheck', 'migration', 'postcheck']);
      assert.ok(P.log.every(l => l.ro || l.sql === 'ROLLBACK'), 'tudo em READ ONLY');
      assert.ok(P.log.some(l => l.sql === P.corpos.precheck) && !P.log.some(l => [P.corpos.migration, P.corpos.postcheck, 'COMMIT', 'BEGIN'].includes(l.sql)));
      const J = clienteFalso(id, {situacao: 'presente', aprovado: comAprovado});
      const j = await g.principal(conferir(id), ENV_PROD, {Client: J});
      assert.equal(j.codigo, 0, JSON.stringify(j.saida)); assert.equal(j.saida.resultado, 'JA_APLICADA_POSTCHECK_PASS'); assert.deepEqual(j.saida.checks, {postcheck: 'PASS'});
      assert.ok(J.log.every(l => l.ro || l.sql === 'ROLLBACK') && !J.log.some(l => [J.corpos.migration, J.corpos.precheck, 'COMMIT'].includes(l.sql)));
    } finally { fs.writeFileSync = orig.w; fs.mkdirSync = orig.m; }
    assert.deepEqual(gravacoes, [], 'a conferência não grava arquivos');
    for (const identidade of [{...ID_PROD, db: 'kidmais_staging_1z91'}, {...ID_PROD, tls: false}, {...ID_PROD, tls_versao: 'TLSv1.1'}, {...ID_PROD, servidor_privado: false}]) {
      const C = clienteFalso(id, {identidade});
      const x = await g.principal(conferir(id), ENV_PROD, {Client: C});
      assert.equal(x.codigo, 2); assert.equal(x.saida.resultado, 'FALHA'); assert.ok(!JSON.stringify(x).includes('SENHA_FALSA'));
      assert.ok(!C.log.some(l => l.sql === g.sqlEstado(id)), 'estado não lido');
    }
    await assert.rejects(g.principal(conferir(id), ENV_STG, {Client: clienteFalso(id)}), /SERVICO_RECUSADO/);
  });

  test(`${id}: aplicação = UMA transação (precheck → corpo sem BEGIN/COMMIT → postcheck → COMMIT), depois estado e postcheck em READ ONLY; marcador próprio`, async () => {
    const dir = tmp();
    try {
      const C = clienteFalso(id, {aprovado: comAprovado});
      const x = await g.principal(aplicar(id), ENV_PROD, {Client: C, dir, disco: semDisco});
      assert.equal(x.codigo, 0, JSON.stringify(x.saida)); assert.equal(x.saida.resultado, 'APLICADA_POSTCHECK_PASS');
      assert.deepEqual(x.saida.commits, {[id]: 'CONFIRMADO'}); assert.deepEqual(x.saida.commitadas, [id]); assert.deepEqual(x.saida.etapas, [`transacao ${id}`, `postcheck ${id}`]);
      const q = C.log.map(l => l.sql), i = q.indexOf('BEGIN'), f = q.indexOf('COMMIT');
      assert.ok(C.log.slice(0, i).every(l => l.ro || l.sql === 'ROLLBACK'), 'antes da transação, tudo em READ ONLY');
      assert.deepEqual(q.slice(i, f + 1), ['BEGIN', "SET LOCAL lock_timeout = '5s'", "SET LOCAL statement_timeout = '60s'", 'SET LOCAL search_path = public, pg_catalog',
        'SET LOCAL quote_all_identifiers = off', C.corpos.precheck, C.corpos.migration, C.corpos.postcheck, 'COMMIT']);
      assert.equal(q.filter(s => s === 'BEGIN').length, 1); assert.equal(q.filter(s => s === 'COMMIT').length, 1);
      const depois = C.log.slice(f + 1);
      assert.ok(depois.every(l => l.ro || l.sql === 'ROLLBACK') && depois.some(l => l.sql === g.sqlEstado(id)) && depois.some(l => l.sql === C.corpos.postcheck), 'estado e postcheck depois, em READ ONLY');
      const m = marcador(dir, id);
      assert.equal(path.basename(x.saida.marcador), `migration-${id}.json`);
      assert.equal(m.ambiente, 'production'); assert.equal(m.id, id); assert.equal(m.situacao, 'CONCLUIDA'); assert.equal(m.backup, BACKUP); assert.deepEqual(m.conexao, CONEXAO);
      assert.deepEqual(m.etapas[0].antesDoCommit, {precheck: 'PASS', migration: 'ENVIADA', postcheck: 'PASS'}); assert.equal(m.etapas[0].commit, 'CONFIRMADO');
      assert.equal(m.estadoAntes.situacao, 'ausente'); assert.equal(m.estadoDepois.situacao, 'presente');
      assert.ok(!fs.readFileSync(x.saida.marcador, 'utf8').includes('SENHA_FALSA'));
      const n = C.log.length;
      await assert.rejects(g.principal(aplicar(id), ENV_PROD, {Client: C, dir, disco: semDisco}), /TENTATIVA_ANTERIOR_REVISAR/);
      assert.equal(C.log.length, n, 'segunda tentativa não conecta');
      // O marcador é por id: outra migration da lista usa outro arquivo na mesma pasta.
      const outro = g.IDS.find(o => o !== id);
      assert.equal((await g.principal(aplicar(outro), ENV_PROD, {Client: clienteFalso(outro, {aprovado: true}), dir, disco: semDisco})).codigo, 0);
      assert.deepEqual(fs.readdirSync(dir).sort(), [g.marcadorDe(id), g.marcadorDe(outro)].sort());
      // Retomada só pelo marcador renomeado, que fica registrado.
      fs.renameSync(path.join(dir, g.marcadorDe(id)), path.join(dir, `migration-${id}.20261112T0300.json`));
      const r = await g.principal(aplicar(id), ENV_PROD, {Client: clienteFalso(id, {situacao: 'presente', aprovado: comAprovado}), dir, disco: semDisco});
      assert.equal(r.saida.resultado, 'JA_APLICADA_POSTCHECK_PASS'); assert.deepEqual(marcador(dir, id).tentativasAnteriores, [`migration-${id}.20261112T0300.json`]);
    } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  });
}

test('já aplicada: só o postcheck em READ ONLY, nenhuma transação de escrita; parcial recusa (código 3 / FALHA sem escrita)', async () => {
  const dir = tmp();
  try {
    const J = clienteFalso('121', {situacao: 'presente', aprovado: true});
    const x = await g.principal(aplicar('121'), ENV_PROD, {Client: J, dir, disco: semDisco});
    assert.equal(x.codigo, 0); assert.equal(x.saida.resultado, 'JA_APLICADA_POSTCHECK_PASS'); assert.deepEqual(x.saida.commits, {}); assert.deepEqual(x.saida.etapas, ['postcheck 121']);
    assert.ok(!J.log.some(l => ['BEGIN', 'COMMIT', J.corpos.migration, J.corpos.precheck].includes(l.sql)) && J.log.every(l => l.ro || l.sql === 'ROLLBACK'));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  const parcial = linhaEstado('110', i => i < 2);
  const P = clienteFalso('110', {situacao: parcial});
  const c = await g.principal(conferir('110'), ENV_PROD, {Client: P});
  assert.equal(c.codigo, 3); assert.equal(c.saida.resultado, 'RECUSARIA'); assert.match(c.saida.motivo, /^APLICACAO_PARCIAL_110 falta satisfacao_entregas, falta kidmais110_envio_guarda\(\), falta marketing_automacao_regras\.canais$/);
  assert.ok(!P.log.some(l => l.sql === P.corpos.precheck || l.sql === P.corpos.postcheck));
  const dir2 = tmp();
  try {
    const A = clienteFalso('110', {situacao: parcial});
    // Parcial: a recusa vem do pré-voo (READ ONLY), antes do marcador: nada no disco, nenhuma transação de escrita.
    await assert.rejects(g.principal(aplicar('110'), ENV_PROD, {Client: A, dir: dir2, disco: semDisco}), /APLICACAO_PARCIAL_110/);
    assert.ok(!A.log.some(l => ['BEGIN', 'COMMIT', A.corpos.migration].includes(l.sql)));
    assert.ok(!fs.existsSync(path.join(dir2, g.marcadorDe('110'))), 'sem marcador');
  } finally { fs.rmSync(dir2, {recursive: true, force: true}); }
  // 115 no estado intermediário (os dois índices): aplicável; a transação roda inteira.
  const dir3 = tmp();
  try {
    const M = clienteFalso('115', {situacao: {c0: true, r0: true}});
    const x = await g.principal(aplicar('115'), ENV_PROD, {Client: M, dir: dir3, disco: semDisco});
    assert.equal(x.codigo, 0, JSON.stringify(x.saida)); assert.equal(x.saida.resultado, 'APLICADA_POSTCHECK_PASS'); assert.equal(M.commits(), 1);
    assert.equal((await g.principal(conferir('115'), ENV_PROD, {Client: clienteFalso('115', {situacao: {c0: true, r0: true}})})).saida.resultado, 'PRONTA_PARA_APLICAR');
  } finally { fs.rmSync(dir3, {recursive: true, force: true}); }
});

test('falha antes do COMMIT (RAISE do precheck, corpo, RAISE do postcheck, linha aprovado ≠ true): NAO_COMMITADA, COMMIT nunca enviado, ROLLBACK, código 2', async () => {
  const c120 = g.carregar(raiz, '120');
  for (const [nome, opcoes, re, fase] of [
    ['precheck levanta', {falharEm: c120.precheck, erro: erroPg('P0001', '120 precheck: 052 ausente'), aprovado: true}, /120 precheck: 052 ausente/, 'precheck'],
    ['corpo falha (lock_timeout)', {falharEm: c120.migration, erro: erroPg('55P03', 'canceling statement due to lock timeout'), aprovado: true}, /lock timeout/, 'migration'],
    ['corpo sem privilégio', {falharEm: c120.migration, erro: erroPg('42501', 'must be owner of table financeiro_saidas'), aprovado: true}, /must be owner/, 'migration'],
    ['postcheck levanta', {falharEm: c120.postcheck, erro: erroPg('P0001', '120 postcheck: índices ausentes'), aprovado: true}, /120 postcheck: índices ausentes/, 'postcheck'],
    ['linha aprovado falsa', {aprovado: false}, /CHECK_REPROVADO precheck 120/, 'precheck']]) {
    const dir = tmp();
    try {
      const C = clienteFalso('120', opcoes);
      const x = await g.principal(aplicar('120'), ENV_PROD, {Client: C, dir, disco: semDisco});
      assert.equal(x.codigo, 2, nome); assert.equal(x.saida.resultado, 'FALHA', nome); assert.match(x.saida.falha.mensagem, re, nome);
      assert.deepEqual(x.saida.commits, {120: 'NAO_COMMITADA'}, nome); assert.deepEqual(x.saida.commitadas, [], nome); assert.equal(C.commits(), 0, nome);
      assert.equal(C.log.at(-1).sql, 'ROLLBACK', nome); assert.equal(C.atual.linha.c0, false, nome + ': nada aplicado');
      assert.match(x.saida.reconciliar, /--conferir 120/, nome);
      const m = marcador(dir, '120');
      assert.equal(m.situacao, 'FALHA', nome); assert.equal(m.etapas[0].faseDaFalha, fase, nome); assert.equal(x.saida.marcadorAtualizado, true, nome);
    } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  }
  // Na conferência, o check que levanta vira RECUSARIA (código 3) com o motivo do servidor.
  const C = clienteFalso('120', {falharEm: c120.precheck, erro: erroPg('P0001', '120 precheck: 120 já (parcialmente) presente')});
  const x = await g.principal(conferir('120'), ENV_PROD, {Client: C});
  assert.equal(x.codigo, 3); assert.deepEqual(x.saida.checks, {precheck: 'FALHOU'}); assert.match(x.saida.motivo, /120 já \(parcialmente\) presente/);
  const R = await g.principal(conferir('121'), ENV_PROD, {Client: clienteFalso('121', {situacao: 'presente', aprovado: false})});
  assert.equal(R.codigo, 3); assert.match(R.saida.motivo, /CHECK_REPROVADO postcheck 121/);
});

test('falha NO COMMIT: situação por SQLSTATE de resposta; transporte e 40003 = INDETERMINADO; resposta ROLLBACK = DESFEITA; depois do COMMIT, falha = CONFIRMADO', async () => {
  for (const [falharCommit, esperado] of [
    [{erro: erroPg('23514')}, 'DESFEITA_PELO_SERVIDOR'], [{erro: erroPg('40001')}, 'DESFEITA_PELO_SERVIDOR'], [{erro: erroPg('40P01')}, 'DESFEITA_PELO_SERVIDOR'],
    [{erro: erroPg('40003')}, 'INDETERMINADO'], [{erro: erroPg('08006')}, 'INDETERMINADO'], [{erro: erroPg('57P01')}, 'INDETERMINADO'], [{erro: erroPg('58000')}, 'INDETERMINADO'], [{erro: erroPg('XX000')}, 'INDETERMINADO'],
    [{erro: erroNode('EPIPE')}, 'INDETERMINADO'], [{erro: erroNode('ECONNRESET', 'read')}, 'INDETERMINADO'], [{erro: new Error('Connection terminated unexpectedly')}, 'INDETERMINADO'],
    [{rollback: true}, 'DESFEITA_PELO_SERVIDOR']]) {
    const dir = tmp();
    try {
      const x = await g.principal(aplicar('111'), ENV_PROD, {Client: clienteFalso('111', {falharCommit}), dir, disco: semDisco});
      assert.equal(x.codigo, 2); assert.deepEqual(x.saida.commits, {111: esperado}, JSON.stringify(falharCommit.erro?.code ?? falharCommit.erro?.message ?? 'rollback'));
      assert.deepEqual(x.saida.commitadas, []); assert.equal(marcador(dir, '111').commits['111'], esperado);
      assert.equal(marcador(dir, '111').etapas[0].faseDaFalha, 'commit');
    } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  }
  // COMMIT confirmado, mas o estado relido não fica presente: FALHA com CONFIRMADO (nunca esconde o COMMIT).
  const dir = tmp();
  try {
    const x = await g.principal(aplicar('111'), ENV_PROD, {Client: clienteFalso('111', {naoCompleta: true}), dir, disco: semDisco});
    assert.equal(x.codigo, 2); assert.match(x.saida.falha.mensagem, /ESTADO_DEPOIS_111/); assert.deepEqual(x.saida.commits, {111: 'CONFIRMADO'}); assert.deepEqual(x.saida.commitadas, ['111']);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('antes de conectar: backup obrigatório, disco exigido, SQL divergente e id fora da lista recusam (código 1) sem marcador; disco cheio depois = FALHA com o COMMIT conhecido', async () => {
  let conectou = false;
  const Espia = class extends clienteFalso('120') { async connect() { conectou = true; } };
  const d0 = tmp();
  await assert.rejects(g.executar({env: ENV_PROD, id: '120', backup: BACKUP, dir: d0, Client: Espia}), /DISCO_PERSISTENTE_AUSENTE/);
  await assert.rejects(g.executar({env: ENV_PROD, id: '120', backup: '', dir: d0, Client: Espia, disco: semDisco}), /BACKUP_OBRIGATORIO/);
  await assert.rejects(g.executar({env: ENV_PROD, id: '118', backup: BACKUP, dir: d0, Client: Espia, disco: semDisco}), /MIGRATION_FORA_DA_LISTA/);
  await assert.rejects(g.executar({env: ENV_STG, id: '120', backup: BACKUP, dir: d0, Client: Espia, disco: semDisco}), /SERVICO_RECUSADO/);
  // Árvore com um dos 3 SQL alterado: recusa pelo hash antes do marcador (e a conferência nem conecta com sucesso).
  for (const etapa of ['precheck', 'migration', 'postcheck']) {
    const outra = fs.mkdtempSync(path.join(os.tmpdir(), 'raiz-generico-'));
    try {
      for (const [, arq] of g.MIGRATIONS['120'].arquivos) { fs.mkdirSync(path.join(outra, path.dirname(arq)), {recursive: true}); fs.writeFileSync(path.join(outra, arq), lf(arq)); }
      fs.appendFileSync(path.join(outra, arquivo('120', etapa)), '-- x\n');
      await assert.rejects(g.executar({env: ENV_PROD, id: '120', backup: BACKUP, dir: d0, raiz: outra, Client: Espia, disco: semDisco}), /ARQUIVO_DIVERGENTE/);
      const c = await g.conferir({env: ENV_PROD, id: '120', raiz: outra, Client: clienteFalso('120')});
      assert.equal(c.resultado, 'FALHA'); assert.match(c.mensagem, /ARQUIVO_DIVERGENTE/);
    } finally { fs.rmSync(outra, {recursive: true, force: true}); }
  }
  assert.equal(conectou, false); assert.deepEqual(fs.readdirSync(d0), [], 'sem marcador');
  fs.rmSync(d0, {recursive: true, force: true});
  // ENOSPC na gravação CONCLUIDA: código 2, COMMIT CONFIRMADO na saída, aviso, e o marcador antigo impede a repetição.
  const dir = tmp(), C = clienteFalso('120', {aprovado: true}), orig = fs.writeFileSync, alvoMarcador = path.join(dir, g.marcadorDe('120'));
  fs.writeFileSync = (f, dados, ...a) => {
    if (String(f) === alvoMarcador && ['CONCLUIDA', 'FALHA'].includes(JSON.parse(String(dados)).situacao)) throw Object.assign(new Error('ENOSPC: no space left on device, write'), {code: 'ENOSPC'});
    return orig(f, dados, ...a);
  };
  let x;
  try { x = await g.principal(aplicar('120'), ENV_PROD, {Client: C, dir, disco: semDisco}); } finally { fs.writeFileSync = orig; }
  try {
    assert.equal(x.codigo, 2, JSON.stringify(x.saida)); assert.deepEqual(x.saida.commits, {120: 'CONFIRMADO'}); assert.deepEqual(x.saida.commitadas, ['120']);
    assert.equal(x.saida.marcadorAtualizado, false); assert.match(x.saida.erroMarcador, /ENOSPC/); assert.match(x.saida.aviso, /^MARCADOR_DESATUALIZADO/);
    assert.equal(marcador(dir, '120').situacao, 'EM_ANDAMENTO');
    await assert.rejects(g.principal(aplicar('120'), ENV_PROD, {Client: C, dir, disco: semDisco}), /TENTATIVA_ANTERIOR_REVISAR/);
    assert.equal(C.commits(), 1, 'a migration não roda de novo');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

// ---- Privilégios (P3): lista declarada por id, conferida contra o SQL; CONFERIR recusa (3); APLICAR recusa antes do marcador ----
const nomes = (sql, re) => [...sql.matchAll(re)].map(m => m[1].toLowerCase());
/** Tabelas de todo LOCK [TABLE] [ONLY] a, b, c IN ... MODE (lista separada por vírgula). */
const travadas = sql => [...new Set([...sql.matchAll(/^\s*LOCK (?:TABLE )?(?:ONLY )?([^;]*?) IN [A-Z ]+ MODE/gim)]
  .flatMap(m => m[1].split(',').map(t => t.trim().toLowerCase().replace(/^public\./, ''))))];
// Funções que já existem e que gatilhos novos chamam (exigem EXECUTE), menos as que a própria migration cria.
// Regra falha-fechada, sem parser de SQL (P3 do Astra em 3e619d69 e de689910): toda palavra EXECUTE do SQL bruto, inclusive
// dentro de literais, blocos DO e format(), tem de estar numa destas formas, as únicas usadas pelas migrations:
//   EXECUTE FUNCTION|PROCEDURE [public.]<nome>(        → dependência <nome>() (argumentos vão em TG_ARGV)
//   EXECUTE format(   ou   EXECUTE '                    → SQL dinâmico; um EXECUTE FUNCTION dentro dele é lido à parte
// Entre as palavras, só espaço, tab ou \n. Qualquer outra forma (comentário, \r, aspas no nome, outro schema, sem "(",
// GRANT EXECUTE…) reprova o teste: uma dependência pode sobrar, nunca sumir em silêncio.
const EXECUTE_FUNCAO = /^EXECUTE[ \t\n]+(?:FUNCTION|PROCEDURE)[ \t\n]+(?:public\.)?([a-z0-9_]+)[ \t\n]*\(/i;
const EXECUTE_DINAMICO = /^EXECUTE[ \t\n]+(?:format\(|')/i;
function executadasDoSql(sql, criadas, id) {
  const chamadas = [];
  for (const m of sql.matchAll(/\bEXECUTE\b/gi)) {
    const resto = sql.slice(m.index), f = EXECUTE_FUNCAO.exec(resto);
    if (f) chamadas.push(f[1].toLowerCase());
    else assert.match(resto, EXECUTE_DINAMICO, id + ': EXECUTE em formato não reconhecido: ' + JSON.stringify(resto.slice(0, 50)));
  }
  return new Set(chamadas.filter(f => !criadas.has(f)).map(f => f + '()'));
}
test('executadasDoSql: formas conhecidas entram (argumentos, espaços, \\n, PROCEDURE, public., bloco DO, SQL dinâmico)', () => {
  const sql = "CREATE TRIGGER a BEFORE UPDATE ON t FOR EACH ROW EXECUTE FUNCTION kidmais_set_atualizado_em('x', 2);\n"
    + 'CREATE TRIGGER b AFTER INSERT ON t FOR EACH ROW EXECUTE  PROCEDURE public.Outra_Existente ();\n'
    + 'CREATE TRIGGER c BEFORE DELETE ON t FOR EACH ROW EXECUTE FUNCTION criada_aqui();\n'
    + 'DO $estrutura$ BEGIN CREATE TRIGGER d BEFORE UPDATE ON t FOR EACH ROW EXECUTE\n  FUNCTION no_bloco_do(); END $estrutura$;\n'
    + "DO $$ BEGIN EXECUTE format('ALTER TABLE %I ENABLE TRIGGER x', 't'); EXECUTE 'ALTER TABLE t DISABLE TRIGGER x'; END $$;";
  assert.deepEqual([...executadasDoSql(sql, new Set(['criada_aqui']), 's')].sort(), ['kidmais_set_atualizado_em()', 'no_bloco_do()', 'outra_existente()']);
});
test('executadasDoSql: qualquer outra forma de EXECUTE reprova (comentário, \\r, E-string, cifrão, bloco DO, aspas, outro schema, sem "(")', () => {
  const gatilho = 'CREATE TRIGGER g BEFORE UPDATE ON t FOR EACH ROW ';
  for (const sql of [
    'EXECUTE/**/FUNCTION public.existente()',
    "SELECT E'it\\'s';\n" + gatilho + 'EXECUTE/**/FUNCTION f()',
    'SELECT 1 AS a$b$;\n' + gatilho + 'EXECUTE/**/FUNCTION f()',
    'DO $tag$ BEGIN ' + gatilho + 'EXECUTE/**/FUNCTION f(); END $tag$;',
    gatilho + 'EXECUTE -- nota\rFUNCTION f()',
    gatilho + 'EXECUTE -- nota\nFUNCTION f()',
    gatilho + 'EXECUTE /* a /* b */ c */ FUNCTION f()',
    gatilho + 'EXECUTE\rFUNCTION f()',
    gatilho + 'EXECUTE FUNCTION f/**/()',
    gatilho + 'EXECUTE FUNCTION "Citada"()',
    gatilho + 'EXECUTE FUNCTION outro.f()',
    gatilho + 'EXECUTE FUNCTION\n;',
    'GRANT EXECUTE ON FUNCTION f() TO x',
  ]) assert.throws(() => executadasDoSql(sql, new Set(), 's'), /EXECUTE em formato não reconhecido/, sql);
});
// Dependências de EXECUTE de uma migration (P3 do Astra em c93ee9dc), ambas do lado conservador:
// - a busca de EXECUTE vê o SQL bruto: o filtro de linhas `--` apagaria `-- nota\rCREATE TRIGGER … EXECUTE FUNCTION f()`,
//   que o PostgreSQL executa (o comentário acaba no \r);
// - só dispensa `f()` quando a migration cria exatamente `[public.]f()` sem argumentos, fora de linha `--`;
//   criar `f(integer)` não cobre o gatilho que chama a `f()` já existente.
function dependenciasExecute(sqlBruto, id) {
  const semLinhasComentadas = sqlBruto.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
  const criadasSemArgumentos = new Set(nomes(semLinhasComentadas, /^\s*CREATE (?:OR REPLACE )?FUNCTION (?:public\.)?([a-z0-9_]+)\(\s*\)/gim));
  return executadasDoSql(sqlBruto, criadasSemArgumentos, id);
}
test('dependenciasExecute: SQL bruto (linha -- com \\r), criação só de f() sem argumentos, criação comentada não conta', () => {
  const g1 = 'CREATE TRIGGER g BEFORE UPDATE ON t FOR EACH ROW EXECUTE FUNCTION f();';
  assert.deepEqual([...dependenciasExecute('-- nota\r' + g1, 's')], ['f()']);
  assert.deepEqual([...dependenciasExecute('CREATE FUNCTION public.f(integer) RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;\n' + g1, 's')], ['f()']);
  assert.deepEqual([...dependenciasExecute('-- CREATE FUNCTION f() RETURNS trigger\n' + g1, 's')], ['f()']);
  // Linha física com -- não conta como criação, nem depois de \r: erra para o lado conservador (dependência a mais).
  assert.deepEqual([...dependenciasExecute('-- nota\rCREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;\n' + g1, 's')], ['f()']);
  assert.deepEqual([...dependenciasExecute('CREATE OR REPLACE FUNCTION public.f( ) RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;\n' + g1, 's')], []);
});
test('privilégios declarados por id batem com o SQL da migration (tabelas alteradas, funções substituídas, referenciadas, EXECUTE e CREATE no schema)', () => {
  for (const id of g.IDS) {
    const p = g.MIGRATIONS[id].privilegios, sql = lf(arquivo(id, 'migration')).split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
    const novas = new Set(nomes(sql, /^\s*CREATE (?:UNLOGGED )?TABLE (?:IF NOT EXISTS )?(?:public\.)?([a-z0-9_]+)/gim));
    const alteradas = new Set([...nomes(sql, /^\s*ALTER TABLE (?:ONLY )?(?:public\.)?([a-z0-9_]+)/gim),
      ...nomes(sql, /^\s*CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?[a-z0-9_.]+ ON (?:public\.)?([a-z0-9_]+)/gim),
      ...nomes(sql, /^\s*CREATE (?:CONSTRAINT )?TRIGGER [a-z0-9_]+ [^;]*? ON (?:public\.)?([a-z0-9_]+)/gims)].filter(t => !novas.has(t)));
    // DROP INDEX exige a posse da tabela do índice: a 115 declara a tabela do índice removido (fechamentos).
    if (id === '115') alteradas.add('fechamentos');
    assert.deepEqual([...p.alteradas].sort(), [...alteradas].sort(), id + ': tabelas alteradas');
    const referenciadas = new Set(nomes(sql, /REFERENCES +(?:public\.)?([a-z0-9_]+)/gi).filter(t => !novas.has(t)));
    assert.deepEqual([...p.referenciadas].sort(), [...referenciadas].sort(), id + ': tabelas referenciadas');
    // Assinatura com os TIPOS dos argumentos (to_regprocedure exige; os nomes dos parâmetros caem): `f(cid uuid,vid uuid)` → `f(uuid,uuid)`.
    const funcoesSubstituidas = [...sql.matchAll(/^\s*CREATE OR REPLACE FUNCTION (?:public\.)?([a-z0-9_]+)\(([^)]*)\)/gim)]
      .map(m => m[1].toLowerCase() + '(' + m[2].split(',').map(a => a.trim().split(/\s+/).pop()).filter(Boolean).join(',') + ')');
    assert.deepEqual([...p.funcoes].sort(), funcoesSubstituidas.sort(), id + ': funções substituídas');
    // Gatilho novo em função que a migration NÃO cria (nem substitui) exige EXECUTE nela: declarada em `executadas`.
    const executadas = dependenciasExecute(lf(arquivo(id, 'migration')), id);
    assert.deepEqual([...p.executadas].sort(), [...executadas].sort(), id + ': funções existentes chamadas por gatilhos novos (EXECUTE)');
    assert.equal(/has_function_privilege\(current_user, to_regprocedure\('public\.' \|\| f\), 'EXECUTE'\)/.test(g.sqlPrivilegios(id)), true, id);
    assert.equal(p.criaNoSchema, novas.size > 0 || /^\s*CREATE FUNCTION /im.test(sql), id + ': CREATE no schema');
    // LOCK em tabela que a migration já altera fica coberto pela posse (sem_posse); as outras travadas exigem o privilégio do modo (bloqueadas).
    assert.deepEqual([...p.bloqueadas].sort(), travadas(sql).filter(t => !p.alteradas.includes(t) && !novas.has(t)).sort(), id + ': tabelas travadas (LOCK) fora das alteradas');
    assert.deepEqual([...p.lidas], [], id + ': lidas só onde declarado e testado (135)');
    assert.ok(Object.isFrozen(p) && Object.isFrozen(p.alteradas) && Object.isFrozen(p.referenciadas) && Object.isFrozen(p.funcoes) && Object.isFrozen(p.executadas)
      && Object.isFrozen(p.bloqueadas) && Object.isFrozen(p.lidas), id);
    const q = g.sqlPrivilegios(id);
    assert.doesNotMatch(semPrivilegioCitado(q), /\b(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE|GRANT)\b/); assert.match(q, new RegExp('^/\\* privilegios-' + id + ' \\*/ SELECT '));
    assert.match(q, /has_table_privilege/); assert.match(q, /pg_has_role\(current_user, c\.relowner, 'USAGE'\)/);
    assert.equal(/has_schema_privilege\(current_user, 'public', 'CREATE'\)/.test(q), p.criaNoSchema, id);
  }
});

test('135 (Astra r1 P2 do registro): LOCK SHARE e colunas lidas declarados batem com o SQL e entram na consulta de privilégios', () => {
  const p = g.MIGRATIONS['135'].privilegios, sql = lf(arquivo('135', 'migration')).split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
  assert.deepEqual(travadas(sql), ['whatsapp_atendimento_mensagens']); assert.deepEqual([...p.alteradas], []);
  assert.deepEqual([...p.bloqueadas], travadas(sql));
  assert.deepEqual(travadas('LOCK TABLE public.a, public.b IN ACCESS EXCLUSIVE MODE;\n  lock only c in share mode;'), ['a', 'b', 'c']);
  assert.match(sql, /LOCK TABLE public\.whatsapp_atendimento_mensagens IN SHARE MODE;/);
  // Colunas lidas: todo "m.<coluna>" da carga (alias m = whatsapp_atendimento_mensagens), e nenhuma outra tabela lida além dela.
  assert.match(sql, /FROM public\.whatsapp_atendimento_mensagens m CROSS JOIN inicio i/);
  assert.deepEqual([...nomes(sql, /\bFROM public\.([a-z0-9_]+)/gi)], ['whatsapp_atendimento_mensagens']);
  const colunas = [...new Set([...sql.matchAll(/\bm\.([a-z_]+)/g)].map(x => 'whatsapp_atendimento_mensagens.' + x[1]))].sort();
  assert.deepEqual([...p.lidas].sort(), colunas);
  assert.equal(colunas.length, 5);
  const q = g.sqlPrivilegios('135');
  assert.doesNotMatch(semPrivilegioCitado(q), /\b(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE|GRANT)\b|\bLOCK TABLE\b/);
  assert.match(q, /ARRAY\['whatsapp_atendimento_mensagens'\]::text\[\]\) t WHERE CASE WHEN to_regclass/);
  for (const c of colunas) assert.ok(q.includes("'" + c + "'"), c);
  assert.match(q, /AS sem_lock,/); assert.match(q, /AS sem_select$/);
  for (const id of g.IDS) assert.match(g.sqlPrivilegios(id), /ARRAY\[\]::text\[\]\) t WHERE CASE WHEN to_regclass[^]*ARRAY\[\]::text\[\]\) tc WHERE/, id + ': listas vazias');
});

test('privilégios: lerPrivilegios aceita só o formato esperado e nomeia o que falta', () => {
  assert.deepEqual(g.lerPrivilegios('120', PRIV_OK), {ok: true, faltas: []});
  assert.deepEqual(g.lerPrivilegios('120', {...PRIV_OK, schema_create: false, sem_posse: ['financeiro_saidas'], sem_references: ['empresas'], sem_posse_funcoes: ['f()'], sem_execute: ['g()'],
    sem_lock: ['t'], sem_select: ['t.c']}).faltas,
    ['CREATE no schema public', 'posse da tabela financeiro_saidas', 'REFERENCES em empresas', 'posse da função f()', 'EXECUTE na função g()',
      'LOCK SHARE em t (UPDATE, DELETE ou TRUNCATE)', 'SELECT na coluna t.c']);
  for (const ruim of [undefined, {}, {...PRIV_OK, schema_create: 'sim'}, {...PRIV_OK, sem_posse: null}, {...PRIV_OK, sem_references: [1]}, {...PRIV_OK, sem_execute: undefined}, {...PRIV_OK, sem_execute: [2]},
    {...PRIV_OK, sem_lock: undefined}, {...PRIV_OK, sem_lock: [3]}, {...PRIV_OK, sem_select: undefined}, {...PRIV_OK, sem_select: [4]}])
    assert.throws(() => g.lerPrivilegios('120', ruim), /PRIVILEGIOS_ILEGIVEL/);
});

test('privilégio completo: CONFERIR PRONTA_PARA_APLICAR e APLICAR passam, com a consulta de privilégios só em READ ONLY e antes da transação', async () => {
  for (const id of g.IDS) {
    const P = clienteFalso(id, {aprovado: true});
    const c = await g.principal(conferir(id), ENV_PROD, {Client: P});
    assert.equal(c.codigo, 0, id); assert.equal(c.saida.resultado, 'PRONTA_PARA_APLICAR'); assert.deepEqual(c.saida.privilegios, {ok: true, faltas: []});
    const dir = tmp();
    try {
      const A = clienteFalso(id, {aprovado: true});
      const x = await g.principal(aplicar(id), ENV_PROD, {Client: A, dir, disco: semDisco});
      assert.equal(x.codigo, 0, id + JSON.stringify(x.saida));
      const q = A.log.map(l => l.sql), i = q.indexOf('BEGIN'), k = q.indexOf(g.sqlPrivilegios(id));
      assert.ok(k >= 0 && k < i, id + ': privilégios lidos antes da transação'); assert.ok(A.log[k].ro, id + ': leitura');
    } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  }
});

test('sem privilégio (falta CREATE no schema; falta posse de tabela alterada; falta REFERENCES; falta posse da função): CONFERIR RECUSARIA (3) nomeando; APLICAR recusa antes do marcador e sem BEGIN', async () => {
  const casos = [
    ['120', {...PRIV_OK, schema_create: false}, /PRIVILEGIO_INSUFICIENTE CREATE no schema public$/],
    ['120', {...PRIV_OK, sem_posse: ['financeiro_saidas']}, /PRIVILEGIO_INSUFICIENTE posse da tabela financeiro_saidas$/],
    ['110', {...PRIV_OK, sem_posse: ['marketing_automacao_execucoes'], sem_posse_funcoes: ['kidmais086_execucao_tenant()']}, /posse da tabela marketing_automacao_execucoes; posse da função kidmais086_execucao_tenant\(\)$/],
    ['111', {...PRIV_OK, sem_references: ['usuarios_administrativos']}, /PRIVILEGIO_INSUFICIENTE REFERENCES em usuarios_administrativos$/],
    ['115', {...PRIV_OK, sem_posse: ['fechamentos']}, /PRIVILEGIO_INSUFICIENTE posse da tabela fechamentos$/],
    ['125', {...PRIV_OK, sem_execute: ['kidmais_set_atualizado_em()']}, /PRIVILEGIO_INSUFICIENTE EXECUTE na função kidmais_set_atualizado_em\(\)$/]];
  for (const [id, privilegios, motivo] of casos) {
    const P = clienteFalso(id, {aprovado: true, privilegios});
    const c = await g.principal(conferir(id), ENV_PROD, {Client: P});
    assert.equal(c.codigo, 3, id); assert.equal(c.saida.resultado, 'RECUSARIA'); assert.match(c.saida.motivo, motivo);
    assert.ok(!P.log.some(l => l.sql === P.corpos.precheck || l.sql === P.corpos.postcheck), 'recusou antes dos checks');
    assert.ok(P.log.every(l => l.ro || l.sql === 'ROLLBACK'), 'tudo em READ ONLY');
    const dir = tmp();
    try {
      const A = clienteFalso(id, {aprovado: true, privilegios});
      await assert.rejects(g.principal(aplicar(id), ENV_PROD, {Client: A, dir, disco: semDisco}), motivo);
      assert.ok(!A.log.some(l => ['BEGIN', 'COMMIT', A.corpos.migration, A.corpos.precheck].includes(l.sql)), 'nenhuma transação de escrita');
      assert.deepEqual(fs.readdirSync(dir), [], 'nenhum marcador gravado');
    } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  }
  // Já aplicada: não exige privilégio de criação (só o postcheck em READ ONLY).
  const J = clienteFalso('120', {situacao: 'presente', aprovado: true, privilegios: {...PRIV_OK, schema_create: false, sem_posse: ['financeiro_saidas']}});
  assert.equal((await g.principal(conferir('120'), ENV_PROD, {Client: J})).saida.resultado, 'JA_APLICADA_POSTCHECK_PASS');
});

// ---------------------------------------------------------------- evidência vigente por objeto (F4a, plano 21.10.7 e 21.12.8)
const HISTORICO_DE = {'131': '20261120_131', '133': '20261123_133', '139': '20261130_139', '150': '20261203_150', '146': '20261207_146'};
test('evidência por objeto: arquivo com o hash fixado; resto = postcheck histórico menos as linhas encadeadas (letra a letra); hashes tirados e blocos = CADEIA_DE_CORPO', () => {
  assert.deepEqual(Object.keys(g.EVIDENCIA_POR_OBJETO).sort(), Object.keys(HISTORICO_DE).sort());
  for (const [id, ev] of Object.entries(g.EVIDENCIA_POR_OBJETO)) {
    const sec = g.carregarEvidencia(raiz, id); // confere o sha256 LF do arquivo (lerRevisado)
    const historico = fs.readFileSync(path.join(raiz, `database/checks/${HISTORICO_DE[id]}_postcheck.sql`), 'utf8').replace(/\r\n/g, '\n');
    const {resto, tirados} = g.derivarResto(historico, ev.objetos.map(([a]) => a));
    assert.equal(sec.resto, resto, id + ' resto');
    for (const [a, origem] of ev.objetos) assert.equal(tirados[a], g.CADEIA_DE_CORPO[a].find(([m]) => m === origem)[1], `${id} ${a} origem ${origem}`);
    assert.equal(Object.keys(tirados).length, ev.objetos.length, id + ': cada função encadeada sai uma vez');
    const membros = Object.entries(g.CADEIA_DE_CORPO).filter(([, c]) => c.some(([m]) => m === id));
    assert.deepEqual(Object.keys(sec.objetos).sort(), membros.map(([a]) => a).sort(), id + ' blocos');
    for (const [a, c] of membros) assert.equal(sec.objetos[a], g.blocoObjeto(id, a, c.find(([m]) => m === id)[1]), `${id} bloco ${a}`);
    // O resto não fixa mais nenhum hash encadeado (nem o antigo nem o novo).
    for (const c of Object.values(g.CADEIA_DE_CORPO)) for (const [, h] of c) assert.ok(!sec.resto.includes(h), `${id}: resto ainda fixa ${h}`);
  }
  // A 146 fixa os corpos novos no próprio postcheck (instalação), os mesmos da cadeia e das sentinelas.
  const pc146 = fs.readFileSync(path.join(raiz, 'database/checks/20261207_146_postcheck.sql'), 'utf8');
  for (const a of ['kidmais094_ocupacoes(date,date)', 'kidmais133_ocupacoes_escopo(date,date,uuid,uuid)'])
    assert.ok(pc146.includes(`('${a}', '${g.CADEIA_DE_CORPO[a].find(([m]) => m === '146')[1]}')`), '146 fixa ' + a);
  assert.match(pc146, /SELECT 'CONTROLE_146 criacao=' \|\| CASE/);
});

/** lerLinha simulada: cada id da cadeia em 'presente', 'ausente' ou 'parcial' (só o primeiro criado). */
function lerLinhaCom(situacoes) {
  return async sql => {
    const m = sql.match(/^\/\* estado-(\d+) \*\//);
    assert.ok(m, 'só sentinelas');
    const s = situacoes[m[1]];
    assert.ok(s, 'leitura inesperada da ' + m[1]);
    const d = g.MIGRATIONS[m[1]];
    const linha = {};
    d.criados.forEach((_, i) => { linha['c' + i] = s === 'presente' || (s === 'parcial' && i === 0); });
    d.removidos.forEach((_, i) => { linha['r' + i] = s === 'ausente'; });
    d.proibidos.forEach((_, i) => { linha['p' + i] = false; });
    d.origem.forEach((_, i) => { linha['o' + i] = true; });
    return linha;
  };
}
test('resolvedor por objeto: via por cenário (146 e 150 ausentes, só a 150, as duas), parcial = SUCESSORA_PARCIAL, sem dona = SEM_DONA, sem evidência = histórico sem leitura', async () => {
  const via = async (id, sit) => { const v = await g.corposVigentes(lerLinhaCom(sit), raiz, id); return v.falha ?? v.via; };
  const P = 'presente', A = 'ausente';
  // Antes da 150 e da 146: a 133 vale pela 139 (como no U2a); as demais pelo histórico.
  const antes = {'131': P, '133': P, '139': P, '146': A, '150': A};
  assert.deepEqual([await via('131', antes), await via('133', antes), await via('139', antes)], [undefined, '139', undefined]);
  // Só a 150: a 133 continua pela 139 (a 150 não toca a função dela); a 139 vale pela 150 no predicado.
  const so150 = {...antes, '150': P};
  assert.deepEqual([await via('131', so150), await via('133', so150), await via('139', so150), await via('150', so150)], [undefined, '139', '150', undefined]);
  // Com a 146: 131, 133 e 150 → 146; 139 → 146 e 150; a 146 pelo próprio arquivo.
  const com146 = {...so150, '146': P};
  assert.deepEqual([await via('131', com146), await via('133', com146), await via('139', com146), await via('150', com146), await via('146', com146)],
    ['146', '146', '146,150', '146', undefined]);
  // Postcheck vigente da 139 com as duas: resto da 139 + bloco do predicado da 150 + os dois blocos da 146, na ordem dos objetos.
  const v139 = await g.corposVigentes(lerLinhaCom(com146), raiz, '139');
  const ev = id => g.carregarEvidencia(raiz, id);
  assert.equal(v139.corpos.postcheck, ev('139').resto + ev('150').objetos['kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)']
    + ev('146').objetos['kidmais133_ocupacoes_escopo(date,date,uuid,uuid)'] + ev('146').objetos['kidmais094_ocupacoes(date,date)']);
  assert.equal(v139.corpos.migration, g.carregar(raiz, '139').migration, 'só o postcheck muda');
  // Sem sucessora presente: o postcheck histórico, idêntico.
  assert.equal((await g.corposVigentes(lerLinhaCom(antes), raiz, '131')).corpos.postcheck, g.carregar(raiz, '131').postcheck);
  // Parcial: a 146 pela metade impede conferir 131, 133, 139 e 150; a 150 pela metade impede só a 139 (a 133 não a lê).
  for (const id of ['131', '133', '139', '150']) assert.match(await via(id, {...com146, '146': 'parcial'}), /^SUCESSORA_PARCIAL 146/, id);
  assert.match(await via('139', {...so150, '150': 'parcial'}), /^SUCESSORA_PARCIAL 150/);
  assert.equal(await via('133', {...so150, '150': 'parcial'}), '139');
  // Sem dona: a 150 com a 139 e a 146 ausentes (o corpo da 133 que ela fixa não tem dona).
  assert.match(await via('150', {...antes, '139': A, '150': P}), /^SEM_DONA kidmais133_ocupacoes_escopo/);
  // Fora da evidência por objeto: corpos próprios, nenhuma leitura.
  const v = await g.corposVigentes(async () => assert.fail('não lê'), raiz, '151');
  assert.equal(v.via, undefined); assert.equal(v.corpos.postcheck, g.carregar(raiz, '151').postcheck);
});

test('159: a troca do CHECK de contatos só parte da restrição antiga e recusa os dois estados parciais', () => {
  const id = '159';
  const plano = (antiga, nova) => g.planoEtapas(id, g.lerEstado(id, {c0: nova, r0: antiga, o0: antiga}));
  const d = g.MIGRATIONS[id];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['marketing_contatos_triagem_ck']);
  assert.deepEqual(d.removidos.map(([nome]) => nome), ['marketing_contatos_status']);
  assert.deepEqual(d.origem, d.removidos);
  assert.deepEqual(d.privilegios.funcoes, []);
  assert.match(g.sqlPrivilegios(id), /marketing_contatos/);
  assert.deepEqual(plano(true, false), ['precheck', 'migration', 'postcheck']);
  assert.deepEqual(plano(false, true), ['postcheck']);
  assert.throws(() => plano(true, true), /APLICACAO_PARCIAL_159/);
  assert.throws(() => plano(false, false), /APLICACAO_PARCIAL_159/);
  const sql = g.carregar(raiz, id);
  assert.match(sql.migration, /DROP CONSTRAINT marketing_contatos_status,\s+ADD CONSTRAINT marketing_contatos_triagem_ck/);
  assert.doesNotMatch(sql.migration, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i);
});

test('160: tabela e funções do lembrete; tudo ou nada, sem mudar linha', () => {
  const id = '160';
  const d = g.MIGRATIONS[id];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['aniversario_lembrete_autorizacoes', 'kidmais160_area_aberta(date,timestamp with time zone)',
    'kidmais160_principal_final(uuid,uuid)', 'kidmais160_crianca_exibida(uuid)', 'kidmais160_vinculo_falha(uuid,uuid,uuid,uuid,uuid,uuid)',
    'kidmais160_autorizacao_inserir()', 'kidmais160_autorizacao_encerrar()', 'kidmais160_revalidar(uuid[])', 'kidmais160_encerramento_tecnico()']);
  assert.deepEqual([d.removidos, d.proibidos, d.origem, d.privilegios.funcoes], [[], [], [], []]);
  assert.match(g.sqlPrivilegios(id), /area_familia_eventos/);
  const linha = valores => Object.fromEntries(valores.map((v, i) => ['c' + i, v]));
  const plano = valores => g.planoEtapas(id, g.lerEstado(id, linha(valores)));
  assert.deepEqual(plano(d.criados.map(() => false)), ['precheck', 'migration', 'postcheck']);
  assert.deepEqual(plano(d.criados.map(() => true)), ['postcheck']);
  assert.throws(() => plano(d.criados.map((_, i) => i === 0)), /APLICACAO_PARCIAL_160 .*falta kidmais160_area_aberta/);
  const sql = g.carregar(raiz, id);
  assert.match(sql.migration, /CREATE TABLE public\.aniversario_lembrete_autorizacoes/);
  // Fora dos corpos das funções ($f$), nenhum comando muda linha.
  assert.doesNotMatch(sql.migration.replace(/\$f\$[\s\S]*?\$f\$/g, ''), /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/im);
});

test('161: link do cliente na área da família; tudo ou nada, sem mudar linha', () => {
  const id = '161';
  const d = g.MIGRATIONS[id];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['cliente_links_area', 'area_familia_link_eventos', 'kidmais161_link_cliente_inserir()',
    'kidmais161_link_cliente_imutavel()', 'kidmais161_evento_link_coerente()', 'kidmais161_eventos_somente_acrescimo()',
    'kidmais161_revogar_link_cliente(uuid,uuid,text)', 'kidmais161_cliente_mesclado()']);
  assert.deepEqual([d.removidos, d.proibidos, d.origem, d.privilegios.funcoes], [[], [], [], []]);
  assert.match(g.sqlPrivilegios(id), /clientes/);
  const linha = valores => Object.fromEntries(valores.map((v, i) => ['c' + i, v]));
  const plano = valores => g.planoEtapas(id, g.lerEstado(id, linha(valores)));
  assert.deepEqual(plano(d.criados.map(() => false)), ['precheck', 'migration', 'postcheck']);
  assert.deepEqual(plano(d.criados.map(() => true)), ['postcheck']);
  assert.throws(() => plano(d.criados.map((_, i) => i === 0)), /APLICACAO_PARCIAL_161 .*falta area_familia_link_eventos/);
  const sql = g.carregar(raiz, id);
  assert.match(sql.migration, /CREATE TABLE public\.cliente_links_area/);
  // Fora dos corpos das funções, nenhum comando muda linha.
  assert.doesNotMatch(sql.migration.replace(/AS \$\$[\s\S]*?\$\$/g, ''), /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/im);
});
test('162: duas tabelas novas e o CHECK de atribuição; tudo ou nada, sem mudar linha', () => {
  const d = g.MIGRATIONS['162'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['marketing_whatsapp_protocolos', 'whatsapp_atendimento_origens']);
  assert.deepEqual(d.privilegios.alteradas, ['marketing_atribuicoes']);
  assert.match(d.escopo, /nenhuma linha muda/);
});

test('163: troca pura do corpo de kidmais019_ocupa; do corpo da 019 aplica, com o da 163 só o postcheck, sem mudar linha', () => {
  const id = '163', d = g.MIGRATIONS[id];
  assert.deepEqual([d.criados.map(([nome]) => nome), d.origem.map(([nome]) => nome)], [['corpo 163 de kidmais019_ocupa'], ['corpo 019 de kidmais019_ocupa']]);
  assert.deepEqual([d.proibidos.map(([nome]) => nome), d.removidos, d.privilegios.funcoes, d.privilegios.alteradas], [['sobrecarga de kidmais019_ocupa'], [], ['kidmais019_ocupa(uuid)'], []]);
  const estado = (novo, antigo, sobrecarga = false) => g.lerEstado(id, {c0: novo, o0: antigo, p0: sobrecarga}), plano = (novo, antigo) => g.planoEtapas(id, estado(novo, antigo));
  assert.deepEqual(plano(false, true), ['precheck', 'migration', 'postcheck']);
  assert.deepEqual([estado(true, false).situacao, plano(true, false)], ['presente', ['postcheck']]);
  // Nem o corpo da 019 nem o da 163 (deriva ou função ausente): parcial, nunca pronta para aplicar.
  assert.deepEqual([estado(false, false).situacao, estado(false, false).divergencias], ['parcial', ['origem fora do formato corpo 019 de kidmais019_ocupa']]);
  assert.throws(() => plano(false, false), /APLICACAO_PARCIAL_163 origem fora do formato/);
  // Outra assinatura ao lado da (uuid) correta, com o corpo da 019 ou o da 163: parcial (o postcheck recusaria).
  for (const novo of [false, true]) assert.deepEqual([estado(novo, !novo, true).situacao, estado(novo, !novo, true).divergencias], ['parcial', ['sobra sobrecarga de kidmais019_ocupa']]);
  const sql = g.carregar(raiz, id);
  assert.equal(sql.migration.match(/CREATE OR REPLACE FUNCTION/g).length, 1);
  // As DUAS comparações de contratos usam o parâmetro; f.id só aparece na linha da própria festa.
  const corpoNovo = sql.migration.slice(sql.migration.indexOf('CREATE OR REPLACE FUNCTION'));
  assert.equal(corpoNovo.match(/c\.fechamento_id=fid\b/g).length, 2); assert.equal(corpoNovo.match(/f\.id/g).length, 1);
  assert.doesNotMatch(sql.migration.replace(/AS \$\$[\s\S]*?\$\$/g, ''), /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|GRANT|REVOKE|LOCK)\b/im);
});

test('164: coluna, função e gatilho do contrato com assinaturas; tudo ou nada, sem mudar linha', () => {
  const d = g.MIGRATIONS['164'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['contrato_documentos.documento_origem_id', 'kidmais164_contrato_assinado_coerente()']);
  assert.deepEqual(d.privilegios.alteradas, ['contrato_documentos']);
  assert.match(d.escopo, /nenhuma linha muda/);
});

test('165: só a configuração das três funções da formalização; uma parte trocada, deriva ou sobrecarga = parcial, sem mudar corpo nem linha', () => {
  const id = '165', d = g.MIGRATIONS[id], F = ['kidmais019_formalizacao', 'kidmais061_conferencia_historica', 'kidmais124_papel_cliente'];
  assert.deepEqual(d.criados.map(([nome]) => nome), F.map(f => `ordem fixa (165) em ${f}`));
  assert.deepEqual(d.origem.map(([nome]) => nome), [`definição 124 de ${F[0]}`, `definição 061 de ${F[1]}`, `definição 124 de ${F[2]}`]);
  assert.deepEqual([d.proibidos.map(([nome]) => nome), d.removidos], [F.map(f => `sobrecarga de ${f}`), []]);
  assert.deepEqual([d.privilegios.funcoes, d.privilegios.alteradas, d.privilegios.criaNoSchema], [F.map(f => `${f}(uuid,uuid)`), [], false]);
  const estado = (novas, antigas, sobras = [0, 0, 0]) => g.lerEstado(id, Object.fromEntries([['c', novas], ['o', antigas], ['p', sobras]].flatMap(([k, v]) => v.map((x, i) => [k + i, Boolean(x)]))));
  assert.deepEqual(g.planoEtapas(id, estado([0, 0, 0], [1, 1, 1])), ['precheck', 'migration', 'postcheck']);
  assert.deepEqual(g.planoEtapas(id, estado([1, 1, 1], [0, 0, 0])), ['postcheck']);
  for (const i of [0, 1, 2]) {
    const uma = [0, 1, 2].map(x => x === i), outras = uma.map(x => !x);
    assert.throws(() => g.planoEtapas(id, estado(uma, outras)), /APLICACAO_PARCIAL_165 falta/, 'só uma trocada');
    assert.throws(() => g.planoEtapas(id, estado(outras, uma)), /APLICACAO_PARCIAL_165 falta/, 'só uma por trocar');
    assert.throws(() => g.planoEtapas(id, estado([0, 0, 0], outras)), /APLICACAO_PARCIAL_165 origem fora do formato/, 'deriva');
    for (const novas of [[0, 0, 0], [1, 1, 1]]) assert.deepEqual(estado(novas, novas.map(x => !x), uma).divergencias, [`sobra sobrecarga de ${F[i]}`]);
  }
  const {migration} = g.carregar(raiz, id);
  assert.deepEqual(migration.match(/^\s*ALTER\b.*$/gm).map(l => l.trim()), F.map(f => `ALTER FUNCTION public.${f}(uuid, uuid) SET join_collapse_limit = 1;`));
  assert.doesNotMatch(migration, /^\s*(?:CREATE|INSERT|UPDATE|DELETE|TRUNCATE|DROP|GRANT|REVOKE|LOCK)\b/im);
});

test('166: sete tabelas e onze funções, sem tocar em pagamento_eventos; tudo ou nada, sem mudar linha', () => {
  const d = g.MIGRATIONS['166'];
  assert.deepEqual(d.criados.slice(0, 7).map(([nome]) => nome), ['empresa_pix_provedor', 'pix_provedor_rotas', 'parcela_cobrancas_pix', 'pix_provedor_eventos', 'pix_a_conferir', 'pix_conciliacao_rodadas', 'pix_cobranca_vistos']);
  assert.equal(d.criados.length, 18);
  assert.ok(!d.privilegios.alteradas.includes('pagamento_eventos'));
  assert.match(d.escopo, /nenhuma linha muda/);
});

test('167: quatro tabelas novas da equipe da festa; tudo ou nada, sem alterar tabela existente nem linha', () => {
  const d = g.MIGRATIONS['167'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['prestadores', 'festa_vagas', 'festa_designacoes', 'festa_equipe_eventos',
    'kidmais167_vaga_conferir()', 'kidmais167_evento_conferir()']);
  assert.deepEqual([d.privilegios.alteradas, d.privilegios.funcoes, d.privilegios.criaNoSchema], [[], [], true]);
  assert.match(d.escopo, /nenhuma linha muda/);
  const {migration} = g.carregar(raiz, '167');
  // REFERENCES exigido = alvos das FKs da SQL que a própria 167 não cria (derivado da SQL, não copiado).
  const criadas = new Set([...migration.matchAll(/^CREATE TABLE public\.(\w+)/gm)].map(m => m[1]));
  const alvos = [...new Set([...migration.matchAll(/REFERENCES public\.(\w+)/g)].map(m => m[1]))].filter(x => !criadas.has(x));
  assert.deepEqual([...d.privilegios.referenciadas].sort(), alvos.sort());
  assert.deepEqual([...d.privilegios.referenciadas].sort(), ['contrato_versoes', 'empresas', 'festas', 'usuarios_administrativos']);
  assert.doesNotMatch(migration.replace(/DO \$\$[\s\S]*?\$\$;/g, ''), /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|GRANT|REVOKE|LOCK)\b/im);
  assert.equal(migration.match(/^CREATE TABLE/gm).length, 4);
  assert.equal(migration.match(/^CREATE FUNCTION public\.kidmais167_\w+\(\) RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS/gm).length, 2);
  // Gatilhos só nas tabelas novas: nenhum gatilho em tabela existente.
  assert.deepEqual(migration.match(/^CREATE TRIGGER \w+ .* ON public\.\w+$/gm).map(l => l.replace(/^.* ON public\./, '')), ['festa_vagas', 'festa_equipe_eventos']);
});

test('168: quatro tabelas novas dos convites da equipe e gatilhos da remarcação; tudo ou nada, sem alterar coluna, restrição ou linha existente', () => {
  const d = g.MIGRATIONS['168'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['festa_vaga_reservas', 'festa_vaga_ofertas', 'festa_vaga_aceites', 'festa_equipe_convite_eventos',
    'kidmais168_aceite_imutavel()', 'kidmais168_aceite_conferir()', 'kidmais168_remarcacao_encerra_ofertas()',
    'kidmais168_vaga_invalida_aprovacoes()', 'kidmais168_designacao_do_aceite()', 'kidmais168_designacoes_aceite_uk']);
  // Gatilhos em contrato_fluxos e fechamentos (r2, remarcação encerra ofertas) e em festa_vagas e festa_designacoes (r3, aprovação
  // desfeita quando os termos mudam e identidade da designação do aceite): exigem a posse dessas tabelas.
  assert.deepEqual([[...d.privilegios.alteradas], d.privilegios.funcoes, d.privilegios.criaNoSchema], [['contrato_fluxos', 'fechamentos', 'festa_vagas', 'festa_designacoes'], [], true]);
  assert.match(d.escopo, /nenhuma linha muda/); assert.match(d.escopo, /EQUIPE_ENABLED/);
  const {migration} = g.carregar(raiz, '168');
  // REFERENCES exigido = alvos das FKs da SQL que a própria 168 não cria (derivado da SQL, não copiado).
  const criadas = new Set([...migration.matchAll(/^CREATE TABLE public\.(\w+)/gm)].map(m => m[1]));
  const alvos = [...new Set([...migration.matchAll(/REFERENCES public\.(\w+)/g)].map(m => m[1]))].filter(x => !criadas.has(x));
  assert.deepEqual([...d.privilegios.referenciadas].sort(), alvos.sort());
  assert.deepEqual([...d.privilegios.referenciadas].sort(), ['festa_designacoes', 'festa_vagas', 'prestadores', 'usuarios_administrativos']);
  // Fora dos blocos DO e dos corpos das funções de gatilho (que só rodam depois, na remarcação), nenhuma escrita.
  // r4: a única ALTER TABLE é a chave única em festa_designacoes (alvo da FK composta do aceite), conferida abaixo.
  const UNICA = 'ALTER TABLE public.festa_designacoes ADD CONSTRAINT kidmais168_designacoes_aceite_uk UNIQUE (empresa_id, vaga_id, prestador_id, id);';
  assert.doesNotMatch(migration.replace(UNICA, '').replace(/DO \$\$[\s\S]*?\$\$;/g, '').replace(/AS \$f\$[\s\S]*?END \$f\$;/g, ''), /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|GRANT|REVOKE|LOCK)\b/im);
  assert.equal(migration.match(/^CREATE TABLE/gm).length, 4);
  // Gatilhos: dois no aceite (tabela nova) e os dois da remarcação, AFTER UPDATE de colunas específicas, em tabela existente.
  assert.deepEqual(migration.match(/^CREATE TRIGGER \w+ .* ON public\.\w+$/gm).map(l => l.replace(/^.* ON public\./, '')),
    ['festa_vaga_aceites', 'festa_vaga_aceites', 'contrato_fluxos', 'fechamentos', 'festa_vagas', 'festa_designacoes']);
  assert.match(migration, /^CREATE TRIGGER kidmais168_vagas_invalida_aprovacoes AFTER UPDATE OF funcao, tarefas, inicio, fim, ref_estabelecimento_id, ref_salao_id ON public\.festa_vagas$/m);
  assert.match(migration, /^CREATE TRIGGER kidmais168_designacoes_do_aceite BEFORE UPDATE OF empresa_id, vaga_id, prestador_id ON public\.festa_designacoes$/m);
  assert.match(migration, /^CREATE TRIGGER kidmais168_fluxos_remarcacao AFTER UPDATE OF versao_vigente_id ON public\.contrato_fluxos$/m);
  assert.match(migration, /^CREATE TRIGGER kidmais168_fechamentos_remarcacao AFTER UPDATE OF estabelecimento_id, salao_id ON public\.fechamentos$/m);
  assert.deepEqual(migration.match(/^ALTER TABLE.*$/gm), [UNICA]);
  assert.match(migration, /CONSTRAINT kidmais168_aceites_designacao_fk FOREIGN KEY \(empresa_id, vaga_id, prestador_id, designacao_id\)\s+REFERENCES public\.festa_designacoes\(empresa_id, vaga_id, prestador_id, id\)/);
});

test('172: três tabelas novas dos fornecedores da festa; tudo ou nada, sem alterar tabela existente nem linha', () => {
  const d = g.MIGRATIONS['172'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['fornecedores', 'festa_fornecimentos', 'fornecedor_eventos',
    'kidmais172_fornecimento_conferir()', 'kidmais172_evento_conferir()']);
  assert.deepEqual([d.privilegios.alteradas, d.privilegios.funcoes, d.privilegios.criaNoSchema], [[], [], true]);
  assert.match(d.escopo, /nenhuma linha muda/); assert.match(d.escopo, /EQUIPE_ENABLED/); assert.match(d.escopo, /sem conta a pagar/);
  const {migration} = g.carregar(raiz, '172');
  // REFERENCES exigido = alvos das FKs da SQL que a própria 172 não cria (derivado da SQL, não copiado).
  const criadas = new Set([...migration.matchAll(/^CREATE TABLE public\.(\w+)/gm)].map(m => m[1]));
  const alvos = [...new Set([...migration.matchAll(/REFERENCES public\.(\w+)/g)].map(m => m[1]))].filter(x => !criadas.has(x));
  assert.deepEqual([...d.privilegios.referenciadas].sort(), alvos.sort());
  assert.deepEqual([...d.privilegios.referenciadas].sort(), ['empresas', 'festas', 'usuarios_administrativos']);
  assert.doesNotMatch(migration.replace(/DO \$\$[\s\S]*?\$\$;/g, ''), /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|GRANT|REVOKE|LOCK)\b/im);
  assert.equal(migration.match(/^CREATE TABLE/gm).length, 3);
  assert.equal(migration.match(/^CREATE FUNCTION public\.kidmais172_\w+\(\) RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS/gm).length, 2);
  // Gatilhos só nas tabelas novas: nenhum gatilho em tabela existente.
  assert.deepEqual(migration.match(/^CREATE TRIGGER \w+ .* ON public\.\w+$/gm).map(l => l.replace(/^.* ON public\./, '')), ['festa_fornecimentos', 'fornecedor_eventos']);
});

test('176: prazo de quitação do Pix: tabela nova e coluna anulável em contrato_versoes, sem mudar linha', () => {
  const d = g.MIGRATIONS['176'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['empresa_pix_prazo_quitacao', 'contrato_versoes.prazo_quitacao_pix_dias']);
  assert.deepEqual([d.privilegios.alteradas, d.privilegios.funcoes, d.privilegios.criaNoSchema], [['contrato_versoes'], [], true]);
  assert.match(d.escopo, /nenhuma linha muda/); assert.match(d.escopo, /ACCESS EXCLUSIVE em contrato_versoes/);
  const {migration} = g.carregar(raiz, '176');
  assert.deepEqual([...d.privilegios.referenciadas].sort(), [...new Set([...migration.matchAll(/REFERENCES public\.(\w+)/g)].map(m => m[1]))].sort());
  const semBlocos = migration.replace(/DO \$\$[\s\S]*?\$\$;/g, '');
  assert.doesNotMatch(semBlocos, /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|GRANT|REVOKE|LOCK)\b/im);
  // A coluna nasce sem NOT NULL e sem DEFAULT: contrato existente continua nulo.
  assert.deepEqual(semBlocos.match(/^ALTER TABLE.*$/gm), ['ALTER TABLE public.contrato_versoes ADD COLUMN prazo_quitacao_pix_dias integer;',
    'ALTER TABLE public.contrato_versoes ADD CONSTRAINT kidmais176_versoes_prazo_check CHECK (prazo_quitacao_pix_dias BETWEEN 0 AND 30);']);
});

test('181: só os dois CHECKs de origem da 168 trocados por versões kidmais181_* com SESSAO_APP; a origem é a da 168; nenhuma linha muda', () => {
  const d = g.MIGRATIONS['181'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['kidmais181_aceites_origem_check', 'kidmais181_eventos_origem_check']);
  const da168 = ['kidmais168_aceites_origem_check', 'kidmais168_eventos_origem_check'];
  assert.deepEqual(d.removidos.map(([nome]) => nome), da168); assert.deepEqual(d.origem.map(([nome]) => nome), da168);
  assert.deepEqual([[...d.privilegios.alteradas], d.privilegios.funcoes, d.privilegios.referenciadas, d.privilegios.criaNoSchema],
    [['festa_vaga_aceites', 'festa_equipe_convite_eventos'], [], [], false]);
  assert.match(d.escopo, /nenhuma coluna, índice, função, gatilho ou linha muda/); assert.match(d.escopo, /503/); assert.match(d.escopo, /SESSAO_APP/);
  const n = d.criados.length, r = d.removidos.length;
  const linha = (c, rr, o) => Object.fromEntries([...Array.from({length: n}, (_, i) => ['c' + i, c]), ...Array.from({length: r}, (_, i) => ['r' + i, rr]), ...Array.from({length: r}, (_, i) => ['o' + i, o])]);
  assert.equal(g.lerEstado('181', linha(false, true, true)).situacao, 'ausente');
  assert.equal(g.lerEstado('181', linha(true, false, false)).situacao, 'presente');
  assert.equal(g.lerEstado('181', linha(false, false, false)).situacao, 'parcial');
  assert.equal(g.lerEstado('181', {...linha(true, false, false), r0: true}).situacao, 'parcial');
  const {migration} = g.carregar(raiz, '181');
  assert.doesNotMatch(migration, /REFERENCES|CREATE (?:TABLE|INDEX|UNIQUE|FUNCTION|OR REPLACE|TRIGGER)/);
  assert.doesNotMatch(migration.replace(/DO \$\$[\s\S]*?\$\$;/g, ''), /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE)\b/im);
});

test('182: só o CHECK de minuto cheio em festa_vagas (nome e definição exata validada); nada removido; nenhuma linha muda', () => {
  const d = g.MIGRATIONS['182'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['kidmais182_vagas_minuto_check', 'kidmais182_vagas_minuto_check (definição exata, validada)']);
  assert.deepEqual([d.removidos.length, d.origem.length, d.proibidos.length], [0, 0, 0]);
  assert.deepEqual([[...d.privilegios.alteradas], d.privilegios.funcoes, d.privilegios.referenciadas, d.privilegios.criaNoSchema], [['festa_vagas'], [], [], false]);
  assert.match(d.escopo, /nenhuma coluna, índice, função, gatilho ou linha muda/); assert.match(d.escopo, /exige a 167/); assert.match(d.escopo, /segue a 181/);
  // A definição exata do sentinela é a mesma do postcheck da 182 (o banco devolve essa forma).
  const def = d.criados[1][1].match(/pg_get_constraintdef\(oid\) = '([^']+)'/)[1];
  const {postcheck, precheck, migration} = g.carregar(raiz, '182');
  assert.ok(postcheck.includes(`pg_get_constraintdef(oid) = '${def}'`));
  assert.match(precheck, /LIKE 'kidmais182\\_%'/); assert.match(migration, /ADD CONSTRAINT kidmais182_vagas_minuto_check CHECK/);
  assert.equal(g.lerEstado('182', {c0: false, c1: false}).situacao, 'ausente');
  assert.equal(g.lerEstado('182', {c0: true, c1: true}).situacao, 'presente');
  // Nome certo com outra definição ou NOT VALID = parcial (é o que faz a sucessora de trecho da 167 recusar).
  const parcial = g.lerEstado('182', {c0: true, c1: false});
  assert.equal(parcial.situacao, 'parcial'); assert.deepEqual(parcial.divergencias, ['falta kidmais182_vagas_minuto_check (definição exata, validada)']);
  assert.doesNotMatch(migration, /REFERENCES|CREATE (?:TABLE|INDEX|UNIQUE|FUNCTION|OR REPLACE|TRIGGER)|DROP /);
  assert.doesNotMatch(migration.replace(/DO \$\$[\s\S]*?\$\$;/g, ''), /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE)\b/im);
});

test('183: colunas e CHECKs do aplicativo do freelancer; nome certo com outra definição é parcial; nenhuma linha muda', () => {
  const d = g.MIGRATIONS['183'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['equipe_pessoas.excluida_em', 'equipe_pessoas.menor_na_exclusao', ...['kidmais183_pessoas_exclusao_check',
    'kidmais183_links_motivo_check', 'kidmais183_eventos_tipo_check'].map(c => c + ' (definição exata, validada)')]);
  assert.deepEqual([d.removidos.length, d.origem.length, d.proibidos.length], [2, 2, 0]);
  assert.deepEqual([[...d.privilegios.alteradas], d.privilegios.funcoes, d.privilegios.referenciadas, d.privilegios.criaNoSchema], [['equipe_app_links', 'equipe_pessoas', 'equipe_app_eventos'], [], [], false]);
  const {migration} = g.carregar(path.resolve(__dirname, '..'), '183');
  assert.equal(g.lerEstado('183', linhaEstado('183', false)).situacao, 'ausente'); assert.equal(g.lerEstado('183', linhaEstado('183', true)).situacao, 'presente');
  const parcial = g.lerEstado('183', linhaEstado('183', i => i !== 4));
  assert.equal(parcial.situacao, 'parcial'); assert.deepEqual(parcial.divergencias, ['falta kidmais183_eventos_tipo_check (definição exata, validada)']);
  assert.doesNotMatch(migration.replace(/DO \$\$[\s\S]*?\$\$;/g, ''), /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE|CREATE)\b/im);
});

test('185: só o CHECK de autor em festa_equipe_eventos (nome e definição exata validada) e o NOT NULL solto; nenhuma linha muda', () => {
  const d = g.MIGRATIONS['185'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['kidmais185_eventos_autor_check', 'kidmais185_eventos_autor_check (definição exata, validada)']);
  assert.deepEqual([d.removidos.length, d.origem.length, d.proibidos.length], [0, 0, 0]);
  assert.deepEqual([[...d.privilegios.alteradas], d.privilegios.funcoes, d.privilegios.referenciadas, d.privilegios.criaNoSchema], [['festa_equipe_eventos'], [], [], false]);
  assert.match(d.escopo, /exige a 167 e a 170/); assert.match(d.escopo, /desligada por padrão/);
  const {migration} = g.carregar(path.resolve(__dirname, '..'), '185');
  assert.equal(g.lerEstado('185', linhaEstado('185', false)).situacao, 'ausente'); assert.equal(g.lerEstado('185', linhaEstado('185', true)).situacao, 'presente');
  assert.equal(g.lerEstado('185', linhaEstado('185', i => i === 0)).situacao, 'parcial');
  assert.equal(migration.match(/ALTER COLUMN/g).length, 1); assert.match(migration, /ALTER COLUMN usuario_id DROP NOT NULL/);
  assert.doesNotMatch(migration.replace(/DO \$\$[\s\S]*?\$\$;/g, ''), /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE|CREATE)\b/im);
});
test('171 com a sucessora de trecho 183: presente = os quatro hashes da 183, cada um na prova certa; ausente = histórico; parcial = recusa', async () => {
  const t = g.SUCESSORA_DE_TRECHO['171'];
  assert.equal(t.via, '183'); assert.equal(g.trechosDe(t).length, 4);
  const pos171 = g.carregar(path.resolve(__dirname, '..'), '171').postcheck, pos183 = g.carregar(path.resolve(__dirname, '..'), '183').postcheck;
  const provas = ['colunas de equipe_pessoas', 'restrições de equipe_pessoas', 'restrições de equipe_app_links', 'restrições de equipe_app_eventos'];
  g.trechosDe(t).forEach(({de, para}, k) => {
    for (const [pos, hash, id] of [[pos171, de, '171'], [pos183, para, '183']]) {
      assert.equal(pos.split(hash).length, 2); assert.match(pos.slice(pos.indexOf(hash)), new RegExp('^[^\\n]*\\n\\s*RAISE EXCEPTION .' + id + ': ' + provas[k] + ' divergentes'));
    }
  });
  const linhaDe = sit => async sql => { assert.match(sql, /^\/\* estado-183 \*\//); return linhaEstado('183', sit); };
  const com = await g.corposVigentes(linhaDe(true), path.resolve(__dirname, '..'), '171');
  assert.equal(com.via, '183');
  assert.equal(g.trechosDe(t).reduce((acc, {de, para}) => acc.replace(para, de), com.corpos.postcheck), pos171, 'o resto das provas da 171 continua igual');
  const sem = await g.corposVigentes(linhaDe(false), path.resolve(__dirname, '..'), '171');
  assert.equal(sem.via, undefined); assert.equal(sem.corpos.postcheck, pos171);
  assert.match((await g.corposVigentes(linhaDe(i => i !== 2), path.resolve(__dirname, '..'), '171')).falha, /^SUCESSORA_PARCIAL 183 /);
});

test('175: chamada em lote nas três tabelas da 168 (coluna, restrições, índices, uma função e um gatilho); a origem é a da 168; nenhuma linha muda', () => {
  const d = g.MIGRATIONS['175'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['festa_vaga_ofertas.chamada_id', 'kidmais175_ofertas_estado_check', 'kidmais175_ofertas_fim_check',
    'kidmais175_ofertas_espera_check', 'kidmais175_ofertas_festa_uk', 'kidmais175_aceites_oferta_fk', 'kidmais175_eventos_tipo_check',
    'kidmais175_ofertas_aberta_uk', 'kidmais175_ofertas_chamada_idx', 'kidmais175_ofertas_espera_idx', 'kidmais175_aceite_da_chamada()']);
  const da168 = ['kidmais168_ofertas_estado_check', 'kidmais168_ofertas_fim_check', 'kidmais168_aceites_oferta_fk', 'kidmais168_eventos_tipo_check', 'kidmais168_ofertas_aberta_uk'];
  assert.deepEqual(d.removidos.map(([nome]) => nome), da168); assert.deepEqual(d.origem.map(([nome]) => nome), da168);
  assert.deepEqual([[...d.privilegios.alteradas], d.privilegios.funcoes, d.privilegios.referenciadas, d.privilegios.criaNoSchema],
    [['festa_vaga_ofertas', 'festa_vaga_aceites', 'festa_equipe_convite_eventos'], ['kidmais168_remarcacao_encerra_ofertas()'], [], true]);
  assert.match(d.escopo, /nenhuma linha muda/); assert.match(d.escopo, /EQUIPE_ENABLED/); assert.match(d.escopo, /503/);
  // Estado: nada da 175 com a origem da 168 = ausente; tudo da 175 sem sobra da 168 = presente; metade = parcial.
  const n = d.criados.length, r = d.removidos.length;
  const linha = (c, rr, o) => Object.fromEntries([...Array.from({length: n}, (_, i) => ['c' + i, c]), ...Array.from({length: r}, (_, i) => ['r' + i, rr]), ...Array.from({length: r}, (_, i) => ['o' + i, o])]);
  assert.equal(g.lerEstado('175', linha(false, true, true)).situacao, 'ausente');
  assert.equal(g.lerEstado('175', linha(true, false, false)).situacao, 'presente');
  assert.equal(g.lerEstado('175', linha(false, false, false)).situacao, 'parcial');
  assert.equal(g.lerEstado('175', {...linha(true, false, false), r0: true}).situacao, 'parcial');
  const {migration} = g.carregar(raiz, '175');
  // REFERENCES só para festa_vaga_ofertas (a FK nova do aceite), que já está entre as alteradas.
  assert.deepEqual([...new Set([...migration.matchAll(/REFERENCES public\.(\w+)/g)].map(m => m[1]))], ['festa_vaga_ofertas']);
  // Fora dos blocos DO e dos corpos de função ($f$), nenhuma escrita de linha.
  assert.doesNotMatch(migration.replace(/DO \$\$[\s\S]*?\$\$;/g, '').replace(/AS \$f\$[\s\S]*?\$f\$;/g, ''), /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE|CREATE TABLE)\b/im);
  assert.deepEqual([...new Set([...migration.matchAll(/^ALTER TABLE public\.(\w+)/gm)].map(m => m[1]))].sort(), ['festa_equipe_convite_eventos', 'festa_vaga_aceites', 'festa_vaga_ofertas']);
  // Única função substituída: a de remarcação da 168 (mesma assinatura), para encerrar também a ESPERA.
  assert.deepEqual(migration.match(/^CREATE OR REPLACE FUNCTION public\.\w+\(\)/gm), ['CREATE OR REPLACE FUNCTION public.kidmais168_remarcacao_encerra_ofertas()']);
  assert.equal(migration.match(/^CREATE FUNCTION public\.kidmais175_\w+\(\) RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS/gm).length, 1);
  assert.deepEqual(migration.match(/^CREATE TRIGGER \w+ .* ON public\.\w+$/gm).map(l => l.replace(/^.* ON public\./, '')), ['festa_vaga_aceites']);
});

test('169: quatro tabelas novas da regra de equipe, btree_gist e a chave única de apoio em pacotes; sem gatilho, função ou linha mudada', () => {
  const d = g.MIGRATIONS['169'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['equipe_regras', 'equipe_regra_faixas', 'equipe_regra_funcoes', 'equipe_regra_faixa_funcoes',
    'kidmais169_pacotes_empresa_id_uk']);
  // O ADD CONSTRAINT UNIQUE em pacotes exige a posse dela; nada substituído; CREATE TABLE no schema.
  assert.deepEqual([[...d.privilegios.alteradas], d.privilegios.funcoes, d.privilegios.criaNoSchema], [['pacotes'], [], true]);
  assert.match(d.escopo, /nenhuma linha muda/); assert.match(d.escopo, /EQUIPE_ENABLED/); assert.match(d.escopo, /btree_gist/);
  const {migration, precheck} = g.carregar(raiz, '169');
  const criadas = new Set([...migration.matchAll(/^CREATE TABLE public\.(\w+)/gm)].map(m => m[1]));
  const alvos = [...new Set([...migration.matchAll(/REFERENCES public\.(\w+)/g)].map(m => m[1]))].filter(x => !criadas.has(x));
  assert.deepEqual([...d.privilegios.referenciadas].sort(), alvos.sort());
  assert.deepEqual([...d.privilegios.referenciadas].sort(), ['empresas', 'pacotes', 'usuarios_administrativos']);
  // Fora dos blocos DO, só a ALTER única de pacotes e a extensão; nenhuma escrita, nenhum DROP, nenhum gatilho ou função.
  const UNICA = 'ALTER TABLE public.pacotes ADD CONSTRAINT kidmais169_pacotes_empresa_id_uk UNIQUE (empresa_id, id);';
  assert.deepEqual(migration.match(/^ALTER TABLE.*$/gm), [UNICA]);
  assert.deepEqual(migration.match(/^CREATE EXTENSION.*$/gm), ['CREATE EXTENSION IF NOT EXISTS btree_gist;']);
  assert.doesNotMatch(migration.replace(UNICA, '').replace(/DO \$\$[\s\S]*?\$\$;/g, ''), /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|GRANT|REVOKE|LOCK)\b/im);
  assert.equal(migration.match(/^CREATE TABLE/gm).length, 4);
  assert.doesNotMatch(migration, /^\s*CREATE (?:OR REPLACE )?(?:FUNCTION|TRIGGER|CONSTRAINT TRIGGER)\b/im);
  // Faixas sem sobreposição pelo banco (inclusivas) e FK composta da regra para a revisão concreta do pacote.
  assert.match(migration, /CONSTRAINT kidmais169_faixas_sem_sobreposicao EXCLUDE USING gist \(regra_id WITH =, int4range\(de, ate, '\[\]'\) WITH &&\)/);
  assert.match(migration, /CONSTRAINT kidmais169_regras_pacote_fk FOREIGN KEY \(empresa_id, pacote_id\) REFERENCES public\.pacotes\(empresa_id, id\)/);
  // O precheck confere a extensão antes (disponível e, se não instalada, criável por quem aplica).
  assert.match(precheck, /pg_available_extensions WHERE name = 'btree_gist'/);
  assert.match(precheck, /has_database_privilege\(current_user, current_database\(\), 'CREATE'\)/);
});

test('177: só a coluna da opção de somar o Pix ao desconto do dia, desligada para todos', () => {
  const d = g.MIGRATIONS['177'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['empresa_regras_pagamento.pix_avista_soma_dia']);
  assert.deepEqual([d.privilegios.alteradas, d.privilegios.funcoes, d.privilegios.criaNoSchema, d.privilegios.referenciadas], [['empresa_regras_pagamento'], [], false, []]);
  assert.match(d.escopo, /nenhuma linha muda/); assert.match(d.escopo, /nenhum buffet é ligado/); assert.match(d.escopo, /exige a 077/);
  const {migration} = g.carregar(raiz, '177');
  const comandos = migration.replace(/DO \$\$[\s\S]*?\$\$;/g, '').replace(/^--.*$/gm, '');
  assert.deepEqual(comandos.match(/^ALTER TABLE .*$/gm), ['ALTER TABLE public.empresa_regras_pagamento ADD COLUMN pix_avista_soma_dia boolean NOT NULL DEFAULT false;']);
  assert.doesNotMatch(comandos, /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|CREATE|DROP|GRANT|REVOKE|LOCK)\b/im);
});

test('186: só a tabela nova das opções da proposta, com três funções e gatilhos nela; tudo ou nada, sem mudar o que existe', () => {
  const d = g.MIGRATIONS['186'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['proposta_fechamento_opcoes', 'kidmais186_versao_publicada_uk', 'kidmais186_opcao_guardar()', 'kidmais186_conjunto_conferir()', 'kidmais186_recusar_truncate()']);
  assert.deepEqual([d.privilegios.alteradas, d.privilegios.funcoes, [...d.privilegios.referenciadas], d.privilegios.criaNoSchema], [['proposta_fechamento_versoes'], [], ['proposta_fechamento_versoes'], true]);
  assert.match(d.escopo, /exige a 151/); assert.match(d.escopo, /desligada por padrão/); assert.match(d.escopo, /ganha só um índice único/);
  assert.equal(g.lerEstado('186', linhaEstado('186', false)).situacao, 'ausente'); assert.equal(g.lerEstado('186', linhaEstado('186', true)).situacao, 'presente');
  assert.equal(g.lerEstado('186', linhaEstado('186', i => i === 0)).situacao, 'parcial');
  const {migration} = g.carregar(path.resolve(__dirname, '..'), '186');
  const fora = migration.replace(/AS \$\$[\s\S]*?\$\$;/g, '').replace(/DO \$\$[\s\S]*?\$\$;/g, '');
  assert.doesNotMatch(fora, /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|GRANT|REVOKE|LOCK)\b/im);
  assert.deepEqual([...migration.matchAll(/^CREATE (?:CONSTRAINT )?TRIGGER \w+ .* ON public\.(\w+)$/gm)].map(m => m[1]), ['proposta_fechamento_opcoes', 'proposta_fechamento_opcoes', 'proposta_fechamento_opcoes']);
});

test('187: só as três tabelas novas da porta da festa, com funções e gatilhos nelas; nada existente muda', () => {
  const d = g.MIGRATIONS['187'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['porta_regras_empresa', 'festa_porta_regras', 'festa_chegadas', 'kidmais187_festa_da_empresa()', 'kidmais187_chegada_guardar()', 'kidmais187_so_acrescimo()']);
  assert.deepEqual([d.privilegios.alteradas, d.privilegios.funcoes, [...d.privilegios.referenciadas], d.privilegios.criaNoSchema], [[], [], ['empresas', 'usuarios_administrativos', 'festas', 'convites', 'convite_familias'], true]);
  assert.match(d.escopo, /exige a 016, a 056, a 073 e a 074/); assert.match(d.escopo, /desligada por padrão/);
  assert.equal(g.lerEstado('187', linhaEstado('187', false)).situacao, 'ausente'); assert.equal(g.lerEstado('187', linhaEstado('187', true)).situacao, 'presente');
  assert.equal(g.lerEstado('187', linhaEstado('187', i => i === 0)).situacao, 'parcial');
  const {migration} = g.carregar(path.resolve(__dirname, '..'), '187');
  const fora = migration.replace(/AS \$\$[\s\S]*?\$\$;/g, '').replace(/DO \$\$[\s\S]*?\$\$;/g, '');
  assert.doesNotMatch(fora, /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|GRANT|REVOKE|LOCK)\b/im);
  assert.deepEqual([...new Set([...migration.matchAll(/^CREATE TRIGGER \w+ .* ON public\.(\w+)$/gm)].map(m => m[1]))].sort(), ['festa_chegadas', 'festa_porta_regras', 'porta_regras_empresa']);
});

test('188: só as duas tabelas novas dos lembretes, com funções e gatilhos nelas; nada existente muda', () => {
  const d = g.MIGRATIONS['188'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['lembrete_pausas', 'lembrete_liberacoes', 'kidmais188_pausa_guardar()', 'kidmais188_liberacao_guardar()', 'kidmais188_sem_truncate()']);
  assert.deepEqual([d.privilegios.alteradas, d.privilegios.funcoes, [...d.privilegios.referenciadas], d.privilegios.criaNoSchema], [[], [], ['empresas', 'usuarios_administrativos', 'clientes', 'pagamento_parcelas', 'festas', 'pix_a_conferir', 'parcela_cobrancas_pix'], true]);
  assert.match(d.escopo, /exige a 016, as parcelas e a 166/); assert.match(d.escopo, /desligada por padrão/);
  assert.equal(g.lerEstado('188', linhaEstado('188', false)).situacao, 'ausente'); assert.equal(g.lerEstado('188', linhaEstado('188', true)).situacao, 'presente');
  assert.equal(g.lerEstado('188', linhaEstado('188', i => i === 0)).situacao, 'parcial');
  const {migration} = g.carregar(path.resolve(__dirname, '..'), '188');
  const fora = migration.replace(/AS \$\$[\s\S]*?\$\$;/g, '').replace(/DO \$\$[\s\S]*?\$\$;/g, '');
  assert.doesNotMatch(fora, /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|GRANT|REVOKE|LOCK)\b/im);
  assert.deepEqual([...new Set([...migration.matchAll(/^CREATE TRIGGER \w+ .* ON public\.(\w+)$/gm)].map(m => m[1]))].sort(), ['lembrete_liberacoes', 'lembrete_pausas']);
});

test('189: cinco tabelas novas da visita e a chave por empresa em oportunidades_acoes, sem função nem gatilho', () => {
  const d = g.MIGRATIONS['189'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['visita_configuracoes', 'visita_periodos', 'visita_dias_fechados', 'visitas', 'visita_links', 'kidmais189_acoes_empresa_id_uk']);
  assert.deepEqual([d.privilegios.alteradas, d.privilegios.funcoes, [...d.privilegios.referenciadas], d.privilegios.criaNoSchema], [['oportunidades_acoes'], [], ['empresas', 'estabelecimentos', 'usuarios_administrativos', 'marketing_contatos', 'fechamentos', 'oportunidades_acoes'], true]);
  assert.match(d.escopo, /exige a 043, a 085, a 122 e a 147/); assert.match(d.escopo, /desligada por padrão/);
  assert.equal(g.lerEstado('189', linhaEstado('189', false)).situacao, 'ausente'); assert.equal(g.lerEstado('189', linhaEstado('189', true)).situacao, 'presente');
  assert.equal(g.lerEstado('189', linhaEstado('189', i => i === 0)).situacao, 'parcial');
  const {migration} = g.carregar(path.resolve(__dirname, '..'), '189');
  const alter = 'ALTER TABLE public.oportunidades_acoes ADD CONSTRAINT kidmais189_acoes_empresa_id_uk UNIQUE (empresa_id, id);';
  assert.equal(migration.split(alter).length, 2);
  const fora = migration.replace(/DO \$\$[\s\S]*?\$\$;/g, '').split(alter).join('');
  assert.doesNotMatch(fora, /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|GRANT|REVOKE|LOCK|CREATE (?:OR REPLACE )?(?:FUNCTION|TRIGGER))\b/im);
});

test('190: só a tabela nova da conferência da festa, com funções e gatilhos nela; nada existente muda', () => {
  const d = g.MIGRATIONS['190'];
  assert.deepEqual(d.criados.map(([nome]) => nome), ['festa_conferencias', 'kidmais190_conferencia_guardar()', 'kidmais190_sem_truncate()']);
  assert.deepEqual([d.privilegios.alteradas, d.privilegios.funcoes, [...d.privilegios.referenciadas], d.privilegios.criaNoSchema], [[], [], ['empresas', 'usuarios_administrativos', 'festas', 'financeiro_entradas_manuais'], true]);
  assert.match(d.escopo, /exige a 120 e a 187/); assert.match(d.escopo, /desligada por padrão/);
  assert.equal(g.lerEstado('190', linhaEstado('190', false)).situacao, 'ausente'); assert.equal(g.lerEstado('190', linhaEstado('190', true)).situacao, 'presente');
  assert.equal(g.lerEstado('190', linhaEstado('190', i => i === 0)).situacao, 'parcial');
  const {migration} = g.carregar(path.resolve(__dirname, '..'), '190');
  const fora = migration.replace(/AS \$\$[\s\S]*?\$\$;/g, '').replace(/DO \$\$[\s\S]*?\$\$;/g, '');
  assert.doesNotMatch(fora, /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|GRANT|REVOKE|LOCK)\b/im);
  assert.deepEqual([...new Set([...migration.matchAll(/^CREATE TRIGGER \w+ .* ON public\.(\w+)$/gm)].map(m => m[1]))], ['festa_conferencias']);
});
