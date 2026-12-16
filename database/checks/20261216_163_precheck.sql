-- Somente leitura. A 163 troca só o corpo de kidmais019_ocupa(uuid). Exige as dez funções do módulo Festa no conjunto 124
-- (lib/festas/estrutura-019.ts; sha256 do prosrc sem CR): com qualquer outra divergente, o conjunto 163 também não fecharia e o
-- módulo Festa responderia 503. Cada uma pela assinatura exata: o corpo certo só numa sobrecarga não
-- serve. A própria ocupação é conferida por inteiro (pg_get_functiondef: texto, volatilidade, linguagem e search_path), como a 019 a
-- deixou, e sem sobrecarga, como o postcheck exige; ausente, derivada ou já trocada pela 163 recusa aqui.
DO $$
DECLARE item record; atual text;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  atual := (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
              FROM pg_proc p WHERE p.oid = to_regprocedure('public.kidmais019_ocupa(uuid)'));
  IF atual IS NOT DISTINCT FROM 'a1c9649f72ec05c50a8788b427bdb13a895fbd821ed20d36255f8329b2e638e4' THEN
    RAISE EXCEPTION '163: já aplicada (kidmais019_ocupa(uuid) já tem o corpo da 163)';
  END IF;
  IF atual IS DISTINCT FROM '5ab176bb20ce2a4d9f407f71edd3a8996696bf7fb1eb7e0183312b42de03f67f' THEN
    RAISE EXCEPTION '163: definição divergente ou ausente da função kidmais019_ocupa(uuid) (esperada a da 019)';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'kidmais019_ocupa') <> 1 THEN
    RAISE EXCEPTION '163: kidmais019_ocupa com sobrecarga no schema public';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('kidmais019_formalizacao(uuid,uuid)', '6a6f9c4ae2be1563d3a097f1bdaf99332ea32cbbc417ea1145ff67d4447e8ceb'),
      ('kidmais019_ocupa(uuid)', '87131946b52479651484ec9076ce264243e79867ab2bc1f02447c6a2eb0599a3'),
      ('kidmais_ocupacoes_operacionais(date,date)', '3fb0ae66b6e7f9f12f2382d7dc916fa4b485828716350496cc9839fd6c4d98c5'),
      ('kidmais019_bloquear_contrato(uuid)', 'c53da9b53ef20f045ab259d1aa64ef08b6c093d57876812ece2b8fcce5bf836a'),
      ('kidmais019_validar_destino(uuid)', '02bd9366cf05913702b23c72166760dc68aea2e0e61779b5ca60a7b5be7eb6cb'),
      ('kidmais019_lock_ocupacao()', '2518c5bf7646946705955cd2875c09d432935d02f42a1d6f276e14f4b9c9dfd0'),
      ('kidmais019_validar_contrato()', '13095fc87c52c3970f9cfad1c5bcef77d3e860904f71b39948de0335b4e76c21'),
      ('kidmais019_proteger_invalidacao()', '367f9e8df878a2efd8c25513989e15893e236ba637319b565660831685236871'),
      ('kidmais_proteger_bloqueio_revisao()', '74ac39079d343f7db514322ca043925ea9c6a2fb2ffe7b5b7752b0a181d812b9'),
      ('kidmais_validar_agenda_revisao()', 'dcbfd2b296635249273d36a2593baf15eefb27fa9628523357df4b56476638a1')
    ) AS esperado(assinatura, hash) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura) AND NOT p.prosecdef
                    AND encode(sha256(convert_to(replace(p.prosrc, chr(13), ''), 'UTF8')), 'hex') = item.hash) THEN
      RAISE EXCEPTION '163 requer o conjunto 124 do módulo Festa: definição divergente ou ausente da função %', item.assinatura;
    END IF;
  END LOOP;
END $$;
