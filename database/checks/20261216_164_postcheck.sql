-- Somente leitura. Confere o que a 164 deixa: coluna, restrições, índice, função (corpo por sha256) e gatilho habilitado.
-- O CHECK de categoria tem dois textos com o mesmo sentido: o gravado pela 164 e o que o PostgreSQL devolve depois de um restore de dump.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF (SELECT format_type(atttypid, atttypmod) || ':' || attnotnull::text FROM pg_attribute
       WHERE attrelid = 'public.contrato_documentos'::regclass AND attname = 'documento_origem_id' AND NOT attisdropped)
     IS DISTINCT FROM 'uuid:false' THEN
    RAISE EXCEPTION '164: coluna documento_origem_id ausente ou divergente';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
       WHERE conrelid = 'public.contrato_documentos'::regclass AND conname = 'contrato_documentos_categoria_check' AND convalidated
         AND pg_get_constraintdef(oid) IN (
           'CHECK (((categoria)::text = ANY ((ARRAY[''CONTRATO''::character varying, ''COMPROVANTE_ASSINATURA''::character varying, ''CONTRATO_ASSINADO''::character varying])::text[])))',
           'CHECK (((categoria)::text = ANY (ARRAY[(''CONTRATO''::character varying)::text, (''COMPROVANTE_ASSINATURA''::character varying)::text, (''CONTRATO_ASSINADO''::character varying)::text])))')) THEN
    RAISE EXCEPTION '164: CHECK de categoria fora do formato da 164';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
       WHERE conrelid = 'public.contrato_documentos'::regclass AND conname = 'kidmais164_documentos_origem_fk' AND convalidated)
     IS DISTINCT FROM 'FOREIGN KEY (contrato_versao_id, documento_origem_id) REFERENCES contrato_documentos(contrato_versao_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT' THEN
    RAISE EXCEPTION '164: chave do documento de origem divergente';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
       WHERE conrelid = 'public.contrato_documentos'::regclass AND conname = 'kidmais164_documentos_origem_check' AND convalidated)
     IS DISTINCT FROM 'CHECK ((((categoria)::text = ''CONTRATO_ASSINADO''::text) = (documento_origem_id IS NOT NULL)))' THEN
    RAISE EXCEPTION '164: CHECK do documento de origem divergente';
  END IF;
  IF (SELECT pg_get_indexdef(indexrelid) FROM pg_index
       WHERE indexrelid = to_regclass('public.kidmais164_documentos_assinado_uk') AND indisvalid)
     IS DISTINCT FROM 'CREATE UNIQUE INDEX kidmais164_documentos_assinado_uk ON public.contrato_documentos USING btree (contrato_versao_id) WHERE ((categoria)::text = ''CONTRATO_ASSINADO''::text)' THEN
    RAISE EXCEPTION '164: índice único do contrato com assinaturas divergente';
  END IF;
  IF (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') || ':' || prosecdef::text || ':' || provolatile::text || ':' || array_to_string(proconfig, ';')
        FROM pg_proc WHERE oid = to_regprocedure('public.kidmais164_contrato_assinado_coerente()'))
     IS DISTINCT FROM 'e80871ccd63b5a6b31560fffc5c025e53890026cbe95b4beec18ad60f4b9c602:false:v:search_path=public, pg_catalog' THEN
    RAISE EXCEPTION '164: função divergente';
  END IF;
  IF (SELECT pg_get_triggerdef(oid) || ':' || tgenabled::text FROM pg_trigger
       WHERE tgrelid = 'public.contrato_documentos'::regclass AND tgname = 'kidmais164_contrato_assinado_trg')
     IS DISTINCT FROM 'CREATE TRIGGER kidmais164_contrato_assinado_trg BEFORE INSERT ON public.contrato_documentos FOR EACH ROW WHEN (((new.categoria)::text = ''CONTRATO_ASSINADO''::text)) EXECUTE FUNCTION kidmais164_contrato_assinado_coerente():O' THEN
    RAISE EXCEPTION '164: gatilho divergente';
  END IF;
END $$;
