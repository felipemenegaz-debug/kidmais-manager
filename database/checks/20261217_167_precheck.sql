-- Somente leitura. O registro só instala a 167 sobre a 009, a 013, a 016 e a 043, com as colunas usadas pelas chaves e pelos
-- gatilhos de conferência da 167 e sem objetos da 167 (tabelas, restrições, índices e funções).
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.festas') IS NULL OR to_regclass('public.empresas') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL
     OR to_regclass('public.contrato_versoes') IS NULL OR to_regclass('public.contratos') IS NULL OR to_regclass('public.fechamentos') IS NULL THEN
    RAISE EXCEPTION '167 requer a 009, a 013, a 016 e a 043';
  END IF;
  IF to_regclass('public.prestadores') IS NOT NULL OR to_regclass('public.festa_vagas') IS NOT NULL
     OR to_regclass('public.festa_designacoes') IS NOT NULL OR to_regclass('public.festa_equipe_eventos') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais167\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais167\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais167\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais167\_%') THEN
    RAISE EXCEPTION '167 já presente ou divergente';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('festas', 'id'), ('festas', 'contrato_id'), ('empresas', 'id'), ('usuarios_administrativos', 'id'), ('contrato_versoes', 'id'),
      ('contrato_versoes', 'contrato_id'), ('contratos', 'id'), ('contratos', 'fechamento_id'), ('fechamentos', 'id'), ('fechamentos', 'empresa_id')
    ) AS esperado(tabela, coluna) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.tabela
                    AND column_name = item.coluna) THEN
      RAISE EXCEPTION '167: coluna %.% ausente', item.tabela, item.coluna;
    END IF;
  END LOOP;
END $$;
