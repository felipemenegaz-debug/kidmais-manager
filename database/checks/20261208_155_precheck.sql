-- Somente leitura. O registro só instala sobre empresas (031) sem objetos da 155.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regclass('public.empresas') IS NULL THEN
    RAISE EXCEPTION '155 requer empresas (031)';
  END IF;
  IF to_regclass('public.pagina_embutida_origens') IS NOT NULL
     OR to_regclass('public.kidmais155_empresa_posicao') IS NOT NULL
     OR to_regclass('public.kidmais155_empresa_origem') IS NOT NULL THEN
    RAISE EXCEPTION '155 já presente ou divergente';
  END IF;
END $$;
