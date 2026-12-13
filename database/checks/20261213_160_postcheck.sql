-- Somente leitura. Confere o que a 160 deixa: colunas, restrições, índices e gatilhos da tabela nova e das seis tabelas
-- dos gatilhos técnicos (cada conjunto pelo sha256 da lista ordenada das definições), o corpo de cada função kidmais160_* (sha256 de
-- pg_get_functiondef sem CR) e o CHECK de area_familia_eventos.tipo com os dois tipos do lembrete.
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.aniversario_lembrete_autorizacoes') IS NULL THEN
    RAISE EXCEPTION '160: tabela aniversario_lembrete_autorizacoes ausente';
  END IF;
  -- Tipo, NOT NULL e a expressão de cada DEFAULT (um id constante no lugar de gen_random_uuid() muda a assinatura).
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.aniversario_lembrete_autorizacoes'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'd32b4c556e04ad0cdce4feb6b436ae47f45d7012c380a279d78a266d6188ca7e' THEN
    RAISE EXCEPTION '160: colunas de aniversario_lembrete_autorizacoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.aniversario_lembrete_autorizacoes'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'f9ecde15d7749c0aea6c85525f65936c862374841f7691c01dd0278df4b263c5' THEN
    RAISE EXCEPTION '160: restrições de aniversario_lembrete_autorizacoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.aniversario_lembrete_autorizacoes'::regclass)
     IS DISTINCT FROM '3f202c987c9430931e59ee10575f3b91732731522c4cf9de89a077d11bf82583' THEN
    RAISE EXCEPTION '160: índices de aniversario_lembrete_autorizacoes divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_triggerdef(oid) || '|' || tgenabled::text, E'\n' ORDER BY tgname), 'UTF8')), 'hex')
        FROM pg_trigger WHERE tgname LIKE 'kidmais160\_%' AND NOT tgisinternal)
     IS DISTINCT FROM 'd2a62638ed509377c5401e1dc157bde5d8467dc268d7ed4799d2f5e05bea08b3' THEN
    RAISE EXCEPTION '160: gatilhos kidmais160_* ausentes, desligados ou divergentes';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('public.kidmais160_area_aberta(date,timestamp with time zone)', '8cd52ab957da194e5cb35bec43c12e5e54d2bf11295901c9b7f0691f418fc49b'),
      ('public.kidmais160_autorizacao_encerrar()', 'e654ead7a0da7c4b8ed7e75ba47e30a70da800c24d8fa49a2fbec471098459dc'),
      ('public.kidmais160_autorizacao_inserir()', 'd5e6de708efa1c0c4237c44a67a79b5145875685b32dec1be7658d230dd1b502'),
      ('public.kidmais160_crianca_exibida(uuid)', '8e1bc85c03a77691f3a667856d4e852b9d8f4cb4b105b03bf1cbf5f58f974ada'),
      ('public.kidmais160_encerramento_tecnico()', 'a3f1215c9a78b8c63da3908f591d4bd81d6b772d76883475792f9703eca590d2'),
      ('public.kidmais160_principal_final(uuid,uuid)', '6055fa8a8fb2e51aaf9869cdefd0d9bdbfdc68a320c324d339e9c7c0f6abfd88'),
      ('public.kidmais160_revalidar(uuid[])', 'af90a2b83749cfd50e2a431727b6cfa3ddc13a4a86b8232af76ed928c1dca867'),
      ('public.kidmais160_vinculo_falha(uuid,uuid,uuid,uuid,uuid,uuid)', '7178f0f29b2a4c5e2e7bb97cd61d2f0eb5982ad6348fde75e319b709be067889')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
          FROM pg_proc p WHERE p.oid = to_regprocedure(item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '160: definição divergente de %', item.assinatura;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'kidmais160\_%') <> 8 THEN
    RAISE EXCEPTION '160: funções kidmais160_* a mais ou a menos';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
       WHERE conrelid = 'public.area_familia_eventos'::regclass AND conname = 'area_familia_eventos_tipo_check' AND convalidated)
     IS DISTINCT FROM 'CHECK ((tipo = ANY (ARRAY[''LINK_GERADO''::text, ''LINK_REVOGADO''::text, ''ENTRADA''::text, ''SAIR''::text, ''SAIR_DE_TODOS''::text, ''BUFFET_DESCONECTOU''::text, ''PESSOA_CADASTRADA''::text, ''PESSOA_REMOVIDA''::text, ''CONTATO_ALTERADO''::text, ''SESSOES_DERRUBADAS''::text, ''AVISO_PAGAMENTO''::text, ''AVISO_PAGAMENTO_TRATADO''::text, ''PENDENCIA_FEITA''::text, ''PENDENCIA_DEVOLVIDA''::text, ''PENDENCIA_VISIBILIDADE''::text, ''AVISO_FIXO''::text, ''LEMBRETE_AUTORIZADO''::text, ''LEMBRETE_DESLIGADO''::text])))' THEN
    RAISE EXCEPTION '160: CHECK de area_familia_eventos.tipo fora do formato da 160';
  END IF;
END $$;
