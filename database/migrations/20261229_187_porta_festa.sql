-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 187: porta da festa (chegada dos convidados)
-- Arquivo: 20261229_187_porta_festa.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Porta da festa plano e telas 20261229" (telas e decisões aprovadas por Felipe em 29/12/2026), fatia F1a. Número reservado
-- nos relatos em 29/12/2026. Exige a 016 (festas), a 056, a 073 e a 074 (convites e famílias). Aditiva: nada existente muda.
--
-- porta_regras_empresa: regra "Quem não paga" do buffet (Configurações), uma linha por versão, só acréscimo: vale para a festa a versão que
--   existia quando o contrato nasceu. Sem versão anterior ao contrato, a Gestão confirma na festa.
-- festa_porta_regras: a regra que vale NA festa, copiada na primeira chegada (AUTOMATICA) ou confirmada pela Gestão (GESTAO).
-- festa_chegadas: cada marcação é uma linha própria, com o id gerado no aparelho (repetir o envio não soma de novo). Só acréscimo:
--   desfazer é outra linha (DESFAZER) que aponta a original. Só quantidades; o único nome é o de um adulto que chegou sem convite
--   (opcional), e a única alteração aceita é apagar esse nome (fim do prazo de guarda).
--
-- O código roda com e sem a 187 e fica atrás de PORTA_FESTA_ENABLED, desligada por padrão.
-- Trava: as FKs pegam SHARE ROW EXCLUSIVE em empresas, usuarios_administrativos, festas, convites e convite_familias até o COMMIT
-- (tabelas novas vazias, nada é varrido). lock_timeout de 5 s.
-- Rollback: database/rollback/20261229_187_porta_festa_down.sql (recusa se houver qualquer linha gravada).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.festas') IS NULL OR to_regclass('public.festa_membership_capacidades') IS NULL
     OR to_regclass('public.convites') IS NULL OR to_regclass('public.convite_familias') IS NULL THEN
    RAISE EXCEPTION '187: exige a 016, a 056, a 073 e a 074';
  END IF;
  IF to_regclass('public.porta_regras_empresa') IS NOT NULL OR to_regclass('public.festa_porta_regras') IS NOT NULL
     OR to_regclass('public.festa_chegadas') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais187\_%') OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais187\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais187\_%') OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais187\_%') THEN
    RAISE EXCEPTION '187: já aplicada';
  END IF;
END $$;

-- crianca_gratis_meses: última idade (em meses completos) que não paga; 71 = 5 anos e 11 meses. NULL = toda criança paga.
CREATE TABLE public.porta_regras_empresa (
  empresa_id uuid NOT NULL CONSTRAINT kidmais187_regra_empresa_fk REFERENCES public.empresas(id),
  crianca_gratis_meses smallint CONSTRAINT kidmais187_regra_idade CHECK (crianca_gratis_meses BETWEEN 1 AND 215),
  limite_tipo text NOT NULL CONSTRAINT kidmais187_regra_limite_tipo CHECK (limite_tipo IN ('TERCO_CONTRATADOS', 'TERCO_PAGANTES', 'FIXO', 'SEM_LIMITE')),
  limite_fixo smallint,
  aniversariante_paga boolean NOT NULL,
  familia_paga boolean NOT NULL,
  baba_paga boolean NOT NULL,
  revisao integer NOT NULL CONSTRAINT kidmais187_regra_revisao CHECK (revisao > 0),
  atualizado_por uuid NOT NULL CONSTRAINT kidmais187_regra_autor_fk REFERENCES public.usuarios_administrativos(id),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais187_regra_pk PRIMARY KEY (empresa_id, revisao),
  CONSTRAINT kidmais187_regra_limite CHECK ((limite_tipo = 'FIXO') = (limite_fixo IS NOT NULL) AND (limite_fixo IS NULL OR limite_fixo BETWEEN 0 AND 500))
);
COMMENT ON TABLE public.porta_regras_empresa IS '187: regra do buffet sobre quem não paga na contagem da porta, por versão. Vale para contratos feitos depois de cada uma.';

