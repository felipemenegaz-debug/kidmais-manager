-- Somente leitura. A 190 criou só a tabela festa_conferencias, com as colunas, restrições, índices, gatilhos e corpos esperados (hash de cada
-- conjunto, na ordem do nome), e nada mais kidmais190_* no banco.
DO $$
DECLARE
  achado text;
  tabelas oid[];
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.festa_conferencias') IS NULL THEN
    RAISE EXCEPTION '190: ausente';
  END IF;
  tabelas := ARRAY['public.festa_conferencias'::regclass::oid];
  SELECT encode(sha256(convert_to(string_agg(a.attrelid::regclass::text || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attrelid::regclass::text, a.attnum), 'UTF8')), 'hex')
    INTO achado
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attrelid = ANY(tabelas) AND a.attnum > 0 AND NOT a.attisdropped;
  IF achado IS DISTINCT FROM '347d06ddb65279e9db479d8ea7aceb379e247f923d692a7f34196ee2279e0c6d' THEN
    RAISE EXCEPTION '190: colunas divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(conname || '|' || contype::text || '|' || pg_get_constraintdef(oid) || '|' || convalidated || '|' || condeferrable || '|' || condeferred, E'\n' ORDER BY conname), 'UTF8')), 'hex')
    INTO achado FROM pg_constraint WHERE conrelid = ANY(tabelas) AND contype <> 'n';
  IF achado IS DISTINCT FROM '3bb855d67cdcddda5d51cb292f347b210723a4a85262814654753cf579de1cd8' THEN
    RAISE EXCEPTION '190: restrições divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid) || '|' || indisvalid, E'\n' ORDER BY indexrelid::regclass::text), 'UTF8')), 'hex')
    INTO achado FROM pg_index WHERE indrelid = ANY(tabelas);
  IF achado IS DISTINCT FROM 'a2fc63099fec123d2ea38f1f480ad306465dcbb91ab7eeba653f5a6f96bd83c1' THEN
    RAISE EXCEPTION '190: índices divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(pg_get_triggerdef(oid) || '|' || tgenabled::text, E'\n' ORDER BY tgname), 'UTF8')), 'hex')
    INTO achado FROM pg_trigger WHERE tgrelid = ANY(tabelas) AND NOT tgisinternal;
  IF achado IS DISTINCT FROM '7b4d4a46def3abce8ad81b24d980f1f98cbc13a206e8f8e409f98f9698e01bef' THEN
    RAISE EXCEPTION '190: gatilhos divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(replace(pg_get_functiondef(oid), chr(13), ''), E'\n' ORDER BY proname), 'UTF8')), 'hex')
    INTO achado FROM pg_proc WHERE proname LIKE 'kidmais190\_%';
  IF achado IS DISTINCT FROM 'c8c592fc46dd6e2708fbd813bd10d0f62a0ee3b2a94cc29fbe47f460f45aeb36' THEN
    RAISE EXCEPTION '190: funções divergentes: %', achado;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais190\_%' AND conrelid <> ALL(tabelas))
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais190\_%' AND tgrelid <> ALL(tabelas))
     OR EXISTS (SELECT 1 FROM pg_class c WHERE c.relname LIKE 'kidmais190\_%'
                  AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = c.oid AND i.indrelid = ANY(tabelas))) THEN
    RAISE EXCEPTION '190: objeto kidmais190_* fora da tabela festa_conferencias';
  END IF;
END $$;
