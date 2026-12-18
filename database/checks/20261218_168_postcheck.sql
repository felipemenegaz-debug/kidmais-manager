-- Somente leitura. Confere o que a 168 deixa: colunas, restrições e índices das quatro tabelas novas (cada conjunto pelo sha256
-- da lista ordenada das definições), os gatilhos (os das tabelas novas e os kidmais168_* da remarcação em contrato_fluxos e fechamentos, definição e estado) e as funções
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
     IS DISTINCT FROM 'baf4abafeb7915e86f0403e4973b130399c9969ea9a46f13cf127e26f1eefd6e' THEN
    RAISE EXCEPTION '168: restrições de festa_vaga_reservas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_vaga_reservas'::regclass)
     IS DISTINCT FROM 'eb0ae5dd3d8f4dca8c69d30b03d6ab29596235db73611c06919b2c0b37f914a2' THEN
    RAISE EXCEPTION '168: índices de festa_vaga_reservas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.festa_vaga_ofertas'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'e80ed0d470f64443013c40ab7cd0aaeec9c39813add2521f4db0d978c00b3cf9' THEN
    RAISE EXCEPTION '168: colunas de festa_vaga_ofertas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_vaga_ofertas'::regclass AND contype <> 'n')
     IS DISTINCT FROM '8f6b2957493a59e315911ff7bd56c66e05b9479d82b434f00590ec07d8b596e7' THEN
    RAISE EXCEPTION '168: restrições de festa_vaga_ofertas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_vaga_ofertas'::regclass)
     IS DISTINCT FROM '5a1f282c7a9f1a35841b36a679642201dcfc69ac53405256c95c26d99a713a5b' THEN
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
     IS DISTINCT FROM 'da4f74a678d8ee2dcbd1b008239ee3e143c8ae6c0ab9b8ba71a3ec7ee51752fd' THEN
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
     IS DISTINCT FROM '2c6f53ac2a4173d61c201c9512db3ee062a30132232453c7ff98bcf0d3003401' THEN
    RAISE EXCEPTION '168: restrições de festa_equipe_convite_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_equipe_convite_eventos'::regclass)
     IS DISTINCT FROM '411b8107a6249decbcd36b66d43a034768ec9148cf2f695ffcc11ab854a3de63' THEN
    RAISE EXCEPTION '168: índices de festa_equipe_convite_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_triggerdef(t.oid) || '|' || t.tgenabled::text, E'\n' ORDER BY t.tgname), 'UTF8')), 'hex')
        FROM pg_trigger t WHERE NOT t.tgisinternal
         AND (t.tgrelid IN ('public.festa_vaga_reservas'::regclass, 'public.festa_vaga_ofertas'::regclass, 'public.festa_vaga_aceites'::regclass, 'public.festa_equipe_convite_eventos'::regclass)
              OR t.tgname LIKE 'kidmais168\_%'))
     IS DISTINCT FROM '7e30a37af3069e6dd605a9979e38e22cbfb2dc5c6a7595332298b923414bab71' THEN
    RAISE EXCEPTION '168: gatilhos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(p.oid::regprocedure::text || '|' || md5(pg_get_functiondef(p.oid)), E'\n' ORDER BY p.oid::regprocedure::text), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.proname LIKE 'kidmais168\_%')
     IS DISTINCT FROM 'd7b816cdcb6a47d306f2c3914483c46f186bcfa7e947282f373f86be47bd4ec2' THEN
    RAISE EXCEPTION '168: funções divergentes';
  END IF;
END $$;
