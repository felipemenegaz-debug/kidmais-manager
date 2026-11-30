-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 137: áudio do cliente no WhatsApp vira texto (Wall-e A1)
-- Arquivo: 20261129_137_whatsapp_audio_transcrito.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Fatia "Wall-e A1 — áudio vira texto" (29/11/2026). 137 conferida livre em origin/staging (maior = 136). Exige a 060.
--
-- O que muda (só acréscimo em whatsapp_atendimento_mensagens; nenhuma regra nem coluna da 060, 081 ou 082 é tocada):
--   entrada_midia_tipo  'AUDIO' quando a ENTRADA chegou como áudio (só o tipo; o áudio nunca é gravado);
--   entrada_midia_id    id da mídia na Meta (1 a 512 caracteres), só enquanto a entrada espera na fila (PENDENTE). O
--                       processador o consome ao reservar a entrada; o gatilho abaixo o apaga em qualquer outro estado;
--   texto_origem        'TRANSCRICAO_AUDIO' quando o texto da entrada veio da transcrição do áudio (exige texto).
-- O áudio em si nunca é gravado: nem aqui, nem em disco.
-- Restrições: mídia só em ENTRADA; o id exige o tipo; texto_origem exige texto não nulo.
-- Gatilho kidmais_137_midia_so_pendente (BEFORE INSERT OR UPDATE, por linha, só quando há id e o estado não é PENDENTE):
-- apaga entrada_midia_id. Cobre todos os caminhos que tiram a entrada da fila (reserva, cancelamento, equipe,
-- privacidade, recuperação) sem mudar nenhum deles.
-- Colunas novas nascem nulas (sem DEFAULT, sem backfill): ADD COLUMN só altera o catálogo e as restrições valem
-- trivialmente nas linhas existentes. O código tolera a 137 ausente: sem ela, o áudio segue para a equipe como antes.
--
-- Rollback: database/rollback/20261129_137_whatsapp_audio_transcrito_down.sql (descarta a marca "Transcrito de áudio";
-- o texto transcrito fica como texto comum).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.whatsapp_atendimento_mensagens') IS NULL OR NOT EXISTS (
       SELECT 1 FROM pg_attribute WHERE attrelid = 'public.whatsapp_atendimento_mensagens'::regclass AND attname = 'texto' AND NOT attisdropped) THEN
    RAISE EXCEPTION '137: exige a 060';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.whatsapp_atendimento_mensagens'::regclass
               AND attname IN ('entrada_midia_tipo', 'entrada_midia_id', 'texto_origem') AND NOT attisdropped)
     OR to_regprocedure('public.kidmais_137_midia_so_pendente()') IS NOT NULL THEN
    RAISE EXCEPTION '137: já presente';
  END IF;
END $$;

ALTER TABLE whatsapp_atendimento_mensagens
  ADD COLUMN entrada_midia_tipo text,
  ADD COLUMN entrada_midia_id text,
  ADD COLUMN texto_origem text;
ALTER TABLE whatsapp_atendimento_mensagens
  ADD CONSTRAINT kidmais_137_entrada_midia_tipo CHECK (entrada_midia_tipo IS NULL OR entrada_midia_tipo = 'AUDIO'),
  ADD CONSTRAINT kidmais_137_entrada_midia_id CHECK (entrada_midia_id IS NULL OR length(entrada_midia_id) BETWEEN 1 AND 512),
  ADD CONSTRAINT kidmais_137_texto_origem CHECK (texto_origem IS NULL OR texto_origem = 'TRANSCRICAO_AUDIO'),
  ADD CONSTRAINT kidmais_137_midia_so_entrada CHECK (direcao = 'ENTRADA' OR (entrada_midia_tipo IS NULL AND entrada_midia_id IS NULL AND texto_origem IS NULL)),
  ADD CONSTRAINT kidmais_137_midia_id_exige_tipo CHECK (entrada_midia_id IS NULL OR entrada_midia_tipo IS NOT NULL),
  ADD CONSTRAINT kidmais_137_origem_exige_texto CHECK (texto_origem IS NULL OR texto IS NOT NULL);

CREATE FUNCTION kidmais_137_midia_so_pendente() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $f$
BEGIN
  NEW.entrada_midia_id := NULL;
  RETURN NEW;
END
$f$;
CREATE TRIGGER kidmais_137_midia_so_pendente BEFORE INSERT OR UPDATE ON whatsapp_atendimento_mensagens
  FOR EACH ROW WHEN (NEW.entrada_midia_id IS NOT NULL AND NEW.estado <> 'PENDENTE')
  EXECUTE FUNCTION kidmais_137_midia_so_pendente();

COMMENT ON COLUMN whatsapp_atendimento_mensagens.entrada_midia_tipo IS '137: AUDIO quando a entrada chegou como áudio (só o tipo; o áudio nunca é gravado).';
COMMENT ON COLUMN whatsapp_atendimento_mensagens.entrada_midia_id IS '137: id da mídia na Meta, só enquanto a entrada está PENDENTE (o gatilho kidmais_137_midia_so_pendente o apaga fora da fila).';
COMMENT ON COLUMN whatsapp_atendimento_mensagens.texto_origem IS '137: TRANSCRICAO_AUDIO quando o texto da entrada veio da transcrição do áudio.';
COMMENT ON FUNCTION kidmais_137_midia_so_pendente() IS '137: apaga entrada_midia_id quando a entrada sai de PENDENTE (ou já nasce fora da fila).';

COMMIT;
