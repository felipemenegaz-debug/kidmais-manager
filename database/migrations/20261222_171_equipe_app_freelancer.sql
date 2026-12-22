-- 171 — Aplicativo do freelancer (M02-F5a): conta única da pessoa, vínculo com o cadastro de cada buffet, link pessoal de
-- entrada, sessão do aparelho e histórico.
-- PREPARADA, NÃO APLICADA. Plano: vault "M02-F5a aplicativo do freelancer 20261221" e a tarefa
-- orquestracao/loop/m02-f5a-app-freelancer-20261221. Decisões de Felipe (22/12/2026): conta única por CPF; link de 72 h com até
-- 2 ativações; sessão de 30 dias renovada no uso, sem senha nem PIN; menor de 16 não entra; 16 e 17 entram com o responsável.
--   1. equipe_pessoas: a pessoa do aplicativo, uma por CPF, SEM empresa (é dela, não do buffet). Nome, e-mail, telefone,
--      nascimento e o aceite do aviso de privacidade e dos termos do aplicativo. Para 16 e 17 anos na data do cadastro: nome e
--      telefone do responsável e o instante da declaração de que ele autoriza. O banco recusa menor de 16 e menor de 18 sem
--      responsável pela data do cadastro em America/Sao_Paulo (o código confere antes, com a regra do aniversário de 29/02 em
--      01/03; a soma de anos do PostgreSQL cai em 28/02, então o banco é só a rede de baixo). Dígito do CPF: no código.
--   2. equipe_app_links: o link pessoal que o buffet gera na ficha do profissional (prestadores, da 167). Do link só o hash fica;
--      expira 72 h depois de emitido (igualdade no banco); até 2 ativações (navegador e aplicativo instalado). Um link vivo
--      (não encerrado) por profissional: reemitir encerra o anterior na mesma transação.
--   3. equipe_pessoa_vinculos: liga a pessoa ao cadastro do profissional em um buffet. Um vínculo ativo por cadastro e um por
--      pessoa em cada empresa. Nasce da ativação de um link do mesmo cadastro (FK composta). Encerrar é marcar (o histórico fica).
--      CPF repetido nunca junta contas sozinho: o vínculo novo só nasce com o link do buffet aberto por quem já entrou.
--   4. equipe_app_sessoes: a sessão do aparelho (cookie httpOnly; só o hash fica), da pessoa, com o link de origem. Expira no
--      máximo 30 dias depois da última atividade.
--   5. equipe_app_eventos: histórico do aplicativo (emissão, ativação, cadastro, vínculo, encerramentos, dados alterados). `dados`
--      nunca leva segredo, CPF nem nascimento.
-- Amarração: profissional por FK composta (empresa, profissional) da 167; link → vínculo e link → evento repetem (empresa, link,
-- profissional); sessão → link repete (empresa, link). Nenhuma função, nenhum gatilho e nenhuma tabela existente muda; nenhuma
-- linha existente muda. Trava só o necessário para as FKs (SHARE ROW EXCLUSIVE em prestadores e usuarios_administrativos durante
-- a criação, até o COMMIT).
-- Exige a 167. Antecessora no registro: 170. O código roda com e sem esta migration: a presença é conferida no catálogo
-- (lib/equipe-app/idade.ts responde DESCONHECIDA sem ela) e as rotas ficam atrás de uma chave desligada por padrão.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.prestadores') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais167_prestadores_empresa_uk' AND conrelid = to_regclass('public.prestadores')) THEN
    RAISE EXCEPTION '171 exige a 167.';
  END IF;
  IF to_regclass('public.equipe_pessoas') IS NOT NULL OR to_regclass('public.equipe_app_links') IS NOT NULL
     OR to_regclass('public.equipe_pessoa_vinculos') IS NOT NULL OR to_regclass('public.equipe_app_sessoes') IS NOT NULL
     OR to_regclass('public.equipe_app_eventos') IS NOT NULL THEN
    RAISE EXCEPTION '171 já aplicada.';
  END IF;
END $$;

