-- Volta da 171 para a 170. Somente sem nenhum dado do aplicativo do freelancer (pessoa, link, vínculo, sessão ou evento): as
-- cinco tabelas saem, na ordem das FKs. Com dados da 171, a volta é restauração (PITR) ou desligar a chave do aplicativo (o código
-- anterior não lê as tabelas; lib/equipe-app/idade.ts responde DESCONHECIDA sem elas). As tabelas da 167 não são tocadas.
-- Privilégios de quem roda: além da posse das tabelas, SELECT em operacao_migration_tentativas (129), que esta volta lê para
-- recusar quando a 171 tem tentativa ativa no registro.
-- Confirmação: SET kidmais.rollback_171 = 'remover-app-freelancer-vazio';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_171', true) IS DISTINCT FROM 'remover-app-freelancer-vazio' THEN
    RAISE EXCEPTION '171 rollback: confirme com SET kidmais.rollback_171 = ''remover-app-freelancer-vazio''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '171 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:171'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:171')) THEN
    RAISE EXCEPTION '171 rollback: o registro de migrations está usando a 171 agora';
  END IF;
  IF to_regclass('public.equipe_pessoas') IS NULL OR to_regclass('public.equipe_app_links') IS NULL
     OR to_regclass('public.equipe_pessoa_vinculos') IS NULL OR to_regclass('public.equipe_app_sessoes') IS NULL
     OR to_regclass('public.equipe_app_eventos') IS NULL THEN
    RAISE EXCEPTION '171 rollback: a 171 não está aplicada (tabela ausente)';
  END IF;
END $$;

LOCK TABLE public.equipe_app_eventos, public.equipe_app_sessoes, public.equipe_pessoa_vinculos, public.equipe_app_links,
  public.equipe_pessoas IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '171' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '171 rollback: a 171 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.equipe_app_eventos) OR EXISTS (SELECT 1 FROM public.equipe_app_sessoes)
     OR EXISTS (SELECT 1 FROM public.equipe_pessoa_vinculos) OR EXISTS (SELECT 1 FROM public.equipe_app_links)
     OR EXISTS (SELECT 1 FROM public.equipe_pessoas) THEN
    RAISE EXCEPTION '171 rollback: há dados do aplicativo do freelancer gravados';
  END IF;
END $$;

DROP TABLE public.equipe_app_eventos;
DROP TABLE public.equipe_app_sessoes;
DROP TABLE public.equipe_pessoa_vinculos;
DROP TABLE public.equipe_app_links;
DROP TABLE public.equipe_pessoas;
COMMIT;
