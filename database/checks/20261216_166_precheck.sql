-- Somente leitura. Pré-condições da 166 (baixa automática do Pix das parcelas pela conta do buffet): tabelas de pagamentos
-- (011), tratamento financeiro (015), contratos e empresas presentes; nenhum objeto kidmais166_* nem tabela nova já existente.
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
  -- G2: um recebimento por (provedor, referência externa) no histórico inteiro, pelo índice único da 011 (a referência do
  -- clique é qualificada pela empresa, ambiente e conta).
  IF (SELECT pg_get_indexdef(indexrelid) FROM pg_index
       WHERE indexrelid = to_regclass('public.pagamento_recebimentos_referencia_provedor_uk') AND indisvalid AND indisunique AND indimmediate)
     IS DISTINCT FROM 'CREATE UNIQUE INDEX pagamento_recebimentos_referencia_provedor_uk ON public.pagamento_recebimentos USING btree (provedor_codigo, referencia_externa) WHERE ((provedor_codigo IS NOT NULL) AND (referencia_externa IS NOT NULL))' THEN
    RAISE EXCEPTION '166 precheck: índice único pagamento_recebimentos_referencia_provedor_uk ausente ou divergente';
  END IF;
  IF to_regclass('public.empresa_pix_provedor') IS NOT NULL OR to_regclass('public.pix_provedor_rotas') IS NOT NULL
     OR to_regclass('public.parcela_cobrancas_pix') IS NOT NULL OR to_regclass('public.pix_provedor_eventos') IS NOT NULL
     OR to_regclass('public.pix_a_conferir') IS NOT NULL OR to_regclass('public.pix_conciliacao_rodadas') IS NOT NULL
     OR to_regclass('public.pix_cobranca_vistos') IS NOT NULL THEN
    RAISE EXCEPTION '166 precheck: tabela do Pix por provedor já existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais166\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais166\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND starts_with(relname, 'kidmais166_')) THEN
    RAISE EXCEPTION '166 precheck: objeto kidmais166_* já existe';
  END IF;
END $$;
