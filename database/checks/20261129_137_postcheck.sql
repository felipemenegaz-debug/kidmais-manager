-- Somente leitura. A 137 criou só as três colunas nulas de whatsapp_atendimento_mensagens, as seis restrições validadas
-- kidmais_137_*, a função kidmais_137_midia_so_pendente() e o gatilho de mesmo nome (habilitado, BEFORE INSERT OR UPDATE).
DO $$
DECLARE forma text;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  -- pg_get_constraintdef e pg_get_triggerdef sem aspas, qualquer que seja a configuração da sessão (como a 134 e a 136).
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.whatsapp_atendimento_mensagens') IS NULL THEN
    RAISE EXCEPTION '137: whatsapp_atendimento_mensagens ausente';
  END IF;
  IF to_regprocedure('public.kidmais_137_midia_so_pendente()') IS NULL THEN
    RAISE EXCEPTION '137: função kidmais_137_midia_so_pendente() ausente';
  END IF;
  SELECT COALESCE((SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text
                          || ':' || COALESCE(pg_get_expr(d.adbin, d.adrelid), ''), ',' ORDER BY a.attname)
                     FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
                    WHERE a.attrelid = 'public.whatsapp_atendimento_mensagens'::regclass
                      AND a.attname IN ('entrada_midia_tipo', 'entrada_midia_id', 'texto_origem') AND NOT a.attisdropped), '')
      || '|' ||
         COALESCE((SELECT string_agg(c.conname || ':' || pg_get_constraintdef(c.oid) || ':' || c.convalidated::text, ',' ORDER BY c.conname)
                     FROM pg_constraint c WHERE c.conrelid = 'public.whatsapp_atendimento_mensagens'::regclass AND c.conname LIKE 'kidmais\_137\_%'), '')
      || '|' ||
         COALESCE((SELECT string_agg(pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text, ',' ORDER BY t.tgname)
                     FROM pg_trigger t WHERE t.tgrelid = 'public.whatsapp_atendimento_mensagens'::regclass AND NOT t.tgisinternal
                      AND t.tgname LIKE 'kidmais\_137\_%'), '')
      || '|' ||
         (SELECT p.prosecdef::text || ':' || COALESCE(array_to_string(p.proconfig, ';'), '') || ':' || trim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))
            FROM pg_proc p WHERE p.oid = 'public.kidmais_137_midia_so_pendente()'::regprocedure)
    INTO forma;
  IF forma IS DISTINCT FROM
       'entrada_midia_id:text:false:,entrada_midia_tipo:text:false:,texto_origem:text:false:'
       || '|kidmais_137_entrada_midia_id:CHECK (((entrada_midia_id IS NULL) OR ((length(entrada_midia_id) >= 1) AND (length(entrada_midia_id) <= 512)))):true'
       || ',kidmais_137_entrada_midia_tipo:CHECK (((entrada_midia_tipo IS NULL) OR (entrada_midia_tipo = ''AUDIO''::text))):true'
       || ',kidmais_137_midia_id_exige_tipo:CHECK (((entrada_midia_id IS NULL) OR (entrada_midia_tipo IS NOT NULL))):true'
       || ',kidmais_137_midia_so_entrada:CHECK (((direcao = ''ENTRADA''::text) OR ((entrada_midia_tipo IS NULL) AND (entrada_midia_id IS NULL) AND (texto_origem IS NULL)))):true'
       || ',kidmais_137_origem_exige_texto:CHECK (((texto_origem IS NULL) OR (texto IS NOT NULL))):true'
       || ',kidmais_137_texto_origem:CHECK (((texto_origem IS NULL) OR (texto_origem = ''TRANSCRICAO_AUDIO''::text))):true'
       || '|CREATE TRIGGER kidmais_137_midia_so_pendente BEFORE INSERT OR UPDATE ON public.whatsapp_atendimento_mensagens FOR EACH ROW WHEN (((new.entrada_midia_id IS NOT NULL) AND (new.estado <> ''PENDENTE''::text))) EXECUTE FUNCTION kidmais_137_midia_so_pendente():O'
       || '|false:search_path=pg_catalog, public:BEGIN NEW.entrada_midia_id := NULL; RETURN NEW; END' THEN
    RAISE EXCEPTION '137: forma divergente de whatsapp_atendimento_mensagens (áudio): %', forma;
  END IF;
END $$;
