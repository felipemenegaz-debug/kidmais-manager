-- Somente leitura. A 143 criou só configuracao_agenda.tolerancia_inicio_depois_minutos (smallint, nula, sem default) e as
-- restrições validadas (e herdáveis) kidmais_143_tolerancia_depois e kidmais_143_tolerancia_depois_passo; cada um dos três CHECKs
-- da 005 (tolerância, passo, passo compatível) segue presente uma vez, validado e com a expressão de origem; nenhuma linha viola
-- as restrições novas.
DO $$
DECLARE forma text; antigos text; violam bigint;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  -- pg_get_constraintdef sem aspas, qualquer que seja a configuração da sessão (como a 134 e a 136).
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.configuracao_agenda') IS NULL THEN
    RAISE EXCEPTION '143: configuracao_agenda ausente';
  END IF;
  SELECT COALESCE((SELECT a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text
                          || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), '')
                     FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
                    WHERE a.attrelid = 'public.configuracao_agenda'::regclass AND a.attname = 'tolerancia_inicio_depois_minutos' AND NOT a.attisdropped), '')
      || '|' ||
         COALESCE((SELECT string_agg(c.conrelid::regclass::text || '.' || c.conname || ':' || pg_get_constraintdef(c.oid) || ':' || c.convalidated::text
                                     || ':' || c.connoinherit::text, ',' ORDER BY c.conname)
                     FROM pg_constraint c WHERE c.conname LIKE 'kidmais\_143\_%'), '')
    INTO forma;
  IF forma IS DISTINCT FROM 'tolerancia_inicio_depois_minutos:smallint:false:|'
       || 'configuracao_agenda.kidmais_143_tolerancia_depois:CHECK (((tolerancia_inicio_depois_minutos IS NULL) OR ((tolerancia_inicio_depois_minutos >= 0) AND (tolerancia_inicio_depois_minutos <= 180)))):true:false,'
       || 'configuracao_agenda.kidmais_143_tolerancia_depois_passo:CHECK (((tolerancia_inicio_depois_minutos IS NULL) OR (tolerancia_inicio_depois_minutos = 0) OR (mod(tolerancia_inicio_depois_minutos, passo_inicio_minutos) = 0))):true:false' THEN
    RAISE EXCEPTION '143: forma divergente de configuracao_agenda.tolerancia_inicio_depois_minutos: %', forma;
  END IF;
  -- Os três CHECKs da 005 (Astra r1, P2): para CADA regra, exatamente uma restrição entre o nome de origem e o da reconstrução
  -- da 107, validada, herdável e com a expressão da 005. Uma regra ausente (ou só um homônimo de outra) recusa.
  SELECT string_agg(r.regra || '=' || r.qtd || ':' || COALESCE(r.defs, ''), ' | ' ORDER BY r.regra) INTO antigos
    FROM (SELECT v.regra, v.esperado,
                 (SELECT count(*) FROM pg_constraint c WHERE c.conrelid = 'public.configuracao_agenda'::regclass AND c.conname IN (v.origem, v.reconstruido)) AS qtd,
                 (SELECT string_agg(c.conname || ':' || c.contype::text || ':' || pg_get_constraintdef(c.oid) || ':' || c.convalidated::text || ':' || c.connoinherit::text, ',')
                    FROM pg_constraint c WHERE c.conrelid = 'public.configuracao_agenda'::regclass AND c.conname IN (v.origem, v.reconstruido)) AS defs,
                 (SELECT count(*) FROM pg_constraint c WHERE c.conrelid = 'public.configuracao_agenda'::regclass AND c.conname IN (v.origem, v.reconstruido)
                     AND c.contype = 'c' AND c.convalidated AND NOT c.connoinherit AND pg_get_constraintdef(c.oid) = v.esperado) AS certas
            FROM (VALUES
              ('tolerancia', 'configuracao_agenda_tolerancia_check', 'ck_configuracao_agenda_tolerancia',
               'CHECK (((tolerancia_inicio_minutos >= 0) AND (tolerancia_inicio_minutos <= 180)))'),
              ('passo', 'configuracao_agenda_passo_check', 'ck_configuracao_agenda_passo',
               'CHECK (((passo_inicio_minutos >= 1) AND (passo_inicio_minutos <= 180)))'),
              ('passo_compativel', 'configuracao_agenda_passo_compativel_check', 'ck_configuracao_agenda_passo_compativel',
               'CHECK (((tolerancia_inicio_minutos = 0) OR (mod(tolerancia_inicio_minutos, passo_inicio_minutos) = 0)))')
            ) AS v(regra, origem, reconstruido, esperado)) r
   WHERE r.qtd <> 1 OR r.certas <> 1;
  IF antigos IS NOT NULL THEN
    RAISE EXCEPTION '143: CHECKs da 005 divergentes (cada regra exige uma restrição validada com a expressão da 005): %', antigos;
  END IF;
  SELECT count(*) INTO violam FROM public.configuracao_agenda
   WHERE NOT (tolerancia_inicio_depois_minutos IS NULL OR (tolerancia_inicio_depois_minutos BETWEEN 0 AND 180
              AND (tolerancia_inicio_depois_minutos = 0 OR mod(tolerancia_inicio_depois_minutos, passo_inicio_minutos) = 0)));
  IF violam <> 0 THEN
    RAISE EXCEPTION '143: % linha(s) de configuracao_agenda violam as restrições do depois', violam;
  END IF;
END $$;
