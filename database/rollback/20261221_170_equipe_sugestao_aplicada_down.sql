-- Volta da 170 para a 169. Somente sem nenhum recibo SUGESTAO_APLICADA gravado: o CHECK de tipos de festa_equipe_eventos volta,
-- com o mesmo nome, à lista da 167. Com recibo gravado, a volta é restauração (PITR) ou desligar EQUIPE_ENABLED (o código anterior
-- não grava nem exige o tipo). As vagas criadas pelo lote são vagas comuns da 167 e ficam.
-- Privilégios de quem roda: além da posse de festa_equipe_eventos, SELECT em operacao_migration_tentativas (129), que esta volta
-- lê para recusar quando a 170 tem tentativa ativa no registro.
-- Confirmação: SET kidmais.rollback_170 = 'remover-recibo-sugestao-vazio';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_170', true) IS DISTINCT FROM 'remover-recibo-sugestao-vazio' THEN
    RAISE EXCEPTION '170 rollback: confirme com SET kidmais.rollback_170 = ''remover-recibo-sugestao-vazio''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '170 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:170'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:170')) THEN
    RAISE EXCEPTION '170 rollback: o registro de migrations está usando a 170 agora';
  END IF;
  IF to_regclass('public.festa_equipe_eventos') IS NULL THEN
    RAISE EXCEPTION '170 rollback: a 170 não está aplicada';
  END IF;
END $$;

-- r2 (P3-3 do Astra): a 170 é reconhecida pela definição EXATA do CHECK (validado), como no postcheck, e só depois da trava da
-- tabela: uma restrição divergente que apenas mencione SUGESTAO_APLICADA não é trocada.
LOCK TABLE public.festa_equipe_eventos IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.festa_equipe_eventos'::regclass AND conname = 'kidmais167_eventos_tipo_check'
                  AND contype = 'c' AND convalidated AND pg_get_constraintdef(oid) = 'CHECK ((tipo = ANY (ARRAY[''PRESTADOR_CRIADO''::text, ''PRESTADOR_ATUALIZADO''::text, ''VAGA_CRIADA''::text, ''VAGA_ATUALIZADA''::text, ''VAGA_ENCERRADA''::text, ''TITULAR_DESIGNADO''::text, ''TITULAR_TROCADO''::text, ''TITULAR_REMOVIDO''::text, ''VALOR_CONFIRMADO''::text, ''TURNO_REVISADO''::text, ''EQUIPE_ENCERRADA_CANCELAMENTO''::text, ''EQUIPE_ENCERRADA_FESTA_REMOVIDA''::text, ''SUGESTAO_APLICADA''::text])))') THEN
    RAISE EXCEPTION '170 rollback: a 170 não está aplicada (CHECK de tipos de festa_equipe_eventos fora da definição da 170)';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '170' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '170 rollback: a 170 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.festa_equipe_eventos WHERE tipo = 'SUGESTAO_APLICADA') THEN
    RAISE EXCEPTION '170 rollback: há recibos de equipe sugerida gravados';
  END IF;
END $$;

ALTER TABLE public.festa_equipe_eventos
  DROP CONSTRAINT kidmais167_eventos_tipo_check,
  ADD CONSTRAINT kidmais167_eventos_tipo_check CHECK (tipo IN ('PRESTADOR_CRIADO', 'PRESTADOR_ATUALIZADO', 'VAGA_CRIADA', 'VAGA_ATUALIZADA',
    'VAGA_ENCERRADA', 'TITULAR_DESIGNADO', 'TITULAR_TROCADO', 'TITULAR_REMOVIDO', 'VALOR_CONFIRMADO', 'TURNO_REVISADO', 'EQUIPE_ENCERRADA_CANCELAMENTO',
    'EQUIPE_ENCERRADA_FESTA_REMOVIDA'));
COMMIT;
