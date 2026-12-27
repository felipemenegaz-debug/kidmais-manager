-- Somente leitura. O registro só instala a 183 sobre a 171 e a 181, com os dois CHECKs da 171 que ela troca e sem nada kidmais183_*.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regclass('public.equipe_pessoas') IS NULL OR to_regclass('public.equipe_app_links') IS NULL OR to_regclass('public.equipe_app_eventos') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.festa_equipe_convite_eventos') AND conname = 'kidmais181_eventos_origem_check' AND convalidated) THEN
    RAISE EXCEPTION '183 requer a 171 e a 181';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais183\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais183\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais183\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais183\_%')
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.equipe_pessoas'::regclass AND attname IN ('excluida_em', 'menor_na_exclusao') AND NOT attisdropped) THEN
    RAISE EXCEPTION '183 já presente ou divergente';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE contype = 'c' AND convalidated
        AND ((conrelid = 'public.equipe_app_links'::regclass AND conname = 'kidmais171_links_motivo_check')
          OR (conrelid = 'public.equipe_app_eventos'::regclass AND conname = 'kidmais171_eventos_tipo_check'))) <> 2 THEN
    RAISE EXCEPTION '183: CHECKs da 171 ausentes';
  END IF;
  IF (SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.equipe_pessoas'::regclass AND attname IN ('cpf', 'nome', 'email', 'telefone', 'nascimento')
        AND NOT attisdropped AND attnotnull) <> 5 THEN
    RAISE EXCEPTION '183: colunas de equipe_pessoas divergentes';
  END IF;
END $$;
