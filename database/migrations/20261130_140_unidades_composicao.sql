-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 140: composição das unidades da empresa no regime (U2b para N unidades)
-- Arquivo: 20261130_140_unidades_composicao.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Plano: orquestracao/loop/unidades-u2-20261130/u2bn-plano-tecnico.md (alternativa d + "Astra r1 e critérios obrigatórios da
-- implementação", que prevalece). Premium com unidades ilimitadas (decisão de Felipe, 01/12/2026): reescreve a versão de duas
-- unidades (PR #566, nunca mergeada nem aplicada) com o mesmo número e os mesmos nomes de arquivo.
-- Exige, no registro, a 139. A ativação do regime continua FECHADA (a guarda da 139 recusa toda escrita em empresa_unidades_regime);
-- com o regime vazio, o gatilho devolve NEW sem mudar nada (inércia, provada no PG descartável).
--
-- A 139 não muda: empresa_unidades_regime.b_id passa a significar "a unidade criada na adoção" (registro histórico). As unidades
-- da empresa no regime são derivadas: os estabelecimentos dela diferentes de principal_id (a principal é a unidade nula).
--
-- O que cria:
--   1. a função kidmais140_composicao_guarda() (plpgsql, sem SECURITY DEFINER);
--   2. C2': gatilho kidmais_140_habilitacao_regime_trg (BEFORE INSERT, por linha) em agenda_062_unidades_habilitacao — empresa no
--      regime habilita qualquer estabelecimento próprio, MENOS principal_id ('140:C2', 23514): habilitar a principal criaria
--      fechamentos com o id dela, e no regime mesmo_recurso(nula, principal) é falso (dupla reserva). O nome vem DEPOIS de
--      agenda_062_unidades_habilitacao_guard_trg: a 062 valida antes (empresa ATIVA, unidade da empresa e não DESATIVADA) e mantém
--      a mensagem dela. A unidade é sempre da própria empresa pela FK composta (empresa_id, estabelecimento_id) da 062.
-- Não limita o número de unidades (C1'): quem impõe as unidades autorizadas é o serviço (resolverUnidades / permiteCriar sob a
-- trava da empresa); estabelecimentos não ganha gatilho. Sem UPDATE: a 062 só deixa revogar (uma vez). O precheck e o postcheck
-- conferem a guarda da 062 presente, ligada e com o corpo esperado. Não toca fechamentos, bloqueios, configuracao_agenda, salões
-- nem pré-reserva. Sem GRANT: quem aplica é o dono e é o papel do app (como na 138 e na 139).
--
-- Travas: lock_timeout curto e LOCK ... NOWAIT na ordem regime (SHARE, o ponto comum com o down da 139) → habilitação (SHARE ROW
-- EXCLUSIVE). Antes dos LOCK, só o precheck lê o regime (com lock_timeout de 5 s). Depois dos LOCK, o helper e a guarda da 139, o
-- regime vazio e a guarda da 062 (corpos das funções e forma dos gatilhos) são conferidos de novo. Uma falha aborta tudo.
--
-- Rollback (só cluster descartável): database/rollback/20261130_140_unidades_composicao_down.sql, ANTES do down da 139.
-- =============================================================================

BEGIN;
-- READ COMMITTED antes de qualquer leitura (Astra r1 do código da U2b-N, P2): executado direto (psql), o arquivo não herda
-- default_transaction_isolation da sessão; em REPEATABLE READ a conferência depois da trava leria o catálogo de antes da espera.
-- SET LOCAL (não SET TRANSACTION): mesmo efeito; com o mesmo nível já em vigor (registro) é aceito depois de consultas.
SET LOCAL transaction_isolation = 'read committed';
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF to_regclass('public.empresa_unidades_regime') IS NULL OR to_regprocedure('public.kidmais139_em_regime(uuid)') IS NULL
     OR to_regclass('public.agenda_062_unidades_habilitacao') IS NULL THEN
    RAISE EXCEPTION '140: pré-requisito ausente (a 139 ou agenda_062_unidades_habilitacao)';
  END IF;
  IF to_regprocedure('public.kidmais140_composicao_guarda()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.agenda_062_unidades_habilitacao'::regclass
                                             AND t.tgname = 'kidmais_140_habilitacao_regime_trg') THEN
    RAISE EXCEPTION '140: já existe (kidmais140_composicao_guarda() ou o gatilho kidmais_140_habilitacao_regime_trg)';
  END IF;
END $$;

LOCK TABLE public.empresa_unidades_regime IN SHARE MODE NOWAIT;
LOCK TABLE public.agenda_062_unidades_habilitacao IN SHARE ROW EXCLUSIVE MODE NOWAIT;

-- Revalidação DEPOIS das travas: o SELECT do precheck só segura ACCESS SHARE, que não impede outra sessão de desligar a guarda
-- da 139 (ou de inserir no regime com ela desligada) e confirmar antes do LOCK acima. Com o SHARE no regime e o SHARE ROW
-- EXCLUSIVE na habilitação, nenhum DISABLE TRIGGER, DROP TRIGGER ou INSERT novo entra nelas até o COMMIT.
DO $$
DECLARE item record;
BEGIN
  IF EXISTS (SELECT 1 FROM public.empresa_unidades_regime) THEN
    RAISE EXCEPTION '140: depois da trava, empresa_unidades_regime tem linha; a ativação está fechada nesta versão';
  END IF;
  -- Os MESMOS corpos e hashes do precheck (Astra r2 do código da U2b-N, P2: a guarda da 062 entrou; a forma do gatilho dela
  -- sozinha não pega um CREATE OR REPLACE da função confirmado entre o precheck e o LOCK).
  FOR item IN SELECT * FROM (VALUES
      ('kidmais139_em_regime(uuid)', 'abef06758a6f6a5c3d50aebb4169cef9d9339b68d351ca54948759dce3eaa23e', 'da 139'),
      ('kidmais139_regime_guarda()', '217f7956230cd3ba4cb7622d8562609c8ac65deb3b6516131c3f13c8d53d3c97', 'da 139'),
      ('kidmais062_habilitacao_guard()', '2c6be06aef5e691c1caa776cd7476664b1126fa35551d10083be6655d37a73b0', 'da 062')
    ) AS esperado(assinatura, hash, origem) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '140: depois da trava, a função % % está divergente ou ausente', item.assinatura, item.origem;
    END IF;
  END LOOP;
  FOR item IN SELECT * FROM (VALUES
      ('empresa_unidades_regime', 'kidmais_139_guarda', 'empresa_unidades_regime:kidmais_139_guarda:62:kidmais139_regime_guarda():O:true::0'),
      ('agenda_062_unidades_habilitacao', 'agenda_062_unidades_habilitacao_guard_trg', 'agenda_062_unidades_habilitacao:agenda_062_unidades_habilitacao_guard_trg:31:kidmais062_habilitacao_guard():O:true::0')
    ) AS esperado(tabela, gatilho, forma) LOOP
    IF (SELECT t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
               || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text
          FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.' || item.tabela) AND t.tgname = item.gatilho AND NOT t.tgisinternal) IS DISTINCT FROM item.forma THEN
      RAISE EXCEPTION '140: depois da trava, o gatilho % de % está ausente, desligado ou com forma divergente', item.gatilho, item.tabela;
    END IF;
  END LOOP;
END $$;

-- 1. C2'. Fora do regime devolve NEW (nada muda); no regime lê principal_id pela PK e recusa só a principal.
CREATE FUNCTION public.kidmais140_composicao_guarda() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE principal uuid;
BEGIN
  IF TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' OR TG_OP <> 'INSERT' OR TG_TABLE_SCHEMA <> 'public'
     OR TG_TABLE_NAME <> 'agenda_062_unidades_habilitacao' THEN
    RAISE EXCEPTION '140: gatilho de composição fora do lugar (% % % em %.%)', TG_WHEN, TG_LEVEL, TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME;
  END IF;
  IF public.kidmais139_em_regime(NEW.empresa_id) THEN
    SELECT r.principal_id INTO principal FROM public.empresa_unidades_regime r WHERE r.empresa_id = NEW.empresa_id;
    IF NEW.estabelecimento_id = principal THEN
      RAISE EXCEPTION '140:C2 empresa no regime de várias unidades não habilita a unidade principal (ela é a unidade nula)' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- 2. C2': só INSERT, por linha, sem WHEN; o nome ordena depois da guarda da 062.
CREATE TRIGGER kidmais_140_habilitacao_regime_trg BEFORE INSERT ON public.agenda_062_unidades_habilitacao
  FOR EACH ROW EXECUTE FUNCTION public.kidmais140_composicao_guarda();

COMMIT;
