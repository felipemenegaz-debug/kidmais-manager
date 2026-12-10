-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 146: reserva do horário ao liberar o contrato (F4a)
-- Arquivo: 20261207_146_reserva_ao_liberar.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Plano fluxo de contratos simplificado 20261201", seção 21 (o mais novo prevalece: 21.37 > 21.36 > 21.34 >
-- 21.32 > 21.30 > 21.28 > 21.26 > 21.20 > 21.18 > 21.16 > 21.10 > 21.8). Número 146: reservado para a F4 desde 01/12/2026
-- (comentários na 147 e na 149). Antecessora no registro: 150 (D-F4-6 imposta pelo registro). Exige a 130, a 131, a 139 e
-- a 150 (corpos de ocupação exatamente como a 131 e a 139 os deixaram).
--
-- O que muda (aditivo; nenhum dado existente é alterado):
--   contrato_reservas_horario   — a reserva do horário de um contrato liberado: empresa, fechamento, titular, contrato e versão;
--                                 destino copiado da versão (data, início, fim, unidade, configuração, salão); prazo
--                                 (reservada_em, valida_ate), renovações, encerramento e autoria. Linha imutável: só recebe o
--                                 encerramento, uma vez. Renovar e substituir encerram a linha e criam a sucessora
--                                 (anterior_id, mesmo contrato). Histórico sem DELETE. chave_idempotencia: só no
--                                 "Reservar horário" (única por empresa e contrato).
--   contrato_reservas_controle  — uma linha (id = true): criacao_suspensa_em. O script de volta do web grava a suspensão.
--   kidmais146_reserva_gravar() — gatilho BEFORE INSERT OR UPDATE OR DELETE: nasce aberta, instante dentro da transação,
--                                 predecessora já encerrada, imutabilidade, sem DELETE.
--   kidmais146_conferir_sucessao() — gatilho de restrição diferido (kidmais146_sucessao_ok): no COMMIT, RENOVADA/SUBSTITUIDA
--                                 ⇔ exatamente uma sucessora com o mesmo instante; os demais encerramentos, nenhuma.
--                                 Garantia = cadeia íntegra, venha a escrita de onde vier (D-F4a-2): encerrar e inserir a
--                                 sucessora coerente direto, sem kidmais146_suceder, também é aceito.
--   kidmais146_suceder(...)     — encerra a linha aberta (RENOVADA ou SUBSTITUIDA) e cria a sucessora com o mesmo instante t.
--   kidmais146_destino_reservavel(...) — o mesmo que kidmais019_validar_destino com o destino passado por parâmetro:
--                                 devolve NULL (livre) ou o motivo (UNIDADE_SEM_HABILITACAO, SALAO_INELEGIVEL, CONFLITO,
--                                 BLOQUEIO). Unidade nula: sem exigência de habilitação (como a 019).
--   kidmais094_ocupacoes(date,date) e kidmais133_ocupacoes_escopo(date,date,uuid,uuid) — ramo novo UNION ALL com origem
--                                 RESERVA_CONTRATO (reserva aberta e no prazo, fechamento sem ocupar, nada cancelado e sem
--                                 garantia de sinal válida com destino idêntico). Os ramos de antes ficam iguais, letra a letra.
-- Com a tabela vazia (chave CONTRATO_RESERVA_AO_LIBERAR desligada) o ramo novo não devolve linha: as fontes antigas ficam iguais.
--
-- Travas, até o COMMIT: lock_timeout de 5 s. CREATE TABLE com FK pega SHARE ROW EXCLUSIVE em empresas, fechamentos,
-- contratos, contrato_versoes, estabelecimentos, agenda_saloes, configuracao_agenda e memberships (escritas nessas tabelas
-- esperam até o COMMIT; leitura segue livre). LOCK TABLE pre_reserva_recebimentos IN SHARE UPDATE EXCLUSIVE MODE barra
-- ALTER/DROP de gatilho da 130/131 enquanto os corpos são trocados. Depois das travas, os corpos de origem são conferidos de
-- novo. Uma falha aborta tudo.
--
-- Rollback (só cluster descartável): database/rollback/20261207_146_reserva_ao_liberar_down.sql, com o valor de confirmação
-- exigido pelo próprio down (SET kidmais.rollback_146 = 'descartar-reservas'; ver o cabeçalho do down). Ordem dos downs: 146 → 150 → 140 → 139 → 133.
-- =============================================================================

BEGIN;
SET LOCAL transaction_isolation = 'read committed';
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;

