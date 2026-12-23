-- Somente leitura. Confere o que a 181 deixa: os dois CHECKs de origem novos (definição exata e validados), nenhum CHECK de origem
-- da 168 sobrando e nada mais kidmais181_* no banco. Depois da 181, o postcheck da 168 e o da 175 acusam divergência nas
-- restrições de festa_vaga_aceites e festa_equipe_convite_eventos: é esperado (como o da 168 depois da 175).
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
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname IN ('kidmais168_aceites_origem_check', 'kidmais168_eventos_origem_check')) THEN
    RAISE EXCEPTION '181: CHECK de origem da 168 sobrando';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conname LIKE 'kidmais181\_%') <> 2
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais181\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais181\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais181\_%') THEN
    RAISE EXCEPTION '181: objetos kidmais181_* divergentes';
  END IF;
END $$;
