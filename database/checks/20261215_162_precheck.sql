-- Somente leitura. O registro só instala a 162 sobre a 080 e a 085/086, com o CHECK de CAPTURADO exato da 085, com as colunas
-- usadas pelas chaves da 162 e sem objetos da 162.
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.whatsapp_atendimento_mensagens') IS NULL OR to_regclass('public.whatsapp_atendimento_conversas') IS NULL
     OR to_regclass('public.marketing_atribuicoes') IS NULL OR to_regclass('public.marketing_campanhas') IS NULL
     OR to_regclass('public.marketing_contatos') IS NULL OR to_regclass('public.marketing_sites') IS NULL
     OR to_regclass('public.estabelecimentos') IS NULL THEN
    RAISE EXCEPTION '162 requer a 080 e a 085';
  END IF;
  IF to_regclass('public.marketing_whatsapp_protocolos') IS NOT NULL OR to_regclass('public.whatsapp_atendimento_origens') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais162\_%') THEN
    RAISE EXCEPTION '162 já presente ou divergente';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
       WHERE conrelid = 'public.marketing_atribuicoes'::regclass AND conname = 'marketing_atrib_capturada_tem_campanha' AND convalidated)
     IS DISTINCT FROM 'CHECK (((metodo <> ''CAPTURADO''::text) OR (campanha_id IS NOT NULL)))' THEN
    RAISE EXCEPTION '162: CHECK marketing_atrib_capturada_tem_campanha fora do formato da 085';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('whatsapp_atendimento_mensagens', 'id'), ('whatsapp_atendimento_mensagens', 'externa_id'),
      ('whatsapp_atendimento_conversas', 'id'), ('whatsapp_atendimento_conversas', 'empresa_id'), ('whatsapp_atendimento_conversas', 'ambiente'),
      ('marketing_atribuicoes', 'metodo'), ('marketing_atribuicoes', 'campanha_id'), ('marketing_atribuicoes', 'origem_codigo'),
      ('marketing_atribuicoes', 'canal_atendimento'), ('marketing_campanhas', 'empresa_id'), ('marketing_contatos', 'empresa_id'),
      ('marketing_sites', 'empresa_id'), ('estabelecimentos', 'empresa_id')
    ) AS esperado(tabela, coluna) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.tabela
                    AND column_name = item.coluna) THEN
      RAISE EXCEPTION '162: coluna %.% ausente', item.tabela, item.coluna;
    END IF;
  END LOOP;
END $$;
