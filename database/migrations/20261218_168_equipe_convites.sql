-- 168 — Equipe da festa (M02-F2): reservas em ordem por vaga, oferta com prazo e link individual, aceite imutável.
-- PREPARADA, NÃO APLICADA. Plano: vault "Plano equipe e fornecedores 20261217" (D-EF-2, D-EF-6) e a tarefa M02-F2.
--   1. festa_vaga_reservas: profissionais da empresa em ordem para uma vaga. A aprovação (só a Gestão) congela os termos
--      (função, tarefas, turno, local, valor e compensação) pelo hash; mudou um termo, a aprovação deixa de valer.
--      Remover é marcar removida (o histórico fica).
--   2. festa_vaga_ofertas: convite firme para um profissional, com prazo, valor e compensação por dispensa definidos pelo
--      buffet. Uma oferta ABERTA por vaga (índice único parcial). Do link só o hash fica no banco; a reemissão troca o hash
--      (o link antigo morre). Vencida = agora >= prazo, pela hora do servidor, mesmo sem rotina.
--   3. festa_vaga_aceites: o aceite, imutável (gatilho recusa UPDATE e DELETE), com os termos aceitos, a designação criada
--      e a origem "posse do link". É a referência estável para fases seguintes.
--   4. festa_equipe_convite_eventos: histórico das reservas e convites, com chave de idempotência por empresa. Valores ficam
--      só em `valores` (restrito à Gestão); `dados` nunca leva valor nem segredo. Ações pelo link não têm usuário.
-- Amarração pela cadeia: toda linha nova aponta para a vaga com FK composta (empresa, vaga, festa) da 167, cuja festa já é
-- conferida pelo gatilho da 167; o profissional também por FK composta (empresa, profissional). Nada muda em tabela existente
-- (nenhuma coluna, restrição, índice ou gatilho nas tabelas da 167 nem em outras). Nenhuma conta a pagar é criada ou alterada.
-- Exige a 167. Antecessora no registro: 167. O código roda com e sem esta migration: a presença é conferida no catálogo.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.prestadores') IS NULL OR to_regclass('public.festa_vagas') IS NULL
     OR to_regclass('public.festa_designacoes') IS NULL OR to_regclass('public.festa_equipe_eventos') IS NULL THEN
    RAISE EXCEPTION '168 exige a 167.';
  END IF;
  IF to_regprocedure('public.kidmais168_aceite_imutavel()') IS NOT NULL OR to_regclass('public.festa_vaga_reservas') IS NOT NULL
     OR to_regclass('public.festa_vaga_ofertas') IS NOT NULL OR to_regclass('public.festa_vaga_aceites') IS NOT NULL
     OR to_regclass('public.festa_equipe_convite_eventos') IS NOT NULL THEN
    RAISE EXCEPTION '168 já aplicada.';
  END IF;
END $$;