-- 1. Pessoa do aplicativo (conta única por CPF, sem empresa).
CREATE TABLE public.equipe_pessoas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cpf text NOT NULL,
  nome text NOT NULL,
  email text NOT NULL,
  telefone text NOT NULL,
  nascimento date NOT NULL,
  responsavel_nome text,
  responsavel_telefone text,
  responsavel_autorizou_em timestamptz,
  privacidade_versao text NOT NULL,
  termos_versao text NOT NULL,
  aceite_em timestamptz NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais171_pessoas_cpf_uk UNIQUE (cpf),
  CONSTRAINT kidmais171_pessoas_cpf_check CHECK (cpf ~ '^[0-9]{11}$'),
  CONSTRAINT kidmais171_pessoas_nome_check CHECK (nome = btrim(nome) AND char_length(nome) BETWEEN 2 AND 120),
  CONSTRAINT kidmais171_pessoas_email_check CHECK (email = lower(btrim(email)) AND char_length(email) BETWEEN 6 AND 254
    AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  CONSTRAINT kidmais171_pessoas_telefone_check CHECK (telefone ~ '^[0-9]{10,13}$'),
  CONSTRAINT kidmais171_pessoas_idade_check CHECK (nascimento >= DATE '1900-01-01'
    AND nascimento + interval '16 years' <= (criado_em AT TIME ZONE 'America/Sao_Paulo')::date),
  CONSTRAINT kidmais171_pessoas_responsavel_check CHECK ((responsavel_nome IS NULL) = (responsavel_telefone IS NULL)
    AND (responsavel_nome IS NULL) = (responsavel_autorizou_em IS NULL)
    AND (responsavel_nome IS NOT NULL OR nascimento + interval '18 years' <= (criado_em AT TIME ZONE 'America/Sao_Paulo')::date)),
  CONSTRAINT kidmais171_pessoas_responsavel_formato_check CHECK (responsavel_nome = btrim(responsavel_nome)
    AND char_length(responsavel_nome) BETWEEN 2 AND 120 AND responsavel_telefone ~ '^[0-9]{10,13}$'),
  CONSTRAINT kidmais171_pessoas_aceite_check CHECK (privacidade_versao ~ '^[0-9A-Za-z._-]{1,40}$' AND termos_versao ~ '^[0-9A-Za-z._-]{1,40}$'
    AND aceite_em <= atualizado_em AND criado_em <= atualizado_em)
);

-- 2. Link pessoal de entrada (gerado na ficha do profissional).
CREATE TABLE public.equipe_app_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  prestador_id uuid NOT NULL,
  token_hash text NOT NULL,
  emitido_por uuid NOT NULL,
  emitido_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_em timestamptz NOT NULL,
  ativacoes integer NOT NULL DEFAULT 0,
  ultima_ativacao_em timestamptz,
  encerrado_em timestamptz,
  encerrado_por uuid,
  motivo_fim text,
  CONSTRAINT kidmais171_links_prestador_fk FOREIGN KEY (empresa_id, prestador_id) REFERENCES public.prestadores(empresa_id, id),
  CONSTRAINT kidmais171_links_emitido_por_fk FOREIGN KEY (emitido_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais171_links_encerrado_por_fk FOREIGN KEY (encerrado_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais171_links_token_uk UNIQUE (token_hash),
  CONSTRAINT kidmais171_links_empresa_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais171_links_cadeia_uk UNIQUE (empresa_id, id, prestador_id),
  CONSTRAINT kidmais171_links_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT kidmais171_links_prazo_check CHECK (expira_em = emitido_em + interval '72 hours'),
  CONSTRAINT kidmais171_links_ativacoes_check CHECK (ativacoes BETWEEN 0 AND 2 AND (ativacoes = 0) = (ultima_ativacao_em IS NULL)
    AND (ultima_ativacao_em IS NULL OR ultima_ativacao_em BETWEEN emitido_em AND expira_em)),
  CONSTRAINT kidmais171_links_fim_check CHECK ((encerrado_em IS NULL) = (motivo_fim IS NULL)
    AND (encerrado_por IS NULL OR encerrado_em IS NOT NULL) AND (encerrado_em IS NULL OR encerrado_em >= emitido_em)),
  CONSTRAINT kidmais171_links_motivo_check CHECK (motivo_fim IN ('REEMITIDO', 'ENCERRADO_PELO_BUFFET', 'PROFISSIONAL_INATIVADO'))
);
CREATE UNIQUE INDEX kidmais171_links_vivo_uk ON public.equipe_app_links (empresa_id, prestador_id) WHERE encerrado_em IS NULL;

-- 3. Vínculo da pessoa com o cadastro do profissional no buffet.
CREATE TABLE public.equipe_pessoa_vinculos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  prestador_id uuid NOT NULL,
  pessoa_id uuid NOT NULL,
  link_id uuid NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  encerrado_em timestamptz,
  encerrado_por uuid,
  motivo_fim text,
  CONSTRAINT kidmais171_vinculos_prestador_fk FOREIGN KEY (empresa_id, prestador_id) REFERENCES public.prestadores(empresa_id, id),
  CONSTRAINT kidmais171_vinculos_pessoa_fk FOREIGN KEY (pessoa_id) REFERENCES public.equipe_pessoas(id),
  CONSTRAINT kidmais171_vinculos_link_fk FOREIGN KEY (empresa_id, link_id, prestador_id) REFERENCES public.equipe_app_links(empresa_id, id, prestador_id),
  CONSTRAINT kidmais171_vinculos_encerrado_por_fk FOREIGN KEY (encerrado_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais171_vinculos_empresa_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais171_vinculos_fim_check CHECK ((encerrado_em IS NULL) = (motivo_fim IS NULL)
    AND (encerrado_por IS NULL OR encerrado_em IS NOT NULL) AND (encerrado_em IS NULL OR encerrado_em >= criado_em)),
  CONSTRAINT kidmais171_vinculos_motivo_check CHECK (motivo_fim IN ('ENCERRADO_PELO_BUFFET', 'PROFISSIONAL_INATIVADO', 'EXCLUSAO_A_PEDIDO'))
);
CREATE UNIQUE INDEX kidmais171_vinculos_cadastro_ativo_uk ON public.equipe_pessoa_vinculos (empresa_id, prestador_id) WHERE encerrado_em IS NULL;
CREATE UNIQUE INDEX kidmais171_vinculos_pessoa_ativa_uk ON public.equipe_pessoa_vinculos (empresa_id, pessoa_id) WHERE encerrado_em IS NULL;
CREATE INDEX kidmais171_vinculos_pessoa_idx ON public.equipe_pessoa_vinculos (pessoa_id) WHERE encerrado_em IS NULL;

-- 4. Sessão do aparelho (da pessoa, com o link de origem).
CREATE TABLE public.equipe_app_sessoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pessoa_id uuid NOT NULL,
  empresa_id uuid NOT NULL,
  link_id uuid NOT NULL,
  token_hash text NOT NULL,
  criada_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  ultima_atividade_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_em timestamptz NOT NULL,
  encerrada_em timestamptz,
  motivo_fim text,
  CONSTRAINT kidmais171_sessoes_pessoa_fk FOREIGN KEY (pessoa_id) REFERENCES public.equipe_pessoas(id),
  CONSTRAINT kidmais171_sessoes_link_fk FOREIGN KEY (empresa_id, link_id) REFERENCES public.equipe_app_links(empresa_id, id),
  CONSTRAINT kidmais171_sessoes_token_uk UNIQUE (token_hash),
  CONSTRAINT kidmais171_sessoes_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT kidmais171_sessoes_prazo_check CHECK (ultima_atividade_em >= criada_em AND expira_em > ultima_atividade_em
    AND expira_em <= ultima_atividade_em + interval '30 days'),
  CONSTRAINT kidmais171_sessoes_fim_check CHECK ((encerrada_em IS NULL) = (motivo_fim IS NULL) AND (encerrada_em IS NULL OR encerrada_em >= criada_em)),
  CONSTRAINT kidmais171_sessoes_motivo_check CHECK (motivo_fim IN ('SAIU', 'LINK_ENCERRADO', 'VINCULO_ENCERRADO', 'EXCLUSAO_A_PEDIDO'))
);
CREATE INDEX kidmais171_sessoes_pessoa_idx ON public.equipe_app_sessoes (pessoa_id) WHERE encerrada_em IS NULL;
CREATE INDEX kidmais171_sessoes_link_idx ON public.equipe_app_sessoes (empresa_id, link_id);

