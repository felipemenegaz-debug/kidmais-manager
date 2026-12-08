-- Desfaz a 146 (reserva do horário ao liberar o contrato, F4a): apaga contrato_reservas_horario e contrato_reservas_controle
-- (com os gatilhos), as funções kidmais146_* e repõe os corpos de origem de kidmais094_ocupacoes(date,date) (o da 131) e de
-- kidmais133_ocupacoes_escopo(date,date,uuid,uuid) (o da 139), conferidos pelo hash no fim.
-- Recusa sem a confirmação explícita: rodar com  SET kidmais.rollback_146 = 'descartar-reservas';  na mesma sessão.
--
-- SÓ PARA CLUSTER DESCARTÁVEL. Em staging e production não existe rota de desfazer pelo registro (correção para a frente ou
-- PITR); por isso este arquivo recusa enquanto a 146 tem tentativa ativa no registro.
-- ORDEM 146 → 150 → 140 → 139 → 133: rode este down ANTES do da 150 (o down da 139 confere o hash da 133 da 139).
-- Recusa também com reserva aberta (encerramento nulo): antes, soltar pelo scripts/contratos/soltar-reservas.cjs (volta do web);
-- reserva encerrada é histórico e some com a tabela.
BEGIN;
SET LOCAL transaction_isolation = 'read committed';
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;
SET LOCAL row_security = off;
DO $down$
DECLARE
  h094 text; h133 text; tem_tabelas boolean; tem_funcoes boolean;
BEGIN
  IF current_setting('kidmais.rollback_146', true) IS DISTINCT FROM 'descartar-reservas' THEN
    RAISE EXCEPTION '146 rollback: confirme com SET kidmais.rollback_146 = ''descartar-reservas'' (as reservas de horário e o histórico delas somem)';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:146'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:146')) THEN
    RAISE EXCEPTION '146 rollback: a trava do registro da 146 está ocupada (aplicação em andamento); tente depois';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '146' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '146 rollback: a 146 tem tentativa ativa no registro; num ambiente registrado use correção para a frente ou restauração (PITR), não este arquivo';
    END IF;
  END IF;
  h094 := (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('public.kidmais094_ocupacoes(date,date)'));
  h133 := (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('public.kidmais133_ocupacoes_escopo(date,date,uuid,uuid)'));
  tem_tabelas := to_regclass('public.contrato_reservas_horario') IS NOT NULL OR to_regclass('public.contrato_reservas_controle') IS NOT NULL;
  tem_funcoes := EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'kidmais146\_%');
  IF h094 IS NOT DISTINCT FROM '2fd9540c61c1d30bd64e53e912b90799e3cd6ab48d38f04ea82efe3f21385646'
     AND h133 IS NOT DISTINCT FROM 'd164f7447f337558a3e4b8974fc5fbb65ad4c438c9d86cb317f09d75828c51d5'
     AND NOT tem_tabelas AND NOT tem_funcoes THEN
    RAISE NOTICE '146 rollback: os corpos já são os de origem (131 e 139) e nada da 146 existe; nada a desfazer';
    RETURN;
  END IF;
  -- Só desfaz o estado completo da 146; mistura ou deriva = REVISAR, sem alteração.
  IF h094 IS DISTINCT FROM '42163a904d0684ed1b2981516a43720a5870fea0ae63dded499120458e8dee66'
     OR h133 IS DISTINCT FROM '5b93ea75690302e4b28a8be60a2ccbcdd7c8573f80358e3943bf060520d5af01'
     OR to_regclass('public.contrato_reservas_horario') IS NULL OR to_regclass('public.contrato_reservas_controle') IS NULL THEN
    RAISE EXCEPTION '146 rollback: REVISAR — estado parcial ou com deriva (094=%, 133=%, tabelas=%); nada alterado', h094, h133, tem_tabelas;
  END IF;
  -- Trava as duas tabelas da 146 e a pré-reserva (nenhuma reserva nova e nenhum sinal novo até o COMMIT).
  LOCK TABLE public.contrato_reservas_horario IN ACCESS EXCLUSIVE MODE;
  LOCK TABLE public.contrato_reservas_controle IN ACCESS EXCLUSIVE MODE;
  LOCK TABLE public.pre_reserva_recebimentos IN SHARE UPDATE EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.contrato_reservas_horario WHERE encerramento IS NULL) THEN
    RAISE EXCEPTION '146 rollback: há reserva aberta; solte antes com scripts/contratos/soltar-reservas.cjs (nada alterado)';
  END IF;
END $down$;

-- Some só o que a 146 criou (sem CASCADE: dependência inesperada aborta tudo).
DROP TABLE IF EXISTS public.contrato_reservas_horario;
DROP TABLE IF EXISTS public.contrato_reservas_controle;
DROP FUNCTION IF EXISTS public.kidmais146_reserva_gravar();
DROP FUNCTION IF EXISTS public.kidmais146_conferir_sucessao();
DROP FUNCTION IF EXISTS public.kidmais146_suceder(uuid, text, timestamptz, uuid, uuid, date, time, time, uuid, uuid, uuid, timestamptz);
DROP FUNCTION IF EXISTS public.kidmais146_destino_reservavel(uuid, date, time, time, uuid, uuid, uuid, uuid);

