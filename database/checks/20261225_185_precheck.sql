-- Somente leitura. O registro só instala a 185 sobre a 167 e a 170, com usuario_id de festa_equipe_eventos ainda obrigatória e sem nada
-- kidmais185_* no banco.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.festa_equipe_eventos') IS NULL OR to_regclass('public.prestadores') IS NULL THEN
    RAISE EXCEPTION '185 requer a 167';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.festa_equipe_eventos'::regclass AND conname = 'kidmais167_eventos_tipo_check'
                  AND contype = 'c' AND convalidated AND pg_get_constraintdef(oid) LIKE '%SUGESTAO_APLICADA%') THEN
    RAISE EXCEPTION '185 requer a 170';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais185\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais185\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais185\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais185\_%')
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.festa_equipe_eventos'::regclass AND attname = 'usuario_id' AND attnotnull) THEN
    RAISE EXCEPTION '185 já presente ou divergente';
  END IF;
END $$;
