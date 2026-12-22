-- Volta da 177: apaga empresa_regras_pagamento.pix_avista_soma_dia e DESCARTA a escolha de cada buffet. O código confere a coluna a cada
-- uso: sem ela, a opção some da tela e as condições novas voltam à conta de antes (o Pix sobre o valor já descontado). As condições,
-- os fechamentos e os contratos já gravados com a soma continuam como estão (a marca é da condição, não desta tabela).
-- Só para banco SEM tentativa ativa da 177 no registro. Num ambiente registrado, desfazer é desligar a opção na tela, corrigir para a
-- frente ou restaurar (PITR).
-- Confirmação: SET kidmais.rollback_177 = 'descartar-opcao-soma-dia';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_177', true) IS DISTINCT FROM 'descartar-opcao-soma-dia' THEN
    RAISE EXCEPTION '177 rollback: confirme com SET kidmais.rollback_177 = ''descartar-opcao-soma-dia''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '177 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:177'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:177')) THEN
    RAISE EXCEPTION '177 rollback: o registro de migrations está usando a 177 agora';
  END IF;
  IF to_regclass('public.empresa_regras_pagamento') IS NULL OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.empresa_regras_pagamento'::regclass AND attname = 'pix_avista_soma_dia' AND NOT attisdropped) THEN
    RAISE EXCEPTION '177 rollback: a 177 não está aplicada';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '177' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '177 rollback: a 177 tem tentativa ativa no registro; desligue a opção na tela ou use restauração (PITR)';
    END IF;
  END IF;
END $$;

ALTER TABLE public.empresa_regras_pagamento DROP COLUMN pix_avista_soma_dia;
COMMIT;
