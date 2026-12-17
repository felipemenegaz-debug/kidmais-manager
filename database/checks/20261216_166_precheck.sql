-- Somente leitura. Pré-condições da 166 (baixa automática do Pix das parcelas pela conta do buffet): tabelas de pagamentos
-- (011), tratamento financeiro (015), contratos e empresas presentes; nenhum objeto kidmais166_* nem tabela nova já existente;
-- exatamente um CHECK de ator em pagamento_eventos no formato da 015.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regclass('public.empresas') IS NULL OR to_regclass('public.fechamentos') IS NULL OR to_regclass('public.contratos') IS NULL
     OR to_regclass('public.contrato_versoes') IS NULL OR to_regclass('public.pagamentos') IS NULL
     OR to_regclass('public.pagamento_planos') IS NULL OR to_regclass('public.pagamento_parcelas') IS NULL
     OR to_regclass('public.pagamento_recebimentos') IS NULL OR to_regclass('public.pagamento_recebimento_alocacoes') IS NULL
     OR to_regclass('public.pagamento_estornos') IS NULL OR to_regclass('public.pagamento_eventos') IS NULL
     OR to_regclass('public.pagamento_cronogramas') IS NULL OR to_regclass('public.pagamento_ajustes_contratuais') IS NULL
     OR to_regclass('public.pagamento_devolucoes') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL THEN
    RAISE EXCEPTION '166 precheck: tabelas de pagamentos, tratamento financeiro, contratos ou empresas ausentes';
  END IF;
  IF to_regclass('public.empresa_pix_provedor') IS NOT NULL OR to_regclass('public.pix_provedor_rotas') IS NOT NULL
     OR to_regclass('public.parcela_cobrancas_pix') IS NOT NULL OR to_regclass('public.pix_provedor_eventos') IS NOT NULL
     OR to_regclass('public.pix_a_conferir') IS NOT NULL OR to_regclass('public.pix_conciliacao_rodadas') IS NOT NULL THEN
    RAISE EXCEPTION '166 precheck: tabela do Pix por provedor já existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais166\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais166\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND starts_with(relname, 'kidmais166_')) THEN
    RAISE EXCEPTION '166 precheck: objeto kidmais166_* já existe';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.pagamento_eventos'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%PENDENCIA_SUPERADA%' AND pg_get_constraintdef(oid) LIKE '%SISTEMA%') <> 1 THEN
    RAISE EXCEPTION '166 precheck: CHECK de ator da 015 em pagamento_eventos ausente ou divergente';
  END IF;
  IF EXISTS (SELECT 1 FROM pagamento_eventos WHERE ator_tipo = 'SISTEMA' AND tipo <> 'PENDENCIA_SUPERADA') THEN
    RAISE EXCEPTION '166 precheck: evento SISTEMA fora do formato da 015';
  END IF;
END $$;
