-- Somente leitura. A 189 criou só as cinco tabelas de visita, com as colunas, restrições e índices esperados (hash de cada conjunto, na ordem
-- do nome), sem gatilho, e nada mais kidmais189_* no banco.
DO $$
DECLARE
  achado text;
  tabelas oid[];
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
  IF achado IS DISTINCT FROM '6c41c87a9043623680b166fbc8d02deeac25f96f7fec10338ef49ec1dc86310c' THEN
    RAISE EXCEPTION '189: colunas divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(conname || '|' || contype::text || '|' || pg_get_constraintdef(oid) || '|' || convalidated || '|' || condeferrable || '|' || condeferred, E'\n' ORDER BY conname COLLATE "C"), 'UTF8')), 'hex')
    INTO achado FROM pg_constraint WHERE conrelid = ANY(tabelas) AND contype <> 'n';
  IF achado IS DISTINCT FROM '0ac099a28b933884ee7916e5c5efa761f3b128fcf32e4c3ded6c54e449ae1979' THEN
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
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais189\_%' AND conrelid <> ALL(tabelas))
     OR EXISTS (SELECT 1 FROM pg_class c WHERE c.relname LIKE 'kidmais189\_%'
                  AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = c.oid AND i.indrelid = ANY(tabelas))) THEN
    RAISE EXCEPTION '189: objeto kidmais189_* fora das tabelas de visita';
  END IF;
END $$;
