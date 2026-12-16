-- Somente leitura. Confere o que a 162 deixa: colunas, restrições e índices das duas tabelas novas (cada conjunto pelo sha256
-- da lista ordenada das definições), ausência de gatilhos nelas e o CHECK de CAPTURADO com a exceção do WhatsApp.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.marketing_whatsapp_protocolos') IS NULL OR to_regclass('public.whatsapp_atendimento_origens') IS NULL THEN
    RAISE EXCEPTION '162: tabela ausente';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.marketing_whatsapp_protocolos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '5a7c395fda602914c526b54d4a280c03e4eceee19771f3a5005c66d6ce4afe1e' THEN
    RAISE EXCEPTION '162: colunas de marketing_whatsapp_protocolos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.marketing_whatsapp_protocolos'::regclass AND contype <> 'n')
     IS DISTINCT FROM '3edd733c90a96da05f776f1280b2080f5e5f3430f9661902d3030d2797015a93' THEN
    RAISE EXCEPTION '162: restrições de marketing_whatsapp_protocolos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.marketing_whatsapp_protocolos'::regclass)
     IS DISTINCT FROM '7ac0aac6b4dd590ef11b6c050d75aa8492e1aeea97920256dfd67326f54bcef6' THEN
    RAISE EXCEPTION '162: índices de marketing_whatsapp_protocolos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.whatsapp_atendimento_origens'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '214be5f5220b73490473c5571b623497fd8a98236218bbc68381cb7689eed11b' THEN
    RAISE EXCEPTION '162: colunas de whatsapp_atendimento_origens divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.whatsapp_atendimento_origens'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'cd4ac51b3b2c52d684e546b05656b025109b170727c4f8c965adc01616e10feb' THEN
    RAISE EXCEPTION '162: restrições de whatsapp_atendimento_origens divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.whatsapp_atendimento_origens'::regclass)
     IS DISTINCT FROM '8a990214d20e751ceb9c9701fd1f989878b3c7284534b40133905769bfadab3e' THEN
    RAISE EXCEPTION '162: índices de whatsapp_atendimento_origens divergentes';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal
              AND tgrelid IN ('public.marketing_whatsapp_protocolos'::regclass, 'public.whatsapp_atendimento_origens'::regclass)) THEN
    RAISE EXCEPTION '162: gatilho inesperado';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
       WHERE conrelid = 'public.marketing_atribuicoes'::regclass AND conname = 'marketing_atrib_capturada_tem_campanha' AND convalidated)
     IS DISTINCT FROM 'CHECK (((metodo <> ''CAPTURADO''::text) OR (campanha_id IS NOT NULL) OR ((origem_codigo = ANY (ARRAY[''META_ANUNCIO''::text, ''GOOGLE''::text])) AND (NOT (canal_atendimento IS DISTINCT FROM ''WHATSAPP''::text)))))' THEN
    RAISE EXCEPTION '162: CHECK marketing_atrib_capturada_tem_campanha fora do formato da 162';
  END IF;
END $$;
