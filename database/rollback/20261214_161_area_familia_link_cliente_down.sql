-- Volta da 161 para a 160: saem as duas tabelas, o gatilho em clientes e as funções kidmais161_*. Nada da 123, 125, 156 e 160 muda.
-- Confirmação com as tabelas vazias: SET kidmais.rollback_161 = 'remover-link-cliente-vazio';
-- Com links ou eventos gravados a volta é recusada. Só com a decisão registrada de perder os links do cliente (todos deixam de
-- abrir) e a trilha de quem os gerou, viu ou revogou: SET kidmais.rollback_161 = 'remover-link-cliente-com-dados';
-- PISO DO CÓDIGO: com a 161 no banco, todo código de acesso da família (até o pedido por um link de festa, com a chave desligada e as
-- tabelas vazias) leva o link que o pediu, e só o código que veio com a 161 o confirma, com ou sem ela. A volta exige declarar que esse
-- código está em todas as instâncias e fica até vencerem os códigos já pedidos: SET kidmais.rollback_161_codigo = 'codigo-161-live-ate-vencer';
-- SEQUÊNCIA: 1) este arquivo; 2) esperar a hora do aviso final e conferir que a consulta abaixo, com essa hora, dá zero; 3) só então, se
-- for preciso, voltar o código.
--   SELECT count(*) FROM validacoes_identidade_cliente WHERE finalidade = 'AREA_FAMILIA' AND status = 'PENDENTE'
--     AND criado_em < '<hora do aviso>'::timestamptz - interval '10 minutes' AND codigo_expira_em > clock_timestamp();
-- Com tentativa ativa no registro de migrations, a volta é restauração (PITR).
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;

DO $$
BEGIN
  IF coalesce(current_setting('kidmais.rollback_161', true), '') NOT IN ('remover-link-cliente-vazio', 'remover-link-cliente-com-dados') THEN
    RAISE EXCEPTION '161 rollback: confirme com SET kidmais.rollback_161 = ''remover-link-cliente-vazio''';
  END IF;
  IF coalesce(current_setting('kidmais.rollback_161_codigo', true), '') <> 'codigo-161-live-ate-vencer' THEN
    RAISE EXCEPTION '161 rollback: piso do código não declarado; mantenha o código da 161 até vencerem os códigos de acesso já pedidos e declare kidmais.rollback_161_codigo';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '161 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:161'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:161')) THEN
    RAISE EXCEPTION '161 rollback: o registro de migrations está usando a 161 agora';
  END IF;
END $$;

LOCK TABLE public.clientes, public.cliente_links_area, public.area_familia_link_eventos IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '161' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '161 rollback: a 161 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF current_setting('kidmais.rollback_161', true) IS DISTINCT FROM 'remover-link-cliente-com-dados'
     AND (EXISTS (SELECT 1 FROM public.cliente_links_area) OR EXISTS (SELECT 1 FROM public.area_familia_link_eventos)) THEN
    RAISE EXCEPTION '161 rollback: há links ou eventos gravados';
  END IF;
END $$;

DROP TRIGGER kidmais161_clientes_mesclado_trg ON public.clientes;
DROP TABLE public.area_familia_link_eventos;
DROP TABLE public.cliente_links_area;
DROP FUNCTION public.kidmais161_cliente_mesclado();
DROP FUNCTION public.kidmais161_revogar_link_cliente(uuid, uuid, text);
DROP FUNCTION public.kidmais161_eventos_somente_acrescimo();
DROP FUNCTION public.kidmais161_evento_link_coerente();
DROP FUNCTION public.kidmais161_link_cliente_imutavel();
DROP FUNCTION public.kidmais161_link_cliente_inserir();
-- 10 minutos de validade do código e 1 de folga para o pedido que já estava em curso.
DO $$
BEGIN
  RAISE NOTICE '161 rollback: não volte o código antes de %', clock_timestamp() + interval '11 minutes';
END $$;
COMMIT;
