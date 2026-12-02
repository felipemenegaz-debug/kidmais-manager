-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 147: pixel da Meta e Conversions API (CAPI) por empresa
-- Arquivo: 20261202_147_meta_capi.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Meta pixel e CAPI local 20261202". Classe A (credencial por empresa e dado pessoal com hash): exige revisão
-- do Astra e o sim de Felipe antes de qualquer ambiente. Número 147: a 146 está reservada no plano do fluxo de contratos
-- (Fila única); repetir a busca de colisão em todos os clones antes de congelar.
--
-- O que muda: três tabelas novas, sem tocar nenhuma tabela existente.
--   meta_capi_configuracoes — uma linha por empresa: ID do conjunto de dados (pixel), token cifrado (AES-256-GCM no
--                             servidor; o banco só vê bytes), código de teste e chave liga/desliga (desligada por padrão).
--   meta_capi_sinais        — fbc/fbp/IP/navegador do pedido público, gravados só com consentimento. Apagáveis (retenção).
--   meta_capi_eventos       — fila de envio à Meta. Só ids e valor; o payload é montado no envio. Erro só como código.
--
-- Trava: CREATE TABLE com FK pega SHARE ROW EXCLUSIVE em empresas e fechamentos até o COMMIT (tabelas novas, rápido).
-- Rollback: database/rollback/20261202_147_meta_capi_down.sql.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.empresas') IS NULL OR to_regclass('public.fechamentos') IS NULL THEN
    RAISE EXCEPTION '147: exige empresas e fechamentos';
  END IF;
  -- Antecessora no registro: 145 (comprovante do sinal). A varredura do sinal lê pre_reserva_recebimentos.
  IF to_regclass('public.pre_reserva_comprovantes') IS NULL OR to_regclass('public.pre_reserva_recebimentos') IS NULL
     OR to_regclass('public.contratos') IS NULL OR to_regclass('public.contrato_versoes') IS NULL THEN
    RAISE EXCEPTION '147: exige a 145 (pre_reserva_comprovantes) e contratos';
  END IF;
  IF to_regprocedure('public.kidmais147_pedido_da_empresa()') IS NOT NULL OR to_regprocedure('public.kidmais147_alcance(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION '147: função kidmais147_* já existe';
  END IF;
  IF to_regclass('public.meta_capi_configuracoes') IS NOT NULL OR to_regclass('public.meta_capi_sinais') IS NOT NULL
     OR to_regclass('public.meta_capi_eventos') IS NOT NULL THEN
    RAISE EXCEPTION '147: tabela meta_capi_* já existe';
  END IF;
END $$;

CREATE TABLE meta_capi_configuracoes (
  empresa_id uuid PRIMARY KEY REFERENCES empresas(id) ON DELETE RESTRICT,
  pixel_id text CONSTRAINT kidmais147_pixel CHECK (pixel_id IS NULL OR pixel_id ~ '^[0-9]{5,20}$'),
  token_cifrado bytea,
  token_iv bytea,
  token_tag bytea,
  token_chave_versao integer,
  token_salvo_em timestamptz,
  codigo_teste text CONSTRAINT kidmais147_codigo_teste CHECK (codigo_teste IS NULL OR codigo_teste ~ '^[A-Za-z0-9_-]{4,40}$'),
  ligado boolean NOT NULL DEFAULT false,
  ligado_em timestamptz,
  versao integer NOT NULL DEFAULT 1 CHECK (versao > 0),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_por uuid,
  CONSTRAINT kidmais147_token_completo CHECK (
    (token_cifrado IS NULL AND token_iv IS NULL AND token_tag IS NULL AND token_chave_versao IS NULL AND token_salvo_em IS NULL)
    OR (token_cifrado IS NOT NULL AND token_iv IS NOT NULL AND token_tag IS NOT NULL AND token_chave_versao IS NOT NULL
        AND octet_length(token_iv) = 12 AND octet_length(token_tag) = 16
        AND token_chave_versao > 0 AND token_salvo_em IS NOT NULL)),
  -- Ligar exige pixel e token, e marca desde quando a varredura vale (nada anterior é enviado).
  CONSTRAINT kidmais147_ligado_exige CHECK (NOT ligado OR (pixel_id IS NOT NULL AND token_cifrado IS NOT NULL AND ligado_em IS NOT NULL))
);
COMMENT ON TABLE meta_capi_configuracoes IS '147: pixel e CAPI da Meta por empresa. Token só cifrado; nunca devolvido pela API.';

CREATE TABLE meta_capi_sinais (
  empresa_id uuid NOT NULL,
  fechamento_id uuid NOT NULL,
  fbc text CONSTRAINT kidmais147_fbc CHECK (fbc IS NULL OR fbc ~ '^fb\.[0-9]\.[0-9]{10,16}\.[A-Za-z0-9_-]{1,500}$'),
  fbp text CONSTRAINT kidmais147_fbp CHECK (fbp IS NULL OR fbp ~ '^fb\.[0-9]\.[0-9]{10,16}\.[0-9]{1,24}$'),
  ip inet,
  navegador text CONSTRAINT kidmais147_navegador CHECK (navegador IS NULL OR char_length(navegador) <= 512),
  capturado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (empresa_id, fechamento_id),
  -- fechamentos não tem UNIQUE (empresa_id, id): a coerência empresa × pedido é imposta pelo gatilho kidmais147_pedido_da_empresa.
  CONSTRAINT kidmais147_sinais_fechamento_fk FOREIGN KEY (fechamento_id) REFERENCES fechamentos(id) ON DELETE CASCADE
);
CREATE INDEX kidmais147_sinais_capturado ON meta_capi_sinais (capturado_em);
COMMENT ON TABLE meta_capi_sinais IS '147: sinais do navegador (fbc/fbp/IP/navegador) do pedido público, só com consentimento. Retenção de 90 dias.';

CREATE TABLE meta_capi_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresas(id) ON DELETE RESTRICT,
  event_id text NOT NULL CONSTRAINT kidmais147_event_id CHECK (event_id ~ '^(lead|sinal|purchase)-[0-9a-f-]{36}$'),
  evento text NOT NULL CONSTRAINT kidmais147_evento CHECK (evento IN ('Lead','SinalConfirmado','Purchase')),
  fechamento_id uuid NOT NULL,
  contrato_id uuid,
  valor_centavos bigint CONSTRAINT kidmais147_valor CHECK (valor_centavos IS NULL OR valor_centavos > 0),
  ocorrido_em timestamptz NOT NULL,
  estado text NOT NULL DEFAULT 'PENDENTE' CONSTRAINT kidmais147_estado CHECK (estado IN ('PENDENTE','ENVIADO','ERRO','DESCARTADO')),
  simulado boolean NOT NULL DEFAULT false,
  tentativas integer NOT NULL DEFAULT 0 CHECK (tentativas >= 0),
  proxima_tentativa_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  posse_ate timestamptz,
  ultimo_erro text CONSTRAINT kidmais147_erro CHECK (ultimo_erro IS NULL OR ultimo_erro ~ '^[A-Z0-9_:]{1,64}$'),
  ultimo_erro_em timestamptz,
  enviado_em timestamptz,
  -- Posse da reserva: cada reserva grava um id novo; concluir ou descartar exige o id vigente (outra instância que
  -- reservou depois da expiração troca o id, e a conclusão atrasada não altera nada).
  posse_id uuid,
  -- URL pública do pedido (só o Lead), sem consulta nem fragmento: vira event_source_url.
  url_origem text CONSTRAINT kidmais147_url CHECK (url_origem IS NULL OR url_origem ~ '^https?://[^?#[:space:]]{1,500}$'),
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais147_dedup UNIQUE (empresa_id, event_id),
  CONSTRAINT kidmais147_enviado_par CHECK ((estado = 'ENVIADO') = (enviado_em IS NOT NULL)),
  CONSTRAINT kidmais147_posse_par CHECK ((posse_ate IS NULL) = (posse_id IS NULL)),
  CONSTRAINT kidmais147_eventos_fechamento_fk FOREIGN KEY (fechamento_id) REFERENCES fechamentos(id) ON DELETE RESTRICT
);
CREATE INDEX kidmais147_eventos_fila ON meta_capi_eventos (empresa_id, proxima_tentativa_em) WHERE estado = 'PENDENTE';
CREATE INDEX kidmais147_eventos_painel ON meta_capi_eventos (empresa_id, criado_em DESC);
COMMENT ON TABLE meta_capi_eventos IS '147: fila de eventos da CAPI. Deduplicação por (empresa_id, event_id). Sem dado pessoal; erro só como código.';

