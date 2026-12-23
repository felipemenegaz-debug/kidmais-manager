-- Somente leitura. A 177 criou só empresa_regras_pagamento.pix_avista_soma_dia (boolean NOT NULL DEFAULT false). Não confere os
-- valores: a Gestão de cada buffet liga e desliga a opção depois da aplicação.
DO $$
DECLARE forma text;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.empresa_regras_pagamento') IS NULL THEN
    RAISE EXCEPTION '177: empresa_regras_pagamento ausente';
  END IF;
  SELECT format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), '')
    INTO forma
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attrelid = 'public.empresa_regras_pagamento'::regclass AND a.attname = 'pix_avista_soma_dia' AND NOT a.attisdropped;
  IF forma IS DISTINCT FROM 'boolean:true:false' THEN
    RAISE EXCEPTION '177: forma divergente de empresa_regras_pagamento.pix_avista_soma_dia: %', COALESCE(forma, 'ausente');
  END IF;
END $$;
