-- Antes da 147: tabelas e funções não podem existir; empresas, fechamentos, contratos e a 145 precisam existir.
SELECT to_regclass('public.meta_capi_configuracoes') IS NULL AS sem_configuracoes,
       to_regclass('public.meta_capi_eventos') IS NULL AS sem_eventos,
       to_regclass('public.meta_capi_cursores') IS NULL AS sem_cursores,
       to_regprocedure('public.kidmais147_alcance(uuid)') IS NULL AS sem_funcoes,
       to_regclass('public.kidmais147_fechamentos_empresa_id_uk') IS NULL AS sem_chave_147,
       NOT EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND starts_with(relname, 'kidmais147_')) AS sem_relacoes_147,
       to_regclass('public.empresas') IS NOT NULL AS com_empresas,
       to_regclass('public.fechamentos') IS NOT NULL AND to_regclass('public.contratos') IS NOT NULL AS com_fechamentos_contratos,
       to_regclass('public.pre_reserva_comprovantes') IS NOT NULL AS com_145,
       to_regclass('public.pre_reserva_recebimentos') IS NOT NULL AS com_pre_reserva_recebimentos,
       to_regclass('public.contrato_versoes') IS NOT NULL AS com_contrato_versoes,
       to_regclass('public.contrato_importacoes') IS NOT NULL AS com_contrato_importacoes,
       to_regclass('public.clientes') IS NOT NULL AS com_clientes,
       -- Registro (129): a 145 concluída e não arquivada. NULL quando o registro não existe; precisa ser true em staging e production.
       CASE WHEN to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
         (xpath('/row/concluida/text()', query_to_xml(
           $$SELECT EXISTS (SELECT 1 FROM public.operacao_migration_tentativas
                             WHERE migration = '145' AND situacao = 'CONCLUIDA' AND arquivada_em IS NULL) AS concluida$$,
           false, true, '')))[1]::text::boolean
       END AS registro_145;
