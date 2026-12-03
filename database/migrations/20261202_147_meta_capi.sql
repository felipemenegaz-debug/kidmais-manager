-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 147: Conversions API (CAPI) da Meta por empresa
-- Arquivo: 20261202_147_meta_capi.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Meta pixel e CAPI local 20261202". Classe A (credencial por empresa e dado pessoal com hash): exige revisão
-- do Astra e o sim de Felipe antes de qualquer ambiente. Número 147: a 146 está reservada no plano do fluxo de contratos
-- (Fila única); repetir a busca de colisão em todos os clones antes de congelar.
--
-- O que muda: três tabelas novas e uma chave única em fechamentos para as FKs compostas.
--   meta_capi_configuracoes — uma linha por empresa: ID do conjunto de dados (pixel), token cifrado (AES-256-GCM no
--                             servidor; o banco só vê bytes), código de teste e chave liga/desliga (desligada por padrão).
--   meta_capi_eventos       — fila de envio à Meta. O Lead guarda os hashes do pedido aceito. Erro só como código.
--   meta_capi_cursores      — posição da varredura e da reconciliação por empresa e tipo de evento.
--
-- Trava: ADD UNIQUE pega ACCESS EXCLUSIVE em fechamentos e constrói o índice até o COMMIT.
-- As FKs também travam empresas e contratos até o COMMIT. Os índices da varredura bloqueiam escritas nas tabelas indexadas.
-- Rollback: database/rollback/20261202_147_meta_capi_down.sql.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.empresas') IS NULL OR to_regclass('public.fechamentos') IS NULL
     OR to_regclass('public.clientes') IS NULL THEN
    RAISE EXCEPTION '147: exige empresas, fechamentos e clientes';
  END IF;
  -- Antecessora no registro: 145 (comprovante do sinal). A varredura do sinal lê pre_reserva_recebimentos.
  IF to_regclass('public.pre_reserva_comprovantes') IS NULL OR to_regclass('public.pre_reserva_recebimentos') IS NULL
     OR to_regclass('public.contratos') IS NULL OR to_regclass('public.contrato_versoes') IS NULL
     OR to_regclass('public.contrato_importacoes') IS NULL THEN
    RAISE EXCEPTION '147: exige a 145 (pre_reserva_comprovantes), contratos, contrato_versoes e contrato_importacoes';
  END IF;
  IF to_regprocedure('public.kidmais147_alcance(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION '147: função kidmais147_* já existe';
  END IF;
  IF to_regclass('public.meta_capi_configuracoes') IS NOT NULL
     OR to_regclass('public.meta_capi_eventos') IS NOT NULL
     OR to_regclass('public.meta_capi_cursores') IS NOT NULL THEN
    RAISE EXCEPTION '147: tabela meta_capi_* já existe';
  END IF;
  -- Colisão de nome: um índice ou relação kidmais147_* preexistente seria aceito em silêncio e apagado pelo rollback.
  IF EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND starts_with(relname, 'kidmais147_')) THEN
    RAISE EXCEPTION '147: relação kidmais147_* já existe (colisão de nome)';
  END IF;
END $$;

ALTER TABLE fechamentos ADD CONSTRAINT kidmais147_fechamentos_empresa_id_uk UNIQUE (empresa_id, id);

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
  ativacao integer NOT NULL DEFAULT 0 CHECK (ativacao >= 0),
  varrido_em timestamptz NOT NULL DEFAULT '-infinity',
  erro_credencial text CONSTRAINT kidmais147_erro_credencial CHECK (
    erro_credencial IS NULL OR erro_credencial ~ '^HTTP_[0-9]{3}(:META_[0-9]{1,6})?$'),
  versao integer NOT NULL DEFAULT 1 CHECK (versao > 0),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_por uuid,
  CONSTRAINT kidmais147_token_completo CHECK (
    (token_cifrado IS NULL AND token_iv IS NULL AND token_tag IS NULL AND token_chave_versao IS NULL AND token_salvo_em IS NULL)
    OR (token_cifrado IS NOT NULL AND token_iv IS NOT NULL AND token_tag IS NOT NULL AND token_chave_versao IS NOT NULL
        AND octet_length(token_iv) = 12 AND octet_length(token_tag) = 16
        AND token_chave_versao > 0 AND token_salvo_em IS NOT NULL)),
  -- Ligar exige pixel e token, e marca desde quando a varredura vale (nada anterior é enviado).
  CONSTRAINT kidmais147_ligado_exige CHECK (NOT ligado OR (pixel_id IS NOT NULL AND token_cifrado IS NOT NULL AND ligado_em IS NOT NULL AND ativacao > 0))
);
CREATE INDEX kidmais147_configuracoes_varredura ON meta_capi_configuracoes (varrido_em, empresa_id) WHERE ligado;
COMMENT ON TABLE meta_capi_configuracoes IS '147: Conversions API da Meta por empresa. Token só cifrado; nunca devolvido pela API.';

CREATE TABLE meta_capi_cursores (
  empresa_id uuid NOT NULL REFERENCES meta_capi_configuracoes(empresa_id) ON DELETE RESTRICT,
  evento text NOT NULL CHECK (evento IN ('SinalConfirmado', 'Purchase')),
  ativacao integer NOT NULL CHECK (ativacao > 0),
  ultima_data timestamptz,
  ultimo_id text,
  revisao_data timestamptz,
  revisao_id text,
  revisao_fim_data timestamptz,
  revisao_fim_id text,
  PRIMARY KEY (empresa_id, evento),
  CONSTRAINT kidmais147_cursores_chaves CHECK (
    (ultima_data IS NULL) = (ultimo_id IS NULL)
    AND (revisao_data IS NULL) = (revisao_id IS NULL)
    AND (revisao_data IS NULL) = (revisao_fim_data IS NULL)
    AND (revisao_data IS NULL) = (revisao_fim_id IS NULL)
    AND (revisao_data IS NULL OR (ultima_data IS NOT NULL AND revisao_data <= revisao_fim_data AND revisao_fim_data <= ultima_data))
  )
);

