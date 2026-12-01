-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 140: composição das unidades da empresa no regime (U2b mínima)
-- Arquivo: 20261130_140_unidades_composicao.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: orquestracao/loop/unidades-u2-20261130/u2b-plano-tecnico.md (r3 + "Astra r3 e decisão do coordenador", que prevalece).
-- Exige, no registro, a 139. A ativação do regime continua FECHADA (a guarda da 139 recusa toda escrita em empresa_unidades_regime);
-- com o regime vazio, os dois gatilhos devolvem NEW sem mudar nada (inércia, provada no PG descartável).
--
-- O que cria:
--   1. a função kidmais140_composicao_guarda() (plpgsql, sem SECURITY DEFINER, despacha por TG_TABLE_NAME);
--   2. C1: gatilho kidmais_140_estabelecimentos_regime_trg (BEFORE INSERT, por linha) em estabelecimentos — empresa no regime
--      não recebe estabelecimento novo ('140:C1', 23514). O nome vem DEPOIS de kidmais_043_estabelecimentos_guard_trg: a 043
--      valida antes (só SUSPENSO) e mantém a mensagem dela;
--   3. C2: gatilho kidmais_140_habilitacao_regime_trg (BEFORE INSERT, por linha) em agenda_062_unidades_habilitacao — empresa no
--      regime só habilita a unidade B registrada ('140:C2', 23514). O nome vem DEPOIS de agenda_062_unidades_habilitacao_guard_trg.
-- Sem UPDATE: a 043 recusa trocar empresa, id, código e status; a 062 só deixa revogar (uma vez). O precheck e o postcheck
-- conferem que essas duas guardas estão presentes, ligadas e com o corpo esperado. Não toca fechamentos, bloqueios,
-- configuracao_agenda, salões nem pré-reserva. Sem GRANT: quem aplica é o dono e é o papel do app (como na 138 e na 139).
--
-- Travas: lock_timeout curto e LOCK ... NOWAIT na ordem regime (SHARE, o ponto comum com o down da 139) → estabelecimentos →
-- habilitação (SHARE ROW EXCLUSIVE). Antes dos LOCK, só o precheck lê o regime (com lock_timeout de 5 s). Depois dos LOCK, a
-- guarda da 139, o regime vazio e as guardas da 043 e da 062 são conferidos de novo. Uma falha aborta tudo.
--
-- Rollback (só cluster descartável): database/rollback/20261130_140_unidades_composicao_down.sql, ANTES do down da 139.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF to_regclass('public.empresa_unidades_regime') IS NULL OR to_regprocedure('public.kidmais139_em_regime(uuid)') IS NULL
     OR to_regclass('public.estabelecimentos') IS NULL OR to_regclass('public.agenda_062_unidades_habilitacao') IS NULL THEN
    RAISE EXCEPTION '140: pré-requisito ausente (a 139, estabelecimentos ou agenda_062_unidades_habilitacao)';
  END IF;
  IF to_regprocedure('public.kidmais140_composicao_guarda()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_trigger t WHERE (t.tgrelid, t.tgname) IN (('public.estabelecimentos'::regclass, 'kidmais_140_estabelecimentos_regime_trg'),
                  ('public.agenda_062_unidades_habilitacao'::regclass, 'kidmais_140_habilitacao_regime_trg'))) THEN
    RAISE EXCEPTION '140: já existe (kidmais140_composicao_guarda() ou um dos dois gatilhos)';
  END IF;
END $$;

LOCK TABLE public.empresa_unidades_regime IN SHARE MODE NOWAIT;
LOCK TABLE public.estabelecimentos IN SHARE ROW EXCLUSIVE MODE NOWAIT;
LOCK TABLE public.agenda_062_unidades_habilitacao IN SHARE ROW EXCLUSIVE MODE NOWAIT;

