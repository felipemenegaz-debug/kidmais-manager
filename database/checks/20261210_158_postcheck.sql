-- Somente leitura. Confere as funções da 158, o CHECK novo, os corpos trocados e que a função única segue sem SECURITY
-- DEFINER e sem EXECUTE para public; a guarda da importação continua a da 157.
DO $$
BEGIN
  IF to_regprocedure('public.kidmais_158_importacao_concluida(text,uuid)') IS NULL
     OR to_regprocedure('public.kidmais_158_dados_eliminados(jsonb)') IS NULL THEN
    RAISE EXCEPTION '158: funções da 158 ausentes';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ia_importacoes'::regclass AND contype = 'c' AND convalidated
                  AND conname = 'ia_importacoes_eliminacao_check'
                  AND pg_get_constraintdef(oid) LIKE '%IMPORTADA%' AND pg_get_constraintdef(oid) LIKE '%substituicao%') THEN
    RAISE EXCEPTION '158: CHECK de eliminação da importação ausente ou divergente';
  END IF;
  IF (SELECT prosrc FROM pg_proc WHERE oid = 'public.kidmais_157_e_eliminacao(text,jsonb,jsonb)'::regprocedure) NOT LIKE '%kidmais_158_dados_eliminados%'
     OR (SELECT prosrc FROM pg_proc WHERE oid = 'public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)'::regprocedure) NOT LIKE '%kidmais_158_dados_eliminados%' THEN
    RAISE EXCEPTION '158: corpos da transição ou da função única ainda da 157';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)'::regprocedure)
     OR has_function_privilege('public', 'public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '158: função de eliminação divergente';
  END IF;
  IF (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_importacoes'::regclass AND tgname = 'ia_importacoes_055_guarda_trg' AND tgenabled = 'O')
       IS DISTINCT FROM 'public.kidmais_157_importacao_guarda()'::regprocedure THEN
    RAISE EXCEPTION '158: guarda da importação divergente';
  END IF;
END $$;
