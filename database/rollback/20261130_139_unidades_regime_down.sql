-- Desfaz a 139: devolve os quatro corpos da 062/133 (predicados IMMUTABLE, autopreenchimento sem exceção, 133 sem o
-- pós-filtro) e apaga empresa_unidades_regime, kidmais139_regime_guarda() e kidmais139_em_regime(uuid).
-- Recusa sem a confirmação explícita: rodar com  SET kidmais.rollback_139 = 'descartar-regime';  na mesma sessão.
--
-- ORDEM 140 → 139 → 133: rode o down da 140 ANTES deste (com kidmais140_composicao_guarda() ou o gatilho C2 da 140
-- (kidmais_140_habilitacao_regime_trg em agenda_062_unidades_habilitacao) presente este down recusa; a
-- conferência vem DEPOIS do LOCK ACCESS EXCLUSIVE do regime, o ponto comum com o LOCK ... NOWAIT da 140) e este ANTES do down
-- da 133 (o down da 133 confere o corpo da 133 e recusaria o da 139).
-- SÓ PARA CLUSTER DESCARTÁVEL: em staging e production não existe rota de desfazer pelo registro (ele só confere, aplica,
-- conclui e arquiva tentativa; arquivar não desfaz DDL).
-- Só para banco SEM tentativa ativa da 139 no registro (operacao_migration_tentativas) e SEM linha no regime (na U2a a guarda
-- recusa toda escrita: só há linha se alguém desligou a guarda). Em staging ou production com a 139 registrada, desfazer é
-- correção para a frente ou restauração (PITR), como na 138.
--
-- Ordem (plano §7 e critério 3 do Astra r2): row_security = off antes de qualquer leitura; confirmação; travas do registro
-- sem espera (production:139 e staging:139); tentativa ativa; com as três sentinelas: forma básica, LOCK ACCESS EXCLUSIVE, os
-- mesmos OIDs depois do LOCK, a MESMA forma do postcheck, vazia, os quatro corpos iguais aos da 139 (deriva = recusa), CREATE
-- OR REPLACE dos quatro corpos antigos, conferência deles (hash da 062/133, predicados IMMUTABLE e não STRICT), DROP.
-- Sem nenhuma das quatro sentinelas (tabela, guarda, helper e o nome kidmais_139_pk): "nada presente" SÓ se os quatro corpos antigos estão presentes; qualquer outra combinação (sentinela
-- parcial, ou nenhuma sentinela com algum corpo diferente do antigo) é recusada.
BEGIN;
-- READ COMMITTED antes de qualquer leitura (Astra r1 do código da U2b-N, P2): executado direto (psql), o down não herda
-- default_transaction_isolation da sessão; em REPEATABLE READ a conferência depois da trava leria o catálogo de antes da espera.
-- SET LOCAL (não SET TRANSACTION): mesmo efeito; com o mesmo nível já em vigor (registro) é aceito depois de consultas.
SET LOCAL transaction_isolation = 'read committed';
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;
-- Antes de QUALQUER leitura (registro e tabela): sem filtro de RLS.
SET LOCAL row_security = off;
DO $down$
DECLARE
  tabela regclass;
  guarda regprocedure;
  regime regprocedure;
  pk regclass;
  forma text;
  item record;
