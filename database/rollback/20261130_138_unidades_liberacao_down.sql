-- Desfaz a 138 e DESCARTA as liberações de unidades (a auditoria EMPRESA_UNIDADES_LIBERADAS/REVOGADAS continua com o
-- histórico). O código confere a tabela por to_regclass a cada leitura: sem ela, a ficha da plataforma não mostra o cartão
-- de unidades, "Meu plano" não mostra a linha de unidades e a ação do painel responde UNIDADES_NAO_DISPONIVEIS.
-- Recusa sem a confirmação explícita: rodar com  SET kidmais.rollback_138 = 'descartar-liberacoes';  na mesma sessão.
--
-- Só para banco SEM tentativa ativa da 138 no registro (operacao_migration_tentativas) e SEM linha na tabela: banco
-- descartável, ensaio, cópia local. Num ambiente registrado, o DROP deixaria a tentativa CONCLUIDA apontando para uma
-- tabela que não existe. Em staging ou production com a 138 registrada, desfazer é:
--   a) correção para a frente (preferível): desligar UNIDADES_MULTIPLAS (nenhuma leitura nem escrita da tabela), sem
--      apagá-la; ou
--   b) restauração do banco (PITR) para antes da aplicação, que leva junto a linha do registro.
--
-- Ordem (plano §2 e §10.4/§10.5): row_security = off antes de qualquer leitura; confirmação; travas do registro sem espera (production:138 e staging:138), antes de
-- ler o registro; tentativa ativa; se a tabela existe: forma básica, LOCK ACCESS EXCLUSIVE, e DEPOIS do LOCK: os dois
-- objetos resolvidos de novo pelo nome qualificado e com o MESMO OID de antes, a MESMA forma que o postcheck confere
-- (colunas e padrões, restrições pela definição, validação, índice, gatilhos com tgenabled/WHEN/UPDATE OF/argumentos, RLS
-- desligada e não forçada sem política, md5 da função, relpersistence permanente, gatilhos internos das FKs ligados), recusa com linha, DROP TABLE e DROP FUNCTION; se só sobrou a função: DROP
-- somente com o md5 revisado; se nada sobrou: nada muda.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;
-- Antes de QUALQUER leitura (registro e tabela): sem filtro de RLS. Uma política que se aplicasse ao executor faz a leitura
-- FALHAR em vez de esconder linhas (tentativa ativa no registro ou liberação gravada) e o down aborta sem mexer em nada.
SET LOCAL row_security = off;
DO $$
DECLARE
  tabela regclass;
  funcao regprocedure;
  forma text;
