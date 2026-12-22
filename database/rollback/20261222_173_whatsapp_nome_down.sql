-- Retirar o consumidor primeiro. Somente com tabela vazia e confirmação explícita.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
DO $$
BEGIN
  IF current_setting('kidmais.rollback_173',true) IS DISTINCT FROM 'remover-revisoes-vazias'
    OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'),hashtext('production:173'))
    OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'),hashtext('staging:173')) THEN
    RAISE EXCEPTION '173 sem confirmação ou registro ocupado';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration='173' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '173 com tentativa ativa';
    END IF;
  END IF;
  LOCK TABLE public.whatsapp_revisoes_nome IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT FROM public.whatsapp_revisoes_nome) THEN
    RAISE EXCEPTION '173 contém decisões';
  END IF;
END $$;
DROP TABLE whatsapp_revisoes_nome;
COMMIT;
