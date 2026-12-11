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
  // 150 (D1): o quarto SET LOCAL (quote_all_identifiers = off) entra nas duas transações, porque sentinelas e pré/pós hasheiam pg_get_functiondef.
  const SETS = (t) => ["SET LOCAL lock_timeout = '5s'", `SET LOCAL statement_timeout = '${t}'`, 'SET LOCAL search_path = public, pg_catalog', 'SET LOCAL quote_all_identifiers = off'];
  const um = q => { const i = enviados.indexOf(q); assert.ok(i >= 0, 'enviada: ' + String(q).slice(0, 60)); assert.equal(enviados.lastIndexOf(q), i, 'uma vez: ' + String(q).slice(0, 60)); return i; };
  const iPriv = um(gen.sqlPrivilegios('135')), iIns = um(reg.SQL.inserir), iSet = um(SET_PORTAO), iPre = um(corpos.precheck), iMig = um(corpos.migration);
  assert.ok(iPriv < iIns, 'privilégios antes da reserva');
  // Reserva: BEGIN, quatro SET LOCAL, INSERT, COMMIT — nada mais, e sem o portão.
  assert.deepEqual(enviados.slice(iIns - 5, iIns + 2), ['BEGIN', ...SETS('60s'), reg.SQL.inserir, 'COMMIT']);
  // Corpo: logo depois do COMMIT da reserva.
  assert.deepEqual(enviados.slice(iIns + 2, iIns + 2 + 11), [reg.SQL.beginCorpo, ...SETS('60s'), "SELECT current_setting('cluster_name') AS cluster, current_database() AS banco",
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

// ---------------------------------------------------------------- 150 (D1: bloqueio só da unidade principal no regime)
// Plano D1 §7.2–7.5 e prova 10 (§7.11), critérios C1, C2, C5 e C7 do Astra r2. Fases da fixture (C5): aplicar e conferir 133, 139,
// 140 e 150 com o regime VAZIO; semear o regime (réplica, sem a guarda) só depois, para as corridas do down; esvaziar de novo antes
// de provar a volta ao pós da 139.
const F150 = {pred: 'public.kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)', ativa: 'public.kidmais062_unidade_ativa()', helper: 'public.kidmais150_principal_ou_fora(uuid,uuid)'};
const H150 = {
  pred: '353ac410ccb37c12895a48fc0c6661c8b00382dfc22cbfcd49c0d1d965f5153b', ativa: 'af17958e0f925f49ee6d1e63836dfab168da2560a20f591027d2bc4b22261937',
  pred0: '496f858dcebdf35f5e91cbaa1dfcb42b885839ad4d5b4eff7471f7cc9af6940a', ativa0: 'b054a56b0425215d63b8acdb1789410b135ed90b9eae0a3822fe0a957dd43901',
  helper: '1c8967698dd0e23fa793800c15b64af60f07b01bb861a098401a2987dbecf968',
};
const DOWN150 = () => fs.readFileSync(path.join(raiz, 'database/rollback/20261203_150_bloqueio_so_principal_down.sql'), 'utf8');
const CONFIRMA150 = "SET kidmais.rollback_150 = 'descartar-so-principal';\n";
/** Hash (functiondef sem CR, quote_all_identifiers off) e OID dos dois corpos e do helper da 150; nulo quando a assinatura não existe. */
const corposDe150 = async b => { const c = await apoio.conectar(P, b); try { await c.query('SET quote_all_identifiers = off'); return (await c.query(`SELECT
    (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure($1)) pred,
    (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure($2)) ativa,
    (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure($3)) helper,
    to_regprocedure($1)::oid::int8 opred, to_regprocedure($2)::oid::int8 oativa, to_regprocedure($3)::oid::int8 ohelper,
    (SELECT string_agg(t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgenabled::text || ':' || t.tgfoid::regprocedure::text, ',' ORDER BY t.tgname)
       FROM pg_trigger t WHERE t.tgname IN ('bloqueios_agenda_062_unidade_trg', 'configuracao_agenda_062_unidade_trg')) gatilhos`, [F150.pred, F150.ativa, F150.helper])).rows[0]; } finally { await c.end(); } };
const linhas150 = async b => (await sql(b, "SELECT count(*)::int n FROM operacao_migration_tentativas WHERE migration = '150'")).rows[0].n;
const estado150Reg = r => (/^ESTADO 150 (\S+)/m.exec(r.texto) ?? [])[1];
async function ate140(b) {
  await ate139(b);
  ok(await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 139/);
  ok(await rodar(b, ['--aplicar-140-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 140/);
}

test('150 (D1) C2: papel dono das duas funções, com TRUNCATE no regime, em bloqueios_agenda e em configuracao_agenda e sem CREATE em public = PRIVILEGIO_INSUFICIENTE CREATE no schema public, antes da reserva (nenhuma linha, corpos intactos)', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate140(b);
  const antes = await corposDe150(b);
  assert.deepEqual([antes.pred, antes.ativa], [H150.pred0, H150.ativa0], 'corpos de origem');
  const papel = `registro_p150_${process.pid}_${seq}`;
  const comoPapel = {alvo: app => ({...apoio.ambienteLocal(P, b).alvo(app), user: papel})};
  await admin.query('CREATE ROLE ' + papel + ' LOGIN');
  try {
    // Papel de deploy limitado: dono do registro (o pós da 129 exige), leitura do resto, dono das duas funções que a 150 substitui e
    // TRUNCATE no regime, em bloqueios_agenda e em configuracao_agenda (os LOCK da migration); USAGE em public, mas o CREATE em
    // public é retirado (inclusive o de PUBLIC).
    await sql(b, ['GRANT CONNECT ON DATABASE ' + b + ' TO ' + papel, 'REVOKE CREATE ON SCHEMA public FROM PUBLIC', 'GRANT USAGE ON SCHEMA public TO ' + papel,
      'GRANT SELECT ON ALL TABLES IN SCHEMA public TO ' + papel, 'REVOKE ALL ON public.operacao_migration_tentativas FROM ' + papel,
      'ALTER TABLE public.operacao_migration_tentativas OWNER TO ' + papel, 'ALTER FUNCTION public.operacao_migration_tentativas_terminal() OWNER TO ' + papel,
      'ALTER FUNCTION ' + F150.pred + ' OWNER TO ' + papel, 'ALTER FUNCTION ' + F150.ativa + ' OWNER TO ' + papel, 'ALTER FUNCTION ' + F140 + ' OWNER TO ' + papel,
      'GRANT TRUNCATE ON public.empresa_unidades_regime, public.bloqueios_agenda, public.configuracao_agenda TO ' + papel].join('; '));
    assert.equal((await sql(b, `SELECT has_schema_privilege('${papel}', 'public', 'CREATE') c`)).rows[0].c, false, 'sem CREATE em public');
    ok(await rodar(b, ['--aplicar-150-autorizado', '--backup', BACKUP], comoPapel), /^PRIVILEGIO_INSUFICIENTE CREATE no schema public$/m, 1);
    assert.equal(await linhas150(b), 0, 'nenhuma reserva');
    assert.deepEqual(await corposDe150(b), antes, 'corpos, OIDs e gatilhos intactos');
    // O genérico (conferência) recusa pelo mesmo motivo, no papel.
    const c = await apoio.conectar(P, b);
    try {
      await c.query('SET ROLE ' + papel);
      assert.deepEqual(gen.lerPrivilegios('150', (await c.query(gen.sqlPrivilegios('150'))).rows[0]), {ok: false, faltas: ['CREATE no schema public']});
      await c.query('RESET ROLE');
      // Fix 4 (r2): sem TRUNCATE (nem UPDATE/DELETE) em bloqueios_agenda, o genérico acusa a trava dessa tabela.
      await c.query('REVOKE TRUNCATE ON public.bloqueios_agenda FROM ' + papel);
      await c.query('SET ROLE ' + papel);
      const sem = gen.lerPrivilegios('150', (await c.query(gen.sqlPrivilegios('150'))).rows[0]);
      await c.query('RESET ROLE');
      await c.query('GRANT TRUNCATE ON public.bloqueios_agenda TO ' + papel);
      assert.equal(sem.ok, false);
      assert.ok(sem.faltas.includes('LOCK SHARE em bloqueios_agenda (UPDATE, DELETE ou TRUNCATE)'), JSON.stringify(sem));
      assert.ok(sem.faltas.includes('CREATE no schema public'), JSON.stringify(sem));
    } finally { await c.end(); }
  } finally {
    await sql(b, 'REASSIGN OWNED BY ' + papel + ' TO CURRENT_USER; DROP OWNED BY ' + papel + '; GRANT CREATE ON SCHEMA public TO PUBLIC').catch(() => {});
    await admin.query('DROP ROLE IF EXISTS ' + papel);
  }
});

test('150 (D1) C1 e classificação: assinatura ausente (uma ou as duas) = booleano, sem ESTADO_ILEGIVEL; o diagnóstico não roda o pré, a conferência do genérico e a aplicação rodam; oito combinações de corpos e helper (r2: helper ausente, o da 150 ou homônimo), também com quote_all_identifiers = on herdado', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate140(b);
  const def0 = {pred: await defDe(b, F150.pred), ativa: await defDe(b, F150.ativa)};
  // C1: renomear tira a assinatura (os gatilhos seguem pelo OID). Uma ausente e as duas ausentes.
  for (const [rotulo, renomeia, volta, falta] of [
    ['só o predicado ausente', 'ALTER FUNCTION ' + F150.pred + ' RENAME TO t150_pred', 'ALTER FUNCTION public.t150_pred(uuid,uuid,uuid,uuid) RENAME TO kidmais062_bloqueio_aplica',
      'posse da função kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)'],
    ['só unidade_ativa ausente', 'ALTER FUNCTION ' + F150.ativa + ' RENAME TO t150_ativa', 'ALTER FUNCTION public.t150_ativa() RENAME TO kidmais062_unidade_ativa',
      'posse da função kidmais062_unidade_ativa()'],
    ['as duas ausentes', 'ALTER FUNCTION ' + F150.pred + ' RENAME TO t150_pred; ALTER FUNCTION ' + F150.ativa + ' RENAME TO t150_ativa',
      'ALTER FUNCTION public.t150_pred(uuid,uuid,uuid,uuid) RENAME TO kidmais062_bloqueio_aplica; ALTER FUNCTION public.t150_ativa() RENAME TO kidmais062_unidade_ativa',
      'posse da função kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid); posse da função kidmais062_unidade_ativa()'],
  ]) {
    await sql(b, renomeia);
    const d = await rodar(b, ['--conferir-registro', '--ids', '150']);
    assert.doesNotMatch(d.texto, /ESTADO_ILEGIVEL|ERRO_VERIFICACAO|lerEstado/, rotulo);
    assert.equal(estado150Reg(d), 'ausente', rotulo + ': ' + d.texto);
    assert.doesNotMatch(d.texto, /POSTCHECK 150/, rotulo + ': o diagnóstico não roda pré nem pós de um id ausente');
    // A conferência do genérico e a aplicação leem o estado (ausente, booleano) e recusam já na posse da função ausente, antes do pré
    // e antes da reserva; o pré também a recusaria (abaixo, com a função presente e derivada, ele roda e recusa).
    const g = await genConferir(b, '150');
    assert.equal(g.estado.situacao, 'ausente', rotulo);
    assert.equal(g.resultado, 'RECUSARIA', rotulo); assert.equal(g.motivo, 'PRIVILEGIO_INSUFICIENTE ' + falta, rotulo);
    const ra = await rodar(b, ['--aplicar-150-autorizado', '--backup', BACKUP]);
    assert.equal(ra.codigo, 1, rotulo + ': ' + ra.texto);
    assert.ok(ra.texto.split(/\r?\n/).includes('PRIVILEGIO_INSUFICIENTE ' + falta), rotulo + ': ' + ra.texto);
    assert.equal(await linhas150(b), 0, rotulo + ': nenhuma reserva');
    await sql(b, volta);
  }
  // A aplicação roda o pré (depois da reserva, na transação do corpo); o diagnóstico não: com o predicado de origem derivado (estado
  // ausente, as duas funções presentes e do executor), o --conferir-registro só lê as sentinelas; a aplicação reserva, o pré recusa,
  // a tentativa vira FALHA e nada muda.
  await sql(b, comDeriva(def0.pred));
  const dd = await rodar(b, ['--conferir-registro', '--ids', '150']);
  assert.equal(estado150Reg(dd), 'ausente'); assert.doesNotMatch(dd.texto, /POSTCHECK 150|precheck|definição divergente/);
  const rf = await rodar(b, ['--aplicar-150-autorizado', '--backup', BACKUP]);
  ok(rf, /CORPO 150 commit=NAO_COMMITADA fase=precheck .*150: definição divergente ou ausente da função kidmais062_bloqueio_aplica[\s\S]*FALHA 150 tentativa=/, 2);
  await sql(b, def0.pred);
  ok(await rodar(b, ['--arquivar-tentativa', '150', '--tentativa', uuidDe(rf, 'INICIADA'), '--motivo', 'predicado derivado simulado no teste (C1)']), /ARQUIVADA/);
  assert.deepEqual([(await corposDe150(b)).pred, (await corposDe150(b)).ativa], [H150.pred0, H150.ativa0], 'falha no pré: corpos de origem');
  // Corpos da 150 (para as combinações): aplicados numa transação desfeita só para ler o functiondef.
  const c = await apoio.conectar(P, b);
  const def1 = {};
  try {
    await c.query('BEGIN');
    await c.query(semTx(fs.readFileSync(path.join(raiz, 'database/migrations/20261203_150_bloqueio_so_principal.sql'), 'utf8')));
    def1.pred = (await c.query('SELECT pg_get_functiondef($1::regprocedure) d', [F150.pred])).rows[0].d;
    def1.ativa = (await c.query('SELECT pg_get_functiondef($1::regprocedure) d', [F150.ativa])).rows[0].d;
    def1.helper = (await c.query('SELECT pg_get_functiondef($1::regprocedure) d', [F150.helper])).rows[0].d;
  } finally { await c.query('ROLLBACK').catch(() => {}); await c.end(); }
  // Helper (r2): 'sem' = nenhum kidmais150_principal_ou_fora; 'novo' = o da 150; 'homonimo' = mesmo nome com outra assinatura.
  const HOMONIMO150 = 'CREATE FUNCTION public.kidmais150_principal_ou_fora(x text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$';
  const semHelper = "DO $$ DECLARE f regprocedure; BEGIN FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'kidmais150_principal_ou_fora' LOOP EXECUTE 'DROP FUNCTION ' || f; END LOOP; END $$";
  const combos = [
    ['origem/origem', def0.pred, def0.ativa, 'sem', 'ausente'],
    ['novo/novo', def1.pred, def1.ativa, 'novo', 'presente'],
    ['novo/novo sem helper', def1.pred, def1.ativa, 'sem', 'parcial'],
    ['novo/origem', def1.pred, def0.ativa, 'novo', 'parcial'],
    ['origem/novo', def0.pred, def1.ativa, 'sem', 'parcial'],
    ['origem/origem com helper', def0.pred, def0.ativa, 'novo', 'parcial'],
    ['origem/origem com homônimo', def0.pred, def0.ativa, 'homonimo', 'ausente'],
    ['derivado/origem', comDeriva(def0.pred), def0.ativa, 'sem', 'ausente'],
  ];
  for (const herdado of [false, true]) {
    if (herdado) await sql(b, `ALTER DATABASE ${b} SET quote_all_identifiers = on`);
    try {
      for (const [rotulo, dp, da, helper, esperado] of combos) {
        const r = herdado ? ' (quote_all_identifiers = on herdado)' : '';
        // O corpo novo do predicado chama o helper (check_function_bodies): cria o helper antes e acerta o estado dele depois.
        await sql(b, semHelper); await sql(b, def1.helper);
        await sql(b, dp); await sql(b, da);
        await sql(b, semHelper);
        if (helper === 'novo') await sql(b, def1.helper);
        if (helper === 'homonimo') await sql(b, HOMONIMO150);
        if (herdado) assert.equal((await sql(b, 'SHOW quote_all_identifiers')).rows[0].quote_all_identifiers, 'on', 'a sessão herda on');
        const d = await rodar(b, ['--conferir-registro', '--ids', '150']);
        assert.equal(estado150Reg(d), esperado, rotulo + r + ': ' + d.texto);
        const g = await genConferir(b, '150');
        assert.equal(g.estado.situacao, esperado, rotulo + r);
        if (esperado === 'parcial') assert.equal(g.resultado, 'RECUSARIA', rotulo + r);
        if (rotulo === 'derivado/origem') { assert.equal(g.checks.precheck, 'FALHOU', rotulo + r); assert.match(g.motivo, /definição divergente ou ausente da função kidmais062_bloqueio_aplica/); }
        if (rotulo === 'origem/origem') assert.equal(g.resultado, 'PRONTA_PARA_APLICAR', rotulo + r);
        if (helper === 'homonimo') {
          assert.equal(g.checks.precheck, 'FALHOU', rotulo + r); assert.match(g.motivo, /150: o nome kidmais150_principal_ou_fora já existe no schema public/, rotulo + r);
          assert.equal(g.resultado, 'RECUSARIA', rotulo + r);
        }
        // Aplicar: parcial recusa antes da reserva; nenhuma linha nova.
        if (esperado === 'parcial') { ok(await rodar(b, ['--aplicar-150-autorizado', '--backup', BACKUP]), /ESTADO_PARCIAL_REVISAR 150/, 1); }
      }
    } finally { if (herdado) await sql(b, `ALTER DATABASE ${b} RESET quote_all_identifiers`); }
  }
  await sql(b, def0.pred); await sql(b, def0.ativa); await sql(b, semHelper);
  const fim = await corposDe150(b);
  assert.deepEqual([fim.pred, fim.ativa, fim.helper], [H150.pred0, H150.ativa0, null], 'origem restaurada, sem helper');
  assert.equal(await linhas150(b), 1, 'só a tentativa arquivada do C1; nenhuma reserva pelas combinações');
});

test('150 (D1) registro, evidência vigente e down: sem a 140 = antecessora pendente; 140 divergente; aplica; 133 vigente pela 139 e 139 pela 150 (por objeto); 150 parcial = SUCESSORA_PARCIAL na 139; genérico recusa aplicar; down com as duas corridas (B com P sem habilitação = 23514); volta ao pós da 139', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate139(b);
  ok(await rodar(b, ['--aplicar-139-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 139/);
  const origem = await corposDe150(b);
  assert.deepEqual([origem.pred, origem.ativa, origem.helper], [H150.pred0, H150.ativa0, null]);
  // Antecessora 140: sem linha = pendente (3), sem DDL nem reserva.
  ok(await rodar(b, ['--aplicar-150-autorizado', '--backup', BACKUP]), /ANTECESSORA_PENDENTE 140 sem linha/, 3);
  assert.deepEqual(await corposDe150(b), origem, 'antecessora pendente: nada muda');
  ok(await rodar(b, ['--aplicar-140-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 140/);
  // 140 concluída mas com C2 desligado = antecessora divergente (3), sem DDL nem reserva.
  await sql(b, 'ALTER TABLE agenda_062_unidades_habilitacao DISABLE TRIGGER kidmais_140_habilitacao_regime_trg');
  ok(await rodar(b, ['--aplicar-150-autorizado', '--backup', BACKUP]), /ANTECESSORA_DIVERGENTE 140 estado=/, 3);
  await sql(b, 'ALTER TABLE agenda_062_unidades_habilitacao ENABLE TRIGGER kidmais_140_habilitacao_regime_trg');
  assert.deepEqual(await corposDe150(b), origem, 'antecessora divergente: nada muda');
  assert.equal(await linhas150(b), 0);
  // Antes da 150: 133 vigente pela 139; 139 pelo próprio arquivo.
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 133 PASS \(vigente 139\)[\s\S]*POSTCHECK 139 PASS\n[\s\S]*ESTADO 150 ausente[\s\S]*DIAGNOSTICO_CODIGO 0/);
  // Aplica (regime vazio, C5): privilégios conferidos, nada faltando; repetida e conferida = já aplicada.
  const r150 = await rodar(b, ['--aplicar-150-autorizado', '--backup', BACKUP]);
  ok(r150, /APLICADA_POSTCHECK_PASS 150/);
  assert.doesNotMatch(r150.texto, /PRIVILEGIO_INSUFICIENTE/);
  const instalado = await corposDe150(b);
  assert.deepEqual([instalado.pred, instalado.ativa, instalado.opred, instalado.oativa, instalado.gatilhos], [H150.pred, H150.ativa, origem.opred, origem.oativa, origem.gatilhos], 'corpos novos, mesmos OIDs e gatilhos');
  assert.equal(instalado.helper, H150.helper, 'helper da 150 criado');
  ok(await rodar(b, ['--aplicar-150-autorizado', '--backup', BACKUP]), /JA_APLICADA_POSTCHECK_PASS 150/);
  ok(await rodar(b, ['--conferir-150']), /JA_APLICADA_POSTCHECK_PASS 150/);
  // Evidência vigente por objeto (§7.2, F4a 21.10.7): a 133 segue pela 139 (a 150 não toca a função dela) e a 139 vale pelo bloco
  // da 150 para o predicado, no registro e no genérico; a 150 pelo próprio arquivo.
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 133 PASS \(vigente 139\)[\s\S]*POSTCHECK 139 PASS \(vigente 150\)[\s\S]*POSTCHECK 140 PASS[\s\S]*POSTCHECK 150 PASS\n[\s\S]*DIAGNOSTICO_CODIGO 0/);
  ok(await rodar(b, ['--conferir-133']), /POSTCHECK 133 PASS \(vigente 139\)[\s\S]*JA_APLICADA_POSTCHECK_PASS 133/);
  ok(await rodar(b, ['--conferir-139']), /POSTCHECK 139 PASS \(vigente 150\)[\s\S]*JA_APLICADA_POSTCHECK_PASS 139/);
  for (const [id, via] of [['133', '139'], ['139', '150'], ['150', undefined]]) {
    const g = await genConferir(b, id);
    assert.equal(g.resultado, 'JA_APLICADA_POSTCHECK_PASS', id + ' ' + JSON.stringify(g)); assert.equal(g.checks.vigente, via, id);
  }
  // Sem a evidência vigente, o pós congelado da 139 reprovaria com a 150 presente.
  await assert.rejects(sql(b, fs.readFileSync(path.join(raiz, 'database/checks/20261130_139_postcheck.sql'), 'utf8')), /139/);
  // 150 parcial (um corpo só derivado): a 139 não pode ser conferida, nem pelo registro nem pelo genérico; a 133 não depende da 150.
  const def150 = {pred: await defDe(b, F150.pred), ativa: await defDe(b, F150.ativa)};
  for (const k of ['pred', 'ativa']) {
    await sql(b, comDeriva(def150[k]));
    ok(await rodar(b, ['--conferir-133']), /POSTCHECK 133 PASS \(vigente 139\)/);
    ok(await rodar(b, ['--conferir-139']), /POSTCHECK 139 FALHOU SUCESSORA_PARCIAL 150/, 3);
    { const g = await genConferir(b, '139'); assert.equal(g.resultado, 'RECUSARIA', k + ' 139'); assert.match(g.motivo, /SUCESSORA_PARCIAL 150/); }
    { const g = await genConferir(b, '133'); assert.equal(g.resultado, 'JA_APLICADA_POSTCHECK_PASS', k + ' 133'); assert.equal(g.checks.vigente, '139', k); }
    const d = await rodar(b, ['--conferir-registro']);
    assert.match(d.texto, /ESTADO 150 parcial/, k); assert.notEqual(d.codigo, 0, k);
    await sql(b, def150[k]);
  }
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 150 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  // O genérico recusa aplicar a 150 (só pelo registro), antes de enviar SQL.
  const cg = await apoio.conectar(P, b);
  try { await assert.rejects(gen.aplicarNoCliente(cg, {id: '150', raiz}), /ID_PELO_REGISTRO 150/); } finally { await cg.end(); }
  // Down: sem confirmação e com tentativa ativa recusam sem mexer.
  await assert.rejects(sql(b, DOWN150()), /150 rollback: confirme com SET kidmais\.rollback_150/);
  await assert.rejects(sql(b, CONFIRMA150 + DOWN150()), /150 rollback: a 150 tem tentativa ativa no registro/);
  assert.deepEqual(await corposDe150(b), instalado, 'downs recusados não mexem');
  await comReplica(b, "DELETE FROM operacao_migration_tentativas WHERE migration = '150'");
  // C5: só agora o regime é semeado (réplica: sem a guarda da 139 e sem as FKs). Empresa E com P (principal, SEM habilitação, C7) e B.
  const ids = (await sql(b, 'SELECT gen_random_uuid()::text e, gen_random_uuid()::text p, gen_random_uuid()::text bb, gen_random_uuid()::text u')).rows[0];
  const sufixo = String(process.pid) + '-' + seq;
  await comReplica(b, "INSERT INTO empresas (id, codigo, nome, status) VALUES ($1::uuid, $2, 'Empresa 150', 'ATIVA')", [ids.e, 'e150-' + sufixo]);
  await comReplica(b, "INSERT INTO estabelecimentos (id, empresa_id, codigo, nome, status) VALUES ($1::uuid, $2::uuid, $3, 'Principal 150', 'ATIVO'), ($4::uuid, $2::uuid, $5, 'B 150', 'ATIVO')",
    [ids.p, ids.e, 'p150-' + sufixo, ids.bb, 'b150-' + sufixo]);
  await comReplica(b, "INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Prova 150 corridas')",
    [ids.e, ids.p, ids.bb, ids.u]);
  assert.equal((await sql(b, 'SELECT count(*)::int n FROM agenda_062_unidades_habilitacao WHERE estabelecimento_id = $1::uuid', [ids.p])).rows[0].n, 0, 'P sem habilitação (C7)');
  const INSERE_P = "INSERT INTO bloqueios_agenda (empresa_id, estabelecimento_id, data, motivo, dia_inteiro, ativo) VALUES ($1::uuid, $2::uuid, '2028-12-10', $3, true, true) RETURNING id";
  // Corrida A: INSERT de P aberto antes do down. O down espera no LOCK de bloqueios_agenda; depois do COMMIT do INSERT, vê o P e recusa.
  const a = await apoio.conectar(P, b, 'kidmais-150-insert');
  let pId;
  try {
    await a.query('BEGIN');
    pId = (await a.query(INSERE_P, [ids.e, ids.p, 'Prova 150 corrida A'])).rows[0].id;
    const down = sql(b, CONFIRMA150 + DOWN150()).then(() => 'passou', e => e.message);
    await esperaNaFila(b, 'kidmais-registro-teste');
    await a.query('COMMIT');
    assert.match(await down, /150 rollback: há 1 bloqueio\(s\) ativo\(s\) só da unidade principal no regime/);
  } finally { await a.query('ROLLBACK').catch(() => {}); await a.end(); }
  assert.deepEqual(await corposDe150(b), instalado, 'corrida A: o down recusou sem alterar');
  assert.equal((await sql(b, 'SELECT ativo FROM bloqueios_agenda WHERE id = $1::uuid', [pId])).rows[0].ativo, true, 'o P da corrida A ficou');
  await sql(b, 'UPDATE bloqueios_agenda SET ativo = false WHERE id = $1::uuid', [pId]);
  // Corrida B: o down pega o LOCK primeiro (transação aberta, corpos de origem já repostos nela). O INSERT de P (SEM habilitação) espera;
  // depois do COMMIT do down, o gatilho de origem recusa P com 23514. (Uma P habilitada passaria pelo caminho normal: prova 7.)
  const d = await apoio.conectar(P, b, 'kidmais-150-down');
  try {
    await d.query('BEGIN');
    await d.query(CONFIRMA150.replace('SET ', 'SET LOCAL '));
    await d.query(semTx(DOWN150()));
    const ins = (async () => { const c = await apoio.conectar(P, b, 'kidmais-150-insert-b'); try { await c.query(INSERE_P, [ids.e, ids.p, 'Prova 150 corrida B']); return 'passou'; } catch (e) { return e; } finally { await c.end(); } })();
    await esperaNaFila(b, 'kidmais-150-insert-b');
    await d.query('COMMIT');
    const e = await ins;
    assert.notEqual(e, 'passou', 'corrida B: o INSERT de P sem habilitação não pode passar depois do down');
    assert.equal(e.code, '23514'); assert.match(e.message, /062: unidade não elegível para agenda ou de outra empresa/);
  } finally { await d.query('ROLLBACK').catch(() => {}); await d.end(); }
  const depois = await corposDe150(b);
  assert.deepEqual([depois.pred, depois.ativa, depois.opred, depois.oativa, depois.gatilhos], [H150.pred0, H150.ativa0, origem.opred, origem.oativa, origem.gatilhos], 'down: corpos de origem, mesmos OIDs e gatilhos');
  assert.deepEqual([depois.helper, depois.ohelper], [null, null], 'down: helper apagado');
  assert.equal((await sql(b, "SELECT count(*)::int n FROM bloqueios_agenda WHERE motivo = 'Prova 150 corrida B'")).rows[0].n, 0, 'corrida B: nada gravado');
  // C5: estado descartável vazio de novo (o pós da 139 recusa regime com linha); a 133 e a 139 voltam ao pós da 139 e passam.
  await comReplica(b, 'DELETE FROM empresa_unidades_regime WHERE empresa_id = $1::uuid', [ids.e]);
  ok(await rodar(b, ['--conferir-133']), /POSTCHECK 133 PASS \(vigente 139\)[\s\S]*JA_APLICADA_POSTCHECK_PASS 133/);
  ok(await rodar(b, ['--conferir-139']), /POSTCHECK 139 PASS\n[\s\S]*JA_APLICADA_POSTCHECK_PASS 139/);
  const g139 = await genConferir(b, '139');
  assert.equal(g139.resultado, 'JA_APLICADA_POSTCHECK_PASS'); assert.equal(g139.checks.vigente, undefined);
  assert.equal((await genConferir(b, '133')).checks.vigente, '139');
  ok(await rodar(b, ['--conferir-registro', '--ids', '133,139,140,150']), /ESTADO 150 ausente[\s\S]*DIAGNOSTICO_CODIGO 0/);
  // Segunda execução: nada a desfazer.
  assert.ok((await avisos(b, CONFIRMA150 + DOWN150())).some(m => /os dois corpos já são os de origem/.test(m)));
  // Ordem dos downs 150 → 140 → 139: com a 150 desfeita, o da 140 segue.
  await comReplica(b, "DELETE FROM operacao_migration_tentativas WHERE migration = '140'");
  await sql(b, CONFIRMA140 + DOWN140());
  assert.deepEqual(await objetos140(b), {f: false, g: 0});
});

test('150 (D1) r2 fix 4: a transação do registro (pré, migration, pós) segura SHARE UPDATE EXCLUSIVE em bloqueios_agenda e configuracao_agenda e SHARE no regime até o COMMIT; DISABLE TRIGGER de outra sessão espera e, depois do COMMIT, o gatilho segue ligado e o pós passa; se o DISABLE ganhou antes, a 150 recusa sem mudança', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate140(b);
  const origem = await corposDe150(b);
  assert.deepEqual([origem.pred, origem.ativa, origem.helper], [H150.pred0, H150.ativa0, null]);
  const DESLIGA = 'ALTER TABLE bloqueios_agenda DISABLE TRIGGER bloqueios_agenda_062_unidade_trg';
  const tgenabled = async () => (await sql(b, "SELECT tgenabled FROM pg_trigger WHERE tgname = 'bloqueios_agenda_062_unidade_trg'")).rows[0].tgenabled;
  const naFilaPid = async pid => {
    for (let i = 0; i < 80; i++) {
      if ((await sql(b, "SELECT coalesce(bool_or(wait_event_type = 'Lock'), false) w FROM pg_stat_activity WHERE pid = $1", [pid])).rows[0].w === true) return;
      await new Promise(res => setTimeout(res, 25));
    }
    throw new Error('o corpo do registro (pid ' + pid + ') não entrou na fila da trava');
  };
  // (i) O DISABLE ganhou antes: sessão B desliga o gatilho (SHARE ROW EXCLUSIVE) entre o pré e a migration, sem COMMIT. A migration espera
  // no LOCK SHARE UPDATE EXCLUSIVE de bloqueios_agenda; com o COMMIT de B, a revalidação depois da trava vê o gatilho desligado e recusa.
  let bI;
  const vistosI = {};
  const rI = await rodar(b, ['--aplicar-150-autorizado', '--backup', BACKUP], {ganchos: {entrePrecheckEMigration: async ({id, db}) => {
    if (id !== '150') return;
    vistosI.pid = (await db.query('SELECT pg_backend_pid() p')).rows[0].p;
    bI = await apoio.conectar(P, b, 'kidmais-150-disable-antes');
    await bI.query('BEGIN'); await bI.query(DESLIGA);
    vistosI.solta = (async () => { await naFilaPid(vistosI.pid); vistosI.esperou = true; await bI.query('COMMIT'); })();
  }}});
  await vistosI.solta; await bI.end();
  assert.equal(vistosI.esperou, true, '(i) a migration esperou na trava de bloqueios_agenda');
  ok(rI, /CORPO 150 commit=NAO_COMMITADA fase=migration .*150: depois da trava, o gatilho bloqueios_agenda_062_unidade_trg de bloqueios_agenda está ausente, desligado ou com forma divergente[\s\S]*FALHA 150 tentativa=/, 2);
  const depoisI = await corposDe150(b);
  assert.deepEqual([depoisI.pred, depoisI.ativa, depoisI.helper, depoisI.opred, depoisI.oativa], [H150.pred0, H150.ativa0, null, origem.opred, origem.oativa], '(i) recusa sem mudança: corpos e OIDs de origem, helper ausente');
  assert.equal(await tgenabled(), 'D', '(i) o gatilho ficou como B deixou (desligado); a 150 não mexeu');
  await sql(b, 'ALTER TABLE bloqueios_agenda ENABLE TRIGGER bloqueios_agenda_062_unidade_trg');
  assert.deepEqual(await corposDe150(b), origem, '(i) gatilho religado: estado de origem completo');
  ok(await rodar(b, ['--arquivar-tentativa', '150', '--tentativa', uuidDe(rI, 'INICIADA'), '--motivo', 'DISABLE TRIGGER concorrente simulado no teste (fix 4)']), /ARQUIVADA/);
  // (ii) A 150 trava primeiro: antes do COMMIT do corpo (pós já passou na mesma transação), as travas estão concedidas a ESTE backend; o
  // DISABLE de B espera bloqueado por ele; depois do COMMIT, B prossegue, mas o gatilho segue ligado para as outras sessões e o pós passa.
  const vistos = {};
  let bII, desliga;
  const rII = await rodar(b, ['--aplicar-150-autorizado', '--backup', BACKUP], {ganchos: {
    entrePrecheckEMigration: async ({id, db}) => { if (id === '150') vistos.pidPre = (await db.query('SELECT pg_backend_pid() p')).rows[0].p; },
    antesDoCommitCorpo: async ({id, db}) => {
      if (id !== '150') return;
      vistos.pid = (await db.query('SELECT pg_backend_pid() p')).rows[0].p;
      vistos.travas = (await db.query(`SELECT c.relname || ':' || l.mode || ':' || l.granted::text t FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
          WHERE l.pid = pg_backend_pid() AND l.locktype = 'relation' AND c.relname IN ('bloqueios_agenda', 'configuracao_agenda', 'empresa_unidades_regime') ORDER BY 1`)).rows.map(r => r.t);
      vistos.helperNaTx = (await db.query("SELECT to_regprocedure('public.kidmais150_principal_ou_fora(uuid,uuid)') IS NOT NULL h")).rows[0].h;
      bII = await apoio.conectar(P, b, 'kidmais-150-disable');
      vistos.pidB = (await bII.query('SELECT pg_backend_pid() p')).rows[0].p;
      await bII.query('BEGIN');
      desliga = bII.query(DESLIGA).then(() => 'concedido', e => e.message);
      await esperaNaFila(b, 'kidmais-150-disable');
      vistos.bloqueadores = (await sql(b, 'SELECT pg_blocking_pids($1) p', [vistos.pidB])).rows[0].p;
      vistos.antesDoCommit = await tgenabled();
    },
  }});
  ok(rII, /APLICADA_POSTCHECK_PASS 150/);
  try {
    assert.equal(vistos.pid, vistos.pidPre, '(ii) pré, migration, pós e o gancho antes do COMMIT na mesma conexão do registro');
    for (const t of ['bloqueios_agenda:ShareUpdateExclusiveLock:true', 'configuracao_agenda:ShareUpdateExclusiveLock:true', 'empresa_unidades_regime:ShareLock:true'])
      assert.ok(vistos.travas.includes(t), '(ii) trava ' + t + ' concedida ao corpo antes do COMMIT: ' + vistos.travas);
    assert.equal(vistos.helperNaTx, true, '(ii) helper criado na mesma transação');
    assert.ok(vistos.bloqueadores.map(Number).includes(Number(vistos.pid)), '(ii) o DISABLE de B está bloqueado pelo corpo da 150: ' + vistos.bloqueadores);
    assert.equal(vistos.antesDoCommit, 'O', '(ii) gatilho ligado enquanto B espera');
    assert.equal(await desliga, 'concedido', '(ii) depois do COMMIT do corpo, o DISABLE de B prossegue (na transação aberta de B)');
    assert.equal(await tgenabled(), 'O', '(ii) depois do COMMIT: o gatilho segue ligado para as outras sessões');
    await sql(b, fs.readFileSync(path.join(raiz, 'database/checks/20261203_150_postcheck.sql'), 'utf8'));
  } finally { await bII?.query('ROLLBACK').catch(() => {}); await bII?.end().catch(() => {}); }
  assert.equal(await tgenabled(), 'O', '(ii) B desfeito: gatilho ligado');
  const inst = await corposDe150(b);
  assert.deepEqual([inst.pred, inst.ativa, inst.helper, inst.opred, inst.oativa, inst.gatilhos], [H150.pred, H150.ativa, H150.helper, origem.opred, origem.oativa, origem.gatilhos], '(ii) corpos novos, helper e gatilhos de origem');
  ok(await rodar(b, ['--conferir-150']), /JA_APLICADA_POSTCHECK_PASS 150/);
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

test('147 (Meta CAPI): exige 145 concluída, aplica pelo registro e recusa deriva nas chaves e nos predicados dos índices externos', {skip: pular}, async () => {
  const b = await comRegistro();
  for (const id of ['130', '131', '133', '134', '136']) {
    ok(await rodar(b, [`--aplicar-${id}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + id));
  }
  const aplicar147 = ['--aplicar-147-autorizado', '--backup', BACKUP];
  ok(await rodar(b, aplicar147), /ANTECESSORA_PENDENTE 145 sem linha/, 3);
  assert.equal((await sql(b, "SELECT to_regclass('public.meta_capi_eventos') t")).rows[0].t, null);
  const tentativas = async () => (await sql(b, "SELECT situacao FROM operacao_migration_tentativas WHERE migration = '147'")).rows;
  assert.deepEqual(await tentativas(), []);
  await assert.rejects(gen.aplicarNoCliente({query: () => assert.fail('não pode enviar SQL')}, {id: '147', raiz}), /ID_PELO_REGISTRO 147/);

  ok(await rodar(b, ['--aplicar-145-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 145/);
  ok(await rodar(b, aplicar147), /APLICADA_POSTCHECK_PASS 147/);
  ok(await rodar(b, aplicar147), /JA_APLICADA_POSTCHECK_PASS 147/);
  assert.deepEqual(await tentativas(), [{situacao: 'CONCLUIDA'}]);
  ok(await rodar(b, ['--conferir-147']), /POSTCHECK 147 PASS[\s\S]*JA_APLICADA_POSTCHECK_PASS 147/);
  ok(await rodar(b, ['--conferir-registro', '--ids', '145,147']), /POSTCHECK 145 PASS[\s\S]*POSTCHECK 147 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  assert.equal((await genConferir(b, '147')).resultado, 'JA_APLICADA_POSTCHECK_PASS');

  const pos = fs.readFileSync(path.join(raiz, 'database/checks/20261202_147_postcheck.sql'), 'utf8');
  const [evidencia] = (await sql(b, pos)).rows;
  assert.equal(evidencia.indices_externos_conferidos, true);
  assert.equal(evidencia.chave_fechamentos, true);

  const recriarVarredura = `DROP INDEX public.kidmais147_sinais_varredura;
    CREATE INDEX kidmais147_sinais_varredura ON public.pre_reserva_recebimentos (empresa_id, confirmado_em, end_to_end_id)
    WHERE garantia_ate IS`;
  await sql(b, `${recriarVarredura} NULL`);
  const derivaPredicado = await rodar(b, ['--conferir-147']);
  ok(derivaPredicado, /POSTCHECK 147 FALHOU indices_externos_conferidos/, 3);
  assert.doesNotMatch(derivaPredicado.texto, /POSTCHECK 147 PASS|JA_APLICADA_POSTCHECK_PASS 147/);
  await sql(b, `${recriarVarredura} NOT NULL`);
  ok(await rodar(b, ['--conferir-147']), /JA_APLICADA_POSTCHECK_PASS 147/);

  await sql(b, "DROP INDEX public.kidmais147_versoes_assinadas; CREATE INDEX kidmais147_versoes_assinadas ON public.contrato_versoes (contrato_id) WHERE status = 'ASSINADA'");
  ok(await rodar(b, ['--conferir-147']), /POSTCHECK 147 FALHOU.*indices_externos_conferidos/, 3);
});

const CHECKS148 = [['mcp_oauth_concessoes', 'mcp_oauth_concessoes_escopos_check'], ['mcp_oauth_pedidos', 'mcp_oauth_pedidos_escopos_check'],
  ['mcp_oauth_tokens', 'mcp_oauth_tokens_escopos_check'], ['oportunidades_acoes', 'oportunidades_acoes_rascunho_followup_check']];
const validados148 = async b => (await sql(b, 'SELECT conname, convalidated FROM pg_constraint WHERE conname = ANY($1::text[]) ORDER BY conname',
  [CHECKS148.map(([, c]) => c)])).rows.map(r => `${r.conname}:${r.convalidated}`);
const coluna148 = async b => (await sql(b, "SELECT count(*)::int n FROM pg_attribute WHERE attrelid = 'public.oportunidades_acoes'::regclass AND attname = 'rascunho_followup' AND NOT attisdropped")).rows[0].n;
const ROLLBACK148 = fase => fs.readFileSync(path.join(raiz, `database/rollback/20261202_148_mcp_followup_down_${fase}.sql`), 'utf8');
// --conferir-<id> com estado parcial: ESTADO_PARCIAL_REVISAR (código 1, revisar antes de qualquer passo).
const CODIGO_PARCIAL_CONFERIR = 1;
const ESCOPOS148 = "ARRAY['agenda:read','financeiro:read','conhecimento:read','clientes:read','oportunidades:read','oportunidades:write']";

test('148 (follow-up pelo MCP): segue a 150; aplica pelo registro com os CHECKs NOT VALID; conferência aceita validados ou não; VALIDATE fora do registro; deriva = parcial; genérico recusa aplicar; rollback em fases volta ao ausente', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate140(b);
  const aplicar148 = ['--aplicar-148-autorizado', '--backup', BACKUP];
  const tentativas = async () => (await sql(b, "SELECT situacao FROM operacao_migration_tentativas WHERE migration = '148' ORDER BY id")).rows.map(r => r.situacao);
  // P2-2 (Astra r1 do recorte de production, 05/12/2026): a 148 troca, com o MESMO nome, os 3 CHECKs que são as sentinelas da 126.
  // Com a 148 presente (validada ou não), a conferência da 126 usa a 148 como sucessora (postcheck dela) e a conferência de antecessoras
  // de production não aponta pendência; com a 148 tocada e não presente (deriva, fases 1 e 2 do rollback) recusa; sem a 148, a 126 é ela mesma.
  const conf126 = async () => { const r = await genConferir(b, '126'); return `${r.resultado}${r.checks?.vigente ? ' via ' + r.checks.vigente : ''}${r.motivo ? ' ' + r.motivo : ''}`; };
  const ca = require('./conferir-antecessoras.cjs');
  const ja = {resultado: 'JA_APLICADA_POSTCHECK_PASS', codigo: 0, saida: {resultado: 'JA_APLICADA_POSTCHECK_PASS'}};
  const antecessoras = () => ca.conferir({ambiente: 'production', env: {}, deps: {conferencias: Object.fromEntries(ca.IDS.map(id =>
    [id, id === '126' ? () => genConferir(b, '126') : async () => ja]))}});
  const antecessorasOk = async () => { const a = await antecessoras(); assert.equal(a.codigo, 0, a.linhas.join(' | ')); assert.ok(a.linhas.includes('126 JA_APLICADA_POSTCHECK_PASS')); };
  assert.equal(await conf126(), 'JA_APLICADA_POSTCHECK_PASS', 'antes da 148, a 126 confere por ela mesma');
  await antecessorasOk();
  // Antecessora 150: sem linha = pendente (3), sem DDL nem reserva.
  ok(await rodar(b, aplicar148), /ANTECESSORA_PENDENTE 150 sem linha/, 3);
  assert.equal(await coluna148(b), 0, 'antecessora pendente: nenhuma DDL');
  assert.deepEqual(await tentativas(), []);
  ok(await rodar(b, ['--conferir-148']), /PRONTA_PARA_APLICAR 148/);
  await assert.rejects(gen.aplicarNoCliente({query: () => assert.fail('não pode enviar SQL')}, {id: '148', raiz}), /ID_PELO_REGISTRO 148/);
  ok(await rodar(b, ['--aplicar-150-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 150/);
  // Prontidão: um CHECK de escopos da 126 ausente ou alterado (os outros dois corretos) não é PRONTA_PARA_APLICAR; aplicar recusa
  // antes da reserva e sem DDL. Devolvida a definição da 126, volta a ficar pronta.
  const DEF126 = "CHECK (cardinality(escopos) BETWEEN 1 AND 4 AND escopos <@ ARRAY['agenda:read','financeiro:read','conhecimento:read','clientes:read'])";
  for (const deriva of ['DROP CONSTRAINT mcp_oauth_pedidos_escopos_check',
    "DROP CONSTRAINT mcp_oauth_pedidos_escopos_check, ADD CONSTRAINT mcp_oauth_pedidos_escopos_check CHECK (cardinality(escopos) BETWEEN 1 AND 5)"]) {
    await sql(b, 'ALTER TABLE public.mcp_oauth_pedidos ' + deriva);
    const c = await rodar(b, ['--conferir-148']);
    ok(c, /ESTADO_PARCIAL_REVISAR 148 origem fora do formato mcp_oauth_pedidos_escopos_check/, CODIGO_PARCIAL_CONFERIR);
    assert.doesNotMatch(c.texto, /PRONTA_PARA_APLICAR/);
    ok(await rodar(b, aplicar148), /ESTADO_PARCIAL_REVISAR 148 origem fora do formato mcp_oauth_pedidos_escopos_check/, 1);
    assert.equal(await coluna148(b), 0);
    assert.deepEqual(await tentativas(), []);
    assert.equal((await genConferir(b, '148')).resultado, 'RECUSARIA');
    await sql(b, `ALTER TABLE public.mcp_oauth_pedidos DROP CONSTRAINT IF EXISTS mcp_oauth_pedidos_escopos_check, ADD CONSTRAINT mcp_oauth_pedidos_escopos_check ${DEF126}`);
    ok(await rodar(b, ['--conferir-148']), /PRONTA_PARA_APLICAR 148/);
  }
  // Aplica: os 4 CHECKs ficam NOT VALID (o registro não valida nada) e a migration está presente e conferida.
  const r148 = await rodar(b, aplicar148);
  ok(r148, /APLICADA_POSTCHECK_PASS 148/);
  assert.doesNotMatch(r148.texto, /PRIVILEGIO_INSUFICIENTE/);
  assert.equal(await coluna148(b), 1);
  assert.deepEqual(await validados148(b), CHECKS148.map(([, c]) => c + ':false').sort());
  ok(await rodar(b, aplicar148), /JA_APLICADA_POSTCHECK_PASS 148/);
  ok(await rodar(b, ['--conferir-148']), /JA_APLICADA_POSTCHECK_PASS 148/);
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 148 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  assert.equal((await genConferir(b, '148')).resultado, 'JA_APLICADA_POSTCHECK_PASS');
  assert.equal(await conf126(), 'JA_APLICADA_POSTCHECK_PASS via 148', 'depois da 148 (NOT VALID), a 126 confere pela sucessora');
  await antecessorasOk();
  // O VALIDATE é passo separado e opcional (comandos do cabeçalho da migration), fora do registro: depois dele continua presente e PASS.
  for (const [t, c] of CHECKS148) await sql(b, `ALTER TABLE public.${t} VALIDATE CONSTRAINT ${c}`);
  assert.deepEqual(await validados148(b), CHECKS148.map(([, c]) => c + ':true').sort());
  ok(await rodar(b, ['--conferir-148']), /JA_APLICADA_POSTCHECK_PASS 148/);
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 148 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  assert.equal((await genConferir(b, '148')).resultado, 'JA_APLICADA_POSTCHECK_PASS');
  assert.deepEqual(await tentativas(), ['CONCLUIDA'], 'o VALIDATE não cria tentativa');
  assert.equal(await conf126(), 'JA_APLICADA_POSTCHECK_PASS via 148', 'depois do VALIDATE, a 126 confere pela sucessora');
  await antecessorasOk();
  // Deriva: um CHECK de escopos com outra expressão = parcial; aplicar recusa antes da reserva.
  await sql(b, 'ALTER TABLE public.mcp_oauth_tokens DROP CONSTRAINT mcp_oauth_tokens_escopos_check, ADD CONSTRAINT mcp_oauth_tokens_escopos_check CHECK (cardinality(escopos) BETWEEN 1 AND 7) NOT VALID');
  ok(await rodar(b, aplicar148), /ESTADO_PARCIAL_REVISAR 148 falta mcp_oauth_tokens_escopos_check/, 1);
  assert.notEqual((await rodar(b, ['--conferir-registro'])).codigo, 0);
  assert.match(await conf126(), /^RECUSARIA SUCESSORA_PARCIAL 148 \(falta mcp_oauth_tokens_escopos_check\)/, 'deriva na 148: a 126 recusa');
  await sql(b, `ALTER TABLE public.mcp_oauth_tokens DROP CONSTRAINT mcp_oauth_tokens_escopos_check, ADD CONSTRAINT mcp_oauth_tokens_escopos_check CHECK (cardinality(escopos) BETWEEN 1 AND 6 AND escopos <@ ${ESCOPOS148}) NOT VALID`);
  ok(await rodar(b, ['--conferir-148']), /JA_APLICADA_POSTCHECK_PASS 148/);
  assert.deepEqual(await tentativas(), ['CONCLUIDA']);
  // Rollback em fases. Depois da fase 1 os CHECKs da 148 continuam, mas os auxiliares já barram rascunho e escopos novos: parcial,
  // nunca PASS. A fase 2 interrompida (só parte validada) segue parcial. O _down_desistir tira os auxiliares e devolve o PASS.
  const parcialRollback = /ESTADO_PARCIAL_REVISAR 148 sobra mcp_oauth_pedidos_escopos_126_check, sobra mcp_oauth_concessoes_escopos_126_check, sobra mcp_oauth_tokens_escopos_126_check, sobra oportunidades_acoes_rascunho_vazio_check/;
  await sql(b, ROLLBACK148('1_restricoes'));
  const f1 = await rodar(b, ['--conferir-148']);
  ok(f1, parcialRollback, CODIGO_PARCIAL_CONFERIR);
  assert.doesNotMatch(f1.texto, /JA_APLICADA_POSTCHECK_PASS 148/);
  assert.notEqual((await rodar(b, ['--conferir-registro'])).codigo, 0);
  assert.equal((await genConferir(b, '148')).resultado, 'RECUSARIA');
  assert.match(await conf126(), /^RECUSARIA SUCESSORA_PARCIAL 148 \(sobra mcp_oauth_pedidos_escopos_126_check/, 'fase 1 do rollback: a 126 recusa');
  const pend = await antecessoras();
  assert.equal(pend.codigo, 3); assert.deepEqual(pend.pendentes, ['126']);
  const validar = ROLLBACK148('2_validar').split('\n').filter(l => /^ALTER TABLE/.test(l));
  assert.equal(validar.length, 4);
  await sql(b, validar[0]);
  ok(await rodar(b, ['--conferir-148']), parcialRollback, CODIGO_PARCIAL_CONFERIR);
  assert.match(await conf126(), /^RECUSARIA SUCESSORA_PARCIAL 148/, 'fase 2 interrompida: a 126 recusa');
  await sql(b, ROLLBACK148('desistir'));
  ok(await rodar(b, ['--conferir-148']), /JA_APLICADA_POSTCHECK_PASS 148/);
  assert.equal(await conf126(), 'JA_APLICADA_POSTCHECK_PASS via 148', 'depois do _down_desistir, de novo pela sucessora');
  ok(await rodar(b, ['--conferir-registro']), /POSTCHECK 148 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  assert.equal(await coluna148(b), 1);
  // Rollback inteiro: a 3 tira a coluna e devolve o estado da 126 (ausente). Com a tentativa ainda CONCLUIDA, o registro acusa a
  // divergência (3): arquivar a tentativa é decisão registrada no vault.
  await sql(b, ROLLBACK148('1_restricoes'));
  await sql(b, ROLLBACK148('2_validar'));
  ok(await rodar(b, ['--conferir-148']), parcialRollback, CODIGO_PARCIAL_CONFERIR);
  assert.match(await conf126(), /^RECUSARIA SUCESSORA_PARCIAL 148/, 'fases 1 e 2 completas, sem a 3: a 126 recusa');
  await sql(b, ROLLBACK148('3_troca'));
  assert.equal(await coluna148(b), 0);
  ok(await rodar(b, ['--conferir-148']), /DIVERGENCIA_REGISTRO_ESTADO/, 3);
  assert.equal(await conf126(), 'JA_APLICADA_POSTCHECK_PASS', 'sem a 148, a 126 volta a conferir por ela mesma');
  await antecessorasOk();
  assert.equal((await genConferir(b, '148')).resultado, 'PRONTA_PARA_APLICAR');
});

test('151 (fechamento negociado, dados): segue a 148; aplica pelo registro; repetido = 0; genérico recusa aplicar; deriva = parcial; rollback recusa com tentativa ativa', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate140(b);
  const aplicar151 = ['--aplicar-151-autorizado', '--backup', BACKUP];
  const tentativas = async () => (await sql(b, "SELECT situacao FROM operacao_migration_tentativas WHERE migration = '151' ORDER BY id")).rows.map(r => r.situacao);
  const propostas = async () => (await sql(b, "SELECT to_regclass('public.propostas_fechamento')::text t")).rows[0].t;
  // Antecessora 148: sem linha = pendente (3), sem DDL nem reserva.
  ok(await rodar(b, aplicar151), /ANTECESSORA_PENDENTE 148 sem linha/, 3);
  assert.equal(await propostas(), null, 'antecessora pendente: nenhuma DDL');
  assert.deepEqual(await tentativas(), []);
  await assert.rejects(gen.aplicarNoCliente({query: () => assert.fail('não pode enviar SQL')}, {id: '151', raiz}), /ID_PELO_REGISTRO 151/);
  for (const id of ['145', '147', '150', '148']) ok(await rodar(b, [`--aplicar-${id}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + id));
  ok(await rodar(b, ['--conferir-151']), /PRONTA_PARA_APLICAR 151/);
  const r151 = await rodar(b, aplicar151);
  ok(r151, /APLICADA_POSTCHECK_PASS 151/);
  assert.doesNotMatch(r151.texto, /PRIVILEGIO_INSUFICIENTE/);
  assert.equal(await propostas(), 'propostas_fechamento');
  ok(await rodar(b, aplicar151), /JA_APLICADA_POSTCHECK_PASS 151/);
  ok(await rodar(b, ['--conferir-registro', '--ids', '147,148,151']), /POSTCHECK 147 PASS[\s\S]*POSTCHECK 148 PASS[\s\S]*POSTCHECK 151 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  assert.equal((await genConferir(b, '151')).resultado, 'JA_APLICADA_POSTCHECK_PASS');
  assert.deepEqual(await tentativas(), ['CONCLUIDA']);
  // Deriva: sem a restrição da fotografia = parcial; aplicar recusa antes da reserva.
  await sql(b, 'ALTER TABLE public.fechamento_pacote_snapshots DROP CONSTRAINT kidmais151_fotografia_base_preco');
  ok(await rodar(b, aplicar151), /ESTADO_PARCIAL_REVISAR 151 falta kidmais151_fotografia_base_preco/, 1);
  await sql(b, "ALTER TABLE public.fechamento_pacote_snapshots ADD CONSTRAINT kidmais151_fotografia_base_preco CHECK (base_preco IN ('TABELA', 'NEGOCIADA'))");
  ok(await rodar(b, ['--conferir-151']), /JA_APLICADA_POSTCHECK_PASS 151/);
  // Rollback: com a tentativa CONCLUIDA no registro, o down recusa e nada muda (a volta ao ausente é testada sem registro na suíte
  // lib/fechamentos/migration-151.postgres.test.ts).
  const down = fs.readFileSync(path.join(raiz, 'database/rollback/20261205_151_fechamento_negociado_down.sql'), 'utf8');
  await assert.rejects(sql(b, "SET kidmais.rollback_151 = 'remover-propostas-vazias';\n" + down), /tentativa ativa no registro/);
  assert.equal(await propostas(), 'propostas_fechamento');
  ok(await rodar(b, ['--conferir-151']), /JA_APLICADA_POSTCHECK_PASS 151/);
});

test('152: exige a 151, aceita fbc somente para Lead e recusa deriva do CHECK', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate140(b);
  const aplicar152 = ['--aplicar-152-autorizado', '--backup', BACKUP];
  ok(await rodar(b, aplicar152), /ANTECESSORA_PENDENTE 151 sem linha/, 3);
  for (const id of ['145', '147', '150', '148', '151', '152']) {
    ok(await rodar(b, [`--aplicar-${id}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + id));
  }
  await sql(b, lerMig('152'));
  ok(await rodar(b, aplicar152), /JA_APLICADA_POSTCHECK_PASS 152/);
  ok(await rodar(b, ['--conferir-registro', '--ids', '147,151,152']), /POSTCHECK 147 PASS[\s\S]*POSTCHECK 151 PASS[\s\S]*POSTCHECK 152 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);

  const c = await apoio.conectar(P, b);
  try {
    // Copia os CHECKs sem as FKs para testar só o formato e o tipo do evento.
    await c.query('CREATE TEMP TABLE eventos_teste (LIKE public.meta_capi_eventos INCLUDING CONSTRAINTS INCLUDING DEFAULTS)');
    const id = '11111111-1111-4111-8111-111111111111';
    const inserir = (evento, prefixo, fbc) => c.query(`
      INSERT INTO eventos_teste (empresa_id, fechamento_id, ativacao, evento, event_id, ocorrido_em, hashes_lead, fbc)
      VALUES ($1, $1, 1, $2, $3, now(), $4, $5)`,
    [id, evento, prefixo + '-' + id, evento === 'Lead' ? {} : null, fbc]);
    const fbc = 'fb.1.1764633600000.' + 'a'.repeat(500);
    for (const [evento, prefixo, valor] of [
      ['SinalConfirmado', 'sinal', fbc], ['Purchase', 'purchase', fbc],
      ['Lead', 'lead', 'fb.1.1764633600000.a!'], ['Lead', 'lead', fbc + 'a'],
      ['Lead', 'lead', fbc + '\n'], ['Lead', 'lead', 'fb.1.123456789.clique'],
    ]) {
      await assert.rejects(inserir(evento, prefixo, valor), {code: '23514', constraint: 'kidmais152_fbc_lead'});
    }
    await inserir('Lead', 'lead', fbc);
    await inserir('SinalConfirmado', 'sinal', null);
    await inserir('Purchase', 'purchase', null);
  } finally {
    await c.end();
  }
  const down = fs.readFileSync(path.join(raiz, 'database/rollback/20261206_152_meta_capi_fbc_down.sql'), 'utf8');
  await assert.rejects(sql(b, "SET kidmais.rollback_152 = 'remover-fbc-vazio';\n" + down), /tentativa ativa no registro/);
  await sql(b, 'ALTER TABLE public.meta_capi_eventos DROP CONSTRAINT kidmais152_fbc_lead');
  ok(await rodar(b, aplicar152), /ESTADO_PARCIAL_REVISAR 152 falta kidmais152_fbc_lead/, 1);
});

test('153: exige a 152, instala a tabela de promoções e o down recusa com a tentativa ativa', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate140(b);
  const aplicar153 = ['--aplicar-153-autorizado', '--backup', BACKUP];
  ok(await rodar(b, aplicar153), /ANTECESSORA_PENDENTE 152 sem linha/, 3);
  for (const id of ['145', '147', '150', '148', '151', '152', '153']) {
    ok(await rodar(b, [`--aplicar-${id}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + id));
  }
  ok(await rodar(b, aplicar153), /JA_APLICADA_POSTCHECK_PASS 153/);
  ok(await rodar(b, ['--conferir-registro', '--ids', '152,153']), /POSTCHECK 152 PASS[\s\S]*POSTCHECK 153 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  const down = fs.readFileSync(path.join(raiz, 'database/rollback/20261207_153_promocoes_pagamento_down.sql'), 'utf8');
  await assert.rejects(sql(b, "SET kidmais.rollback_153 = 'remover-promocoes-vazias';\n" + down), /tentativa ativa no registro/);
  await sql(b, 'ALTER TABLE public.empresa_promocoes_pagamento DISABLE TRIGGER kidmais153_sem_sobreposicao');
  // Gatilho desligado com a linha CONCLUIDA: postcheck falha e o registro diverge do estado (3, como as demais divergências).
  ok(await rodar(b, ['--conferir-153']), /POSTCHECK 153 FALHOU 153: gatilho kidmais153_sem_sobreposicao[\s\S]*DIVERGENCIA_REGISTRO_ESTADO/, 3);
});

test('154: exige a 153; aplica e repete; 153 vigente pela 154 no registro e no genérico; 154 parcial = SUCESSORA_PARCIAL; down recusa com a tentativa ativa', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate140(b);
  const aplicar154 = ['--aplicar-154-autorizado', '--backup', BACKUP];
  for (const id of ['145', '147', '150', '148', '151', '152']) {
    ok(await rodar(b, [`--aplicar-${id}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + id));
  }
  ok(await rodar(b, aplicar154), /ANTECESSORA_PENDENTE 153 sem linha/, 3);
  ok(await rodar(b, ['--aplicar-153-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 153/);
  // Antes da 154: a 153 pelo próprio arquivo.
  ok(await rodar(b, ['--conferir-registro', '--ids', '153,154']), /POSTCHECK 153 PASS\n[\s\S]*ESTADO 154 ausente[\s\S]*DIAGNOSTICO_CODIGO 0/);
  const r154 = await rodar(b, aplicar154);
  ok(r154, /APLICADA_POSTCHECK_PASS 154/);
  assert.doesNotMatch(r154.texto, /PRIVILEGIO_INSUFICIENTE/);
  // Repetida: a antecessora 153 continua presente (a função dela, removida pela 154, não é sentinela) e é conferida pela 154.
  ok(await rodar(b, aplicar154), /JA_APLICADA_POSTCHECK_PASS 154/);
  ok(await rodar(b, ['--conferir-154']), /JA_APLICADA_POSTCHECK_PASS 154/);
  ok(await rodar(b, ['--conferir-153']), /POSTCHECK 153 PASS \(vigente 154\)[\s\S]*JA_APLICADA_POSTCHECK_PASS 153/);
  ok(await rodar(b, ['--conferir-registro', '--ids', '153,154']), /POSTCHECK 153 PASS \(vigente 154\)[\s\S]*POSTCHECK 154 PASS\n[\s\S]*DIAGNOSTICO_CODIGO 0/);
  for (const [id, via] of [['153', '154'], ['154', undefined]]) {
    const g = await genConferir(b, id);
    assert.equal(g.resultado, 'JA_APLICADA_POSTCHECK_PASS', id + ' ' + JSON.stringify(g)); assert.equal(g.checks.vigente, via, id);
  }
  // Sem a evidência vigente, o pós congelado da 153 reprovaria com a 154 presente.
  await assert.rejects(sql(b, fs.readFileSync(path.join(raiz, 'database/checks/20261207_153_postcheck.sql'), 'utf8')), /153/);
  const down = fs.readFileSync(path.join(raiz, 'database/rollback/20261208_154_promocoes_pacote_down.sql'), 'utf8');
  await assert.rejects(sql(b, "SET kidmais.rollback_154 = 'remover-promocoes-pacote-vazias';\n" + down), /tentativa ativa no registro/);
  // 154 parcial (um CHECK novo removido): a 153 não pode ser conferida, nem pelo registro nem pelo genérico.
  await sql(b, 'ALTER TABLE public.empresa_promocoes_pagamento DROP CONSTRAINT kidmais154_dias');
  ok(await rodar(b, ['--conferir-153']), /POSTCHECK 153 FALHOU SUCESSORA_PARCIAL 154/, 3);
  const g = await genConferir(b, '153');
  assert.equal(g.resultado, 'RECUSARIA'); assert.match(g.motivo, /SUCESSORA_PARCIAL 154/);
  const d = await rodar(b, ['--conferir-registro', '--ids', '153,154']);
  assert.match(d.texto, /ESTADO 154 parcial falta kidmais154_dias/); assert.notEqual(d.codigo, 0);
  // Astra r1 P2: sob a 154, duas promoções antigas (só Pix/cartão) ativas da mesma empresa podem cruzar o período; a 153 proíbe.
  // O down recusa sob o ACCESS EXCLUSIVE, antes de trocar o gatilho. Sem o registro (banco descartável) para chegar à conferência.
  await sql(b, 'DROP TABLE public.operacao_migration_tentativas CASCADE');
  const e = require('node:crypto').randomUUID();
  await sql(b, "INSERT INTO empresas (id, codigo, nome, status) VALUES ($1::uuid, 'e154-down', 'Empresa 154', 'PROVISIONAMENTO')", [e]);
  for (const nome of ['Pix Natal', 'Pix Ano Novo']) {
    await sql(b, `INSERT INTO public.empresa_promocoes_pagamento (empresa_id, nome, inicio, fim, pix_avista_percentual, pix_parcelado_percentual, cartao_percentual)
      VALUES ($1::uuid, $2, DATE '2026-12-20', DATE '2027-01-05', 5, 0, 0)`, [e, nome]);
  }
  await assert.rejects(sql(b, "SET kidmais.rollback_154 = 'remover-promocoes-pacote-vazias';\n" + down), /cruzando o período/);
  assert.equal((await sql(b, "SELECT to_regprocedure('public.kidmais154_promocao_sem_sobreposicao()') IS NOT NULL f")).rows[0].f, true, 'nada mudou');
});

// Recorte de production (10/12/2026, Astra r1 P3): a sequência real de production no mesmo catálogo, pelo registro.
test('ordem de production 152 → 146 → 153 → 154 → 155 no mesmo banco: todas aplicam e a conferência conjunta passa', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate140(b);
  for (const id of ['145', '147', '150', '148', '151', '152', '146', '153', '154', '155']) {
    ok(await rodar(b, [`--aplicar-${id}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + id));
  }
  ok(await rodar(b, ['--conferir-registro', '--ids', '152,146,153,154,155']),
    /POSTCHECK 152 PASS[\s\S]*POSTCHECK 146 PASS[\s\S]*POSTCHECK 153 PASS \(vigente 154\)[\s\S]*POSTCHECK 154 PASS\n[\s\S]*POSTCHECK 155 PASS\n[\s\S]*DIAGNOSTICO_CODIGO 0/);
});

test('156 (área da família, várias festas): exige a 154; aplica pelo registro sem PRIVILEGIO_INSUFICIENTE e repete; 123 e 125 seguem PASS pelos próprios pós; genérico confere; parcial; down recusa com a tentativa ativa', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate140(b);
  const aplicar156 = ['--aplicar-156-autorizado', '--backup', BACKUP];
  for (const id of ['145', '147', '150', '148', '151', '152', '153']) {
    ok(await rodar(b, [`--aplicar-${id}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + id));
  }
  // Antecessora 154 sem linha = pendente (3), sem DDL.
  ok(await rodar(b, aplicar156), /ANTECESSORA_PENDENTE 154 sem linha/, 3);
  const origem = async () => (await sql(b, "SELECT count(*)::int n FROM information_schema.columns WHERE table_name = 'area_familia_sessoes' AND column_name = 'origem_sessao_id'")).rows[0].n;
  assert.equal(await origem(), 0, 'antecessora pendente: nenhuma DDL');
  ok(await rodar(b, ['--aplicar-154-autorizado', '--backup', BACKUP]), /APLICADA_POSTCHECK_PASS 154/);
  ok(await rodar(b, ['--conferir-registro', '--ids', '154,156']), /POSTCHECK 154 PASS\n[\s\S]*ESTADO 156 ausente[\s\S]*DIAGNOSTICO_CODIGO 0/);
  const r156 = await rodar(b, aplicar156);
  ok(r156, /APLICADA_POSTCHECK_PASS 156/);
  assert.doesNotMatch(r156.texto, /PRIVILEGIO_INSUFICIENTE/);
  assert.equal(await origem(), 1);
  ok(await rodar(b, aplicar156), /JA_APLICADA_POSTCHECK_PASS 156/);
  ok(await rodar(b, ['--conferir-156']), /JA_APLICADA_POSTCHECK_PASS 156/);
  ok(await rodar(b, ['--conferir-registro', '--ids', '154,156']), /POSTCHECK 154 PASS\n[\s\S]*POSTCHECK 156 PASS\n[\s\S]*DIAGNOSTICO_CODIGO 0/);
  const g = await genConferir(b, '156');
  assert.equal(g.resultado, 'JA_APLICADA_POSTCHECK_PASS', JSON.stringify(g));
  // A 156 troca o CHECK de motivos, o gatilho de prova e o corpo da validação de pessoas da 123: os pós congelados da 123 e da
  // 125 não fixam nada disso e continuam passando com a 156 presente (por isso não há sucessora de postcheck).
  for (const arq of ['database/checks/20261114_123_postcheck.sql', 'database/checks/20261115_125_postcheck.sql']) {
    await sql(b, fs.readFileSync(path.join(raiz, arq), 'utf8'));
  }
  for (const id of ['123', '125']) {
    const gid = await genConferir(b, id);
    assert.equal(gid.resultado, 'JA_APLICADA_POSTCHECK_PASS', id + ' ' + JSON.stringify(gid));
  }
  const down = fs.readFileSync(path.join(raiz, 'database/rollback/20261208_156_area_familia_varias_festas_down.sql'), 'utf8');
  await assert.rejects(sql(b, "SET kidmais.rollback_156 = 'remover-varias-festas-vazias';\n" + down), /tentativa ativa no registro/);
  assert.equal(await origem(), 1, 'down recusado: nada mudou');
  // 156 parcial (o CHECK de prova removido): estado parcial no registro, postcheck falha.
  await sql(b, 'ALTER TABLE public.area_familia_sessoes DROP CONSTRAINT kidmais156_sessoes_prova_check');
  const d = await rodar(b, ['--conferir-registro', '--ids', '154,156']);
  assert.match(d.texto, /ESTADO 156 parcial falta kidmais156_sessoes_prova_check/); assert.notEqual(d.codigo, 0);
  assert.equal((await genConferir(b, '156')).resultado === 'JA_APLICADA_POSTCHECK_PASS', false);
});

test('146 (reserva ao liberar, F4a): exige a 150; aplica pelo registro; 131, 133, 139 e 150 vigentes pela 146 (por objeto); CONTROLE_146 LIGADA e SUSPENSA = PASS; sem a linha = FALHOU; INSERT duplicado recusado; 146 parcial = SUCESSORA_PARCIAL; deriva na 131 e na 150 ainda reprova; genérico recusa aplicar; down recusa com tentativa ativa', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate140(b);
  const aplicar146 = ['--aplicar-146-autorizado', '--backup', BACKUP];
  const reserva = async () => (await sql(b, "SELECT to_regclass('public.contrato_reservas_horario')::text t")).rows[0].t;
  // Antecessora 150: sem linha = pendente (3), sem DDL.
  ok(await rodar(b, aplicar146), /ANTECESSORA_PENDENTE 150 sem linha/, 3);
  assert.equal(await reserva(), null, 'antecessora pendente: nenhuma DDL');
  await assert.rejects(gen.aplicarNoCliente({query: () => assert.fail('não pode enviar SQL')}, {id: '146', raiz}), /ID_PELO_REGISTRO 146/);
  for (const id of ['145', '147', '150', '148', '151', '152']) ok(await rodar(b, [`--aplicar-${id}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + id));
  // Sem a 146: 133 pela 139, 139 pela 150, 131 e 150 pelo histórico.
  ok(await rodar(b, ['--conferir-registro', '--ids', '131,133,139,150']), /POSTCHECK 131 PASS\n[\s\S]*POSTCHECK 133 PASS \(vigente 139\)[\s\S]*POSTCHECK 139 PASS \(vigente 150\)[\s\S]*POSTCHECK 150 PASS\n[\s\S]*DIAGNOSTICO_CODIGO 0/);
  ok(await rodar(b, ['--conferir-146']), /PRONTA_PARA_APLICAR 146/);
  const r146 = await rodar(b, aplicar146);
  ok(r146, /APLICADA_POSTCHECK_PASS 146/);
  assert.doesNotMatch(r146.texto, /PRIVILEGIO_INSUFICIENTE/);
  assert.match(r146.texto, /CONTROLE_146 criacao=LIGADA/);
  assert.equal(await reserva(), 'contrato_reservas_horario');
  ok(await rodar(b, aplicar146), /JA_APLICADA_POSTCHECK_PASS 146/);
  // Evidência vigente por objeto: as quatro antigas passam pelos blocos da 146 (a 139 também pelo da 150), no registro e no genérico.
  ok(await rodar(b, ['--conferir-registro', '--ids', '131,133,139,150,146']), /POSTCHECK 131 PASS \(vigente 146\)[\s\S]*POSTCHECK 133 PASS \(vigente 146\)[\s\S]*POSTCHECK 139 PASS \(vigente 146,150\)[\s\S]*POSTCHECK 150 PASS \(vigente 146\)[\s\S]*POSTCHECK 146 PASS\n[\s\S]*CONTROLE_146 criacao=LIGADA[\s\S]*DIAGNOSTICO_CODIGO 0/);
  for (const [id, via] of [['131', '146'], ['133', '146'], ['139', '146,150'], ['150', '146'], ['146', undefined]]) {
    const g = await genConferir(b, id);
    assert.equal(g.resultado, 'JA_APLICADA_POSTCHECK_PASS', id + ' ' + JSON.stringify(g)); assert.equal(g.checks.vigente, via, id);
  }
  // Os postchecks históricos (congelados) da 131 e da 150 reprovariam com a 146 presente: por isso a evidência por objeto.
  for (const a of ['20261120_131', '20261203_150']) await assert.rejects(sql(b, fs.readFileSync(path.join(raiz, `database/checks/${a}_postcheck.sql`), 'utf8')));
  // Deriva fora das funções encadeadas continua reprovando: gatilho da 131 desligado; corpo da 150 (unidade_ativa) derivado.
  await sql(b, 'ALTER TABLE public.pre_reserva_aceites DISABLE TRIGGER a131_config_antes_do_aceite');
  ok(await rodar(b, ['--conferir-131']), /POSTCHECK 131 FALHOU/, 3);
  await sql(b, 'ALTER TABLE public.pre_reserva_aceites ENABLE TRIGGER a131_config_antes_do_aceite');
  ok(await rodar(b, ['--conferir-131']), /POSTCHECK 131 PASS \(vigente 146\)/);
  const ativa = await defDe(b, F150.ativa);
  await sql(b, comDeriva(ativa));
  ok(await rodar(b, ['--conferir-150']), /ESTADO_PARCIAL_REVISAR 150 falta corpo 150 de kidmais062_unidade_ativa/, 1);
  await sql(b, ativa);
  ok(await rodar(b, ['--conferir-150']), /POSTCHECK 150 PASS \(vigente 146\)/);
  // Controle (21.16.4): SUSPENSA = PASS com o fato; sem a linha = FALHOU; INSERT duplicado recusado.
  await sql(b, "UPDATE public.contrato_reservas_controle SET criacao_suspensa_em = '2026-12-07T12:00:00Z' WHERE id");
  ok(await rodar(b, ['--conferir-146']), /POSTCHECK 146 PASS\n[\s\S]*CONTROLE_146 criacao=SUSPENSA desde 2026-12-07T12:00:00Z[\s\S]*JA_APLICADA_POSTCHECK_PASS 146/);
  await assert.rejects(sql(b, 'INSERT INTO public.contrato_reservas_controle (id) VALUES (true)'), /duplicate key|duplicada/);
  await assert.rejects(sql(b, 'INSERT INTO public.contrato_reservas_controle (id) VALUES (false)'), /kidmais146_controle_unica/);
  await sql(b, 'DELETE FROM public.contrato_reservas_controle');
  ok(await rodar(b, ['--conferir-146']), /POSTCHECK 146 FALHOU [\s\S]*linha de controle ausente ou duplicada/, 3);
  await sql(b, 'INSERT INTO public.contrato_reservas_controle (id) VALUES (true)');
  ok(await rodar(b, ['--conferir-146']), /CONTROLE_146 criacao=LIGADA/);
  // 146 parcial (um corpo de ocupação derivado): as quatro antigas não podem ser conferidas; a 146 sai parcial.
  const def094 = await defDe(b, 'kidmais094_ocupacoes(date,date)');
  await sql(b, comDeriva(def094));
  for (const id of ['131', '133', '139', '150']) ok(await rodar(b, [`--conferir-${id}`]), new RegExp(`POSTCHECK ${id} FALHOU SUCESSORA_PARCIAL 146`), 3);
  for (const id of ['131', '150']) { const g = await genConferir(b, id); assert.equal(g.resultado, 'RECUSARIA', id); assert.match(g.motivo, /SUCESSORA_PARCIAL 146/); }
  await sql(b, def094);
  ok(await rodar(b, ['--conferir-registro', '--ids', '131,133,139,150,146']), /DIAGNOSTICO_CODIGO 0/);
  // Rollback: com a tentativa CONCLUIDA no registro, o down recusa e nada muda (o ciclo down/up sem registro fica na suíte da 146).
  const down = fs.readFileSync(path.join(raiz, 'database/rollback/20261207_146_reserva_ao_liberar_down.sql'), 'utf8');
  await assert.rejects(sql(b, "SET kidmais.rollback_146 = 'descartar-reservas';\n" + down), /tentativa ativa no registro/);
  assert.equal(await reserva(), 'contrato_reservas_horario');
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

test('155: exige a 146, instala a tabela dos sites da página embutida e o down recusa com a tentativa ativa', {skip: pular}, async () => {
  const b = await comRegistro();
  await ate140(b);
  const aplicar155 = ['--aplicar-155-autorizado', '--backup', BACKUP];
  ok(await rodar(b, aplicar155), /ANTECESSORA_PENDENTE 146 sem linha/, 3);
  assert.equal((await sql(b, "SELECT to_regclass('public.pagina_embutida_origens')::text t")).rows[0].t, null, 'antecessora pendente: nenhuma DDL');
  for (const id of ['145', '147', '150', '148', '151', '152', '153', '146', '155']) {
    ok(await rodar(b, [`--aplicar-${id}-autorizado`, '--backup', BACKUP]), new RegExp('APLICADA_POSTCHECK_PASS ' + id));
  }
  ok(await rodar(b, aplicar155), /JA_APLICADA_POSTCHECK_PASS 155/);
  ok(await rodar(b, ['--conferir-registro', '--ids', '146,155']), /POSTCHECK 146 PASS[\s\S]*POSTCHECK 155 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  // Até 3 por empresa e a mesma origem uma vez; só https (http só localhost) e sem caminho.
  const e = (await sql(b, "INSERT INTO public.empresas (codigo, nome, status) VALUES ('buffet-155', 'Buffet 155', 'PROVISIONAMENTO') RETURNING id")).rows[0].id;
  const inserir = (pos, origem) => sql(b, 'INSERT INTO public.pagina_embutida_origens (empresa_id, posicao, origem) VALUES ($1, $2, $3)', [e, pos, origem]);
  await inserir(1, 'https://www.buffet.com.br'); await inserir(2, 'https://buffet.com.br'); await inserir(3, 'http://localhost:5555');
  await assert.rejects(inserir(4, 'https://outro.com.br'), /kidmais155_posicao/);
  await assert.rejects(inserir(1, 'https://outro.com.br'), /kidmais155_empresa_posicao/);
  await sql(b, 'DELETE FROM public.pagina_embutida_origens WHERE posicao = 3');
  await assert.rejects(inserir(3, 'https://buffet.com.br'), /kidmais155_empresa_origem/);
  for (const ruim of ['http://buffet.com.br', 'https://buffet.com.br/', 'https://Buffet.com.br', 'https://localhost', '*', "https://a.com 'unsafe-inline'", 'https://buffet.com.br:65536', 'https://buffet.com.br:0', 'https://buffet.123', 'https://10.0.0.1', 'https://buffet.com.br:443', 'http://localhost:80', `https://${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(58)}.com`]) {
    await assert.rejects(inserir(3, ruim), /kidmais155_origem/, ruim);
  }
  const down = fs.readFileSync(path.join(raiz, 'database/rollback/20261208_155_pagina_embutida_origens_down.sql'), 'utf8');
  await assert.rejects(sql(b, "SET kidmais.rollback_155 = 'remover-origens-vazias';\n" + down), /tentativa ativa no registro/);
  await inserir(3, 'https://buffet.com.br:65535');
  // Sem o default de criado_em, a gravação do cadastro (só empresa_id, posicao e origem) falharia: o pós-check recusa.
  await sql(b, 'ALTER TABLE public.pagina_embutida_origens ALTER COLUMN criado_em DROP DEFAULT');
  ok(await rodar(b, ['--conferir-155']), /POSTCHECK 155 FALHOU 155: defaults de pagina_embutida_origens divergentes[\s\S]*DIVERGENCIA_REGISTRO_ESTADO/, 3);
  await sql(b, 'ALTER TABLE public.pagina_embutida_origens ALTER COLUMN criado_em SET DEFAULT clock_timestamp()');
  ok(await rodar(b, ['--conferir-registro', '--ids', '146,155']), /POSTCHECK 155 PASS[\s\S]*DIAGNOSTICO_CODIGO 0/);
  await sql(b, 'ALTER TABLE public.pagina_embutida_origens DROP CONSTRAINT kidmais155_posicao');
  ok(await rodar(b, ['--conferir-155']), /POSTCHECK 155 FALHOU 155: restrição kidmais155_posicao[\s\S]*DIVERGENCIA_REGISTRO_ESTADO/, 3);
});
