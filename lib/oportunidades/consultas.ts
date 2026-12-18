import type { DbExecutor } from '../db/contracts.ts';
import { SQL_ORIGEM_NEGOCIACAO, sqlCorteAmbienteCartao, sqlFiltroUnidadeOportunidade, sqlUnidadeEfetivaOportunidade } from '../marketing/atribuicao.ts';
import { etapaDoEstado, type Oportunidade } from './modelo.ts';
import { exigirSchema } from './service.ts';
import { sqlMotivoExclusaoTriagem } from '../marketing/auditoria-triagem.ts';
import { consultarEstadosVenda, type AcessoVenda, type VerificacaoVenda } from './estado-venda.ts';
import { sqlEscopoVenda } from './escopo-venda.ts';
import { ambienteDoDeploy } from './ambiente.ts';
/** Ambiente deste deploy (a mesma regra de ambienteAtendimento); fora de staging/production, nenhum cartão do Wall-e entra. */
export { ambienteDoDeploy };

/**
 * Wall-e 1a (132): cartão criado pela conversa do WhatsApp leva a origem e a conversa; anonimizado a pedido do titular sai
 * das colunas (continua contado nos relatórios por recebido_em). Cartão do Wall-e de OUTRO ambiente (staging x production
 * na mesma base) não aparece nas colunas nem conta nos indicadores (r2). Sem a 132, o funil segue como antes.
 */