-- Corpo de origem da 094 (o da 131), texto de pg_get_functiondef.
CREATE OR REPLACE FUNCTION public.kidmais094_ocupacoes(inicio date, fim date)
 RETURNS TABLE(fechamento_id uuid, revisao_id uuid, origem text, data date, horario_inicio time without time zone, horario_fim time without time zone, empresa_id uuid, estabelecimento_id uuid, configuracao_agenda_id uuid, salao_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
 SELECT f.id,NULL::uuid,'CONFIRMADA'::text,f.data_evento,f.horario_inicio,f.horario_fim,f.empresa_id,f.estabelecimento_id,f.configuracao_agenda_id,f.salao_id
 FROM fechamentos f WHERE kidmais019_ocupa(f.id) AND NOT kidmais061_historico_passado(f.id) AND f.data_evento BETWEEN inicio AND fim
 UNION ALL SELECT r.fechamento_id,r.id,'REVISAO_DESTINO'::text,r.data_evento,r.horario_inicio,r.horario_fim,f.empresa_id,f.estabelecimento_id,r.configuracao_agenda_id,COALESCE(r.salao_id,f.salao_id)
 FROM fechamento_revisoes r JOIN fechamentos f ON f.id=r.fechamento_id JOIN contrato_fluxos cf ON cf.contrato_id=r.contrato_id
 WHERE kidmais019_ocupa(r.fechamento_id) AND r.estado IN ('EM_ELABORACAO','CONGELADA')
 AND r.hold_destino_adquirido_em IS NOT NULL AND cf.versao_em_preparacao_id=r.contrato_versao_id
 AND cf.versao_vigente_id=r.versao_base_id AND r.data_evento BETWEEN inicio AND fim
 UNION ALL
 SELECT f.id,NULL::uuid,'PRE_RESERVA'::text,(a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::date,
        (a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::time,(a.fim_evento AT TIME ZONE 'America/Sao_Paulo')::time,
        a.empresa_id,a.estabelecimento_id,f.configuracao_agenda_id,a.salao_id
 FROM pre_reserva_recebimentos p
 JOIN pre_reserva_aceites a ON (a.empresa_id,a.fechamento_id,a.sequencia)=(p.empresa_id,p.fechamento_id,p.aceite_sequencia)
 JOIN fechamentos f ON f.id=p.fechamento_id
 WHERE p.garantia_ate > statement_timestamp() AND p.encerramento IS NULL
   AND f.status NOT IN ('CANCELADO','RECUSADO','EXPIRADO') AND NOT kidmais019_ocupa(f.id)
   AND (a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN inicio AND fim;
$function$

;

-- Corpo de origem da 133 (o da 139), texto de pg_get_functiondef.
CREATE OR REPLACE FUNCTION public.kidmais133_ocupacoes_escopo(inicio date, fim date, emp uuid, uni uuid)
 RETURNS TABLE(fechamento_id uuid, revisao_id uuid, origem text, data date, horario_inicio time without time zone, horario_fim time without time zone, empresa_id uuid, estabelecimento_id uuid, configuracao_agenda_id uuid, salao_id uuid)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
   AND kidmais062_mesmo_recurso(emp,uni,f.empresa_id,f.estabelecimento_id)
   AND f.data_evento BETWEEN inicio AND fim AND kidmais019_ocupa(f.id) AND NOT kidmais061_historico_passado(f.id)
 UNION ALL SELECT r.fechamento_id,r.id,'REVISAO_DESTINO'::text,r.data_evento,r.horario_inicio,r.horario_fim,f.empresa_id,f.estabelecimento_id,r.configuracao_agenda_id,COALESCE(r.salao_id,f.salao_id)
 FROM fechamento_revisoes r JOIN fechamentos f ON f.id=r.fechamento_id JOIN contrato_fluxos cf ON cf.contrato_id=r.contrato_id
 WHERE (f.empresa_id=emp OR f.empresa_id IS NULL) AND (uni IS NULL OR f.estabelecimento_id IS NULL OR f.estabelecimento_id=uni)
   AND kidmais062_mesmo_recurso(emp,uni,f.empresa_id,f.estabelecimento_id)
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
   AND kidmais062_mesmo_recurso(emp,uni,a.empresa_id,a.estabelecimento_id)
   AND p.garantia_ate > statement_timestamp() AND p.encerramento IS NULL
   AND f.status NOT IN ('CANCELADO','RECUSADO','EXPIRADO') AND NOT kidmais019_ocupa(f.id)
   AND (a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN inicio AND fim;
END $function$

;

DO $fim$
DECLARE item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
      ('kidmais094_ocupacoes(date,date)', '2fd9540c61c1d30bd64e53e912b90799e3cd6ab48d38f04ea82efe3f21385646'),
      ('kidmais133_ocupacoes_escopo(date,date,uuid,uuid)', 'd164f7447f337558a3e4b8974fc5fbb65ad4c438c9d86cb317f09d75828c51d5')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '146 rollback: o corpo reposto de % não confere com o de origem', item.assinatura;
    END IF;
  END LOOP;
  IF to_regclass('public.contrato_reservas_horario') IS NOT NULL OR to_regclass('public.contrato_reservas_controle') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'kidmais146\_%') THEN
    RAISE EXCEPTION '146 rollback: sobrou objeto da 146';
  END IF;
END $fim$;
COMMIT;
