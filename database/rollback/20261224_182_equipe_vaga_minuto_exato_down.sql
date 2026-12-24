-- Volta da 182 para a anterior: remove o CHECK de minuto cheio de festa_vagas. Nenhum dado depende dele (o código junta vagas só
-- com início e fim iguais até o microssegundo). Recusa quando a 182 tem tentativa ativa no registro (129) ou o registro a usa agora.
-- Privilégios de quem roda: posse de festa_vagas e SELECT em operacao_migration_tentativas (129).
-- Confirmação: SET kidmais.rollback_182 = 'remover-minuto-exato';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
-- Definição do CHECK comparada como no postcheck (r3, P3 do Astra): com aspas em todos os identificadores ela não bate.
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_182', true) IS DISTINCT FROM 'remover-minuto-exato' THEN
    RAISE EXCEPTION '182 rollback: confirme com SET kidmais.rollback_182 = ''remover-minuto-exato''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '182 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:182'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:182')) THEN
    RAISE EXCEPTION '182 rollback: o registro de migrations está usando a 182 agora';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.festa_vagas'::regclass AND conname = 'kidmais182_vagas_minuto_check') <> 1 THEN
    RAISE EXCEPTION '182 rollback: a 182 não está aplicada';
  END IF;
END $$;

LOCK TABLE public.festa_vagas IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  -- Sob a trava: só remove o CHECK exato da 182 (mesmo critério do postcheck); um substituto de mesmo nome fica e o rollback recusa.
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.festa_vagas'::regclass AND conname = 'kidmais182_vagas_minuto_check'
        AND contype = 'c' AND convalidated
        AND pg_get_constraintdef(oid) = 'CHECK (((mod(((EXTRACT(epoch FROM inicio) * (1000000)::numeric))::bigint, (60000000)::bigint) = 0) AND (mod(((EXTRACT(epoch FROM fim) * (1000000)::numeric))::bigint, (60000000)::bigint) = 0)))') <> 1 THEN
    RAISE EXCEPTION '182 rollback: CHECK de minuto cheio divergente; nada removido';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '182' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '182 rollback: a 182 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
END $$;

ALTER TABLE public.festa_vagas DROP CONSTRAINT kidmais182_vagas_minuto_check;

COMMIT;
