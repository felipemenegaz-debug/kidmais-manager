-- 155 — Sites onde o buffet pode embutir a página pública do iA.Fest (iframe). PREPARADA, NÃO APLICADA.
-- Cada linha é uma origem (esquema + host + porta opcional, sem caminho) que entra no frame-ancestors das páginas /e/<código>/...
-- Até 3 por empresa (D-IF-2): posicao 1..3, única por empresa; a mesma origem não se repete na empresa. https sempre; http só
-- para localhost (teste local). Sem linha = ninguém embute (frame-ancestors 'none'). Aditiva: nenhuma linha existente é tocada;
-- o código funciona sem ela (trata a tabela ausente como lista vazia). Antecessora no registro: 146.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.empresas') IS NULL THEN
    RAISE EXCEPTION '155 exige empresas (031).';
  END IF;
  IF to_regclass('public.pagina_embutida_origens') IS NOT NULL THEN
    RAISE EXCEPTION '155 já aplicada.';
  END IF;
END $$;

CREATE TABLE public.pagina_embutida_origens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  posicao smallint NOT NULL,
  origem text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais155_posicao CHECK (posicao BETWEEN 1 AND 3),
  CONSTRAINT kidmais155_origem CHECK (char_length(origem) <= 270 AND (
    origem ~ '^https://(?=[a-z0-9.-]{1,253}(:[0-9]+)?$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]([a-z0-9-]{0,61}[a-z0-9])?(:(?!443$)(?:6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?$'
    OR origem ~ '^http://localhost(:(?!80$)(?:6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?$')),
  CONSTRAINT kidmais155_empresa_posicao UNIQUE (empresa_id, posicao),
  CONSTRAINT kidmais155_empresa_origem UNIQUE (empresa_id, origem)
);

COMMIT;
