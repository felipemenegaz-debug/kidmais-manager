DO $$
BEGIN
  IF to_regclass('public.whatsapp_revisoes_nome') IS NOT NULL
    OR to_regclass('public.whatsapp_revisoes_nome_recent') IS NOT NULL THEN
    RAISE EXCEPTION '173 já instalada ou nome ocupado';
  END IF;
  PERFORM id,empresa_id,ambiente,meta_app_id,waba_id,numero_exibicao,criada_em,status
    FROM public.whatsapp_conexoes WHERE false;
END $$;