CREATE TABLE public.festa_porta_regras (
  festa_id uuid CONSTRAINT kidmais187_festa_regra_pk PRIMARY KEY CONSTRAINT kidmais187_festa_regra_festa_fk REFERENCES public.festas(id),
  empresa_id uuid NOT NULL CONSTRAINT kidmais187_festa_regra_empresa_fk REFERENCES public.empresas(id),
  crianca_gratis_meses smallint CONSTRAINT kidmais187_festa_regra_idade CHECK (crianca_gratis_meses BETWEEN 1 AND 215),
  limite_tipo text NOT NULL CONSTRAINT kidmais187_festa_regra_limite_tipo CHECK (limite_tipo IN ('TERCO_CONTRATADOS', 'TERCO_PAGANTES', 'FIXO', 'SEM_LIMITE')),
  limite_fixo smallint,
  aniversariante_paga boolean NOT NULL,
  familia_paga boolean NOT NULL,
  baba_paga boolean NOT NULL,
  origem text NOT NULL CONSTRAINT kidmais187_festa_regra_origem CHECK (origem IN ('AUTOMATICA', 'GESTAO')),
  revisao integer NOT NULL DEFAULT 1 CONSTRAINT kidmais187_festa_regra_revisao CHECK (revisao > 0),
  atualizado_por uuid NOT NULL CONSTRAINT kidmais187_festa_regra_autor_fk REFERENCES public.usuarios_administrativos(id),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais187_festa_regra_limite CHECK ((limite_tipo = 'FIXO') = (limite_fixo IS NOT NULL) AND (limite_fixo IS NULL OR limite_fixo BETWEEN 0 AND 500))
);
CREATE INDEX kidmais187_festa_regras_empresa_idx ON public.festa_porta_regras (empresa_id);
COMMENT ON TABLE public.festa_porta_regras IS '187: regra de quem não paga que vale nesta festa (copiada do buffet ou confirmada pela Gestão).';

CREATE TABLE public.festa_chegadas (
  id uuid CONSTRAINT kidmais187_chegada_pk PRIMARY KEY,
  empresa_id uuid NOT NULL CONSTRAINT kidmais187_chegada_empresa_fk REFERENCES public.empresas(id),
  festa_id uuid NOT NULL CONSTRAINT kidmais187_chegada_festa_fk REFERENCES public.festas(id),
  tipo text NOT NULL CONSTRAINT kidmais187_chegada_tipo CHECK (tipo IN ('FAMILIA', 'LINK_GERAL', 'SEM_CONVITE', 'CASA', 'DESFAZER')),
  convite_id uuid,
  familia_id uuid,
  -- Código derivado no servidor (sha256) da resposta do link geral: a chave real permite alterar a resposta e nunca é gravada aqui.
  resposta_codigo text CONSTRAINT kidmais187_chegada_resposta CHECK (resposta_codigo ~ '^[0-9a-f]{32}$'),
  nome varchar(100) CONSTRAINT kidmais187_chegada_nome CHECK (nome = btrim(nome) AND length(nome) BETWEEN 2 AND 100),
  adultos smallint NOT NULL CONSTRAINT kidmais187_chegada_adultos CHECK (adultos BETWEEN 0 AND 50),
  criancas smallint NOT NULL CONSTRAINT kidmais187_chegada_criancas CHECK (criancas BETWEEN 0 AND 50),
  criancas_gratis smallint NOT NULL,
  babas smallint NOT NULL,
  aniversariantes smallint NOT NULL,
  desfaz_id uuid,
  motivo text CONSTRAINT kidmais187_chegada_motivo CHECK (motivo IN ('CONTEI_ERRADO', 'FAMILIA_ERRADA', 'MARCACAO_REPETIDA')),
  aparelho uuid NOT NULL,
  marcado_em timestamptz NOT NULL,
  recebido_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  usuario_id uuid NOT NULL CONSTRAINT kidmais187_chegada_autor_fk REFERENCES public.usuarios_administrativos(id),
  pedido_hash text NOT NULL CONSTRAINT kidmais187_chegada_pedido CHECK (pedido_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT kidmais187_chegada_id_festa_uk UNIQUE (id, festa_id),
  -- Uma marcação é desfeita no máximo uma vez, e só dentro da mesma festa.
  CONSTRAINT kidmais187_chegada_desfaz_uk UNIQUE (desfaz_id),
  CONSTRAINT kidmais187_chegada_desfaz_fk FOREIGN KEY (desfaz_id, festa_id) REFERENCES public.festa_chegadas(id, festa_id),
  CONSTRAINT kidmais187_chegada_convite_fk FOREIGN KEY (convite_id, empresa_id) REFERENCES public.convites(id, empresa_id),
  CONSTRAINT kidmais187_chegada_familia_fk FOREIGN KEY (familia_id, convite_id) REFERENCES public.convite_familias(id, convite_id),
  CONSTRAINT kidmais187_chegada_quantidades CHECK (criancas_gratis BETWEEN 0 AND criancas AND babas BETWEEN 0 AND adultos AND aniversariantes BETWEEN 0 AND 10
    AND (tipo = 'DESFAZER') = (adultos + criancas + aniversariantes = 0)
    AND (tipo = 'CASA' OR aniversariantes = 0) AND (tipo <> 'CASA' OR (criancas_gratis = 0 AND babas = 0))),
  CONSTRAINT kidmais187_chegada_origem CHECK (
    (tipo IN ('FAMILIA', 'LINK_GERAL')) = (convite_id IS NOT NULL) AND (tipo = 'FAMILIA') = (familia_id IS NOT NULL)
    AND (tipo = 'LINK_GERAL') = (resposta_codigo IS NOT NULL) AND (tipo = 'DESFAZER') = (desfaz_id IS NOT NULL)
    AND (nome IS NULL OR tipo = 'SEM_CONVITE') AND (motivo IS NULL OR tipo = 'DESFAZER')),
  CONSTRAINT kidmais187_chegada_prazo CHECK (marcado_em <= recebido_em AND marcado_em >= recebido_em - interval '49 hours')
);
CREATE INDEX kidmais187_chegadas_festa_idx ON public.festa_chegadas (festa_id, marcado_em);
CREATE INDEX kidmais187_chegadas_empresa_idx ON public.festa_chegadas (empresa_id);
COMMENT ON TABLE public.festa_chegadas IS '187: chegadas marcadas na porta. Só quantidades e só acréscimo; desfazer é outra linha.';

-- A festa precisa ser da empresa (festa → contrato → fechamento), o convite precisa ser desta festa e só marcação se desfaz.
CREATE FUNCTION public.kidmais187_festa_da_empresa() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.festas f JOIN public.contratos c ON c.id = f.contrato_id JOIN public.fechamentos fe ON fe.id = c.fechamento_id
                  WHERE f.id = NEW.festa_id AND fe.empresa_id = NEW.empresa_id) THEN
    RAISE EXCEPTION '187: a festa não é desta empresa' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais187_festa_regra_empresa BEFORE INSERT OR UPDATE OF festa_id, empresa_id ON public.festa_porta_regras
