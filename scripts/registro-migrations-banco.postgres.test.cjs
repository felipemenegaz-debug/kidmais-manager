/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';
// Testes do registro de migrations em PostgreSQL descartável (vault "Registro de migrations no banco 20261120", §4).
// Só rodam com KIDMAIS_REGISTRO_PG_PORTA (cluster kidmais_descartavel em 127.0.0.1; 5432/5433 recusadas) e sem
// DATABASE_URL/KIDMAIS_HOMOLOGACAO_DATABASE_URL/PG* no ambiente. Cada caso usa um banco registro_t_* copiado do modelo até a 128.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const apoio = require('./registro-migrations-banco.pg-apoio.cjs');
const reg = require('./registro-migrations-banco.cjs');
const gen = require('./migration-generico-production.cjs');
const {Client: PgClient} = require('pg');

const P = apoio.porta();
const pular = P ? false : 'KIDMAIS_REGISTRO_PG_PORTA ausente: testes de PG não rodaram';
const raiz = path.resolve(__dirname, '..');
const BACKUP = 'backup-teste-local:2026-11-21';
const ANT_OK = async () => ({codigo: 0, linhas: ['117 PASS (injetada no teste)'], pendentes: []});
let admin, seq = 0;
const bancos = [];

test.before(async () => {
  if (pular) return;
  admin = await apoio.conectar(P, 'postgres');
  await apoio.garantirBase(admin, P);
});
test.after(async () => {
  if (!admin) return;
  for (const b of bancos) await apoio.removerBanco(admin, b).catch(() => {});
  await admin.end();
});

