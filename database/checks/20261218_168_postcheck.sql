-- Somente leitura. Confere o que a 168 deixa: colunas, restrições e índices das quatro tabelas novas (cada conjunto pelo sha256
-- da lista ordenada das definições), exatamente o gatilho de imutabilidade do aceite (definição e estado) e a função
-- kidmais168_* (assinatura e md5 da definição). As tabelas da 167 seguem conferidas pelo postcheck da 167.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.festa_vaga_reservas') IS NULL OR to_regclass('public.festa_vaga_ofertas') IS NULL
     OR to_regclass('public.festa_vaga_aceites') IS NULL OR to_regclass('public.festa_equipe_convite_eventos') IS NULL THEN
    RAISE EXCEPTION '168: tabela ausente';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.festa_vaga_reservas'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'f6f102909a615249ac08ede499c4cc01f1bab90d5f9c7be34bc00458edf64c6d' THEN
    RAISE EXCEPTION '168: colunas de festa_vaga_reservas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_vaga_reservas'::regclass AND contype <> 'n')
     IS DISTINCT FROM '3b2628884c40a6a34cac65a8fe2b3289d2529cad3126e3b6a5330a3755e88d68' THEN
    RAISE EXCEPTION '168: restrições de festa_vaga_reservas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_vaga_reservas'::regclass)
     IS DISTINCT FROM 'e3bef5d58db7ff409006f87fd18265d4fe581f52d30b77d94ebac266b8c7ccf1' THEN
    RAISE EXCEPTION '168: índices de festa_vaga_reservas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.festa_vaga_ofertas'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '394efd93e3813690ad3b61a48bdd432767f09df2011da171b79e31765a0790a1' THEN
    RAISE EXCEPTION '168: colunas de festa_vaga_ofertas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_vaga_ofertas'::regclass AND contype <> 'n')
     IS DISTINCT FROM '0faf266789f08d973eb70755c287e40e9dd776c984864f11ff181c5155598dc0' THEN
    RAISE EXCEPTION '168: restrições de festa_vaga_ofertas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_vaga_ofertas'::regclass)
     IS DISTINCT FROM '2c12f9fb3ed104e6314f38840f3901c542a4977a756a80e45b9b9d4b3f85fd0c' THEN
    RAISE EXCEPTION '168: índices de festa_vaga_ofertas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.festa_vaga_aceites'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '2145692954de1d188ac61240c5bc0e37cca9d7f5b124298f8fcd22c2780174eb' THEN
    RAISE EXCEPTION '168: colunas de festa_vaga_aceites divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_vaga_aceites'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'e38e830448d677ff6532c6f647d07b9d1840c6d5f4d2b44139ca79e5c7e9b62b' THEN
    RAISE EXCEPTION '168: restrições de festa_vaga_aceites divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_vaga_aceites'::regclass)
     IS DISTINCT FROM 'fc1ac82b27834f35cbab8bd0472f819a58875d08539ab080262ea2813db113ba' THEN
    RAISE EXCEPTION '168: índices de festa_vaga_aceites divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.festa_equipe_convite_eventos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '5ac52077876ed9f73d0c0f3c7fe5cdb13bf5eb385e1e0fdb70ba0ebfe25079df' THEN
    RAISE EXCEPTION '168: colunas de festa_equipe_convite_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_equipe_convite_eventos'::regclass AND contype <> 'n')
     IS DISTINCT FROM '86fb3e26119062bb7d9ee0c841e5409f60439b5b8a56f3837b47ec42b6dfd77f' THEN
    RAISE EXCEPTION '168: restrições de festa_equipe_convite_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_equipe_convite_eventos'::regclass)
     IS DISTINCT FROM '411b8107a6249decbcd36b66d43a034768ec9148cf2f695ffcc11ab854a3de63' THEN
    RAISE EXCEPTION '168: índices de festa_equipe_convite_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_triggerdef(t.oid) || '|' || t.tgenabled::text, E'\n' ORDER BY t.tgname), 'UTF8')), 'hex')
        FROM pg_trigger t WHERE NOT t.tgisinternal
         AND t.tgrelid IN ('public.festa_vaga_reservas'::regclass, 'public.festa_vaga_ofertas'::regclass, 'public.festa_vaga_aceites'::regclass, 'public.festa_equipe_convite_eventos'::regclass))
     IS DISTINCT FROM '69ec82c9b18b82b1fcf6d6cc4df63fa137ab17a625c30cbf666bbca543733100' THEN
    RAISE EXCEPTION '168: gatilhos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(p.oid::regprocedure::text || '|' || md5(pg_get_functiondef(p.oid)), E'\n' ORDER BY p.oid::regprocedure::text), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.proname LIKE 'kidmais168\_%')
     IS DISTINCT FROM '2d63cfe9a51d74035d62454127b9c86119d30ba08056aa0c29934bd18a846e50' THEN
    RAISE EXCEPTION '168: funções divergentes';
  END IF;
END $$;
