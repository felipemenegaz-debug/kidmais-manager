import assert from "node:assert/strict";
import test from "node:test";
import { ler, verificarDown, verificarSomenteLeitura } from "./migracao-apoio.test.ts";

/** 157: eliminação controlada da importação por IA (A1 do plano A). Prova o texto, sem banco; a prova real é
 * lib/importacao-contrato/eliminacao.postgres.test.ts. */
const up = ler("database/migrations/20261210_157_importacao_eliminacao.sql");
const down = ler("database/rollback/20261210_157_importacao_eliminacao_down.sql");
const c055 = ler("database/migrations/20260928_055c_inteligencia_documentos.sql");
const c064 = ler("database/migrations/20261006_064_reimportacao_apos_cancelamento.sql");
const corpo = (sql: string, inicio: string) => {
  const i = sql.indexOf(inicio);
  assert.ok(i >= 0, inicio);
  return sql.slice(i, sql.indexOf("END $$;", i));
};
const funcao = corpo(up, "CREATE FUNCTION kidmais_157_eliminar_documento");
const antesDaFuncao = up.slice(0, up.indexOf("CREATE FUNCTION kidmais_157_eliminar_documento"));

test("157: transacional, exige 055c/055d/061/064, recusa reaplicação, independe da 118 e não altera linha", () => {
  assert.match(up, /^--[\s\S]*?\nBEGIN;\n/);
  assert.match(up, /\nCOMMIT;\n?$/);
  assert.match(up, /NÃO APLICADA/);
  assert.match(up, /RAISE EXCEPTION '157 já aplicada\.'/);
  for (const exige of ["055c", "055d", "061", "064"]) assert.match(up, new RegExp(`RAISE EXCEPTION '157 exige a ${exige}\\.'`));
  assert.doesNotMatch(up, /ia_importacao_(usos|cotas)/, "não referencia a 118");
  assert.doesNotMatch(up, /SECURITY DEFINER/i);
  assert.doesNotMatch(antesDaFuncao.replace(/--.*$/gm, ""), /\bUPDATE\s+\w+(\.\w+)?\s+SET\b|\bDELETE\s+FROM\b|\bINSERT\s+INTO\b|\bTRUNCATE\s+(TABLE\s+)?\w+\s*;/i, "a migration não mexe em linha");
  // DROP só das três restrições da 055c que são recriadas relaxadas.
  const drops = [...up.matchAll(/\bDROP\s+(\w+(?:\s+\w+)?)\s+(\w+)/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(drops.filter((d) => !d.startsWith("NOT NULL")), ["CONSTRAINT ia_documento_originais_tamanho_check", "CONSTRAINT ia_documento_originais_hash_check", "CONSTRAINT ia_documento_originais_hash_uk"]);
  assert.match(up, /ALTER COLUMN conteudo DROP NOT NULL/);
  for (const m of up.matchAll(/ALTER TABLE (\w+)/g)) assert.match(m[1], /^ia_/);
  // Toda função com search_path fixo; a de eliminação sem EXECUTE para PUBLIC.
  const funcoes = [...up.matchAll(/CREATE FUNCTION (\w+)\(/g)].map((m) => m[1]);
  const fixas = [...up.matchAll(/CREATE FUNCTION (\w+)\([^)]*\)\s+(?:RETURNS \w+\s+)?LANGUAGE \w+(?: \w+)? SET search_path = pg_catalog, pg_temp AS/g)].map((m) => m[1]);
  assert.deepEqual(fixas, funcoes);
  assert.match(up, /REVOKE ALL ON FUNCTION kidmais_157_eliminar_documento\(uuid, uuid, text, text, text, uuid\) FROM PUBLIC;/);
});

test("157: CHECKs relaxados só no estado eliminado; unicidade do hash só entre os vivos", () => {
  assert.match(up, /ia_documento_originais_conteudo_check CHECK \(\s+\(eliminado_em IS NULL AND conteudo IS NOT NULL\) OR \(eliminado_em IS NOT NULL AND conteudo IS NULL AND nome_original = 'eliminado'\)\)/);
  assert.match(up, /tamanho_bytes > 0 AND tamanho_bytes <= 26214400 AND \(eliminado_em IS NOT NULL OR tamanho_bytes = octet_length\(conteudo\)\)/);
  assert.match(up, /sha256 ~ '\^\[0-9a-f\]\{64\}\$' AND \(eliminado_em IS NOT NULL OR sha256 = encode\(sha256\(conteudo\), 'hex'\)\)/);
  assert.match(up, /CREATE UNIQUE INDEX ia_documento_originais_hash_vivo_uk ON ia_documento_originais \(empresa_id, sha256\) WHERE eliminado_em IS NULL;/);
  assert.match(up, /ia_extracoes_eliminacao_check CHECK \([\s\S]*?eliminacao_id IS NOT NULL AND resultado IS NULL\)\)/);
  assert.match(up, /ia_importacoes_eliminacao_check CHECK \([\s\S]*?status = 'DESCARTADA' AND dados = '\{\}'::jsonb\)\)/);
  for (const t of ["ia_documentos", "ia_documento_originais", "ia_extracoes", "ia_importacoes"])
    assert.match(up, new RegExp(`${t}_eliminacao_fk FOREIGN KEY \\(eliminacao_id, (id|documento_id), empresa_id\\)\\s+REFERENCES ia_eliminacoes \\(id, documento_id, empresa_id\\)`));
});