BEGIN
  IF current_setting('kidmais.rollback_138', true) IS DISTINCT FROM 'descartar-liberacoes' THEN
    RAISE EXCEPTION '138 rollback: confirme com SET kidmais.rollback_138 = ''descartar-liberacoes'' (as liberações de unidades serão perdidas)';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:138'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:138')) THEN
    RAISE EXCEPTION '138 rollback: a trava do registro da 138 está ocupada (aplicação em andamento); tente depois';
  END IF;
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '138' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '138 rollback: a 138 tem tentativa ativa no registro; num ambiente registrado use correção para a frente ou restauração (PITR), não este arquivo';
    END IF;
  END IF;

  tabela := to_regclass('public.empresa_unidades_liberacao');
  funcao := to_regprocedure('public.kidmais_138_guarda()');

  IF tabela IS NOT NULL THEN
    IF (SELECT c.relkind FROM pg_class c WHERE c.oid = tabela) IS DISTINCT FROM 'r'
       OR funcao IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = tabela AND t.tgname = 'kidmais_138_guarda_linha'
                                                  AND t.tgfoid = funcao AND NOT t.tgisinternal) THEN
      RAISE EXCEPTION '138 rollback: REVISAR — empresa_unidades_liberacao existe mas não é a tabela da 138 (relkind, gatilho ou função)';
    END IF;
    LOCK TABLE public.empresa_unidades_liberacao IN ACCESS EXCLUSIVE MODE;
    -- Depois do LOCK: o nome qualificado ainda aponta para os MESMOS objetos (nada foi trocado entre a leitura e a trava).
    IF to_regclass('public.empresa_unidades_liberacao') IS DISTINCT FROM tabela
       OR to_regprocedure('public.kidmais_138_guarda()') IS DISTINCT FROM funcao THEN
      RAISE EXCEPTION '138 rollback: REVISAR — empresa_unidades_liberacao ou kidmais_138_guarda() mudou de identidade (OID) antes da trava';
    END IF;
    -- A MESMA forma do postcheck (database/checks/20261130_138_postcheck.sql, até antes de "|dono"), pelos OIDs travados.
    SELECT (SELECT c.relkind::text || ':' || c.relpersistence::text FROM pg_class c WHERE c.oid = tabela)
        || '|' ||
           (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text
                              || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), ''), ',' ORDER BY a.attnum)
              FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
             WHERE a.attrelid = tabela AND a.attnum > 0 AND NOT a.attisdropped)
        || '|' ||
           (SELECT string_agg(c.conname || ':' || pg_get_constraintdef(c.oid), ',' ORDER BY c.conname)
              FROM pg_constraint c WHERE c.conrelid = tabela AND c.contype <> 'n')
        || '|' ||
           (SELECT count(*)::text FROM pg_constraint c WHERE c.conrelid = tabela AND NOT c.convalidated)
        || '|' ||
           (SELECT string_agg(pg_get_indexdef(i.indexrelid), ',' ORDER BY pg_get_indexdef(i.indexrelid))
              FROM pg_index i WHERE i.indrelid = tabela)
        || '|' ||
           (SELECT string_agg(t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':' || t.tgenabled::text
                              || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text, ',' ORDER BY t.tgname)
              FROM pg_trigger t WHERE t.tgrelid = tabela AND NOT t.tgisinternal)
        || '|' ||
           (SELECT string_agg(k.conname || ':' || CASE t.tgrelid WHEN k.conrelid THEN 'origem' WHEN k.confrelid THEN 'alvo' ELSE 'outra' END
                              || ':' || p.proname || ':' || t.tgtype::text || ':' || t.tgenabled::text || ':' || t.tgdeferrable::text || ':' || t.tginitdeferred::text,
                              ',' ORDER BY k.conname, CASE t.tgrelid WHEN k.conrelid THEN 'origem' WHEN k.confrelid THEN 'alvo' ELSE 'outra' END, p.proname, t.tgtype)
              FROM pg_constraint k JOIN pg_trigger t ON t.tgconstraint = k.oid AND t.tgisinternal JOIN pg_proc p ON p.oid = t.tgfoid
             WHERE k.conrelid = tabela AND k.contype = 'f')
        || '|' ||
           (SELECT c.relrowsecurity::text || ':' || c.relforcerowsecurity::text FROM pg_class c WHERE c.oid = tabela)
        || ':' ||
           (SELECT count(*)::text FROM pg_policy p WHERE p.polrelid = tabela)
        || '|' ||
           md5(pg_get_functiondef(funcao))
      INTO forma;
    IF forma IS DISTINCT FROM 'r:p|empresa_id:uuid:true:,pode_criar:boolean:true:,unidades_autorizadas:integer:true:,revisao:integer:true:,atualizado_por:uuid:true:,atualizado_em:timestamp with time zone:true:clock_timestamp(),motivo:text:true:|kidmais_138_ator_fk:FOREIGN KEY (atualizado_por) REFERENCES usuarios_administrativos(id) ON UPDATE RESTRICT ON DELETE RESTRICT,kidmais_138_empresa_fk:FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON UPDATE RESTRICT ON DELETE RESTRICT,kidmais_138_motivo_ck:CHECK (((char_length(regexp_replace(motivo, ''^[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+|[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+$''::text, ''''::text, ''g''::text)) >= 5) AND (char_length(regexp_replace(motivo, ''^[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+|[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+$''::text, ''''::text, ''g''::text)) <= 250))),kidmais_138_pk:PRIMARY KEY (empresa_id),kidmais_138_revisao_ck:CHECK ((revisao >= 1)),kidmais_138_unidades_ck:CHECK ((unidades_autorizadas >= 1))|0|CREATE UNIQUE INDEX kidmais_138_pk ON public.empresa_unidades_liberacao USING btree (empresa_id)|kidmais_138_guarda_linha:31:kidmais_138_guarda():O:true::0,kidmais_138_guarda_truncate:34:kidmais_138_guarda():O:true::0|kidmais_138_ator_fk:alvo:RI_FKey_restrict_del:9:O:false:false,kidmais_138_ator_fk:alvo:RI_FKey_restrict_upd:17:O:false:false,kidmais_138_ator_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais_138_ator_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais_138_empresa_fk:alvo:RI_FKey_restrict_del:9:O:false:false,kidmais_138_empresa_fk:alvo:RI_FKey_restrict_upd:17:O:false:false,kidmais_138_empresa_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais_138_empresa_fk:origem:RI_FKey_check_upd:17:O:false:false|false:false:0|0d7e806ade8b77caebd121f3d9ec9fbc' THEN
      RAISE EXCEPTION '138 rollback: REVISAR — forma divergente de empresa_unidades_liberacao (inclui RLS/política): %', forma;
    END IF;
    -- Contagem sem filtro de RLS (row_security = off desde o início da transação; a forma acima já recusa RLS ligada/forçada
    -- ou política nesta tabela).
    IF EXISTS (SELECT 1 FROM public.empresa_unidades_liberacao) THEN
      RAISE EXCEPTION '138 rollback: há liberações gravadas; desfazer as descartaria (use correção para a frente)';
    END IF;
    DROP TABLE public.empresa_unidades_liberacao;
    DROP FUNCTION public.kidmais_138_guarda();
  ELSIF funcao IS NOT NULL THEN
    IF md5(pg_get_functiondef(funcao)) IS DISTINCT FROM '0d7e806ade8b77caebd121f3d9ec9fbc' THEN
      RAISE EXCEPTION '138 rollback: REVISAR — kidmais_138_guarda() existe sem a tabela e com corpo diferente do revisado';
    END IF;
    DROP FUNCTION public.kidmais_138_guarda();
  ELSE
    RAISE NOTICE '138 rollback: nada da 138 presente; nada a desfazer';
  END IF;
END $$;
COMMIT;
