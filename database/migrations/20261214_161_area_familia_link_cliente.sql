-- 161 — Área "Minha festa": link do contratante por cliente e buffet (PREPARADA, NÃO APLICADA).
-- Plano: "Plano area da familia link do cliente 20261214" (D-LC-1..10, aprovadas por Felipe em 14/12/2026).
--
-- 1. cliente_links_area: o link do CONTRATANTE passa a ser do cliente no buffet, e não de uma festa. Sem data de fim:
--    quem decide se ele abre é a festa (acesso aberto), conferida na entrada. Só o SHA-256 do token fica aqui; o token é
--    recalculado pela aplicação a partir do id da linha e de um segredo do ambiente. Um link ativo por cliente e empresa.
-- 2. area_familia_link_eventos: quem gerou, viu ou revogou um link (do cliente ou de uma festa). Só acréscimo, sem token
--    e sem endereço.
-- 3. kidmais161_revogar_link_cliente: revogação do link ativo, com motivo fechado.
-- 4. Gatilho em clientes: cadastro mesclado perde o link. Desfazer a mescla não devolve o link.
--
-- Aditiva: não muda tabela, função nem gatilho da 123, 125, 156 e 160, e não grava nenhuma linha.
-- Antecessora no registro: 160. Exige a 123, a 125, a 156 e a 160.
-- Rollback: database/rollback/20261214_161_area_familia_link_cliente_down.sql.
-- PORTÃO DE DEPLOY (Astra r2, P1): a exportação completa recusa (503) toda tabela de public fora do inventário do código
-- (lib/exportacao/entidades.ts). Um build sem as duas tabelas da 161 deixa de exportar assim que ela entra, mesmo com a chave
-- desligada. Só aplicar com o código que as classifica LIVE em todas as instâncias (web e worker), nenhum build anterior vivo;
-- esse código é também o PISO DE VOLTA depois da 161. O registro declara isso com --portao-161 e faz, na transação do corpo:
--   SET LOCAL kidmais.portao_161 = 'codigo-com-inventario-161-live';

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog, pg_temp;

