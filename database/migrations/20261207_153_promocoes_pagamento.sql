-- 153 — Promoções de pagamento por empresa (ex.: Black Friday). PREPARADA, NÃO APLICADA.
-- Durante [inicio, fim] (dias inclusivos, data do fechamento em America/Sao_Paulo), os percentuais da promoção ativa SUBSTITUEM
-- os da forma de pagamento (077); o cartão pode ter desconto. Uma empresa tem no máximo uma promoção ativa por dia: o gatilho
-- recusa (23P01) períodos ativos que se cruzam, sob trava consultiva por empresa (a mesma do serviço). Sem DELETE pelo código:
-- excluir é desativar. Aditiva: nenhuma linha existente é tocada; o código funciona sem ela. Antecessora no registro: 152.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.empresas') IS NULL THEN
    RAISE EXCEPTION '153 exige empresas (031).';
  END IF;
  IF to_regclass('public.empresa_promocoes_pagamento') IS NOT NULL
     OR to_regprocedure('public.kidmais153_promocao_sem_sobreposicao()') IS NOT NULL THEN
    RAISE EXCEPTION '153 já aplicada.';
  END IF;
END $$;

CREATE TABLE public.empresa_promocoes_pagamento (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  nome text NOT NULL,
  inicio date NOT NULL,
  fim date NOT NULL,
  pix_avista_percentual integer NOT NULL,
  pix_parcelado_percentual integer NOT NULL,
  cartao_percentual integer NOT NULL,
  ativa boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais153_nome CHECK (nome = btrim(nome) AND char_length(nome) BETWEEN 3 AND 80),
  CONSTRAINT kidmais153_periodo CHECK (fim >= inicio),
  CONSTRAINT kidmais153_percentuais CHECK (pix_avista_percentual BETWEEN 0 AND 100 AND pix_parcelado_percentual BETWEEN 0 AND 100
    AND cartao_percentual BETWEEN 0 AND 100 AND pix_avista_percentual + pix_parcelado_percentual + cartao_percentual > 0)
);

CREATE INDEX kidmais153_ativas_idx ON public.empresa_promocoes_pagamento (empresa_id, inicio, fim) WHERE ativa;

-- A trava é tomada antes da conferência: em READ COMMITTED a consulta seguinte já vê a promoção que outra transação
-- gravou e confirmou enquanto esta esperava. Em REPEATABLE READ e SERIALIZABLE não veria (o snapshot é o do início da
-- transação, e a detecção do SERIALIZABLE não cobre um escritor em READ COMMITTED), então escrita de promoção ativa só é
-- aceita em READ COMMITTED (Astra r1 P2-1 e r2 P2). A empresa da promoção não muda.
CREATE FUNCTION public.kidmais153_promocao_sem_sobreposicao() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.empresa_id IS DISTINCT FROM OLD.empresa_id THEN
    RAISE EXCEPTION 'A empresa da promoção não muda.' USING ERRCODE = '23514', CONSTRAINT = 'kidmais153_empresa_fixa';
  END IF;
  IF NEW.ativa THEN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'Promoção ativa só é gravada em READ COMMITTED.' USING ERRCODE = '55000', CONSTRAINT = 'kidmais153_isolamento';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('promocoes-pagamento:' || NEW.empresa_id::text, 0));
    IF EXISTS (SELECT 1 FROM public.empresa_promocoes_pagamento p
                WHERE p.empresa_id = NEW.empresa_id AND p.ativa AND p.id <> NEW.id
                  AND p.inicio <= NEW.fim AND NEW.inicio <= p.fim) THEN
      RAISE EXCEPTION 'Já existe promoção ativa que cruza este período.' USING ERRCODE = '23P01', CONSTRAINT = 'kidmais153_sem_sobreposicao';
    END IF;
  END IF;
  RETURN NEW;
END $f$;

CREATE TRIGGER kidmais153_sem_sobreposicao BEFORE INSERT OR UPDATE ON public.empresa_promocoes_pagamento
  FOR EACH ROW EXECUTE FUNCTION public.kidmais153_promocao_sem_sobreposicao();

COMMIT;
