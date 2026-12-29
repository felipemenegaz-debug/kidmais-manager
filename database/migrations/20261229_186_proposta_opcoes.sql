-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 186: orçamento com 2 ou 3 opções no mesmo link
-- Arquivo: 20261229_186_proposta_opcoes.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Orcamento com opcoes telas e regras 20261229" (telas e regras aprovadas por Felipe em 29/12/2026). Número reservado nos
-- relatos em 29/12/2026 04:41Z. Exige a 151. Aditiva: nenhuma coluna, função, gatilho ou linha existente muda; proposta_fechamento_versoes
-- ganha só um índice único (o alvo da ligação das opções).
--
-- proposta_fechamento_opcoes: quais versões da proposta (151) formam um conjunto de opções, a ordem, o nome que a família vê e a recomendada.
-- Cada opção é uma versão congelada, com pacote, preço, adicionais e cardápio próprios. Proposta de um pacote só não tem linha aqui.
--   - o conjunto em vigor é o que contém a versão vigente da proposta (não há outro ponteiro para ficar velho);
--   - 2 ou 3 opções da mesma proposta, uma recomendada, ordem sem buraco e nome sem repetir (conferido no COMMIT);
--   - publicar é tudo ou nada: no COMMIT, ou todas as versões do conjunto estão publicadas ou nenhuma está. A opção leva junto o "publicada" da
--     versão (ON UPDATE CASCADE), então publicar uma versão em qualquer transação confere o conjunto dela, sem gatilho novo na 151;
--   - conjunto com versão publicada não recebe outra opção;
--   - fora esse espelho, a linha nunca é alterada; com a versão publicada, também não é apagada (a do rascunho some junto com a versão, ON DELETE CASCADE).
--
-- O código roda com e sem a 186: sem ela, só a proposta de um pacote (como hoje) e a de opções responde NAO_INSTALADO.
--
-- Trava: o índice e o CREATE TABLE com FK pegam SHARE e SHARE ROW EXCLUSIVE em proposta_fechamento_versoes até o COMMIT (tabela pequena). lock_timeout de 5 s.
-- Rollback: database/rollback/20261229_186_proposta_opcoes_down.sql (recusa se houver qualquer opção gravada).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.proposta_fechamento_versoes') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.proposta_fechamento_versoes')
                      AND conname = 'kidmais151_versao_empresa_proposta_id_uk' AND contype = 'u') THEN
    RAISE EXCEPTION '186: exige a 151';
  END IF;
  IF to_regclass('public.proposta_fechamento_opcoes') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais186\_%') OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais186\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais186\_%') OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais186\_%') THEN
    RAISE EXCEPTION '186: já aplicada';
  END IF;
END $$;

CREATE UNIQUE INDEX kidmais186_versao_publicada_uk ON public.proposta_fechamento_versoes (empresa_id, proposta_id, id, publicada);

CREATE TABLE public.proposta_fechamento_opcoes (
  id uuid CONSTRAINT kidmais186_opcao_pk PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  proposta_id uuid NOT NULL,
  conjunto_id uuid NOT NULL,
  versao_id uuid NOT NULL,
  ordem smallint NOT NULL CONSTRAINT kidmais186_opcao_ordem CHECK (ordem BETWEEN 1 AND 3),
  nome text NOT NULL CONSTRAINT kidmais186_opcao_nome CHECK (nome = btrim(nome) AND length(nome) BETWEEN 1 AND 40),
  recomendada boolean NOT NULL DEFAULT false,
  -- Espelho de proposta_fechamento_versoes.publicada, mantido só pela própria ligação.
  publicada boolean NOT NULL DEFAULT false,
  CONSTRAINT kidmais186_opcao_versao_fk FOREIGN KEY (empresa_id, proposta_id, versao_id, publicada)
    REFERENCES public.proposta_fechamento_versoes(empresa_id, proposta_id, id, publicada) ON UPDATE CASCADE ON DELETE CASCADE,
  -- Uma versão faz parte de no máximo um conjunto.
  CONSTRAINT kidmais186_opcao_versao_uk UNIQUE (versao_id),
  CONSTRAINT kidmais186_opcao_ordem_uk UNIQUE (conjunto_id, ordem)
);
CREATE UNIQUE INDEX kidmais186_opcao_recomendada_uk ON public.proposta_fechamento_opcoes (conjunto_id) WHERE recomendada;
CREATE UNIQUE INDEX kidmais186_opcao_nome_uk ON public.proposta_fechamento_opcoes (conjunto_id, lower(nome));
CREATE INDEX kidmais186_opcoes_proposta_idx ON public.proposta_fechamento_opcoes (empresa_id, proposta_id);
COMMENT ON TABLE public.proposta_fechamento_opcoes IS '186: opções (2 ou 3) de uma proposta negociada. Cada linha é uma versão da 151; o conjunto em vigor é o que contém a versão vigente. Imutável com a versão publicada.';

