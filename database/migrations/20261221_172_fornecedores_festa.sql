-- 172 — Fornecedores da festa (M02-F6): cadastro de fornecedores da empresa e o que cada um fornece para a festa.
-- PREPARADA, NÃO APLICADA. Plano: tarefa M02-F6 (orquestracao/loop/m02-f6-fornecedores-20261221/tarefa.md), escopo mínimo
-- aprovado por Felipe em 21/12/2026: cadastro, contato, o que fornece, vínculo com a festa e valor combinado.
--   1. fornecedores: cadastro local por empresa (nome, o que fornece, telefone, e-mail opcional, observações, ativo). Sem CPF,
--      CNPJ nem chave Pix. Tabela própria: não usa prestadores (cadastro da equipe, que a F5a altera em paralelo).
--   2. festa_fornecimentos: o que um fornecedor fornece para uma festa (item, valor combinado opcional, situação e
--      observação). Sem exclusão: a desistência é a situação CANCELADO. O valor é visível só à Gestão (regra do código).
--   3. fornecedor_eventos: histórico com chave de idempotência por empresa. Valores ficam só em `valores` (restrito à
--      Gestão); `dados` nunca leva valor.
-- 4. Amarração pela cadeia real (festas não tem empresa_id): gatilhos de conferência nas tabelas NOVAS garantem que a festa
--    do fornecimento e a do evento são da empresa da linha (festa → contrato → fechamento → empresa); FKs compostas prendem o
--    fornecedor à empresa e o evento ao fornecimento da mesma festa e do mesmo fornecedor. O limite de dados (32000 bytes) cabe
--    o maior evento válido (cadastro antes e depois com texto multibyte no máximo do schema).
-- Nenhuma conta a pagar é criada ou alterada. Nada muda em tabela existente (nenhum gatilho em tabela existente).
-- Exige a 016 (festas), a 043 (empresas), a 013 (usuários) e a 009 (contratos). Antecessora no registro: 170.
-- O código roda com e sem esta migration: a presença é conferida no catálogo a cada uso.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.festas') IS NULL OR to_regclass('public.empresas') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL
     OR to_regclass('public.contratos') IS NULL OR to_regclass('public.fechamentos') IS NULL THEN
    RAISE EXCEPTION '172 exige a 009, a 013, a 016 e a 043.';
  END IF;
  IF to_regprocedure('public.kidmais172_fornecimento_conferir()') IS NOT NULL OR to_regprocedure('public.kidmais172_evento_conferir()') IS NOT NULL
     OR to_regclass('public.fornecedores') IS NOT NULL OR to_regclass('public.festa_fornecimentos') IS NOT NULL
     OR to_regclass('public.fornecedor_eventos') IS NOT NULL THEN
    RAISE EXCEPTION '172 já aplicada.';
  END IF;
END $$;

