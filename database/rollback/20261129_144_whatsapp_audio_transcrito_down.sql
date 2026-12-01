-- Desfaz a 144 e DESCARTA a marca "Transcrito de áudio" (texto_origem), o tipo AUDIO das entradas e os ids de mídia
-- ainda na fila. O texto já transcrito fica como texto comum da entrada. O código confere as colunas no catálogo a cada
-- uso: sem elas, um áudio novo vai para a equipe sem resposta automática, como antes da 144. Recusa enquanto houver
-- entrada de áudio sem texto em PENDENTE ou PROCESSANDO (sem a marca, uma nota pendente deixaria de ser reconhecida e
-- um texto posterior poderia ter resposta automática com histórico incompleto): desligue WHATSAPP_ATENDIMENTO_AUDIO,
-- deixe o worker encaminhá-las à equipe e repita o down. A conferência roda sob trava exclusiva da tabela.
-- Recusa sem a confirmação explícita: rodar com  SET kidmais.rollback_144 = 'descartar-marca-audio';  na mesma sessão.
--
-- Só para banco SEM tentativa ativa da 144 no registro (operacao_migration_tentativas): banco descartável, ensaio, cópia
-- local. Num ambiente registrado, o DROP deixaria a tentativa CONCLUIDA apontando para colunas que não existem (o
-- --conferir-144 e a reaplicação responderiam DIVERGENCIA_REGISTRO_ESTADO). Em staging ou production com a 144
-- registrada, desfazer é:
--   a) correção para a frente (preferível): desligar WHATSAPP_ATENDIMENTO_AUDIO (nada novo é transcrito) ou publicar
--      código que ignore as colunas, sem apagá-las; ou
--   b) restauração do banco (PITR) para antes da aplicação, que leva junto a linha do registro.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
DO $$
BEGIN
  IF current_setting('kidmais.rollback_144', true) IS DISTINCT FROM 'descartar-marca-audio' THEN
    RAISE EXCEPTION '144 rollback: confirme com SET kidmais.rollback_144 = ''descartar-marca-audio'' (a marca "Transcrito de áudio" será perdida)';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '144' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '144 rollback: a 144 tem tentativa ativa no registro; num ambiente registrado use correção para a frente ou restauração (PITR), não este arquivo';
    END IF;
  END IF;
END $$;
LOCK TABLE public.whatsapp_atendimento_mensagens IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.whatsapp_atendimento_mensagens
             WHERE entrada_midia_tipo = 'AUDIO' AND texto IS NULL AND estado IN ('PENDENTE','PROCESSANDO')) THEN
    RAISE EXCEPTION '144 rollback: há entrada(s) de áudio sem texto em PENDENTE ou PROCESSANDO; desligue WHATSAPP_ATENDIMENTO_AUDIO e deixe o worker encaminhá-las à equipe antes de repetir o down';
  END IF;
END $$;
DROP TRIGGER kidmais_144_midia_so_pendente ON public.whatsapp_atendimento_mensagens;
DROP FUNCTION public.kidmais_144_midia_so_pendente();
ALTER TABLE public.whatsapp_atendimento_mensagens
  DROP CONSTRAINT kidmais_144_origem_exige_texto,
  DROP CONSTRAINT kidmais_144_midia_id_exige_tipo,
  DROP CONSTRAINT kidmais_144_midia_so_entrada,
  DROP CONSTRAINT kidmais_144_texto_origem,
  DROP CONSTRAINT kidmais_144_entrada_midia_id,
  DROP CONSTRAINT kidmais_144_entrada_midia_tipo;
ALTER TABLE public.whatsapp_atendimento_mensagens
  DROP COLUMN texto_origem,
  DROP COLUMN entrada_midia_id,
  DROP COLUMN entrada_midia_tipo;
COMMIT;
