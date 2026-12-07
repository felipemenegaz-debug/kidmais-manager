-- Somente leitura. Confere a coluna e a definição integral do CHECK validado.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute
                  WHERE attrelid = to_regclass('public.meta_capi_eventos') AND attname = 'fbc' AND NOT attisdropped
                    AND atttypid = 'text'::regtype AND NOT attnotnull AND NOT atthasdef
                    AND attidentity = '' AND attgenerated = '') THEN
    RAISE EXCEPTION '152: esperada a coluna fbc text NULL sem padrão';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.meta_capi_eventos'::regclass AND conname = 'kidmais152_fbc_lead'
                    AND contype = 'c' AND convalidated
                    AND pg_get_constraintdef(oid) = $check$CHECK (((fbc IS NULL) OR ((evento = 'Lead'::text) AND (fbc ~ '^fb[.]1[.][0-9]{10,16}[.][A-Za-z0-9_-]{1,250}[A-Za-z0-9_-]{0,250}$'::text))))$check$) THEN
    RAISE EXCEPTION '152: CHECK kidmais152_fbc_lead ausente ou divergente';
  END IF;
END $$;
