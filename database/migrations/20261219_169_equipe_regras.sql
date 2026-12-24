-- 169 — Regra de equipe por pacote (M02-F1c.1): o buffet diz, por revisão de pacote e faixa de convidados, quantas pessoas de
-- cada função a festa pede, com a folga (minutos antes e depois da festa) e o valor padrão de cada função.
-- PREPARADA, NÃO APLICADA. Plano: tarefa M02-F1c (orquestracao/loop/m02-regra-equipe-20261219/tarefa.md), D-EF-10 e o parecer
-- r8 do Astra (Modelo P1).
--   1. equipe_regras: uma regra por empresa e REVISÃO concreta do pacote (pacotes.id, nunca nome ou código), com a revisão do
--      cabeçalho. A gravação troca a regra inteira numa transação que exige e incrementa essa revisão. Revisão nova do pacote
--      começa sem regra; festa já contratada segue a regra da revisão que contratou.
--   2. equipe_regra_faixas: faixas de convidados com mínimo e máximo INCLUSIVOS (inteiros não negativos, de <= até). Duas
--      faixas da mesma regra não se sobrepõem (1–50 e 50–80 conflitam), garantido pelo banco também em gravações concorrentes
--      (EXCLUDE com int4range '[]', que exige btree_gist para a igualdade do uuid). Buracos são permitidos.
--   3. equipe_regra_funcoes: uma função por chave normalizada dentro da regra (rótulo como o buffet escreve), folga antes e
--      depois em minutos (padrão 60 e 60) e valor padrão opcional nos limites da F1. Folga e valor valem para todas as faixas.
--   4. equipe_regra_faixa_funcoes: quantas pessoas da função a faixa pede (inteiro positivo). FKs compostas com empresa E regra
--      dos dois lados: a faixa e a função de uma linha são sempre da mesma regra e da mesma empresa.
-- Amarração: a regra aponta para pacotes(empresa_id, id) por FK composta; a chave única de apoio (empresa_id, id) é criada aqui
-- em pacotes (o id já é a chave primária, então nenhuma linha é recusada). Pacote legado sem empresa não recebe regra.
-- btree_gist: CREATE EXTENSION IF NOT EXISTS (extensão confiável do PostgreSQL 13+, do contrib; o precheck confere que está
-- disponível e, se ainda não instalada, que quem aplica pode criá-la). O rollback NÃO remove a extensão (como pgcrypto e
-- pg_trgm da 001): outras estruturas podem passar a usá-la e ela não guarda dado.
-- Objetos em tabela existente: só a chave única kidmais169_pacotes_empresa_id_uk (e o índice dela) em pacotes. Nenhuma coluna
-- muda e nenhuma linha muda na aplicação. Sem funções e sem gatilhos.
-- Exige a 167 (equipe da festa). Antecessora no registro: 168. O código roda com e sem esta migration: a presença é conferida
-- no catálogo antes de qualquer SQL que cite as tabelas novas.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.prestadores') IS NULL OR to_regclass('public.festa_vagas') IS NULL
     OR to_regclass('public.festa_designacoes') IS NULL OR to_regclass('public.festa_equipe_eventos') IS NULL
     OR to_regclass('public.pacotes') IS NULL THEN
    RAISE EXCEPTION '169 exige a 167.';
  END IF;
  IF to_regclass('public.equipe_regras') IS NOT NULL OR to_regclass('public.equipe_regra_faixas') IS NOT NULL
     OR to_regclass('public.equipe_regra_funcoes') IS NOT NULL OR to_regclass('public.equipe_regra_faixa_funcoes') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais169_pacotes_empresa_id_uk' AND conrelid = 'public.pacotes'::regclass) THEN
    RAISE EXCEPTION '169 já aplicada.';
  END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 0. Chave única de apoio em pacotes, alvo da FK composta da regra. O id já é a chave primária: nenhuma linha é recusada.
ALTER TABLE public.pacotes ADD CONSTRAINT kidmais169_pacotes_empresa_id_uk UNIQUE (empresa_id, id);

-- 1. Cabeçalho da regra.
CREATE TABLE public.equipe_regras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id),
  pacote_id uuid NOT NULL,
  revisao integer NOT NULL DEFAULT 1,
  criado_por uuid NOT NULL REFERENCES public.usuarios_administrativos(id),
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid NOT NULL REFERENCES public.usuarios_administrativos(id),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kidmais169_regras_pacote_fk FOREIGN KEY (empresa_id, pacote_id) REFERENCES public.pacotes(empresa_id, id),
  CONSTRAINT kidmais169_regras_pacote_uk UNIQUE (empresa_id, pacote_id),
  CONSTRAINT kidmais169_regras_empresa_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais169_regras_revisao_check CHECK (revisao >= 1)
);

