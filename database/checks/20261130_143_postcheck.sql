-- Somente leitura. A 143 criou só configuracao_agenda.tolerancia_inicio_depois_minutos (smallint, nula, sem default) e as
-- restrições validadas (e herdáveis) kidmais_143_tolerancia_depois e kidmais_143_tolerancia_depois_passo; os três CHECKs da 005
-- (conferidos pela integridade da 107) seguem presentes e validados; nenhuma linha viola as restrições novas.
DO $$
DECLARE forma text; antigos text; qtd_antigos int; violam bigint;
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
  -- Os três CHECKs da 005 (nomes de origem ou os da reconstrução da 107), validados. A integridade completa é a da 107.
  SELECT string_agg(c.conname || ':' || c.convalidated::text, ',' ORDER BY c.conname), count(*) INTO antigos, qtd_antigos
    FROM pg_constraint c
   WHERE c.conrelid = 'public.configuracao_agenda'::regclass AND c.contype = 'c'
     AND c.conname IN ('configuracao_agenda_tolerancia_check', 'configuracao_agenda_passo_check', 'configuracao_agenda_passo_compativel_check',
                       'ck_configuracao_agenda_tolerancia', 'ck_configuracao_agenda_passo', 'ck_configuracao_agenda_passo_compativel');
  IF qtd_antigos <> 3 OR antigos LIKE '%:false%' THEN
    RAISE EXCEPTION '143: CHECKs da 005 divergentes: %', antigos;
  END IF;
  SELECT count(*) INTO violam FROM public.configuracao_agenda
   WHERE NOT (tolerancia_inicio_depois_minutos IS NULL OR (tolerancia_inicio_depois_minutos BETWEEN 0 AND 180
              AND (tolerancia_inicio_depois_minutos = 0 OR mod(tolerancia_inicio_depois_minutos, passo_inicio_minutos) = 0)));
  IF violam <> 0 THEN
    RAISE EXCEPTION '143: % linha(s) de configuracao_agenda violam as restrições do depois', violam;
  END IF;
END $$;
