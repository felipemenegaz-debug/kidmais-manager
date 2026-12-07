-- Aditiva, sem atualização de linhas. Requer a fila da 147. Antecessora no registro: 151.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

ALTER TABLE public.meta_capi_eventos ADD COLUMN IF NOT EXISTS fbc text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.meta_capi_eventos'::regclass AND conname = 'kidmais152_fbc_lead') THEN
    -- O PostgreSQL limita cada quantificador com chaves a 255 repetições.
    ALTER TABLE public.meta_capi_eventos ADD CONSTRAINT kidmais152_fbc_lead
      CHECK (fbc IS NULL OR (evento = 'Lead' AND fbc ~ '^fb[.]1[.][0-9]{10,16}[.][A-Za-z0-9_-]{1,250}[A-Za-z0-9_-]{0,250}$'));
  END IF;
END $$;
COMMIT;
