-- Somente leitura. A 143 exige a 005 (configuracao_agenda com tolerancia_inicio_minutos e passo_inicio_minutos) e ainda não pode
-- estar aplicada: coluna homônima (qualquer tipo ou default) ou restrição kidmais_143_* já existente é divergência e recusa.
DO $$
BEGIN
  IF to_regclass('public.configuracao_agenda') IS NULL OR (
       SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.configuracao_agenda'::regclass
          AND attname IN ('tolerancia_inicio_minutos', 'passo_inicio_minutos') AND NOT attisdropped) <> 2 THEN
    RAISE EXCEPTION '143 requer configuracao_agenda.tolerancia_inicio_minutos e passo_inicio_minutos (005)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.configuracao_agenda'::regclass AND attname = 'tolerancia_inicio_depois_minutos' AND NOT attisdropped) THEN
    RAISE EXCEPTION '143 já presente ou divergente: configuracao_agenda.tolerancia_inicio_depois_minutos já existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais\_143\_%') THEN
    RAISE EXCEPTION '143 divergente: já existe restrição kidmais_143_*';
  END IF;
END $$;
