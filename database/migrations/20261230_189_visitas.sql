-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 189: visita e degustação marcadas pelo cliente
-- Arquivo: 20261230_189_visitas.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Visita marcada pelo cliente plano e telas 20261229" (telas e decisões aprovadas por Felipe em 29/12/2026), fatia 1.
-- Exige a 043 (estabelecimentos), a 085 (contatos), a 122 (próximas ações) e a 147 (UNIQUE de fechamentos por empresa). Aditiva: nenhuma
-- coluna, função ou linha existente muda. oportunidades_acoes ganha só a UNIQUE (empresa_id, id), para a visita não apontar para ação de outra
-- empresa (como a 147 fez em fechamentos).
--
-- visita_configuracoes: horários de cada unidade, um para VISITA e outro para DEGUSTACAO, com um recado opcional às famílias.
-- Começa desligada.
-- visita_periodos: até três períodos por dia da semana. visita_dias_fechados: dia sem visita, que continua aberto para vender festa.
-- visitas: o pedido e o que aconteceu. Aponta para o cartão do funil (contato ou negociação) e NÃO copia nome nem telefone.
-- visita_links: cada link enviado à família, guardado só como hash.
--
-- O código roda com e sem a 189 e fica atrás de VISITAS_ENABLED, desligada por padrão.
-- Trava: as FKs pegam SHARE ROW EXCLUSIVE em empresas, estabelecimentos, usuarios_administrativos, marketing_contatos e
-- fechamentos até o COMMIT (tabelas novas vazias, nada é varrido). A UNIQUE pega ACCESS EXCLUSIVE em oportunidades_acoes e constrói o índice
-- até o COMMIT. lock_timeout de 5 s.
-- Rollback: database/rollback/20261230_189_visitas_down.sql (recusa se houver qualquer linha gravada).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.estabelecimentos') IS NULL OR to_regclass('public.marketing_contatos') IS NULL OR to_regclass('public.oportunidades_acoes') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais147_fechamentos_empresa_id_uk') THEN
    RAISE EXCEPTION '189: exige a 043, a 085, a 122 e a 147';
  END IF;
  IF to_regclass('public.visita_configuracoes') IS NOT NULL OR to_regclass('public.visita_periodos') IS NOT NULL
     OR to_regclass('public.visita_dias_fechados') IS NOT NULL OR to_regclass('public.visitas') IS NOT NULL OR to_regclass('public.visita_links') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais189\_%') OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais189\_%') THEN
    RAISE EXCEPTION '189: já aplicada';
  END IF;
END $$;

CREATE TABLE public.visita_configuracoes (
  id uuid CONSTRAINT kidmais189_config_pk PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL CONSTRAINT kidmais189_config_empresa_fk REFERENCES public.empresas(id),
  estabelecimento_id uuid,
  tipo text NOT NULL CONSTRAINT kidmais189_config_tipo CHECK (tipo IN ('VISITA', 'DEGUSTACAO')),
  ativa boolean NOT NULL DEFAULT false,
  duracao_min smallint NOT NULL CONSTRAINT kidmais189_config_duracao CHECK (duracao_min IN (30, 45, 60, 90)),
  folga_min smallint NOT NULL CONSTRAINT kidmais189_config_folga CHECK (folga_min IN (0, 15, 30)),
  vagas smallint NOT NULL CONSTRAINT kidmais189_config_vagas CHECK (vagas BETWEEN 1 AND 5),
  antecedencia_dias smallint NOT NULL CONSTRAINT kidmais189_config_antecedencia CHECK (antecedencia_dias BETWEEN 0 AND 30),
  janela_dias smallint NOT NULL CONSTRAINT kidmais189_config_janela CHECK (janela_dias BETWEEN 1 AND 90),
  festa_impede boolean NOT NULL DEFAULT true,
  margem_festa_min smallint NOT NULL DEFAULT 60 CONSTRAINT kidmais189_config_margem CHECK (margem_festa_min BETWEEN 0 AND 240),
  -- Vai no link da degustação, que não aparece na página pública. Não é senha: só separa quem foi convidado.
  codigo_convite text NOT NULL CONSTRAINT kidmais189_config_codigo CHECK (codigo_convite ~ '^[A-Za-z0-9_-]{22}$'),
  -- Texto livre do buffet para todas as famílias (estacionamento, como chegar). A família vê na página do pedido.
  recado text CONSTRAINT kidmais189_config_recado CHECK (recado = btrim(recado) AND length(recado) BETWEEN 1 AND 200),
  revisao integer NOT NULL DEFAULT 1 CONSTRAINT kidmais189_config_revisao CHECK (revisao > 0),
  atualizado_por uuid NOT NULL CONSTRAINT kidmais189_config_autor_fk REFERENCES public.usuarios_administrativos(id),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais189_config_escopo_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais189_config_unidade_fk FOREIGN KEY (empresa_id, estabelecimento_id) REFERENCES public.estabelecimentos(empresa_id, id)
);
CREATE UNIQUE INDEX kidmais189_config_unica_uk ON public.visita_configuracoes
  (empresa_id, tipo, coalesce(estabelecimento_id, '00000000-0000-0000-0000-000000000000'::uuid));
