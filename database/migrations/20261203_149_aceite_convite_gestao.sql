-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 149: origem CONVITE_GESTAO no aceite dos textos legais
-- Arquivo: 20261203_149_aceite_convite_gestao.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Plano aceite no convite F1 F2 20261203" (opção A da pesquisa "Aceite online dos textos legais", F1).
-- 149 conferida livre em 03/12/2026 (staging termina na 145; 146 reservada para contratos F4, 147 meta-capi e 148
-- mcp_followup em outros clones). Exige a 069.
--
-- Troca SÓ o CHECK aceites_origem_check de aceites_documentos_legais: a lista fechada de origens ganha CONVITE_GESTAO
-- (o primeiro representante da empresa aceita os Termos e o Aviso de Privacidade em nome dela ao aceitar o convite da
-- Gestão criado pelo Painel). Mesmo nome de restrição; nenhuma coluna, índice, gatilho ou linha muda. O CHECK novo é
-- MAIS LARGO que o da 069, então toda linha existente continua válida (validada no próprio ADD). O gatilho da 069
-- (aceites_069_somente_insercao_trg) é BEFORE UPDATE OR DELETE por linha e não dispara no ALTER TABLE.
--
-- O código tolera a 149 ausente: sem ela, o convite não pede o aceite pela empresa e funciona como antes.
--
-- Rollback: database/rollback/20261203_149_aceite_convite_gestao_down.sql (recusa se houver qualquer aceite com origem
-- CONVITE_GESTAO; não apaga nada sozinho: a tabela é só de inserção).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.aceites_documentos_legais') IS NULL THEN
    RAISE EXCEPTION '149: exige a 069';
  END IF;
END $$;

LOCK TABLE public.aceites_documentos_legais IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  SET LOCAL quote_all_identifiers = off;
  IF EXISTS (SELECT 1 FROM pg_constraint c
              WHERE c.conrelid = 'public.aceites_documentos_legais'::regclass AND c.conname = 'aceites_origem_check'
                AND pg_get_constraintdef(c.oid) = 'CHECK ((origem = ANY (ARRAY[''CADASTRO''::text, ''NOVA_EMPRESA''::text, ''CONVITE_GESTAO''::text])))') THEN
    RAISE EXCEPTION '149: já aplicada';
  END IF;
  IF (SELECT count(*) FROM pg_constraint c
       WHERE c.conrelid = 'public.aceites_documentos_legais'::regclass AND c.conname = 'aceites_origem_check'
         AND c.contype = 'c' AND c.convalidated
         AND pg_get_constraintdef(c.oid) = 'CHECK ((origem = ANY (ARRAY[''CADASTRO''::text, ''NOVA_EMPRESA''::text])))') <> 1 THEN
    RAISE EXCEPTION '149: CHECK de origem fora do formato da 069';
  END IF;
END $$;

ALTER TABLE public.aceites_documentos_legais
  DROP CONSTRAINT aceites_origem_check,
  ADD CONSTRAINT aceites_origem_check CHECK (origem IN ('CADASTRO', 'NOVA_EMPRESA', 'CONVITE_GESTAO'));

COMMIT;
