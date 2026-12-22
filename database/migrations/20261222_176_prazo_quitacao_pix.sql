-- 176 — Prazo de quitação do Pix parcelado (D-BX-5, aprovado por Felipe em 22/12/2026).
-- PREPARADA, NÃO APLICADA. Número provisório (a coordenação confirma em orquestracao/relatos.md).
--   1. empresa_pix_prazo_quitacao: quantos dias antes da festa o Pix parcelado deve estar quitado (0 a 30), uma linha por
--      empresa. Sem linha = padrão do código (7). Separada de empresa_pix_recebimento, que é apagada ao remover a chave.
--   2. contrato_versoes.prazo_quitacao_pix_dias: o prazo copiado quando o contrato nasce. NULO = contrato anterior à regra
--      (limite no dia da festa, como sempre). Coluna própria, FORA do snapshot: o snapshot tem hash e é recalculado nas
--      conferências. Versão assinada continua imutável (gatilho da 013, que compara a linha inteira).
-- Nenhuma linha muda: todos os contratos existentes ficam nulos. ACCESS EXCLUSIVE em contrato_versoes até o COMMIT (o CHECK
-- lê a tabela uma vez). Nenhum gatilho, função ou restrição existente muda.
-- Exige a 009 (contrato_versoes), a 013 (usuários) e a 031 (empresas). Antecessora no registro: 171.
-- O código roda com e sem esta migration: a presença é conferida no catálogo a cada uso.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF to_regclass('public.contrato_versoes') IS NULL OR to_regclass('public.empresas') IS NULL
     OR to_regclass('public.usuarios_administrativos') IS NULL THEN
    RAISE EXCEPTION '176 exige a 009, a 013 e a 031.';
  END IF;
  IF to_regclass('public.empresa_pix_prazo_quitacao') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.contrato_versoes'::regclass
                 AND attname = 'prazo_quitacao_pix_dias' AND NOT attisdropped) THEN
    RAISE EXCEPTION '176 já aplicada.';
  END IF;
END $$;

CREATE TABLE public.empresa_pix_prazo_quitacao (
  empresa_id uuid PRIMARY KEY,
  dias integer NOT NULL,
  versao integer NOT NULL DEFAULT 1,
  atualizado_por uuid NOT NULL,
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kidmais176_prazo_empresa_fk FOREIGN KEY (empresa_id) REFERENCES public.empresas(id),
  CONSTRAINT kidmais176_prazo_usuario_fk FOREIGN KEY (atualizado_por) REFERENCES public.usuarios_administrativos(id),
  CONSTRAINT kidmais176_prazo_dias_check CHECK (dias BETWEEN 0 AND 30),
  CONSTRAINT kidmais176_prazo_versao_check CHECK (versao >= 1)
);

ALTER TABLE public.contrato_versoes ADD COLUMN prazo_quitacao_pix_dias integer;
ALTER TABLE public.contrato_versoes ADD CONSTRAINT kidmais176_versoes_prazo_check CHECK (prazo_quitacao_pix_dias BETWEEN 0 AND 30);

COMMENT ON TABLE public.empresa_pix_prazo_quitacao IS 'Prazo de quitação do Pix parcelado por empresa (176): dias antes da festa. Sem linha = 7. Vale só para contrato novo.';
COMMENT ON COLUMN public.contrato_versoes.prazo_quitacao_pix_dias IS '176: dias antes da festa para quitar o Pix parcelado, copiado quando o contrato nasce. Nulo = limite no dia da festa.';
COMMIT;
