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
  assert.match(sql, /char_length\(split_part\(fbc, '\.', 4\)\) <= 500/);
  assert.match(sql, /char_length\(url_origem\) <= 500/);
});

test('exportação descreve a fila como histórico técnico e limita a retenção de 90 dias aos sinais', () => {
  const exportacao = readFileSync('lib/exportacao/entidades.ts', 'utf8');
  assert.match(exportacao, /A fila é histórico técnico de entrega\. Só os sinais têm retenção de 90 dias\./);
});
