-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 166: baixa automática do Pix das parcelas pela conta Asaas do buffet (L1)
-- Arquivo: 20261216_166_pix_parcela_provedor.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Plano baixa automatica do Pix das festas 20261216" (tarefa e revisão r2 após o Astra). Classe A
-- (dinheiro, credencial e dado pessoal): exige revisão e o sim de Felipe antes de qualquer ambiente.
--
-- O que muda:
--   empresa_pix_provedor   — conexão do buffet com o provedor, uma VERSÃO imutável por conexão (credencial cifrada no
--                            servidor; o banco só vê bytes). No máximo uma ativa por empresa. A credencial só pode ser
--                            apagada, e só depois que nenhuma cobrança daquela conexão estiver aberta (drenagem).
--   pix_provedor_rotas     — código opaco do webhook (hash) → empresa e conexão. Sem dado pessoal nem credencial; sem RLS
--                            para que a rota do webhook ache a empresa sem leitura global das tabelas protegidas.
--   parcela_cobrancas_pix  — cobrança Pix dinâmica de uma parcela. No máximo UMA aberta por parcela (índice parcial).
--                            Gatilho de integridade prova parcela → plano → pagamento → versão → contrato → fechamento →
--                            empresa, a conexão da mesma empresa e o recebimento do mesmo pagamento.
--   pix_provedor_eventos   — avisos do webhook, idempotentes por (empresa, conexão, provedor, evento); só identificadores.
--   pix_conciliacao_rodadas — reserva da rodada de conciliação por empresa (uma por vez, com prazo para recuperar a de um
--                            processo que caiu), pedido de nova rodada e fim da última (rodízio entre empresas). Sem dado
--                            pessoal; sem RLS, como a rota, para o ciclo ordenar as empresas.
--   pix_a_conferir         — pendência da Gestão ("na dúvida, avisa"): no máximo UMA aberta por cobrança, com a lista de
--                            evidências (fatos do provedor ou do aviso) que só cresce enquanto aberta; resolvida não muda.
--   pagamento_eventos      — o CHECK de ator da 015 passa a admitir SISTEMA em RECEBIMENTO_CONFIRMADO só com a referência
--                            da cobrança Pix (resultado.cobrancaPixId), conferida por gatilho contra a cobrança aberta.
--   Invalidação            — um ponto comum (kidmais166_invalidar) chamado por gatilhos nas tabelas que mudam parcela,
--                            plano, cronograma, recebimento, estorno, devolução, ajuste, pagamento e contrato: marca a
--                            cobrança aberta para cancelar, na mesma transação e sem rede.
--
-- Isolamento: RLS forçada (vale para o dono) nas quatro tabelas; cada transação declara a empresa com
-- set_config('kidmais.pix_empresa', <uuid>, true). Não existe configuração de leitura global.
-- Trava: ALTER TABLE pagamento_eventos (DROP/ADD CHECK) e CREATE TRIGGER pegam travas fortes nas tabelas financeiras até
-- o COMMIT; o ADD CHECK valida as linhas existentes (todas atendem ao CHECK antigo, que é mais estreito).
-- Rollback: database/rollback/20261216_166_pix_parcela_provedor_down.sql.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
-- As conferências abaixo valem sob trava (a mesma que o ALTER do CHECK pegaria): nada escreve em pagamento_eventos até o COMMIT.
LOCK TABLE pagamento_eventos IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF to_regclass('public.empresas') IS NULL OR to_regclass('public.fechamentos') IS NULL OR to_regclass('public.contratos') IS NULL
     OR to_regclass('public.contrato_versoes') IS NULL OR to_regclass('public.pagamentos') IS NULL
     OR to_regclass('public.pagamento_planos') IS NULL OR to_regclass('public.pagamento_parcelas') IS NULL
     OR to_regclass('public.pagamento_recebimentos') IS NULL OR to_regclass('public.pagamento_recebimento_alocacoes') IS NULL
     OR to_regclass('public.pagamento_estornos') IS NULL OR to_regclass('public.pagamento_eventos') IS NULL
     OR to_regclass('public.pagamento_cronogramas') IS NULL OR to_regclass('public.pagamento_ajustes_contratuais') IS NULL
     OR to_regclass('public.pagamento_devolucoes') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL THEN
    RAISE EXCEPTION '166: exige as tabelas de pagamentos (011), do tratamento financeiro (015), contratos e empresas';
  END IF;
  IF to_regclass('public.empresa_pix_provedor') IS NOT NULL OR to_regclass('public.pix_provedor_rotas') IS NOT NULL
     OR to_regclass('public.parcela_cobrancas_pix') IS NOT NULL OR to_regclass('public.pix_provedor_eventos') IS NOT NULL
     OR to_regclass('public.pix_a_conferir') IS NOT NULL OR to_regclass('public.pix_conciliacao_rodadas') IS NOT NULL THEN
    RAISE EXCEPTION '166: tabela do Pix por provedor já existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais166\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais166\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND starts_with(relname, 'kidmais166_')) THEN
    RAISE EXCEPTION '166: objeto kidmais166_* já existe (colisão de nome)';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.pagamento_eventos'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%PENDENCIA_SUPERADA%' AND pg_get_constraintdef(oid) LIKE '%SISTEMA%') <> 1 THEN
    RAISE EXCEPTION '166: CHECK de ator da 015 em pagamento_eventos ausente ou divergente';
  END IF;
  IF EXISTS (SELECT 1 FROM pagamento_eventos WHERE ator_tipo = 'SISTEMA' AND tipo <> 'PENDENCIA_SUPERADA') THEN
    RAISE EXCEPTION '166: evento SISTEMA fora do formato da 015';
  END IF;
