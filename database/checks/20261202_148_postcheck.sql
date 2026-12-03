BEGIN TRANSACTION READ ONLY;
SET LOCAL search_path = public, pg_catalog;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='oportunidades_acoes'::regclass AND attname='rascunho_followup' AND atttypid='text'::regtype AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Coluna do rascunho ausente';
  END IF;
  IF (SELECT count(*) FROM pg_constraint c
       WHERE ((c.conrelid = 'public.mcp_oauth_pedidos'::regclass AND c.conname = 'mcp_oauth_pedidos_escopos_check')
           OR (c.conrelid = 'public.mcp_oauth_concessoes'::regclass AND c.conname = 'mcp_oauth_concessoes_escopos_check')
           OR (c.conrelid = 'public.mcp_oauth_tokens'::regclass AND c.conname = 'mcp_oauth_tokens_escopos_check'))
         AND c.contype = 'c' AND c.convalidated
         AND pg_get_constraintdef(c.oid) = 'CHECK ((((cardinality(escopos) >= 1) AND (cardinality(escopos) <= 6)) AND (escopos <@ ARRAY[''agenda:read''::text, ''financeiro:read''::text, ''conhecimento:read''::text, ''clientes:read''::text, ''oportunidades:read''::text, ''oportunidades:write''::text])))') <> 3 THEN
    RAISE EXCEPTION '148 postcheck: CHECK de escopos fora do formato da 148';
  END IF;
END $$;
SELECT current_database() AS banco, true AS aprovado;
ROLLBACK;
