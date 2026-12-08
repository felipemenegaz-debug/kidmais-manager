-- 154 — Promoção como desconto no pacote por data (fase 2, modelo A de Felipe, 07/12/2026). PREPARADA, NÃO APLICADA.
-- Também: fechamento_revisoes.desconto_titulo (texto, nulo), o título da cotação da revisão operacional preparada.
-- A promoção passa a ter só o percentual no PACOTE (1 a 50), somado ao desconto do dia da semana (teto de 50% na soma, no código),
-- os dias da semana em que vale (vazio = todos; o dia é sempre o da FESTA) e a base do período: 'festa' (a data da festa cai em
-- [inicio, fim]) ou 'fechamento' (o dia de hoje em America/Sao_Paulo cai em [inicio, fim]). As colunas de Pix e cartão da 153 ficam,
-- sem uso pelo código: uma linha é do modelo antigo (só Pix/cartão, pacote 0) ou do novo (só pacote); nunca as duas coisas.
-- O gatilho da 153 (no máximo uma ativa por dia, qualquer uma) dá lugar ao da 154: só promoções de PACOTE ativas da mesma empresa
-- e da MESMA base, com períodos que se cruzam e dias da semana que se cruzam, se recusam (23P01); linhas do modelo antigo não
-- entram na conta. Mesma trava consultiva por empresa e mesmo READ COMMITTED da 153. Aditiva para os dados: nenhuma linha existente
-- muda de valor (as colunas novas entram com padrão). Com a 154 presente, a evidência vigente da 153 é o postcheck da 154
-- (gen.SUCESSORA_DE_CORPO). Antecessora no registro: 153.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.empresa_promocoes_pagamento') IS NULL
     OR to_regprocedure('public.kidmais153_promocao_sem_sobreposicao()') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.empresa_promocoes_pagamento'::regclass AND conname = 'kidmais153_percentuais') THEN
    RAISE EXCEPTION '154 exige a 153 íntegra.';
  END IF;
  IF to_regprocedure('public.kidmais154_promocao_sem_sobreposicao()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'empresa_promocoes_pagamento'
                 AND column_name IN ('pacote_percentual', 'dias_semana', 'base'))
     OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'fechamento_revisoes'
                 AND column_name = 'desconto_titulo') THEN
    RAISE EXCEPTION '154 já aplicada.';
  END IF;
END $$;

DROP TRIGGER kidmais153_sem_sobreposicao ON public.empresa_promocoes_pagamento;
DROP FUNCTION public.kidmais153_promocao_sem_sobreposicao();

ALTER TABLE public.empresa_promocoes_pagamento
  ADD COLUMN pacote_percentual integer NOT NULL DEFAULT 0,
  ADD COLUMN dias_semana smallint[] NOT NULL DEFAULT '{}',
  ADD COLUMN base text NOT NULL DEFAULT 'fechamento',
  DROP CONSTRAINT kidmais153_percentuais,
  ADD CONSTRAINT kidmais154_percentuais CHECK (pix_avista_percentual BETWEEN 0 AND 100 AND pix_parcelado_percentual BETWEEN 0 AND 100
    AND cartao_percentual BETWEEN 0 AND 100 AND pacote_percentual BETWEEN 0 AND 50
    AND pix_avista_percentual + pix_parcelado_percentual + cartao_percentual + pacote_percentual > 0
    AND (pacote_percentual = 0 OR pix_avista_percentual + pix_parcelado_percentual + cartao_percentual = 0)),
  -- 1 = segunda … 7 = domingo (ISODOW); elementos nulos não passam no <@; vazio = todos os dias.
  ADD CONSTRAINT kidmais154_dias CHECK (dias_semana <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[] AND cardinality(dias_semana) <= 7
    AND (cardinality(dias_semana) = 0 OR array_ndims(dias_semana) = 1)),
  ADD CONSTRAINT kidmais154_base CHECK (base IN ('festa', 'fechamento'));

-- Como na 153: a trava é tomada antes da conferência e a escrita de promoção de pacote ativa só é aceita em READ COMMITTED.
CREATE FUNCTION public.kidmais154_promocao_sem_sobreposicao() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.empresa_id IS DISTINCT FROM OLD.empresa_id THEN
    RAISE EXCEPTION 'A empresa da promoção não muda.' USING ERRCODE = '23514', CONSTRAINT = 'kidmais153_empresa_fixa';
  END IF;
  IF NEW.ativa AND NEW.pacote_percentual > 0 THEN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'Promoção ativa só é gravada em READ COMMITTED.' USING ERRCODE = '55000', CONSTRAINT = 'kidmais153_isolamento';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('promocoes-pagamento:' || NEW.empresa_id::text, 0));
    IF EXISTS (SELECT 1 FROM public.empresa_promocoes_pagamento p
                WHERE p.empresa_id = NEW.empresa_id AND p.ativa AND p.pacote_percentual > 0 AND p.id <> NEW.id
                  AND p.base = NEW.base AND p.inicio <= NEW.fim AND NEW.inicio <= p.fim
                  AND (cardinality(p.dias_semana) = 0 OR cardinality(NEW.dias_semana) = 0 OR p.dias_semana && NEW.dias_semana)) THEN
      RAISE EXCEPTION 'Já existe promoção ativa que cruza este período nos mesmos dias.' USING ERRCODE = '23P01', CONSTRAINT = 'kidmais154_sem_sobreposicao';
    END IF;
  END IF;
  RETURN NEW;
END $f$;

CREATE TRIGGER kidmais154_sem_sobreposicao BEFORE INSERT OR UPDATE ON public.empresa_promocoes_pagamento
  FOR EACH ROW EXECUTE FUNCTION public.kidmais154_promocao_sem_sobreposicao();

-- Astra r4 P2: o título do desconto da cotação feita ao preparar a revisão operacional (com o nome da promoção somada). Ao aplicar,
-- vira o título da nova fotografia do pacote. Nulo = sem cotação nova (preço histórico preservado ou desconto mantido da festa
-- fechada): a fotografia segue as regras de antes. Fora do hash da revisão (descreve a origem; percentual e valores já estão nele).
ALTER TABLE public.fechamento_revisoes ADD COLUMN desconto_titulo text;

COMMIT;
