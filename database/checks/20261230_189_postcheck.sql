-- Somente leitura. A 189 criou só as cinco tabelas de visita, com as colunas, restrições e índices esperados (hash de cada conjunto, na ordem
-- do nome), sem gatilho, a UNIQUE (empresa_id, id) em oportunidades_acoes, e nada mais kidmais189_* no banco.
DO $$
DECLARE
  achado text;
  tabelas oid[];
  chave oid;
  indice oid;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  SELECT array_agg(to_regclass('public.' || n)::oid) INTO tabelas
    FROM unnest(ARRAY['visita_configuracoes', 'visita_periodos', 'visita_dias_fechados', 'visitas', 'visita_links']) n;
  IF array_position(tabelas, NULL) IS NOT NULL THEN
    RAISE EXCEPTION '189: ausente';
  END IF;
  SELECT encode(sha256(convert_to(string_agg(a.attrelid::regclass::text || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attrelid::regclass::text COLLATE "C", a.attnum), 'UTF8')), 'hex')
    INTO achado
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attrelid = ANY(tabelas) AND a.attnum > 0 AND NOT a.attisdropped;
  IF achado IS DISTINCT FROM '8c85b84953c9338e1457cbc986d5d3449f0d372ef3fc2ef9fcb8e7cccd87162a' THEN
    RAISE EXCEPTION '189: colunas divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(conname || '|' || contype::text || '|' || pg_get_constraintdef(oid) || '|' || convalidated || '|' || condeferrable || '|' || condeferred, E'\n' ORDER BY conname COLLATE "C"), 'UTF8')), 'hex')
    INTO achado FROM pg_constraint WHERE conrelid = ANY(tabelas) AND contype <> 'n';
  IF achado IS DISTINCT FROM '6e7ca7a3f3c93a8b8be5b7ac16452d4aa93fedea67a18467f392e08ad27714da' THEN
    RAISE EXCEPTION '189: restrições divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid) || '|' || indisvalid, E'\n' ORDER BY indexrelid::regclass::text COLLATE "C"), 'UTF8')), 'hex')
    INTO achado FROM pg_index WHERE indrelid = ANY(tabelas);
  IF achado IS DISTINCT FROM 'd97d5d6026135f9e6296e3489a92d9f910eb2986cb37c84e65c6cdba2c72c3e3' THEN
    RAISE EXCEPTION '189: índices divergentes: %', achado;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = ANY(tabelas) AND NOT tgisinternal) THEN
    RAISE EXCEPTION '189: gatilho inesperado';
  END IF;
  SELECT oid, conindid INTO chave, indice FROM pg_constraint WHERE conname = 'kidmais189_acoes_empresa_id_uk' AND conrelid = to_regclass('public.oportunidades_acoes')
     AND contype = 'u' AND pg_get_constraintdef(oid) = 'UNIQUE (empresa_id, id)';
  IF chave IS NULL OR indice IS NULL THEN
    RAISE EXCEPTION '189: chave de oportunidades_acoes ausente ou divergente';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais189\_%' AND conrelid <> ALL(tabelas) AND oid <> chave)
     OR EXISTS (SELECT 1 FROM pg_class c WHERE c.relname LIKE 'kidmais189\_%' AND c.oid <> indice
                  AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = c.oid AND i.indrelid = ANY(tabelas))) THEN
    RAISE EXCEPTION '189: objeto kidmais189_* fora das tabelas de visita';
  END IF;
END $$;
