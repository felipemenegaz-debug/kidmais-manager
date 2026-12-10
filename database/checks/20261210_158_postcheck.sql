-- Somente leitura. Confere as funções da 158, o CHECK novo, os corpos trocados e que a função única segue sem SECURITY
-- DEFINER e sem EXECUTE para public; a guarda da importação continua a da 157. Confere também o COMPORTAMENTO das funções
-- puras (o que sobra da leitura revisada; o que é concluída) e da transição (concluída que não esvazia é recusada), só com
-- valores literais: nenhuma linha é lida nem escrita.
DO $$
DECLARE
  leitura constant jsonb := '{"extracao": {"secoes": [{"campos": [{"id": "cliente.nome", "valor": "Fulano de Tal", "evidencia": {"pagina": 1, "trecho": "Contratante: Fulano de Tal"}}]}]}, "revisados": [{"campoId": "cliente.nome"}], "decisaoCliente": {"acao": "CRIAR"}}';
  substituicao constant jsonb := '{"importacaoAnteriorId": "00000000-0000-4000-8000-000000000001", "resultado": {"clienteId": "00000000-0000-4000-8000-000000000002"}}';
  velho jsonb;
BEGIN
  IF to_regprocedure('public.kidmais_158_importacao_concluida(text,uuid)') IS NULL
     OR to_regprocedure('public.kidmais_158_dados_eliminados(jsonb)') IS NULL THEN
    RAISE EXCEPTION '158: funções da 158 ausentes';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ia_importacoes'::regclass AND contype = 'c' AND convalidated
                  AND conname = 'ia_importacoes_eliminacao_check'
                  AND pg_get_constraintdef(oid) LIKE '%IMPORTADA%' AND pg_get_constraintdef(oid) LIKE '%substituicao%') THEN
    RAISE EXCEPTION '158: CHECK de eliminação da importação ausente ou divergente';
  END IF;
  IF (SELECT prosrc FROM pg_proc WHERE oid = 'public.kidmais_157_e_eliminacao(text,jsonb,jsonb)'::regprocedure) NOT LIKE '%kidmais_158_dados_eliminados%'
     OR (SELECT prosrc FROM pg_proc WHERE oid = 'public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)'::regprocedure) NOT LIKE '%kidmais_158_dados_eliminados%' THEN
    RAISE EXCEPTION '158: corpos da transição ou da função única ainda da 157';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)'::regprocedure)
     OR has_function_privilege('public', 'public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '158: função de eliminação divergente';
  END IF;
  IF (SELECT tgfoid FROM pg_trigger WHERE tgrelid = 'public.ia_importacoes'::regclass AND tgname = 'ia_importacoes_055_guarda_trg' AND tgenabled = 'O')
       IS DISTINCT FROM 'public.kidmais_157_importacao_guarda()'::regprocedure THEN
    RAISE EXCEPTION '158: guarda da importação divergente';
  END IF;
  -- Comportamento: leitura com trecho identificável some inteira; só a substituição da 064 fica.
  IF public.kidmais_158_dados_eliminados(leitura) IS DISTINCT FROM '{}'::jsonb
     OR public.kidmais_158_dados_eliminados(leitura || jsonb_build_object('substituicao', substituicao))
          IS DISTINCT FROM jsonb_build_object('substituicao', substituicao)
     OR public.kidmais_158_dados_eliminados('{}'::jsonb) IS DISTINCT FROM '{}'::jsonb THEN
    RAISE EXCEPTION '158: kidmais_158_dados_eliminados não esvazia a leitura como esperado';
  END IF;
  -- IMPORTADA é concluída; EM_REVISAO sem vínculo (id que não existe em contrato_importacoes) não é.
  IF public.kidmais_158_importacao_concluida('IMPORTADA', '00000000-0000-4000-8000-0000000000ff') IS NOT TRUE
     OR public.kidmais_158_importacao_concluida('EM_REVISAO', '00000000-0000-4000-8000-0000000000ff') IS NOT FALSE THEN
    RAISE EXCEPTION '158: kidmais_158_importacao_concluida divergente';
  END IF;
  -- Transição: concluída marcada que guarda a leitura (ou muda o status) é recusada ANTES de olhar o registro. A marca
  -- 'nao-e-uuid' prova isso: se o ramo da importação deixasse passar, a conversão para uuid na consulta do registro
  -- falharia e o postcheck pararia com erro, em vez de aceitar a recusa pelo motivo errado (falta de registro).
  velho := jsonb_build_object('id', '00000000-0000-4000-8000-0000000000ff', 'empresa_id', '00000000-0000-4000-8000-0000000000fe',
             'documento_id', '00000000-0000-4000-8000-0000000000fd', 'status', 'IMPORTADA', 'versao', 3, 'dados', leitura,
             'eliminado_em', NULL, 'eliminacao_id', NULL);
  IF public.kidmais_157_e_eliminacao('ia_importacoes', velho, velho || jsonb_build_object('versao', 4, 'eliminado_em', now(),
       'eliminacao_id', 'nao-e-uuid'))
     OR public.kidmais_157_e_eliminacao('ia_importacoes', velho, velho || jsonb_build_object('versao', 4, 'dados', '{}'::jsonb,
       'status', 'DESCARTADA', 'eliminado_em', now(), 'eliminacao_id', 'nao-e-uuid')) THEN
    RAISE EXCEPTION '158: transição aceita concluída sem esvaziar a leitura ou com status trocado';
  END IF;
END $$;
