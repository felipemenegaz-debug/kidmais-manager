-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 150: bloqueio só da unidade principal no regime de várias unidades (D1, passo P1)
-- Arquivo: 20261203_150_bloqueio_so_principal.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: orquestracao/loop/unidades-d1-20261203/plano-tecnico.md, seção 7 (7.1 a 7.5) com os critérios da seção 8 (C1 a C7).
-- Exige, no registro, a 140 (e, pela cadeia, a 139). Cria UM nome, o helper kidmais150_principal_ou_fora(uuid,uuid), e troca DOIS
-- corpos (CREATE OR REPLACE, mesma assinatura e mesmo dono). "Só a principal" = o id de principal_id gravado na linha do bloqueio;
-- nulo continua "todas as unidades".
--
--   0. kidmais150_principal_ou_fora(e, bu): SQL, STABLE, não STRICT, sem SECURITY DEFINER, sem GRANT, como kidmais139_em_regime
--      (quem aplica é o dono e é o papel do app). Guarda o NOT EXISTS único no regime fora do corpo do predicado: uma subconsulta
--      direta no predicado impede o PostgreSQL de expandir o predicado na consulta (Astra r1 P2, custo 14 → 76 na lista sem
--      período); chamando uma função, como a 139 fazia com kidmais139_em_regime, a expansão e o acesso por empresa voltam.
--   1. kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid): no ramo "olhando a principal" (u nulo) chama o helper.
--      Fora do regime devolve o mesmo que a 139 em toda entrada; no regime vale o bloqueio nulo e o da principal, nunca o de B.
--      Continua STABLE e não STRICT; deixa de chamar kidmais139_em_regime (que segue usado por kidmais062_mesmo_recurso e pela 140).
--   2. kidmais062_unidade_ativa(): logo depois de "IF NEW.estabelecimento_id IS NULL", aceita o id da principal SÓ em
--      bloqueios_agenda e SÓ com a linha do regime da empresa (principal_id = NEW.estabelecimento_id), lida sempre como
--      public.empresa_unidades_regime (uma tabela temporária de mesmo nome não decide a exceção). configuracao_agenda, os
--      fechamentos e a habilitação ficam como estão. O resto do corpo é o da 062.
-- Sem gatilho novo, sem guarda nova, sem GRANT. Linhas antigas não são reescritas. Com o regime vazio (ativação fechada), nada muda.
--
-- Travas, todas até o COMMIT: lock_timeout curto e LOCK TABLE empresa_unidades_regime IN SHARE MODE NOWAIT (como a 140), o ponto
-- comum com o down da 139; e bloqueios_agenda e configuracao_agenda IN SHARE UPDATE EXCLUSIVE MODE (sem NOWAIT, porque o autovacuum
-- usa o mesmo modo; a espera é limitada pelo lock_timeout), que barram ALTER TABLE ... DISABLE TRIGGER e DROP TRIGGER até o fim.
-- Depois das travas, os dois corpos de origem, o helper ausente e a forma dos dois gatilhos da 062 que chamam
-- kidmais062_unidade_ativa() são conferidos de novo. Uma falha aborta tudo.
--
-- Rollback (só cluster descartável): database/rollback/20261203_150_bloqueio_so_principal_down.sql. Ordem dos downs:
-- 150 → 140 → 139 → 133 (o down da 139 recusa com a 150 presente, porque confere o hash do predicado da 139).
-- =============================================================================

BEGIN;
SET LOCAL transaction_isolation = 'read committed';
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;

DO $$
DECLARE item record;
BEGIN
  IF to_regclass('public.empresa_unidades_regime') IS NULL OR to_regprocedure('public.kidmais139_em_regime(uuid)') IS NULL
     OR to_regprocedure('public.kidmais140_composicao_guarda()') IS NULL
     OR to_regclass('public.bloqueios_agenda') IS NULL OR to_regclass('public.configuracao_agenda') IS NULL THEN
    RAISE EXCEPTION '150: pré-requisito ausente (a 139, a 140, bloqueios_agenda ou configuracao_agenda)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'kidmais150_principal_ou_fora') THEN
    RAISE EXCEPTION '150: o nome kidmais150_principal_ou_fora já existe no schema public';
  END IF;
  -- Os dois corpos substituídos exatamente como a 139 e a 062 os deixaram (sha256 do pg_get_functiondef sem CR).
  FOR item IN SELECT * FROM (VALUES
      ('kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)', '496f858dcebdf35f5e91cbaa1dfcb42b885839ad4d5b4eff7471f7cc9af6940a', 'da 139'),
      ('kidmais062_unidade_ativa()', 'b054a56b0425215d63b8acdb1789410b135ed90b9eae0a3822fe0a957dd43901', 'da 062')
    ) AS esperado(assinatura, hash, origem) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '150: definição divergente ou ausente da função % (esperada a %)', item.assinatura, item.origem;
    END IF;
  END LOOP;