-- 1. Reservas em ordem.
CREATE TABLE public.festa_vaga_reservas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  festa_id uuid NOT NULL,
  vaga_id uuid NOT NULL,
  prestador_id uuid NOT NULL,
  ordem integer NOT NULL,
  termos_hash text,
  valor_centavos bigint,
  compensacao_centavos bigint,
  aprovada_em timestamptz,
  aprovada_por uuid,
  removida_em timestamptz,
  removida_por uuid,
  criado_por uuid NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais168_reservas_vaga_fk FOREIGN KEY (empresa_id, vaga_id, festa_id) REFERENCES public.festa_vagas(empresa_id, id, festa_id),
  CONSTRAINT kidmais168_reservas_prestador_fk FOREIGN KEY (empresa_id, prestador_id) REFERENCES public.prestadores(empresa_id, id),
  CONSTRAINT kidmais168_reservas_aprovada_por_fk FOREIGN KEY (aprovada_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais168_reservas_removida_por_fk FOREIGN KEY (removida_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais168_reservas_criado_por_fk FOREIGN KEY (criado_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais168_reservas_empresa_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais168_reservas_ordem_check CHECK (ordem BETWEEN 1 AND 1000),
  CONSTRAINT kidmais168_reservas_aprovacao_check CHECK ((aprovada_em IS NULL) = (aprovada_por IS NULL) AND (aprovada_em IS NULL) = (termos_hash IS NULL)
    AND (aprovada_em IS NOT NULL OR (valor_centavos IS NULL AND compensacao_centavos IS NULL))),
  CONSTRAINT kidmais168_reservas_hash_check CHECK (termos_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT kidmais168_reservas_valor_check CHECK (valor_centavos BETWEEN 0 AND 99999999),
  CONSTRAINT kidmais168_reservas_compensacao_check CHECK (compensacao_centavos BETWEEN 0 AND 99999999),
  CONSTRAINT kidmais168_reservas_removida_check CHECK ((removida_em IS NULL) = (removida_por IS NULL))
);
CREATE UNIQUE INDEX kidmais168_reservas_ativa_uk ON public.festa_vaga_reservas (vaga_id, prestador_id) WHERE removida_em IS NULL;
CREATE INDEX kidmais168_reservas_vaga_idx ON public.festa_vaga_reservas (empresa_id, vaga_id, ordem);

-- 2. Ofertas (convite firme com prazo e link individual).
CREATE TABLE public.festa_vaga_ofertas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  festa_id uuid NOT NULL,
  vaga_id uuid NOT NULL,
  reserva_id uuid NOT NULL,
  prestador_id uuid NOT NULL,
  vaga_revisao integer NOT NULL,
  termos jsonb NOT NULL,
  termos_hash text NOT NULL,
  valor_centavos bigint,
  compensacao_centavos bigint,
  prazo timestamptz NOT NULL,
  token_hash text NOT NULL,
  emissoes integer NOT NULL DEFAULT 1,
  link_emitido_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  link_aberto_em timestamptz,
  estado text NOT NULL DEFAULT 'ABERTA',
  encerrada_em timestamptz,
  motivo_fim text,
  criado_por uuid NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais168_ofertas_vaga_fk FOREIGN KEY (empresa_id, vaga_id, festa_id) REFERENCES public.festa_vagas(empresa_id, id, festa_id),
  CONSTRAINT kidmais168_ofertas_reserva_fk FOREIGN KEY (empresa_id, reserva_id) REFERENCES public.festa_vaga_reservas(empresa_id, id),
  CONSTRAINT kidmais168_ofertas_prestador_fk FOREIGN KEY (empresa_id, prestador_id) REFERENCES public.prestadores(empresa_id, id),
  CONSTRAINT kidmais168_ofertas_criado_por_fk FOREIGN KEY (criado_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais168_ofertas_empresa_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais168_ofertas_token_uk UNIQUE (token_hash),
  CONSTRAINT kidmais168_ofertas_estado_check CHECK (estado IN ('ABERTA', 'ACEITA', 'RECUSADA', 'VENCIDA', 'REVOGADA')),
  CONSTRAINT kidmais168_ofertas_fim_check CHECK ((estado = 'ABERTA') = (encerrada_em IS NULL) AND (estado IN ('ABERTA', 'ACEITA')) = (motivo_fim IS NULL)),
  CONSTRAINT kidmais168_ofertas_motivo_check CHECK (char_length(motivo_fim) <= 300),
  CONSTRAINT kidmais168_ofertas_hash_check CHECK (termos_hash ~ '^[0-9a-f]{64}$' AND token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT kidmais168_ofertas_termos_check CHECK (jsonb_typeof(termos) = 'object' AND octet_length(termos::text) <= 4000),
  CONSTRAINT kidmais168_ofertas_valor_check CHECK (valor_centavos BETWEEN 0 AND 99999999),
  CONSTRAINT kidmais168_ofertas_compensacao_check CHECK (compensacao_centavos BETWEEN 0 AND 99999999),
  CONSTRAINT kidmais168_ofertas_prazo_check CHECK (prazo > criado_em AND prazo - criado_em <= interval '30 days'),
  CONSTRAINT kidmais168_ofertas_emissoes_check CHECK (emissoes BETWEEN 1 AND 1000 AND vaga_revisao >= 1)
);
CREATE UNIQUE INDEX kidmais168_ofertas_aberta_uk ON public.festa_vaga_ofertas (vaga_id) WHERE estado = 'ABERTA';
CREATE INDEX kidmais168_ofertas_vaga_idx ON public.festa_vaga_ofertas (empresa_id, vaga_id, criado_em);

-- 3. Aceites (imutáveis).
CREATE TABLE public.festa_vaga_aceites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  festa_id uuid NOT NULL,
  vaga_id uuid NOT NULL,
  oferta_id uuid NOT NULL,
  prestador_id uuid NOT NULL,
  designacao_id uuid NOT NULL,
  termos jsonb NOT NULL,
  termos_hash text NOT NULL,
  valor_centavos bigint,
  compensacao_centavos bigint,
  origem text NOT NULL DEFAULT 'POSSE_DO_LINK',
  aceito_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais168_aceites_vaga_fk FOREIGN KEY (empresa_id, vaga_id, festa_id) REFERENCES public.festa_vagas(empresa_id, id, festa_id),
  CONSTRAINT kidmais168_aceites_oferta_fk FOREIGN KEY (empresa_id, oferta_id) REFERENCES public.festa_vaga_ofertas(empresa_id, id),
  CONSTRAINT kidmais168_aceites_prestador_fk FOREIGN KEY (empresa_id, prestador_id) REFERENCES public.prestadores(empresa_id, id),
  CONSTRAINT kidmais168_aceites_designacao_fk FOREIGN KEY (designacao_id) REFERENCES public.festa_designacoes(id),
  CONSTRAINT kidmais168_aceites_oferta_uk UNIQUE (oferta_id),
  CONSTRAINT kidmais168_aceites_designacao_uk UNIQUE (designacao_id),
  CONSTRAINT kidmais168_aceites_origem_check CHECK (origem = 'POSSE_DO_LINK'),
  CONSTRAINT kidmais168_aceites_hash_check CHECK (termos_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT kidmais168_aceites_termos_check CHECK (jsonb_typeof(termos) = 'object' AND octet_length(termos::text) <= 4000),
  CONSTRAINT kidmais168_aceites_valor_check CHECK (valor_centavos BETWEEN 0 AND 99999999 AND compensacao_centavos BETWEEN 0 AND 99999999)
);
CREATE INDEX kidmais168_aceites_vaga_idx ON public.festa_vaga_aceites (empresa_id, vaga_id);

-- 4. Histórico das reservas e convites.
CREATE TABLE public.festa_equipe_convite_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  festa_id uuid NOT NULL,
  vaga_id uuid NOT NULL,
  reserva_id uuid,
  oferta_id uuid,
  prestador_id uuid,
  tipo text NOT NULL,
  origem text NOT NULL,
  usuario_id uuid,
  chave_idempotencia uuid,
  payload_hash text,
  dados jsonb NOT NULL DEFAULT '{}'::jsonb,
  valores jsonb,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais168_eventos_vaga_fk FOREIGN KEY (empresa_id, vaga_id, festa_id) REFERENCES public.festa_vagas(empresa_id, id, festa_id),
  CONSTRAINT kidmais168_eventos_reserva_fk FOREIGN KEY (empresa_id, reserva_id) REFERENCES public.festa_vaga_reservas(empresa_id, id),
  CONSTRAINT kidmais168_eventos_oferta_fk FOREIGN KEY (empresa_id, oferta_id) REFERENCES public.festa_vaga_ofertas(empresa_id, id),
  CONSTRAINT kidmais168_eventos_prestador_fk FOREIGN KEY (empresa_id, prestador_id) REFERENCES public.prestadores(empresa_id, id),
  CONSTRAINT kidmais168_eventos_usuario_fk FOREIGN KEY (usuario_id) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais168_eventos_chave_uk UNIQUE (empresa_id, chave_idempotencia),
  CONSTRAINT kidmais168_eventos_tipo_check CHECK (tipo IN ('RESERVA_ADICIONADA', 'RESERVA_REORDENADA', 'RESERVA_REMOVIDA', 'RESERVA_APROVADA',
    'OFERTA_CRIADA', 'LINK_GERADO', 'LINK_ABERTO', 'OFERTA_ACEITA', 'OFERTA_RECUSADA', 'OFERTA_VENCIDA', 'OFERTA_REVOGADA')),
  CONSTRAINT kidmais168_eventos_origem_check CHECK (origem IN ('PAINEL', 'POSSE_DO_LINK', 'SISTEMA') AND (origem <> 'PAINEL' OR usuario_id IS NOT NULL)
    AND (origem <> 'POSSE_DO_LINK' OR usuario_id IS NULL)),
  CONSTRAINT kidmais168_eventos_chave_check CHECK ((chave_idempotencia IS NULL) = (payload_hash IS NULL)),
  CONSTRAINT kidmais168_eventos_hash_check CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT kidmais168_eventos_dados_check CHECK (jsonb_typeof(dados) = 'object' AND octet_length(dados::text) <= 8000),
  CONSTRAINT kidmais168_eventos_valores_check CHECK (valores IS NULL OR (jsonb_typeof(valores) = 'object' AND octet_length(valores::text) <= 2000))
);
CREATE INDEX kidmais168_eventos_festa_idx ON public.festa_equipe_convite_eventos (empresa_id, festa_id, criado_em);

-- 5. O aceite não muda nem some (SECURITY INVOKER, search_path fixo).
CREATE FUNCTION public.kidmais168_aceite_imutavel() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $f$
BEGIN
  RAISE EXCEPTION '168: o aceite é imutável' USING ERRCODE = '23514';
END $f$;
CREATE TRIGGER kidmais168_aceites_imutavel BEFORE UPDATE OR DELETE ON public.festa_vaga_aceites
  FOR EACH ROW EXECUTE FUNCTION public.kidmais168_aceite_imutavel();
COMMIT;
