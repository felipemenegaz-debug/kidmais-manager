-- Somente leitura. Confere o que a 183 deixa: colunas de equipe_pessoas e o conjunto inteiro de restrições das três tabelas (mesma conta
-- do postcheck da 171), sem sobra dos dois CHECKs trocados e sem outro objeto kidmais183_*. Com a 183 presente, o registro confere a 171
-- com estes quatro hashes no lugar dos dela (SUCESSORA_DE_TRECHO '171' via '183' em scripts/migration-generico-production.cjs).
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  SET LOCAL "DateStyle" = 'ISO, MDY';
  SET LOCAL "IntervalStyle" = 'postgres';
  SET LOCAL "TimeZone" = 'UTC';
  IF to_regclass('public.equipe_pessoas') IS NULL OR to_regclass('public.equipe_app_links') IS NULL OR to_regclass('public.equipe_app_eventos') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.equipe_pessoas') AND conname = 'kidmais183_pessoas_exclusao_check') THEN
    RAISE EXCEPTION '183: ausente';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_pessoas'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '0154ffe69ccebe0d24c9bceb5929f810b52ab86b098c930017b620e255a19274' THEN
    RAISE EXCEPTION '183: colunas de equipe_pessoas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_pessoas'::regclass AND contype <> 'n')
     IS DISTINCT FROM '11848d8d045c3d0d995f73c36113b317fe269fdc95590f4de1557ce9a7e1c902' THEN
    RAISE EXCEPTION '183: restrições de equipe_pessoas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_app_links'::regclass AND contype <> 'n')
     IS DISTINCT FROM '203523971a4741a8527b70894e179394703d8b89b8209b24e969f9d46c9580a0' THEN
    RAISE EXCEPTION '183: restrições de equipe_app_links divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_app_eventos'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'cd6be56454ff512a583526420cbe2465b1f34b23146721e4040059684df243c5' THEN
    RAISE EXCEPTION '183: restrições de equipe_app_eventos divergentes';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conname LIKE 'kidmais183\_%') <> 3
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais183\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais183\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais183\_%') THEN
    RAISE EXCEPTION '183: objetos kidmais183_* divergentes';
  END IF;
END $$;
