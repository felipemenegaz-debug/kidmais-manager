-- Somente leitura. Confere o que a 166 deixa: seis tabelas, RLS habilitada e forçada nas quatro com dado da empresa, políticas,
-- índice de uma cobrança aberta por parcela, pendência com evidências (uma aberta por cobrança, com reabertura da cobrança), fila pela
-- última consulta e pelas acordadas, drenagem (avisos e acordadas, rota preservada), CHECK de ator ampliado, gatilhos habilitados e funções presentes.
DO $$
DECLARE
  t text;
  g text;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  FOREACH t IN ARRAY ARRAY['empresa_pix_provedor', 'parcela_cobrancas_pix', 'pix_provedor_eventos', 'pix_a_conferir'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.' || t) AND relrowsecurity AND relforcerowsecurity) THEN
      RAISE EXCEPTION '166 postcheck: % sem RLS forçada', t;
    END IF;
    IF (SELECT count(*) FROM pg_policy WHERE polrelid = to_regclass('public.' || t)) <> 1 THEN
      RAISE EXCEPTION '166 postcheck: % sem a política única da empresa', t;
    END IF;
  END LOOP;
  IF to_regclass('public.pix_provedor_rotas') IS NULL THEN
    RAISE EXCEPTION '166 postcheck: pix_provedor_rotas ausente';
  END IF;
  -- Reserva da rodada por empresa e aviso guardado por versão da conexão (id do evento opaco).
  IF to_regclass('public.pix_conciliacao_rodadas') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais166_eventos_uk' AND conrelid = 'public.pix_provedor_eventos'::regclass
          AND pg_get_constraintdef(oid) = 'UNIQUE (empresa_id, conexao_id, provedor, evento_id)')
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pix_provedor_eventos'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%evento_id%A-Za-z0-9%') THEN
    RAISE EXCEPTION '166 postcheck: reserva da rodada ou unicidade do aviso por conexão ausente';
  END IF;
  IF (SELECT pg_get_indexdef(indexrelid) FROM pg_index WHERE indexrelid = to_regclass('public.kidmais166_cobranca_uma_aberta') AND indisvalid AND indisunique)
     IS DISTINCT FROM 'CREATE UNIQUE INDEX kidmais166_cobranca_uma_aberta ON public.parcela_cobrancas_pix USING btree (parcela_id) WHERE ((estado)::text = ANY ((ARRAY[''CRIANDO''::character varying, ''INCERTA''::character varying, ''ATIVA''::character varying, ''CANCELANDO''::character varying])::text[]))' THEN
    RAISE EXCEPTION '166 postcheck: índice de uma cobrança aberta por parcela divergente';
  END IF;
  IF to_regclass('public.kidmais166_cobranca_conferir_pagavel') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.parcela_cobrancas_pix'::regclass AND attname = 'encerrada_no_provedor_em' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.pix_a_conferir'::regclass AND attname = 'evidencias' AND attnotnull AND NOT attisdropped)
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.pix_a_conferir'::regclass AND attname IN ('motivo', 'operacao', 'valor_centavos') AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.pix_a_conferir'::regclass AND attname = 'conferido_no_provedor' AND attnotnull AND atttypid = 'boolean'::regtype AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais166_conferir_resolucao' AND conrelid = 'public.pix_a_conferir'::regclass AND pg_get_constraintdef(oid) LIKE '%conferido_no_provedor%')
     OR (SELECT pg_get_indexdef(indexrelid) FROM pg_index WHERE indexrelid = to_regclass('public.kidmais166_conferir_uma_aberta') AND indisvalid AND indisunique)
          IS DISTINCT FROM 'CREATE UNIQUE INDEX kidmais166_conferir_uma_aberta ON public.pix_a_conferir USING btree (cobranca_id) WHERE ((estado)::text = ''ABERTO''::text)'
     OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.kidmais166_conferir_integro()') AND prosrc LIKE '%evidencias[1:cardinality(OLD.evidencias)]%')
     OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.kidmais166_cobranca_integra()') AND prosrc LIKE '%WHEN ''CANCELADA'' THEN ARRAY[''CONFERIR'']%') THEN
    RAISE EXCEPTION '166 postcheck: pendência com evidências (coluna, uma aberta por cobrança, gatilho ou reabertura) ausente';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.parcela_cobrancas_pix'::regclass AND attname = 'consultado_em' AND attnotnull AND NOT attisdropped)
     OR (SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.parcela_cobrancas_pix'::regclass AND attname IN ('acordada_em', 'sem_conclusao_desde') AND NOT attisdropped) <> 2
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.parcela_cobrancas_pix'::regclass AND attname IN ('tentativas', 'inconclusivas') AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.pix_provedor_eventos'::regclass AND attname = 'tentado_em' AND attnotnull AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.pix_provedor_eventos'::regclass AND attname = 'referencia' AND atttypid = 'uuid'::regtype AND NOT attisdropped)
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.pix_provedor_eventos'::regclass AND attname = 'tentativas' AND NOT attisdropped)
     OR to_regclass('public.kidmais166_cobranca_pagas') IS NULL OR to_regclass('public.kidmais166_eventos_conexao_pendentes') IS NULL
     OR to_regclass('public.kidmais166_cobranca_acordadas') IS NULL OR to_regclass('public.kidmais166_eventos_referencia') IS NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pix_provedor_eventos'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%ESGOTADO%')
     OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.kidmais166_conexao_imutavel()')
          AND prosrc LIKE '%pix_provedor_eventos%PENDENTE%' AND prosrc LIKE '%acordada_em IS NOT NULL%' AND prosrc NOT LIKE '%DELETE FROM pix_provedor_rotas%') THEN
    RAISE EXCEPTION '166 postcheck: fila da conciliação (última consulta, acordadas, referência do aviso ou drenagem com a rota preservada) ausente';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.pagamento_eventos'::regclass AND contype = 'c' AND convalidated
       AND pg_get_constraintdef(oid) LIKE '%PENDENCIA_SUPERADA%' AND pg_get_constraintdef(oid) LIKE '%cobrancaPixId%') <> 1 THEN
    RAISE EXCEPTION '166 postcheck: CHECK de ator ampliado ausente';
  END IF;
  FOREACH g IN ARRAY ARRAY['kidmais166_conexao_imutavel', 'kidmais166_conexao_rota', 'kidmais166_cobranca_integra', 'kidmais166_conferir_integro',
      'kidmais166_invalidar_alocacao', 'kidmais166_invalidar_recebimento', 'kidmais166_invalidar_estorno', 'kidmais166_invalidar_parcela',
      'kidmais166_invalidar_plano', 'kidmais166_invalidar_cronograma', 'kidmais166_invalidar_ajuste', 'kidmais166_invalidar_devolucao',
      'kidmais166_invalidar_pagamento', 'kidmais166_invalidar_contrato', 'kidmais166_evento_sistema_pix'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = g AND tgenabled = 'O' AND NOT tgisinternal) THEN
      RAISE EXCEPTION '166 postcheck: gatilho % ausente ou desabilitado', g;
    END IF;
  END LOOP;
  IF to_regprocedure('public.kidmais166_rota_webhook(text)') IS NULL OR to_regprocedure('public.kidmais166_invalidar(uuid,uuid,text)') IS NULL
     OR to_regprocedure('public.kidmais166_alcance(uuid)') IS NULL THEN
    RAISE EXCEPTION '166 postcheck: função ausente';
  END IF;
END $$;
