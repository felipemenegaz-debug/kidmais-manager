-- Somente leitura. Confere colunas, restrições (definição integral), índice, gatilho e o corpo da função da 153.
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.empresa_promocoes_pagamento') IS NULL THEN
    RAISE EXCEPTION '153: tabela empresa_promocoes_pagamento ausente';
  END IF;
  IF (SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod) || ':' || attnotnull, ',' ORDER BY attnum)
        FROM pg_attribute WHERE attrelid = 'public.empresa_promocoes_pagamento'::regclass AND attnum > 0 AND NOT attisdropped)
     IS DISTINCT FROM 'id:uuid:true,empresa_id:uuid:true,nome:text:true,inicio:date:true,fim:date:true,pix_avista_percentual:integer:true,'
       'pix_parcelado_percentual:integer:true,cartao_percentual:integer:true,ativa:boolean:true,criado_em:timestamp with time zone:true,'
       'atualizado_em:timestamp with time zone:true' THEN
    RAISE EXCEPTION '153: colunas de empresa_promocoes_pagamento divergentes';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('empresa_promocoes_pagamento_pkey', 'PRIMARY KEY (id)'),
      ('empresa_promocoes_pagamento_empresa_id_fkey', 'FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON UPDATE RESTRICT ON DELETE RESTRICT'),
      ('kidmais153_nome', 'CHECK (((nome = btrim(nome)) AND ((char_length(nome) >= 3) AND (char_length(nome) <= 80))))'),
      ('kidmais153_periodo', 'CHECK ((fim >= inicio))'),
      ('kidmais153_percentuais', 'CHECK ((((pix_avista_percentual >= 0) AND (pix_avista_percentual <= 100)) AND ((pix_parcelado_percentual >= 0) AND (pix_parcelado_percentual <= 100)) AND ((cartao_percentual >= 0) AND (cartao_percentual <= 100)) AND (((pix_avista_percentual + pix_parcelado_percentual) + cartao_percentual) > 0)))')
    ) AS esperado(nome, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.empresa_promocoes_pagamento'::regclass
                    AND conname = item.nome AND convalidated AND pg_get_constraintdef(oid) = item.def) THEN
      RAISE EXCEPTION '153: restrição % ausente ou divergente', item.nome;
    END IF;
  END LOOP;
  IF (SELECT pg_get_indexdef(to_regclass('public.kidmais153_ativas_idx')))
     IS DISTINCT FROM 'CREATE INDEX kidmais153_ativas_idx ON public.empresa_promocoes_pagamento USING btree (empresa_id, inicio, fim) WHERE ativa' THEN
    RAISE EXCEPTION '153: índice kidmais153_ativas_idx divergente';
  END IF;
  IF (SELECT pg_get_triggerdef(oid) FROM pg_trigger
        WHERE tgrelid = 'public.empresa_promocoes_pagamento'::regclass AND tgname = 'kidmais153_sem_sobreposicao' AND tgenabled = 'O')
     IS DISTINCT FROM 'CREATE TRIGGER kidmais153_sem_sobreposicao BEFORE INSERT OR UPDATE ON public.empresa_promocoes_pagamento FOR EACH ROW EXECUTE FUNCTION kidmais153_promocao_sem_sobreposicao()' THEN
    RAISE EXCEPTION '153: gatilho kidmais153_sem_sobreposicao ausente, desligado ou divergente';
  END IF;
  -- Corpo (sha256 do pg_get_functiondef sem CR): fixa texto, linguagem e search_path.
  IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.kidmais153_promocao_sem_sobreposicao()'))
     IS DISTINCT FROM '963179d3f648e03260888c79049a79f08b3df4ac55091ef52d84b2ee56bf889e' THEN
    RAISE EXCEPTION '153: definição divergente de kidmais153_promocao_sem_sobreposicao()';
  END IF;
END $$;
