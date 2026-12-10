-- 158 — A leitura revisada da importação CONCLUÍDA também é eliminada (fatia A3 do plano A, vault "Importacao por IA em
-- production plano A 20261210", decisão de Felipe de 10/12/2026 depois da r3). NÃO APLICADA. Exige autorização explícita
-- (docs/OPERACAO_AGENTES.md). Exige a 157 (que exige 055c, 055d, 061 e 064).
--
-- A 157 elimina o PDF, a leitura do modelo e os trechos; da importação, só a NÃO concluída. A concluída (IMPORTADA ou com
-- vínculo da 061, também a DESCARTADA pela 064 depois do cancelamento) guarda em ia_importacoes.dados a leitura revisada
-- (extração com os trechos, campos revisados, decisão do cliente), e a guarda da 157 não deixava esvaziá-la.
-- Esta migration troca três corpos (mesmas assinaturas, mesmos donos e privilégios) e um CHECK:
--   * kidmais_157_e_eliminacao: no ramo ia_importacoes, a concluída aceita só esvaziar dados (fica apenas
--     dados->'substituicao', o registro do contrato cancelado que a 064 guarda, sem leitura), com o status IGUAL, versão + 1,
--     marca e atualizado_em; a não concluída segue a regra da 157 (dados = '{}' e DESCARTADA);
--   * kidmais_157_eliminar_documento: conta e esvazia também a concluída que ainda tem leitura, nos escopos LEITURA e TUDO
--     (a contagem entra em "importacoes" do registro);
--   * ia_importacoes_eliminacao_check: marcada ⇒ status DESCARTADA ou IMPORTADA e dados sem nada além de 'substituicao'
--     (a 064 ainda pode passar a IMPORTADA marcada a DESCARTADA, acrescentando a substituição);
--   * duas funções novas e puras, kidmais_158_importacao_concluida e kidmais_158_dados_eliminados (sentinelas da 158).
-- ia_importacoes.resultado (o registro do contrato que a tela lê), o PDF da concluída (D-IMP-2) e contrato_importacoes não
-- mudam. Nenhuma linha existente é alterada por esta migration: a rotina diária (A2) é quem elimina, pela função.
-- Rollback só vale antes da 1ª eliminação de importação concluída (o down recusa depois).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regprocedure('public.kidmais_158_importacao_concluida(text,uuid)') IS NOT NULL
     OR to_regprocedure('public.kidmais_158_dados_eliminados(jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION '158 já aplicada.';
  END IF;
  IF to_regclass('public.ia_eliminacoes') IS NULL
     OR to_regprocedure('public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)') IS NULL
     OR to_regprocedure('public.kidmais_157_e_eliminacao(text,jsonb,jsonb)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ia_importacoes'::regclass AND conname = 'ia_importacoes_eliminacao_check') THEN
    RAISE EXCEPTION '158 exige a 157.';
  END IF;
  IF (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_importacoes'::regclass AND tgname = 'ia_importacoes_055_guarda_trg')
       IS DISTINCT FROM 'public.kidmais_157_importacao_guarda()'::regprocedure THEN
    RAISE EXCEPTION '158: guarda da importação fora da 157.';
  END IF;
END $$;

-- 1. Concluída, por linha: IMPORTADA ou com vínculo da 061 (a mesma regra de kidmais_157_concluida, linha a linha).
CREATE FUNCTION kidmais_158_importacao_concluida(status text, importacao uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT status = 'IMPORTADA' OR EXISTS (SELECT 1 FROM public.contrato_importacoes ci WHERE ci.importacao_id = importacao)
$$;

-- O que sobra de dados depois da eliminação: só o registro da substituição da 064 (ids e o resultado do contrato
-- cancelado), nunca a leitura.
CREATE FUNCTION kidmais_158_dados_eliminados(dados jsonb) RETURNS jsonb
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN dados ? 'substituicao' THEN jsonb_build_object('substituicao', dados->'substituicao') ELSE '{}'::jsonb END
$$;

-- 2. A transição de eliminação: igual à 157, exceto o ramo ia_importacoes.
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
      IF (novo->>'versao')::integer IS DISTINCT FROM (velho->>'versao')::integer + 1 THEN RETURN false; END IF;
      IF public.kidmais_158_importacao_concluida(velho->>'status', (velho->>'id')::uuid) THEN
        -- 158: concluída esvazia só a leitura revisada; o status (IMPORTADA ou DESCARTADA da 064) não muda.
        IF novo->'dados' IS DISTINCT FROM public.kidmais_158_dados_eliminados(velho->'dados')
           OR novo->>'status' IS DISTINCT FROM velho->>'status' THEN
          RETURN false;
        END IF;
      ELSIF novo->'dados' IS DISTINCT FROM '{}'::jsonb OR novo->>'status' IS DISTINCT FROM 'DESCARTADA' THEN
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

-- 3. CHECK: a importação marcada pode ser a concluída (IMPORTADA, ou DESCARTADA pela 064) sem leitura.
ALTER TABLE ia_importacoes
  DROP CONSTRAINT ia_importacoes_eliminacao_check,
  ADD CONSTRAINT ia_importacoes_eliminacao_check CHECK (
    (eliminado_em IS NULL AND eliminacao_id IS NULL)
    OR (eliminado_em IS NOT NULL AND eliminacao_id IS NOT NULL AND status IN ('DESCARTADA', 'IMPORTADA')
        AND (dados - 'substituicao') = '{}'::jsonb));

-- 4. A função única de eliminação: igual à 157, e também esvazia a concluída que ainda tem leitura.
CREATE OR REPLACE FUNCTION kidmais_157_eliminar_documento(empresa uuid, documento uuid, motivo text, escopo text, pedido_ref text, solicitado_por uuid)
  RETURNS uuid
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  d public.ia_documentos%ROWTYPE;
  n_orig integer; n_extr integer; n_evid integer; n_imp integer;
  feito integer; feito_concluidas integer;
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
  -- Não concluída sem marca; e (158) concluída sem marca que ainda guarda leitura revisada.
  SELECT count(*) INTO n_imp FROM public.ia_importacoes i
   WHERE i.documento_id = d.id AND i.empresa_id = d.empresa_id AND i.eliminado_em IS NULL
     AND (NOT public.kidmais_158_importacao_concluida(i.status, i.id) OR (i.dados - 'substituicao') <> '{}'::jsonb);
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
   WHERE i.documento_id = d.id AND i.empresa_id = d.empresa_id AND i.eliminado_em IS NULL
     AND NOT public.kidmais_158_importacao_concluida(i.status, i.id);
  GET DIAGNOSTICS feito = ROW_COUNT;
  -- 158: a concluída perde só a leitura revisada; status e resultado ficam.
  UPDATE public.ia_importacoes i SET dados = public.kidmais_158_dados_eliminados(i.dados), versao = i.versao + 1, atualizado_em = agora,
         eliminado_em = agora, eliminacao_id = registro
   WHERE i.documento_id = d.id AND i.empresa_id = d.empresa_id AND i.eliminado_em IS NULL
     AND public.kidmais_158_importacao_concluida(i.status, i.id) AND (i.dados - 'substituicao') <> '{}'::jsonb;
  GET DIAGNOSTICS feito_concluidas = ROW_COUNT;
  IF feito + feito_concluidas <> n_imp THEN RAISE EXCEPTION 'Eliminação divergente em ia_importacoes (157).' USING ERRCODE = 'P0001'; END IF;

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

-- CREATE OR REPLACE mantém dono e privilégios da 157; o REVOKE repete o estado esperado (idempotente).
REVOKE ALL ON FUNCTION kidmais_157_eliminar_documento(uuid, uuid, text, text, text, uuid) FROM PUBLIC;

COMMIT;
