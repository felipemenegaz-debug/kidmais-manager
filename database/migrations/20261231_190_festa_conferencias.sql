-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 190: conferência da contagem da festa e cobrança separada
-- Arquivo: 20261231_190_festa_conferencias.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Porta da festa plano e telas 20261229", fatias F2a e F2b. Número reservado nos relatos em 31/12/2026. Exige a 187 (porta)
-- e a 120 (chave por empresa e recebimentos das entradas avulsas). Aditiva: nada existente muda.
--
-- festa_conferencias: a decisão da Gestão depois da festa, com a contagem que ela viu. COBRAR aponta a entrada avulsa criada em Contas a
--   receber (contrato, versão e parcelas não mudam); NAO_COBRAR e SEM_EXCEDENTE não cobram nada. No máximo uma valendo por festa. Depois de
--   gravada, só aceita ser cancelada, uma vez, com motivo, e nunca com recebimento. Cancelar a conferência cancela a entrada dela.
--
-- O código roda com e sem a 190 e fica atrás de PORTA_FESTA_ENABLED, desligada por padrão.
-- Trava: as FKs pegam SHARE ROW EXCLUSIVE em empresas, usuarios_administrativos, festas e financeiro_entradas_manuais até o COMMIT
-- (tabela nova vazia, nada é varrido). lock_timeout de 5 s.
-- Rollback: database/rollback/20261231_190_festa_conferencias_down.sql (recusa se houver qualquer linha gravada).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.festa_chegadas') IS NULL OR to_regclass('public.financeiro_entradas_liquidacoes') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financeiro_entradas_manuais_empresa_uk' AND conrelid = 'public.financeiro_entradas_manuais'::regclass) THEN
    RAISE EXCEPTION '190: exige a 187 e a 120';
  END IF;
  IF to_regclass('public.festa_conferencias') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais190\_%') OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais190\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais190\_%') OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais190\_%') THEN
    RAISE EXCEPTION '190: já aplicada';
  END IF;
END $$;

CREATE TABLE public.festa_conferencias (
  -- Gerado na tela: repetir o clique não cria outra.
  id uuid CONSTRAINT kidmais190_conferencia_pk PRIMARY KEY,
  empresa_id uuid NOT NULL CONSTRAINT kidmais190_conferencia_empresa_fk REFERENCES public.empresas(id),
  festa_id uuid NOT NULL CONSTRAINT kidmais190_conferencia_festa_fk REFERENCES public.festas(id),
  decisao text NOT NULL CONSTRAINT kidmais190_conferencia_decisao CHECK (decisao IN ('COBRAR', 'NAO_COBRAR', 'SEM_EXCEDENTE')),
  -- O que a Gestão viu ao decidir. `contagem` detalha (só números e a regra de quem não paga); `marcacoes` conta as linhas da porta, para avisar
  -- o que chegou depois.
  contagem jsonb NOT NULL CONSTRAINT kidmais190_conferencia_contagem CHECK (jsonb_typeof(contagem) = 'object'),
  pagantes integer NOT NULL CONSTRAINT kidmais190_conferencia_pagantes CHECK (pagantes >= 0),
  contratados integer CONSTRAINT kidmais190_conferencia_contratados CHECK (contratados >= 0),
  marcacoes integer NOT NULL CONSTRAINT kidmais190_conferencia_marcacoes CHECK (marcacoes > 0),
  quantidade integer,
  valor_unitario_centavos integer,
  -- Valor por pessoa do contrato na hora da decisão; NULL quando o contrato não traz.
  valor_contrato_centavos integer CONSTRAINT kidmais190_conferencia_valor_contrato CHECK (valor_contrato_centavos > 0),
  vencimento date,
  entrada_id uuid,
  motivo varchar(200) CONSTRAINT kidmais190_conferencia_motivo CHECK (motivo = btrim(motivo) AND length(motivo) >= 3),
  pedido_hash text NOT NULL CONSTRAINT kidmais190_conferencia_pedido CHECK (pedido_hash ~ '^[0-9a-f]{64}$'),
  criada_por uuid NOT NULL CONSTRAINT kidmais190_conferencia_autor_fk REFERENCES public.usuarios_administrativos(id),
  criada_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  cancelada_por uuid CONSTRAINT kidmais190_conferencia_cancelada_autor_fk REFERENCES public.usuarios_administrativos(id),
  cancelada_em timestamptz,
  cancelada_motivo varchar(200) CONSTRAINT kidmais190_conferencia_cancelada_motivo CHECK (cancelada_motivo = btrim(cancelada_motivo) AND length(cancelada_motivo) >= 3),
  CONSTRAINT kidmais190_conferencia_entrada_uk UNIQUE (entrada_id),
  CONSTRAINT kidmais190_conferencia_entrada_fk FOREIGN KEY (entrada_id, empresa_id) REFERENCES public.financeiro_entradas_manuais(id, empresa_id),
  CONSTRAINT kidmais190_conferencia_cobranca CHECK (CASE WHEN decisao = 'COBRAR'
    THEN num_nulls(contratados, quantidade, valor_unitario_centavos, vencimento, entrada_id) = 0 AND quantidade BETWEEN 1 AND pagantes - contratados
      AND valor_unitario_centavos BETWEEN 1 AND 100000000
      -- Cobrar menos gente, ou outro valor, pede motivo.
      AND (motivo IS NOT NULL OR (quantidade = pagantes - contratados AND (valor_contrato_centavos IS NULL OR valor_contrato_centavos = valor_unitario_centavos)))
    ELSE num_nonnulls(quantidade, valor_unitario_centavos, vencimento, entrada_id) = 0 END),
  CONSTRAINT kidmais190_conferencia_sem_cobranca CHECK (CASE decisao WHEN 'NAO_COBRAR' THEN motivo IS NOT NULL
    WHEN 'SEM_EXCEDENTE' THEN contratados IS NOT NULL AND pagantes <= contratados ELSE true END),
  CONSTRAINT kidmais190_conferencia_cancelada CHECK (num_nulls(cancelada_por, cancelada_em, cancelada_motivo) IN (0, 3))
);
CREATE UNIQUE INDEX kidmais190_conferencia_valendo_uk ON public.festa_conferencias (festa_id) WHERE cancelada_em IS NULL;
CREATE INDEX kidmais190_conferencia_festa_idx ON public.festa_conferencias (festa_id, criada_em);
CREATE INDEX kidmais190_conferencia_empresa_idx ON public.festa_conferencias (empresa_id);
COMMENT ON TABLE public.festa_conferencias IS '190: contagem da festa conferida pela Gestão e a decisão sobre os convidados a mais. Só números; cancelar é a única alteração.';

