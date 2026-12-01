-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 145: comprovante do sinal enviado pela família, com conferência pela Gestão
-- Arquivo: 20261201_145_pre_reserva_comprovantes.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Plano tecnico sinal com comprovante assistido 20261201" (r3.1, S1, implementação local autorizada por Felipe
-- em 01/12/2026). Número 145: a busca de colisão em todos os clones e no vault (01/12) achou só 143 (H-2) e 144 (Wall-e áudio)
-- na faixa 14x; a faixa 138–142 é das várias unidades. Antecessora no registro: 136 (última em production). Exige a 130 e a 131.
--
-- O que muda: duas tabelas novas, sem tocar nenhuma tabela existente.
--   pre_reserva_comprovantes        — o arquivo enviado pela família (bytea, até 10 MiB), preso a empresa, pedido, titular e
--                                     aceite. Só INSERT pela família e a transição C1 ("conferido") pela Gestão. Sem DELETE.
--   pre_reserva_comprovante_avisos  — autorização dos avisos à equipe (chegada e 12 h). Só INSERT.
-- O arquivo nunca é interpretado pelo banco nem pelo servidor; a Gestão só o baixa como anexo.
--
-- Trava: CREATE TABLE com FKs pega SHARE ROW EXCLUSIVE em fechamentos, memberships e pre_reserva_aceites até o COMMIT.
-- Rollback: database/rollback/20261201_145_pre_reserva_comprovantes_down.sql (só com as duas tabelas vazias).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.pre_reserva_aceites') IS NULL OR to_regclass('public.pre_reserva_recebimentos') IS NULL
     OR to_regclass('public.pre_reserva_fechamento_titular') IS NULL THEN
    RAISE EXCEPTION '145: exige a 130';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.pre_reserva_recebimentos'::regclass
                   AND attname = 'motivo_sem_garantia' AND NOT attisdropped) THEN
    RAISE EXCEPTION '145: exige a 131 (pre_reserva_recebimentos.motivo_sem_garantia)';
  END IF;
  IF to_regclass('public.pre_reserva_comprovantes') IS NOT NULL OR to_regclass('public.pre_reserva_comprovante_avisos') IS NOT NULL THEN
    RAISE EXCEPTION '145: tabela de comprovantes já existe';
  END IF;
  IF to_regprocedure('public.kidmais145_comprovante_guardar()') IS NOT NULL
     OR to_regprocedure('public.kidmais145_aviso_guardar()') IS NOT NULL THEN
    RAISE EXCEPTION '145: função kidmais145_* já existe';
  END IF;
END $$;

CREATE TABLE pre_reserva_comprovantes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  fechamento_id uuid NOT NULL,
  cliente_id uuid NOT NULL,
  aceite_sequencia integer NOT NULL,
  -- sha256 (hex) da chave de idempotência enviada pela tela; a chave em claro não é guardada.
  chave_idempotencia char(64) NOT NULL CONSTRAINT kidmais145_chave_hex CHECK (chave_idempotencia ~ '^[0-9a-f]{64}$'),
  enviado_em timestamptz NOT NULL,
  arquivo bytea NOT NULL,
  arquivo_tipo varchar(32) NOT NULL CONSTRAINT kidmais145_tipo CHECK (arquivo_tipo IN ('application/pdf','image/jpeg','image/png')),
  arquivo_tamanho integer NOT NULL CONSTRAINT kidmais145_tamanho CHECK (arquivo_tamanho BETWEEN 1 AND 10485760),
  arquivo_sha256 char(64) NOT NULL CONSTRAINT kidmais145_sha256_hex CHECK (arquivo_sha256 ~ '^[0-9a-f]{64}$'),
  conferido_em timestamptz,
  conferido_por uuid,
  CONSTRAINT kidmais145_conferido_por_fk FOREIGN KEY (empresa_id, conferido_por) REFERENCES memberships(empresa_id, usuario_id),
  CONSTRAINT kidmais145_pedido_titular_fk FOREIGN KEY (empresa_id, fechamento_id, cliente_id)
    REFERENCES fechamentos(empresa_id, id, cliente_id),
  CONSTRAINT kidmais145_aceite_fk FOREIGN KEY (empresa_id, fechamento_id, aceite_sequencia)
    REFERENCES pre_reserva_aceites(empresa_id, fechamento_id, sequencia),
  CONSTRAINT kidmais145_chave_unica UNIQUE (empresa_id, fechamento_id, cliente_id, chave_idempotencia),
  CONSTRAINT kidmais145_tamanho_confere CHECK (octet_length(arquivo) = arquivo_tamanho),
  CONSTRAINT kidmais145_conferido_par CHECK ((conferido_em IS NULL) = (conferido_por IS NULL))
);
-- O bytea fica fora da página principal (TOAST) e não é comprimido: PDF, JPEG e PNG já vêm comprimidos.
ALTER TABLE pre_reserva_comprovantes ALTER COLUMN arquivo SET STORAGE EXTERNAL;
CREATE INDEX kidmais145_comprovantes_aceite ON pre_reserva_comprovantes (empresa_id, fechamento_id, aceite_sequencia, enviado_em DESC);
CREATE INDEX kidmais145_comprovantes_sha256 ON pre_reserva_comprovantes (empresa_id, arquivo_sha256);
CREATE INDEX kidmais145_comprovantes_pendentes ON pre_reserva_comprovantes (enviado_em) WHERE conferido_em IS NULL;
COMMENT ON TABLE pre_reserva_comprovantes IS '145: comprovante do sinal enviado pela família. Só INSERT e a transição C1 (conferido). Arquivo nunca interpretado; entregue só como anexo.';

