-- Volta da 180. Somente sem nenhum registro de escala gravado. Com dados, a volta é restauração (PITR) ou desligar a
-- chave do aplicativo (o código anterior não lê estas tabelas). As tabelas da 167, 168 e 171 não são tocadas.
-- Privilégios de quem roda: além da posse das tabelas, SELECT em operacao_migration_tentativas (129).
-- Confirmação: SET kidmais.rollback_180 = 'remover-historico-equipe-vazio';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_180', true) IS DISTINCT FROM 'remover-historico-equipe-vazio' THEN
    RAISE EXCEPTION '180 rollback: confirme com SET kidmais.rollback_180 = ''remover-historico-equipe-vazio''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '180 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:180'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:180')) THEN
    RAISE EXCEPTION '180 rollback: o registro de migrations está usando a 180 agora';
  END IF;
  IF to_regclass('public.equipe_historico_inicio') IS NULL OR to_regclass('public.equipe_escala_fatos') IS NULL
     OR to_regclass('public.equipe_escala_fato_eventos') IS NULL THEN
    RAISE EXCEPTION '180 rollback: a 180 não está aplicada (tabela ausente)';
  END IF;
END $$;

LOCK TABLE public.equipe_escala_fatos, public.equipe_historico_inicio, public.equipe_escala_fato_eventos IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '180' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '180 rollback: a 180 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.equipe_escala_fatos) OR EXISTS (SELECT 1 FROM public.equipe_escala_fato_eventos) THEN
    RAISE EXCEPTION '180 rollback: há registros de escala gravados';
  END IF;
END $$;

DROP TABLE public.equipe_escala_fato_eventos;
DROP TABLE public.equipe_escala_fatos;
DROP TABLE public.equipe_historico_inicio;
COMMIT;