END $$;

-- Escopo por empresa: só a empresa declarada na transação. Sem declaração, nenhuma linha é vista nem gravada.
CREATE FUNCTION kidmais166_alcance(empresa uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_catalog AS $f$
  SELECT empresa::text = nullif(current_setting('kidmais.pix_empresa', true), '')
$f$;

CREATE TABLE empresa_pix_provedor (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresas(id) ON DELETE RESTRICT,
  versao integer NOT NULL CHECK (versao > 0),
  provedor varchar(10) NOT NULL CHECK (provedor IN ('ASAAS', 'FALSO')),
  ambiente varchar(10) NOT NULL CHECK (ambiente IN ('SANDBOX', 'PRODUCAO', 'LOCAL')),
  conta_id varchar(64) NOT NULL CHECK (conta_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  credencial_cifrada bytea,
  credencial_iv bytea,
  credencial_tag bytea,
  chave_versao integer CHECK (chave_versao IS NULL OR chave_versao > 0),
  webhook_codigo_hash char(64) NOT NULL UNIQUE CHECK (webhook_codigo_hash ~ '^[0-9a-f]{64}$'),
  webhook_token_hash char(64) NOT NULL CHECK (webhook_token_hash ~ '^[0-9a-f]{64}$'),
  webhook_externo_id varchar(100) CHECK (webhook_externo_id IS NULL OR webhook_externo_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  estado varchar(12) NOT NULL DEFAULT 'ATIVA' CHECK (estado IN ('ATIVA', 'DESCONECTADA', 'COM_ERRO')),
  criado_por uuid REFERENCES usuarios_administrativos(id) ON DELETE RESTRICT,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  desconectado_por uuid REFERENCES usuarios_administrativos(id) ON DELETE RESTRICT,
  desconectado_em timestamptz,
  credencial_apagada_em timestamptz,
  CONSTRAINT kidmais166_provedor_ambiente CHECK ((provedor = 'FALSO') = (ambiente = 'LOCAL')),
  CONSTRAINT kidmais166_credencial_inteira CHECK (
    (credencial_cifrada IS NULL AND credencial_iv IS NULL AND credencial_tag IS NULL AND chave_versao IS NULL AND credencial_apagada_em IS NOT NULL)
    OR (credencial_cifrada IS NOT NULL AND credencial_iv IS NOT NULL AND credencial_tag IS NOT NULL AND chave_versao IS NOT NULL AND credencial_apagada_em IS NULL)),
  CONSTRAINT kidmais166_credencial_so_desconectada CHECK (credencial_apagada_em IS NULL OR estado = 'DESCONECTADA'),
  CONSTRAINT kidmais166_desconexao CHECK ((estado = 'DESCONECTADA') = (desconectado_em IS NOT NULL)),
  CONSTRAINT kidmais166_provedor_empresa_versao_uk UNIQUE (empresa_id, versao),
  CONSTRAINT kidmais166_provedor_empresa_id_uk UNIQUE (empresa_id, id)
);
CREATE UNIQUE INDEX kidmais166_provedor_uma_ativa ON empresa_pix_provedor (empresa_id) WHERE estado <> 'DESCONECTADA';

-- Rota do webhook: só hash do código, empresa e conexão. Mantida pelos gatilhos da conexão (nasce com ela; some quando a
-- credencial é apagada, depois da drenagem).
CREATE TABLE pix_provedor_rotas (
  codigo_hash char(64) PRIMARY KEY CHECK (codigo_hash ~ '^[0-9a-f]{64}$'),
  empresa_id uuid NOT NULL,
  conexao_id uuid NOT NULL UNIQUE,
  CONSTRAINT kidmais166_rotas_conexao_fk FOREIGN KEY (empresa_id, conexao_id) REFERENCES empresa_pix_provedor (empresa_id, id) ON DELETE CASCADE
);
REVOKE ALL ON pix_provedor_rotas FROM PUBLIC;

CREATE TABLE parcela_cobrancas_pix (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  conexao_id uuid NOT NULL,
  pagamento_id uuid NOT NULL REFERENCES pagamentos(id) ON DELETE RESTRICT,
  plano_id uuid NOT NULL REFERENCES pagamento_planos(id) ON DELETE RESTRICT,
  parcela_id uuid NOT NULL REFERENCES pagamento_parcelas(id) ON DELETE RESTRICT,
  numero_parcela smallint NOT NULL CHECK (numero_parcela > 0),
  valor_centavos bigint NOT NULL CHECK (valor_centavos BETWEEN 1 AND 99999999999),
  vencimento date NOT NULL,
  parcela_vencimento date NOT NULL,
  id_externo varchar(100) CHECK (id_externo IS NULL OR id_externo ~ '^[A-Za-z0-9_-]{1,100}$'),
  copia_e_cola text CHECK (copia_e_cola IS NULL OR length(copia_e_cola) BETWEEN 20 AND 1000),
  expira_em timestamptz,
  estado varchar(12) NOT NULL DEFAULT 'CRIANDO'
    CHECK (estado IN ('CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO', 'CANCELADA', 'EXPIRADA', 'PAGA', 'FALHOU', 'CONFERIR')),
  cancelar boolean NOT NULL DEFAULT false,
  motivo_cancelamento varchar(30) CHECK (motivo_cancelamento IS NULL OR motivo_cancelamento ~ '^[A-Z_]{1,30}$'),
  pago_em timestamptz,
  taxa_centavos bigint CHECK (taxa_centavos IS NULL OR taxa_centavos >= 0),
  -- Comprovadamente não pagável no provedor (excluída, ausente na busca pela referência ou já paga). Só importa fora do
  -- conjunto aberto: CONFERIR sem esta marca ainda pode ser paga, então segura o QR estático, a nova emissão e a credencial.
  -- Não muda depois de marcada; só é limpa na reabertura (volta a CONFERIR quando o provedor a mostra pagável de novo).
  encerrada_no_provedor_em timestamptz,
  -- Última consulta da conciliação (qualquer desfecho: pendente, provedor fora, erro). O lote anda por ela: ninguém passa fome.
  consultado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Aviso do provedor ligado a esta cobrança e ainda não concluído por uma consulta completa (fila própria, qualquer estado).
  acordada_em timestamptz,
  -- Início da série atual de consultas sem conclusão (provedor fora, dado inconclusivo); 24 h assim = evidência SEM_CONCLUSAO.
  sem_conclusao_desde timestamptz,
  recebimento_id uuid REFERENCES pagamento_recebimentos(id) ON DELETE RESTRICT,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais166_cobranca_conexao_fk FOREIGN KEY (empresa_id, conexao_id) REFERENCES empresa_pix_provedor (empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT kidmais166_cobranca_empresa_id_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais166_cobranca_externo_uk UNIQUE (conexao_id, id_externo),
  CONSTRAINT kidmais166_cobranca_com_id CHECK (estado NOT IN ('ATIVA', 'CANCELANDO', 'CANCELADA', 'EXPIRADA', 'PAGA') OR id_externo IS NOT NULL),
  CONSTRAINT kidmais166_cobranca_paga CHECK ((estado = 'PAGA') = (recebimento_id IS NOT NULL))
);
-- Nunca dois QRs pagáveis da mesma parcela: CANCELANDO ainda pode receber até o provedor confirmar a exclusão.
CREATE UNIQUE INDEX kidmais166_cobranca_uma_aberta ON parcela_cobrancas_pix (parcela_id)
  WHERE estado IN ('CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO');
CREATE INDEX kidmais166_cobranca_abertas ON parcela_cobrancas_pix (empresa_id, consultado_em)
  WHERE estado IN ('CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO');
-- Baixadas: conferência de devolução e de segundo crédito pela referência, também pela última consulta.
CREATE INDEX kidmais166_cobranca_pagas ON parcela_cobrancas_pix (empresa_id, consultado_em) WHERE estado = 'PAGA';
CREATE INDEX kidmais166_cobranca_pagamento ON parcela_cobrancas_pix (pagamento_id);
-- Conferência periódica das cobranças em CONFERIR que ainda podem ser pagas (lote pela última consulta).
CREATE INDEX kidmais166_cobranca_conferir_pagavel ON parcela_cobrancas_pix (empresa_id, consultado_em)
  WHERE estado = 'CONFERIR' AND encerrada_no_provedor_em IS NULL;
CREATE UNIQUE INDEX kidmais166_cobranca_recebimento ON parcela_cobrancas_pix (recebimento_id) WHERE recebimento_id IS NOT NULL;
-- Acordadas por aviso (qualquer estado): fila da conciliação pela última consulta.
CREATE INDEX kidmais166_cobranca_acordadas ON parcela_cobrancas_pix (empresa_id, consultado_em) WHERE acordada_em IS NOT NULL;

CREATE TABLE pix_provedor_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  conexao_id uuid NOT NULL,
  provedor varchar(10) NOT NULL CHECK (provedor IN ('ASAAS', 'FALSO')),
  -- Id OPACO do provedor (o Asaas usa ids como evt_x&123): só tamanho e nenhum caractere de controle (C0, DEL, C1),
  -- o mesmo critério do leitor do aviso (evento.ts).
  evento_id varchar(100) NOT NULL CHECK (char_length(evento_id) BETWEEN 1 AND 100 AND evento_id !~ '[\x01-\x1f\x7f-\x9f]'),
  tipo varchar(60) NOT NULL CHECK (tipo ~ '^[A-Z_]{1,60}$'),
  pagamento_externo_id varchar(100) CHECK (pagamento_externo_id IS NULL OR pagamento_externo_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  -- externalReference do corpo, só quando é um UUID completo: liga o aviso à cobrança (nunca dá baixa).
  referencia uuid,
  -- Tratado só no banco (acorda a cobrança ligada ou abre a pendência); erro de banco = segue PENDENTE.
  estado varchar(12) NOT NULL DEFAULT 'PENDENTE' CHECK (estado IN ('PENDENTE', 'PROCESSADO', 'DESCARTADO')),
  recebido_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Última tentativa (qualquer desfecho); a fila anda por ela.
  tentado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  processado_em timestamptz,
  CONSTRAINT kidmais166_eventos_conexao_fk FOREIGN KEY (empresa_id, conexao_id) REFERENCES empresa_pix_provedor (empresa_id, id) ON DELETE RESTRICT,
  -- Uma entrega por VERSÃO da conexão: reconectada a mesma conta enquanto a anterior drena, o mesmo evento chega pelas duas
  -- rotas e cada versão guarda o seu; as duas acham a cobrança pela conta e a conciliação é idempotente por cobrança.
  CONSTRAINT kidmais166_eventos_uk UNIQUE (empresa_id, conexao_id, provedor, evento_id)
);
CREATE INDEX kidmais166_eventos_pendentes ON pix_provedor_eventos (empresa_id, tentado_em) WHERE estado = 'PENDENTE';
CREATE INDEX kidmais166_eventos_conexao_pendentes ON pix_provedor_eventos (conexao_id) WHERE estado = 'PENDENTE';
-- Pagamentos avisados com a nossa referência (cobrança ainda sem id): a conciliação os consulta.
CREATE INDEX kidmais166_eventos_referencia ON pix_provedor_eventos (empresa_id, referencia) WHERE referencia IS NOT NULL;

CREATE TABLE pix_a_conferir (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  cobranca_id uuid NOT NULL,
  parcela_id uuid NOT NULL REFERENCES pagamento_parcelas(id) ON DELETE RESTRICT,
  -- Fatos que abriram ou engrossaram a pendência: '<id do provedor>:<situação>', 'LISTA_LONGA', 'AVISO:<evento>' ou
  -- 'SEM_CONCLUSAO:<desde>'. Só identificadores, status e valores; cada uma com 1 a 200 caracteres, sem controle.
  evidencias text[] NOT NULL CHECK (cardinality(evidencias) BETWEEN 1 AND 1000 AND array_position(evidencias, NULL) IS NULL
    AND array_to_string(evidencias, E'\x01') ~ '^[^\x01-\x1f\x7f-\x9f]{1,200}(\x01[^\x01-\x1f\x7f-\x9f]{1,200})*$'),
  estado varchar(10) NOT NULL DEFAULT 'ABERTO' CHECK (estado IN ('ABERTO', 'RESOLVIDO')),
  resolvido_por uuid REFERENCES usuarios_administrativos(id) ON DELETE RESTRICT,
  resolvido_em timestamptz,
  -- A pessoa que resolve declara que conferiu no Asaas: nenhum caminho resolve sem essa confirmação.
  conferido_no_provedor boolean NOT NULL DEFAULT false,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais166_conferir_cobranca_fk FOREIGN KEY (empresa_id, cobranca_id) REFERENCES parcela_cobrancas_pix (empresa_id, id) ON DELETE RESTRICT,
  -- RESOLVIDO só com quem, quando e a conferência no provedor; ABERTO só sem a conferência.
  CONSTRAINT kidmais166_conferir_resolucao CHECK ((estado = 'RESOLVIDO') = (resolvido_em IS NOT NULL AND resolvido_por IS NOT NULL AND conferido_no_provedor)
    AND (estado = 'RESOLVIDO' OR NOT conferido_no_provedor))
);
CREATE UNIQUE INDEX kidmais166_conferir_uma_aberta ON pix_a_conferir (cobranca_id) WHERE estado = 'ABERTO';
CREATE INDEX kidmais166_conferir_abertos ON pix_a_conferir (empresa_id, parcela_id) WHERE estado = 'ABERTO';

-- Rodada de conciliação por empresa: dono e prazo da reserva (a rede roda FORA de transação; a reserva vence sozinha se o
-- processo cair), pedido de nova rodada (aviso chegou durante a rodada) e fim da última (ordem do rodízio entre empresas).
CREATE TABLE pix_conciliacao_rodadas (
  empresa_id uuid PRIMARY KEY REFERENCES empresas(id) ON DELETE RESTRICT,
  dono uuid,
  reservada_ate timestamptz,
  pedida_em timestamptz,
  concluida_em timestamptz,
  CONSTRAINT kidmais166_rodada_reserva CHECK ((dono IS NULL) = (reservada_ate IS NULL))
);
REVOKE ALL ON pix_conciliacao_rodadas FROM PUBLIC;

-- Empresa dona da parcela pela cadeia completa (nunca pelo pedido).
CREATE FUNCTION kidmais166_empresa_da_cadeia(parcela uuid, plano uuid, pagamento uuid) RETURNS uuid LANGUAGE sql STABLE
SET search_path = public, pg_catalog AS $f$
  SELECT f.empresa_id
    FROM pagamento_parcelas pp
    JOIN pagamento_planos pl ON pl.id = pp.plano_id
    JOIN pagamentos p ON p.id = pl.pagamento_id
    JOIN contrato_versoes v ON v.id = p.contrato_versao_id
    JOIN contratos c ON c.id = v.contrato_id
    JOIN fechamentos f ON f.id = c.fechamento_id
   WHERE pp.id = parcela AND pl.id = plano AND p.id = pagamento
$f$;

CREATE FUNCTION kidmais166_empresa_do_pagamento(pagamento uuid) RETURNS uuid LANGUAGE sql STABLE
SET search_path = public, pg_catalog AS $f$
  SELECT f.empresa_id FROM pagamentos p
    JOIN contrato_versoes v ON v.id = p.contrato_versao_id
    JOIN contratos c ON c.id = v.contrato_id
    JOIN fechamentos f ON f.id = c.fechamento_id
   WHERE p.id = pagamento
$f$;

-- Conexão: versão imutável; só estado, desconexão e o apagamento da credencial (depois da drenagem) mudam.
CREATE FUNCTION kidmais166_conexao_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '166: conexão Pix não é apagada (só desconectada)' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.credencial_cifrada IS NULL THEN
      RAISE EXCEPTION '166: conexão nasce com credencial' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id OR NEW.versao IS DISTINCT FROM OLD.versao
     OR NEW.provedor IS DISTINCT FROM OLD.provedor OR NEW.ambiente IS DISTINCT FROM OLD.ambiente OR NEW.conta_id IS DISTINCT FROM OLD.conta_id
     OR NEW.webhook_codigo_hash IS DISTINCT FROM OLD.webhook_codigo_hash OR NEW.webhook_token_hash IS DISTINCT FROM OLD.webhook_token_hash
     OR NEW.criado_por IS DISTINCT FROM OLD.criado_por OR NEW.criado_em IS DISTINCT FROM OLD.criado_em
     OR (OLD.webhook_externo_id IS NOT NULL AND NEW.webhook_externo_id IS DISTINCT FROM OLD.webhook_externo_id)
     OR (NEW.credencial_cifrada IS NOT NULL AND (NEW.credencial_cifrada IS DISTINCT FROM OLD.credencial_cifrada
         OR NEW.credencial_iv IS DISTINCT FROM OLD.credencial_iv OR NEW.credencial_tag IS DISTINCT FROM OLD.credencial_tag
         OR NEW.chave_versao IS DISTINCT FROM OLD.chave_versao)) THEN
    RAISE EXCEPTION '166: versão da conexão Pix é imutável' USING ERRCODE = '23514';
  END IF;
  IF OLD.estado = 'DESCONECTADA' AND NEW.estado <> 'DESCONECTADA' THEN
    RAISE EXCEPTION '166: conexão desconectada não volta' USING ERRCODE = '23514';
  END IF;
  -- Por CONTA (empresa, provedor, ambiente, conta_id), não por versão: a credencial só sai se uma versão mais nova da
  -- mesma conta ainda tem a dela (a consulta sempre usa a mais nova) ou se nenhuma versão da conta tem trabalho pendente
  -- (cobrança aberta, CONFERIR pagável, cobrança acordada por aviso ou aviso PENDENTE). A rota do webhook nunca é apagada.
  -- As versões da conta são travadas em ordem de id antes de conferir (mesma ordem do código).
  IF OLD.credencial_cifrada IS NOT NULL AND NEW.credencial_cifrada IS NULL THEN
    PERFORM 1 FROM empresa_pix_provedor WHERE empresa_id = NEW.empresa_id AND provedor = NEW.provedor AND ambiente = NEW.ambiente
      AND conta_id = NEW.conta_id ORDER BY id FOR UPDATE;
    IF NOT EXISTS (SELECT 1 FROM empresa_pix_provedor WHERE empresa_id = NEW.empresa_id AND provedor = NEW.provedor AND ambiente = NEW.ambiente
                   AND conta_id = NEW.conta_id AND versao > NEW.versao AND credencial_cifrada IS NOT NULL)
       AND (EXISTS (SELECT 1 FROM parcela_cobrancas_pix c JOIN empresa_pix_provedor v ON v.id = c.conexao_id
                    WHERE v.empresa_id = NEW.empresa_id AND v.provedor = NEW.provedor AND v.ambiente = NEW.ambiente AND v.conta_id = NEW.conta_id
                      AND (c.estado IN ('CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO') OR (c.estado = 'CONFERIR' AND c.encerrada_no_provedor_em IS NULL)
                           OR c.acordada_em IS NOT NULL))
         OR EXISTS (SELECT 1 FROM pix_provedor_eventos e JOIN empresa_pix_provedor v ON v.id = e.conexao_id
                    WHERE v.empresa_id = NEW.empresa_id AND v.provedor = NEW.provedor AND v.ambiente = NEW.ambiente AND v.conta_id = NEW.conta_id
                      AND e.estado = 'PENDENTE')) THEN
      RAISE EXCEPTION '166: credencial só é apagada depois de conciliar as cobranças abertas, acordadas e os avisos pendentes' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais166_conexao_imutavel BEFORE INSERT OR UPDATE OR DELETE ON empresa_pix_provedor
  FOR EACH ROW EXECUTE FUNCTION kidmais166_conexao_imutavel();
-- A rota nasce DEPOIS da linha (a FK da rota aponta para a conexão).
CREATE FUNCTION kidmais166_conexao_rota() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
BEGIN
  INSERT INTO pix_provedor_rotas (codigo_hash, empresa_id, conexao_id) VALUES (NEW.webhook_codigo_hash, NEW.empresa_id, NEW.id);
  RETURN NULL;
END $f$;
CREATE TRIGGER kidmais166_conexao_rota AFTER INSERT ON empresa_pix_provedor FOR EACH ROW EXECUTE FUNCTION kidmais166_conexao_rota();

-- Cobrança: posse provada pela cadeia, colunas de identidade imutáveis e transições fechadas.
CREATE FUNCTION kidmais166_cobranca_integra() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
DECLARE
  permitido text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '166: cobrança Pix não é apagada' USING ERRCODE = '23514';
  END IF;
  IF kidmais166_empresa_da_cadeia(NEW.parcela_id, NEW.plano_id, NEW.pagamento_id) IS DISTINCT FROM NEW.empresa_id THEN
    RAISE EXCEPTION '166: parcela, plano, pagamento e empresa da cobrança divergem' USING ERRCODE = '23514';
  END IF;
  IF NEW.recebimento_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pagamento_recebimentos r WHERE r.id = NEW.recebimento_id AND r.pagamento_id = NEW.pagamento_id
          AND r.status = 'CONFIRMADO' AND r.metadata_provedor->>'cobrancaPixId' = NEW.id::text) THEN
    RAISE EXCEPTION '166: recebimento da cobrança é de outro pagamento ou de outra cobrança' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.estado <> 'CRIANDO' OR NEW.id_externo IS NOT NULL OR NEW.recebimento_id IS NOT NULL OR NEW.encerrada_no_provedor_em IS NOT NULL THEN
      RAISE EXCEPTION '166: cobrança nasce CRIANDO, sem id externo' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM empresa_pix_provedor WHERE id = NEW.conexao_id AND empresa_id = NEW.empresa_id AND estado = 'ATIVA') THEN
      RAISE EXCEPTION '166: cobrança exige a conexão ativa da empresa' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id OR NEW.conexao_id IS DISTINCT FROM OLD.conexao_id
     OR NEW.pagamento_id IS DISTINCT FROM OLD.pagamento_id OR NEW.plano_id IS DISTINCT FROM OLD.plano_id
     OR NEW.parcela_id IS DISTINCT FROM OLD.parcela_id OR NEW.numero_parcela IS DISTINCT FROM OLD.numero_parcela
     OR NEW.valor_centavos IS DISTINCT FROM OLD.valor_centavos OR NEW.vencimento IS DISTINCT FROM OLD.vencimento
     OR NEW.parcela_vencimento IS DISTINCT FROM OLD.parcela_vencimento OR NEW.criado_em IS DISTINCT FROM OLD.criado_em
     OR (OLD.id_externo IS NOT NULL AND NEW.id_externo IS DISTINCT FROM OLD.id_externo)
     OR (OLD.recebimento_id IS NOT NULL AND NEW.recebimento_id IS DISTINCT FROM OLD.recebimento_id)
     OR (OLD.cancelar AND NOT NEW.cancelar)
     OR (OLD.encerrada_no_provedor_em IS NOT NULL AND NEW.encerrada_no_provedor_em IS NOT NULL
         AND NEW.encerrada_no_provedor_em IS DISTINCT FROM OLD.encerrada_no_provedor_em)
     OR (OLD.encerrada_no_provedor_em IS NOT NULL AND NEW.encerrada_no_provedor_em IS NULL AND NEW.estado <> 'CONFERIR') THEN
    RAISE EXCEPTION '166: identidade da cobrança Pix é imutável' USING ERRCODE = '23514';
  END IF;
  IF NEW.estado IS DISTINCT FROM OLD.estado THEN
    permitido := CASE OLD.estado
      WHEN 'CRIANDO' THEN ARRAY['ATIVA', 'INCERTA', 'FALHOU', 'CANCELANDO']
      WHEN 'INCERTA' THEN ARRAY['ATIVA', 'CANCELANDO', 'FALHOU', 'CONFERIR']
      WHEN 'ATIVA' THEN ARRAY['CANCELANDO', 'CANCELADA', 'EXPIRADA', 'PAGA', 'CONFERIR']
      WHEN 'CANCELANDO' THEN ARRAY['CANCELADA', 'EXPIRADA', 'PAGA', 'CONFERIR']
      -- Reabertura: o provedor mostrou a cobrança ainda pagável (exclusão não confirmada); volta a bloquear a parcela.
      WHEN 'CANCELADA' THEN ARRAY['CONFERIR']
      WHEN 'EXPIRADA' THEN ARRAY['CONFERIR']
      WHEN 'FALHOU' THEN ARRAY['CONFERIR']
      ELSE ARRAY[]::text[] END;
    IF NOT NEW.estado = ANY (permitido) THEN
      RAISE EXCEPTION '166: transição % → % recusada', OLD.estado, NEW.estado USING ERRCODE = '23514';
    END IF;
  END IF;
  NEW.atualizado_em := clock_timestamp();
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais166_cobranca_integra BEFORE INSERT OR UPDATE OR DELETE ON parcela_cobrancas_pix
  FOR EACH ROW EXECUTE FUNCTION kidmais166_cobranca_integra();

-- Conferir: a cobrança referida é da mesma empresa (FK composta) e a parcela é a da cobrança. Nasce aberta; aberta só ganha
-- evidências no fim da lista ou é resolvida (com a lista igual); resolvida não muda mais.
CREATE FUNCTION kidmais166_conferir_integro() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '166: item a conferir não é apagado' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM parcela_cobrancas_pix WHERE id = NEW.cobranca_id AND empresa_id = NEW.empresa_id AND parcela_id = NEW.parcela_id) THEN
    RAISE EXCEPTION '166: item a conferir fora da cobrança' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.estado <> 'ABERTO' THEN
    RAISE EXCEPTION '166: item a conferir nasce aberto' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id
       OR NEW.cobranca_id IS DISTINCT FROM OLD.cobranca_id OR NEW.parcela_id IS DISTINCT FROM OLD.parcela_id
       OR NEW.criado_em IS DISTINCT FROM OLD.criado_em OR OLD.estado = 'RESOLVIDO'
       OR NEW.evidencias[1:cardinality(OLD.evidencias)] IS DISTINCT FROM OLD.evidencias
       OR (NEW.estado = 'RESOLVIDO' AND NEW.evidencias IS DISTINCT FROM OLD.evidencias)) THEN
    RAISE EXCEPTION '166: item a conferir aberto só ganha evidências ou é resolvido; resolvido não muda' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais166_conferir_integro BEFORE INSERT OR UPDATE OR DELETE ON pix_a_conferir
  FOR EACH ROW EXECUTE FUNCTION kidmais166_conferir_integro();

