-- Volta da 164 para a anterior. Somente sem nenhum contrato com assinaturas gravado: documento de contrato é imutável e não é
-- apagado para voltar uma migration. Com dados da 164, a volta é restauração (PITR). O código roda sem ela.
-- Confirmação: SET kidmais.rollback_164 = 'remover-contrato-com-assinaturas-vazio';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_164', true) IS DISTINCT FROM 'remover-contrato-com-assinaturas-vazio' THEN
    RAISE EXCEPTION '164 rollback: confirme com SET kidmais.rollback_164 = ''remover-contrato-com-assinaturas-vazio''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '164 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:164'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:164')) THEN
    RAISE EXCEPTION '164 rollback: o registro de migrations está usando a 164 agora';
  END IF;
END $$;

LOCK TABLE public.contrato_documentos IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '164' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '164 rollback: a 164 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.contrato_documentos WHERE categoria = 'CONTRATO_ASSINADO' OR documento_origem_id IS NOT NULL) THEN
    RAISE EXCEPTION '164 rollback: há contratos com assinaturas gravados';
  END IF;
END $$;

DROP TRIGGER kidmais164_contrato_assinado_trg ON public.contrato_documentos;
DROP FUNCTION public.kidmais164_contrato_assinado_coerente();
DROP INDEX public.kidmais164_documentos_assinado_uk;
ALTER TABLE public.contrato_documentos DROP CONSTRAINT kidmais164_documentos_origem_check;
ALTER TABLE public.contrato_documentos DROP CONSTRAINT kidmais164_documentos_origem_fk;
ALTER TABLE public.contrato_documentos DROP COLUMN documento_origem_id;

-- CHECK da 013.
ALTER TABLE public.contrato_documentos DROP CONSTRAINT contrato_documentos_categoria_check;
ALTER TABLE public.contrato_documentos ADD CONSTRAINT contrato_documentos_categoria_check CHECK (categoria IN ('CONTRATO', 'COMPROVANTE_ASSINATURA'));
COMMIT;
