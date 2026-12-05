-- Somente leitura. A 151 criou as quatro tabelas da proposta com as colunas, restrições, gatilhos, índices e corpos esperados,
-- acrescentou base_preco/proposta_id/proposta_versao_id a fechamentos e base_preco à fotografia (padrão TABELA), aceitou a origem
-- PROPOSTA_NEGOCIADA, criou os gatilhos de vínculo e de estado final (adiados) em fechamentos e na proposta, o gatilho de base da
-- fotografia e os índices únicos em precos_adicional e precos_pacote, e nada além. Colunas conferidas com o valor padrão; todo
-- gatilho da 151 pela definição inteira (eventos, colunas, WHEN, adiamento e função). Nenhum fechamento nem fotografia existente
-- pode ter saído de TABELA sem proposta.
DO $$
DECLARE item record; colunas text; restricoes text; gatilhos text; indices text;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.propostas_fechamento') IS NULL OR to_regclass('public.proposta_fechamento_versoes') IS NULL
     OR to_regclass('public.proposta_fechamento_versao_adicionais') IS NULL OR to_regclass('public.proposta_fechamento_versao_buffet') IS NULL THEN
    RAISE EXCEPTION '151: tabelas da proposta ausentes';
  END IF;
  -- Tipo, nulidade e padrão de cada coluna (o padrão false de unidade_definida obriga a decisão explícita da unidade).
  SELECT string_agg(c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text || ':'
                    || coalesce(pg_get_expr(d.adbin, d.adrelid), ''), ',' ORDER BY c.relname, a.attnum)
    INTO colunas
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE c.oid IN ('public.propostas_fechamento'::regclass, 'public.proposta_fechamento_versoes'::regclass,
                   'public.proposta_fechamento_versao_adicionais'::regclass, 'public.proposta_fechamento_versao_buffet'::regclass)
     AND a.attnum > 0 AND NOT a.attisdropped;
  IF colunas IS DISTINCT FROM
       'proposta_fechamento_versao_adicionais.id:uuid:true:gen_random_uuid(),proposta_fechamento_versao_adicionais.empresa_id:uuid:true:,'
    || 'proposta_fechamento_versao_adicionais.proposta_id:uuid:true:,proposta_fechamento_versao_adicionais.versao_id:uuid:true:,'
    || 'proposta_fechamento_versao_adicionais.tabela_preco_id:uuid:true:,proposta_fechamento_versao_adicionais.adicional_id:uuid:true:,'
    || 'proposta_fechamento_versao_adicionais.preco_adicional_id:uuid:true:,proposta_fechamento_versao_adicionais.nome_aplicado:text:true:,'
    || 'proposta_fechamento_versao_adicionais.unidade_cobranca_aplicada:character varying(20):true:,'
    || 'proposta_fechamento_versao_adicionais.quantidade:numeric(12,3):true:1,'
    || 'proposta_fechamento_versao_adicionais.valor_unitario_aplicado:numeric(12,2):true:,'
    || 'proposta_fechamento_versao_adicionais.valor_total:numeric(12,2):true:,proposta_fechamento_versao_buffet.id:uuid:true:gen_random_uuid(),'
    || 'proposta_fechamento_versao_buffet.empresa_id:uuid:true:,proposta_fechamento_versao_buffet.proposta_id:uuid:true:,'
    || 'proposta_fechamento_versao_buffet.versao_id:uuid:true:,proposta_fechamento_versao_buffet.chave:character varying(64):true:,'
    || 'proposta_fechamento_versao_buffet.categoria_id:uuid:true:,proposta_fechamento_versao_buffet.item_id:uuid:true:,'
    || 'proposta_fechamento_versao_buffet.categoria_nome_publicado:text:true:,proposta_fechamento_versao_buffet.item_nome_publicado:text:true:,'
    || 'proposta_fechamento_versao_buffet.ordem:integer:true:,proposta_fechamento_versoes.id:uuid:true:gen_random_uuid(),'
    || 'proposta_fechamento_versoes.empresa_id:uuid:true:,proposta_fechamento_versoes.proposta_id:uuid:true:,proposta_fechamento_versoes.numero:integer:true:,'
    || 'proposta_fechamento_versoes.publicada:boolean:true:false,proposta_fechamento_versoes.versao_base_id:uuid:false:,'
    || 'proposta_fechamento_versoes.estabelecimento_id:uuid:false:,proposta_fechamento_versoes.unidade_definida:boolean:true:false,'
    || 'proposta_fechamento_versoes.conteudo:jsonb:true:''{}''::jsonb,proposta_fechamento_versoes.conteudo_hash:character(64):false:,'
    || 'proposta_fechamento_versoes.valida_ate:timestamp with time zone:false:,proposta_fechamento_versoes.motivo_interno:text:false:,'
    || 'proposta_fechamento_versoes.preparado_por:uuid:true:,proposta_fechamento_versoes.preparado_em:timestamp with time zone:true:now(),'
    || 'proposta_fechamento_versoes.publicado_por:uuid:false:,proposta_fechamento_versoes.publicado_em:timestamp with time zone:false:,'
    || 'proposta_fechamento_versoes.chave_publicacao:character(64):false:,proposta_fechamento_versoes.resumo_entradas:character(64):false:,'
    || 'proposta_fechamento_versoes.pacote_id:uuid:false:,proposta_fechamento_versoes.tabela_preco_id:uuid:false:,'
    || 'proposta_fechamento_versoes.preco_pacote_id:uuid:false:,propostas_fechamento.id:uuid:true:gen_random_uuid(),propostas_fechamento.empresa_id:uuid:true:,'
    || 'propostas_fechamento.situacao:character varying(20):true:''RASCUNHO''::character varying,propostas_fechamento.versao_vigente_id:uuid:false:,'
    || 'propostas_fechamento.nome_referencia:text:true:,propostas_fechamento.token_hash:character(64):false:,'
    || 'propostas_fechamento.token_emitido_em:timestamp with time zone:false:,propostas_fechamento.chave_conclusao:character(64):false:,'
    || 'propostas_fechamento.resumo_conclusao:character(64):false:,propostas_fechamento.concluida_em:timestamp with time zone:false:,'
    || 'propostas_fechamento.criado_por:uuid:true:,propostas_fechamento.criado_em:timestamp with time zone:true:now(),'
    || 'propostas_fechamento.cancelado_em:timestamp with time zone:false:,propostas_fechamento.cancelado_por:uuid:false:' THEN
    RAISE EXCEPTION '151: colunas divergentes: %', colunas;
  END IF;
  -- Colunas novas de fechamentos e da fotografia: tipo, nulidade e padrão.
  SELECT string_agg(c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text || ':'
                    || coalesce(pg_get_expr(d.adbin, d.adrelid), ''), ',' ORDER BY c.relname, a.attname)
    INTO colunas
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE c.oid IN ('public.fechamentos'::regclass, 'public.fechamento_pacote_snapshots'::regclass)
     AND a.attname IN ('base_preco', 'proposta_id', 'proposta_versao_id') AND a.attnum > 0 AND NOT a.attisdropped;
  IF colunas IS DISTINCT FROM
       'fechamento_pacote_snapshots.base_preco:text:true:''TABELA''::text,fechamentos.base_preco:text:true:''TABELA''::text,'
    || 'fechamentos.proposta_id:uuid:false:,fechamentos.proposta_versao_id:uuid:false:' THEN
    RAISE EXCEPTION '151: colunas novas de fechamentos ou da fotografia divergentes: %', colunas;
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.fechamentos'::regclass AND conname = 'fechamentos_origem_check' AND convalidated)
     IS DISTINCT FROM 'CHECK (((origem_fechamento)::text = ANY ((ARRAY[''CLIENTE''::character varying, ''ATENDIMENTO_KIDMAIS''::character varying, '
                   || '''IMPORTACAO_HISTORICA''::character varying, ''PROPOSTA_NEGOCIADA''::character varying])::text[])))' THEN
    RAISE EXCEPTION '151: fechamentos_origem_check divergente';
  END IF;
  -- Restrições kidmais151_*: exatamente estas, cada uma na sua tabela, validada e com a definição inteira (colunas de origem e
  -- destino em ordem, tabela-alvo, ações das FKs, expressão dos CHECKs). Uma FK ou um CHECK enfraquecido com o mesmo nome falha aqui.
  -- Os gatilhos de restrição (contype 't') também aparecem em pg_constraint: conferidos à parte, abaixo, junto com os gatilhos.
  IF (SELECT count(*) FROM pg_constraint WHERE conname LIKE 'kidmais151_%' AND contype <> 't') <> 61 THEN
    SELECT string_agg(conname, ',' ORDER BY conname) INTO restricoes FROM pg_constraint WHERE conname LIKE 'kidmais151_%' AND contype <> 't';
    RAISE EXCEPTION '151: restrições divergentes: %', restricoes;
  END IF;
  SELECT string_agg(conrelid::regclass::text || '.' || conname || ':' || condeferrable::text || ':' || condeferred::text, ',' ORDER BY conname)
    INTO restricoes FROM pg_constraint WHERE conname LIKE 'kidmais151_%' AND contype = 't';
  IF restricoes IS DISTINCT FROM
       'fechamentos.kidmais151_fechamento_fim:true:true,fechamentos.kidmais151_fechamento_fim_del:true:true,'
    || 'propostas_fechamento.kidmais151_proposta_fim:true:true' THEN
    RAISE EXCEPTION '151: gatilhos de restrição adiados divergentes: %', restricoes;
  END IF;
  -- As PKs das quatro tabelas novas têm nome automático (fora do prefixo kidmais151_): cada uma, exatamente PRIMARY KEY (id).
  FOR item IN SELECT * FROM (VALUES ('propostas_fechamento'), ('proposta_fechamento_versoes'), ('proposta_fechamento_versao_adicionais'),
      ('proposta_fechamento_versao_buffet')) AS esperado(tabela) LOOP
    IF (SELECT string_agg(pg_get_constraintdef(c.oid) || ':' || c.convalidated::text, ',') FROM pg_constraint c
         WHERE c.conrelid = to_regclass('public.' || item.tabela) AND c.contype = 'p') IS DISTINCT FROM 'PRIMARY KEY (id):true' THEN
      RAISE EXCEPTION '151: chave primária divergente: %', item.tabela;
    END IF;
  END LOOP;
  FOR item IN SELECT * FROM (VALUES
      ('kidmais151_adicional_adicional_fk', 'proposta_fechamento_versao_adicionais', 'FOREIGN KEY (adicional_id) REFERENCES adicionais(id)'),
      ('kidmais151_adicional_item_uk', 'proposta_fechamento_versao_adicionais', 'UNIQUE (versao_id, adicional_id)'),
      ('kidmais151_adicional_nome', 'proposta_fechamento_versao_adicionais', 'CHECK ((btrim(nome_aplicado) <> ''''::text))'),
      ('kidmais151_adicional_preco_fk', 'proposta_fechamento_versao_adicionais', 'FOREIGN KEY (preco_adicional_id, adicional_id, tabela_preco_id) REFERENCES precos_adicional(id, adicional_id, tabela_preco_id)'),
      ('kidmais151_adicional_quantidade', 'proposta_fechamento_versao_adicionais', 'CHECK (((quantidade > (0)::numeric) AND (quantidade <> ''NaN''::numeric)))'),
      ('kidmais151_adicional_unidade', 'proposta_fechamento_versao_adicionais', 'CHECK (((unidade_cobranca_aplicada)::text = ANY ((ARRAY[''VALOR_FIXO''::character varying, ''CONVIDADO''::character varying, ''UNIDADE''::character varying, ''CENTO''::character varying, ''HORA''::character varying, ''PACOTE''::character varying, ''METRO''::character varying])::text[])))'),
      ('kidmais151_adicional_valor_total', 'proposta_fechamento_versao_adicionais', 'CHECK (((valor_total >= (0)::numeric) AND (valor_total <> ''NaN''::numeric)))'),
      ('kidmais151_adicional_valor_unitario', 'proposta_fechamento_versao_adicionais', 'CHECK (((valor_unitario_aplicado >= (0)::numeric) AND (valor_unitario_aplicado <> ''NaN''::numeric)))'),
      ('kidmais151_adicional_versao_fk', 'proposta_fechamento_versao_adicionais', 'FOREIGN KEY (empresa_id, proposta_id, versao_id) REFERENCES proposta_fechamento_versoes(empresa_id, proposta_id, id)'),
      ('kidmais151_adicional_versao_tabela_fk', 'proposta_fechamento_versao_adicionais', 'FOREIGN KEY (versao_id, tabela_preco_id) REFERENCES proposta_fechamento_versoes(id, tabela_preco_id)'),
      ('kidmais151_buffet_categoria_fk', 'proposta_fechamento_versao_buffet', 'FOREIGN KEY (categoria_id) REFERENCES buffet_categorias(id)'),
      ('kidmais151_buffet_categoria_nome', 'proposta_fechamento_versao_buffet', 'CHECK ((btrim(categoria_nome_publicado) <> ''''::text))'),
      ('kidmais151_buffet_chave', 'proposta_fechamento_versao_buffet', 'CHECK (((chave)::text ~ ''^[A-Za-z0-9_-]{1,64}$''::text))'),
      ('kidmais151_buffet_chave_uk', 'proposta_fechamento_versao_buffet', 'UNIQUE (versao_id, chave)'),
      ('kidmais151_buffet_item_fk', 'proposta_fechamento_versao_buffet', 'FOREIGN KEY (item_id, categoria_id) REFERENCES buffet_itens(id, categoria_id)'),
      ('kidmais151_buffet_item_nome', 'proposta_fechamento_versao_buffet', 'CHECK ((btrim(item_nome_publicado) <> ''''::text))'),
      ('kidmais151_buffet_ordem', 'proposta_fechamento_versao_buffet', 'CHECK ((ordem > 0))'),
      ('kidmais151_buffet_par_uk', 'proposta_fechamento_versao_buffet', 'UNIQUE (versao_id, categoria_id, item_id)'),
      ('kidmais151_buffet_versao_fk', 'proposta_fechamento_versao_buffet', 'FOREIGN KEY (empresa_id, proposta_id, versao_id) REFERENCES proposta_fechamento_versoes(empresa_id, proposta_id, id)'),
      ('kidmais151_fechamento_base_preco', 'fechamentos', 'CHECK ((base_preco = ANY (ARRAY[''TABELA''::text, ''NEGOCIADA''::text])))'),
      ('kidmais151_fechamento_base_vinculo', 'fechamentos', 'CHECK ((((base_preco = ''NEGOCIADA''::text) AND (empresa_id IS NOT NULL) AND (proposta_id IS NOT NULL) AND (proposta_versao_id IS NOT NULL)) OR ((base_preco = ''TABELA''::text) AND (proposta_id IS NULL) AND (proposta_versao_id IS NULL))))'),
      ('kidmais151_fechamento_origem_base', 'fechamentos', 'CHECK ((((origem_fechamento)::text = ''PROPOSTA_NEGOCIADA''::text) = (base_preco = ''NEGOCIADA''::text)))'),
      ('kidmais151_fechamento_versao_fk', 'fechamentos', 'FOREIGN KEY (empresa_id, proposta_id, proposta_versao_id) REFERENCES proposta_fechamento_versoes(empresa_id, proposta_id, id)'),
      ('kidmais151_fotografia_base_preco', 'fechamento_pacote_snapshots', 'CHECK ((base_preco = ANY (ARRAY[''TABELA''::text, ''NEGOCIADA''::text])))'),
      ('kidmais151_proposta_cancelado_por_fk', 'propostas_fechamento', 'FOREIGN KEY (empresa_id, cancelado_por) REFERENCES memberships(empresa_id, usuario_id)'),
      ('kidmais151_proposta_cancelamento', 'propostas_fechamento', 'CHECK (((((situacao)::text = ''CANCELADA''::text) = (cancelado_em IS NOT NULL)) AND ((cancelado_por IS NULL) OR (cancelado_em IS NOT NULL))))'),
      ('kidmais151_proposta_chave_conclusao_hex', 'propostas_fechamento', 'CHECK ((chave_conclusao ~ ''^[0-9a-f]{64}$''::text))'),
      ('kidmais151_proposta_conclusao', 'propostas_fechamento', 'CHECK (((((situacao)::text = ''CONCLUIDA''::text) = (chave_conclusao IS NOT NULL)) AND ((chave_conclusao IS NULL) = (resumo_conclusao IS NULL)) AND ((chave_conclusao IS NULL) = (concluida_em IS NULL))))'),
      ('kidmais151_proposta_criado_por_fk', 'propostas_fechamento', 'FOREIGN KEY (empresa_id, criado_por) REFERENCES memberships(empresa_id, usuario_id)'),
      ('kidmais151_proposta_empresa_fk', 'propostas_fechamento', 'FOREIGN KEY (empresa_id) REFERENCES empresas(id)'),
      ('kidmais151_proposta_empresa_id_uk', 'propostas_fechamento', 'UNIQUE (empresa_id, id)'),
      ('kidmais151_proposta_nome', 'propostas_fechamento', 'CHECK (((btrim(nome_referencia) <> ''''::text) AND (length(nome_referencia) <= 200)))'),
      ('kidmais151_proposta_resumo_conclusao_hex', 'propostas_fechamento', 'CHECK ((resumo_conclusao ~ ''^[0-9a-f]{64}$''::text))'),
      ('kidmais151_proposta_situacao', 'propostas_fechamento', 'CHECK (((situacao)::text = ANY ((ARRAY[''RASCUNHO''::character varying, ''EMITIDA''::character varying, ''CONCLUIDA''::character varying, ''CANCELADA''::character varying])::text[])))'),
      ('kidmais151_proposta_situacao_vinculos', 'propostas_fechamento', 'CHECK (((((situacao)::text = ''RASCUNHO''::text) AND (versao_vigente_id IS NULL) AND (token_hash IS NULL)) OR (((situacao)::text = ANY ((ARRAY[''EMITIDA''::character varying, ''CONCLUIDA''::character varying])::text[])) AND (versao_vigente_id IS NOT NULL) AND (token_hash IS NOT NULL)) OR ((situacao)::text = ''CANCELADA''::text)))'),
      ('kidmais151_proposta_token_hex', 'propostas_fechamento', 'CHECK ((token_hash ~ ''^[0-9a-f]{64}$''::text))'),
      ('kidmais151_proposta_token_par', 'propostas_fechamento', 'CHECK (((token_hash IS NULL) = (token_emitido_em IS NULL)))'),
      ('kidmais151_proposta_token_uk', 'propostas_fechamento', 'UNIQUE (token_hash)'),
      ('kidmais151_proposta_vigente_fk', 'propostas_fechamento', 'FOREIGN KEY (empresa_id, id, versao_vigente_id) REFERENCES proposta_fechamento_versoes(empresa_id, proposta_id, id)'),
      ('kidmais151_versao_base_distinta', 'proposta_fechamento_versoes', 'CHECK ((versao_base_id IS DISTINCT FROM id))'),
      ('kidmais151_versao_base_fk', 'proposta_fechamento_versoes', 'FOREIGN KEY (empresa_id, proposta_id, versao_base_id) REFERENCES proposta_fechamento_versoes(empresa_id, proposta_id, id)'),
      ('kidmais151_versao_chave_publicacao_hex', 'proposta_fechamento_versoes', 'CHECK ((chave_publicacao ~ ''^[0-9a-f]{64}$''::text))'),
      ('kidmais151_versao_chave_publicacao_uk', 'proposta_fechamento_versoes', 'UNIQUE (proposta_id, chave_publicacao)'),
      ('kidmais151_versao_conteudo_hash_hex', 'proposta_fechamento_versoes', 'CHECK ((conteudo_hash ~ ''^[0-9a-f]{64}$''::text))'),
      ('kidmais151_versao_conteudo_objeto', 'proposta_fechamento_versoes', 'CHECK ((jsonb_typeof(conteudo) = ''object''::text))'),
      ('kidmais151_versao_empresa_proposta_id_uk', 'proposta_fechamento_versoes', 'UNIQUE (empresa_id, proposta_id, id)'),
      ('kidmais151_versao_estabelecimento_fk', 'proposta_fechamento_versoes', 'FOREIGN KEY (empresa_id, estabelecimento_id) REFERENCES estabelecimentos(empresa_id, id)'),
      ('kidmais151_versao_motivo', 'proposta_fechamento_versoes', 'CHECK (((motivo_interno IS NULL) OR ((length(btrim(motivo_interno)) >= 3) AND (length(motivo_interno) <= 2000))))'),
      ('kidmais151_versao_numero', 'proposta_fechamento_versoes', 'CHECK ((numero > 0))'),
      ('kidmais151_versao_numero_uk', 'proposta_fechamento_versoes', 'UNIQUE (proposta_id, numero)'),
      ('kidmais151_versao_pacote_fk', 'proposta_fechamento_versoes', 'FOREIGN KEY (pacote_id) REFERENCES pacotes(id)'),
      ('kidmais151_versao_preco_fk', 'proposta_fechamento_versoes', 'FOREIGN KEY (preco_pacote_id, pacote_id, tabela_preco_id) REFERENCES precos_pacote(id, pacote_id, tabela_preco_id)'),
      ('kidmais151_versao_preparado_por_fk', 'proposta_fechamento_versoes', 'FOREIGN KEY (empresa_id, preparado_por) REFERENCES memberships(empresa_id, usuario_id)'),
      ('kidmais151_versao_proposta_fk', 'proposta_fechamento_versoes', 'FOREIGN KEY (empresa_id, proposta_id) REFERENCES propostas_fechamento(empresa_id, id)'),
      ('kidmais151_versao_publicacao', 'proposta_fechamento_versoes', 'CHECK (((publicada AND unidade_definida AND (conteudo_hash IS NOT NULL) AND (valida_ate IS NOT NULL) AND (publicado_por IS NOT NULL) AND (publicado_em IS NOT NULL) AND (chave_publicacao IS NOT NULL) AND (resumo_entradas IS NOT NULL) AND (preco_pacote_id IS NOT NULL)) OR ((NOT publicada) AND (publicado_por IS NULL) AND (publicado_em IS NULL) AND (chave_publicacao IS NULL) AND (resumo_entradas IS NULL))))'),
      ('kidmais151_versao_publicado_por_fk', 'proposta_fechamento_versoes', 'FOREIGN KEY (empresa_id, publicado_por) REFERENCES memberships(empresa_id, usuario_id)'),
      ('kidmais151_versao_referencia_inteira', 'proposta_fechamento_versoes', 'CHECK ((num_nonnulls(pacote_id, tabela_preco_id, preco_pacote_id) = ANY (ARRAY[0, 3])))'),
      ('kidmais151_versao_resumo_entradas_hex', 'proposta_fechamento_versoes', 'CHECK ((resumo_entradas ~ ''^[0-9a-f]{64}$''::text))'),
      ('kidmais151_versao_tabela_fk', 'proposta_fechamento_versoes', 'FOREIGN KEY (tabela_preco_id) REFERENCES tabelas_preco(id)'),
      ('kidmais151_versao_tabela_uk', 'proposta_fechamento_versoes', 'UNIQUE (id, tabela_preco_id)'),
      ('kidmais151_versao_unidade', 'proposta_fechamento_versoes', 'CHECK ((unidade_definida OR (estabelecimento_id IS NULL)))')
    ) AS esperado(nome, tabela, definicao) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conname = item.nome AND c.conrelid = to_regclass('public.' || item.tabela)
                     AND c.convalidated AND NOT c.condeferrable AND pg_get_constraintdef(c.oid) = item.definicao) THEN
      RAISE EXCEPTION '151: restrição divergente: %', item.nome;
    END IF;
  END LOOP;
  -- Gatilhos: tabela, nome, tgtype (31 = BEFORE INSERT OR UPDATE OR DELETE por linha; 34 = BEFORE TRUNCATE; 7 = BEFORE INSERT
  -- por linha; 19 = BEFORE UPDATE por linha; 17 = AFTER UPDATE, 21 = AFTER INSERT OR UPDATE, 9 = AFTER DELETE por linha), ligado
  -- e função; nenhum outro gatilho nas tabelas novas nem com função kidmais151_*.
  SELECT string_agg(t.tgrelid::regclass::text || '.' || t.tgname || ':' || t.tgtype::text || ':' || t.tgenabled::text || ':' || p.proname, ','
                    ORDER BY t.tgname)
    INTO gatilhos
    FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
   WHERE NOT t.tgisinternal AND (t.tgname LIKE 'kidmais151\_%' OR p.proname LIKE 'kidmais151\_%'
     OR t.tgrelid IN ('public.propostas_fechamento'::regclass, 'public.proposta_fechamento_versoes'::regclass,
                      'public.proposta_fechamento_versao_adicionais'::regclass, 'public.proposta_fechamento_versao_buffet'::regclass));
  IF gatilhos IS DISTINCT FROM
       'proposta_fechamento_versao_adicionais.kidmais151_adicional_guarda:31:O:kidmais151_filho_versao_guardar,'
    || 'proposta_fechamento_versao_adicionais.kidmais151_adicional_sem_truncate:34:O:kidmais151_recusar_truncate,'
    || 'proposta_fechamento_versao_buffet.kidmais151_buffet_guarda:31:O:kidmais151_filho_versao_guardar,'
    || 'proposta_fechamento_versao_buffet.kidmais151_buffet_sem_truncate:34:O:kidmais151_recusar_truncate,'
    || 'fechamentos.kidmais151_fechamento_fim:21:O:kidmais151_vinculo_final_conferir,'
    || 'fechamentos.kidmais151_fechamento_fim_del:9:O:kidmais151_vinculo_final_conferir,'
    || 'fechamentos.kidmais151_fechamento_vinculo_ins:7:O:kidmais151_fechamento_vinculo_guardar,'
    || 'fechamentos.kidmais151_fechamento_vinculo_upd:19:O:kidmais151_fechamento_vinculo_guardar,'
    || 'fechamento_pacote_snapshots.kidmais151_fotografia_base:7:O:kidmais151_fotografia_base_guardar,'
    || 'propostas_fechamento.kidmais151_proposta_fim:17:O:kidmais151_vinculo_final_conferir,'
    || 'propostas_fechamento.kidmais151_proposta_guarda:31:O:kidmais151_proposta_guardar,'
    || 'propostas_fechamento.kidmais151_proposta_sem_truncate:34:O:kidmais151_recusar_truncate,'
    || 'proposta_fechamento_versoes.kidmais151_versao_guarda:31:O:kidmais151_versao_guardar,'
    || 'proposta_fechamento_versoes.kidmais151_versao_sem_truncate:34:O:kidmais151_recusar_truncate' THEN
    RAISE EXCEPTION '151: gatilhos divergentes: %', gatilhos;
  END IF;
  -- Cada gatilho da 151 também pela definição inteira (eventos, colunas do UPDATE OF, WHEN, adiamento, nível e função): um WHEN
  -- novo com o mesmo nome, eventos, função e estado falha aqui.
  FOR item IN SELECT * FROM (VALUES
      ('kidmais151_adicional_guarda', 'proposta_fechamento_versao_adicionais', 'CREATE TRIGGER kidmais151_adicional_guarda BEFORE INSERT OR DELETE OR UPDATE ON public.proposta_fechamento_versao_adicionais FOR EACH ROW EXECUTE FUNCTION kidmais151_filho_versao_guardar()'),
      ('kidmais151_adicional_sem_truncate', 'proposta_fechamento_versao_adicionais', 'CREATE TRIGGER kidmais151_adicional_sem_truncate BEFORE TRUNCATE ON public.proposta_fechamento_versao_adicionais FOR EACH STATEMENT EXECUTE FUNCTION kidmais151_recusar_truncate()'),
      ('kidmais151_buffet_guarda', 'proposta_fechamento_versao_buffet', 'CREATE TRIGGER kidmais151_buffet_guarda BEFORE INSERT OR DELETE OR UPDATE ON public.proposta_fechamento_versao_buffet FOR EACH ROW EXECUTE FUNCTION kidmais151_filho_versao_guardar()'),
      ('kidmais151_buffet_sem_truncate', 'proposta_fechamento_versao_buffet', 'CREATE TRIGGER kidmais151_buffet_sem_truncate BEFORE TRUNCATE ON public.proposta_fechamento_versao_buffet FOR EACH STATEMENT EXECUTE FUNCTION kidmais151_recusar_truncate()'),
      ('kidmais151_fechamento_fim', 'fechamentos', 'CREATE CONSTRAINT TRIGGER kidmais151_fechamento_fim AFTER INSERT OR UPDATE OF proposta_versao_id ON public.fechamentos DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((new.base_preco = ''NEGOCIADA''::text)) EXECUTE FUNCTION kidmais151_vinculo_final_conferir()'),
      ('kidmais151_fechamento_fim_del', 'fechamentos', 'CREATE CONSTRAINT TRIGGER kidmais151_fechamento_fim_del AFTER DELETE ON public.fechamentos DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((old.base_preco = ''NEGOCIADA''::text)) EXECUTE FUNCTION kidmais151_vinculo_final_conferir()'),
      ('kidmais151_fechamento_vinculo_ins', 'fechamentos', 'CREATE TRIGGER kidmais151_fechamento_vinculo_ins BEFORE INSERT ON public.fechamentos FOR EACH ROW WHEN (((new.base_preco IS DISTINCT FROM ''TABELA''::text) OR (new.proposta_id IS NOT NULL) OR (new.proposta_versao_id IS NOT NULL))) EXECUTE FUNCTION kidmais151_fechamento_vinculo_guardar()'),
      ('kidmais151_fechamento_vinculo_upd', 'fechamentos', 'CREATE TRIGGER kidmais151_fechamento_vinculo_upd BEFORE UPDATE OF base_preco, proposta_id, proposta_versao_id ON public.fechamentos FOR EACH ROW WHEN (((new.base_preco IS DISTINCT FROM old.base_preco) OR (new.proposta_id IS DISTINCT FROM old.proposta_id) OR (new.proposta_versao_id IS DISTINCT FROM old.proposta_versao_id))) EXECUTE FUNCTION kidmais151_fechamento_vinculo_guardar()'),
      ('kidmais151_fotografia_base', 'fechamento_pacote_snapshots', 'CREATE TRIGGER kidmais151_fotografia_base BEFORE INSERT ON public.fechamento_pacote_snapshots FOR EACH ROW EXECUTE FUNCTION kidmais151_fotografia_base_guardar()'),
      ('kidmais151_proposta_fim', 'propostas_fechamento', 'CREATE CONSTRAINT TRIGGER kidmais151_proposta_fim AFTER UPDATE OF situacao, versao_vigente_id ON public.propostas_fechamento DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION kidmais151_vinculo_final_conferir()'),
      ('kidmais151_proposta_guarda', 'propostas_fechamento', 'CREATE TRIGGER kidmais151_proposta_guarda BEFORE INSERT OR DELETE OR UPDATE ON public.propostas_fechamento FOR EACH ROW EXECUTE FUNCTION kidmais151_proposta_guardar()'),
      ('kidmais151_proposta_sem_truncate', 'propostas_fechamento', 'CREATE TRIGGER kidmais151_proposta_sem_truncate BEFORE TRUNCATE ON public.propostas_fechamento FOR EACH STATEMENT EXECUTE FUNCTION kidmais151_recusar_truncate()'),
      ('kidmais151_versao_guarda', 'proposta_fechamento_versoes', 'CREATE TRIGGER kidmais151_versao_guarda BEFORE INSERT OR DELETE OR UPDATE ON public.proposta_fechamento_versoes FOR EACH ROW EXECUTE FUNCTION kidmais151_versao_guardar()'),
      ('kidmais151_versao_sem_truncate', 'proposta_fechamento_versoes', 'CREATE TRIGGER kidmais151_versao_sem_truncate BEFORE TRUNCATE ON public.proposta_fechamento_versoes FOR EACH STATEMENT EXECUTE FUNCTION kidmais151_recusar_truncate()')
    ) AS esperado(nome, tabela, definicao) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgname = item.nome AND t.tgrelid = to_regclass('public.' || item.tabela)
                     AND NOT t.tgisinternal AND t.tgenabled = 'O' AND pg_get_triggerdef(t.oid) = item.definicao) THEN
      RAISE EXCEPTION '151: gatilho divergente: %', item.nome;
    END IF;
  END LOOP;
  SELECT string_agg(indexrelid::regclass::text, ',' ORDER BY indexrelid::regclass::text COLLATE "C") INTO indices
    FROM pg_index WHERE indexrelid::regclass::text LIKE 'kidmais151\_%';
  IF indices IS DISTINCT FROM
       'kidmais151_adicionais_adicional_idx,kidmais151_adicionais_preco_idx,kidmais151_adicionais_versao_tabela_idx,kidmais151_adicional_item_uk,'
    || 'kidmais151_buffet_categoria_idx,kidmais151_buffet_chave_uk,kidmais151_buffet_item_idx,kidmais151_buffet_par_uk,kidmais151_fechamentos_proposta_uk,'
    || 'kidmais151_fechamentos_versao_idx,kidmais151_precos_adicional_par_uk,kidmais151_precos_pacote_trio_uk,kidmais151_proposta_empresa_id_uk,kidmais151_proposta_token_uk,'
    || 'kidmais151_propostas_empresa_idx,kidmais151_versao_chave_publicacao_uk,kidmais151_versao_empresa_proposta_id_uk,kidmais151_versao_numero_uk,'
    || 'kidmais151_versao_tabela_uk,kidmais151_versoes_estabelecimento_idx,kidmais151_versoes_pacote_idx,kidmais151_versoes_preco_idx,kidmais151_versoes_tabela_idx' THEN
    RAISE EXCEPTION '151: índices divergentes: %', indices;
  END IF;
  IF (SELECT pg_get_indexdef(to_regclass('public.kidmais151_fechamentos_proposta_uk')))
     IS DISTINCT FROM 'CREATE UNIQUE INDEX kidmais151_fechamentos_proposta_uk ON public.fechamentos USING btree (proposta_id) WHERE (proposta_id IS NOT NULL)' THEN
    RAISE EXCEPTION '151: índice único parcial de fechamentos(proposta_id) divergente';
  END IF;
  IF (SELECT pg_get_indexdef(to_regclass('public.kidmais151_precos_adicional_par_uk')))
     IS DISTINCT FROM 'CREATE UNIQUE INDEX kidmais151_precos_adicional_par_uk ON public.precos_adicional USING btree (id, adicional_id, tabela_preco_id)' THEN
    RAISE EXCEPTION '151: índice único de precos_adicional(id, adicional_id, tabela_preco_id) divergente';
  END IF;
  IF (SELECT pg_get_indexdef(to_regclass('public.kidmais151_precos_pacote_trio_uk')))
     IS DISTINCT FROM 'CREATE UNIQUE INDEX kidmais151_precos_pacote_trio_uk ON public.precos_pacote USING btree (id, pacote_id, tabela_preco_id)' THEN
    RAISE EXCEPTION '151: índice único de precos_pacote(id, pacote_id, tabela_preco_id) divergente';
  END IF;
  -- Corpos (sha256 do pg_get_functiondef sem CR): fixam texto, volatilidade, linguagem e search_path. Só estas 7 kidmais151_*.
  IF (SELECT count(*) FROM pg_proc WHERE proname LIKE 'kidmais151\_%') <> 7 THEN
    RAISE EXCEPTION '151: funções kidmais151_* além das 7 esperadas';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('kidmais151_fechamento_vinculo_guardar()', '513ed1442baee801f9e0484428a7eb348ca0980013ed8517189206249ed1645d'),
      ('kidmais151_filho_versao_guardar()', '2374f39fe27f6a7014173a745ec64f62b5549243ef8195e0718dd31fed4b6d4a'),
      ('kidmais151_fotografia_base_guardar()', 'dba0afb6cc123e25b652f3e3da4216e8af81e4445f607a8ddec15e06b785ab40'),
      ('kidmais151_proposta_guardar()', '3103fbba61f4243809ff093622721f236785db2350e32a79f596c92ca7e0c9d2'),
      ('kidmais151_recusar_truncate()', '5d5132fc7ae5cbab97204a720ffacf3950e09428ad5a64ec557e57fe8a7dffe5'),
      ('kidmais151_versao_guardar()', 'e35673d9056221de8c2bcd752bbb132b8f61e5c04a2ac2bc62b592a7bac4c5f6'),
      ('kidmais151_vinculo_final_conferir()', '76a07029dfa58305b62f607970af1b2868b22bdedffb82d90e18268fb0535326')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '151: definição divergente da função %', item.assinatura;
    END IF;
  END LOOP;
  -- Nenhum dado existente foi alterado: fora de proposta, tudo segue TABELA.
  IF EXISTS (SELECT 1 FROM public.fechamentos WHERE proposta_id IS NULL AND base_preco <> 'TABELA') THEN
    RAISE EXCEPTION '151: fechamento sem proposta com base_preco diferente de TABELA';
  END IF;
END $$;