DO $$
DECLARE item record;
BEGIN
  IF to_regclass('public.pre_reserva_recebimentos') IS NULL OR to_regclass('public.pre_reserva_aceites') IS NULL
     OR to_regclass('public.pre_reserva_fechamento_titular') IS NULL OR to_regclass('public.pre_reserva_contrato_pedido') IS NULL THEN
    RAISE EXCEPTION '146: exige a 130 (pré-reserva e os índices únicos pre_reserva_fechamento_titular e pre_reserva_contrato_pedido)';
  END IF;
  IF to_regclass('public.empresa_unidades_regime') IS NULL OR to_regprocedure('public.kidmais150_principal_ou_fora(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION '146: exige a 139 e a 150';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.contrato_versoes') AND conname = 'contrato_versoes_contrato_id_id_uk' AND contype = 'u')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.agenda_saloes') AND conname = 'agenda_saloes_empresa_id_uk' AND contype = 'u')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.memberships') AND conname = 'kidmais_043_memberships_empresa_usuario_uk' AND contype = 'u')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.estabelecimentos') AND conname = 'kidmais_043_estabelecimentos_empresa_id_uk' AND contype = 'u') THEN
    RAISE EXCEPTION '146: exige as chaves únicas contrato_versoes(contrato_id, id), agenda_saloes(empresa_id, id), memberships(empresa_id, usuario_id) e estabelecimentos(empresa_id, id)';
  END IF;
  IF to_regprocedure('public.kidmais094_conflito_ocupacao(uuid,date,time,time,uuid,uuid,uuid,uuid)') IS NULL
     OR to_regprocedure('public.kidmais098_salao_elegivel(uuid)') IS NULL
     OR to_regprocedure('public.kidmais062_travar_habilitacao(uuid)') IS NULL
     OR to_regprocedure('public.kidmais062_unidade_agendavel(uuid,uuid)') IS NULL
     OR to_regprocedure('public.kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)') IS NULL
     OR to_regprocedure('public.kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)') IS NULL
     OR to_regprocedure('public.kidmais019_ocupa(uuid)') IS NULL THEN
    RAISE EXCEPTION '146: função de agenda exigida ausente (094, 098, 062 ou 019)';
  END IF;
  IF to_regclass('public.contrato_reservas_horario') IS NOT NULL OR to_regclass('public.contrato_reservas_controle') IS NOT NULL THEN
    RAISE EXCEPTION '146: tabela de reservas já existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais146\_%') OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais146\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais146\_%') OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais146\_%') THEN
    RAISE EXCEPTION '146: função, gatilho, restrição ou índice kidmais146_* já existe';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('kidmais094_ocupacoes(date,date)', '2fd9540c61c1d30bd64e53e912b90799e3cd6ab48d38f04ea82efe3f21385646', 'da 131'),
      ('kidmais133_ocupacoes_escopo(date,date,uuid,uuid)', 'd164f7447f337558a3e4b8974fc5fbb65ad4c438c9d86cb317f09d75828c51d5', 'da 139')
    ) AS esperado(assinatura, hash, origem) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '146: definição divergente ou ausente da função % (esperada a %)', item.assinatura, item.origem;
    END IF;
  END LOOP;
END $$;

LOCK TABLE public.pre_reserva_recebimentos IN SHARE UPDATE EXCLUSIVE MODE;
LOCK TABLE public.fechamentos IN SHARE UPDATE EXCLUSIVE MODE;
LOCK TABLE public.configuracao_agenda IN SHARE UPDATE EXCLUSIVE MODE;

-- Depois das travas: os dois corpos de origem de novo.
DO $$
DECLARE item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
      ('kidmais094_ocupacoes(date,date)', '2fd9540c61c1d30bd64e53e912b90799e3cd6ab48d38f04ea82efe3f21385646'),
      ('kidmais133_ocupacoes_escopo(date,date,uuid,uuid)', 'd164f7447f337558a3e4b8974fc5fbb65ad4c438c9d86cb317f09d75828c51d5')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '146: a função % mudou durante a espera das travas', item.assinatura;
    END IF;
  END LOOP;
END $$;

