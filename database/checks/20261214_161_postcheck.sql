-- Somente leitura. Confere o que a 161 deixa: colunas, restrições, índices das duas tabelas novas e os gatilhos kidmais161_*
-- (cada conjunto pelo sha256 da lista ordenada das definições) e o corpo de cada função kidmais161_* (sha256 de
-- pg_get_functiondef sem CR).
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.cliente_links_area') IS NULL OR to_regclass('public.area_familia_link_eventos') IS NULL THEN
    RAISE EXCEPTION '161: tabelas cliente_links_area e area_familia_link_eventos ausentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.cliente_links_area'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM '2746ad6da98eed5d5c8b188ab8934576c9e474a8e180d1a1fe7756e5032e8b90' THEN
    RAISE EXCEPTION '161: colunas de cliente_links_area divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.cliente_links_area'::regclass AND contype <> 'n')
     IS DISTINCT FROM 'eb96dcc6c3608d84825dd5f634edc2b4b04ddf872008125d7de7f56d3078c237' THEN
    RAISE EXCEPTION '161: restrições de cliente_links_area divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.cliente_links_area'::regclass)
     IS DISTINCT FROM '7a787d645d2f02a647e9fb88ae5ac43fa2258f3fde9405dda8f45da3b87d79c6' THEN
    RAISE EXCEPTION '161: índices de cliente_links_area divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.area_familia_link_eventos'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'b96837e3f88f44f935f32057828220f0f3fa9b7befc726c76128144e7bbc3c9e' THEN
    RAISE EXCEPTION '161: colunas de area_familia_link_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.area_familia_link_eventos'::regclass AND contype <> 'n')
     IS DISTINCT FROM '36d5c1112bf9bb7980ee94d7d2a88bca535af424f477cb7300a240317c6630c1' THEN
    RAISE EXCEPTION '161: restrições de area_familia_link_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid)), 'UTF8')), 'hex')
        FROM pg_index WHERE indrelid = 'public.area_familia_link_eventos'::regclass)
     IS DISTINCT FROM 'b8eca6a4269b5dbe6991751a66f2772c7d717b271164f0e5ac9e62e03f038dca' THEN
    RAISE EXCEPTION '161: índices de area_familia_link_eventos divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(pg_get_triggerdef(oid) || '|' || tgenabled::text, E'\n' ORDER BY tgname), 'UTF8')), 'hex')
        FROM pg_trigger WHERE tgname LIKE 'kidmais161\_%' AND NOT tgisinternal)
     IS DISTINCT FROM '2028a292c8a214c77eda233bca386a7b290788216f6812a125988139d5f8f27c' THEN
    RAISE EXCEPTION '161: gatilhos kidmais161_* ausentes, desligados ou divergentes';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('public.kidmais161_cliente_mesclado()', 'fd4d69a375ae4fb3356ccf0e57b086d82da5e087d321606a1fc9b4bacc428de7'),
      ('public.kidmais161_evento_link_coerente()', '0c4a0f661e88fda110340d7e11eaedf3ab2dbac3e8a314bf84bd067dc9fad2c7'),
      ('public.kidmais161_eventos_somente_acrescimo()', '6b24a5e8fc0eead854fda8f366df9ccbf9223a6e348913463fd056f981f52711'),
      ('public.kidmais161_link_cliente_imutavel()', 'f5b44746f53c733f1041d10f0a1699138d7b5661dc8ba7661fc96ac6947fd94b'),
      ('public.kidmais161_link_cliente_inserir()', '608a842d5a37c2b5443428a189fb0b9a56ac0c4e830a42b1ed4b691cc0cb81b6'),
      ('public.kidmais161_revogar_link_cliente(uuid,uuid,text)', 'fa3ba9ee0e43e1963a8aca5fc1cf5260df70ad0f84b9c9176f525b5883566dfa')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
          FROM pg_proc p WHERE p.oid = to_regprocedure(item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '161: definição divergente de %', item.assinatura;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'kidmais161\_%') <> 6 THEN
    RAISE EXCEPTION '161: funções kidmais161_* a mais ou a menos';
  END IF;
END $$;
