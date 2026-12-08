-- Volta da 154 para a 153. Somente sem promoção de PACOTE gravada (ativa ou não) e sem tentativa ativa no registro: as linhas do
-- modelo antigo (só Pix/cartão) voltam a valer como na 153. Fechamentos já gravados guardam o percentual somado e o título: não mudam.
-- O corpo da função da 153 é recriado byte a byte (o postcheck da 153 fixa o sha256 dele).
-- Confirmação: SET kidmais.rollback_154 = 'remover-promocoes-pacote-vazias';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_154', true) IS DISTINCT FROM 'remover-promocoes-pacote-vazias' THEN
    RAISE EXCEPTION '154 rollback: confirme com SET kidmais.rollback_154 = ''remover-promocoes-pacote-vazias''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '154 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:154'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:154')) THEN
    RAISE EXCEPTION '154 rollback: o registro de migrations está usando a 154 agora';
  END IF;
END $$;

LOCK TABLE public.empresa_promocoes_pagamento, public.fechamento_revisoes IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '154' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '154 rollback: a 154 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.empresa_promocoes_pagamento WHERE pacote_percentual > 0) THEN
    RAISE EXCEPTION '154 rollback: há promoções de pacote gravadas';
  END IF;
  -- O título da cotação guardado numa revisão ainda não aplicada sairia com a coluna: recusar em vez de perder a origem.
  IF EXISTS (SELECT 1 FROM public.fechamento_revisoes WHERE desconto_titulo IS NOT NULL AND estado IN ('EM_ELABORACAO', 'CONGELADA')) THEN
    RAISE EXCEPTION '154 rollback: há revisão operacional pendente com título de desconto da 154';
  END IF;
  -- A regra da 153 (uma ativa por período, por empresa) não vale sob a 154: recusar se a volta deixaria duas cruzando.
  IF EXISTS (SELECT 1 FROM public.empresa_promocoes_pagamento a JOIN public.empresa_promocoes_pagamento b
               ON b.empresa_id = a.empresa_id AND b.id > a.id AND b.ativa AND b.inicio <= a.fim AND a.inicio <= b.fim
              WHERE a.ativa) THEN
    RAISE EXCEPTION '154 rollback: há promoções ativas da mesma empresa cruzando o período (proibido na 153)';
  END IF;
END $$;

DROP TRIGGER kidmais154_sem_sobreposicao ON public.empresa_promocoes_pagamento;
DROP FUNCTION public.kidmais154_promocao_sem_sobreposicao();
ALTER TABLE public.empresa_promocoes_pagamento
  DROP CONSTRAINT kidmais154_percentuais,
  DROP CONSTRAINT kidmais154_dias,
  DROP CONSTRAINT kidmais154_base,
  DROP COLUMN pacote_percentual,
  DROP COLUMN dias_semana,
  DROP COLUMN base,
  ADD CONSTRAINT kidmais153_percentuais CHECK (pix_avista_percentual BETWEEN 0 AND 100 AND pix_parcelado_percentual BETWEEN 0 AND 100
    AND cartao_percentual BETWEEN 0 AND 100 AND pix_avista_percentual + pix_parcelado_percentual + cartao_percentual > 0);
ALTER TABLE public.fechamento_revisoes DROP COLUMN desconto_titulo;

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
