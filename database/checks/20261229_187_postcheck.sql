-- Somente leitura. A 187 criou só as três tabelas da porta, com as colunas, restrições, índices, gatilhos e corpos esperados (hash de cada
-- conjunto, na ordem do nome), e nada mais kidmais187_* no banco.
DO $$
DECLARE
  achado text;
  tabelas oid[];
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.porta_regras_empresa') IS NULL OR to_regclass('public.festa_porta_regras') IS NULL OR to_regclass('public.festa_chegadas') IS NULL THEN
    RAISE EXCEPTION '187: ausente';
  END IF;
  tabelas := ARRAY['public.porta_regras_empresa'::regclass::oid, 'public.festa_porta_regras'::regclass::oid, 'public.festa_chegadas'::regclass::oid];
  SELECT encode(sha256(convert_to(string_agg(a.attrelid::regclass::text || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attrelid::regclass::text, a.attnum), 'UTF8')), 'hex')
    INTO achado
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attrelid = ANY(tabelas) AND a.attnum > 0 AND NOT a.attisdropped;
  IF achado IS DISTINCT FROM 'f01901142b056877f84d12612d0203dacb9e8c5dda6bc6be30ba82ce86d78bad' THEN
    RAISE EXCEPTION '187: colunas divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(conname || '|' || contype::text || '|' || pg_get_constraintdef(oid) || '|' || convalidated || '|' || condeferrable || '|' || condeferred, E'\n' ORDER BY conname), 'UTF8')), 'hex')
    INTO achado FROM pg_constraint WHERE conrelid = ANY(tabelas) AND contype <> 'n';
  IF achado IS DISTINCT FROM 'ab953aa724b701e3cc3360c2239d980f2ae54b21dfac45bc815d2ac05063223f' THEN
    RAISE EXCEPTION '187: restrições divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid) || '|' || indisvalid, E'\n' ORDER BY indexrelid::regclass::text), 'UTF8')), 'hex')
    INTO achado FROM pg_index WHERE indrelid = ANY(tabelas);
  IF achado IS DISTINCT FROM '314667248eba387e4c2315e4ac13f8d7a47ddd802b7bd183c12b42efa900aecb' THEN
    RAISE EXCEPTION '187: índices divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(pg_get_triggerdef(oid) || '|' || tgenabled::text, E'\n' ORDER BY tgname), 'UTF8')), 'hex')
    INTO achado FROM pg_trigger WHERE tgrelid = ANY(tabelas) AND NOT tgisinternal;
  IF achado IS DISTINCT FROM '883ef1e32090d67e1c1c77c7a383d3ec54287eff86dbaaf2f0254ea45e8297f9' THEN
    RAISE EXCEPTION '187: gatilhos divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(replace(pg_get_functiondef(oid), chr(13), ''), E'\n' ORDER BY proname), 'UTF8')), 'hex')
    INTO achado FROM pg_proc WHERE proname LIKE 'kidmais187\_%';
  IF achado IS DISTINCT FROM '97b7008bfb1ae8727c0744b4773d994b4af2c63f0b62fb9a1728b633e748b3b1' THEN
    RAISE EXCEPTION '187: funções divergentes: %', achado;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais187\_%' AND conrelid <> ALL(tabelas))
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais187\_%' AND tgrelid <> ALL(tabelas))
     OR EXISTS (SELECT 1 FROM pg_class c WHERE c.relname LIKE 'kidmais187\_%'
                  AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = c.oid AND i.indrelid = ANY(tabelas))) THEN
    RAISE EXCEPTION '187: objeto kidmais187_* fora das tabelas da porta';
  END IF;
END $$;
