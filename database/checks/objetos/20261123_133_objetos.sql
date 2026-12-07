-- Evidência por objeto da 133 (resolvedor por objeto, scripts/migration-generico-production.cjs: CADEIA_DE_CORPO e
-- EVIDENCIA_POR_OBJETO; plano F4 21.10.7 e 21.12.8). Somente leitura. NÃO é aplicado na instalação (que usa database/checks/20261123_133_postcheck.sql).
-- [resto] = database/checks/20261123_133_postcheck.sql sem as linhas das funções encadeadas (derivarResto; o teste estático confere letra a letra).
-- [objeto <assinatura>] = o corpo que a 133 deixou na função; vale quando a 133 é a dona vigente dela.
-- [resto]
-- Somente leitura. A 133 criou só a função nova, com a definição revisada, e a 094 segue a da 131.
-- [objeto kidmais133_ocupacoes_escopo(date,date,uuid,uuid)]
DO $$
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
      FROM pg_proc p WHERE p.oid = to_regprocedure('public.kidmais133_ocupacoes_escopo(date,date,uuid,uuid)')) IS DISTINCT FROM '69e124cd3e763990eb8e5ca54e688c3944158e15543583276db61c4c285f3baa' THEN
    RAISE EXCEPTION '133: definição divergente da função kidmais133_ocupacoes_escopo(date,date,uuid,uuid)';
  END IF;
END $$;
