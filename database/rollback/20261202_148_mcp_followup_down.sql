BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
LOCK TABLE mcp_oauth_pedidos, mcp_oauth_concessoes, mcp_oauth_tokens IN ACCESS EXCLUSIVE MODE;
DO $$
DECLARE
  tabela text;
  esperado text := $check$CHECK ((((cardinality(escopos) >= 1) AND (cardinality(escopos) <= 6)) AND (escopos <@ ARRAY['agenda:read'::text, 'financeiro:read'::text, 'conhecimento:read'::text, 'clientes:read'::text, 'oportunidades:read'::text, 'oportunidades:write'::text])))$check$;
BEGIN
  FOREACH tabela IN ARRAY ARRAY['mcp_oauth_pedidos','mcp_oauth_concessoes','mcp_oauth_tokens'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=tabela::regclass
      AND conname=tabela || '_escopos_check' AND convalidated AND pg_get_constraintdef(oid)=esperado) THEN
      RAISE EXCEPTION 'Definição inesperada de escopos em %', tabela;
    END IF;
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I',tabela,tabela || '_escopos_check');
    EXECUTE format($ddl$ALTER TABLE %I ADD CONSTRAINT %I CHECK
      (cardinality(escopos) BETWEEN 1 AND 4 AND escopos <@ ARRAY['agenda:read','financeiro:read','conhecimento:read','clientes:read'])$ddl$,tabela,tabela || '_escopos_check');
  END LOOP;
END $$;
LOCK TABLE oportunidades_acoes IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT FROM oportunidades_acoes WHERE rascunho_followup IS NOT NULL) THEN
    RAISE EXCEPTION 'Há rascunhos comerciais gravados. Rollback interrompido.';
  END IF;
END $$;
ALTER TABLE oportunidades_acoes DROP COLUMN rascunho_followup;
COMMIT;
