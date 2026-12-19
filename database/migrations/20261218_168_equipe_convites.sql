-- 168 — Equipe da festa (M02-F2): reservas em ordem por vaga, oferta com prazo e link individual, aceite imutável.
-- PREPARADA, NÃO APLICADA. Plano: vault "Plano equipe e fornecedores 20261217" (D-EF-2, D-EF-6) e a tarefa M02-F2.
--   1. festa_vaga_reservas: profissionais da empresa em ordem para uma vaga. A aprovação (só a Gestão) congela os termos
--      (função, tarefas, turno, local, valor e compensação) pelo hash e recebe um id opaco (aprovacao_id) que a tela devolve
--      ao criar a oferta. Mudou um termo da vaga, um gatilho (r3) apaga a aprovação na MESMA transação, com evento
--      APROVACAO_INVALIDADA: voltar ao termo antigo não revalida. Reordenar não mexe na aprovação.
--      Remover é marcar removida (o histórico fica).
--   2. festa_vaga_ofertas: convite firme para um profissional, com prazo, valor e compensação por dispensa definidos pelo
--      buffet. Uma oferta ABERTA por vaga (índice único parcial). Do link só o hash fica no banco; a reemissão troca o hash
--      (o link antigo morre). Vencida = agora >= prazo, pela hora do servidor, mesmo sem rotina.
--   3. festa_vaga_aceites: o aceite, imutável (gatilho recusa UPDATE e DELETE), com os termos aceitos, a designação criada
--      e a origem "posse do link". É a referência estável para fases seguintes.
--   4. festa_equipe_convite_eventos: histórico das reservas e convites, com chave de idempotência por empresa. Valores ficam
--      só em `valores` (restrito à Gestão); `dados` nunca leva valor nem segredo. Ações pelo link não têm usuário.
-- Amarração pela cadeia: toda linha nova aponta para a vaga com FK composta (empresa, vaga, festa) da 167, cuja festa já é
-- conferida pelo gatilho da 167; o profissional também por FK composta (empresa, profissional). A cadeia reserva → oferta →
-- aceite/evento repete (empresa, vaga, festa, profissional) na FK composta, para uma oferta não apontar para a reserva de outra
-- vaga ou de outro profissional; a designação do aceite é conferida por gatilho (mesma empresa, vaga e profissional) e,
-- enquanto houver o aceite, outro gatilho (r3) recusa mudar empresa, vaga ou profissional dessa designação (encerrar a
-- vigência continua permitido). Os eventos repetem a cadeia inteira: evento com oferta leva a reserva e o profissional dela.
-- Conflitos de agenda confirmados pelo buffet ao convidar ficam na oferta (conflitos_autorizados); conflito novo trava o aceite.
-- Cada conflito confirmado é a designação E o intervalo que o buffet viu (r5, P2 do Astra), em texto "id|início|fim" (ISO UTC):
-- a mesma escala em outro horário é outro conflito.
-- 5. Remarcação (r2, decisão 7 do maestro): gatilhos AFTER UPDATE em contrato_fluxos (versão vigente com outra data ou outro
--    horário no snapshot) e em fechamentos (outro estabelecimento ou salão) encerram de vez as ofertas ABERTA das festas do
--    contrato, na MESMA transação da remarcação, com evento OFERTA_REVOGADA (ou OFERTA_VENCIDA). A oferta não volta se a festa
--    voltar ao horário original.
-- 6. Gatilhos em tabelas da 167 (r3): festa_vagas (termo mudou → aprovações da vaga apagadas, com evento) e festa_designacoes
--    (identidade da designação de um aceite não muda).
-- 7. Chave única em festa_designacoes (r4, P2 do Astra): (empresa_id, vaga_id, prestador_id, id), referenciada pela FK
--    composta do aceite, para o banco recusar a designação de outra empresa, vaga ou profissional mesmo com duas conexões.
--    Objetos em tabela existente: os quatro gatilhos e esta chave única (com o índice dela, criado na aplicação; o id já é
--    único, então a chave não recusa nenhuma linha existente). Nenhuma coluna muda e nenhuma linha muda na aplicação.
--    Nenhuma conta a pagar é criada ou alterada. Fim de vigência continua permitido (a FK não olha fim_vigencia).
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
  IF to_regprocedure('public.kidmais168_aceite_imutavel()') IS NOT NULL OR to_regprocedure('public.kidmais168_aceite_conferir()') IS NOT NULL
     OR to_regprocedure('public.kidmais168_remarcacao_encerra_ofertas()') IS NOT NULL OR to_regprocedure('public.kidmais168_vaga_invalida_aprovacoes()') IS NOT NULL
     OR to_regprocedure('public.kidmais168_designacao_do_aceite()') IS NOT NULL OR to_regclass('public.festa_vaga_reservas') IS NOT NULL
     OR to_regclass('public.festa_vaga_ofertas') IS NOT NULL OR to_regclass('public.festa_vaga_aceites') IS NOT NULL
     OR to_regclass('public.festa_equipe_convite_eventos') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais168_designacoes_aceite_uk' AND conrelid = 'public.festa_designacoes'::regclass) THEN
    RAISE EXCEPTION '168 já aplicada.';
  END IF;
