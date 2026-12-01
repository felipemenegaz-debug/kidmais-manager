-- 101: acesso público do contrato (fase 3 — envio manual do link e revogação). Desenho rev. 6 do "Envio do link de
-- assinatura" (vault, 25/10/2026), fase 3 isolada APROVADA COM RESSALVAS pelo Astra. Sem D2 (liberação automática) nem
-- lembretes: essas tabelas/colunas virão numa migration própria quando a fase 4 for aprovada.
--   * contrato_liberacoes: cada liberação de uma versão ao cliente (geração 1..n). Revogar é ato de uma pessoa (data,
--     autor e motivo); encerrar é automático (aceite, descarte/substituição, cancelamento) por gatilho nas transições
--     que já existem (contrato_edicoes.estado, contratos.status) — cobre todos os caminhos, presentes e futuros.
--   * contrato_acesso_desafios: vínculo validação OTP → contrato → versão → liberação (+ finalidade ACEITE/CONSULTA),
--     gravado no início do desafio; a autorização do token de acesso confere este vínculo no banco a cada uso.
--   * contrato_acesso_envios: envio manual do link (reserva → claim → resultado); um em curso por liberação.
--   * contrato_acesso_eventos: primeira abertura (CPF conferido na página) e primeira identidade comprovada.
-- Protocolo de locks (inclui os dos gatilhos): fechamento → contrato → fluxo → liberação → envios. Os gatilhos de
-- coerência de empresa travam fechamento e depois contrato em FOR SHARE e revalidam o vínculo (40001 se mudou).
-- Executar somente após autorização própria do ambiente, precheck, backup operacional e integridade.
-- Rollback: database/rollback/20261025_101_contrato_acesso_publico_down.sql (recusado com qualquer linha nas tabelas).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
DO $$
BEGIN
  IF to_regclass('public.contrato_versoes') IS NULL OR to_regclass('public.contrato_edicoes') IS NULL
    OR to_regclass('public.validacoes_identidade_cliente') IS NULL OR to_regclass('public.empresas') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contrato_versoes_contrato_id_id_uk') THEN
    RAISE EXCEPTION '101: precheck falhou (013/031 ausentes); nada alterado';
  END IF;
  IF to_regclass('public.contrato_liberacoes') IS NOT NULL OR to_regclass('public.contrato_acesso_desafios') IS NOT NULL
    OR to_regclass('public.contrato_acesso_envios') IS NOT NULL OR to_regclass('public.contrato_acesso_eventos') IS NOT NULL THEN
    RAISE EXCEPTION '101: precheck falhou (tabelas da 101 já existem); nada alterado';
  END IF;
END $$;

CREATE TABLE contrato_liberacoes (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresas(id) ON DELETE RESTRICT,
  contrato_id uuid NOT NULL REFERENCES contratos(id) ON DELETE RESTRICT,
  versao_id uuid NOT NULL,
  geracao integer NOT NULL CHECK (geracao >= 1),
  origem text NOT NULL CHECK (origem IN ('MANUAL', 'LEGADO_REVOGACAO')),
  liberado_por uuid REFERENCES usuarios_administrativos(id) ON DELETE RESTRICT,
  liberado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  revogado_em timestamptz,
  revogado_por uuid REFERENCES usuarios_administrativos(id) ON DELETE RESTRICT,
  motivo_revogacao text CHECK (motivo_revogacao IS NULL OR length(btrim(motivo_revogacao)) BETWEEN 3 AND 500),
  encerrada_em timestamptz,
  motivo_encerramento text CHECK (motivo_encerramento IN ('ASSINADA', 'DESCARTADA', 'CANCELADA')),
  CONSTRAINT contrato_liberacoes_versao_fk FOREIGN KEY (contrato_id, versao_id) REFERENCES contrato_versoes(contrato_id, id) ON DELETE RESTRICT,
  CONSTRAINT contrato_liberacoes_geracao_uk UNIQUE (versao_id, geracao),
  CONSTRAINT contrato_liberacoes_empresa_uk UNIQUE (id, empresa_id),
  CONSTRAINT contrato_liberacoes_vinculo_uk UNIQUE (id, empresa_id, contrato_id, versao_id),
  CONSTRAINT contrato_liberacoes_manual_autor CHECK (origem <> 'MANUAL' OR liberado_por IS NOT NULL),
  CONSTRAINT contrato_liberacoes_revogacao CHECK (num_nonnulls(revogado_em, revogado_por, motivo_revogacao) IN (0, 3)),
  CONSTRAINT contrato_liberacoes_encerramento CHECK (num_nonnulls(encerrada_em, motivo_encerramento) IN (0, 2)),
  CONSTRAINT contrato_liberacoes_um_fim CHECK (revogado_em IS NULL OR encerrada_em IS NULL),
  CONSTRAINT contrato_liberacoes_legado_revogado CHECK (origem <> 'LEGADO_REVOGACAO' OR revogado_em IS NOT NULL)
);
CREATE UNIQUE INDEX contrato_liberacoes_uma_ativa ON contrato_liberacoes (versao_id) WHERE revogado_em IS NULL AND encerrada_em IS NULL;
CREATE INDEX contrato_liberacoes_contrato_idx ON contrato_liberacoes (contrato_id);

