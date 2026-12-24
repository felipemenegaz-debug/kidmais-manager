-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 182: horário da vaga da equipe em minuto cheio
-- Arquivo: 20261224_182_equipe_vaga_minuto_exato.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Fatia B1b-2 da tela B (24/12/2026). Decisão de Felipe: o horário da vaga é sempre de minuto exato. Duas vagas com horários
-- que diferem só em segundos ou microssegundos (22:00:00 e 22:00:00.000001) contavam como o mesmo turno no agrupamento da
-- chamada (o hash dos termos usa o horário com milissegundos) e o reabrir da espera podia reemitir o convite da noite a quem tem
-- 17 anos. O painel só grava horas HH:MM, então nenhuma vaga criada pelo sistema muda; este CHECK fecha a porta para gravação
-- por fora. Número reservado nos relatos em 24/12/2026 02:40Z. Exige a 167.
--
-- Acrescenta SÓ um CHECK validado em festa_vagas (kidmais182_vagas_minuto_check). Nenhuma coluna, índice, gatilho ou linha muda.
-- Recusa (sem corrigir nada) se houver vaga fora do minuto cheio: corrigir é decisão de Felipe.
-- extract(epoch FROM timestamptz) não depende do fuso da sessão, então o CHECK vale igual em qualquer TimeZone.
--
-- O código não depende da 182: sem ela, duas vagas só formam o mesmo turno com início e fim iguais até o microssegundo
-- (inicio_us e fim_us em COLUNAS_VAGA); horários que diferem só em segundos ou microssegundos ficam em grupos separados.
--
-- Rollback: database/rollback/20261224_182_equipe_vaga_minuto_exato_down.sql (só remove o CHECK; nenhum dado depende dele).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.festa_vagas') IS NULL THEN
    RAISE EXCEPTION '182: exige a 167';
  END IF;
END $$;

LOCK TABLE public.festa_vagas IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  fora bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais182\_%') THEN
    RAISE EXCEPTION '182: já aplicada';
  END IF;
  SELECT count(*) INTO fora FROM public.festa_vagas
    WHERE mod((extract(epoch FROM inicio) * 1000000)::bigint, 60000000) <> 0 OR mod((extract(epoch FROM fim) * 1000000)::bigint, 60000000) <> 0;
  IF fora > 0 THEN
    RAISE EXCEPTION '182: % vaga(s) com horário fora do minuto cheio', fora;
  END IF;
END $$;

ALTER TABLE public.festa_vagas
  ADD CONSTRAINT kidmais182_vagas_minuto_check CHECK (
    mod((extract(epoch FROM inicio) * 1000000)::bigint, 60000000) = 0
    AND mod((extract(epoch FROM fim) * 1000000)::bigint, 60000000) = 0);

COMMIT;
