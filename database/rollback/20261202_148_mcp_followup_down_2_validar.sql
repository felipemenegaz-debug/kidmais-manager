-- Rollback da 148, fase 2 de 3 — PREPARADO, NÃO EXECUTADO. Depende da fase 1 (20261202_148_mcp_followup_down_1_restricoes.sql).
--
-- Valida as restrições da fase 1 contra as linhas existentes. Cada comando roda na própria transação (fora de BEGIN):
-- VALIDATE CONSTRAINT toma SHARE UPDATE EXCLUSIVE, que não bloqueia leitura nem escrita. Emissão e renovação de
-- token seguem durante a varredura, e a fase 1 garante que nenhuma escrita nova invalide o que já foi conferido.
-- Se algum comando recusar ("violated by some row"), há pedido, concessão ou token com escopo de oportunidades, ou
-- rascunho gravado: nada é alterado; uma pessoa decide sobre essas linhas, ou desiste pelo
-- 20261202_148_mcp_followup_down_desistir.sql. Repetir esta fase é seguro.
SET lock_timeout = '5s';
SET statement_timeout = '0';
SET search_path = public, pg_catalog;
ALTER TABLE public.mcp_oauth_pedidos VALIDATE CONSTRAINT mcp_oauth_pedidos_escopos_126_check;
ALTER TABLE public.mcp_oauth_concessoes VALIDATE CONSTRAINT mcp_oauth_concessoes_escopos_126_check;
ALTER TABLE public.mcp_oauth_tokens VALIDATE CONSTRAINT mcp_oauth_tokens_escopos_126_check;
ALTER TABLE public.oportunidades_acoes VALIDATE CONSTRAINT oportunidades_acoes_rascunho_vazio_check;
