-- Somente leitura. Confere o que a 168 deixa: colunas, restrições e índices das quatro tabelas novas (cada conjunto pelo sha256
-- da lista ordenada das definições), os gatilhos (os das tabelas novas e os kidmais168_* em contrato_fluxos, fechamentos, festa_vagas e festa_designacoes, definição e estado) e as funções
-- kidmais168_* (assinatura e md5 da definição) e a chave única kidmais168_designacoes_aceite_uk em festa_designacoes (r4). As tabelas da 167 seguem conferidas pelo postcheck da 167.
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
     IS DISTINCT FROM 'd74ffce026cd5da3a9401350b4e34efe4179651e12a76602937f5575034da3c4' THEN
    RAISE EXCEPTION '168: colunas de festa_vaga_reservas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_vaga_reservas'::regclass AND contype <> 'n')
     IS DISTINCT FROM '90f00161e3ae9d8f1b1ffd95c7bef8c81421cc9016f711905a669c09b4eaccb5' THEN
    RAISE EXCEPTION '168: restrições de festa_vaga_reservas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_vaga_reservas'::regclass)
     IS DISTINCT FROM '49957441eb97232aa019271894e5217fa8001592ed91f14247492628f1d81f73' THEN
    RAISE EXCEPTION '168: índices de festa_vaga_reservas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.festa_vaga_ofertas'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'b8f08c3d47834470d5e4913e91abcf860056c4f5db4ce33129c29c2162583b6c' THEN
    RAISE EXCEPTION '168: colunas de festa_vaga_ofertas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_vaga_ofertas'::regclass AND contype <> 'n')
     IS DISTINCT FROM '01536f5947ad54187b2eeeceea317c29a9ec638294da418f005cfb69877f32e1' THEN
    RAISE EXCEPTION '168: restrições de festa_vaga_ofertas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_vaga_ofertas'::regclass)
     IS DISTINCT FROM '336ad14bf71cf4b5244dcc7aec038cf504e4099a2dff8ce27bb03e8d4585fe0c' THEN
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
     IS DISTINCT FROM '5ab8fc7c75ac001361ba2cc6d7e1ce070705b7fe625d08b81a9f8f35adbcd7ce' THEN
    RAISE EXCEPTION '168: restrições de festa_vaga_aceites divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_vaga_aceites'::regclass)
     IS DISTINCT FROM 'fc1ac82b27834f35cbab8bd0472f819a58875d08539ab080262ea2813db113ba' THEN
    RAISE EXCEPTION '168: índices de festa_vaga_aceites divergentes';
  END IF;
  -- r4: a chave única que a 168 cria em festa_designacoes (alvo da FK composta do aceite), definição e índice.
  IF (SELECT string_agg(c.conname || '|' || pg_get_constraintdef(c.oid) || '|' || c.convalidated || '|' || pg_get_indexdef(c.conindid), E'\n' ORDER BY c.conname)
        FROM pg_constraint c WHERE c.conrelid = 'public.festa_designacoes'::regclass AND c.conname LIKE 'kidmais168\_%')
     IS DISTINCT FROM 'kidmais168_designacoes_aceite_uk|UNIQUE (empresa_id, vaga_id, prestador_id, id)|true|CREATE UNIQUE INDEX kidmais168_designacoes_aceite_uk ON public.festa_designacoes USING btree (empresa_id, vaga_id, prestador_id, id)' THEN
    RAISE EXCEPTION '168: chave única de festa_designacoes divergente';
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
     IS DISTINCT FROM 'ef7ecf8ad7d07e9c0f7d9c7a7b21cad07ea5fa37484e0844f5e863a4d4da91e7' THEN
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
     IS DISTINCT FROM 'cbdb92a55dd91f96bbcf55ec24a6dd1e6d7beae3c9b170287630fd3e3ebf069a' THEN
    RAISE EXCEPTION '168: gatilhos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(p.oid::regprocedure::text || '|' || md5(pg_get_functiondef(p.oid)), E'\n' ORDER BY p.oid::regprocedure::text), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.proname LIKE 'kidmais168\_%')
     IS DISTINCT FROM '372dccd957319d2f17ab68c36907526acee424e923d0cdefe9263d0a3e142d34' THEN
    RAISE EXCEPTION '168: funções divergentes';
  END IF;
END $$;
