-- Somente sem promoções gravadas e sem tentativa ativa no registro. Condições já gravadas guardam percentual e nome: não mudam.
-- Confirmação: SET kidmais.rollback_153 = 'remover-promocoes-vazias';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_153', true) IS DISTINCT FROM 'remover-promocoes-vazias' THEN
    RAISE EXCEPTION '153 rollback: confirme com SET kidmais.rollback_153 = ''remover-promocoes-vazias''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '153 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:153'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:153')) THEN
    RAISE EXCEPTION '153 rollback: o registro de migrations está usando a 153 agora';
  END IF;
END $$;

LOCK TABLE public.empresa_promocoes_pagamento IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '153' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '153 rollback: a 153 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.empresa_promocoes_pagamento) THEN
    RAISE EXCEPTION '153 rollback: há promoções gravadas';
  END IF;
END $$;
DROP TABLE public.empresa_promocoes_pagamento;
DROP FUNCTION public.kidmais153_promocao_sem_sobreposicao();
COMMIT;
