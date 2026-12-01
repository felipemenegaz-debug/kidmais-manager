-- PREPARADO. Diagnóstico administrativo de leitura, não concessão ou teste funcional.
-- Empresa exata pelo código legado kidmais; não pressupõe identidade para isenção.
WITH alvo AS (
    SELECT id, codigo, nome, status FROM public.empresas
    WHERE codigo = 'kidmais' AND current_database() = 'kidmais_production'
), perfis AS (
    SELECT p.id, p.codigo, p.cnpj, e.id AS empresa_id
    FROM public.perfil_empresas p
    JOIN LATERAL (
        SELECT id, status, count(*) OVER () AS candidatos FROM public.empresas
        WHERE id = p.id OR codigo = lower(p.codigo) OR (
            (SELECT count(*) FROM public.empresas) = 1 AND
            (SELECT count(*) FROM public.perfil_empresas) = 1
        ) OR (
            codigo = 'kidmais'
            AND NOT EXISTS (SELECT 1 FROM public.empresas x WHERE x.id = p.id OR x.codigo = lower(p.codigo))
            AND (SELECT count(*) FROM public.perfil_empresas q
                WHERE NOT EXISTS (SELECT 1 FROM public.empresas y WHERE y.id = q.id OR y.codigo = lower(q.codigo))) = 1
        )
    ) e ON e.candidatos = 1
    JOIN alvo a ON a.id = e.id
)
SELECT current_database() AS banco, a.id AS empresa_id, a.nome AS empresa_nome,
    a.status AS empresa_status,
    (SELECT count(*)::int FROM perfis) AS perfis_associados,
    (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'perfil_id', p.id, 'perfil_codigo', p.codigo,
        'cnpj_preenchido', coalesce(p.cnpj, '') <> '',
        'cnpj_informado_confere', regexp_replace(coalesce(p.cnpj, ''), '[^0-9]', '', 'g') = '20119900000160',
        'logo_vigente_presente', coalesce((SELECT coalesce(r.conteudo->>'logoDataUrl', '') <> ''
            FROM public.perfil_empresa_revisoes r WHERE r.empresa_id = p.id AND r.estado = 'APLICADA'
            ORDER BY r.numero DESC LIMIT 1), false),
        'rascunho_presente', EXISTS(SELECT 1 FROM public.perfil_empresa_revisoes r WHERE r.empresa_id = p.id AND r.estado = 'RASCUNHO'),
        'contas_conferidas', (SELECT coalesce(jsonb_agg(jsonb_build_object(
            'usuario_id', u.id, 'nome', u.nome, 'conta_ativa', u.ativo,
            'vinculo_status', m.status, 'papel', m.papel,
            'capacidades_ativas', (SELECT coalesce(jsonb_agg(c.capacidade ORDER BY c.capacidade), '[]'::jsonb)
                FROM public.perfil_empresa_concessoes c
                WHERE c.empresa_id = p.id AND c.usuario_id = u.id AND c.revogado_em IS NULL),
            'concessoes_revogadas', (SELECT count(*)::int FROM public.perfil_empresa_concessoes c
                WHERE c.empresa_id = p.id AND c.usuario_id = u.id AND c.revogado_em IS NOT NULL)
        ) ORDER BY u.id), '[]'::jsonb)
            FROM public.memberships m JOIN public.usuarios_administrativos u ON u.id = m.usuario_id
            WHERE m.empresa_id = a.id AND (u.nome = 'Mary' OR u.email = 'felipemenegaz@gmail.com')),
        'administradores_elegiveis', (SELECT coalesce(jsonb_agg(jsonb_build_object('usuario_id', u.id, 'nome', u.nome) ORDER BY u.id), '[]'::jsonb)
            FROM public.perfil_empresa_concessoes c
            JOIN public.usuarios_administrativos u ON u.id = c.usuario_id AND u.ativo
            JOIN public.memberships m ON m.usuario_id = u.id AND m.empresa_id = a.id
                AND m.status = 'ATIVA' AND m.papel = 'REPRESENTANTE_AUTORIZADO'
            WHERE c.empresa_id = p.id AND c.capacidade = 'PERFIL_ADMINISTRAR_CONCESSOES' AND c.revogado_em IS NULL)
    ) ORDER BY p.id), '[]'::jsonb) FROM perfis p) AS perfis
FROM alvo a;
