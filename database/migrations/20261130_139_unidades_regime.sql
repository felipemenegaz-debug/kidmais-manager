-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 139: regime de várias unidades por empresa (U2a, ATIVAÇÃO FECHADA)
-- Arquivo: 20261130_139_unidades_regime.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: orquestracao/loop/unidades-u2-20261130/u2a-plano-tecnico.md (r2 + "Astra r2 e critérios obrigatórios"). Exige, no
-- registro, a 138 (só ordem). A unidade principal continua gravada como unidade NULA; uma linha em empresa_unidades_regime
-- muda o sentido do nulo SÓ naquela empresa: nulo passa a ser "a principal", que não conflita com a unidade B.
-- Nesta fatia ninguém grava no regime: a guarda por instrução recusa INSERT, UPDATE, DELETE e TRUNCATE (inclusive sem linhas).
-- Com a tabela vazia, as quatro funções substituídas devolvem exatamente o que devolviam (inércia, provada no PG descartável).
--
-- O que cria:
--   1. a tabela empresa_unidades_regime (PK kidmais_139_pk, FKs para empresas, estabelecimentos e usuarios_administrativos);
--   2. a função kidmais139_regime_guarda() e o gatilho por instrução kidmais_139_guarda (BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE);
--   3. a função kidmais139_em_regime(uuid) (sql STABLE).
-- O que substitui (CREATE OR REPLACE, mesma assinatura e mesmo dono):
--   4. kidmais062_mesmo_recurso e kidmais062_bloqueio_aplica (IMMUTABLE → STABLE: passam a ler o regime);
--   5. kidmais062_unidade_fechamento(): o autopreenchimento da unidade única fica desligado no regime;
--   6. kidmais133_ocupacoes_escopo: pós-filtro por kidmais062_mesmo_recurso nos três SELECT com empresa (ramo global intacto).
-- Não muda kidmais094_conflito_ocupacao (108; chama os predicados pelo nome), a 094, a 114 nem o manifesto da Festa.
-- Sem GRANT: como na 134, 135 e 138, quem aplica é o dono e é o papel do app.
--
-- Rollback: database/rollback/20261130_139_unidades_regime_down.sql (antes do down da 133; só sem tentativa ativa e sem linha).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;

