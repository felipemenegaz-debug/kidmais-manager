-- Volta da 166 para a anterior. Somente sem nenhuma conexão Pix gravada (credencial, cobrança, evento ou item a conferir):
-- com dados da 166 a volta é restauração (PITR). Eventos SISTEMA de RECEBIMENTO_CONFIRMADO já gravados impedem a volta do CHECK.
-- Confirmação: SET kidmais.rollback_166 = 'remover-pix-parcela-provedor-vazio';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
-- Trava as escritas ANTES de conferir o vazio e segura até o COMMIT: uma gravação concorrente ou espera e some com as tabelas
-- (falha, sem efeito) ou chega antes e a conferência abaixo a vê e recusa. Nunca apaga dado gravado no meio do caminho.
LOCK TABLE empresa_pix_provedor, pix_provedor_rotas, parcela_cobrancas_pix, pix_provedor_eventos, pix_a_conferir, pix_conciliacao_rodadas, pagamento_eventos
  IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  nome text;
BEGIN
  IF current_setting('kidmais.rollback_166', true) IS DISTINCT FROM 'remover-pix-parcela-provedor-vazio' THEN
    RAISE EXCEPTION '166 rollback: confirme com SET kidmais.rollback_166 = ''remover-pix-parcela-provedor-vazio''';
  END IF;
  IF EXISTS (SELECT 1 FROM empresa_pix_provedor) OR EXISTS (SELECT 1 FROM parcela_cobrancas_pix)
     OR EXISTS (SELECT 1 FROM pix_provedor_eventos) OR EXISTS (SELECT 1 FROM pix_a_conferir)
     OR EXISTS (SELECT 1 FROM pagamento_eventos WHERE ator_tipo = 'SISTEMA' AND tipo = 'RECEBIMENTO_CONFIRMADO') THEN
    RAISE EXCEPTION '166 rollback: há dados da 166; use restauração (PITR)';
  END IF;
  SELECT conname INTO nome FROM pg_constraint WHERE conrelid = 'public.pagamento_eventos'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%cobrancaPixId%';
  EXECUTE format('ALTER TABLE pagamento_eventos DROP CONSTRAINT %I', nome);
  EXECUTE format($c$ALTER TABLE pagamento_eventos ADD CONSTRAINT %I CHECK (
    (ator_tipo = 'USUARIO' AND usuario_id IS NOT NULL)
    OR (ator_tipo = 'SISTEMA' AND usuario_id IS NULL AND tipo = 'PENDENCIA_SUPERADA'))$c$, nome);
END $$;

DROP TRIGGER kidmais166_evento_sistema_pix ON pagamento_eventos;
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
DROP TABLE pix_a_conferir;
-- Só controle técnico das rodadas (sem dado financeiro nem pessoal): some com as tabelas.
DROP TABLE pix_conciliacao_rodadas;
DROP TABLE pix_provedor_eventos;
DROP TABLE parcela_cobrancas_pix;
DROP TABLE pix_provedor_rotas;
DROP TABLE empresa_pix_provedor;
DROP FUNCTION kidmais166_evento_sistema_pix();
DROP FUNCTION kidmais166_gatilho_invalidar();
DROP FUNCTION kidmais166_invalidar(uuid, uuid, text);
DROP FUNCTION kidmais166_conferir_integro();
DROP FUNCTION kidmais166_cobranca_integra();
DROP FUNCTION kidmais166_conexao_imutavel();
DROP FUNCTION kidmais166_conexao_rota();
DROP FUNCTION kidmais166_rota_webhook(text);
DROP FUNCTION kidmais166_empresa_do_pagamento(uuid);
DROP FUNCTION kidmais166_empresa_da_cadeia(uuid, uuid, uuid);
DROP FUNCTION kidmais166_alcance(uuid);
COMMIT;
