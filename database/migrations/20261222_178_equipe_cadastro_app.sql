-- 178 — Cadastro do freelancer pelo aplicativo (M02-F5b, fatia 1): código do buffet, pedido de cadastro e endereço da pessoa.
-- PREPARADA, NÃO APLICADA. Número PROVISÓRIO, a confirmar com a coordenação. Tarefa: orquestracao/loop/m02-f5b-cadastro-nota-20261222.
-- Decisões de Felipe (22/12/2026): o freelancer se cadastra pelo aplicativo e o buffet aprova; telefone e endereço de cada um.
--   1. equipe_cadastro_codigos: o código que o buffet divulga (link e QR), um por empresa. Não é segredo: só abre o formulário.
--   2. equipe_cadastro_pedidos: o pedido da pessoa (nome, telefone, nascimento, funções). Um pendente por telefone em cada
--      empresa, sem o 55. Decidido o pedido, nome, telefone e funções saem da linha: aprovado, valem no cadastro do profissional;
--      recusado, sai também o nascimento e o buffet não guarda dado de quem não entrou. Aprovado, o nascimento fica só até a pessoa
--      entrar: a conta tem de nascer com a mesma data que o buffet aprovou. O banco recusa menor de 16 (rede de baixo do código).
--   3. equipe_pessoa_enderecos: endereço da conta do aplicativo, um por pessoa, em tabela própria para não alterar a 171.
-- Nenhuma função, nenhum gatilho e nenhuma tabela existente muda. As FKs pedem SHARE ROW EXCLUSIVE em empresas, prestadores,
-- usuarios_administrativos e equipe_pessoas durante a criação, até o COMMIT.
-- Exige a 167 e a 171. O código roda sem ela: a presença é conferida no catálogo.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.prestadores') IS NULL OR to_regclass('public.equipe_pessoas') IS NULL THEN
    RAISE EXCEPTION '178 exige a 167 e a 171.';
  END IF;
  IF to_regclass('public.equipe_cadastro_codigos') IS NOT NULL OR to_regclass('public.equipe_cadastro_pedidos') IS NOT NULL
     OR to_regclass('public.equipe_pessoa_enderecos') IS NOT NULL THEN
    RAISE EXCEPTION '178 já aplicada.';
  END IF;
END $$;

-- 1. Código que o buffet divulga.
CREATE TABLE public.equipe_cadastro_codigos (
  empresa_id uuid PRIMARY KEY,
  codigo text NOT NULL,
  ativo boolean NOT NULL DEFAULT true,
  atualizado_por uuid NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais178_codigos_empresa_fk FOREIGN KEY (empresa_id) REFERENCES public.empresas(id),
  CONSTRAINT kidmais178_codigos_usuario_fk FOREIGN KEY (atualizado_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais178_codigos_codigo_uk UNIQUE (codigo),
  CONSTRAINT kidmais178_codigos_codigo_check CHECK (codigo ~ '^[A-HJ-NP-Z2-9]{6}$')
);

-- 2. Pedido de cadastro.
CREATE TABLE public.equipe_cadastro_pedidos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  estado text NOT NULL DEFAULT 'PENDENTE',
  nome text,
  telefone text,
  nascimento date,
  funcoes text[],
  privacidade_versao text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  decidido_em timestamptz,
  decidido_por uuid,
  prestador_id uuid,
  CONSTRAINT kidmais178_pedidos_empresa_fk FOREIGN KEY (empresa_id) REFERENCES public.empresas(id),
  CONSTRAINT kidmais178_pedidos_decidido_por_fk FOREIGN KEY (decidido_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais178_pedidos_prestador_fk FOREIGN KEY (empresa_id, prestador_id) REFERENCES public.prestadores(empresa_id, id),
  CONSTRAINT kidmais178_pedidos_estado_check CHECK (estado IN ('PENDENTE', 'APROVADO', 'RECUSADO')),
  CONSTRAINT kidmais178_pedidos_decisao_check CHECK ((estado = 'PENDENTE') = (decidido_em IS NULL) AND (estado = 'PENDENTE') = (decidido_por IS NULL)
    AND (estado = 'APROVADO') = (prestador_id IS NOT NULL)),
  CONSTRAINT kidmais178_pedidos_dados_check CHECK (CASE WHEN estado = 'PENDENTE'
    THEN nome IS NOT NULL AND telefone IS NOT NULL AND nascimento IS NOT NULL AND funcoes IS NOT NULL
    ELSE nome IS NULL AND telefone IS NULL AND funcoes IS NULL AND (nascimento IS NULL OR estado = 'APROVADO') END),
  CONSTRAINT kidmais178_pedidos_nome_check CHECK (nome = btrim(nome) AND char_length(nome) BETWEEN 5 AND 120),
  CONSTRAINT kidmais178_pedidos_telefone_check CHECK (telefone ~ '^[0-9]{10,11}$'),
  CONSTRAINT kidmais178_pedidos_idade_check CHECK (nascimento >= DATE '1900-01-01'
    AND nascimento + interval '16 years' <= (criado_em AT TIME ZONE 'America/Sao_Paulo')::date),
  CONSTRAINT kidmais178_pedidos_funcoes_check CHECK (cardinality(funcoes) BETWEEN 1 AND 12 AND array_position(funcoes, NULL) IS NULL
    AND octet_length(array_to_string(funcoes, ',')) <= 2000),
  CONSTRAINT kidmais178_pedidos_privacidade_check CHECK (privacidade_versao ~ '^[0-9A-Za-z._-]{1,40}$')
);
CREATE UNIQUE INDEX kidmais178_pedidos_pendente_uk ON public.equipe_cadastro_pedidos (empresa_id, telefone) WHERE estado = 'PENDENTE';
CREATE INDEX kidmais178_pedidos_fila_idx ON public.equipe_cadastro_pedidos (empresa_id, criado_em) WHERE estado = 'PENDENTE';

-- 3. Endereço da pessoa do aplicativo.
CREATE TABLE public.equipe_pessoa_enderecos (
  pessoa_id uuid PRIMARY KEY,
  cep text NOT NULL,
  logradouro text NOT NULL,
  numero text NOT NULL,
  complemento text,
  bairro text NOT NULL,
  cidade text NOT NULL,
  uf text NOT NULL,
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais178_enderecos_pessoa_fk FOREIGN KEY (pessoa_id) REFERENCES public.equipe_pessoas(id),
  CONSTRAINT kidmais178_enderecos_cep_check CHECK (cep ~ '^[0-9]{8}$'),
  CONSTRAINT kidmais178_enderecos_textos_check CHECK (char_length(btrim(logradouro)) BETWEEN 2 AND 160 AND char_length(btrim(numero)) BETWEEN 1 AND 20
    AND char_length(btrim(complemento)) BETWEEN 1 AND 80 AND char_length(btrim(bairro)) BETWEEN 2 AND 80 AND char_length(btrim(cidade)) BETWEEN 2 AND 80),
  CONSTRAINT kidmais178_enderecos_uf_check CHECK (uf IN ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'))
);
COMMIT;
