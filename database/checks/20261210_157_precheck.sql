-- Somente leitura. A 157 só instala sobre 055c, 055d, 061 e 064 com as guardas nas funções esperadas e sem objetos da 157.
DO $$
BEGIN
  IF to_regclass('public.ia_documentos') IS NULL OR to_regclass('public.ia_documento_originais') IS NULL
     OR to_regclass('public.ia_extracoes') IS NULL OR to_regclass('public.ia_evidencias') IS NULL THEN
    RAISE EXCEPTION '157 requer a 055c';
  END IF;
  IF to_regclass('public.ia_importacoes') IS NULL THEN RAISE EXCEPTION '157 requer a 055d'; END IF;
  IF to_regclass('public.contrato_importacoes') IS NULL THEN RAISE EXCEPTION '157 requer a 061'; END IF;
  IF to_regprocedure('public.kidmais_064_importacao_guarda()') IS NULL THEN RAISE EXCEPTION '157 requer a 064'; END IF;
  IF to_regclass('public.ia_eliminacoes') IS NOT NULL
     OR to_regprocedure('public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid IN ('public.ia_documentos'::regclass, 'public.ia_documento_originais'::regclass,
                  'public.ia_extracoes'::regclass, 'public.ia_importacoes'::regclass)
                  AND attname IN ('eliminado_em', 'eliminacao_id') AND NOT attisdropped) THEN
    RAISE EXCEPTION '157 já presente ou divergente';
  END IF;
  IF (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_documentos'::regclass AND tgname = 'ia_documentos_055_guarda_trg')
       IS DISTINCT FROM 'public.kidmais_055_documento_guarda()'::regprocedure
     OR (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_documento_originais'::regclass AND tgname = 'ia_documento_originais_055_imutavel_trg')
       IS DISTINCT FROM 'public.kidmais_055_somente_insercao()'::regprocedure
     OR (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_extracoes'::regclass AND tgname = 'ia_extracoes_055_imutavel_trg')
       IS DISTINCT FROM 'public.kidmais_055_somente_insercao()'::regprocedure
     OR (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_evidencias'::regclass AND tgname = 'ia_evidencias_055_imutavel_trg')
       IS DISTINCT FROM 'public.kidmais_055_somente_insercao()'::regprocedure
     OR (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_importacoes'::regclass AND tgname = 'ia_importacoes_055_guarda_trg')
       IS DISTINCT FROM 'public.kidmais_064_importacao_guarda()'::regprocedure THEN
    RAISE EXCEPTION '157: gatilhos de guarda da 055c/055d/064 divergentes';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ia_documento_originais'::regclass
                  AND conname = 'ia_documento_originais_hash_uk' AND pg_get_constraintdef(oid) = 'UNIQUE (empresa_id, sha256)') THEN
    RAISE EXCEPTION '157: unicidade do hash da 055c ausente ou divergente';
  END IF;
END $$;
