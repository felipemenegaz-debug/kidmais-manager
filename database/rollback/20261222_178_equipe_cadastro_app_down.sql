-- Volta da 178. Somente sem nenhum pedido, código ou endereço gravado. Com dados, a volta é restauração (PITR) ou desligar a
-- chave do aplicativo (o código anterior não lê estas tabelas). As tabelas da 167 e da 171 não são tocadas.
-- Privilégios de quem roda: além da posse das tabelas, SELECT em operacao_migration_tentativas (129).
-- Confirmação: SET kidmais.rollback_178 = 'remover-cadastro-app-vazio';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_178', true) IS DISTINCT FROM 'remover-cadastro-app-vazio' THEN
    RAISE EXCEPTION '178 rollback: confirme com SET kidmais.rollback_178 = ''remover-cadastro-app-vazio''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '178 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:178'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:178')) THEN
    RAISE EXCEPTION '178 rollback: o registro de migrations está usando a 178 agora';
  END IF;
  IF to_regclass('public.equipe_cadastro_codigos') IS NULL OR to_regclass('public.equipe_cadastro_pedidos') IS NULL
     OR to_regclass('public.equipe_pessoa_enderecos') IS NULL THEN
    RAISE EXCEPTION '178 rollback: a 178 não está aplicada (tabela ausente)';
  END IF;
END $$;

LOCK TABLE public.equipe_cadastro_pedidos, public.equipe_cadastro_codigos, public.equipe_pessoa_enderecos IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '178' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '178 rollback: a 178 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.equipe_cadastro_pedidos) OR EXISTS (SELECT 1 FROM public.equipe_cadastro_codigos)
     OR EXISTS (SELECT 1 FROM public.equipe_pessoa_enderecos) THEN
    RAISE EXCEPTION '178 rollback: há dados do cadastro pelo aplicativo gravados';
  END IF;
END $$;

DROP TABLE public.equipe_cadastro_pedidos;
DROP TABLE public.equipe_cadastro_codigos;
DROP TABLE public.equipe_pessoa_enderecos;
COMMIT;
