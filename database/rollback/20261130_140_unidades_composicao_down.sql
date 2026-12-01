-- Desfaz a 140: apaga o gatilho kidmais_140_habilitacao_regime_trg e a função kidmais140_composicao_guarda(). Recusa sem a
-- confirmação explícita: rodar com  SET kidmais.rollback_140 = 'descartar-composicao';  na mesma sessão.
--
-- SÓ PARA CLUSTER DESCARTÁVEL. Em staging e production não existe rota de desfazer pelo registro: o registro só confere,
-- aplica, conclui e arquiva tentativa (arquivar não desfaz DDL). Num ambiente registrado, desfazer é correção para a frente ou
-- restauração (PITR); por isso este arquivo recusa enquanto a 140 tem tentativa ativa no registro.
-- ORDEM 140 → 139 → 133: rode este down ANTES do down da 139 (com a função ou o gatilho C2 presente, o down da 139 recusa,
-- conferido depois do LOCK; os dois downs reconhecem os mesmos objetos como da 140).
--
-- Ordem: row_security = off; confirmação; travas do registro sem espera (production:140 e staging:140); tentativa ativa; as
-- três sentinelas (a função, o nome do gatilho C2 e o vínculo dele com a função) todas ou nenhuma; LOCK da habilitação; a função
-- com o mesmo OID depois do LOCK; a MESMA forma do postcheck (corpo da função e do gatilho, sem WHEN e sem UPDATE OF) — deriva =
-- recusa; a guarda da 062 presente; DROP só do gatilho (por nome e tabela) e da função (RESTRICT); a guarda da 062 conferida de
-- novo depois.
BEGIN;
-- READ COMMITTED antes de qualquer leitura (Astra r1 do código da U2b-N, P2): executado direto (psql), o down não herda
-- default_transaction_isolation da sessão; em REPEATABLE READ a conferência depois da trava leria o catálogo de antes da espera.
-- SET LOCAL (não SET TRANSACTION): mesmo efeito; com o mesmo nível já em vigor (registro) é aceito depois de consultas.
SET LOCAL transaction_isolation = 'read committed';
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;
SET LOCAL row_security = off;
DO $down$
DECLARE
  fn regprocedure;
  nome_c2 boolean; liga_c2 boolean;
  forma text;
  guardas text;
  guardas_esperadas constant text :=
       'agenda_062_unidades_habilitacao:agenda_062_unidades_habilitacao_guard_trg:31:kidmais062_habilitacao_guard():O:true::0:false';
BEGIN
  IF current_setting('kidmais.rollback_140', true) IS DISTINCT FROM 'descartar-composicao' THEN
    RAISE EXCEPTION '140 rollback: confirme com SET kidmais.rollback_140 = ''descartar-composicao'' (C2 deixa de valer)';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:140'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:140')) THEN
    RAISE EXCEPTION '140 rollback: a trava do registro da 140 está ocupada (aplicação em andamento); tente depois';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '140' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '140 rollback: a 140 tem tentativa ativa no registro; num ambiente registrado use correção para a frente ou restauração (PITR), não este arquivo';
    END IF;
  END IF;

  fn := to_regprocedure('public.kidmais140_composicao_guarda()');
  SELECT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.agenda_062_unidades_habilitacao') AND t.tgname = 'kidmais_140_habilitacao_regime_trg'),
         EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.agenda_062_unidades_habilitacao') AND t.tgname = 'kidmais_140_habilitacao_regime_trg' AND t.tgfoid = fn)
    INTO nome_c2, liga_c2;

  IF fn IS NULL AND NOT nome_c2 THEN
    RAISE NOTICE '140 rollback: nada da 140 presente; nada a desfazer';
    RETURN;
  END IF;
  IF fn IS NULL OR NOT (nome_c2 AND liga_c2) THEN
    RAISE EXCEPTION '140 rollback: REVISAR — sentinelas parciais da 140 (função %, nome C2 %, vínculo C2 %)',
      fn IS NOT NULL, nome_c2, liga_c2;
  END IF;

  LOCK TABLE public.agenda_062_unidades_habilitacao IN ACCESS EXCLUSIVE MODE;
  IF to_regprocedure('public.kidmais140_composicao_guarda()') IS DISTINCT FROM fn THEN
    RAISE EXCEPTION '140 rollback: REVISAR — kidmais140_composicao_guarda() mudou de identidade (OID) antes da trava';
  END IF;
  -- A MESMA forma do postcheck (database/checks/20261130_140_postcheck.sql): corpo da função e todos os gatilhos que a chamam.
  IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(fn), chr(13), ''), 'UTF8')), 'hex'))
     IS DISTINCT FROM '491a8d73bf1706103cdafe34a712f4e984bf0f29821600d02304fa9191609d90' THEN
    RAISE EXCEPTION '140 rollback: REVISAR — kidmais140_composicao_guarda() não tem o corpo da 140 (deriva); nada foi desfeito';
  END IF;
  SELECT string_agg(t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
                    || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text || ':' || t.tgisinternal::text,
                    ',' ORDER BY t.tgrelid::regclass::text, t.tgname)
    INTO forma FROM pg_trigger t WHERE t.tgfoid = fn;
  IF forma IS DISTINCT FROM
       'agenda_062_unidades_habilitacao:kidmais_140_habilitacao_regime_trg:7:kidmais140_composicao_guarda():O:true::0:false' THEN
    RAISE EXCEPTION '140 rollback: REVISAR — gatilho da 140 com forma divergente (deriva); nada foi desfeito: %', forma;
  END IF;
  SELECT string_agg(t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
                    || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text || ':' || t.tgisinternal::text,
                    ',' ORDER BY t.tgrelid::regclass::text, t.tgname)
    INTO guardas FROM pg_trigger t
   WHERE t.tgrelid = 'public.agenda_062_unidades_habilitacao'::regclass AND t.tgname = 'agenda_062_unidades_habilitacao_guard_trg';
  IF guardas IS DISTINCT FROM guardas_esperadas THEN
    RAISE EXCEPTION '140 rollback: REVISAR — guarda da 062 ausente ou divergente antes do down: %', guardas;
  END IF;

  DROP TRIGGER kidmais_140_habilitacao_regime_trg ON public.agenda_062_unidades_habilitacao;
  DROP FUNCTION public.kidmais140_composicao_guarda();

  -- A guarda da 062 continua (o down nunca a toca).
  SELECT string_agg(t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
                    || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text || ':' || t.tgisinternal::text,
                    ',' ORDER BY t.tgrelid::regclass::text, t.tgname)
    INTO guardas FROM pg_trigger t
   WHERE t.tgrelid = 'public.agenda_062_unidades_habilitacao'::regclass AND t.tgname = 'agenda_062_unidades_habilitacao_guard_trg';
  IF guardas IS DISTINCT FROM guardas_esperadas THEN
    RAISE EXCEPTION '140 rollback: a guarda da 062 mudou durante o down: %', guardas;
  END IF;
END $down$;
COMMIT;
