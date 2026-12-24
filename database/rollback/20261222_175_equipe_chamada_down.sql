-- Volta da 175 para a anterior. Somente antes do uso: recusa se houver convite em ESPERA, convite de chamada (chamada_id
-- preenchido), aceite em vaga diferente da do convite ou evento de um tipo novo da 175. O aceite e o histórico são imutáveis:
-- com dados da 175, a volta é restauração (PITR) ou desligar EQUIPE_ENABLED (o código anterior não chama em lote).
-- Devolve as restrições e o índice da 168 com as mesmas definições e nomes, tira o gatilho, a função e a coluna da 175 e devolve a função de remarcação da 168.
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

-- A função do gatilho de remarcação volta ao corpo exato da 168.
CREATE OR REPLACE FUNCTION public.kidmais168_remarcacao_encerra_ofertas() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $f$
DECLARE
  antes jsonb;
  depois jsonb;
  motivo text;
  festas_ids uuid[];
BEGIN
  IF TG_TABLE_NAME = 'contrato_fluxos' THEN
    SELECT v.snapshot -> 'evento' INTO antes FROM public.contrato_versoes v WHERE v.id = OLD.versao_vigente_id;
    SELECT v.snapshot -> 'evento' INTO depois FROM public.contrato_versoes v WHERE v.id = NEW.versao_vigente_id;
    IF left(antes ->> 'data', 10) IS NOT DISTINCT FROM left(depois ->> 'data', 10)
       AND left(antes ->> 'horarioInicio', 5) IS NOT DISTINCT FROM left(depois ->> 'horarioInicio', 5)
       AND left(antes ->> 'horarioFim', 5) IS NOT DISTINCT FROM left(depois ->> 'horarioFim', 5) THEN
      RETURN NULL;
    END IF;
    motivo := 'A festa foi remarcada.';
    SELECT array_agg(f.id) INTO festas_ids FROM public.festas f WHERE f.contrato_id = NEW.contrato_id;
  ELSE
    motivo := 'A festa mudou de unidade ou salão.';
    SELECT array_agg(f.id) INTO festas_ids FROM public.festas f JOIN public.contratos c ON c.id = f.contrato_id WHERE c.fechamento_id = NEW.id;
  END IF;
  IF festas_ids IS NULL OR NOT EXISTS (SELECT 1 FROM public.festa_vaga_ofertas o WHERE o.festa_id = ANY (festas_ids) AND o.estado = 'ABERTA') THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM public.festa_vagas v WHERE v.festa_id = ANY (festas_ids)
    AND EXISTS (SELECT 1 FROM public.festa_vaga_ofertas o WHERE o.vaga_id = v.id AND o.estado = 'ABERTA') ORDER BY v.id FOR UPDATE OF v;
  -- Um só relógio (r5, P3 do Astra): estado, encerramento, motivo e evento com o mesmo instante.
  WITH agora AS (SELECT clock_timestamp() AS t), fim AS (
    UPDATE public.festa_vaga_ofertas o SET estado = CASE WHEN agora.t >= o.prazo THEN 'VENCIDA' ELSE 'REVOGADA' END,
        encerrada_em = agora.t, motivo_fim = CASE WHEN agora.t >= o.prazo THEN 'Prazo encerrado' ELSE motivo END
      FROM agora WHERE o.festa_id = ANY (festas_ids) AND o.estado = 'ABERTA'
      RETURNING o.empresa_id, o.festa_id, o.vaga_id, o.reserva_id, o.id, o.prestador_id, o.estado, o.motivo_fim, o.encerrada_em)
  INSERT INTO public.festa_equipe_convite_eventos (empresa_id, festa_id, vaga_id, reserva_id, oferta_id, prestador_id, tipo, origem, dados, criado_em)
    SELECT fim.empresa_id, fim.festa_id, fim.vaga_id, fim.reserva_id, fim.id, fim.prestador_id,
           CASE fim.estado WHEN 'VENCIDA' THEN 'OFERTA_VENCIDA' ELSE 'OFERTA_REVOGADA' END, 'SISTEMA', jsonb_build_object('motivo', fim.motivo_fim),
           fim.encerrada_em
      FROM fim;
  RETURN NULL;
END $f$;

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
