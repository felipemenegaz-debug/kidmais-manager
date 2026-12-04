-- Rollback da 148 (escopos de oportunidades e rascunho do follow-up), fase 1 de 3 — PREPARADO, NÃO EXECUTADO.
-- Aplicar só depois de o código voltar à revisão anterior à 148.
--
-- Ordem (cada arquivo é aplicado e confirmado antes do próximo):
--   1. 20261202_148_mcp_followup_down_1_restricoes.sql — este: instala as restrições do estado da 126, sem varrer;
--   2. 20261202_148_mcp_followup_down_2_validar.sql    — valida as restrições contra as linhas existentes;
--   3. 20261202_148_mcp_followup_down_3_troca.sql      — troca os CHECKs e remove a coluna do rascunho.
-- Se a fase 2 recusar (há linha com escopo de oportunidades ou rascunho gravado), quem decide o que fazer com essas
-- linhas é uma pessoa, nunca estes scripts; para desistir do rollback, 20261202_148_mcp_followup_down_desistir.sql
-- retira as restrições da fase 1 e devolve o estado da 148.
--
-- Travas desta fase: só catálogo. As restrições entram NOT VALID, então nenhuma tabela é varrida enquanto a trava
-- exclusiva está tomada (o tempo de gravar as definições). Depois do COMMIT, toda escrita nova já precisa cumprir o
-- estado da 126: escopo de oportunidades e rascunho novos são recusados; renovação e emissão de token com os escopos
-- antigos seguem normalmente.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

-- Mesma ordem da 126 e da 148.
LOCK TABLE public.mcp_oauth_pedidos, public.mcp_oauth_concessoes, public.mcp_oauth_tokens IN ACCESS EXCLUSIVE MODE;
DO $$
DECLARE
  tabela text;
  esperado text := $check$(((cardinality(escopos) >= 1) AND (cardinality(escopos) <= 6)) AND (escopos <@ ARRAY['agenda:read'::text, 'financeiro:read'::text, 'conhecimento:read'::text, 'clientes:read'::text, 'oportunidades:read'::text, 'oportunidades:write'::text]))$check$;
BEGIN
  FOREACH tabela IN ARRAY ARRAY['mcp_oauth_pedidos','mcp_oauth_concessoes','mcp_oauth_tokens'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=('public.' || tabela)::regclass
      AND conname=tabela || '_escopos_check' AND contype='c' AND coalesce((to_jsonb(pg_constraint) ->> 'conenforced')::boolean, true)
      AND pg_get_expr(conbin, conrelid)=esperado) THEN
      RAISE EXCEPTION '148 down: definição inesperada de escopos em %', tabela;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=('public.' || tabela)::regclass AND conname=tabela || '_escopos_126_check') THEN
      RAISE EXCEPTION '148 down: a fase 1 já foi aplicada em %', tabela;
    END IF;
    EXECUTE format($ddl$ALTER TABLE public.%I ADD CONSTRAINT %I CHECK
      (cardinality(escopos) BETWEEN 1 AND 4 AND escopos <@ ARRAY['agenda:read','financeiro:read','conhecimento:read','clientes:read']) NOT VALID$ddl$,
      tabela, tabela || '_escopos_126_check');
  END LOOP;
END $$;

LOCK TABLE public.oportunidades_acoes IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.oportunidades_acoes'::regclass AND attname='rascunho_followup' AND NOT attisdropped) THEN
    RAISE EXCEPTION '148 down: coluna do rascunho ausente';
  END IF;
END $$;
ALTER TABLE public.oportunidades_acoes ADD CONSTRAINT oportunidades_acoes_rascunho_vazio_check CHECK (rascunho_followup IS NULL) NOT VALID;
COMMIT;