CREATE TABLE contrato_acesso_desafios (
  validacao_id uuid PRIMARY KEY REFERENCES validacoes_identidade_cliente(id) ON DELETE RESTRICT,
  empresa_id uuid NOT NULL REFERENCES empresas(id) ON DELETE RESTRICT,
  contrato_id uuid NOT NULL,
  versao_id uuid NOT NULL,
  liberacao_id uuid,
  finalidade text NOT NULL CHECK (finalidade IN ('ACEITE', 'CONSULTA')),
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT contrato_acesso_desafios_versao_fk FOREIGN KEY (contrato_id, versao_id) REFERENCES contrato_versoes(contrato_id, id) ON DELETE RESTRICT,
  CONSTRAINT contrato_acesso_desafios_liberacao_fk FOREIGN KEY (liberacao_id, empresa_id, contrato_id, versao_id)
    REFERENCES contrato_liberacoes(id, empresa_id, contrato_id, versao_id) ON DELETE RESTRICT
);
CREATE INDEX contrato_acesso_desafios_versao_idx ON contrato_acesso_desafios (versao_id);

CREATE TABLE contrato_acesso_envios (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  empresa_id uuid NOT NULL,
  liberacao_id uuid NOT NULL,
  tipo text NOT NULL DEFAULT 'MANUAL' CHECK (tipo IN ('MANUAL')),
  chave_logica text NOT NULL,
  estado text NOT NULL CHECK (estado IN ('PENDENTE', 'ENVIANDO', 'ACEITO', 'RECUSADO', 'INCERTO', 'ABANDONADO', 'CANCELADO')),
  solicitado_por uuid NOT NULL REFERENCES usuarios_administrativos(id) ON DELETE RESTRICT,
  reservado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  despachado_em timestamptz,
  resultado_em timestamptz,
  aceito_em timestamptz,
  provedor_mensagem_id text,
  erro_codigo text CHECK (erro_codigo IS NULL OR length(erro_codigo) <= 80),
  motivo text CHECK (motivo IS NULL OR length(motivo) <= 80),
  CONSTRAINT contrato_acesso_envios_chave_uk UNIQUE (chave_logica),
  CONSTRAINT contrato_acesso_envios_liberacao_fk FOREIGN KEY (liberacao_id, empresa_id) REFERENCES contrato_liberacoes(id, empresa_id) ON DELETE RESTRICT,
  CONSTRAINT contrato_acesso_envios_despacho CHECK ((estado IN ('PENDENTE', 'ABANDONADO', 'CANCELADO')) = (despachado_em IS NULL)),
  CONSTRAINT contrato_acesso_envios_resultado CHECK (estado NOT IN ('ACEITO', 'RECUSADO', 'INCERTO') OR resultado_em IS NOT NULL),
  CONSTRAINT contrato_acesso_envios_aceite CHECK ((estado = 'ACEITO') = (aceito_em IS NOT NULL))
);
CREATE UNIQUE INDEX contrato_acesso_envios_um_em_curso ON contrato_acesso_envios (liberacao_id) WHERE estado IN ('PENDENTE', 'ENVIANDO');
CREATE INDEX contrato_acesso_envios_liberacao_idx ON contrato_acesso_envios (liberacao_id, reservado_em);

