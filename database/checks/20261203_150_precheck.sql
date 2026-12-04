-- Somente leitura. A 150 exige a 139 e a 140 (no registro, a 140); bloqueios_agenda e configuracao_agenda; os dois corpos que ela
-- substitui exatamente como a 139 (kidmais062_bloqueio_aplica) e a 062 (kidmais062_unidade_ativa()) os deixaram; e os dois gatilhos
-- da 062 que chamam kidmais062_unidade_ativa() com a forma de origem; e o nome do helper da 150 (kidmais150_principal_ou_fora, em
-- qualquer assinatura) livre no schema public. O corpo de origem ausente, derivado ou já trocado pela 150, ou o helper já existente,
-- recusa aqui (o registro e o genérico classificam a 150 pelo helper e pelos dois corpos).
DO $$
DECLARE item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.empresa_unidades_regime') IS NULL OR to_regprocedure('public.kidmais139_em_regime(uuid)') IS NULL
     OR to_regprocedure('public.kidmais139_regime_guarda()') IS NULL THEN
    RAISE EXCEPTION '150 requer a 139';
  END IF;
  IF to_regprocedure('public.kidmais140_composicao_guarda()') IS NULL THEN
    RAISE EXCEPTION '150 requer a 140';
  END IF;
  IF to_regclass('public.bloqueios_agenda') IS NULL OR to_regclass('public.configuracao_agenda') IS NULL THEN
    RAISE EXCEPTION '150 requer bloqueios_agenda e configuracao_agenda';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'kidmais150_principal_ou_fora') THEN
    RAISE EXCEPTION '150: o nome kidmais150_principal_ou_fora já existe no schema public';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)', '496f858dcebdf35f5e91cbaa1dfcb42b885839ad4d5b4eff7471f7cc9af6940a'),
      ('kidmais062_unidade_ativa()', 'b054a56b0425215d63b8acdb1789410b135ed90b9eae0a3822fe0a957dd43901')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '150: definição divergente ou ausente da função % (esperada a da 139/062)', item.assinatura;
    END IF;
  END LOOP;
  FOR item IN SELECT * FROM (VALUES
      ('bloqueios_agenda', 'bloqueios_agenda_062_unidade_trg', 'bloqueios_agenda:bloqueios_agenda_062_unidade_trg:23:kidmais062_unidade_ativa():O:true::0'),
      ('configuracao_agenda', 'configuracao_agenda_062_unidade_trg', 'configuracao_agenda:configuracao_agenda_062_unidade_trg:23:kidmais062_unidade_ativa():O:true::0')
    ) AS esperado(tabela, gatilho, forma) LOOP
    IF (SELECT t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
               || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text
          FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.' || item.tabela) AND t.tgname = item.gatilho AND NOT t.tgisinternal) IS DISTINCT FROM item.forma THEN
      RAISE EXCEPTION '150: o gatilho % de % está ausente, desligado ou com forma divergente', item.gatilho, item.tabela;
    END IF;
  END LOOP;
END $$;
