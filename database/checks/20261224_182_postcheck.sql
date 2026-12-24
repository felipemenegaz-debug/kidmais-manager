-- Somente leitura. Confere o que a 182 deixa: o CHECK de minuto cheio em festa_vagas (definição exata e validado), nada mais
-- kidmais182_* no banco e o conjunto inteiro de restrições de festa_vagas (mesma conta do postcheck da 167). Com a 182 presente,
-- o registro confere a 167 com esse hash no lugar do dela (SUCESSORA_DE_TRECHO '167' via '182' em
-- scripts/migration-generico-production.cjs).
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.festa_vagas') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais182_vagas_minuto_check') THEN
    RAISE EXCEPTION '182: ausente';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.festa_vagas'::regclass AND conname = 'kidmais182_vagas_minuto_check'
        AND contype = 'c' AND convalidated
        AND pg_get_constraintdef(oid) = 'CHECK (((mod(((EXTRACT(epoch FROM inicio) * (1000000)::numeric))::bigint, (60000000)::bigint) = 0) AND (mod(((EXTRACT(epoch FROM fim) * (1000000)::numeric))::bigint, (60000000)::bigint) = 0)))') <> 1 THEN
    RAISE EXCEPTION '182: CHECK de minuto cheio divergente';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conname LIKE 'kidmais182\_%') <> 1
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais182\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais182\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais182\_%') THEN
    RAISE EXCEPTION '182: objetos kidmais182_* divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_vagas'::regclass AND contype <> 'n')
     IS DISTINCT FROM '23186474f3bae36d4f8b40204a0a150bf3643227cc46543ec485ee504a1ebabf' THEN
    RAISE EXCEPTION '182: restrições de festa_vagas divergentes';
  END IF;
END $$;
