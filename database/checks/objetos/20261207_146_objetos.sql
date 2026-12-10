-- Evidência por objeto da 146 (resolvedor por objeto, scripts/migration-generico-production.cjs: CADEIA_DE_CORPO e
-- EVIDENCIA_POR_OBJETO; plano F4 21.10.7 e 21.12.8). Somente leitura. NÃO é aplicado na instalação (que usa database/checks/20261207_146_postcheck.sql).
-- [resto] = database/checks/20261207_146_postcheck.sql sem as linhas das funções encadeadas (derivarResto; o teste estático confere letra a letra).
-- [objeto <assinatura>] = o corpo que a 146 deixou na função; vale quando a 146 é a dona vigente dela.
-- [resto]
-- Somente leitura. Postcheck da 146 (reserva do horário ao liberar o contrato, F4a; plano 21.16.4, 21.20 e P3-13).
-- Confere: as duas tabelas (colunas, padrões, restrições, índices, gatilhos com tipo, função, WHEN, UPDATE OF e adiamento, gatilhos
-- internos das chaves estrangeiras, RLS e políticas) numa forma só, medida em PG18; os dois índices únicos obrigatórios em separado
-- (uma reserva aberta por contrato e uma sucessora por predecessora); os corpos das quatro funções kidmais146_ e os dois corpos
-- novos de ocupação (094 e 133, ramo RESERVA_CONTRATO); o dono (quem aplica) das tabelas e das funções; e a linha de controle:
-- exatamente uma, id = true. A criação suspensa (criacao_suspensa_em preenchida pelo script de volta do web) NÃO é falha: o estado
-- sai numa linha de fato (CONTROLE_146 criacao=LIGADA|SUSPENSA desde ...), última instrução deste arquivo.
-- Os dois corpos de ocupação (094 e 133) também são evidência por objeto (database/checks/objetos/20261207_146_objetos.sql): com a
-- 146 presente, o postcheck vigente da 131, 133, 139 e 150 usa os blocos da 146 para essas duas funções (resolvedor por objeto,
-- scripts/migration-generico-production.cjs, CADEIA_DE_CORPO).
DO $$
DECLARE item record; forma text;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.contrato_reservas_horario') IS NULL OR to_regclass('public.contrato_reservas_controle') IS NULL THEN
    RAISE EXCEPTION '146: contrato_reservas_horario ou contrato_reservas_controle ausente';
  END IF;
  -- Corpos (sha256 do pg_get_functiondef sem CR): fixam texto, volatilidade, STRICT, linguagem e search_path.
  FOR item IN SELECT * FROM (VALUES
      ('kidmais146_reserva_gravar()', '6fe455e63c5a62fed0f2207f712cb592876c33763e793150d9f4bfa4d6b425bb'),
      ('kidmais146_conferir_sucessao()', '3771503fcce637a7addc529b8a16531e0b10cc7e03c0894a3744a54e3e2718b5'),
      ('kidmais146_suceder(uuid,text,timestamp with time zone,uuid,uuid,date,time without time zone,time without time zone,uuid,uuid,uuid,timestamp with time zone)', 'aede4f4744ba23cf1d3933a13e0a6ed40fc2d066f7772ff15fff2cb7ea262b4b'),
      ('kidmais146_destino_reservavel(uuid,date,time without time zone,time without time zone,uuid,uuid,uuid,uuid)', 'ec9eca7db151b987f3bbc77fa6f87d46e580ed439b62cb9e2d477428d908c184')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '146: definição divergente da função %', item.assinatura;
    END IF;
  END LOOP;
  -- Nenhuma sobrecarga nem função kidmais146_ fora das quatro.
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'kidmais146\_%') <> 4 THEN
    RAISE EXCEPTION '146: funções kidmais146_* diferentes das quatro esperadas';
  END IF;
  -- P3-13: os dois índices únicos parciais são obrigatórios em qualquer resultado da medição de custo (conferidos à parte da forma).
  FOR item IN SELECT * FROM (VALUES
      ('kidmais146_reserva_aberta_por_contrato', 'CREATE UNIQUE INDEX kidmais146_reserva_aberta_por_contrato ON public.contrato_reservas_horario USING btree (contrato_id) WHERE (encerramento IS NULL)'),
      ('kidmais146_reserva_sucessora_unica', 'CREATE UNIQUE INDEX kidmais146_reserva_sucessora_unica ON public.contrato_reservas_horario USING btree (anterior_id) WHERE (anterior_id IS NOT NULL)')
    ) AS esperado(nome, definicao) LOOP
    IF (SELECT pg_get_indexdef(i.indexrelid) FROM pg_index i
         WHERE i.indrelid = 'public.contrato_reservas_horario'::regclass AND i.indexrelid = to_regclass('public.' || item.nome)
           AND i.indisvalid AND i.indisready AND i.indisunique) IS DISTINCT FROM item.definicao THEN
      RAISE EXCEPTION '146: índice único % ausente, inválido ou com definição divergente', item.nome;
    END IF;
  END LOOP;
  -- Forma das duas tabelas (medida em PG18 sobre o modelo 151 com a 146): colunas, restrições, índices, gatilhos, chaves, RLS.
  FOR item IN SELECT * FROM (VALUES
      ('contrato_reservas_horario', 'r:p|id:uuid:true:gen_random_uuid(),empresa_id:uuid:true:,fechamento_id:uuid:true:,cliente_id:uuid:true:,contrato_id:uuid:true:,contrato_versao_id:uuid:true:,data_evento:date:true:,horario_inicio:time without time zone:true:,horario_fim:time without time zone:true:,estabelecimento_id:uuid:false:,configuracao_agenda_id:uuid:true:,salao_id:uuid:false:,reservada_em:timestamp with time zone:true:,valida_ate:timestamp with time zone:true:,renovacoes:integer:true:0,encerramento:character varying(30):false:,encerrada_em:timestamp with time zone:false:,autor_id:uuid:true:,encerrada_por:uuid:false:,anterior_id:uuid:false:,chave_idempotencia:character varying(120):false:|contrato_reservas_horario_pkey:PRIMARY KEY (id),kidmais146_reserva_anterior_fk:FOREIGN KEY (contrato_id, anterior_id) REFERENCES contrato_reservas_horario(contrato_id, id),kidmais146_reserva_anterior_outra:CHECK (((anterior_id IS NULL) OR (anterior_id <> id))),kidmais146_reserva_autor_fk:FOREIGN KEY (empresa_id, autor_id) REFERENCES memberships(empresa_id, usuario_id),kidmais146_reserva_chave:CHECK (((chave_idempotencia IS NULL) OR (length(btrim((chave_idempotencia)::text)) > 0))),kidmais146_reserva_configuracao_fk:FOREIGN KEY (configuracao_agenda_id) REFERENCES configuracao_agenda(id),kidmais146_reserva_contrato_fk:FOREIGN KEY (fechamento_id, contrato_id) REFERENCES contratos(fechamento_id, id),kidmais146_reserva_contrato_id_uk:UNIQUE (contrato_id, id),kidmais146_reserva_encerrada_depois:CHECK (((encerrada_em IS NULL) OR (encerrada_em >= reservada_em))),kidmais146_reserva_encerrada_por:CHECK (((encerrada_por IS NULL) OR (encerramento IS NOT NULL))),kidmais146_reserva_encerrada_por_fk:FOREIGN KEY (empresa_id, encerrada_por) REFERENCES memberships(empresa_id, usuario_id),kidmais146_reserva_encerramento:CHECK (((encerramento)::text = ANY ((ARRAY[''CONVERTIDA''::character varying, ''SOLTA_OPERADOR''::character varying, ''SOLTA_DESCARTE''::character varying, ''SOLTA_CANCELAMENTO''::character varying, ''SUBSTITUIDA''::character varying, ''RENOVADA''::character varying, ''SOLTA_DESLIGAMENTO''::character varying, ''SOLTA_DESTINO_DIFERENTE''::character varying, ''TROCA_DE_DATA''::character varying])::text[]))),kidmais146_reserva_encerramento_par:CHECK (((encerramento IS NULL) = (encerrada_em IS NULL))),kidmais146_reserva_horario:CHECK ((horario_fim > horario_inicio)),kidmais146_reserva_prazo:CHECK ((valida_ate > reservada_em)),kidmais146_reserva_renovacoes:CHECK ((renovacoes >= 0)),kidmais146_reserva_salao_fk:FOREIGN KEY (empresa_id, salao_id) REFERENCES agenda_saloes(empresa_id, id),kidmais146_reserva_titular_fk:FOREIGN KEY (empresa_id, fechamento_id, cliente_id) REFERENCES fechamentos(empresa_id, id, cliente_id),kidmais146_reserva_unidade_fk:FOREIGN KEY (empresa_id, estabelecimento_id) REFERENCES estabelecimentos(empresa_id, id),kidmais146_reserva_versao_fk:FOREIGN KEY (contrato_id, contrato_versao_id) REFERENCES contrato_versoes(contrato_id, id),kidmais146_sucessao_ok:TRIGGER DEFERRABLE INITIALLY DEFERRED|0|CREATE INDEX kidmais146_reserva_dia ON public.contrato_reservas_horario USING btree (data_evento, valida_ate) WHERE (encerramento IS NULL),CREATE INDEX kidmais146_reserva_empresa_dia ON public.contrato_reservas_horario USING btree (empresa_id, data_evento, valida_ate) WHERE (encerramento IS NULL),CREATE INDEX kidmais146_reserva_fechamento ON public.contrato_reservas_horario USING btree (fechamento_id, reservada_em),CREATE UNIQUE INDEX contrato_reservas_horario_pkey ON public.contrato_reservas_horario USING btree (id),CREATE UNIQUE INDEX kidmais146_reserva_aberta_por_contrato ON public.contrato_reservas_horario USING btree (contrato_id) WHERE (encerramento IS NULL),CREATE UNIQUE INDEX kidmais146_reserva_chave_uk ON public.contrato_reservas_horario USING btree (empresa_id, contrato_id, chave_idempotencia) WHERE (chave_idempotencia IS NOT NULL),CREATE UNIQUE INDEX kidmais146_reserva_contrato_id_uk ON public.contrato_reservas_horario USING btree (contrato_id, id),CREATE UNIQUE INDEX kidmais146_reserva_sucessora_unica ON public.contrato_reservas_horario USING btree (anterior_id) WHERE (anterior_id IS NOT NULL)|kidmais146_reserva_gravar:31:kidmais146_reserva_gravar():O:true::0:false:false,kidmais146_sucessao_ok:21:kidmais146_conferir_sucessao():O:true:16:0:true:true|kidmais146_reserva_anterior_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais146_reserva_anterior_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais146_reserva_anterior_fk:origem:RI_FKey_noaction_del:9:O:false:false,kidmais146_reserva_anterior_fk:origem:RI_FKey_noaction_upd:17:O:false:false,kidmais146_reserva_autor_fk:alvo:RI_FKey_noaction_del:9:O:false:false,kidmais146_reserva_autor_fk:alvo:RI_FKey_noaction_upd:17:O:false:false,kidmais146_reserva_autor_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais146_reserva_autor_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais146_reserva_configuracao_fk:alvo:RI_FKey_noaction_del:9:O:false:false,kidmais146_reserva_configuracao_fk:alvo:RI_FKey_noaction_upd:17:O:false:false,kidmais146_reserva_configuracao_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais146_reserva_configuracao_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais146_reserva_contrato_fk:alvo:RI_FKey_noaction_del:9:O:false:false,kidmais146_reserva_contrato_fk:alvo:RI_FKey_noaction_upd:17:O:false:false,kidmais146_reserva_contrato_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais146_reserva_contrato_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais146_reserva_encerrada_por_fk:alvo:RI_FKey_noaction_del:9:O:false:false,kidmais146_reserva_encerrada_por_fk:alvo:RI_FKey_noaction_upd:17:O:false:false,kidmais146_reserva_encerrada_por_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais146_reserva_encerrada_por_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais146_reserva_salao_fk:alvo:RI_FKey_noaction_del:9:O:false:false,kidmais146_reserva_salao_fk:alvo:RI_FKey_noaction_upd:17:O:false:false,kidmais146_reserva_salao_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais146_reserva_salao_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais146_reserva_titular_fk:alvo:RI_FKey_noaction_del:9:O:false:false,kidmais146_reserva_titular_fk:alvo:RI_FKey_noaction_upd:17:O:false:false,kidmais146_reserva_titular_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais146_reserva_titular_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais146_reserva_unidade_fk:alvo:RI_FKey_noaction_del:9:O:false:false,kidmais146_reserva_unidade_fk:alvo:RI_FKey_noaction_upd:17:O:false:false,kidmais146_reserva_unidade_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais146_reserva_unidade_fk:origem:RI_FKey_check_upd:17:O:false:false,kidmais146_reserva_versao_fk:alvo:RI_FKey_noaction_del:9:O:false:false,kidmais146_reserva_versao_fk:alvo:RI_FKey_noaction_upd:17:O:false:false,kidmais146_reserva_versao_fk:origem:RI_FKey_check_ins:5:O:false:false,kidmais146_reserva_versao_fk:origem:RI_FKey_check_upd:17:O:false:false|false:false:0'),
      ('contrato_reservas_controle', 'r:p|id:boolean:true:,criacao_suspensa_em:timestamp with time zone:false:|contrato_reservas_controle_pkey:PRIMARY KEY (id),kidmais146_controle_unica:CHECK (id)|0|CREATE UNIQUE INDEX contrato_reservas_controle_pkey ON public.contrato_reservas_controle USING btree (id)|||false:false:0')
    ) AS esperado(tabela, forma) LOOP
    SELECT
  (SELECT c.relkind::text || ':' || c.relpersistence::text FROM pg_class c WHERE c.oid = item.tabela::regclass)
        || '|' ||
           (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text
                              || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), ''), ',' ORDER BY a.attnum)
              FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
             WHERE a.attrelid = item.tabela::regclass AND a.attnum > 0 AND NOT a.attisdropped)
        || '|' ||
           (SELECT string_agg(c.conname || ':' || pg_get_constraintdef(c.oid), ',' ORDER BY c.conname)
              FROM pg_constraint c WHERE c.conrelid = item.tabela::regclass AND c.contype <> 'n')
        || '|' ||
           (SELECT count(*)::text FROM pg_constraint c WHERE c.conrelid = item.tabela::regclass AND NOT c.convalidated)
        || '|' ||
           (SELECT string_agg(pg_get_indexdef(i.indexrelid), ',' ORDER BY pg_get_indexdef(i.indexrelid))
              FROM pg_index i WHERE i.indrelid = item.tabela::regclass)
        || '|' ||
           COALESCE((SELECT string_agg(g.tgname || ':' || g.tgtype::text || ':' || g.tgfoid::regprocedure::text || ':' || g.tgenabled::text
                              || ':' || (g.tgqual IS NULL)::text || ':' || g.tgattr::text || ':' || g.tgnargs::text
                              || ':' || g.tgdeferrable::text || ':' || g.tginitdeferred::text, ',' ORDER BY g.tgname)
              FROM pg_trigger g WHERE g.tgrelid = item.tabela::regclass AND NOT g.tgisinternal), '')
        || '|' ||
           COALESCE((SELECT string_agg(k.conname || ':' || CASE g.tgrelid WHEN k.conrelid THEN 'origem' WHEN k.confrelid THEN 'alvo' ELSE 'outra' END
                              || ':' || p.proname || ':' || g.tgtype::text || ':' || g.tgenabled::text || ':' || g.tgdeferrable::text || ':' || g.tginitdeferred::text,
                              ',' ORDER BY k.conname, CASE g.tgrelid WHEN k.conrelid THEN 'origem' WHEN k.confrelid THEN 'alvo' ELSE 'outra' END, p.proname, g.tgtype)
              FROM pg_constraint k JOIN pg_trigger g ON g.tgconstraint = k.oid AND g.tgisinternal JOIN pg_proc p ON p.oid = g.tgfoid
             WHERE k.conrelid = item.tabela::regclass AND k.contype = 'f'), '')
        || '|' ||
           (SELECT c.relrowsecurity::text || ':' || c.relforcerowsecurity::text FROM pg_class c WHERE c.oid = item.tabela::regclass)
        || ':' ||
           (SELECT count(*)::text FROM pg_policy p WHERE p.polrelid = item.tabela::regclass)
      INTO forma;
    IF forma IS DISTINCT FROM item.forma THEN
      RAISE EXCEPTION '146: forma divergente de %: %', item.tabela, forma;
    END IF;
  END LOOP;
  -- Dono: quem aplica (o mesmo papel do registro) é dono das duas tabelas e das quatro funções; nenhuma SECURITY DEFINER.
  IF EXISTS (SELECT 1 FROM pg_class c WHERE c.oid IN ('public.contrato_reservas_horario'::regclass, 'public.contrato_reservas_controle'::regclass)
               AND c.relowner <> (SELECT r.oid FROM pg_roles r WHERE r.rolname = current_user))
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'kidmais146\_%'
               AND (p.proowner <> (SELECT r.oid FROM pg_roles r WHERE r.rolname = current_user) OR p.prosecdef)) THEN
    RAISE EXCEPTION '146: dono das tabelas ou funções da 146 diferente de quem aplica, ou função SECURITY DEFINER';
  END IF;
  -- Controle (21.16.4): exatamente uma linha, id = true; suspensa ou não (o estado sai na linha de fato abaixo).
  IF (SELECT count(*) FROM public.contrato_reservas_controle) <> 1 OR NOT EXISTS (SELECT 1 FROM public.contrato_reservas_controle WHERE id) THEN
    RAISE EXCEPTION '146: linha de controle ausente ou duplicada';
  END IF;
