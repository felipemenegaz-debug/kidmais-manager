-- Rollback da 147 (pixel da Meta e CAPI). Apaga as três tabelas novas, a função de RLS e a chave única em fechamentos.
-- A remoção das tabelas apaga a fila, os sinais e seus vínculos de pixel. A configuração guarda o token cifrado de cada
-- empresa (refazer o cadastro depois).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
DROP TABLE IF EXISTS meta_capi_eventos;
DROP TABLE IF EXISTS meta_capi_sinais;
DROP TABLE IF EXISTS meta_capi_configuracoes;
ALTER TABLE IF EXISTS fechamentos DROP CONSTRAINT IF EXISTS kidmais147_fechamentos_empresa_id_uk;
DROP FUNCTION IF EXISTS kidmais147_alcance(uuid);
COMMIT;
