-- Somente leitura. As três funções com o corpo de antes (sha256 do prosrc), exatamente duas configurações (search_path e
-- join_collapse_limit=1, pelo proconfig exato), a definição inteira da 165 (sha256 do pg_get_functiondef) e sem sobrecarga. Nos hashes,
-- CRLF vale LF e CR isolado conta. A própria migration confere o mesmo antes do COMMIT, além de dono e privilégios iguais.
DO $$
DECLARE item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  FOR item IN SELECT * FROM (VALUES
      ('kidmais019_formalizacao(uuid,uuid)', 'd4f40c449603ce1ba1139be9122095023c673b743daf58216f7d9a05d693a684', '6a6f9c4ae2be1563d3a097f1bdaf99332ea32cbbc417ea1145ff67d4447e8ceb'),
      ('kidmais061_conferencia_historica(uuid,uuid)', 'ab609b8fb0e3a21e60c98aff9363008aee1237750b3e322efc4286e400c66a77', 'c4c62403926d8d40a32b60af4b11003ed156bbc10523c2d0eb902f04e37a6d6e'),
      ('kidmais124_papel_cliente(uuid,uuid)', '33a0200c111b933e056dd38f01b142118dfb4ec99df9a48fac3ff3d399f12f29', 'e2f3d094746c027aab0831d4f5c128b03535e51615c53065e3f2fef8fcd81666')
    ) AS esperado(assinatura, definicao, corpo) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura) AND p.prokind = 'f'
                    AND encode(sha256(convert_to(replace(p.prosrc, chr(13) || chr(10), chr(10)), 'UTF8')), 'hex') = item.corpo) THEN
      RAISE EXCEPTION '165: corpo divergente ou função ausente: %', item.assinatura;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)
                    AND p.proconfig = ARRAY['search_path=public, pg_catalog', 'join_collapse_limit=1']) THEN
      RAISE EXCEPTION '165: configuração divergente da função % (esperados só o search_path e join_collapse_limit=1)', item.assinatura;
    END IF;
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13) || chr(10), chr(10)), 'UTF8')), 'hex')
          FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.definicao THEN
      RAISE EXCEPTION '165: definição divergente da função %', item.assinatura;
    END IF;
    IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = split_part(item.assinatura, '(', 1)) <> 1 THEN
      RAISE EXCEPTION '165: % com sobrecarga no schema public', split_part(item.assinatura, '(', 1);
    END IF;
  END LOOP;
END $$;
