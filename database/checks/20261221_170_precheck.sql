-- Somente leitura. O registro só instala a 170 sobre a 167 e a 169, com o CHECK de tipos de festa_equipe_eventos EXATAMENTE como a
-- 167 o deixou (definição e validado) e sem o tipo SUGESTAO_APLICADA.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.festa_equipe_eventos') IS NULL OR to_regclass('public.festa_vagas') IS NULL THEN
    RAISE EXCEPTION '170 requer a 167';
  END IF;
  IF to_regclass('public.equipe_regras') IS NULL OR to_regclass('public.equipe_regra_faixa_funcoes') IS NULL THEN
    RAISE EXCEPTION '170 requer a 169';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais170\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais170\_%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais170\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais170\_%') THEN
    RAISE EXCEPTION '170 já presente ou divergente';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.festa_equipe_eventos'::regclass AND conname = 'kidmais167_eventos_tipo_check'
                  AND contype = 'c' AND convalidated AND pg_get_constraintdef(oid) = 'CHECK ((tipo = ANY (ARRAY[''PRESTADOR_CRIADO''::text, ''PRESTADOR_ATUALIZADO''::text, ''VAGA_CRIADA''::text, ''VAGA_ATUALIZADA''::text, ''VAGA_ENCERRADA''::text, ''TITULAR_DESIGNADO''::text, ''TITULAR_TROCADO''::text, ''TITULAR_REMOVIDO''::text, ''VALOR_CONFIRMADO''::text, ''TURNO_REVISADO''::text, ''EQUIPE_ENCERRADA_CANCELAMENTO''::text, ''EQUIPE_ENCERRADA_FESTA_REMOVIDA''::text])))') THEN
    RAISE EXCEPTION '170: CHECK de tipos de festa_equipe_eventos diferente do da 167 (já aplicada ou divergente)';
  END IF;
END $$;