COMMENT ON TABLE public.visita_configuracoes IS '189: horários de visita e de degustação por unidade (unidade nula = a empresa ou a principal, como na Agenda).';

CREATE TABLE public.visita_periodos (
  empresa_id uuid NOT NULL,
  configuracao_id uuid NOT NULL,
  dia_semana smallint NOT NULL CONSTRAINT kidmais189_periodo_dia CHECK (dia_semana BETWEEN 0 AND 6),
  inicio time NOT NULL,
  fim time NOT NULL,
  CONSTRAINT kidmais189_periodo_pk PRIMARY KEY (configuracao_id, dia_semana, inicio),
  CONSTRAINT kidmais189_periodo_config_fk FOREIGN KEY (empresa_id, configuracao_id) REFERENCES public.visita_configuracoes(empresa_id, id),
  CONSTRAINT kidmais189_periodo_ordem CHECK (fim > inicio)
);
COMMENT ON TABLE public.visita_periodos IS '189: períodos em que o buffet recebe famílias (dia_semana 0 = domingo).';

CREATE TABLE public.visita_dias_fechados (
  empresa_id uuid NOT NULL,
  configuracao_id uuid NOT NULL,
  data date NOT NULL,
  CONSTRAINT kidmais189_fechado_pk PRIMARY KEY (configuracao_id, data),
  CONSTRAINT kidmais189_fechado_config_fk FOREIGN KEY (empresa_id, configuracao_id) REFERENCES public.visita_configuracoes(empresa_id, id)
);
COMMENT ON TABLE public.visita_dias_fechados IS '189: dias sem visita; não fecham a venda de festa.';

ALTER TABLE public.oportunidades_acoes ADD CONSTRAINT kidmais189_acoes_empresa_id_uk UNIQUE (empresa_id, id);

