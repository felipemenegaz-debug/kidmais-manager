-- Desfaz a 186 SOMENTE sem nenhuma opção gravada. Com qualquer linha, recusa: as opções dizem o que a família recebeu e o que não escolheu.
-- Nesse caso a saída é desligar ORCAMENTO_OPCOES_ENABLED (o código continua lendo o que já foi publicado). Só para banco SEM tentativa ativa da
-- 186 no registro (banco descartável, ensaio, cópia local), como o down da 151. Nada da 151 muda.
-- Confirmação: SET kidmais.rollback_186 = 'remover-opcoes-vazias';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
DO $$
BEGIN
  IF current_setting('kidmais.rollback_186', true) IS DISTINCT FROM 'remover-opcoes-vazias' THEN
    RAISE EXCEPTION '186 rollback: confirme com SET kidmais.rollback_186 = ''remover-opcoes-vazias''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '186 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:186'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:186')) THEN
    RAISE EXCEPTION '186 rollback: o registro de migrations está usando a 186 agora';
  END IF;
  IF to_regclass('public.proposta_fechamento_opcoes') IS NULL THEN
    RAISE EXCEPTION '186 rollback: a 186 não está aplicada';
  END IF;
END $$;
LOCK TABLE public.proposta_fechamento_opcoes IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '186' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '186 rollback: a 186 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.proposta_fechamento_opcoes) THEN
    RAISE EXCEPTION '186 rollback: há opções gravadas; não apague histórico comercial';
  END IF;
END $$;
DROP TABLE public.proposta_fechamento_opcoes;
DROP INDEX public.kidmais186_versao_publicada_uk;
DROP FUNCTION public.kidmais186_conjunto_conferir();
DROP FUNCTION public.kidmais186_opcao_guardar();
DROP FUNCTION public.kidmais186_recusar_truncate();
COMMIT;
