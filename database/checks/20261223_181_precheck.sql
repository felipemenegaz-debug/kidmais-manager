-- Somente leitura. O registro só instala a 181 sobre a 168 e a 171, com os dois CHECKs de origem da 168 e sem nada kidmais181_*.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regclass('public.festa_vaga_aceites') IS NULL OR to_regclass('public.festa_equipe_convite_eventos') IS NULL
     OR to_regclass('public.equipe_app_sessoes') IS NULL THEN
    RAISE EXCEPTION '181 requer a 168 e a 171';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais181\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais181\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais181\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais181\_%') THEN
    RAISE EXCEPTION '181 já presente ou divergente';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.festa_vaga_aceites'::regclass AND conname = 'kidmais168_aceites_origem_check' AND contype = 'c' AND convalidated) <> 1
     OR (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.festa_equipe_convite_eventos'::regclass AND conname = 'kidmais168_eventos_origem_check' AND contype = 'c' AND convalidated) <> 1 THEN
    RAISE EXCEPTION '181: CHECKs de origem da 168 ausentes';
  END IF;
END $$;
