-- Somente leitura. O registro só instala a 171 sobre a 167, com as colunas usadas pelas chaves da 171 e sem objetos da 171
-- (as cinco tabelas e restrições, índices, funções e gatilhos kidmais171_*).
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.prestadores') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL THEN
    RAISE EXCEPTION '171 requer a 167';
  END IF;
  IF to_regclass('public.equipe_pessoas') IS NOT NULL OR to_regclass('public.equipe_app_links') IS NOT NULL
     OR to_regclass('public.equipe_pessoa_vinculos') IS NOT NULL OR to_regclass('public.equipe_app_sessoes') IS NOT NULL
     OR to_regclass('public.equipe_app_eventos') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais171\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais171\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais171\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais171\_%') THEN
    RAISE EXCEPTION '171 já presente ou divergente';
  END IF;
  -- As FKs compostas da 171 apontam para esta chave única da 167.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais167_prestadores_empresa_uk' AND conrelid = 'public.prestadores'::regclass
                    AND pg_get_constraintdef(oid) = 'UNIQUE (empresa_id, id)') THEN
    RAISE EXCEPTION '171: chave (empresa_id, id) de prestadores (167) ausente';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('prestadores', 'id'), ('prestadores', 'empresa_id'), ('usuarios_administrativos', 'id')
    ) AS esperado(tabela, coluna) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.tabela
                    AND column_name = item.coluna AND data_type = 'uuid') THEN
      RAISE EXCEPTION '171: coluna %.% (uuid) ausente', item.tabela, item.coluna;
    END IF;
  END LOOP;
END $$;
