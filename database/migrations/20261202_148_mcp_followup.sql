-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 148: follow-up comercial pelo MCP (escopos de oportunidades e rascunho)
-- Arquivo: 20261202_148_mcp_followup.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- 1. Troca o CHECK de escopos das 3 tabelas OAuth (pedidos, concessões e tokens) pelo CHECK com 1 a 6 escopos e
--    `oportunidades:read` / `oportunidades:write` na lista fechada. Mesmo nome de restrição.
-- 2. Cria a coluna `oportunidades_acoes.rascunho_followup` (texto de até 1000 caracteres, opcional).
--
-- Travas: o aplicador do repositório roda precheck, migration e postcheck numa transação só (um BEGIN e um COMMIT),
-- então toda trava tomada aqui fica até o COMMIT. Por isso nenhum passo desta migration varre tabela:
--   - os dois CHECKs entram NOT VALID (valem para toda escrita a partir do COMMIT, sem varredura);
--   - o CHECK de escopos novo é MAIS LARGO que o da 126, que estava validado e é conferido abaixo pela definição exata:
--     toda linha existente já cumpre o novo. A troca é atômica: nenhuma escrita acontece sem um dos dois CHECKs;
--   - a coluna nasce vazia (NULL), então nenhuma linha antiga pode violar o limite de 1000 caracteres.
-- Validação posterior, opcional, FORA do aplicador (cada comando na própria transação; SHARE UPDATE EXCLUSIVE, que não
-- bloqueia leitura nem escrita):
--   ALTER TABLE public.mcp_oauth_pedidos VALIDATE CONSTRAINT mcp_oauth_pedidos_escopos_check;
--   ALTER TABLE public.mcp_oauth_concessoes VALIDATE CONSTRAINT mcp_oauth_concessoes_escopos_check;
--   ALTER TABLE public.mcp_oauth_tokens VALIDATE CONSTRAINT mcp_oauth_tokens_escopos_check;
--   ALTER TABLE public.oportunidades_acoes VALIDATE CONSTRAINT oportunidades_acoes_rascunho_followup_check;
-- O postcheck aceita os CHECKs validados ou não, desde que com a expressão exata e em vigor.
--
-- Rollback em 3 fases: database/rollback/20261202_148_mcp_followup_down_{1_restricoes,2_validar,3_troca}.sql, com
-- desistência em ..._down_desistir.sql (recusa se houver linha com escopo de oportunidades ou rascunho gravado; não
-- apaga nada sozinho; a validação não bloqueia escrita).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

-- Mesma ordem da 126. Só catálogo: a trava dura o tempo de trocar as definições.
LOCK TABLE public.mcp_oauth_pedidos, public.mcp_oauth_concessoes, public.mcp_oauth_tokens IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  tabela text;
  esperado text := $check$CHECK ((((cardinality(escopos) >= 1) AND (cardinality(escopos) <= 4)) AND (escopos <@ ARRAY['agenda:read'::text, 'financeiro:read'::text, 'conhecimento:read'::text, 'clientes:read'::text])))$check$;
BEGIN
  FOREACH tabela IN ARRAY ARRAY['mcp_oauth_pedidos','mcp_oauth_concessoes','mcp_oauth_tokens'] LOOP
    -- O CHECK da 126 validado é a prova de que as linhas existentes cumprem o novo, sem varrer a tabela.
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=('public.' || tabela)::regclass
      AND conname=tabela || '_escopos_check' AND contype='c' AND convalidated AND pg_get_constraintdef(oid)=esperado) THEN
      RAISE EXCEPTION '148: definição inesperada de escopos em %', tabela;
    END IF;
    EXECUTE format($ddl$ALTER TABLE public.%I DROP CONSTRAINT %I, ADD CONSTRAINT %I CHECK
      (cardinality(escopos) BETWEEN 1 AND 6 AND escopos <@ ARRAY['agenda:read','financeiro:read','conhecimento:read','clientes:read','oportunidades:read','oportunidades:write']) NOT VALID$ddl$,
      tabela, tabela || '_escopos_check', tabela || '_escopos_check');
  END LOOP;
END $$;

-- Coluna nova sem CHECK embutido (o CHECK embutido faria o PostgreSQL varrer a tabela sob a trava exclusiva).
ALTER TABLE public.oportunidades_acoes
  ADD COLUMN rascunho_followup text,
  ADD CONSTRAINT oportunidades_acoes_rascunho_followup_check CHECK (length(rascunho_followup) <= 1000) NOT VALID;
COMMIT;
