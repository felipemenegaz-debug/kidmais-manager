-- Somente leitura. Confere o que a 180 deixa: colunas, restrições e índices das três tabelas novas (cada conjunto pelo sha256 da
-- lista ordenada das definições), nenhum gatilho nelas e nenhum objeto kidmais180_* fora delas. A 180 não altera tabela existente.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  -- As definições trazem datas e intervalos escritos no estilo da sessão; as assinaturas valem para este.
  SET LOCAL "DateStyle" = 'ISO, MDY';
  SET LOCAL "IntervalStyle" = 'postgres';
  SET LOCAL "TimeZone" = 'UTC';
  IF to_regclass('public.equipe_historico_inicio') IS NULL
     OR to_regclass('public.equipe_escala_fatos') IS NULL
     OR to_regclass('public.equipe_escala_fato_eventos') IS NULL THEN
    RAISE EXCEPTION '180: tabela ausente';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_historico_inicio'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'd8b1cb43de93273d6013af7860cfd4d26fbd0171f8de0dd2dc4d521cacb1bdc3' THEN
    RAISE EXCEPTION '180: colunas de equipe_historico_inicio divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_historico_inicio'::regclass AND contype <> 'n')
     IS DISTINCT FROM '46a098fe1c8f9f0b6306a0f806b2b6d6e7091864bc72bea5e62658081b4b8740' THEN
    RAISE EXCEPTION '180: restrições de equipe_historico_inicio divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_historico_inicio'::regclass)
     IS DISTINCT FROM 'b442aa6a62cbaf9f87e5d689586fbe90f202db415796464e1d832ccb6497643e' THEN
    RAISE EXCEPTION '180: índices de equipe_historico_inicio divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_escala_fatos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '1e14d87e25221e73c93f752f7d0109ea6d6d3c452b8ebcad2cbc7f8a4375bd34' THEN
    RAISE EXCEPTION '180: colunas de equipe_escala_fatos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_escala_fatos'::regclass AND contype <> 'n')
     IS DISTINCT FROM '4ffe9c4aac06b705575f65f36a83ca556ddda73e5fe238a5cf340191452c3638' THEN
    RAISE EXCEPTION '180: restrições de equipe_escala_fatos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_escala_fatos'::regclass)
     IS DISTINCT FROM '041e94f6b569f91999864eae8cb9dfc786a058f6792b09c1cfe2b05b6520ae2b' THEN
    RAISE EXCEPTION '180: índices de equipe_escala_fatos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_escala_fato_eventos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'd2aa31c55fed705ea1ce7186108baa8c4e21ab297d6fd5610eaccc5e548b1455' THEN
    RAISE EXCEPTION '180: colunas de equipe_escala_fato_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_escala_fato_eventos'::regclass AND contype <> 'n')
     IS DISTINCT FROM '7db594988043ca7ef664bf0b48f56b39ae03d63ed51a619544b499d3496fd43a' THEN
    RAISE EXCEPTION '180: restrições de equipe_escala_fato_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_escala_fato_eventos'::regclass)
     IS DISTINCT FROM '9d659c3674ec22d11be5f9406f234455cb31f04569c38f68860e1bf53d723e3e' THEN
    RAISE EXCEPTION '180: índices de equipe_escala_fato_eventos divergentes';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgrelid = ANY (ARRAY['public.equipe_historico_inicio'::regclass, 'public.equipe_escala_fatos'::regclass, 'public.equipe_escala_fato_eventos'::regclass])) THEN
    RAISE EXCEPTION '180: gatilho inesperado nas tabelas da 180';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais180\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais180\_%')
     OR EXISTS (SELECT 1 FROM pg_class c WHERE c.relname LIKE 'kidmais180\_%' AND NOT EXISTS (
          SELECT 1 FROM pg_index i WHERE i.indexrelid = c.oid AND i.indrelid = ANY (ARRAY['public.equipe_historico_inicio'::regclass, 'public.equipe_escala_fatos'::regclass, 'public.equipe_escala_fato_eventos'::regclass])))
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais180\_%' AND conrelid <> ALL (ARRAY['public.equipe_historico_inicio'::regclass, 'public.equipe_escala_fatos'::regclass, 'public.equipe_escala_fato_eventos'::regclass])) THEN
    RAISE EXCEPTION '180: objeto kidmais180_* inesperado';
  END IF;
  IF (SELECT count(*) FROM public.equipe_historico_inicio) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION '180: começo do registro ausente';
  END IF;
END $$;
