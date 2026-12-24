-- Volta da 166 para a anterior. Somente sem nenhuma conexão Pix gravada (credencial, cobrança, evento ou item a conferir):
-- com dados da 166 a volta é restauração (PITR).
-- Confirmação: SET kidmais.rollback_166 = 'remover-pix-parcela-provedor-vazio';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
-- Trava as escritas ANTES de conferir o vazio e segura até o COMMIT: uma gravação concorrente ou espera e some com as tabelas
-- (falha, sem efeito) ou chega antes e a conferência abaixo a vê e recusa. Nunca apaga dado gravado no meio do caminho.
LOCK TABLE empresa_pix_provedor, pix_provedor_rotas, parcela_cobrancas_pix, pix_provedor_eventos, pix_a_conferir, pix_cobranca_vistos,
  pix_conciliacao_rodadas IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_166', true) IS DISTINCT FROM 'remover-pix-parcela-provedor-vazio' THEN
    RAISE EXCEPTION '166 rollback: confirme com SET kidmais.rollback_166 = ''remover-pix-parcela-provedor-vazio''';
  END IF;
END $$;

-- r15: a conferência do vazio enxerga TODAS as empresas sem depender de row_security = off (que, com FORCE e um proprietário
-- sem BYPASSRLS, faz a consulta falhar). Com as travas e a confirmação acima, o FORCE sai só dentro desta transação: o
-- proprietário passa a ver todas as linhas; se a conferência recusar, o ROLLBACK devolve o FORCE junto com tudo.
ALTER TABLE empresa_pix_provedor NO FORCE ROW LEVEL SECURITY;
ALTER TABLE parcela_cobrancas_pix NO FORCE ROW LEVEL SECURITY;
ALTER TABLE pix_provedor_eventos NO FORCE ROW LEVEL SECURITY;
ALTER TABLE pix_a_conferir NO FORCE ROW LEVEL SECURITY;
ALTER TABLE pix_cobranca_vistos NO FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM empresa_pix_provedor) OR EXISTS (SELECT 1 FROM parcela_cobrancas_pix)
     OR EXISTS (SELECT 1 FROM pix_provedor_eventos) OR EXISTS (SELECT 1 FROM pix_a_conferir) OR EXISTS (SELECT 1 FROM pix_cobranca_vistos) THEN
    RAISE EXCEPTION '166 rollback: há dados da 166; use restauração (PITR)';
  END IF;
END $$;

DROP TRIGGER kidmais166_invalidar_alocacao ON pagamento_recebimento_alocacoes;
DROP TRIGGER kidmais166_invalidar_recebimento ON pagamento_recebimentos;
DROP TRIGGER kidmais166_invalidar_estorno ON pagamento_estornos;
DROP TRIGGER kidmais166_invalidar_parcela ON pagamento_parcelas;
DROP TRIGGER kidmais166_invalidar_plano ON pagamento_planos;
DROP TRIGGER kidmais166_invalidar_cronograma ON pagamento_cronogramas;
DROP TRIGGER kidmais166_invalidar_ajuste ON pagamento_ajustes_contratuais;
DROP TRIGGER kidmais166_invalidar_devolucao ON pagamento_devolucoes;
DROP TRIGGER kidmais166_invalidar_pagamento ON pagamentos;
DROP TRIGGER kidmais166_invalidar_contrato ON contratos;
DROP TABLE pix_cobranca_vistos;
DROP TABLE pix_a_conferir;
-- Só controle técnico das rodadas (sem dado financeiro nem pessoal): some com as tabelas.
DROP TABLE pix_conciliacao_rodadas;
DROP TABLE pix_provedor_eventos;
DROP TABLE parcela_cobrancas_pix;
DROP TABLE pix_provedor_rotas;
DROP TABLE empresa_pix_provedor;
DROP FUNCTION kidmais166_vistos_imutaveis();
DROP FUNCTION kidmais166_gatilho_invalidar();
DROP FUNCTION kidmais166_invalidar(uuid, uuid, text, text);
DROP FUNCTION kidmais166_conferir_integro();
DROP FUNCTION kidmais166_cobranca_integra();
DROP FUNCTION kidmais166_conexao_imutavel();
DROP FUNCTION kidmais166_conexao_rota();
DROP FUNCTION kidmais166_rota_webhook(text);
DROP FUNCTION kidmais166_empresa_do_pagamento(uuid);
DROP FUNCTION kidmais166_empresa_da_cadeia(uuid, uuid, uuid);
DROP FUNCTION kidmais166_alcance(uuid);
COMMIT;
