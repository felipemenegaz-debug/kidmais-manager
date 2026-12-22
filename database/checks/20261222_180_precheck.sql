-- Somente leitura. O registro só instala a 180 sobre a 168 e a 171, sem objetos da 180 (três tabelas e nomes kidmais180_*).
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.festa_designacoes') IS NULL OR to_regclass('public.equipe_pessoas') IS NULL
     OR to_regclass('public.festa_vaga_aceites') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL THEN
    RAISE EXCEPTION '180 requer a 168 e a 171';
  END IF;
  IF to_regclass('public.equipe_historico_inicio') IS NOT NULL OR to_regclass('public.equipe_escala_fatos') IS NOT NULL
     OR to_regclass('public.equipe_escala_fato_eventos') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais180\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais180\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais180\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais180\_%') THEN
    RAISE EXCEPTION '180 já presente ou divergente';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais168_designacoes_aceite_uk' AND conrelid = 'public.festa_designacoes'::regclass
                    AND pg_get_constraintdef(oid) = 'UNIQUE (empresa_id, vaga_id, prestador_id, id)') THEN
    RAISE EXCEPTION '180: chave da escala (168) ausente';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.equipe_pessoas'::regclass AND contype = 'p'
                    AND pg_get_constraintdef(oid) = 'PRIMARY KEY (id)') THEN
    RAISE EXCEPTION '180: chave de equipe_pessoas (171) ausente';
  END IF;
END $$;
