-- Rollback da 147 (Conversions API da Meta). Apaga as três tabelas novas, a função de RLS e a chave única em fechamentos.
-- A remoção das tabelas apaga a fila, os hashes de contato dos Leads e os vínculos de ativação. A configuração guarda o token cifrado de cada
-- empresa (refazer o cadastro depois).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
DROP INDEX IF EXISTS kidmais147_sinais_varredura, kidmais147_sinais_anteriores,
                     kidmais147_contratos_fechamento_assinado, kidmais147_versoes_assinadas;
DROP TABLE IF EXISTS meta_capi_eventos;
DROP TABLE IF EXISTS meta_capi_cursores;
DROP TABLE IF EXISTS meta_capi_configuracoes;
ALTER TABLE IF EXISTS fechamentos DROP CONSTRAINT IF EXISTS kidmais147_fechamentos_empresa_id_uk;
DROP FUNCTION IF EXISTS kidmais147_alcance(uuid);
COMMIT;
