-- Desfaz a 143 e DESCARTA os "minutos depois" gravados (cada horário volta a valer o mesmo valor antes e depois). O código confere a
-- coluna no catálogo a cada uso: sem ela, a tela não oferece o "depois" e um "depois" diferente do "antes" é recusado
-- (AJUSTE_DEPOIS_INDISPONIVEL). Recusa sem a confirmação explícita: rodar com
--   SET kidmais.rollback_143 = 'descartar-ajuste-depois';
-- na mesma sessão. Só com plano e sim próprios de Felipe.
--
-- Só para banco SEM tentativa ativa da 143 no registro (operacao_migration_tentativas): banco descartável, ensaio, cópia local.
-- Num ambiente registrado, o DROP deixaria a tentativa CONCLUIDA apontando para uma coluna que não existe. Em staging ou
-- production com a 143 registrada, desfazer é correção para a frente (código que ignore a coluna, sem apagá-la) ou restauração
-- do banco (PITR) para antes da aplicação. Depois da 143 a H-1 não é destino de VOLTA (corte 1): o piso é a H-2a.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
DO $$
BEGIN
  IF current_setting('kidmais.rollback_143', true) IS DISTINCT FROM 'descartar-ajuste-depois' THEN
    RAISE EXCEPTION '143 rollback: confirme com SET kidmais.rollback_143 = ''descartar-ajuste-depois'' (os minutos "depois" gravados serão perdidos)';
  END IF;
  -- Astra r1 (P2): as mesmas travas do registro (staging:143 e production:143), tomadas ANTES de olhar as tentativas e
  -- mantidas até o COMMIT. Com o registro aplicando a 143 agora, a trava está com ele e este arquivo recusa; tomada aqui,
  -- o registro é que recusa até o fim desta transação, e a consulta abaixo não pode ficar velha antes dos DROP.
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:143'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:143')) THEN
    RAISE EXCEPTION '143 rollback: o registro de migrations está usando a 143 agora (trava ocupada); nada foi alterado';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '143' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '143 rollback: a 143 tem tentativa ativa no registro; num ambiente registrado use correção para a frente ou restauração (PITR), não este arquivo';
    END IF;
  END IF;
END $$;
ALTER TABLE public.configuracao_agenda DROP CONSTRAINT kidmais_143_tolerancia_depois_passo;
ALTER TABLE public.configuracao_agenda DROP CONSTRAINT kidmais_143_tolerancia_depois;
ALTER TABLE public.configuracao_agenda DROP COLUMN tolerancia_inicio_depois_minutos;
COMMIT;
