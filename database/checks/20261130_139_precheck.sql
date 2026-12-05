-- Somente leitura. A 139 exige a 138 (ordem do registro), empresas, estabelecimentos com a chave (empresa_id, id) e
-- usuarios_administrativos; os quatro corpos que ela substitui e a 094 exatamente como a 062/133/131 os deixaram; e os nomes
-- que ela cria livres (tabela, as duas funções e o nome físico da PK, que vira restrição e índice).
DO $$
DECLARE item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.empresa_unidades_liberacao') IS NULL OR to_regprocedure('public.kidmais_138_guarda()') IS NULL THEN
    RAISE EXCEPTION '139 requer a 138';
  END IF;
  IF to_regclass('public.empresas') IS NULL OR to_regclass('public.estabelecimentos') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL
     OR to_regclass('public.kidmais_043_estabelecimentos_empresa_id_uk') IS NULL THEN
    RAISE EXCEPTION '139 requer empresas, estabelecimentos (kidmais_043_estabelecimentos_empresa_id_uk) e usuarios_administrativos';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)', '4688c181e17c27d9de09a8ab69655fc524d50d43e1c7079ec1b76b26119003bd'),
      ('kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)', 'ea837a721bd9e81d6c33287eaafb563ff34d5ed145985d729a9b274a9428cb69'),
      ('kidmais062_unidade_fechamento()', '74234c8c852ef3170d414c838420406bba02fa412ecdc7cd7c70607729dacf74'),
      ('kidmais133_ocupacoes_escopo(date,date,uuid,uuid)', '69e124cd3e763990eb8e5ca54e688c3944158e15543583276db61c4c285f3baa'),
      ('kidmais094_ocupacoes(date,date)', '2fd9540c61c1d30bd64e53e912b90799e3cd6ab48d38f04ea82efe3f21385646')
    ) AS esperado(assinatura, hash) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '139: definição divergente ou ausente da função %', item.assinatura;
    END IF;
  END LOOP;
  IF to_regclass('public.empresa_unidades_regime') IS NOT NULL OR to_regprocedure('public.kidmais139_regime_guarda()') IS NOT NULL
     OR to_regprocedure('public.kidmais139_em_regime(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION '139 já presente';
  END IF;
  IF to_regclass('public.kidmais_139_pk') IS NOT NULL THEN
    RAISE EXCEPTION '139: o nome kidmais_139_pk já está em uso';
  END IF;
END $$;
