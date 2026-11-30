-- Somente leitura. A 138 criou empresa_unidades_liberacao com as colunas, restrições, índice e gatilhos revisados, sem RLS
-- nem política, a função kidmais_138_guarda() com o corpo revisado, e o papel que aplica é o dono e tem SELECT/INSERT/UPDATE
-- (sem GRANT, como 134/135). A parte de forma (antes de "|dono") é a MESMA que o rollback confere depois do LOCK.
DO $$
DECLARE forma text;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.empresa_unidades_liberacao') IS NULL OR to_regprocedure('public.kidmais_138_guarda()') IS NULL THEN
    RAISE EXCEPTION '138: empresa_unidades_liberacao ou kidmais_138_guarda() ausente';
  END IF;
  -- relkind 'r' e relpersistence 'p' (permanente: UNLOGGED perderia as liberações numa recuperação de queda).
  SELECT (SELECT c.relkind::text || ':' || c.relpersistence::text FROM pg_class c WHERE c.oid = 'public.empresa_unidades_liberacao'::regclass)
      || '|' ||
         (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text
                            || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), ''), ',' ORDER BY a.attnum)
            FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
           WHERE a.attrelid = 'public.empresa_unidades_liberacao'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
      || '|' ||
         -- contype 'n' (NOT NULL como restrição, PG 18+) fica de fora: o NOT NULL já é conferido por attnotnull acima.
         (SELECT string_agg(c.conname || ':' || pg_get_constraintdef(c.oid), ',' ORDER BY c.conname)
            FROM pg_constraint c WHERE c.conrelid = 'public.empresa_unidades_liberacao'::regclass AND c.contype <> 'n')
      || '|' ||
         (SELECT count(*)::text FROM pg_constraint c WHERE c.conrelid = 'public.empresa_unidades_liberacao'::regclass AND NOT c.convalidated)
      || '|' ||
         (SELECT string_agg(pg_get_indexdef(i.indexrelid), ',' ORDER BY pg_get_indexdef(i.indexrelid))
            FROM pg_index i WHERE i.indrelid = 'public.empresa_unidades_liberacao'::regclass)
      || '|' ||
         -- Cada gatilho montado do catálogo, parte por parte: tgtype 31 = ROW+BEFORE+INSERT+DELETE+UPDATE; 34 = BEFORE+TRUNCATE
         -- (por comando); tgenabled 'O' (ligado), tgqual nulo (sem WHEN), tgattr vazio (sem UPDATE OF), sem argumentos.
         (SELECT string_agg(t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
                            || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text, ',' ORDER BY t.tgname)
            FROM pg_trigger t WHERE t.tgrelid = 'public.empresa_unidades_liberacao'::regclass AND NOT t.tgisinternal)
      || '|' ||
         -- Gatilhos INTERNOS que aplicam as duas FKs (por tgconstraint), na tabela (origem) e nas referenciadas (alvo):
         -- função RI, tipo, tgenabled 'O' (um gatilho interno desligado deixa a FK "validada" sem aplicar nada) e adiamento.
         (SELECT string_agg(k.conname || ':' || CASE t.tgrelid WHEN k.conrelid THEN 'origem' WHEN k.confrelid THEN 'alvo' ELSE 'outra' END
                            || ':' || p.proname || ':' || t.tgtype::text || ':' || t.tgenabled::text || ':' || t.tgdeferrable::text || ':' || t.tginitdeferred::text,
                            ',' ORDER BY k.conname, CASE t.tgrelid WHEN k.conrelid THEN 'origem' WHEN k.confrelid THEN 'alvo' ELSE 'outra' END, p.proname, t.tgtype)
            FROM pg_constraint k JOIN pg_trigger t ON t.tgconstraint = k.oid AND t.tgisinternal JOIN pg_proc p ON p.oid = t.tgfoid
           WHERE k.conrelid = 'public.empresa_unidades_liberacao'::regclass AND k.contype = 'f')
      || '|' ||
         -- RLS desligada e não forçada, sem política: nenhuma leitura da tabela é filtrada (o rollback depende disso).
         (SELECT c.relrowsecurity::text || ':' || c.relforcerowsecurity::text FROM pg_class c WHERE c.oid = 'public.empresa_unidades_liberacao'::regclass)
      || ':' ||
         (SELECT count(*)::text FROM pg_policy p WHERE p.polrelid = 'public.empresa_unidades_liberacao'::regclass)
      || '|' ||
         md5(pg_get_functiondef('public.kidmais_138_guarda()'::regprocedure))
      || '|dono:' ||
         ((SELECT c.relowner FROM pg_class c WHERE c.oid = 'public.empresa_unidades_liberacao'::regclass)
            = (SELECT r.oid FROM pg_roles r WHERE r.rolname = current_user))::text
      || ':' ||
         ((SELECT p.proowner FROM pg_proc p WHERE p.oid = 'public.kidmais_138_guarda()'::regprocedure)
            = (SELECT r.oid FROM pg_roles r WHERE r.rolname = current_user))::text
      || ':' ||
         (has_table_privilege(current_user, 'public.empresa_unidades_liberacao', 'SELECT')
          AND has_table_privilege(current_user, 'public.empresa_unidades_liberacao', 'INSERT')
          AND has_table_privilege(current_user, 'public.empresa_unidades_liberacao', 'UPDATE'))::text
    INTO forma;
  IF forma IS DISTINCT FROM 'r:p|empresa_id:uuid:true:,pode_criar:boolean:true:,unidades_autorizadas:integer:true:,revisao:integer:true:,atualizado_por:uuid:true:,atualizado_em:timestamp with time zone:true:clock_timestamp(),motivo:text:true:|kidmais_138_ator_fk:FOREIGN KEY (atualizado_por) REFERENCES usuarios_administrativos(id) ON UPDATE RESTRICT ON DELETE RESTRICT,kidmais_138_empresa_fk:FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON UPDATE RESTRICT ON DELETE RESTRICT,kidmais_138_motivo_ck:CHECK (((char_length(regexp_replace(motivo, ''^[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+|[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+$''::text, ''''::text, ''g''::text)) >= 5) AND (char_length(regexp_replace(motivo, ''^[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+|[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+$''::text, ''''::text, ''g''::text)) <= 250))),kidmais_138_pk:PRIMARY KEY (empresa_id),kidmais_138_revisao_ck:CHECK ((revisao >= 1)),kidmais_138_unidades_ck:CHECK ((unidades_autorizadas >= 1))|0|CREATE UNIQUE INDEX kidmais_138_pk ON public.empresa_unidades_liberacao USING btree (empresa_id)|kidmais_138_guarda_linha:31:kidmais_138_guarda():O:true::0,kidmais_138_guarda_truncate:34:kidmais_138_guarda():O:true::0|kidmais_138_ator_fk:alvo:RI_FKey_restrict_del:9:O:false:false,kidmais_138_ator_fk:alvo:RI_FKey_restrict_upd:17:O:false:false,kidmais_138_ator_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais_138_ator_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais_138_empresa_fk:alvo:RI_FKey_restrict_del:9:O:false:false,kidmais_138_empresa_fk:alvo:RI_FKey_restrict_upd:17:O:false:false,kidmais_138_empresa_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais_138_empresa_fk:origem:RI_FKey_check_upd:17:O:false:false|false:false:0|0d7e806ade8b77caebd121f3d9ec9fbc|dono:true:true:true' THEN
    RAISE EXCEPTION '138: forma divergente de empresa_unidades_liberacao: %', forma;
  END IF;
END $$;