-- Ponto comum de invalidação: marca para cancelar as cobranças abertas do pagamento (ou só da parcela). Sem rede.
-- A empresa é a da cadeia do próprio pagamento (o escopo é declarado só para esta escrita e restaurado em seguida).
CREATE FUNCTION kidmais166_invalidar(pagamento uuid, parcela uuid, motivo text) RETURNS void LANGUAGE plpgsql
SET search_path = public, pg_catalog AS $f$
DECLARE
  empresa uuid;
  anterior text;
BEGIN
  IF pagamento IS NULL THEN RETURN; END IF;
  empresa := kidmais166_empresa_do_pagamento(pagamento);
  IF empresa IS NULL THEN RETURN; END IF;
  anterior := current_setting('kidmais.pix_empresa', true);
  PERFORM set_config('kidmais.pix_empresa', empresa::text, true);
  UPDATE parcela_cobrancas_pix
     SET estado = CASE WHEN estado = 'ATIVA' THEN 'CANCELANDO' ELSE estado END,
         cancelar = true,
         motivo_cancelamento = coalesce(motivo_cancelamento, motivo)
   WHERE pagamento_id = pagamento AND (parcela IS NULL OR parcela_id = parcela)
     AND estado IN ('CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO') AND NOT (cancelar AND estado <> 'ATIVA');
  PERFORM set_config('kidmais.pix_empresa', coalesce(anterior, ''), true);