CREATE TABLE public.visitas (
  id uuid CONSTRAINT kidmais189_visita_pk PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL CONSTRAINT kidmais189_visita_empresa_fk REFERENCES public.empresas(id),
  estabelecimento_id uuid,
  tipo text NOT NULL CONSTRAINT kidmais189_visita_tipo CHECK (tipo IN ('VISITA', 'DEGUSTACAO')),
  contato_id uuid,
  fechamento_id uuid,
  origem text NOT NULL CONSTRAINT kidmais189_visita_origem CHECK (origem IN ('SITE', 'CONVITE', 'WALLE', 'EQUIPE')),
  situacao text NOT NULL CONSTRAINT kidmais189_visita_situacao CHECK (situacao IN ('PEDIDA', 'CONFIRMADA', 'RECUSADA', 'CANCELADA', 'REALIZADA', 'FALTOU')),
  data date NOT NULL,
  inicio time NOT NULL,
  fim time NOT NULL,
  pessoas smallint NOT NULL CONSTRAINT kidmais189_visita_pessoas CHECK (pessoas BETWEEN 1 AND 50),
  festa_data date,
  festa_convidados smallint CONSTRAINT kidmais189_visita_convidados CHECK (festa_convidados BETWEEN 1 AND 5000),
  -- A família marcou "Quero receber mensagens do buffet pelo WhatsApp". Vira autorização do cliente (086) quando a visita entra no funil dele.
  autoriza_whatsapp boolean NOT NULL DEFAULT false,
  -- Fim do prazo para o buffet responder. Passou, o horário está livre: nenhuma rotina precisa rodar.
  vence_em timestamptz,
  -- Outro horário esperando resposta: do BUFFET (a família aceita) ou da FAMILIA, numa visita confirmada (o buffet aceita).
  nova_data date,
  nova_inicio time,
  nova_fim time,
  nova_por text CONSTRAINT kidmais189_visita_nova_por CHECK (nova_por IN ('BUFFET', 'FAMILIA')),
  nova_vence_em timestamptz,
  -- Próxima ação que o buffet viu ao sugerir: só ela é trocada quando a família aceita. Nula = não havia.
  nova_acao_id uuid,
  recebida_por uuid CONSTRAINT kidmais189_visita_recebe_fk REFERENCES public.usuarios_administrativos(id),
  acao_id uuid,
  -- A próxima ação do cartão não acompanhou a visita: alguém da equipe decide.
  funil_pendente boolean NOT NULL DEFAULT false,
  recado text CONSTRAINT kidmais189_visita_recado CHECK (recado = btrim(recado) AND length(recado) BETWEEN 1 AND 300),
  encerrada_por text CONSTRAINT kidmais189_visita_encerrada_por CHECK (encerrada_por IN ('BUFFET', 'FAMILIA', 'FUNIL')),
  resultado text CONSTRAINT kidmais189_visita_resultado CHECK (resultado IN ('FECHOU', 'PENSANDO', 'NAO_FECHOU', 'OUTRO_HORARIO', 'ENCERRADA')),
  aviso_pendente boolean NOT NULL DEFAULT false,
  avisada_em timestamptz,
  chave_hash text NOT NULL CONSTRAINT kidmais189_visita_chave CHECK (chave_hash ~ '^[0-9a-f]{64}$'),
  pedido_hash text NOT NULL CONSTRAINT kidmais189_visita_pedido CHECK (pedido_hash ~ '^[0-9a-f]{64}$'),
  revisao integer NOT NULL DEFAULT 1 CONSTRAINT kidmais189_visita_revisao CHECK (revisao > 0),
  criada_por uuid CONSTRAINT kidmais189_visita_criador_fk REFERENCES public.usuarios_administrativos(id),
  criada_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizada_por uuid CONSTRAINT kidmais189_visita_autor_fk REFERENCES public.usuarios_administrativos(id),
  atualizada_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais189_visita_escopo_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais189_visita_chave_uk UNIQUE (empresa_id, chave_hash),
  CONSTRAINT kidmais189_visita_unidade_fk FOREIGN KEY (empresa_id, estabelecimento_id) REFERENCES public.estabelecimentos(empresa_id, id),
  CONSTRAINT kidmais189_visita_contato_fk FOREIGN KEY (empresa_id, contato_id) REFERENCES public.marketing_contatos(empresa_id, id),
  CONSTRAINT kidmais189_visita_fechamento_fk FOREIGN KEY (empresa_id, fechamento_id) REFERENCES public.fechamentos(empresa_id, id),
  CONSTRAINT kidmais189_visita_acao_fk FOREIGN KEY (empresa_id, acao_id) REFERENCES public.oportunidades_acoes(empresa_id, id),
  CONSTRAINT kidmais189_visita_nova_acao_fk FOREIGN KEY (empresa_id, nova_acao_id) REFERENCES public.oportunidades_acoes(empresa_id, id),
  CONSTRAINT kidmais189_visita_cartao CHECK (num_nonnulls(contato_id, fechamento_id) = 1),
  CONSTRAINT kidmais189_visita_ordem CHECK (fim > inicio),
  CONSTRAINT kidmais189_visita_prazo CHECK ((situacao = 'PEDIDA') = (vence_em IS NOT NULL)),
  CONSTRAINT kidmais189_visita_nova CHECK (num_nonnulls(nova_data, nova_inicio, nova_fim, nova_por, nova_vence_em) IN (0, 5)
    AND (nova_por IS NULL OR (nova_fim > nova_inicio AND (situacao = 'CONFIRMADA' OR (situacao = 'PEDIDA' AND nova_por = 'BUFFET'))))),
  CONSTRAINT kidmais189_visita_nova_acao CHECK (nova_acao_id IS NULL OR coalesce(nova_por, '') = 'BUFFET'),
  CONSTRAINT kidmais189_visita_fim CHECK ((situacao IN ('RECUSADA', 'CANCELADA')) = (encerrada_por IS NOT NULL)),
  CONSTRAINT kidmais189_visita_desfecho CHECK (CASE situacao
    WHEN 'REALIZADA' THEN resultado IS NULL OR resultado IN ('FECHOU', 'PENSANDO', 'NAO_FECHOU')
    WHEN 'FALTOU' THEN resultado IS NOT NULL AND resultado IN ('OUTRO_HORARIO', 'ENCERRADA')
    ELSE resultado IS NULL END)
);
CREATE INDEX kidmais189_visitas_data_idx ON public.visitas (empresa_id, data);
CREATE INDEX kidmais189_visitas_contato_idx ON public.visitas (contato_id) WHERE contato_id IS NOT NULL;
CREATE INDEX kidmais189_visitas_fechamento_idx ON public.visitas (fechamento_id) WHERE fechamento_id IS NOT NULL;
CREATE INDEX kidmais189_visitas_nova_idx ON public.visitas (empresa_id, nova_data) WHERE nova_data IS NOT NULL;
COMMENT ON TABLE public.visitas IS '189: visitas e degustações pedidas ou marcadas. Sem nome nem telefone: ficam no cartão do funil.';

CREATE TABLE public.visita_links (
  token_hash text CONSTRAINT kidmais189_link_pk PRIMARY KEY CONSTRAINT kidmais189_link_hash CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  empresa_id uuid NOT NULL,
  visita_id uuid NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais189_link_visita_fk FOREIGN KEY (empresa_id, visita_id) REFERENCES public.visitas(empresa_id, id)
);
CREATE INDEX kidmais189_links_visita_idx ON public.visita_links (visita_id);
COMMENT ON TABLE public.visita_links IS '189: links da família, só o hash. Deixam de abrir 30 dias depois da visita (regra do código).';

COMMIT;
