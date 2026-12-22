-- 175 — Chamada em lote da equipe (M02, tela B, fatia B1a): chamar várias pessoas para as vagas iguais de uma função, o
-- primeiro aceite fica com a vaga e quem aceita depois de tudo preenchido entra na lista de espera.
-- PREPARADA, NÃO APLICADA. Plano: orquestracao/loop/m02-tela-b-equipe-20261222 (plano.md, tarefa.md, desenho-b1a.md),
-- tela B aprovada por Felipe em 21/12/2026 e decisões de 22/12/2026 ("Sim, as três").
--   1. festa_vaga_ofertas.chamada_id: a chamada em lote que criou o convite (nula nos convites da F2).
--   2. Estado ESPERA: aceitou quando as vagas iguais já tinham titular. encerrada_em = hora do aceite (ordem da fila) e
--      motivo nulo. Só convite de chamada fica em ESPERA.
--   3. Um convite ABERTA ou em ESPERA por (vaga, profissional), no lugar de um ABERTA por vaga. A regra "um convite da F2
--      aberto por vaga" continua no código (criar_oferta com a vaga travada).
--   4. O aceite de um convite de chamada pode ocupar outra vaga igual da mesma festa: a FK do aceite para a oferta deixa de
--      exigir a mesma vaga (exige a mesma empresa, festa e profissional) e um gatilho novo só aceita vaga diferente quando a
--      oferta é de chamada. A designação continua presa à vaga do aceite (gatilho kidmais168_aceite_conferir intacto).
--   5. Tipos novos no histórico dos convites: CHAMADA_CRIADA, APROVACAO_PELO_PADRAO, OFERTA_EM_ESPERA e ESPERA_REABERTA.
--   6. A remarcação (gatilho kidmais168_remarcacao_encerra_ofertas) encerra também a ESPERA, na mesma transação.
-- Nada muda de valor em linha existente; nenhuma tabela nova. Exige a 168. Antecessora no registro: 172 (provisória).
-- O código roda com e sem esta migration: a presença é conferida no catálogo a cada uso.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.festa_vaga_ofertas') IS NULL OR to_regclass('public.festa_vaga_aceites') IS NULL
     OR to_regclass('public.festa_equipe_convite_eventos') IS NULL THEN
    RAISE EXCEPTION '175 exige a 168.';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'festa_vaga_ofertas' AND column_name = 'chamada_id')
     OR to_regprocedure('public.kidmais175_aceite_da_chamada()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais175\_%') THEN
    RAISE EXCEPTION '175 já aplicada.';
  END IF;
END $$;

-- 1 a 3. Ofertas: chamada, estado ESPERA e o índice por (vaga, profissional).
ALTER TABLE public.festa_vaga_ofertas
  ADD COLUMN chamada_id uuid,
  DROP CONSTRAINT kidmais168_ofertas_estado_check,
  DROP CONSTRAINT kidmais168_ofertas_fim_check,
  ADD CONSTRAINT kidmais175_ofertas_estado_check CHECK (estado IN ('ABERTA', 'ACEITA', 'RECUSADA', 'VENCIDA', 'REVOGADA', 'ESPERA')),
  ADD CONSTRAINT kidmais175_ofertas_fim_check CHECK ((estado = 'ABERTA') = (encerrada_em IS NULL) AND (estado IN ('ABERTA', 'ACEITA', 'ESPERA')) = (motivo_fim IS NULL)),
  ADD CONSTRAINT kidmais175_ofertas_espera_check CHECK (estado <> 'ESPERA' OR chamada_id IS NOT NULL),
  ADD CONSTRAINT kidmais175_ofertas_festa_uk UNIQUE (empresa_id, id, festa_id, prestador_id);
DROP INDEX public.kidmais168_ofertas_aberta_uk;
CREATE UNIQUE INDEX kidmais175_ofertas_aberta_uk ON public.festa_vaga_ofertas (vaga_id, prestador_id) WHERE estado IN ('ABERTA', 'ESPERA');
CREATE INDEX kidmais175_ofertas_chamada_idx ON public.festa_vaga_ofertas (empresa_id, chamada_id) WHERE chamada_id IS NOT NULL;
CREATE INDEX kidmais175_ofertas_espera_idx ON public.festa_vaga_ofertas (festa_id) WHERE estado = 'ESPERA';