CREATE TABLE contrato_acesso_eventos (
  liberacao_id uuid NOT NULL,
  empresa_id uuid NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('ABERTURA', 'IDENTIDADE_COMPROVADA')),
  em timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id text CHECK (request_id IS NULL OR length(request_id) <= 120),
  PRIMARY KEY (liberacao_id, tipo),
  CONSTRAINT contrato_acesso_eventos_liberacao_fk FOREIGN KEY (liberacao_id, empresa_id) REFERENCES contrato_liberacoes(id, empresa_id) ON DELETE RESTRICT
);

-- Coerência de empresa: pais travados na ordem comum (fechamento, depois contrato) e vínculo revalidado.
CREATE FUNCTION kidmais101_empresa_coerente() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog, pg_temp AS $$
DECLARE v_fech uuid; v_fech2 uuid; v_empresa uuid;
BEGIN
  SELECT fechamento_id INTO v_fech FROM contratos WHERE id = NEW.contrato_id;
  SELECT empresa_id INTO v_empresa FROM fechamentos WHERE id = v_fech FOR SHARE;
  SELECT fechamento_id INTO v_fech2 FROM contratos WHERE id = NEW.contrato_id FOR SHARE;
  IF v_fech2 IS DISTINCT FROM v_fech THEN
    RAISE EXCEPTION 'ACESSO_PUBLICO_PAI_MUDOU' USING ERRCODE = '40001';
  END IF;
  IF NEW.empresa_id IS DISTINCT FROM v_empresa THEN
    RAISE EXCEPTION 'ACESSO_PUBLICO_EMPRESA_DIVERGENTE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais101_liberacao_empresa BEFORE INSERT ON contrato_liberacoes FOR EACH ROW EXECUTE FUNCTION kidmais101_empresa_coerente();
CREATE TRIGGER kidmais101_desafio_empresa BEFORE INSERT ON contrato_acesso_desafios FOR EACH ROW EXECUTE FUNCTION kidmais101_empresa_coerente();

CREATE FUNCTION kidmais101_liberacao_upd() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog, pg_temp AS $$
BEGIN
  IF (NEW.empresa_id, NEW.contrato_id, NEW.versao_id, NEW.geracao, NEW.origem, NEW.liberado_por, NEW.liberado_em)
     IS DISTINCT FROM (OLD.empresa_id, OLD.contrato_id, OLD.versao_id, OLD.geracao, OLD.origem, OLD.liberado_por, OLD.liberado_em) THEN
    RAISE EXCEPTION 'ACESSO_PUBLICO_LIBERACAO_IMUTAVEL' USING ERRCODE = '23514';
  END IF;
  IF OLD.revogado_em IS NOT NULL OR OLD.encerrada_em IS NOT NULL THEN
    RAISE EXCEPTION 'ACESSO_PUBLICO_LIBERACAO_FINAL' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais101_liberacao_upd BEFORE UPDATE ON contrato_liberacoes FOR EACH ROW EXECUTE FUNCTION kidmais101_liberacao_upd();

CREATE FUNCTION kidmais101_sem_delete() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog, pg_temp AS $$
BEGIN RAISE EXCEPTION 'ACESSO_PUBLICO_REGISTRO_DE_AUDITORIA' USING ERRCODE = '23514'; END $$;
CREATE TRIGGER kidmais101_liberacao_del BEFORE DELETE ON contrato_liberacoes FOR EACH ROW EXECUTE FUNCTION kidmais101_sem_delete();
CREATE TRIGGER kidmais101_envio_del BEFORE DELETE ON contrato_acesso_envios FOR EACH ROW EXECUTE FUNCTION kidmais101_sem_delete();
CREATE TRIGGER kidmais101_evento_del BEFORE DELETE ON contrato_acesso_eventos FOR EACH ROW EXECUTE FUNCTION kidmais101_sem_delete();
CREATE TRIGGER kidmais101_desafio_imutavel BEFORE DELETE OR UPDATE ON contrato_acesso_desafios FOR EACH ROW EXECUTE FUNCTION kidmais101_sem_delete();

