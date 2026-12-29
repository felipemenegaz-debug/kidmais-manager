-- Somente leitura. A 186 criou só proposta_fechamento_opcoes e o índice único de que a ligação dela precisa, com as colunas, restrições, índices, gatilhos e corpos esperados (hash de cada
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
                          || 'ordem:smallint:true:-,nome:text:true:-,recomendada:boolean:true:false,publicada:boolean:true:false' THEN
    RAISE EXCEPTION '186: colunas divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(conname || '|' || contype::text || '|' || pg_get_constraintdef(oid) || '|' || convalidated || '|' || condeferrable || '|' || condeferred, E'\n' ORDER BY conname), 'UTF8')), 'hex')
    INTO achado FROM pg_constraint WHERE conrelid = 'public.proposta_fechamento_opcoes'::regclass AND contype <> 'n';
  IF achado IS DISTINCT FROM '4f06447e0ab3fbdffd0e6cf754580d980303086e3c7ff4b88e6ce88094f1f386' THEN
    RAISE EXCEPTION '186: restrições divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid) || '|' || indisvalid, E'\n' ORDER BY indexrelid::regclass::text), 'UTF8')), 'hex')
    INTO achado FROM pg_index WHERE indrelid = 'public.proposta_fechamento_opcoes'::regclass;
  IF achado IS DISTINCT FROM 'e8e1924fb85f8aff7ac3e28c91833f021f90a51bb49516e147fc40a3e4a3e32b' THEN
    RAISE EXCEPTION '186: índices divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(pg_get_triggerdef(oid) || '|' || tgenabled::text, E'\n' ORDER BY tgname), 'UTF8')), 'hex')
    INTO achado FROM pg_trigger WHERE tgrelid = 'public.proposta_fechamento_opcoes'::regclass AND NOT tgisinternal;
  IF achado IS DISTINCT FROM 'b758fe82114c69bceececa2ae00dffab0cd88188c080d7c0a650b784dd806ac4' THEN
    RAISE EXCEPTION '186: gatilhos divergentes: %', achado;
  END IF;
  SELECT encode(sha256(convert_to(string_agg(replace(pg_get_functiondef(oid), chr(13), ''), E'\n' ORDER BY proname), 'UTF8')), 'hex')
    INTO achado FROM pg_proc WHERE proname LIKE 'kidmais186\_%';
  IF achado IS DISTINCT FROM '1e913d02f12b4903c04e93aa6c6ab1b59d19baf55e7b679e50722878d722db92' THEN
    RAISE EXCEPTION '186: funções divergentes: %', achado;
  END IF;
  IF (SELECT pg_get_indexdef(i.indexrelid) || '|' || i.indisvalid FROM pg_index i WHERE i.indexrelid = to_regclass('public.kidmais186_versao_publicada_uk'))
     IS DISTINCT FROM 'CREATE UNIQUE INDEX kidmais186_versao_publicada_uk ON public.proposta_fechamento_versoes USING btree (empresa_id, proposta_id, id, publicada)|true' THEN
    RAISE EXCEPTION '186: índice da ligação divergente';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais186\_%' AND conrelid <> 'public.proposta_fechamento_opcoes'::regclass)
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais186\_%' AND tgrelid <> 'public.proposta_fechamento_opcoes'::regclass)
     OR EXISTS (SELECT 1 FROM pg_class c WHERE c.relname LIKE 'kidmais186\_%' AND c.relname <> 'kidmais186_versao_publicada_uk'
                  AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = c.oid AND i.indrelid = 'public.proposta_fechamento_opcoes'::regclass)) THEN
    RAISE EXCEPTION '186: objeto kidmais186_* fora de proposta_fechamento_opcoes';
  END IF;
END $$;