FOR EACH ROW EXECUTE FUNCTION public.kidmais187_festa_da_empresa();
CREATE TRIGGER kidmais187_chegada_empresa BEFORE INSERT ON public.festa_chegadas
FOR EACH ROW EXECUTE FUNCTION public.kidmais187_festa_da_empresa();

CREATE FUNCTION public.kidmais187_chegada_guardar() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '187: chegada não é apagada; desfazer é outro registro' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    -- Única alteração aceita: apagar o nome de quem veio sem convite.
    IF NEW.nome IS NULL AND (to_jsonb(NEW) - 'nome') = (to_jsonb(OLD) - 'nome') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION '187: chegada não é alterada; desfazer é outro registro' USING ERRCODE = '23514';
  END IF;
  IF NEW.convite_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.convites c WHERE c.id = NEW.convite_id AND c.festa_id = NEW.festa_id) THEN
    RAISE EXCEPTION '187: o convite não é desta festa' USING ERRCODE = '23503';
  END IF;
  -- A original já precisa existir: só a chave estrangeira aceitaria um desfazer que aponta para si mesmo.
  IF NEW.desfaz_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.festa_chegadas c
                                                WHERE c.id = NEW.desfaz_id AND c.festa_id = NEW.festa_id AND c.tipo <> 'DESFAZER') THEN
    RAISE EXCEPTION '187: só uma marcação de chegada já gravada nesta festa pode ser desfeita' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais187_chegada_guarda BEFORE INSERT OR UPDATE OR DELETE ON public.festa_chegadas
FOR EACH ROW EXECUTE FUNCTION public.kidmais187_chegada_guardar();

CREATE FUNCTION public.kidmais187_so_acrescimo() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '187: % é histórico e não aceita %', TG_TABLE_NAME, TG_OP USING ERRCODE = '23514';
END $$;
CREATE TRIGGER kidmais187_chegada_sem_truncate BEFORE TRUNCATE ON public.festa_chegadas
FOR EACH STATEMENT EXECUTE FUNCTION public.kidmais187_so_acrescimo();
CREATE TRIGGER kidmais187_regra_historico BEFORE UPDATE OR DELETE OR TRUNCATE ON public.porta_regras_empresa
FOR EACH STATEMENT EXECUTE FUNCTION public.kidmais187_so_acrescimo();

COMMIT;
