-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 181: origem SESSAO_APP no convite da equipe
-- Arquivo: 20261223_181_equipe_convite_pela_conta.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Fatia B1b da tela B (23/12/2026): a pessoa logada no aplicativo do freelancer (171) responde ao convite pela conta, sem o
-- segredo do link. Número reservado nos relatos em 23/12/2026 19:20Z (180 é a última no registro; 179 reservada para a F3).
-- Exige a 168 e a 171.
--
-- Troca SÓ dois CHECKs da 168, por restrições com nome novo (kidmais181_*), que o código usa para saber se a 181 existe:
-- - festa_vaga_aceites: origem POSSE_DO_LINK ou SESSAO_APP (antes só POSSE_DO_LINK).
-- - festa_equipe_convite_eventos: a lista ganha SESSAO_APP, também sem usuario_id (quem responde é a pessoa, não um usuário
--   do painel). As regras de PAINEL (com usuario_id) e POSSE_DO_LINK (sem usuario_id) continuam iguais.
-- Os CHECKs novos são MAIS LARGOS que os da 168: toda linha existente continua válida (validada no próprio ADD). Nenhuma
-- coluna, índice, gatilho ou linha muda; os gatilhos de só inserção da 168 são por linha e não disparam no ALTER TABLE.
--
-- O código tolera a 181 ausente: sem ela, responder pelo aplicativo devolve 503 ("responda pelo link que o buffet mandou")
-- e o link, o painel e o resto seguem iguais.
--
-- Rollback: database/rollback/20261223_181_equipe_convite_pela_conta_down.sql (recusa se houver aceite ou evento com origem
-- SESSAO_APP; não apaga nada sozinho: as duas tabelas são só de inserção).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.festa_vaga_aceites') IS NULL OR to_regclass('public.festa_equipe_convite_eventos') IS NULL THEN
    RAISE EXCEPTION '181: exige a 168';
  END IF;
  IF to_regclass('public.equipe_app_sessoes') IS NULL THEN
    RAISE EXCEPTION '181: exige a 171';
  END IF;
END $$;

LOCK TABLE public.festa_vaga_aceites, public.festa_equipe_convite_eventos IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais181\_%') THEN
    RAISE EXCEPTION '181: já aplicada';
  END IF;
  IF (SELECT count(*) FROM pg_constraint c WHERE c.conrelid = 'public.festa_vaga_aceites'::regclass
        AND c.conname = 'kidmais168_aceites_origem_check' AND c.contype = 'c' AND c.convalidated) <> 1
     OR (SELECT count(*) FROM pg_constraint c WHERE c.conrelid = 'public.festa_equipe_convite_eventos'::regclass
        AND c.conname = 'kidmais168_eventos_origem_check' AND c.contype = 'c' AND c.convalidated) <> 1 THEN
    RAISE EXCEPTION '181: CHECKs de origem da 168 ausentes';
  END IF;
END $$;

ALTER TABLE public.festa_vaga_aceites
  DROP CONSTRAINT kidmais168_aceites_origem_check,
  ADD CONSTRAINT kidmais181_aceites_origem_check CHECK (origem IN ('POSSE_DO_LINK', 'SESSAO_APP'));

ALTER TABLE public.festa_equipe_convite_eventos
  DROP CONSTRAINT kidmais168_eventos_origem_check,
  ADD CONSTRAINT kidmais181_eventos_origem_check CHECK (origem IN ('PAINEL', 'POSSE_DO_LINK', 'SISTEMA', 'SESSAO_APP')
    AND (origem <> 'PAINEL' OR usuario_id IS NOT NULL)
    AND (origem NOT IN ('POSSE_DO_LINK', 'SESSAO_APP') OR usuario_id IS NULL));

COMMIT;
