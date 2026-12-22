-- Somente leitura. A 177 exige a 077 (empresa_regras_pagamento) e ainda não pode estar aplicada.
DO $$
BEGIN
  IF to_regclass('public.empresa_regras_pagamento') IS NULL THEN
    RAISE EXCEPTION '177 requer a 077';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.empresa_regras_pagamento'::regclass AND attname = 'pix_avista_soma_dia' AND NOT attisdropped) THEN
    RAISE EXCEPTION '177 já presente';
  END IF;
END $$;