async function tem132(tx: DbExecutor) {
  return !!(await tx.query<{ ok: boolean }>("SELECT to_regclass('public.whatsapp_atendimento_oportunidades') IS NOT NULL AS ok")).rows[0]?.ok;
}
/** Corte do contato (alias `k` por padrão) nos indicadores: fora o cartão do Wall-e de outro ambiente (o parâmetro do ambiente vem a seguir). */
const corteAmbiente = (parametro: string, alias = 'k') => sqlCorteAmbienteCartao(alias, parametro);
const WALLE_132 = {
  colunas: ',k.canal_atendimento AS canal,o.contato_id IS NOT NULL AS walle,o.conversa_id',
  juncao: ' LEFT JOIN whatsapp_atendimento_oportunidades o ON o.contato_id=k.id AND o.empresa_id=k.empresa_id',
  filtro: ' AND o.anonimizado_em IS NULL AND (o.contato_id IS NULL OR o.ambiente=$3::text)',
};
const SEM_132 = { colunas: ',k.canal_atendimento AS canal,false AS walle,NULL::uuid AS conversa_id', juncao: '', filtro: '' };
export type Visao = 'ativas'|'arquivo'|'perdas'|'confirmadas';
const base = (w: typeof WALLE_132, visao:Visao='ativas', painel=false, legado=false) => `WITH alvos AS (
 SELECT k.id,k.empresa_id,'CONTATO'::text AS tipo,k.nome,k.cliente_id,k.status,NULL::numeric AS valor,k.data_desejada AS data_evento,
 k.responsavel_id,k.recebido_em AS criada_em${w.colunas}
 ${painel?',k.xmin::text AS versao,k.estabelecimento_id,k.telefone,k.perda_motivo,k.perdida_em,k.atualizado_em,NULL::timestamptz AS confirmada_em':''} FROM marketing_contatos k${w.juncao} WHERE k.empresa_id=$1::uuid AND ${visao==='confirmadas'?'false':visao==='arquivo'?"k.status IN ('ARQUIVADO','ARQUIVADO_ATENDIMENTO','SPAM','DUPLICADO')":visao==='perdas'?"k.status='DESCARTADO' AND k.perdida_em IS NOT NULL":"k.status IN ('NOVO','EM_ATENDIMENTO')"}
 AND k.fechamento_id IS NULL${w.filtro}
 UNION ALL
 SELECT f.id,f.empresa_id,'FECHAMENTO',coalesce(c.nome_completo,'Cliente não vinculado'),f.cliente_id,f.status,
 coalesce(f.valor_aprovado,f.valor_negociado,f.valor_tabela),f.data_evento,f.usuario_responsavel_id,f.iniciado_em,NULL::text,false,NULL::uuid
 ${painel?',NULL::text,f.estabelecimento_id,c.telefone,f.perda_motivo,f.perdida_em,NULL::timestamptz,f.confirmada_em':''}
 FROM fechamentos f LEFT JOIN clientes c ON c.empresa_id=f.empresa_id AND c.id=f.cliente_id WHERE f.empresa_id=$1::uuid
 AND ${visao==='confirmadas'?"f.status='CONFIRMADO'":visao==='arquivo'?'false':visao==='perdas'?'f.perdida_em IS NOT NULL':"f.status IN ('RASCUNHO','AGUARDANDO_APROVACAO','APROVADO','AGUARDANDO_CONTRATO','CONTRATO_ASSINADO','AGUARDANDO_PAGAMENTO')"}
 ${w===WALLE_132?` AND ${sqlEscopoVenda("f.empresa_id", "f.id", "$3")}`:""}
)
 SELECT a.id::text,a.tipo,a.nome,a.cliente_id::text AS "clienteId",a.status,a.valor::text,a.data_evento::text AS "dataEvento",
 ${painel?`a.confirmada_em::text AS "confirmadaEm",a.versao,p.xmin::text AS "versaoAcao",a.estabelecimento_id AS "estabelecimentoId",a.telefone,a.perda_motivo AS "motivoPerda",(coalesce(a.perdida_em,a.atualizado_em,a.criada_em) AT TIME ZONE 'America/Sao_Paulo')::date::text AS "alteradaEm",a.criada_em::text AS "criadaEm",`:''}
 a.canal,a.walle AS "origemWalle",a.conversa_id::text AS "conversaId",
 coalesce(p.responsavel_id,a.responsavel_id)::text AS "responsavelId",
 CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id',p.id,'tipo',p.tipo,'data',p.data::text,'observacao',p.observacao,'responsavelId',p.responsavel_id) END AS proxima,
 clock_timestamp()-coalesce((SELECT max(x.encerrada_em) FROM oportunidades_acoes x WHERE x.empresa_id=a.empresa_id AND x.resultado='FEITA'
 AND ((a.tipo='CONTATO' AND x.contato_id=a.id) OR (a.tipo='FECHAMENTO' AND (x.fechamento_id=a.id
 OR x.contato_id=(SELECT kv.id FROM marketing_contatos kv WHERE kv.empresa_id=a.empresa_id AND kv.fechamento_id=a.id))))),a.criada_em)>=interval '14 days' AS "sugerirPerda"
 FROM alvos a LEFT JOIN oportunidades_acoes p ON p.empresa_id=a.empresa_id AND p.encerrada_em IS NULL
 AND ((a.tipo='CONTATO' AND p.contato_id=a.id) OR (a.tipo='FECHAMENTO' AND p.fechamento_id=a.id)) ${visao==='confirmadas'?'AND false':''}
 WHERE ($2::uuid IS NULL OR coalesce(p.responsavel_id,a.responsavel_id)=$2::uuid)
 ORDER BY ${visao==='ativas'?'p.data NULLS FIRST,a.criada_em,a.id':(visao==='confirmadas'?'a.confirmada_em DESC NULLS LAST':'coalesce(a.perdida_em,a.atualizado_em) DESC')+',a.id LIMIT 26 OFFSET '+(legado?'$3::int':'$4::int')}`;

