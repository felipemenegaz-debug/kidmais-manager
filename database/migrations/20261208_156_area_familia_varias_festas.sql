-- 156 — Área da família: várias festas do mesmo contratante numa entrada só (D-VF-1..4 de Felipe, 08/12/2026). PREPARADA, NÃO APLICADA.
-- Plano: vault "Area da familia varias festas 20261208". Só o CONTRATANTE (D-VF-1) vê, pela mesma entrada, todas as festas abertas
-- do MESMO cadastro (cliente_id) no MESMO buffet (D-VF-2). A sessão que nasceu do código (a "raiz", com validacao_id) continua
-- como era; ao trocar de festa nasce uma sessão "filha" na outra festa, com origem_sessao_id = a raiz e sem validação própria.
--   1. area_familia_sessoes: origem_sessao_id (FK para a própria tabela), validacao_id passa a nulo só na filha
--      (kidmais156_sessoes_prova_check: exatamente um dos dois), motivos novos ORIGEM_ENCERRADA e TROCA_DE_FESTA.
--   2. A prova da 123 (constraint trigger adiado) passa a valer só para a raiz (WHEN validacao_id IS NOT NULL); a filha é
--      conferida por kidmais156_sessao_filha_valida(): raiz ativa, não vencida e sem cadeia, festa da mesma empresa, as
--      duas pessoas CONTRATANTE ativas do mesmo cliente, mesmo "lembrar" e prazo até o da raiz. origem_sessao_id é imutável.
--      A filha pode ser da própria festa da raiz: o cookie guarda um token só, e voltar à festa de origem também troca.
--   3. kidmais156_sessao_cascata(): raiz revogada derruba as filhas (ORIGEM_ENCERRADA); raiz encurtada encurta as filhas;
--      filha que sai (SAIR, SAIR_DE_TODOS, BUFFET_DESCONECTOU, CONTATO_ALTERADO) derruba a raiz; SAIR_DE_TODOS e
--      BUFFET_DESCONECTOU de um contratante derrubam as sessões dele em todas as festas do mesmo cliente no mesmo buffet.
--   4. kidmais_123_festa_pessoas_validar (CREATE OR REPLACE): o contratante de uma festa pode ser criado pela própria família
--      (criado_por_pessoa_id) quando o autor é o CONTRATANTE ativo de outra festa do MESMO cliente no MESMO buffet. O resto do
--      corpo é o da 123, sem mudança.
-- Nenhuma linha existente muda (a coluna nova entra nula; as raízes continuam com validação). Os eventos usam os tipos da 125
-- (a troca grava ENTRADA na festa de destino; as quedas, SESSOES_DERRUBADAS): o CHECK de tipo da 125 não muda.
-- Antecessora no registro: 154 (ordem da promoção). Exige a 123 e a 125 (conferidas pelo precheck).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.area_familia_sessoes') IS NULL OR to_regclass('public.festa_pessoas') IS NULL
     OR to_regprocedure('public.kidmais_123_sessao_exige_prova()') IS NULL
     OR to_regprocedure('public.kidmais_123_festa_pessoas_validar()') IS NULL
     OR to_regprocedure('public.kidmais_125_evento_pessoas_da_festa()') IS NULL THEN
    RAISE EXCEPTION '156 exige a 123 e a 125.';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'area_familia_sessoes'
              AND column_name = 'origem_sessao_id')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'kidmais156\_%') THEN
    RAISE EXCEPTION '156 já aplicada.';
  END IF;
END $$;

