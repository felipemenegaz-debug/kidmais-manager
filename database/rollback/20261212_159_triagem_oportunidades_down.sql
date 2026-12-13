-- Recusa rollback enquanto houver cartões arquivados. Nunca reativar contatos em massa.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
ALTER TABLE marketing_contatos DROP CONSTRAINT marketing_contatos_triagem_ck,
 ADD CONSTRAINT marketing_contatos_status CHECK (status IN ('NOVO','EM_ATENDIMENTO','CONVERTIDO','DESCARTADO'));
COMMIT;