BEGIN
  IF current_setting('kidmais.rollback_139', true) IS DISTINCT FROM 'descartar-regime' THEN
    RAISE EXCEPTION '139 rollback: confirme com SET kidmais.rollback_139 = ''descartar-regime'' (o regime de unidades será apagado)';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:139'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:139')) THEN
    RAISE EXCEPTION '139 rollback: a trava do registro da 139 está ocupada (aplicação em andamento); tente depois';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '139' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '139 rollback: a 139 tem tentativa ativa no registro; num ambiente registrado use correção para a frente ou restauração (PITR), não este arquivo';
    END IF;
  END IF;

  tabela := to_regclass('public.empresa_unidades_regime');
  guarda := to_regprocedure('public.kidmais139_regime_guarda()');
  regime := to_regprocedure('public.kidmais139_em_regime(uuid)');
  -- Quarta sentinela (a mesma do registro e do precheck): o nome físico da PK, que vira restrição e índice.
  pk := to_regclass('public.kidmais_139_pk');

  IF tabela IS NULL AND guarda IS NULL AND regime IS NULL AND pk IS NULL THEN
    IF to_regprocedure('public.kidmais140_composicao_guarda()') IS NOT NULL
       OR EXISTS (SELECT 1 FROM pg_trigger t
                   WHERE t.tgrelid = to_regclass('public.agenda_062_unidades_habilitacao') AND t.tgname = 'kidmais_140_habilitacao_regime_trg') THEN
      RAISE EXCEPTION '139 rollback: REVISAR — sem as sentinelas da 139, mas a 140 (kidmais140_composicao_guarda() ou o gatilho C2) está presente';
    END IF;
    -- Nenhuma sentinela: só é "nada presente" se os quatro corpos são os antigos (062/133).
    FOR item IN SELECT * FROM (VALUES
        ('kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)', '4688c181e17c27d9de09a8ab69655fc524d50d43e1c7079ec1b76b26119003bd'),
        ('kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)', 'ea837a721bd9e81d6c33287eaafb563ff34d5ed145985d729a9b274a9428cb69'),
        ('kidmais062_unidade_fechamento()', '74234c8c852ef3170d414c838420406bba02fa412ecdc7cd7c70607729dacf74'),
        ('kidmais133_ocupacoes_escopo(date,date,uuid,uuid)', '69e124cd3e763990eb8e5ca54e688c3944158e15543583276db61c4c285f3baa')
      ) AS esperado(assinatura, hash) LOOP
      IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
          FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
        RAISE EXCEPTION '139 rollback: REVISAR — sem as sentinelas da 139, mas % não tem o corpo da 062/133', item.assinatura;
      END IF;
    END LOOP;
    RAISE NOTICE '139 rollback: nada da 139 presente; nada a desfazer';
    RETURN;
  END IF;
  IF tabela IS NULL OR guarda IS NULL OR regime IS NULL OR pk IS NULL THEN
    RAISE EXCEPTION '139 rollback: REVISAR — sentinelas parciais da 139 (tabela %, guarda %, em_regime %, kidmais_139_pk %)', tabela IS NOT NULL, guarda IS NOT NULL, regime IS NOT NULL, pk IS NOT NULL;
  END IF;
  IF (SELECT c.relkind FROM pg_class c WHERE c.oid = tabela) IS DISTINCT FROM 'r'
     OR NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = tabela AND t.tgname = 'kidmais_139_guarda'
                                                AND t.tgfoid = guarda AND NOT t.tgisinternal) THEN
    RAISE EXCEPTION '139 rollback: REVISAR — empresa_unidades_regime existe mas não é a tabela da 139 (relkind, gatilho ou função)';
  END IF;
  LOCK TABLE public.empresa_unidades_regime IN ACCESS EXCLUSIVE MODE;
  IF to_regclass('public.empresa_unidades_regime') IS DISTINCT FROM tabela
     OR to_regprocedure('public.kidmais139_regime_guarda()') IS DISTINCT FROM guarda
     OR to_regprocedure('public.kidmais139_em_regime(uuid)') IS DISTINCT FROM regime THEN
    RAISE EXCEPTION '139 rollback: REVISAR — empresa_unidades_regime, kidmais139_regime_guarda() ou kidmais139_em_regime(uuid) mudou de identidade (OID) antes da trava';
  END IF;
  -- Ordem 140 → 139 (U2b), conferida DEPOIS do LOCK: se a 140 commitou antes, a função aparece aqui; se este LOCK veio
  -- antes, o LOCK ... NOWAIT da 140 falha e ela aborta inteira. A função OU o gatilho C2 (por tabela e nome; os mesmos objetos
  -- que o down da 140 reconhece como dela): com a função renomeada, o gatilho continua ligado a ela pelo OID e ela chama o helper
  -- que este down apagaria.
  IF to_regprocedure('public.kidmais140_composicao_guarda()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_trigger t
                 WHERE t.tgrelid = to_regclass('public.agenda_062_unidades_habilitacao') AND t.tgname = 'kidmais_140_habilitacao_regime_trg') THEN
    RAISE EXCEPTION '139 rollback: a 140 (composição das unidades) está presente; rode antes o down da 140 (ordem 140 → 139 → 133)';
  END IF;
  -- A MESMA forma do postcheck (database/checks/20261130_139_postcheck.sql, até antes de "|dono"), pelos OIDs travados.
  SELECT (SELECT c.relkind::text || ':' || c.relpersistence::text FROM pg_class c WHERE c.oid = tabela)
      || '|' ||
         (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text
                            || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), ''), ',' ORDER BY a.attnum)
            FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
           WHERE a.attrelid = tabela AND a.attnum > 0 AND NOT a.attisdropped)
      || '|' ||
         (SELECT string_agg(c.conname || ':' || pg_get_constraintdef(c.oid), ',' ORDER BY c.conname)
            FROM pg_constraint c WHERE c.conrelid = tabela AND c.contype <> 'n')
      || '|' ||
         (SELECT count(*)::text FROM pg_constraint c WHERE c.conrelid = tabela AND NOT c.convalidated)
      || '|' ||
         (SELECT string_agg(pg_get_indexdef(i.indexrelid), ',' ORDER BY pg_get_indexdef(i.indexrelid))
            FROM pg_index i WHERE i.indrelid = tabela)
      || '|' ||
         (SELECT string_agg(t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
                            || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text, ',' ORDER BY t.tgname)
            FROM pg_trigger t WHERE t.tgrelid = tabela AND NOT t.tgisinternal)
      || '|' ||
         (SELECT string_agg(k.conname || ':' || CASE t.tgrelid WHEN k.conrelid THEN 'origem' WHEN k.confrelid THEN 'alvo' ELSE 'outra' END
                            || ':' || p.proname || ':' || t.tgtype::text || ':' || t.tgenabled::text || ':' || t.tgdeferrable::text || ':' || t.tginitdeferred::text,
                            ',' ORDER BY k.conname, CASE t.tgrelid WHEN k.conrelid THEN 'origem' WHEN k.confrelid THEN 'alvo' ELSE 'outra' END, p.proname, t.tgtype)
            FROM pg_constraint k JOIN pg_trigger t ON t.tgconstraint = k.oid AND t.tgisinternal JOIN pg_proc p ON p.oid = t.tgfoid
           WHERE k.conrelid = tabela AND k.contype = 'f')
      || '|' ||
         (SELECT c.relrowsecurity::text || ':' || c.relforcerowsecurity::text FROM pg_class c WHERE c.oid = tabela)
      || ':' ||
         (SELECT count(*)::text FROM pg_policy p WHERE p.polrelid = tabela)
      || '|' ||
         md5(pg_get_functiondef(guarda))
      || '|' ||
         md5(pg_get_functiondef(regime))
    INTO forma;
  IF forma IS DISTINCT FROM 'r:p|empresa_id:uuid:true:,principal_id:uuid:true:,b_id:uuid:true:,criado_em:timestamp with time zone:true:clock_timestamp(),criado_por:uuid:true:,motivo:text:true:|kidmais_139_ator_fk:FOREIGN KEY (criado_por) REFERENCES usuarios_administrativos(id) ON UPDATE RESTRICT ON DELETE RESTRICT,kidmais_139_b_fk:FOREIGN KEY (empresa_id, b_id) REFERENCES estabelecimentos(empresa_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,kidmais_139_empresa_fk:FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON UPDATE RESTRICT ON DELETE RESTRICT,kidmais_139_pk:PRIMARY KEY (empresa_id),kidmais_139_principal_fk:FOREIGN KEY (empresa_id, principal_id) REFERENCES estabelecimentos(empresa_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,kidmais_139_unidades_ck:CHECK ((b_id <> principal_id))|0|CREATE UNIQUE INDEX kidmais_139_pk ON public.empresa_unidades_regime USING btree (empresa_id)|kidmais_139_guarda:62:kidmais139_regime_guarda():O:true::0|kidmais_139_ator_fk:alvo:RI_FKey_restrict_del:9:O:false:false,kidmais_139_ator_fk:alvo:RI_FKey_restrict_upd:17:O:false:false,kidmais_139_ator_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais_139_ator_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais_139_b_fk:alvo:RI_FKey_restrict_del:9:O:false:false,kidmais_139_b_fk:alvo:RI_FKey_restrict_upd:17:O:false:false,kidmais_139_b_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais_139_b_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais_139_empresa_fk:alvo:RI_FKey_restrict_del:9:O:false:false,kidmais_139_empresa_fk:alvo:RI_FKey_restrict_upd:17:O:false:false,kidmais_139_empresa_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais_139_empresa_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais_139_principal_fk:alvo:RI_FKey_restrict_del:9:O:false:false,kidmais_139_principal_fk:alvo:RI_FKey_restrict_upd:17:O:false:false,kidmais_139_principal_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais_139_principal_fk:origem:RI_FKey_check_upd:17:O:false:false|false:false:0|f028ca43894c9c347d08e9ae7f8a285f|8267de3913607714c1ece391c48adfce' THEN
    RAISE EXCEPTION '139 rollback: REVISAR — forma divergente de empresa_unidades_regime (inclui RLS/política): %', forma;
  END IF;
  IF EXISTS (SELECT 1 FROM public.empresa_unidades_regime) THEN
    RAISE EXCEPTION '139 rollback: há empresa no regime de unidades; desfazer mudaria o sentido da unidade nula (use correção para a frente)';
  END IF;
  -- Deriva: os quatro corpos têm de ser exatamente os da 139 (outra mudança seria apagada em silêncio pelo CREATE OR REPLACE).
  FOR item IN SELECT * FROM (VALUES
      ('kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)', '9a6ba4b1feff0f7ad48814bd0a8a5e2cd71767282ae87058f6848a1bd56fc863'),
      ('kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)', '496f858dcebdf35f5e91cbaa1dfcb42b885839ad4d5b4eff7471f7cc9af6940a'),
      ('kidmais062_unidade_fechamento()', 'e1eb60f09d987d0e9977a06bf9019769af75c58c93b4b727b6b9c8baa907fdf2'),
      ('kidmais133_ocupacoes_escopo(date,date,uuid,uuid)', 'd164f7447f337558a3e4b8974fc5fbb65ad4c438c9d86cb317f09d75828c51d5')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '139 rollback: REVISAR — % não tem o corpo da 139 (deriva); nada foi desfeito', item.assinatura;
    END IF;
  END LOOP;

  -- Os quatro corpos antigos, copiados sem mudança da 062 (linhas 212-222 e 274-297) e da 133 (linhas 24-56).
CREATE OR REPLACE FUNCTION public.kidmais062_mesmo_recurso(e1 uuid, u1 uuid, e2 uuid, u2 uuid) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
 SELECT (e1 IS NULL OR e2 IS NULL OR e1=e2) AND (u1 IS NULL OR u2 IS NULL OR u1=u2);
$$;

CREATE OR REPLACE FUNCTION public.kidmais062_bloqueio_aplica(be uuid, bu uuid, e uuid, u uuid) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
 SELECT be IS NULL OR e IS NULL OR (be=e AND (bu IS NULL OR u IS NULL OR bu=u));
$$;

CREATE OR REPLACE FUNCTION public.kidmais062_unidade_fechamento() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE unica uuid; n int;
BEGIN
 IF TG_OP='UPDATE' AND OLD.estabelecimento_id IS NOT NULL AND NEW.estabelecimento_id IS DISTINCT FROM OLD.estabelecimento_id THEN
  RAISE EXCEPTION '062: a unidade da contratação não muda; troca de unidade exige nova contratação' USING ERRCODE='23514'; END IF;
 IF NEW.estabelecimento_id IS NULL AND NEW.empresa_id IS NOT NULL AND TG_OP='INSERT' THEN
  SELECT count(*), min(id::text)::uuid INTO n, unica FROM estabelecimentos WHERE empresa_id=NEW.empresa_id AND kidmais062_unidade_agendavel(empresa_id, id);
  IF n=1 THEN NEW.estabelecimento_id := unica; END IF;
 END IF;
 IF NEW.estabelecimento_id IS NOT NULL THEN PERFORM kidmais062_travar_habilitacao(NEW.estabelecimento_id); END IF;
 IF NEW.estabelecimento_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.estabelecimento_id IS DISTINCT FROM OLD.estabelecimento_id)
    AND NOT kidmais062_unidade_agendavel(NEW.empresa_id, NEW.estabelecimento_id) THEN
  RAISE EXCEPTION '062: unidade não elegível para agenda ou de outra empresa' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' AND NEW.estabelecimento_id IS NOT NULL
    AND ROW(NEW.data_evento, NEW.horario_inicio, NEW.horario_fim) IS DISTINCT FROM ROW(OLD.data_evento, OLD.horario_inicio, OLD.horario_fim)
    AND NOT kidmais062_unidade_agendavel(NEW.empresa_id, NEW.estabelecimento_id) THEN
  RAISE EXCEPTION '062: unidade sem habilitação vigente; alterar data ou horário exige unidade habilitada' USING ERRCODE='23514'; END IF;
 -- BEFORE: kidmais019_ocupa ainda lê a linha anterior. Só a proposta que não ocupava é recusada.
 IF TG_OP='UPDATE' AND NEW.estabelecimento_id IS NOT NULL AND NEW.status='CONFIRMADO' AND OLD.status IS DISTINCT FROM 'CONFIRMADO'
    AND NOT kidmais019_ocupa(OLD.id) AND NOT kidmais062_unidade_agendavel(NEW.empresa_id, NEW.estabelecimento_id) THEN
  RAISE EXCEPTION '062: unidade sem habilitação vigente; confirmar nova reserva exige unidade habilitada' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.kidmais133_ocupacoes_escopo(inicio date, fim date, emp uuid, uni uuid)
