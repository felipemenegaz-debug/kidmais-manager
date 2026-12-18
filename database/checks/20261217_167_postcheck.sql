-- Somente leitura. Confere o que a 167 deixa: colunas, restrições e índices das quatro tabelas novas (cada conjunto pelo sha256
-- da lista ordenada das definições) e ausência de gatilhos nelas.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.prestadores') IS NULL OR to_regclass('public.festa_vagas') IS NULL
     OR to_regclass('public.festa_designacoes') IS NULL OR to_regclass('public.festa_equipe_eventos') IS NULL THEN
    RAISE EXCEPTION '167: tabela ausente';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.prestadores'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'd9b6c2e53ad1f44a854d7a217d24579b582de975b5560ced14238aeedebd3c40' THEN
    RAISE EXCEPTION '167: colunas de prestadores divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.prestadores'::regclass AND contype <> 'n')
     IS DISTINCT FROM '2befeab1062bd970c0326eda46019044c36cd72943d232e32a9282bd82444376' THEN
    RAISE EXCEPTION '167: restrições de prestadores divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.prestadores'::regclass)
     IS DISTINCT FROM '4666d750cda8e5a8cbec60446f7b52061bb2e857d182b99f07db3a3045b7f0fa' THEN
    RAISE EXCEPTION '167: índices de prestadores divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.festa_vagas'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '19ce6999e328e48a73095ab5822dbf99c471463ba2780183584ab122b9af4e5f' THEN
    RAISE EXCEPTION '167: colunas de festa_vagas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_vagas'::regclass AND contype <> 'n')
     IS DISTINCT FROM '321e7e3a2e5c7ad3b02a01f684b539b123eec9cc49e7fbf2f897abb3ab66d986' THEN
    RAISE EXCEPTION '167: restrições de festa_vagas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_vagas'::regclass)
     IS DISTINCT FROM '9f7abd0a4500e5c0f226e2547e291c61df431a2456c9aebe66f4840e27f8e2cb' THEN
    RAISE EXCEPTION '167: índices de festa_vagas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.festa_designacoes'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '964e3613adb6bb9831e31e60ceb32a841b22177b8af0cc622d94862fcea11b1f' THEN
    RAISE EXCEPTION '167: colunas de festa_designacoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_designacoes'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'c67bc8fab85a89173c87d31881c6042092e37e1be6ffa0da92a03b4ffe630fb8' THEN
    RAISE EXCEPTION '167: restrições de festa_designacoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_designacoes'::regclass)
     IS DISTINCT FROM 'dd85ef1ac27889f1b7f98908789337aa9da3fe4f4024696ad04fffa72ceb9d85' THEN
    RAISE EXCEPTION '167: índices de festa_designacoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.festa_equipe_eventos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'b20921d0ad79648aa0af304d17dca5456280c4f93c04c9eb45d2dbdf218ff950' THEN
    RAISE EXCEPTION '167: colunas de festa_equipe_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_equipe_eventos'::regclass AND contype <> 'n')
     IS DISTINCT FROM '5c13b88e3a0c44cd506346ff4c9231f99919cdd3d10864d95cd999b611c46a3c' THEN
    RAISE EXCEPTION '167: restrições de festa_equipe_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_equipe_eventos'::regclass)
     IS DISTINCT FROM '5e19f63f1342a167ce1ba7ab46fbe96c2ca052f45213412ac327e6df7001269d' THEN
    RAISE EXCEPTION '167: índices de festa_equipe_eventos divergentes';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal
              AND tgrelid IN ('public.prestadores'::regclass, 'public.festa_vagas'::regclass, 'public.festa_designacoes'::regclass, 'public.festa_equipe_eventos'::regclass)) THEN
    RAISE EXCEPTION '167: gatilho inesperado';
  END IF;
END $$;
