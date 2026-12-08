-- Somente leitura. O registro só instala sobre a 153 íntegra (tabela, função e CHECK de percentuais dela) e sem objetos da 154.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regclass('public.empresa_promocoes_pagamento') IS NULL OR to_regclass('public.fechamento_revisoes') IS NULL
     OR to_regprocedure('public.kidmais153_promocao_sem_sobreposicao()') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.empresa_promocoes_pagamento'::regclass AND tgname = 'kidmais153_sem_sobreposicao')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.empresa_promocoes_pagamento'::regclass AND conname = 'kidmais153_percentuais') THEN
    RAISE EXCEPTION '154 requer a 153';
  END IF;
  IF to_regprocedure('public.kidmais154_promocao_sem_sobreposicao()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.empresa_promocoes_pagamento'::regclass
                 AND conname IN ('kidmais154_percentuais', 'kidmais154_dias', 'kidmais154_base'))
     OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'empresa_promocoes_pagamento'
                 AND column_name IN ('pacote_percentual', 'dias_semana', 'base'))
     OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'fechamento_revisoes'
                 AND column_name = 'desconto_titulo') THEN
    RAISE EXCEPTION '154 já presente ou divergente';
  END IF;
END $$;
