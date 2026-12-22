-- Volta da 175 para a anterior. Somente antes do uso: recusa se houver convite em ESPERA, convite de chamada (chamada_id
-- preenchido), aceite em vaga diferente da do convite ou evento de um tipo novo da 175. O aceite e o histórico são imutáveis:
-- com dados da 175, a volta é restauração (PITR) ou desligar EQUIPE_ENABLED (o código anterior não chama em lote).
-- Devolve as restrições e o índice da 168 com as mesmas definições e nomes, tira o gatilho, a função e a coluna da 175.
-- Privilégios de quem roda: posse de festa_vaga_ofertas, festa_vaga_aceites, festa_equipe_convite_eventos e da função, e SELECT
-- em operacao_migration_tentativas (129), que esta volta lê para recusar quando a 175 tem tentativa ativa no registro.
-- Confirmação: SET kidmais.rollback_175 = 'remover-chamada-sem-uso';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_175', true) IS DISTINCT FROM 'remover-chamada-sem-uso' THEN
    RAISE EXCEPTION '175 rollback: confirme com SET kidmais.rollback_175 = ''remover-chamada-sem-uso''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '175 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:175'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:175')) THEN
    RAISE EXCEPTION '175 rollback: o registro de migrations está usando a 175 agora';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'festa_vaga_ofertas' AND column_name = 'chamada_id')
     OR to_regprocedure('public.kidmais175_aceite_da_chamada()') IS NULL THEN
    RAISE EXCEPTION '175 rollback: a 175 não está aplicada';
  END IF;
END $$;

-- Mesma ordem de travas das tabelas da 168 (oferta → aceite → evento).
LOCK TABLE public.festa_vaga_ofertas, public.festa_vaga_aceites, public.festa_equipe_convite_eventos IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '175' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '175 rollback: a 175 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.festa_vaga_ofertas WHERE chamada_id IS NOT NULL OR estado = 'ESPERA')
     OR EXISTS (SELECT 1 FROM public.festa_vaga_aceites a JOIN public.festa_vaga_ofertas o ON o.id = a.oferta_id WHERE o.vaga_id <> a.vaga_id)
     OR EXISTS (SELECT 1 FROM public.festa_equipe_convite_eventos
                 WHERE tipo IN ('CHAMADA_CRIADA', 'APROVACAO_PELO_PADRAO', 'OFERTA_EM_ESPERA', 'ESPERA_REABERTA')) THEN
    RAISE EXCEPTION '175 rollback: há chamadas em lote gravadas';
  END IF;
END $$;

DROP TRIGGER kidmais175_aceites_da_chamada ON public.festa_vaga_aceites;
DROP FUNCTION public.kidmais175_aceite_da_chamada();

ALTER TABLE public.festa_equipe_convite_eventos
  DROP CONSTRAINT kidmais175_eventos_tipo_check,
  ADD CONSTRAINT kidmais168_eventos_tipo_check CHECK (tipo IN ('RESERVA_ADICIONADA', 'RESERVA_REORDENADA', 'RESERVA_REMOVIDA', 'RESERVA_APROVADA', 'APROVACAO_INVALIDADA',
    'OFERTA_CRIADA', 'LINK_GERADO', 'LINK_ABERTO', 'OFERTA_ACEITA', 'OFERTA_RECUSADA', 'OFERTA_VENCIDA', 'OFERTA_REVOGADA',
    'ACEITE_ENCERRADO'));

ALTER TABLE public.festa_vaga_aceites
  DROP CONSTRAINT kidmais175_aceites_oferta_fk,
  ADD CONSTRAINT kidmais168_aceites_oferta_fk FOREIGN KEY (empresa_id, oferta_id, vaga_id, festa_id, prestador_id)
    REFERENCES public.festa_vaga_ofertas(empresa_id, id, vaga_id, festa_id, prestador_id);

DROP INDEX public.kidmais175_ofertas_espera_idx;
DROP INDEX public.kidmais175_ofertas_chamada_idx;
DROP INDEX public.kidmais175_ofertas_aberta_uk;
CREATE UNIQUE INDEX kidmais168_ofertas_aberta_uk ON public.festa_vaga_ofertas (vaga_id) WHERE estado = 'ABERTA';
ALTER TABLE public.festa_vaga_ofertas
  DROP CONSTRAINT kidmais175_ofertas_festa_uk,
  DROP CONSTRAINT kidmais175_ofertas_espera_check,
  DROP CONSTRAINT kidmais175_ofertas_fim_check,
  DROP CONSTRAINT kidmais175_ofertas_estado_check,
  ADD CONSTRAINT kidmais168_ofertas_estado_check CHECK (estado IN ('ABERTA', 'ACEITA', 'RECUSADA', 'VENCIDA', 'REVOGADA')),
  ADD CONSTRAINT kidmais168_ofertas_fim_check CHECK ((estado = 'ABERTA') = (encerrada_em IS NULL) AND (estado IN ('ABERTA', 'ACEITA')) = (motivo_fim IS NULL)),
  DROP COLUMN chamada_id;
COMMIT;