-- 1. Reserva -------------------------------------------------------------------------------------------------------------
-- Chaves compostas só com UNIQUE que existem nos dois ambientes (sem a da 147). Nenhuma FK com CASCADE: apagar uma linha-mãe
-- é recusado pela FK. A configuração da agenda tem FK simples (configuracao_agenda não tem UNIQUE (empresa_id, id)); a
-- empresa dela é conferida pelo gatilho.
CREATE TABLE contrato_reservas_horario (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  fechamento_id uuid NOT NULL,
  cliente_id uuid NOT NULL,
  contrato_id uuid NOT NULL,
  contrato_versao_id uuid NOT NULL,
  data_evento date NOT NULL,
  horario_inicio time without time zone NOT NULL,
  horario_fim time without time zone NOT NULL,
  estabelecimento_id uuid,
  configuracao_agenda_id uuid NOT NULL CONSTRAINT kidmais146_reserva_configuracao_fk REFERENCES configuracao_agenda(id),
  salao_id uuid,
  reservada_em timestamptz NOT NULL,
  valida_ate timestamptz NOT NULL,
  renovacoes integer NOT NULL DEFAULT 0 CONSTRAINT kidmais146_reserva_renovacoes CHECK (renovacoes >= 0),
  encerramento varchar(30) CONSTRAINT kidmais146_reserva_encerramento CHECK (encerramento IN (
    'CONVERTIDA', 'SOLTA_OPERADOR', 'SOLTA_DESCARTE', 'SOLTA_CANCELAMENTO', 'SUBSTITUIDA', 'RENOVADA',
    'SOLTA_DESLIGAMENTO', 'SOLTA_DESTINO_DIFERENTE', 'TROCA_DE_DATA')),
  encerrada_em timestamptz,
  autor_id uuid NOT NULL,
  encerrada_por uuid,
  anterior_id uuid,
  chave_idempotencia varchar(120) CONSTRAINT kidmais146_reserva_chave CHECK (chave_idempotencia IS NULL OR length(btrim(chave_idempotencia)) > 0),
  CONSTRAINT kidmais146_reserva_contrato_id_uk UNIQUE (contrato_id, id),
  CONSTRAINT kidmais146_reserva_titular_fk FOREIGN KEY (empresa_id, fechamento_id, cliente_id) REFERENCES fechamentos(empresa_id, id, cliente_id),
  CONSTRAINT kidmais146_reserva_contrato_fk FOREIGN KEY (fechamento_id, contrato_id) REFERENCES contratos(fechamento_id, id),
  CONSTRAINT kidmais146_reserva_versao_fk FOREIGN KEY (contrato_id, contrato_versao_id) REFERENCES contrato_versoes(contrato_id, id),
  CONSTRAINT kidmais146_reserva_unidade_fk FOREIGN KEY (empresa_id, estabelecimento_id) REFERENCES estabelecimentos(empresa_id, id),
  CONSTRAINT kidmais146_reserva_salao_fk FOREIGN KEY (empresa_id, salao_id) REFERENCES agenda_saloes(empresa_id, id),
  CONSTRAINT kidmais146_reserva_autor_fk FOREIGN KEY (empresa_id, autor_id) REFERENCES memberships(empresa_id, usuario_id),
  CONSTRAINT kidmais146_reserva_encerrada_por_fk FOREIGN KEY (empresa_id, encerrada_por) REFERENCES memberships(empresa_id, usuario_id),
  CONSTRAINT kidmais146_reserva_anterior_fk FOREIGN KEY (contrato_id, anterior_id) REFERENCES contrato_reservas_horario(contrato_id, id),
  CONSTRAINT kidmais146_reserva_horario CHECK (horario_fim > horario_inicio),
  CONSTRAINT kidmais146_reserva_prazo CHECK (valida_ate > reservada_em),
  CONSTRAINT kidmais146_reserva_encerramento_par CHECK ((encerramento IS NULL) = (encerrada_em IS NULL)),
  CONSTRAINT kidmais146_reserva_encerrada_por CHECK (encerrada_por IS NULL OR encerramento IS NOT NULL),
  CONSTRAINT kidmais146_reserva_encerrada_depois CHECK (encerrada_em IS NULL OR encerrada_em >= reservada_em),
  CONSTRAINT kidmais146_reserva_anterior_outra CHECK (anterior_id IS NULL OR anterior_id <> id)
);
-- No máximo uma reserva aberta por contrato e uma sucessora por predecessora.
CREATE UNIQUE INDEX kidmais146_reserva_aberta_por_contrato ON contrato_reservas_horario (contrato_id) WHERE encerramento IS NULL;
CREATE UNIQUE INDEX kidmais146_reserva_sucessora_unica ON contrato_reservas_horario (anterior_id) WHERE anterior_id IS NOT NULL;
-- "Reservar horário" idempotente (§4.3, f4a-r1 P2-4): a chave do pedido e o resultado (a própria linha) na mesma transação.
CREATE UNIQUE INDEX kidmais146_reserva_chave_uk ON contrato_reservas_horario (empresa_id, contrato_id, chave_idempotencia) WHERE chave_idempotencia IS NOT NULL;
-- Leitura: a reserva vencida continua aberta (vence só por leitura), então o índice leva valida_ate. Sem índice só de valida_ate:
-- na medição 11.F (07/12) ele não foi usado por nenhuma leitura (idx_scan 0) e nenhum código filtra só pelo prazo.
CREATE INDEX kidmais146_reserva_empresa_dia ON contrato_reservas_horario (empresa_id, data_evento, valida_ate) WHERE encerramento IS NULL;
CREATE INDEX kidmais146_reserva_dia ON contrato_reservas_horario (data_evento, valida_ate) WHERE encerramento IS NULL;
-- Histórico do contrato (painel e conferência bilateral).
CREATE INDEX kidmais146_reserva_fechamento ON contrato_reservas_horario (fechamento_id, reservada_em);
COMMENT ON TABLE contrato_reservas_horario IS '146: reserva do horário de um contrato liberado (F4). Linha imutável; só recebe o encerramento, uma vez. Renovar e substituir criam sucessora (anterior_id). Vence por leitura (valida_ate). Sem DELETE.';

