-- Depois da 147: tabelas com RLS forçada e política, FKs compostas, restrições da credencial, da posse e dos cursores.
SELECT to_regclass('public.meta_capi_configuracoes') IS NOT NULL AS configuracoes,
       to_regclass('public.meta_capi_eventos') IS NOT NULL AS eventos,
       to_regclass('public.meta_capi_cursores') IS NOT NULL AS cursores,
       (SELECT count(*) FROM pg_class WHERE relname IN ('meta_capi_configuracoes','meta_capi_eventos','meta_capi_cursores')
          AND relnamespace = 'public'::regnamespace AND relrowsecurity AND relforcerowsecurity) = 3 AS rls_forcada,
       (SELECT count(*) FROM pg_policy WHERE (polname, polrelid) IN (
         ('kidmais147_configuracoes_empresa', to_regclass('public.meta_capi_configuracoes')),
         ('kidmais147_eventos_empresa', to_regclass('public.meta_capi_eventos')),
         ('kidmais147_cursores_empresa', to_regclass('public.meta_capi_cursores')))) = 3 AS politicas,
       (SELECT count(*) FROM pg_constraint
         WHERE conrelid = to_regclass('public.meta_capi_eventos') AND contype = 'f' AND convalidated AND confupdtype = 'r'
           AND conname IN ('kidmais147_eventos_fechamento_fk','kidmais147_eventos_contrato_fk')) = 2 AS fks_compostas,
       (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'kidmais147_token_completo'
          AND conrelid = to_regclass('public.meta_capi_configuracoes') AND contype = 'c')
         LIKE '%token_iv IS NOT NULL%token_tag IS NOT NULL%token_chave_versao IS NOT NULL%' AS credencial_sem_nulos,
       (SELECT count(*) FROM pg_constraint WHERE convalidated AND (
         (conrelid = to_regclass('public.meta_capi_configuracoes') AND conname IN ('kidmais147_ligado_exige','kidmais147_erro_credencial'))
         OR (conrelid = to_regclass('public.meta_capi_eventos') AND conname IN ('kidmais147_posse_par','kidmais147_dedup',
                     'kidmais147_url','kidmais147_eventos_ativacao','kidmais147_hashes_lead'))
         OR (conrelid = to_regclass('public.meta_capi_cursores') AND conname IN ('kidmais147_cursores_chaves','meta_capi_cursores_pkey'))
       )) = 9 AS restricoes,
       (SELECT count(*) FROM pg_attribute WHERE attrelid IN (to_regclass('public.meta_capi_eventos'), to_regclass('public.meta_capi_configuracoes'))
          AND attname = 'ativacao' AND atttypid = 'integer'::regtype AND attnotnull AND NOT attisdropped) = 2 AS ativacoes_obrigatorias,
       EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.meta_capi_eventos')
          AND attname = 'hashes_lead' AND atttypid = 'jsonb'::regtype AND NOT attisdropped) AS hashes_lead,
       (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('public.meta_capi_cursores') AND NOT attisdropped
          AND ((attname = 'revisao_fim_data' AND atttypid = 'timestamptz'::regtype)
            OR (attname = 'revisao_fim_id' AND atttypid = 'text'::regtype))) = 2 AS limite_fixo_reconciliacao,
       (SELECT count(*) FROM pg_index WHERE indisvalid AND indexrelid IN (
          to_regclass('public.kidmais147_eventos_fila'), to_regclass('public.kidmais147_sinais_varredura'),
          to_regclass('public.kidmais147_sinais_anteriores'), to_regclass('public.kidmais147_contratos_fechamento_assinado'),
          to_regclass('public.kidmais147_versoes_assinadas'),
          to_regclass('public.kidmais147_configuracoes_varredura'))) = 6 AS indices_da_fila,
       -- Índices em tabelas de fora da 147: tabela, chaves e predicado canônico do PostgreSQL 18.
       (SELECT count(*) FROM (VALUES
          ('kidmais147_sinais_varredura', 'pre_reserva_recebimentos', '(empresa_id, confirmado_em, end_to_end_id)', $$(garantia_ate IS NOT NULL)$$),
          ('kidmais147_sinais_anteriores', 'pre_reserva_recebimentos', '(empresa_id, fechamento_id, confirmado_em, end_to_end_id)', $$(garantia_ate IS NOT NULL)$$),
          ('kidmais147_contratos_fechamento_assinado', 'contratos', '(fechamento_id, assinado_em, id)', $$((status)::text = 'ASSINADO'::text)$$),
          ('kidmais147_versoes_assinadas', 'contrato_versoes', '(contrato_id, numero_versao)', $$((status)::text = 'ASSINADA'::text)$$)) AS e(nome, tabela, chaves, predicado)
         JOIN pg_index i ON i.indexrelid = to_regclass('public.' || e.nome)
        WHERE i.indisvalid AND i.indrelid = to_regclass('public.' || e.tabela)
          AND position(' USING btree ' || e.chaves || ' WHERE ' IN pg_get_indexdef(i.indexrelid)) > 0
          AND pg_get_expr(i.indpred, i.indrelid) = e.predicado) = 4 AS indices_externos_conferidos,
       (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'kidmais147_fechamentos_empresa_id_uk'
          AND conrelid = to_regclass('public.fechamentos') AND contype = 'u') = 'UNIQUE (empresa_id, id)' AS chave_fechamentos;