END $$;

LOCK TABLE public.empresa_unidades_regime IN SHARE MODE NOWAIT;
LOCK TABLE public.bloqueios_agenda IN SHARE UPDATE EXCLUSIVE MODE;
LOCK TABLE public.configuracao_agenda IN SHARE UPDATE EXCLUSIVE MODE;

-- Revalidação DEPOIS das travas: os mesmos corpos de origem, o helper ainda ausente e a forma dos dois gatilhos da 062 (062:336 e
-- :338) ligados a kidmais062_unidade_ativa(), ligados, sem WHEN, sem UPDATE OF e sem argumentos.
DO $$
DECLARE item record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'kidmais150_principal_ou_fora') THEN
    RAISE EXCEPTION '150: depois da trava, o nome kidmais150_principal_ou_fora já existe no schema public';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)', '496f858dcebdf35f5e91cbaa1dfcb42b885839ad4d5b4eff7471f7cc9af6940a'),
      ('kidmais062_unidade_ativa()', 'b054a56b0425215d63b8acdb1789410b135ed90b9eae0a3822fe0a957dd43901')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '150: depois da trava, a função % está divergente ou ausente', item.assinatura;
    END IF;
  END LOOP;
  FOR item IN SELECT * FROM (VALUES
      ('bloqueios_agenda', 'bloqueios_agenda_062_unidade_trg', 'bloqueios_agenda:bloqueios_agenda_062_unidade_trg:23:kidmais062_unidade_ativa():O:true::0'),
      ('configuracao_agenda', 'configuracao_agenda_062_unidade_trg', 'configuracao_agenda:configuracao_agenda_062_unidade_trg:23:kidmais062_unidade_ativa():O:true::0')
    ) AS esperado(tabela, gatilho, forma) LOOP
    IF (SELECT t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
               || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text
          FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.' || item.tabela) AND t.tgname = item.gatilho AND NOT t.tgisinternal) IS DISTINCT FROM item.forma THEN
      RAISE EXCEPTION '150: depois da trava, o gatilho % de % está ausente, desligado ou com forma divergente', item.gatilho, item.tabela;
    END IF;
  END LOOP;
END $$;

-- 0. Helper (plano 7.1): um NOT EXISTS único. Há no máximo uma linha por empresa (kidmais_139_pk) e principal_id é NOT NULL.
-- Verdadeiro quando a empresa está fora do regime ou quando bu é a principal gravada; nunca nulo.
CREATE FUNCTION public.kidmais150_principal_ou_fora(e uuid, bu uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT NOT EXISTS (SELECT 1 FROM public.empresa_unidades_regime r WHERE r.empresa_id = e AND r.principal_id <> bu);
$$;

-- 1. Predicado: o mesmo da 139 com o helper no lugar de NOT kidmais139_em_regime(e) (sem subconsulta no corpo, para expandir).
CREATE OR REPLACE FUNCTION public.kidmais062_bloqueio_aplica(be uuid, bu uuid, e uuid, u uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT be IS NULL OR e IS NULL OR (be=e AND (bu IS NULL OR (u IS NOT NULL AND bu=u) OR (u IS NULL AND public.kidmais150_principal_ou_fora(e, bu))));
$$;

-- 2. Gatilho de bloqueios_agenda e configuracao_agenda (062:323-335): a exceção da principal vale só em bloqueios_agenda e só no
-- regime; vem antes de kidmais062_travar_habilitacao porque a principal não tem habilitação a travar. O resto é o corpo da 062.
CREATE OR REPLACE FUNCTION public.kidmais062_unidade_ativa() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE descritivos CONSTANT text[] := ARRAY['motivo', 'observacoes', 'nome', 'ordem_exibicao', 'atualizado_em'];
BEGIN
 IF NEW.estabelecimento_id IS NULL THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME = 'bloqueios_agenda' AND EXISTS (SELECT 1 FROM public.empresa_unidades_regime r
      WHERE r.empresa_id = NEW.empresa_id AND r.principal_id = NEW.estabelecimento_id) THEN RETURN NEW; END IF;
 PERFORM kidmais062_travar_habilitacao(NEW.estabelecimento_id);
 IF kidmais062_unidade_agendavel(NEW.empresa_id, NEW.estabelecimento_id) THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' OR ROW(NEW.empresa_id, NEW.estabelecimento_id) IS DISTINCT FROM ROW(OLD.empresa_id, OLD.estabelecimento_id) THEN
  RAISE EXCEPTION '062: unidade não elegível para agenda ou de outra empresa' USING ERRCODE='23514'; END IF;
 IF NEW.ativo AND (NOT OLD.ativo OR (to_jsonb(NEW) - descritivos) IS DISTINCT FROM (to_jsonb(OLD) - descritivos)) THEN
  RAISE EXCEPTION '062: unidade sem habilitação vigente; só é possível desativar ou corrigir a descrição' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

COMMIT;
