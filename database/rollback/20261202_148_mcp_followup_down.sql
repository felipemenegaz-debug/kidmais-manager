-- Rollback da 148 (escopos de oportunidades e rascunho do follow-up) — PREPARADO, NÃO EXECUTADO.
-- Recusa se houver QUALQUER linha (pedido, concessão ou token, inclusive revogados ou expirados) com escopo de
-- oportunidades ou mais de 4 escopos, e recusa se houver rascunho comercial gravado: quem decide o que fazer com essas
-- linhas é uma pessoa, nunca este script.
--
-- Travas: as conferências varrem as tabelas sob SHARE ROW EXCLUSIVE (bloqueia escrita, não bloqueia leitura), então
-- nada muda entre conferir e trocar. A trava exclusiva só chega nos ALTER TABLE, que mexem apenas no catálogo:
-- o CHECK da 126 volta NOT VALID (a conferência acima já provou que toda linha o cumpre) e a coluna sai sem reescrita.
-- Para deixar o CHECK da 126 validado de novo (exigido pelo rollback da 126), rodar depois, fora deste script, cada
-- comando na própria transação (SHARE UPDATE EXCLUSIVE, não bloqueia leitura nem escrita):
--   ALTER TABLE public.mcp_oauth_pedidos VALIDATE CONSTRAINT mcp_oauth_pedidos_escopos_check;
--   ALTER TABLE public.mcp_oauth_concessoes VALIDATE CONSTRAINT mcp_oauth_concessoes_escopos_check;
--   ALTER TABLE public.mcp_oauth_tokens VALIDATE CONSTRAINT mcp_oauth_tokens_escopos_check;
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

LOCK TABLE public.mcp_oauth_pedidos, public.mcp_oauth_concessoes, public.mcp_oauth_tokens IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE
  tabela text;
  esperado text := $check$(((cardinality(escopos) >= 1) AND (cardinality(escopos) <= 6)) AND (escopos <@ ARRAY['agenda:read'::text, 'financeiro:read'::text, 'conhecimento:read'::text, 'clientes:read'::text, 'oportunidades:read'::text, 'oportunidades:write'::text]))$check$;
  sobra boolean;
BEGIN
  FOREACH tabela IN ARRAY ARRAY['mcp_oauth_pedidos','mcp_oauth_concessoes','mcp_oauth_tokens'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=('public.' || tabela)::regclass
      AND conname=tabela || '_escopos_check' AND contype='c' AND coalesce((to_jsonb(pg_constraint) ->> 'conenforced')::boolean, true)
      AND pg_get_expr(conbin, conrelid)=esperado) THEN
      RAISE EXCEPTION '148 down: definição inesperada de escopos em %', tabela;
    END IF;
    EXECUTE format($sql$SELECT EXISTS (SELECT 1 FROM public.%I WHERE NOT (cardinality(escopos) BETWEEN 1 AND 4
      AND escopos <@ ARRAY['agenda:read','financeiro:read','conhecimento:read','clientes:read']))$sql$, tabela) INTO sobra;
    IF sobra THEN
      RAISE EXCEPTION '148 down: há linhas em % com escopo de oportunidades; nada foi alterado', tabela;
    END IF;
  END LOOP;
END $$;

LOCK TABLE public.oportunidades_acoes IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.oportunidades_acoes WHERE rascunho_followup IS NOT NULL) THEN
    RAISE EXCEPTION 'Há rascunhos comerciais gravados. Rollback interrompido.';
  END IF;
END $$;

-- Troca (só catálogo): a trava exclusiva entra aqui e dura até o COMMIT, sem varredura.
DO $$
DECLARE
  tabela text;
BEGIN
  FOREACH tabela IN ARRAY ARRAY['mcp_oauth_pedidos','mcp_oauth_concessoes','mcp_oauth_tokens'] LOOP
    EXECUTE format($ddl$ALTER TABLE public.%I DROP CONSTRAINT %I, ADD CONSTRAINT %I CHECK
      (cardinality(escopos) BETWEEN 1 AND 4 AND escopos <@ ARRAY['agenda:read','financeiro:read','conhecimento:read','clientes:read']) NOT VALID$ddl$,
      tabela, tabela || '_escopos_check', tabela || '_escopos_check');
  END LOOP;
END $$;
ALTER TABLE public.oportunidades_acoes DROP COLUMN rascunho_followup;
COMMIT;