export async function listarOportunidades(tx: DbExecutor,empresaId: string,responsavelId: string | null = null,ambiente: string | null = ambienteDoDeploy()): Promise<Oportunidade[]> {
  await exigirSchema(tx);
  const com132 = await tem132(tx);
  const r = await tx.query<Omit<Oportunidade,'etapa'|'href'>>(com132 ? base(WALLE_132) : base(SEM_132),com132 ? [empresaId,responsavelId,ambiente] : [empresaId,responsavelId]);
  // Cartão do Wall-e abre a conversa (a tela de atendimento confere o acesso); os demais seguem como antes.
  return r.rows.map(v=>({...v,etapa:etapaDoEstado(v.status,v.tipo==='CONTATO')!,href:v.tipo==='CONTATO'
    ? (v.origemWalle && v.conversaId ? `/admin/atendimento?conversa=${encodeURIComponent(v.conversaId)}` : v.clienteId ? `/clientes/${v.clienteId}` : '/admin/marketing/origens') : `/admin/fechamentos/${v.id}/revisao`}));
}
export async function responsaveis(tx: DbExecutor,empresaId: string) {
  return (await tx.query<{id: string; nome: string}>(`SELECT u.id::text,u.nome FROM memberships m JOIN usuarios_administrativos u ON u.id=m.usuario_id
   WHERE m.empresa_id=$1::uuid AND m.status='ATIVA' AND u.ativo
   AND (m.papel='REPRESENTANTE_AUTORIZADO' OR EXISTS(SELECT 1 FROM marketing_membership_capacidades cap WHERE cap.empresa_id=m.empresa_id AND cap.membership_id=m.id AND cap.revogado_em IS NULL))
   ORDER BY u.nome,u.id`,[empresaId])).rows;
}
export async function contadoresMes(tx: DbExecutor,empresaId: string,hoje: string,responsavelId: string | null,ambiente: string | null = ambienteDoDeploy()) {
  const com132 = await tem132(tx);
  const r = await tx.query<{ fechadas: number; perdidas: number; fechadasSemData: number; fechadasAnteriores: number }>(
    com132 ? contadoresSql(corteAmbiente('$4'), ' AND '+sqlEscopoVenda('f.empresa_id','f.id','$4')) : contadoresSql(''),
    com132 ? [empresaId,hoje,responsavelId,ambiente] : [empresaId,hoje,responsavelId]);
  const { fechadasAnteriores, ...contadores } = r.rows[0];
  return fechadasAnteriores > 0 ? { ...contadores, fechadasAnteriores } : contadores;
}

