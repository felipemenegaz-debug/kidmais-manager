// Relatório somente leitura da reconciliação da 019 (usado por scripts/festa-019-reconciliar.mjs e pelos testes).
// D1 P2 (03/12/2026, plano §7.7, critério C8): o conflito com bloqueio passa a respeitar empresa e unidade quando o
// predicado único da 062 (com a semântica da 150, se instalada) existe no banco; sem ele, a consulta de antes, intacta.
const COM_PREDICADO = "AND public.kidmais062_bloqueio_aplica(b.empresa_id,b.estabelecimento_id,f.empresa_id,f.estabelecimento_id)";

export async function predicadoDeBloqueioInstalado(client) {
  const r = await client.query("SELECT to_regprocedure('public.kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)') IS NOT NULL AS instalado");
  return r.rows[0].instalado === true;
}

export function consultaDoRelatorio(comPredicado) {
  const filtro = comPredicado ? ' ' + COM_PREDICADO : '';
  return 'SELECT c.id AS contrato_id,cf.versao_vigente_id,'
    + ' public.kidmais019_formalizacao(c.id,cf.versao_vigente_id) AS elegivel,'
    + ' EXISTS(SELECT 1 FROM festas ft WHERE ft.contrato_id=c.id AND ft.invalidada_em IS NOT NULL) AS possui_invalidada,'
    + ' EXISTS(SELECT 1 FROM public.kidmais_ocupacoes_operacionais(f.data_evento,f.data_evento) o'
    + ' WHERE o.fechamento_id<>f.id AND o.horario_inicio<f.horario_fim AND o.horario_fim>f.horario_inicio) AS conflito_contrato,'
    + ' EXISTS(SELECT 1 FROM bloqueios_agenda b WHERE b.ativo AND b.data=f.data_evento AND (b.dia_inteiro OR b.horario_inicio IS NULL'
    + ' OR b.horario_fim IS NULL OR (b.horario_inicio<f.horario_fim AND b.horario_fim>f.horario_inicio))' + filtro + ') AS conflito_bloqueio'
    + ' FROM contratos c JOIN fechamentos f ON f.id=c.fechamento_id LEFT JOIN contrato_fluxos cf ON cf.contrato_id=c.id'
    + " WHERE c.status='ASSINADO' AND NOT EXISTS(SELECT 1 FROM festas ft WHERE ft.contrato_id=c.id AND ft.invalidada_em IS NULL)"
    + ' ORDER BY c.id';
}

/** Na transação do chamador (READ ONLY no script): a sondagem e a consulta enxergam o mesmo catálogo. */
export async function relatorioReconciliacao(client) {
  const comPredicado = await predicadoDeBloqueioInstalado(client);
  return (await client.query(consultaDoRelatorio(comPredicado))).rows;
}
