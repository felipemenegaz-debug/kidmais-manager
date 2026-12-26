-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 185: evento da limpeza por prazo sem autor
-- Arquivo: 20261225_185_equipe_limpeza_sem_autor.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Limpeza por prazo dos dados dos profissionais (D-EF-8, aprovada por Felipe em 24/12/2026). Quem remove é a rotina, não uma pessoa, e
-- festa_equipe_eventos.usuario_id era obrigatória (167). Gravar o nome de alguém numa eliminação que essa pessoa não fez seria um
-- registro falso. Número reservado nos relatos em 25/12/2026 23:27Z. Exige a 167 e a 170.
--
-- Em festa_equipe_eventos: usuario_id passa a aceitar nulo e entra o CHECK kidmais185_eventos_autor_check, que só aceita nulo no evento da
-- limpeza por prazo (PRESTADOR_ATUALIZADO de um profissional, fora de festa, sem chave, com dados.remocao.origem = PRAZO). Todo o resto
-- continua exigindo autor. Nenhuma linha, índice, função ou gatilho muda; toda linha existente tem autor e continua válida.
--
-- O código roda com e sem a 185: sem ela a limpeza não apaga nada (EQUIPE_LIMPEZA_PRAZO=apagar só avisa no log); contar não precisa dela.
--
-- Rollback: database/rollback/20261225_185_equipe_limpeza_sem_autor_down.sql (recusa se já houver evento sem autor).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.festa_equipe_eventos') IS NULL THEN
    RAISE EXCEPTION '185: exige a 167';
  END IF;
END $$;

LOCK TABLE public.festa_equipe_eventos IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais185\_%') THEN
    RAISE EXCEPTION '185: já aplicada';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.festa_equipe_eventos'::regclass AND attname = 'usuario_id' AND attnotnull) THEN
    RAISE EXCEPTION '185: usuario_id de festa_equipe_eventos divergente da 167';
  END IF;
END $$;

ALTER TABLE public.festa_equipe_eventos
  ALTER COLUMN usuario_id DROP NOT NULL,
  ADD CONSTRAINT kidmais185_eventos_autor_check CHECK (usuario_id IS NOT NULL
    OR (tipo = 'PRESTADOR_ATUALIZADO' AND prestador_id IS NOT NULL AND festa_id IS NULL AND chave_idempotencia IS NULL
      AND (dados #>> '{remocao,origem}') IS NOT DISTINCT FROM 'PRAZO'));

COMMIT;
