-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 166: baixa automática do Pix das parcelas pela conta Asaas do buffet (L1)
-- Arquivo: 20261216_166_pix_parcela_provedor.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Plano baixa automatica do Pix das festas 20261216" (tarefa e revisão r2 após o Astra). Classe A
-- (dinheiro, credencial e dado pessoal): exige revisão e o sim de Felipe antes de qualquer ambiente.
--
-- Regra (desenho "confirmar com um clique", aprovado por Felipe): o sistema nunca grava dinheiro nem altera o Asaas sozinho.
-- Só emite a cobrança, lê e mantém a lista pix_a_conferir. O recebimento é gravado por uma pessoa autorizada (clique), no
-- servidor, com ela como autora; a cobrança antiga é aposentada só do nosso lado e continua sendo lida.
--
-- O que muda:
--   empresa_pix_provedor   — conexão do buffet com o provedor, uma VERSÃO imutável por conexão (credencial cifrada no
--                            servidor; o banco só vê bytes). No máximo uma ativa por empresa. A credencial só pode ser
--                            apagada depois da drenagem da conta.
--   pix_provedor_rotas     — código opaco do webhook (hash) → empresa e conexão. Sem dado pessoal nem credencial; sem RLS
--                            para que a rota do webhook ache a empresa sem leitura global das tabelas protegidas.
--   parcela_cobrancas_pix  — cobrança Pix dinâmica de uma parcela. No máximo UMA aberta por parcela (índice parcial).
--                            Aposentada (CANCELADA/EXPIRADA) segue lida até uma leitura completa provar que não é mais pagável.
--   pix_provedor_eventos   — avisos do webhook, idempotentes por (empresa, conexão, provedor, evento); só identificadores.
--   pix_conciliacao_rodadas — reserva da rodada de conciliação por empresa; sem dado pessoal e sem RLS (ordem das empresas).
--   pix_a_conferir         — lista da equipe: PRONTO (crédito exato, pronto para confirmar com um clique) ou CONFERIR. Uma
--                            aberta por cobrança; PRONTO só desce a CONFERIR; resolvida (CONFIRMADO, REGISTRADO_MANUAL ou
--                            NAO_ERA_PAGAMENTO, com quem e quando) não muda mais.
--   pix_cobranca_vistos    — fatos e ids do provedor já vistos por cobrança (fora do resumo de 20 evidências): fato repetido
--                            não é novo; id descoberto é relido na próxima consulta.
--   Invalidação            — um ponto comum (kidmais166_invalidar) chamado por gatilhos nas tabelas que mudam parcela,
--                            plano, cronograma, recebimento, estorno, devolução, ajuste, pagamento e contrato: aposenta a
--                            cobrança aberta (CANCELADA), na mesma transação e sem rede; poupa a cobrança do próprio recebimento.
--
-- Isolamento: RLS forçada (vale para o dono) nas cinco tabelas de empresa; cada transação declara a empresa com
-- set_config('kidmais.pix_empresa', <uuid>, true). Não existe configuração de leitura global.
-- Trava: CREATE TRIGGER pega trava nas tabelas financeiras até o COMMIT. Nenhuma tabela existente muda de forma.
-- Rollback: database/rollback/20261216_166_pix_parcela_provedor_down.sql.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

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
     OR to_regclass('public.pix_a_conferir') IS NOT NULL OR to_regclass('public.pix_conciliacao_rodadas') IS NOT NULL
     OR to_regclass('public.pix_cobranca_vistos') IS NOT NULL THEN
    RAISE EXCEPTION '166: tabela do Pix por provedor já existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais166\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais166\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND starts_with(relname, 'kidmais166_')) THEN
    RAISE EXCEPTION '166: objeto kidmais166_* já existe (colisão de nome)';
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
  CONSTRAINT kidmais166_desconexao CHECK ((estado = 'DESCONECTADA') = (desconectado_em IS NOT NULL) AND (desconectado_por IS NULL OR desconectado_em IS NOT NULL)),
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
    CHECK (estado IN ('CRIANDO', 'INCERTA', 'ATIVA', 'CANCELADA', 'EXPIRADA', 'PAGA', 'FALHOU')),
  -- Motivo da aposentadoria (CANCELADA/EXPIRADA): só do nosso lado; nada é apagado no provedor.
  motivo_cancelamento varchar(30) CHECK (motivo_cancelamento IS NULL OR motivo_cancelamento ~ '^[A-Z_]{1,30}$'),
  pago_em timestamptz,
  taxa_centavos bigint CHECK (taxa_centavos IS NULL OR taxa_centavos >= 0),
  -- Aposentada comprovadamente não pagável no provedor (leitura completa: excluída, ausente na busca ou já creditada). Sem
  -- esta marca a aposentada segue na fila de leitura e segura a credencial. Marcada, não muda de valor; só é limpa quando uma
  -- leitura posterior prova pagamento pagável de novo (volta à fila e segura a credencial).
  encerrada_no_provedor_em timestamptz,
  -- Última consulta da conciliação (qualquer desfecho: pendente, provedor fora, erro). O lote anda por ela: ninguém passa fome.
  consultado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Aviso do provedor ligado a esta cobrança e ainda não concluído por uma consulta completa (fila própria, qualquer estado).
  acordada_em timestamptz,
  -- Início da série atual de consultas sem conclusão (provedor fora, dado inconclusivo); 24 h assim = evidência SEM_CONCLUSAO.
  sem_conclusao_desde timestamptz,
  -- Contador monotônico dos avisos do provedor ligados a esta cobrança; o clique compara sob a trava da conta (só sobe).
  avisos_ligados bigint NOT NULL DEFAULT 0 CHECK (avisos_ligados >= 0),
  recebimento_id uuid REFERENCES pagamento_recebimentos(id) ON DELETE RESTRICT,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais166_cobranca_conexao_fk FOREIGN KEY (empresa_id, conexao_id) REFERENCES empresa_pix_provedor (empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT kidmais166_cobranca_empresa_id_uk UNIQUE (empresa_id, id),
  CONSTRAINT kidmais166_cobranca_externo_uk UNIQUE (conexao_id, id_externo),
  CONSTRAINT kidmais166_cobranca_com_id CHECK (estado NOT IN ('ATIVA', 'PAGA') OR id_externo IS NOT NULL),
  CONSTRAINT kidmais166_cobranca_paga CHECK ((estado = 'PAGA') = (recebimento_id IS NOT NULL)),
  CONSTRAINT kidmais166_cobranca_encerrada CHECK (encerrada_no_provedor_em IS NULL OR estado IN ('CANCELADA', 'EXPIRADA')),
  -- Combinações inteiras (r10 vizinho d): PAGA com data e tarifa (e só ela); motivo só na aposentada (e sempre nela);
  -- validade do QR só com o QR.
  CONSTRAINT kidmais166_cobranca_paga_dados CHECK ((estado = 'PAGA') = (pago_em IS NOT NULL) AND (pago_em IS NULL) = (taxa_centavos IS NULL)),
  CONSTRAINT kidmais166_cobranca_motivo CHECK ((estado IN ('CANCELADA', 'EXPIRADA')) = (motivo_cancelamento IS NOT NULL)),
  CONSTRAINT kidmais166_cobranca_qr CHECK (expira_em IS NULL OR copia_e_cola IS NOT NULL)
);
-- Uma cobrança aberta por parcela. A aposentada que ainda pode ser paga não conta aqui: crédito nela abre CONFERIR.
CREATE UNIQUE INDEX kidmais166_cobranca_uma_aberta ON parcela_cobrancas_pix (parcela_id)
  WHERE estado IN ('CRIANDO', 'INCERTA', 'ATIVA');