-- 2. Gravação --------------------------------------------------------------------------------------------------------------
CREATE FUNCTION public.kidmais146_reserva_gravar() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE ant record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '146: histórico de reservas não se apaga' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.encerramento IS NOT NULL OR NEW.encerrada_em IS NOT NULL OR NEW.encerrada_por IS NOT NULL THEN
      RAISE EXCEPTION '146: a reserva nasce aberta' USING ERRCODE = '23514';
    END IF;
    IF NEW.reservada_em < transaction_timestamp() OR NEW.reservada_em > clock_timestamp() THEN
      RAISE EXCEPTION '146: reservada_em fora da transação' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM configuracao_agenda c WHERE c.id = NEW.configuracao_agenda_id
                    AND (c.empresa_id IS NULL OR c.empresa_id = NEW.empresa_id)) THEN
      RAISE EXCEPTION '146: configuração da agenda de outra empresa' USING ERRCODE = '23514';
    END IF;
    IF NEW.salao_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM agenda_saloes s WHERE s.id = NEW.salao_id AND s.empresa_id = NEW.empresa_id
         AND s.estabelecimento_id IS NOT NULL AND s.estabelecimento_id IS DISTINCT FROM NEW.estabelecimento_id) THEN
      RAISE EXCEPTION '146: salão de outra unidade' USING ERRCODE = '23514';
    END IF;
    IF NEW.anterior_id IS NOT NULL THEN
      SELECT r.id, r.encerramento INTO ant FROM contrato_reservas_horario r
       WHERE r.id = NEW.anterior_id AND r.contrato_id = NEW.contrato_id;
      IF ant.id IS NULL OR ant.encerramento IS NULL OR ant.encerramento NOT IN ('RENOVADA', 'SUBSTITUIDA') THEN
        RAISE EXCEPTION '146: a predecessora precisa existir no mesmo contrato e já estar encerrada como RENOVADA ou SUBSTITUIDA'
          USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE: só o encerramento, uma vez.
  IF OLD.encerramento IS NOT NULL THEN
    RAISE EXCEPTION '146: reserva encerrada é imutável' USING ERRCODE = '23514';
  END IF;
  IF NEW.encerramento IS NULL THEN
    RAISE EXCEPTION '146: a reserva só recebe o encerramento' USING ERRCODE = '23514';
  END IF;
  IF ROW(NEW.id, NEW.empresa_id, NEW.fechamento_id, NEW.cliente_id, NEW.contrato_id, NEW.contrato_versao_id, NEW.data_evento,
         NEW.horario_inicio, NEW.horario_fim, NEW.estabelecimento_id, NEW.configuracao_agenda_id, NEW.salao_id, NEW.reservada_em,
         NEW.valida_ate, NEW.renovacoes, NEW.autor_id, NEW.anterior_id, NEW.chave_idempotencia)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.empresa_id, OLD.fechamento_id, OLD.cliente_id, OLD.contrato_id, OLD.contrato_versao_id, OLD.data_evento,
         OLD.horario_inicio, OLD.horario_fim, OLD.estabelecimento_id, OLD.configuracao_agenda_id, OLD.salao_id, OLD.reservada_em,
         OLD.valida_ate, OLD.renovacoes, OLD.autor_id, OLD.anterior_id, OLD.chave_idempotencia) THEN
    RAISE EXCEPTION '146: destino, versão, prazo e vínculos da reserva são imutáveis' USING ERRCODE = '23514';
  END IF;
  IF NEW.encerrada_em < transaction_timestamp() OR NEW.encerrada_em > clock_timestamp() OR NEW.encerrada_em < NEW.reservada_em THEN
    RAISE EXCEPTION '146: encerrada_em fora da transação ou antes da reserva' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais146_reserva_gravar BEFORE INSERT OR UPDATE OR DELETE ON contrato_reservas_horario
FOR EACH ROW EXECUTE FUNCTION kidmais146_reserva_gravar();

