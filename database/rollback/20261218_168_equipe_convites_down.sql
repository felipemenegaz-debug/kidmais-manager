-- Volta da 168 para a 167. Somente sem nenhum dado de reservas ou convites (reserva, oferta, aceite ou evento): as quatro
-- tabelas saem (com os gatilhos delas), os gatilhos kidmais168_* saem de contrato_fluxos, fechamentos, festa_vagas e festa_designacoes
-- (posse dessas tabelas), a chave única kidmais168_designacoes_aceite_uk sai de festa_designacoes (r4) e depois as funções. Com dados da 168, a volta é restauração (PITR) ou desligar EQUIPE_ENABLED (o código anterior
-- não lê as tabelas). As tabelas da 167 não são tocadas.
-- Privilégios de quem roda: além da posse das tabelas e da função, SELECT em operacao_migration_tentativas (129), que esta
-- volta lê para recusar quando a 168 tem tentativa ativa no registro (P3 da F1, registrado também para a 167).
-- Confirmação: SET kidmais.rollback_168 = 'remover-convites-equipe-vazios';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_168', true) IS DISTINCT FROM 'remover-convites-equipe-vazios' THEN
    RAISE EXCEPTION '168 rollback: confirme com SET kidmais.rollback_168 = ''remover-convites-equipe-vazios''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '168 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:168'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:168')) THEN
    RAISE EXCEPTION '168 rollback: o registro de migrations está usando a 168 agora';
  END IF;
  IF to_regclass('public.festa_vaga_reservas') IS NULL OR to_regclass('public.festa_vaga_ofertas') IS NULL
     OR to_regclass('public.festa_vaga_aceites') IS NULL OR to_regclass('public.festa_equipe_convite_eventos') IS NULL THEN
    RAISE EXCEPTION '168 rollback: tabela ausente';
  END IF;
END $$;

LOCK TABLE public.festa_equipe_convite_eventos, public.festa_vaga_aceites, public.festa_vaga_ofertas, public.festa_vaga_reservas IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '168' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '168 rollback: a 168 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.festa_equipe_convite_eventos) OR EXISTS (SELECT 1 FROM public.festa_vaga_aceites)
     OR EXISTS (SELECT 1 FROM public.festa_vaga_ofertas) OR EXISTS (SELECT 1 FROM public.festa_vaga_reservas) THEN
    RAISE EXCEPTION '168 rollback: há reservas ou convites gravados';
  END IF;
END $$;

DROP TRIGGER kidmais168_fluxos_remarcacao ON public.contrato_fluxos;
DROP TRIGGER kidmais168_fechamentos_remarcacao ON public.fechamentos;
DROP TRIGGER kidmais168_vagas_invalida_aprovacoes ON public.festa_vagas;
DROP TRIGGER kidmais168_designacoes_do_aceite ON public.festa_designacoes;
DROP TABLE public.festa_equipe_convite_eventos;
DROP TABLE public.festa_vaga_aceites;
-- A chave única da designação (r4) sai depois da FK do aceite que a referencia.
ALTER TABLE public.festa_designacoes DROP CONSTRAINT kidmais168_designacoes_aceite_uk;
DROP TABLE public.festa_vaga_ofertas;
DROP TABLE public.festa_vaga_reservas;
DROP FUNCTION public.kidmais168_designacao_do_aceite();
DROP FUNCTION public.kidmais168_vaga_invalida_aprovacoes();
DROP FUNCTION public.kidmais168_remarcacao_encerra_ofertas();
DROP FUNCTION public.kidmais168_aceite_conferir();
DROP FUNCTION public.kidmais168_aceite_imutavel();
COMMIT;
