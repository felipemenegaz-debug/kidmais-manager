-- Volta da 176 para a anterior. Somente sem nenhum prazo gravado (configuração de empresa ou versão de contrato): apagar o prazo
-- de um contrato mudaria a regra combinada dele. Com dados da 176, a volta é restauração (PITR); o código anterior roda com a
-- 176 instalada e ignora as duas coisas.
-- Privilégios de quem roda: além da posse das tabelas, SELECT em operacao_migration_tentativas (129), que esta volta lê para
-- recusar quando a 176 tem tentativa ativa no registro.
-- Confirmação: SET kidmais.rollback_176 = 'remover-prazo-quitacao-vazio';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_176', true) IS DISTINCT FROM 'remover-prazo-quitacao-vazio' THEN
    RAISE EXCEPTION '176 rollback: confirme com SET kidmais.rollback_176 = ''remover-prazo-quitacao-vazio''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '176 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:176'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:176')) THEN
    RAISE EXCEPTION '176 rollback: o registro de migrations está usando a 176 agora';
  END IF;
  IF to_regclass('public.empresa_pix_prazo_quitacao') IS NULL THEN
    RAISE EXCEPTION '176 rollback: tabela ausente';
  END IF;
END $$;

LOCK TABLE public.contrato_versoes, public.empresa_pix_prazo_quitacao IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '176' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '176 rollback: a 176 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.empresa_pix_prazo_quitacao)
     OR EXISTS (SELECT 1 FROM public.contrato_versoes WHERE prazo_quitacao_pix_dias IS NOT NULL) THEN
    RAISE EXCEPTION '176 rollback: há prazo de quitação gravado';
  END IF;
END $$;

ALTER TABLE public.contrato_versoes DROP CONSTRAINT kidmais176_versoes_prazo_check;
ALTER TABLE public.contrato_versoes DROP COLUMN prazo_quitacao_pix_dias;
DROP TABLE public.empresa_pix_prazo_quitacao;
COMMIT;