-- Guarda dos pais (uma função por tabela): com liberação ou desafio, o vínculo não muda.
CREATE FUNCTION kidmais101_contrato_tem_dependente(p_contrato uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM contrato_liberacoes WHERE contrato_id = p_contrato)
      OR EXISTS (SELECT 1 FROM contrato_acesso_desafios WHERE contrato_id = p_contrato) $$;
CREATE FUNCTION kidmais101_guarda_contratos() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.fechamento_id IS DISTINCT FROM OLD.fechamento_id AND kidmais101_contrato_tem_dependente(OLD.id) THEN
    RAISE EXCEPTION 'ACESSO_PUBLICO_PAI_COM_DEPENDENTE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION kidmais101_guarda_fechamentos() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.empresa_id IS DISTINCT FROM OLD.empresa_id
     AND EXISTS (SELECT 1 FROM contratos c WHERE c.fechamento_id = OLD.id AND kidmais101_contrato_tem_dependente(c.id)) THEN
    RAISE EXCEPTION 'ACESSO_PUBLICO_PAI_COM_DEPENDENTE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION kidmais101_guarda_versoes() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.contrato_id IS DISTINCT FROM OLD.contrato_id AND (
       EXISTS (SELECT 1 FROM contrato_liberacoes WHERE versao_id = OLD.id)
    OR EXISTS (SELECT 1 FROM contrato_acesso_desafios WHERE versao_id = OLD.id)) THEN
    RAISE EXCEPTION 'ACESSO_PUBLICO_PAI_COM_DEPENDENTE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais101_guarda_contratos BEFORE UPDATE OF fechamento_id ON contratos FOR EACH ROW EXECUTE FUNCTION kidmais101_guarda_contratos();
CREATE TRIGGER kidmais101_guarda_fechamentos BEFORE UPDATE OF empresa_id ON fechamentos FOR EACH ROW EXECUTE FUNCTION kidmais101_guarda_fechamentos();
CREATE TRIGGER kidmais101_guarda_versoes BEFORE UPDATE OF contrato_id ON contrato_versoes FOR EACH ROW EXECUTE FUNCTION kidmais101_guarda_versoes();

CREATE FUNCTION kidmais101_envio_ins() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.estado <> 'PENDENTE' THEN RAISE EXCEPTION 'ACESSO_PUBLICO_ENVIO_ESTADO_INICIAL' USING ERRCODE = '23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM contrato_liberacoes WHERE id = NEW.liberacao_id AND revogado_em IS NULL AND encerrada_em IS NULL) THEN
    RAISE EXCEPTION 'ACESSO_PUBLICO_ENVIO_LIBERACAO_INATIVA' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais101_envio_ins BEFORE INSERT ON contrato_acesso_envios FOR EACH ROW EXECUTE FUNCTION kidmais101_envio_ins();

CREATE FUNCTION kidmais101_envio_upd() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog, pg_temp AS $$
BEGIN
  IF (NEW.empresa_id, NEW.liberacao_id, NEW.tipo, NEW.chave_logica, NEW.solicitado_por, NEW.reservado_em)
     IS DISTINCT FROM (OLD.empresa_id, OLD.liberacao_id, OLD.tipo, OLD.chave_logica, OLD.solicitado_por, OLD.reservado_em) THEN
    RAISE EXCEPTION 'ACESSO_PUBLICO_ENVIO_IMUTAVEL' USING ERRCODE = '23514';
  END IF;
  IF NEW.estado IS DISTINCT FROM OLD.estado AND NOT (
       (OLD.estado = 'PENDENTE' AND NEW.estado IN ('ENVIANDO', 'ABANDONADO', 'CANCELADO'))
    OR (OLD.estado = 'ENVIANDO' AND NEW.estado IN ('ACEITO', 'RECUSADO', 'INCERTO'))
    OR (OLD.estado = 'INCERTO' AND NEW.estado = 'ACEITO')) THEN
    RAISE EXCEPTION 'ACESSO_PUBLICO_ENVIO_TRANSICAO_INVALIDA %->%', OLD.estado, NEW.estado USING ERRCODE = '23514';
  END IF;
  IF NEW.estado = OLD.estado AND OLD.estado NOT IN ('PENDENTE', 'ENVIANDO') AND (NEW.*) IS DISTINCT FROM (OLD.*) THEN
    RAISE EXCEPTION 'ACESSO_PUBLICO_ENVIO_FINAL' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais101_envio_upd BEFORE UPDATE ON contrato_acesso_envios FOR EACH ROW EXECUTE FUNCTION kidmais101_envio_upd();

