-- Volta da 181 para a anterior: devolve os dois CHECKs de origem da 168 com os mesmos nomes e definições. Somente antes do uso:
-- recusa se já houver aceite ou evento com origem SESSAO_APP (as duas tabelas são só de inserção; nada é apagado aqui). Com
-- respostas pelo aplicativo, a volta é restauração (PITR) ou desligar EQUIPE_APP_ENABLED (sem a 181 o app responde 503).
-- Privilégios de quem roda: posse de festa_vaga_aceites e festa_equipe_convite_eventos, e SELECT em operacao_migration_tentativas
-- (129), que esta volta lê para recusar quando a 181 tem tentativa ativa no registro.
-- Confirmação: SET kidmais.rollback_181 = 'remover-origem-app-sem-uso';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_181', true) IS DISTINCT FROM 'remover-origem-app-sem-uso' THEN
    RAISE EXCEPTION '181 rollback: confirme com SET kidmais.rollback_181 = ''remover-origem-app-sem-uso''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '181 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:181'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:181')) THEN
    RAISE EXCEPTION '181 rollback: o registro de migrations está usando a 181 agora';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conname IN ('kidmais181_aceites_origem_check', 'kidmais181_eventos_origem_check')) <> 2 THEN
    RAISE EXCEPTION '181 rollback: a 181 não está aplicada';
  END IF;
END $$;

-- Mesma ordem de travas das tabelas da 168 (aceite → evento).
LOCK TABLE public.festa_vaga_aceites, public.festa_equipe_convite_eventos IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '181' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '181 rollback: a 181 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.festa_vaga_aceites WHERE origem = 'SESSAO_APP')
     OR EXISTS (SELECT 1 FROM public.festa_equipe_convite_eventos WHERE origem = 'SESSAO_APP') THEN
    RAISE EXCEPTION '181 rollback: já há respostas pelo aplicativo (origem SESSAO_APP); use restauração (PITR)';
  END IF;
END $$;

ALTER TABLE public.festa_vaga_aceites
  DROP CONSTRAINT kidmais181_aceites_origem_check,
  ADD CONSTRAINT kidmais168_aceites_origem_check CHECK (origem = 'POSSE_DO_LINK');

ALTER TABLE public.festa_equipe_convite_eventos
  DROP CONSTRAINT kidmais181_eventos_origem_check,
  ADD CONSTRAINT kidmais168_eventos_origem_check CHECK (origem IN ('PAINEL', 'POSSE_DO_LINK', 'SISTEMA') AND (origem <> 'PAINEL' OR usuario_id IS NOT NULL)
    AND (origem <> 'POSSE_DO_LINK' OR usuario_id IS NULL));

COMMIT;
