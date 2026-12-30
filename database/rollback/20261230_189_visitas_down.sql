-- Desfaz a 189 SOMENTE com as cinco tabelas vazias. Com qualquer linha, recusa: a saída é desligar VISITAS_ENABLED. Só para banco SEM tentativa
-- ativa da 189 no registro (banco descartável, ensaio, cópia local).
-- Confirmação: SET kidmais.rollback_189 = 'remover-visitas-vazias';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
DO $$
BEGIN
  IF current_setting('kidmais.rollback_189', true) IS DISTINCT FROM 'remover-visitas-vazias' THEN
    RAISE EXCEPTION '189 rollback: confirme com SET kidmais.rollback_189 = ''remover-visitas-vazias''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '189 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:189'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:189')) THEN
    RAISE EXCEPTION '189 rollback: o registro de migrations está usando a 189 agora';
  END IF;
  IF to_regclass('public.visitas') IS NULL OR to_regclass('public.visita_configuracoes') IS NULL OR to_regclass('public.visita_periodos') IS NULL
     OR to_regclass('public.visita_dias_fechados') IS NULL OR to_regclass('public.visita_links') IS NULL THEN
    RAISE EXCEPTION '189 rollback: a 189 não está aplicada';
  END IF;
END $$;
LOCK TABLE public.oportunidades_acoes, public.visita_configuracoes, public.visita_periodos, public.visita_dias_fechados, public.visitas, public.visita_links IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '189' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '189 rollback: a 189 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.visitas) OR EXISTS (SELECT 1 FROM public.visita_links) OR EXISTS (SELECT 1 FROM public.visita_configuracoes)
     OR EXISTS (SELECT 1 FROM public.visita_periodos) OR EXISTS (SELECT 1 FROM public.visita_dias_fechados) THEN
    RAISE EXCEPTION '189 rollback: há horário ou visita gravada';
  END IF;
END $$;
DROP TABLE public.visita_links;
DROP TABLE public.visitas;
ALTER TABLE public.oportunidades_acoes DROP CONSTRAINT kidmais189_acoes_empresa_id_uk;
DROP TABLE public.visita_dias_fechados;
DROP TABLE public.visita_periodos;
DROP TABLE public.visita_configuracoes;
COMMIT;