-- 4. Aceite: a oferta é da mesma empresa, festa e profissional; vaga diferente só para convite de chamada.
ALTER TABLE public.festa_vaga_aceites
  DROP CONSTRAINT kidmais168_aceites_oferta_fk,
  ADD CONSTRAINT kidmais175_aceites_oferta_fk FOREIGN KEY (empresa_id, oferta_id, festa_id, prestador_id)
    REFERENCES public.festa_vaga_ofertas(empresa_id, id, festa_id, prestador_id);

CREATE FUNCTION public.kidmais175_aceite_da_chamada() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $f$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.festa_vaga_ofertas o WHERE o.id = NEW.oferta_id AND o.empresa_id = NEW.empresa_id
                   AND (o.vaga_id = NEW.vaga_id OR o.chamada_id IS NOT NULL)) THEN
    RAISE EXCEPTION '175: o aceite em outra vaga só vale para convite de chamada' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais175_aceites_da_chamada BEFORE INSERT ON public.festa_vaga_aceites
  FOR EACH ROW EXECUTE FUNCTION public.kidmais175_aceite_da_chamada();

-- 5. Histórico: tipos novos.
ALTER TABLE public.festa_equipe_convite_eventos
  DROP CONSTRAINT kidmais168_eventos_tipo_check,
  ADD CONSTRAINT kidmais175_eventos_tipo_check CHECK (tipo IN ('RESERVA_ADICIONADA', 'RESERVA_REORDENADA', 'RESERVA_REMOVIDA', 'RESERVA_APROVADA',
    'APROVACAO_INVALIDADA', 'OFERTA_CRIADA', 'LINK_GERADO', 'LINK_ABERTO', 'OFERTA_ACEITA', 'OFERTA_RECUSADA', 'OFERTA_VENCIDA', 'OFERTA_REVOGADA',
    'ACEITE_ENCERRADO', 'CHAMADA_CRIADA', 'APROVACAO_PELO_PADRAO', 'OFERTA_EM_ESPERA', 'ESPERA_REABERTA'));

-- 6. Remarcação: a função do gatilho da 168 passa a encerrar também a lista de espera (ESPERA vencida pelo prazo vira VENCIDA),
--    na mesma transação da remarcação, com evento. Só troca a condição do estado; travas, motivos e eventos iguais aos da 168.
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
  IF festas_ids IS NULL OR NOT EXISTS (SELECT 1 FROM public.festa_vaga_ofertas o WHERE o.festa_id = ANY (festas_ids) AND o.estado IN ('ABERTA', 'ESPERA')) THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM public.festa_vagas v WHERE v.festa_id = ANY (festas_ids)
    AND EXISTS (SELECT 1 FROM public.festa_vaga_ofertas o WHERE o.vaga_id = v.id AND o.estado IN ('ABERTA', 'ESPERA')) ORDER BY v.id FOR UPDATE OF v;
  -- Um só relógio (r5, P3 do Astra): estado, encerramento, motivo e evento com o mesmo instante.
  WITH agora AS (SELECT clock_timestamp() AS t), fim AS (
    UPDATE public.festa_vaga_ofertas o SET estado = CASE WHEN agora.t >= o.prazo THEN 'VENCIDA' ELSE 'REVOGADA' END,
        encerrada_em = agora.t, motivo_fim = CASE WHEN agora.t >= o.prazo THEN 'Prazo encerrado' ELSE motivo END
      FROM agora WHERE o.festa_id = ANY (festas_ids) AND o.estado IN ('ABERTA', 'ESPERA')
      RETURNING o.empresa_id, o.festa_id, o.vaga_id, o.reserva_id, o.id, o.prestador_id, o.estado, o.motivo_fim, o.encerrada_em)
  INSERT INTO public.festa_equipe_convite_eventos (empresa_id, festa_id, vaga_id, reserva_id, oferta_id, prestador_id, tipo, origem, dados, criado_em)
    SELECT fim.empresa_id, fim.festa_id, fim.vaga_id, fim.reserva_id, fim.id, fim.prestador_id,
           CASE fim.estado WHEN 'VENCIDA' THEN 'OFERTA_VENCIDA' ELSE 'OFERTA_REVOGADA' END, 'SISTEMA', jsonb_build_object('motivo', fim.motivo_fim),
           fim.encerrada_em
      FROM fim;
  RETURN NULL;
END $f$;

COMMENT ON COLUMN public.festa_vaga_ofertas.chamada_id IS 'Chamada em lote que criou o convite (175, tela B); nula nos convites da F2.';
COMMIT;
