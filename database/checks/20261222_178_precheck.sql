-- Somente leitura. O registro só instala a 178 sobre a 167 e a 171, sem objetos da 178 (três tabelas e nomes kidmais178_*).
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.prestadores') IS NULL OR to_regclass('public.equipe_pessoas') IS NULL
     OR to_regclass('public.empresas') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL THEN
    RAISE EXCEPTION '178 requer a 167 e a 171';
  END IF;
  IF to_regclass('public.equipe_cadastro_codigos') IS NOT NULL OR to_regclass('public.equipe_cadastro_pedidos') IS NOT NULL
     OR to_regclass('public.equipe_pessoa_enderecos') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais178\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais178\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais178\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais178\_%') THEN
    RAISE EXCEPTION '178 já presente ou divergente';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais167_prestadores_empresa_uk' AND conrelid = 'public.prestadores'::regclass
                    AND pg_get_constraintdef(oid) = 'UNIQUE (empresa_id, id)') THEN
    RAISE EXCEPTION '178: chave (empresa_id, id) de prestadores (167) ausente';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.equipe_pessoas'::regclass AND contype = 'p'
                    AND pg_get_constraintdef(oid) = 'PRIMARY KEY (id)') THEN
    RAISE EXCEPTION '178: chave de equipe_pessoas (171) ausente';
  END IF;
END $$;
