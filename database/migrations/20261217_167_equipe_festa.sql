-- 167 — Equipe da festa (M02-F1): profissionais da empresa e escala da festa por designação manual.
-- PREPARADA, NÃO APLICADA. Plano: vault "Plano equipe e fornecedores 20261217" (r3).
--   1. prestadores: cadastro local por empresa (pessoa ou fornecedor), com id próprio. Sem CPF, CNPJ nem chave Pix.
--   2. festa_vagas: vaga da festa (função, tarefas, turno e valor da vaga) com o horário da festa de referência
--      (versão contratual, data, horários, estabelecimento e salão) para a remarcação ou a transferência marcar o turno
--      para revisão.
--   3. festa_designacoes: titular da vaga ao longo do tempo. Uma designação aberta por vaga; a troca encerra a anterior com
--      motivo. O valor é copiado na designação (nulo = desconhecido; "a confirmar" = designação feita por quem não é Gestão).
--   4. festa_equipe_eventos: histórico da equipe com chave de idempotência por empresa. Valores ficam só em `valores`
--      (restrito à Gestão); `dados` nunca leva valor.
-- 5. Amarração pela cadeia real (festas não tem empresa_id): gatilhos de conferência nas tabelas NOVAS garantem que a festa
--    da vaga é da empresa da vaga (festa → contrato → fechamento → empresa), que a versão de referência é do contrato da festa
--    e que a festa do evento é da empresa do evento; a FK composta (empresa, vaga, festa) prende o evento à festa da vaga.
-- Nenhuma conta a pagar é criada ou alterada. Nada muda em tabela existente (nenhum gatilho em tabela existente).
-- Exige a 016 (festas), a 043 (empresas e estabelecimentos), a 013 (usuários) e a 009 (contratos e versões). Antecessora no registro: 165. A 166 é de outra frente.
-- O código roda com e sem esta migration: a presença é conferida no catálogo a cada uso.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.festas') IS NULL OR to_regclass('public.empresas') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL
     OR to_regclass('public.contratos') IS NULL OR to_regclass('public.fechamentos') IS NULL OR to_regclass('public.contrato_versoes') IS NULL THEN
    RAISE EXCEPTION '167 exige a 009, a 013, a 016 e a 043.';
  END IF;
  IF to_regprocedure('public.kidmais167_vaga_conferir()') IS NOT NULL OR to_regprocedure('public.kidmais167_evento_conferir()') IS NOT NULL THEN
    RAISE EXCEPTION '167 já aplicada.';
  END IF;
  IF to_regclass('public.prestadores') IS NOT NULL OR to_regclass('public.festa_vagas') IS NOT NULL
     OR to_regclass('public.festa_designacoes') IS NOT NULL OR to_regclass('public.festa_equipe_eventos') IS NOT NULL THEN
    RAISE EXCEPTION '167 já aplicada.';
  END IF;
END $$;

-- 1. Profissionais da empresa.
CREATE TABLE public.prestadores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  tipo text NOT NULL,
  nome text NOT NULL,
  telefone text,
  funcoes text[] NOT NULL DEFAULT '{}'::text[],
  valor_padrao_centavos bigint,
  ativo boolean NOT NULL DEFAULT true,
  revisao integer NOT NULL DEFAULT 1,
  criado_por uuid NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais167_prestadores_empresa_fk FOREIGN KEY (empresa_id) REFERENCES public.empresas(id),
  CONSTRAINT kidmais167_prestadores_criado_por_fk FOREIGN KEY (criado_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais167_prestadores_empresa_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais167_prestadores_tipo_check CHECK (tipo IN ('PESSOA', 'FORNECEDOR')),
  CONSTRAINT kidmais167_prestadores_nome_check CHECK (char_length(btrim(nome)) BETWEEN 1 AND 120),
  CONSTRAINT kidmais167_prestadores_telefone_check CHECK (telefone ~ '^[0-9]{10,13}$'),
  CONSTRAINT kidmais167_prestadores_funcoes_check CHECK (cardinality(funcoes) <= 12 AND array_position(funcoes, NULL) IS NULL),
  CONSTRAINT kidmais167_prestadores_valor_check CHECK (valor_padrao_centavos BETWEEN 0 AND 99999999),
  CONSTRAINT kidmais167_prestadores_revisao_check CHECK (revisao >= 1)
);
CREATE INDEX kidmais167_prestadores_busca_idx ON public.prestadores (empresa_id, ativo, nome);

