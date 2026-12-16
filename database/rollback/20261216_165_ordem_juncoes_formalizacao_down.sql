-- Desfaz a 165: RESET join_collapse_limit nas três funções, que voltam, byte a byte, à definição anterior (da 124 e da 061).
-- Recusa sem a confirmação explícita: rodar com  SET kidmais.rollback_165 = 'retirar-ordem-juncoes';  na mesma sessão.
-- Tudo ou nada: as três com a definição da 165 (desfaz) ou as três com a anterior (nada a fazer); mistura, deriva (corpo ou grafia da configuração)
-- ou sobrecarga recusa.
--
-- SÓ PARA CLUSTER DESCARTÁVEL. Em staging e production não existe rota de desfazer pelo registro: num ambiente registrado, desfazer
-- é correção para a frente ou restauração (PITR); por isso este arquivo recusa enquanto a 165 tem tentativa ativa no registro.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;
DO $down$
DECLARE
  assinaturas constant text[] := ARRAY['kidmais019_formalizacao(uuid,uuid)', 'kidmais061_conferencia_historica(uuid,uuid)', 'kidmais124_papel_cliente(uuid,uuid)'];
  -- sha256 do pg_get_functiondef (CRLF vale LF; CR isolado conta) e o proconfig exato.
  anteriores constant text[] := ARRAY['3f1ba7f1c6351c3a752aab55e375bc5e816a5ffe0323b2fad01c8a77504f3ed0 search_path=public, pg_catalog', '244fdd9df9d39edf6dc0b1eb1fd6b37576901fe393f5d3656f9f4ef481ef1b7b search_path=public, pg_catalog', '9e53cb1e82ac01a646a5b54ae35ffcbebab76555ba557b605ebcd74d0aeec0b3 search_path=public, pg_catalog'];
  da_165 constant text[] := ARRAY['d4f40c449603ce1ba1139be9122095023c673b743daf58216f7d9a05d693a684 search_path=public, pg_catalog | join_collapse_limit=1', 'ab609b8fb0e3a21e60c98aff9363008aee1237750b3e322efc4286e400c66a77 search_path=public, pg_catalog | join_collapse_limit=1', '33a0200c111b933e056dd38f01b142118dfb4ec99df9a48fac3ff3d399f12f29 search_path=public, pg_catalog | join_collapse_limit=1'];
  atuais text[]; fotografia jsonb;
BEGIN
  IF current_setting('kidmais.rollback_165', true) IS DISTINCT FROM 'retirar-ordem-juncoes' THEN
    RAISE EXCEPTION '165 rollback: confirme com SET kidmais.rollback_165 = ''retirar-ordem-juncoes''';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:165'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:165')) THEN
    RAISE EXCEPTION '165 rollback: a trava do registro da 165 está ocupada (aplicação em andamento); tente depois';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '165' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '165 rollback: a 165 tem tentativa ativa no registro; num ambiente registrado use correção para a frente ou restauração (PITR), não este arquivo';
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM unnest(assinaturas) AS a(f)
              WHERE (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = split_part(a.f, '(', 1)) > 1) THEN
    RAISE EXCEPTION '165 rollback: REVISAR — há sobrecarga de uma das três funções no schema public; nada foi desfeito';
  END IF;
  atuais := ARRAY(SELECT (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13) || chr(10), chr(10)), 'UTF8')), 'hex') || ' ' || array_to_string(p.proconfig, ' | ', 'nulo')
                            FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || a.f) AND p.prokind = 'f') FROM unnest(assinaturas) WITH ORDINALITY AS a(f, n) ORDER BY a.n);
  IF atuais IS NOT DISTINCT FROM anteriores THEN
    RAISE NOTICE '165 rollback: as três funções já têm a definição anterior; nada a desfazer';
    RETURN;
  END IF;
  IF atuais IS DISTINCT FROM da_165 THEN
    RAISE EXCEPTION '165 rollback: REVISAR — as três funções não estão todas com a definição da 165 (deriva ou estado parcial); nada foi desfeito';
  END IF;
  fotografia := (SELECT jsonb_agg(to_jsonb(p) - 'proconfig' ORDER BY p.oid) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('kidmais019_formalizacao', 'kidmais061_conferencia_historica', 'kidmais124_papel_cliente'));

  ALTER FUNCTION public.kidmais019_formalizacao(uuid, uuid) RESET join_collapse_limit;
  ALTER FUNCTION public.kidmais061_conferencia_historica(uuid, uuid) RESET join_collapse_limit;
  ALTER FUNCTION public.kidmais124_papel_cliente(uuid, uuid) RESET join_collapse_limit;

  atuais := ARRAY(SELECT (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13) || chr(10), chr(10)), 'UTF8')), 'hex') || ' ' || array_to_string(p.proconfig, ' | ', 'nulo')
                            FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || a.f) AND p.prokind = 'f') FROM unnest(assinaturas) WITH ORDINALITY AS a(f, n) ORDER BY a.n);
  IF atuais IS DISTINCT FROM anteriores OR fotografia IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(p) - 'proconfig' ORDER BY p.oid) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('kidmais019_formalizacao', 'kidmais061_conferencia_historica', 'kidmais124_papel_cliente')) THEN
    RAISE EXCEPTION '165 rollback: a definição reposta não confere com a anterior';
  END IF;
END $down$;
COMMIT;
