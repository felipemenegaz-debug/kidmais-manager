-- Somente sem sites gravados e sem tentativa ativa no registro.
-- Confirmação: SET kidmais.rollback_155 = 'remover-origens-vazias';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_155', true) IS DISTINCT FROM 'remover-origens-vazias' THEN
    RAISE EXCEPTION '155 rollback: confirme com SET kidmais.rollback_155 = ''remover-origens-vazias''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '155 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:155'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:155')) THEN
    RAISE EXCEPTION '155 rollback: o registro de migrations está usando a 155 agora';
  END IF;
END $$;

LOCK TABLE public.pagina_embutida_origens IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '155' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '155 rollback: a 155 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.pagina_embutida_origens) THEN
    RAISE EXCEPTION '155 rollback: há sites gravados';
  END IF;
END $$;
DROP TABLE public.pagina_embutida_origens;
COMMIT;
