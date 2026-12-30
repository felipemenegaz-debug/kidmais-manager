-- Somente leitura. O registro só instala a 187 sobre a 016, a 056, a 073 e a 074, sem as três tabelas e sem nada kidmais187_* no banco.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regclass('public.festas') IS NULL OR to_regclass('public.festa_membership_capacidades') IS NULL
     OR to_regclass('public.convites') IS NULL OR to_regclass('public.convite_familias') IS NULL THEN
    RAISE EXCEPTION '187 requer a 016, a 056, a 073 e a 074';
  END IF;
  IF to_regclass('public.porta_regras_empresa') IS NOT NULL OR to_regclass('public.festa_porta_regras') IS NOT NULL
     OR to_regclass('public.festa_chegadas') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais187\_%') OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais187\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais187\_%') OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais187\_%') THEN
    RAISE EXCEPTION '187 já presente ou divergente';
  END IF;
END $$;
