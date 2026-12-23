-- Somente leitura. Confere o que a 175 deixa nas três tabelas da 168 que ela altera: colunas e índices de festa_vaga_ofertas,
-- restrições de festa_vaga_ofertas, festa_vaga_aceites e festa_equipe_convite_eventos (cada conjunto pelo sha256 da lista
-- ordenada das definições), os gatilhos de festa_vaga_aceites (o da 175 e os dois da 168; definição e estado) e a função
-- kidmais175_* (assinatura e md5 da definição) e a função de remarcação da 168 trocada pela 175 (md5 da definição).
-- Depois da 175, o postcheck da 168 acusa divergência nessas três tabelas: é esperado (como o da 167 depois da 168).
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.festa_vaga_ofertas') IS NULL OR to_regclass('public.festa_vaga_aceites') IS NULL
     OR to_regclass('public.festa_equipe_convite_eventos') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'festa_vaga_ofertas' AND column_name = 'chamada_id') THEN
    RAISE EXCEPTION '175: ausente';
  END IF;

  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.festa_vaga_ofertas'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'b0eb5b6fea102dd1cb492a7e3d5035cd348e69e008336870452ede4d0c9afc52' THEN
    RAISE EXCEPTION '175: colunas de festa_vaga_ofertas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_vaga_ofertas'::regclass AND contype <> 'n')
     IS DISTINCT FROM '8aa9154ffb12ab1ac5af6d762b2df52ac2c653f2f189bcd0181351ee89a685e3' THEN
    RAISE EXCEPTION '175: restrições de festa_vaga_ofertas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.festa_vaga_ofertas'::regclass)
     IS DISTINCT FROM 'a3847cd8630062200cf62fae7e06ddafa4a366665f32b032a57d3cdef98e193f' THEN
    RAISE EXCEPTION '175: índices de festa_vaga_ofertas divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_vaga_aceites'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'ce0a9b6b7799aa41250f11228f7942372a28e133e59ac3336c78a606f25cad10' THEN
    RAISE EXCEPTION '175: restrições de festa_vaga_aceites divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_equipe_convite_eventos'::regclass AND contype <> 'n')
     IS DISTINCT FROM '5d000204354bbc24d62de92c2ae71ae73bfeee08c84e1468283027b871ba35f6' THEN
    RAISE EXCEPTION '175: restrições de festa_equipe_convite_eventos divergentes';
  END IF;

  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_triggerdef(t.oid) || '|' || t.tgenabled::text, E'\n' ORDER BY t.tgname), 'UTF8')), 'hex')
        FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid = 'public.festa_vaga_aceites'::regclass)
     IS DISTINCT FROM 'b066c843bec89bf644a10b3edc9ba865720be20843c30242ff150c769306d358' THEN
    RAISE EXCEPTION '175: gatilhos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(p.oid::regprocedure::text || '|' || md5(pg_get_functiondef(p.oid)), E'\n' ORDER BY p.oid::regprocedure::text), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.proname LIKE 'kidmais175\_%')
     IS DISTINCT FROM '720762ee48347698b5762320cbda6269dd3a68fcb23b3db01ba3d8a2aaa579f9' THEN
    RAISE EXCEPTION '175: funções divergentes';
  END IF;
  IF (SELECT md5(pg_get_functiondef(to_regprocedure('public.kidmais168_remarcacao_encerra_ofertas()'))))
     IS DISTINCT FROM '13ae615a1e6b1176e5c32d0733e2b19c' THEN
    RAISE EXCEPTION '175: função de remarcação divergente';
  END IF;
  -- Os dois gatilhos da 168 que executam a remarcação: presentes, habilitados, apontando para a função e com a definição inteira
  -- (evento, colunas e condição) igual à da 168 (r3; r7, P2 do Astra: um WHEN (false) com o mesmo nome passava na contagem).
  IF (SELECT count(*) FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgenabled IN ('O', 'A')
        AND t.tgfoid = to_regprocedure('public.kidmais168_remarcacao_encerra_ofertas()')
        AND ((t.tgname = 'kidmais168_fluxos_remarcacao' AND t.tgrelid = 'public.contrato_fluxos'::regclass
            AND pg_get_triggerdef(t.oid) = 'CREATE TRIGGER kidmais168_fluxos_remarcacao AFTER UPDATE OF versao_vigente_id ON public.contrato_fluxos FOR EACH ROW WHEN ((old.versao_vigente_id IS DISTINCT FROM new.versao_vigente_id)) EXECUTE FUNCTION kidmais168_remarcacao_encerra_ofertas()')
          OR (t.tgname = 'kidmais168_fechamentos_remarcacao' AND t.tgrelid = 'public.fechamentos'::regclass
            AND pg_get_triggerdef(t.oid) = 'CREATE TRIGGER kidmais168_fechamentos_remarcacao AFTER UPDATE OF estabelecimento_id, salao_id ON public.fechamentos FOR EACH ROW WHEN (((old.estabelecimento_id IS DISTINCT FROM new.estabelecimento_id) OR (old.salao_id IS DISTINCT FROM new.salao_id))) EXECUTE FUNCTION kidmais168_remarcacao_encerra_ofertas()'))) <> 2 THEN
    RAISE EXCEPTION '175: gatilhos de remarcação ausentes, desabilitados ou divergentes';
  END IF;
END $$;
