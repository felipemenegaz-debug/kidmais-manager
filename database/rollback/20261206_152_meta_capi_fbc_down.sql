-- Somente sem valores gravados e sem tentativa ativa no registro.
-- Confirmação: SET kidmais.rollback_152 = 'remover-fbc-vazio';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_152', true) IS DISTINCT FROM 'remover-fbc-vazio' THEN
    RAISE EXCEPTION '152 rollback: confirme com SET kidmais.rollback_152 = ''remover-fbc-vazio''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '152 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:152'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:152')) THEN
    RAISE EXCEPTION '152 rollback: o registro de migrations está usando a 152 agora';
  END IF;
END $$;

LOCK TABLE public.meta_capi_eventos IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '152' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '152 rollback: a 152 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.meta_capi_eventos WHERE fbc IS NOT NULL) THEN
    RAISE EXCEPTION '152 rollback: há valores fbc gravados';
  END IF;
END $$;
ALTER TABLE public.meta_capi_eventos
  DROP CONSTRAINT kidmais152_fbc_lead,
  DROP COLUMN fbc;
COMMIT;
