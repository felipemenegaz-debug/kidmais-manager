-- Somente leitura. O registro só instala a 189 sobre a 043, a 085, a 122 e a 147, sem as tabelas de visita e sem nada kidmais189_* no banco.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regclass('public.estabelecimentos') IS NULL OR to_regclass('public.marketing_contatos') IS NULL OR to_regclass('public.oportunidades_acoes') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais147_fechamentos_empresa_id_uk') THEN
    RAISE EXCEPTION '189 requer a 043, a 085, a 122 e a 147';
  END IF;
  IF to_regclass('public.visita_configuracoes') IS NOT NULL OR to_regclass('public.visita_periodos') IS NOT NULL
     OR to_regclass('public.visita_dias_fechados') IS NOT NULL OR to_regclass('public.visitas') IS NOT NULL OR to_regclass('public.visita_links') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais189\_%') OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais189\_%') THEN
    RAISE EXCEPTION '189 já presente ou divergente';
  END IF;
END $$;