-- 2. Vagas da festa.
CREATE TABLE public.festa_vagas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  festa_id uuid NOT NULL,
  funcao text NOT NULL,
  tarefas text,
  inicio timestamptz NOT NULL,
  fim timestamptz NOT NULL,
  valor_centavos bigint,
  revisao integer NOT NULL DEFAULT 1,
  ref_versao_id uuid NOT NULL,
  ref_data date NOT NULL,
  ref_inicio time,
  ref_fim time,
  ref_estabelecimento_id uuid,
  ref_salao_id uuid,
  encerrada_em timestamptz,
  encerrada_motivo text,
  criado_por uuid NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais167_vagas_empresa_fk FOREIGN KEY (empresa_id) REFERENCES public.empresas(id),
  CONSTRAINT kidmais167_vagas_festa_fk FOREIGN KEY (festa_id) REFERENCES public.festas(id),
  CONSTRAINT kidmais167_vagas_versao_fk FOREIGN KEY (ref_versao_id) REFERENCES public.contrato_versoes(id),
  CONSTRAINT kidmais167_vagas_criado_por_fk FOREIGN KEY (criado_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais167_vagas_empresa_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais167_vagas_festa_uk UNIQUE (empresa_id, id, festa_id),
  CONSTRAINT kidmais167_vagas_funcao_check CHECK (char_length(btrim(funcao)) BETWEEN 1 AND 60),
  CONSTRAINT kidmais167_vagas_tarefas_check CHECK (char_length(tarefas) <= 500),
  CONSTRAINT kidmais167_vagas_turno_check CHECK (fim > inicio AND fim - inicio <= interval '24 hours'),
  CONSTRAINT kidmais167_vagas_valor_check CHECK (valor_centavos BETWEEN 0 AND 99999999),
  CONSTRAINT kidmais167_vagas_revisao_check CHECK (revisao >= 1),
  CONSTRAINT kidmais167_vagas_encerrada_check CHECK ((encerrada_em IS NULL) = (encerrada_motivo IS NULL)),
  CONSTRAINT kidmais167_vagas_motivo_check CHECK (char_length(encerrada_motivo) <= 300)
);
CREATE INDEX kidmais167_vagas_festa_idx ON public.festa_vagas (empresa_id, festa_id);

