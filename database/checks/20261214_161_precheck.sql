-- Somente leitura. O registro só instala a 161 sobre a 123, a 125, a 156 e a 160, com as colunas que a 161 e o código dela
-- leem e sem objetos da 161.
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.festa_links_area') IS NULL OR to_regclass('public.festa_pessoas') IS NULL
     OR to_regclass('public.area_familia_eventos') IS NULL OR to_regclass('public.area_familia_sessoes') IS NULL
     OR to_regprocedure('public.kidmais_123_revogar_links(uuid,uuid,text)') IS NULL
     OR to_regprocedure('public.kidmais_123_cancelar_codigos(uuid)') IS NULL THEN
    RAISE EXCEPTION '161 requer a 123';
  END IF;
  IF to_regprocedure('public.kidmais_125_evento_pessoas_da_festa()') IS NULL THEN
    RAISE EXCEPTION '161 requer a 125';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'area_familia_sessoes'
                  AND column_name = 'origem_sessao_id') THEN
    RAISE EXCEPTION '161 requer a 156';
  END IF;
  IF to_regclass('public.aniversario_lembrete_autorizacoes') IS NULL THEN
    RAISE EXCEPTION '161 requer a 160';
  END IF;
  IF to_regclass('public.cliente_links_area') IS NOT NULL OR to_regclass('public.area_familia_link_eventos') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'kidmais161\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais161\_%') THEN
    RAISE EXCEPTION '161 já presente ou divergente';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('clientes', 'id'), ('clientes', 'empresa_id'), ('clientes', 'status'), ('empresas', 'id'), ('usuarios_administrativos', 'id'),
      ('festa_links_area', 'id'), ('festa_links_area', 'empresa_id'), ('festa_links_area', 'pessoa_id'),
      ('festa_links_area', 'token_hash'), ('festa_links_area', 'revogado_em'), ('festa_links_area', 'expira_em'),
      ('festa_pessoas', 'cliente_id'), ('festa_pessoas', 'empresa_id'), ('festa_pessoas', 'papel'), ('festa_pessoas', 'removido_em')
    ) AS esperado(tabela, coluna) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.tabela
                    AND column_name = item.coluna) THEN
      RAISE EXCEPTION '161: coluna %.% ausente', item.tabela, item.coluna;
    END IF;
  END LOOP;
END $$;