-- Linha a linha: só entra em versão ainda não publicada (a versão é travada FOR SHARE, para serializar com a publicação) e em conjunto sem
-- nada publicado; só muda pelo espelho de "publicada" e não sai de versão publicada. Entrada, publicação e saída do mesmo conjunto passam uma por vez, só em
-- READ COMMITTED (o padrão): com visão antiga do banco, a trava não impediria decidir sobre um conjunto que já mudou. DELETE sem a versão visível é a exclusão em cascata do rascunho.
CREATE FUNCTION public.kidmais186_opcao_guardar() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ja_publicada boolean;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION '186: as opções da proposta só são gravadas em READ COMMITTED' USING ERRCODE = '25001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('kidmais186:' || CASE WHEN TG_OP = 'DELETE' THEN OLD.conjunto_id ELSE NEW.conjunto_id END::text, 0));
  IF TG_OP = 'UPDATE' THEN
    IF OLD.publicada OR NOT NEW.publicada OR to_jsonb(NEW) - 'publicada' IS DISTINCT FROM to_jsonb(OLD) - 'publicada' THEN
      RAISE EXCEPTION '186: opção da proposta não é alterada; grave o conjunto de novo' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    SELECT v.publicada INTO ja_publicada FROM public.proposta_fechamento_versoes v WHERE v.id = OLD.versao_id FOR SHARE;
    IF ja_publicada THEN
      RAISE EXCEPTION '186: opção de versão publicada é imutável' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  SELECT v.publicada INTO ja_publicada FROM public.proposta_fechamento_versoes v WHERE v.id = NEW.versao_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '186: opção sem versão visível' USING ERRCODE = '23503';
  END IF;
  IF ja_publicada THEN
    RAISE EXCEPTION '186: opção só entra em versão ainda não publicada' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.proposta_fechamento_opcoes o WHERE o.conjunto_id = NEW.conjunto_id AND o.publicada) THEN
    RAISE EXCEPTION '186: conjunto já publicado não recebe outra opção' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais186_opcao_guarda BEFORE INSERT OR UPDATE OR DELETE ON public.proposta_fechamento_opcoes
FOR EACH ROW EXECUTE FUNCTION public.kidmais186_opcao_guardar();

-- Conjunto inteiro, no COMMIT (adiado): releitura do estado final, na entrada, na publicação (pelo espelho) e na saída. O que sobra de um conjunto apagado em parte só é conferido enquanto for rascunho.
CREATE FUNCTION public.kidmais186_conjunto_conferir() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  alvo uuid;
  total integer;
  propostas integer;
  recomendadas integer;
  ultima integer;
  publicadas integer;
BEGIN
  IF TG_OP = 'DELETE' THEN alvo := OLD.conjunto_id; ELSE alvo := NEW.conjunto_id; END IF;
  SELECT count(*), count(DISTINCT o.proposta_id), count(*) FILTER (WHERE o.recomendada), max(o.ordem), count(*) FILTER (WHERE v.publicada)
    INTO total, propostas, recomendadas, ultima, publicadas
    FROM public.proposta_fechamento_opcoes o JOIN public.proposta_fechamento_versoes v ON v.id = o.versao_id
   WHERE o.conjunto_id = alvo;
  IF total = 0 OR (TG_OP = 'DELETE' AND publicadas > 0) THEN
    RETURN NULL;
  END IF;
  IF total < 2 OR propostas <> 1 OR recomendadas <> 1 OR ultima <> total THEN
    RAISE EXCEPTION '186: o conjunto precisa de 2 ou 3 opções da mesma proposta, em ordem e com uma recomendada' USING ERRCODE = '23514';
  END IF;
  IF publicadas NOT IN (0, total) THEN
    RAISE EXCEPTION '186: as opções são publicadas todas juntas' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER kidmais186_conjunto_fim AFTER INSERT OR UPDATE OR DELETE ON public.proposta_fechamento_opcoes
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.kidmais186_conjunto_conferir();

CREATE FUNCTION public.kidmais186_recusar_truncate() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '186: % é histórico e não aceita TRUNCATE', TG_TABLE_NAME USING ERRCODE = '23514';
END $$;
CREATE TRIGGER kidmais186_opcao_sem_truncate BEFORE TRUNCATE ON public.proposta_fechamento_opcoes
FOR EACH STATEMENT EXECUTE FUNCTION public.kidmais186_recusar_truncate();

COMMIT;
