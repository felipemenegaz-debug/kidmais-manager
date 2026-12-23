-- Somente leitura. Confere o que a 181 deixa: os dois CHECKs de origem novos (definição exata e validados), nenhum CHECK de origem
-- da 168 sobrando, nada mais kidmais181_* no banco e o conjunto inteiro de restrições das duas tabelas (mesma conta do postcheck
-- da 175). Com a 181 presente, o registro confere a 175 com esses dois hashes no lugar dos dela (SUCESSORA_DE_TRECHO '175' via
-- '181' em scripts/migration-generico-production.cjs); o postcheck da 168 já divergia depois da 175.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.festa_vaga_aceites') IS NULL OR to_regclass('public.festa_equipe_convite_eventos') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais181_aceites_origem_check') THEN
    RAISE EXCEPTION '181: ausente';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.festa_vaga_aceites'::regclass AND conname = 'kidmais181_aceites_origem_check'
        AND contype = 'c' AND convalidated
        AND pg_get_constraintdef(oid) = 'CHECK ((origem = ANY (ARRAY[''POSSE_DO_LINK''::text, ''SESSAO_APP''::text])))') <> 1 THEN
    RAISE EXCEPTION '181: CHECK de origem do aceite divergente';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.festa_equipe_convite_eventos'::regclass AND conname = 'kidmais181_eventos_origem_check'
        AND contype = 'c' AND convalidated
        AND pg_get_constraintdef(oid) = 'CHECK (((origem = ANY (ARRAY[''PAINEL''::text, ''POSSE_DO_LINK''::text, ''SISTEMA''::text, ''SESSAO_APP''::text])) AND ((origem <> ''PAINEL''::text) OR (usuario_id IS NOT NULL)) AND ((origem <> ALL (ARRAY[''POSSE_DO_LINK''::text, ''SESSAO_APP''::text])) OR (usuario_id IS NULL))))') <> 1 THEN
    RAISE EXCEPTION '181: CHECK de origem do histórico divergente';
  END IF;
  -- Só nas duas tabelas de public (r2 do Astra, P2): um homônimo em outra tabela ou esquema não é sobra da 168.
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE (conname = 'kidmais168_aceites_origem_check' AND conrelid = 'public.festa_vaga_aceites'::regclass)
       OR (conname = 'kidmais168_eventos_origem_check' AND conrelid = 'public.festa_equipe_convite_eventos'::regclass)) THEN
    RAISE EXCEPTION '181: CHECK de origem da 168 sobrando';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conname LIKE 'kidmais181\_%') <> 2
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais181\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais181\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais181\_%') THEN
    RAISE EXCEPTION '181: objetos kidmais181_* divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_vaga_aceites'::regclass AND contype <> 'n')
     IS DISTINCT FROM '29375c09a62767e092ce7ed5414387a9632b75899b3800712af6dab2392d24ce' THEN
    RAISE EXCEPTION '181: restrições de festa_vaga_aceites divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_equipe_convite_eventos'::regclass AND contype <> 'n')
     IS DISTINCT FROM '174d900c2bc4828d24521e72cf86763c25dd3b73e9d86db3ec6816d7206d1459' THEN
    RAISE EXCEPTION '181: restrições de festa_equipe_convite_eventos divergentes';
  END IF;
END $$;
