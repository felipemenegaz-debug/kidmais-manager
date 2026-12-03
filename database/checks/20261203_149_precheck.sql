-- 149 precheck PREPARADO, NÃO EXECUTADO. Somente leitura. Confere a 069 (public.aceites_documentos_legais) com o CHECK
-- 'aceites_origem_check' original e nada da 149.
BEGIN TRANSACTION READ ONLY;
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;
DO $$
BEGIN
  IF to_regclass('public.aceites_documentos_legais') IS NULL THEN
    RAISE EXCEPTION '149 precheck: exige a 069';
  END IF;
  IF (SELECT count(*) FROM pg_constraint c
       WHERE c.conrelid = 'public.aceites_documentos_legais'::regclass AND c.conname = 'aceites_origem_check'
         AND c.contype = 'c' AND c.convalidated
         AND pg_get_constraintdef(c.oid) = 'CHECK ((origem = ANY (ARRAY[''CADASTRO''::text, ''NOVA_EMPRESA''::text])))') <> 1 THEN
    RAISE EXCEPTION '149 precheck: CHECK de origem fora do formato da 069 (ou 149 já presente)';
  END IF;
END $$;
SELECT current_database() AS banco, true AS aprovado;
ROLLBACK;
