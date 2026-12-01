-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 143: minutos "depois" do ajuste do início da festa (H-2)
-- Arquivo: 20261130_143_ajuste_inicio_depois.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Agenda ajuste do inicio H-2 plano 20261130" (r2, cortes 1 e 2, D-H2-1..9 aceitos por Felipe em 30/11/2026).
-- Número 143 (não 141): a faixa 138–142 está reservada pelo plano de várias unidades. Antecessora no registro: 136. Exige a 005.
--
-- Por quê: na H-1 o buffet escolhe um valor só, que vale para antes E depois do início original. Com a H-2 (D-H2-1, opção A)
-- tolerancia_inicio_minutos passa a ser "minutos antes" e a coluna nova guarda "minutos depois" (ex.: 0 antes e 60 depois).
--
-- O que muda: configuracao_agenda ganha tolerancia_inicio_depois_minutos smallint NULL, sem default (NULL = igual ao antes; nenhuma
-- linha muda e nada é recalculado: o código lê coalesce(depois, antes)) e duas restrições já validadas, com nome próprio, que
-- espelham os CHECKs da 005 para o "depois". Os três CHECKs da 005 não são tocados (a integridade da 107 segue PASS). Sem gatilho,
-- sem índice, sem função. O código tolera a coluna ausente (leitura por to_jsonb; sem ela, "depois" diferente do "antes" é recusado).
--
-- Trava: o ADD COLUMN pega ACCESS EXCLUSIVE em configuracao_agenda e o registro segura até o COMMIT (precheck, migration, postcheck
-- e evidência numa transação): aplicar fora do horário de uso.
--
-- Rollback: database/rollback/20261130_143_ajuste_inicio_depois_down.sql (descarta os "depois" gravados; só sem tentativa ativa).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.configuracao_agenda') IS NULL OR (
       SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.configuracao_agenda'::regclass
          AND attname IN ('tolerancia_inicio_minutos', 'passo_inicio_minutos') AND NOT attisdropped) <> 2 THEN
    RAISE EXCEPTION '143: exige a 005';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.configuracao_agenda'::regclass AND attname = 'tolerancia_inicio_depois_minutos' AND NOT attisdropped) THEN
    RAISE EXCEPTION '143: configuracao_agenda.tolerancia_inicio_depois_minutos já existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais\_143\_%') THEN
    RAISE EXCEPTION '143: restrição kidmais_143_* já existe';
  END IF;
END $$;

ALTER TABLE configuracao_agenda ADD COLUMN tolerancia_inicio_depois_minutos smallint;
ALTER TABLE configuracao_agenda ADD CONSTRAINT kidmais_143_tolerancia_depois
  CHECK (tolerancia_inicio_depois_minutos IS NULL OR tolerancia_inicio_depois_minutos BETWEEN 0 AND 180);
ALTER TABLE configuracao_agenda ADD CONSTRAINT kidmais_143_tolerancia_depois_passo
  CHECK (tolerancia_inicio_depois_minutos IS NULL OR tolerancia_inicio_depois_minutos = 0 OR mod(tolerancia_inicio_depois_minutos, passo_inicio_minutos) = 0);
COMMENT ON COLUMN configuracao_agenda.tolerancia_inicio_depois_minutos IS '143 (H-2): até quantos minutos DEPOIS do início padrão a família pode começar. NULL = igual a tolerancia_inicio_minutos (que passa a ser os minutos ANTES).';

COMMIT;
