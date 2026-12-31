-- Desfaz a 188 SOMENTE com as duas tabelas vazias. Com qualquer linha, recusa: pausa e liberação são decisões da equipe, e o código sem a 188
-- voltaria a mostrar essas mensagens. Só para banco SEM tentativa ativa da 188 no registro (banco descartável, ensaio, cópia local).
-- Confirmação: SET kidmais.rollback_188 = 'remover-lembretes-vazios';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
DO $$
BEGIN
  IF current_setting('kidmais.rollback_188', true) IS DISTINCT FROM 'remover-lembretes-vazios' THEN
    RAISE EXCEPTION '188 rollback: confirme com SET kidmais.rollback_188 = ''remover-lembretes-vazios''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '188 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:188'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:188')) THEN
    RAISE EXCEPTION '188 rollback: o registro de migrations está usando a 188 agora';
  END IF;
  IF to_regclass('public.lembrete_pausas') IS NULL OR to_regclass('public.lembrete_liberacoes') IS NULL THEN
    RAISE EXCEPTION '188 rollback: a 188 não está aplicada';
  END IF;
END $$;
LOCK TABLE public.lembrete_pausas, public.lembrete_liberacoes IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '188' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '188 rollback: a 188 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.lembrete_pausas) OR EXISTS (SELECT 1 FROM public.lembrete_liberacoes) THEN
    RAISE EXCEPTION '188 rollback: há pausa ou liberação gravada; não apague a decisão da equipe';
  END IF;
END $$;
DROP TABLE public.lembrete_liberacoes;
DROP TABLE public.lembrete_pausas;
DROP FUNCTION public.kidmais188_liberacao_guardar();
DROP FUNCTION public.kidmais188_pausa_guardar();
DROP FUNCTION public.kidmais188_sem_truncate();
COMMIT;
