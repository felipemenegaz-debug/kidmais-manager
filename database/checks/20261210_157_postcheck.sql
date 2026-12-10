-- Somente leitura. Confere o registro, as colunas, as restrições, o índice, os gatilhos e a função da 157.
DO $$
DECLARE
  item record;
BEGIN
  IF to_regclass('public.ia_eliminacoes') IS NULL THEN RAISE EXCEPTION '157: tabela ia_eliminacoes ausente'; END IF;
  IF (SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod) || ':' || attnotnull, ',' ORDER BY attnum)
        FROM pg_attribute WHERE attrelid = 'public.ia_eliminacoes'::regclass AND attnum > 0 AND NOT attisdropped)
     IS DISTINCT FROM 'id:uuid:true,empresa_id:uuid:true,documento_id:uuid:true,motivo:character varying(32):true,escopo:character varying(8):true,'
       || 'pedido_ref:character varying(120):false,solicitado_por:uuid:false,executado_em:timestamp with time zone:true,transacao:xid8:true,'
       || 'originais:integer:true,extracoes:integer:true,evidencias:integer:true,importacoes:integer:true' THEN
    RAISE EXCEPTION '157: colunas de ia_eliminacoes divergentes';
  END IF;
  FOR item IN SELECT * FROM (VALUES ('ia_documentos'), ('ia_documento_originais'), ('ia_extracoes'), ('ia_importacoes')) AS t(tabela) LOOP
    IF (SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod) || ':' || attnotnull, ',' ORDER BY attname)
          FROM pg_attribute WHERE attrelid = ('public.' || item.tabela)::regclass AND attname IN ('eliminado_em', 'eliminacao_id') AND NOT attisdropped)
       IS DISTINCT FROM 'eliminacao_id:uuid:false,eliminado_em:timestamp with time zone:false' THEN
      RAISE EXCEPTION '157: colunas de eliminação de % divergentes', item.tabela;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = ('public.' || item.tabela)::regclass AND contype = 'f' AND convalidated
                    AND conname = item.tabela || '_eliminacao_fk' AND confrelid = 'public.ia_eliminacoes'::regclass)
       OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = ('public.' || item.tabela)::regclass AND contype = 'c' AND convalidated
                       AND conname = item.tabela || '_eliminacao_check') THEN
      RAISE EXCEPTION '157: chave ou CHECK de eliminação de % ausente', item.tabela;
    END IF;
  END LOOP;
  IF (SELECT attnotnull FROM pg_attribute WHERE attrelid = 'public.ia_documento_originais'::regclass AND attname = 'conteudo') THEN
    RAISE EXCEPTION '157: conteudo ainda NOT NULL';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ia_documento_originais'::regclass AND conname = 'ia_documento_originais_hash_uk')
     OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'ia_documento_originais_hash_vivo_uk'
                     AND indexdef = 'CREATE UNIQUE INDEX ia_documento_originais_hash_vivo_uk ON public.ia_documento_originais USING btree (empresa_id, sha256) WHERE (eliminado_em IS NULL)') THEN
    RAISE EXCEPTION '157: unicidade do hash divergente';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('ia_documento_originais', 'ia_documento_originais_conteudo_check'),
      ('ia_documento_originais', 'ia_documento_originais_tamanho_check'),
      ('ia_documento_originais', 'ia_documento_originais_hash_check'),
      ('ia_eliminacoes', 'ia_eliminacoes_documento_fk'),
      ('ia_eliminacoes', 'ia_eliminacoes_alvo_uk'),
      ('ia_eliminacoes', 'ia_eliminacoes_combinacao_check'),
      ('ia_eliminacoes', 'ia_eliminacoes_pedido_check')
    ) AS esperado(tabela, nome) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = ('public.' || item.tabela)::regclass AND conname = item.nome AND convalidated) THEN
      RAISE EXCEPTION '157: restrição % ausente', item.nome;
    END IF;
  END LOOP;
  FOR item IN SELECT * FROM (VALUES
      ('ia_documentos', 'ia_documentos_055_guarda_trg', 'kidmais_157_documento_guarda()'),
      ('ia_documento_originais', 'ia_documento_originais_055_imutavel_trg', 'kidmais_157_original_guarda()'),
      ('ia_extracoes', 'ia_extracoes_055_imutavel_trg', 'kidmais_157_somente_insercao()'),
      ('ia_evidencias', 'ia_evidencias_055_imutavel_trg', 'kidmais_157_somente_insercao()'),
      ('ia_importacoes', 'ia_importacoes_055_guarda_trg', 'kidmais_157_importacao_guarda()'),
      ('ia_documentos', 'ia_documentos_157_nasce_vivo_trg', 'kidmais_157_documento_vivo()'),
      ('ia_documento_originais', 'ia_documento_originais_157_vivo_trg', 'kidmais_157_documento_vivo()'),
      ('ia_extracoes', 'ia_extracoes_157_vivo_trg', 'kidmais_157_documento_vivo()'),
      ('ia_importacoes', 'ia_importacoes_157_vivo_trg', 'kidmais_157_documento_vivo()'),
      ('ia_evidencias', 'ia_evidencias_157_viva_trg', 'kidmais_157_evidencia_viva()'),
      ('ia_eliminacoes', 'ia_eliminacoes_157_insercao_trg', 'kidmais_157_registro_novo()'),
      ('ia_eliminacoes', 'ia_eliminacoes_157_imutavel_trg', 'kidmais_157_registro_imutavel()'),
      ('ia_eliminacoes', 'ia_eliminacoes_157_truncate_trg', 'kidmais_157_registro_imutavel()')
    ) AS esperado(tabela, gatilho, funcao) LOOP
    IF (SELECT tgfoid FROM pg_trigger WHERE tgrelid = ('public.' || item.tabela)::regclass AND tgname = item.gatilho AND tgenabled = 'O')
       IS DISTINCT FROM ('public.' || item.funcao)::regprocedure THEN
      RAISE EXCEPTION '157: gatilho % ausente ou divergente', item.gatilho;
    END IF;
  END LOOP;
  IF to_regprocedure('public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)') IS NULL
     OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)'::regprocedure)
     OR has_function_privilege('public', 'public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '157: função de eliminação ausente ou divergente';
  END IF;
  -- Auxiliares da 157 e as guardas da 055c/064 para onde o rollback reaponta os gatilhos.
  IF to_regprocedure('public.kidmais_157_conferir_alvo(uuid,uuid,text)') IS NULL
     OR to_regprocedure('public.kidmais_157_concluida(uuid,uuid)') IS NULL
     OR to_regprocedure('public.kidmais_157_registro_da_transacao(uuid,uuid,uuid,timestamptz,boolean)') IS NULL
     OR to_regprocedure('public.kidmais_157_e_eliminacao(text,jsonb,jsonb)') IS NULL
     OR to_regprocedure('public.kidmais_157_marca_intacta(jsonb,jsonb)') IS NULL
     OR to_regprocedure('public.kidmais_055_documento_guarda()') IS NULL
     OR to_regprocedure('public.kidmais_055_somente_insercao()') IS NULL
     OR to_regprocedure('public.kidmais_064_importacao_guarda()') IS NULL THEN
    RAISE EXCEPTION '157: funções auxiliares ou guardas da 055c/064 ausentes';
  END IF;
END $$;
