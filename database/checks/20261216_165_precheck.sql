-- Somente leitura. A 165 só acrescenta SET join_collapse_limit = 1 a três funções. Exige cada uma, pela assinatura exata, com a
-- definição vigente por inteiro (sha256 do pg_get_functiondef: corpo, linguagem, volatilidade e configuração) e com o proconfig exato,
-- que hoje é só o search_path: kidmais019_formalizacao e kidmais124_papel_cliente da 124, kidmais061_conferencia_historica da 061. No
-- hash, CRLF vale LF; CR isolado conta, porque dentro de um literal muda a resposta. O proconfig é comparado à parte porque o
-- pg_get_functiondef reformata o search_path. Ausente, derivada, já trocada (mesmo que só uma) ou com sobrecarga recusa aqui.
DO $$
DECLARE item record; atual text; config text[];
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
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
END $$;
