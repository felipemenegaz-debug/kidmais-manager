-- Somente leitura. O registro só instala a 182 sobre a 167, sem nada kidmais182_* e sem vaga com horário fora do minuto cheio
-- (segundos e microssegundos zerados em inicio e fim). Vaga fora do minuto não é corrigida aqui: a correção é decisão de Felipe.
DO $$
DECLARE
  fora bigint;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regclass('public.festa_vagas') IS NULL THEN
    RAISE EXCEPTION '182 requer a 167';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais182\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais182\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais182\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais182\_%') THEN
    RAISE EXCEPTION '182 já presente ou divergente';
  END IF;
  SELECT count(*) INTO fora FROM public.festa_vagas
    WHERE mod((extract(epoch FROM inicio) * 1000000)::bigint, 60000000) <> 0 OR mod((extract(epoch FROM fim) * 1000000)::bigint, 60000000) <> 0;
  IF fora > 0 THEN
    RAISE EXCEPTION '182: % vaga(s) com horário fora do minuto cheio', fora;
  END IF;
END $$;