-- 1. Fornecedores da empresa.
CREATE TABLE public.fornecedores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  nome text NOT NULL,
  servicos text[] NOT NULL DEFAULT '{}'::text[],
  telefone text NOT NULL,
  email text,
  observacoes text,
  ativo boolean NOT NULL DEFAULT true,
  revisao integer NOT NULL DEFAULT 1,
  criado_por uuid NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais172_fornecedores_empresa_fk FOREIGN KEY (empresa_id) REFERENCES public.empresas(id),
  CONSTRAINT kidmais172_fornecedores_criado_por_fk FOREIGN KEY (criado_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais172_fornecedores_empresa_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais172_fornecedores_nome_check CHECK (char_length(btrim(nome)) BETWEEN 1 AND 120),
  CONSTRAINT kidmais172_fornecedores_servicos_check CHECK (cardinality(servicos) <= 12 AND array_position(servicos, NULL) IS NULL),
  CONSTRAINT kidmais172_fornecedores_telefone_check CHECK (telefone ~ '^[0-9]{10,13}$'),
  CONSTRAINT kidmais172_fornecedores_email_check CHECK (email IS NULL OR (char_length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$')),
  CONSTRAINT kidmais172_fornecedores_observacoes_check CHECK (char_length(observacoes) <= 500),
  CONSTRAINT kidmais172_fornecedores_revisao_check CHECK (revisao >= 1)
);
CREATE INDEX kidmais172_fornecedores_busca_idx ON public.fornecedores (empresa_id, ativo, nome);

-- 2. O que cada fornecedor fornece para a festa.
CREATE TABLE public.festa_fornecimentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  festa_id uuid NOT NULL,
  fornecedor_id uuid NOT NULL,
  item text NOT NULL,
  valor_centavos bigint,
  situacao text NOT NULL DEFAULT 'COMBINADO',
  observacao text,
  revisao integer NOT NULL DEFAULT 1,
  criado_por uuid NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais172_fornecimentos_empresa_fk FOREIGN KEY (empresa_id) REFERENCES public.empresas(id),
  CONSTRAINT kidmais172_fornecimentos_festa_fk FOREIGN KEY (festa_id) REFERENCES public.festas(id),
  CONSTRAINT kidmais172_fornecimentos_fornecedor_fk FOREIGN KEY (empresa_id, fornecedor_id) REFERENCES public.fornecedores(empresa_id, id),
  CONSTRAINT kidmais172_fornecimentos_criado_por_fk FOREIGN KEY (criado_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais172_fornecimentos_empresa_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais172_fornecimentos_festa_uk UNIQUE (empresa_id, id, festa_id, fornecedor_id),
  CONSTRAINT kidmais172_fornecimentos_item_check CHECK (char_length(btrim(item)) BETWEEN 1 AND 120),
  CONSTRAINT kidmais172_fornecimentos_valor_check CHECK (valor_centavos BETWEEN 0 AND 99999999),
  CONSTRAINT kidmais172_fornecimentos_situacao_check CHECK (situacao IN ('COMBINADO', 'CONFIRMADO', 'ENTREGUE', 'CANCELADO')),
  CONSTRAINT kidmais172_fornecimentos_observacao_check CHECK (char_length(observacao) <= 500),
  CONSTRAINT kidmais172_fornecimentos_revisao_check CHECK (revisao >= 1)
);
CREATE INDEX kidmais172_fornecimentos_festa_idx ON public.festa_fornecimentos (empresa_id, festa_id, criado_em);
CREATE INDEX kidmais172_fornecimentos_fornecedor_idx ON public.festa_fornecimentos (empresa_id, fornecedor_id);

-- 3. Histórico dos fornecedores.
CREATE TABLE public.fornecedor_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  festa_id uuid,
  fornecimento_id uuid,
  fornecedor_id uuid NOT NULL,
  tipo text NOT NULL,
  usuario_id uuid NOT NULL,
  chave_idempotencia uuid,
  payload_hash text,
  dados jsonb NOT NULL DEFAULT '{}'::jsonb,
  valores jsonb,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais172_eventos_empresa_fk FOREIGN KEY (empresa_id) REFERENCES public.empresas(id),
  CONSTRAINT kidmais172_eventos_festa_fk FOREIGN KEY (festa_id) REFERENCES public.festas(id),
  CONSTRAINT kidmais172_eventos_fornecimento_fk FOREIGN KEY (empresa_id, fornecimento_id, festa_id, fornecedor_id) REFERENCES public.festa_fornecimentos(empresa_id, id, festa_id, fornecedor_id),
  CONSTRAINT kidmais172_eventos_fornecedor_fk FOREIGN KEY (empresa_id, fornecedor_id) REFERENCES public.fornecedores(empresa_id, id),
  CONSTRAINT kidmais172_eventos_usuario_fk FOREIGN KEY (usuario_id) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais172_eventos_chave_uk UNIQUE (empresa_id, chave_idempotencia),
  CONSTRAINT kidmais172_eventos_tipo_check CHECK (tipo IN ('FORNECEDOR_CRIADO', 'FORNECEDOR_ATUALIZADO', 'FORNECIMENTO_CRIADO', 'FORNECIMENTO_ATUALIZADO')),
  CONSTRAINT kidmais172_eventos_fornecimento_tem_festa_check CHECK ((fornecimento_id IS NULL) = (festa_id IS NULL)),
  CONSTRAINT kidmais172_eventos_chave_check CHECK ((chave_idempotencia IS NULL) = (payload_hash IS NULL)),
  CONSTRAINT kidmais172_eventos_hash_check CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT kidmais172_eventos_dados_check CHECK (jsonb_typeof(dados) = 'object' AND octet_length(dados::text) <= 32000),
  CONSTRAINT kidmais172_eventos_valores_check CHECK (valores IS NULL OR (jsonb_typeof(valores) = 'object' AND octet_length(valores::text) <= 2000))
);
CREATE INDEX kidmais172_eventos_festa_idx ON public.fornecedor_eventos (empresa_id, festa_id, criado_em) WHERE festa_id IS NOT NULL;
CREATE INDEX kidmais172_eventos_fornecedor_idx ON public.fornecedor_eventos (empresa_id, fornecedor_id, criado_em);

-- 4. Conferência pela cadeia real (SECURITY INVOKER, search_path fixo). Recusa com 23503, como uma FK.
CREATE FUNCTION public.kidmais172_fornecimento_conferir() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $f$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.festas f JOIN public.contratos co ON co.id = f.contrato_id JOIN public.fechamentos fe ON fe.id = co.fechamento_id
                 WHERE f.id = NEW.festa_id AND fe.empresa_id = NEW.empresa_id) THEN
    RAISE EXCEPTION '172: festa fora da empresa do fornecimento' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $f$;
CREATE FUNCTION public.kidmais172_evento_conferir() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $f$
BEGIN
  IF NEW.festa_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.festas f JOIN public.contratos co ON co.id = f.contrato_id
                  JOIN public.fechamentos fe ON fe.id = co.fechamento_id WHERE f.id = NEW.festa_id AND fe.empresa_id = NEW.empresa_id) THEN
    RAISE EXCEPTION '172: festa fora da empresa do evento' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais172_fornecimentos_conferir BEFORE INSERT OR UPDATE OF empresa_id, festa_id ON public.festa_fornecimentos
  FOR EACH ROW EXECUTE FUNCTION public.kidmais172_fornecimento_conferir();
CREATE TRIGGER kidmais172_eventos_conferir BEFORE INSERT OR UPDATE OF empresa_id, festa_id ON public.fornecedor_eventos
  FOR EACH ROW EXECUTE FUNCTION public.kidmais172_evento_conferir();
COMMENT ON TABLE public.fornecedores IS 'Fornecedores da empresa (172, M02-F6): nome, o que fornece, contato e observações. Sem CPF, CNPJ nem Pix.';
COMMENT ON TABLE public.festa_fornecimentos IS 'O que cada fornecedor fornece para a festa (172): item, valor combinado (só a Gestão vê) e situação.';
COMMENT ON TABLE public.fornecedor_eventos IS 'Histórico dos fornecedores (172), com chave de idempotência por empresa. Valores só em valores.';
COMMIT;