DO $$
DECLARE item record;
BEGIN
  IF to_regclass('public.empresa_unidades_liberacao') IS NULL OR to_regprocedure('public.kidmais_138_guarda()') IS NULL THEN
    RAISE EXCEPTION '139: pré-requisito ausente (a 138)';
  END IF;
  IF to_regclass('public.empresas') IS NULL OR to_regclass('public.estabelecimentos') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL
     OR to_regclass('public.kidmais_043_estabelecimentos_empresa_id_uk') IS NULL THEN
    RAISE EXCEPTION '139: pré-requisito ausente (empresas, estabelecimentos com kidmais_043_estabelecimentos_empresa_id_uk, usuarios_administrativos)';
  END IF;
  -- Os quatro corpos substituídos e a 094 exatamente como a 133 os deixou (sha256 do pg_get_functiondef sem CR).
  FOR item IN SELECT * FROM (VALUES
      ('kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)', '4688c181e17c27d9de09a8ab69655fc524d50d43e1c7079ec1b76b26119003bd'),
      ('kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)', 'ea837a721bd9e81d6c33287eaafb563ff34d5ed145985d729a9b274a9428cb69'),
      ('kidmais062_unidade_fechamento()', '74234c8c852ef3170d414c838420406bba02fa412ecdc7cd7c70607729dacf74'),
      ('kidmais133_ocupacoes_escopo(date,date,uuid,uuid)', '69e124cd3e763990eb8e5ca54e688c3944158e15543583276db61c4c285f3baa'),
      ('kidmais094_ocupacoes(date,date)', '2fd9540c61c1d30bd64e53e912b90799e3cd6ab48d38f04ea82efe3f21385646')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '139: definição divergente ou ausente da função % (esperada a da 062/133/094)', item.assinatura;
    END IF;
  END LOOP;
  IF to_regclass('public.empresa_unidades_regime') IS NOT NULL OR to_regprocedure('public.kidmais139_regime_guarda()') IS NOT NULL
     OR to_regprocedure('public.kidmais139_em_regime(uuid)') IS NOT NULL OR to_regclass('public.kidmais_139_pk') IS NOT NULL THEN
    RAISE EXCEPTION '139: já existe (empresa_unidades_regime, kidmais139_regime_guarda(), kidmais139_em_regime(uuid) ou o nome kidmais_139_pk)';
  END IF;
END $$;

-- 1. Regime: uma linha por empresa adotada, com a principal (gravada como unidade nula) e a unidade B.
CREATE TABLE empresa_unidades_regime (
  empresa_id uuid CONSTRAINT kidmais_139_pk PRIMARY KEY
    CONSTRAINT kidmais_139_empresa_fk REFERENCES empresas (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  principal_id uuid NOT NULL,
  b_id uuid NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  criado_por uuid NOT NULL CONSTRAINT kidmais_139_ator_fk REFERENCES usuarios_administrativos (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  motivo text NOT NULL,
  CONSTRAINT kidmais_139_principal_fk FOREIGN KEY (empresa_id, principal_id) REFERENCES estabelecimentos (empresa_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT kidmais_139_b_fk FOREIGN KEY (empresa_id, b_id) REFERENCES estabelecimentos (empresa_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT kidmais_139_unidades_ck CHECK (b_id <> principal_id)
);
COMMENT ON TABLE empresa_unidades_regime IS '139: regime de várias unidades (linha = a unidade nula da empresa passa a ser a principal). Ativação fechada na U2a: a guarda recusa toda escrita.';

-- 2. Guarda por instrução: recusa também comandos que não atingem linha nenhuma ("ativação fechada" literal).
CREATE FUNCTION kidmais139_regime_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '139: regime de unidades fechado nesta versão (% recusado)', TG_OP;
END $$;
CREATE TRIGGER kidmais_139_guarda BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON empresa_unidades_regime
  FOR EACH STATEMENT EXECUTE FUNCTION kidmais139_regime_guarda();

-- 3. A empresa está no regime? Nunca nulo (empresa nula = falso).
CREATE FUNCTION public.kidmais139_em_regime(p uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT p IS NOT NULL AND EXISTS (SELECT 1 FROM public.empresa_unidades_regime r WHERE r.empresa_id = p);
$$;

-- 4. Predicados. Fora do regime: o mesmo valor da 062 em toda entrada. No regime: nulo × B não conflita (nulo = principal).
CREATE OR REPLACE FUNCTION public.kidmais062_mesmo_recurso(e1 uuid, u1 uuid, e2 uuid, u2 uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN e1 IS NOT NULL AND e2 IS NOT NULL AND e1<>e2 THEN false
             WHEN u1 IS NOT NULL AND u2 IS NOT NULL THEN u1=u2
             WHEN u1 IS NULL AND u2 IS NULL THEN true
             WHEN e1 IS NOT NULL AND e1 IS NOT DISTINCT FROM e2 THEN NOT public.kidmais139_em_regime(e1)
             ELSE true END;
$$;

CREATE OR REPLACE FUNCTION public.kidmais062_bloqueio_aplica(be uuid, bu uuid, e uuid, u uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT be IS NULL OR e IS NULL OR (be=e AND (bu IS NULL OR (u IS NOT NULL AND bu=u) OR (u IS NULL AND NOT public.kidmais139_em_regime(e))));
$$;

-- 5. Unidade do fechamento: igual à 062, salvo o autopreenchimento, desligado no regime (nulo = principal).
CREATE OR REPLACE FUNCTION public.kidmais062_unidade_fechamento() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE unica uuid; n int;
BEGIN
 IF TG_OP='UPDATE' AND OLD.estabelecimento_id IS NOT NULL AND NEW.estabelecimento_id IS DISTINCT FROM OLD.estabelecimento_id THEN
  RAISE EXCEPTION '062: a unidade da contratação não muda; troca de unidade exige nova contratação' USING ERRCODE='23514'; END IF;
 IF NEW.estabelecimento_id IS NULL AND NEW.empresa_id IS NOT NULL AND TG_OP='INSERT' AND NOT public.kidmais139_em_regime(NEW.empresa_id) THEN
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

-- 6. Ocupações por empresa: o pré-filtro da 133 (índice por empresa) e, depois, o MESMO predicado de recurso da 094 filtrada.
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
END $$;

COMMIT;
