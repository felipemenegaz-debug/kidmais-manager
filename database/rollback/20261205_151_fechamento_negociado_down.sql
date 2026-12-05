-- Desfaz a 151 SOMENTE sem nenhuma proposta e sem fechamento negociado. Com qualquer proposta, versão, fechamento
-- base_preco = 'NEGOCIADA', origem PROPOSTA_NEGOCIADA ou fotografia NEGOCIADA, recusa: o código atual não usa as tabelas
-- novas, então a saída é não ligar a função (fatias seguintes). Confirmação explícita:
--   SET kidmais.rollback_151 = 'remover-propostas-vazias';
-- Só para banco SEM tentativa ativa da 151 no registro (banco descartável, ensaio, cópia local), como o down da 145.
-- Volta o fechamentos_origem_check exatamente à definição da 061 (três valores, a única que o precheck e o up aceitam),
-- remove os gatilhos de vínculo e de estado final, o gatilho de base da fotografia, as colunas novas de fechamentos e da
-- fotografia e os índices únicos da 151 em precos_adicional e precos_pacote.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
DO $$
BEGIN
  IF current_setting('kidmais.rollback_151', true) IS DISTINCT FROM 'remover-propostas-vazias' THEN
    RAISE EXCEPTION '151 rollback: confirme com SET kidmais.rollback_151 = ''remover-propostas-vazias''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '151 rollback: rode fora de outra transação; o isolamento precisa ser READ COMMITTED; nada foi alterado';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:151'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:151')) THEN
    RAISE EXCEPTION '151 rollback: o registro de migrations está usando a 151 agora (trava ocupada); nada foi alterado';
  END IF;
END $$;
-- Trava tudo antes de contar: nenhuma proposta ou fechamento negociado entra entre a contagem e o DROP.
LOCK TABLE public.fechamentos, public.fechamento_pacote_snapshots, public.proposta_fechamento_versao_buffet,
  public.proposta_fechamento_versao_adicionais, public.proposta_fechamento_versoes, public.propostas_fechamento IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '151' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '151 rollback: a 151 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.propostas_fechamento) OR EXISTS (SELECT 1 FROM public.proposta_fechamento_versoes)
     OR EXISTS (SELECT 1 FROM public.proposta_fechamento_versao_adicionais) OR EXISTS (SELECT 1 FROM public.proposta_fechamento_versao_buffet) THEN
    RAISE EXCEPTION '151 rollback: há propostas gravadas; não apague histórico comercial';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fechamentos WHERE base_preco <> 'TABELA' OR proposta_id IS NOT NULL OR proposta_versao_id IS NOT NULL
                                                 OR origem_fechamento = 'PROPOSTA_NEGOCIADA')
     OR EXISTS (SELECT 1 FROM public.fechamento_pacote_snapshots WHERE base_preco <> 'TABELA') THEN
    RAISE EXCEPTION '151 rollback: há fechamento ou fotografia negociada; nada foi alterado';
  END IF;
END $$;
DROP TRIGGER kidmais151_fechamento_vinculo_ins ON public.fechamentos;
DROP TRIGGER kidmais151_fechamento_vinculo_upd ON public.fechamentos;
DROP TRIGGER kidmais151_fechamento_fim ON public.fechamentos;
DROP TRIGGER kidmais151_fechamento_fim_del ON public.fechamentos;
DROP TRIGGER kidmais151_fotografia_base ON public.fechamento_pacote_snapshots;
DROP INDEX public.kidmais151_fechamentos_versao_idx;
DROP INDEX public.kidmais151_fechamentos_proposta_uk;
-- Devolve exatamente a definição que a 151 exigiu ao subir (a da 061, três origens).
ALTER TABLE public.fechamentos
  DROP CONSTRAINT kidmais151_fechamento_versao_fk,
  DROP CONSTRAINT kidmais151_fechamento_origem_base,
  DROP CONSTRAINT kidmais151_fechamento_base_vinculo,
  DROP CONSTRAINT kidmais151_fechamento_base_preco,
  DROP COLUMN proposta_versao_id,
  DROP COLUMN proposta_id,
  DROP COLUMN base_preco,
  DROP CONSTRAINT fechamentos_origem_check,
  ADD CONSTRAINT fechamentos_origem_check CHECK (origem_fechamento IN ('CLIENTE', 'ATENDIMENTO_KIDMAIS', 'IMPORTACAO_HISTORICA'));
-- DROP COLUMN não dispara o gatilho de imutabilidade da fotografia (029).
ALTER TABLE public.fechamento_pacote_snapshots
  DROP CONSTRAINT kidmais151_fotografia_base_preco,
  DROP COLUMN base_preco;
ALTER TABLE public.propostas_fechamento DROP CONSTRAINT kidmais151_proposta_vigente_fk;
DROP TABLE public.proposta_fechamento_versao_buffet;
DROP TABLE public.proposta_fechamento_versao_adicionais;
DROP TABLE public.proposta_fechamento_versoes;
DROP TABLE public.propostas_fechamento;
DROP INDEX public.kidmais151_precos_adicional_par_uk;
DROP INDEX public.kidmais151_precos_pacote_trio_uk;
DROP FUNCTION public.kidmais151_fotografia_base_guardar();
DROP FUNCTION public.kidmais151_vinculo_final_conferir();
DROP FUNCTION public.kidmais151_fechamento_vinculo_guardar();
DROP FUNCTION public.kidmais151_filho_versao_guardar();
DROP FUNCTION public.kidmais151_versao_guardar();
DROP FUNCTION public.kidmais151_proposta_guardar();
DROP FUNCTION public.kidmais151_recusar_truncate();
COMMIT;
