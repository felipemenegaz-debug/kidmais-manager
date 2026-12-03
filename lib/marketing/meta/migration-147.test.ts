import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const migration = 'database/migrations/20261202_147_meta_capi.sql';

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