END $f$;

CREATE FUNCTION kidmais166_gatilho_invalidar() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
DECLARE
  linha record;
BEGIN
  IF TG_OP = 'DELETE' THEN linha := OLD; ELSE linha := NEW; END IF;
  CASE TG_TABLE_NAME
    WHEN 'pagamento_recebimento_alocacoes' THEN
      PERFORM kidmais166_invalidar((SELECT pagamento_id FROM pagamento_recebimentos WHERE id = linha.recebimento_id), linha.parcela_id, 'RECEBIMENTO');
    WHEN 'pagamento_recebimentos' THEN
      PERFORM kidmais166_invalidar(linha.pagamento_id, a.parcela_id, 'RECEBIMENTO')
         FROM pagamento_recebimento_alocacoes a WHERE a.recebimento_id = linha.id;
    WHEN 'pagamento_estornos' THEN
      PERFORM kidmais166_invalidar((SELECT pagamento_id FROM pagamento_recebimentos WHERE id = linha.recebimento_id), linha.parcela_id, 'ESTORNO');
    WHEN 'pagamento_parcelas' THEN
      PERFORM kidmais166_invalidar((SELECT pagamento_id FROM pagamento_planos WHERE id = linha.plano_id), linha.id, 'PARCELA_ALTERADA');
      IF TG_OP = 'UPDATE' AND NEW.plano_id IS DISTINCT FROM OLD.plano_id THEN
        PERFORM kidmais166_invalidar((SELECT pagamento_id FROM pagamento_planos WHERE id = OLD.plano_id), OLD.id, 'PARCELA_ALTERADA');
      END IF;
    WHEN 'pagamento_planos' THEN
      PERFORM kidmais166_invalidar(linha.pagamento_id, NULL, 'PLANO_ALTERADO');
    WHEN 'pagamento_cronogramas' THEN
      PERFORM kidmais166_invalidar(linha.pagamento_id, NULL, 'CRONOGRAMA_ALTERADO');
    WHEN 'pagamento_ajustes_contratuais' THEN
      PERFORM kidmais166_invalidar(linha.pagamento_id, NULL, 'AJUSTE_CONTRATUAL');
    WHEN 'pagamento_devolucoes' THEN
      PERFORM kidmais166_invalidar(linha.pagamento_id, NULL, 'DEVOLUCAO');
    WHEN 'pagamentos' THEN
      PERFORM kidmais166_invalidar(linha.id, NULL, 'PAGAMENTO_CANCELADO');
    WHEN 'contratos' THEN
      PERFORM kidmais166_invalidar(p.id, NULL, 'CONTRATO_CANCELADO')
         FROM pagamentos p JOIN contrato_versoes v ON v.id = p.contrato_versao_id WHERE v.contrato_id = linha.id;
    ELSE
      RAISE EXCEPTION '166: gatilho de invalidação em tabela inesperada %', TG_TABLE_NAME;
  END CASE;
  RETURN NULL;