CREATE INDEX kidmais166_cobranca_abertas ON parcela_cobrancas_pix (empresa_id, consultado_em)
  WHERE estado IN ('CRIANDO', 'INCERTA', 'ATIVA');
-- Baixadas: conferência de devolução e de segundo crédito pela referência, também pela última consulta.
CREATE INDEX kidmais166_cobranca_pagas ON parcela_cobrancas_pix (empresa_id, consultado_em) WHERE estado = 'PAGA';
CREATE INDEX kidmais166_cobranca_pagamento ON parcela_cobrancas_pix (pagamento_id);
-- Aposentadas que ainda podem ser pagas: leitura periódica (lote pela última consulta).
CREATE INDEX kidmais166_cobranca_aposentadas ON parcela_cobrancas_pix (empresa_id, consultado_em)
  WHERE estado IN ('CANCELADA', 'EXPIRADA') AND encerrada_no_provedor_em IS NULL;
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
  -- PENDENTE nunca tem processado_em; PROCESSADO sempre tem (DESCARTADO pode nascer descartado, sem tratamento).
  CONSTRAINT kidmais166_eventos_processado CHECK ((estado = 'PENDENTE' AND processado_em IS NULL) OR (estado = 'PROCESSADO' AND processado_em IS NOT NULL)
    OR estado = 'DESCARTADO'),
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
  -- PRONTO: crédito exato visto, a equipe confirma com um clique. CONFERIR: qualquer outra coisa. PRONTO só desce a CONFERIR.
  tipo varchar(8) NOT NULL CHECK (tipo IN ('PRONTO', 'CONFERIR')),
  -- Resumo das evidências (no máximo 20; o total conta todas): '<id do provedor>:<situação>', 'LISTA_LONGA', 'AVISO:<evento>'
  -- ou 'SEM_CONCLUSAO:<desde>'. Só identificadores, status e valores; cada uma com 1 a 200 caracteres, sem controle.
  evidencias text[] NOT NULL CHECK (cardinality(evidencias) BETWEEN 1 AND 20 AND array_position(evidencias, NULL) IS NULL
    AND array_to_string(evidencias, E'\x01') ~ '^[^\x01-\x1f\x7f-\x9f]{1,200}(\x01[^\x01-\x1f\x7f-\x9f]{1,200})*$'),
  evidencias_total integer NOT NULL CHECK (evidencias_total >= cardinality(evidencias)),
  -- Sobe a cada mudança: o clique só grava se a linha ainda é a que a pessoa viu.
  revisao integer NOT NULL DEFAULT 1 CHECK (revisao > 0),
  -- O crédito sugerido (obrigatório em PRONTO): id do pagamento no provedor, valor, taxa e data.
  sugestao_pagamento_id varchar(100) CHECK (sugestao_pagamento_id IS NULL OR sugestao_pagamento_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  sugestao_valor_centavos bigint CHECK (sugestao_valor_centavos IS NULL OR sugestao_valor_centavos > 0),
  sugestao_taxa_centavos bigint CHECK (sugestao_taxa_centavos IS NULL OR sugestao_taxa_centavos >= 0),
  sugestao_pago_em date,
  estado varchar(10) NOT NULL DEFAULT 'ABERTO' CHECK (estado IN ('ABERTO', 'RESOLVIDO')),
  resolucao varchar(20) CHECK (resolucao IS NULL OR resolucao IN ('CONFIRMADO', 'REGISTRADO_MANUAL', 'NAO_ERA_PAGAMENTO')),
  resolvido_por uuid REFERENCES usuarios_administrativos(id) ON DELETE RESTRICT,
  resolvido_em timestamptz,
  recebimento_id uuid REFERENCES pagamento_recebimentos(id) ON DELETE RESTRICT,
  -- "Não era pagamento" exige a declaração de quem resolve de que conferiu no Asaas.
  conferido_no_provedor boolean NOT NULL DEFAULT false,
  -- "Registrei à mão": o crédito do provedor que o recebimento registra, qualificado pela conta (ASAAS:<ambiente>:<conta>:
  -- <empresa>:<id>, ou o hash). Os demais créditos vistos sem destino voltam numa linha nova.
  credito_registrado varchar(160) CHECK (credito_registrado IS NULL OR credito_registrado ~ '^ASAAS:[A-Za-z0-9_:.-]{1,154}$'),
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais166_conferir_cobranca_fk FOREIGN KEY (empresa_id, cobranca_id) REFERENCES parcela_cobrancas_pix (empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT kidmais166_conferir_pronto CHECK (tipo <> 'PRONTO' OR (sugestao_pagamento_id IS NOT NULL AND sugestao_valor_centavos IS NOT NULL
    AND sugestao_taxa_centavos IS NOT NULL AND sugestao_pago_em IS NOT NULL)),
  -- Sugestão inteira ou nenhuma (nunca parte do crédito).
  CONSTRAINT kidmais166_conferir_sugestao CHECK (num_nulls(sugestao_pagamento_id, sugestao_valor_centavos, sugestao_taxa_centavos, sugestao_pago_em) IN (0, 4)),
  -- Dois estados separados (r10 nº 6). ABERTO: nenhum campo da resolução (nem quem, nem quando, nem recebimento, nem a
  -- declaração). RESOLVIDO: resolução, quem e quando; recebimento exatamente em CONFIRMADO/REGISTRADO_MANUAL; a declaração
  -- de conferência exatamente em NAO_ERA_PAGAMENTO.
  CONSTRAINT kidmais166_conferir_resolucao CHECK (
    (estado = 'ABERTO' AND resolucao IS NULL AND resolvido_por IS NULL AND resolvido_em IS NULL AND recebimento_id IS NULL
      AND NOT conferido_no_provedor AND credito_registrado IS NULL)
    OR (estado = 'RESOLVIDO' AND resolucao IS NOT NULL AND resolvido_por IS NOT NULL AND resolvido_em IS NOT NULL
      AND (resolucao IN ('CONFIRMADO', 'REGISTRADO_MANUAL')) = (recebimento_id IS NOT NULL)
      AND (resolucao = 'NAO_ERA_PAGAMENTO') = conferido_no_provedor
      AND (credito_registrado IS NULL OR resolucao = 'REGISTRADO_MANUAL')))
);
CREATE UNIQUE INDEX kidmais166_conferir_uma_aberta ON pix_a_conferir (cobranca_id) WHERE estado = 'ABERTO';
CREATE INDEX kidmais166_conferir_abertos ON pix_a_conferir (empresa_id, parcela_id) WHERE estado = 'ABERTO';

-- Fatos e ids do provedor já vistos por cobrança: imutáveis, sem dado pessoal (só ids, status e valores).
CREATE TABLE pix_cobranca_vistos (
  empresa_id uuid NOT NULL,
  cobranca_id uuid NOT NULL,
  tipo varchar(4) NOT NULL CHECK (tipo IN ('FATO', 'ID')),
  valor varchar(200) NOT NULL CHECK (char_length(valor) BETWEEN 1 AND 200 AND valor !~ '[\x01-\x1f\x7f-\x9f]'
    AND (tipo = 'FATO' OR valor ~ '^[A-Za-z0-9_-]{1,100}$')),
  visto_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (cobranca_id, tipo, valor),
  CONSTRAINT kidmais166_vistos_cobranca_fk FOREIGN KEY (empresa_id, cobranca_id) REFERENCES parcela_cobrancas_pix (empresa_id, id) ON DELETE RESTRICT
);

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
  -- (cobrança aberta, aposentada ainda pagável, acordada por aviso, com linha aberta na lista ou aviso PENDENTE). A rota do webhook nunca é apagada.
  -- As versões da conta são travadas em ordem de id antes de conferir (mesma ordem do código).
  IF OLD.credencial_cifrada IS NOT NULL AND NEW.credencial_cifrada IS NULL THEN
    PERFORM 1 FROM empresa_pix_provedor WHERE empresa_id = NEW.empresa_id AND provedor = NEW.provedor AND ambiente = NEW.ambiente
      AND conta_id = NEW.conta_id ORDER BY id FOR UPDATE;
    IF NOT EXISTS (SELECT 1 FROM empresa_pix_provedor WHERE empresa_id = NEW.empresa_id AND provedor = NEW.provedor AND ambiente = NEW.ambiente
                   AND conta_id = NEW.conta_id AND versao > NEW.versao AND credencial_cifrada IS NOT NULL)
       AND (EXISTS (SELECT 1 FROM parcela_cobrancas_pix c JOIN empresa_pix_provedor v ON v.id = c.conexao_id
                    WHERE v.empresa_id = NEW.empresa_id AND v.provedor = NEW.provedor AND v.ambiente = NEW.ambiente AND v.conta_id = NEW.conta_id
                      AND (c.estado IN ('CRIANDO', 'INCERTA', 'ATIVA')
                           OR (c.estado IN ('CANCELADA', 'EXPIRADA') AND c.encerrada_no_provedor_em IS NULL)
                           OR c.acordada_em IS NOT NULL
                           OR EXISTS (SELECT 1 FROM pix_a_conferir l WHERE l.cobranca_id = c.id AND l.estado = 'ABERTO')))
         OR EXISTS (SELECT 1 FROM pix_provedor_eventos e JOIN empresa_pix_provedor v ON v.id = e.conexao_id
                    WHERE v.empresa_id = NEW.empresa_id AND v.provedor = NEW.provedor AND v.ambiente = NEW.ambiente AND v.conta_id = NEW.conta_id
                      AND e.estado = 'PENDENTE')) THEN
      RAISE EXCEPTION '166: credencial só é apagada depois de conciliar as cobranças abertas, aposentadas pagáveis, acordadas, a lista e os avisos pendentes' USING ERRCODE = '23514';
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
    IF NEW.estado <> 'CRIANDO' OR NEW.id_externo IS NOT NULL OR NEW.recebimento_id IS NOT NULL OR NEW.encerrada_no_provedor_em IS NOT NULL
       OR NEW.avisos_ligados <> 0 THEN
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
     OR (OLD.motivo_cancelamento IS NOT NULL AND NEW.motivo_cancelamento IS DISTINCT FROM OLD.motivo_cancelamento)
     OR (OLD.encerrada_no_provedor_em IS NOT NULL AND NEW.encerrada_no_provedor_em IS NOT NULL
         AND NEW.encerrada_no_provedor_em IS DISTINCT FROM OLD.encerrada_no_provedor_em)
     OR NEW.avisos_ligados < OLD.avisos_ligados THEN
    RAISE EXCEPTION '166: identidade da cobrança Pix é imutável' USING ERRCODE = '23514';
  END IF;
  IF NEW.estado IS DISTINCT FROM OLD.estado THEN
    -- Aposentar (CANCELADA/EXPIRADA) é só do nosso lado; aposentada, paga e falha não voltam.
    permitido := CASE OLD.estado
      WHEN 'CRIANDO' THEN ARRAY['ATIVA', 'INCERTA', 'FALHOU', 'CANCELADA', 'EXPIRADA']
      WHEN 'INCERTA' THEN ARRAY['ATIVA', 'FALHOU', 'CANCELADA', 'EXPIRADA']
      WHEN 'ATIVA' THEN ARRAY['CANCELADA', 'EXPIRADA', 'PAGA']
      ELSE ARRAY[]::text[] END;
    IF NEW.estado IN ('CANCELADA', 'EXPIRADA') AND NEW.motivo_cancelamento IS NULL THEN
      RAISE EXCEPTION '166: cobrança aposentada exige o motivo' USING ERRCODE = '23514';
    END IF;
    IF NOT NEW.estado = ANY (permitido) THEN
      RAISE EXCEPTION '166: transição % → % recusada', OLD.estado, NEW.estado USING ERRCODE = '23514';
    END IF;
  END IF;
  NEW.atualizado_em := clock_timestamp();
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais166_cobranca_integra BEFORE INSERT OR UPDATE OR DELETE ON parcela_cobrancas_pix
  FOR EACH ROW EXECUTE FUNCTION kidmais166_cobranca_integra();

-- Lista: a cobrança referida é da mesma empresa (FK composta) e a parcela é a da cobrança. Nasce aberta na revisão 1; aberta
-- muda sempre com revisão + 1, PRONTO só desce a CONFERIR, o total de evidências não diminui e a resolução não mexe nas
-- evidências. CONFIRMADO só de PRONTO. O recebimento da resolução é confirmado, do pagamento da cobrança e alocado na parcela.
-- Resolvida não muda mais.
CREATE FUNCTION kidmais166_conferir_integro() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '166: item a conferir não é apagado' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM parcela_cobrancas_pix WHERE id = NEW.cobranca_id AND empresa_id = NEW.empresa_id AND parcela_id = NEW.parcela_id) THEN
    RAISE EXCEPTION '166: item a conferir fora da cobrança' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.estado <> 'ABERTO' OR NEW.revisao <> 1 THEN
      RAISE EXCEPTION '166: item a conferir nasce aberto na revisão 1' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id
     OR NEW.cobranca_id IS DISTINCT FROM OLD.cobranca_id OR NEW.parcela_id IS DISTINCT FROM OLD.parcela_id
     OR NEW.criado_em IS DISTINCT FROM OLD.criado_em OR OLD.estado = 'RESOLVIDO'
     OR NEW.revisao IS DISTINCT FROM OLD.revisao + 1
     OR (OLD.tipo = 'CONFERIR' AND NEW.tipo = 'PRONTO')
     OR NEW.evidencias_total < OLD.evidencias_total
     OR (NEW.estado = 'RESOLVIDO' AND (NEW.evidencias IS DISTINCT FROM OLD.evidencias OR NEW.tipo IS DISTINCT FROM OLD.tipo
         OR NEW.evidencias_total IS DISTINCT FROM OLD.evidencias_total))
     OR (NEW.resolucao = 'CONFIRMADO' AND OLD.tipo <> 'PRONTO') THEN
    RAISE EXCEPTION '166: item a conferir aberto só ganha evidências, desce a CONFERIR ou é resolvido; resolvido não muda' USING ERRCODE = '23514';
  END IF;
  IF NEW.recebimento_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pagamento_recebimentos r JOIN parcela_cobrancas_pix c ON c.id = NEW.cobranca_id
         JOIN pagamento_recebimento_alocacoes a ON a.recebimento_id = r.id AND a.parcela_id = NEW.parcela_id
        WHERE r.id = NEW.recebimento_id AND r.pagamento_id = c.pagamento_id AND r.status = 'CONFIRMADO') THEN
    RAISE EXCEPTION '166: recebimento da resolução é de outro pagamento ou de outra parcela' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais166_conferir_integro BEFORE INSERT OR UPDATE OR DELETE ON pix_a_conferir
  FOR EACH ROW EXECUTE FUNCTION kidmais166_conferir_integro();

