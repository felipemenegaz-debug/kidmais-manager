import type { DbExecutor } from '../db/contracts.ts';
import { adicionarDiasIso } from '../disponibilidade/services/horario.utils.ts';
import { escoposDaEmpresa } from '../agenda/configuracao-unidade.ts';
import { capacidadeAgendaInstalada, fonteOcupacoesDoRecurso, listarBloqueiosAtivosPorPeriodo, ocupacoesPorEmpresaInstaladas } from '../disponibilidade/repositories/disponibilidade.repository.ts';
import { MarketingError } from '../marketing/erros.ts';
import { ambienteDoDeploy } from '../oportunidades/ambiente.ts';
import { STATUS_REMOVIDOS, variantesTelefone } from '../marketing/contatos.ts';
import { FECHAMENTO_ABERTO } from '../whatsapp/atendimento/walle/oportunidade.ts';
import type { Alvo } from '../oportunidades/modelo.ts';
import { minutos, situacaoReal, type Agora, type Configuracao, type Intervalo, type Ocupacao, type SituacaoGravada, type TipoVisita } from './regras.ts';

/** Leituras da visita (189). Todas recebem a transação de quem chama, com a empresa já comprovada. */
export class VisitaError extends MarketingError {}
export const recusar = (codigo: string, mensagem: string, status = 409): never => { throw new VisitaError(codigo, mensagem, status); };

export async function exigirInstalada(tx: DbExecutor) {
  if (!(await tx.query<{ ok: boolean }>("SELECT to_regclass('public.visitas') IS NOT NULL AS ok")).rows[0]?.ok)
    recusar('VISITAS_INDISPONIVEIS', 'As visitas ainda não estão disponíveis neste ambiente.', 503);
}

/** Hora do banco em Brasília. */
export async function lerAgora(tx: DbExecutor): Promise<Agora> {
  const r = (await tx.query<{ data: string; hora: string; epoch: string }>(`SELECT to_char(t AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS data,
    to_char(t AT TIME ZONE 'America/Sao_Paulo','HH24:MI') AS hora, (extract(epoch FROM t)*1000)::text AS epoch FROM (SELECT clock_timestamp() AS t) x`)).rows[0];
  return { data: r.data, minutos: minutos(r.hora), epoch: Number(r.epoch) };
}

/** Unidades como a Agenda as mostra; a nula é a empresa inteira ou a principal. */
export async function unidades(tx: DbExecutor, empresaId: string) {
  const lista = (await escoposDaEmpresa(tx, empresaId)).map(e => ({ id: e.estabelecimentoId, nome: e.nome }));
  return lista.length ? lista : [{ id: null, nome: '' }];
}

export type ConfiguracaoLida = Configuracao & { id: string; unidadeId: string | null; tipo: TipoVisita; ativa: boolean; codigoConvite: string; revisao: number };
type LinhaConfig = { id: string; estabelecimento_id: string | null; tipo: TipoVisita; ativa: boolean; duracao_min: number; folga_min: number; vagas: number; antecedencia_dias: number; janela_dias: number;
  festa_impede: boolean; margem_festa_min: number; recado: string | null; codigo_convite: string; revisao: number; periodos: Configuracao['periodos']; dias: string[] };
export async function lerConfiguracoes(tx: DbExecutor, empresaId: string): Promise<ConfiguracaoLida[]> {
  return (await tx.query<LinhaConfig>(`SELECT c.*, c.id::text AS id, c.estabelecimento_id::text AS estabelecimento_id,
      coalesce((SELECT jsonb_agg(jsonb_build_object('dia',p.dia_semana,'inicio',to_char(p.inicio,'HH24:MI'),'fim',to_char(p.fim,'HH24:MI')) ORDER BY p.dia_semana,p.inicio) FROM visita_periodos p WHERE p.configuracao_id=c.id),'[]'::jsonb) AS periodos,
      coalesce((SELECT jsonb_agg(d.data::text ORDER BY d.data) FROM visita_dias_fechados d WHERE d.configuracao_id=c.id),'[]'::jsonb) AS dias
    FROM visita_configuracoes c WHERE c.empresa_id=$1::uuid ORDER BY c.tipo DESC, c.id`, [empresaId])).rows.map(l => ({
    id: l.id, unidadeId: l.estabelecimento_id, tipo: l.tipo, ativa: l.ativa, duracaoMin: l.duracao_min, folgaMin: l.folga_min, vagas: l.vagas, antecedenciaDias: l.antecedencia_dias,
    janelaDias: l.janela_dias, festaImpede: l.festa_impede, margemFestaMin: l.margem_festa_min, recado: l.recado, codigoConvite: l.codigo_convite, revisao: l.revisao, periodos: l.periodos, diasFechados: l.dias }));
}
export const lerConfiguracao = async (tx: DbExecutor, empresaId: string, unidadeId: string | null, tipo: TipoVisita) =>
  (await lerConfiguracoes(tx, empresaId)).find(c => c.unidadeId === unidadeId && c.tipo === tipo) ?? null;

