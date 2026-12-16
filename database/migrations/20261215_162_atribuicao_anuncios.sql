-- 162 — Atribuição de anúncios no WhatsApp: anúncio da Meta (Click to WhatsApp) e clique no site (Google e campanhas).
-- PREPARADA, NÃO APLICADA. Documentação: docs/MARKETING_ATRIBUICAO_ANUNCIOS.md.
--   1. marketing_whatsapp_protocolos: o clique em "Falar no WhatsApp" do site publicado gera um protocolo opaco, de uso
--      único e prazo curto (24 h), que viaja na mensagem inicial. A linha guarda só o sha256 do protocolo e é APAGADA no
--      consumo (ou na limpeza dos vencidos). Um protocolo sozinho não atribui nada: quem atribui é a mensagem recebida.
--   2. whatsapp_atendimento_origens: a origem comprovada de UMA mensagem recebida (no máximo uma por mensagem). Some junto
--      com a mensagem ou a conversa (exclusão a pedido e retenção), por ON DELETE CASCADE.
--   3. CHECK marketing_atrib_capturada_tem_campanha: CAPTURADO continua exigindo campanha, menos para a origem capturada no
--      WhatsApp sem campanha do iA.Fest (anúncio da Meta ou clique do Google). Nenhuma linha muda.
-- Exige a 080 (atendimento) e a 085/086 (Marketing e site). Antecessora no registro: 160. A 161 é de outra frente.
-- O código roda com e sem esta migration: a presença é conferida no catálogo a cada uso.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.whatsapp_atendimento_mensagens') IS NULL OR to_regclass('public.whatsapp_atendimento_conversas') IS NULL
     OR to_regclass('public.marketing_atribuicoes') IS NULL OR to_regclass('public.marketing_campanhas') IS NULL
     OR to_regclass('public.marketing_contatos') IS NULL OR to_regclass('public.marketing_sites') IS NULL THEN
    RAISE EXCEPTION '162 exige a 080 e a 085.';
  END IF;
  IF to_regclass('public.marketing_whatsapp_protocolos') IS NOT NULL OR to_regclass('public.whatsapp_atendimento_origens') IS NOT NULL THEN
    RAISE EXCEPTION '162 já aplicada.';
  END IF;
END $$;

-- 1. Protocolo do clique no site.
CREATE TABLE public.marketing_whatsapp_protocolos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  estabelecimento_id uuid,
  site_id uuid NOT NULL,
  ambiente text NOT NULL,
  numero_destino text NOT NULL,
  token_hash text NOT NULL,
  campanha_id uuid,
  identificadores jsonb NOT NULL DEFAULT '{}'::jsonb,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_em timestamptz NOT NULL,
  CONSTRAINT kidmais162_protocolos_empresa_fk FOREIGN KEY (empresa_id) REFERENCES public.empresas(id) ON DELETE CASCADE,
  CONSTRAINT kidmais162_protocolos_site_fk FOREIGN KEY (empresa_id, site_id) REFERENCES public.marketing_sites(empresa_id, id) ON DELETE CASCADE,
  CONSTRAINT kidmais162_protocolos_unidade_fk FOREIGN KEY (empresa_id, estabelecimento_id) REFERENCES public.estabelecimentos(empresa_id, id) ON DELETE CASCADE,
  CONSTRAINT kidmais162_protocolos_campanha_fk FOREIGN KEY (empresa_id, campanha_id) REFERENCES public.marketing_campanhas(empresa_id, id) ON DELETE CASCADE,
  CONSTRAINT kidmais162_protocolos_token_uk UNIQUE (token_hash),
  CONSTRAINT kidmais162_protocolos_ambiente_check CHECK (ambiente IN ('staging', 'production')),
  CONSTRAINT kidmais162_protocolos_numero_check CHECK (numero_destino ~ '^[0-9]{10,15}$'),
  CONSTRAINT kidmais162_protocolos_token_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT kidmais162_protocolos_ids_check CHECK (jsonb_typeof(identificadores) = 'object' AND octet_length(identificadores::text) <= 3000),
  CONSTRAINT kidmais162_protocolos_conteudo_check CHECK (campanha_id IS NOT NULL OR identificadores <> '{}'::jsonb),
  CONSTRAINT kidmais162_protocolos_prazo_check CHECK (expira_em > criado_em AND expira_em <= criado_em + interval '25 hours')
);
CREATE INDEX kidmais162_protocolos_expira_idx ON public.marketing_whatsapp_protocolos (expira_em);
CREATE INDEX kidmais162_protocolos_site_idx ON public.marketing_whatsapp_protocolos (empresa_id, site_id);

