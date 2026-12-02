-- Rollback da 147 (pixel da Meta e CAPI). Apaga as três tabelas novas (com políticas e gatilhos) e as duas funções;
-- nenhuma tabela existente foi alterada. A fila e os sinais são descartáveis; a configuração guarda o token cifrado de cada
-- empresa (refazer o cadastro depois).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
DROP TABLE IF EXISTS meta_capi_eventos;
DROP TABLE IF EXISTS meta_capi_sinais;
DROP TABLE IF EXISTS meta_capi_configuracoes;
DROP FUNCTION IF EXISTS kidmais147_pedido_da_empresa();
DROP FUNCTION IF EXISTS kidmais147_alcance(uuid);
COMMIT;
