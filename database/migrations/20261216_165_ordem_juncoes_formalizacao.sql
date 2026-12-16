-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 165: ordem fixa das junções nas três funções da formalização do contrato
-- Arquivo: 20261216_165_ordem_juncoes_formalizacao.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Diagnóstico: vault "Agenda publica lenta diagnostico 20261216". Depois da 163, boa parte do que sobra na primeira agenda de cada
-- conexão é o PLANEJAMENTO destas funções (5 a 8 tabelas cada), não a execução: o PostgreSQL procura a melhor ordem das junções, e em
-- cada conexão nova procura de novo. Todas partem de um contrato e de uma versão pelo id e seguem por chaves; com
-- join_collapse_limit = 1 DENTRO da função, o planejador usa a ordem escrita. O resultado é o mesmo; só muda o trabalho de planejar.
--
-- Só ALTER FUNCTION ... SET em kidmais019_formalizacao(uuid,uuid), kidmais061_conferencia_historica(uuid,uuid) e
-- kidmais124_papel_cliente(uuid,uuid). Nenhum corpo é recriado; OID, dono, privilégios e search_path ficam como estão. Nenhuma tabela,
-- linha ou gatilho. A configuração vale só durante a chamada: o valor da sessão volta ao sair da função.
--
-- Antecessora no registro: 163, por ordem de aplicação. Independente da 161, da 162 e da 164. As definições vigentes (da 124 e da 061)
-- são conferidas pelo hash (CRLF vale LF; CR isolado conta) e pelo proconfig exato, na entrada e de novo antes do COMMIT.
-- Rollback (só cluster descartável): database/rollback/20261216_165_ordem_juncoes_formalizacao_down.sql.
-- SEM PORTÃO DE DEPLOY: o módulo Festa confere o corpo (prosrc), que não muda; qualquer build aceita antes e depois.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;

DO $$
DECLARE item record; atual text; config text[]; fotografia jsonb;
BEGIN
  FOR item IN SELECT * FROM (VALUES
      ('kidmais019_formalizacao(uuid,uuid)', '3f1ba7f1c6351c3a752aab55e375bc5e816a5ffe0323b2fad01c8a77504f3ed0', 'd4f40c449603ce1ba1139be9122095023c673b743daf58216f7d9a05d693a684'),
      ('kidmais061_conferencia_historica(uuid,uuid)', '244fdd9df9d39edf6dc0b1eb1fd6b37576901fe393f5d3656f9f4ef481ef1b7b', 'ab609b8fb0e3a21e60c98aff9363008aee1237750b3e322efc4286e400c66a77'),
      ('kidmais124_papel_cliente(uuid,uuid)', '9e53cb1e82ac01a646a5b54ae35ffcbebab76555ba557b605ebcd74d0aeec0b3', '33a0200c111b933e056dd38f01b142118dfb4ec99df9a48fac3ff3d399f12f29')
    ) AS esperado(assinatura, antes, depois) LOOP
    atual := NULL; config := NULL;
    SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13) || chr(10), chr(10)), 'UTF8')), 'hex'), p.proconfig INTO atual, config
      FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura) AND p.prokind = 'f';
    IF atual IS NOT DISTINCT FROM item.depois AND config IS NOT DISTINCT FROM ARRAY['search_path=public, pg_catalog', 'join_collapse_limit=1'] THEN
      RAISE EXCEPTION '165: já aplicada (a função % já tem a ordem fixa das junções)', item.assinatura;
    END IF;
    IF atual IS DISTINCT FROM item.antes THEN
      RAISE EXCEPTION '165: definição divergente ou ausente da função %', item.assinatura;
    END IF;
    IF config IS DISTINCT FROM ARRAY['search_path=public, pg_catalog'] THEN
      RAISE EXCEPTION '165: configuração divergente da função % (esperado só o search_path, com a grafia exata)', item.assinatura;
    END IF;
    IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = split_part(item.assinatura, '(', 1)) <> 1 THEN
      RAISE EXCEPTION '165: % com sobrecarga no schema public', split_part(item.assinatura, '(', 1);
    END IF;
  END LOOP;
  -- Tudo o que o catálogo guarda das três, menos a configuração (corpo, dono e privilégios inclusive), para comparar depois.
  fotografia := (SELECT jsonb_agg(to_jsonb(p) - 'proconfig' ORDER BY p.oid) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('kidmais019_formalizacao', 'kidmais061_conferencia_historica', 'kidmais124_papel_cliente'));

  ALTER FUNCTION public.kidmais019_formalizacao(uuid, uuid) SET join_collapse_limit = 1;
  ALTER FUNCTION public.kidmais061_conferencia_historica(uuid, uuid) SET join_collapse_limit = 1;
  ALTER FUNCTION public.kidmais124_papel_cliente(uuid, uuid) SET join_collapse_limit = 1;

  IF fotografia IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(p) - 'proconfig' ORDER BY p.oid) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('kidmais019_formalizacao', 'kidmais061_conferencia_historica', 'kidmais124_papel_cliente')) THEN
    RAISE EXCEPTION '165: algo além da configuração mudou nas três funções; nada foi aplicado';
  END IF;
  -- Ainda antes do COMMIT, tudo o que o postcheck exige: ele nunca recusa algo já efetivado.
  FOR item IN SELECT * FROM (VALUES
      ('kidmais019_formalizacao(uuid,uuid)', '3f1ba7f1c6351c3a752aab55e375bc5e816a5ffe0323b2fad01c8a77504f3ed0', 'd4f40c449603ce1ba1139be9122095023c673b743daf58216f7d9a05d693a684'),
      ('kidmais061_conferencia_historica(uuid,uuid)', '244fdd9df9d39edf6dc0b1eb1fd6b37576901fe393f5d3656f9f4ef481ef1b7b', 'ab609b8fb0e3a21e60c98aff9363008aee1237750b3e322efc4286e400c66a77'),
      ('kidmais124_papel_cliente(uuid,uuid)', '9e53cb1e82ac01a646a5b54ae35ffcbebab76555ba557b605ebcd74d0aeec0b3', '33a0200c111b933e056dd38f01b142118dfb4ec99df9a48fac3ff3d399f12f29')
    ) AS esperado(assinatura, antes, depois) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura) AND p.prokind = 'f'
                    AND p.proconfig = ARRAY['search_path=public, pg_catalog', 'join_collapse_limit=1']
                    AND encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13) || chr(10), chr(10)), 'UTF8')), 'hex') = item.depois)
       OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = split_part(item.assinatura, '(', 1)) <> 1 THEN
      RAISE EXCEPTION '165: a definição final da função % não é a esperada; nada foi aplicado', item.assinatura;
    END IF;
  END LOOP;
END $$;

COMMIT;