-- Coerência empresa × pedido (e × contrato) no banco: o pedido precisa ser da mesma empresa da linha.
CREATE FUNCTION kidmais147_pedido_da_empresa() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fechamentos f WHERE f.id = NEW.fechamento_id AND f.empresa_id = NEW.empresa_id) THEN
    RAISE EXCEPTION '147: pedido de outra empresa' USING ERRCODE = '23503';
  END IF;
  IF TG_TABLE_NAME = 'meta_capi_eventos' AND NEW.contrato_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM contratos ct WHERE ct.id = NEW.contrato_id AND ct.fechamento_id = NEW.fechamento_id) THEN
    RAISE EXCEPTION '147: contrato de outro pedido' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais147_sinais_empresa BEFORE INSERT OR UPDATE OF empresa_id, fechamento_id ON meta_capi_sinais
  FOR EACH ROW EXECUTE FUNCTION kidmais147_pedido_da_empresa();
CREATE TRIGGER kidmais147_eventos_empresa BEFORE INSERT OR UPDATE OF empresa_id, fechamento_id, contrato_id ON meta_capi_eventos
  FOR EACH ROW EXECUTE FUNCTION kidmais147_pedido_da_empresa();

-- Isolamento por empresa também no banco (RLS forçada, vale para o dono). Cada transação da aplicação declara a empresa com
-- set_config('kidmais.meta_empresa', <uuid>, true); só o ciclo da fila declara set_config('kidmais.meta_global', 'on', true),
-- que libera a varredura e o envio de todas as empresas. Sem declaração, nenhuma linha é vista nem gravada.
CREATE FUNCTION kidmais147_alcance(empresa uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_catalog AS $f$
  SELECT coalesce(current_setting('kidmais.meta_global', true), '') = 'on'
      OR empresa::text = nullif(current_setting('kidmais.meta_empresa', true), '')
$f$;
ALTER TABLE meta_capi_configuracoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_capi_configuracoes FORCE ROW LEVEL SECURITY;
ALTER TABLE meta_capi_sinais ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_capi_sinais FORCE ROW LEVEL SECURITY;
ALTER TABLE meta_capi_eventos ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_capi_eventos FORCE ROW LEVEL SECURITY;
CREATE POLICY kidmais147_configuracoes_empresa ON meta_capi_configuracoes
  USING (kidmais147_alcance(empresa_id)) WITH CHECK (kidmais147_alcance(empresa_id));
CREATE POLICY kidmais147_sinais_empresa ON meta_capi_sinais
  USING (kidmais147_alcance(empresa_id)) WITH CHECK (kidmais147_alcance(empresa_id));
CREATE POLICY kidmais147_eventos_empresa ON meta_capi_eventos
  USING (kidmais147_alcance(empresa_id)) WITH CHECK (kidmais147_alcance(empresa_id));

COMMIT;
