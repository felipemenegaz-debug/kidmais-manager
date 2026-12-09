-- Volta da 156 para a 123/125. Somente sem sessão de outra festa (com origem) gravada, ativa ou não, sem motivo novo e sem
-- contratante criado pela família a partir de outra festa: a coluna, o CHECK, a FK e o índice saem; validacao_id volta a ser
-- obrigatório; o gatilho de prova volta sem WHEN; o CHECK dos motivos e o corpo de kidmais_123_festa_pessoas_validar() voltam
-- byte a byte aos da 123 (o precheck da 156 fixa os três). Com dados da 156, a volta é restauração (PITR).
-- Confirmação: SET kidmais.rollback_156 = 'remover-varias-festas-vazias';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_156', true) IS DISTINCT FROM 'remover-varias-festas-vazias' THEN
    RAISE EXCEPTION '156 rollback: confirme com SET kidmais.rollback_156 = ''remover-varias-festas-vazias''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '156 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:156'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:156')) THEN
    RAISE EXCEPTION '156 rollback: o registro de migrations está usando a 156 agora';
  END IF;
END $$;

LOCK TABLE public.area_familia_sessoes, public.festa_pessoas IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '156' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '156 rollback: a 156 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.area_familia_sessoes WHERE origem_sessao_id IS NOT NULL OR validacao_id IS NULL) THEN
    RAISE EXCEPTION '156 rollback: há sessões de outra festa gravadas';
  END IF;
  IF EXISTS (SELECT 1 FROM public.area_familia_sessoes WHERE motivo_revogacao IN ('ORIGEM_ENCERRADA', 'TROCA_DE_FESTA')) THEN
    RAISE EXCEPTION '156 rollback: há sessões encerradas com motivo da 156';
  END IF;
  IF EXISTS (SELECT 1 FROM public.festa_pessoas p JOIN public.festa_pessoas a ON a.id = p.criado_por_pessoa_id
              WHERE a.festa_id IS DISTINCT FROM p.festa_id) THEN
    RAISE EXCEPTION '156 rollback: há contratante criado pela família a partir de outra festa';
  END IF;
END $$;

DROP TRIGGER kidmais156_sessoes_cascata_trg ON public.area_familia_sessoes;
DROP TRIGGER kidmais156_sessoes_filha_trg ON public.area_familia_sessoes;
DROP FUNCTION public.kidmais156_sessao_cascata();
DROP FUNCTION public.kidmais156_sessao_filha_valida();
DROP TRIGGER area_familia_sessoes_prova_trg ON public.area_familia_sessoes;
CREATE CONSTRAINT TRIGGER area_familia_sessoes_prova_trg AFTER INSERT ON public.area_familia_sessoes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.kidmais_123_sessao_exige_prova();
DROP INDEX public.kidmais156_sessoes_origem_ativa_idx;
ALTER TABLE public.area_familia_sessoes
  DROP CONSTRAINT kidmais156_sessoes_prova_check,
  DROP CONSTRAINT kidmais156_sessoes_origem_fk,
  DROP COLUMN origem_sessao_id,
  ALTER COLUMN validacao_id SET NOT NULL,
  DROP CONSTRAINT area_familia_sessoes_revogacao_check,
  ADD CONSTRAINT area_familia_sessoes_revogacao_check CHECK (
    (revogada_em IS NULL AND motivo_revogacao IS NULL)
    OR (revogada_em IS NOT NULL AND motivo_revogacao IN ('SAIR', 'SAIR_DE_TODOS', 'BUFFET_DESCONECTOU', 'CONTATO_ALTERADO',
        'PESSOA_REMOVIDA', 'CONTRATO_CANCELADO', 'FESTA_INVALIDADA')));

-- Corpo da 123, byte a byte.
CREATE OR REPLACE FUNCTION public.kidmais_123_festa_pessoas_validar() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cliente_festa uuid; autor_festa uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.festa_id IS DISTINCT FROM OLD.festa_id OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id OR NEW.papel IS DISTINCT FROM OLD.papel
       OR NEW.cliente_id IS DISTINCT FROM OLD.cliente_id OR NEW.criado_por_usuario_id IS DISTINCT FROM OLD.criado_por_usuario_id
       OR NEW.criado_por_pessoa_id IS DISTINCT FROM OLD.criado_por_pessoa_id OR NEW.criado_em IS DISTINCT FROM OLD.criado_em THEN
      RAISE EXCEPTION '123: festa, empresa, papel, cliente e autoria da pessoa são imutáveis' USING ERRCODE = '23514';
    END IF;
    IF OLD.removido_em IS NOT NULL AND (NEW.removido_em IS DISTINCT FROM OLD.removido_em OR NEW.nome IS DISTINCT FROM OLD.nome
       OR NEW.whatsapp IS DISTINCT FROM OLD.whatsapp OR NEW.email IS DISTINCT FROM OLD.email OR NEW.documento_hash IS DISTINCT FROM OLD.documento_hash) THEN
      RAISE EXCEPTION '123: pessoa removida não volta nem muda' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.empresa_id IS DISTINCT FROM kidmais_123_empresa_da_festa(NEW.festa_id) THEN
    RAISE EXCEPTION '123: empresa da pessoa difere da empresa da festa' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM festas WHERE id = NEW.festa_id AND invalidada_em IS NOT NULL) THEN
    RAISE EXCEPTION '123: festa invalidada não recebe pessoas' USING ERRCODE = '23514';
  END IF;
  IF NEW.papel = 'CONTRATANTE' THEN
    SELECT fe.cliente_id INTO cliente_festa FROM festas f JOIN contratos c ON c.id = f.contrato_id
      JOIN fechamentos fe ON fe.id = c.fechamento_id WHERE f.id = NEW.festa_id;
    IF cliente_festa IS NULL OR cliente_festa IS DISTINCT FROM NEW.cliente_id THEN
      RAISE EXCEPTION '123: o contratante precisa ser o cliente da festa' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.criado_por_pessoa_id IS NOT NULL THEN
    SELECT festa_id INTO autor_festa FROM festa_pessoas WHERE id = NEW.criado_por_pessoa_id AND papel = 'CONTRATANTE' AND removido_em IS NULL;
    IF autor_festa IS DISTINCT FROM NEW.festa_id THEN
      RAISE EXCEPTION '123: só o contratante da mesma festa cadastra pessoas' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
COMMIT;
