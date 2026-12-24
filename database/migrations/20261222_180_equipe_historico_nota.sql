-- 180 — Histórico de festas do freelancer e registro do que aconteceu em cada escala (M02-F5b, fatia 2), base da nota.
-- PREPARADA, NÃO APLICADA. Número reservado em orquestracao/relatos.md (22/12/2026). Tarefa: orquestracao/loop/m02-f5b-cadastro-nota-20261222.
-- Decisões de Felipe (22/12/2026): nota de 0 a 5 calculada pelo sistema, igual para freelancer e buffet; os dois lados podem
-- contestar; escala sem registro conta como cumprida 3 dias depois do fim; escala antiga aparece e não entra na nota.
--   1. equipe_historico_inicio: uma linha só, com a hora em que o registro começou neste ambiente. Escala anterior não conta.
--   2. equipe_escala_fatos: o que aconteceu, no máximo um por escala (festa_designacoes), com quem registrou, a hora do aviso, o
--      turno como estava no registro e a contestação do outro lado. RETIRADO: o registro foi desfeito e a escala volta a "sem registro".
--   3. equipe_escala_fato_eventos: histórico do registro (registrar, corrigir, contestar, manter, retirar), só acrescenta.
-- A nota não é gravada: sai dos fatos a cada leitura. Nenhuma função, nenhum gatilho e nenhuma tabela existente muda. As FKs pedem SHARE
-- ROW EXCLUSIVE em festa_designacoes, usuarios_administrativos e equipe_pessoas durante a criação, até o COMMIT.
-- Exige a 168 e a 171. O código roda sem ela: a presença é conferida no catálogo.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.festa_vaga_aceites') IS NULL OR to_regclass('public.equipe_pessoas') IS NULL THEN
    RAISE EXCEPTION '180 exige a 168 e a 171.';
  END IF;
  IF to_regclass('public.equipe_historico_inicio') IS NOT NULL OR to_regclass('public.equipe_escala_fatos') IS NOT NULL
     OR to_regclass('public.equipe_escala_fato_eventos') IS NOT NULL THEN
    RAISE EXCEPTION '180 já aplicada.';
  END IF;
END $$;

-- 1. Começo do registro.
CREATE TABLE public.equipe_historico_inicio (
  unico boolean PRIMARY KEY DEFAULT true,
  desde timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais180_inicio_unico_check CHECK (unico)
);
INSERT INTO public.equipe_historico_inicio DEFAULT VALUES;

-- 2. O que aconteceu na escala.
CREATE TABLE public.equipe_escala_fatos (
  designacao_id uuid PRIMARY KEY,
  empresa_id uuid NOT NULL,
  vaga_id uuid NOT NULL,
  prestador_id uuid NOT NULL,
  tipo text NOT NULL,
  lado text NOT NULL,
  avisado_em timestamptz,
  turno_inicio timestamptz NOT NULL,
  turno_fim timestamptz NOT NULL,
  observacao text,
  revisao integer NOT NULL DEFAULT 1,
  registrado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  contestado_em timestamptz,
  contestacao text,
  respondido_em timestamptz,
  resposta text,
  CONSTRAINT kidmais180_fatos_designacao_fk FOREIGN KEY (empresa_id, vaga_id, prestador_id, designacao_id)
    REFERENCES public.festa_designacoes(empresa_id, vaga_id, prestador_id, id),
  CONSTRAINT kidmais180_fatos_empresa_uk UNIQUE (empresa_id, designacao_id),
  CONSTRAINT kidmais180_fatos_tipo_check CHECK (tipo IN ('CUMPRIU', 'FALTA_SEM_AVISO', 'DESISTIU', 'DISPENSADO_PELO_BUFFET', 'MOTIVO_ACEITO', 'RETIRADO')),
  CONSTRAINT kidmais180_fatos_lado_check CHECK (lado = 'BUFFET' OR (lado = 'PESSOA' AND tipo IN ('DISPENSADO_PELO_BUFFET', 'RETIRADO'))),
  CONSTRAINT kidmais180_fatos_aviso_check CHECK ((avisado_em IS NOT NULL) = (tipo IN ('DESISTIU', 'DISPENSADO_PELO_BUFFET'))),
  CONSTRAINT kidmais180_fatos_turno_check CHECK (turno_fim > turno_inicio),
  CONSTRAINT kidmais180_fatos_textos_check CHECK (char_length(btrim(observacao)) BETWEEN 1 AND 300 AND char_length(btrim(contestacao)) BETWEEN 3 AND 300
    AND char_length(btrim(resposta)) BETWEEN 3 AND 300),
  CONSTRAINT kidmais180_fatos_revisao_check CHECK (revisao >= 1),
  CONSTRAINT kidmais180_fatos_contestacao_check CHECK ((contestado_em IS NULL) = (contestacao IS NULL) AND (respondido_em IS NULL) = (resposta IS NULL)
    AND (respondido_em IS NULL OR contestado_em IS NOT NULL) AND (contestado_em IS NULL OR tipo <> 'RETIRADO'))
);
CREATE INDEX kidmais180_fatos_empresa_idx ON public.equipe_escala_fatos (empresa_id, prestador_id);

-- 3. Histórico do registro.
CREATE TABLE public.equipe_escala_fato_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  designacao_id uuid NOT NULL,
  empresa_id uuid NOT NULL,
  revisao integer NOT NULL,
  acao text NOT NULL,
  lado text NOT NULL,
  usuario_id uuid,
  pessoa_id uuid,
  tipo text NOT NULL,
  avisado_em timestamptz,
  texto text,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais180_eventos_fato_fk FOREIGN KEY (empresa_id, designacao_id) REFERENCES public.equipe_escala_fatos(empresa_id, designacao_id),
  CONSTRAINT kidmais180_eventos_usuario_fk FOREIGN KEY (usuario_id) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais180_eventos_pessoa_fk FOREIGN KEY (pessoa_id) REFERENCES public.equipe_pessoas(id),
  CONSTRAINT kidmais180_eventos_acao_check CHECK (acao IN ('REGISTRADO', 'CORRIGIDO', 'CONTESTADO', 'MANTIDO', 'RETIRADO')),
  CONSTRAINT kidmais180_eventos_autor_check CHECK ((lado = 'BUFFET' AND usuario_id IS NOT NULL AND pessoa_id IS NULL)
    OR (lado = 'PESSOA' AND pessoa_id IS NOT NULL AND usuario_id IS NULL)),
  CONSTRAINT kidmais180_eventos_texto_check CHECK (char_length(texto) <= 300),
  CONSTRAINT kidmais180_eventos_revisao_uk UNIQUE (designacao_id, revisao)
);
COMMIT;