/** Regra 7: as mesmas ocupações da Agenda (festa, pré-reserva, reserva do contrato e remarcação), em qualquer salão da unidade. */
export const lerFestas = async (tx: DbExecutor, empresaId: string, unidadeId: string | null, de: string, ate: string): Promise<Intervalo[]> => (await lerFestasDas(tx, empresaId, [unidadeId], de, ate)).get(unidadeId)!;
/** Várias unidades numa consulta só. */
async function lerFestasDas(tx: DbExecutor, empresaId: string, unidadesIds: readonly (string | null)[], de: string, ate: string) {
  if (!(await capacidadeAgendaInstalada(tx))) recusar('VISITAS_INDISPONIVEIS', 'As visitas ainda não estão disponíveis neste ambiente.', 503);
  // A fonte é a da Agenda, com a unidade de cada linha no lugar da unidade única ($4).
  const porUnidade = new Map<string | null, Intervalo[]>(unidadesIds.map(u => [u, []])), fonte = fonteOcupacoesDoRecurso(await ocupacoesPorEmpresaInstaladas(tx)).replace('$4::uuid', 'u.id');
  for (const o of (await tx.query<{ unidadeId: string | null; data: string; inicio: string; fim: string }>(`SELECT u.id::text AS "unidadeId", o.data::text AS data, o.horario_inicio::text AS inicio, o.horario_fim::text AS fim
      FROM unnest($4::uuid[]) AS u(id) JOIN LATERAL ${fonte} ON kidmais062_mesmo_recurso($3::uuid,u.id,o.empresa_id,o.estabelecimento_id)`,
    [de, ate, empresaId, [...porUnidade.keys()]])).rows) porUnidade.get(o.unidadeId)!.push({ data: o.data, inicio: minutos(o.inicio), fim: minutos(o.fim) });
  return porUnidade;
}

/** A margem (até 4 horas) pode alcançar a festa da véspera e a do dia seguinte. */
export const festasComVizinhas = (tx: DbExecutor, empresaId: string, unidadeId: string | null, de: string, ate: string) => lerFestas(tx, empresaId, unidadeId, adicionarDiasIso(de, -1), adicionarDiasIso(ate, 1));

/** As festas perto das visitas dadas, por unidade. Sem visita, não consulta. */
export async function festasPertoDe(tx: DbExecutor, empresaId: string, visitas: readonly { unidadeId: string | null; data: string }[]) {
  const datas = visitas.map(v => v.data).sort();
  return datas.length ? lerFestasDas(tx, empresaId, [...new Set(visitas.map(v => v.unidadeId))], adicionarDiasIso(datas[0], -1), adicionarDiasIso(datas[datas.length - 1], 1)) : new Map<string | null, Intervalo[]>();
}

/** O cartão ainda aceita visita: contato fora do funil (spam, arquivado, duplicado, perdido) ou negociação cancelada não. */
export const CARTAO = `(CASE WHEN v.fechamento_id IS NOT NULL THEN vf.status <> 'CANCELADO'
  ELSE k.status <> ALL(ARRAY['DESCARTADO',${STATUS_REMOVIDOS.map(s => `'${s}'`).join(',')}]) AND coalesce(kf.status,'') <> 'CANCELADO' END)`;