-- 1. Coluna, prova "uma das duas", motivos novos e índice das filhas ativas.
ALTER TABLE public.area_familia_sessoes
  ADD COLUMN origem_sessao_id uuid,
  ALTER COLUMN validacao_id DROP NOT NULL,
  ADD CONSTRAINT kidmais156_sessoes_origem_fk FOREIGN KEY (origem_sessao_id) REFERENCES public.area_familia_sessoes(id) ON DELETE RESTRICT,
  ADD CONSTRAINT kidmais156_sessoes_prova_check CHECK (num_nonnulls(validacao_id, origem_sessao_id) = 1),
  DROP CONSTRAINT area_familia_sessoes_revogacao_check,
  ADD CONSTRAINT area_familia_sessoes_revogacao_check CHECK (
    (revogada_em IS NULL AND motivo_revogacao IS NULL)
    OR (revogada_em IS NOT NULL AND motivo_revogacao IN ('SAIR', 'SAIR_DE_TODOS', 'BUFFET_DESCONECTOU', 'CONTATO_ALTERADO',
        'PESSOA_REMOVIDA', 'CONTRATO_CANCELADO', 'FESTA_INVALIDADA', 'ORIGEM_ENCERRADA', 'TROCA_DE_FESTA')));
-- No máximo uma filha ativa por raiz: a troca derruba as filhas antes de criar a nova (pedidos antigos com o cookie da
-- raiz não deixam duas filhas vivas).
CREATE UNIQUE INDEX kidmais156_sessoes_origem_ativa_idx ON public.area_familia_sessoes (origem_sessao_id)
  WHERE origem_sessao_id IS NOT NULL AND revogada_em IS NULL;

-- 2. A prova da 123 vale para a raiz; a filha tem a conferência dela.
DROP TRIGGER area_familia_sessoes_prova_trg ON public.area_familia_sessoes;
CREATE CONSTRAINT TRIGGER area_familia_sessoes_prova_trg AFTER INSERT ON public.area_familia_sessoes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.validacao_id IS NOT NULL) EXECUTE FUNCTION public.kidmais_123_sessao_exige_prova();

CREATE FUNCTION public.kidmais156_sessao_filha_valida() RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE o public.area_familia_sessoes%ROWTYPE; po public.festa_pessoas%ROWTYPE; pn public.festa_pessoas%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.origem_sessao_id IS DISTINCT FROM OLD.origem_sessao_id THEN
      RAISE EXCEPTION '156: a origem da sessão é imutável' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.origem_sessao_id IS NULL THEN RETURN NEW; END IF;
  -- A raiz fica travada até o fim da transação: revogação ou encurtamento concorrente espera e cai na cascata.
  SELECT * INTO o FROM public.area_familia_sessoes WHERE id = NEW.origem_sessao_id FOR SHARE;
  IF o.id IS NULL OR o.origem_sessao_id IS NOT NULL OR o.revogada_em IS NOT NULL OR o.expira_em <= clock_timestamp()
     OR o.empresa_id IS DISTINCT FROM NEW.empresa_id
     OR o.lembrar IS DISTINCT FROM NEW.lembrar OR NEW.expira_em > o.expira_em THEN
    RAISE EXCEPTION '156: sessão de outra festa sem origem válida' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO po FROM public.festa_pessoas WHERE id = o.pessoa_id;
  SELECT * INTO pn FROM public.festa_pessoas WHERE id = NEW.pessoa_id;
  IF po.papel IS DISTINCT FROM 'CONTRATANTE' OR pn.papel IS DISTINCT FROM 'CONTRATANTE'
     OR po.removido_em IS NOT NULL OR pn.removido_em IS NOT NULL
     OR po.cliente_id IS NULL OR po.cliente_id IS DISTINCT FROM pn.cliente_id THEN
    RAISE EXCEPTION '156: só o contratante troca para festa do mesmo cadastro' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais156_sessoes_filha_trg BEFORE INSERT OR UPDATE ON public.area_familia_sessoes
  FOR EACH ROW EXECUTE FUNCTION public.kidmais156_sessao_filha_valida();

