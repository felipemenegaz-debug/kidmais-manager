-- Somente leitura. A 144 exige a 060 (whatsapp_atendimento_mensagens com texto e estado) e ainda não pode estar aplicada.
DO $$
BEGIN
  IF to_regclass('public.whatsapp_atendimento_mensagens') IS NULL THEN
    RAISE EXCEPTION '144 requer whatsapp_atendimento_mensagens (060)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.whatsapp_atendimento_mensagens'::regclass
                   AND attname = 'texto' AND NOT attisdropped) THEN
    RAISE EXCEPTION '144 requer a coluna texto de whatsapp_atendimento_mensagens (060)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.whatsapp_atendimento_mensagens'::regclass
               AND attname IN ('entrada_midia_tipo', 'entrada_midia_id', 'texto_origem') AND NOT attisdropped)
     OR to_regprocedure('public.kidmais_144_midia_so_pendente()') IS NOT NULL THEN
    RAISE EXCEPTION '144 já presente';
  END IF;
END $$;