-- 3. Sucessão conferida no COMMIT ----------------------------------------------------------------------------------------
-- RENOVADA/SUBSTITUIDA ⇔ exatamente uma sucessora com reservada_em = encerrada_em da predecessora; os demais encerramentos,
-- nenhuma. Lê a linha atual (não o NEW do evento): o estado que vale é o do fim da transação.
CREATE FUNCTION public.kidmais146_conferir_sucessao() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE r record; p record; n integer; n_ok integer;
BEGIN
  SELECT * INTO r FROM contrato_reservas_horario WHERE id = NEW.id;
  IF r.id IS NULL THEN RETURN NULL; END IF;
  SELECT count(*), count(*) FILTER (WHERE s.reservada_em = r.encerrada_em) INTO n, n_ok
    FROM contrato_reservas_horario s WHERE s.anterior_id = r.id;
  IF r.encerramento IN ('RENOVADA', 'SUBSTITUIDA') THEN
    IF n <> 1 OR n_ok <> 1 THEN
      RAISE EXCEPTION '146: reserva encerrada como % sem exatamente uma sucessora no mesmo instante', r.encerramento USING ERRCODE = '23514';
    END IF;
  ELSIF n <> 0 THEN
    RAISE EXCEPTION '146: só RENOVADA ou SUBSTITUIDA têm sucessora' USING ERRCODE = '23514';
  END IF;
  IF r.anterior_id IS NOT NULL THEN
    SELECT * INTO p FROM contrato_reservas_horario WHERE id = r.anterior_id AND contrato_id = r.contrato_id;
    IF p.id IS NULL OR p.encerramento IS NULL OR p.encerramento NOT IN ('RENOVADA', 'SUBSTITUIDA') OR p.encerrada_em IS DISTINCT FROM r.reservada_em THEN
      RAISE EXCEPTION '146: sucessora sem predecessora encerrada no mesmo instante' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER kidmais146_sucessao_ok AFTER INSERT OR UPDATE OF encerramento ON contrato_reservas_horario
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION kidmais146_conferir_sucessao();

-- 4. Suceder: encerra a aberta e cria a sucessora com o mesmo t --------------------------------------------------------------
CREATE FUNCTION public.kidmais146_suceder(p_reserva uuid, p_motivo text, p_t timestamptz, p_por uuid, p_versao uuid,
                                          p_data date, p_inicio time, p_fim time, p_unidade uuid, p_configuracao uuid,
                                          p_salao uuid, p_valida_ate timestamptz)
RETURNS uuid
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE ant contrato_reservas_horario%ROWTYPE; nova uuid;
BEGIN
  IF p_motivo IS NULL OR p_motivo NOT IN ('RENOVADA', 'SUBSTITUIDA') THEN
    RAISE EXCEPTION '146: sucessão só por RENOVADA ou SUBSTITUIDA' USING ERRCODE = '22023';
  END IF;
  UPDATE contrato_reservas_horario SET encerramento = p_motivo, encerrada_em = p_t, encerrada_por = p_por
   WHERE id = p_reserva AND encerramento IS NULL
  RETURNING * INTO ant;
  IF ant.id IS NULL THEN
    RAISE EXCEPTION '146: reserva a suceder ausente ou já encerrada' USING ERRCODE = '23514';
  END IF;
  INSERT INTO contrato_reservas_horario (empresa_id, fechamento_id, cliente_id, contrato_id, contrato_versao_id, data_evento,
         horario_inicio, horario_fim, estabelecimento_id, configuracao_agenda_id, salao_id, reservada_em, valida_ate,
         renovacoes, autor_id, anterior_id)
  VALUES (ant.empresa_id, ant.fechamento_id, ant.cliente_id, ant.contrato_id, p_versao, p_data, p_inicio, p_fim, p_unidade,
          p_configuracao, p_salao, p_t, p_valida_ate, ant.renovacoes + CASE WHEN p_motivo = 'RENOVADA' THEN 1 ELSE 0 END,
          p_por, ant.id)
  RETURNING id INTO nova;
  RETURN nova;
END $$;

-- 5. Controle da criação (uma linha) --------------------------------------------------------------------------------------
CREATE TABLE contrato_reservas_controle (
  id boolean PRIMARY KEY CONSTRAINT kidmais146_controle_unica CHECK (id),
  criacao_suspensa_em timestamptz
);
COMMENT ON TABLE contrato_reservas_controle IS '146: uma linha (id = true). criacao_suspensa_em preenchida = nenhuma reserva nova (volta do web). Religar só com o sim de Felipe.';
INSERT INTO contrato_reservas_controle (id) VALUES (true);