CREATE FUNCTION public.kidmais190_conferencia_guardar() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '190: conferência não é apagada; cancelar preenche o motivo' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.cancelada_em IS NOT NULL OR NEW.cancelada_em IS NULL
       OR (to_jsonb(NEW) - 'cancelada_por' - 'cancelada_em' - 'cancelada_motivo') <> (to_jsonb(OLD) - 'cancelada_por' - 'cancelada_em' - 'cancelada_motivo') THEN
      RAISE EXCEPTION '190: conferência só pode ser cancelada, uma vez' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM public.financeiro_entradas_manuais e WHERE e.id = NEW.entrada_id AND e.recebido_em IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.financeiro_entradas_liquidacoes l WHERE l.entrada_id = NEW.entrada_id) THEN
      RAISE EXCEPTION '190: a cobrança já tem recebimento e não pode ser cancelada' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.cancelada_em IS NOT NULL THEN
    RAISE EXCEPTION '190: conferência nasce valendo' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.festas f JOIN public.contratos c ON c.id = f.contrato_id JOIN public.fechamentos fe ON fe.id = c.fechamento_id
                  WHERE f.id = NEW.festa_id AND fe.empresa_id = NEW.empresa_id) THEN
    RAISE EXCEPTION '190: a festa não é desta empresa' USING ERRCODE = '23503';
  END IF;
  IF NEW.entrada_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.financeiro_entradas_manuais e WHERE e.id = NEW.entrada_id AND e.festa_id = NEW.festa_id
       AND e.valor * 100 = NEW.quantidade::bigint * NEW.valor_unitario_centavos AND e.vencimento = NEW.vencimento) THEN
    RAISE EXCEPTION '190: a cobrança não corresponde a esta conferência' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais190_conferencia_guarda BEFORE INSERT OR UPDATE OR DELETE ON public.festa_conferencias
FOR EACH ROW EXECUTE FUNCTION public.kidmais190_conferencia_guardar();

CREATE FUNCTION public.kidmais190_sem_truncate() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '190: % é histórico e não aceita TRUNCATE', TG_TABLE_NAME USING ERRCODE = '23514';
END $$;
CREATE TRIGGER kidmais190_conferencia_sem_truncate BEFORE TRUNCATE ON public.festa_conferencias
FOR EACH STATEMENT EXECUTE FUNCTION public.kidmais190_sem_truncate();

COMMIT;
