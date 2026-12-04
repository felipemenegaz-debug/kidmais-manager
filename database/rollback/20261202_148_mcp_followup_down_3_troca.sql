-- Rollback da 148, fase 3 de 3 — PREPARADO, NÃO EXECUTADO. Depende das fases 1 e 2 já confirmadas.
--
-- Só catálogo, sem varredura: as restrições da fase 1, já validadas na fase 2, provam que toda linha cumpre o estado
-- da 126. O CHECK da 148 sai, a restrição validada da fase 1 assume o nome oficial (o estado exato da 126, validado,
-- sem VALIDATE posterior) e a coluna do rascunho sai sem reescrita (as restrições dela saem junto).
-- Sob a trava, cada restrição da fase 1 é conferida pelo nome, pela expressão exata, validada e em vigor: uma restrição
-- homônima de outra expressão (que aceitasse rascunho preenchido) faz a fase recusar sem tirar a coluna.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

LOCK TABLE public.mcp_oauth_pedidos, public.mcp_oauth_concessoes, public.mcp_oauth_tokens IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.oportunidades_acoes IN ACCESS EXCLUSIVE MODE;
DO $$
DECLARE
  tabela text;
  esperado text := $check$(((cardinality(escopos) >= 1) AND (cardinality(escopos) <= 6)) AND (escopos <@ ARRAY['agenda:read'::text, 'financeiro:read'::text, 'conhecimento:read'::text, 'clientes:read'::text, 'oportunidades:read'::text, 'oportunidades:write'::text]))$check$;
  antigo text := $check$CHECK ((((cardinality(escopos) >= 1) AND (cardinality(escopos) <= 4)) AND (escopos <@ ARRAY['agenda:read'::text, 'financeiro:read'::text, 'conhecimento:read'::text, 'clientes:read'::text])))$check$;
BEGIN
  FOREACH tabela IN ARRAY ARRAY['mcp_oauth_pedidos','mcp_oauth_concessoes','mcp_oauth_tokens'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=('public.' || tabela)::regclass
      AND conname=tabela || '_escopos_check' AND contype='c' AND coalesce((to_jsonb(pg_constraint) ->> 'conenforced')::boolean, true)
      AND pg_get_expr(conbin, conrelid)=esperado) THEN
      RAISE EXCEPTION '148 down: definição inesperada de escopos em %', tabela;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=('public.' || tabela)::regclass
      AND conname=tabela || '_escopos_126_check' AND contype='c' AND convalidated
      AND coalesce((to_jsonb(pg_constraint) ->> 'conenforced')::boolean, true) AND pg_get_constraintdef(oid)=antigo) THEN
      RAISE EXCEPTION '148 down: restrição da fase 1 ausente, alterada ou não validada em % (rode as fases 1 e 2)', tabela;
    END IF;
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', tabela, tabela || '_escopos_check');
    EXECUTE format('ALTER TABLE public.%I RENAME CONSTRAINT %I TO %I', tabela, tabela || '_escopos_126_check', tabela || '_escopos_check');
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.oportunidades_acoes'::regclass
    AND conname='oportunidades_acoes_rascunho_vazio_check' AND contype='c' AND convalidated
    AND coalesce((to_jsonb(pg_constraint) ->> 'conenforced')::boolean, true)
    AND pg_get_constraintdef(oid)='CHECK ((rascunho_followup IS NULL))') THEN
    RAISE EXCEPTION '148 down: restrição da fase 1 ausente, alterada ou não validada em oportunidades_acoes (rode as fases 1 e 2)';
  END IF;
END $$;
ALTER TABLE public.oportunidades_acoes DROP COLUMN rascunho_followup;
COMMIT;