-- 3. Cascata das quedas. Cada UPDATE só pega sessões ainda ativas, então a recursão (gatilho dispara gatilho) termina.
CREATE FUNCTION public.kidmais156_sessao_cascata() RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE cli uuid;
BEGIN
  IF OLD.revogada_em IS NULL AND NEW.revogada_em IS NOT NULL THEN
    -- Raiz revogada: caem as filhas.
    WITH u AS (
      UPDATE public.area_familia_sessoes SET revogada_em = clock_timestamp(), motivo_revogacao = 'ORIGEM_ENCERRADA'
       WHERE origem_sessao_id = NEW.id AND revogada_em IS NULL RETURNING festa_id, empresa_id, pessoa_id)
    INSERT INTO public.area_familia_eventos (festa_id, empresa_id, pessoa_id, tipo, motivo)
      SELECT DISTINCT festa_id, empresa_id, pessoa_id, 'SESSOES_DERRUBADAS', 'ORIGEM_ENCERRADA' FROM u;
    -- Filha que sai, ou derrubada pelo buffet ou pela troca de contato: cai a raiz (e, por ela, as irmãs).
    IF NEW.origem_sessao_id IS NOT NULL AND NEW.motivo_revogacao IN ('SAIR', 'SAIR_DE_TODOS', 'BUFFET_DESCONECTOU', 'CONTATO_ALTERADO') THEN
      WITH u AS (
        UPDATE public.area_familia_sessoes SET revogada_em = clock_timestamp(), motivo_revogacao = NEW.motivo_revogacao
         WHERE id = NEW.origem_sessao_id AND revogada_em IS NULL RETURNING festa_id, empresa_id, pessoa_id)
      INSERT INTO public.area_familia_eventos (festa_id, empresa_id, pessoa_id, tipo, motivo)
        SELECT festa_id, empresa_id, pessoa_id, 'SESSOES_DERRUBADAS', NEW.motivo_revogacao FROM u;
    END IF;
    -- "Sair de todos" e "Desconectar todos" do contratante: todas as festas do mesmo cliente no mesmo buffet.
    IF NEW.motivo_revogacao IN ('SAIR_DE_TODOS', 'BUFFET_DESCONECTOU') THEN
      SELECT cliente_id INTO cli FROM public.festa_pessoas WHERE id = NEW.pessoa_id AND papel = 'CONTRATANTE';
      IF cli IS NOT NULL THEN
        WITH u AS (
          UPDATE public.area_familia_sessoes s SET revogada_em = clock_timestamp(), motivo_revogacao = NEW.motivo_revogacao
            FROM public.festa_pessoas p
           WHERE p.id = s.pessoa_id AND p.papel = 'CONTRATANTE' AND p.cliente_id = cli AND s.empresa_id = NEW.empresa_id
             AND s.revogada_em IS NULL
          RETURNING s.festa_id, s.empresa_id, s.pessoa_id)
        INSERT INTO public.area_familia_eventos (festa_id, empresa_id, pessoa_id, tipo, motivo)
          SELECT DISTINCT festa_id, empresa_id, pessoa_id, 'SESSOES_DERRUBADAS', NEW.motivo_revogacao FROM u;
      END IF;
    END IF;
  ELSIF NEW.revogada_em IS NULL AND NEW.expira_em < OLD.expira_em AND NEW.origem_sessao_id IS NULL THEN
    -- Raiz encurtada: a filha nunca passa do prazo da raiz (a que nasceu depois do prazo novo cai).
    WITH u AS (
      UPDATE public.area_familia_sessoes SET revogada_em = clock_timestamp(), motivo_revogacao = 'ORIGEM_ENCERRADA'
       WHERE origem_sessao_id = NEW.id AND revogada_em IS NULL AND criado_em >= NEW.expira_em RETURNING festa_id, empresa_id, pessoa_id)
    INSERT INTO public.area_familia_eventos (festa_id, empresa_id, pessoa_id, tipo, motivo)
      SELECT DISTINCT festa_id, empresa_id, pessoa_id, 'SESSOES_DERRUBADAS', 'ORIGEM_ENCERRADA' FROM u;
    UPDATE public.area_familia_sessoes SET expira_em = NEW.expira_em
     WHERE origem_sessao_id = NEW.id AND revogada_em IS NULL AND expira_em > NEW.expira_em;
  END IF;
  RETURN NULL;