END $f$;

CREATE TRIGGER kidmais166_invalidar_alocacao AFTER INSERT OR UPDATE OR DELETE ON pagamento_recebimento_alocacoes
  FOR EACH ROW EXECUTE FUNCTION kidmais166_gatilho_invalidar();
CREATE TRIGGER kidmais166_invalidar_recebimento AFTER UPDATE OF status ON pagamento_recebimentos
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION kidmais166_gatilho_invalidar();
CREATE TRIGGER kidmais166_invalidar_estorno AFTER INSERT OR UPDATE OF status, valor ON pagamento_estornos
  FOR EACH ROW EXECUTE FUNCTION kidmais166_gatilho_invalidar();
CREATE TRIGGER kidmais166_invalidar_parcela AFTER UPDATE ON pagamento_parcelas
  FOR EACH ROW WHEN (OLD.valor_previsto IS DISTINCT FROM NEW.valor_previsto OR OLD.vencimento IS DISTINCT FROM NEW.vencimento
    OR OLD.plano_id IS DISTINCT FROM NEW.plano_id OR OLD.status IS DISTINCT FROM NEW.status OR OLD.numero IS DISTINCT FROM NEW.numero)
  EXECUTE FUNCTION kidmais166_gatilho_invalidar();
CREATE TRIGGER kidmais166_invalidar_plano AFTER INSERT OR UPDATE OF status ON pagamento_planos
  FOR EACH ROW EXECUTE FUNCTION kidmais166_gatilho_invalidar();
