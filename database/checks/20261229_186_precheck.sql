-- Somente leitura. O registro só instala a 186 sobre a 151, sem proposta_fechamento_opcoes e sem nada kidmais186_* no banco.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regclass('public.proposta_fechamento_versoes') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.proposta_fechamento_versoes')
                      AND conname = 'kidmais151_versao_empresa_proposta_id_uk' AND contype = 'u') THEN
    RAISE EXCEPTION '186 requer a 151';
  END IF;
  IF to_regclass('public.proposta_fechamento_opcoes') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais186\_%') OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais186\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais186\_%') OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais186\_%') THEN
    RAISE EXCEPTION '186 já presente ou divergente';
  END IF;
END $$;
