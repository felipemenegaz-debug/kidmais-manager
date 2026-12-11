import assert from "node:assert/strict";
import test from "node:test";
import { ler, verificarDown, verificarSomenteLeitura } from "./migracao-apoio.test.ts";

/** 158: a leitura revisada da importação concluída também é eliminada (A3 do plano A). Prova o texto, sem banco; a prova
 * real é lib/importacao-contrato/eliminacao.postgres.test.ts. */
const up = ler("database/migrations/20261210_158_importacao_concluida_eliminacao.sql");
const down = ler("database/rollback/20261210_158_importacao_concluida_eliminacao_down.sql");
const c157 = ler("database/migrations/20261210_157_importacao_eliminacao.sql");
const corpo = (sql: string, inicio: string) => {
  const i = sql.indexOf(inicio);
  assert.ok(i >= 0, inicio);
  return sql.slice(i, sql.indexOf("END $$;", i) + "END $$;".length);
};
const semComentarios = (sql: string) => sql.replace(/--.*$/gm, "");

test("158: transacional, exige a 157, recusa reaplicação e não altera linha", () => {
  assert.match(up, /^--[\s\S]*?\nBEGIN;\n/);
  assert.match(up, /\nCOMMIT;\n?$/);
  assert.match(up, /NÃO APLICADA/);
  assert.match(up, /RAISE EXCEPTION '158 já aplicada\.'/);
  assert.match(up, /RAISE EXCEPTION '158 exige a 157\.'/);
  assert.doesNotMatch(up, /SECURITY DEFINER/i);
  const foraDaFuncao = up.slice(0, up.indexOf("CREATE OR REPLACE FUNCTION kidmais_157_eliminar_documento"));
  assert.doesNotMatch(semComentarios(foraDaFuncao), /\bUPDATE\s+\w+(\.\w+)?\s+\w*\s*SET\b|\bDELETE\s+FROM\b|\bINSERT\s+INTO\b|\bTRUNCATE\b/i, "a migration não mexe em linha");
  // Só troca o CHECK da importação; nenhum outro DROP.
  const drops = [...semComentarios(up).matchAll(/\bDROP\s+(\w+)\s+(\w+)/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(drops, ["CONSTRAINT ia_importacoes_eliminacao_check"]);
  for (const m of up.matchAll(/ALTER TABLE (\w+)/g)) assert.equal(m[1], "ia_importacoes");
  // Funções novas e trocadas com search_path fixo; a função única segue sem EXECUTE para PUBLIC.
  const funcoes = [...up.matchAll(/CREATE (?:OR REPLACE )?FUNCTION (\w+)\(/g)].map((m) => m[1]);
  assert.deepEqual(funcoes, ["kidmais_158_importacao_concluida", "kidmais_158_dados_eliminados", "kidmais_157_e_eliminacao", "kidmais_157_eliminar_documento"]);
  const fixas = [...up.matchAll(/CREATE (?:OR REPLACE )?FUNCTION (\w+)\([^)]*\)\s+RETURNS \w+\s+LANGUAGE \w+(?: \w+)? SET search_path = pg_catalog, pg_temp AS/g)].map((m) => m[1]);
  assert.deepEqual(fixas, funcoes);
  assert.match(up, /REVOKE ALL ON FUNCTION kidmais_157_eliminar_documento\(uuid, uuid, text, text, text, uuid\) FROM PUBLIC;/);
});

test("158: CHECK aceita a concluída marcada só sem leitura (fica no máximo a substituição da 064)", () => {
  assert.match(up, /ADD CONSTRAINT ia_importacoes_eliminacao_check CHECK \(\s+\(eliminado_em IS NULL AND eliminacao_id IS NULL\)\s+OR \(eliminado_em IS NOT NULL AND eliminacao_id IS NOT NULL AND status IN \('DESCARTADA', 'IMPORTADA'\)\s+AND \(dados - 'substituicao'\) = '\{\}'::jsonb\)\);/);
  const dados = corpo(up, "CREATE FUNCTION kidmais_158_dados_eliminados");
  assert.match(dados, /CASE WHEN dados \? 'substituicao' THEN jsonb_build_object\('substituicao', dados->'substituicao'\) ELSE '\{\}'::jsonb END/);
  const concluida = corpo(up, "CREATE FUNCTION kidmais_158_importacao_concluida").replace(/END \$\$;$/, "");
  assert.match(concluida, /status = 'IMPORTADA' OR EXISTS \(SELECT 1 FROM public\.contrato_importacoes ci WHERE ci\.importacao_id = importacao\)/);
});

test("158: transição igual à 157 fora do ramo da importação; a concluída mantém status e só esvazia dados", () => {
  const novo = corpo(up, "CREATE OR REPLACE FUNCTION kidmais_157_e_eliminacao");
  const velho = corpo(c157, "CREATE FUNCTION kidmais_157_e_eliminacao");
  const semRamo = (s: string) => s.replace(/CREATE (OR REPLACE )?FUNCTION/, "CREATE FUNCTION").replace(/    WHEN 'ia_importacoes' THEN[\s\S]*?(?=      livres := ARRAY\['eliminado_em', 'eliminacao_id', 'dados')/, "");
  assert.equal(semRamo(novo), semRamo(velho), "os outros ramos e o fim são os da 157");
  const ramo = novo.slice(novo.indexOf("WHEN 'ia_importacoes'"), novo.indexOf("    ELSE\n      RETURN false;"));
  assert.match(ramo, /IF \(novo->>'versao'\)::integer IS DISTINCT FROM \(velho->>'versao'\)::integer \+ 1 THEN RETURN false; END IF;/);
  assert.match(ramo, /IF public\.kidmais_158_importacao_concluida\(velho->>'status', \(velho->>'id'\)::uuid\) THEN/);
  assert.match(ramo, /novo->'dados' IS DISTINCT FROM public\.kidmais_158_dados_eliminados\(velho->'dados'\)\s+OR novo->>'status' IS DISTINCT FROM velho->>'status'/);
  assert.match(ramo, /ELSIF novo->'dados' IS DISTINCT FROM '\{\}'::jsonb OR novo->>'status' IS DISTINCT FROM 'DESCARTADA' THEN/);
  assert.match(ramo, /livres := ARRAY\['eliminado_em', 'eliminacao_id', 'dados', 'status', 'versao', 'atualizado_em'\];/);
});

test("158: função única igual à 157, mais a contagem e o esvaziamento da concluída", () => {
  const novo = corpo(up, "CREATE OR REPLACE FUNCTION kidmais_157_eliminar_documento");
  const velho = corpo(c157, "CREATE FUNCTION kidmais_157_eliminar_documento");
  // Tudo antes da contagem das importações e depois do bloco delas é idêntico.
  const ate = (s: string) => semComentarios(s.slice(s.indexOf("LANGUAGE plpgsql"), s.indexOf("  SELECT count(*) INTO n_imp"))).replace(/^\s*\n/gm, "").replace("  feito integer; feito_concluidas integer;", "  feito integer;");
  assert.equal(ate(novo), ate(velho));
  const desde = (s: string) => semComentarios(s.slice(s.indexOf("  IF escopo = 'TUDO' THEN")));
  assert.equal(desde(novo), desde(velho));
  assert.match(novo, /AND \(NOT public\.kidmais_158_importacao_concluida\(i\.status, i\.id\) OR \(i\.dados - 'substituicao'\) <> '\{\}'::jsonb\);/);
  assert.match(novo, /SET dados = public\.kidmais_158_dados_eliminados\(i\.dados\), versao = i\.versao \+ 1, atualizado_em = agora,\s+eliminado_em = agora, eliminacao_id = registro\s+WHERE [^;]*AND public\.kidmais_158_importacao_concluida\(i\.status, i\.id\) AND \(i\.dados - 'substituicao'\) <> '\{\}'::jsonb;/);
  assert.doesNotMatch(novo.slice(novo.indexOf("kidmais_158_dados_eliminados(i.dados)")).split(";")[0], /status =/, "status da concluída não muda");
  assert.match(novo, /IF feito \+ feito_concluidas <> n_imp THEN RAISE EXCEPTION 'Eliminação divergente em ia_importacoes \(157\)\.'/);
});

test("158: rollback recusa depois da eliminação de concluída e devolve os corpos exatos da 157", () => {
  const corpos = ["kidmais_157_e_eliminacao", "kidmais_157_eliminar_documento"];
  for (const nome of corpos)
    assert.equal(corpo(down, `CREATE OR REPLACE FUNCTION ${nome}`).replace("CREATE OR REPLACE FUNCTION", "CREATE FUNCTION"), corpo(c157, `CREATE FUNCTION ${nome}`), nome);
  // As verificações gerais de down valem fora dos corpos restaurados (que têm o DELETE das evidências da 157).
  let resto = down;
  for (const nome of corpos) resto = resto.replace(corpo(down, `CREATE OR REPLACE FUNCTION ${nome}`), "");
  verificarDown(resto, "158", ["ia_importacoes", "ia_eliminacoes"], /^kidmais_158_\w+$/);
  assert.match(down, /RAISE EXCEPTION 'Rollback 158: há importação concluída eliminada; a leitura não volta\. Corrigir para frente\.'/);
  assert.match(down, /status = 'DESCARTADA' AND dados = '\{\}'::jsonb\)\);/);
  assert.match(down, /REVOKE ALL ON FUNCTION kidmais_157_eliminar_documento\(uuid, uuid, text, text, text, uuid\) FROM PUBLIC;/);
  for (const arquivo of ["precheck", "postcheck"]) verificarSomenteLeitura(ler(`database/checks/20261210_158_${arquivo}.sql`), arquivo);
});
