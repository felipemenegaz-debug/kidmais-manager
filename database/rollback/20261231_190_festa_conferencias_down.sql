-- Desfaz a 190 SOMENTE com a tabela vazia. Com qualquer linha, recusa: a conferência é decisão da Gestão, e o código sem a 190 voltaria a mostrar
-- como devida uma cobrança cancelada. Só para banco SEM tentativa ativa da 190 no registro (banco descartável, ensaio, cópia local).
-- Confirmação: SET kidmais.rollback_190 = 'remover-conferencia-vazia';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
DO $$
BEGIN
  IF current_setting('kidmais.rollback_190', true) IS DISTINCT FROM 'remover-conferencia-vazia' THEN
    RAISE EXCEPTION '190 rollback: confirme com SET kidmais.rollback_190 = ''remover-conferencia-vazia''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '190 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:190'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:190')) THEN
    RAISE EXCEPTION '190 rollback: o registro de migrations está usando a 190 agora';
  END IF;
  IF to_regclass('public.festa_conferencias') IS NULL THEN
    RAISE EXCEPTION '190 rollback: a 190 não está aplicada';
  END IF;
END $$;
LOCK TABLE public.festa_conferencias IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '190' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '190 rollback: a 190 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.festa_conferencias) THEN
    RAISE EXCEPTION '190 rollback: há conferência gravada; não apague a decisão da Gestão';
  END IF;
END $$;
DROP TABLE public.festa_conferencias;
DROP FUNCTION public.kidmais190_conferencia_guardar();
DROP FUNCTION public.kidmais190_sem_truncate();
COMMIT;
