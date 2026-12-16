-- 164 — Contrato com a página das assinaturas, num arquivo só.
-- PREPARADA, NÃO APLICADA.
--   Depois da última assinatura eletrônica o sistema grava, uma vez por versão, um documento CONTRATO_ASSINADO: os bytes do
--   contrato aceito, intactos, seguidos da página "Registro das assinaturas" (atualização incremental do PDF).
--   1. contrato_documentos.categoria passa a aceitar CONTRATO_ASSINADO.
--   2. contrato_documentos.documento_origem_id: de qual contrato o arquivo nasceu, obrigatório só nessa categoria.
--   3. Índice único parcial: no máximo um por versão.
--   4. Gatilho BEFORE INSERT, só nessa categoria: origem é o CONTRATO da mesma versão, revisão e retrato; as duas assinaturas
--      (buffet e cliente) são desse documento, com o mesmo hash; o arquivo começa pelos bytes exatos do original.
-- Nenhuma linha muda. ACCESS EXCLUSIVE em contrato_documentos até o COMMIT. Exige a 013 (documentos e assinaturas).
-- Antecessora no registro: 162. A 163 é de outra frente; as duas entram em qualquer ordem.
-- O código roda com e sem esta migration: a presença é conferida no catálogo a cada uso.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.contrato_documentos') IS NULL OR to_regclass('public.contrato_assinaturas') IS NULL THEN
    RAISE EXCEPTION '164 exige a 013.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.contrato_documentos'::regclass
              AND attname = 'documento_origem_id' AND NOT attisdropped) THEN
    RAISE EXCEPTION '164 já aplicada.';
  END IF;
END $$;

ALTER TABLE public.contrato_documentos DROP CONSTRAINT contrato_documentos_categoria_check;
ALTER TABLE public.contrato_documentos ADD CONSTRAINT contrato_documentos_categoria_check
  CHECK (categoria IN ('CONTRATO', 'COMPROVANTE_ASSINATURA', 'CONTRATO_ASSINADO'));

ALTER TABLE public.contrato_documentos ADD COLUMN documento_origem_id uuid;
ALTER TABLE public.contrato_documentos ADD CONSTRAINT kidmais164_documentos_origem_fk
  FOREIGN KEY (contrato_versao_id, documento_origem_id) REFERENCES public.contrato_documentos(contrato_versao_id, id)
  ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE public.contrato_documentos ADD CONSTRAINT kidmais164_documentos_origem_check
  CHECK ((categoria = 'CONTRATO_ASSINADO') = (documento_origem_id IS NOT NULL));
CREATE UNIQUE INDEX kidmais164_documentos_assinado_uk ON public.contrato_documentos (contrato_versao_id)
  WHERE categoria = 'CONTRATO_ASSINADO';

CREATE FUNCTION public.kidmais164_contrato_assinado_coerente() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE o contrato_documentos%ROWTYPE;
BEGIN
  SELECT * INTO o FROM contrato_documentos WHERE id = NEW.documento_origem_id;
  IF NOT FOUND OR o.categoria <> 'CONTRATO' OR o.contrato_versao_id <> NEW.contrato_versao_id
     OR o.revisao <> NEW.revisao OR o.snapshot_hash <> NEW.snapshot_hash THEN
    RAISE EXCEPTION 'Contrato com assinaturas sem o contrato aceito correspondente' USING ERRCODE = '23514';
  END IF;
  IF (SELECT count(*) FILTER (WHERE a.parte IN ('KIDMAIS', 'CLIENTE') AND a.documento_id = o.id
                               AND a.pdf_hash = o.pdf_hash AND a.snapshot_hash = o.snapshot_hash)
        FROM contrato_assinaturas a WHERE a.contrato_versao_id = NEW.contrato_versao_id) <> 2 THEN
    RAISE EXCEPTION 'Contrato com assinaturas exige as duas assinaturas do mesmo documento' USING ERRCODE = '23514';
  END IF;
  IF octet_length(NEW.conteudo_pdf) <= octet_length(o.conteudo_pdf)
     OR substring(NEW.conteudo_pdf FROM 1 FOR octet_length(o.conteudo_pdf)) <> o.conteudo_pdf THEN
    RAISE EXCEPTION 'Contrato com assinaturas precisa preservar os bytes do contrato aceito' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.kidmais164_contrato_assinado_coerente() FROM PUBLIC;
CREATE TRIGGER kidmais164_contrato_assinado_trg BEFORE INSERT ON public.contrato_documentos
  FOR EACH ROW WHEN (NEW.categoria = 'CONTRATO_ASSINADO') EXECUTE FUNCTION public.kidmais164_contrato_assinado_coerente();
COMMIT;