-- 5. Histórico do aplicativo.
CREATE TABLE public.equipe_app_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid,
  prestador_id uuid,
  pessoa_id uuid,
  link_id uuid,
  sessao_id uuid,
  tipo text NOT NULL,
  origem text NOT NULL,
  usuario_id uuid,
  dados jsonb NOT NULL DEFAULT '{}'::jsonb,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais171_eventos_prestador_fk FOREIGN KEY (empresa_id, prestador_id) REFERENCES public.prestadores(empresa_id, id),
  CONSTRAINT kidmais171_eventos_pessoa_fk FOREIGN KEY (pessoa_id) REFERENCES public.equipe_pessoas(id),
  CONSTRAINT kidmais171_eventos_link_fk FOREIGN KEY (empresa_id, link_id, prestador_id) REFERENCES public.equipe_app_links(empresa_id, id, prestador_id),
  CONSTRAINT kidmais171_eventos_sessao_fk FOREIGN KEY (sessao_id) REFERENCES public.equipe_app_sessoes(id),
  CONSTRAINT kidmais171_eventos_usuario_fk FOREIGN KEY (usuario_id) REFERENCES public.usuarios_administrativos(id),
  -- MATCH SIMPLE: as FKs compostas só conferem com todas as colunas preenchidas; o CHECK exige a cadeia (link → profissional →
  -- empresa) para a conferência acontecer sempre.
  CONSTRAINT kidmais171_eventos_cadeia_check CHECK ((prestador_id IS NULL OR empresa_id IS NOT NULL) AND (link_id IS NULL OR prestador_id IS NOT NULL)
    AND (empresa_id IS NOT NULL OR pessoa_id IS NOT NULL)),
  CONSTRAINT kidmais171_eventos_tipo_check CHECK (tipo IN ('LINK_EMITIDO', 'LINK_ENCERRADO', 'LINK_ATIVADO', 'CADASTRO_CRIADO', 'VINCULO_CRIADO',
    'VINCULO_ENCERRADO', 'SESSAO_ENCERRADA', 'DADOS_ATUALIZADOS')),
  CONSTRAINT kidmais171_eventos_origem_check CHECK (origem IN ('PAINEL', 'POSSE_DO_LINK', 'SESSAO_APP', 'SISTEMA')
    AND (origem = 'PAINEL') = (usuario_id IS NOT NULL)),
  CONSTRAINT kidmais171_eventos_dados_check CHECK (jsonb_typeof(dados) = 'object' AND octet_length(dados::text) <= 4000)
);
CREATE INDEX kidmais171_eventos_prestador_idx ON public.equipe_app_eventos (empresa_id, prestador_id, criado_em);
CREATE INDEX kidmais171_eventos_pessoa_idx ON public.equipe_app_eventos (pessoa_id, criado_em);
COMMIT;
