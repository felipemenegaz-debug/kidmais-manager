-- 149 postcheck PREPARADO, NÃO EXECUTADO. Somente leitura. Confere o CHECK de origem no formato da 149, validado, e que
-- o gatilho de só inserção da 069 continua sendo o único gatilho da tabela.
BEGIN TRANSACTION READ ONLY;
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_constraint c
       WHERE c.conrelid = 'public.aceites_documentos_legais'::regclass AND c.conname = 'aceites_origem_check'
         AND c.contype = 'c' AND c.convalidated
         AND pg_get_constraintdef(c.oid) = 'CHECK ((origem = ANY (ARRAY[''CADASTRO''::text, ''NOVA_EMPRESA''::text, ''CONVITE_GESTAO''::text])))') <> 1 THEN
    RAISE EXCEPTION '149 postcheck: CHECK de origem fora do formato da 149';
  END IF;
  IF (SELECT string_agg(t.tgname, ',' ORDER BY t.tgname) FROM pg_trigger t
       WHERE t.tgrelid = 'public.aceites_documentos_legais'::regclass AND NOT t.tgisinternal) IS DISTINCT FROM 'aceites_069_somente_insercao_trg' THEN
    RAISE EXCEPTION '149 postcheck: gatilhos de aceites_documentos_legais divergentes';
  END IF;
END $$;
SELECT current_database() AS banco, true AS aprovado;
ROLLBACK;
