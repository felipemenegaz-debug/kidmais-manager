-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 188: pausas e liberações dos lembretes
-- Arquivo: 20261230_188_lembretes_pausas.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Lembretes automaticos plano e telas 20261229" (telas aprovadas por Felipe em 29/12/2026), fatia 1b. Número reservado nos
-- relatos em 30/12/2026. Exige a 016 (festas), as parcelas e a 166 (Pix do Asaas). Aditiva: nada existente muda.
--
-- lembrete_pausas: "Não enviar" de uma mensagem (tipo + parcela ou festa + data de referência) ou da família inteira. Mensagem juntada de
--   várias parcelas grava uma linha por parcela. Se o vencimento ou a data da festa muda, é outra mensagem e a pausa dela não vale; a da
--   família continua. Voltar para a lista só preenche desfeita_em/desfeita_por; nada é apagado.
-- lembrete_liberacoes: a pessoa conferiu que o Pix da parcela NÃO foi pago e quer voltar a lembrar. Aponta o fato exato que segurava a
--   parcela ("Já conferi" ou conta desligada com Pix aberto): um fato novo segura de novo. Só acréscimo. Nunca grava dinheiro.
--
-- O código roda com e sem a 188 e fica atrás de LEMBRETES_ENABLED. Sem ela, a lista é a da fatia 1a, sem os botões. Nada é enviado.
-- Trava: as FKs pegam SHARE ROW EXCLUSIVE em empresas, usuarios_administrativos, clientes, pagamento_parcelas, festas, pix_a_conferir e
-- parcela_cobrancas_pix até o COMMIT (tabelas novas vazias, nada é varrido). lock_timeout de 5 s.
-- Rollback: database/rollback/20261230_188_lembretes_pausas_down.sql (recusa se houver qualquer linha gravada).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.festas') IS NULL OR to_regclass('public.pagamento_parcelas') IS NULL
     OR to_regclass('public.pix_a_conferir') IS NULL OR to_regclass('public.parcela_cobrancas_pix') IS NULL THEN
    RAISE EXCEPTION '188: exige a 016, as parcelas e a 166';
  END IF;
  IF to_regclass('public.lembrete_pausas') IS NOT NULL OR to_regclass('public.lembrete_liberacoes') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais188\_%') OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais188\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais188\_%') OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais188\_%') THEN
    RAISE EXCEPTION '188: já aplicada';
  END IF;
END $$;

