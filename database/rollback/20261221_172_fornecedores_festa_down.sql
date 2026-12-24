-- Volta da 172 para a anterior. Somente sem nenhum dado de fornecedores (fornecedor, fornecimento ou evento): as três tabelas
-- saem (com os gatilhos) e depois as duas funções de conferência. Com dados da 172, a volta é restauração (PITR) ou desligar
-- EQUIPE_ENABLED (o código anterior não lê as tabelas).
-- Privilégios de quem roda: além da posse das tabelas e das funções, SELECT em operacao_migration_tentativas (129), que esta
-- volta lê para recusar quando a 172 tem tentativa ativa no registro.
-- Confirmação: SET kidmais.rollback_172 = 'remover-fornecedores-vazios';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_172', true) IS DISTINCT FROM 'remover-fornecedores-vazios' THEN
    RAISE EXCEPTION '172 rollback: confirme com SET kidmais.rollback_172 = ''remover-fornecedores-vazios''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '172 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:172'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:172')) THEN
    RAISE EXCEPTION '172 rollback: o registro de migrations está usando a 172 agora';
  END IF;
  IF to_regclass('public.fornecedores') IS NULL OR to_regclass('public.festa_fornecimentos') IS NULL
     OR to_regclass('public.fornecedor_eventos') IS NULL THEN
    RAISE EXCEPTION '172 rollback: tabela ausente';
  END IF;
END $$;

LOCK TABLE public.fornecedor_eventos, public.festa_fornecimentos, public.fornecedores IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '172' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '172 rollback: a 172 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.fornecedor_eventos) OR EXISTS (SELECT 1 FROM public.festa_fornecimentos)
     OR EXISTS (SELECT 1 FROM public.fornecedores) THEN
    RAISE EXCEPTION '172 rollback: há dados de fornecedores gravados';
  END IF;
END $$;

DROP TABLE public.fornecedor_eventos;
DROP TABLE public.festa_fornecimentos;
DROP TABLE public.fornecedores;
DROP FUNCTION public.kidmais172_evento_conferir();
DROP FUNCTION public.kidmais172_fornecimento_conferir();
COMMIT;
