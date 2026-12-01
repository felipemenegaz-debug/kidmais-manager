import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ANCORA_101, DEFINICOES_101, FUNCAO_DEFINICOES_SQL, TABELAS_INVENTARIO_101, postcheck101Sql } from './inventario-101.ts';

const migration = readFileSync('database/migrations/20261025_101_contrato_acesso_publico.sql', 'utf8').replace(/\r/g, '');
const defs = (tipo: string) => DEFINICOES_101.filter((d) => d[0] === tipo);

test('postcheck: o arquivo é exatamente o gerado do inventário (mesmo contrato semântico do detector)', () => {
  assert.equal(readFileSync('database/checks/20261025_101_postcheck.sql', 'utf8'), postcheck101Sql(),
    'regere com postcheck101Sql() — o postcheck não é editado à mão');
});

test('inventário × migration: colunas, constraints nomeadas, índices, gatilhos (definição completa) e corpo das funções', () => {
  for (const tabela of TABELAS_INVENTARIO_101) {
    const corpo = migration.split(`CREATE TABLE ${tabela} (`)[1]?.split('\n);')[0];
    assert.ok(corpo, tabela);
    const nomes = [...corpo.matchAll(/^ {2}([a-z_]+) (uuid|text|integer|timestamptz)\b/gm)].map((m) => m[1]).sort();
    assert.deepEqual(defs('coluna').filter((d) => d[1].startsWith(`${tabela}.`)).map((d) => d[1].split('.')[1]).sort(), nomes, `colunas de ${tabela}`);
  }
  const constraints = new Set(defs('constraint').map((d) => d[1].split('.')[1]));
  for (const [, nome] of migration.matchAll(/CONSTRAINT ([a-z_0-9]+)/g)) assert.ok(constraints.has(nome), `constraint ${nome}`);
  for (const [, unico, nome, tabela] of migration.matchAll(/CREATE (UNIQUE )?INDEX ([a-z_0-9]+) ON ([a-z_]+)/g)) {
    const d = DEFINICOES_101.find((x) => x[0] === 'indice' && x[1] === `${tabela}.${nome}`);
    assert.ok(d?.[2].startsWith(`CREATE ${unico ?? ''}INDEX ${nome} ON public.${tabela} `), `índice ${nome}`);
  }
  // Gatilho: a definição do catálogo é o próprio CREATE TRIGGER da migration (mesmos momento, eventos, colunas e função), habilitado;
  // o deparse sempre qualifica a tabela do gatilho/índice (formato fixo, independente do search_path).
  const gatilhos = [...migration.matchAll(/^(CREATE TRIGGER ([a-z_0-9]+) .*? ON ([a-z_]+) FOR EACH ROW EXECUTE FUNCTION [a-z_0-9]+\(\));$/gm)]
    .map((m) => [`${m[3]}.${m[2]}`, `${m[1].replace(` ON ${m[3]} `, ` ON public.${m[3]} `)} [O]`]).sort();
  assert.deepEqual(defs('gatilho').map((d) => [d[1], d[2]]).sort(), gatilhos);
  // Função: MD5 do corpo (sem CR, sem espaços nas pontas) igual ao da migration; nenhuma a mais ou a menos.
  const funcoes = [...migration.matchAll(/CREATE FUNCTION ([a-z_0-9]+)\(([^)]*)\)[^$]*?AS \$\$([\s\S]*?)\$\$;/g)]
    .map((m) => [`${m[1]}(${m[2]})`, createHash('md5').update(m[3].trim()).digest('hex')]).sort();
  assert.deepEqual(defs('funcao').map((d) => [d[1], d[2].split(' ')[0]]).sort(), funcoes);
});

test('função de definições: a migration a contém byte a byte, com search_path fixo; a âncora esperada é a dela; nenhuma reescrita textual', () => {
  assert.ok(migration.includes(FUNCAO_DEFINICOES_SQL), 'bloco de kidmais101_definicoes() na migration = FUNCAO_DEFINICOES_SQL');
  assert.match(FUNCAO_DEFINICOES_SQL, /LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS/);
  assert.match(ANCORA_101, /^[0-9a-f]{32} TABLE\(tipo text, nome text, def text\) sql s secdef=false strict=false search_path=pg_catalog, public, pg_temp$/);
  assert.doesNotMatch(FUNCAO_DEFINICOES_SQL, /regexp_replace\([^)]*public/, 'sem remover "public." por texto');
  // Toda função da 101 tem pg_temp por último (homônimo temporário nunca é resolvido antes de public).
  for (const d of defs('funcao')) assert.match(d[2], /search_path=(public, pg_catalog|pg_catalog, public), pg_temp$/, d[1]);
  // Nenhuma regra nem política prevista; tabelas sem RLS.
  assert.deepEqual(defs('regra'), []); assert.deepEqual(defs('politica'), []);
  for (const d of defs('tabela')) assert.match(d[2], /^kind=r persist=p rls=false force=false replica=d$/, d[1]);
});

