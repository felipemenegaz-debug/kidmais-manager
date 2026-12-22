import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from 'pg';
import { readFileSync } from 'node:fs';
import { revisaoDaConexao, revisoesDaPlataforma, salvarRevisoes } from './nomes.ts';
import type { RevisaoNome } from './webhook.ts';

test('revisão vinculada, atraso, finalização, isolamento e linha da plataforma', {
  skip: process.env.TESTE_NOME_PG !== 'descartavel-173',
}, async () => {
  // Sem DATABASE_URL. Só esquema temporário na instância local de testes.
  const c = new Client({ host: '127.0.0.1', port: 58473, user: 'testes_nome', database: 'postgres' });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL search_path = pg_temp, pg_catalog');
    await c.query(`CREATE TEMP TABLE whatsapp_conexoes (id uuid, empresa_id uuid, ambiente text, meta_app_id text,
      waba_id text, numero_exibicao text, criada_em timestamptz, status text)`);
    const schema = readFileSync('database/migrations/20261222_173_whatsapp_nome.sql','utf8');
    await c.query(schema.slice(schema.indexOf('CREATE TABLE'),schema.indexOf('COMMIT;')).replace('CREATE TABLE','CREATE TEMP TABLE'));
    const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', KIDMAIS_DEPLOY_ENV: 'staging', META_APP_ID: '100' };
    const empresa = '00000000-0000-4000-8000-000000000001', outra = '00000000-0000-4000-8000-000000000002';
    const id = '00000000-0000-4000-8000-000000000003';
    await c.query(`INSERT INTO whatsapp_conexoes VALUES ($1,$2,'STAGING','100','200','+55 61 3333-0000',to_timestamp(100),'CONFIGURADA')`, [id, empresa]);
    const revisar = (instante: number, decisao: RevisaoNome['decisao']): RevisaoNome => ({
      waba: '200', numero: '556133330000', instante, nome: 'Marca teste', decisao,
      motivo: decisao === 'REJECTED' ? 'NAME_FORMAT_UNACCEPTABLE' : null,
    });
    const ler = () => revisaoDaConexao(c, empresa, id, env);
    await salvarRevisoes(c, [revisar(90,'PENDING')], env);
    assert.equal(await ler(), null);
    await salvarRevisoes(c, [revisar(170,'PENDING'), revisar(170,'REJECTED')], env);
    assert.equal((await ler())?.motivo,'NAME_FORMAT_UNACCEPTABLE');
    await salvarRevisoes(c, [revisar(180,'APPROVED')], env);
    await salvarRevisoes(c, [revisar(170,'REJECTED'),revisar(180,'DEFERRED')], env);
    await salvarRevisoes(c, [revisar(180,'APPROVED')], env);
    assert.equal((await ler())?.decisao,'APPROVED');
    assert.equal((await ler())?.motivo,null);
    assert.equal(await revisaoDaConexao(c, outra, id, env), null);
    assert.equal(await revisaoDaConexao(c, empresa, id, { ...env, META_APP_ID: '101' }), null);
    assert.deepEqual(await revisoesDaPlataforma(c, { ...env, KIDMAIS_DEPLOY_ENV: 'production' }), []);
    await salvarRevisoes(c, [{ ...revisar(190,'REJECTED'), waba: '201' }, { ...revisar(200,'APPROVED'), numero: '556133332014' }], env);
    const lista = await revisoesDaPlataforma(c, env);
    assert.equal(lista?.length,3);
    assert.equal(lista?.[0].final,'2014');
    assert.ok(!JSON.stringify(lista).includes('55613333'));
    assert.equal((await ler())?.decisao,'APPROVED');
    await c.query('UPDATE whatsapp_conexoes SET empresa_id=$1', [outra]);
    assert.equal(await ler(),null);
    assert.equal(await revisaoDaConexao(c, outra, id, env), null);
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }
});
