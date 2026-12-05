-- Somente leitura. A 151 exige a 043 (memberships(empresa_id, usuario_id) e estabelecimentos(empresa_id, id)), a 053 (helpers
-- comerciais), a 061 (fechamentos_origem_check validado com exatamente as três origens), a 021 e a 078 (par buffet_itens(id, categoria_id) e
-- buffet_categorias.empresa_id) e a 147 (UNIQUE fechamentos(empresa_id, id)), e ainda não pode estar aplicada: tabela, coluna,
-- função, gatilho, restrição ou índice kidmais151_* já existente, ou origem fora das três da 061, é divergência e recusa.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regprocedure('public.kidmais_053_empresa_comercial(uuid,uuid,uuid,uuid,text)') IS NULL
     OR to_regprocedure('public.kidmais_053_validar_adicional(uuid,uuid,uuid,uuid,text)') IS NULL
     OR to_regprocedure('public.kidmais_053_recusar(text)') IS NULL THEN
    RAISE EXCEPTION '151 requer a 053 (kidmais_053_empresa_comercial, kidmais_053_validar_adicional e kidmais_053_recusar)';
  END IF;
  -- A definição validada da 061 com exatamente as três origens; outra lista (inclusive uma quarta origem) é divergência.
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = to_regclass('public.fechamentos') AND conname = 'fechamentos_origem_check') <> 1
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.fechamentos') AND conname = 'fechamentos_origem_check'
                      AND contype = 'c' AND convalidated
                      AND pg_get_constraintdef(oid) = 'CHECK (((origem_fechamento)::text = ANY ((ARRAY[''CLIENTE''::character varying, '
                          || '''ATENDIMENTO_KIDMAIS''::character varying, ''IMPORTACAO_HISTORICA''::character varying])::text[])))') THEN
    RAISE EXCEPTION '151 requer a 061 (fechamentos_origem_check validado com exatamente CLIENTE, ATENDIMENTO_KIDMAIS e IMPORTACAO_HISTORICA)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.fechamentos') AND conname = 'kidmais147_fechamentos_empresa_id_uk' AND contype = 'u') THEN
    RAISE EXCEPTION '151 requer a 147 (UNIQUE fechamentos(empresa_id, id))';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.buffet_itens') AND conname = 'buffet_itens_id_categoria_uk' AND contype = 'u')
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.buffet_categorias') AND attname = 'empresa_id' AND NOT attisdropped) THEN
    RAISE EXCEPTION '151 requer a 021 e a 078 (par buffet_itens(id, categoria_id) e buffet_categorias.empresa_id)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.memberships') AND conname = 'kidmais_043_memberships_empresa_usuario_uk' AND contype = 'u')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.estabelecimentos') AND conname = 'kidmais_043_estabelecimentos_empresa_id_uk' AND contype = 'u') THEN
    RAISE EXCEPTION '151 requer a 043 (memberships(empresa_id, usuario_id) e estabelecimentos(empresa_id, id))';
  END IF;
  IF to_regclass('public.propostas_fechamento') IS NOT NULL OR to_regclass('public.proposta_fechamento_versoes') IS NOT NULL
     OR to_regclass('public.proposta_fechamento_versao_adicionais') IS NOT NULL OR to_regclass('public.proposta_fechamento_versao_buffet') IS NOT NULL THEN
    RAISE EXCEPTION '151 já presente ou divergente: tabela de propostas já existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.fechamentos'::regclass AND attname IN ('base_preco', 'proposta_id', 'proposta_versao_id') AND NOT attisdropped)
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.fechamento_pacote_snapshots'::regclass AND attname = 'base_preco' AND NOT attisdropped) THEN
    RAISE EXCEPTION '151 já presente ou divergente: coluna base_preco, proposta_id ou proposta_versao_id já existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais151\_%') OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais151\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais151\_%') OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais151\_%') THEN
    RAISE EXCEPTION '151 divergente: já existe função, gatilho, restrição ou índice kidmais151_*';
  END IF;
END $$;