-- 3. Designações (titular ao longo do tempo).
CREATE TABLE public.festa_designacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  vaga_id uuid NOT NULL,
  prestador_id uuid NOT NULL,
  valor_centavos bigint,
  valor_a_confirmar boolean NOT NULL DEFAULT false,
  inicio_vigencia timestamptz NOT NULL DEFAULT clock_timestamp(),
  fim_vigencia timestamptz,
  motivo_fim text,
  criada_por uuid NOT NULL,
  encerrada_por uuid,
  CONSTRAINT kidmais167_designacoes_vaga_fk FOREIGN KEY (empresa_id, vaga_id) REFERENCES public.festa_vagas(empresa_id, id),
  CONSTRAINT kidmais167_designacoes_prestador_fk FOREIGN KEY (empresa_id, prestador_id) REFERENCES public.prestadores(empresa_id, id),
  CONSTRAINT kidmais167_designacoes_criada_por_fk FOREIGN KEY (criada_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais167_designacoes_encerrada_por_fk FOREIGN KEY (encerrada_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais167_designacoes_valor_check CHECK (valor_centavos BETWEEN 0 AND 99999999),
  CONSTRAINT kidmais167_designacoes_confirmar_check CHECK (NOT valor_a_confirmar OR valor_centavos IS NULL),
  CONSTRAINT kidmais167_designacoes_fim_check CHECK ((fim_vigencia IS NULL) = (motivo_fim IS NULL) AND (fim_vigencia IS NULL OR fim_vigencia >= inicio_vigencia)),
  CONSTRAINT kidmais167_designacoes_motivo_check CHECK (char_length(motivo_fim) <= 300)
);
CREATE UNIQUE INDEX kidmais167_designacoes_aberta_uk ON public.festa_designacoes (vaga_id) WHERE fim_vigencia IS NULL;
CREATE INDEX kidmais167_designacoes_prestador_idx ON public.festa_designacoes (empresa_id, prestador_id) WHERE fim_vigencia IS NULL;
CREATE INDEX kidmais167_designacoes_vaga_idx ON public.festa_designacoes (empresa_id, vaga_id, inicio_vigencia);

-- 4. Histórico da equipe.
CREATE TABLE public.festa_equipe_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  festa_id uuid,
  vaga_id uuid,
  prestador_id uuid,
  tipo text NOT NULL,
  usuario_id uuid NOT NULL,
  chave_idempotencia uuid,
  payload_hash text,
  dados jsonb NOT NULL DEFAULT '{}'::jsonb,
  valores jsonb,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais167_eventos_empresa_fk FOREIGN KEY (empresa_id) REFERENCES public.empresas(id),
  CONSTRAINT kidmais167_eventos_festa_fk FOREIGN KEY (festa_id) REFERENCES public.festas(id),
  CONSTRAINT kidmais167_eventos_vaga_fk FOREIGN KEY (empresa_id, vaga_id) REFERENCES public.festa_vagas(empresa_id, id),
  CONSTRAINT kidmais167_eventos_vaga_festa_fk FOREIGN KEY (empresa_id, vaga_id, festa_id) REFERENCES public.festa_vagas(empresa_id, id, festa_id),
  CONSTRAINT kidmais167_eventos_prestador_fk FOREIGN KEY (empresa_id, prestador_id) REFERENCES public.prestadores(empresa_id, id),
  CONSTRAINT kidmais167_eventos_usuario_fk FOREIGN KEY (usuario_id) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais167_eventos_chave_uk UNIQUE (empresa_id, chave_idempotencia),
  CONSTRAINT kidmais167_eventos_tipo_check CHECK (tipo IN ('PRESTADOR_CRIADO', 'PRESTADOR_ATUALIZADO', 'VAGA_CRIADA', 'VAGA_ATUALIZADA',
    'VAGA_ENCERRADA', 'TITULAR_DESIGNADO', 'TITULAR_TROCADO', 'TITULAR_REMOVIDO', 'VALOR_CONFIRMADO', 'TURNO_REVISADO', 'EQUIPE_ENCERRADA_CANCELAMENTO',
    'EQUIPE_ENCERRADA_FESTA_REMOVIDA')),
  CONSTRAINT kidmais167_eventos_vaga_tem_festa_check CHECK (vaga_id IS NULL OR festa_id IS NOT NULL),
  CONSTRAINT kidmais167_eventos_chave_check CHECK ((chave_idempotencia IS NULL) = (payload_hash IS NULL)),
  CONSTRAINT kidmais167_eventos_hash_check CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT kidmais167_eventos_dados_check CHECK (jsonb_typeof(dados) = 'object' AND octet_length(dados::text) <= 8000),
  CONSTRAINT kidmais167_eventos_valores_check CHECK (valores IS NULL OR (jsonb_typeof(valores) = 'object' AND octet_length(valores::text) <= 2000))
);
CREATE INDEX kidmais167_eventos_festa_idx ON public.festa_equipe_eventos (empresa_id, festa_id, criado_em);
CREATE INDEX kidmais167_eventos_prestador_idx ON public.festa_equipe_eventos (empresa_id, prestador_id, criado_em) WHERE prestador_id IS NOT NULL;

-- 5. Conferência pela cadeia real (SECURITY INVOKER, search_path fixo). Recusa com 23503, como uma FK.
CREATE FUNCTION public.kidmais167_vaga_conferir() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $f$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.festas f JOIN public.contratos co ON co.id = f.contrato_id JOIN public.fechamentos fe ON fe.id = co.fechamento_id
                  JOIN public.contrato_versoes cv ON cv.contrato_id = co.id
                 WHERE f.id = NEW.festa_id AND fe.empresa_id = NEW.empresa_id AND cv.id = NEW.ref_versao_id) THEN
    RAISE EXCEPTION '167: festa ou versão de referência fora da empresa da vaga' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $f$;
CREATE FUNCTION public.kidmais167_evento_conferir() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $f$
BEGIN
  IF NEW.festa_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.festas f JOIN public.contratos co ON co.id = f.contrato_id
                  JOIN public.fechamentos fe ON fe.id = co.fechamento_id WHERE f.id = NEW.festa_id AND fe.empresa_id = NEW.empresa_id) THEN
    RAISE EXCEPTION '167: festa fora da empresa do evento' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais167_vagas_conferir BEFORE INSERT OR UPDATE OF empresa_id, festa_id, ref_versao_id ON public.festa_vagas
  FOR EACH ROW EXECUTE FUNCTION public.kidmais167_vaga_conferir();
CREATE TRIGGER kidmais167_eventos_conferir BEFORE INSERT OR UPDATE OF empresa_id, festa_id ON public.festa_equipe_eventos
  FOR EACH ROW EXECUTE FUNCTION public.kidmais167_evento_conferir();
COMMIT;
