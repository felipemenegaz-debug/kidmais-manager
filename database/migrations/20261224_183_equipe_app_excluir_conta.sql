-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 183: excluir a própria conta no aplicativo do freelancer (M02-F5b, melhoria 4)
-- Arquivo: 20261224_183_equipe_app_excluir_conta.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Regras aprovadas por Felipe em 24/12/2026 (vault "Proposta excluir conta do freelancer 20261224"). Número reservado nos relatos em
-- 24/12/2026. Exige a 171 e a 181 (convite encerrado pela própria pessoa grava a origem SESSAO_APP); segue a 182 no registro.
--
-- A linha de equipe_pessoas fica, porque vínculos, sessões, eventos e contestações apontam para ela; os dados pessoais saem.
--   1. equipe_pessoas: cpf, nome, email, telefone e nascimento passam a aceitar nulo, e só a conta excluída pode tê-los nulos (CHECK
--      kidmais183_pessoas_exclusao_check: ou a conta está inteira, ou está excluída e sem nenhum dado pessoal). Colunas novas:
--      excluida_em (quando) e menor_na_exclusao (se tinha menos de 18 anos ao excluir; sem data).
--   2. equipe_app_links: o motivo do fim ganha EXCLUSAO_A_PEDIDO (vínculos e sessões já tinham, desde a 171).
--   3. equipe_app_eventos: tipos novos CONTA_EXCLUIDA (da pessoa), REMOCAO_PEDIDA (o pedido ao buffet para remover o
--      cadastro) e EXCLUSAO_RECUSADA (data de nascimento errada; é por ele que se contam as 10 tentativas por dia).
-- Os dois CHECKs trocados são MAIS LARGOS que os da 171, e toda linha existente continua válida (validada no próprio ADD). Nenhuma linha
-- muda; nenhuma função, gatilho ou índice muda. Os demais CHECKs da 171 seguem valendo para a conta inteira (com nulo, passam).
--
-- O código roda com e sem a 183: sem ela, o Perfil mantém o pedido por e-mail e o comando de excluir responde 503.
--
-- Rollback: database/rollback/20261224_183_equipe_app_excluir_conta_down.sql (recusa se alguma conta já foi excluída).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.equipe_pessoas') IS NULL OR to_regclass('public.equipe_app_links') IS NULL OR to_regclass('public.equipe_app_eventos') IS NULL THEN
    RAISE EXCEPTION '183: exige a 171';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.festa_equipe_convite_eventos') AND conname = 'kidmais181_eventos_origem_check' AND convalidated) THEN
    RAISE EXCEPTION '183: exige a 181';
  END IF;
END $$;

-- Mesma ordem de travas do código: links → pessoa → eventos.
LOCK TABLE public.equipe_app_links, public.equipe_pessoas, public.equipe_app_eventos IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais183\_%')
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.equipe_pessoas'::regclass AND attname IN ('excluida_em', 'menor_na_exclusao') AND NOT attisdropped) THEN
    RAISE EXCEPTION '183: já aplicada';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE contype = 'c' AND convalidated
        AND ((conrelid = 'public.equipe_app_links'::regclass AND conname = 'kidmais171_links_motivo_check')
          OR (conrelid = 'public.equipe_app_eventos'::regclass AND conname = 'kidmais171_eventos_tipo_check'))) <> 2 THEN
    RAISE EXCEPTION '183: CHECKs da 171 ausentes';
  END IF;
END $$;

ALTER TABLE public.equipe_pessoas
  ALTER COLUMN cpf DROP NOT NULL,
  ALTER COLUMN nome DROP NOT NULL,
  ALTER COLUMN email DROP NOT NULL,
  ALTER COLUMN telefone DROP NOT NULL,
  ALTER COLUMN nascimento DROP NOT NULL,
  ADD COLUMN excluida_em timestamptz,
  ADD COLUMN menor_na_exclusao boolean,
  ADD CONSTRAINT kidmais183_pessoas_exclusao_check CHECK (CASE WHEN excluida_em IS NULL
    THEN cpf IS NOT NULL AND nome IS NOT NULL AND email IS NOT NULL AND telefone IS NOT NULL AND nascimento IS NOT NULL AND menor_na_exclusao IS NULL
    ELSE cpf IS NULL AND nome IS NULL AND email IS NULL AND telefone IS NULL AND nascimento IS NULL AND responsavel_nome IS NULL
      AND responsavel_telefone IS NULL AND responsavel_autorizou_em IS NULL AND menor_na_exclusao IS NOT NULL AND excluida_em >= criado_em END);

ALTER TABLE public.equipe_app_links
  DROP CONSTRAINT kidmais171_links_motivo_check,
  ADD CONSTRAINT kidmais183_links_motivo_check CHECK (motivo_fim IN ('REEMITIDO', 'ENCERRADO_PELO_BUFFET', 'PROFISSIONAL_INATIVADO', 'EXCLUSAO_A_PEDIDO'));

ALTER TABLE public.equipe_app_eventos
  DROP CONSTRAINT kidmais171_eventos_tipo_check,
  ADD CONSTRAINT kidmais183_eventos_tipo_check CHECK (tipo IN ('LINK_EMITIDO', 'LINK_ENCERRADO', 'LINK_ATIVADO', 'CADASTRO_CRIADO', 'VINCULO_CRIADO',
    'VINCULO_ENCERRADO', 'SESSAO_ENCERRADA', 'DADOS_ATUALIZADOS', 'CONTA_EXCLUIDA', 'REMOCAO_PEDIDA', 'EXCLUSAO_RECUSADA'));

COMMIT;
