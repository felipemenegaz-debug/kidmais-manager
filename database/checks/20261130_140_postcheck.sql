-- Somente leitura. A 140 criou kidmais140_composicao_guarda() (corpo fixado pelo hash do functiondef sem CR) e só o gatilho C2
-- dela, pela forma por OID: tabela, nome, tgtype 7 (BEFORE, por linha, só INSERT), função, ligado ('O'), sem WHEN (tgqual nulo),
-- sem UPDATE OF (tgattr vazio) e sem argumentos. Também acusa a perda das dependências: o helper da 139 e a guarda da 062 (que
-- dispensa C2 de olhar UPDATE) com o corpo e a forma esperados. Não lê o regime.
DO $$
DECLARE item record; forma text;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regprocedure('public.kidmais140_composicao_guarda()') IS NULL THEN
    RAISE EXCEPTION '140: kidmais140_composicao_guarda() ausente';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('kidmais140_composicao_guarda()', '491a8d73bf1706103cdafe34a712f4e984bf0f29821600d02304fa9191609d90'),
      ('kidmais139_em_regime(uuid)', 'abef06758a6f6a5c3d50aebb4169cef9d9339b68d351ca54948759dce3eaa23e'),
      ('kidmais062_habilitacao_guard()', '2c6be06aef5e691c1caa776cd7476664b1126fa35551d10083be6655d37a73b0')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '140: definição divergente ou ausente da função %', item.assinatura;
    END IF;
  END LOOP;
  -- Todos os gatilhos que chamam a função da 140 (em qualquer tabela) mais a guarda da 062, por OID, em ordem.
  SELECT string_agg(t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
                    || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text || ':' || t.tgisinternal::text,
                    ',' ORDER BY t.tgrelid::regclass::text, t.tgname)
    INTO forma
    FROM pg_trigger t
   WHERE t.tgfoid = 'public.kidmais140_composicao_guarda()'::regprocedure
      OR (t.tgrelid = 'public.agenda_062_unidades_habilitacao'::regclass AND t.tgname = 'agenda_062_unidades_habilitacao_guard_trg');
  IF forma IS DISTINCT FROM
       'agenda_062_unidades_habilitacao:agenda_062_unidades_habilitacao_guard_trg:31:kidmais062_habilitacao_guard():O:true::0:false,'
    || 'agenda_062_unidades_habilitacao:kidmais_140_habilitacao_regime_trg:7:kidmais140_composicao_guarda():O:true::0:false' THEN
    RAISE EXCEPTION '140: gatilho de composição (ou guarda da 062) com forma divergente: %', forma;
  END IF;
  -- Dono: o papel que aplica (o papel do app), sem GRANT.
  IF (SELECT p.proowner <> (SELECT r.oid FROM pg_roles r WHERE r.rolname = current_user) OR p.proacl IS NOT NULL
        FROM pg_proc p WHERE p.oid = 'public.kidmais140_composicao_guarda()'::regprocedure) THEN
    RAISE EXCEPTION '140: kidmais140_composicao_guarda() de outro dono ou com concessão explícita';
  END IF;
END $$;
