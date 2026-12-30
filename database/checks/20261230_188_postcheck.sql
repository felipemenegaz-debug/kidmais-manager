-- Somente leitura. A 188 criou só as duas tabelas dos lembretes, com as colunas, restrições, índices, gatilhos e corpos esperados (hash de cada
-- conjunto, na ordem do nome), e nada mais kidmais188_* no banco.
DO $$
DECLARE
  achado text;
  tabelas oid[];
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.lembrete_pausas') IS NULL OR to_regclass('public.lembrete_liberacoes') IS NULL THEN
    RAISE EXCEPTION '188: ausente';
  END IF;
  tabelas := ARRAY['public.lembrete_pausas'::regclass::oid, 'public.lembrete_liberacoes'::regclass::oid];
  SELECT encode(sha256(convert_to(string_agg(a.attrelid::regclass::text || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attrelid::regclass::text, a.attnum), 'UTF8')), 'hex')
    INTO achado
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attrelid = ANY(tabelas) AND a.attnum > 0 AND NOT a.attisdropped;
  IF achado IS DISTINCT FROM 'b4b31b56bf36b49bebf5ac18ff9ae0097c0d57226cb68dedec4d92fec274d0cd' THEN
    RAISE EXCEPTION '188: colunas divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(conname || '|' || contype::text || '|' || pg_get_constraintdef(oid) || '|' || convalidated || '|' || condeferrable || '|' || condeferred, E'\n' ORDER BY conname), 'UTF8')), 'hex')
    INTO achado FROM pg_constraint WHERE conrelid = ANY(tabelas) AND contype <> 'n';
  IF achado IS DISTINCT FROM 'c4d3c12904b272c7aeaf938ffe99897f0cd50147ef457722c4ad197f75ea5f5f' THEN
    RAISE EXCEPTION '188: restrições divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid) || '|' || indisvalid, E'\n' ORDER BY indexrelid::regclass::text), 'UTF8')), 'hex')
    INTO achado FROM pg_index WHERE indrelid = ANY(tabelas);
  IF achado IS DISTINCT FROM '20f2a6a06cd6fa45b1f17a41fea178268a12d7caaea504c31d43f0b97a649237' THEN
    RAISE EXCEPTION '188: índices divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(pg_get_triggerdef(oid) || '|' || tgenabled::text, E'\n' ORDER BY tgname), 'UTF8')), 'hex')
    INTO achado FROM pg_trigger WHERE tgrelid = ANY(tabelas) AND NOT tgisinternal;
  IF achado IS DISTINCT FROM '03d91909d9b1a69b193e4a9d7bed67dbf3001a2cb1893a8daee792b67f6fc4d6' THEN
    RAISE EXCEPTION '188: gatilhos divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(replace(pg_get_functiondef(oid), chr(13), ''), E'\n' ORDER BY proname), 'UTF8')), 'hex')
    INTO achado FROM pg_proc WHERE proname LIKE 'kidmais188\_%';
  IF achado IS DISTINCT FROM '7ac88791b29a71b49e705cde11acb62296a7777f38f2408b97487bd43f1904f3' THEN
    RAISE EXCEPTION '188: funções divergentes: %', achado;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais188\_%' AND conrelid <> ALL(tabelas))
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais188\_%' AND tgrelid <> ALL(tabelas))
     OR EXISTS (SELECT 1 FROM pg_class c WHERE c.relname LIKE 'kidmais188\_%'
                  AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = c.oid AND i.indrelid = ANY(tabelas))) THEN
    RAISE EXCEPTION '188: objeto kidmais188_* fora das tabelas dos lembretes';
  END IF;
END $$;
