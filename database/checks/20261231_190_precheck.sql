-- Somente leitura. O registro só instala a 190 sobre a 187 e a 120, sem a tabela e sem nada kidmais190_* no banco.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regclass('public.festa_chegadas') IS NULL OR to_regclass('public.financeiro_entradas_liquidacoes') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financeiro_entradas_manuais_empresa_uk' AND conrelid = 'public.financeiro_entradas_manuais'::regclass) THEN
    RAISE EXCEPTION '190 requer a 187 e a 120';
  END IF;
  IF to_regclass('public.festa_conferencias') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais190\_%') OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais190\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais190\_%') OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais190\_%') THEN
    RAISE EXCEPTION '190 já presente ou divergente';
  END IF;
END $$;
