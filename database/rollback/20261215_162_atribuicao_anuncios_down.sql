-- Volta da 162 para a anterior. Somente sem origem gravada, sem protocolo vivo, sem CAPTURADO sem campanha, sem META_ANUNCIO em nenhum método (a herdada também: o código anterior não a conhece) e com o CHECK igual
-- ao da 162: as tabelas saem e o CHECK volta byte a byte ao da 085 (o precheck da 162 o fixa). Protocolo vencido não conta:
-- já não serve para nada. Com dados da 162, a volta é restauração (PITR).
-- Confirmação: SET kidmais.rollback_162 = 'remover-atribuicao-anuncios-vazia';
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL row_security = off;
SET LOCAL quote_all_identifiers = off;

DO $$
BEGIN
  IF current_setting('kidmais.rollback_162', true) IS DISTINCT FROM 'remover-atribuicao-anuncios-vazia' THEN
    RAISE EXCEPTION '162 rollback: confirme com SET kidmais.rollback_162 = ''remover-atribuicao-anuncios-vazia''';
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION '162 rollback: rode fora de outra transação com isolamento READ COMMITTED';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('staging:162'))
     OR NOT pg_try_advisory_xact_lock(hashtext('kidmais-migration'), hashtext('production:162')) THEN
    RAISE EXCEPTION '162 rollback: o registro de migrations está usando a 162 agora';
  END IF;
END $$;

LOCK TABLE public.whatsapp_atendimento_origens, public.marketing_whatsapp_protocolos, public.marketing_atribuicoes IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('public.operacao_migration_tentativas') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.operacao_migration_tentativas WHERE migration = '162' AND arquivada_em IS NULL) THEN
      RAISE EXCEPTION '162 rollback: a 162 tem tentativa ativa no registro; use restauração (PITR)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.whatsapp_atendimento_origens) THEN
    RAISE EXCEPTION '162 rollback: há origens de conversa gravadas';
  END IF;
  IF EXISTS (SELECT 1 FROM public.marketing_whatsapp_protocolos WHERE expira_em > clock_timestamp()) THEN
    RAISE EXCEPTION '162 rollback: há protocolos do site dentro do prazo';
  END IF;
  IF EXISTS (SELECT 1 FROM public.marketing_atribuicoes WHERE (metodo = 'CAPTURADO' AND campanha_id IS NULL) OR origem_codigo = 'META_ANUNCIO') THEN
    RAISE EXCEPTION '162 rollback: há origem capturada sem campanha ou anúncio da Meta no histórico';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
       WHERE conrelid = 'public.marketing_atribuicoes'::regclass AND conname = 'marketing_atrib_capturada_tem_campanha' AND convalidated)
     IS DISTINCT FROM 'CHECK (((metodo <> ''CAPTURADO''::text) OR (campanha_id IS NOT NULL) OR ((origem_codigo = ANY (ARRAY[''META_ANUNCIO''::text, ''GOOGLE''::text])) AND (NOT (canal_atendimento IS DISTINCT FROM ''WHATSAPP''::text)))))' THEN
    RAISE EXCEPTION '162 rollback: CHECK marketing_atrib_capturada_tem_campanha fora do formato da 162';
  END IF;
END $$;

DROP TABLE public.whatsapp_atendimento_origens;
DROP TABLE public.marketing_whatsapp_protocolos;

-- CHECK da 085, byte a byte.
ALTER TABLE public.marketing_atribuicoes DROP CONSTRAINT marketing_atrib_capturada_tem_campanha;
ALTER TABLE public.marketing_atribuicoes ADD CONSTRAINT marketing_atrib_capturada_tem_campanha CHECK (metodo <> 'CAPTURADO' OR campanha_id IS NOT NULL);
COMMIT;
