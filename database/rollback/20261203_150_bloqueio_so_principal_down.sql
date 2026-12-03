-- Desfaz a 150: repõe os corpos de origem de kidmais062_bloqueio_aplica (o da 139) e de kidmais062_unidade_ativa() (o da 062) e,
-- depois do predicado reposto, apaga o helper da 150, kidmais150_principal_ou_fora(uuid,uuid).
-- Recusa sem a confirmação explícita: rodar com  SET kidmais.rollback_150 = 'descartar-so-principal';  na mesma sessão.
--
-- SÓ PARA CLUSTER DESCARTÁVEL. Em staging e production não existe rota de desfazer pelo registro: o registro só confere,
-- aplica, conclui e arquiva tentativa (arquivar não desfaz DDL). Num ambiente registrado, desfazer é correção para a frente ou
-- restauração (PITR); por isso este arquivo recusa enquanto a 150 tem tentativa ativa no registro.
-- ORDEM 150 → 140 → 139 → 133: rode este down ANTES dos downs da 140 e da 139 (o down da 139 recusa com a 150 presente, porque
-- confere o hash do predicado da 139).
--
-- Ordem (plano D1 §7.5 e critério C4): row_security = off; confirmação; travas do registro sem espera (production:150,
-- staging:150, production:139 e staging:139); tentativa ativa da 150; sentinelas pelo helper e pelos corpos (helper e os dois corpos
-- da 150 → segue; os dois de origem sem o helper → nada a desfazer; mistura ou deriva → REVISAR, sem alteração); LOCK SHARE em empresa_unidades_regime, bloqueios_agenda
-- e configuracao_agenda (estabiliza o regime e as duas tabelas dos gatilhos: nenhum INSERT/UPDATE, DISABLE TRIGGER, CREATE ou
-- DROP TRIGGER entra até o COMMIT); depois da trava: os dois corpos da 150 de novo, as funções com o mesmo OID, o vínculo dos dois
-- gatilhos da 062 com kidmais062_unidade_ativa() pelo OID e a MESMA forma que o pós da 150 exige; recusa com bloqueio ativo na
-- principal de alguma empresa do regime; CREATE OR REPLACE dos dois corpos de origem, DROP do helper e conferência dos hashes de
-- origem, do helper ausente e da forma.
BEGIN;
SET LOCAL transaction_isolation = 'read committed';
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;
SET LOCAL row_security = off;
DO $down$
DECLARE
  pred regprocedure;
  ativa regprocedure;
  helper regprocedure;
  h_pred text; h_ativa text; h_helper text;
  item record;
  n bigint;
