-- Rollback da 148: desistência entre as fases 1 e 3 — PREPARADO, NÃO EXECUTADO.
-- Retira só as restrições instaladas pela fase 1 (validadas ou não) e devolve o estado da 148. Não toca em linhas.
-- Não se aplica depois da fase 3 (aí a 148 já foi desfeita; reaplicá-la é o caminho).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
LOCK TABLE public.mcp_oauth_pedidos, public.mcp_oauth_concessoes, public.mcp_oauth_tokens IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.oportunidades_acoes IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.oportunidades_acoes'::regclass AND attname='rascunho_followup' AND NOT attisdropped) THEN
    RAISE EXCEPTION '148 desistência: a fase 3 já foi aplicada; nada a desistir';
  END IF;
END $$;
ALTER TABLE public.mcp_oauth_pedidos DROP CONSTRAINT IF EXISTS mcp_oauth_pedidos_escopos_126_check;
ALTER TABLE public.mcp_oauth_concessoes DROP CONSTRAINT IF EXISTS mcp_oauth_concessoes_escopos_126_check;
ALTER TABLE public.mcp_oauth_tokens DROP CONSTRAINT IF EXISTS mcp_oauth_tokens_escopos_126_check;
ALTER TABLE public.oportunidades_acoes DROP CONSTRAINT IF EXISTS oportunidades_acoes_rascunho_vazio_check;
COMMIT;
