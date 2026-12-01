-- Somente leitura. A 145 exige a 130 (aceites, recebimentos e o índice único fechamentos(empresa_id, id, cliente_id)) e a 131
-- (pre_reserva_recebimentos.motivo_sem_garantia), e ainda não pode estar aplicada: tabela, função ou restrição kidmais145_* já
-- existente é divergência e recusa.
DO $$
BEGIN
  IF to_regclass('public.pre_reserva_aceites') IS NULL OR to_regclass('public.pre_reserva_recebimentos') IS NULL
     OR to_regclass('public.pre_reserva_fechamento_titular') IS NULL THEN
    RAISE EXCEPTION '145 requer a 130 (pre_reserva_aceites, pre_reserva_recebimentos e pre_reserva_fechamento_titular)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.pre_reserva_recebimentos'::regclass
                   AND attname = 'motivo_sem_garantia' AND NOT attisdropped) THEN
    RAISE EXCEPTION '145 requer a 131 (pre_reserva_recebimentos.motivo_sem_garantia)';
  END IF;
  IF to_regclass('public.pre_reserva_comprovantes') IS NOT NULL OR to_regclass('public.pre_reserva_comprovante_avisos') IS NOT NULL THEN
    RAISE EXCEPTION '145 já presente ou divergente: tabela de comprovantes já existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais145\_%')
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais145\_%') THEN
    RAISE EXCEPTION '145 divergente: já existe função ou restrição kidmais145_*';
  END IF;
END $$;