-- Vistos: só nascem, da cobrança da mesma empresa (FK composta); nunca mudam nem são apagados.
CREATE FUNCTION kidmais166_vistos_imutaveis() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
BEGIN
  RAISE EXCEPTION '166: visto do provedor não muda nem é apagado' USING ERRCODE = '23514';
END $f$;
CREATE TRIGGER kidmais166_vistos_imutaveis BEFORE UPDATE OR DELETE ON pix_cobranca_vistos
  FOR EACH ROW EXECUTE FUNCTION kidmais166_vistos_imutaveis();

-- Ponto comum de invalidação: aposenta (CANCELADA, só do nosso lado) as cobranças abertas do pagamento (ou só da parcela),
-- menos a do próprio recebimento (poupar = metadata cobrancaPixId do recebimento que o clique grava) e a que já tem
-- recebimento confirmado ligado a ela (a mudança de status da parcela, na mesma transação do clique, não a aposenta). Sem rede.
-- A empresa é a da cadeia do próprio pagamento (o escopo é declarado só para esta escrita e restaurado em seguida).
CREATE FUNCTION kidmais166_invalidar(pagamento uuid, parcela uuid, motivo text, poupar text) RETURNS void LANGUAGE plpgsql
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
     SET estado = 'CANCELADA', motivo_cancelamento = coalesce(motivo_cancelamento, motivo)
   WHERE pagamento_id = pagamento AND (parcela IS NULL OR parcela_id = parcela)
     AND estado IN ('CRIANDO', 'INCERTA', 'ATIVA') AND id::text IS DISTINCT FROM poupar
     AND NOT EXISTS (SELECT 1 FROM pagamento_recebimentos r WHERE r.pagamento_id = pagamento AND r.status = 'CONFIRMADO'
                       AND r.metadata_provedor->>'cobrancaPixId' = parcela_cobrancas_pix.id::text);
  PERFORM set_config('kidmais.pix_empresa', coalesce(anterior, ''), true);
