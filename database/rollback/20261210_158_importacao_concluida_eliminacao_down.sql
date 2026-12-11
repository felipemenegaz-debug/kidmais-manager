-- Rollback 158 — devolve à 157 os corpos de kidmais_157_e_eliminacao e kidmais_157_eliminar_documento (cópia exata do
-- arquivo da 157, com CREATE OR REPLACE) e o CHECK ia_importacoes_eliminacao_check, e remove as duas funções da 158.
-- NÃO EXECUTAR sem autorização explícita (docs/OPERACAO_AGENTES.md).
--
-- Só passa antes da 1ª eliminação de importação concluída: a 157 não aceita importação concluída marcada, e a leitura
-- esvaziada não volta. Com eliminação de concluída feita, o caminho é corrigir para frente.
-- Eliminações da 157 (não concluídas) continuam válidas depois do rollback.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regprocedure('public.kidmais_158_importacao_concluida(text,uuid)') IS NULL
     OR to_regprocedure('public.kidmais_158_dados_eliminados(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Rollback 158: 158 ausente.';
  END IF;
END $$;
LOCK TABLE ia_importacoes, ia_eliminacoes IN ACCESS EXCLUSIVE MODE;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ia_importacoes i WHERE i.eliminado_em IS NOT NULL
               AND (i.status <> 'DESCARTADA' OR i.dados <> '{}'::jsonb
                    OR EXISTS (SELECT 1 FROM contrato_importacoes ci WHERE ci.importacao_id = i.id))) THEN
    RAISE EXCEPTION 'Rollback 158: há importação concluída eliminada; a leitura não volta. Corrigir para frente.';
  END IF;
END $$;

ALTER TABLE ia_importacoes
  DROP CONSTRAINT ia_importacoes_eliminacao_check,
  ADD CONSTRAINT ia_importacoes_eliminacao_check CHECK (
    (eliminado_em IS NULL AND eliminacao_id IS NULL)
    OR (eliminado_em IS NOT NULL AND eliminacao_id IS NOT NULL AND status = 'DESCARTADA' AND dados = '{}'::jsonb));

-- Corpos da 157, sem alteração.
CREATE OR REPLACE FUNCTION kidmais_157_e_eliminacao(tabela text, velho jsonb, novo jsonb) RETURNS boolean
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

CREATE OR REPLACE FUNCTION kidmais_157_eliminar_documento(empresa uuid, documento uuid, motivo text, escopo text, pedido_ref text, solicitado_por uuid)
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

DROP FUNCTION kidmais_158_dados_eliminados(jsonb);
DROP FUNCTION kidmais_158_importacao_concluida(text, uuid);

COMMIT;
