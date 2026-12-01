-- Rollback da 102 (apresentação do salão). Só com autorização própria. Recusado (nada alterado) se houver QUALQUER
-- conteúdo novo: foto (inclusive removida), item, campo opcional preenchido, exclusivos não vazio, versão > 0 ou
-- declaração. Salões preexistentes com os valores neutros não impedem. Exportar não autoriza: a exportação não leva bytes.
-- As tabelas ficam em ACCESS EXCLUSIVE da conferência até o fim (nenhuma escrita entre a guarda e o DROP); timeout ou
-- deadlock abortam o down inteiro. Nada de CASCADE.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL search_path = public, pg_catalog;
DO $$
BEGIN
  IF to_regclass('public.agenda_salao_fotos') IS NULL OR to_regclass('public.agenda_salao_itens') IS NULL
    OR to_regclass('public.agenda_salao_itens_catalogo') IS NULL
    OR (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'agenda_saloes'
         AND column_name IN ('convidados_minimo', 'convidados_sentados', 'area_m2', 'idade_min', 'idade_max', 'frase',
                             'outra_festa_simultanea', 'exclusivos', 'fotos_referencia', 'declaracao_em', 'declaracao_por',
                             'declaracao_versao', 'conteudo_versao')) <> 13 THEN
    RAISE EXCEPTION '102 rollback: 102 ausente ou parcial; nada alterado';
  END IF;
END $$;
LOCK TABLE public.agenda_saloes, public.agenda_salao_fotos, public.agenda_salao_itens, public.agenda_salao_itens_catalogo IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM agenda_salao_fotos) THEN
    RAISE EXCEPTION '102 rollback: há fotos de salão (inclusive removidas); nada alterado';
  END IF;
  IF EXISTS (SELECT 1 FROM agenda_salao_itens) THEN
    RAISE EXCEPTION '102 rollback: há itens de salão; nada alterado';
  END IF;
  IF EXISTS (SELECT 1 FROM agenda_saloes
              WHERE convidados_minimo IS NOT NULL OR convidados_sentados IS NOT NULL OR area_m2 IS NOT NULL
                 OR idade_min IS NOT NULL OR idade_max IS NOT NULL OR frase IS NOT NULL OR outra_festa_simultanea IS NOT NULL
                 OR cardinality(exclusivos) <> 0 OR fotos_referencia IS NOT NULL OR declaracao_em IS NOT NULL
                 OR declaracao_por IS NOT NULL OR declaracao_versao IS NOT NULL OR conteudo_versao <> 0) THEN
    RAISE EXCEPTION '102 rollback: há salão com apresentação preenchida, versão ou declaração; nada alterado';
  END IF;
END $$;

DROP TRIGGER agenda_salao_fotos_102_truncate_trg ON public.agenda_salao_fotos;
DROP TRIGGER agenda_salao_fotos_102_depois_trg ON public.agenda_salao_fotos;
DROP TRIGGER agenda_salao_fotos_102_antes_trg ON public.agenda_salao_fotos;
DROP TABLE public.agenda_salao_fotos;
DROP TRIGGER agenda_salao_itens_102_truncate_trg ON public.agenda_salao_itens;
DROP TRIGGER agenda_salao_itens_102_depois_trg ON public.agenda_salao_itens;
DROP TRIGGER agenda_salao_itens_102_antes_trg ON public.agenda_salao_itens;
DROP TABLE public.agenda_salao_itens;
DROP TRIGGER agenda_salao_itens_catalogo_102_truncate_trg ON public.agenda_salao_itens_catalogo;
DROP TRIGGER agenda_salao_itens_catalogo_102_imutavel_trg ON public.agenda_salao_itens_catalogo;
DROP TABLE public.agenda_salao_itens_catalogo;
DROP TRIGGER agenda_saloes_102_conteudo_trg ON public.agenda_saloes;
ALTER TABLE public.agenda_saloes
  DROP CONSTRAINT agenda_saloes_102_minimo_ck,
  DROP CONSTRAINT agenda_saloes_102_sentados_ck,
  DROP CONSTRAINT agenda_saloes_102_area_ck,
  DROP CONSTRAINT agenda_saloes_102_idade_ck,
  DROP CONSTRAINT agenda_saloes_102_frase_ck,
  DROP CONSTRAINT agenda_saloes_102_exclusivos_ck,
  DROP CONSTRAINT agenda_saloes_102_fotos_referencia_ck,
  DROP CONSTRAINT agenda_saloes_102_declaracao_ck,
  DROP CONSTRAINT agenda_saloes_102_versao_ck,
  DROP COLUMN convidados_minimo,
  DROP COLUMN convidados_sentados,
  DROP COLUMN area_m2,
  DROP COLUMN idade_min,
  DROP COLUMN idade_max,
  DROP COLUMN frase,
  DROP COLUMN outra_festa_simultanea,
  DROP COLUMN exclusivos,
  DROP COLUMN fotos_referencia,
  DROP COLUMN declaracao_em,
  DROP COLUMN declaracao_por,
  DROP COLUMN declaracao_versao,
  DROP COLUMN conteudo_versao;
DROP FUNCTION public.kidmais102_foto_depois();
DROP FUNCTION public.kidmais102_foto_antes();
DROP FUNCTION public.kidmais102_item_depois();
DROP FUNCTION public.kidmais102_item_antes();
DROP FUNCTION public.kidmais102_catalogo_imutavel();
DROP FUNCTION public.kidmais102_sem_truncate();
DROP FUNCTION public.kidmais102_invalidar_salao(uuid);
DROP FUNCTION public.kidmais102_salao_conteudo();
DROP FUNCTION public.kidmais102_exclusivos_validos(text[]);
COMMIT;
