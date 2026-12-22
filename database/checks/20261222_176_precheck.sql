-- Somente leitura. O registro só instala a 176 sobre a 009, a 013 e a 031, com as colunas usadas e sem objetos da 176.
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.contrato_versoes') IS NULL OR to_regclass('public.empresas') IS NULL
     OR to_regclass('public.usuarios_administrativos') IS NULL THEN
    RAISE EXCEPTION '176 requer a 009, a 013 e a 031';
  END IF;
  IF to_regclass('public.empresa_pix_prazo_quitacao') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.contrato_versoes'::regclass
                 AND attname = 'prazo_quitacao_pix_dias' AND NOT attisdropped)
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais176\_%') THEN
    RAISE EXCEPTION '176 já presente ou divergente';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('contrato_versoes', 'contrato_id'), ('contrato_versoes', 'numero_versao'), ('contratos', 'fechamento_id'),
      ('fechamentos', 'empresa_id'), ('empresas', 'id'), ('usuarios_administrativos', 'id')
    ) AS esperado(tabela, coluna) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.tabela
                    AND column_name = item.coluna) THEN
      RAISE EXCEPTION '176: coluna %.% ausente', item.tabela, item.coluna;
    END IF;
  END LOOP;
END $$;
