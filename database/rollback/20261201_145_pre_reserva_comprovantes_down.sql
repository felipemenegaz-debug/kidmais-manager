-- Desfaz a 145 SOMENTE com as duas tabelas vazias. Com qualquer comprovante ou aviso gravado, recusa: a saída é desligar a função
-- pela variável PRE_RESERVA_COMPROVANTE (a Gestão continua vendo o que já foi enviado). Confirmação explícita:
--   SET kidmais.rollback_145 = 'remover-comprovantes-vazios';
-- Só para banco SEM tentativa ativa da 145 no registro (banco descartável, ensaio, cópia local), como o down da 143.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
DO $$
BEGIN
  IF current_setting('kidmais.rollback_145', true) IS DISTINCT FROM 'remover-comprovantes-vazios' THEN
    RAISE EXCEPTION '145 rollback: confirme com SET kidmais.rollback_145 = ''remover-comprovantes-vazios''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '145 rollback: rode fora de outra transação; o isolamento precisa ser READ COMMITTED; nada foi alterado';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:145'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:145')) THEN
    RAISE EXCEPTION '145 rollback: o registro de migrations está usando a 145 agora (trava ocupada); nada foi alterado';
  END IF;
END $$;
-- Trava as duas tabelas antes de contar: nenhum envio novo entra entre a contagem e o DROP.
LOCK TABLE public.pre_reserva_comprovante_avisos, public.pre_reserva_comprovantes IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '145' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '145 rollback: a 145 tem tentativa ativa no registro; use a variável PRE_RESERVA_COMPROVANTE ou restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.pre_reserva_comprovantes) OR EXISTS (SELECT 1 FROM public.pre_reserva_comprovante_avisos) THEN
    RAISE EXCEPTION '145 rollback: há comprovantes ou avisos gravados; desligue PRE_RESERVA_COMPROVANTE em vez de apagar';
  END IF;
END $$;
DROP TABLE public.pre_reserva_comprovante_avisos;
DROP TABLE public.pre_reserva_comprovantes;
DROP FUNCTION public.kidmais145_aviso_guardar();
DROP FUNCTION public.kidmais145_comprovante_guardar();
DROP FUNCTION public.kidmais145_recusar_truncate();
COMMIT;
