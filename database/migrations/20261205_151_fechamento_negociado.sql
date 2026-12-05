-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 151: fechamento negociado por link (dados da proposta e vínculo do fechamento)
-- Arquivo: 20261205_151_fechamento_negociado.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Plano fechamento negociado por link 20261204" (Etapa 1 e D2/D3/D4: R2-5, R2-6, R2-7, R2-8, R3-4, R3-6, R4-1,
-- R4-2, R4-3, R4-4; F-1 a F-8 aceitas por Felipe). Número 151: a busca de colisão de 04/12/2026 (arquivos *_151_* a *_169_* em
-- database/migrations, checks e rollback de todos os clones de D:/glass/KidMais Manager e em todas as origin/* depois de
-- git fetch) não achou nada. Antecessora no registro: 148 (a última da ORDEM). Exige a 053 (helpers comerciais), a 061
-- (origem IMPORTACAO_HISTORICA, definição exata), a 078 (buffet por empresa) e a 147 (UNIQUE fechamentos(empresa_id, id)).
--
-- O que muda (aditivo; nenhum dado existente é alterado):
--   propostas_fechamento                   — a proposta (link) da empresa: situação, versão vigente, hash do token, conclusão.
--                                            Sem fechamento_id: o vínculo inverso sai do índice único em fechamentos(proposta_id).
--                                            Sem unidade: a unidade oferecida é da VERSÃO (R4-2).
--   proposta_fechamento_versoes            — as versões: conteúdo congelado, hash, validade, motivo interno, autoria,
--                                            versão-base, chave de publicação, resumo das entradas, a unidade congelada
--                                            (estabelecimento_id + unidade_definida, nulo explícito permitido) e a linha
--                                            estrutural do pacote (pacote, tabela, preço) com FK do trio para a linha de preço.
--                                            Publicada = imutável.
--   proposta_fechamento_versao_adicionais  — adicionais da versão, com a tabela de preço na própria linha e FKs compostas para
--                                            a versão (versao_id, tabela_preco_id) e para a linha de preço (id, adicional,
--                                            tabela): a coerência com a tabela da versão é relacional.
--   proposta_fechamento_versao_buffet      — opções de buffet liberadas, com FK para o par (item_id, categoria_id) que a trilha
--                                            de buffet exige (021:103), chave estável e nomes publicados.
--   precos_adicional                       — só um índice único novo (id, adicional_id, tabela_preco_id), alvo da FK composta.
--   precos_pacote                          — só um índice único novo (id, pacote_id, tabela_preco_id), alvo da FK do trio da versão.
--   fechamentos                            — base_preco ('TABELA' padrão | 'NEGOCIADA'), proposta_id, proposta_versao_id, CHECK do
--                                            vínculo, CHECK origem PROPOSTA_NEGOCIADA ⇔ base NEGOCIADA, FK composta para a
--                                            versão, índice único parcial em proposta_id, a origem PROPOSTA_NEGOCIADA no
--                                            fechamentos_origem_check (mesmo nome, lista mais larga) e um gatilho de vínculo
--                                            que só dispara quando base, proposta ou versão entram em jogo (TABELA sem custo).
--                                            Estado final (adiado): proposta CONCLUIDA ⇔ exatamente um fechamento NEGOCIADA da
--                                            mesma empresa na versão vigente (gatilhos de restrição nos dois lados, inclusive DELETE).
--   fechamento_pacote_snapshots            — base_preco ('TABELA' padrão | 'NEGOCIADA'), conferida contra a do fechamento no INSERT.
-- Nenhuma função existente é trocada.
--
-- Trava: ALTER TABLE pega ACCESS EXCLUSIVE em fechamentos e fechamento_pacote_snapshots até o COMMIT (ADD COLUMN com padrão
-- constante não reescreve; os CHECKs e a FK nova varrem as duas tabelas uma vez). CREATE UNIQUE INDEX pega SHARE em
-- precos_adicional e em precos_pacote: ATENÇÃO para a janela de aplicação, nenhuma escrita (INSERT/UPDATE/DELETE) nessas duas
-- tabelas de preço anda até o COMMIT, inclusive durante a varredura de validação de fechamentos (leitura segue livre).
-- CREATE TABLE com FK pega SHARE ROW EXCLUSIVE em empresas, estabelecimentos, memberships, pacotes, tabelas_preco,
-- precos_pacote, adicionais, precos_adicional, buffet_itens e buffet_categorias. lock_timeout de 5 s.
-- Rollback: database/rollback/20261205_151_fechamento_negociado_down.sql (só com as tabelas novas vazias e nenhum fechamento
-- NEGOCIADA ou PROPOSTA_NEGOCIADA).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regprocedure('public.kidmais_053_empresa_comercial(uuid,uuid,uuid,uuid,text)') IS NULL
     OR to_regprocedure('public.kidmais_053_validar_adicional(uuid,uuid,uuid,uuid,text)') IS NULL
     OR to_regprocedure('public.kidmais_053_recusar(text)') IS NULL THEN
    RAISE EXCEPTION '151: exige a 053 (kidmais_053_empresa_comercial, kidmais_053_validar_adicional e kidmais_053_recusar)';
  END IF;
  -- A definição validada da 061, exatamente com as três origens: qualquer outra lista para aqui, antes do DROP.
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = to_regclass('public.fechamentos') AND conname = 'fechamentos_origem_check') <> 1
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.fechamentos') AND conname = 'fechamentos_origem_check'
                      AND contype = 'c' AND convalidated
                      AND pg_get_constraintdef(oid) = 'CHECK (((origem_fechamento)::text = ANY ((ARRAY[''CLIENTE''::character varying, '
                          || '''ATENDIMENTO_KIDMAIS''::character varying, ''IMPORTACAO_HISTORICA''::character varying])::text[])))') THEN
    RAISE EXCEPTION '151: exige a 061 (fechamentos_origem_check validado com exatamente CLIENTE, ATENDIMENTO_KIDMAIS e IMPORTACAO_HISTORICA)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.fechamentos') AND conname = 'kidmais147_fechamentos_empresa_id_uk' AND contype = 'u') THEN
    RAISE EXCEPTION '151: exige a 147 (UNIQUE fechamentos(empresa_id, id))';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.buffet_itens') AND conname = 'buffet_itens_id_categoria_uk' AND contype = 'u')
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.buffet_categorias') AND attname = 'empresa_id' AND NOT attisdropped) THEN
    RAISE EXCEPTION '151: exige a 021 e a 078 (par buffet_itens(id, categoria_id) e buffet_categorias.empresa_id)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.memberships') AND conname = 'kidmais_043_memberships_empresa_usuario_uk' AND contype = 'u')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.estabelecimentos') AND conname = 'kidmais_043_estabelecimentos_empresa_id_uk' AND contype = 'u') THEN
    RAISE EXCEPTION '151: exige a 043 (memberships(empresa_id, usuario_id) e estabelecimentos(empresa_id, id))';
  END IF;
  IF to_regclass('public.propostas_fechamento') IS NOT NULL OR to_regclass('public.proposta_fechamento_versoes') IS NOT NULL
     OR to_regclass('public.proposta_fechamento_versao_adicionais') IS NOT NULL OR to_regclass('public.proposta_fechamento_versao_buffet') IS NOT NULL THEN
    RAISE EXCEPTION '151: tabela de propostas já existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.fechamentos'::regclass AND attname IN ('base_preco', 'proposta_id', 'proposta_versao_id') AND NOT attisdropped)
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.fechamento_pacote_snapshots'::regclass AND attname = 'base_preco' AND NOT attisdropped) THEN
    RAISE EXCEPTION '151: coluna base_preco, proposta_id ou proposta_versao_id já existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais151\_%') OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais151\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais151\_%') OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais151\_%') THEN
    RAISE EXCEPTION '151: função, gatilho, restrição ou índice kidmais151_* já existe';
  END IF;
END $$;

-- 1. Proposta -------------------------------------------------------------------------------------------------------------
-- situacao gravada: RASCUNHO, EMITIDA, CONCLUIDA, CANCELADA. EXPIRADA é derivada da validade da versão vigente (sem job).
-- Hashes em hex (sha256): token_hash (o token em claro nunca é guardado), chave_conclusao (chave de idempotência da conclusão) e
-- resumo_conclusao (resumo estável do pedido de conclusão, comparado na repetição).
CREATE TABLE propostas_fechamento (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL CONSTRAINT kidmais151_proposta_empresa_fk REFERENCES empresas(id),
  situacao varchar(20) NOT NULL DEFAULT 'RASCUNHO'
    CONSTRAINT kidmais151_proposta_situacao CHECK (situacao IN ('RASCUNHO', 'EMITIDA', 'CONCLUIDA', 'CANCELADA')),
  versao_vigente_id uuid,
  nome_referencia text NOT NULL CONSTRAINT kidmais151_proposta_nome CHECK (btrim(nome_referencia) <> '' AND length(nome_referencia) <= 200),
  token_hash char(64) CONSTRAINT kidmais151_proposta_token_hex CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  token_emitido_em timestamptz,
  chave_conclusao char(64) CONSTRAINT kidmais151_proposta_chave_conclusao_hex CHECK (chave_conclusao ~ '^[0-9a-f]{64}$'),
  resumo_conclusao char(64) CONSTRAINT kidmais151_proposta_resumo_conclusao_hex CHECK (resumo_conclusao ~ '^[0-9a-f]{64}$'),
  concluida_em timestamptz,
  criado_por uuid NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now(),
  cancelado_em timestamptz,
  cancelado_por uuid,
  CONSTRAINT kidmais151_proposta_empresa_id_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais151_proposta_token_uk UNIQUE (token_hash),
  CONSTRAINT kidmais151_proposta_criado_por_fk FOREIGN KEY (empresa_id, criado_por) REFERENCES memberships(empresa_id, usuario_id),
  CONSTRAINT kidmais151_proposta_cancelado_por_fk FOREIGN KEY (empresa_id, cancelado_por) REFERENCES memberships(empresa_id, usuario_id),
  CONSTRAINT kidmais151_proposta_token_par CHECK ((token_hash IS NULL) = (token_emitido_em IS NULL)),
  -- Rascunho não tem link nem versão vigente; emitida e concluída têm os dois. Cancelada guarda o que tinha.
  CONSTRAINT kidmais151_proposta_situacao_vinculos CHECK (
    (situacao = 'RASCUNHO' AND versao_vigente_id IS NULL AND token_hash IS NULL)
    OR (situacao IN ('EMITIDA', 'CONCLUIDA') AND versao_vigente_id IS NOT NULL AND token_hash IS NOT NULL)
    OR situacao = 'CANCELADA'),
  CONSTRAINT kidmais151_proposta_conclusao CHECK (
    (situacao = 'CONCLUIDA') = (chave_conclusao IS NOT NULL)
    AND (chave_conclusao IS NULL) = (resumo_conclusao IS NULL)
    AND (chave_conclusao IS NULL) = (concluida_em IS NULL)),
  CONSTRAINT kidmais151_proposta_cancelamento CHECK (
    (situacao = 'CANCELADA') = (cancelado_em IS NOT NULL) AND (cancelado_por IS NULL OR cancelado_em IS NOT NULL))
);
CREATE INDEX kidmais151_propostas_empresa_idx ON propostas_fechamento (empresa_id, situacao, criado_em DESC);
COMMENT ON TABLE propostas_fechamento IS '151: proposta de fechamento negociado (link). Sem fechamento_id: o vínculo inverso é o índice único fechamentos(proposta_id). A unidade oferecida é da versão. CANCELADA é terminal; CONCLUIDA só troca a versão vigente (revisão pós-conclusão).';

-- 2. Versões --------------------------------------------------------------------------------------------------------------
-- Linha estrutural (pacote, tabela, preço) com FK de COLUNA ÚNICA para pacotes: a exclusão de pacote arquivado
-- (pacotes-admin.ts:868) recusa qualquer FK composta para pacotes. O trio fica preso à linha de preço por FK composta
-- (preco, pacote, tabela) → precos_pacote(id, pacote_id, tabela_preco_id): mover o preço para outra tabela ou outro pacote
-- depois de gravar a versão falha na própria FK (a 030 não olha versões de proposta). A empresa vem da 053 (gatilho).
-- Unidade (R4-2): estabelecimento_id com FK por empresa e unidade_definida. Só publica com a unidade decidida; nulo com
-- unidade_definida = true é o "sem unidade" explícito (fora do regime, empresa sem unidade elegível).
CREATE UNIQUE INDEX kidmais151_precos_pacote_trio_uk ON precos_pacote (id, pacote_id, tabela_preco_id);
CREATE TABLE proposta_fechamento_versoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  proposta_id uuid NOT NULL,
  numero integer NOT NULL CONSTRAINT kidmais151_versao_numero CHECK (numero > 0),
  publicada boolean NOT NULL DEFAULT false,
  versao_base_id uuid,
  estabelecimento_id uuid,
  unidade_definida boolean NOT NULL DEFAULT false,
  conteudo jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT kidmais151_versao_conteudo_objeto CHECK (jsonb_typeof(conteudo) = 'object'),
  conteudo_hash char(64) CONSTRAINT kidmais151_versao_conteudo_hash_hex CHECK (conteudo_hash ~ '^[0-9a-f]{64}$'),
  valida_ate timestamptz,
  motivo_interno text CONSTRAINT kidmais151_versao_motivo CHECK (motivo_interno IS NULL OR (length(btrim(motivo_interno)) >= 3 AND length(motivo_interno) <= 2000)),
  preparado_por uuid NOT NULL,
  preparado_em timestamptz NOT NULL DEFAULT now(),
  publicado_por uuid,
  publicado_em timestamptz,
  chave_publicacao char(64) CONSTRAINT kidmais151_versao_chave_publicacao_hex CHECK (chave_publicacao ~ '^[0-9a-f]{64}$'),
  resumo_entradas char(64) CONSTRAINT kidmais151_versao_resumo_entradas_hex CHECK (resumo_entradas ~ '^[0-9a-f]{64}$'),
  pacote_id uuid CONSTRAINT kidmais151_versao_pacote_fk REFERENCES pacotes(id),
  tabela_preco_id uuid CONSTRAINT kidmais151_versao_tabela_fk REFERENCES tabelas_preco(id),
  preco_pacote_id uuid,
  CONSTRAINT kidmais151_versao_preco_fk FOREIGN KEY (preco_pacote_id, pacote_id, tabela_preco_id)
    REFERENCES precos_pacote(id, pacote_id, tabela_preco_id),
  CONSTRAINT kidmais151_versao_empresa_proposta_id_uk UNIQUE (empresa_id, proposta_id, id),
  CONSTRAINT kidmais151_versao_tabela_uk UNIQUE (id, tabela_preco_id),
  CONSTRAINT kidmais151_versao_numero_uk UNIQUE (proposta_id, numero),
  CONSTRAINT kidmais151_versao_chave_publicacao_uk UNIQUE (proposta_id, chave_publicacao),
  CONSTRAINT kidmais151_versao_proposta_fk FOREIGN KEY (empresa_id, proposta_id) REFERENCES propostas_fechamento(empresa_id, id),
  CONSTRAINT kidmais151_versao_base_fk FOREIGN KEY (empresa_id, proposta_id, versao_base_id)
    REFERENCES proposta_fechamento_versoes(empresa_id, proposta_id, id),
  CONSTRAINT kidmais151_versao_estabelecimento_fk FOREIGN KEY (empresa_id, estabelecimento_id) REFERENCES estabelecimentos(empresa_id, id),
  CONSTRAINT kidmais151_versao_preparado_por_fk FOREIGN KEY (empresa_id, preparado_por) REFERENCES memberships(empresa_id, usuario_id),
  CONSTRAINT kidmais151_versao_publicado_por_fk FOREIGN KEY (empresa_id, publicado_por) REFERENCES memberships(empresa_id, usuario_id),
  CONSTRAINT kidmais151_versao_base_distinta CHECK (versao_base_id IS DISTINCT FROM id),
  CONSTRAINT kidmais151_versao_unidade CHECK (unidade_definida OR estabelecimento_id IS NULL),
  CONSTRAINT kidmais151_versao_referencia_inteira CHECK (num_nonnulls(pacote_id, tabela_preco_id, preco_pacote_id) IN (0, 3)),
  CONSTRAINT kidmais151_versao_publicacao CHECK (
    (publicada AND unidade_definida AND conteudo_hash IS NOT NULL AND valida_ate IS NOT NULL AND publicado_por IS NOT NULL
      AND publicado_em IS NOT NULL AND chave_publicacao IS NOT NULL AND resumo_entradas IS NOT NULL AND preco_pacote_id IS NOT NULL)
    OR (NOT publicada AND publicado_por IS NULL AND publicado_em IS NULL AND chave_publicacao IS NULL AND resumo_entradas IS NULL))
);
CREATE INDEX kidmais151_versoes_pacote_idx ON proposta_fechamento_versoes (pacote_id) WHERE pacote_id IS NOT NULL;
CREATE INDEX kidmais151_versoes_preco_idx ON proposta_fechamento_versoes (preco_pacote_id) WHERE preco_pacote_id IS NOT NULL;
CREATE INDEX kidmais151_versoes_tabela_idx ON proposta_fechamento_versoes (tabela_preco_id) WHERE tabela_preco_id IS NOT NULL;
CREATE INDEX kidmais151_versoes_estabelecimento_idx ON proposta_fechamento_versoes (empresa_id, estabelecimento_id) WHERE estabelecimento_id IS NOT NULL;
COMMENT ON TABLE proposta_fechamento_versoes IS '151: versões da proposta. Publicada é imutável (nem UPDATE nem DELETE) e congela a unidade; a vigente é a apontada por propostas_fechamento.versao_vigente_id.';

-- A vigente é uma versão da PRÓPRIA proposta (FK composta com o id da proposta).
ALTER TABLE propostas_fechamento ADD CONSTRAINT kidmais151_proposta_vigente_fk FOREIGN KEY (empresa_id, id, versao_vigente_id)
  REFERENCES proposta_fechamento_versoes(empresa_id, proposta_id, id);

-- 3. Adicionais da versão -------------------------------------------------------------------------------------------------
-- A tabela de preço fica na linha e entra nas duas FKs compostas: trocar a tabela da versão com adicional gravado, ou mudar a
-- tabela/o adicional da linha de preço referenciada, falha na própria FK, inclusive contra inserção concorrente já confirmada.
CREATE UNIQUE INDEX kidmais151_precos_adicional_par_uk ON precos_adicional (id, adicional_id, tabela_preco_id);
CREATE TABLE proposta_fechamento_versao_adicionais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  proposta_id uuid NOT NULL,
  versao_id uuid NOT NULL,
  tabela_preco_id uuid NOT NULL,
  adicional_id uuid NOT NULL CONSTRAINT kidmais151_adicional_adicional_fk REFERENCES adicionais(id),
  preco_adicional_id uuid NOT NULL,
  nome_aplicado text NOT NULL CONSTRAINT kidmais151_adicional_nome CHECK (btrim(nome_aplicado) <> ''),
  unidade_cobranca_aplicada varchar(20) NOT NULL CONSTRAINT kidmais151_adicional_unidade
    CHECK (unidade_cobranca_aplicada IN ('VALOR_FIXO', 'CONVIDADO', 'UNIDADE', 'CENTO', 'HORA', 'PACOTE', 'METRO')),
  quantidade numeric(12,3) NOT NULL DEFAULT 1 CONSTRAINT kidmais151_adicional_quantidade
    CHECK (quantidade > 0 AND quantidade <> 'NaN'::numeric),
  valor_unitario_aplicado numeric(12,2) NOT NULL CONSTRAINT kidmais151_adicional_valor_unitario
    CHECK (valor_unitario_aplicado >= 0 AND valor_unitario_aplicado <> 'NaN'::numeric),
  valor_total numeric(12,2) NOT NULL CONSTRAINT kidmais151_adicional_valor_total
    CHECK (valor_total >= 0 AND valor_total <> 'NaN'::numeric),
  CONSTRAINT kidmais151_adicional_versao_fk FOREIGN KEY (empresa_id, proposta_id, versao_id)
    REFERENCES proposta_fechamento_versoes(empresa_id, proposta_id, id),
  CONSTRAINT kidmais151_adicional_versao_tabela_fk FOREIGN KEY (versao_id, tabela_preco_id)
    REFERENCES proposta_fechamento_versoes(id, tabela_preco_id),
  CONSTRAINT kidmais151_adicional_preco_fk FOREIGN KEY (preco_adicional_id, adicional_id, tabela_preco_id)
    REFERENCES precos_adicional(id, adicional_id, tabela_preco_id),
  CONSTRAINT kidmais151_adicional_item_uk UNIQUE (versao_id, adicional_id)
);
CREATE INDEX kidmais151_adicionais_preco_idx ON proposta_fechamento_versao_adicionais (preco_adicional_id, adicional_id, tabela_preco_id);
CREATE INDEX kidmais151_adicionais_adicional_idx ON proposta_fechamento_versao_adicionais (adicional_id);
CREATE INDEX kidmais151_adicionais_versao_tabela_idx ON proposta_fechamento_versao_adicionais (versao_id, tabela_preco_id);
COMMENT ON TABLE proposta_fechamento_versao_adicionais IS '151: adicionais da versão, presos à tabela da versão e à linha de preço por FKs compostas. Imutáveis com a versão publicada.';

-- 4. Opções de buffet liberadas pela versão ---------------------------------------------------------------------------------
-- FK para o par (item_id, categoria_id) da trilha de buffet (021:103): impede excluir o item e recategorizá-lo enquanto a
-- versão existir. Desativar e renomear continuam permitidos; valem os nomes publicados. A chave é estável na versão e é o que
-- a família envia na conclusão (R4-3); o nome exibido não identifica a opção.
CREATE TABLE proposta_fechamento_versao_buffet (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  proposta_id uuid NOT NULL,
  versao_id uuid NOT NULL,
  chave varchar(64) NOT NULL CONSTRAINT kidmais151_buffet_chave CHECK (chave ~ '^[A-Za-z0-9_-]{1,64}$'),
  categoria_id uuid NOT NULL CONSTRAINT kidmais151_buffet_categoria_fk REFERENCES buffet_categorias(id),
  item_id uuid NOT NULL,
  categoria_nome_publicado text NOT NULL CONSTRAINT kidmais151_buffet_categoria_nome CHECK (btrim(categoria_nome_publicado) <> ''),
  item_nome_publicado text NOT NULL CONSTRAINT kidmais151_buffet_item_nome CHECK (btrim(item_nome_publicado) <> ''),
  ordem integer NOT NULL CONSTRAINT kidmais151_buffet_ordem CHECK (ordem > 0),
  CONSTRAINT kidmais151_buffet_item_fk FOREIGN KEY (item_id, categoria_id) REFERENCES buffet_itens(id, categoria_id),
  CONSTRAINT kidmais151_buffet_versao_fk FOREIGN KEY (empresa_id, proposta_id, versao_id)
    REFERENCES proposta_fechamento_versoes(empresa_id, proposta_id, id),
  CONSTRAINT kidmais151_buffet_chave_uk UNIQUE (versao_id, chave),
  CONSTRAINT kidmais151_buffet_par_uk UNIQUE (versao_id, categoria_id, item_id)
);
CREATE INDEX kidmais151_buffet_item_idx ON proposta_fechamento_versao_buffet (item_id, categoria_id);
CREATE INDEX kidmais151_buffet_categoria_idx ON proposta_fechamento_versao_buffet (categoria_id);
COMMENT ON TABLE proposta_fechamento_versao_buffet IS '151: opções de buffet liberadas pela versão, presas ao par (item_id, categoria_id). Imutáveis com a versão publicada.';

-- 5. Guardas ---------------------------------------------------------------------------------------------------------------
-- Padrão da 053: search_path fixo (pg_catalog, pg_temp por último) e toda relação ou função qualificada com public.
CREATE FUNCTION public.kidmais151_proposta_guardar() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  publicada_alvo boolean;
  unidade_alvo uuid;
  unidade_anterior uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.situacao <> 'RASCUNHO' THEN
      RAISE EXCEPTION '151: só proposta em rascunho pode ser apagada' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.situacao <> 'RASCUNHO' THEN
      RAISE EXCEPTION '151: proposta nasce em rascunho' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id
     OR NEW.criado_por IS DISTINCT FROM OLD.criado_por OR NEW.criado_em IS DISTINCT FROM OLD.criado_em THEN
    RAISE EXCEPTION '151: identidade, empresa e autoria da proposta são imutáveis' USING ERRCODE = '23514';
  END IF;
  IF OLD.situacao = 'CANCELADA' THEN
    RAISE EXCEPTION '151: proposta % é terminal', OLD.situacao USING ERRCODE = '23514';
  END IF;
  -- Concluída: só a versão vigente muda (revisão pós-conclusão, R2-19); conclusão, link e situação ficam.
  IF OLD.situacao = 'CONCLUIDA'
     AND (to_jsonb(NEW) - 'versao_vigente_id') IS DISTINCT FROM (to_jsonb(OLD) - 'versao_vigente_id') THEN
    RAISE EXCEPTION '151: proposta CONCLUIDA só troca a versão vigente' USING ERRCODE = '23514';
  END IF;
  IF NOT ((OLD.situacao = 'RASCUNHO' AND NEW.situacao IN ('RASCUNHO', 'EMITIDA', 'CANCELADA'))
          OR (OLD.situacao = 'EMITIDA' AND NEW.situacao IN ('EMITIDA', 'CONCLUIDA', 'CANCELADA'))
          OR (OLD.situacao = 'CONCLUIDA' AND NEW.situacao = 'CONCLUIDA')) THEN
    RAISE EXCEPTION '151: transição de % para % recusada', OLD.situacao, NEW.situacao USING ERRCODE = '23514';
  END IF;
  -- A conclusão vale para a versão vigente no momento: o ponteiro e o link não mudam no mesmo passo.
  IF OLD.situacao = 'EMITIDA' AND NEW.situacao = 'CONCLUIDA'
     AND (NEW.versao_vigente_id IS DISTINCT FROM OLD.versao_vigente_id OR NEW.token_hash IS DISTINCT FROM OLD.token_hash) THEN
    RAISE EXCEPTION '151: a conclusão não troca a versão vigente nem o link' USING ERRCODE = '23514';
  END IF;
  IF NEW.versao_vigente_id IS NOT NULL AND NEW.versao_vigente_id IS DISTINCT FROM OLD.versao_vigente_id THEN
    SELECT v.publicada, v.estabelecimento_id INTO publicada_alvo, unidade_alvo FROM public.proposta_fechamento_versoes v
     WHERE v.id = NEW.versao_vigente_id AND v.proposta_id = NEW.id AND v.empresa_id = NEW.empresa_id;
    IF publicada_alvo IS DISTINCT FROM true THEN
      RAISE EXCEPTION '151: a versão vigente precisa ser uma versão publicada desta proposta' USING ERRCODE = '23514';
    END IF;
    -- Revisão pós-conclusão (R3-9): a unidade oferecida não muda (nem para nem de "sem unidade").
    IF OLD.situacao = 'CONCLUIDA' THEN
      SELECT v.estabelecimento_id INTO unidade_anterior FROM public.proposta_fechamento_versoes v
       WHERE v.id = OLD.versao_vigente_id AND v.proposta_id = OLD.id AND v.empresa_id = OLD.empresa_id;
      IF NOT FOUND OR unidade_alvo IS DISTINCT FROM unidade_anterior THEN
        RAISE EXCEPTION '151: a revisão de proposta CONCLUIDA não troca a unidade' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais151_proposta_guarda BEFORE INSERT OR UPDATE OR DELETE ON propostas_fechamento
FOR EACH ROW EXECUTE FUNCTION public.kidmais151_proposta_guardar();

-- A coerência entre a tabela da versão e os adicionais é relacional (FKs compostas da seção 3); aqui só identidade,
-- imutabilidade e a empresa do pacote.
CREATE FUNCTION public.kidmais151_versao_guardar() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  empresa_pacote uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.publicada THEN
      RAISE EXCEPTION '151: versão publicada é imutável e não pode ser apagada' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.publicada THEN
      RAISE EXCEPTION '151: versão publicada é imutável' USING ERRCODE = '23514';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id OR NEW.proposta_id IS DISTINCT FROM OLD.proposta_id
       OR NEW.numero IS DISTINCT FROM OLD.numero OR NEW.preparado_por IS DISTINCT FROM OLD.preparado_por OR NEW.preparado_em IS DISTINCT FROM OLD.preparado_em THEN
      RAISE EXCEPTION '151: identidade, proposta, número e autoria da versão são imutáveis' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.pacote_id IS NOT NULL THEN
    empresa_pacote := public.kidmais_053_empresa_comercial(NEW.pacote_id, NEW.tabela_preco_id, NEW.preco_pacote_id, NULL, 'versão da proposta');
    IF empresa_pacote IS DISTINCT FROM NEW.empresa_id THEN
      PERFORM public.kidmais_053_recusar('versão da proposta: pacote de outra empresa');
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais151_versao_guarda BEFORE INSERT OR UPDATE OR DELETE ON proposta_fechamento_versoes
FOR EACH ROW EXECUTE FUNCTION public.kidmais151_versao_guardar();

-- Filhos da versão: travam a versão (FOR SHARE) para serializar com a publicação; só seguem com a versão visível e ainda não
-- publicada (NOT FOUND e publicada recusam).
CREATE FUNCTION public.kidmais151_filho_versao_guardar() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  linha record;
  ja_publicada boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN linha := OLD; ELSE linha := NEW; END IF;
  SELECT v.publicada INTO ja_publicada FROM public.proposta_fechamento_versoes v
   WHERE v.id = linha.versao_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '151: % sem versão visível', TG_TABLE_NAME USING ERRCODE = '23503';
  END IF;
  IF ja_publicada IS NOT FALSE THEN
    RAISE EXCEPTION '151: % de versão publicada é imutável', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.versao_id IS DISTINCT FROM OLD.versao_id OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id
                           OR NEW.proposta_id IS DISTINCT FROM OLD.proposta_id) THEN
    RAISE EXCEPTION '151: % não muda de versão', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_TABLE_NAME = 'proposta_fechamento_versao_adicionais' THEN
    PERFORM public.kidmais_053_validar_adicional(NEW.adicional_id, NEW.preco_adicional_id, NEW.tabela_preco_id, NEW.empresa_id, 'adicional da proposta');
  ELSE
    IF (SELECT c.empresa_id FROM public.buffet_categorias c WHERE c.id = NEW.categoria_id) IS DISTINCT FROM NEW.empresa_id THEN
      PERFORM public.kidmais_053_recusar('opção de buffet da proposta: categoria de outra empresa');
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais151_adicional_guarda BEFORE INSERT OR UPDATE OR DELETE ON proposta_fechamento_versao_adicionais
FOR EACH ROW EXECUTE FUNCTION public.kidmais151_filho_versao_guardar();
CREATE TRIGGER kidmais151_buffet_guarda BEFORE INSERT OR UPDATE OR DELETE ON proposta_fechamento_versao_buffet
FOR EACH ROW EXECUTE FUNCTION public.kidmais151_filho_versao_guardar();

CREATE FUNCTION public.kidmais151_recusar_truncate() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '151: % é histórico e não aceita TRUNCATE', TG_TABLE_NAME USING ERRCODE = '23514';
END $$;
CREATE TRIGGER kidmais151_proposta_sem_truncate BEFORE TRUNCATE ON propostas_fechamento
FOR EACH STATEMENT EXECUTE FUNCTION public.kidmais151_recusar_truncate();
CREATE TRIGGER kidmais151_versao_sem_truncate BEFORE TRUNCATE ON proposta_fechamento_versoes
FOR EACH STATEMENT EXECUTE FUNCTION public.kidmais151_recusar_truncate();
CREATE TRIGGER kidmais151_adicional_sem_truncate BEFORE TRUNCATE ON proposta_fechamento_versao_adicionais
FOR EACH STATEMENT EXECUTE FUNCTION public.kidmais151_recusar_truncate();
CREATE TRIGGER kidmais151_buffet_sem_truncate BEFORE TRUNCATE ON proposta_fechamento_versao_buffet
FOR EACH STATEMENT EXECUTE FUNCTION public.kidmais151_recusar_truncate();

-- 6. Fechamentos -----------------------------------------------------------------------------------------------------------
-- Um só ALTER (uma trava, uma varredura). Fechamentos existentes ficam TABELA, sem proposta. O ramo NEGOCIADA exige também
-- empresa_id: sem isso a FK composta (MATCH SIMPLE) seria dispensada no legado sem empresa (054:281; R3-4).
-- origem PROPOSTA_NEGOCIADA ⇔ base NEGOCIADA, nos dois sentidos.
ALTER TABLE fechamentos
  ADD COLUMN base_preco text NOT NULL DEFAULT 'TABELA',
  ADD COLUMN proposta_id uuid,
  ADD COLUMN proposta_versao_id uuid,
  ADD CONSTRAINT kidmais151_fechamento_base_preco CHECK (base_preco IN ('TABELA', 'NEGOCIADA')),
  ADD CONSTRAINT kidmais151_fechamento_base_vinculo CHECK (
    (base_preco = 'NEGOCIADA' AND empresa_id IS NOT NULL AND proposta_id IS NOT NULL AND proposta_versao_id IS NOT NULL)
    OR (base_preco = 'TABELA' AND proposta_id IS NULL AND proposta_versao_id IS NULL)),
  ADD CONSTRAINT kidmais151_fechamento_origem_base CHECK ((origem_fechamento = 'PROPOSTA_NEGOCIADA') = (base_preco = 'NEGOCIADA')),
  ADD CONSTRAINT kidmais151_fechamento_versao_fk FOREIGN KEY (empresa_id, proposta_id, proposta_versao_id)
    REFERENCES proposta_fechamento_versoes(empresa_id, proposta_id, id),
  DROP CONSTRAINT fechamentos_origem_check,
  ADD CONSTRAINT fechamentos_origem_check CHECK (origem_fechamento IN ('CLIENTE', 'ATENDIMENTO_KIDMAIS', 'IMPORTACAO_HISTORICA', 'PROPOSTA_NEGOCIADA'));
-- Uma proposta conclui no máximo um fechamento.
CREATE UNIQUE INDEX kidmais151_fechamentos_proposta_uk ON fechamentos (proposta_id) WHERE proposta_id IS NOT NULL;
CREATE INDEX kidmais151_fechamentos_versao_idx ON fechamentos (proposta_versao_id) WHERE proposta_versao_id IS NOT NULL;

-- Vínculo do fechamento com a proposta (R2-15, R2-19, R3-10). Base e proposta são imutáveis depois do INSERT; a versão só muda
-- para a vigente publicada da MESMA proposta, com a proposta CONCLUIDA e o fechamento em AGUARDANDO_CONTRATO. Na criação, a
-- proposta é travada (FOR UPDATE) e precisa estar EMITIDA com a versão informada como vigente: a ordem da conclusão é proposta
-- FOR UPDATE → INSERT do fechamento → proposta CONCLUIDA. Os dois gatilhos só disparam quando base, proposta ou versão entram em
-- jogo (WHEN): o fechamento TABELA comum não paga nada. Nome kidmais151_*: depois dos BEFORE fechamentos_05x_* (empresa_id
-- já resolvido).
CREATE FUNCTION public.kidmais151_fechamento_vinculo_guardar() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  situacao_proposta varchar(20);
  vigente uuid;
  publicada_alvo boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.base_preco IS DISTINCT FROM OLD.base_preco OR NEW.proposta_id IS DISTINCT FROM OLD.proposta_id THEN
      RAISE EXCEPTION '151: base de preço e proposta do fechamento são imutáveis' USING ERRCODE = '23514';
    END IF;
    IF NEW.proposta_versao_id IS NOT DISTINCT FROM OLD.proposta_versao_id THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.base_preco IS DISTINCT FROM 'NEGOCIADA' OR NEW.empresa_id IS NULL OR NEW.proposta_id IS NULL OR NEW.proposta_versao_id IS NULL THEN
    RETURN NEW; -- vínculo incompleto ou TABELA: quem recusa é o CHECK kidmais151_fechamento_base_vinculo.
  END IF;
  SELECT p.situacao, p.versao_vigente_id INTO situacao_proposta, vigente FROM public.propostas_fechamento p
   WHERE p.id = NEW.proposta_id AND p.empresa_id = NEW.empresa_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '151: proposta do fechamento não encontrada na empresa' USING ERRCODE = '23503';
  END IF;
  SELECT v.publicada INTO publicada_alvo FROM public.proposta_fechamento_versoes v
   WHERE v.id = NEW.proposta_versao_id AND v.proposta_id = NEW.proposta_id AND v.empresa_id = NEW.empresa_id;
  IF NEW.proposta_versao_id IS DISTINCT FROM vigente OR publicada_alvo IS DISTINCT FROM true THEN
    RAISE EXCEPTION '151: o fechamento precisa apontar para a versão vigente publicada da proposta' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' AND situacao_proposta <> 'EMITIDA' THEN
    RAISE EXCEPTION '151: fechamento negociado nasce de proposta EMITIDA (está %)', situacao_proposta USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (situacao_proposta <> 'CONCLUIDA' OR OLD.status IS DISTINCT FROM 'AGUARDANDO_CONTRATO'
                           OR NEW.status IS DISTINCT FROM 'AGUARDANDO_CONTRATO') THEN
    RAISE EXCEPTION '151: troca de versão só com a proposta CONCLUIDA e o fechamento em AGUARDANDO_CONTRATO' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais151_fechamento_vinculo_ins BEFORE INSERT ON fechamentos
FOR EACH ROW WHEN (NEW.base_preco IS DISTINCT FROM 'TABELA' OR NEW.proposta_id IS NOT NULL OR NEW.proposta_versao_id IS NOT NULL)
EXECUTE FUNCTION public.kidmais151_fechamento_vinculo_guardar();
CREATE TRIGGER kidmais151_fechamento_vinculo_upd BEFORE UPDATE OF base_preco, proposta_id, proposta_versao_id ON fechamentos
FOR EACH ROW WHEN (NEW.base_preco IS DISTINCT FROM OLD.base_preco OR NEW.proposta_id IS DISTINCT FROM OLD.proposta_id
                   OR NEW.proposta_versao_id IS DISTINCT FROM OLD.proposta_versao_id)
EXECUTE FUNCTION public.kidmais151_fechamento_vinculo_guardar();

-- Estado final da transação (adiado; R2-15, R2-19). Proposta CONCLUIDA ⇔ exatamente um fechamento NEGOCIADA da mesma empresa
-- apontando para a versão vigente; proposta em qualquer outra situação não tem fechamento. Dentro da transação a divergência
-- entre os dois passos é permitida; no COMMIT, não. A ordem dos passos é única (os BEFORE recusam a inversa):
--   conclusão: travar a proposta (FOR UPDATE), inserir o fechamento (exige EMITIDA) e só então marcar a proposta CONCLUIDA;
--   revisão pós-conclusão: trocar a vigente da proposta e só então mover o fechamento para ela (exige a nova vigente);
--   SET CONSTRAINTS ALL IMMEDIATE, se usado, só depois do par de escritas.
-- Cobre: conclusão sem fechamento, fechamento sem conclusão, troca unilateral da vigente (só a proposta, ou só o fechamento) e
-- DELETE do fechamento negociado (nenhum fluxo apaga fechamentos; como CONCLUIDA não volta atrás, o DELETE só fecha se a
-- proposta ainda não estiver concluída na mesma transação). Releitura do estado ATUAL (o evento adiado pode estar velho).
-- Só lê: a ordem com os adiados da 014, 019 e 053 em fechamentos não importa.
CREATE FUNCTION public.kidmais151_vinculo_final_conferir() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  pid uuid;
  emp uuid;
  situacao_proposta varchar(20);
  vigente uuid;
  empresa_proposta uuid;
  total integer;
  coerentes integer;
BEGIN
  IF TG_TABLE_NAME = 'propostas_fechamento' THEN
    pid := NEW.id;
    emp := NEW.empresa_id;
  ELSIF TG_OP = 'DELETE' THEN
    pid := OLD.proposta_id;
    emp := OLD.empresa_id;
  ELSE
    pid := NEW.proposta_id;
    emp := NEW.empresa_id;
  END IF;
  -- Por (empresa_id, id), não só por id: a leitura não depende da PK para não pegar proposta de outra empresa.
  SELECT p.situacao, p.versao_vigente_id, p.empresa_id INTO situacao_proposta, vigente, empresa_proposta
    FROM public.propostas_fechamento p WHERE p.empresa_id = emp AND p.id = pid;
  SELECT count(*), count(*) FILTER (WHERE f.base_preco = 'NEGOCIADA' AND f.proposta_versao_id = vigente)
    INTO total, coerentes FROM public.fechamentos f WHERE f.empresa_id = emp AND f.proposta_id = pid;
  IF situacao_proposta = 'CONCLUIDA' AND (total <> 1 OR coerentes <> 1) THEN
    RAISE EXCEPTION '151: proposta CONCLUIDA sem exatamente um fechamento negociado na versão vigente' USING ERRCODE = '23514';
  END IF;
  IF situacao_proposta IS DISTINCT FROM 'CONCLUIDA' AND total <> 0 THEN
    RAISE EXCEPTION '151: fechamento negociado sem a proposta CONCLUIDA' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER kidmais151_proposta_fim AFTER UPDATE OF situacao, versao_vigente_id ON propostas_fechamento
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.kidmais151_vinculo_final_conferir();
CREATE CONSTRAINT TRIGGER kidmais151_fechamento_fim AFTER INSERT OR UPDATE OF proposta_versao_id ON fechamentos
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.base_preco = 'NEGOCIADA')
EXECUTE FUNCTION public.kidmais151_vinculo_final_conferir();
CREATE CONSTRAINT TRIGGER kidmais151_fechamento_fim_del AFTER DELETE ON fechamentos
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.base_preco = 'NEGOCIADA')
EXECUTE FUNCTION public.kidmais151_vinculo_final_conferir();

-- 7. Fotografia ------------------------------------------------------------------------------------------------------------
-- ADD COLUMN não dispara o gatilho de imutabilidade (029): as fotografias existentes ficam TABELA sem UPDATE.
ALTER TABLE fechamento_pacote_snapshots
  ADD COLUMN base_preco text NOT NULL DEFAULT 'TABELA',
  ADD CONSTRAINT kidmais151_fotografia_base_preco CHECK (base_preco IN ('TABELA', 'NEGOCIADA'));
-- A base da fotografia é a do fechamento (imutável desde o INSERT): o INSERT que omite a coluna num fechamento NEGOCIADA, ou
-- que diz NEGOCIADA num TABELA, é recusado. O fluxo atual (fechamento TABELA, sem citar a coluna) segue igual. Só INSERT:
-- UPDATE e DELETE já são recusados pela 029. A linha do fechamento é lida com FOR KEY SHARE (a mesma trava que a FK da 029
-- toma no fim do comando, só antecipada): ninguém apaga e repõe o mesmo id entre a comparação e a FK. Sem linha visível,
-- recusa. Sem espera nova no fluxo atual: a criação grava o fechamento na mesma transação, e a edição, a revisão e a troca de
-- pacote já fazem FOR UPDATE no fechamento antes da fotografia (trava mais forte, da própria transação, mesma ordem).
CREATE FUNCTION public.kidmais151_fotografia_base_guardar() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  base_fechamento text;
BEGIN
  SELECT f.base_preco INTO base_fechamento FROM public.fechamentos f WHERE f.id = NEW.fechamento_id FOR KEY SHARE OF f;
  IF NOT FOUND THEN
    RAISE EXCEPTION '151: fotografia sem fechamento visível' USING ERRCODE = '23503';
  END IF;
  IF base_fechamento IS DISTINCT FROM NEW.base_preco THEN
    RAISE EXCEPTION '151: fotografia com base_preco % de fechamento %', NEW.base_preco, base_fechamento USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais151_fotografia_base BEFORE INSERT ON fechamento_pacote_snapshots
FOR EACH ROW EXECUTE FUNCTION public.kidmais151_fotografia_base_guardar();

COMMIT;
