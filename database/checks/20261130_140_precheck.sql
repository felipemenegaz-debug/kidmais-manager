-- Somente leitura. A 140 exige a 139 (ordem do registro) com o helper e a guarda do regime na forma da 139, o regime vazio
-- (ativação fechada), as duas guardas anteriores de que C1 e C2 dependem (043 em estabelecimentos e 062 na habilitação:
-- função, corpo, eventos, momento, nível e habilitação) e os nomes que ela cria livres (a função e os dois gatilhos).
-- Primeiro acesso ao regime com lock_timeout curto: se o down da 139 segura o ACCESS EXCLUSIVE, este arquivo falha em 5 s
-- em vez de ficar na fila (pelo registro, depois da reserva: a tentativa vira FALHA e só se repete depois de conferida e arquivada).
DO $$
DECLARE item record;
BEGIN
  SET LOCAL lock_timeout = '5s';
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.empresa_unidades_regime') IS NULL OR to_regprocedure('public.kidmais139_em_regime(uuid)') IS NULL
     OR to_regprocedure('public.kidmais139_regime_guarda()') IS NULL THEN
    RAISE EXCEPTION '140 requer a 139';
  END IF;
  IF to_regclass('public.estabelecimentos') IS NULL OR to_regclass('public.agenda_062_unidades_habilitacao') IS NULL THEN
    RAISE EXCEPTION '140 requer estabelecimentos e agenda_062_unidades_habilitacao';
  END IF;
  -- Corpos (sha256 do pg_get_functiondef sem CR): o helper e a guarda da 139 e as guardas da 043 e da 062.
  FOR item IN SELECT * FROM (VALUES
      ('kidmais139_em_regime(uuid)', 'abef06758a6f6a5c3d50aebb4169cef9d9339b68d351ca54948759dce3eaa23e'),
      ('kidmais139_regime_guarda()', '217f7956230cd3ba4cb7622d8562609c8ac65deb3b6516131c3f13c8d53d3c97'),
      ('kidmais_043_guard_estabelecimentos()', 'ec959d4850c59ed770b004edd985893c4d19ff4749871937564500c3eca26c8f'),
      ('kidmais062_habilitacao_guard()', '2c6be06aef5e691c1caa776cd7476664b1126fa35551d10083be6655d37a73b0')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '140: definição divergente ou ausente da função %', item.assinatura;
    END IF;
  END LOOP;
  -- Gatilhos de que a 140 depende, pela forma: tabela, nome, tgtype (31 = BEFORE, por linha, INSERT, UPDATE e DELETE; 62 = BEFORE,
  -- por instrução, INSERT, UPDATE, DELETE e TRUNCATE), função, ligado ('O'), sem WHEN, sem UPDATE OF e sem argumentos.
  FOR item IN SELECT * FROM (VALUES
      ('empresa_unidades_regime', 'kidmais_139_guarda', 'empresa_unidades_regime:kidmais_139_guarda:62:kidmais139_regime_guarda():O:true::0'),
      ('estabelecimentos', 'kidmais_043_estabelecimentos_guard_trg', 'estabelecimentos:kidmais_043_estabelecimentos_guard_trg:31:kidmais_043_guard_estabelecimentos():O:true::0'),
      ('agenda_062_unidades_habilitacao', 'agenda_062_unidades_habilitacao_guard_trg', 'agenda_062_unidades_habilitacao:agenda_062_unidades_habilitacao_guard_trg:31:kidmais062_habilitacao_guard():O:true::0')
    ) AS esperado(tabela, gatilho, forma) LOOP
    IF (SELECT t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
               || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text
          FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.' || item.tabela) AND t.tgname = item.gatilho AND NOT t.tgisinternal) IS DISTINCT FROM item.forma THEN
      RAISE EXCEPTION '140: gatilho % de % ausente, desligado ou com forma divergente (C1 e C2 dependem dele)', item.gatilho, item.tabela;
    END IF;
  END LOOP;
  -- Ativação fechada: o regime continua vazio (primeiro acesso à tabela; espera no máximo o lock_timeout acima).
  IF EXISTS (SELECT 1 FROM public.empresa_unidades_regime) THEN
    RAISE EXCEPTION '140: empresa_unidades_regime tem linha; a ativação está fechada nesta versão';
  END IF;
  IF to_regprocedure('public.kidmais140_composicao_guarda()') IS NOT NULL THEN
    RAISE EXCEPTION '140 já presente';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE (t.tgrelid, t.tgname) IN (('public.estabelecimentos'::regclass, 'kidmais_140_estabelecimentos_regime_trg'),
               ('public.agenda_062_unidades_habilitacao'::regclass, 'kidmais_140_habilitacao_regime_trg'))) THEN
    RAISE EXCEPTION '140: o nome kidmais_140_estabelecimentos_regime_trg ou kidmais_140_habilitacao_regime_trg já está em uso';
  END IF;
END $$;
