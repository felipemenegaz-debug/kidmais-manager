-- Rollback da 101: remove as tabelas, gatilhos e funções do acesso público (fase 3).
-- Recusado com QUALQUER linha nas tabelas da 101 (auditoria de liberações, revogações, desafios e envios) — nada
-- alterado. Piso de rollback do código: com a 101 em uso, só se volta a deploys que a conhecem (flag desligada).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
DO $$
BEGIN
  IF to_regclass('public.contrato_liberacoes') IS NULL THEN
    RAISE EXCEPTION '101 rollback: 101 não aplicada; nada alterado';
  END IF;
  IF EXISTS (SELECT 1 FROM contrato_liberacoes) OR EXISTS (SELECT 1 FROM contrato_acesso_desafios)
    OR EXISTS (SELECT 1 FROM contrato_acesso_envios) OR EXISTS (SELECT 1 FROM contrato_acesso_eventos) THEN
    RAISE EXCEPTION '101 rollback: há registros de acesso público (auditoria); nada alterado';
  END IF;
END $$;
DROP TRIGGER kidmais101_encerrar_por_cancelamento ON contratos;
DROP TRIGGER kidmais101_encerrar_por_edicao ON contrato_edicoes;
DROP TRIGGER kidmais101_guarda_contratos ON contratos;
DROP TRIGGER kidmais101_guarda_fechamentos ON fechamentos;
DROP TRIGGER kidmais101_guarda_versoes ON contrato_versoes;
DROP TABLE contrato_acesso_eventos;
DROP TABLE contrato_acesso_envios;
DROP TABLE contrato_acesso_desafios;
DROP TABLE contrato_liberacoes;
DROP FUNCTION kidmais101_encerrar_por_cancelamento();
DROP FUNCTION kidmais101_encerrar_por_edicao();
DROP FUNCTION kidmais101_envio_upd();
DROP FUNCTION kidmais101_envio_ins();
DROP FUNCTION kidmais101_guarda_versoes();
DROP FUNCTION kidmais101_guarda_fechamentos();
DROP FUNCTION kidmais101_guarda_contratos();
DROP FUNCTION kidmais101_contrato_tem_dependente(uuid);
DROP FUNCTION kidmais101_sem_delete();
DROP FUNCTION kidmais101_liberacao_upd();
DROP FUNCTION kidmais101_empresa_coerente();
DROP FUNCTION kidmais101_definicoes();
COMMIT;
