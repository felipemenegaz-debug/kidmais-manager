-- Somente leitura. A 145 criou as duas tabelas com as colunas, restrições, gatilhos e índices esperados, e nada além.
DO $$
DECLARE colunas text; restricoes text; gatilhos text; indices text;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  IF to_regclass('public.pre_reserva_comprovantes') IS NULL OR to_regclass('public.pre_reserva_comprovante_avisos') IS NULL THEN
    RAISE EXCEPTION '145: tabelas de comprovantes ausentes';
  END IF;
  SELECT string_agg(c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text, ','
                    ORDER BY c.relname, a.attnum)
    INTO colunas
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
   WHERE c.oid IN ('public.pre_reserva_comprovantes'::regclass, 'public.pre_reserva_comprovante_avisos'::regclass)
     AND a.attnum > 0 AND NOT a.attisdropped;
  IF colunas IS DISTINCT FROM
       'pre_reserva_comprovante_avisos.id:bigint:true,pre_reserva_comprovante_avisos.empresa_id:uuid:true,'
    || 'pre_reserva_comprovante_avisos.fechamento_id:uuid:true,pre_reserva_comprovante_avisos.tipo:text:true,'
    || 'pre_reserva_comprovante_avisos.comprovante_id:uuid:false,pre_reserva_comprovante_avisos.autorizado_em:timestamp with time zone:true,'
    || 'pre_reserva_comprovantes.id:uuid:true,pre_reserva_comprovantes.empresa_id:uuid:true,pre_reserva_comprovantes.fechamento_id:uuid:true,'
    || 'pre_reserva_comprovantes.cliente_id:uuid:true,pre_reserva_comprovantes.aceite_sequencia:integer:true,'
    || 'pre_reserva_comprovantes.chave_idempotencia:character(64):true,pre_reserva_comprovantes.enviado_em:timestamp with time zone:true,'
    || 'pre_reserva_comprovantes.arquivo:bytea:true,pre_reserva_comprovantes.arquivo_tipo:character varying(32):true,'
    || 'pre_reserva_comprovantes.arquivo_tamanho:integer:true,pre_reserva_comprovantes.arquivo_sha256:character(64):true,'
    || 'pre_reserva_comprovantes.conferido_em:timestamp with time zone:false,pre_reserva_comprovantes.conferido_por:uuid:false' THEN
    RAISE EXCEPTION '145: colunas divergentes: %', colunas;
  END IF;
  SELECT string_agg(conname || ':' || contype::text || ':' || convalidated::text, ',' ORDER BY conname) INTO restricoes
    FROM pg_constraint WHERE conname LIKE 'kidmais145\_%';
  IF restricoes IS DISTINCT FROM
       'kidmais145_aceite_fk:f:true,kidmais145_aviso_comprovante_fk:f:true,kidmais145_aviso_comprovante_so_doze:c:true,'
    || 'kidmais145_aviso_pedido_fk:f:true,kidmais145_aviso_tipo:c:true,kidmais145_aviso_um_por_comprovante:u:true,'
    || 'kidmais145_chave_hex:c:true,kidmais145_chave_unica:u:true,kidmais145_conferido_par:c:true,kidmais145_conferido_por_fk:f:true,'
    || 'kidmais145_pedido_titular_fk:f:true,kidmais145_sha256_hex:c:true,kidmais145_tamanho:c:true,kidmais145_tamanho_confere:c:true,'
    || 'kidmais145_tipo:c:true' THEN
    RAISE EXCEPTION '145: restrições divergentes: %', restricoes;
  END IF;
  SELECT string_agg(t.tgrelid::regclass::text || '.' || t.tgname || ':' || t.tgenabled::text || ':' || p.proname, ',' ORDER BY t.tgname)
    INTO gatilhos
    FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
   WHERE NOT t.tgisinternal
     AND t.tgrelid IN ('public.pre_reserva_comprovantes'::regclass, 'public.pre_reserva_comprovante_avisos'::regclass);
  IF gatilhos IS DISTINCT FROM
       'pre_reserva_comprovante_avisos.kidmais145_aviso_guarda:O:kidmais145_aviso_guardar,'
    || 'pre_reserva_comprovante_avisos.kidmais145_aviso_sem_truncate:O:kidmais145_recusar_truncate,'
    || 'pre_reserva_comprovantes.kidmais145_comprovante_guarda:O:kidmais145_comprovante_guardar,'
    || 'pre_reserva_comprovantes.kidmais145_comprovante_sem_truncate:O:kidmais145_recusar_truncate' THEN
    RAISE EXCEPTION '145: gatilhos divergentes: %', gatilhos;
  END IF;
  SELECT string_agg(indexrelid::regclass::text, ',' ORDER BY indexrelid::regclass::text COLLATE "C") INTO indices
    FROM pg_index
   WHERE indrelid IN ('public.pre_reserva_comprovantes'::regclass, 'public.pre_reserva_comprovante_avisos'::regclass)
     AND indexrelid::regclass::text LIKE 'kidmais145\_%';
  IF indices IS DISTINCT FROM 'kidmais145_aviso_um_por_comprovante,kidmais145_avisos_pedido,kidmais145_chave_unica,'
    || 'kidmais145_comprovantes_aceite,kidmais145_comprovantes_pendentes,kidmais145_comprovantes_sha256' THEN
    RAISE EXCEPTION '145: índices divergentes: %', indices;
  END IF;
END $$;
