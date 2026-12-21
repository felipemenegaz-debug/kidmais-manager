/** Fragmento comum à anonimização e à conferência da Gestão. Não expõe o outro cartão. */
export function sqlVinculoTriagem(empresa:string, contato:string) {
  return `au.entidade_tipo='MARKETING_CONTATO' AND au.acao='OPORTUNIDADE_TRIAGEM'
    AND au.dados_depois->>'empresaId'=(${empresa})::text
    AND ((au.entidade_id=${contato} AND (au.cliente_id IS NOT NULL OR au.dados_depois->>'originalId' IS NOT NULL))
      OR au.dados_depois->>'originalId'=(${contato})::text)`;
}

/** Motivo atual da 159 para um contato sem negociação. O último evento conta, inclusive se não tiver motivo. */
export function sqlMotivoExclusaoTriagem(alias: string) {
  return `CASE
    WHEN ${alias}.fechamento_id IS NOT NULL THEN NULL
    WHEN ${alias}.status IN ('SPAM', 'DUPLICADO') THEN ${alias}.status
    WHEN ${alias}.status IN ('ARQUIVADO', 'ARQUIVADO_ATENDIMENTO') THEN (
      SELECT CASE WHEN au.dados_depois->>'motivo' IN ('TESTE', 'FORNECEDOR', 'ENGANO') THEN au.dados_depois->>'motivo' END
      FROM auditoria au
      WHERE au.entidade_tipo = 'MARKETING_CONTATO' AND au.entidade_id = ${alias}.id
        AND au.acao = 'OPORTUNIDADE_TRIAGEM' AND au.dados_depois->>'empresaId' = ${alias}.empresa_id::text
      ORDER BY au.criado_em DESC, au.id DESC LIMIT 1
    )
  END`;
}