const JUNCOES = `LEFT JOIN marketing_contatos k ON k.empresa_id=v.empresa_id AND k.id=v.contato_id LEFT JOIN fechamentos kf ON kf.empresa_id=v.empresa_id AND kf.id=k.fechamento_id
  LEFT JOIN fechamentos vf ON vf.empresa_id=v.empresa_id AND vf.id=v.fechamento_id`;
/** O cliente da negociação, venha ela direto na visita ou pelo contato que virou negociação. */
const CLIENTE = 'LEFT JOIN clientes cl ON cl.empresa_id=v.empresa_id AND cl.id=coalesce(vf.cliente_id,kf.cliente_id)';
const SEGURA_ATUAL = `${CARTAO} AND (v.situacao='CONFIRMADA' OR (v.situacao='PEDIDA' AND v.nova_por IS NULL AND v.vence_em > clock_timestamp()))`;
const SEGURA_NOVA = `${CARTAO} AND v.nova_vence_em > clock_timestamp()`;

export async function lerOcupacao(tx: DbExecutor, empresaId: string, c: Configuracao & { unidadeId: string | null; tipo: TipoVisita }, de: string, ate: string, semVisita: string | null = null): Promise<Ocupacao> {
  const bloqueios = (await listarBloqueiosAtivosPorPeriodo(de, ate, tx, { empresaId, estabelecimentoId: c.unidadeId }))
    .map(b => b.diaInteiro || !b.horarioInicio || !b.horarioFim ? { data: b.data, inicio: 0, fim: 1440 } : { data: b.data, inicio: minutos(b.horarioInicio), fim: minutos(b.horarioFim) });
  const escopo = 'v.empresa_id=$1::uuid AND v.estabelecimento_id IS NOT DISTINCT FROM $2::uuid AND v.tipo=$3 AND ($6::uuid IS NULL OR v.id<>$6::uuid)';
  const visitas = (await tx.query<{ id: string; data: string; inicio: string; fim: string }>(
    `SELECT v.id::text AS id, v.data::text AS data, v.inicio::text AS inicio, v.fim::text AS fim FROM visitas v ${JUNCOES} WHERE ${escopo} AND v.data BETWEEN $4::date AND $5::date AND ${SEGURA_ATUAL}
     UNION ALL SELECT v.id::text, v.nova_data::text, v.nova_inicio::text, v.nova_fim::text FROM visitas v ${JUNCOES} WHERE ${escopo} AND v.nova_data BETWEEN $4::date AND $5::date AND ${SEGURA_NOVA}`,
    [empresaId, c.unidadeId, c.tipo, adicionarDiasIso(de, -1), adicionarDiasIso(ate, 1), semVisita])).rows.map(v => ({ id: v.id, data: v.data, inicio: minutos(v.inicio), fim: minutos(v.fim) }));
  return { bloqueios, visitas, festas: c.festaImpede ? await festasComVizinhas(tx, empresaId, c.unidadeId, de, ate) : [] };
}

/** Regra 12: este telefone já tem visita confirmada que não passou, ou horário oferecido pelo buffet ainda valendo, sem contar `semVisita`. Chamar com a
 *  empresa em FOR UPDATE. Pedido que só espera resposta não conta: ele segura a vaga dele até o buffet escolher. */
export async function telefoneReservado(tx: DbExecutor, empresaId: string, telefones: readonly string[], semVisita: string) {
  if (!telefones.length) return false;
  return (await tx.query(`SELECT 1 FROM visitas v ${JUNCOES} ${CLIENTE}
     WHERE v.empresa_id=$1::uuid AND v.id<>$3::uuid AND (k.telefone=ANY($2::text[]) OR cl.telefone=ANY($2::text[]) OR cl.whatsapp=ANY($2::text[]))
       AND ${CARTAO} AND ((v.situacao='CONFIRMADA' AND (v.data+v.fim) AT TIME ZONE 'America/Sao_Paulo' > clock_timestamp()) OR (v.nova_por='BUFFET' AND v.nova_vence_em > clock_timestamp())) LIMIT 1`,
    [empresaId, telefones.flatMap(variantesTelefone), semVisita])).rows.length > 0;
}