const contadoresSql = (corte: string, escopoVenda = '') => `WITH confirmacoes AS (
   SELECT count(*) FILTER (WHERE no_mes AND NOT festa_anterior)::int AS fechadas,
          count(*) FILTER (WHERE no_mes AND festa_anterior)::int AS "fechadasAnteriores",
          count(*) FILTER (WHERE confirmada_em IS NULL)::int AS "fechadasSemData"
   FROM (
     SELECT f.confirmada_em,
       f.confirmada_em>=date_trunc('month',$2::date::timestamp) AT TIME ZONE 'America/Sao_Paulo'
         AND f.confirmada_em<(($2::date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo') AS no_mes,
       f.data_evento<(f.confirmada_em AT TIME ZONE 'America/Sao_Paulo')::date AS festa_anterior
     FROM fechamentos f WHERE f.empresa_id=$1::uuid AND f.status='CONFIRMADO'${escopoVenda}
       AND ($3::uuid IS NULL OR f.usuario_responsavel_id=$3::uuid)
   ) candidatos
)
SELECT confirmacoes.*,
   (SELECT count(*)::int FROM (
    SELECT perdida_em,responsavel_id FROM marketing_contatos k WHERE k.empresa_id=$1::uuid${corte}
    UNION ALL SELECT perdida_em,usuario_responsavel_id FROM fechamentos WHERE empresa_id=$1::uuid) x
    WHERE perdida_em>=date_trunc('month',$2::date::timestamp) AT TIME ZONE 'America/Sao_Paulo'
    AND perdida_em<(($2::date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo') AND ($3::uuid IS NULL OR responsavel_id=$3::uuid)) AS perdidas
FROM confirmacoes`;
export type RelatorioFunil = { perdas: Array<{motivo: string; origem: string; quantidade: number}>; conversoes: Array<{de: string; para: string; base: number; convertidas: number; percentual: number | null}> };
export async function relatorioFunil(tx: DbExecutor,empresaId: string,de: string,ate: string,unidadeId: string | null,ambiente: string | null = ambienteDoDeploy()): Promise<RelatorioFunil> {
  await exigirSchema(tx);
  const com132 = await tem132(tx);
  const parametros = com132 ? [empresaId,de,ate,unidadeId,ambiente] : [empresaId,de,ate,unidadeId];
  const perdas = (await tx.query<{motivo: string; origem: string; quantidade: number}>(com132 ? perdasSql(corteAmbiente('$5'),corteAmbiente('$5','kv')) : perdasSql('',''),parametros)).rows;
  const contato = (await tx.query<{base: number; convertidas: number}>(com132 ? contatoSql(corteAmbiente('$5')) : contatoSql(''),parametros)).rows[0];
  return {perdas,conversoes:await conversoesDoFunil(tx,empresaId,de,ate,unidadeId,contato,com132 ? ambiente : undefined)};
}
// Unidade EFETIVA da oportunidade (sqlUnidadeEfetivaOportunidade, a mesma do painel de Marketing e da conversão por
// campanha): a da negociação; sem ela, ou com a negociação sem unidade, a do contato vinculado. O contato vinculado de
// outro ambiente (cartão do Wall-e) não fornece unidade, como não fornece origem no painel.
const perdasSql = (corte: string, corteVinculado: string) => `WITH perdas AS (
   SELECT k.perda_motivo AS motivo,k.perdida_em,${sqlUnidadeEfetivaOportunidade('fv','k')} AS estabelecimento_id,coalesce(a.origem_codigo,'SEM_REGISTRO') AS origem
   FROM marketing_contatos k LEFT JOIN fechamentos fv ON fv.empresa_id=k.empresa_id AND fv.id=k.fechamento_id
   LEFT JOIN marketing_atribuicoes a ON a.empresa_id=k.empresa_id AND a.alvo_tipo='CONTATO' AND a.alvo_id=k.id AND a.vigente WHERE k.empresa_id=$1::uuid${corte}
   UNION ALL
   SELECT f.perda_motivo,f.perdida_em,${sqlUnidadeEfetivaOportunidade('f','kv')},coalesce(a.origem_codigo,'SEM_REGISTRO') FROM fechamentos f
   LEFT JOIN marketing_contatos kv ON kv.empresa_id=f.empresa_id AND kv.fechamento_id=f.id${corteVinculado}
   LEFT JOIN LATERAL (${SQL_ORIGEM_NEGOCIACAO}) a ON true WHERE f.empresa_id=$1::uuid)
   SELECT motivo,origem,count(*)::int AS quantidade FROM perdas WHERE perdida_em>=($2::date::timestamp AT TIME ZONE 'America/Sao_Paulo')
   AND perdida_em<(($3::date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo') AND ($4::uuid IS NULL OR estabelecimento_id=$4::uuid) GROUP BY motivo,origem ORDER BY quantidade DESC,motivo,origem`;
const contatoSql = (corte: string) => `SELECT count(*)::int AS base,count(*) FILTER(WHERE k.fechamento_id IS NOT NULL OR EXISTS
    (SELECT 1 FROM fechamentos f WHERE f.empresa_id=k.empresa_id AND f.cliente_id=k.cliente_id AND f.iniciado_em>=k.recebido_em))::int AS convertidas
    FROM marketing_contatos k LEFT JOIN fechamentos f ON f.empresa_id=k.empresa_id AND f.id=k.fechamento_id
    WHERE k.empresa_id=$1::uuid AND k.recebido_em>=($2::date::timestamp AT TIME ZONE 'America/Sao_Paulo')
    AND k.recebido_em<(($3::date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo') AND ${sqlFiltroUnidadeOportunidade('$4')}${corte} AND (${sqlMotivoExclusaoTriagem('k')}) IS NULL`;
