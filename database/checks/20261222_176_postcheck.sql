-- Somente leitura. Confere o que a 176 deixa: colunas, restrições e índices da tabela nova (sha256 da lista ordenada das
-- definições), nenhum gatilho nela, e a coluna anulável com o CHECK em contrato_versoes. Não olha os valores: repetido depois
-- de contratos novos, continua passando.
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.empresa_pix_prazo_quitacao') IS NULL THEN
    RAISE EXCEPTION '176: tabela ausente';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':'
                || COALESCE(pg_get_expr(d.adbin, d.adrelid), '-'), ',' ORDER BY a.attnum), 'UTF8')), 'hex')
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.empresa_pix_prazo_quitacao'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM 'ae385fc81abb2bea3702ca330546b173aef341f323cc4bdb95132c50498a6704' THEN
    RAISE EXCEPTION '176: colunas de empresa_pix_prazo_quitacao divergentes';
  END IF;
  IF (SELECT encode(sha256(convert_to(string_agg(conname || '|' || pg_get_constraintdef(oid) || '|' || convalidated, E'\n' ORDER BY conname), 'UTF8')), 'hex')
        FROM pg_constraint WHERE conrelid = 'public.empresa_pix_prazo_quitacao'::regclass AND contype <> 'n')
     IS DISTINCT FROM '3158ba9cd72be910784548d8f9823fcb7325e542ec509c957593d6afddb538fa' THEN
    RAISE EXCEPTION '176: restrições de empresa_pix_prazo_quitacao divergentes';
  END IF;
  IF (SELECT string_agg(pg_get_indexdef(indexrelid), E'\n' ORDER BY pg_get_indexdef(indexrelid))
        FROM pg_index WHERE indrelid = 'public.empresa_pix_prazo_quitacao'::regclass)
     IS DISTINCT FROM 'CREATE UNIQUE INDEX empresa_pix_prazo_quitacao_pkey ON public.empresa_pix_prazo_quitacao USING btree (empresa_id)' THEN
    RAISE EXCEPTION '176: índices de empresa_pix_prazo_quitacao divergentes';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgrelid = 'public.empresa_pix_prazo_quitacao'::regclass) THEN
    RAISE EXCEPTION '176: gatilho inesperado em empresa_pix_prazo_quitacao';
  END IF;
  IF (SELECT format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text || ':' || a.atthasdef::text FROM pg_attribute a
       WHERE a.attrelid = 'public.contrato_versoes'::regclass AND a.attname = 'prazo_quitacao_pix_dias' AND NOT a.attisdropped)
     IS DISTINCT FROM 'integer:false:false' THEN
    RAISE EXCEPTION '176: coluna prazo_quitacao_pix_dias ausente ou divergente';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) || ':' || convalidated::text FROM pg_constraint
       WHERE conrelid = 'public.contrato_versoes'::regclass AND conname = 'kidmais176_versoes_prazo_check')
     IS DISTINCT FROM 'CHECK (((prazo_quitacao_pix_dias >= 0) AND (prazo_quitacao_pix_dias <= 30))):true' THEN
    RAISE EXCEPTION '176: CHECK do prazo da versão divergente';
  END IF;
END $$;