-- 2. Origem comprovada da mensagem recebida.
CREATE TABLE public.whatsapp_atendimento_origens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  ambiente text NOT NULL,
  conversa_id uuid NOT NULL,
  mensagem_id uuid NOT NULL,
  tipo text NOT NULL,
  anuncio_id text,
  ctwa_clid text,
  estabelecimento_id uuid,
  campanha_id uuid,
  identificadores jsonb NOT NULL DEFAULT '{}'::jsonb,
  recebida_em timestamptz NOT NULL,
  contato_id uuid,
  contexto_usado_em timestamptz,
  CONSTRAINT kidmais162_origens_conversa_fk FOREIGN KEY (conversa_id, empresa_id, ambiente)
    REFERENCES public.whatsapp_atendimento_conversas(id, empresa_id, ambiente) ON DELETE CASCADE,
  CONSTRAINT kidmais162_origens_mensagem_fk FOREIGN KEY (mensagem_id) REFERENCES public.whatsapp_atendimento_mensagens(id) ON DELETE CASCADE,
  CONSTRAINT kidmais162_origens_unidade_fk FOREIGN KEY (empresa_id, estabelecimento_id) REFERENCES public.estabelecimentos(empresa_id, id) ON DELETE CASCADE,
  CONSTRAINT kidmais162_origens_campanha_fk FOREIGN KEY (empresa_id, campanha_id) REFERENCES public.marketing_campanhas(empresa_id, id) ON DELETE CASCADE,
  CONSTRAINT kidmais162_origens_contato_fk FOREIGN KEY (empresa_id, contato_id) REFERENCES public.marketing_contatos(empresa_id, id) ON DELETE CASCADE,
  CONSTRAINT kidmais162_origens_mensagem_uk UNIQUE (mensagem_id),
  CONSTRAINT kidmais162_origens_tipo_check CHECK (
    (tipo = 'ANUNCIO_META' AND anuncio_id IS NOT NULL AND campanha_id IS NULL AND estabelecimento_id IS NULL AND identificadores = '{}'::jsonb)
    OR (tipo = 'SITE' AND anuncio_id IS NULL AND ctwa_clid IS NULL AND (campanha_id IS NOT NULL OR identificadores <> '{}'::jsonb))),
  CONSTRAINT kidmais162_origens_anuncio_check CHECK (anuncio_id ~ '^[0-9]{1,32}$'),
  CONSTRAINT kidmais162_origens_ctwa_check CHECK (ctwa_clid ~ '^[A-Za-z0-9_-]+$' AND char_length(ctwa_clid) <= 512),
  CONSTRAINT kidmais162_origens_ids_check CHECK (jsonb_typeof(identificadores) = 'object' AND octet_length(identificadores::text) <= 3000)
);
CREATE INDEX kidmais162_origens_conversa_idx ON public.whatsapp_atendimento_origens (conversa_id, recebida_em DESC);
CREATE INDEX kidmais162_origens_contato_idx ON public.whatsapp_atendimento_origens (empresa_id, contato_id) WHERE contato_id IS NOT NULL;
CREATE INDEX kidmais162_origens_empresa_idx ON public.whatsapp_atendimento_origens (empresa_id, ambiente, tipo, recebida_em DESC);

-- 3. CAPTURADO sem campanha: só a origem capturada no WhatsApp (anúncio da Meta ou clique do Google).
ALTER TABLE public.marketing_atribuicoes DROP CONSTRAINT marketing_atrib_capturada_tem_campanha;
ALTER TABLE public.marketing_atribuicoes ADD CONSTRAINT marketing_atrib_capturada_tem_campanha CHECK (
  metodo <> 'CAPTURADO' OR campanha_id IS NOT NULL
  OR (origem_codigo IN ('META_ANUNCIO', 'GOOGLE') AND canal_atendimento IS NOT DISTINCT FROM 'WHATSAPP'));
COMMIT;
