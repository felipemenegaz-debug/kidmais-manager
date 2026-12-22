-- Última revisão por linha do app. Linhas de autenticação podem não pertencer a um buffet.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
CREATE TABLE whatsapp_revisoes_nome (
    ambiente text NOT NULL CHECK (ambiente IN ('STAGING','PRODUCTION')),
    app_id text NOT NULL,
    waba_id text NOT NULL,
    numero text NOT NULL CHECK (numero ~ '^[1-9][0-9]{6,14}$'),
    conexao_id uuid,
    empresa_id uuid,
    nome text NOT NULL CHECK (length(nome) BETWEEN 1 AND 255),
    decisao text NOT NULL CHECK (decisao IN ('APPROVED','REJECTED','DEFERRED','PENDING')),
    motivo text CHECK (decisao='REJECTED' AND length(motivo)<=255 OR motivo IS NULL),
    instante timestamptz NOT NULL,
    CHECK ((empresa_id IS NULL) = (conexao_id IS NULL)),
    PRIMARY KEY (ambiente,app_id,waba_id,numero)
);
CREATE INDEX whatsapp_revisoes_nome_recent ON whatsapp_revisoes_nome (ambiente,app_id,instante DESC);
COMMIT;