-- 6. Destino reservável -----------------------------------------------------------------------------------------------------
-- O mesmo que kidmais019_validar_destino, com o destino por parâmetro. Unidade preenchida: trava a habilitação e exige a
-- unidade agendável SEMPRE (reserva nova é ocupação nova). Salão: elegível só quando informado. Conflito e bloqueio iguais
-- à 019 (094:145-149). NULL = livre.
CREATE FUNCTION public.kidmais146_destino_reservavel(fid uuid, dia date, ini time, fim time, emp uuid, uni uuid, cfg uuid, salao uuid)
RETURNS text
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
BEGIN
  IF uni IS NOT NULL THEN
    PERFORM kidmais062_travar_habilitacao(uni);
    IF NOT kidmais062_unidade_agendavel(emp, uni) THEN
      RETURN 'UNIDADE_SEM_HABILITACAO';
    END IF;
  END IF;
  IF salao IS NOT NULL AND NOT kidmais098_salao_elegivel(salao) THEN
    RETURN 'SALAO_INELEGIVEL';
  END IF;
  IF kidmais094_conflito_ocupacao(fid, dia, ini, fim, emp, uni, cfg, salao) THEN
    RETURN 'CONFLITO';
  END IF;
  IF EXISTS (SELECT 1 FROM bloqueios_agenda b WHERE b.ativo AND b.data = dia AND kidmais062_bloqueio_aplica(b.empresa_id, b.estabelecimento_id, emp, uni)
              AND (b.dia_inteiro OR b.horario_inicio IS NULL OR b.horario_fim IS NULL OR (b.horario_inicio < fim AND b.horario_fim > ini))) THEN
    RETURN 'BLOQUEIO';
  END IF;
  RETURN NULL;
END $$;

-- 7. Ocupações: ramo RESERVA_CONTRATO ---------------------------------------------------------------------------------------
-- Os três ramos de antes ficam letra a letra (131). O ramo novo some quando a garantia de sinal válida do mesmo fechamento
-- cobre o destino idêntico (empresa, unidade, configuração, data, início, fim e salão, IS NOT DISTINCT FROM): aí aparece só a
-- PRE_RESERVA. sinal_garantido_centavos IS NOT NULL ⇔ garantia_ate IS NOT NULL (CHECK da 130) e usa o índice parcial da 130.
-- Custo (11.F): "NOT kidmais019_ocupa" só é chamado quando pode ser falso. c é o único contrato do fechamento (FK
-- kidmais146_reserva_contrato_fk + contratos_fechamento_uk) e não está cancelado; então CONFIRMADO ocupa sempre, e contrato
-- não ASSINADO nunca é formalizado (as três conferências da kidmais019_formalizacao exigem c.status = 'ASSINADO'). Mesmo
-- resultado; evita ~130 buffers por reserva aberta no caso comum (contrato aguardando assinatura).
CREATE OR REPLACE FUNCTION public.kidmais094_ocupacoes(inicio date, fim date)
RETURNS TABLE(fechamento_id uuid, revisao_id uuid, origem text, data date, horario_inicio time, horario_fim time,
              empresa_id uuid, estabelecimento_id uuid, configuracao_agenda_id uuid, salao_id uuid)
