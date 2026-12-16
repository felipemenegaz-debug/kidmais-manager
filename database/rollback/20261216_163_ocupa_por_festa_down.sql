-- Desfaz a 163: repõe, byte a byte, o corpo de kidmais019_ocupa(uuid) da 019 (20260915_019_festa_formalizacao.sql:44-50).
-- Recusa sem a confirmação explícita: rodar com  SET kidmais.rollback_163 = 'repor-ocupa-019';  na mesma sessão.
-- O código que aceita o conjunto 163 também aceita o 124: continua valendo depois deste arquivo.
--
-- SÓ PARA CLUSTER DESCARTÁVEL. Em staging e production não existe rota de desfazer pelo registro: num ambiente registrado, desfazer
-- é correção para a frente ou restauração (PITR); por isso este arquivo recusa enquanto a 163 tem tentativa ativa no registro.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;
DO $down$
DECLARE
  ocupa regprocedure := to_regprocedure('public.kidmais019_ocupa(uuid)');
  atual text;
BEGIN
  IF current_setting('kidmais.rollback_163', true) IS DISTINCT FROM 'repor-ocupa-019' THEN
    RAISE EXCEPTION '163 rollback: confirme com SET kidmais.rollback_163 = ''repor-ocupa-019''';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:163'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:163')) THEN
    RAISE EXCEPTION '163 rollback: a trava do registro da 163 está ocupada (aplicação em andamento); tente depois';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '163' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '163 rollback: a 163 tem tentativa ativa no registro; num ambiente registrado use correção para a frente ou restauração (PITR), não este arquivo';
    END IF;
  END IF;

  atual := (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = ocupa);
  IF atual IS NOT DISTINCT FROM '5ab176bb20ce2a4d9f407f71edd3a8996696bf7fb1eb7e0183312b42de03f67f' THEN
    RAISE NOTICE '163 rollback: kidmais019_ocupa(uuid) já tem o corpo da 019; nada a desfazer';
    RETURN;
  END IF;
  IF atual IS DISTINCT FROM 'a1c9649f72ec05c50a8788b427bdb13a895fbd821ed20d36255f8329b2e638e4' THEN
    RAISE EXCEPTION '163 rollback: REVISAR — kidmais019_ocupa(uuid) não tem o corpo da 163 (deriva); nada foi desfeito';
  END IF;

CREATE OR REPLACE FUNCTION public.kidmais019_ocupa(fid uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM fechamentos f WHERE f.id=fid AND f.status<>'CANCELADO'
 AND NOT EXISTS(SELECT 1 FROM contratos c WHERE c.fechamento_id=f.id AND c.status='CANCELADO')
 AND (f.status='CONFIRMADO' OR EXISTS(SELECT 1 FROM contratos c JOIN contrato_fluxos cf ON cf.contrato_id=c.id
 WHERE c.fechamento_id=f.id AND kidmais019_formalizacao(c.id,cf.versao_vigente_id))));
$$;

  IF to_regprocedure('public.kidmais019_ocupa(uuid)') IS DISTINCT FROM ocupa
     OR (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = ocupa)
       IS DISTINCT FROM '5ab176bb20ce2a4d9f407f71edd3a8996696bf7fb1eb7e0183312b42de03f67f' THEN
    RAISE EXCEPTION '163 rollback: o corpo reposto não confere com o da 019';
  END IF;
END $down$;
COMMIT;
