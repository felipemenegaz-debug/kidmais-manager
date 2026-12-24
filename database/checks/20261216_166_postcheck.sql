-- Somente leitura. Confere o que a 166 deixa: sete tabelas, RLS habilitada e forçada nas cinco com dado da empresa, políticas,
-- índice de uma cobrança aberta por parcela (sem CANCELANDO), lista PRONTO/CONFERIR com revisão e resolução (uma aberta por cobrança),
-- vistos imutáveis, fila pela última consulta e das acordadas, fila do ciclo (índice e linha criada com a conexão), drenagem (só cobranças em leitura e avisos pendentes, rota
-- preservada), pagamento_eventos sem mudança (nenhum ator SISTEMA novo), gatilhos habilitados e funções presentes.
-- Desenho reduzido: resoluções só CONFIRMADO e VISTO; contador de avisos na sugestão; sem leitura de aposentadas e pagas.
DO $$
DECLARE
  t text;
  g text;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  FOREACH t IN ARRAY ARRAY['empresa_pix_provedor', 'parcela_cobrancas_pix', 'pix_provedor_eventos', 'pix_a_conferir', 'pix_cobranca_vistos'] LOOP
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
     IS DISTINCT FROM 'CREATE UNIQUE INDEX kidmais166_cobranca_uma_aberta ON public.parcela_cobrancas_pix USING btree (parcela_id) WHERE ((estado)::text = ANY ((ARRAY[''CRIANDO''::character varying, ''INCERTA''::character varying, ''ATIVA''::character varying])::text[]))' THEN
    RAISE EXCEPTION '166 postcheck: índice de uma cobrança aberta por parcela divergente';
  END IF;
  IF to_regclass('public.kidmais166_cobranca_aposentadas') IS NOT NULL OR to_regclass('public.kidmais166_cobranca_pagas') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.parcela_cobrancas_pix'::regclass AND attname = 'cancelar' AND NOT attisdropped)
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.parcela_cobrancas_pix'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%CANCELANDO%')
     OR (SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.pix_a_conferir'::regclass AND NOT attisdropped AND attnotnull
          AND attname IN ('tipo', 'evidencias_total', 'revisao')) <> 3
     OR (SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.pix_a_conferir'::regclass AND NOT attisdropped
          AND attname IN ('resolucao', 'recebimento_id', 'sugestao_pagamento_id', 'sugestao_valor_centavos', 'sugestao_taxa_centavos', 'sugestao_pago_em',
            'sugestao_avisos')) <> 7
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais166_conferir_pronto' AND conrelid = 'public.pix_a_conferir'::regclass)
     OR to_regclass('public.pix_cobranca_vistos') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pix_cobranca_vistos'::regclass AND contype = 'p'
          AND pg_get_constraintdef(oid) = 'PRIMARY KEY (cobranca_id, tipo, valor)')
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.parcela_cobrancas_pix'::regclass AND attname = 'encerrada_no_provedor_em' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.pix_a_conferir'::regclass AND attname = 'evidencias' AND attnotnull AND NOT attisdropped)
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.pix_a_conferir'::regclass
          AND attname IN ('motivo', 'operacao', 'valor_centavos', 'conferido_no_provedor', 'credito_registrado') AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais166_conferir_resolucao' AND conrelid = 'public.pix_a_conferir'::regclass
          AND pg_get_constraintdef(oid) LIKE '%''ABERTO''%' AND pg_get_constraintdef(oid) LIKE '%resolvido_por IS NULL%'
          AND pg_get_constraintdef(oid) LIKE '%''CONFIRMADO''%recebimento_id IS NOT NULL%')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pix_a_conferir'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%resolucao%''CONFIRMADO''%''VISTO''%' AND pg_get_constraintdef(oid) NOT LIKE '%REGISTRADO_MANUAL%'
          AND pg_get_constraintdef(oid) NOT LIKE '%NAO_ERA_PAGAMENTO%')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais166_conferir_pronto' AND conrelid = 'public.pix_a_conferir'::regclass
          AND pg_get_constraintdef(oid) LIKE '%sugestao_avisos IS NOT NULL%')
     OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.kidmais166_conferir_integro()')
          AND prosrc LIKE '%NEW.resolucao = ''VISTO'' AND OLD.tipo <> ''CONFERIR''%' AND prosrc LIKE '%NEW.resolucao = ''CONFIRMADO'' AND OLD.tipo <> ''PRONTO''%')
     OR (SELECT count(*) FROM pg_constraint WHERE contype = 'c' AND conname IN ('kidmais166_conferir_sugestao', 'kidmais166_cobranca_paga_dados',
          'kidmais166_cobranca_motivo', 'kidmais166_cobranca_qr', 'kidmais166_eventos_processado')) <> 5
     OR (SELECT pg_get_indexdef(indexrelid) FROM pg_index WHERE indexrelid = to_regclass('public.kidmais166_conferir_uma_aberta') AND indisvalid AND indisunique)
          IS DISTINCT FROM 'CREATE UNIQUE INDEX kidmais166_conferir_uma_aberta ON public.pix_a_conferir USING btree (cobranca_id) WHERE ((estado)::text = ''ABERTO''::text)'
     OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.kidmais166_conferir_integro()') AND prosrc LIKE '%OLD.revisao + 1%' AND prosrc LIKE '%OLD.tipo = ''CONFERIR'' AND NEW.tipo = ''PRONTO''%')
     OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.kidmais166_cobranca_integra()') AND prosrc LIKE '%WHEN ''ATIVA'' THEN ARRAY[''CANCELADA'', ''EXPIRADA'', ''PAGA'']%' AND prosrc NOT LIKE '%CONFERIR%') THEN
    RAISE EXCEPTION '166 postcheck: lista PRONTO/CONFERIR (colunas, uma aberta por cobrança, gatilho), vistos ou estados da cobrança divergentes';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.parcela_cobrancas_pix'::regclass AND attname = 'consultado_em' AND attnotnull AND NOT attisdropped)
     OR (SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.parcela_cobrancas_pix'::regclass AND attname IN ('acordada_em', 'sem_conclusao_desde', 'avisos_ligados') AND NOT attisdropped) <> 3
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.parcela_cobrancas_pix'::regclass AND attname IN ('tentativas', 'inconclusivas') AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.pix_provedor_eventos'::regclass AND attname = 'tentado_em' AND attnotnull AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.pix_provedor_eventos'::regclass AND attname = 'referencia' AND atttypid = 'uuid'::regtype AND NOT attisdropped)
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.pix_provedor_eventos'::regclass AND attname = 'tentativas' AND NOT attisdropped)
     OR to_regclass('public.kidmais166_eventos_conexao_pendentes') IS NULL
     OR to_regclass('public.kidmais166_cobranca_acordadas') IS NULL OR to_regclass('public.kidmais166_eventos_referencia') IS NULL
     OR (SELECT pg_get_indexdef(indexrelid) FROM pg_index WHERE indexrelid = to_regclass('public.kidmais166_rodadas_fila') AND indisvalid)
          IS DISTINCT FROM 'CREATE INDEX kidmais166_rodadas_fila ON public.pix_conciliacao_rodadas USING btree (concluida_em NULLS FIRST, empresa_id) WHERE (dono IS NULL)'
     OR (SELECT pg_get_indexdef(indexrelid) FROM pg_index WHERE indexrelid = to_regclass('public.kidmais166_rodadas_reservadas') AND indisvalid)
          IS DISTINCT FROM 'CREATE INDEX kidmais166_rodadas_reservadas ON public.pix_conciliacao_rodadas USING btree (reservada_ate) WHERE (dono IS NOT NULL)'
     OR (SELECT pg_get_indexdef(indexrelid) FROM pg_index WHERE indexrelid = to_regclass('public.kidmais166_provedor_drenando') AND indisvalid)
          IS DISTINCT FROM 'CREATE INDEX kidmais166_provedor_drenando ON public.empresa_pix_provedor USING btree (empresa_id) WHERE (((estado)::text = ''DESCONECTADA''::text) AND (credencial_cifrada IS NOT NULL))'
     OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.kidmais166_conexao_rota()')
          AND prosrc LIKE '%INSERT INTO pix_conciliacao_rodadas (empresa_id) VALUES (NEW.empresa_id) ON CONFLICT (empresa_id) DO NOTHING%')
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pix_provedor_eventos'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%ESGOTADO%')
     OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.kidmais166_conexao_imutavel()')
          AND prosrc LIKE '%pix_provedor_eventos%PENDENTE%' AND prosrc LIKE '%c.estado IN (''CRIANDO'', ''INCERTA'', ''ATIVA'')%'
          AND prosrc NOT LIKE '%acordada_em%' AND prosrc NOT LIKE '%pix_a_conferir%' AND prosrc NOT LIKE '%encerrada%'
          AND prosrc NOT LIKE '%DELETE FROM pix_provedor_rotas%') THEN
    RAISE EXCEPTION '166 postcheck: fila da conciliação (última consulta, acordadas, referência do aviso, fila do ciclo ou drenagem com a rota preservada) ausente';
  END IF;
  -- O ator do recebimento é sempre a pessoa do clique: pagamento_eventos fica como a 015 deixou.
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pagamento_eventos'::regclass AND pg_get_constraintdef(oid) LIKE '%cobrancaPixId%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.pagamento_eventos'::regclass AND tgname LIKE 'kidmais166\_%') THEN
    RAISE EXCEPTION '166 postcheck: pagamento_eventos alterado (ator SISTEMA do Pix não existe mais)';
  END IF;
  FOREACH g IN ARRAY ARRAY['kidmais166_conexao_imutavel', 'kidmais166_conexao_rota', 'kidmais166_cobranca_integra', 'kidmais166_conferir_integro',
      'kidmais166_invalidar_alocacao', 'kidmais166_invalidar_recebimento', 'kidmais166_invalidar_estorno', 'kidmais166_invalidar_parcela',
      'kidmais166_invalidar_plano', 'kidmais166_invalidar_cronograma', 'kidmais166_invalidar_ajuste', 'kidmais166_invalidar_devolucao',
      'kidmais166_invalidar_pagamento', 'kidmais166_invalidar_contrato', 'kidmais166_vistos_imutaveis'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = g AND tgenabled = 'O' AND NOT tgisinternal) THEN
      RAISE EXCEPTION '166 postcheck: gatilho % ausente ou desabilitado', g;
    END IF;
  END LOOP;
  IF to_regprocedure('public.kidmais166_rota_webhook(text)') IS NULL OR to_regprocedure('public.kidmais166_invalidar(uuid,uuid,text,text)') IS NULL
     OR to_regprocedure('public.kidmais166_alcance(uuid)') IS NULL THEN
    RAISE EXCEPTION '166 postcheck: função ausente';
  END IF;
END $$;