-- Nada do que veio é confiável: o gatilho relê tudo sob a trava do pedido e força o estado inicial.
CREATE FUNCTION kidmais145_comprovante_guardar() RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_catalog AS $$
DECLARE
  situacao text;
  ultimo integer;
  titular_aceite uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '145: comprovante é histórico e não pode ser apagado' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- Mesmo critério do aceite e da confirmação (130): as releituras precisam ver o COMMIT de quem segurava a trava.
    IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
      RAISE EXCEPTION '145: envio de comprovante requer READ COMMITTED' USING ERRCODE = '25000';
    END IF;
    SELECT f.status INTO situacao FROM fechamentos f
     WHERE f.empresa_id = NEW.empresa_id AND f.id = NEW.fechamento_id AND f.cliente_id = NEW.cliente_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION '145: pedido não encontrado para o titular' USING ERRCODE = '23503';
    END IF;
    IF situacao IS DISTINCT FROM 'AGUARDANDO_CONTRATO' THEN
      RAISE EXCEPTION '145: pedido fora de AGUARDANDO_CONTRATO' USING ERRCODE = '23514';
    END IF;
    SELECT a.sequencia, a.cliente_id INTO ultimo, titular_aceite FROM pre_reserva_aceites a
     WHERE a.empresa_id = NEW.empresa_id AND a.fechamento_id = NEW.fechamento_id ORDER BY a.sequencia DESC LIMIT 1;
    IF ultimo IS NULL OR ultimo IS DISTINCT FROM NEW.aceite_sequencia THEN
      RAISE EXCEPTION '145: o comprovante precisa ser do último aceite do pedido' USING ERRCODE = '23514';
    END IF;
    IF titular_aceite IS DISTINCT FROM NEW.cliente_id THEN
      RAISE EXCEPTION '145: aceite de outro titular' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM pre_reserva_recebimentos r WHERE r.empresa_id = NEW.empresa_id
                 AND r.fechamento_id = NEW.fechamento_id AND r.garantia_ate IS NOT NULL) THEN
      RAISE EXCEPTION '145: pedido já tem recebimento com garantia' USING ERRCODE = '23514';
    END IF;
    -- Mesma regra de sinaisConferidos (meu-pedido.ts): NULL conta como conferido; só VALOR_DIVERGENTE não encerra.
    IF EXISTS (SELECT 1 FROM pre_reserva_recebimentos r WHERE r.empresa_id = NEW.empresa_id
                 AND r.fechamento_id = NEW.fechamento_id AND r.aceite_sequencia = NEW.aceite_sequencia
                 AND r.motivo_sem_garantia IS DISTINCT FROM 'VALOR_DIVERGENTE') THEN
      RAISE EXCEPTION '145: o aceite já tem recebimento conferido' USING ERRCODE = '23514';
    END IF;
    IF (SELECT count(*) FROM pre_reserva_comprovantes c WHERE c.empresa_id = NEW.empresa_id
          AND c.fechamento_id = NEW.fechamento_id AND c.aceite_sequencia = NEW.aceite_sequencia) >= 5 THEN
      RAISE EXCEPTION '145: limite de 5 comprovantes por aceite' USING ERRCODE = '23514';
    END IF;
    NEW.enviado_em := clock_timestamp();
    NEW.arquivo_tamanho := octet_length(NEW.arquivo);
    NEW.arquivo_sha256 := encode(sha256(NEW.arquivo), 'hex');
    NEW.conferido_em := NULL;
    NEW.conferido_por := NULL;
    RETURN NEW;
  END IF;
  -- UPDATE: só C1 (conferido), uma vez, por membership ativa da Gestão da própria empresa.
  IF ROW(NEW.id, NEW.empresa_id, NEW.fechamento_id, NEW.cliente_id, NEW.aceite_sequencia, NEW.chave_idempotencia, NEW.enviado_em,
         NEW.arquivo, NEW.arquivo_tipo, NEW.arquivo_tamanho, NEW.arquivo_sha256)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.empresa_id, OLD.fechamento_id, OLD.cliente_id, OLD.aceite_sequencia, OLD.chave_idempotencia, OLD.enviado_em,
         OLD.arquivo, OLD.arquivo_tipo, OLD.arquivo_tamanho, OLD.arquivo_sha256) THEN
    RAISE EXCEPTION '145: só a marcação de conferido pode mudar no comprovante' USING ERRCODE = '23514';
  END IF;
  IF OLD.conferido_em IS NOT NULL OR OLD.conferido_por IS NOT NULL THEN
    RAISE EXCEPTION '145: comprovante já marcado como conferido' USING ERRCODE = '23514';
  END IF;
  IF NEW.conferido_por IS NULL THEN
    RAISE EXCEPTION '145: a marcação exige o usuário da Gestão' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.empresa_id = NEW.empresa_id AND m.usuario_id = NEW.conferido_por
                   AND m.status = 'ATIVA' AND m.papel = 'REPRESENTANTE_AUTORIZADO') THEN
    RAISE EXCEPTION '145: a marcação exige membership ativa da Gestão nesta empresa' USING ERRCODE = '23514';
  END IF;
  NEW.conferido_em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais145_comprovante_guarda BEFORE INSERT OR UPDATE OR DELETE ON pre_reserva_comprovantes