END $f$;

CREATE FUNCTION kidmais166_gatilho_invalidar() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
DECLARE
  linha record;
BEGIN
  IF TG_OP = 'DELETE' THEN linha := OLD; ELSE linha := NEW; END IF;
  CASE TG_TABLE_NAME
    WHEN 'pagamento_recebimento_alocacoes' THEN
      PERFORM kidmais166_invalidar(r.pagamento_id, linha.parcela_id, 'RECEBIMENTO', r.metadata_provedor->>'cobrancaPixId')
         FROM pagamento_recebimentos r WHERE r.id = linha.recebimento_id;
    WHEN 'pagamento_recebimentos' THEN
      PERFORM kidmais166_invalidar(linha.pagamento_id, a.parcela_id, 'RECEBIMENTO', linha.metadata_provedor->>'cobrancaPixId')
         FROM pagamento_recebimento_alocacoes a WHERE a.recebimento_id = linha.id;
    WHEN 'pagamento_estornos' THEN
      PERFORM kidmais166_invalidar((SELECT pagamento_id FROM pagamento_recebimentos WHERE id = linha.recebimento_id), linha.parcela_id, 'ESTORNO', NULL);
    WHEN 'pagamento_parcelas' THEN
      PERFORM kidmais166_invalidar((SELECT pagamento_id FROM pagamento_planos WHERE id = linha.plano_id), linha.id, 'PARCELA_ALTERADA', NULL);
      IF TG_OP = 'UPDATE' AND NEW.plano_id IS DISTINCT FROM OLD.plano_id THEN
        PERFORM kidmais166_invalidar((SELECT pagamento_id FROM pagamento_planos WHERE id = OLD.plano_id), OLD.id, 'PARCELA_ALTERADA', NULL);
      END IF;
    WHEN 'pagamento_planos' THEN
      PERFORM kidmais166_invalidar(linha.pagamento_id, NULL, 'PLANO_ALTERADO', NULL);
    WHEN 'pagamento_cronogramas' THEN
      PERFORM kidmais166_invalidar(linha.pagamento_id, NULL, 'CRONOGRAMA_ALTERADO', NULL);
    WHEN 'pagamento_ajustes_contratuais' THEN
      PERFORM kidmais166_invalidar(linha.pagamento_id, NULL, 'AJUSTE_CONTRATUAL', NULL);
    WHEN 'pagamento_devolucoes' THEN
      PERFORM kidmais166_invalidar(linha.pagamento_id, NULL, 'DEVOLUCAO', NULL);
    WHEN 'pagamentos' THEN
      PERFORM kidmais166_invalidar(linha.id, NULL, 'PAGAMENTO_CANCELADO', NULL);
    WHEN 'contratos' THEN
      PERFORM kidmais166_invalidar(p.id, NULL, 'CONTRATO_CANCELADO', NULL)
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
ALTER TABLE pix_cobranca_vistos ENABLE ROW LEVEL SECURITY;
ALTER TABLE pix_cobranca_vistos FORCE ROW LEVEL SECURITY;
CREATE POLICY kidmais166_vistos_empresa ON pix_cobranca_vistos USING (kidmais166_alcance(empresa_id)) WITH CHECK (kidmais166_alcance(empresa_id));

COMMIT;
