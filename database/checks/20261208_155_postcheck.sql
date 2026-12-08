-- Somente leitura. Confere colunas e restrições (definição integral) da 155.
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
  FOR item IN SELECT * FROM (VALUES
      ('pagina_embutida_origens_pkey', 'PRIMARY KEY (id)'),
      ('pagina_embutida_origens_empresa_id_fkey', 'FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON UPDATE RESTRICT ON DELETE RESTRICT'),
      ('kidmais155_posicao', 'CHECK (((posicao >= 1) AND (posicao <= 3)))'),
      ('kidmais155_origem', 'CHECK (((char_length(origem) <= 270) AND ((origem ~ ''^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+(:[1-9][0-9]{0,4})?$''::text) OR (origem ~ ''^http://localhost(:[1-9][0-9]{0,4})?$''::text))))'),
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