RETURNS TABLE(fechamento_id uuid, revisao_id uuid, origem text, data date, horario_inicio time, horario_fim time,
              empresa_id uuid, estabelecimento_id uuid, configuracao_agenda_id uuid, salao_id uuid)
LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog AS $$
BEGIN
 IF emp IS NULL THEN
   RETURN QUERY SELECT o.* FROM kidmais094_ocupacoes(inicio,fim) o
    WHERE uni IS NULL OR o.estabelecimento_id IS NULL OR o.estabelecimento_id=uni;
   RETURN;
 END IF;
 RETURN QUERY
 SELECT f.id,NULL::uuid,'CONFIRMADA'::text,f.data_evento,f.horario_inicio,f.horario_fim,f.empresa_id,f.estabelecimento_id,f.configuracao_agenda_id,f.salao_id
 FROM fechamentos f
 WHERE (f.empresa_id=emp OR f.empresa_id IS NULL) AND (uni IS NULL OR f.estabelecimento_id IS NULL OR f.estabelecimento_id=uni)
   AND f.data_evento BETWEEN inicio AND fim AND kidmais019_ocupa(f.id) AND NOT kidmais061_historico_passado(f.id)
 UNION ALL SELECT r.fechamento_id,r.id,'REVISAO_DESTINO'::text,r.data_evento,r.horario_inicio,r.horario_fim,f.empresa_id,f.estabelecimento_id,r.configuracao_agenda_id,COALESCE(r.salao_id,f.salao_id)
 FROM fechamento_revisoes r JOIN fechamentos f ON f.id=r.fechamento_id JOIN contrato_fluxos cf ON cf.contrato_id=r.contrato_id
 WHERE (f.empresa_id=emp OR f.empresa_id IS NULL) AND (uni IS NULL OR f.estabelecimento_id IS NULL OR f.estabelecimento_id=uni)
   AND kidmais019_ocupa(r.fechamento_id) AND r.estado IN ('EM_ELABORACAO','CONGELADA')
   AND r.hold_destino_adquirido_em IS NOT NULL AND cf.versao_em_preparacao_id=r.contrato_versao_id
   AND cf.versao_vigente_id=r.versao_base_id AND r.data_evento BETWEEN inicio AND fim
 UNION ALL
 SELECT f.id,NULL::uuid,'PRE_RESERVA'::text,(a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::date,
        (a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::time,(a.fim_evento AT TIME ZONE 'America/Sao_Paulo')::time,
        a.empresa_id,a.estabelecimento_id,f.configuracao_agenda_id,a.salao_id
 FROM pre_reserva_recebimentos p
 JOIN pre_reserva_aceites a ON (a.empresa_id,a.fechamento_id,a.sequencia)=(p.empresa_id,p.fechamento_id,p.aceite_sequencia)
 JOIN fechamentos f ON f.id=p.fechamento_id
 WHERE (a.empresa_id=emp OR a.empresa_id IS NULL) AND (uni IS NULL OR a.estabelecimento_id IS NULL OR a.estabelecimento_id=uni)
   AND p.garantia_ate > statement_timestamp() AND p.encerramento IS NULL
   AND f.status NOT IN ('CANCELADO','RECUSADO','EXPIRADO') AND NOT kidmais019_ocupa(f.id)
   AND (a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN inicio AND fim;
END $$;

  -- Os quatro corpos devolvidos têm de ser os da 062/133 (hash) e os predicados de novo IMMUTABLE e não STRICT.
  FOR item IN SELECT * FROM (VALUES
      ('kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)', '4688c181e17c27d9de09a8ab69655fc524d50d43e1c7079ec1b76b26119003bd'),
      ('kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)', 'ea837a721bd9e81d6c33287eaafb563ff34d5ed145985d729a9b274a9428cb69'),
      ('kidmais062_unidade_fechamento()', '74234c8c852ef3170d414c838420406bba02fa412ecdc7cd7c70607729dacf74'),
      ('kidmais133_ocupacoes_escopo(date,date,uuid,uuid)', '69e124cd3e763990eb8e5ca54e688c3944158e15543583276db61c4c285f3baa')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '139 rollback: o corpo devolvido de % não é o da 062/133', item.assinatura;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid IN ('public.kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)'::regprocedure,
               'public.kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)'::regprocedure) AND (p.provolatile <> 'i' OR p.proisstrict)) THEN
    RAISE EXCEPTION '139 rollback: predicados devolvidos sem IMMUTABLE ou com STRICT';
  END IF;
  DROP TABLE public.empresa_unidades_regime;
  DROP FUNCTION public.kidmais139_regime_guarda();
  DROP FUNCTION public.kidmais139_em_regime(uuid);
END $down$;
COMMIT;