-- 2. Faixas de convidados (inclusivas). Sem sobreposição dentro da regra, inclusive com duas conexões gravando ao mesmo tempo.
CREATE TABLE public.equipe_regra_faixas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  regra_id uuid NOT NULL,
  de integer NOT NULL,
  ate integer NOT NULL,
  CONSTRAINT kidmais169_faixas_regra_fk FOREIGN KEY (empresa_id, regra_id) REFERENCES public.equipe_regras(empresa_id, id),
  CONSTRAINT kidmais169_faixas_uk UNIQUE (empresa_id, regra_id, id),
  CONSTRAINT kidmais169_faixas_limites_check CHECK (de >= 0 AND ate >= de AND ate <= 32767),
  CONSTRAINT kidmais169_faixas_sem_sobreposicao EXCLUDE USING gist (regra_id WITH =, int4range(de, ate, '[]') WITH &&)
);

-- 3. Funções da regra: rótulo, chave normalizada (espaços e caixa), folga e valor padrão (só a Gestão vê).
CREATE TABLE public.equipe_regra_funcoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  regra_id uuid NOT NULL,
  chave text NOT NULL,
  rotulo text NOT NULL,
  ordem smallint NOT NULL,
  minutos_antes integer NOT NULL DEFAULT 60,
  minutos_depois integer NOT NULL DEFAULT 60,
  valor_centavos bigint,
  CONSTRAINT kidmais169_funcoes_regra_fk FOREIGN KEY (empresa_id, regra_id) REFERENCES public.equipe_regras(empresa_id, id),
  CONSTRAINT kidmais169_funcoes_uk UNIQUE (empresa_id, regra_id, id),
  CONSTRAINT kidmais169_funcoes_chave_uk UNIQUE (regra_id, chave),
  CONSTRAINT kidmais169_funcoes_textos_check CHECK (char_length(btrim(rotulo)) BETWEEN 1 AND 60 AND char_length(chave) BETWEEN 1 AND 60 AND chave = btrim(chave)),
  CONSTRAINT kidmais169_funcoes_ordem_check CHECK (ordem BETWEEN 0 AND 99),
  CONSTRAINT kidmais169_funcoes_folga_check CHECK (minutos_antes BETWEEN 0 AND 720 AND minutos_depois BETWEEN 0 AND 720),
  CONSTRAINT kidmais169_funcoes_valor_check CHECK (valor_centavos IS NULL OR valor_centavos BETWEEN 0 AND 99999999)
);

-- 4. Quantas pessoas de cada função a faixa pede. Faixa e função da MESMA regra e da MESMA empresa (FKs compostas).
CREATE TABLE public.equipe_regra_faixa_funcoes (
  empresa_id uuid NOT NULL,
  regra_id uuid NOT NULL,
  faixa_id uuid NOT NULL,
  funcao_id uuid NOT NULL,
  quantidade integer NOT NULL,
  CONSTRAINT kidmais169_faixa_funcoes_pk PRIMARY KEY (faixa_id, funcao_id),
  CONSTRAINT kidmais169_faixa_funcoes_faixa_fk FOREIGN KEY (empresa_id, regra_id, faixa_id) REFERENCES public.equipe_regra_faixas(empresa_id, regra_id, id),
  CONSTRAINT kidmais169_faixa_funcoes_funcao_fk FOREIGN KEY (empresa_id, regra_id, funcao_id) REFERENCES public.equipe_regra_funcoes(empresa_id, regra_id, id),
  CONSTRAINT kidmais169_faixa_funcoes_quantidade_check CHECK (quantidade BETWEEN 1 AND 99)
);
CREATE INDEX kidmais169_faixa_funcoes_funcao_idx ON public.equipe_regra_faixa_funcoes (empresa_id, regra_id, funcao_id);

COMMENT ON TABLE public.equipe_regras IS 'Regra de equipe por revisão de pacote (169, M02-F1c.1). Uma por empresa e pacote; revisão do cabeçalho.';
COMMENT ON TABLE public.equipe_regra_faixas IS 'Faixas de convidados da regra (169): de e até inclusivos, sem sobreposição na mesma regra.';
COMMENT ON TABLE public.equipe_regra_funcoes IS 'Funções da regra (169): rótulo, chave normalizada, folga e valor padrão (só a Gestão).';
COMMENT ON TABLE public.equipe_regra_faixa_funcoes IS 'Quantidade de pessoas por faixa e função (169).';
COMMIT;
