-- Somente leitura. Confere o que a 169 deixa: colunas, restrições e índices das quatro tabelas novas (cada conjunto pelo sha256
-- da lista ordenada das definições), a chave única kidmais169_pacotes_empresa_id_uk em pacotes (definição e índice), a extensão
-- btree_gist instalada e a ausência de gatilhos e funções nas tabelas novas (a 169 não cria nenhum).
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.equipe_regras') IS NULL OR to_regclass('public.equipe_regra_faixas') IS NULL
     OR to_regclass('public.equipe_regra_funcoes') IS NULL OR to_regclass('public.equipe_regra_faixa_funcoes') IS NULL THEN
    RAISE EXCEPTION '169: tabela ausente';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist') THEN
    RAISE EXCEPTION '169: extensão btree_gist ausente';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_regras'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '8e481d01e204e27aeb2f99b161cc7ed7311bf35c4081b7b2c672e367c6a47e15' THEN
    RAISE EXCEPTION '169: colunas de equipe_regras divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_regras'::regclass AND contype <> 'n')
     IS DISTINCT FROM '9a2ac729df77eddc95c1cb598b2210b229682e65d2b6b56a45e748c9337c72e9' THEN
    RAISE EXCEPTION '169: restrições de equipe_regras divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_regras'::regclass)
     IS DISTINCT FROM 'f7ca990e0232c60c7457023b07f33d03a5f55f7770fa4ac96e6a670fc052db05' THEN
    RAISE EXCEPTION '169: índices de equipe_regras divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_regra_faixas'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '98a91079d53de49b51ba682cfae70e9e060419286d0a418f2d01db44fe0423ed' THEN
    RAISE EXCEPTION '169: colunas de equipe_regra_faixas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_regra_faixas'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'f0605620a97c70c3b8b04f1a5f1ebc59dbb50be5fc912399244f2219eb33317d' THEN
    RAISE EXCEPTION '169: restrições de equipe_regra_faixas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_regra_faixas'::regclass)
     IS DISTINCT FROM 'a45e026f817ed4334de2d017e6dc3a5950f4b123550383e122778b0dc6e77baa' THEN
    RAISE EXCEPTION '169: índices de equipe_regra_faixas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_regra_funcoes'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '4c36a08dd37bb68bb3131f93ed478ef86b4c27fcc3f73a0f43405d4b8644f529' THEN
    RAISE EXCEPTION '169: colunas de equipe_regra_funcoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_regra_funcoes'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'deb672df32855bebc9ea214e007b271f3ebfc0c3d8da6839d37b9bca39705b03' THEN
    RAISE EXCEPTION '169: restrições de equipe_regra_funcoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_regra_funcoes'::regclass)
     IS DISTINCT FROM '4fc570dbf064841b8f4f992e10f0a477f7d8c8c751ef3f164029036f77502f4f' THEN
    RAISE EXCEPTION '169: índices de equipe_regra_funcoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.equipe_regra_faixa_funcoes'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'aae3b7a9237a9a7f2da7646fb70d3524107c1cde9c7eba0944e26311fee7973a' THEN
    RAISE EXCEPTION '169: colunas de equipe_regra_faixa_funcoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_regra_faixa_funcoes'::regclass AND contype <> 'n')
     IS DISTINCT FROM '47ade3a0463ba703da42b30b9f79b170c88ef832fe35f37b60e3d66f863e7e7e' THEN
    RAISE EXCEPTION '169: restrições de equipe_regra_faixa_funcoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.equipe_regra_faixa_funcoes'::regclass)
     IS DISTINCT FROM '67d0d958c21b58f17ca27d7302371db7c46c0c3dd1abafee8dae18e76b0e202e' THEN
    RAISE EXCEPTION '169: índices de equipe_regra_faixa_funcoes divergentes';
  END IF;
  -- A chave única de apoio em pacotes (alvo da FK composta da regra), definição e índice.
  IF (SELECT string_agg(c.conname || '|' || pg_get_constraintdef(c.oid) || '|' || c.convalidated || '|' || pg_get_indexdef(c.conindid), E'\n' ORDER BY c.conname)
        FROM pg_constraint c WHERE c.conrelid = 'public.pacotes'::regclass AND c.conname LIKE 'kidmais169\_%')
     IS DISTINCT FROM 'kidmais169_pacotes_empresa_id_uk|UNIQUE (empresa_id, id)|true|CREATE UNIQUE INDEX kidmais169_pacotes_empresa_id_uk ON public.pacotes USING btree (empresa_id, id)' THEN
    RAISE EXCEPTION '169: chave única de pacotes divergente';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE NOT t.tgisinternal
              AND (t.tgrelid IN ('public.equipe_regras'::regclass, 'public.equipe_regra_faixas'::regclass, 'public.equipe_regra_funcoes'::regclass, 'public.equipe_regra_faixa_funcoes'::regclass)
                   OR t.tgname LIKE 'kidmais169\_%'))
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.proname LIKE 'kidmais169\_%') THEN
    RAISE EXCEPTION '169: gatilho ou função inesperados';
  END IF;
END $$;