CREATE TABLE public.lembrete_pausas (
  id uuid NOT NULL DEFAULT gen_random_uuid() CONSTRAINT kidmais188_pausa_pk PRIMARY KEY,
  empresa_id uuid NOT NULL CONSTRAINT kidmais188_pausa_empresa_fk REFERENCES public.empresas(id),
  cliente_id uuid NOT NULL CONSTRAINT kidmais188_pausa_cliente_fk REFERENCES public.clientes(id),
  alcance text NOT NULL CONSTRAINT kidmais188_pausa_alcance CHECK (alcance IN ('MENSAGEM', 'FAMILIA')),
  tipo text CONSTRAINT kidmais188_pausa_tipo CHECK (tipo IN ('PARCELA_ANTES', 'PARCELA_NO_DIA', 'FESTA', 'FESTA_SEGUNDA')),
  parcela_id uuid CONSTRAINT kidmais188_pausa_parcela_fk REFERENCES public.pagamento_parcelas(id),
  festa_id uuid CONSTRAINT kidmais188_pausa_festa_fk REFERENCES public.festas(id),
  -- Vencimento da parcela ou data da festa que a pessoa viu ao pausar.
  referencia date,
  -- O pedido da tela que criou a pausa; as linhas de uma mensagem com várias parcelas têm a mesma. Repetido, é reconhecido mesmo depois de desfeito.
  operacao uuid NOT NULL,
  criada_por uuid NOT NULL CONSTRAINT kidmais188_pausa_autor_fk REFERENCES public.usuarios_administrativos(id),
  criada_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  desfeita_por uuid CONSTRAINT kidmais188_pausa_desfeita_autor_fk REFERENCES public.usuarios_administrativos(id),
  desfeita_em timestamptz,
  CONSTRAINT kidmais188_pausa_alvo CHECK (
    (alcance = 'FAMILIA' AND num_nonnulls(tipo, parcela_id, festa_id, referencia) = 0)
    OR (alcance = 'MENSAGEM' AND tipo IS NOT NULL AND referencia IS NOT NULL
        AND (tipo IN ('PARCELA_ANTES', 'PARCELA_NO_DIA')) = (parcela_id IS NOT NULL) AND (tipo IN ('FESTA', 'FESTA_SEGUNDA')) = (festa_id IS NOT NULL))),
  CONSTRAINT kidmais188_pausa_desfeita CHECK ((desfeita_em IS NULL) = (desfeita_por IS NULL))
);
-- No máximo uma pausa valendo por família e por mensagem: repetir o clique não empilha.
CREATE UNIQUE INDEX kidmais188_pausa_familia_uk ON public.lembrete_pausas (empresa_id, cliente_id) WHERE alcance = 'FAMILIA' AND desfeita_em IS NULL;
CREATE UNIQUE INDEX kidmais188_pausa_parcela_uk ON public.lembrete_pausas (empresa_id, parcela_id, tipo, referencia) WHERE parcela_id IS NOT NULL AND desfeita_em IS NULL;
CREATE UNIQUE INDEX kidmais188_pausa_festa_uk ON public.lembrete_pausas (empresa_id, festa_id, tipo, referencia) WHERE festa_id IS NOT NULL AND desfeita_em IS NULL;
CREATE INDEX kidmais188_pausa_operacao_idx ON public.lembrete_pausas (empresa_id, operacao);
COMMENT ON TABLE public.lembrete_pausas IS '188: lembretes que a equipe pediu para não enviar (uma mensagem ou a família). Voltar preenche desfeita_em.';

CREATE TABLE public.lembrete_liberacoes (
  id uuid NOT NULL DEFAULT gen_random_uuid() CONSTRAINT kidmais188_liberacao_pk PRIMARY KEY,
  empresa_id uuid NOT NULL CONSTRAINT kidmais188_liberacao_empresa_fk REFERENCES public.empresas(id),
  parcela_id uuid NOT NULL CONSTRAINT kidmais188_liberacao_parcela_fk REFERENCES public.pagamento_parcelas(id),
  conferencia_id uuid CONSTRAINT kidmais188_liberacao_conferencia_fk REFERENCES public.pix_a_conferir(id),
  cobranca_id uuid CONSTRAINT kidmais188_liberacao_cobranca_fk REFERENCES public.parcela_cobrancas_pix(id),
  liberada_por uuid NOT NULL CONSTRAINT kidmais188_liberacao_autor_fk REFERENCES public.usuarios_administrativos(id),
  liberada_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais188_liberacao_fato CHECK (num_nonnulls(conferencia_id, cobranca_id) = 1),
  CONSTRAINT kidmais188_liberacao_conferencia_uk UNIQUE (conferencia_id),
  CONSTRAINT kidmais188_liberacao_cobranca_uk UNIQUE (cobranca_id)
);
CREATE INDEX kidmais188_liberacao_empresa_idx ON public.lembrete_liberacoes (empresa_id);
COMMENT ON TABLE public.lembrete_liberacoes IS '188: a equipe conferiu que o Pix não foi pago e liberou o lembrete da parcela. Só acréscimo; nunca é recebimento.';

