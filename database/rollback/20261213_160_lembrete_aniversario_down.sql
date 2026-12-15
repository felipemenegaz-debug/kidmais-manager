-- Volta da 160 para a 159. Somente sem autorização gravada (aberta ou encerrada), sem evento LEMBRETE_* e com o CHECK de
-- area_familia_eventos.tipo igual ao da 160: a tabela, os gatilhos e as funções saem e o CHECK volta byte a byte ao da 125
-- (o precheck da 160 o fixa). Com dados da 160, a volta é restauração (PITR).
-- Confirmação: SET kidmais.rollback_160 = 'remover-lembrete-vazio';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_160', true) IS DISTINCT FROM 'remover-lembrete-vazio' THEN
    RAISE EXCEPTION '160 rollback: confirme com SET kidmais.rollback_160 = ''remover-lembrete-vazio''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '160 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:160'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:160')) THEN
    RAISE EXCEPTION '160 rollback: o registro de migrations está usando a 160 agora';
  END IF;
END $$;

LOCK TABLE public.aniversario_lembrete_autorizacoes, public.area_familia_eventos IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '160' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '160 rollback: a 160 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.aniversario_lembrete_autorizacoes) THEN
    RAISE EXCEPTION '160 rollback: há autorizações de lembrete gravadas';
  END IF;
  IF EXISTS (SELECT 1 FROM public.area_familia_eventos WHERE tipo IN ('LEMBRETE_AUTORIZADO', 'LEMBRETE_DESLIGADO')) THEN
    RAISE EXCEPTION '160 rollback: há eventos do lembrete gravados';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
       WHERE conrelid = 'public.area_familia_eventos'::regclass AND conname = 'area_familia_eventos_tipo_check' AND convalidated)
     IS DISTINCT FROM 'CHECK ((tipo = ANY (ARRAY[''LINK_GERADO''::text, ''LINK_REVOGADO''::text, ''ENTRADA''::text, ''SAIR''::text, ''SAIR_DE_TODOS''::text, ''BUFFET_DESCONECTOU''::text, ''PESSOA_CADASTRADA''::text, ''PESSOA_REMOVIDA''::text, ''CONTATO_ALTERADO''::text, ''SESSOES_DERRUBADAS''::text, ''AVISO_PAGAMENTO''::text, ''AVISO_PAGAMENTO_TRATADO''::text, ''PENDENCIA_FEITA''::text, ''PENDENCIA_DEVOLVIDA''::text, ''PENDENCIA_VISIBILIDADE''::text, ''AVISO_FIXO''::text, ''LEMBRETE_AUTORIZADO''::text, ''LEMBRETE_DESLIGADO''::text])))' THEN
    RAISE EXCEPTION '160 rollback: CHECK de area_familia_eventos.tipo fora do formato da 160';
  END IF;
END $$;

DROP TRIGGER kidmais160_clientes_trg ON public.clientes;
DROP TRIGGER kidmais160_contrato_fluxos_apagar_trg ON public.contrato_fluxos;
DROP TRIGGER kidmais160_contrato_fluxos_trg ON public.contrato_fluxos;
DROP TRIGGER kidmais160_aniversariantes_trg ON public.aniversariantes;
DROP TRIGGER kidmais160_festas_trg ON public.festas;
DROP TRIGGER kidmais160_contratos_trg ON public.contratos;
DROP TRIGGER kidmais160_fechamentos_trg ON public.fechamentos;
DROP TABLE public.aniversario_lembrete_autorizacoes;
DROP FUNCTION public.kidmais160_encerramento_tecnico();
DROP FUNCTION public.kidmais160_revalidar(uuid[]);
DROP FUNCTION public.kidmais160_autorizacao_encerrar();
DROP FUNCTION public.kidmais160_autorizacao_inserir();
DROP FUNCTION public.kidmais160_vinculo_falha(uuid, uuid, uuid, uuid, uuid, uuid);
DROP FUNCTION public.kidmais160_crianca_exibida(uuid);
DROP FUNCTION public.kidmais160_principal_final(uuid, uuid);
DROP FUNCTION public.kidmais160_area_aberta(date, timestamptz);

-- CHECK da 125, byte a byte.
ALTER TABLE public.area_familia_eventos DROP CONSTRAINT area_familia_eventos_tipo_check;
ALTER TABLE public.area_familia_eventos ADD CONSTRAINT area_familia_eventos_tipo_check CHECK (tipo IN (
  'LINK_GERADO', 'LINK_REVOGADO', 'ENTRADA', 'SAIR', 'SAIR_DE_TODOS', 'BUFFET_DESCONECTOU',
  'PESSOA_CADASTRADA', 'PESSOA_REMOVIDA', 'CONTATO_ALTERADO', 'SESSOES_DERRUBADAS',
  'AVISO_PAGAMENTO', 'AVISO_PAGAMENTO_TRATADO', 'PENDENCIA_FEITA', 'PENDENCIA_DEVOLVIDA', 'PENDENCIA_VISIBILIDADE', 'AVISO_FIXO'));
COMMIT;