export type VisitaLida = {
  id: string; empresaId: string; unidadeId: string | null; tipo: TipoVisita; origem: string; situacao: SituacaoGravada; data: string; inicio: string; fim: string; pessoas: number;
  festaData: string | null; festaConvidados: number | null; venceEm: Date | null; novaData: string | null; novaInicio: string | null; novaFim: string | null;
  novaPor: 'BUFFET' | 'FAMILIA' | null; novaVenceEm: Date | null; novaAcaoId: string | null; recebidaPor: string | null; acaoId: string | null; funilPendente: boolean; recado: string | null; encerradaPor: string | null; resultado: string | null;
  avisoPendente: boolean; revisao: number; criadaEm: Date; atualizadaPor: string | null; alvo: Alvo; cartaoAberto: boolean; cartaoStatus: string; nome: string | null; telefone: string | null;
  /** Todos os números da família neste cartão, só dígitos: contato, telefone e WhatsApp do cliente. */
  telefones: string[];
};
type LinhaVisita = Omit<VisitaLida, 'alvo'> & { contatoId: string | null; fechamentoId: string | null };
/** O alvo é o cartão de hoje: contato que virou negociação leva a visita junto. */
export async function lerVisitas(tx: DbExecutor, empresaId: string, corte: string, valores: unknown[] = [], travar = false): Promise<VisitaLida[]> {
  return (await tx.query<LinhaVisita>(`SELECT v.id::text AS id, v.empresa_id::text AS "empresaId", v.estabelecimento_id::text AS "unidadeId", v.tipo, v.origem, v.situacao, v.data::text AS data,
      to_char(v.inicio,'HH24:MI') AS inicio, to_char(v.fim,'HH24:MI') AS fim, v.pessoas, v.festa_data::text AS "festaData", v.festa_convidados AS "festaConvidados",
      v.vence_em AS "venceEm", v.nova_data::text AS "novaData", to_char(v.nova_inicio,'HH24:MI') AS "novaInicio", to_char(v.nova_fim,'HH24:MI') AS "novaFim", v.nova_por AS "novaPor", v.nova_vence_em AS "novaVenceEm", v.nova_acao_id::text AS "novaAcaoId", v.funil_pendente AS "funilPendente",
      v.recebida_por::text AS "recebidaPor", v.acao_id::text AS "acaoId", v.recado, v.encerrada_por AS "encerradaPor", v.resultado, v.aviso_pendente AS "avisoPendente", v.revisao, v.criada_em AS "criadaEm",
      v.atualizada_por::text AS "atualizadaPor", k.id::text AS "contatoId", coalesce(v.fechamento_id,k.fechamento_id)::text AS "fechamentoId", ${CARTAO} AS "cartaoAberto",
      coalesce(vf.status,kf.status,k.status) AS "cartaoStatus", coalesce(k.nome,CASE WHEN k.id IS NULL THEN cl.nome_completo END) AS nome, coalesce(k.telefone,CASE WHEN k.id IS NULL THEN coalesce(cl.whatsapp,cl.telefone) END) AS telefone,
      ARRAY(SELECT DISTINCT regexp_replace(n,'\\D','','g') FROM unnest(ARRAY[k.telefone,cl.telefone,cl.whatsapp]) n WHERE n ~ '\\d') AS telefones
    FROM visitas v ${JUNCOES} ${CLIENTE}
    WHERE v.empresa_id=$1::uuid AND ${corte}${travar ? ' FOR UPDATE OF v' : ''}`, [empresaId, ...valores])).rows
    .map(({ contatoId, fechamentoId, ...v }) => ({ ...v, alvo: fechamentoId ? { tipo: 'FECHAMENTO' as const, id: fechamentoId } : { tipo: 'CONTATO' as const, id: contatoId! } }));
}
/** Só o que decide se a visita pede resposta, para o número do menu: sem nome, telefone nem períodos. */
export type VisitaContada = Pick<VisitaLida, 'unidadeId' | 'tipo' | 'situacao' | 'data' | 'inicio' | 'fim' | 'venceEm' | 'novaPor' | 'novaVenceEm' | 'resultado' | 'avisoPendente' | 'funilPendente' | 'cartaoAberto' | 'cartaoStatus'> & { alvo: Pick<Alvo, 'tipo'> };
export type VisitaDoMenu = VisitaContada & { festaImpede: boolean; margemFestaMin: number };
export async function lerParaContar(tx: DbExecutor, empresaId: string, corte: string): Promise<VisitaDoMenu[]> {
  return (await tx.query<Omit<VisitaDoMenu, 'alvo'> & { contato: boolean }>(`SELECT v.estabelecimento_id::text AS "unidadeId", v.tipo, v.situacao, v.data::text AS data, to_char(v.inicio,'HH24:MI') AS inicio, to_char(v.fim,'HH24:MI') AS fim, v.vence_em AS "venceEm",
      v.nova_por AS "novaPor", v.nova_vence_em AS "novaVenceEm", v.resultado, v.aviso_pendente AS "avisoPendente", v.funil_pendente AS "funilPendente", ${CARTAO} AS "cartaoAberto", coalesce(vf.status,kf.status,k.status) AS "cartaoStatus",
      coalesce(v.fechamento_id,k.fechamento_id) IS NULL AS contato, coalesce(c.festa_impede,false) AS "festaImpede", coalesce(c.margem_festa_min,0) AS "margemFestaMin"
    FROM visitas v ${JUNCOES} LEFT JOIN visita_configuracoes c ON c.empresa_id=v.empresa_id AND c.estabelecimento_id IS NOT DISTINCT FROM v.estabelecimento_id AND c.tipo=v.tipo
    WHERE v.empresa_id=$1::uuid AND ${corte}`, [empresaId])).rows.map(({ contato, ...v }) => ({ ...v, alvo: { tipo: contato ? 'CONTATO' as const : 'FECHAMENTO' as const } }));
}
export const real = (v: VisitaContada, agora: Agora) => situacaoReal(v, agora);

