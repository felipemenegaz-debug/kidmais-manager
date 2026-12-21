-- Somente leitura. Confere o que a 170 deixa: o CHECK kidmais167_eventos_tipo_check com a lista da 167 mais SUGESTAO_APLICADA
-- (definição exata, CHECK e validado) e o conjunto inteiro de restrições de festa_equipe_eventos pelo mesmo sha256 que o postcheck
-- da 167 usa (com a 170 presente, esse sha256 é a evidência vigente da 167 para a tabela: SUCESSORA_DE_TRECHO '167' via '170').
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.festa_equipe_eventos') IS NULL OR to_regclass('public.equipe_regras') IS NULL THEN
    RAISE EXCEPTION '170: tabela ausente';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.festa_equipe_eventos'::regclass AND conname = 'kidmais167_eventos_tipo_check'
                  AND contype = 'c' AND convalidated AND pg_get_constraintdef(oid) = 'CHECK ((tipo = ANY (ARRAY[''PRESTADOR_CRIADO''::text, ''PRESTADOR_ATUALIZADO''::text, ''VAGA_CRIADA''::text, ''VAGA_ATUALIZADA''::text, ''VAGA_ENCERRADA''::text, ''TITULAR_DESIGNADO''::text, ''TITULAR_TROCADO''::text, ''TITULAR_REMOVIDO''::text, ''VALOR_CONFIRMADO''::text, ''TURNO_REVISADO''::text, ''EQUIPE_ENCERRADA_CANCELAMENTO''::text, ''EQUIPE_ENCERRADA_FESTA_REMOVIDA''::text, ''SUGESTAO_APLICADA''::text])))') THEN
    RAISE EXCEPTION '170: CHECK de tipos de festa_equipe_eventos divergente';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.festa_equipe_eventos'::regclass AND contype <> 'n')
     IS DISTINCT FROM '03e70e858d2d2e5565d3f2479490f7ef3fe5003bb46e4d2898fa2eb2095f128f' THEN
    RAISE EXCEPTION '170: restrições de festa_equipe_eventos divergentes';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais170\_%') OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais170\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais170\_%') OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais170\_%') THEN
    RAISE EXCEPTION '170: objeto kidmais170_* inesperado';
  END IF;
END $$;
