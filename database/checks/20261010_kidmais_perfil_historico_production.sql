-- PREPARADO. Só metadados/indicadores das últimas 30 revisões do perfil confirmado.
-- Não retorna conteúdo, CNPJ diferente, imagem, endereço ou credencial.
SELECT current_database() AS banco, p.id AS perfil_id, e.id AS empresa_id,
    r.numero, r.edicao, r.estado, r.aplicado_em,
    coalesce(r.conteudo->>'nomeComercial', '') <> '' AS nome_comercial_presente,
    coalesce(r.conteudo->>'cnpj', '') <> '' AS cnpj_presente,
    regexp_replace(coalesce(r.conteudo->>'cnpj', ''), '[^0-9]', '', 'g') = '20119900000160' AS cnpj_informado_confere,
    coalesce(r.conteudo->>'logoDataUrl', '') <> '' AS logo_presente
FROM public.perfil_empresa_revisoes r
JOIN public.perfil_empresas p ON p.id = r.empresa_id
JOIN public.empresas e ON e.id = '7e990a2b-e64b-4630-9aae-4646fe936ede'::uuid AND e.codigo = 'kidmais'
WHERE p.id = 'ef9fc17a-d1e5-4ed3-b7ff-043f8eb6c3c8'::uuid AND p.codigo = 'EMP-e9123ab8'
  AND current_database() = 'kidmais_production'
ORDER BY r.numero DESC LIMIT 30;
