-- Somente leitura. O registro só instala sobre empresas (031) sem objetos da 153.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regclass('public.empresas') IS NULL THEN
    RAISE EXCEPTION '153 requer empresas (031)';
  END IF;
  IF to_regclass('public.empresa_promocoes_pagamento') IS NOT NULL
     OR to_regclass('public.kidmais153_ativas_idx') IS NOT NULL
     OR to_regprocedure('public.kidmais153_promocao_sem_sobreposicao()') IS NOT NULL THEN
    RAISE EXCEPTION '153 já presente ou divergente';
  END IF;
END $$;
