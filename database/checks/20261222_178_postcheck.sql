-- Somente leitura. Confere o que a 178 deixa: colunas, restrições e índices das três tabelas novas (cada conjunto pelo sha256 da
-- lista ordenada das definições), nenhum gatilho nelas e nenhum objeto kidmais178_* fora delas. A 178 não altera tabela existente.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  -- As definições trazem datas e intervalos escritos no estilo da sessão; as assinaturas valem para este.
  SET LOCAL "DateStyle" = 'ISO, MDY';
  SET LOCAL "IntervalStyle" = 'postgres';
  SET LOCAL "TimeZone" = 'UTC';
  IF to_regclass('public.equipe_cadastro_codigos') IS NULL
     OR to_regclass('public.equipe_cadastro_pedidos') IS NULL
     OR to_regclass('public.equipe_pessoa_enderecos') IS NULL THEN
    RAISE EXCEPTION '178: tabela ausente';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_cadastro_codigos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '363856427cb77efdecdc722023b71bdffaaca5af04075bcf92c585b3c787f708' THEN
    RAISE EXCEPTION '178: colunas de equipe_cadastro_codigos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_cadastro_codigos'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'be3af410b88f6e7f9d7831514c8c035ff4ee8b1cef9cc947309f1d9805ca4d8c' THEN
    RAISE EXCEPTION '178: restrições de equipe_cadastro_codigos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_cadastro_codigos'::regclass)
     IS DISTINCT FROM 'ff22994c84a50f731d3a0f428bb4d90ec314f9230ecb70f6d43aa683a8d00946' THEN
    RAISE EXCEPTION '178: índices de equipe_cadastro_codigos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_cadastro_pedidos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'd2a1afcf4313dddecb215eabf55a1315f3eee8262d68b0f04ab8b613b7b9244d' THEN
    RAISE EXCEPTION '178: colunas de equipe_cadastro_pedidos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_cadastro_pedidos'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'd5f7d9a0bf6532af429e373cce12fe1b401166a22ba4b12cdf2c1d5d49dc390f' THEN
    RAISE EXCEPTION '178: restrições de equipe_cadastro_pedidos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_cadastro_pedidos'::regclass)
     IS DISTINCT FROM 'a2c8dcf36586ca560a09d6608da5b87dfeaf9f5b83ce847caee3c0726580c8b9' THEN
    RAISE EXCEPTION '178: índices de equipe_cadastro_pedidos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_pessoa_enderecos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '2628ff6b6bd4c4a73621c20d28c9641f9e5a8bf8b9c85e196c29330e7a0a9560' THEN
    RAISE EXCEPTION '178: colunas de equipe_pessoa_enderecos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_pessoa_enderecos'::regclass AND contype <> 'n')
     IS DISTINCT FROM '8506da50b79806c61fe8a1c67b36b03559d98c2aad5dc0ddb92326b04598ef67' THEN
    RAISE EXCEPTION '178: restrições de equipe_pessoa_enderecos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_pessoa_enderecos'::regclass)
     IS DISTINCT FROM 'ffa1896946e08a79de266af4d6e430fa2f50a6ea52aa671f8196ff4faa2bb700' THEN
    RAISE EXCEPTION '178: índices de equipe_pessoa_enderecos divergentes';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgrelid = ANY (ARRAY['public.equipe_cadastro_codigos'::regclass, 'public.equipe_cadastro_pedidos'::regclass, 'public.equipe_pessoa_enderecos'::regclass])) THEN
    RAISE EXCEPTION '178: gatilho inesperado nas tabelas da 178';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais178\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais178\_%')
     OR EXISTS (SELECT 1 FROM pg_class c WHERE c.relname LIKE 'kidmais178\_%' AND NOT EXISTS (
          SELECT 1 FROM pg_index i WHERE i.indexrelid = c.oid AND i.indrelid = ANY (ARRAY['public.equipe_cadastro_codigos'::regclass, 'public.equipe_cadastro_pedidos'::regclass, 'public.equipe_pessoa_enderecos'::regclass])))
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais178\_%' AND conrelid <> ALL (ARRAY['public.equipe_cadastro_codigos'::regclass, 'public.equipe_cadastro_pedidos'::regclass, 'public.equipe_pessoa_enderecos'::regclass])) THEN
    RAISE EXCEPTION '178: objeto kidmais178_* inesperado';
  END IF;
END $$;
