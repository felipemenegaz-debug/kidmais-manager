-- Depois da 147: três tabelas com RLS forçada e política, FKs compostas, restrições da credencial e da posse.
SELECT to_regclass('public.meta_capi_configuracoes') IS NOT NULL AS configuracoes,
       to_regclass('public.meta_capi_sinais') IS NOT NULL AS sinais,
       to_regclass('public.meta_capi_eventos') IS NOT NULL AS eventos,
       (SELECT count(*) FROM pg_class WHERE relname IN ('meta_capi_configuracoes','meta_capi_sinais','meta_capi_eventos')
          AND relnamespace = 'public'::regnamespace AND relrowsecurity AND relforcerowsecurity) = 3 AS rls_forcada,
       (SELECT count(*) FROM pg_policy WHERE polname IN ('kidmais147_configuracoes_empresa','kidmais147_sinais_empresa','kidmais147_eventos_empresa')) = 3 AS politicas,
       (SELECT count(*) FROM pg_constraint
         WHERE connamespace = 'public'::regnamespace AND contype = 'f' AND convalidated AND confupdtype = 'r'
           AND conname IN ('kidmais147_sinais_fechamento_fk','kidmais147_eventos_fechamento_fk','kidmais147_eventos_contrato_fk')) = 3 AS fks_compostas,
       (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'kidmais147_token_completo')
         LIKE '%token_iv IS NOT NULL%token_tag IS NOT NULL%token_chave_versao IS NOT NULL%' AS credencial_sem_nulos,
       (SELECT count(*) FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND convalidated
          AND conname IN ('kidmais147_ligado_exige','kidmais147_posse_par','kidmais147_dedup','kidmais147_url',
                          'kidmais147_fbc','kidmais147_eventos_pixel','kidmais147_sinais_pixel')) = 7 AS restricoes,
       (SELECT count(*) FROM pg_attribute WHERE attrelid IN (to_regclass('public.meta_capi_eventos'), to_regclass('public.meta_capi_sinais'))
          AND attname = 'pixel_id' AND atttypid = 'text'::regtype AND attnotnull AND NOT attisdropped) = 2 AS pixels_obrigatorios;