-- Encerramento automático: toda saída de AGUARDANDO_CLIENTE (aceite → CONCLUIDA; descarte/substituição → CANCELADA) e
-- todo cancelamento do contrato encerram a liberação ativa e cancelam o envio ainda não despachado. Roda dentro da
-- transação que já trava fechamento → contrato → fluxo (ordem do protocolo: liberação → envios).
CREATE FUNCTION kidmais101_encerrar_por_edicao() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog, pg_temp AS $$
DECLARE v_motivo text := CASE WHEN NEW.estado = 'CONCLUIDA' THEN 'ASSINADA' ELSE 'DESCARTADA' END;
BEGIN
  IF OLD.estado = 'AGUARDANDO_CLIENTE' AND NEW.estado IS DISTINCT FROM 'AGUARDANDO_CLIENTE' THEN
    UPDATE contrato_acesso_envios e SET estado = 'CANCELADO', motivo = v_motivo
      FROM contrato_liberacoes l WHERE l.id = e.liberacao_id AND l.versao_id = NEW.contrato_versao_id
       AND l.revogado_em IS NULL AND l.encerrada_em IS NULL AND e.estado = 'PENDENTE';
    UPDATE contrato_liberacoes SET encerrada_em = clock_timestamp(), motivo_encerramento = v_motivo
     WHERE versao_id = NEW.contrato_versao_id AND revogado_em IS NULL AND encerrada_em IS NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais101_encerrar_por_edicao AFTER UPDATE OF estado ON contrato_edicoes FOR EACH ROW EXECUTE FUNCTION kidmais101_encerrar_por_edicao();

CREATE FUNCTION kidmais101_encerrar_por_cancelamento() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.status = 'CANCELADO' AND OLD.status IS DISTINCT FROM 'CANCELADO' THEN
    UPDATE contrato_acesso_envios e SET estado = 'CANCELADO', motivo = 'CANCELADA'
      FROM contrato_liberacoes l WHERE l.id = e.liberacao_id AND l.contrato_id = NEW.id
       AND l.revogado_em IS NULL AND l.encerrada_em IS NULL AND e.estado = 'PENDENTE';
    UPDATE contrato_liberacoes SET encerrada_em = clock_timestamp(), motivo_encerramento = 'CANCELADA'
     WHERE contrato_id = NEW.id AND revogado_em IS NULL AND encerrada_em IS NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais101_encerrar_por_cancelamento AFTER UPDATE OF status ON contratos FOR EACH ROW EXECUTE FUNCTION kidmais101_encerrar_por_cancelamento();