CREATE TABLE meta_capi_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresas(id) ON DELETE RESTRICT,
  -- Cada novo período ligado tem sua própria fila elegível, inclusive se só o token mudou.
  ativacao integer NOT NULL CONSTRAINT kidmais147_eventos_ativacao CHECK (ativacao > 0),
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
  url_origem text CONSTRAINT kidmais147_url CHECK (url_origem IS NULL OR (
    char_length(url_origem) <= 500 AND url_origem ~ '^https?://[^?#[:space:]]+$')),
  hashes_lead jsonb CONSTRAINT kidmais147_hashes_lead CHECK (
    CASE
      WHEN evento <> 'Lead' THEN hashes_lead IS NULL
      WHEN jsonb_typeof(hashes_lead) = 'object' THEN
        hashes_lead - ARRAY['em', 'ph', 'external_id'] = '{}'::jsonb
        AND coalesce((hashes_lead->'em')::text, '[]') ~ $re$^\[("[0-9a-f]{64}")?\]$$re$
        AND coalesce((hashes_lead->'ph')::text, '[]') ~ $re$^\[("[0-9a-f]{64}"(, "[0-9a-f]{64}")?)?\]$$re$
        AND coalesce((hashes_lead->'external_id')::text, '[]') ~ $re$^\[("[0-9a-f]{64}")?\]$$re$
      ELSE false
    END),
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais147_dedup UNIQUE (empresa_id, event_id),
  CONSTRAINT kidmais147_enviado_par CHECK ((estado = 'ENVIADO') = (enviado_em IS NOT NULL)),
  CONSTRAINT kidmais147_posse_par CHECK ((posse_ate IS NULL) = (posse_id IS NULL)),
  CONSTRAINT kidmais147_eventos_fechamento_fk FOREIGN KEY (empresa_id, fechamento_id)
    REFERENCES fechamentos(empresa_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  -- A 014 criou a chave única (fechamento_id, id) em contratos. contrato_id nulo é permitido para Lead e sinal.
  CONSTRAINT kidmais147_eventos_contrato_fk FOREIGN KEY (fechamento_id, contrato_id)
    REFERENCES contratos(fechamento_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX kidmais147_eventos_fila ON meta_capi_eventos (empresa_id, proxima_tentativa_em, id) WHERE estado = 'PENDENTE';
CREATE INDEX kidmais147_eventos_painel ON meta_capi_eventos (empresa_id, criado_em DESC);
CREATE INDEX kidmais147_eventos_fechamento ON meta_capi_eventos (empresa_id, fechamento_id);
CREATE INDEX kidmais147_eventos_contrato ON meta_capi_eventos (fechamento_id, contrato_id) WHERE contrato_id IS NOT NULL;
COMMENT ON TABLE meta_capi_eventos IS '147: fila da CAPI com hashes de contato do Lead. Deduplicação por (empresa_id, event_id). Erro só como código.';

CREATE INDEX kidmais147_sinais_varredura ON pre_reserva_recebimentos (empresa_id, confirmado_em, end_to_end_id)
  WHERE garantia_ate IS NOT NULL;
CREATE INDEX kidmais147_sinais_anteriores ON pre_reserva_recebimentos (empresa_id, fechamento_id, confirmado_em, end_to_end_id)
  WHERE garantia_ate IS NOT NULL;
CREATE INDEX kidmais147_contratos_fechamento_assinado ON contratos (fechamento_id, assinado_em, id)
  WHERE status = 'ASSINADO';
CREATE INDEX kidmais147_versoes_assinadas ON contrato_versoes (contrato_id, numero_versao) WHERE status = 'ASSINADA';

-- Isolamento por empresa também no banco (RLS forçada, vale para o dono). Cada transação da aplicação declara a empresa com
-- set_config('kidmais.meta_empresa', <uuid>, true); só o ciclo da fila declara set_config('kidmais.meta_global', 'on', true),
-- que libera a varredura e o envio de todas as empresas. Sem declaração, nenhuma linha é vista nem gravada.
CREATE FUNCTION kidmais147_alcance(empresa uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_catalog AS $f$
  SELECT coalesce(current_setting('kidmais.meta_global', true), '') = 'on'
      OR empresa::text = nullif(current_setting('kidmais.meta_empresa', true), '')
$f$;
ALTER TABLE meta_capi_configuracoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_capi_configuracoes FORCE ROW LEVEL SECURITY;
ALTER TABLE meta_capi_eventos ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_capi_eventos FORCE ROW LEVEL SECURITY;
ALTER TABLE meta_capi_cursores ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_capi_cursores FORCE ROW LEVEL SECURITY;
CREATE POLICY kidmais147_configuracoes_empresa ON meta_capi_configuracoes
  USING (kidmais147_alcance(empresa_id)) WITH CHECK (kidmais147_alcance(empresa_id));
CREATE POLICY kidmais147_eventos_empresa ON meta_capi_eventos
  USING (kidmais147_alcance(empresa_id)) WITH CHECK (kidmais147_alcance(empresa_id));
CREATE POLICY kidmais147_cursores_empresa ON meta_capi_cursores
  USING (kidmais147_alcance(empresa_id)) WITH CHECK (kidmais147_alcance(empresa_id));

COMMIT;
