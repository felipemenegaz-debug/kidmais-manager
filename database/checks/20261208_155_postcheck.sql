-- Somente leitura. Confere colunas, defaults e restrições (definição integral) da 155.
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.pagina_embutida_origens') IS NULL THEN
    RAISE EXCEPTION '155: tabela pagina_embutida_origens ausente';
  END IF;
  IF (SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod) || ':' || attnotnull, ',' ORDER BY attnum)
        FROM pg_attribute WHERE attrelid = 'public.pagina_embutida_origens'::regclass AND attnum > 0 AND NOT attisdropped)
     IS DISTINCT FROM 'id:uuid:true,empresa_id:uuid:true,posicao:smallint:true,origem:text:true,criado_em:timestamp with time zone:true' THEN
    RAISE EXCEPTION '155: colunas de pagina_embutida_origens divergentes';
  END IF;
  -- Defaults: a gravação informa só empresa_id, posicao e origem; sem eles, id e criado_em falhariam por NOT NULL.
  IF (SELECT string_agg(a.attname || '=' || pg_get_expr(d.adbin, d.adrelid), ',' ORDER BY a.attnum)
        FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
       WHERE d.adrelid = 'public.pagina_embutida_origens'::regclass)
     IS DISTINCT FROM 'id=gen_random_uuid(),criado_em=clock_timestamp()' THEN
    RAISE EXCEPTION '155: defaults de pagina_embutida_origens divergentes';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('pagina_embutida_origens_pkey', 'PRIMARY KEY (id)'),
      ('pagina_embutida_origens_empresa_id_fkey', 'FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON UPDATE RESTRICT ON DELETE RESTRICT'),
      ('kidmais155_posicao', 'CHECK (((posicao >= 1) AND (posicao <= 3)))'),
      ('kidmais155_origem', 'CHECK (((char_length(origem) <= 270) AND ((origem ~ ''^https://(?=[a-z0-9.-]{1,253}(:[0-9]+)?$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]([a-z0-9-]{0,61}[a-z0-9])?(:(?!443$)(?:6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?$''::text) OR (origem ~ ''^http://localhost(:(?!80$)(?:6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?$''::text))))'),
      ('kidmais155_empresa_posicao', 'UNIQUE (empresa_id, posicao)'),
      ('kidmais155_empresa_origem', 'UNIQUE (empresa_id, origem)')
    ) AS esperado(nome, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pagina_embutida_origens'::regclass
                    AND conname = item.nome AND convalidated AND pg_get_constraintdef(oid) = item.def) THEN
      RAISE EXCEPTION '155: restrição % ausente ou divergente', item.nome;
    END IF;
  END LOOP;
  -- Só as restrições acima (e as NOT NULL das colunas, que o PostgreSQL 18 lista como restrição): nada a mais que relaxe ou trave.
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pagina_embutida_origens'::regclass AND contype <> 'n'
               AND conname NOT IN ('pagina_embutida_origens_pkey', 'pagina_embutida_origens_empresa_id_fkey', 'kidmais155_posicao',
                                   'kidmais155_origem', 'kidmais155_empresa_posicao', 'kidmais155_empresa_origem')) THEN
    RAISE EXCEPTION '155: restrição a mais em pagina_embutida_origens';
  END IF;
END $$;