async function banco() {
  const nome = `registro_t_${process.pid}_${++seq}`;
  bancos.push(nome);
  return apoio.novoBanco(admin, nome);
}
async function rodar(nome, args, deps = {}) {
  const linhas = [];
  const r = await reg.principal(['--ambiente', 'staging', ...args], {}, {
    ...apoio.ambienteLocal(P, nome, deps.portaAlvo), antecessoras: ANT_OK, prazoLiquidacao: 5000, ...deps, out: t => linhas.push(t),
  });
  return {...r, texto: r.linhas.join('\n')};
}
async function sql(nome, texto, params) {
  const c = await apoio.conectar(P, nome);
  try { return await c.query(texto, params); } finally { await c.end(); }
}
const uuidDe = (r, situacao) => (new RegExp(`tentativa=([0-9a-f-]{36}) situacao=${situacao}`).exec(r.texto) ?? [])[1];
const ok = (r, re, codigo = 0) => { assert.match(r.texto, re); assert.equal(r.codigo, codigo, r.texto); };
async function comRegistro() { const b = await banco(); ok(await rodar(b, ['--aplicar-129-bootstrap-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 129/); return b; }
const lerMig = id => fs.readFileSync(path.join(raiz, 'database/migrations', fs.readdirSync(path.join(raiz, 'database/migrations')).find(a => a.split('_')[1] === id)), 'utf8');

test('upgrade completo: bootstrap 129, aplicar 130 e 131, diagnóstico 0', {skip: pular}, async () => {
  const b = await comRegistro();
  ok(await rodar(b, ['--conferir-tentativa', '129', '--tentativa', (await sql(b, "SELECT tentativa::text t FROM operacao_migration_tentativas WHERE migration='129'")).rows[0].t]), /CONCLUIDA/);
  const r130 = await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP]);
  ok(r130, /APLICADA_POSTCHECK_PASS 130/);
  ok(await rodar(b, ['--aplicar-131-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 131/);
  ok(await rodar(b, ['--conferir-registro', '--tentativa', uuidDe(r130, 'CONCLUIDA')]), /TENTATIVA .* migration=130/);
  ok(await rodar(b, ['--conferir-130']), /JA_APLICADA_POSTCHECK_PASS 130/);
  ok(await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP]), /JA_APLICADA_POSTCHECK_PASS 130/);
  const linhas = (await sql(b, 'SELECT migration, situacao, versao FROM operacao_migration_tentativas ORDER BY id')).rows;
  assert.deepEqual(linhas.map(l => `${l.migration}:${l.situacao}:${l.versao}`), ['129:CONCLUIDA:2', '130:CONCLUIDA:3', '131:CONCLUIDA:3']);
});

test('132 (Wall-e 1a): sem a 131 = antecessora pendente (3); depois da 131 aplica com postcheck; repetida e conferida = já aplicada; diagnóstico 0', {skip: pular}, async () => {
  const b = await comRegistro();
  ok(await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 130/);
  ok(await rodar(b, ['--aplicar-132-autorizado', '--backup', BACKUP]), /ANTECESSORA_PENDENTE 131 sem linha/, 3);
  assert.equal((await sql(b, "SELECT to_regclass('public.whatsapp_atendimento_oportunidades') IS NULL AS ausente")).rows[0].ausente, true);
  ok(await rodar(b, ['--aplicar-131-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 131/);
  ok(await rodar(b, ['--aplicar-132-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 132/);
  ok(await rodar(b, ['--conferir-132']), /JA_APLICADA_POSTCHECK_PASS 132/);
  ok(await rodar(b, ['--aplicar-132-autorizado', '--backup', BACKUP]), /JA_APLICADA_POSTCHECK_PASS 132/);
  // A 133 não depende da 132: aplica com a 131 e o diagnóstico fecha com as duas.
  ok(await rodar(b, ['--aplicar-133-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 133/);
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 132 PASS[\s\S]*POSTCHECK 133 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  const linhas = (await sql(b, 'SELECT migration, situacao FROM operacao_migration_tentativas ORDER BY id')).rows;
  assert.deepEqual(linhas.map(l => `${l.migration}:${l.situacao}`), ['129:CONCLUIDA', '130:CONCLUIDA', '131:CONCLUIDA', '132:CONCLUIDA', '133:CONCLUIDA']);
});

test('133 (agenda por empresa): sem a 131 = antecessora pendente (3); depois da 131 aplica com postcheck; repetida e conferida = já aplicada; diagnóstico 0', {skip: pular}, async () => {
  const b = await comRegistro();
  ok(await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 130/);
  ok(await rodar(b, ['--aplicar-133-autorizado', '--backup', BACKUP]), /ANTECESSORA_PENDENTE 131 sem linha/, 3);
  assert.equal((await sql(b, "SELECT to_regprocedure('public.kidmais133_ocupacoes_escopo(date,date,uuid,uuid)') IS NULL AS ausente")).rows[0].ausente, true);
  ok(await rodar(b, ['--aplicar-131-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 131/);
  ok(await rodar(b, ['--aplicar-133-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 133/);
  ok(await rodar(b, ['--conferir-133']), /JA_APLICADA_POSTCHECK_PASS 133/);
  ok(await rodar(b, ['--aplicar-133-autorizado', '--backup', BACKUP]), /JA_APLICADA_POSTCHECK_PASS 133/);
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 133 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  const linhas = (await sql(b, 'SELECT migration, situacao FROM operacao_migration_tentativas ORDER BY id')).rows;
  assert.deepEqual(linhas.map(l => `${l.migration}:${l.situacao}`), ['129:CONCLUIDA', '130:CONCLUIDA', '131:CONCLUIDA', '133:CONCLUIDA']);
});

test('134 (Cliente/Interna): sem a 133 = antecessora pendente (3); depois da 133 aplica com postcheck; repetida e conferida = já aplicada; diagnóstico 0', {skip: pular}, async () => {
  const b = await comRegistro();
  ok(await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 130/);
  ok(await rodar(b, ['--aplicar-131-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 131/);
  ok(await rodar(b, ['--aplicar-134-autorizado', '--backup', BACKUP]), /ANTECESSORA_PENDENTE 133 sem linha/, 3);
  assert.equal((await sql(b, "SELECT to_regclass('public.plataforma_empresas_uso') IS NULL AS ausente")).rows[0].ausente, true);
  ok(await rodar(b, ['--aplicar-133-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 133/);
  ok(await rodar(b, ['--aplicar-134-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 134/);
  ok(await rodar(b, ['--conferir-134']), /JA_APLICADA_POSTCHECK_PASS 134/);
  ok(await rodar(b, ['--aplicar-134-autorizado', '--backup', BACKUP]), /JA_APLICADA_POSTCHECK_PASS 134/);
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 134 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  const linhas = (await sql(b, 'SELECT migration, situacao FROM operacao_migration_tentativas ORDER BY id')).rows;
  assert.deepEqual(linhas.map(l => `${l.migration}:${l.situacao}`), ['129:CONCLUIDA', '130:CONCLUIDA', '131:CONCLUIDA', '133:CONCLUIDA', '134:CONCLUIDA']);
});

test('135 (Wall-e 3b, teto): sem --portao-135 recusa antes de conectar (1, sem DDL nem linha); sem a 134 = antecessora pendente (3); com o portão aplica com postcheck e grava a declaração; repetida e conferida = já aplicada; diagnóstico 0', {skip: pular}, async () => {
  const b = await comRegistro();
  const PORTAO = 'teste local: web e worker novos LIVE, nenhum gravador antigo vivo';
  const com = ['--aplicar-135-autorizado', '--backup', BACKUP, '--portao-135', PORTAO];
  const ausente = async () => (await sql(b, "SELECT to_regclass('public.whatsapp_atendimento_consumo_mensal') IS NULL AS ausente")).rows[0].ausente;
  for (const m of ['130', '131', '133']) ok(await rodar(b, [`--aplicar-${m}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + m));
  ok(await rodar(b, ['--aplicar-135-autorizado', '--backup', BACKUP]), /^PORTAO_OBRIGATORIO 135/, 1);
  ok(await rodar(b, com), /PORTAO_135_DECLARADO teste local[\s\S]*ANTECESSORA_PENDENTE 134 sem linha/, 3);
  assert.equal(await ausente(), true);
  // O SQL da 135 sozinho (sem o SET da sessão) recusa: o portão é da migration, não só do aplicador.
  await assert.rejects(sql(b, lerMig('135')), /portão de deploy não declarado/);
  assert.equal(await ausente(), true);
  ok(await rodar(b, ['--aplicar-134-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 134/);
  ok(await rodar(b, ['--conferir-135']), /PRONTA_PARA_APLICAR 135|ESTADO 135/);
  ok(await rodar(b, ['--aplicar-135-autorizado', '--backup', BACKUP]), /^PORTAO_OBRIGATORIO 135/, 1);
  assert.equal((await sql(b, "SELECT count(*)::int n FROM operacao_migration_tentativas WHERE migration = '135'")).rows[0].n, 0);
  ok(await rodar(b, com), /PORTAO_135_DECLARADO[\s\S]*APLICADA_POSTCHECK_PASS 135/);
  assert.equal(await ausente(), false);
  assert.equal((await sql(b, "SELECT detalhe -> 'reserva' ->> 'portao' AS p FROM operacao_migration_tentativas WHERE migration = '135'")).rows[0].p, PORTAO);
  ok(await rodar(b, ['--conferir-135']), /JA_APLICADA_POSTCHECK_PASS 135/);
  ok(await rodar(b, com), /JA_APLICADA_POSTCHECK_PASS 135/);
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 135 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  const linhas = (await sql(b, 'SELECT migration, situacao FROM operacao_migration_tentativas ORDER BY id')).rows;
  assert.deepEqual(linhas.map(l => `${l.migration}:${l.situacao}`), ['129:CONCLUIDA', '130:CONCLUIDA', '131:CONCLUIDA', '133:CONCLUIDA', '134:CONCLUIDA', '135:CONCLUIDA']);
});

test('135 (Astra r1 P2): papel sem LOCK SHARE ou sem SELECT nas colunas lidas de mensagens = PRIVILEGIO_INSUFICIENTE nomeado, antes da reserva (nenhuma linha, nada criado)', {skip: pular}, async () => {
  const b = await comRegistro();
  for (const m of ['130', '131', '133', '134']) ok(await rodar(b, [`--aplicar-${m}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + m));
  const papel = `registro_p_${process.pid}_${seq}`, T = 'public.whatsapp_atendimento_mensagens';
  const PORTAO = 'teste local: web e worker novos LIVE, nenhum gravador antigo vivo';
  const com = ['--aplicar-135-autorizado', '--backup', BACKUP, '--portao-135', PORTAO];
  const comoPapel = {alvo: app => ({...apoio.ambienteLocal(P, b).alvo(app), user: papel})};
  const nada = async () => {
    assert.equal((await sql(b, "SELECT count(*)::int n FROM operacao_migration_tentativas WHERE migration = '135'")).rows[0].n, 0);
    assert.equal((await sql(b, "SELECT to_regclass('public.whatsapp_atendimento_consumo_mensal') IS NULL AS a")).rows[0].a, true);
  };
  const COLS = ['ambiente', 'criada_em', 'direcao', 'empresa_id', 'estado'];
  await admin.query('CREATE ROLE ' + papel + ' LOGIN');
  try {
    // Papel de deploy limitado: dono do registro (o postcheck da 129 exige dono = papel atual e nenhuma concessão nele), leitura do resto
    // (catálogo, postcheck da 134), CREATE no schema e REFERENCES em empresas; nada em mensagens.
    await sql(b, ['GRANT CONNECT ON DATABASE ' + b + ' TO ' + papel, 'GRANT USAGE, CREATE ON SCHEMA public TO ' + papel,
      'GRANT SELECT ON ALL TABLES IN SCHEMA public TO ' + papel, 'REVOKE ALL ON public.operacao_migration_tentativas FROM ' + papel,
      'ALTER TABLE public.operacao_migration_tentativas OWNER TO ' + papel, 'ALTER FUNCTION public.operacao_migration_tentativas_terminal() OWNER TO ' + papel,
      'REVOKE SELECT ON ' + T + ' FROM ' + papel,
      'GRANT REFERENCES ON public.empresas TO ' + papel].join('; '));
    ok(await rodar(b, com, comoPapel), new RegExp('^PRIVILEGIO_INSUFICIENTE LOCK SHARE em whatsapp_atendimento_mensagens \\(UPDATE, DELETE ou TRUNCATE\\); '
      + COLS.map(c => 'SELECT na coluna whatsapp_atendimento_mensagens\\.' + c).join('; ') + '$', 'm'), 1);
    await nada();
    // Só o SELECT das colunas: falta o LOCK.
    await sql(b, 'GRANT SELECT (' + COLS.join(', ') + ') ON ' + T + ' TO ' + papel);
    ok(await rodar(b, com, comoPapel), /^PRIVILEGIO_INSUFICIENTE LOCK SHARE em whatsapp_atendimento_mensagens \(UPDATE, DELETE ou TRUNCATE\)$/m, 1);
    await nada();
    // LOCK por TRUNCATE (um dos três basta) e uma coluna a menos: falta só ela.
    await sql(b, 'GRANT TRUNCATE ON ' + T + ' TO ' + papel + '; REVOKE SELECT (estado) ON ' + T + ' FROM ' + papel);
    ok(await rodar(b, com, comoPapel), /^PRIVILEGIO_INSUFICIENTE SELECT na coluna whatsapp_atendimento_mensagens\.estado$/m, 1);
    await nada();
    // Completo: a consulta do genérico, no papel, não acusa nada (SET ROLE numa conexão própria).
    await sql(b, 'GRANT SELECT (estado) ON ' + T + ' TO ' + papel);
    const c = await apoio.conectar(P, b);
    try {
      await c.query('SET ROLE ' + papel);
      assert.deepEqual(gen.lerPrivilegios('135', (await c.query(gen.sqlPrivilegios('135'))).rows[0]), {ok: true, faltas: []});
      await c.query('RESET ROLE');
    } finally { await c.end(); }
    await nada();
  } finally {
    await sql(b, 'REASSIGN OWNED BY ' + papel + ' TO CURRENT_USER; DROP OWNED BY ' + papel).catch(() => {});
    await admin.query('DROP ROLE IF EXISTS ' + papel);
  }
});

test('135 (Astra r1 P3): sequência real das queries — checagem de privilégios antes da reserva; reserva = BEGIN, SETs, INSERT, COMMIT sem portão; corpo = BEGIN, SETs, identidade, SET do portão, precheck, migration, postcheck', {skip: pular}, async () => {
  const b = await comRegistro();
  for (const m of ['130', '131', '133', '134']) ok(await rodar(b, [`--aplicar-${m}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + m));
  const PORTAO = 'teste local: web e worker novos LIVE, nenhum gravador antigo vivo';
  const enviados = [];
  class Gravador extends PgClient { query(q, ...resto) { enviados.push(typeof q === 'string' ? q : q?.text); return super.query(q, ...resto); } }
  ok(await rodar(b, ['--aplicar-135-autorizado', '--backup', BACKUP, '--portao-135', PORTAO], {Client: Gravador}), /APLICADA_POSTCHECK_PASS 135/);
  const SET_PORTAO = reg.PORTOES['135'].set, corpos = gen.carregar(raiz, '135');
  const SETS = (t) => ["SET LOCAL lock_timeout = '5s'", `SET LOCAL statement_timeout = '${t}'`, 'SET LOCAL search_path = public, pg_catalog'];
  const um = q => { const i = enviados.indexOf(q); assert.ok(i >= 0, 'enviada: ' + String(q).slice(0, 60)); assert.equal(enviados.lastIndexOf(q), i, 'uma vez: ' + String(q).slice(0, 60)); return i; };
  const iPriv = um(gen.sqlPrivilegios('135')), iIns = um(reg.SQL.inserir), iSet = um(SET_PORTAO), iPre = um(corpos.precheck), iMig = um(corpos.migration);
  assert.ok(iPriv < iIns, 'privilégios antes da reserva');
  // Reserva: BEGIN, três SET LOCAL, INSERT, COMMIT — nada mais, e sem o portão.
  assert.deepEqual(enviados.slice(iIns - 4, iIns + 2), ['BEGIN', ...SETS('60s'), reg.SQL.inserir, 'COMMIT']);
  // Corpo: logo depois do COMMIT da reserva.
  assert.deepEqual(enviados.slice(iIns + 2, iIns + 2 + 10), [reg.SQL.beginCorpo, ...SETS('60s'), "SELECT current_setting('cluster_name') AS cluster, current_database() AS banco",
    SET_PORTAO, corpos.precheck, corpos.migration, corpos.postcheck, reg.SQL.corpo]);
  assert.ok(iIns < iSet && iSet < iPre && iPre < iMig);
  // O texto do portão não sai em nenhuma outra query (fora a própria migration, que o lê com current_setting).
  assert.deepEqual(enviados.filter(q => /portao_135/.test(q ?? '') && q !== corpos.migration), [SET_PORTAO]);
  assert.equal((await sql(b, "SELECT detalhe -> 'reserva' ->> 'portao' AS p FROM operacao_migration_tentativas WHERE migration = '135'")).rows[0].p, PORTAO);
});

test('Astra r1 (134): postcheck recusa UNIQUE extra e NOT NULL não validado; down recusa com tentativa ativa no registro', {skip: pular}, async () => {
  const b = await comRegistro();
  for (const m of ['130', '131', '133', '134']) ok(await rodar(b, [`--aplicar-${m}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + m));
  const pos = fs.readFileSync(path.join(raiz, 'database/checks/20261123_134_postcheck.sql'), 'utf8');
  const down = fs.readFileSync(path.join(raiz, 'database/rollback/20261123_134_empresas_uso_down.sql'), 'utf8');
  await sql(b, pos);
  await sql(b, 'SET quote_all_identifiers = on;\n' + pos); // Astra r2 (P3)
  await sql(b, 'CREATE UNIQUE INDEX t134_extra ON plataforma_empresas_uso (uso)');
  await assert.rejects(sql(b, pos), /forma divergente/);
  await sql(b, 'DROP INDEX t134_extra');
  await sql(b, 'ALTER TABLE plataforma_empresas_uso ALTER COLUMN uso DROP NOT NULL; ALTER TABLE plataforma_empresas_uso ADD CONSTRAINT t134_nn NOT NULL uso NOT VALID');
  await assert.rejects(sql(b, pos), /forma divergente/);
  await sql(b, 'ALTER TABLE plataforma_empresas_uso VALIDATE CONSTRAINT t134_nn');
  await assert.rejects(sql(b, "SET kidmais.rollback_134 = 'descartar-marcas';\n" + down), /tentativa ativa no registro/);
  assert.equal((await sql(b, "SELECT to_regclass('public.plataforma_empresas_uso') IS NOT NULL AS existe")).rows[0].existe, true);
  ok(await rodar(b, ['--conferir-134']), /JA_APLICADA_POSTCHECK_PASS 134/);
});

test('136 (destino externo da campanha): sem a 134 = antecessora pendente (3) sem DDL; depois aplica, repetida e conferida = já aplicada; diagnóstico 0; down recusa com tentativa ativa', {skip: pular}, async () => {
  const b = await comRegistro();
  for (const m of ['130', '131', '133']) ok(await rodar(b, [`--aplicar-${m}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + m));
  const coluna = async () => (await sql(b, "SELECT count(*)::int n FROM pg_attribute WHERE attrelid='public.marketing_campanhas'::regclass AND attname='destino_externo' AND NOT attisdropped")).rows[0].n;
  ok(await rodar(b, ['--aplicar-136-autorizado', '--backup', BACKUP]), /ANTECESSORA_PENDENTE 134 sem linha/, 3);
  assert.equal(await coluna(), 0, 'antecessora pendente: nenhuma DDL');
  ok(await rodar(b, ['--aplicar-134-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 134/);
  ok(await rodar(b, ['--aplicar-136-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 136/);
  assert.equal(await coluna(), 1);
  ok(await rodar(b, ['--conferir-136']), /JA_APLICADA_POSTCHECK_PASS 136/);
  ok(await rodar(b, ['--aplicar-136-autorizado', '--backup', BACKUP]), /JA_APLICADA_POSTCHECK_PASS 136/);
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 136 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  const linhas = (await sql(b, 'SELECT migration, situacao FROM operacao_migration_tentativas ORDER BY id')).rows;
  assert.deepEqual(linhas.map(l => `${l.migration}:${l.situacao}`), ['129:CONCLUIDA', '130:CONCLUIDA', '131:CONCLUIDA', '133:CONCLUIDA', '134:CONCLUIDA', '136:CONCLUIDA']);
  const pos = fs.readFileSync(path.join(raiz, 'database/checks/20261124_136_postcheck.sql'), 'utf8');
  await sql(b, 'SET quote_all_identifiers = on;\n' + pos);
  const down = fs.readFileSync(path.join(raiz, 'database/rollback/20261124_136_campanha_destino_externo_down.sql'), 'utf8');
  await assert.rejects(sql(b, "SET kidmais.rollback_136 = 'descartar-destino-externo';\n" + down), /tentativa ativa no registro/);
  assert.equal(await coluna(), 1, 'down recusado não mexe');
  ok(await rodar(b, ['--conferir-136']), /JA_APLICADA_POSTCHECK_PASS 136/);
});

test('143 (agenda H-2, depois do ajuste do início): sem a 136 = antecessora pendente (3) sem DDL; depois aplica, repetida e conferida = já aplicada; diagnóstico 0; down recusa sem confirmação e com tentativa ativa', {skip: pular}, async () => {
  const b = await comRegistro();
  for (const m of ['130', '131', '133', '134']) ok(await rodar(b, [`--aplicar-${m}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + m));
  const coluna = async () => (await sql(b, "SELECT count(*)::int n FROM pg_attribute WHERE attrelid='public.configuracao_agenda'::regclass AND attname='tolerancia_inicio_depois_minutos' AND NOT attisdropped")).rows[0].n;
  ok(await rodar(b, ['--aplicar-143-autorizado', '--backup', BACKUP]), /ANTECESSORA_PENDENTE 136 sem linha/, 3);
  assert.equal(await coluna(), 0, 'antecessora pendente: nenhuma DDL');
  ok(await rodar(b, ['--aplicar-136-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 136/);
  ok(await rodar(b, ['--aplicar-143-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 143/);
  assert.equal(await coluna(), 1);
  ok(await rodar(b, ['--conferir-143']), /JA_APLICADA_POSTCHECK_PASS 143/);
  ok(await rodar(b, ['--aplicar-143-autorizado', '--backup', BACKUP]), /JA_APLICADA_POSTCHECK_PASS 143/);
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 143 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  const linhas = (await sql(b, 'SELECT migration, situacao FROM operacao_migration_tentativas ORDER BY id')).rows;
  assert.deepEqual(linhas.map(l => `${l.migration}:${l.situacao}`), ['129:CONCLUIDA', '130:CONCLUIDA', '131:CONCLUIDA', '133:CONCLUIDA', '134:CONCLUIDA', '136:CONCLUIDA', '143:CONCLUIDA']);
  const pos = fs.readFileSync(path.join(raiz, 'database/checks/20261130_143_postcheck.sql'), 'utf8');
  await sql(b, 'SET quote_all_identifiers = on;\n' + pos);
  const down = fs.readFileSync(path.join(raiz, 'database/rollback/20261130_143_ajuste_inicio_depois_down.sql'), 'utf8');
  await assert.rejects(sql(b, down), /confirme com SET kidmais.rollback_143/);
  await assert.rejects(sql(b, "SET kidmais.rollback_143 = 'descartar-ajuste-depois';\n" + down), /tentativa ativa no registro/);
  // Astra r1 (P2): com a trava do registro ocupada (staging:143 ou production:143), o down recusa antes de olhar as tentativas.
  for (const chave of ['staging:143', 'production:143']) {
    const dono = await apoio.conectar(P, b);
    try {
      await dono.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1::text))", [chave]);
      await assert.rejects(sql(b, "SET kidmais.rollback_143 = 'descartar-ajuste-depois';\n" + down), /registro de migrations está usando a 143 agora/);
    } finally { await dono.end(); }
  }
  // Astra r2 (P1): o padrão da sessão em REPEATABLE READ não vale (o arquivo fixa READ COMMITTED) e a tentativa ativa segue vista.
  await assert.rejects(sql(b, "SET default_transaction_isolation = 'repeatable read';\nSET kidmais.rollback_143 = 'descartar-ajuste-depois';\n" + down), /tentativa ativa no registro/);
  // Dentro de uma transação REPEATABLE READ que já consultou algo, o BEGIN do arquivo falha antes de qualquer DDL.
  await assert.rejects(sql(b, "BEGIN ISOLATION LEVEL REPEATABLE READ;\nSELECT 1;\nSET kidmais.rollback_143 = 'descartar-ajuste-depois';\n" + down),
    /SET TRANSACTION ISOLATION LEVEL must be called before any query|precisa ser READ COMMITTED/);
  // Defesa extra: o bloco que toma as travas recusa qualquer isolamento diferente de READ COMMITTED.
  assert.match(down, /current_setting\('transaction_isolation'\) IS DISTINCT FROM 'read committed'/);
  // A consulta às tentativas é um comando separado, depois das duas travas.
  // Astra r3 (P3): a sequência inteira, sem indexOf: última trava → fim do bloco → novo DO → consulta às tentativas.
  assert.ok(/^BEGIN ISOLATION LEVEL READ COMMITTED;$/m.test(down));
  assert.match(down, /hashtext\('production:143'\)\)[^$]*?END IF;\s*END \$\$;\s*(?:--[^\n]*\n\s*)*DO \$\$\s*BEGIN\s*IF to_regclass\('public\.operacao_migration_tentativas'\)/);
  assert.equal(down.split('operacao_migration_tentativas WHERE').length, 2, 'uma consulta às tentativas só');
  assert.equal(await coluna(), 1, 'down recusado não mexe');
  ok(await rodar(b, ['--conferir-143']), /JA_APLICADA_POSTCHECK_PASS 143/);
});

test('138 (liberação de unidades): sem a 136 = antecessora pendente (3) sem DDL; depois aplica, repetida e conferida = já aplicada; diagnóstico 0; down recusa com tentativa ativa; cada objeto sozinho = estado parcial', {skip: pular}, async () => {
  const b = await comRegistro();
  for (const m of ['130', '131', '133', '134']) ok(await rodar(b, [`--aplicar-${m}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + m));
  const objetos = async () => (await sql(b, "SELECT to_regclass('public.empresa_unidades_liberacao') IS NOT NULL t, to_regprocedure('public.kidmais_138_guarda()') IS NOT NULL f")).rows[0];
  ok(await rodar(b, ['--aplicar-138-autorizado', '--backup', BACKUP]), /ANTECESSORA_PENDENTE 136 sem linha/, 3);
  assert.deepEqual(await objetos(), {t: false, f: false}, 'antecessora pendente: nenhuma DDL');
  ok(await rodar(b, ['--aplicar-136-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 136/);
  // Cada objeto da 138 sozinho (tabela, função, nome da PK em outra tabela, índice homônimo em public) = estado parcial, sem reserva nem DDL.
  for (const [rotulo, cria, desfaz] of [
    ['tabela', 'CREATE TABLE empresa_unidades_liberacao (x int)', 'DROP TABLE empresa_unidades_liberacao'],
    ['função', 'CREATE FUNCTION kidmais_138_guarda() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$', 'DROP FUNCTION kidmais_138_guarda()'],
    ['nome da PK', 'CREATE TABLE outra_138 (x int CONSTRAINT kidmais_138_pk PRIMARY KEY)', 'DROP TABLE outra_138'],
    ['índice homônimo em public', 'CREATE TABLE outra_138 (x int); CREATE INDEX kidmais_138_pk ON outra_138 (x)', 'DROP TABLE outra_138'],
  ]) {
    await sql(b, cria);
    const r = await rodar(b, ['--aplicar-138-autorizado', '--backup', BACKUP]);
    assert.match(r.texto, /ESTADO_PARCIAL_REVISAR 138/, rotulo);
    assert.notEqual(r.codigo, 0, rotulo);
    await sql(b, desfaz);
  }
  assert.equal((await sql(b, "SELECT count(*)::int n FROM operacao_migration_tentativas WHERE migration='138'")).rows[0].n, 0, 'estado parcial: nenhuma reserva');
  // PK homônima em OUTRO schema: o nome físico em public está livre, então a 138 segue (sentinela, precheck e migration).
  await sql(b, 'CREATE SCHEMA outro_138; CREATE TABLE outro_138.t (x int CONSTRAINT kidmais_138_pk PRIMARY KEY)');
  ok(await rodar(b, ['--aplicar-138-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 138/);
  await sql(b, 'DROP SCHEMA outro_138 CASCADE');
  assert.deepEqual(await objetos(), {t: true, f: true});
  ok(await rodar(b, ['--conferir-138']), /JA_APLICADA_POSTCHECK_PASS 138/);
  ok(await rodar(b, ['--aplicar-138-autorizado', '--backup', BACKUP]), /JA_APLICADA_POSTCHECK_PASS 138/);
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 138 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  const linhas = (await sql(b, 'SELECT migration, situacao FROM operacao_migration_tentativas ORDER BY id')).rows;
  assert.deepEqual(linhas.map(l => `${l.migration}:${l.situacao}`), ['129:CONCLUIDA', '130:CONCLUIDA', '131:CONCLUIDA', '133:CONCLUIDA', '134:CONCLUIDA', '136:CONCLUIDA', '138:CONCLUIDA']);
  const down = fs.readFileSync(path.join(raiz, 'database/rollback/20261130_138_unidades_liberacao_down.sql'), 'utf8');
  await assert.rejects(sql(b, "SET kidmais.rollback_138 = 'descartar-liberacoes';\n" + down), /tentativa ativa no registro/);
  assert.deepEqual(await objetos(), {t: true, f: true}, 'down recusado não mexe');
  ok(await rodar(b, ['--conferir-138']), /JA_APLICADA_POSTCHECK_PASS 138/);
});

// ---------------------------------------------------------------- 139 (U2a: regime de unidades, ativação fechada) — P7 do plano
const F139 = {
  mesmo: 'public.kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)', bloqueio: 'public.kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)',
  fechamento: 'public.kidmais062_unidade_fechamento()', ocup: 'public.kidmais133_ocupacoes_escopo(date,date,uuid,uuid)',
  ocup094: 'public.kidmais094_ocupacoes(date,date)',
  regime: 'public.kidmais139_em_regime(uuid)',
};
const defDe = async (b, assinatura) => (await sql(b, 'SELECT pg_get_functiondef($1::regprocedure) d', [assinatura])).rows[0].d;
// Deriva = mesmo corpo com um comentário a mais antes do delimitador final (hash do functiondef muda, comportamento não).
const comDeriva = def => def.replace(/\$function\$\s*$/, '-- deriva de teste\n$function$\n');
async function comReplica(b, texto, params) {
  const c = await apoio.conectar(P, b);
  try { await c.query('SET session_replication_role = replica'); return await c.query(texto, params); } finally { await c.end(); }
}
async function avisos(b, texto) {
  const c = await apoio.conectar(P, b), lista = [];
  c.on('notice', n => lista.push(n.message));
  try { await c.query(texto); return lista; } finally { await c.end(); }
}
async function genConferir(b, id) {
  const c = await apoio.conectar(P, b);
  try { return await gen.conferirNoCliente(c, {id, raiz, identidade: () => ({banco: b})}); } finally { await c.end(); }
}
const DOWN139 = () => fs.readFileSync(path.join(raiz, 'database/rollback/20261130_139_unidades_regime_down.sql'), 'utf8');
const CONFIRMA139 = "SET kidmais.rollback_139 = 'descartar-regime';\n";

test('139 (regime de unidades, P7): sem a 138 = antecessora pendente; sentinelas parciais; aplica da 138 CONCLUIDA sem PRIVILEGIO_INSUFICIENTE; repetida; 133 vigente pela 139 nos 5 pontos e no genérico; deriva; down', {skip: pular}, async () => {
  const b = await comRegistro();
  for (const m of ['130', '131', '133', '134']) ok(await rodar(b, [`--aplicar-${m}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + m));
  const objetos = async () => (await sql(b, "SELECT to_regclass('public.empresa_unidades_regime') IS NOT NULL t, to_regprocedure('public.kidmais139_regime_guarda()') IS NOT NULL g, to_regprocedure('public.kidmais139_em_regime(uuid)') IS NOT NULL r")).rows[0];
  const pos133 = fs.readFileSync(path.join(raiz, 'database/checks/20261123_133_postcheck.sql'), 'utf8');
  const def133antigos = {};
  for (const k of ['mesmo', 'bloqueio', 'fechamento', 'ocup']) def133antigos[k] = await defDe(b, F139[k]);
  // Critério 1, antes da 139: o genérico confere a 133 pelo próprio arquivo (sem "vigente").
  const g0 = await genConferir(b, '133');
  assert.equal(g0.resultado, 'JA_APLICADA_POSTCHECK_PASS', JSON.stringify(g0)); assert.equal(g0.checks.vigente, undefined);
  ok(await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]), /ANTECESSORA_PENDENTE 138 sem linha/, 3);
  assert.deepEqual(await objetos(), {t: false, g: false, r: false}, 'antecessora pendente: nenhuma DDL');
  ok(await rodar(b, ['--aplicar-136-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 136/);
  ok(await rodar(b, ['--aplicar-138-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 138/);
  // Cada sentinela sozinha = estado parcial, sem reserva nem DDL; o down confirmado também recusa e preserva o objeto.
  for (const [rotulo, cria, desfaz, existe] of [
    ['tabela', 'CREATE TABLE empresa_unidades_regime (x int)', 'DROP TABLE empresa_unidades_regime', "to_regclass('public.empresa_unidades_regime') IS NOT NULL"],
    ['guarda', 'CREATE FUNCTION kidmais139_regime_guarda() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$', 'DROP FUNCTION kidmais139_regime_guarda()', "to_regprocedure('public.kidmais139_regime_guarda()') IS NOT NULL"],
    ['helper', 'CREATE FUNCTION kidmais139_em_regime(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$', 'DROP FUNCTION kidmais139_em_regime(uuid)', "to_regprocedure('public.kidmais139_em_regime(uuid)') IS NOT NULL"],
    ['nome da PK', 'CREATE TABLE outra_139 (x int CONSTRAINT kidmais_139_pk PRIMARY KEY)', 'DROP TABLE outra_139', "to_regclass('public.outra_139') IS NOT NULL AND to_regclass('public.kidmais_139_pk') IS NOT NULL"],
  ]) {
    await sql(b, cria);
    const r = await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]);
    assert.match(r.texto, /ESTADO_PARCIAL_REVISAR 139/, rotulo);
    assert.notEqual(r.codigo, 0, rotulo);
    await assert.rejects(sql(b, CONFIRMA139 + DOWN139()), /sentinelas parciais da 139/, 'down: ' + rotulo);
    assert.equal((await sql(b, 'SELECT (' + existe + ') AS v')).rows[0].v, true, 'down preserva: ' + rotulo);
    await sql(b, desfaz);
  }
  assert.equal((await sql(b, "SELECT count(*)::int n FROM operacao_migration_tentativas WHERE migration='139'")).rows[0].n, 0, 'estado parcial: nenhuma reserva');
  // Primeira aplicação a partir da 138 CONCLUIDA: privilégios conferidos (as 4 substituídas pertencem ao executor), nada faltando.
  const r139 = await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]);
  ok(r139, /APLICADA_POSTCHECK_PASS 139/);
  assert.doesNotMatch(r139.texto, /PRIVILEGIO_INSUFICIENTE/);
  assert.deepEqual(await objetos(), {t: true, g: true, r: true});
  ok(await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]), /JA_APLICADA_POSTCHECK_PASS 139/);
  ok(await rodar(b, ['--conferir-139']), /JA_APLICADA_POSTCHECK_PASS 139/);
  const def139 = {};
  for (const k of ['mesmo', 'bloqueio', 'fechamento', 'ocup', 'regime']) def139[k] = await defDe(b, F139[k]);
  // O arquivo congelado da 133 sozinho reprova com a 139 presente: sem a evidência vigente, a 133 pareceria derivada.
  await assert.rejects(sql(b, pos133), /133/);
  // Ponto 1 (estadoComPostcheck): --conferir-133 e --conferir-registro leem a 133 pela 139.
  ok(await rodar(b, ['--conferir-133']), /POSTCHECK 133 PASS \(vigente 139\)[\s\S]*JA_APLICADA_POSTCHECK_PASS 133/);
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 133 PASS \(vigente 139\)[\s\S]*POSTCHECK 139 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  // Ponto 2 (aplicar, repetição do próprio id).
  ok(await rodar(b, ['--aplicar-133-autorizado', '--backup', BACKUP]), /JA_APLICADA_POSTCHECK_PASS 133/);
  // Critério 1, depois da 139: o genérico usa a mesma seleção (vigente 139) e o --conferir 139 também passa.
  const g1 = await genConferir(b, '133');
  assert.equal(g1.resultado, 'JA_APLICADA_POSTCHECK_PASS', JSON.stringify(g1)); assert.equal(g1.checks.vigente, '139');
  assert.equal((await genConferir(b, '139')).resultado, 'JA_APLICADA_POSTCHECK_PASS');
  // Ponto 3 (aplicar, validação da antecessora): a 134 tem a 133 como antecessora. Tira a 134 (linha e objetos) e aplica de novo.
  await comReplica(b, "DELETE FROM operacao_migration_tentativas WHERE migration = '134'");
  await sql(b, "SET kidmais.rollback_134 = 'descartar-marcas';\n" + fs.readFileSync(path.join(raiz, 'database/rollback/20261123_134_empresas_uso_down.sql'), 'utf8'));
  ok(await rodar(b, ['--aplicar-134-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 134/);
  // Ponto 4 (concluirVerificacao): a linha da 133 volta a EM_ANDAMENTO com evidência de corpo e é concluída pela 139.
  const u133 = (await sql(b, "SELECT tentativa::text t FROM operacao_migration_tentativas WHERE migration='133' AND arquivada_em IS NULL")).rows[0].t;
  await comReplica(b, "UPDATE operacao_migration_tentativas SET situacao = 'EM_ANDAMENTO' WHERE tentativa = $1::uuid", [u133]);
  ok(await rodar(b, ['--concluir-verificacao', '133', '--tentativa', u133]), /CONCLUIDA 133/);
  // Sucessora parcial (sem o helper): a 133 não pode ser conferida, nem pelo registro nem pelo genérico.
  await sql(b, 'DROP FUNCTION kidmais139_em_regime(uuid)');
  ok(await rodar(b, ['--conferir-133']), /POSTCHECK 133 FALHOU SUCESSORA_PARCIAL 139/, 3);
  const gp = await genConferir(b, '133');
  assert.equal(gp.resultado, 'RECUSARIA'); assert.match(gp.motivo, /SUCESSORA_PARCIAL 139/);
  await sql(b, def139.regime);
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 133 PASS \(vigente 139\)[\s\S]*DIAGNOSTICO_CODIGO 0/);
  // Deriva na 094 e na 133 vigente: a 133 e a 139 FALHAM juntas.
  for (const k of ['ocup094', 'ocup']) {
    const antes = await defDe(b, F139[k]);
    await sql(b, comDeriva(antes));
    const r = await rodar(b, ['--conferir-registro']);
    assert.match(r.texto, /POSTCHECK 133 FALHOU/, k); assert.match(r.texto, /POSTCHECK 139 FALHOU/, k); assert.notEqual(r.codigo, 0, k);
    await sql(b, antes);
  }
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 139 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  // Down: sem confirmação, com tentativa ativa, com deriva de um corpo — todos recusam sem mexer.
  await assert.rejects(sql(b, DOWN139()), /confirme com SET kidmais.rollback_139/);
  await assert.rejects(sql(b, CONFIRMA139 + DOWN139()), /tentativa ativa no registro/);
  await comReplica(b, "DELETE FROM operacao_migration_tentativas WHERE migration = '139'");
  await sql(b, comDeriva(def139.mesmo));
  await assert.rejects(sql(b, CONFIRMA139 + DOWN139()), /kidmais062_mesmo_recurso.* não tem o corpo da 139 \(deriva\)/);
  assert.deepEqual(await objetos(), {t: true, g: true, r: true}, 'down recusado não mexe');
  await sql(b, def139.mesmo);
  // Tabela, guarda e helper presentes, mas sem o nome kidmais_139_pk: sentinela parcial, recusa e preserva.
  await sql(b, 'ALTER TABLE empresa_unidades_regime RENAME CONSTRAINT kidmais_139_pk TO outra_pk_139');
  await assert.rejects(sql(b, CONFIRMA139 + DOWN139()), /sentinelas parciais da 139 \(tabela t, guarda t, em_regime t, kidmais_139_pk f\)/);
  assert.deepEqual(await objetos(), {t: true, g: true, r: true}, 'down recusado sem o nome da PK não mexe');
  await sql(b, 'ALTER TABLE empresa_unidades_regime RENAME CONSTRAINT outra_pk_139 TO kidmais_139_pk');
  // Down válido: os 4 corpos antigos voltam iguais (functiondef), a 133 volta a passar pelo arquivo congelado.
  await sql(b, CONFIRMA139 + DOWN139());
  assert.deepEqual(await objetos(), {t: false, g: false, r: false});
  // CR fora dos dois lados (Astra r1 U2a P3): o functiondef devolve o corpo como foi gravado, e um checkout CRLF não pode reprovar.
  for (const k of ['mesmo', 'bloqueio', 'fechamento', 'ocup']) assert.equal((await defDe(b, F139[k])).replace(/\r/g, ''), def133antigos[k].replace(/\r/g, ''), k);
  await sql(b, pos133);
  ok(await rodar(b, ['--conferir-133']), /POSTCHECK 133 PASS\n[\s\S]*JA_APLICADA_POSTCHECK_PASS 133/);
  assert.equal((await genConferir(b, '133')).checks.vigente, undefined);
  // Segunda execução depois do down válido: "nada presente" com NOTICE.
  assert.ok((await avisos(b, CONFIRMA139 + DOWN139())).some(m => /nada da 139 presente/.test(m)));
  // Critério 3: sem sentinelas e com um corpo da 139 = REVISAR, sem sucesso.
  // Corpo da 139 sem o helper: só criável sem validação do corpo (como um resto de down manual).
  await sql(b, 'SET check_function_bodies = off;\n' + def139.bloqueio);
  await assert.rejects(sql(b, CONFIRMA139 + DOWN139()), /REVISAR — sem as sentinelas da 139, mas .*kidmais062_bloqueio_aplica/);
  await sql(b, def133antigos.bloqueio);
  assert.ok((await avisos(b, CONFIRMA139 + DOWN139())).some(m => /nada da 139 presente/.test(m)));
});

// ---------------------------------------------------------------- 140 (U2b para N unidades: só C2 na habilitação, sem C1)
const F140 = 'public.kidmais140_composicao_guarda()';
const DOWN140 = () => fs.readFileSync(path.join(raiz, 'database/rollback/20261130_140_unidades_composicao_down.sql'), 'utf8');
const CONFIRMA140 = "SET kidmais.rollback_140 = 'descartar-composicao';\n";
const MIG140 = () => fs.readFileSync(path.join(raiz, 'database/migrations/20261130_140_unidades_composicao.sql'), 'utf8');
const PRE140 = () => fs.readFileSync(path.join(raiz, 'database/checks/20261130_140_precheck.sql'), 'utf8');
const semTx = t => t.split(/\r?\n/).filter(l => !/^\s*(BEGIN|COMMIT);\s*$/i.test(l)).join('\n');
const gatilho140 = (tabela, nome, extra = '') => `CREATE TRIGGER ${nome} BEFORE INSERT ON ${tabela} FOR EACH ROW ${extra} EXECUTE FUNCTION kidmais140_composicao_guarda()`;
const objetos140 = async b => (await sql(b, `SELECT to_regprocedure('${F140}') IS NOT NULL f,
    (SELECT count(*)::int FROM pg_trigger WHERE tgname = 'kidmais_140_habilitacao_regime_trg') g`)).rows[0];
async function ate139(b) {
  for (const m of ['130', '131', '133', '134', '136', '138']) ok(await rodar(b, [`--aplicar-${m}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + m));
}
/** Segura uma trava numa conexão à parte até `soltar()` (ROLLBACK e fim). */
async function segurar(b, comando) {
  const c = await apoio.conectar(P, b, 'kidmais-140-trava');
  await c.query('BEGIN'); await c.query(comando);
  return {soltar: async () => { await c.query('ROLLBACK').catch(() => {}); await c.end(); }};
}
/** Espera a conexão de application_name `app` ficar na fila de uma trava (wait_event_type = Lock). */
async function esperaNaFila(b, app) {
  for (let i = 0; i < 50; i++) {
    const r = (await sql(b, "SELECT coalesce(bool_or(wait_event_type = 'Lock'), false) w FROM pg_stat_activity WHERE application_name = $1", [app])).rows[0];
    if (r.w === true) return;
    await new Promise(res => setTimeout(res, 50));
  }
  throw new Error('a sessão ' + app + ' não entrou na fila da trava');
}

// Composição com a staging (01/12/2026): a cadeia inteira do registro com as duas pontas, a 140 (antecessora 139) e a 143
// (antecessora 136); tabelas diferentes, nenhuma depende da outra. Nas duas ordens possíveis depois da 139.
for (const ordem of [['140', '143'], ['143', '140']]) {
  test(`cadeia inteira do registro com a 140 e a 143 (ordem ${ordem.join(' → ')}): todas CONCLUIDA, conferir-registro com diagnóstico 0`, {skip: pular}, async () => {
    const b = await comRegistro();
    await ate139(b);
    ok(await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 139/);
    for (const m of ordem) ok(await rodar(b, [`--aplicar-${m}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + m));
    ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 140 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
    ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 143 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
    const linhas = (await sql(b, 'SELECT migration, situacao FROM operacao_migration_tentativas ORDER BY id')).rows;
    assert.deepEqual(linhas.map(l => `${l.migration}:${l.situacao}`),
      ['129', '130', '131', '133', '134', '136', '138', '139', ...ordem].map(m => m + ':CONCLUIDA'));
    assert.deepEqual(await objetos140(b), {f: true, g: 1});
  });
}

test('140 (composição das unidades): sem a 139 = antecessora pendente; sentinelas parciais (nome e vínculo); falha depois da reserva (trava) = FALHA, conferir, arquivar, nova; aplica sem PRIVILEGIO_INSUFICIENTE; deriva; down', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate139(b);
  ok(await rodar(b, ['--aplicar-140-autorizado', '--backup', BACKUP]), /ANTECESSORA_PENDENTE 139 sem linha/, 3);
  assert.deepEqual(await objetos140(b), {f: false, g: 0}, 'antecessora pendente: nenhuma DDL');
  ok(await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 139/);
  // Sentinelas (três): colisão só do nome C2 (gatilho homônimo com outra função) = 1/3; a função e o nome C2 ligado a outra
  // função = 2/3; a função sozinha = 1/3. Todas = estado parcial, sem reserva nem DDL; o down confirmado também recusa e preserva.
  const outra = 'CREATE FUNCTION outra_140() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;';
  const falsa = 'CREATE FUNCTION kidmais140_composicao_guarda() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;';
  for (const [rotulo, cria, desfaz] of [
    ['nome de C2 com outra função', outra + 'CREATE TRIGGER kidmais_140_habilitacao_regime_trg BEFORE INSERT ON agenda_062_unidades_habilitacao FOR EACH ROW EXECUTE FUNCTION outra_140()',
      'DROP TRIGGER kidmais_140_habilitacao_regime_trg ON agenda_062_unidades_habilitacao; DROP FUNCTION outra_140()'],
    ['função e nome C2 com outra função', falsa + outra + 'CREATE TRIGGER kidmais_140_habilitacao_regime_trg BEFORE INSERT ON agenda_062_unidades_habilitacao FOR EACH ROW EXECUTE FUNCTION outra_140()',
      'DROP TRIGGER kidmais_140_habilitacao_regime_trg ON agenda_062_unidades_habilitacao; DROP FUNCTION outra_140(); DROP FUNCTION kidmais140_composicao_guarda()'],
    ['só a função', falsa, 'DROP FUNCTION kidmais140_composicao_guarda()'],
  ]) {
    await sql(b, cria);
    const antes = await objetos140(b);
    const r = await rodar(b, ['--aplicar-140-autorizado', '--backup', BACKUP]);
    assert.match(r.texto, /ESTADO_PARCIAL_REVISAR 140/, rotulo);
    assert.notEqual(r.codigo, 0, rotulo);
    await assert.rejects(sql(b, CONFIRMA140 + DOWN140()), /sentinelas parciais da 140/, 'down: ' + rotulo);
    assert.deepEqual(await objetos140(b), antes, 'down preserva: ' + rotulo);
    await sql(b, desfaz);
  }
  assert.equal((await sql(b, "SELECT count(*)::int n FROM operacao_migration_tentativas WHERE migration='140'")).rows[0].n, 0, 'estado parcial: nenhuma reserva');
  assert.deepEqual(await objetos140(b), {f: false, g: 0});
  // Falha DEPOIS da reserva: o down da 139 (ACCESS EXCLUSIVE no regime, emulado pela mesma trava) chega entre a reserva e o
  // corpo. O precheck lê o regime com lock_timeout curto: falha em 5 s, a tentativa vira FALHA, nada é criado.
  let trava;
  const r1 = await rodar(b, ['--aplicar-140-autorizado', '--backup', BACKUP],
    {ganchos: {depoisDaReserva: async () => { trava = await segurar(b, 'LOCK TABLE empresa_unidades_regime IN ACCESS EXCLUSIVE MODE'); }}});
  await trava.soltar();
  ok(r1, /CORPO 140 commit=NAO_COMMITADA fase=precheck .*lock timeout[\s\S]*FALHA 140 tentativa=/, 2);
  assert.deepEqual(await objetos140(b), {f: false, g: 0}, 'falha no precheck: nada criado');
  const u1 = uuidDe(r1, 'INICIADA');
  ok(await rodar(b, ['--conferir-140']), /TENTATIVA_ANTERIOR_REVISAR .* FALHA/, 1);
  ok(await rodar(b, ['--aplicar-140-autorizado', '--backup', BACKUP]), /TENTATIVA_ANTERIOR_REVISAR/, 1);
  ok(await rodar(b, ['--arquivar-tentativa', '140', '--tentativa', u1, '--motivo', 'trava simulada no teste (precheck)']), /ARQUIVADA/);
  // Escrita do app em curso (ROW EXCLUSIVE na habilitação da 062): o precheck passa, a migration falha no LOCK ... NOWAIT.
  const r2 = await rodar(b, ['--aplicar-140-autorizado', '--backup', BACKUP],
    {ganchos: {depoisDaReserva: async () => { trava = await segurar(b, 'LOCK TABLE agenda_062_unidades_habilitacao IN ROW EXCLUSIVE MODE'); }}});
  await trava.soltar();
  ok(r2, /CORPO 140 commit=NAO_COMMITADA fase=migration .*could not obtain lock on relation[\s\S]*FALHA 140 tentativa=/, 2);
  assert.deepEqual(await objetos140(b), {f: false, g: 0}, 'falha na migration: nada criado');
  ok(await rodar(b, ['--arquivar-tentativa', '140', '--tentativa', uuidDe(r2, 'INICIADA'), '--motivo', 'trava simulada no teste (migration)']), /ARQUIVADA/);
  // Aplicação a partir da 139 CONCLUIDA: privilégios conferidos, nada faltando.
  const r140 = await rodar(b, ['--aplicar-140-autorizado', '--backup', BACKUP]);
  ok(r140, /APLICADA_POSTCHECK_PASS 140/);
  assert.doesNotMatch(r140.texto, /PRIVILEGIO_INSUFICIENTE/);
  assert.deepEqual(await objetos140(b), {f: true, g: 1});
  ok(await rodar(b, ['--aplicar-140-autorizado', '--backup', BACKUP]), /JA_APLICADA_POSTCHECK_PASS 140/);
  ok(await rodar(b, ['--conferir-140']), /JA_APLICADA_POSTCHECK_PASS 140/);
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 139 PASS[\s\S]*POSTCHECK 140 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  assert.equal((await genConferir(b, '140')).resultado, 'JA_APLICADA_POSTCHECK_PASS');
  const linhas = (await sql(b, "SELECT situacao, arquivada_em IS NOT NULL a FROM operacao_migration_tentativas WHERE migration = '140' ORDER BY id")).rows;
  assert.deepEqual(linhas.map(l => `${l.situacao}:${l.a}`), ['FALHA:true', 'FALHA:true', 'CONCLUIDA:false']);
  // Deriva: WHEN (false), C2 desligado ou também em UPDATE, guarda da 062 desligada, corpo da função = POSTCHECK 140 FALHOU.
  const def140 = await defDe(b, F140);
  for (const [rotulo, estraga, conserta] of [
    ['WHEN (false) em C2', 'DROP TRIGGER kidmais_140_habilitacao_regime_trg ON agenda_062_unidades_habilitacao; ' + gatilho140('agenda_062_unidades_habilitacao', 'kidmais_140_habilitacao_regime_trg', 'WHEN (false)'),
      'DROP TRIGGER kidmais_140_habilitacao_regime_trg ON agenda_062_unidades_habilitacao; ' + gatilho140('agenda_062_unidades_habilitacao', 'kidmais_140_habilitacao_regime_trg')],
    ['C2 desligado', 'ALTER TABLE agenda_062_unidades_habilitacao DISABLE TRIGGER kidmais_140_habilitacao_regime_trg', 'ALTER TABLE agenda_062_unidades_habilitacao ENABLE TRIGGER kidmais_140_habilitacao_regime_trg'],
    ['C2 também em UPDATE', 'DROP TRIGGER kidmais_140_habilitacao_regime_trg ON agenda_062_unidades_habilitacao; CREATE TRIGGER kidmais_140_habilitacao_regime_trg BEFORE INSERT OR UPDATE ON agenda_062_unidades_habilitacao FOR EACH ROW EXECUTE FUNCTION kidmais140_composicao_guarda()',
      'DROP TRIGGER kidmais_140_habilitacao_regime_trg ON agenda_062_unidades_habilitacao; ' + gatilho140('agenda_062_unidades_habilitacao', 'kidmais_140_habilitacao_regime_trg')],
    ['guarda da 062 desligada', 'ALTER TABLE agenda_062_unidades_habilitacao DISABLE TRIGGER agenda_062_unidades_habilitacao_guard_trg', 'ALTER TABLE agenda_062_unidades_habilitacao ENABLE TRIGGER agenda_062_unidades_habilitacao_guard_trg'],
    ['corpo da função', comDeriva(def140), def140],
  ]) {
    await sql(b, estraga);
    const r = await rodar(b, ['--conferir-registro']);
    assert.match(r.texto, /POSTCHECK 140 FALHOU/, rotulo); assert.notEqual(r.codigo, 0, rotulo);
    await sql(b, conserta);
  }
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 140 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  // Ordem dos downs: o da 139 recusa com a 140 presente (sem a linha ativa da 139, para chegar à conferência depois do LOCK).
  await comReplica(b, "DELETE FROM operacao_migration_tentativas WHERE migration = '139'");
  await assert.rejects(sql(b, CONFIRMA139 + DOWN139()), /139 rollback: a 140 \(composição das unidades\) está presente; rode antes o down da 140/);
  // Down da 140: sem confirmação, com tentativa ativa, com deriva — recusam sem mexer.
  await assert.rejects(sql(b, DOWN140()), /confirme com SET kidmais.rollback_140/);
  await assert.rejects(sql(b, CONFIRMA140 + DOWN140()), /tentativa ativa no registro/);
  await comReplica(b, "DELETE FROM operacao_migration_tentativas WHERE migration = '140'");
  await sql(b, comDeriva(def140));
  await assert.rejects(sql(b, CONFIRMA140 + DOWN140()), /não tem o corpo da 140 \(deriva\)/);
  await sql(b, def140);
  await sql(b, 'ALTER TABLE agenda_062_unidades_habilitacao DISABLE TRIGGER agenda_062_unidades_habilitacao_guard_trg');
  await assert.rejects(sql(b, CONFIRMA140 + DOWN140()), /guarda da 062 ausente ou divergente antes do down/);
  await sql(b, 'ALTER TABLE agenda_062_unidades_habilitacao ENABLE TRIGGER agenda_062_unidades_habilitacao_guard_trg');
  assert.deepEqual(await objetos140(b), {f: true, g: 1}, 'downs recusados não mexem');
  const guardas = async () => (await sql(b, `SELECT string_agg(tgname || ':' || tgtype || ':' || tgenabled::text, ',' ORDER BY tgname) g FROM pg_trigger
      WHERE tgname IN ('kidmais_043_estabelecimentos_guard_trg', 'agenda_062_unidades_habilitacao_guard_trg')`)).rows[0].g; // a 043 entra só como testemunha
  const guardasAntes = await guardas();
  await sql(b, CONFIRMA140 + DOWN140());
  assert.deepEqual(await objetos140(b), {f: false, g: 0});
  assert.equal(await guardas(), guardasAntes, 'guardas da 043 e da 062 intactas');
  assert.ok((await avisos(b, CONFIRMA140 + DOWN140())).some(m => /nada da 140 presente/.test(m)));
  // Depois da 140, o down da 139 segue.
  await sql(b, CONFIRMA139 + DOWN139());
  assert.equal((await sql(b, "SELECT to_regclass('public.empresa_unidades_regime') IS NULL v")).rows[0].v, true);
});

test('140 travas: precheck e migration com lock_timeout próprio (mesmo com a sessão em 0); 140 × down da 139 nas duas ordens', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate139(b);
  ok(await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 139/);
  // Precheck sozinho, sessão sem limite de trava (lock_timeout = 0): o SET LOCAL do arquivo vale e ele desiste em 5 s. O cliente
  // que espera tem statement_timeout próprio (20 s, Astra r1 do código P3): se o arquivo perder o lock_timeout, a espera termina
  // por statement timeout e a asserção específica de lock timeout reprova, em vez de o teste ficar preso; a trava sai no finally.
  let t = await segurar(b, 'LOCK TABLE empresa_unidades_regime IN ACCESS EXCLUSIVE MODE');
  try {
    const c = await apoio.conectar(P, b, 'kidmais-140-espera');
    try {
      await c.query('SET lock_timeout = 0');
      await c.query("SET statement_timeout = '20s'");
      const ini = Date.now();
      await assert.rejects(c.query('BEGIN;\n' + PRE140() + '\nCOMMIT;'), /lock timeout/);
      assert.ok(Date.now() - ini < 15000, 'desistiu pelo lock_timeout do arquivo');
    } finally { await c.query('ROLLBACK').catch(() => {}); await c.end(); }
  } finally { await t.soltar(); }
  // Migration sozinha com escrita em curso na habilitação da 062: LOCK ... NOWAIT recusa na hora (escrita em estabelecimentos não trava a 140: sem C1).
  t = await segurar(b, 'LOCK TABLE agenda_062_unidades_habilitacao IN ROW EXCLUSIVE MODE');
  try {
    await assert.rejects(sql(b, "SET lock_timeout = 0;\nSET statement_timeout = '20s';\n" + MIG140()), /could not obtain lock on relation "(public.)?agenda_062_unidades_habilitacao"/);
  } finally { await t.soltar(); }
  assert.deepEqual(await objetos140(b), {f: false, g: 0});
  // Astra r1 do código (P2): outra sessão desliga a guarda da 139 e confirma entre o precheck (que passou) e a migration:
  // a migration confere de novo depois das travas e recusa sem criar nada.
  await sql(b, 'BEGIN;\n' + PRE140() + '\nCOMMIT;');
  await sql(b, 'ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda');
  try {
    await assert.rejects(sql(b, MIG140()), /140: depois da trava, o gatilho kidmais_139_guarda de empresa_unidades_regime está ausente, desligado ou com forma divergente/);
  } finally { await sql(b, 'ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda'); }
  assert.deepEqual(await objetos140(b), {f: false, g: 0});
  // Sem a linha ativa da 139 (só assim o down dela chega às travas).
  await comReplica(b, "DELETE FROM operacao_migration_tentativas WHERE migration = '139'");
  // Ordem 1: a 140 está no meio (sem COMMIT) quando o down da 139 começa: o down espera; a 140 confirma; o down recusa.
  const a = await apoio.conectar(P, b, 'kidmais-140-a');
  try {
    await a.query('BEGIN');
    await a.query(semTx(MIG140()));
    const down = sql(b, CONFIRMA139 + DOWN139()).then(() => 'passou', e => e.message);
    // sql() abre conexão com o application_name padrão; espera ela entrar na fila.
    await esperaNaFila(b, 'kidmais-registro-teste');
    await a.query('COMMIT');
    assert.match(await down, /139 rollback: a 140 \(composição das unidades\) está presente/);
  } finally { await a.end(); }
  assert.deepEqual(await objetos140(b), {f: true, g: 1});
  await sql(b, CONFIRMA140 + DOWN140());
  assert.deepEqual(await objetos140(b), {f: false, g: 0});
  // Ordem 2: o down da 139 está no meio (sem COMMIT, regime já apagado na transação dele) quando a 140 começa: o LOCK ... NOWAIT
  // da 140 recusa na hora; o down desfeito deixa a 139 como estava.
  const d = await apoio.conectar(P, b, 'kidmais-139-down');
  try {
    await d.query('BEGIN');
    await d.query(CONFIRMA139.replace('SET ', 'SET LOCAL '));
    await d.query(semTx(DOWN139()));
    await assert.rejects(sql(b, MIG140()), /could not obtain lock on relation "(public.)?empresa_unidades_regime"/);
    await d.query('ROLLBACK');
  } finally { await d.end(); }
  assert.deepEqual(await objetos140(b), {f: false, g: 0});
  assert.equal((await sql(b, "SELECT to_regclass('public.empresa_unidades_regime') IS NOT NULL v")).rows[0].v, true, 'a 139 continua');
});

test('140 isolamento (Astra r2 do código, P2): sessão com default_transaction_isolation = repeatable read; outra sessão desliga a guarda da 139 e confirma entre o precheck e a migration do REGISTRO = a 140 recusa depois da trava', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate139(b);
  ok(await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 139/);
  // Toda sessão nova do banco nasce em REPEATABLE READ; o corpo do registro tem de declarar READ COMMITTED no BEGIN. Em REPEATABLE
  // READ o snapshot nasce na identidade (primeira consulta) e a revalidação da 140 depois do LOCK veria a guarda ainda ligada.
  await sql(b, 'ALTER DATABASE ' + b + " SET default_transaction_isolation = 'repeatable read'");
  assert.equal((await sql(b, 'SHOW default_transaction_isolation')).rows[0].default_transaction_isolation, 'repeatable read');
  const vistos = {};
  let r;
  try {
    r = await rodar(b, ['--aplicar-140-autorizado', '--backup', BACKUP], {ganchos: {entrePrecheckEMigration: async ({id, db}) => {
      if (id !== '140') return;
      vistos.padrao = (await db.query('SHOW default_transaction_isolation')).rows[0].default_transaction_isolation;
      vistos.tx = (await db.query('SHOW transaction_isolation')).rows[0].transaction_isolation;
      // Outra conexão: SHARE ROW EXCLUSIVE convive com o ACCESS SHARE que o precheck deixou no regime; confirma na hora.
      await sql(b, 'ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda');
    }}});
  } finally { await sql(b, 'ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda'); }
  assert.deepEqual(vistos, {padrao: 'repeatable read', tx: 'read committed'}, 'corpo em READ COMMITTED apesar do padrão da sessão');
  ok(r, /CORPO 140 commit=NAO_COMMITADA fase=migration .*140: depois da trava, o gatilho kidmais_139_guarda de empresa_unidades_regime está ausente, desligado ou com forma divergente[\s\S]*FALHA 140 tentativa=/, 2);
  assert.deepEqual(await objetos140(b), {f: false, g: 0}, 'nada criado');
  // Guarda religada: arquivada a tentativa, a mesma sessão em REPEATABLE READ aplica a 140 normalmente.
  ok(await rodar(b, ['--arquivar-tentativa', '140', '--tentativa', uuidDe(r, 'INICIADA'), '--motivo', 'guarda da 139 desligada no teste de isolamento']), /ARQUIVADA/);
  ok(await rodar(b, ['--aplicar-140-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 140/);
  assert.deepEqual(await objetos140(b), {f: true, g: 1});
});

// Astra r1 do código da U2b-N (três P2): execução DIRETA dos arquivos (psql, fora do registro) numa sessão cujo padrão é
// REPEATABLE READ. Os três arquivos declaram READ COMMITTED logo depois do BEGIN; sem isso a conferência depois da espera pela
// trava leria o catálogo de antes dela.
const nivelDaSessao = async c => (await c.query('SHOW transaction_isolation')).rows[0].transaction_isolation;
test('U2b-N isolamento, down da 139 direto em REPEATABLE READ: enquanto ele espera o LOCK do regime, outra sessão instala a 140 e renomeia a função na mesma transação e confirma = o down recusa e o helper da 139 fica', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate139(b);
  ok(await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 139/);
  await comReplica(b, "DELETE FROM operacao_migration_tentativas WHERE migration = '139'");
  await sql(b, 'ALTER DATABASE ' + b + " SET default_transaction_isolation = 'repeatable read'");
  const a = await apoio.conectar(P, b, 'kidmais-u2bn-140-renomeia');
  const d = await apoio.conectar(P, b, 'kidmais-u2bn-139-down');
  try {
    assert.equal(await nivelDaSessao(d), 'repeatable read', 'padrão da sessão do down');
    await a.query('BEGIN');
    await a.query(semTx(MIG140()));
    await a.query('ALTER FUNCTION kidmais140_composicao_guarda() RENAME TO kidmais140_outro_nome');
    const down = d.query(CONFIRMA139 + DOWN139()).then(() => 'passou', e => e.message);
    await esperaNaFila(b, 'kidmais-u2bn-139-down');
    await a.query('COMMIT');
    assert.match(await down, /139 rollback: a 140 \(composição das unidades\) está presente/);
  } finally { await a.query('ROLLBACK').catch(() => {}); await a.end(); await d.query('ROLLBACK').catch(() => {}); await d.end(); }
  const r = (await sql(b, `SELECT to_regprocedure('public.kidmais139_em_regime(uuid)') IS NOT NULL helper,
      to_regclass('public.empresa_unidades_regime') IS NOT NULL regime,
      (SELECT count(*)::int FROM pg_trigger WHERE tgname = 'kidmais_140_habilitacao_regime_trg') c2`)).rows[0];
  assert.deepEqual(r, {helper: true, regime: true, c2: 1}, 'helper e regime da 139 preservados; C2 confirmado');
});

test('U2b-N isolamento, down da 140 direto em REPEATABLE READ: outra sessão desliga a guarda da 062 e confirma enquanto o down espera a habilitação = o down recusa e preserva C2', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate139(b);
  ok(await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 139/);
  ok(await rodar(b, ['--aplicar-140-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 140/);
  await comReplica(b, "DELETE FROM operacao_migration_tentativas WHERE migration = '140'");
  await sql(b, 'ALTER DATABASE ' + b + " SET default_transaction_isolation = 'repeatable read'");
  const a = await apoio.conectar(P, b, 'kidmais-u2bn-062-desliga');
  const d = await apoio.conectar(P, b, 'kidmais-u2bn-140-down');
  try {
    assert.equal(await nivelDaSessao(d), 'repeatable read', 'padrão da sessão do down');
    await a.query('BEGIN');
    await a.query('ALTER TABLE agenda_062_unidades_habilitacao DISABLE TRIGGER agenda_062_unidades_habilitacao_guard_trg');
    const down = d.query(CONFIRMA140 + DOWN140()).then(() => 'passou', e => e.message);
    await esperaNaFila(b, 'kidmais-u2bn-140-down');
    await a.query('COMMIT');
    assert.match(await down, /140 rollback: REVISAR — guarda da 062 ausente ou divergente antes do down/);
  } finally {
    await a.query('ROLLBACK').catch(() => {}); await a.end(); await d.query('ROLLBACK').catch(() => {}); await d.end();
  }
  assert.deepEqual(await objetos140(b), {f: true, g: 1}, 'C2 e a função preservados');
  await sql(b, 'ALTER TABLE agenda_062_unidades_habilitacao ENABLE TRIGGER agenda_062_unidades_habilitacao_guard_trg');
});

test('U2b-N isolamento, migration 140 direta em REPEATABLE READ: outra sessão desliga a guarda da 139 e confirma entre o primeiro DO e o LOCK = a migration recusa depois da trava', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate139(b);
  ok(await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 139/);
  await sql(b, 'ALTER DATABASE ' + b + " SET default_transaction_isolation = 'repeatable read'");
  // Como o psql: instrução por instrução. Parte 1 = BEGIN, SETs e o primeiro DO (snapshot já tirado); parte 2 = do LOCK ao COMMIT.
  const mig = MIG140();
  const corte = mig.indexOf('LOCK TABLE public.empresa_unidades_regime');
  assert.ok(corte > 0 && mig.slice(0, corte).includes('DO $$'), 'o primeiro DO vem antes do LOCK');
  const m = await apoio.conectar(P, b, 'kidmais-u2bn-140-direta');
  try {
    assert.equal(await nivelDaSessao(m), 'repeatable read', 'padrão da sessão');
    await m.query(mig.slice(0, corte));
    assert.equal(await nivelDaSessao(m), 'read committed', 'o arquivo declarou READ COMMITTED');
    await sql(b, 'ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda');
    await assert.rejects(m.query(mig.slice(corte)), /140: depois da trava, o gatilho kidmais_139_guarda de empresa_unidades_regime está ausente, desligado ou com forma divergente/);
  } finally { await m.query('ROLLBACK').catch(() => {}); await m.end(); await sql(b, 'ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda'); }
  assert.deepEqual(await objetos140(b), {f: false, g: 0}, 'nada criado');
});

// Astra r2 do código da U2b-N (P2): a revalidação depois das travas confere também o CORPO da guarda da 062 (mesmo hash do
// precheck); a forma do gatilho não muda com CREATE OR REPLACE da função.
test('U2b-N revalidação, migration 140 direta: outra sessão troca o corpo de kidmais062_habilitacao_guard() e confirma entre o precheck e a migration = a migration recusa antes de criar C2', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate139(b);
  ok(await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 139/);
  await sql(b, PRE140());
  const def = (await sql(b, "SELECT pg_get_functiondef('public.kidmais062_habilitacao_guard()'::regprocedure) d")).rows[0].d;
  const marca = '$function$\n';
  assert.equal(def.split(marca).length, 3, 'corpo delimitado por $function$');
  await sql(b, def.replace(marca, () => marca + '-- corpo trocado por outra sessão\n'));
  await assert.rejects(sql(b, MIG140()), /140: depois da trava, a função kidmais062_habilitacao_guard\(\) da 062 está divergente ou ausente/);
  assert.deepEqual(await objetos140(b), {f: false, g: 0}, 'nada criado');
  await assert.rejects(sql(b, PRE140()), /140: definição divergente ou ausente da função kidmais062_habilitacao_guard\(\)/, 'o precheck também veria');
});

test('144 (áudio do Wall-e, A1): sem a 143 = antecessora pendente (3) sem DDL; depois aplica, repetida e conferida = já aplicada; diagnóstico 0; down recusa com tentativa ativa', {skip: pular}, async () => {
  const b = await comRegistro();
  for (const m of ['130', '131', '133', '134']) ok(await rodar(b, [`--aplicar-${m}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + m));
  const colunas = async () => (await sql(b, "SELECT count(*)::int n FROM pg_attribute WHERE attrelid='public.whatsapp_atendimento_mensagens'::regclass AND attname IN ('entrada_midia_tipo','entrada_midia_id','texto_origem') AND NOT attisdropped")).rows[0].n;
  ok(await rodar(b, ['--aplicar-144-autorizado', '--backup', BACKUP]), /ANTECESSORA_PENDENTE 143 sem linha/, 3);
  assert.equal(await colunas(), 0, 'antecessora pendente: nenhuma DDL');
  for (const m of ['136', '138', '139']) ok(await rodar(b, [`--aplicar-${m}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + m));
  // Com a 139 e sem a 143 (antecessora da 144 desde o merge da H-2a), ainda pendente e sem DDL.
  ok(await rodar(b, ['--aplicar-144-autorizado', '--backup', BACKUP]), /ANTECESSORA_PENDENTE 143 sem linha/, 3);
  assert.equal(await colunas(), 0, 'antecessora pendente: nenhuma DDL');
  ok(await rodar(b, ['--aplicar-143-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 143/);
  ok(await rodar(b, ['--aplicar-144-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 144/);
  assert.equal(await colunas(), 3);
  ok(await rodar(b, ['--conferir-144']), /JA_APLICADA_POSTCHECK_PASS 144/);
  ok(await rodar(b, ['--aplicar-144-autorizado', '--backup', BACKUP]), /JA_APLICADA_POSTCHECK_PASS 144/);
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 144 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  const linhas = (await sql(b, 'SELECT migration, situacao FROM operacao_migration_tentativas ORDER BY id')).rows;
  assert.deepEqual(linhas.map(l => `${l.migration}:${l.situacao}`), ['129:CONCLUIDA', '130:CONCLUIDA', '131:CONCLUIDA', '133:CONCLUIDA', '134:CONCLUIDA', '136:CONCLUIDA', '138:CONCLUIDA', '139:CONCLUIDA', '143:CONCLUIDA', '144:CONCLUIDA']);
  const pos = fs.readFileSync(path.join(raiz, 'database/checks/20261129_144_postcheck.sql'), 'utf8');
  await sql(b, 'SET quote_all_identifiers = on;\n' + pos);
  const down = fs.readFileSync(path.join(raiz, 'database/rollback/20261129_144_whatsapp_audio_transcrito_down.sql'), 'utf8');
  await assert.rejects(sql(b, "SET kidmais.rollback_144 = 'descartar-marca-audio';\n" + down), /tentativa ativa no registro/);
  assert.equal(await colunas(), 3, 'down recusado não mexe');
  ok(await rodar(b, ['--conferir-144']), /JA_APLICADA_POSTCHECK_PASS 144/);
});

test('bootstrap: repetido = 0; identidade recusada = 1 sem DDL; antecessoras pendentes = 3 sem DDL', {skip: pular}, async () => {
  const b = await comRegistro();
  ok(await rodar(b, ['--aplicar-129-bootstrap-autorizado', '--backup', BACKUP]), /JA_APLICADA_POSTCHECK_PASS 129/);
  const c = await banco();
  const r = await rodar(c, ['--aplicar-129-bootstrap-autorizado', '--backup', BACKUP], {identidade: () => { throw new Error('banco errado'); }});
  ok(r, /IDENTIDADE_RECUSADA|banco errado/, 1);
  const r2 = await rodar(c, ['--aplicar-129-bootstrap-autorizado', '--backup', BACKUP], {antecessoras: async () => ({codigo: 3, linhas: ['117 PENDENTE'], pendentes: ['117']})});
  ok(r2, /ANTECESSORAS_PENDENTES 117/, 3);
  assert.equal((await sql(c, "SELECT to_regclass('public.operacao_migration_tentativas') t")).rows[0].t, null);
});

test('sem a 129: aplicar recusa REGISTRO_INVALIDO; diagnóstico também; estado da 130 sem registro', {skip: pular}, async () => {
  const b = await banco();
  ok(await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP]), /REGISTRO_INVALIDO tabela ausente/, 1);
  ok(await rodar(b, ['--conferir-registro']), /REGISTRO_AUSENTE[\s\S]*DIAGNOSTICO_CODIGO 3/, 3);
  const c = await comRegistro();
  await sql(c, lerMig('130'));
  ok(await rodar(c, ['--aplicar-130-autorizado', '--backup', BACKUP]), /ESTADO_SEM_REGISTRO_REVISAR 130/, 1);
});

test('linha da 129 não CONCLUIDA e estrutura adulterada recusam (exigirRegistro)', {skip: pular}, async () => {
  const b = await comRegistro();
  await sql(b, 'GRANT SELECT ON operacao_migration_tentativas TO PUBLIC');
  ok(await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP]), /REGISTRO_INVALIDO .*concessão na tabela/, 1);
  const c = await banco();
  const r = await rodar(c, ['--aplicar-129-bootstrap-autorizado', '--backup', BACKUP], {ganchos: {depoisDoCommit129: () => { throw new Error('morto depois do COMMIT'); }}});
  ok(r, /VERIFICACAO_PENDENTE/, 1);
  ok(await rodar(c, ['--aplicar-130-autorizado', '--backup', BACKUP]), /REGISTRO_INVALIDO linha da 129 VERIFICACAO_PENDENTE/, 1);
  ok(await rodar(c, ['--aplicar-129-bootstrap-autorizado', '--backup', BACKUP]), /REGISTRO_PENDENTE 129 VERIFICACAO_PENDENTE/, 3);
  ok(await rodar(c, ['--arquivar-tentativa', '129', '--tentativa', uuidDe(r, 'VERIFICACAO_PENDENTE'), '--motivo', 'motivo de teste longo']), /LINHA_129_NAO_ARQUIVA/, 1);
  ok(await rodar(c, ['--concluir-verificacao', '129', '--tentativa', uuidDe(r, 'VERIFICACAO_PENDENTE')]), /CONCLUIDA 129/);
});

test('falha no corpo: FALHA sem estado, arquivar, nova reserva vincula substituida_por', {skip: pular}, async () => {
  const b = await comRegistro();
  const r = await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP], {ganchos: {antesDoCommitCorpo: () => { throw new Error('falha simulada'); }}});
  ok(r, /CORPO 130 commit=NAO_COMMITADA[\s\S]*FALHA 130/, 2);
  const u = uuidDe(r, 'INICIADA');
  ok(await rodar(b, ['--conferir-130']), /TENTATIVA_ANTERIOR_REVISAR .* FALHA/, 1);
  ok(await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP]), /TENTATIVA_ANTERIOR_REVISAR/, 1);
  ok(await rodar(b, ['--concluir-verificacao', '130', '--tentativa', u]), /CONCLUSAO_RECUSADA/, 1);
  ok(await rodar(b, ['--arquivar-tentativa', '130', '--tentativa', u, '--motivo', 'falha simulada no teste']), /ARQUIVADA/);
  ok(await rodar(b, ['--arquivar-tentativa', '130', '--tentativa', u, '--motivo', 'falha simulada no teste']), /TENTATIVA_ARQUIVADA/, 1);
  const r2 = await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP]);
  ok(r2, /APLICADA_POSTCHECK_PASS 130/);
  const v = (await sql(b, 'SELECT substituida_por::text s FROM operacao_migration_tentativas WHERE tentativa = $1', [u])).rows[0].s;
  assert.equal(v, uuidDe(r2, 'INICIADA'));
});

test('morto depois do COMMIT do corpo: EM_ANDAMENTO, concluir-verificacao fecha; morto antes: INICIADA, concluir recusa, arquivar', {skip: pular}, async () => {
  const b = await comRegistro();
  const r = await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP], {ganchos: {depoisDoCommitCorpo: () => { throw new Error('morto'); }}});
  ok(r, /situacao=EM_ANDAMENTO/, 1);
  const u = uuidDe(r, 'INICIADA');
  ok(await rodar(b, ['--conferir-tentativa', '130', '--tentativa', u]), /EM_ANDAMENTO/, 3);
  ok(await rodar(b, ['--arquivar-tentativa', '130', '--tentativa', u, '--motivo', 'não deveria arquivar']), /USAR_CONCLUIR_VERIFICACAO/, 1);
  ok(await rodar(b, ['--concluir-verificacao', '130', '--tentativa', u]), /CONCLUIDA 130/);
  const r2 = await rodar(b, ['--aplicar-131-autorizado', '--backup', BACKUP], {ganchos: {depoisDaReserva: () => { throw new Error('morto'); }}});
  const u2 = uuidDe(r2, 'INICIADA');
  ok(await rodar(b, ['--concluir-verificacao', '131', '--tentativa', u2]), /CONCLUSAO_RECUSADA .* INICIADA corpo=nao/, 1);
  ok(await rodar(b, ['--arquivar-tentativa', '131', '--tentativa', u2, '--motivo', 'reserva sem corpo no teste']), /ARQUIVADA/);
});

test('DIVERGENCIA: CONCLUIDA ou corpo com estado ausente = 3', {skip: pular}, async () => {
  const b = await comRegistro();
  await sql(b, "INSERT INTO operacao_migration_tentativas (ambiente, migration, tentativa, backup, situacao) VALUES ('staging', '130', gen_random_uuid(), 'backup-x', 'CONCLUIDA')");
  ok(await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP]), /DIVERGENCIA_REGISTRO_ESTADO/, 3);
  ok(await rodar(b, ['--conferir-130']), /DIVERGENCIA_REGISTRO_ESTADO/, 3);
});

test('EXECUTOR_ATIVO com a trava ocupada; ordem: próprio id antes da antecessora; antecessora pendente', {skip: pular}, async () => {
  const b = await comRegistro();
  const outro = await apoio.conectar(P, b);
  try {
    await outro.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext('staging:130'))");
    ok(await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP]), /EXECUTOR_ATIVO staging:130/, 1);
    ok(await rodar(b, ['--conferir-130']), /TRAVA staging:130 OCUPADA/);
  } finally { await outro.end(); }
  ok(await rodar(b, ['--aplicar-131-autorizado', '--backup', BACKUP]), /ANTECESSORA_PENDENTE 130 sem linha/, 3);
  await sql(b, "INSERT INTO operacao_migration_tentativas (ambiente, migration, tentativa, backup, situacao) VALUES ('staging', '131', gen_random_uuid(), 'backup-x', 'FALHA')");
  const r = await rodar(b, ['--aplicar-131-autorizado', '--backup', BACKUP]);
  ok(r, /TENTATIVA_ANTERIOR_REVISAR/, 1);
  assert.doesNotMatch(r.texto, /ANTECESSORA/);
  const c = await comRegistro();
  await sql(c, "INSERT INTO operacao_migration_tentativas (ambiente, migration, tentativa, backup, situacao) VALUES ('staging', '130', gen_random_uuid(), 'backup-x', 'CONCLUIDA')");
  // 130 CONCLUIDA no registro mas sem estado: a 131 recusa por antecessora divergente.
  ok(await rodar(c, ['--aplicar-131-autorizado', '--backup', BACKUP]), /ANTECESSORA_DIVERGENTE 130 estado=ausente/, 3);
});

test('VINCULO_DESATUALIZADO quando a arquivada muda antes do vínculo', {skip: pular}, async () => {
  const b = await comRegistro();
  const r = await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP], {ganchos: {antesDoCommitCorpo: () => { throw new Error('x'); }}});
  const u = uuidDe(r, 'INICIADA');
  ok(await rodar(b, ['--arquivar-tentativa', '130', '--tentativa', u, '--motivo', 'falha simulada no teste']), /ARQUIVADA/);
  const r2 = await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP], {ganchos: {antesDoVinculo: async () => {
    await sql(b, "UPDATE operacao_migration_tentativas SET versao = versao + 1, detalhe = detalhe || '{\"teste\":1}' WHERE tentativa = $1", [u]);
  }}});
  ok(r2, /VINCULO_DESATUALIZADO/, 1);
  assert.equal((await sql(b, "SELECT count(*)::int n FROM operacao_migration_tentativas WHERE migration='130'")).rows[0].n, 1);
});

test('gatilho: UPDATE de CONCLUIDA e DELETE recusados', {skip: pular}, async () => {
  const b = await comRegistro();
  await assert.rejects(sql(b, "UPDATE operacao_migration_tentativas SET versao = versao + 1 WHERE migration = '129'"));
  await assert.rejects(sql(b, "DELETE FROM operacao_migration_tentativas WHERE migration = '129'"));
});

test('conferir-tentativa: uuid de outra migration = 1; ausente = 3 ou conclusivo', {skip: pular}, async () => {
  const b = await comRegistro();
  const u129 = (await sql(b, "SELECT tentativa::text t FROM operacao_migration_tentativas WHERE migration='129'")).rows[0].t;
  ok(await rodar(b, ['--conferir-tentativa', '130', '--tentativa', u129]), /TENTATIVA_DE_OUTRA_MIGRATION/, 1);
  const r = await rodar(b, ['--conferir-tentativa', '130', '--tentativa', '00000000-0000-4000-8000-000000000000']);
  assert.ok([0, 3].includes(r.codigo), r.texto);
  assert.match(r.texto, /AUSENTE|NAO_ENCONTRADA|nenhuma/);
});

test('proxy: resposta do COMMIT do corpo perdida = COMMIT_INDETERMINADO ou CONFIRMADO conferível, sem repetir', {skip: pular}, async () => {
  const b = await comRegistro();
  const px = await apoio.proxy(P);
  try {
    let armado = false;
    px.regra = (cx, d) => (armado && apoio.ehComando(d, 'COMMIT') ? 'cortarResposta' : 'passar');
    const r = await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP], {portaAlvo: px.porta, ganchos: {antesDoCommitCorpo: () => { armado = true; }}});
    assert.equal(r.codigo, 2, r.texto);
    assert.match(r.texto, /COMMIT_(INDETERMINADO|CONFIRMADO|[A-Z_]+) 130/);
    const u = uuidDe(r, 'INICIADA');
    const t = await rodar(b, ['--conferir-tentativa', '130', '--tentativa', u]);
    assert.match(t.texto, /EM_ANDAMENTO/);
    ok(await rodar(b, ['--concluir-verificacao', '130', '--tentativa', u]), /CONCLUIDA 130/);
  } finally { await px.fechar(); }
});

test('proxy: queda antes do COMMIT da reserva = nada reservado', {skip: pular}, async () => {
  const b = await comRegistro();
  const px = await apoio.proxy(P);
  try {
    let armado = false;
    px.regra = (cx, d) => (armado && apoio.ehComando(d, 'COMMIT') ? 'cortar' : 'passar');
    const r = await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP], {portaAlvo: px.porta, ganchos: {antesDoCommitReserva: () => { armado = true; }}});
    ok(r, /RESERVA_INDETERMINADA/, 2);
    await new Promise(s => setTimeout(s, 500));
    assert.equal((await sql(b, "SELECT count(*)::int n FROM operacao_migration_tentativas WHERE migration='130'")).rows[0].n, 0);
    ok(await rodar(b, ['--conferir-tentativa', '130', '--tentativa', uuidDe(r, 'RESERVANDO')]), /^AUSENTE tentativa=.* historico=nenhum$/m, 3);
  } finally { await px.fechar(); }
});

test('sessão de leitura: diagnóstico não escreve nada e sobrevive a tabela que aparece entre as rodadas', {skip: pular}, async () => {
  const b = await banco();
  ok(await rodar(b, ['--conferir-registro']), /REGISTRO_AUSENTE[\s\S]*DIAGNOSTICO_CODIGO 3/, 3);
  ok(await rodar(b, ['--aplicar-129-bootstrap-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 129/);
  const antes = (await sql(b, 'SELECT count(*)::int n, max(versao) v FROM operacao_migration_tentativas')).rows[0];
  ok(await rodar(b, ['--conferir-registro']), /ESTADO 130 ausente/);
  const depois = (await sql(b, 'SELECT count(*)::int n, max(versao) v FROM operacao_migration_tentativas')).rows[0];
  assert.deepEqual(depois, antes);
});

test('down da 129: recusa com linhas; vazia remove a tabela e a função', {skip: pular}, async () => {
  const down = fs.readFileSync(path.join(raiz, 'database/rollback/20261121_129_registro_migrations_down.sql'), 'utf8');
  const a = await comRegistro();
  await assert.rejects(sql(a, down), /tem linhas; recusado/);
  const b = await banco();
  await sql(b, fs.readFileSync(path.join(raiz, 'database/migrations/20261121_129_registro_migrations.sql'), 'utf8'));
  await sql(b, down);
  const r = (await sql(b, "SELECT to_regclass('public.operacao_migration_tentativas') t, to_regprocedure('public.operacao_migration_tentativas_terminal()') f")).rows[0];
  assert.deepEqual(r, {t: null, f: null});
});

// ---------------------------------------------------------------- sessões curtas do diagnóstico em PG real (§4 (a), (c), (d), (f), isolamento)
async function comUpgrade() {
  const b = await comRegistro();
  ok(await rodar(b, ['--aplicar-130-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 130/);
  ok(await rodar(b, ['--aplicar-131-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 131/);
  return b;
}
const na130 = (info, rotulo) => info.sessao === 'ESTADO 130' && info.rotulo === rotulo;
const DIAG = ['--conferir-registro', '--ids', '130,131'];

test('sessões (a)/(c)/(d): P0001 marcado = FALHOU (3); timeout = 57014 (1); P0001 auxiliar = ERRO_VERIFICACAO (1); 131 sempre PASS', {skip: pular}, async () => {
  const b = await comUpgrade();
  ok(await rodar(b, DIAG), /POSTCHECK 130 PASS[\s\S]*POSTCHECK 131 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  const a = await rodar(b, DIAG, {ganchos: {sql: (i, s) => (na130(i, 'POSTCHECK') ? "DO $$BEGIN RAISE EXCEPTION 'reprovado no teste'; END$$" : s)}});
  ok(a, /POSTCHECK 130 FALHOU[\s\S]*POSTCHECK 131 PASS/, 3);
  assert.doesNotMatch(a.texto, /ERRO_VERIFICACAO/);
  const c = await rodar(b, DIAG, {ganchos: {sql: (i, s) => (na130(i, 'POSTCHECK') ? "SET LOCAL statement_timeout = '300ms'; SELECT pg_sleep(3)" : s)}});
  ok(c, /ERRO_VERIFICACAO ESTADO 130 POSTCHECK 57014[\s\S]*POSTCHECK 131 PASS/, 1);
  assert.doesNotMatch(c.texto, /FALHOU/);
  const d = await rodar(b, DIAG, {ganchos: {auxiliar: ({sessao}) => (sessao === 'ESTADO 130' ? "DO $$BEGIN RAISE EXCEPTION 'auxiliar'; END$$" : null)}});
  ok(d, /ERRO_VERIFICACAO ESTADO 130 AUXILIAR P0001[\s\S]*POSTCHECK 131 PASS/, 1);
  assert.doesNotMatch(d.texto, /FALHOU/);
});

test('sessões (f): backend da 130 encerrado na pausa antes do postcheck = 57P01, sem ROLLBACK, 131 PASS', {skip: pular}, async () => {
  const b = await comUpgrade();
  const enviados = [];
  const r = await rodar(b, DIAG, {ganchos: {
    antesDe: async i => { if (na130(i, 'POSTCHECK')) { await admin.query('SELECT pg_terminate_backend($1)', [i.pid]); await new Promise(s => setTimeout(s, 300)); } },
    sql: (i, s) => { enviados.push(`${i.sessao}|${s.slice(0, 8)}`); return s; },
  }});
  ok(r, /ERRO_VERIFICACAO ESTADO 130 POSTCHECK 57P01[\s\S]*POSTCHECK 131 PASS/, 1);
  assert.equal(r.linhas.filter(l => l.startsWith('ERRO_VERIFICACAO ESTADO 130')).length, 1);
  assert.ok(!enviados.includes('ESTADO 130|ROLLBACK'), enviados.join(','));
});

test('isolamento: BEGIN trocado por REPEATABLE READ = LEITURA_ISOLAMENTO_INVALIDO (1) sem consultar', {skip: pular}, async () => {
  const b = await comUpgrade();
  const consultas = [];
  const r = await rodar(b, DIAG, {ganchos: {sql: (i, s) => { consultas.push(i.rotulo); return i.rotulo === 'BEGIN' ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : s; }}});
  ok(r, /LEITURA_ISOLAMENTO_INVALIDO/, 1);
  assert.ok(!consultas.includes('SONDAGEM') && !consultas.includes('SENTINELAS'), consultas.join(','));
});