/**
 * Regra 14: o cartão aberto deste telefone, com o mesmo corte da captura do Wall-e (outro ambiente e anonimizado não contam). Primeiro o contato
 * (que pode já ter negociação), depois a negociação de cliente com este telefone. Chamar com a trava do telefone.
 */
export async function cartaoDoTelefone(tx: DbExecutor, empresaId: string, telefone: string): Promise<{ contatoId: string } | { fechamentoId: string } | null> {
  const com132 = (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.whatsapp_atendimento_oportunidades') IS NOT NULL AS ok")).rows[0]?.ok;
  const v = variantesTelefone(telefone);
  const contato = (await tx.query<{ id: string }>(`SELECT k.id::text AS id FROM marketing_contatos k LEFT JOIN fechamentos f ON f.empresa_id=k.empresa_id AND f.id=k.fechamento_id
     WHERE k.empresa_id=$1::uuid AND k.telefone=ANY($2::text[]) AND ((k.fechamento_id IS NULL AND k.status IN ('NOVO','EM_ATENDIMENTO')) OR f.status=ANY($3::text[]))
       ${com132 ? 'AND NOT EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades w WHERE w.contato_id=k.id AND (w.ambiente IS DISTINCT FROM $4::text OR w.anonimizado_em IS NOT NULL))' : ''}
     ORDER BY k.recebido_em DESC, k.id LIMIT 1 FOR UPDATE OF k`, [empresaId, v, [...FECHAMENTO_ABERTO], ...(com132 ? [ambienteDoDeploy()] : [])])).rows[0];
  if (contato) return { contatoId: contato.id };
  const negociacao = (await tx.query<{ id: string }>(`SELECT f.id::text AS id FROM fechamentos f JOIN clientes cl ON cl.empresa_id=f.empresa_id AND cl.id=f.cliente_id
     WHERE f.empresa_id=$1::uuid AND f.status=ANY($3::text[]) AND cl.status<>'MESCLADO' AND (cl.telefone=ANY($2::text[]) OR cl.whatsapp=ANY($2::text[])) ORDER BY f.criado_em DESC, f.id LIMIT 1`,
    [empresaId, v, [...FECHAMENTO_ABERTO]])).rows[0];
  return negociacao ? { fechamentoId: negociacao.id } : null;
}
