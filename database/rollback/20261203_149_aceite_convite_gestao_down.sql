-- Rollback da 149 (origem CONVITE_GESTAO) — PREPARADO, NÃO EXECUTADO.
-- Recusa se houver QUALQUER aceite com origem CONVITE_GESTAO: a tabela é só de inserção (069) e o aceite é prova; quem
-- decide o que fazer é uma pessoa, nunca este script. Sem linhas assim, volta o CHECK da 069. Antes de rodar, o código
-- que grava CONVITE_GESTAO precisa estar fora do ar ou sem a 149 detectada (ele consulta o catálogo a cada aceite).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

-- Trava a tabela ANTES de conferir: nenhum aceite entra entre conferir e trocar.
LOCK TABLE public.aceites_documentos_legais IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  SET LOCAL quote_all_identifiers = off;
  IF (SELECT count(*) FROM pg_constraint c
       WHERE c.conrelid = 'public.aceites_documentos_legais'::regclass AND c.conname = 'aceites_origem_check'
         AND c.contype = 'c' AND c.convalidated
         AND pg_get_constraintdef(c.oid) = 'CHECK ((origem = ANY (ARRAY[''CADASTRO''::text, ''NOVA_EMPRESA''::text, ''CONVITE_GESTAO''::text])))') <> 1 THEN
    RAISE EXCEPTION '149 down: a 149 não está aplicada (definição exata)';
  END IF;
  IF EXISTS (SELECT 1 FROM public.aceites_documentos_legais WHERE origem = 'CONVITE_GESTAO') THEN
    RAISE EXCEPTION '149 down: há aceites com origem CONVITE_GESTAO; nada foi alterado';
  END IF;
END $$;

ALTER TABLE public.aceites_documentos_legais
  DROP CONSTRAINT aceites_origem_check,
  ADD CONSTRAINT aceites_origem_check CHECK (origem IN ('CADASTRO', 'NOVA_EMPRESA'));
COMMIT;
