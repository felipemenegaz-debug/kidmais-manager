-- 157 — Eliminação controlada dos documentos da importação de contratos por IA (fatia A1 do plano A, vault
-- "Importacao por IA em production plano A 20261210"). NÃO APLICADA. Exige autorização explícita (docs/OPERACAO_AGENTES.md).
-- Exige 055c, 055d, 061 e 064. Independe da 118 (não a referencia): aplica antes ou depois dela.
--
-- Hoje as tabelas da 055c/055d recusam UPDATE/DELETE: um PDF de contrato enviado para leitura fica no banco para sempre.
-- Esta migration abre UMA transição, só pela função kidmais_157_eliminar_documento:
--   * ia_documento_originais: conteudo → NULL e nome_original → 'eliminado' (o nome costuma trazer o do cliente);
--   * ia_extracoes: resultado → NULL;
--   * ia_evidencias: linhas apagadas (nada aponta para elas; a contagem fica no registro);
--   * ia_importacoes NÃO concluídas (sem vínculo da 061 e não IMPORTADA): dados → '{}', status → DESCARTADA;
--   * ia_documentos: só a marca (escopo TUDO).
-- Fica o esqueleto (ids, empresa, tamanho, sha256, datas, quem enviou), que prova que o documento existiu e foi eliminado.
-- Importação concluída: ia_importacoes.resultado (o registro do contrato que a tela lê) e contrato_importacoes(_financeiro)
-- nunca mudam; o PDF dela só sai a PEDIDO (D-IMP-2: fica com o contrato). Toda eliminação gera uma linha imutável em
-- ia_eliminacoes. O sha256 passa a ser único só entre os originais não eliminados: reenviar um arquivo eliminado abre um
-- documento novo. Documento eliminado não recebe original, leitura nem importação nova.
-- As guardas aceitam a mudança só se (a) a configuração de transação kidmais.eliminacao_157 traz o id do registro, (b) a
-- linha aponta (FK composta) para esse registro do mesmo documento e empresa, criado nesta transação (id da transação
-- gravado nele e data não anterior ao início dela: o xid sozinho pode repetir depois de dump/restore), com a marca igual
-- à data dele e, para original e documento, de escopo TUDO, (c) o motivo do registro ainda vale no momento da mudança
-- (retenção só em não concluída; retenção da leitura só em concluída), pelo que já estava commitado ou feito antes na
-- própria transação, sem trava: pelo SQL manual, esvaziar só o original e confirmar a importação depois, ou uma
-- confirmação ainda não commitada, escapam; pela função não, porque ela trava e confere tudo — e (d) a mudança só
-- esvazia: todo o resto = OLD. Todo registro, inserido pela função ou à mão, passa pelas mesmas regras de produto
-- (gatilho de inserção de ia_eliminacoes). As contagens do registro só são conferidas pela função: um registro inserido à
-- mão garante o rastro e as regras de produto, não que a eliminação tenha sido completa.
-- Fora disso, mensagens e regras da 055c/055d/064 seguem iguais. Nenhuma linha existente é alterada por esta migration.
-- Antes de aplicar: publicar o código com ia_eliminacoes no inventário da exportação (lib/exportacao/entidades.ts), senão
-- a exportação completa recusa por tabela não classificada.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.ia_eliminacoes') IS NOT NULL OR to_regprocedure('public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION '157 já aplicada.';
  END IF;
  IF to_regclass('public.ia_documentos') IS NULL OR to_regclass('public.ia_documento_originais') IS NULL
     OR to_regclass('public.ia_extracoes') IS NULL OR to_regclass('public.ia_evidencias') IS NULL THEN
    RAISE EXCEPTION '157 exige a 055c.';
  END IF;
  IF to_regclass('public.ia_importacoes') IS NULL THEN RAISE EXCEPTION '157 exige a 055d.'; END IF;
  IF to_regclass('public.contrato_importacoes') IS NULL THEN RAISE EXCEPTION '157 exige a 061.'; END IF;
  IF to_regprocedure('public.kidmais_064_importacao_guarda()') IS NULL THEN RAISE EXCEPTION '157 exige a 064.'; END IF;
  -- Os gatilhos reapontados aqui precisam estar nas funções esperadas (055c/055a/064), como a 064 conferia.
  IF (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_documentos'::regclass AND tgname = 'ia_documentos_055_guarda_trg')
       IS DISTINCT FROM 'public.kidmais_055_documento_guarda()'::regprocedure
     OR (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_documento_originais'::regclass AND tgname = 'ia_documento_originais_055_imutavel_trg')
       IS DISTINCT FROM 'public.kidmais_055_somente_insercao()'::regprocedure
     OR (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_extracoes'::regclass AND tgname = 'ia_extracoes_055_imutavel_trg')
       IS DISTINCT FROM 'public.kidmais_055_somente_insercao()'::regprocedure
     OR (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_evidencias'::regclass AND tgname = 'ia_evidencias_055_imutavel_trg')
       IS DISTINCT FROM 'public.kidmais_055_somente_insercao()'::regprocedure
     OR (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_importacoes'::regclass AND tgname = 'ia_importacoes_055_guarda_trg')
       IS DISTINCT FROM 'public.kidmais_064_importacao_guarda()'::regprocedure THEN
    RAISE EXCEPTION '157: gatilhos de guarda da 055c/055d/064 divergentes.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ia_documento_originais'::regclass AND conname = 'ia_documento_originais_hash_uk')
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE contype = 'f' AND confrelid = 'public.ia_documento_originais'::regclass
                  AND conindid = (SELECT conindid FROM pg_constraint WHERE conrelid = 'public.ia_documento_originais'::regclass AND conname = 'ia_documento_originais_hash_uk')) THEN
    RAISE EXCEPTION '157: unicidade do hash da 055c ausente ou usada por chave estrangeira.';
  END IF;
END $$;

-- 1. Registro das eliminações (imutável). Sem conteúdo, sem nome de arquivo.
CREATE TABLE ia_eliminacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  documento_id uuid NOT NULL,
  motivo varchar(32) NOT NULL CHECK (motivo IN ('RETENCAO_NAO_CONCLUIDA', 'RETENCAO_LEITURA_CONCLUIDA', 'PEDIDO')),
  escopo varchar(8) NOT NULL CHECK (escopo IN ('TUDO', 'LEITURA')),
  pedido_ref varchar(120),
  solicitado_por uuid REFERENCES usuarios_administrativos(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  executado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  transacao xid8 NOT NULL DEFAULT pg_current_xact_id(),
  originais integer NOT NULL CHECK (originais >= 0),
  extracoes integer NOT NULL CHECK (extracoes >= 0),
  evidencias integer NOT NULL CHECK (evidencias >= 0),
  importacoes integer NOT NULL CHECK (importacoes >= 0),
  CONSTRAINT ia_eliminacoes_documento_fk FOREIGN KEY (documento_id, empresa_id)
    REFERENCES ia_documentos (id, empresa_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ia_eliminacoes_alvo_uk UNIQUE (id, documento_id, empresa_id),
  CONSTRAINT ia_eliminacoes_combinacao_check CHECK (
    (motivo = 'RETENCAO_NAO_CONCLUIDA' AND escopo = 'TUDO') OR (motivo = 'RETENCAO_LEITURA_CONCLUIDA' AND escopo = 'LEITURA') OR motivo = 'PEDIDO'),
  CONSTRAINT ia_eliminacoes_pedido_check CHECK (
    (motivo = 'PEDIDO') = (pedido_ref IS NOT NULL) AND (pedido_ref IS NULL OR length(btrim(pedido_ref)) BETWEEN 3 AND 120))
);
CREATE INDEX ia_eliminacoes_documento_idx ON ia_eliminacoes (empresa_id, documento_id, executado_em DESC);

CREATE FUNCTION kidmais_157_registro_imutavel() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'ia_eliminacoes é somente inserção (157).' USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER ia_eliminacoes_157_imutavel_trg BEFORE UPDATE OR DELETE ON ia_eliminacoes
  FOR EACH ROW EXECUTE FUNCTION kidmais_157_registro_imutavel();
CREATE TRIGGER ia_eliminacoes_157_truncate_trg BEFORE TRUNCATE ON ia_eliminacoes
  FOR EACH STATEMENT EXECUTE FUNCTION kidmais_157_registro_imutavel();

-- 2. Colunas de eliminação e CHECKs relaxados só para o estado eliminado.
ALTER TABLE ia_documentos
  ADD COLUMN eliminado_em timestamptz,
  ADD COLUMN eliminacao_id uuid,
  ADD CONSTRAINT ia_documentos_eliminacao_fk FOREIGN KEY (eliminacao_id, id, empresa_id)
    REFERENCES ia_eliminacoes (id, documento_id, empresa_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT ia_documentos_eliminacao_check CHECK ((eliminado_em IS NULL) = (eliminacao_id IS NULL));

ALTER TABLE ia_documento_originais
  ADD COLUMN eliminado_em timestamptz,
  ADD COLUMN eliminacao_id uuid,
  ALTER COLUMN conteudo DROP NOT NULL,
  DROP CONSTRAINT ia_documento_originais_tamanho_check,
  DROP CONSTRAINT ia_documento_originais_hash_check,
  DROP CONSTRAINT ia_documento_originais_hash_uk,
  ADD CONSTRAINT ia_documento_originais_eliminacao_fk FOREIGN KEY (eliminacao_id, documento_id, empresa_id)
    REFERENCES ia_eliminacoes (id, documento_id, empresa_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT ia_documento_originais_eliminacao_check CHECK ((eliminado_em IS NULL) = (eliminacao_id IS NULL)),
  -- Vivo: bytes presentes e conferidos pelo banco, como na 055c. Eliminado: sem bytes e sem nome; tamanho e hash ficam.
  ADD CONSTRAINT ia_documento_originais_conteudo_check CHECK (
    (eliminado_em IS NULL AND conteudo IS NOT NULL) OR (eliminado_em IS NOT NULL AND conteudo IS NULL AND nome_original = 'eliminado')),
  ADD CONSTRAINT ia_documento_originais_tamanho_check CHECK (
    tamanho_bytes > 0 AND tamanho_bytes <= 26214400 AND (eliminado_em IS NOT NULL OR tamanho_bytes = octet_length(conteudo))),
  ADD CONSTRAINT ia_documento_originais_hash_check CHECK (
    sha256 ~ '^[0-9a-f]{64}$' AND (eliminado_em IS NOT NULL OR sha256 = encode(sha256(conteudo), 'hex')));
-- O mesmo arquivo na mesma empresa continua reaproveitando o documento vivo; depois de eliminado, abre um novo.
CREATE UNIQUE INDEX ia_documento_originais_hash_vivo_uk ON ia_documento_originais (empresa_id, sha256) WHERE eliminado_em IS NULL;

ALTER TABLE ia_extracoes
  ADD COLUMN eliminado_em timestamptz,
  ADD COLUMN eliminacao_id uuid,
  ADD CONSTRAINT ia_extracoes_eliminacao_fk FOREIGN KEY (eliminacao_id, documento_id, empresa_id)
    REFERENCES ia_eliminacoes (id, documento_id, empresa_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT ia_extracoes_eliminacao_check CHECK (
    (eliminado_em IS NULL AND eliminacao_id IS NULL) OR (eliminado_em IS NOT NULL AND eliminacao_id IS NOT NULL AND resultado IS NULL));

ALTER TABLE ia_importacoes
  ADD COLUMN eliminado_em timestamptz,
  ADD COLUMN eliminacao_id uuid,
  ADD CONSTRAINT ia_importacoes_eliminacao_fk FOREIGN KEY (eliminacao_id, documento_id, empresa_id)
    REFERENCES ia_eliminacoes (id, documento_id, empresa_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT ia_importacoes_eliminacao_check CHECK (
    (eliminado_em IS NULL AND eliminacao_id IS NULL)
    OR (eliminado_em IS NOT NULL AND eliminacao_id IS NOT NULL AND status = 'DESCARTADA' AND dados = '{}'::jsonb));

-- 3. Regras de produto em qualquer registro, inserido pela função ou à mão: o gatilho de inserção de ia_eliminacoes
--    confere o alvo com as mesmas recusas da função; a data do registro é sempre a do relógio e a transação, a corrente.
-- Concluída = alguma importação IMPORTADA ou com vínculo da 061 (também a DESCARTADA pela 064 depois do cancelamento).
CREATE FUNCTION kidmais_157_concluida(empresa uuid, documento uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.ia_importacoes i WHERE i.documento_id = documento AND i.empresa_id = empresa
                   AND (i.status = 'IMPORTADA' OR EXISTS (SELECT 1 FROM public.contrato_importacoes ci WHERE ci.importacao_id = i.id)))
$$;

CREATE FUNCTION kidmais_157_conferir_alvo(empresa uuid, documento uuid, motivo text) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  d record;
BEGIN
  SELECT x.id, x.status, x.enviado_em INTO d FROM public.ia_documentos x WHERE x.id = documento AND x.empresa_id = empresa;
  IF d.id IS NULL THEN
    RAISE EXCEPTION 'Documento não encontrado nesta empresa (157).' USING ERRCODE = 'P0002';
  END IF;
  -- Leitura recente ainda pode estar em andamento: só documento RECEBIDO parado há mais de 1 dia.
  IF d.status = 'RECEBIDO' AND d.enviado_em > clock_timestamp() - interval '1 day' THEN
    RAISE EXCEPTION 'Leitura em andamento: documento ainda não pode ser eliminado (157).' USING ERRCODE = 'P0001';
  END IF;
  IF public.kidmais_157_concluida(empresa, documento) THEN
    IF motivo = 'RETENCAO_NAO_CONCLUIDA' THEN
      RAISE EXCEPTION 'Importação concluída: o original fica com o contrato; só a pedido (157).' USING ERRCODE = 'P0001';
    END IF;
  ELSIF motivo = 'RETENCAO_LEITURA_CONCLUIDA' THEN
    RAISE EXCEPTION 'Retenção da leitura vale só para importação concluída (157).' USING ERRCODE = 'P0001';
  END IF;
  -- A retenção não esvazia uma revisão em uso (mexida há menos de 1 dia); o pedido sim.
  IF motivo <> 'PEDIDO' AND EXISTS (SELECT 1 FROM public.ia_importacoes i WHERE i.documento_id = documento AND i.empresa_id = empresa
       AND i.status = 'EM_REVISAO' AND i.eliminado_em IS NULL AND i.atualizado_em > clock_timestamp() - interval '1 day') THEN
    RAISE EXCEPTION 'Importação em revisão: a retenção ainda não pode eliminar este documento (157).' USING ERRCODE = 'P0001';
  END IF;
END $$;

CREATE FUNCTION kidmais_157_registro_novo() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.kidmais_157_conferir_alvo(NEW.empresa_id, NEW.documento_id, NEW.motivo);
  NEW.executado_em := clock_timestamp();
  NEW.transacao := pg_current_xact_id();
  RETURN NEW;
END $$;
CREATE TRIGGER ia_eliminacoes_157_insercao_trg BEFORE INSERT ON ia_eliminacoes
  FOR EACH ROW EXECUTE FUNCTION kidmais_157_registro_novo();

-- 4. A transição de eliminação. Verdadeira só com um registro criado NESTA transação (o id da transação gravado nele é o
--    corrente; um registro commitado por outra transação não serve), do mesmo documento e empresa, com a marca igual à
--    data do registro, para original e documento de escopo TUDO, e com o motivo ainda válido agora (uma importação
--    confirmada depois do registro de retenção impede esvaziar); e com a linha mudando apenas nos campos que esvaziam
--    (todo o resto igual a OLD). Linha eliminada não muda mais.
CREATE FUNCTION kidmais_157_registro_da_transacao(empresa uuid, documento uuid, eliminacao uuid, marca timestamptz, so_tudo boolean)
  RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT eliminacao IS NOT NULL
     AND nullif(current_setting('kidmais.eliminacao_157', true), '') = eliminacao::text
     AND EXISTS (SELECT 1 FROM public.ia_eliminacoes r
                  WHERE r.id = eliminacao AND r.empresa_id = empresa AND r.documento_id = documento
                    AND r.transacao = pg_current_xact_id() AND r.executado_em = marca
                    AND r.executado_em >= transaction_timestamp()
                    AND (NOT so_tudo OR r.escopo = 'TUDO')
                    AND CASE r.motivo WHEN 'PEDIDO' THEN true
                                      WHEN 'RETENCAO_NAO_CONCLUIDA' THEN NOT public.kidmais_157_concluida(empresa, documento)
                                      ELSE public.kidmais_157_concluida(empresa, documento) END)
$$;

CREATE FUNCTION kidmais_157_e_eliminacao(tabela text, velho jsonb, novo jsonb) RETURNS boolean
  LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  livres text[];
  documento uuid;
BEGIN
  IF velho->>'eliminado_em' IS NOT NULL OR novo->>'eliminado_em' IS NULL OR novo->>'eliminacao_id' IS NULL THEN
    RETURN false;
  END IF;
  CASE tabela
    WHEN 'ia_documentos' THEN
      livres := ARRAY['eliminado_em', 'eliminacao_id', 'atualizado_em'];
      documento := (velho->>'id')::uuid;
    WHEN 'ia_documento_originais' THEN
      IF novo->'conteudo' IS DISTINCT FROM 'null'::jsonb OR novo->>'nome_original' IS DISTINCT FROM 'eliminado' THEN RETURN false; END IF;
      livres := ARRAY['eliminado_em', 'eliminacao_id', 'conteudo', 'nome_original'];
      documento := (velho->>'documento_id')::uuid;
    WHEN 'ia_extracoes' THEN
      IF novo->'resultado' IS DISTINCT FROM 'null'::jsonb THEN RETURN false; END IF;
      livres := ARRAY['eliminado_em', 'eliminacao_id', 'resultado'];
      documento := (velho->>'documento_id')::uuid;
    WHEN 'ia_importacoes' THEN
      -- Só a importação NÃO concluída: nunca a IMPORTADA nem a que tem vínculo da 061 (registro do contrato).
      IF velho->>'status' = 'IMPORTADA'
         OR EXISTS (SELECT 1 FROM public.contrato_importacoes ci WHERE ci.importacao_id = (velho->>'id')::uuid)
         OR novo->'dados' IS DISTINCT FROM '{}'::jsonb OR novo->>'status' IS DISTINCT FROM 'DESCARTADA'
         OR (novo->>'versao')::integer IS DISTINCT FROM (velho->>'versao')::integer + 1 THEN
        RETURN false;
      END IF;
      livres := ARRAY['eliminado_em', 'eliminacao_id', 'dados', 'status', 'versao', 'atualizado_em'];
      documento := (velho->>'documento_id')::uuid;
    ELSE
      RETURN false;
  END CASE;
  IF (velho - livres) IS DISTINCT FROM (novo - livres) THEN RETURN false; END IF;
  RETURN public.kidmais_157_registro_da_transacao((velho->>'empresa_id')::uuid, documento, (novo->>'eliminacao_id')::uuid,
           (novo->>'eliminado_em')::timestamptz, tabela IN ('ia_documentos', 'ia_documento_originais'));
END $$;

-- Marca de eliminação nunca muda fora da transição acima (nem é posta, nem é tirada).
CREATE FUNCTION kidmais_157_marca_intacta(velho jsonb, novo jsonb) RETURNS boolean
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT velho->'eliminado_em' IS NOT DISTINCT FROM novo->'eliminado_em' AND velho->'eliminacao_id' IS NOT DISTINCT FROM novo->'eliminacao_id'
$$;

-- 5. Guardas substitutas. Primeiro o ramo da eliminação; depois o corpo da 055c/055a/064, igual.
CREATE FUNCTION kidmais_157_documento_guarda() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND public.kidmais_157_e_eliminacao(TG_TABLE_NAME, to_jsonb(OLD), to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ia_documentos não é apagado.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT public.kidmais_157_marca_intacta(to_jsonb(OLD), to_jsonb(NEW)) THEN
    RAISE EXCEPTION 'Eliminação só pela função da 157.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.id <> OLD.id OR NEW.empresa_id <> OLD.empresa_id OR NEW.enviado_por <> OLD.enviado_por OR NEW.enviado_em <> OLD.enviado_em THEN
    RAISE EXCEPTION 'Identidade do documento é imutável.' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.status <> 'RECEBIDO' AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'Estado final do documento não muda.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

-- Original: o PDF (até 25 MB) nunca vira JSON. A comparação usa cópias da linha sem o conteúdo; o NEW sem conteúdo é
-- exigido antes, e o OLD perde o conteúdo só na cópia.
CREATE FUNCTION kidmais_157_original_guarda() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  velho public.ia_documento_originais;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.conteudo IS NULL THEN
    velho := OLD;
    velho.conteudo := NULL;
    IF public.kidmais_157_e_eliminacao(TG_TABLE_NAME, to_jsonb(velho), to_jsonb(NEW)) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION '% é somente inserção.', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;

CREATE FUNCTION kidmais_157_somente_insercao() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND public.kidmais_157_e_eliminacao(TG_TABLE_NAME, to_jsonb(OLD), to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;
  -- Evidência sai só junto da extração dela, já marcada pelo registro desta transação.
  IF TG_OP = 'DELETE' AND TG_TABLE_NAME = 'ia_evidencias' AND EXISTS (
       SELECT 1 FROM public.ia_extracoes x
        WHERE x.id = (to_jsonb(OLD)->>'extracao_id')::uuid AND x.empresa_id = (to_jsonb(OLD)->>'empresa_id')::uuid
          AND x.eliminacao_id IS NOT NULL
          AND public.kidmais_157_registro_da_transacao(x.empresa_id, x.documento_id, x.eliminacao_id, x.eliminado_em, false)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% é somente inserção.', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;

CREATE FUNCTION kidmais_157_importacao_guarda() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND public.kidmais_157_e_eliminacao(TG_TABLE_NAME, to_jsonb(OLD), to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ia_importacoes não é apagada.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT public.kidmais_157_marca_intacta(to_jsonb(OLD), to_jsonb(NEW)) THEN
    RAISE EXCEPTION 'Eliminação só pela função da 157.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.id <> OLD.id OR NEW.empresa_id <> OLD.empresa_id OR NEW.documento_id <> OLD.documento_id
     OR NEW.extracao_id <> OLD.extracao_id OR NEW.criado_por <> OLD.criado_por THEN
    RAISE EXCEPTION 'Identidade da importação é imutável.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.versao <= OLD.versao THEN
    RAISE EXCEPTION 'Versão da importação só avança.' USING ERRCODE = 'P0001';
  END IF;
  -- 064: a única saída de IMPORTADA é DESCARTADA, e só com o contrato integrado cancelado
  -- (libera o documento para uma nova importação; o vínculo histórico da 061 não muda).
  IF OLD.status = 'IMPORTADA' THEN
    IF NEW.status = 'DESCARTADA' AND public.kidmais064_contrato_cancelado(OLD.id) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Importação encerrada não muda.' USING ERRCODE = 'P0001';
  END IF;
  -- Estados terminais: só EM_REVISAO muda, e só para EM_REVISAO, IMPORTADA ou DESCARTADA.
  IF OLD.status <> 'EM_REVISAO' THEN
    RAISE EXCEPTION 'Importação encerrada não muda.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

-- Documento eliminado (escopo TUDO) não recebe original, leitura nem importação nova; linha nova nunca nasce eliminada.
-- A linha do documento é travada (FOR KEY SHARE): uma eliminação em curso (FOR UPDATE) termina antes, e a marca lida já
-- é a confirmada. Sem to_jsonb da linha nova: o original traz o PDF.
CREATE FUNCTION kidmais_157_documento_vivo() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  marca timestamptz;
BEGIN
  IF NEW.eliminado_em IS NOT NULL OR NEW.eliminacao_id IS NOT NULL THEN
    RAISE EXCEPTION 'Linha nova não nasce eliminada (157).' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'ia_documentos' THEN
    RETURN NEW;
  END IF;
  SELECT d.eliminado_em INTO marca FROM public.ia_documentos d
   WHERE d.id = NEW.documento_id AND d.empresa_id = NEW.empresa_id FOR KEY SHARE;
  IF marca IS NOT NULL THEN
    RAISE EXCEPTION 'Documento eliminado não recebe % (157).', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

-- Evidência nova só em leitura viva (mesma trava do documento): a eliminação apaga as evidências de todas as leituras.
CREATE FUNCTION kidmais_157_evidencia_viva() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  documento uuid;
  marca timestamptz;
BEGIN
  SELECT x.documento_id INTO documento FROM public.ia_extracoes x WHERE x.id = NEW.extracao_id AND x.empresa_id = NEW.empresa_id;
  IF documento IS NULL THEN
    RETURN NEW;  -- a FK da 055c recusa
  END IF;
  PERFORM 1 FROM public.ia_documentos d WHERE d.id = documento AND d.empresa_id = NEW.empresa_id FOR KEY SHARE;
  SELECT x.eliminado_em INTO marca FROM public.ia_extracoes x WHERE x.id = NEW.extracao_id AND x.empresa_id = NEW.empresa_id;
  IF marca IS NOT NULL THEN
    RAISE EXCEPTION 'Leitura eliminada não recebe ia_evidencias (157).' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER ia_documentos_055_guarda_trg BEFORE UPDATE OR DELETE ON ia_documentos
  FOR EACH ROW EXECUTE FUNCTION kidmais_157_documento_guarda();
CREATE OR REPLACE TRIGGER ia_documento_originais_055_imutavel_trg BEFORE UPDATE OR DELETE ON ia_documento_originais
  FOR EACH ROW EXECUTE FUNCTION kidmais_157_original_guarda();
CREATE OR REPLACE TRIGGER ia_extracoes_055_imutavel_trg BEFORE UPDATE OR DELETE ON ia_extracoes
  FOR EACH ROW EXECUTE FUNCTION kidmais_157_somente_insercao();
CREATE OR REPLACE TRIGGER ia_evidencias_055_imutavel_trg BEFORE UPDATE OR DELETE ON ia_evidencias
  FOR EACH ROW EXECUTE FUNCTION kidmais_157_somente_insercao();
CREATE OR REPLACE TRIGGER ia_importacoes_055_guarda_trg BEFORE UPDATE OR DELETE ON ia_importacoes
  FOR EACH ROW EXECUTE FUNCTION kidmais_157_importacao_guarda();
CREATE TRIGGER ia_documentos_157_nasce_vivo_trg BEFORE INSERT ON ia_documentos
  FOR EACH ROW EXECUTE FUNCTION kidmais_157_documento_vivo();
CREATE TRIGGER ia_documento_originais_157_vivo_trg BEFORE INSERT ON ia_documento_originais
  FOR EACH ROW EXECUTE FUNCTION kidmais_157_documento_vivo();
CREATE TRIGGER ia_extracoes_157_vivo_trg BEFORE INSERT ON ia_extracoes
  FOR EACH ROW EXECUTE FUNCTION kidmais_157_documento_vivo();
CREATE TRIGGER ia_importacoes_157_vivo_trg BEFORE INSERT ON ia_importacoes
  FOR EACH ROW EXECUTE FUNCTION kidmais_157_documento_vivo();
CREATE TRIGGER ia_evidencias_157_viva_trg BEFORE INSERT ON ia_evidencias
  FOR EACH ROW EXECUTE FUNCTION kidmais_157_evidencia_viva();

-- 6. A função única de eliminação. Devolve o id do registro, ou NULL quando não havia nada a eliminar (repetição).
--    motivo/escopo: RETENCAO_NAO_CONCLUIDA+TUDO (rotina, importação não concluída), RETENCAO_LEITURA_CONCLUIDA+LEITURA
--    (rotina, concluída: só a leitura do modelo; o PDF fica com o contrato) e PEDIDO+(TUDO|LEITURA) com referência.
--    Uma confirmação de importação concorrente aborta tudo, com "Eliminação divergente" ou, se commitar logo depois da
--    conferência do alvo, com "<tabela> é somente inserção" (o motivo deixou de valer): conferir o alvo e tentar de novo.
CREATE FUNCTION kidmais_157_eliminar_documento(empresa uuid, documento uuid, motivo text, escopo text, pedido_ref text, solicitado_por uuid)
  RETURNS uuid
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  d public.ia_documentos%ROWTYPE;
  n_orig integer; n_extr integer; n_evid integer; n_imp integer;
  feito integer;
  registro uuid;
  agora timestamptz;
BEGIN
  IF empresa IS NULL OR documento IS NULL THEN
    RAISE EXCEPTION 'Empresa e documento são obrigatórios (157).' USING ERRCODE = '22023';
  END IF;
  IF ((motivo = 'RETENCAO_NAO_CONCLUIDA' AND escopo = 'TUDO') OR (motivo = 'RETENCAO_LEITURA_CONCLUIDA' AND escopo = 'LEITURA')
      OR (motivo = 'PEDIDO' AND escopo IN ('TUDO', 'LEITURA'))) IS NOT TRUE THEN
    RAISE EXCEPTION 'Motivo e escopo inválidos (157): % / %.', motivo, escopo USING ERRCODE = '22023';
  END IF;
  IF (motivo = 'PEDIDO') <> (pedido_ref IS NOT NULL AND length(btrim(pedido_ref)) BETWEEN 3 AND 120) THEN
    RAISE EXCEPTION 'Pedido exige referência (3 a 120 caracteres), e só o pedido a tem (157).' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO d FROM public.ia_documentos WHERE id = documento AND empresa_id = empresa FOR UPDATE;
  IF d.id IS NULL THEN
    RAISE EXCEPTION 'Documento não encontrado nesta empresa (157).' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.kidmais_157_conferir_alvo(d.empresa_id, d.id, motivo);

  -- Contagem do que falta eliminar (o já eliminado não conta de novo).
  SELECT count(*) INTO n_orig FROM public.ia_documento_originais o
   WHERE escopo = 'TUDO' AND o.documento_id = d.id AND o.empresa_id = d.empresa_id AND o.eliminado_em IS NULL;
  SELECT count(*) INTO n_extr FROM public.ia_extracoes x
   WHERE x.documento_id = d.id AND x.empresa_id = d.empresa_id AND x.eliminado_em IS NULL;
  SELECT count(*) INTO n_evid FROM public.ia_evidencias v JOIN public.ia_extracoes x ON x.id = v.extracao_id AND x.empresa_id = v.empresa_id
   WHERE x.documento_id = d.id AND x.empresa_id = d.empresa_id;
  SELECT count(*) INTO n_imp FROM public.ia_importacoes i
   WHERE i.documento_id = d.id AND i.empresa_id = d.empresa_id AND i.eliminado_em IS NULL AND i.status <> 'IMPORTADA'
     AND NOT EXISTS (SELECT 1 FROM public.contrato_importacoes ci WHERE ci.importacao_id = i.id);
  IF n_orig + n_extr + n_evid + n_imp = 0 AND (escopo = 'LEITURA' OR d.eliminado_em IS NOT NULL) THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.ia_eliminacoes (empresa_id, documento_id, motivo, escopo, pedido_ref, solicitado_por, originais, extracoes, evidencias, importacoes)
  VALUES (d.empresa_id, d.id, motivo, escopo, CASE WHEN motivo = 'PEDIDO' THEN btrim(pedido_ref) END, solicitado_por,
          n_orig, n_extr, n_evid, n_imp)
  RETURNING id, executado_em INTO registro, agora;
  PERFORM set_config('kidmais.eliminacao_157', registro::text, true);

  UPDATE public.ia_extracoes SET resultado = NULL, eliminado_em = agora, eliminacao_id = registro
   WHERE documento_id = d.id AND empresa_id = d.empresa_id AND eliminado_em IS NULL;
  GET DIAGNOSTICS feito = ROW_COUNT;
  IF feito <> n_extr THEN RAISE EXCEPTION 'Eliminação divergente em ia_extracoes (157).' USING ERRCODE = 'P0001'; END IF;

  DELETE FROM public.ia_evidencias v USING public.ia_extracoes x
   WHERE x.id = v.extracao_id AND x.empresa_id = v.empresa_id AND x.documento_id = d.id AND x.empresa_id = d.empresa_id;
  GET DIAGNOSTICS feito = ROW_COUNT;
  IF feito <> n_evid THEN RAISE EXCEPTION 'Eliminação divergente em ia_evidencias (157).' USING ERRCODE = 'P0001'; END IF;

  UPDATE public.ia_importacoes i SET dados = '{}'::jsonb, status = 'DESCARTADA', versao = i.versao + 1, atualizado_em = agora,
         eliminado_em = agora, eliminacao_id = registro
   WHERE i.documento_id = d.id AND i.empresa_id = d.empresa_id AND i.eliminado_em IS NULL AND i.status <> 'IMPORTADA'
     AND NOT EXISTS (SELECT 1 FROM public.contrato_importacoes ci WHERE ci.importacao_id = i.id);
  GET DIAGNOSTICS feito = ROW_COUNT;
  IF feito <> n_imp THEN RAISE EXCEPTION 'Eliminação divergente em ia_importacoes (157).' USING ERRCODE = 'P0001'; END IF;

  IF escopo = 'TUDO' THEN
    UPDATE public.ia_documento_originais SET conteudo = NULL, nome_original = 'eliminado', eliminado_em = agora, eliminacao_id = registro
     WHERE documento_id = d.id AND empresa_id = d.empresa_id AND eliminado_em IS NULL;
    GET DIAGNOSTICS feito = ROW_COUNT;
    IF feito <> n_orig THEN RAISE EXCEPTION 'Eliminação divergente em ia_documento_originais (157).' USING ERRCODE = 'P0001'; END IF;
    IF d.eliminado_em IS NULL THEN
      UPDATE public.ia_documentos SET eliminado_em = agora, eliminacao_id = registro, atualizado_em = agora
       WHERE id = d.id AND empresa_id = d.empresa_id;
    END IF;
  END IF;

  PERFORM set_config('kidmais.eliminacao_157', '', true);
  RETURN registro;
END $$;

REVOKE ALL ON FUNCTION kidmais_157_eliminar_documento(uuid, uuid, text, text, text, uuid) FROM PUBLIC;

COMMIT;
