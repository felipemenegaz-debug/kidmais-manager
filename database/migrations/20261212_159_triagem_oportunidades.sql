-- Arquivar preserva o registro, a origem e a ação em aberto. Somente contatos sem negociação.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
ALTER TABLE marketing_contatos DROP CONSTRAINT marketing_contatos_status,
 ADD CONSTRAINT marketing_contatos_triagem_ck CHECK (
   status IN ('NOVO','EM_ATENDIMENTO','CONVERTIDO','DESCARTADO') OR
   (status IN ('ARQUIVADO','ARQUIVADO_ATENDIMENTO','SPAM','DUPLICADO')
    AND fechamento_id IS NULL AND perdida_em IS NULL AND perda_motivo IS NULL));
COMMIT;
