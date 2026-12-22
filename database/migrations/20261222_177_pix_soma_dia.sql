-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 177: opção do buffet "somar o Pix à vista ao desconto do dia"
-- Arquivo: 20261222_177_pix_soma_dia.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: vault "Plano Pix somado ao desconto do dia 20261222", aprovado por Felipe em 22/12/2026. Classe A (preço): exige revisão
-- e o sim de Felipe antes de qualquer ambiente. 177 conferida livre em origin/staging e nos ramos remotos em 22/12 (171, 175 e 176
-- são de outras frentes abertas). Exige a 077. Antecessora no registro: 172 (só ordem de chegada).
--
-- Por quê: na KidMais, 15% do dia da semana e 10% do Pix à vista somam 25% sobre a tabela; a conta de hoje aplica o Pix sobre o
-- valor já descontado (23,5%). A escolha é de cada buffet.
--
-- O que muda: empresa_regras_pagamento ganha pix_avista_soma_dia boolean NOT NULL DEFAULT false. Nenhum buffet é ligado aqui (nem a
-- KidMais: a Gestão liga em Configurações › Descontos) e nenhum fechamento, condição ou contrato muda: a forma de somar é gravada na
-- condição quando ela nasce. Trava empresa_regras_pagamento em ACCESS EXCLUSIVE só durante o ALTER, até o COMMIT (tabela com no
-- máximo uma linha por empresa; padrão constante, sem reescrever a tabela). O código roda com e sem a coluna.
--
-- Rollback: database/rollback/20261222_177_pix_soma_dia_down.sql (descarta a escolha dos buffets; condições já gravadas ficam como estão).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$
BEGIN
  IF to_regclass('public.empresa_regras_pagamento') IS NULL THEN
    RAISE EXCEPTION '177 exige a 077';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.empresa_regras_pagamento'::regclass AND attname = 'pix_avista_soma_dia' AND NOT attisdropped) THEN
    RAISE EXCEPTION '177 já aplicada';
  END IF;
END $$;

ALTER TABLE public.empresa_regras_pagamento ADD COLUMN pix_avista_soma_dia boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.empresa_regras_pagamento.pix_avista_soma_dia IS '177: o percentual do Pix à vista soma com o desconto do pacote (dia da semana e promoção) em vez de incidir sobre o valor já descontado. Vale para condições criadas depois.';

COMMIT;
