-- Somente leitura. A 186 criou só proposta_fechamento_opcoes, com as colunas, restrições, índices, gatilhos e corpos esperados (hash de cada
-- conjunto, na ordem do nome), e nada mais kidmais186_* no banco. Nada da 151 muda: o postcheck dela continua valendo como está.
DO $$
DECLARE achado text;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.proposta_fechamento_opcoes') IS NULL THEN
    RAISE EXCEPTION '186: ausente';
  END IF;
  SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum)
    INTO achado
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attrelid = 'public.proposta_fechamento_opcoes'::regclass AND a.attnum > 0 AND NOT a.attisdropped;
  IF achado IS DISTINCT FROM 'id:uuid:true:gen_random_uuid(),empresa_id:uuid:true:-,proposta_id:uuid:true:-,conjunto_id:uuid:true:-,versao_id:uuid:true:-,'
                          || 'ordem:smallint:true:-,nome:text:true:-,recomendada:boolean:true:false' THEN
    RAISE EXCEPTION '186: colunas divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(conname || '|' || contype::text || '|' || pg_get_constraintdef(oid) || '|' || convalidated || '|' || condeferrable || '|' || condeferred, E'\n' ORDER BY conname), 'UTF8')), 'hex')
    INTO achado FROM pg_constraint WHERE conrelid = 'public.proposta_fechamento_opcoes'::regclass AND contype <> 'n';
  IF achado IS DISTINCT FROM 'c3dc5bbae958e6871b59ca7260e34feb798be78c5330aa7c6584cfc3b6ee7146' THEN
    RAISE EXCEPTION '186: restrições divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid) || '|' || indisvalid, E'\n' ORDER BY indexrelid::regclass::text), 'UTF8')), 'hex')
    INTO achado FROM pg_index WHERE indrelid = 'public.proposta_fechamento_opcoes'::regclass;
  IF achado IS DISTINCT FROM 'e8e1924fb85f8aff7ac3e28c91833f021f90a51bb49516e147fc40a3e4a3e32b' THEN
    RAISE EXCEPTION '186: índices divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(pg_get_triggerdef(oid) || '|' || tgenabled::text, E'\n' ORDER BY tgname), 'UTF8')), 'hex')
    INTO achado FROM pg_trigger WHERE tgrelid = 'public.proposta_fechamento_opcoes'::regclass AND NOT tgisinternal;
  IF achado IS DISTINCT FROM '47c008d5eb667e665390ec7d4ecae618957849c727c50669c5ab56b529a2bae6' THEN
    RAISE EXCEPTION '186: gatilhos divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(replace(pg_get_functiondef(oid), chr(13), ''), E'\n' ORDER BY proname), 'UTF8')), 'hex')
    INTO achado FROM pg_proc WHERE proname LIKE 'kidmais186\_%';
  IF achado IS DISTINCT FROM 'dbaab9ba7c981e939ca1091aff4743c244decefcc1bb6817d7b2e532c0c683f2' THEN
    RAISE EXCEPTION '186: funções divergentes: %', achado;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais186\_%' AND conrelid <> 'public.proposta_fechamento_opcoes'::regclass)
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais186\_%' AND tgrelid <> 'public.proposta_fechamento_opcoes'::regclass)
     OR EXISTS (SELECT 1 FROM pg_class c WHERE c.relname LIKE 'kidmais186\_%'
                  AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = c.oid AND i.indrelid = 'public.proposta_fechamento_opcoes'::regclass)) THEN
    RAISE EXCEPTION '186: objeto kidmais186_* fora de proposta_fechamento_opcoes';
  END IF;
END $$;