FOR EACH ROW EXECUTE FUNCTION kidmais145_comprovante_guardar();

CREATE TABLE pre_reserva_comprovante_avisos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  empresa_id uuid NOT NULL,
  fechamento_id uuid NOT NULL,
  tipo text NOT NULL CONSTRAINT kidmais145_aviso_tipo CHECK (tipo IN ('CHEGADA','DOZE_HORAS')),
  comprovante_id uuid CONSTRAINT kidmais145_aviso_comprovante_fk REFERENCES pre_reserva_comprovantes(id),
  autorizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- fechamentos não tem chave única (empresa_id, id): a FK vai pelo id e o gatilho confere a empresa do pedido.
  CONSTRAINT kidmais145_aviso_pedido_fk FOREIGN KEY (fechamento_id) REFERENCES fechamentos(id),
  CONSTRAINT kidmais145_aviso_comprovante_so_doze CHECK ((tipo = 'DOZE_HORAS') = (comprovante_id IS NOT NULL)),
  CONSTRAINT kidmais145_aviso_um_por_comprovante UNIQUE (comprovante_id)
);
CREATE INDEX kidmais145_avisos_pedido ON pre_reserva_comprovante_avisos (empresa_id, fechamento_id, tipo, autorizado_em DESC);
COMMENT ON TABLE pre_reserva_comprovante_avisos IS '145: autorização dos avisos à equipe (CHEGADA por hora e pedido; DOZE_HORAS uma vez por comprovante). Só INSERT.';

CREATE FUNCTION kidmais145_aviso_guardar() RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION '145: aviso é histórico' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fechamentos f WHERE f.id = NEW.fechamento_id AND f.empresa_id = NEW.empresa_id) THEN
    RAISE EXCEPTION '145: aviso de pedido de outra empresa' USING ERRCODE = '23514';
  END IF;
  IF NEW.comprovante_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pre_reserva_comprovantes c WHERE c.id = NEW.comprovante_id
          AND c.empresa_id = NEW.empresa_id AND c.fechamento_id = NEW.fechamento_id) THEN
    RAISE EXCEPTION '145: aviso de comprovante de outro pedido' USING ERRCODE = '23514';
  END IF;
  NEW.autorizado_em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER kidmais145_aviso_guarda BEFORE INSERT OR UPDATE OR DELETE ON pre_reserva_comprovante_avisos
FOR EACH ROW EXECUTE FUNCTION kidmais145_aviso_guardar();

CREATE FUNCTION kidmais145_recusar_truncate() RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_catalog AS $$
BEGIN
  RAISE EXCEPTION '145: % é histórico e não aceita TRUNCATE', TG_TABLE_NAME USING ERRCODE = '23514';
END $$;
CREATE TRIGGER kidmais145_comprovante_sem_truncate BEFORE TRUNCATE ON pre_reserva_comprovantes
FOR EACH STATEMENT EXECUTE FUNCTION kidmais145_recusar_truncate();
CREATE TRIGGER kidmais145_aviso_sem_truncate BEFORE TRUNCATE ON pre_reserva_comprovante_avisos
FOR EACH STATEMENT EXECUTE FUNCTION kidmais145_recusar_truncate();

COMMIT;