test("157: guardas mantêm as regras da 055c/064 e abrem só a transição de eliminação", () => {
  const doc = corpo(up, "CREATE FUNCTION kidmais_157_documento_guarda");
  const doc055 = corpo(c055, "CREATE FUNCTION kidmais_055_documento_guarda");
  for (const regra of [/RAISE EXCEPTION 'ia_documentos não é apagado\.'/, /NEW\.enviado_por <> OLD\.enviado_por OR NEW\.enviado_em <> OLD\.enviado_em/,
    /IF OLD\.status <> 'RECEBIDO' AND NEW\.status <> OLD\.status THEN\s+RAISE EXCEPTION 'Estado final do documento não muda\.'/]) {
    assert.match(doc, regra); assert.match(doc055, regra);
  }
  const imp = corpo(up, "CREATE FUNCTION kidmais_157_importacao_guarda");
  const imp064 = corpo(c064, "CREATE FUNCTION kidmais_064_importacao_guarda");
  assert.equal(imp.slice(imp.indexOf("  IF TG_OP = 'DELETE'")).replace(/\s+IF NOT public\.kidmais_157_marca_intacta[\s\S]*?END IF;/, ""),
    imp064.slice(imp064.indexOf("  IF TG_OP = 'DELETE'")), "corpo da 064 igual, mais a marca intacta");
  for (const g of [doc, imp, corpo(up, "CREATE FUNCTION kidmais_157_somente_insercao")])
    assert.match(g, /^[\s\S]*?BEGIN\s+IF TG_OP = 'UPDATE' AND public\.kidmais_157_e_eliminacao\(TG_TABLE_NAME, to_jsonb\(OLD\), to_jsonb\(NEW\)\) THEN\s+RETURN NEW;/, "ramo da eliminação primeiro");
  // Original: o PDF nunca vira JSON; a cópia sem conteúdo vai para a comparação, e o NEW sem conteúdo é exigido antes.
  const orig = corpo(up, "CREATE FUNCTION kidmais_157_original_guarda");
  assert.match(orig, /IF TG_OP = 'UPDATE' AND NEW\.conteudo IS NULL THEN\s+velho := OLD;\s+velho\.conteudo := NULL;\s+IF public\.kidmais_157_e_eliminacao\(TG_TABLE_NAME, to_jsonb\(velho\), to_jsonb\(NEW\)\) THEN/);
  assert.match(orig, /RAISE EXCEPTION '% é somente inserção\.', TG_TABLE_NAME USING ERRCODE = 'P0001';\s*$/);
  const vivo = corpo(up, "CREATE FUNCTION kidmais_157_documento_vivo");
  assert.doesNotMatch(vivo, /to_jsonb/, "a linha nova (com o PDF) não vira JSON");
  assert.match(vivo, /WHERE d\.id = NEW\.documento_id AND d\.empresa_id = NEW\.empresa_id FOR KEY SHARE;/);
  assert.match(corpo(up, "CREATE FUNCTION kidmais_157_evidencia_viva"), /FOR KEY SHARE;[\s\S]*Leitura eliminada não recebe ia_evidencias/);
  const insercao = corpo(up, "CREATE FUNCTION kidmais_157_somente_insercao");
  assert.match(insercao, /RAISE EXCEPTION '% é somente inserção\.', TG_TABLE_NAME USING ERRCODE = 'P0001';/);
  assert.match(insercao, /TG_OP = 'DELETE' AND TG_TABLE_NAME = 'ia_evidencias'[\s\S]*x\.eliminacao_id IS NOT NULL[\s\S]*kidmais_157_registro_da_transacao/);
  const forma = corpo(up, "CREATE FUNCTION kidmais_157_e_eliminacao");
  assert.match(forma, /IF velho->>'eliminado_em' IS NOT NULL OR novo->>'eliminado_em' IS NULL/, "linha eliminada não muda mais");
  assert.match(forma, /IF \(velho - livres\) IS DISTINCT FROM \(novo - livres\) THEN RETURN false; END IF;/, "todo o resto igual a OLD");
  assert.match(forma, /velho->>'status' = 'IMPORTADA'\s+OR EXISTS \(SELECT 1 FROM public\.contrato_importacoes ci/, "importação concluída nunca é esvaziada");
  const registro = up.slice(up.indexOf("CREATE FUNCTION kidmais_157_registro_da_transacao"), up.indexOf("CREATE FUNCTION kidmais_157_e_eliminacao"));
  assert.match(registro, /current_setting\('kidmais\.eliminacao_157', true\), ''\) = eliminacao::text\s+AND EXISTS \(SELECT 1 FROM public\.ia_eliminacoes r\s+WHERE r\.id = eliminacao AND r\.empresa_id = empresa AND r\.documento_id = documento\s+AND r\.transacao = pg_current_xact_id\(\) AND r\.executado_em = marca\s+AND r\.executado_em >= transaction_timestamp\(\)\s+AND \(NOT so_tudo OR r\.escopo = 'TUDO'\)\s+AND CASE r\.motivo/,
    "registro desta transação, marca = data dele, TUDO para original e documento");
  assert.match(forma, /\(novo->>'eliminado_em'\)::timestamptz, tabela IN \('ia_documentos', 'ia_documento_originais'\)\)/);
  for (const [tabela, fn] of [["ia_documentos", "kidmais_157_documento_guarda"], ["ia_documento_originais", "kidmais_157_original_guarda"], ["ia_extracoes", "kidmais_157_somente_insercao"],
    ["ia_evidencias", "kidmais_157_somente_insercao"], ["ia_importacoes", "kidmais_157_importacao_guarda"]])
    assert.match(up, new RegExp(`CREATE OR REPLACE TRIGGER ${tabela}_055_(guarda|imutavel)_trg BEFORE UPDATE OR DELETE ON ${tabela}\\s+FOR EACH ROW EXECUTE FUNCTION ${fn}\\(\\);`));
  assert.match(up, /CREATE TRIGGER ia_eliminacoes_157_truncate_trg BEFORE TRUNCATE ON ia_eliminacoes/);
  assert.match(up, /CREATE TRIGGER ia_eliminacoes_157_insercao_trg BEFORE INSERT ON ia_eliminacoes\s+FOR EACH ROW EXECUTE FUNCTION kidmais_157_registro_novo\(\);/);
  assert.match(up, /CREATE TRIGGER ia_evidencias_157_viva_trg BEFORE INSERT ON ia_evidencias\s+FOR EACH ROW EXECUTE FUNCTION kidmais_157_evidencia_viva\(\);/);
});

