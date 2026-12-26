-- Somente leitura. Confere o que a 185 deixa em festa_equipe_eventos: as colunas (usuario_id aceita nulo), o conjunto inteiro de restrições
-- (com kidmais185_eventos_autor_check validado) e nada mais kidmais185_* no banco. São as mesmas contas dos postchecks da 167 e da 170: com
-- a 185 presente, o registro confere as duas com estes hashes (SUCESSORA_DE_TRECHO via '185' em scripts/migration-generico-production.cjs).
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.festa_equipe_eventos') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.festa_equipe_eventos'::regclass AND conname = 'kidmais185_eventos_autor_check'
                     AND contype = 'c' AND convalidated) THEN
    RAISE EXCEPTION '185: ausente';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.festa_equipe_eventos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '937fbe0fe6c26c800079c73b5f4789a007b1515c0b7f3ec4f631892dce339496' THEN
    RAISE EXCEPTION '185: colunas de festa_equipe_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_equipe_eventos'::regclass AND contype <> 'n')
     IS DISTINCT FROM '16962c01df9b616cd3f15faa4bf7f848f4719faa771943aa4fda4393f1ccd397' THEN
    RAISE EXCEPTION '185: restrições de festa_equipe_eventos divergentes';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conname LIKE 'kidmais185\_%') <> 1
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais185\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais185\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais185\_%') THEN
    RAISE EXCEPTION '185: objetos kidmais185_* divergentes';
  END IF;
END $$;
