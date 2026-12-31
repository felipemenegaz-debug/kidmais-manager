-- Somente leitura. O registro só instala a 188 sobre a 016, as parcelas e a 166, sem as duas tabelas e sem nada kidmais188_* no banco.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regclass('public.festas') IS NULL OR to_regclass('public.pagamento_parcelas') IS NULL
     OR to_regclass('public.pix_a_conferir') IS NULL OR to_regclass('public.parcela_cobrancas_pix') IS NULL THEN
    RAISE EXCEPTION '188 requer a 016, as parcelas e a 166';
  END IF;
  IF to_regclass('public.lembrete_pausas') IS NOT NULL OR to_regclass('public.lembrete_liberacoes') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais188\_%') OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais188\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais188\_%') OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais188\_%') THEN
    RAISE EXCEPTION '188 já presente ou divergente';
  END IF;
END $$;