DO $$
BEGIN
  IF current_setting('kidmais.portao_161', true) IS DISTINCT FROM 'codigo-com-inventario-161-live' THEN
    RAISE EXCEPTION '161: portão de deploy não declarado (SET kidmais.portao_161 = ''codigo-com-inventario-161-live'' só com o código que classifica as tabelas da 161 na exportação LIVE em todas as instâncias)';
  END IF;
  IF to_regclass('public.festa_links_area') IS NULL
     OR to_regclass('public.festa_pendencias_familia') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = 'public' AND table_name = 'area_familia_sessoes' AND column_name = 'origem_sessao_id')
     OR to_regclass('public.aniversario_lembrete_autorizacoes') IS NULL THEN
    RAISE EXCEPTION '161 exige a 123, a 125, a 156 e a 160.';
  END IF;
  IF to_regclass('public.cliente_links_area') IS NOT NULL OR to_regclass('public.area_familia_link_eventos') IS NOT NULL THEN
    RAISE EXCEPTION '161 já aplicada.';
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 1. Link do cliente
-- -----------------------------------------------------------------------------
CREATE TABLE public.cliente_links_area (
  -- Sem DEFAULT: a aplicação gera o id antes, porque o token é calculado a partir dele.
  id uuid PRIMARY KEY,
  cliente_id uuid NOT NULL,
  empresa_id uuid NOT NULL,
  token_hash text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  criado_por_usuario_id uuid NOT NULL,
  revogado_em timestamptz,
  motivo_revogacao text,
  CONSTRAINT kidmais161_links_cliente_fk FOREIGN KEY (cliente_id) REFERENCES public.clientes(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais161_links_empresa_fk FOREIGN KEY (empresa_id) REFERENCES public.empresas(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais161_links_usuario_fk FOREIGN KEY (criado_por_usuario_id) REFERENCES public.usuarios_administrativos(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais161_links_token_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT kidmais161_links_revogacao_check CHECK (
    (revogado_em IS NULL AND motivo_revogacao IS NULL)
    OR (revogado_em IS NOT NULL AND motivo_revogacao IS NOT NULL AND revogado_em >= criado_em
        AND motivo_revogacao IN ('NOVO_LINK', 'BUFFET_REVOGOU', 'CADASTRO_MESCLADO', 'CADASTRO_ELIMINADO')))
);
CREATE UNIQUE INDEX kidmais161_links_token_uk ON public.cliente_links_area (token_hash);
CREATE UNIQUE INDEX kidmais161_links_ativo_uk ON public.cliente_links_area (cliente_id, empresa_id) WHERE revogado_em IS NULL;
CREATE INDEX kidmais161_links_empresa_idx ON public.cliente_links_area (empresa_id, criado_em DESC);

-- O link nasce ativo, para um cliente da mesma empresa que não foi mesclado em outro cadastro. O FOR SHARE faz a mescla
-- concorrente esperar: ou ela vê este link e o revoga, ou este INSERT vê o cadastro já mesclado e recusa.
CREATE FUNCTION public.kidmais161_link_cliente_inserir() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c record;
BEGIN
  SELECT cl.empresa_id, cl.status::text AS status INTO c FROM public.clientes cl WHERE cl.id = NEW.cliente_id FOR SHARE;
  IF NOT FOUND OR c.empresa_id IS DISTINCT FROM NEW.empresa_id THEN
    RAISE EXCEPTION '161: o cliente do link não é desta empresa' USING ERRCODE = '23514';
  END IF;
  IF c.status = 'MESCLADO' THEN
    RAISE EXCEPTION '161: cadastro mesclado não recebe link' USING ERRCODE = '23514';
  END IF;
  IF NEW.revogado_em IS NOT NULL THEN
    RAISE EXCEPTION '161: o link nasce ativo' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais161_links_inserir_trg BEFORE INSERT ON public.cliente_links_area
  FOR EACH ROW EXECUTE FUNCTION public.kidmais161_link_cliente_inserir();

-- Só a revogação muda, uma vez; link revogado não volta.
CREATE FUNCTION public.kidmais161_link_cliente_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.cliente_id IS DISTINCT FROM OLD.cliente_id OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id
     OR NEW.token_hash IS DISTINCT FROM OLD.token_hash OR NEW.criado_em IS DISTINCT FROM OLD.criado_em
     OR NEW.criado_por_usuario_id IS DISTINCT FROM OLD.criado_por_usuario_id
     OR (OLD.revogado_em IS NOT NULL AND (NEW.revogado_em IS DISTINCT FROM OLD.revogado_em
                                          OR NEW.motivo_revogacao IS DISTINCT FROM OLD.motivo_revogacao)) THEN
    RAISE EXCEPTION '161: o link do cliente só registra a revogação' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais161_links_imutavel_trg BEFORE UPDATE ON public.cliente_links_area
  FOR EACH ROW EXECUTE FUNCTION public.kidmais161_link_cliente_imutavel();

-- -----------------------------------------------------------------------------
-- 2. Trilha dos links (do cliente e das festas)
-- -----------------------------------------------------------------------------
CREATE TABLE public.area_familia_link_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  cliente_link_id uuid,
  festa_link_id uuid,
  -- Nulo só na revogação automática (mescla de cadastro).
  autor_usuario_id uuid,
  tipo text NOT NULL,
  motivo text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais161_eventos_empresa_fk FOREIGN KEY (empresa_id) REFERENCES public.empresas(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais161_eventos_cliente_link_fk FOREIGN KEY (cliente_link_id) REFERENCES public.cliente_links_area(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais161_eventos_festa_link_fk FOREIGN KEY (festa_link_id) REFERENCES public.festa_links_area(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais161_eventos_usuario_fk FOREIGN KEY (autor_usuario_id) REFERENCES public.usuarios_administrativos(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais161_eventos_um_link_check CHECK (num_nonnulls(cliente_link_id, festa_link_id) = 1),
  CONSTRAINT kidmais161_eventos_tipo_check CHECK (tipo IN ('LINK_GERADO', 'LINK_VISTO', 'LINK_REVOGADO')),
  CONSTRAINT kidmais161_eventos_motivo_check CHECK (motivo ~ '^[A-Z_]{3,40}$'),
  CONSTRAINT kidmais161_eventos_autor_check CHECK (autor_usuario_id IS NOT NULL OR (tipo = 'LINK_REVOGADO' AND motivo = 'CADASTRO_MESCLADO'))
);
CREATE INDEX kidmais161_eventos_cliente_link_idx ON public.area_familia_link_eventos (cliente_link_id, criado_em DESC) WHERE cliente_link_id IS NOT NULL;
CREATE INDEX kidmais161_eventos_festa_link_idx ON public.area_familia_link_eventos (festa_link_id, criado_em DESC) WHERE festa_link_id IS NOT NULL;

CREATE FUNCTION public.kidmais161_evento_link_coerente() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE empresa_do_link uuid;
BEGIN
  IF NEW.cliente_link_id IS NOT NULL THEN
    SELECT empresa_id INTO empresa_do_link FROM public.cliente_links_area WHERE id = NEW.cliente_link_id;
  ELSE
    SELECT empresa_id INTO empresa_do_link FROM public.festa_links_area WHERE id = NEW.festa_link_id;
  END IF;
  IF empresa_do_link IS DISTINCT FROM NEW.empresa_id THEN
    RAISE EXCEPTION '161: a empresa do evento difere da empresa do link' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais161_eventos_coerente_trg BEFORE INSERT ON public.area_familia_link_eventos
  FOR EACH ROW EXECUTE FUNCTION public.kidmais161_evento_link_coerente();

CREATE FUNCTION public.kidmais161_eventos_somente_acrescimo() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '161: eventos dos links da área são somente acréscimo' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER kidmais161_eventos_acrescimo_trg BEFORE UPDATE OR DELETE ON public.area_familia_link_eventos
  FOR EACH ROW EXECUTE FUNCTION public.kidmais161_eventos_somente_acrescimo();
-- TRUNCATE não passa pelo gatilho por linha. Também cobre TRUNCATE ... CASCADE vindo dos links (a FK traz esta tabela junto).
CREATE TRIGGER kidmais161_eventos_sem_truncate_trg BEFORE TRUNCATE ON public.area_familia_link_eventos
  FOR EACH STATEMENT EXECUTE FUNCTION public.kidmais161_eventos_somente_acrescimo();

-- -----------------------------------------------------------------------------
-- 3. Revogação
-- -----------------------------------------------------------------------------
-- Revoga o link ativo do cliente no buffet e devolve o id dele (nulo se não havia). Quem chama grava o evento.
CREATE FUNCTION public.kidmais161_revogar_link_cliente(p_cliente uuid, p_empresa uuid, p_motivo text) RETURNS uuid
LANGUAGE sql SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.cliente_links_area SET revogado_em = clock_timestamp(), motivo_revogacao = p_motivo
   WHERE cliente_id = p_cliente AND empresa_id = p_empresa AND revogado_em IS NULL
  RETURNING id
$$;

-- -----------------------------------------------------------------------------
-- 4. Cadastro mesclado perde o link (o do cadastro principal continua)
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.kidmais161_cliente_mesclado() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE revogado uuid;
BEGIN
  revogado := public.kidmais161_revogar_link_cliente(NEW.id, NEW.empresa_id, 'CADASTRO_MESCLADO');
  IF revogado IS NOT NULL THEN
    INSERT INTO public.area_familia_link_eventos (empresa_id, cliente_link_id, tipo, motivo)
      VALUES (NEW.empresa_id, revogado, 'LINK_REVOGADO', 'CADASTRO_MESCLADO');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER kidmais161_clientes_mesclado_trg AFTER UPDATE OF status ON public.clientes
  FOR EACH ROW WHEN (NEW.status::text = 'MESCLADO' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.kidmais161_cliente_mesclado();

COMMENT ON TABLE public.cliente_links_area IS '161: link da área Minha festa do contratante, por cliente e buffet; só o SHA-256 do token.';
COMMENT ON TABLE public.area_familia_link_eventos IS '161: quem gerou, viu ou revogou links da área Minha festa; só acréscimo, sem token.';

COMMIT;
