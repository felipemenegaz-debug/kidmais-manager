import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const migration = 'database/migrations/20261202_147_meta_capi.sql';

test('precheck verifica todas as relações e funções exigidas pelo bloco inicial da 147', () => {
  const bloco = readFileSync(migration, 'utf8').split('DO $$')[1].split('END $$;')[0];
  const precheck = readFileSync('database/checks/20261202_147_precheck.sql', 'utf8');
  const predicados = /to_reg(?:class|procedure)\('[^']+'\) IS (?:NOT )?NULL/g;
  const exigencias = bloco.match(predicados) ?? [];
  const verificacoes = new Set<string>(precheck.match(predicados) ?? []);
  assert.ok(exigencias.length > 0);
  for (const falha of exigencias) {
    const sucesso = falha.endsWith('IS NULL') ? falha.replace('IS NULL', 'IS NOT NULL') : falha.replace('IS NOT NULL', 'IS NULL');
    assert.ok(verificacoes.has(sucesso), `Precheck sem verificação: ${sucesso}`);
  }
});

test('regexes SQL da 147 respeitam o limite de repetição do PostgreSQL', () => {
  const arquivos = ['checks', 'migrations', 'rollback'].flatMap((pasta) =>
    readdirSync(`database/${pasta}`)
      .filter((nome) => /_147_.*\.sql$/.test(nome))
      .map((nome) => `database/${pasta}/${nome}`));
  assert.ok(arquivos.includes(migration));
  for (const arquivo of arquivos) {
    const sql = readFileSync(arquivo, 'utf8');
    for (const [quantificador, minimo, maximo] of sql.matchAll(/\{(\d+)(?:,(\d*))?\}/g)) {
      assert.ok(Number(minimo) <= 255 && Number(maximo ?? minimo) <= 255,
        `${arquivo}: ${quantificador} supera 255`);
    }
  }
  const sql = readFileSync(migration, 'utf8');
  assert.match(sql, /char_length\(url_origem\) <= 500/);
});

test('a 147, a exportação e a fila dispensam armazenamento de identificadores do navegador', () => {
  for (const arquivo of [migration, 'database/checks/20261202_147_precheck.sql', 'database/checks/20261202_147_postcheck.sql',
    'database/rollback/20261202_147_meta_capi_down.sql', 'lib/exportacao/entidades.ts', 'lib/marketing/meta/fila.ts']) {
    assert.doesNotMatch(readFileSync(arquivo, 'utf8'), /meta_capi_sinais|\b_?(?:fbp|fbc|fbclid)\b/, arquivo);
  }
  assert.match(readFileSync(migration, 'utf8'), /ativacao integer NOT NULL CONSTRAINT kidmais147_eventos_ativacao/);
});

test('a 147 guarda hashes somente para Lead e a fila fica fora da exportação', () => {
  const sql = readFileSync(migration, 'utf8');
  assert.match(sql, /hashes_lead jsonb CONSTRAINT kidmais147_hashes_lead CHECK/);
  assert.match(sql, /WHEN evento <> 'Lead' THEN hashes_lead IS NULL[\s\S]*?WHEN jsonb_typeof\(hashes_lead\) = 'object'[\s\S]*?ELSE false/);
  assert.match(sql, /hashes_lead - ARRAY\['em', 'ph', 'external_id'\] = '\{\}'::jsonb/);
  const postcheck = readFileSync('database/checks/20261202_147_postcheck.sql', 'utf8');
  assert.match(postcheck, /'kidmais147_hashes_lead'/);
  assert.match(postcheck, /attname = 'hashes_lead' AND atttypid = 'jsonb'::regtype/);
  const rollback = readFileSync('database/rollback/20261202_147_meta_capi_down.sql', 'utf8');
  assert.match(rollback, /DROP TABLE IF EXISTS meta_capi_eventos;/);
  const exportacao = readFileSync('lib/exportacao/entidades.ts', 'utf8');
  assert.doesNotMatch(exportacao, /tabela:\s*'meta_capi_eventos'/);
  assert.match(exportacao, /FORA_DO_ESCOPO[\s\S]*meta_capi_eventos:/);
});
