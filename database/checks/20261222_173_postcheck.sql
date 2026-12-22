DO $$
BEGIN
  IF (SELECT count(*) FROM pg_attribute WHERE attrelid='public.whatsapp_revisoes_nome'::regclass
      AND attnum>0 AND NOT attisdropped) <> 10
    OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.whatsapp_revisoes_nome'::regclass
      AND contype='p' AND pg_get_constraintdef(oid)='PRIMARY KEY (ambiente, app_id, waba_id, numero)')
    OR NOT EXISTS (SELECT FROM pg_index WHERE indrelid='public.whatsapp_revisoes_nome'::regclass
      AND indexrelid='public.whatsapp_revisoes_nome_recent'::regclass AND indisvalid) THEN
    RAISE EXCEPTION '173 estrutura inesperada';
  END IF;
  PERFORM nome,decisao,motivo,instante,conexao_id,empresa_id FROM public.whatsapp_revisoes_nome WHERE false;
END $$;
