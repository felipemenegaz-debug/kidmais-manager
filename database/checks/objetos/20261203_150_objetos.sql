-- Evidência por objeto da 150 (resolvedor por objeto, scripts/migration-generico-production.cjs: CADEIA_DE_CORPO e
-- EVIDENCIA_POR_OBJETO; plano F4 21.10.7 e 21.12.8). Somente leitura. NÃO é aplicado na instalação (que usa database/checks/20261203_150_postcheck.sql).
-- [resto] = database/checks/20261203_150_postcheck.sql sem as linhas das funções encadeadas (derivarResto; o teste estático confere letra a letra).
-- [objeto <assinatura>] = o corpo que a 150 deixou na função; vale quando a 150 é a dona vigente dela.
-- [resto]
-- Somente leitura. Cópia INTEGRAL das verificações do pós da 139 (20261130_139_postcheck.sql) com três diferenças (plano D1 §7.2 e
-- Astra r1): o hash de kidmais062_bloqueio_aplica é o da 150; entram o hash de kidmais062_unidade_ativa() (150) e a forma dos dois
-- gatilhos da 062 que a chamam (bloqueios_agenda e configuracao_agenda); e entra o helper da 150, kidmais150_principal_ou_fora(uuid,uuid)
-- (hash, STABLE e não STRICT, sem SECURITY DEFINER, dono = quem aplica). Também é o postcheck VIGENTE da 133 e da 139 enquanto a 150 está
-- presente (SUCESSORA_DE_CORPO 133 → 139 → 150): forma de empresa_unidades_regime, regime VAZIO (ativação fechada), guarda, helper,
-- os outros corpos (062, 133 e 094) e STABLE/não STRICT seguem conferidos como no pós da 139.
DO $$
DECLARE item record; forma text;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.empresa_unidades_regime') IS NULL OR to_regprocedure('public.kidmais139_regime_guarda()') IS NULL
     OR to_regprocedure('public.kidmais139_em_regime(uuid)') IS NULL OR to_regprocedure('public.kidmais150_principal_ou_fora(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION '150: empresa_unidades_regime, kidmais139_regime_guarda(), kidmais139_em_regime(uuid) ou kidmais150_principal_ou_fora(uuid,uuid) ausente';
  END IF;
  -- Corpos (sha256 do pg_get_functiondef sem CR): fixam texto, volatilidade, STRICT, linguagem e search_path.
  FOR item IN SELECT * FROM (VALUES
      ('kidmais139_em_regime(uuid)', 'abef06758a6f6a5c3d50aebb4169cef9d9339b68d351ca54948759dce3eaa23e'),
      ('kidmais139_regime_guarda()', '217f7956230cd3ba4cb7622d8562609c8ac65deb3b6516131c3f13c8d53d3c97'),
      ('kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)', '9a6ba4b1feff0f7ad48814bd0a8a5e2cd71767282ae87058f6848a1bd56fc863'),
      ('kidmais062_unidade_ativa()', 'af17958e0f925f49ee6d1e63836dfab168da2560a20f591027d2bc4b22261937'),
      ('kidmais150_principal_ou_fora(uuid,uuid)', '1c8967698dd0e23fa793800c15b64af60f07b01bb861a098401a2987dbecf968'),
      ('kidmais062_unidade_fechamento()', 'e1eb60f09d987d0e9977a06bf9019769af75c58c93b4b727b6b9c8baa907fdf2')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '150: definição divergente da função %', item.assinatura;
    END IF;
  END LOOP;
  -- 150: os dois gatilhos da 062 (062:336 e :338) que chamam kidmais062_unidade_ativa(): vínculo por OID e forma (tabela, nome,
  -- tgtype 23 = BEFORE INSERT OR UPDATE por linha, função, ligado, sem WHEN, sem UPDATE OF, sem argumentos).
  FOR item IN SELECT * FROM (VALUES
      ('bloqueios_agenda', 'bloqueios_agenda_062_unidade_trg', 'bloqueios_agenda:bloqueios_agenda_062_unidade_trg:23:kidmais062_unidade_ativa():O:true::0'),
      ('configuracao_agenda', 'configuracao_agenda_062_unidade_trg', 'configuracao_agenda:configuracao_agenda_062_unidade_trg:23:kidmais062_unidade_ativa():O:true::0')
    ) AS esperado(tabela, gatilho, forma) LOOP
    IF (SELECT t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
               || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text
          FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.' || item.tabela) AND t.tgname = item.gatilho AND NOT t.tgisinternal) IS DISTINCT FROM item.forma
       OR (SELECT t.tgfoid FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.' || item.tabela) AND t.tgname = item.gatilho AND NOT t.tgisinternal)
          IS DISTINCT FROM to_regprocedure('public.kidmais062_unidade_ativa()') THEN
      RAISE EXCEPTION '150: o gatilho % de % está ausente, desligado ou com forma divergente', item.gatilho, item.tabela;
    END IF;
  END LOOP;
  -- Redundante com o hash, mas explícito (plano §4): os predicados e o helper são STABLE e não STRICT (nulo nunca vira nulo).
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid IN ('public.kidmais139_em_regime(uuid)'::regprocedure,
               'public.kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)'::regprocedure, 'public.kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)'::regprocedure,
               'public.kidmais150_principal_ou_fora(uuid,uuid)'::regprocedure)
             AND (p.provolatile <> 's' OR p.proisstrict)) THEN
    RAISE EXCEPTION '150: helper ou predicado com volatilidade diferente de STABLE ou STRICT';
  END IF;
  -- 150: o helper é do mesmo dono que aplica (como kidmais139_em_regime), SQL, sem SECURITY DEFINER e sem SET; é o único nome da 150.
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
                  WHERE p.oid = 'public.kidmais150_principal_ou_fora(uuid,uuid)'::regprocedure AND l.lanname = 'sql' AND NOT p.prosecdef
                    AND p.proconfig IS NULL AND p.proowner = (SELECT r.oid FROM pg_roles r WHERE r.rolname = current_user))
     OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'kidmais150_principal_ou_fora') <> 1 THEN
    RAISE EXCEPTION '150: kidmais150_principal_ou_fora com dono, linguagem, SECURITY DEFINER, SET ou sobrecarga divergente';
  END IF;
  SELECT (SELECT c.relkind::text || ':' || c.relpersistence::text FROM pg_class c WHERE c.oid = 'public.empresa_unidades_regime'::regclass)
      || '|' ||
         (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text
                            || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), ''), ',' ORDER BY a.attnum)
            FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
           WHERE a.attrelid = 'public.empresa_unidades_regime'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
      || '|' ||
         (SELECT string_agg(c.conname || ':' || pg_get_constraintdef(c.oid), ',' ORDER BY c.conname)
            FROM pg_constraint c WHERE c.conrelid = 'public.empresa_unidades_regime'::regclass AND c.contype <> 'n')
      || '|' ||
         (SELECT count(*)::text FROM pg_constraint c WHERE c.conrelid = 'public.empresa_unidades_regime'::regclass AND NOT c.convalidated)
      || '|' ||
         (SELECT string_agg(pg_get_indexdef(i.indexrelid), ',' ORDER BY pg_get_indexdef(i.indexrelid))
            FROM pg_index i WHERE i.indrelid = 'public.empresa_unidades_regime'::regclass)
      || '|' ||
         -- tgtype 62 = BEFORE + INSERT + DELETE + UPDATE + TRUNCATE, por instrução; ligado, sem WHEN, sem UPDATE OF, sem argumentos.
         (SELECT string_agg(t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
                            || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text, ',' ORDER BY t.tgname)
            FROM pg_trigger t WHERE t.tgrelid = 'public.empresa_unidades_regime'::regclass AND NOT t.tgisinternal)
      || '|' ||
         (SELECT string_agg(k.conname || ':' || CASE t.tgrelid WHEN k.conrelid THEN 'origem' WHEN k.confrelid THEN 'alvo' ELSE 'outra' END
                            || ':' || p.proname || ':' || t.tgtype::text || ':' || t.tgenabled::text || ':' || t.tgdeferrable::text || ':' || t.tginitdeferred::text,
                            ',' ORDER BY k.conname, CASE t.tgrelid WHEN k.conrelid THEN 'origem' WHEN k.confrelid THEN 'alvo' ELSE 'outra' END, p.proname, t.tgtype)
            FROM pg_constraint k JOIN pg_trigger t ON t.tgconstraint = k.oid AND t.tgisinternal JOIN pg_proc p ON p.oid = t.tgfoid
           WHERE k.conrelid = 'public.empresa_unidades_regime'::regclass AND k.contype = 'f')
      || '|' ||
         (SELECT c.relrowsecurity::text || ':' || c.relforcerowsecurity::text FROM pg_class c WHERE c.oid = 'public.empresa_unidades_regime'::regclass)
      || ':' ||
         (SELECT count(*)::text FROM pg_policy p WHERE p.polrelid = 'public.empresa_unidades_regime'::regclass)
      || '|' ||
         md5(pg_get_functiondef('public.kidmais139_regime_guarda()'::regprocedure))
      || '|' ||
         md5(pg_get_functiondef('public.kidmais139_em_regime(uuid)'::regprocedure))
      || '|dono:' ||
         ((SELECT c.relowner FROM pg_class c WHERE c.oid = 'public.empresa_unidades_regime'::regclass)
            = (SELECT r.oid FROM pg_roles r WHERE r.rolname = current_user))::text
      || ':' ||
         (SELECT bool_and(p.proowner = (SELECT r.oid FROM pg_roles r WHERE r.rolname = current_user)) FROM pg_proc p
           WHERE p.oid IN ('public.kidmais139_regime_guarda()'::regprocedure, 'public.kidmais139_em_regime(uuid)'::regprocedure))::text
      || ':' ||
         has_table_privilege(current_user, 'public.empresa_unidades_regime', 'SELECT')::text
    INTO forma;
  IF forma IS DISTINCT FROM 'r:p|empresa_id:uuid:true:,principal_id:uuid:true:,b_id:uuid:true:,criado_em:timestamp with time zone:true:clock_timestamp(),criado_por:uuid:true:,motivo:text:true:|kidmais_139_ator_fk:FOREIGN KEY (criado_por) REFERENCES usuarios_administrativos(id) ON UPDATE RESTRICT ON DELETE RESTRICT,kidmais_139_b_fk:FOREIGN KEY (empresa_id, b_id) REFERENCES estabelecimentos(empresa_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,kidmais_139_empresa_fk:FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON UPDATE RESTRICT ON DELETE RESTRICT,kidmais_139_pk:PRIMARY KEY (empresa_id),kidmais_139_principal_fk:FOREIGN KEY (empresa_id, principal_id) REFERENCES estabelecimentos(empresa_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,kidmais_139_unidades_ck:CHECK ((b_id <> principal_id))|0|CREATE UNIQUE INDEX kidmais_139_pk ON public.empresa_unidades_regime USING btree (empresa_id)|kidmais_139_guarda:62:kidmais139_regime_guarda():O:true::0|kidmais_139_ator_fk:alvo:RI_FKey_restrict_del:9:O:false:false,kidmais_139_ator_fk:alvo:RI_FKey_restrict_upd:17:O:false:false,kidmais_139_ator_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais_139_ator_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais_139_b_fk:alvo:RI_FKey_restrict_del:9:O:false:false,kidmais_139_b_fk:alvo:RI_FKey_restrict_upd:17:O:false:false,kidmais_139_b_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais_139_b_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais_139_empresa_fk:alvo:RI_FKey_restrict_del:9:O:false:false,kidmais_139_empresa_fk:alvo:RI_FKey_restrict_upd:17:O:false:false,kidmais_139_empresa_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais_139_empresa_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais_139_principal_fk:alvo:RI_FKey_restrict_del:9:O:false:false,kidmais_139_principal_fk:alvo:RI_FKey_restrict_upd:17:O:false:false,kidmais_139_principal_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais_139_principal_fk:origem:RI_FKey_check_upd:17:O:false:false|false:false:0|f028ca43894c9c347d08e9ae7f8a285f|8267de3913607714c1ece391c48adfce|dono:true:true:true' THEN
    RAISE EXCEPTION '150: forma divergente de empresa_unidades_regime: %', forma;
  END IF;
  -- Ativação fechada: nenhuma linha (sem RLS, a contagem não é filtrada).
  IF EXISTS (SELECT 1 FROM public.empresa_unidades_regime) THEN
    RAISE EXCEPTION '150: empresa_unidades_regime tem linha; a ativação está fechada nesta versão';
  END IF;
END $$;
-- [objeto kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)]
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
      FROM pg_proc p WHERE p.oid = to_regprocedure('public.kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '353ac410ccb37c12895a48fc0c6661c8b00382dfc22cbfcd49c0d1d965f5153b' THEN
    RAISE EXCEPTION '150: definição divergente da função kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)';
  END IF;
END $$;
