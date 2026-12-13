/** Fragmento comum à anonimização e à conferência da Gestão. Não expõe o outro cartão. */
export function sqlVinculoTriagem(empresa:string, contato:string) {
  return `au.entidade_tipo='MARKETING_CONTATO' AND au.acao='OPORTUNIDADE_TRIAGEM'
    AND au.dados_depois->>'empresaId'=(${empresa})::text
    AND ((au.entidade_id=${contato} AND (au.cliente_id IS NOT NULL OR au.dados_depois->>'originalId' IS NOT NULL))
      OR au.dados_depois->>'originalId'=(${contato})::text)`;
}