END $$;
SELECT 'CONTROLE_146 criacao=' || CASE WHEN c.criacao_suspensa_em IS NULL THEN 'LIGADA'
         ELSE 'SUSPENSA desde ' || to_char(c.criacao_suspensa_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END AS fato
  FROM public.contrato_reservas_controle c WHERE c.id;
-- [objeto kidmais094_ocupacoes(date,date)]
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
      FROM pg_proc p WHERE p.oid = to_regprocedure('public.kidmais094_ocupacoes(date,date)')) IS DISTINCT FROM '42163a904d0684ed1b2981516a43720a5870fea0ae63dded499120458e8dee66' THEN
    RAISE EXCEPTION '146: definição divergente da função kidmais094_ocupacoes(date,date)';
  END IF;
END $$;
-- [objeto kidmais133_ocupacoes_escopo(date,date,uuid,uuid)]
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
      FROM pg_proc p WHERE p.oid = to_regprocedure('public.kidmais133_ocupacoes_escopo(date,date,uuid,uuid)')) IS DISTINCT FROM '5b93ea75690302e4b28a8be60a2ccbcdd7c8573f80358e3943bf060520d5af01' THEN
    RAISE EXCEPTION '146: definição divergente da função kidmais133_ocupacoes_escopo(date,date,uuid,uuid)';
  END IF;
END $$;