BEGIN
  IF current_setting('kidmais.rollback_150', true) IS DISTINCT FROM 'descartar-so-principal' THEN
    RAISE EXCEPTION '150 rollback: confirme com SET kidmais.rollback_150 = ''descartar-so-principal'' (o bloqueio só da principal deixa de valer)';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:150'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:150'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:139'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:139')) THEN
    RAISE EXCEPTION '150 rollback: a trava do registro da 150 ou da 139 está ocupada (aplicação em andamento); tente depois';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '150' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '150 rollback: a 150 tem tentativa ativa no registro; num ambiente registrado use correção para a frente ou restauração (PITR), não este arquivo';
    END IF;
  END IF;

  pred := to_regprocedure('public.kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)');
  ativa := to_regprocedure('public.kidmais062_unidade_ativa()');
  h_pred := (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = pred);
  h_ativa := (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = ativa);
  helper := to_regprocedure('public.kidmais150_principal_ou_fora(uuid,uuid)');
  h_helper := (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = helper);

  IF h_pred IS NOT DISTINCT FROM '496f858dcebdf35f5e91cbaa1dfcb42b885839ad4d5b4eff7471f7cc9af6940a'
     AND h_ativa IS NOT DISTINCT FROM 'b054a56b0425215d63b8acdb1789410b135ed90b9eae0a3822fe0a957dd43901'
     AND NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'kidmais150_principal_ou_fora') THEN
    RAISE NOTICE '150 rollback: os dois corpos já são os de origem (139 e 062) e o helper não existe; nada a desfazer';
    RETURN;
  END IF;
  IF h_pred IS DISTINCT FROM '353ac410ccb37c12895a48fc0c6661c8b00382dfc22cbfcd49c0d1d965f5153b' OR h_ativa IS DISTINCT FROM 'af17958e0f925f49ee6d1e63836dfab168da2560a20f591027d2bc4b22261937'
     OR h_helper IS DISTINCT FROM '1c8967698dd0e23fa793800c15b64af60f07b01bb861a098401a2987dbecf968'
     OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'kidmais150_principal_ou_fora') <> 1 THEN
    RAISE EXCEPTION '150 rollback: REVISAR — helper ou corpos misturados ou derivados (predicado da 150 %, unidade_ativa da 150 %, helper da 150 %); nada foi desfeito',
      h_pred IS NOT DISTINCT FROM '353ac410ccb37c12895a48fc0c6661c8b00382dfc22cbfcd49c0d1d965f5153b', h_ativa IS NOT DISTINCT FROM 'af17958e0f925f49ee6d1e63836dfab168da2560a20f591027d2bc4b22261937',
      h_helper IS NOT DISTINCT FROM '1c8967698dd0e23fa793800c15b64af60f07b01bb861a098401a2987dbecf968';
  END IF;

  -- C4: trava que estabiliza o regime e as duas tabelas dos gatilhos antes da leitura decisiva.
  LOCK TABLE public.empresa_unidades_regime IN SHARE MODE;
  LOCK TABLE public.bloqueios_agenda IN SHARE MODE;
  LOCK TABLE public.configuracao_agenda IN SHARE MODE;

  IF to_regprocedure('public.kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)') IS DISTINCT FROM pred
     OR to_regprocedure('public.kidmais062_unidade_ativa()') IS DISTINCT FROM ativa
     OR to_regprocedure('public.kidmais150_principal_ou_fora(uuid,uuid)') IS DISTINCT FROM helper THEN
    RAISE EXCEPTION '150 rollback: REVISAR — as funções mudaram de identidade (OID) antes da trava; nada foi desfeito';
  END IF;
  IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = pred)
       IS DISTINCT FROM '353ac410ccb37c12895a48fc0c6661c8b00382dfc22cbfcd49c0d1d965f5153b'
     OR (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = ativa)
       IS DISTINCT FROM 'af17958e0f925f49ee6d1e63836dfab168da2560a20f591027d2bc4b22261937'
     OR (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = helper)
       IS DISTINCT FROM '1c8967698dd0e23fa793800c15b64af60f07b01bb861a098401a2987dbecf968' THEN
    RAISE EXCEPTION '150 rollback: REVISAR — depois da trava, um corpo ou o helper não é o da 150 (deriva); nada foi desfeito';
  END IF;
  -- Vínculo por OID e a MESMA forma do pós da 150 (database/checks/20261203_150_postcheck.sql): ligado, sem WHEN, sem UPDATE OF.
  FOR item IN SELECT * FROM (VALUES
      ('bloqueios_agenda', 'bloqueios_agenda_062_unidade_trg', 'bloqueios_agenda:bloqueios_agenda_062_unidade_trg:23:kidmais062_unidade_ativa():O:true::0'),
      ('configuracao_agenda', 'configuracao_agenda_062_unidade_trg', 'configuracao_agenda:configuracao_agenda_062_unidade_trg:23:kidmais062_unidade_ativa():O:true::0')
    ) AS esperado(tabela, gatilho, forma) LOOP
    IF (SELECT t.tgfoid FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.' || item.tabela) AND t.tgname = item.gatilho AND NOT t.tgisinternal)
         IS DISTINCT FROM ativa::oid
       OR (SELECT t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
                  || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text
             FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.' || item.tabela) AND t.tgname = item.gatilho AND NOT t.tgisinternal)
         IS DISTINCT FROM item.forma THEN
      RAISE EXCEPTION '150 rollback: REVISAR — o gatilho % de % está ausente, desligado, ligado a outra função ou com forma divergente; nada foi desfeito',
        item.gatilho, item.tabela;
    END IF;
  END LOOP;
  -- Bloqueio ativo só da principal: sem a 150 ele deixaria de valer na vista da principal (e o gatilho de origem o recusaria).
  SELECT count(*) INTO n FROM public.bloqueios_agenda b JOIN public.empresa_unidades_regime r
      ON r.empresa_id = b.empresa_id AND r.principal_id = b.estabelecimento_id
   WHERE b.ativo;
  IF n > 0 THEN
    RAISE EXCEPTION '150 rollback: há % bloqueio(s) ativo(s) só da unidade principal no regime; desative-os antes (use correção para a frente)', n;
  END IF;

  -- Os dois corpos de origem, copiados sem mudança da 139 (20261130_139_unidades_regime.sql:99-102) e da 062
  -- (20261002_062_agenda_empresa_unidade.sql:323-335).
CREATE OR REPLACE FUNCTION public.kidmais062_bloqueio_aplica(be uuid, bu uuid, e uuid, u uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT be IS NULL OR e IS NULL OR (be=e AND (bu IS NULL OR (u IS NOT NULL AND bu=u) OR (u IS NULL AND NOT public.kidmais139_em_regime(e))));
$$;

CREATE OR REPLACE FUNCTION public.kidmais062_unidade_ativa() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE descritivos CONSTANT text[] := ARRAY['motivo', 'observacoes', 'nome', 'ordem_exibicao', 'atualizado_em'];
BEGIN
 IF NEW.estabelecimento_id IS NULL THEN RETURN NEW; END IF;
 PERFORM kidmais062_travar_habilitacao(NEW.estabelecimento_id);
 IF kidmais062_unidade_agendavel(NEW.empresa_id, NEW.estabelecimento_id) THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' OR ROW(NEW.empresa_id, NEW.estabelecimento_id) IS DISTINCT FROM ROW(OLD.empresa_id, OLD.estabelecimento_id) THEN
  RAISE EXCEPTION '062: unidade não elegível para agenda ou de outra empresa' USING ERRCODE='23514'; END IF;
 IF NEW.ativo AND (NOT OLD.ativo OR (to_jsonb(NEW) - descritivos) IS DISTINCT FROM (to_jsonb(OLD) - descritivos)) THEN
  RAISE EXCEPTION '062: unidade sem habilitação vigente; só é possível desativar ou corrigir a descrição' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

  -- O predicado de origem já não chama o helper: só agora ele sai.
  DROP FUNCTION public.kidmais150_principal_ou_fora(uuid, uuid);

  IF to_regprocedure('public.kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)') IS DISTINCT FROM pred
     OR to_regprocedure('public.kidmais062_unidade_ativa()') IS DISTINCT FROM ativa
     OR (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = pred)
       IS DISTINCT FROM '496f858dcebdf35f5e91cbaa1dfcb42b885839ad4d5b4eff7471f7cc9af6940a'
     OR (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = ativa)
       IS DISTINCT FROM 'b054a56b0425215d63b8acdb1789410b135ed90b9eae0a3822fe0a957dd43901' THEN
    RAISE EXCEPTION '150 rollback: os corpos repostos não conferem com os de origem (139 e 062)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'kidmais150_principal_ou_fora') THEN
    RAISE EXCEPTION '150 rollback: o helper kidmais150_principal_ou_fora continua presente';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('bloqueios_agenda', 'bloqueios_agenda_062_unidade_trg', 'bloqueios_agenda:bloqueios_agenda_062_unidade_trg:23:kidmais062_unidade_ativa():O:true::0'),
      ('configuracao_agenda', 'configuracao_agenda_062_unidade_trg', 'configuracao_agenda:configuracao_agenda_062_unidade_trg:23:kidmais062_unidade_ativa():O:true::0')
    ) AS esperado(tabela, gatilho, forma) LOOP
    IF (SELECT t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
               || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text
          FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.' || item.tabela) AND t.tgname = item.gatilho AND NOT t.tgisinternal) IS DISTINCT FROM item.forma THEN
      RAISE EXCEPTION '150 rollback: o gatilho % de % mudou durante o down', item.gatilho, item.tabela;
    END IF;
  END LOOP;
END $down$;
COMMIT;