LANGUAGE sql STABLE SET search_path = public, pg_catalog AS $$
 SELECT f.id,NULL::uuid,'CONFIRMADA'::text,f.data_evento,f.horario_inicio,f.horario_fim,f.empresa_id,f.estabelecimento_id,f.configuracao_agenda_id,f.salao_id
 FROM fechamentos f WHERE kidmais019_ocupa(f.id) AND NOT kidmais061_historico_passado(f.id) AND f.data_evento BETWEEN inicio AND fim
 UNION ALL SELECT r.fechamento_id,r.id,'REVISAO_DESTINO'::text,r.data_evento,r.horario_inicio,r.horario_fim,f.empresa_id,f.estabelecimento_id,r.configuracao_agenda_id,COALESCE(r.salao_id,f.salao_id)
 FROM fechamento_revisoes r JOIN fechamentos f ON f.id=r.fechamento_id JOIN contrato_fluxos cf ON cf.contrato_id=r.contrato_id
 WHERE kidmais019_ocupa(r.fechamento_id) AND r.estado IN ('EM_ELABORACAO','CONGELADA')
 AND r.hold_destino_adquirido_em IS NOT NULL AND cf.versao_em_preparacao_id=r.contrato_versao_id
 AND cf.versao_vigente_id=r.versao_base_id AND r.data_evento BETWEEN inicio AND fim
 UNION ALL
 SELECT f.id,NULL::uuid,'PRE_RESERVA'::text,(a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::date,
        (a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::time,(a.fim_evento AT TIME ZONE 'America/Sao_Paulo')::time,
        a.empresa_id,a.estabelecimento_id,f.configuracao_agenda_id,a.salao_id
 FROM pre_reserva_recebimentos p
 JOIN pre_reserva_aceites a ON (a.empresa_id,a.fechamento_id,a.sequencia)=(p.empresa_id,p.fechamento_id,p.aceite_sequencia)
 JOIN fechamentos f ON f.id=p.fechamento_id
 WHERE p.garantia_ate > statement_timestamp() AND p.encerramento IS NULL
   AND f.status NOT IN ('CANCELADO','RECUSADO','EXPIRADO') AND NOT kidmais019_ocupa(f.id)
   AND (a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN inicio AND fim
 UNION ALL
 SELECT h.fechamento_id,NULL::uuid,'RESERVA_CONTRATO'::text,h.data_evento,h.horario_inicio,h.horario_fim,
        h.empresa_id,h.estabelecimento_id,h.configuracao_agenda_id,h.salao_id
 FROM contrato_reservas_horario h
 JOIN fechamentos f ON f.id=h.fechamento_id
 JOIN contratos c ON c.id=h.contrato_id
 WHERE h.encerramento IS NULL AND h.valida_ate > statement_timestamp() AND h.data_evento BETWEEN inicio AND fim
   AND f.status NOT IN ('CANCELADO','RECUSADO','EXPIRADO') AND c.status<>'CANCELADO'
   AND f.status<>'CONFIRMADO' AND (c.status<>'ASSINADO' OR NOT kidmais019_ocupa(h.fechamento_id))
   AND NOT EXISTS (SELECT 1 FROM pre_reserva_recebimentos p
     JOIN pre_reserva_aceites a ON (a.empresa_id,a.fechamento_id,a.sequencia)=(p.empresa_id,p.fechamento_id,p.aceite_sequencia)
     WHERE p.empresa_id=h.empresa_id AND p.fechamento_id=h.fechamento_id
       AND p.sinal_garantido_centavos IS NOT NULL AND p.garantia_ate > statement_timestamp() AND p.encerramento IS NULL
       AND (a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::date IS NOT DISTINCT FROM h.data_evento
       AND (a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::time IS NOT DISTINCT FROM h.horario_inicio
       AND (a.fim_evento AT TIME ZONE 'America/Sao_Paulo')::time IS NOT DISTINCT FROM h.horario_fim
       AND a.empresa_id IS NOT DISTINCT FROM h.empresa_id
       AND a.estabelecimento_id IS NOT DISTINCT FROM h.estabelecimento_id
       AND f.configuracao_agenda_id IS NOT DISTINCT FROM h.configuracao_agenda_id
       AND a.salao_id IS NOT DISTINCT FROM h.salao_id);
$$;

-- A 133: o corpo da 139 inteiro; o ramo novo repete o filtro completo da 139 (empresa, unidade e kidmais062_mesmo_recurso).
-- Com emp nulo continua delegando à 094 (que já tem o ramo novo).
CREATE OR REPLACE FUNCTION public.kidmais133_ocupacoes_escopo(inicio date, fim date, emp uuid, uni uuid)
RETURNS TABLE(fechamento_id uuid, revisao_id uuid, origem text, data date, horario_inicio time, horario_fim time,
              empresa_id uuid, estabelecimento_id uuid, configuracao_agenda_id uuid, salao_id uuid)
LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog AS $$
BEGIN
 IF emp IS NULL THEN
   RETURN QUERY SELECT o.* FROM kidmais094_ocupacoes(inicio,fim) o
    WHERE uni IS NULL OR o.estabelecimento_id IS NULL OR o.estabelecimento_id=uni;
   RETURN;
 END IF;
 RETURN QUERY
 SELECT f.id,NULL::uuid,'CONFIRMADA'::text,f.data_evento,f.horario_inicio,f.horario_fim,f.empresa_id,f.estabelecimento_id,f.configuracao_agenda_id,f.salao_id
 FROM fechamentos f
 WHERE (f.empresa_id=emp OR f.empresa_id IS NULL) AND (uni IS NULL OR f.estabelecimento_id IS NULL OR f.estabelecimento_id=uni)
   AND kidmais062_mesmo_recurso(emp,uni,f.empresa_id,f.estabelecimento_id)
   AND f.data_evento BETWEEN inicio AND fim AND kidmais019_ocupa(f.id) AND NOT kidmais061_historico_passado(f.id)
 UNION ALL SELECT r.fechamento_id,r.id,'REVISAO_DESTINO'::text,r.data_evento,r.horario_inicio,r.horario_fim,f.empresa_id,f.estabelecimento_id,r.configuracao_agenda_id,COALESCE(r.salao_id,f.salao_id)
 FROM fechamento_revisoes r JOIN fechamentos f ON f.id=r.fechamento_id JOIN contrato_fluxos cf ON cf.contrato_id=r.contrato_id
 WHERE (f.empresa_id=emp OR f.empresa_id IS NULL) AND (uni IS NULL OR f.estabelecimento_id IS NULL OR f.estabelecimento_id=uni)
   AND kidmais062_mesmo_recurso(emp,uni,f.empresa_id,f.estabelecimento_id)
   AND kidmais019_ocupa(r.fechamento_id) AND r.estado IN ('EM_ELABORACAO','CONGELADA')
   AND r.hold_destino_adquirido_em IS NOT NULL AND cf.versao_em_preparacao_id=r.contrato_versao_id
   AND cf.versao_vigente_id=r.versao_base_id AND r.data_evento BETWEEN inicio AND fim
 UNION ALL
 SELECT f.id,NULL::uuid,'PRE_RESERVA'::text,(a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::date,
        (a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::time,(a.fim_evento AT TIME ZONE 'America/Sao_Paulo')::time,
        a.empresa_id,a.estabelecimento_id,f.configuracao_agenda_id,a.salao_id
 FROM pre_reserva_recebimentos p
 JOIN pre_reserva_aceites a ON (a.empresa_id,a.fechamento_id,a.sequencia)=(p.empresa_id,p.fechamento_id,p.aceite_sequencia)
 JOIN fechamentos f ON f.id=p.fechamento_id
 WHERE (a.empresa_id=emp OR a.empresa_id IS NULL) AND (uni IS NULL OR a.estabelecimento_id IS NULL OR a.estabelecimento_id=uni)
   AND kidmais062_mesmo_recurso(emp,uni,a.empresa_id,a.estabelecimento_id)
   AND p.garantia_ate > statement_timestamp() AND p.encerramento IS NULL
   AND f.status NOT IN ('CANCELADO','RECUSADO','EXPIRADO') AND NOT kidmais019_ocupa(f.id)
   AND (a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN inicio AND fim
 UNION ALL
 SELECT h.fechamento_id,NULL::uuid,'RESERVA_CONTRATO'::text,h.data_evento,h.horario_inicio,h.horario_fim,
        h.empresa_id,h.estabelecimento_id,h.configuracao_agenda_id,h.salao_id
 FROM contrato_reservas_horario h
 JOIN fechamentos f ON f.id=h.fechamento_id
 JOIN contratos c ON c.id=h.contrato_id
 WHERE (h.empresa_id=emp OR h.empresa_id IS NULL) AND (uni IS NULL OR h.estabelecimento_id IS NULL OR h.estabelecimento_id=uni)
   AND kidmais062_mesmo_recurso(emp,uni,h.empresa_id,h.estabelecimento_id)
   AND h.encerramento IS NULL AND h.valida_ate > statement_timestamp() AND h.data_evento BETWEEN inicio AND fim
   AND f.status NOT IN ('CANCELADO','RECUSADO','EXPIRADO') AND c.status<>'CANCELADO'
   AND f.status<>'CONFIRMADO' AND (c.status<>'ASSINADO' OR NOT kidmais019_ocupa(h.fechamento_id))
   AND NOT EXISTS (SELECT 1 FROM pre_reserva_recebimentos p
     JOIN pre_reserva_aceites a ON (a.empresa_id,a.fechamento_id,a.sequencia)=(p.empresa_id,p.fechamento_id,p.aceite_sequencia)
     WHERE p.empresa_id=h.empresa_id AND p.fechamento_id=h.fechamento_id
       AND p.sinal_garantido_centavos IS NOT NULL AND p.garantia_ate > statement_timestamp() AND p.encerramento IS NULL
       AND (a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::date IS NOT DISTINCT FROM h.data_evento
       AND (a.inicio_evento AT TIME ZONE 'America/Sao_Paulo')::time IS NOT DISTINCT FROM h.horario_inicio
       AND (a.fim_evento AT TIME ZONE 'America/Sao_Paulo')::time IS NOT DISTINCT FROM h.horario_fim
       AND a.empresa_id IS NOT DISTINCT FROM h.empresa_id
       AND a.estabelecimento_id IS NOT DISTINCT FROM h.estabelecimento_id
       AND f.configuracao_agenda_id IS NOT DISTINCT FROM h.configuracao_agenda_id
       AND a.salao_id IS NOT DISTINCT FROM h.salao_id);
END $$;

-- 8. Na aplicação: a linha de controle é exatamente uma, ligada.
DO $$
BEGIN
  IF (SELECT count(*) FROM contrato_reservas_controle) <> 1
     OR NOT EXISTS (SELECT 1 FROM contrato_reservas_controle WHERE id AND criacao_suspensa_em IS NULL) THEN
    RAISE EXCEPTION '146: linha de controle ausente, duplicada ou suspensa na aplicação';
  END IF;
END $$;

COMMIT;
