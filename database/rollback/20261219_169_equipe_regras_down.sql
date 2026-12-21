-- Volta da 169 para a 168. Somente sem nenhuma regra gravada (cabeçalho, faixa, função ou quantidade): as quatro tabelas
-- saem e a chave única kidmais169_pacotes_empresa_id_uk sai de pacotes (posse da tabela). Com regra gravada, a volta é
-- restauração (PITR) ou desligar EQUIPE_ENABLED (o código anterior não lê as tabelas). A extensão btree_gist FICA (não guarda
-- dado e pode ser usada por outras estruturas). As tabelas da 167 e da 168 não são tocadas.
-- Privilégios de quem roda: além da posse das tabelas, SELECT em operacao_migration_tentativas (129), que esta volta lê para
-- recusar quando a 169 tem tentativa ativa no registro.
-- Confirmação: SET kidmais.rollback_169 = 'remover-regras-equipe-vazias';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_169', true) IS DISTINCT FROM 'remover-regras-equipe-vazias' THEN
    RAISE EXCEPTION '169 rollback: confirme com SET kidmais.rollback_169 = ''remover-regras-equipe-vazias''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '169 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:169'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:169')) THEN
    RAISE EXCEPTION '169 rollback: o registro de migrations está usando a 169 agora';
  END IF;
  IF to_regclass('public.equipe_regras') IS NULL OR to_regclass('public.equipe_regra_faixas') IS NULL
     OR to_regclass('public.equipe_regra_funcoes') IS NULL OR to_regclass('public.equipe_regra_faixa_funcoes') IS NULL THEN
    RAISE EXCEPTION '169 rollback: tabela ausente';
  END IF;
END $$;

LOCK TABLE public.equipe_regra_faixa_funcoes, public.equipe_regra_funcoes, public.equipe_regra_faixas, public.equipe_regras IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '169' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '169 rollback: a 169 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.equipe_regra_faixa_funcoes) OR EXISTS (SELECT 1 FROM public.equipe_regra_funcoes)
     OR EXISTS (SELECT 1 FROM public.equipe_regra_faixas) OR EXISTS (SELECT 1 FROM public.equipe_regras) THEN
    RAISE EXCEPTION '169 rollback: há regras de equipe gravadas';
  END IF;
END $$;

DROP TABLE public.equipe_regra_faixa_funcoes;
DROP TABLE public.equipe_regra_funcoes;
DROP TABLE public.equipe_regra_faixas;
DROP TABLE public.equipe_regras;
-- A chave única de apoio sai depois da FK da regra que a referencia.
ALTER TABLE public.pacotes DROP CONSTRAINT kidmais169_pacotes_empresa_id_uk;
COMMIT;
