-- Somente leitura. O registro só instala sobre a fila da 147 sem objetos da 152.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = to_regclass('public.meta_capi_eventos') AND conname = 'kidmais147_evento'
                    AND contype = 'c' AND convalidated) THEN
    RAISE EXCEPTION '152 requer a fila de eventos da 147';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute
              WHERE attrelid = 'public.meta_capi_eventos'::regclass AND attname = 'fbc' AND NOT attisdropped)
     OR EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.meta_capi_eventos'::regclass AND conname = 'kidmais152_fbc_lead') THEN
    RAISE EXCEPTION '152 já presente ou divergente';
  END IF;
END $$;
