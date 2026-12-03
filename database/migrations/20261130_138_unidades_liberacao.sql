-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 138: liberação de unidades por empresa, gravada só pelo painel do desenvolvedor
-- Arquivo: 20261130_138_unidades_liberacao.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: orquestracao/loop/unidades-u1-20261130/plano-tecnico-simples.md (U1 simplificada, §2 e §10). Exige, no registro,
-- a 136 (só ordem: nenhum objeto da 136 é usado aqui).
--
-- O que cria (todos os objetos):
--   1. a tabela empresa_unidades_liberacao (uma linha por empresa; a PK kidmais_138_pk e as restrições vêm com ela);
--   2. a função kidmais_138_guarda();
--   3. o gatilho kidmais_138_guarda_linha (BEFORE INSERT OR UPDATE OR DELETE, por linha);
--   4. o gatilho kidmais_138_guarda_truncate (BEFORE TRUNCATE, por comando).
-- Não altera tabela existente nem função existente, e não insere linha: empresa sem linha = sem liberação.
-- Revogar é UPDATE com pode_criar = false; a linha nunca é apagada. O histórico é a auditoria do painel
-- (EMPRESA_UNIDADES_LIBERADAS / EMPRESA_UNIDADES_REVOGADAS). O código funciona sem a tabela (to_regclass a cada leitura).
-- Sem GRANT: como na 134 e na 135, quem aplica é o dono e é o papel do app.
--
-- Rollback: database/rollback/20261130_138_unidades_liberacao_down.sql (só sem tentativa ativa no registro e sem linha).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.empresas') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL
     OR to_regclass('public.estabelecimentos') IS NULL THEN
    RAISE EXCEPTION '138: pré-requisito ausente (empresas, usuarios_administrativos, estabelecimentos)';
  END IF;
  IF to_regclass('public.empresa_unidades_liberacao') IS NOT NULL OR to_regprocedure('public.kidmais_138_guarda()') IS NOT NULL
     OR to_regclass('public.kidmais_138_pk') IS NOT NULL THEN
    RAISE EXCEPTION '138: já existe (empresa_unidades_liberacao, kidmais_138_guarda() ou o nome kidmais_138_pk)';
  END IF;
END $$;

CREATE TABLE empresa_unidades_liberacao (
  empresa_id uuid CONSTRAINT kidmais_138_pk PRIMARY KEY
    CONSTRAINT kidmais_138_empresa_fk REFERENCES empresas (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  pode_criar boolean NOT NULL,
  unidades_autorizadas integer NOT NULL CONSTRAINT kidmais_138_unidades_ck CHECK (unidades_autorizadas >= 1),
  revisao integer NOT NULL CONSTRAINT kidmais_138_revisao_ck CHECK (revisao >= 1),
  atualizado_por uuid NOT NULL CONSTRAINT kidmais_138_ator_fk REFERENCES usuarios_administrativos (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Aparar: as MESMAS bordas do trim() do JavaScript (lib/assinatura/unidades-motivo.ts, APARAR_MOTIVO), não só o espaço do
  -- btrim; medida em pontos de código (char_length), como o serviço. Até 250 pontos (no máximo 500 unidades UTF-16): o motivo
  -- cabe inteiro na justificativa da auditoria do painel, que corta acima de 500 unidades.
  motivo text NOT NULL CONSTRAINT kidmais_138_motivo_ck
    CHECK (char_length(regexp_replace(motivo, '^[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+|[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+$', '', 'g')) BETWEEN 5 AND 250)
);
COMMENT ON TABLE empresa_unidades_liberacao IS '138: liberação de unidades por empresa, gravada só pelo painel do desenvolvedor (sem linha = sem liberação). A troca é auditada.';

CREATE FUNCTION kidmais_138_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION '138: liberação não se apaga';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.revisao <> 1 THEN
    RAISE EXCEPTION '138: nasce na revisão 1';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.empresa_id <> OLD.empresa_id OR NEW.revisao <> OLD.revisao + 1) THEN
    RAISE EXCEPTION '138: revisão deve avançar 1';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER kidmais_138_guarda_linha BEFORE INSERT OR UPDATE OR DELETE ON empresa_unidades_liberacao
  FOR EACH ROW EXECUTE FUNCTION kidmais_138_guarda();
CREATE TRIGGER kidmais_138_guarda_truncate BEFORE TRUNCATE ON empresa_unidades_liberacao
  FOR EACH STATEMENT EXECUTE FUNCTION kidmais_138_guarda();

COMMIT;