-- Revalidação DEPOIS das travas (Astra r1 do código, P2): o SELECT do precheck só segura ACCESS SHARE, que não impede outra
-- sessão de desligar a guarda da 139 (ou de inserir no regime com ela desligada) e confirmar antes do LOCK acima. Com o SHARE
-- no regime e o SHARE ROW EXCLUSIVE nas duas tabelas, nenhum DISABLE TRIGGER, DROP TRIGGER ou INSERT novo entra até o COMMIT.
DO $$
DECLARE item record;
BEGIN
  IF EXISTS (SELECT 1 FROM public.empresa_unidades_regime) THEN
    RAISE EXCEPTION '140: depois da trava, empresa_unidades_regime tem linha; a ativação está fechada nesta versão';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('kidmais139_em_regime(uuid)', 'abef06758a6f6a5c3d50aebb4169cef9d9339b68d351ca54948759dce3eaa23e'),
      ('kidmais139_regime_guarda()', '217f7956230cd3ba4cb7622d8562609c8ac65deb3b6516131c3f13c8d53d3c97')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '140: depois da trava, a função % da 139 está divergente ou ausente', item.assinatura;
    END IF;
  END LOOP;
  FOR item IN SELECT * FROM (VALUES
      ('empresa_unidades_regime', 'kidmais_139_guarda', 'empresa_unidades_regime:kidmais_139_guarda:62:kidmais139_regime_guarda():O:true::0'),
      ('estabelecimentos', 'kidmais_043_estabelecimentos_guard_trg', 'estabelecimentos:kidmais_043_estabelecimentos_guard_trg:31:kidmais_043_guard_estabelecimentos():O:true::0'),
      ('agenda_062_unidades_habilitacao', 'agenda_062_unidades_habilitacao_guard_trg', 'agenda_062_unidades_habilitacao:agenda_062_unidades_habilitacao_guard_trg:31:kidmais062_habilitacao_guard():O:true::0')
    ) AS esperado(tabela, gatilho, forma) LOOP
    IF (SELECT t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
               || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text
          FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.' || item.tabela) AND t.tgname = item.gatilho AND NOT t.tgisinternal) IS DISTINCT FROM item.forma THEN
      RAISE EXCEPTION '140: depois da trava, o gatilho % de % está ausente, desligado ou com forma divergente', item.gatilho, item.tabela;
    END IF;
  END LOOP;
END $$;

-- 1. Uma função, dois ramos. Fora do regime devolve NEW (nada muda); no regime lê a linha do regime pela PK.
CREATE FUNCTION public.kidmais140_composicao_guarda() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE b uuid;
BEGIN
  IF TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' OR TG_OP <> 'INSERT' OR TG_TABLE_SCHEMA <> 'public' THEN
    RAISE EXCEPTION '140: gatilho de composição fora do lugar (% % % em %.%)', TG_WHEN, TG_LEVEL, TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME;
  END IF;
  IF TG_TABLE_NAME = 'estabelecimentos' THEN
    IF public.kidmais139_em_regime(NEW.empresa_id) THEN
      RAISE EXCEPTION '140:C1 empresa no regime de várias unidades não recebe estabelecimento novo' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'agenda_062_unidades_habilitacao' THEN
    IF public.kidmais139_em_regime(NEW.empresa_id) THEN
      SELECT r.b_id INTO b FROM public.empresa_unidades_regime r WHERE r.empresa_id = NEW.empresa_id;
      IF NEW.estabelecimento_id IS DISTINCT FROM b THEN
        RAISE EXCEPTION '140:C2 empresa no regime de várias unidades só habilita a unidade B registrada' USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '140: gatilho de composição em tabela inesperada %', TG_TABLE_NAME;
END $$;

-- 2. C1 e C2: só INSERT, por linha, sem WHEN; os nomes ordenam depois das guardas da 043 e da 062.
CREATE TRIGGER kidmais_140_estabelecimentos_regime_trg BEFORE INSERT ON public.estabelecimentos
  FOR EACH ROW EXECUTE FUNCTION public.kidmais140_composicao_guarda();
CREATE TRIGGER kidmais_140_habilitacao_regime_trg BEFORE INSERT ON public.agenda_062_unidades_habilitacao
  FOR EACH ROW EXECUTE FUNCTION public.kidmais140_composicao_guarda();

COMMIT;
