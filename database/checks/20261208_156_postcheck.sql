-- Somente leitura. Confere o que a 156 deixa em area_familia_sessoes (coluna origem_sessao_id, validacao_id nulo só com
-- origem, restrições com definição integral, índice das filhas ativas, os três gatilhos) e os corpos das funções da 156 e
-- da kidmais_123_festa_pessoas_validar() nova. Hashes: sha256 do texto sem CR (functiondef nas da 156; prosrc na da 123).
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF (SELECT format_type(atttypid, atttypmod) || ':' || attnotnull || ':' || atthasdef FROM pg_attribute
       WHERE attrelid = 'public.area_familia_sessoes'::regclass AND attname = 'origem_sessao_id' AND NOT attisdropped)
     IS DISTINCT FROM 'uuid:false:false' THEN
    RAISE EXCEPTION '156: coluna area_familia_sessoes.origem_sessao_id ausente ou divergente';
  END IF;
  IF (SELECT attnotnull FROM pg_attribute WHERE attrelid = 'public.area_familia_sessoes'::regclass AND attname = 'validacao_id' AND NOT attisdropped)
     IS DISTINCT FROM false THEN
    RAISE EXCEPTION '156: area_familia_sessoes.validacao_id ainda obrigatório';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('kidmais156_sessoes_origem_fk', 'FOREIGN KEY (origem_sessao_id) REFERENCES area_familia_sessoes(id) ON DELETE RESTRICT'),
      ('kidmais156_sessoes_prova_check', 'CHECK ((num_nonnulls(validacao_id, origem_sessao_id) = 1))'),
      ('area_familia_sessoes_revogacao_check', 'CHECK ((((revogada_em IS NULL) AND (motivo_revogacao IS NULL)) OR ((revogada_em IS NOT NULL) AND (motivo_revogacao = ANY (ARRAY[''SAIR''::text, ''SAIR_DE_TODOS''::text, ''BUFFET_DESCONECTOU''::text, ''CONTATO_ALTERADO''::text, ''PESSOA_REMOVIDA''::text, ''CONTRATO_CANCELADO''::text, ''FESTA_INVALIDADA''::text, ''ORIGEM_ENCERRADA''::text, ''TROCA_DE_FESTA''::text])))))')
    ) AS esperado(nome, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.area_familia_sessoes'::regclass
                    AND conname = item.nome AND convalidated AND pg_get_constraintdef(oid) = item.def) THEN
      RAISE EXCEPTION '156: restrição % ausente ou divergente', item.nome;
    END IF;
  END LOOP;
  IF (SELECT pg_get_indexdef(to_regclass('public.kidmais156_sessoes_origem_ativa_idx'))) IS DISTINCT FROM 'CREATE UNIQUE INDEX kidmais156_sessoes_origem_ativa_idx ON public.area_familia_sessoes USING btree (origem_sessao_id) WHERE ((origem_sessao_id IS NOT NULL) AND (revogada_em IS NULL))' THEN
    RAISE EXCEPTION '156: índice kidmais156_sessoes_origem_ativa_idx ausente ou divergente';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('area_familia_sessoes_prova_trg', 'CREATE CONSTRAINT TRIGGER area_familia_sessoes_prova_trg AFTER INSERT ON public.area_familia_sessoes DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((new.validacao_id IS NOT NULL)) EXECUTE FUNCTION kidmais_123_sessao_exige_prova()'),
      ('kidmais156_sessoes_filha_trg', 'CREATE TRIGGER kidmais156_sessoes_filha_trg BEFORE INSERT OR UPDATE ON public.area_familia_sessoes FOR EACH ROW EXECUTE FUNCTION kidmais156_sessao_filha_valida()'),
      ('kidmais156_sessoes_cascata_trg', 'CREATE TRIGGER kidmais156_sessoes_cascata_trg AFTER UPDATE OF revogada_em, expira_em ON public.area_familia_sessoes FOR EACH ROW EXECUTE FUNCTION kidmais156_sessao_cascata()')
    ) AS esperado(nome, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.area_familia_sessoes'::regclass AND tgname = item.nome
                    AND NOT tgisinternal AND tgenabled = 'O' AND pg_get_triggerdef(oid) = item.def) THEN
      RAISE EXCEPTION '156: gatilho % ausente, desligado ou divergente', item.nome;
    END IF;
  END LOOP;
  FOR item IN SELECT * FROM (VALUES
      ('public.kidmais156_sessao_filha_valida()', 'e09fdd7d068f5d2068d56c0ee9fcb9d7829aeed7268821d3b5b4a0faf6e626cb'),
      ('public.kidmais156_sessao_cascata()', '97c92fd935f8d42b1703946e473dbcb8d22d6def8fba316517e704b62ce58811')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
          FROM pg_proc p WHERE p.oid = to_regprocedure(item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '156: definição divergente de %', item.assinatura;
    END IF;
  END LOOP;
  IF (SELECT encode(sha256(convert_to(replace(prosrc, chr(13), ''), 'UTF8')), 'hex') FROM pg_proc
       WHERE oid = to_regprocedure('public.kidmais_123_festa_pessoas_validar()')) IS DISTINCT FROM '9bcae54375ea83b968c85e82e4542b982d82a4508318a117bdd4aeb8f6f9893a' THEN
    RAISE EXCEPTION '156: corpo divergente de kidmais_123_festa_pessoas_validar()';
  END IF;
END $$;