END $$;

-- 0. Chave única da designação para a FK composta do aceite (r4). O id já é a chave primária: nenhuma linha é recusada.
ALTER TABLE public.festa_designacoes ADD CONSTRAINT kidmais168_designacoes_aceite_uk UNIQUE (empresa_id, vaga_id, prestador_id, id);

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
  aprovacao_id uuid,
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
  CONSTRAINT kidmais168_reservas_cadeia_uk UNIQUE (empresa_id, id, vaga_id, festa_id, prestador_id),
  CONSTRAINT kidmais168_reservas_ordem_check CHECK (ordem BETWEEN 1 AND 1000),
  CONSTRAINT kidmais168_reservas_aprovacao_check CHECK ((aprovada_em IS NULL) = (aprovada_por IS NULL) AND (aprovada_em IS NULL) = (termos_hash IS NULL)
    AND (aprovada_em IS NULL) = (aprovacao_id IS NULL)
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
  conflitos_autorizados text[] NOT NULL DEFAULT '{}'::text[],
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
  CONSTRAINT kidmais168_ofertas_reserva_fk FOREIGN KEY (empresa_id, reserva_id, vaga_id, festa_id, prestador_id)
    REFERENCES public.festa_vaga_reservas(empresa_id, id, vaga_id, festa_id, prestador_id),
  CONSTRAINT kidmais168_ofertas_prestador_fk FOREIGN KEY (empresa_id, prestador_id) REFERENCES public.prestadores(empresa_id, id),
  CONSTRAINT kidmais168_ofertas_criado_por_fk FOREIGN KEY (criado_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais168_ofertas_empresa_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais168_ofertas_cadeia_uk UNIQUE (empresa_id, id, vaga_id, festa_id, prestador_id),
  CONSTRAINT kidmais168_ofertas_evento_uk UNIQUE (empresa_id, id, vaga_id, festa_id, reserva_id, prestador_id),
  CONSTRAINT kidmais168_ofertas_token_uk UNIQUE (token_hash),
  CONSTRAINT kidmais168_ofertas_estado_check CHECK (estado IN ('ABERTA', 'ACEITA', 'RECUSADA', 'VENCIDA', 'REVOGADA')),
  CONSTRAINT kidmais168_ofertas_fim_check CHECK ((estado = 'ABERTA') = (encerrada_em IS NULL) AND (estado IN ('ABERTA', 'ACEITA')) = (motivo_fim IS NULL)),
  CONSTRAINT kidmais168_ofertas_motivo_check CHECK (char_length(motivo_fim) <= 300),
  CONSTRAINT kidmais168_ofertas_hash_check CHECK (termos_hash ~ '^[0-9a-f]{64}$' AND token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT kidmais168_ofertas_termos_check CHECK (jsonb_typeof(termos) = 'object' AND octet_length(termos::text) <= 4000),
  CONSTRAINT kidmais168_ofertas_valor_check CHECK (valor_centavos BETWEEN 0 AND 99999999),
  CONSTRAINT kidmais168_ofertas_compensacao_check CHECK (compensacao_centavos BETWEEN 0 AND 99999999),
  CONSTRAINT kidmais168_ofertas_prazo_check CHECK (prazo - criado_em BETWEEN interval '1 hour' AND interval '7 days'),
  CONSTRAINT kidmais168_ofertas_conflitos_check CHECK (cardinality(conflitos_autorizados) <= 50 AND array_position(conflitos_autorizados, NULL) IS NULL
    AND octet_length(array_to_string(conflitos_autorizados, ',')) <= 50 * 87),
  CONSTRAINT kidmais168_ofertas_emissoes_check CHECK (emissoes BETWEEN 1 AND 1000 AND vaga_revisao >= 1)
);
CREATE UNIQUE INDEX kidmais168_ofertas_aberta_uk ON public.festa_vaga_ofertas (vaga_id) WHERE estado = 'ABERTA';
CREATE INDEX kidmais168_ofertas_vaga_idx ON public.festa_vaga_ofertas (empresa_id, vaga_id, criado_em);
CREATE INDEX kidmais168_ofertas_festa_aberta_idx ON public.festa_vaga_ofertas (festa_id) WHERE estado = 'ABERTA';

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
  CONSTRAINT kidmais168_aceites_oferta_fk FOREIGN KEY (empresa_id, oferta_id, vaga_id, festa_id, prestador_id)
    REFERENCES public.festa_vaga_ofertas(empresa_id, id, vaga_id, festa_id, prestador_id),
  CONSTRAINT kidmais168_aceites_prestador_fk FOREIGN KEY (empresa_id, prestador_id) REFERENCES public.prestadores(empresa_id, id),
  -- r4 (P2 do Astra): FK composta, a designação é da mesma empresa, vaga e profissional do aceite (vale com duas conexões).
  CONSTRAINT kidmais168_aceites_designacao_fk FOREIGN KEY (empresa_id, vaga_id, prestador_id, designacao_id)
    REFERENCES public.festa_designacoes(empresa_id, vaga_id, prestador_id, id),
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
  CONSTRAINT kidmais168_eventos_reserva_fk FOREIGN KEY (empresa_id, reserva_id, vaga_id, festa_id, prestador_id)
    REFERENCES public.festa_vaga_reservas(empresa_id, id, vaga_id, festa_id, prestador_id),
  CONSTRAINT kidmais168_eventos_oferta_fk FOREIGN KEY (empresa_id, oferta_id, vaga_id, festa_id, reserva_id, prestador_id)
    REFERENCES public.festa_vaga_ofertas(empresa_id, id, vaga_id, festa_id, reserva_id, prestador_id),
  CONSTRAINT kidmais168_eventos_prestador_fk FOREIGN KEY (empresa_id, prestador_id) REFERENCES public.prestadores(empresa_id, id),
  CONSTRAINT kidmais168_eventos_usuario_fk FOREIGN KEY (usuario_id) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais168_eventos_chave_uk UNIQUE (empresa_id, chave_idempotencia),
  -- As FKs compostas só conferem com todas as colunas preenchidas (MATCH SIMPLE): oferta exige reserva, reserva exige
  -- profissional, e então a cadeia inteira (oferta, reserva e profissional da mesma vaga) é conferida.
  CONSTRAINT kidmais168_eventos_cadeia_check CHECK ((reserva_id IS NULL OR prestador_id IS NOT NULL) AND (oferta_id IS NULL OR reserva_id IS NOT NULL)),
  CONSTRAINT kidmais168_eventos_tipo_check CHECK (tipo IN ('RESERVA_ADICIONADA', 'RESERVA_REORDENADA', 'RESERVA_REMOVIDA', 'RESERVA_APROVADA', 'APROVACAO_INVALIDADA',
    'OFERTA_CRIADA', 'LINK_GERADO', 'LINK_ABERTO', 'OFERTA_ACEITA', 'OFERTA_RECUSADA', 'OFERTA_VENCIDA', 'OFERTA_REVOGADA',
    'ACEITE_ENCERRADO')),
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

-- 6. A designação do aceite é da mesma empresa, vaga e profissional do aceite.
CREATE FUNCTION public.kidmais168_aceite_conferir() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $f$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.festa_designacoes d WHERE d.id = NEW.designacao_id AND d.empresa_id = NEW.empresa_id
                   AND d.vaga_id = NEW.vaga_id AND d.prestador_id = NEW.prestador_id) THEN
    RAISE EXCEPTION '168: a designação do aceite não é desta vaga e deste profissional' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais168_aceites_conferir BEFORE INSERT ON public.festa_vaga_aceites
  FOR EACH ROW EXECUTE FUNCTION public.kidmais168_aceite_conferir();

-- 7. Remarcação encerra de vez as ofertas abertas das festas do contrato (mesma transação, com evento). Trava as vagas em ordem
--    de id antes de mudar as ofertas (a ordem do aceite é contrato → vaga → oferta). Comparação textual, sem conversão: não falha.
CREATE FUNCTION public.kidmais168_remarcacao_encerra_ofertas() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $f$
DECLARE
  antes jsonb;
  depois jsonb;
  motivo text;
  festas_ids uuid[];
BEGIN
  IF TG_TABLE_NAME = 'contrato_fluxos' THEN
    SELECT v.snapshot -> 'evento' INTO antes FROM public.contrato_versoes v WHERE v.id = OLD.versao_vigente_id;
    SELECT v.snapshot -> 'evento' INTO depois FROM public.contrato_versoes v WHERE v.id = NEW.versao_vigente_id;
    IF left(antes ->> 'data', 10) IS NOT DISTINCT FROM left(depois ->> 'data', 10)
       AND left(antes ->> 'horarioInicio', 5) IS NOT DISTINCT FROM left(depois ->> 'horarioInicio', 5)
       AND left(antes ->> 'horarioFim', 5) IS NOT DISTINCT FROM left(depois ->> 'horarioFim', 5) THEN
      RETURN NULL;
    END IF;
    motivo := 'A festa foi remarcada.';
    SELECT array_agg(f.id) INTO festas_ids FROM public.festas f WHERE f.contrato_id = NEW.contrato_id;
  ELSE
    motivo := 'A festa mudou de unidade ou salão.';
    SELECT array_agg(f.id) INTO festas_ids FROM public.festas f JOIN public.contratos c ON c.id = f.contrato_id WHERE c.fechamento_id = NEW.id;
  END IF;
  IF festas_ids IS NULL OR NOT EXISTS (SELECT 1 FROM public.festa_vaga_ofertas o WHERE o.festa_id = ANY (festas_ids) AND o.estado = 'ABERTA') THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM public.festa_vagas v WHERE v.festa_id = ANY (festas_ids)
    AND EXISTS (SELECT 1 FROM public.festa_vaga_ofertas o WHERE o.vaga_id = v.id AND o.estado = 'ABERTA') ORDER BY v.id FOR UPDATE OF v;
  -- Um só relógio (r5, P3 do Astra): estado, encerramento, motivo e evento com o mesmo instante.
  WITH agora AS (SELECT clock_timestamp() AS t), fim AS (
    UPDATE public.festa_vaga_ofertas o SET estado = CASE WHEN agora.t >= o.prazo THEN 'VENCIDA' ELSE 'REVOGADA' END,
        encerrada_em = agora.t, motivo_fim = CASE WHEN agora.t >= o.prazo THEN 'Prazo encerrado' ELSE motivo END
      FROM agora WHERE o.festa_id = ANY (festas_ids) AND o.estado = 'ABERTA'
      RETURNING o.empresa_id, o.festa_id, o.vaga_id, o.reserva_id, o.id, o.prestador_id, o.estado, o.motivo_fim, o.encerrada_em)
  INSERT INTO public.festa_equipe_convite_eventos (empresa_id, festa_id, vaga_id, reserva_id, oferta_id, prestador_id, tipo, origem, dados, criado_em)
    SELECT fim.empresa_id, fim.festa_id, fim.vaga_id, fim.reserva_id, fim.id, fim.prestador_id,
           CASE fim.estado WHEN 'VENCIDA' THEN 'OFERTA_VENCIDA' ELSE 'OFERTA_REVOGADA' END, 'SISTEMA', jsonb_build_object('motivo', fim.motivo_fim),
           fim.encerrada_em
      FROM fim;
  RETURN NULL;
END $f$;
CREATE TRIGGER kidmais168_fluxos_remarcacao AFTER UPDATE OF versao_vigente_id ON public.contrato_fluxos
  FOR EACH ROW WHEN (OLD.versao_vigente_id IS DISTINCT FROM NEW.versao_vigente_id) EXECUTE FUNCTION public.kidmais168_remarcacao_encerra_ofertas();
CREATE TRIGGER kidmais168_fechamentos_remarcacao AFTER UPDATE OF estabelecimento_id, salao_id ON public.fechamentos
  FOR EACH ROW WHEN (OLD.estabelecimento_id IS DISTINCT FROM NEW.estabelecimento_id OR OLD.salao_id IS DISTINCT FROM NEW.salao_id)
  EXECUTE FUNCTION public.kidmais168_remarcacao_encerra_ofertas();

-- 8. Termo da vaga mudou (função, tarefas, turno, unidade ou salão): as aprovações ativas da vaga deixam de existir na mesma
--    transação, com evento. Voltar ao termo antigo não traz a aprovação de volta; a Gestão aprova de novo. A trava segue a
--    ordem vaga → reservas (a vaga já está travada pelo UPDATE que disparou o gatilho).
CREATE FUNCTION public.kidmais168_vaga_invalida_aprovacoes() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $f$
BEGIN
  WITH fim AS (
    UPDATE public.festa_vaga_reservas r SET termos_hash = NULL, valor_centavos = NULL, compensacao_centavos = NULL, aprovada_em = NULL,
        aprovada_por = NULL, aprovacao_id = NULL
      WHERE r.empresa_id = NEW.empresa_id AND r.vaga_id = NEW.id AND r.removida_em IS NULL AND r.aprovada_em IS NOT NULL
      RETURNING r.empresa_id, r.festa_id, r.vaga_id, r.id, r.prestador_id)
  INSERT INTO public.festa_equipe_convite_eventos (empresa_id, festa_id, vaga_id, reserva_id, prestador_id, tipo, origem, dados)
    SELECT fim.empresa_id, fim.festa_id, fim.vaga_id, fim.id, fim.prestador_id, 'APROVACAO_INVALIDADA', 'SISTEMA',
           jsonb_build_object('motivo', 'Os termos da vaga mudaram.')
      FROM fim;
  RETURN NULL;
END $f$;
CREATE TRIGGER kidmais168_vagas_invalida_aprovacoes AFTER UPDATE OF funcao, tarefas, inicio, fim, ref_estabelecimento_id, ref_salao_id ON public.festa_vagas
  FOR EACH ROW WHEN (OLD.funcao IS DISTINCT FROM NEW.funcao OR OLD.tarefas IS DISTINCT FROM NEW.tarefas OR OLD.inicio IS DISTINCT FROM NEW.inicio
    OR OLD.fim IS DISTINCT FROM NEW.fim OR OLD.ref_estabelecimento_id IS DISTINCT FROM NEW.ref_estabelecimento_id OR OLD.ref_salao_id IS DISTINCT FROM NEW.ref_salao_id)
  EXECUTE FUNCTION public.kidmais168_vaga_invalida_aprovacoes();

-- 9. Enquanto houver o aceite, a designação que ele criou não muda de empresa, vaga ou profissional (encerrar a vigência pode;
--    apagar ou trocar o id já é recusado pela FK do aceite).
CREATE FUNCTION public.kidmais168_designacao_do_aceite() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $f$
BEGIN
  IF EXISTS (SELECT 1 FROM public.festa_vaga_aceites a WHERE a.designacao_id = OLD.id) THEN
    RAISE EXCEPTION '168: a designação de um aceite não muda de empresa, vaga ou profissional' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais168_designacoes_do_aceite BEFORE UPDATE OF empresa_id, vaga_id, prestador_id ON public.festa_designacoes
  FOR EACH ROW WHEN (OLD.empresa_id IS DISTINCT FROM NEW.empresa_id OR OLD.vaga_id IS DISTINCT FROM NEW.vaga_id OR OLD.prestador_id IS DISTINCT FROM NEW.prestador_id)
  EXECUTE FUNCTION public.kidmais168_designacao_do_aceite();
COMMIT;
