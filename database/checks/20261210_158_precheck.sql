-- Somente leitura. A 158 só instala sobre a 157 completa (registro, função única, guarda da importação e o CHECK da 157)
-- e sem objetos da 158.
DO $$
BEGIN
  IF to_regclass('public.ia_eliminacoes') IS NULL
     OR to_regprocedure('public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)') IS NULL
     OR to_regprocedure('public.kidmais_157_e_eliminacao(text,jsonb,jsonb)') IS NULL
     OR to_regprocedure('public.kidmais_157_registro_da_transacao(uuid,uuid,uuid,timestamptz,boolean)') IS NULL THEN
    RAISE EXCEPTION '158 requer a 157';
  END IF;
  IF to_regprocedure('public.kidmais_158_importacao_concluida(text,uuid)') IS NOT NULL
     OR to_regprocedure('public.kidmais_158_dados_eliminados(jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION '158 já presente ou divergente';
  END IF;
  IF (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_importacoes'::regclass AND tgname = 'ia_importacoes_055_guarda_trg')
       IS DISTINCT FROM 'public.kidmais_157_importacao_guarda()'::regprocedure THEN
    RAISE EXCEPTION '158: guarda da importação fora da 157';
  END IF;
  -- O CHECK da 157 só aceita marca em DESCARTADA sem dados; a 158 o troca.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ia_importacoes'::regclass AND contype = 'c' AND convalidated
                  AND conname = 'ia_importacoes_eliminacao_check'
                  AND pg_get_constraintdef(oid) LIKE '%DESCARTADA%' AND pg_get_constraintdef(oid) NOT LIKE '%IMPORTADA%') THEN
    RAISE EXCEPTION '158: CHECK de eliminação da importação ausente ou fora da 157';
  END IF;
  -- Nenhuma importação concluída marcada antes da 158 (a 157 não permite).
  IF EXISTS (SELECT 1 FROM public.ia_importacoes i WHERE i.eliminado_em IS NOT NULL
               AND (i.status <> 'DESCARTADA' OR EXISTS (SELECT 1 FROM public.contrato_importacoes ci WHERE ci.importacao_id = i.id))) THEN
    RAISE EXCEPTION '158: importação concluída já marcada como eliminada';
  END IF;
END $$;
