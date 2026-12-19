-- Somente leitura. O registro só instala a 168 sobre a 167, com as colunas usadas pelas chaves da 168 e sem objetos da 168
-- (tabelas, restrições, índices, funções e gatilhos, inclusive os gatilhos kidmais168_* em contrato_fluxos, fechamentos, festa_vagas e festa_designacoes).
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.prestadores') IS NULL OR to_regclass('public.festa_vagas') IS NULL
     OR to_regclass('public.festa_designacoes') IS NULL OR to_regclass('public.festa_equipe_eventos') IS NULL
     OR to_regclass('public.usuarios_administrativos') IS NULL THEN
    RAISE EXCEPTION '168 requer a 167';
  END IF;
  IF to_regclass('public.festa_vaga_reservas') IS NOT NULL OR to_regclass('public.festa_vaga_ofertas') IS NOT NULL
     OR to_regclass('public.festa_vaga_aceites') IS NOT NULL OR to_regclass('public.festa_equipe_convite_eventos') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais168\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais168\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais168\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais168\_%') THEN
    RAISE EXCEPTION '168 já presente ou divergente';
  END IF;
  -- As FKs compostas da 168 apontam para estas chaves únicas da 167.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais167_vagas_festa_uk' AND conrelid = 'public.festa_vagas'::regclass)
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais167_prestadores_empresa_uk' AND conrelid = 'public.prestadores'::regclass) THEN
    RAISE EXCEPTION '168: chaves da 167 ausentes';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('festa_vagas', 'id'), ('festa_vagas', 'empresa_id'), ('festa_vagas', 'festa_id'), ('prestadores', 'id'), ('prestadores', 'empresa_id'),
      ('festa_designacoes', 'id'), ('festa_designacoes', 'empresa_id'), ('festa_designacoes', 'vaga_id'), ('festa_designacoes', 'prestador_id'),
      ('usuarios_administrativos', 'id'),
      -- Gatilhos da remarcação (r2): colunas lidas e observadas em tabelas existentes.
      ('contrato_fluxos', 'contrato_id'), ('contrato_fluxos', 'versao_vigente_id'), ('contrato_versoes', 'id'), ('contrato_versoes', 'snapshot'),
      ('fechamentos', 'id'), ('fechamentos', 'estabelecimento_id'), ('fechamentos', 'salao_id'), ('contratos', 'id'), ('contratos', 'fechamento_id'),
      ('festas', 'id'), ('festas', 'contrato_id'),
      -- Gatilhos da r3: termos da vaga observados (aprovação apagada) e identidade da designação do aceite.
      ('festa_vagas', 'funcao'), ('festa_vagas', 'tarefas'), ('festa_vagas', 'inicio'), ('festa_vagas', 'fim'), ('festa_vagas', 'ref_estabelecimento_id'),
      ('festa_vagas', 'ref_salao_id')
    ) AS esperado(tabela, coluna) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.tabela
                    AND column_name = item.coluna) THEN
      RAISE EXCEPTION '168: coluna %.% ausente', item.tabela, item.coluna;
    END IF;
  END LOOP;
END $$;