CREATE TRIGGER kidmais166_invalidar_cronograma AFTER INSERT OR UPDATE ON pagamento_cronogramas
  FOR EACH ROW EXECUTE FUNCTION kidmais166_gatilho_invalidar();
CREATE TRIGGER kidmais166_invalidar_ajuste AFTER INSERT ON pagamento_ajustes_contratuais
  FOR EACH ROW EXECUTE FUNCTION kidmais166_gatilho_invalidar();
CREATE TRIGGER kidmais166_invalidar_devolucao AFTER INSERT OR UPDATE ON pagamento_devolucoes
  FOR EACH ROW EXECUTE FUNCTION kidmais166_gatilho_invalidar();
CREATE TRIGGER kidmais166_invalidar_pagamento AFTER UPDATE OF status ON pagamentos
  FOR EACH ROW WHEN (NEW.status = 'CANCELADO' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION kidmais166_gatilho_invalidar();
CREATE TRIGGER kidmais166_invalidar_contrato AFTER UPDATE OF status ON contratos
  FOR EACH ROW WHEN (NEW.status = 'CANCELADO' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION kidmais166_gatilho_invalidar();

-- Ator SISTEMA em RECEBIMENTO_CONFIRMADO: só com a cobrança Pix aberta do MESMO pagamento e o recebimento dela.
DO $$
DECLARE
  nome text;
BEGIN
  SELECT conname INTO nome FROM pg_constraint WHERE conrelid = 'public.pagamento_eventos'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%PENDENCIA_SUPERADA%' AND pg_get_constraintdef(oid) LIKE '%SISTEMA%';
  EXECUTE format('ALTER TABLE pagamento_eventos DROP CONSTRAINT %I', nome);
  EXECUTE format($c$ALTER TABLE pagamento_eventos ADD CONSTRAINT %I CHECK (
    (ator_tipo = 'USUARIO' AND usuario_id IS NOT NULL)
    OR (ator_tipo = 'SISTEMA' AND usuario_id IS NULL AND tipo = 'PENDENCIA_SUPERADA')
    OR (ator_tipo = 'SISTEMA' AND usuario_id IS NULL AND tipo = 'RECEBIMENTO_CONFIRMADO' AND resultado ? 'cobrancaPixId'))$c$, nome);
END $$;

CREATE FUNCTION kidmais166_evento_sistema_pix() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
DECLARE
  empresa uuid;
  anterior text;
  ok boolean;
BEGIN
  empresa := kidmais166_empresa_do_pagamento(NEW.pagamento_id);
  anterior := current_setting('kidmais.pix_empresa', true);
  PERFORM set_config('kidmais.pix_empresa', coalesce(empresa::text, ''), true);
  SELECT EXISTS (
    SELECT 1 FROM parcela_cobrancas_pix c
      JOIN pagamento_recebimentos r ON r.id::text = NEW.resultado->>'movimentoId'
     WHERE c.id::text = NEW.resultado->>'cobrancaPixId' AND c.pagamento_id = NEW.pagamento_id AND c.empresa_id = empresa
       AND c.estado IN ('ATIVA', 'CANCELANDO') AND c.recebimento_id IS NULL
       AND r.pagamento_id = NEW.pagamento_id AND r.meio_pagamento = 'PIX' AND r.metadata_provedor->>'cobrancaPixId' = c.id::text) INTO ok;
  PERFORM set_config('kidmais.pix_empresa', coalesce(anterior, ''), true);
  IF NOT ok THEN
    RAISE EXCEPTION '166: evento SISTEMA sem cobrança Pix aberta deste pagamento' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais166_evento_sistema_pix BEFORE INSERT ON pagamento_eventos
  FOR EACH ROW WHEN (NEW.ator_tipo = 'SISTEMA' AND NEW.tipo = 'RECEBIMENTO_CONFIRMADO') EXECUTE FUNCTION kidmais166_evento_sistema_pix();

-- Rota do webhook: devolve só empresa e conexão do código.
CREATE FUNCTION kidmais166_rota_webhook(hash text) RETURNS TABLE (empresa_id uuid, conexao_id uuid) LANGUAGE sql STABLE
SET search_path = public, pg_catalog AS $f$
  SELECT r.empresa_id, r.conexao_id FROM pix_provedor_rotas r WHERE r.codigo_hash = hash
$f$;

ALTER TABLE empresa_pix_provedor ENABLE ROW LEVEL SECURITY;
ALTER TABLE empresa_pix_provedor FORCE ROW LEVEL SECURITY;
ALTER TABLE parcela_cobrancas_pix ENABLE ROW LEVEL SECURITY;
ALTER TABLE parcela_cobrancas_pix FORCE ROW LEVEL SECURITY;
ALTER TABLE pix_provedor_eventos ENABLE ROW LEVEL SECURITY;
ALTER TABLE pix_provedor_eventos FORCE ROW LEVEL SECURITY;
ALTER TABLE pix_a_conferir ENABLE ROW LEVEL SECURITY;
ALTER TABLE pix_a_conferir FORCE ROW LEVEL SECURITY;
CREATE POLICY kidmais166_provedor_empresa ON empresa_pix_provedor USING (kidmais166_alcance(empresa_id)) WITH CHECK (kidmais166_alcance(empresa_id));
CREATE POLICY kidmais166_cobrancas_empresa ON parcela_cobrancas_pix USING (kidmais166_alcance(empresa_id)) WITH CHECK (kidmais166_alcance(empresa_id));
CREATE POLICY kidmais166_eventos_empresa ON pix_provedor_eventos USING (kidmais166_alcance(empresa_id)) WITH CHECK (kidmais166_alcance(empresa_id));
CREATE POLICY kidmais166_conferir_empresa ON pix_a_conferir USING (kidmais166_alcance(empresa_id)) WITH CHECK (kidmais166_alcance(empresa_id));

COMMIT;
