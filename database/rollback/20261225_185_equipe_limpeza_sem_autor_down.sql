-- Volta da 185 para a anterior: tira o CHECK e devolve o NOT NULL de festa_equipe_eventos.usuario_id. Recusa se já houver evento sem autor
-- (a limpeza por prazo já removeu alguém: o evento é o marcador da remoção e não pode ser apagado nem ganhar um autor falso), quando a 185
-- tem tentativa ativa no registro (129) ou quando o registro a usa agora. Antes, desligue EQUIPE_LIMPEZA_PRAZO.
-- Privilégios de quem roda: posse de festa_equipe_eventos e SELECT em operacao_migration_tentativas (129).
-- Confirmação: SET kidmais.rollback_185 = 'exigir-autor';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_185', true) IS DISTINCT FROM 'exigir-autor' THEN
    RAISE EXCEPTION '185 rollback: confirme com SET kidmais.rollback_185 = ''exigir-autor''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '185 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:185'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:185')) THEN
    RAISE EXCEPTION '185 rollback: o registro de migrations está usando a 185 agora';
  END IF;
  IF to_regclass('public.festa_equipe_eventos') IS NULL THEN
    RAISE EXCEPTION '185 rollback: a 185 não está aplicada';
  END IF;
END $$;

LOCK TABLE public.festa_equipe_eventos IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  -- Sob a trava: só desfaz o que a 185 deixou, pela definição exata do CHECK.
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.festa_equipe_eventos'::regclass AND conname = 'kidmais185_eventos_autor_check'
        AND contype = 'c' AND convalidated AND encode(sha256(convert_to(pg_get_constraintdef(oid), 'UTF8')), 'hex') = 'd647087e471dd0f3cdfb95a50477b1b07a16681dac7a8f9871f5788faba30c1c') <> 1
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.festa_equipe_eventos'::regclass AND attname = 'usuario_id' AND attnotnull) THEN
    RAISE EXCEPTION '185 rollback: a 185 não está aplicada ou está divergente; nada removido';
  END IF;
  IF EXISTS (SELECT 1 FROM public.festa_equipe_eventos WHERE usuario_id IS NULL) THEN
    RAISE EXCEPTION '185 rollback: a limpeza por prazo já removeu dados; o evento sem autor é o registro disso e precisa da 185';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '185' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '185 rollback: a 185 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
END $$;

ALTER TABLE public.festa_equipe_eventos
  DROP CONSTRAINT kidmais185_eventos_autor_check,
  ALTER COLUMN usuario_id SET NOT NULL;

COMMIT;
