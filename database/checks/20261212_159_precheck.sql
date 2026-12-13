DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.marketing_contatos'::regclass
    AND conname='marketing_contatos_status' AND convalidated)
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.marketing_contatos'::regclass
    AND conname='oportunidades_contato_perda_ck' AND convalidated)
    THEN RAISE EXCEPTION '159 exige as restrições de status e perda das migrations 085 e 122'; END IF;
END $$;