-- Família, parcela e festa precisam ser da empresa e do mesmo contratante. Depois de criada, a pausa só pode ser desfeita, uma vez.
CREATE FUNCTION public.kidmais188_pausa_guardar() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '188: pausa não é apagada; voltar para a lista é preencher desfeita_em' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.desfeita_em IS NULL AND NEW.desfeita_em IS NOT NULL
       AND (to_jsonb(NEW) - 'desfeita_em' - 'desfeita_por') = (to_jsonb(OLD) - 'desfeita_em' - 'desfeita_por') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION '188: pausa só pode ser desfeita, uma vez' USING ERRCODE = '23514';
  END IF;
  IF NEW.desfeita_em IS NOT NULL THEN
    RAISE EXCEPTION '188: pausa nasce valendo' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clientes c WHERE c.id = NEW.cliente_id AND c.empresa_id = NEW.empresa_id) THEN
    RAISE EXCEPTION '188: a família não é desta empresa' USING ERRCODE = '23503';
  END IF;
  IF NEW.parcela_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.pagamento_parcelas pp JOIN public.pagamento_planos pl ON pl.id = pp.plano_id JOIN public.pagamentos p ON p.id = pl.pagamento_id
         JOIN public.contrato_versoes v ON v.id = p.contrato_versao_id JOIN public.contratos c ON c.id = v.contrato_id JOIN public.fechamentos fe ON fe.id = c.fechamento_id
        WHERE pp.id = NEW.parcela_id AND fe.empresa_id = NEW.empresa_id AND fe.cliente_id = NEW.cliente_id) THEN
    RAISE EXCEPTION '188: a parcela não é desta família' USING ERRCODE = '23503';
  END IF;
  IF NEW.festa_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.festas f JOIN public.contratos c ON c.id = f.contrato_id JOIN public.fechamentos fe ON fe.id = c.fechamento_id
        WHERE f.id = NEW.festa_id AND fe.empresa_id = NEW.empresa_id AND fe.cliente_id = NEW.cliente_id) THEN
    RAISE EXCEPTION '188: a festa não é desta família' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais188_pausa_guarda BEFORE INSERT OR UPDATE OR DELETE ON public.lembrete_pausas
FOR EACH ROW EXECUTE FUNCTION public.kidmais188_pausa_guardar();

-- O fato precisa ser desta empresa e desta parcela, e ser um dos dois que uma pessoa pode liberar.
CREATE FUNCTION public.kidmais188_liberacao_guardar() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION '188: liberação é histórico e não aceita %', TG_OP USING ERRCODE = '23514';
  END IF;
  IF NEW.conferencia_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.pix_a_conferir l WHERE l.id = NEW.conferencia_id AND l.empresa_id = NEW.empresa_id
       AND l.parcela_id = NEW.parcela_id AND l.estado = 'RESOLVIDO' AND l.resolucao = 'VISTO') THEN
    RAISE EXCEPTION '188: só um Pix já conferido desta parcela pode ser liberado' USING ERRCODE = '23514';
  END IF;
  IF NEW.cobranca_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.parcela_cobrancas_pix c WHERE c.id = NEW.cobranca_id AND c.empresa_id = NEW.empresa_id
       AND c.parcela_id = NEW.parcela_id AND c.estado = 'CANCELADA' AND c.motivo_cancelamento = 'DESCONECTADA') THEN
    RAISE EXCEPTION '188: só o Pix de uma conta desligada desta parcela pode ser liberado' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais188_liberacao_guarda BEFORE INSERT OR UPDATE OR DELETE ON public.lembrete_liberacoes
FOR EACH ROW EXECUTE FUNCTION public.kidmais188_liberacao_guardar();

CREATE FUNCTION public.kidmais188_sem_truncate() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '188: % é histórico e não aceita TRUNCATE', TG_TABLE_NAME USING ERRCODE = '23514';
END $$;
CREATE TRIGGER kidmais188_pausa_sem_truncate BEFORE TRUNCATE ON public.lembrete_pausas
FOR EACH STATEMENT EXECUTE FUNCTION public.kidmais188_sem_truncate();
CREATE TRIGGER kidmais188_liberacao_sem_truncate BEFORE TRUNCATE ON public.lembrete_liberacoes
FOR EACH STATEMENT EXECUTE FUNCTION public.kidmais188_sem_truncate();

COMMIT;
