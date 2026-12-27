-- Volta da 183 para a anterior: devolve os dois CHECKs da 171 (mesmos nomes e definições), tira as duas colunas e o CHECK da exclusão e
-- volta a exigir os dados da conta. Somente antes do uso: recusa se alguma conta já foi excluída ou se há link, evento ou pedido de
-- remoção gravado pela exclusão (os dados não voltam; aí a volta é restauração, PITR).
-- Privilégios de quem roda: posse de equipe_pessoas, equipe_app_links e equipe_app_eventos, e SELECT em operacao_migration_tentativas (129).
-- Confirmação: SET kidmais.rollback_183 = 'remover-exclusao-sem-uso';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;
SET LOCAL "DateStyle" = 'ISO, MDY';
SET LOCAL "IntervalStyle" = 'postgres';
SET LOCAL "TimeZone" = 'UTC';

DO $$
BEGIN
  IF current_setting('kidmais.rollback_183', true) IS DISTINCT FROM 'remover-exclusao-sem-uso' THEN
    RAISE EXCEPTION '183 rollback: confirme com SET kidmais.rollback_183 = ''remover-exclusao-sem-uso''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '183 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:183'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:183')) THEN
    RAISE EXCEPTION '183 rollback: o registro de migrations está usando a 183 agora';
  END IF;
  IF to_regclass('public.equipe_pessoas') IS NULL OR to_regclass('public.equipe_app_links') IS NULL OR to_regclass('public.equipe_app_eventos') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.equipe_pessoas') AND conname = 'kidmais183_pessoas_exclusao_check') THEN
    RAISE EXCEPTION '183 rollback: a 183 não está aplicada';
  END IF;
END $$;

LOCK TABLE public.equipe_app_links, public.equipe_pessoas, public.equipe_app_eventos IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  -- Só tira o que a 183 deixou: restrição trocada, não validada ou de migration posterior nestas tabelas recusa sem remover nada.
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_pessoas'::regclass AND contype <> 'n')
     IS DISTINCT FROM '11848d8d045c3d0d995f73c36113b317fe269fdc95590f4de1557ce9a7e1c902'
     OR (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_app_links'::regclass AND contype <> 'n')
     IS DISTINCT FROM '203523971a4741a8527b70894e179394703d8b89b8209b24e969f9d46c9580a0'
     OR (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.equipe_app_eventos'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'f5fe99bf4fd4036b92b4c9d2225da6c2ac7a7e68236fb0e95c4e43cdb8629a3f' THEN
    RAISE EXCEPTION '183 rollback: restrições divergentes; nada removido';
  END IF;
  -- Índice, estatística ou outro objeto posterior que use as duas colunas sairia junto com elas, sem aviso.
  IF EXISTS (SELECT 1 FROM pg_depend d JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
      WHERE d.refclassid = 'pg_class'::regclass AND d.refobjid = 'public.equipe_pessoas'::regclass AND a.attname IN ('excluida_em', 'menor_na_exclusao')
        AND NOT (d.classid = 'pg_constraint'::regclass AND d.objid = (SELECT oid FROM pg_constraint
          WHERE conrelid = 'public.equipe_pessoas'::regclass AND conname = 'kidmais183_pessoas_exclusao_check'))) THEN
    RAISE EXCEPTION '183 rollback: outro objeto usa as colunas da 183; nada removido';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '183' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '183 rollback: a 183 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.equipe_pessoas WHERE excluida_em IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.equipe_app_links WHERE motivo_fim = 'EXCLUSAO_A_PEDIDO')
     OR EXISTS (SELECT 1 FROM public.equipe_app_eventos WHERE tipo IN ('CONTA_EXCLUIDA', 'REMOCAO_PEDIDA', 'EXCLUSAO_RECUSADA')) THEN
    RAISE EXCEPTION '183 rollback: já há conta excluída ou tentativa de excluir; use restauração (PITR)';
  END IF;
END $$;

ALTER TABLE public.equipe_app_eventos
  DROP CONSTRAINT kidmais183_eventos_tipo_check,
  ADD CONSTRAINT kidmais171_eventos_tipo_check CHECK (tipo IN ('LINK_EMITIDO', 'LINK_ENCERRADO', 'LINK_ATIVADO', 'CADASTRO_CRIADO', 'VINCULO_CRIADO',
    'VINCULO_ENCERRADO', 'SESSAO_ENCERRADA', 'DADOS_ATUALIZADOS'));

ALTER TABLE public.equipe_app_links
  DROP CONSTRAINT kidmais183_links_motivo_check,
  ADD CONSTRAINT kidmais171_links_motivo_check CHECK (motivo_fim IN ('REEMITIDO', 'ENCERRADO_PELO_BUFFET', 'PROFISSIONAL_INATIVADO'));

ALTER TABLE public.equipe_pessoas
  DROP CONSTRAINT kidmais183_pessoas_exclusao_check,
  DROP COLUMN excluida_em,
  DROP COLUMN menor_na_exclusao,
  ALTER COLUMN cpf SET NOT NULL,
  ALTER COLUMN nome SET NOT NULL,
  ALTER COLUMN email SET NOT NULL,
  ALTER COLUMN telefone SET NOT NULL,
  ALTER COLUMN nascimento SET NOT NULL;

COMMIT;
