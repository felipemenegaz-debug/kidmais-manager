-- Somente leitura. Confere a tabela de promoções inteira como a 154 a deixa (colunas, padrões das novas, restrições com definição
-- integral, índice, gatilho e corpo da função da 154), a coluna fechamento_revisoes.desconto_titulo (texto, nula, sem padrão) e a ausência do gatilho, da função e do CHECK de percentuais da 153. Com a 154
-- presente, é também a evidência vigente da 153 (gen.SUCESSORA_DE_CORPO).
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.empresa_promocoes_pagamento') IS NULL THEN
    RAISE EXCEPTION '154: tabela empresa_promocoes_pagamento ausente';
  END IF;
  IF (SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod) || ':' || attnotnull, ',' ORDER BY attnum)
        FROM pg_attribute WHERE attrelid = 'public.empresa_promocoes_pagamento'::regclass AND attnum > 0 AND NOT attisdropped)
     IS DISTINCT FROM 'id:uuid:true,empresa_id:uuid:true,nome:text:true,inicio:date:true,fim:date:true,pix_avista_percentual:integer:true,'
       'pix_parcelado_percentual:integer:true,cartao_percentual:integer:true,ativa:boolean:true,criado_em:timestamp with time zone:true,'
       'atualizado_em:timestamp with time zone:true,pacote_percentual:integer:true,dias_semana:smallint[]:true,base:text:true' THEN
    RAISE EXCEPTION '154: colunas de empresa_promocoes_pagamento divergentes';
  END IF;
  IF (SELECT string_agg(a.attname || '=' || pg_get_expr(d.adbin, d.adrelid), ',' ORDER BY a.attnum)
        FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
       WHERE d.adrelid = 'public.empresa_promocoes_pagamento'::regclass AND a.attname IN ('pacote_percentual', 'dias_semana', 'base'))
     IS DISTINCT FROM 'pacote_percentual=0,dias_semana=''{}''::smallint[],base=''fechamento''::text' THEN
    RAISE EXCEPTION '154: padrões das colunas novas divergentes';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.empresa_promocoes_pagamento'::regclass AND contype <> 'n') <> 7 THEN
    RAISE EXCEPTION '154: restrições de empresa_promocoes_pagamento a mais ou a menos';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('empresa_promocoes_pagamento_pkey', 'PRIMARY KEY (id)'),
      ('empresa_promocoes_pagamento_empresa_id_fkey', 'FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON UPDATE RESTRICT ON DELETE RESTRICT'),
      ('kidmais153_nome', 'CHECK (((nome = btrim(nome)) AND ((char_length(nome) >= 3) AND (char_length(nome) <= 80))))'),
      ('kidmais153_periodo', 'CHECK ((fim >= inicio))'),
      ('kidmais154_percentuais', 'CHECK ((((pix_avista_percentual >= 0) AND (pix_avista_percentual <= 100)) AND ((pix_parcelado_percentual >= 0) AND (pix_parcelado_percentual <= 100)) AND ((cartao_percentual >= 0) AND (cartao_percentual <= 100)) AND ((pacote_percentual >= 0) AND (pacote_percentual <= 50)) AND ((((pix_avista_percentual + pix_parcelado_percentual) + cartao_percentual) + pacote_percentual) > 0) AND ((pacote_percentual = 0) OR (((pix_avista_percentual + pix_parcelado_percentual) + cartao_percentual) = 0))))'),
      ('kidmais154_dias', 'CHECK (((dias_semana <@ ARRAY[(1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint, (7)::smallint]) AND (cardinality(dias_semana) <= 7) AND ((cardinality(dias_semana) = 0) OR (array_ndims(dias_semana) = 1))))'),
      ('kidmais154_base', 'CHECK ((base = ANY (ARRAY[''festa''::text, ''fechamento''::text])))')
    ) AS esperado(nome, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.empresa_promocoes_pagamento'::regclass
                    AND conname = item.nome AND convalidated AND pg_get_constraintdef(oid) = item.def) THEN
      RAISE EXCEPTION '154: restrição % ausente ou divergente', item.nome;
    END IF;
  END LOOP;
  IF (SELECT pg_get_indexdef(to_regclass('public.kidmais153_ativas_idx')))
     IS DISTINCT FROM 'CREATE INDEX kidmais153_ativas_idx ON public.empresa_promocoes_pagamento USING btree (empresa_id, inicio, fim) WHERE ativa' THEN
    RAISE EXCEPTION '154: índice kidmais153_ativas_idx divergente';
  END IF;
  IF to_regprocedure('public.kidmais153_promocao_sem_sobreposicao()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.empresa_promocoes_pagamento'::regclass AND tgname = 'kidmais153_sem_sobreposicao') THEN
    RAISE EXCEPTION '154: gatilho ou função da 153 ainda presente';
  END IF;
  IF (SELECT string_agg(pg_get_triggerdef(oid), ' | ') FROM pg_trigger
        WHERE tgrelid = 'public.empresa_promocoes_pagamento'::regclass AND NOT tgisinternal AND tgenabled = 'O')
     IS DISTINCT FROM 'CREATE TRIGGER kidmais154_sem_sobreposicao BEFORE INSERT OR UPDATE ON public.empresa_promocoes_pagamento FOR EACH ROW EXECUTE FUNCTION kidmais154_promocao_sem_sobreposicao()'
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.empresa_promocoes_pagamento'::regclass AND NOT tgisinternal AND tgenabled <> 'O') THEN
    RAISE EXCEPTION '154: gatilho kidmais154_sem_sobreposicao ausente, desligado ou divergente';
  END IF;
  -- Corpo (sha256 do pg_get_functiondef sem CR): fixa texto, linguagem e search_path.
  IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.kidmais154_promocao_sem_sobreposicao()'))
     IS DISTINCT FROM '48d6e530a8c17ecdf647d4692437d70239f707f2bc1484017e13cedc4696539c' THEN
    RAISE EXCEPTION '154: definição divergente de kidmais154_promocao_sem_sobreposicao()';
  END IF;
  IF (SELECT format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || a.atthasdef FROM pg_attribute a
       WHERE a.attrelid = to_regclass('public.fechamento_revisoes') AND a.attname = 'desconto_titulo' AND NOT a.attisdropped)
     IS DISTINCT FROM 'text:false:false' THEN
    RAISE EXCEPTION '154: coluna fechamento_revisoes.desconto_titulo ausente ou divergente';
  END IF;
END $$;
