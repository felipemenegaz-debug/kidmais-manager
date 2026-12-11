-- Somente leitura. O registro só instala a 156 sobre a 123 e a 125 íntegras na parte que a 156 muda (prova da sessão, CHECK
-- dos motivos, validacao_id obrigatório e corpo da validação de pessoas) e sem objetos da 156.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.area_familia_sessoes') IS NULL OR to_regclass('public.festa_pessoas') IS NULL
     OR to_regclass('public.area_familia_eventos') IS NULL
     OR to_regprocedure('public.kidmais_123_sessao_exige_prova()') IS NULL
     OR to_regprocedure('public.kidmais_123_festa_pessoas_validar()') IS NULL
     OR to_regprocedure('public.kidmais_125_evento_pessoas_da_festa()') IS NULL THEN
    RAISE EXCEPTION '156 requer a 123 e a 125';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'area_familia_sessoes'
              AND column_name = 'origem_sessao_id')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'kidmais156\_%')
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.area_familia_sessoes'::regclass AND conname LIKE 'kidmais156\_%')
     OR to_regclass('public.kidmais156_sessoes_origem_ativa_idx') IS NOT NULL THEN
    RAISE EXCEPTION '156 já presente ou divergente';
  END IF;
  IF (SELECT attnotnull FROM pg_attribute WHERE attrelid = 'public.area_familia_sessoes'::regclass AND attname = 'validacao_id' AND NOT attisdropped)
     IS DISTINCT FROM true THEN
    RAISE EXCEPTION '156: area_familia_sessoes.validacao_id fora do formato da 123';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
       WHERE conrelid = 'public.area_familia_sessoes'::regclass AND conname = 'area_familia_sessoes_revogacao_check' AND convalidated)
     IS DISTINCT FROM 'CHECK ((((revogada_em IS NULL) AND (motivo_revogacao IS NULL)) OR ((revogada_em IS NOT NULL) AND (motivo_revogacao = ANY (ARRAY[''SAIR''::text, ''SAIR_DE_TODOS''::text, ''BUFFET_DESCONECTOU''::text, ''CONTATO_ALTERADO''::text, ''PESSOA_REMOVIDA''::text, ''CONTRATO_CANCELADO''::text, ''FESTA_INVALIDADA''::text])))))' THEN
    RAISE EXCEPTION '156: area_familia_sessoes_revogacao_check fora do formato da 123';
  END IF;
  IF (SELECT pg_get_triggerdef(oid) FROM pg_trigger
       WHERE tgrelid = 'public.area_familia_sessoes'::regclass AND tgname = 'area_familia_sessoes_prova_trg' AND NOT tgisinternal AND tgenabled = 'O')
     IS DISTINCT FROM 'CREATE CONSTRAINT TRIGGER area_familia_sessoes_prova_trg AFTER INSERT ON public.area_familia_sessoes DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION kidmais_123_sessao_exige_prova()' THEN
    RAISE EXCEPTION '156: gatilho area_familia_sessoes_prova_trg fora do formato da 123';
  END IF;
  IF (SELECT encode(sha256(convert_to(replace(prosrc, chr(13), ''), 'UTF8')), 'hex') FROM pg_proc
       WHERE oid = to_regprocedure('public.kidmais_123_festa_pessoas_validar()'))
     IS DISTINCT FROM '1b1cb9196169906d5545baec1b59d0efc06ef1d0f91d2aa6be294692726ff9da' THEN
    RAISE EXCEPTION '156: corpo de kidmais_123_festa_pessoas_validar() fora do formato da 123';
  END IF;
END $$;
