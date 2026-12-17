-- Somente leitura. O registro só instala a 164 sobre a 013, com o CHECK de categoria exato dela e sem objetos da 164.
-- O mesmo CHECK tem dois textos: o gravado pela 013 e o que o PostgreSQL devolve depois de um restore de dump (caso de staging).
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.contrato_documentos') IS NULL OR to_regclass('public.contrato_assinaturas') IS NULL THEN
    RAISE EXCEPTION '164 requer a 013';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.contrato_documentos'::regclass
              AND attname = 'documento_origem_id' AND NOT attisdropped)
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais164\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais164\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais164\_%')
     OR to_regclass('public.kidmais164_documentos_assinado_uk') IS NOT NULL THEN
    RAISE EXCEPTION '164 já presente ou divergente';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
       WHERE conrelid = 'public.contrato_documentos'::regclass AND conname = 'contrato_documentos_categoria_check' AND convalidated)
     IN ('CHECK (((categoria)::text = ANY ((ARRAY[''CONTRATO''::character varying, ''COMPROVANTE_ASSINATURA''::character varying])::text[])))',
         'CHECK (((categoria)::text = ANY (ARRAY[(''CONTRATO''::character varying)::text, (''COMPROVANTE_ASSINATURA''::character varying)::text])))')
     IS NOT TRUE THEN
    RAISE EXCEPTION '164: CHECK contrato_documentos_categoria_check fora do formato da 013';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
       WHERE conrelid = 'public.contrato_documentos'::regclass AND conname = 'contrato_documentos_versao_id_id_uk')
     IS DISTINCT FROM 'UNIQUE (contrato_versao_id, id)' THEN
    RAISE EXCEPTION '164: chave (versão, documento) ausente';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('contrato_documentos', 'categoria'), ('contrato_documentos', 'revisao'), ('contrato_documentos', 'snapshot_hash'),
      ('contrato_documentos', 'pdf_hash'), ('contrato_documentos', 'conteudo_pdf'), ('contrato_assinaturas', 'contrato_versao_id'),
      ('contrato_assinaturas', 'parte'), ('contrato_assinaturas', 'documento_id'), ('contrato_assinaturas', 'pdf_hash'),
      ('contrato_assinaturas', 'snapshot_hash')
    ) AS esperado(tabela, coluna) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.tabela
                    AND column_name = item.coluna) THEN
      RAISE EXCEPTION '164: coluna %.% ausente', item.tabela, item.coluna;
    END IF;
  END LOOP;
END $$;