/** `ambiente` só com a 132 (sem ela a consulta não cita a tabela nem passa o parâmetro, que ficaria sem tipo). */
async function conversoesDoFunil(tx: DbExecutor,empresaId: string,de: string,ate: string,unidadeId: string | null,contato: {base: number; convertidas: number},ambiente?: string | null) {
  const com132 = ambiente !== undefined;
  const conversoes: RelatorioFunil['conversoes'] = [{de:'Novo contato',para:'Proposta',...contato,percentual:contato.base ? contato.convertidas/contato.base*100 : null}];
  for (const [origem,destino] of [['Proposta','Contrato'],['Contrato','Sinal'],['Sinal','Fechada']]) {
    const linha = (await tx.query<{base: number; convertidas: number}>(`SELECT count(*)::int AS base,count(*) FILTER(WHERE EXISTS(
     SELECT 1 FROM oportunidades_marcos n WHERE n.empresa_id=m.empresa_id AND n.fechamento_id=m.fechamento_id AND n.etapa=$6 AND n.ocorrido_em>=m.ocorrido_em))::int AS convertidas
     FROM oportunidades_marcos m JOIN fechamentos f ON f.empresa_id=m.empresa_id AND f.id=m.fechamento_id
     LEFT JOIN marketing_contatos k ON k.empresa_id=f.empresa_id AND k.fechamento_id=f.id${com132 ? corteAmbiente('$7') : ''}
     WHERE m.empresa_id=$1::uuid AND m.etapa=$5
     AND m.ocorrido_em>=($2::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AND m.ocorrido_em<(($3::date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
     AND ${sqlFiltroUnidadeOportunidade('$4')}`,com132 ? [empresaId,de,ate,unidadeId,origem,destino,ambiente] : [empresaId,de,ate,unidadeId,origem,destino])).rows[0];
    conversoes.push({de:origem,para:destino,...linha,percentual:linha.base ? linha.convertidas/linha.base*100 : null});
  }
  return conversoes;
}

type ItemPainel = Oportunidade & { confirmadaEm?: string | null; verificacaoVenda?: VerificacaoVenda | null };

export async function listarPainel(tx:DbExecutor,empresa:string,responsavel:string|null,visao:Visao,inicio:number,
  acesso: AcessoVenda = { financeiro: false, gestao: false }) {
  await exigirSchema(tx);
  const com132=await tem132(tx);
  const params:unknown[]=[empresa,responsavel];
  if(com132) params.push(ambienteDoDeploy());
  if(visao!=='ativas') params.push(inicio);
  const {rows}=await tx.query<ItemPainel>(com132?base(WALLE_132,visao,true):base(SEM_132,visao,true,true),params);
  const mais=visao!=='ativas'&&rows.length>25;
  const pagina = mais ? rows.slice(0,25) : rows;
  const ids = pagina.filter(v => v.tipo === 'FECHAMENTO' && (visao === 'confirmadas' ||
    (visao === 'ativas' && ['AGUARDANDO_CONTRATO','CONTRATO_ASSINADO','AGUARDANDO_PAGAMENTO'].includes(v.status)))).map(v => v.id);
  const estados = await consultarEstadosVenda(tx, empresa, ids, acesso);
  return {mais,itens:pagina.map(v=>({...v,
    ...(visao==='confirmadas' ? { telefone: null, valor: acesso.financeiro ? v.valor : null, sugerirPerda: false } : {}),
    verificacaoVenda: estados.get(v.id) ?? null,
    etapa:visao==='confirmadas'?'Fechada':visao==='arquivo'?'Arquivada':visao==='perdas'?'Perdida':v.status==='EM_ATENDIMENTO'?'Em atendimento':etapaDoEstado(v.status,v.tipo==='CONTATO')!,
    href:v.tipo==='CONTATO'?(v.origemWalle&&v.conversaId?'/admin/atendimento?conversa='+encodeURIComponent(v.conversaId):v.clienteId?'/clientes/'+v.clienteId:'/admin/marketing/origens'):'/admin/fechamentos/'+v.id+'/revisao'
  }))};
}