END $f$;
CREATE TRIGGER kidmais156_sessoes_cascata_trg AFTER UPDATE OF revogada_em, expira_em ON public.area_familia_sessoes
  FOR EACH ROW EXECUTE FUNCTION public.kidmais156_sessao_cascata();

-- 4. Autoria do contratante pela família, entre festas do mesmo cliente no mesmo buffet. Igual ao corpo da 123, exceto o último IF.
CREATE OR REPLACE FUNCTION public.kidmais_123_festa_pessoas_validar() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cliente_festa uuid; autor_festa uuid; autor_cliente uuid; autor_empresa uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.festa_id IS DISTINCT FROM OLD.festa_id OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id OR NEW.papel IS DISTINCT FROM OLD.papel
       OR NEW.cliente_id IS DISTINCT FROM OLD.cliente_id OR NEW.criado_por_usuario_id IS DISTINCT FROM OLD.criado_por_usuario_id
       OR NEW.criado_por_pessoa_id IS DISTINCT FROM OLD.criado_por_pessoa_id OR NEW.criado_em IS DISTINCT FROM OLD.criado_em THEN
      RAISE EXCEPTION '123: festa, empresa, papel, cliente e autoria da pessoa são imutáveis' USING ERRCODE = '23514';
    END IF;
    IF OLD.removido_em IS NOT NULL AND (NEW.removido_em IS DISTINCT FROM OLD.removido_em OR NEW.nome IS DISTINCT FROM OLD.nome
       OR NEW.whatsapp IS DISTINCT FROM OLD.whatsapp OR NEW.email IS DISTINCT FROM OLD.email OR NEW.documento_hash IS DISTINCT FROM OLD.documento_hash) THEN
      RAISE EXCEPTION '123: pessoa removida não volta nem muda' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.empresa_id IS DISTINCT FROM kidmais_123_empresa_da_festa(NEW.festa_id) THEN
    RAISE EXCEPTION '123: empresa da pessoa difere da empresa da festa' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM festas WHERE id = NEW.festa_id AND invalidada_em IS NOT NULL) THEN
    RAISE EXCEPTION '123: festa invalidada não recebe pessoas' USING ERRCODE = '23514';
  END IF;
  IF NEW.papel = 'CONTRATANTE' THEN
    SELECT fe.cliente_id INTO cliente_festa FROM festas f JOIN contratos c ON c.id = f.contrato_id
      JOIN fechamentos fe ON fe.id = c.fechamento_id WHERE f.id = NEW.festa_id;
    IF cliente_festa IS NULL OR cliente_festa IS DISTINCT FROM NEW.cliente_id THEN
      RAISE EXCEPTION '123: o contratante precisa ser o cliente da festa' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.criado_por_pessoa_id IS NOT NULL THEN
    SELECT festa_id, cliente_id, empresa_id INTO autor_festa, autor_cliente, autor_empresa
      FROM festa_pessoas WHERE id = NEW.criado_por_pessoa_id AND papel = 'CONTRATANTE' AND removido_em IS NULL;
    -- 156: o contratante de outra festa do mesmo cliente, no mesmo buffet, cria o contratante desta (troca de festa).
    IF autor_festa IS DISTINCT FROM NEW.festa_id
       AND NOT (NEW.papel = 'CONTRATANTE' AND autor_festa IS NOT NULL AND autor_cliente = NEW.cliente_id AND autor_empresa = NEW.empresa_id) THEN
      RAISE EXCEPTION '123: só o contratante da mesma festa cadastra pessoas' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

COMMENT ON COLUMN public.area_familia_sessoes.origem_sessao_id IS '156: sessão raiz (a que nasceu do código) de quem trocou de festa; nula na raiz.';

COMMIT;
