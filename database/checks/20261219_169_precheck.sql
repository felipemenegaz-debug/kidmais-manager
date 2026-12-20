-- Somente leitura. O registro só instala a 169 sobre a 167, com as colunas usadas pelas chaves da 169, sem objetos da 169
-- (tabelas, restrições, índices, funções e gatilhos kidmais169_*, inclusive a chave única em pacotes) e com a extensão
-- btree_gist instalada ou disponível para quem aplica criar (EXCLUDE das faixas).
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.prestadores') IS NULL OR to_regclass('public.festa_vagas') IS NULL
     OR to_regclass('public.festa_designacoes') IS NULL OR to_regclass('public.festa_equipe_eventos') IS NULL
     OR to_regclass('public.pacotes') IS NULL OR to_regclass('public.empresas') IS NULL
     OR to_regclass('public.usuarios_administrativos') IS NULL THEN
    RAISE EXCEPTION '169 requer a 167';
  END IF;
  IF to_regclass('public.equipe_regras') IS NOT NULL OR to_regclass('public.equipe_regra_faixas') IS NOT NULL
     OR to_regclass('public.equipe_regra_funcoes') IS NOT NULL OR to_regclass('public.equipe_regra_faixa_funcoes') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais169_pacotes_empresa_id_uk' OR conname LIKE 'kidmais169\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais169\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais169\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais169\_%') THEN
    RAISE EXCEPTION '169 já presente ou divergente';
  END IF;
  -- btree_gist: instalada, ou disponível no servidor e criável por quem aplica (extensão confiável: CREATE no banco).
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'btree_gist') THEN
      RAISE EXCEPTION '169: extensão btree_gist indisponível no servidor';
    END IF;
    IF NOT has_database_privilege(current_user, current_database(), 'CREATE') THEN
      RAISE EXCEPTION '169: btree_gist não instalada e quem aplica não pode criá-la';
    END IF;
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('pacotes', 'id'), ('pacotes', 'empresa_id'), ('empresas', 'id'), ('usuarios_administrativos', 'id')
    ) AS esperado(tabela, coluna) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.tabela
                    AND column_name = item.coluna) THEN
      RAISE EXCEPTION '169: coluna %.% ausente', item.tabela, item.coluna;
    END IF;
  END LOOP;
END $$;
