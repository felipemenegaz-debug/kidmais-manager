-- 170 — Recibo da equipe sugerida (M02-F1c.2): o histórico da equipe da festa (festa_equipe_eventos, da 167) passa a aceitar o
-- tipo SUGESTAO_APLICADA, o recibo único de "Criar as vagas que faltam" pela regra do pacote (169).
-- PREPARADA, NÃO APLICADA. Plano: tarefa M02-F1c.2 (orquestracao/loop/m02-regra-equipe-20261219).
-- Por que precisa de migration: o CHECK kidmais167_eventos_tipo_check da 167 é lista fechada, e o recibo do lote existe mesmo
-- quando a pessoa cria zero vagas (sem vaga para pendurar um VAGA_CRIADA). O recibo guarda a chave de idempotência do lote; cada
-- vaga criada continua com o seu VAGA_CRIADA, sem chave.
-- O que muda: só esse CHECK, trocado com o MESMO nome e a lista da 167 mais SUGESTAO_APLICADA (mais largo: toda linha que já
-- existe continua válida; a validação percorre a tabela sob a trava). Nenhuma coluna, tabela, índice, função ou gatilho muda.
-- Trava festa_equipe_eventos em ACCESS EXCLUSIVE durante o ALTER (tabela da 167, pequena) até o COMMIT.
-- Exige a 167 e a 169. Antecessora no registro: 169. O código roda com e sem esta migration: sem ela, a sugestão aparece e o
-- botão de criar fica indisponível (o comando responde 503 antes de qualquer trava).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.festa_equipe_eventos') IS NULL OR to_regclass('public.festa_vagas') IS NULL THEN
    RAISE EXCEPTION '170 exige a 167';
  END IF;
  IF to_regclass('public.equipe_regras') IS NULL THEN
    RAISE EXCEPTION '170 exige a 169';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.festa_equipe_eventos'::regclass AND conname = 'kidmais167_eventos_tipo_check'
              AND pg_get_constraintdef(oid) LIKE '%SUGESTAO_APLICADA%') THEN
    RAISE EXCEPTION '170 já aplicada';
  END IF;
END $$;

ALTER TABLE public.festa_equipe_eventos
  DROP CONSTRAINT kidmais167_eventos_tipo_check,
  ADD CONSTRAINT kidmais167_eventos_tipo_check CHECK (tipo IN ('PRESTADOR_CRIADO', 'PRESTADOR_ATUALIZADO', 'VAGA_CRIADA', 'VAGA_ATUALIZADA',
    'VAGA_ENCERRADA', 'TITULAR_DESIGNADO', 'TITULAR_TROCADO', 'TITULAR_REMOVIDO', 'VALOR_CONFIRMADO', 'TURNO_REVISADO', 'EQUIPE_ENCERRADA_CANCELAMENTO',
    'EQUIPE_ENCERRADA_FESTA_REMOVIDA', 'SUGESTAO_APLICADA'));
COMMIT;
