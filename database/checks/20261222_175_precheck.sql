-- Somente leitura. O registro só instala a 175 sobre a 168, com as restrições e o índice da 168 que a 175 troca (pelo nome e
-- na tabela certa), as colunas usadas pelas chaves e pelo gatilho novo, e sem objetos da 175 (coluna chamada_id, restrições,
-- índices, funções e gatilhos kidmais175_*).
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.festa_vaga_ofertas') IS NULL OR to_regclass('public.festa_vaga_aceites') IS NULL
     OR to_regclass('public.festa_equipe_convite_eventos') IS NULL THEN
    RAISE EXCEPTION '175 requer a 168';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'festa_vaga_ofertas' AND column_name = 'chamada_id')
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais175\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais175\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais175\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais175\_%') THEN
    RAISE EXCEPTION '175 já presente ou divergente';
  END IF;
  -- O que a 175 troca precisa estar lá, na tabela da 168.
  FOR item IN SELECT * FROM (VALUES
      ('festa_vaga_ofertas', 'kidmais168_ofertas_estado_check'), ('festa_vaga_ofertas', 'kidmais168_ofertas_fim_check'),
      ('festa_vaga_ofertas', 'kidmais168_ofertas_empresa_uk'), ('festa_vaga_aceites', 'kidmais168_aceites_oferta_fk'),
      ('festa_equipe_convite_eventos', 'kidmais168_eventos_tipo_check')
    ) AS esperado(tabela, restricao) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = item.restricao AND conrelid = to_regclass('public.' || item.tabela)) THEN
      RAISE EXCEPTION '175: restrição % da 168 ausente', item.restricao;
    END IF;
  END LOOP;
  IF to_regprocedure('public.kidmais168_remarcacao_encerra_ofertas()') IS NULL THEN
    RAISE EXCEPTION '175: função kidmais168_remarcacao_encerra_ofertas da 168 ausente';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
                  WHERE c.relname = 'kidmais168_ofertas_aberta_uk' AND i.indrelid = 'public.festa_vaga_ofertas'::regclass AND i.indisunique) THEN
    RAISE EXCEPTION '175: índice kidmais168_ofertas_aberta_uk da 168 ausente';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('festa_vaga_ofertas', 'id'), ('festa_vaga_ofertas', 'empresa_id'), ('festa_vaga_ofertas', 'festa_id'), ('festa_vaga_ofertas', 'vaga_id'),
      ('festa_vaga_ofertas', 'prestador_id'), ('festa_vaga_ofertas', 'estado'), ('festa_vaga_ofertas', 'encerrada_em'), ('festa_vaga_ofertas', 'motivo_fim'),
      ('festa_vaga_aceites', 'empresa_id'), ('festa_vaga_aceites', 'oferta_id'), ('festa_vaga_aceites', 'festa_id'), ('festa_vaga_aceites', 'vaga_id'),
      ('festa_vaga_aceites', 'prestador_id'), ('festa_equipe_convite_eventos', 'tipo')
    ) AS esperado(tabela, coluna) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.tabela
                    AND column_name = item.coluna) THEN
      RAISE EXCEPTION '175: coluna %.% ausente', item.tabela, item.coluna;
    END IF;
  END LOOP;
END $$;
