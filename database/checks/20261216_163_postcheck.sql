-- Somente leitura. kidmais019_ocupa(uuid) com a definição exata da 163 (sha256 do pg_get_functiondef sem CR: texto, linguagem,
-- STABLE, não STRICT, sem SECURITY DEFINER e o search_path) e sem sobrecarga.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.kidmais019_ocupa(uuid)'))
     IS DISTINCT FROM 'a1c9649f72ec05c50a8788b427bdb13a895fbd821ed20d36255f8329b2e638e4' THEN
    RAISE EXCEPTION '163: definição divergente ou ausente da função kidmais019_ocupa(uuid)';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'kidmais019_ocupa') <> 1 THEN
    RAISE EXCEPTION '163: kidmais019_ocupa com sobrecarga no schema public';
  END IF;
END $$;
