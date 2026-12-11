-- Rollback 157 — devolve as guardas da 055c/064, a unicidade do hash e o NOT NULL do conteúdo, e remove colunas, funções e
-- o registro da 157. NÃO EXECUTAR sem autorização explícita (docs/OPERACAO_AGENTES.md).
--
-- Só passa se NENHUMA eliminação aconteceu: os bytes eliminados não voltam, e a 055c não aceita original sem conteúdo
-- nem dois originais com o mesmo hash na empresa. Com eliminação feita, o caminho é corrigir para frente.
-- O código com ia_eliminacoes no inventário da exportação roda com e sem a 157; voltar o CÓDIGO não exige este rollback,
-- desde que o código de volta ainda tenha essa entrada (sem ela, a exportação completa recusa com a 157 presente).
-- A recriação dos CHECKs e do UNIQUE relê todos os PDFs sob ACCESS EXCLUSIVE: medir com o volume real antes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regprocedure('public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)') IS NULL OR to_regclass('public.ia_eliminacoes') IS NULL THEN
    RAISE EXCEPTION 'Rollback 157: 157 ausente.';
  END IF;
END $$;
LOCK TABLE ia_documentos, ia_documento_originais, ia_extracoes, ia_evidencias, ia_importacoes, ia_eliminacoes IN ACCESS EXCLUSIVE MODE;

DO $$ BEGIN
  -- A 158 depende das estruturas da 157: com ela instalada, este down deixaria as funções da 158 sem base e o precheck
  -- da 158 recusaria a reaplicação. Ordem obrigatória: rollback da 158 primeiro.
  IF to_regprocedure('public.kidmais_158_importacao_concluida(text,uuid)') IS NOT NULL
     OR to_regprocedure('public.kidmais_158_dados_eliminados(jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'Rollback 157: a 158 está instalada; rodar antes o rollback da 158.';
  END IF;
  IF to_regprocedure('public.kidmais_055_documento_guarda()') IS NULL OR to_regprocedure('public.kidmais_055_somente_insercao()') IS NULL
     OR to_regprocedure('public.kidmais_064_importacao_guarda()') IS NULL THEN
    RAISE EXCEPTION 'Rollback 157: guardas da 055c/064 ausentes; nada a reapontar.';
  END IF;
  IF EXISTS (SELECT 1 FROM ia_eliminacoes) OR EXISTS (SELECT 1 FROM ia_documentos WHERE eliminado_em IS NOT NULL)
     OR EXISTS (SELECT 1 FROM ia_documento_originais WHERE eliminado_em IS NOT NULL OR conteudo IS NULL)
     OR EXISTS (SELECT 1 FROM ia_extracoes WHERE eliminado_em IS NOT NULL)
     OR EXISTS (SELECT 1 FROM ia_importacoes WHERE eliminado_em IS NOT NULL) THEN
    RAISE EXCEPTION 'Rollback 157: há eliminação registrada; os bytes não voltam. Corrigir para frente.';
  END IF;
END $$;

CREATE OR REPLACE TRIGGER ia_documentos_055_guarda_trg BEFORE UPDATE OR DELETE ON ia_documentos
  FOR EACH ROW EXECUTE FUNCTION kidmais_055_documento_guarda();
CREATE OR REPLACE TRIGGER ia_documento_originais_055_imutavel_trg BEFORE UPDATE OR DELETE ON ia_documento_originais
  FOR EACH ROW EXECUTE FUNCTION kidmais_055_somente_insercao();
CREATE OR REPLACE TRIGGER ia_extracoes_055_imutavel_trg BEFORE UPDATE OR DELETE ON ia_extracoes
  FOR EACH ROW EXECUTE FUNCTION kidmais_055_somente_insercao();
CREATE OR REPLACE TRIGGER ia_evidencias_055_imutavel_trg BEFORE UPDATE OR DELETE ON ia_evidencias
  FOR EACH ROW EXECUTE FUNCTION kidmais_055_somente_insercao();
CREATE OR REPLACE TRIGGER ia_importacoes_055_guarda_trg BEFORE UPDATE OR DELETE ON ia_importacoes
  FOR EACH ROW EXECUTE FUNCTION kidmais_064_importacao_guarda();
DROP TRIGGER ia_documentos_157_nasce_vivo_trg ON ia_documentos;
DROP TRIGGER ia_documento_originais_157_vivo_trg ON ia_documento_originais;
DROP TRIGGER ia_extracoes_157_vivo_trg ON ia_extracoes;
DROP TRIGGER ia_importacoes_157_vivo_trg ON ia_importacoes;
DROP TRIGGER ia_evidencias_157_viva_trg ON ia_evidencias;

DROP INDEX ia_documento_originais_hash_vivo_uk;
ALTER TABLE ia_documento_originais
  DROP CONSTRAINT ia_documento_originais_conteudo_check,
  DROP CONSTRAINT ia_documento_originais_tamanho_check,
  DROP CONSTRAINT ia_documento_originais_hash_check,
  DROP CONSTRAINT ia_documento_originais_eliminacao_check,
  DROP CONSTRAINT ia_documento_originais_eliminacao_fk,
  DROP COLUMN eliminado_em,
  DROP COLUMN eliminacao_id,
  ALTER COLUMN conteudo SET NOT NULL,
  ADD CONSTRAINT ia_documento_originais_hash_uk UNIQUE (empresa_id, sha256),
  ADD CONSTRAINT ia_documento_originais_tamanho_check CHECK (tamanho_bytes > 0 AND tamanho_bytes <= 26214400 AND tamanho_bytes = octet_length(conteudo)),
  ADD CONSTRAINT ia_documento_originais_hash_check CHECK (sha256 ~ '^[0-9a-f]{64}$' AND sha256 = encode(sha256(conteudo), 'hex'));
ALTER TABLE ia_documentos DROP CONSTRAINT ia_documentos_eliminacao_check, DROP CONSTRAINT ia_documentos_eliminacao_fk,
  DROP COLUMN eliminado_em, DROP COLUMN eliminacao_id;
ALTER TABLE ia_extracoes DROP CONSTRAINT ia_extracoes_eliminacao_check, DROP CONSTRAINT ia_extracoes_eliminacao_fk,
  DROP COLUMN eliminado_em, DROP COLUMN eliminacao_id;
ALTER TABLE ia_importacoes DROP CONSTRAINT ia_importacoes_eliminacao_check, DROP CONSTRAINT ia_importacoes_eliminacao_fk,
  DROP COLUMN eliminado_em, DROP COLUMN eliminacao_id;

DROP FUNCTION kidmais_157_eliminar_documento(uuid, uuid, text, text, text, uuid);
DROP FUNCTION kidmais_157_documento_guarda();
DROP FUNCTION kidmais_157_original_guarda();
DROP FUNCTION kidmais_157_somente_insercao();
DROP FUNCTION kidmais_157_importacao_guarda();
DROP FUNCTION kidmais_157_documento_vivo();
DROP FUNCTION kidmais_157_evidencia_viva();
DROP FUNCTION kidmais_157_marca_intacta(jsonb, jsonb);
DROP FUNCTION kidmais_157_e_eliminacao(text, jsonb, jsonb);
DROP FUNCTION kidmais_157_registro_da_transacao(uuid, uuid, uuid, timestamptz, boolean);
DROP TABLE ia_eliminacoes;
DROP FUNCTION kidmais_157_registro_imutavel();
DROP FUNCTION kidmais_157_registro_novo();
DROP FUNCTION kidmais_157_conferir_alvo(uuid, uuid, text);
DROP FUNCTION kidmais_157_concluida(uuid, uuid);

COMMIT;
