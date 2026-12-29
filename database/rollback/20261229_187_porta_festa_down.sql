-- Desfaz a 187 SOMENTE com as três tabelas vazias. Com qualquer linha, recusa: chegada e regra são histórico da festa. Nesse caso a saída é
-- desligar PORTA_FESTA_ENABLED. Só para banco SEM tentativa ativa da 187 no registro (banco descartável, ensaio, cópia local).
-- Confirmação: SET kidmais.rollback_187 = 'remover-porta-vazia';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
DO $$
BEGIN
  IF current_setting('kidmais.rollback_187', true) IS DISTINCT FROM 'remover-porta-vazia' THEN
    RAISE EXCEPTION '187 rollback: confirme com SET kidmais.rollback_187 = ''remover-porta-vazia''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '187 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:187'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:187')) THEN
    RAISE EXCEPTION '187 rollback: o registro de migrations está usando a 187 agora';
  END IF;
  IF to_regclass('public.porta_regras_empresa') IS NULL OR to_regclass('public.festa_porta_regras') IS NULL OR to_regclass('public.festa_chegadas') IS NULL THEN
    RAISE EXCEPTION '187 rollback: a 187 não está aplicada';
  END IF;
END $$;
LOCK TABLE public.porta_regras_empresa, public.festa_porta_regras, public.festa_chegadas IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '187' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '187 rollback: a 187 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.festa_chegadas) OR EXISTS (SELECT 1 FROM public.festa_porta_regras) OR EXISTS (SELECT 1 FROM public.porta_regras_empresa) THEN
    RAISE EXCEPTION '187 rollback: há chegada ou regra gravada; não apague o histórico da festa';
  END IF;
END $$;
DROP TABLE public.festa_chegadas;
DROP TABLE public.festa_porta_regras;
DROP TABLE public.porta_regras_empresa;
DROP FUNCTION public.kidmais187_chegada_guardar();
DROP FUNCTION public.kidmais187_festa_da_empresa();
DROP FUNCTION public.kidmais187_so_acrescimo();
COMMIT;