-- Definições do próprio schema da 101 (contrato semântico do detector e do postcheck; lib/contratos/acesso-publico/
-- inventario-101.ts). search_path fixo na função: o deparse não depende da sessão e nada é reescrito por texto.
CREATE FUNCTION kidmais101_definicoes() RETURNS TABLE (tipo text, nome text, def text)
  LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  WITH t AS (
    SELECT c.oid, c.relname::text AS relname, c.relkind, c.relpersistence, c.relrowsecurity, c.relforcerowsecurity, c.relreplident
      FROM pg_catalog.pg_class c
     WHERE c.relnamespace = 'public'::regnamespace
       AND c.relname IN ('contrato_liberacoes', 'contrato_acesso_desafios', 'contrato_acesso_envios', 'contrato_acesso_eventos'))
  SELECT 'tabela'::text, t.relname, 'kind=' || t.relkind::text || ' persist=' || t.relpersistence::text || ' rls=' || t.relrowsecurity::text
      || ' force=' || t.relforcerowsecurity::text || ' replica=' || t.relreplident::text
    FROM t
  UNION ALL SELECT 'coluna', t.relname || '.' || a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod)
      || CASE WHEN a.attcollation <> 0 AND a.attcollation <> ty.typcollation THEN ' COLLATE ' || co.collname::text ELSE '' END
      || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END || coalesce(' DEFAULT ' || pg_catalog.pg_get_expr(ad.adbin, ad.adrelid), '')
    FROM t JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
    JOIN pg_catalog.pg_type ty ON ty.oid = a.atttypid
    LEFT JOIN pg_catalog.pg_collation co ON co.oid = a.attcollation
    LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = t.oid AND ad.adnum = a.attnum
  UNION ALL SELECT 'constraint', t.relname || '.' || k.conname, k.contype::text || ' ' || pg_catalog.pg_get_constraintdef(k.oid)
      || CASE WHEN k.convalidated THEN '' ELSE ' NAO_VALIDADA' END
    FROM t JOIN pg_catalog.pg_constraint k ON k.conrelid = t.oid WHERE k.contype <> 'n'
  UNION ALL SELECT 'indice', t.relname || '.' || x.relname, pg_catalog.pg_get_indexdef(i.indexrelid)
      || CASE WHEN i.indisvalid AND i.indisready THEN '' ELSE ' INVALIDO' END
    FROM t JOIN pg_catalog.pg_index i ON i.indrelid = t.oid JOIN pg_catalog.pg_class x ON x.oid = i.indexrelid
  UNION ALL SELECT 'gatilho', r.relname || '.' || g.tgname, pg_catalog.pg_get_triggerdef(g.oid) || ' [' || g.tgenabled::text || ']'
    FROM pg_catalog.pg_trigger g JOIN pg_catalog.pg_class r ON r.oid = g.tgrelid AND r.relnamespace = 'public'::regnamespace
   WHERE NOT g.tgisinternal AND (g.tgname LIKE 'kidmais101\_%' OR g.tgrelid IN (SELECT oid FROM t))
  UNION ALL SELECT 'regra', t.relname || '.' || w.rulename, pg_catalog.pg_get_ruledef(w.oid)
    FROM t JOIN pg_catalog.pg_rewrite w ON w.ev_class = t.oid
  UNION ALL SELECT 'politica', t.relname || '.' || po.polname, po.polcmd::text || ' permissiva=' || po.polpermissive::text
      || ' using=' || coalesce(pg_catalog.pg_get_expr(po.polqual, po.polrelid), '') || ' check=' || coalesce(pg_catalog.pg_get_expr(po.polwithcheck, po.polrelid), '')
    FROM t JOIN pg_catalog.pg_policy po ON po.polrelid = t.oid
  UNION ALL SELECT 'funcao', p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')', pg_catalog.md5(pg_catalog.regexp_replace(pg_catalog.replace(p.prosrc, pg_catalog.chr(13), ''), '^\s+|\s+$', '', 'g'))
      || ' ' || pg_catalog.pg_get_function_result(p.oid) || ' ' || l.lanname || ' ' || p.provolatile::text || ' secdef=' || p.prosecdef::text
      || ' strict=' || p.proisstrict::text || ' ' || coalesce(pg_catalog.array_to_string(p.proconfig, ','), '')
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'kidmais101\_%'
$$;

COMMENT ON TABLE contrato_liberacoes IS '101: liberações de versões ao cliente (geração); revogar = pessoa; encerrar = gatilho.';
COMMENT ON TABLE contrato_acesso_desafios IS '101: vínculo validação OTP → contrato → versão → liberação, conferido a cada uso do token v2.';
COMMENT ON TABLE contrato_acesso_envios IS '101: envio manual do link (reserva → claim → resultado); um em curso por liberação.';
COMMENT ON TABLE contrato_acesso_eventos IS '101: primeira abertura (CPF conferido) e primeira identidade comprovada; sem CPF, OTP ou token.';
COMMIT;
