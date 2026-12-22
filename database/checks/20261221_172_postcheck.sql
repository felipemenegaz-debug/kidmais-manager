-- Somente leitura. Confere o que a 172 deixa: colunas, restrições e índices das três tabelas novas (cada conjunto pelo sha256
-- da lista ordenada das definições), exatamente os dois gatilhos de conferência nelas (definição e estado) e as duas funções
-- kidmais172_* (assinatura e md5 da definição).
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.fornecedores') IS NULL OR to_regclass('public.festa_fornecimentos') IS NULL
     OR to_regclass('public.fornecedor_eventos') IS NULL THEN
    RAISE EXCEPTION '172: tabela ausente';
  END IF;

  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.fornecedores'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'da2e3a49422a2a64e31c3203d02ae2cf86bf293b2cae69e518108b0d67ed97f1' THEN
    RAISE EXCEPTION '172: colunas de fornecedores divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.fornecedores'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'ce8bd3d949e3dcb324ee449b189f3fe22a02dcd2c84482b65271a8ee5930690e' THEN
    RAISE EXCEPTION '172: restrições de fornecedores divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.fornecedores'::regclass)
     IS DISTINCT FROM 'd41ae9c6ebdf4372333ed06546f0dc5de356d1cce5290ad50ffe474038a101d3' THEN
    RAISE EXCEPTION '172: índices de fornecedores divergentes';
  END IF;

  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.festa_fornecimentos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'a0785d13a1cf04482678c80c881485dff1286917cb50f87d2fc4e61650d85d83' THEN
    RAISE EXCEPTION '172: colunas de festa_fornecimentos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_fornecimentos'::regclass AND contype <> 'n')
     IS DISTINCT FROM '7368f22143e4d067ab22c856ae51f9d10fc47b0bfba7ebfef12c277f38db7d8b' THEN
    RAISE EXCEPTION '172: restrições de festa_fornecimentos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_fornecimentos'::regclass)
     IS DISTINCT FROM '11da0c9b371f1d2de1a4f8bd0a528f206f8c923bb4efd385808fd68ddb2c4ea4' THEN
    RAISE EXCEPTION '172: índices de festa_fornecimentos divergentes';
  END IF;

  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.fornecedor_eventos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '4be5f11bc089bf2d5ec794d9b992f8f4b4c6810a34d6fdb286c4f82ca13ec934' THEN
    RAISE EXCEPTION '172: colunas de fornecedor_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.fornecedor_eventos'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'f887b709f9a4f5177c1bbe12a93708ce6438d1b1acab2bb401051661eadf8fe4' THEN
    RAISE EXCEPTION '172: restrições de fornecedor_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.fornecedor_eventos'::regclass)
     IS DISTINCT FROM '2ec617e5801b2ef7f610e79bcaeacd10347028f762e81e11e19d0818ce0c6889' THEN
    RAISE EXCEPTION '172: índices de fornecedor_eventos divergentes';
  END IF;

  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_triggerdef(t.oid) || '|' || t.tgenabled::text, E'\n' ORDER BY t.tgname), 'UTF8')), 'hex')
        FROM pg_trigger t WHERE NOT t.tgisinternal
         AND t.tgrelid IN ('public.fornecedores'::regclass, 'public.festa_fornecimentos'::regclass, 'public.fornecedor_eventos'::regclass))
     IS DISTINCT FROM '070fe9e420322f0b3724c2caf1ecccde4b365434d79a2d256df9778eb95b46e5' THEN
    RAISE EXCEPTION '172: gatilhos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(p.oid::regprocedure::text || '|' || md5(pg_get_functiondef(p.oid)), E'\n' ORDER BY p.oid::regprocedure::text), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.proname LIKE 'kidmais172\_%')
     IS DISTINCT FROM '6cc1ba197716de787d9de14008c45931036d9ed3a86f1d7dc772748f83e5e80c' THEN
    RAISE EXCEPTION '172: funções divergentes';
  END IF;
END $$;
