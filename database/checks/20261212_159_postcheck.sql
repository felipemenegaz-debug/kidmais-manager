DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.marketing_contatos'::regclass
    AND conname='marketing_contatos_triagem_ck' AND convalidated
    AND pg_get_constraintdef(oid) LIKE '%ARQUIVADO_ATENDIMENTO%' AND pg_get_constraintdef(oid) LIKE '%DUPLICADO%')
    OR EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.marketing_contatos'::regclass AND conname='marketing_contatos_status')
    THEN RAISE EXCEPTION '159 incompleta'; END IF;
END $$;