test("157: a função trava o documento da empresa, decide pela conclusão e marca tudo com o registro", () => {
  assert.match(funcao, /FROM public\.ia_documentos WHERE id = documento AND empresa_id = empresa FOR UPDATE/);
  assert.match(funcao, /IF \(\(motivo = [\s\S]*?\)\) IS NOT TRUE THEN/, "motivo/escopo nulo também recusa");
  assert.match(funcao, /PERFORM public\.kidmais_157_conferir_alvo\(d\.empresa_id, d\.id, motivo\);/);
  // As regras de produto valem também para registro inserido à mão (gatilho), e a data é a do relógio.
  const alvo = corpo(up, "CREATE FUNCTION kidmais_157_conferir_alvo");
  assert.match(alvo, /d\.status = 'RECEBIDO' AND d\.enviado_em > clock_timestamp\(\) - interval '1 day'/);
  assert.match(alvo, /IF motivo = 'RETENCAO_NAO_CONCLUIDA' THEN\s+RAISE EXCEPTION 'Importação concluída/);
  assert.match(alvo, /ELSIF motivo = 'RETENCAO_LEITURA_CONCLUIDA' THEN/);
  assert.match(alvo, /motivo <> 'PEDIDO' AND EXISTS[\s\S]*i\.status = 'EM_REVISAO'[\s\S]*i\.atualizado_em > clock_timestamp\(\) - interval '1 day'/);
  const novo = corpo(up, "CREATE FUNCTION kidmais_157_registro_novo");
  assert.match(novo, /PERFORM public\.kidmais_157_conferir_alvo\(NEW\.empresa_id, NEW\.documento_id, NEW\.motivo\);\s+NEW\.executado_em := clock_timestamp\(\);\s+NEW\.transacao := pg_current_xact_id\(\);/);
  assert.match(up, /transacao xid8 NOT NULL DEFAULT pg_current_xact_id\(\),/, "registro guarda a transação que o criou");
  assert.match(alvo, /IF public\.kidmais_157_concluida\(empresa, documento\) THEN/);
  // O motivo do registro é conferido de novo na hora da mudança (P3-2): retenção só em não concluída, e vice-versa.
  const reg = up.slice(up.indexOf("CREATE FUNCTION kidmais_157_registro_da_transacao"), up.indexOf("CREATE FUNCTION kidmais_157_e_eliminacao"));
  assert.match(reg, /CASE r\.motivo WHEN 'PEDIDO' THEN true\s+WHEN 'RETENCAO_NAO_CONCLUIDA' THEN NOT public\.kidmais_157_concluida\(empresa, documento\)\s+ELSE public\.kidmais_157_concluida\(empresa, documento\) END/);
  assert.match(funcao, /PERFORM set_config\('kidmais\.eliminacao_157', registro::text, true\);[\s\S]*PERFORM set_config\('kidmais\.eliminacao_157', '', true\);\s+RETURN registro;/);
  for (const t of ["ia_extracoes", "ia_evidencias", "ia_importacoes", "ia_documento_originais"])
    assert.match(funcao, new RegExp(`IF feito <> n_\\w+ THEN RAISE EXCEPTION 'Eliminação divergente em ${t} \\(157\\)\\.'`));
  assert.match(funcao, /IF escopo = 'TUDO' THEN\s+UPDATE public\.ia_documento_originais SET conteudo = NULL, nome_original = 'eliminado'/, "PDF só sai no escopo TUDO");
  assert.doesNotMatch(funcao, /UPDATE public\.ia_importacoes[^;]*resultado/, "o registro do contrato (resultado) nunca muda");
});

test("157 rollback: trava, recusa com eliminação feita e devolve as guardas e restrições da 055c/064", () => {
  verificarDown(down, "157", ["ia_documentos", "ia_documento_originais", "ia_extracoes", "ia_evidencias", "ia_importacoes", "ia_eliminacoes"], /^(ia_eliminacoes|kidmais_157_\w+)$/);
  assert.match(down, /RAISE EXCEPTION 'Rollback 157: há eliminação registrada; os bytes não voltam\. Corrigir para frente\.'/);
  assert.match(down, /ADD CONSTRAINT ia_documento_originais_hash_uk UNIQUE \(empresa_id, sha256\)/);
  assert.match(down, /ALTER COLUMN conteudo SET NOT NULL/);
  for (const r of [/CONSTRAINT ia_documento_originais_tamanho_check CHECK \(tamanho_bytes > 0 AND tamanho_bytes <= 26214400 AND tamanho_bytes = octet_length\(conteudo\)\)/,
    /CONSTRAINT ia_documento_originais_hash_check CHECK \(sha256 ~ '\^\[0-9a-f\]\{64\}\$' AND sha256 = encode\(sha256\(conteudo\), 'hex'\)\)/]) {
    assert.match(down, r); assert.match(c055, r);
  }
  assert.match(down, /FOR EACH ROW EXECUTE FUNCTION kidmais_064_importacao_guarda\(\);/);
  assert.equal((down.match(/EXECUTE FUNCTION kidmais_055_somente_insercao\(\)/g) ?? []).length, 3);
  assert.ok(down.indexOf("157 ausente") < down.indexOf("LOCK TABLE"), "confere a 157 antes de travar");
  // r3 P2 do recorte A4: com a 158 instalada o down da 157 recusa (depois do LOCK, antes de qualquer outra guarda).
  const guarda158 = down.indexOf("a 158 está instalada; rodar antes o rollback da 158");
  assert.ok(guarda158 > down.indexOf("LOCK TABLE") && guarda158 < down.indexOf("guardas da 055c/064 ausentes"), "guarda da 158 primeiro, sob o LOCK");
  for (const fn of ["kidmais_158_importacao_concluida(text,uuid)", "kidmais_158_dados_eliminados(jsonb)"]) assert.ok(down.includes(`to_regprocedure('public.${fn}') IS NOT NULL`), fn);
  assert.match(down, /SET LOCAL statement_timeout = /);
  for (const fn of ["kidmais_157_original_guarda()", "kidmais_157_evidencia_viva()", "kidmais_157_registro_novo()", "kidmais_157_conferir_alvo(uuid, uuid, text)", "kidmais_157_concluida(uuid, uuid)",
    "kidmais_157_registro_da_transacao(uuid, uuid, uuid, timestamptz, boolean)"]) assert.ok(down.includes(`DROP FUNCTION ${fn};`), fn);
  assert.match(down, /DROP TRIGGER ia_evidencias_157_viva_trg ON ia_evidencias;/);
  for (const arquivo of ["precheck", "postcheck"]) verificarSomenteLeitura(ler(`database/checks/20261210_157_${arquivo}.sql`), arquivo);
});
