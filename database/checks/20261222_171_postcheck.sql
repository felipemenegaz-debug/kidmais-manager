-- Somente leitura. Confere o que a 171 deixa: colunas, restrições e índices das cinco tabelas novas (cada conjunto pelo sha256
-- da lista ordenada das definições), nenhum gatilho nelas e nenhuma função, tabela, índice ou gatilho kidmais171_* fora delas.
-- As tabelas da 167 (prestadores) e usuarios_administrativos seguem conferidas pelos postchecks delas; a 171 não as altera.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  -- As definições trazem datas e intervalos escritos no estilo da sessão; as assinaturas valem para este.
  SET LOCAL "DateStyle" = 'ISO, MDY';
  SET LOCAL "IntervalStyle" = 'postgres';
  SET LOCAL "TimeZone" = 'UTC';
  IF to_regclass('public.equipe_pessoas') IS NULL OR to_regclass('public.equipe_app_links') IS NULL
     OR to_regclass('public.equipe_pessoa_vinculos') IS NULL OR to_regclass('public.equipe_app_sessoes') IS NULL
     OR to_regclass('public.equipe_app_eventos') IS NULL THEN
    RAISE EXCEPTION '171: tabela ausente';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_pessoas'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '25c38106477651b86d9bf3e60923fea5865f6f9e2aceee987f98e7bd02be2716' THEN
    RAISE EXCEPTION '171: colunas de equipe_pessoas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_pessoas'::regclass AND contype <> 'n')
     IS DISTINCT FROM '44ba3455ef758db9b55a253d8d2607bf2dce44092b6d634049261041cc4f1eaf' THEN
    RAISE EXCEPTION '171: restrições de equipe_pessoas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_pessoas'::regclass)
     IS DISTINCT FROM '8d62bd7ce42a2cea7332558203badd775b0051bce256104abf3888b1feef48b9' THEN
    RAISE EXCEPTION '171: índices de equipe_pessoas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_app_links'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '1851e05db2860775765f405aa977e89f664ce42299162557e0a896e99beab7cd' THEN
    RAISE EXCEPTION '171: colunas de equipe_app_links divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_app_links'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'd319a7b06b68724ecfeac16daa788321b793460487831906a9404786506b5d4a' THEN
    RAISE EXCEPTION '171: restrições de equipe_app_links divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_app_links'::regclass)
     IS DISTINCT FROM '49c723aaaf4608490589a2b3b073dce26c682534a8c9fd15f6a4f8ecf8b59c0b' THEN
    RAISE EXCEPTION '171: índices de equipe_app_links divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_pessoa_vinculos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'c50b5bf1cbd3eac3d103016718e4cf7d97d2b01ab712b991a4e3af3821f314a2' THEN
    RAISE EXCEPTION '171: colunas de equipe_pessoa_vinculos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_pessoa_vinculos'::regclass AND contype <> 'n')
     IS DISTINCT FROM '73e1d9dc8a56f2d64a3a7bde8fffa158bab5429d0688401e6c62b5a330e94244' THEN
    RAISE EXCEPTION '171: restrições de equipe_pessoa_vinculos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_pessoa_vinculos'::regclass)
     IS DISTINCT FROM '73d13626abb88ec66dd827d86e6e29025203e1577204ab8254ec38e3118bbcd2' THEN
    RAISE EXCEPTION '171: índices de equipe_pessoa_vinculos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_app_sessoes'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'e4af8a07a2a4b65592eb7424f50e3a5e4d9630852521b6f3157c5195e4fdebce' THEN
    RAISE EXCEPTION '171: colunas de equipe_app_sessoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_app_sessoes'::regclass AND contype <> 'n')
     IS DISTINCT FROM '206b20e1247911d6a667253a40344bc09e964399513f2dd20aeb8ef5b288d193' THEN
    RAISE EXCEPTION '171: restrições de equipe_app_sessoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_app_sessoes'::regclass)
     IS DISTINCT FROM '8564920410fbcb2fd39461deb85b2f3754929d3049165d098c3eaf4c4fcd247a' THEN
    RAISE EXCEPTION '171: índices de equipe_app_sessoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_app_eventos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '5c42695cefaeee609da84908fde6b85525a29511c0b3392e0cf120b89e638641' THEN
    RAISE EXCEPTION '171: colunas de equipe_app_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_app_eventos'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'd6dcfbe4019ff45f90f4f0a5337d7ffe52406b8b530da15bd1bc072c6608ba0f' THEN
    RAISE EXCEPTION '171: restrições de equipe_app_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_app_eventos'::regclass)
     IS DISTINCT FROM 'bb8dd7b211258d3b71f561429c9fb999df5288b812512c10e8406e6765be8386' THEN
    RAISE EXCEPTION '171: índices de equipe_app_eventos divergentes';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN ('public.equipe_pessoas'::regclass, 'public.equipe_app_links'::regclass,
               'public.equipe_pessoa_vinculos'::regclass, 'public.equipe_app_sessoes'::regclass, 'public.equipe_app_eventos'::regclass)) THEN
    RAISE EXCEPTION '171: gatilho inesperado nas tabelas da 171';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais171\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais171\_%')
     OR EXISTS (SELECT 1 FROM pg_class c WHERE c.relname LIKE 'kidmais171\_%' AND NOT EXISTS (
          SELECT 1 FROM pg_index i WHERE i.indexrelid = c.oid AND i.indrelid IN ('public.equipe_pessoas'::regclass, 'public.equipe_app_links'::regclass,
            'public.equipe_pessoa_vinculos'::regclass, 'public.equipe_app_sessoes'::regclass, 'public.equipe_app_eventos'::regclass)))
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais171\_%' AND conrelid NOT IN ('public.equipe_pessoas'::regclass,
          'public.equipe_app_links'::regclass, 'public.equipe_pessoa_vinculos'::regclass, 'public.equipe_app_sessoes'::regclass, 'public.equipe_app_eventos'::regclass)) THEN
    RAISE EXCEPTION '171: objeto kidmais171_* inesperado';
  END IF;
END $$;
