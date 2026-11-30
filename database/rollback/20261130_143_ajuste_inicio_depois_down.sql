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
