-- Volta da 167 para a anterior. Somente sem nenhum dado da equipe (profissional, vaga, designação ou evento): as quatro
-- tabelas saem (com os gatilhos) e depois as duas funções de conferência. Com dados da 167, a volta é restauração (PITR) ou desligar EQUIPE_ENABLED (o código anterior não lê as tabelas).
-- Privilégios de quem roda (P3-3 do QA da F1): além da posse das tabelas e das funções, SELECT em
-- operacao_migration_tentativas (129), que esta volta lê para recusar quando a 167 tem tentativa ativa no registro.
-- Com a 168 aplicada, a volta da 167 recusa (as tabelas da 168 dependem das da 167): volte a 168 antes.
-- Confirmação: SET kidmais.rollback_167 = 'remover-equipe-festa-vazia';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_167', true) IS DISTINCT FROM 'remover-equipe-festa-vazia' THEN
    RAISE EXCEPTION '167 rollback: confirme com SET kidmais.rollback_167 = ''remover-equipe-festa-vazia''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '167 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:167'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:167')) THEN
    RAISE EXCEPTION '167 rollback: o registro de migrations está usando a 167 agora';
  END IF;
  IF to_regclass('public.prestadores') IS NULL OR to_regclass('public.festa_vagas') IS NULL
     OR to_regclass('public.festa_designacoes') IS NULL OR to_regclass('public.festa_equipe_eventos') IS NULL THEN
    RAISE EXCEPTION '167 rollback: tabela ausente';
  END IF;
END $$;

LOCK TABLE public.festa_equipe_eventos, public.festa_designacoes, public.festa_vagas, public.prestadores IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '167' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '167 rollback: a 167 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.festa_equipe_eventos) OR EXISTS (SELECT 1 FROM public.festa_designacoes)
     OR EXISTS (SELECT 1 FROM public.festa_vagas) OR EXISTS (SELECT 1 FROM public.prestadores) THEN
    RAISE EXCEPTION '167 rollback: há dados da equipe gravados';
  END IF;
END $$;

DROP TABLE public.festa_equipe_eventos;
DROP TABLE public.festa_designacoes;
DROP TABLE public.festa_vagas;
DROP TABLE public.prestadores;
DROP FUNCTION public.kidmais167_evento_conferir();
DROP FUNCTION public.kidmais167_vaga_conferir();
COMMIT;
