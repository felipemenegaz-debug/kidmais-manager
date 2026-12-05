import type { DbExecutor } from "../db/contracts.ts";
import { agendaPorEscopoInstalada, escopoEUnidadesDaEmpresa, type EscopoAgenda } from "../disponibilidade/escopo.ts";
import {
  capacidadeAgendaInstalada,
  fonteOcupacoesDoRecurso,
  lerRegraCapacidadeAgenda,
  listarBloqueiosAtivosPorPeriodo,
  ocupacoesPorEmpresaInstaladas,
} from "../disponibilidade/repositories/disponibilidade.repository.ts";
import type { BloqueioAgendaRecord, OcupacaoConfirmadaRecord, RegraCapacidadeAgenda } from "../disponibilidade/repositories/models.ts";
import { consultarDisponibilidadeData, explicarImpedimentoCandidato, type RegraDoImpedimento } from "../disponibilidade/services/availability.service.ts";
import { AvailabilityServiceError } from "../disponibilidade/services/errors.ts";
import { bloqueioConflitaComCandidato, dataIsoValida, horaParaMinutos } from "../disponibilidade/services/horario.utils.ts";
import type { DisponibilidadeDataPublica } from "../disponibilidade/services/models.ts";

/**
 * Etapa A do fechamento negociado (LOCAL 04/12/2026): o que torna indisponível cada horário do dia na Agenda do painel.
 * Leitura só do painel (rota /api/admin/agenda/ocupantes-do-dia, tenant comprovado); nada aqui entra no fluxo público,
 * que continua sem ocupações de outras festas (lib/disponibilidade/services/models.ts).
 *
 * Dois critérios separados (R2-21):
 *  - CONFLITO: a ocupação vem de kidmais094_ocupacoes (ou da 133) filtrada por kidmais062_mesmo_recurso, exatamente o
 *    conjunto da disponibilidade, e a causa sai da mesma regra do candidato (explicarImpedimentoCandidato, R2-22);
 *  - PERTENCIMENTO COMPROVADO (pertencimentoComprovado): mesma empresa do tenant e mesma unidade vista, resolvida pelo
 *    tenant e com a principal no regime da 139. Só ele libera nomes, tema e link. Sem ele: "Horário ocupado" (R3-11).
 * Bloqueios: os de kidmais062_bloqueio_aplica (150), com o motivo, como a lista de bloqueios da Agenda já mostra.
 */

export type OrigemOcupacao = "CONFIRMADA" | "REVISAO_DESTINO" | "PRE_RESERVA";

export type OcupacaoDoDia = OcupacaoConfirmadaRecord & {
  origem: OrigemOcupacao;
  revisaoId: string | null;
  empresaId: string | null;
  estabelecimentoId: string | null;
};

/** Dados da festa (ou do pedido). null = não informado no cadastro (junções opcionais: a ocupação nunca some). */
export type DetalheOcupante = {
  contratante: string | null;
  aniversariante: string | null;
  idade: number | null;
  tema: string | null;
  pacote: string | null;
  convidados: number | null;
  /** Link interno do painel: a festa (só quando existe Festa do tenant) ou a revisão da pré-reserva. */
  link: string | null;
  /** Pré-reserva: fim da garantia do recebimento ativo ligado ao aceite (ISO). */
  garantidaAte: string | null;
};

export type AlcanceDoBloqueio = "UNIDADE" | "EMPRESA" | "GLOBAL";

export type CausaIndisponibilidade =
  | { tipo: "BLOQUEIO"; motivo: string; observacoes: string | null; periodo: string; alcance: AlcanceDoBloqueio }
  | ({ tipo: "FESTA"; origem: OrigemOcupacao; regra: RegraDoImpedimento; inicio: string; fim: string; salao: string | null;
      aviso: string | null } & DetalheOcupante)
  /** Sem pertencimento comprovado: só o texto genérico (nem intervalo nem regra da ocupação alheia; R3-11). */
  | { tipo: "OCUPADO"; texto: string }
  | { tipo: "MOTIVO"; texto: string };

export type HorarioComCausas = { inicio: string; fim: string; ajusteMinutos: number; causas: CausaIndisponibilidade[] };
export type PeriodoComCausas = { configuracaoId: string; horarios: HorarioComCausas[] };
/** suportado = false: schema sem a 062/094 (nenhuma causa a explicar com segurança; a tela segue como antes). */
export type OcupantesDoDia = { suportado: boolean; periodos: PeriodoComCausas[] };

export const TEXTO_OCUPADO = "Horário ocupado";
export const TEXTO_SEM_SALAO = "Nenhum salão disponível neste horário";
export const TEXTO_INDISPONIVEL = "Horário indisponível";
export const AVISO_REMARCACAO = "Remarcação em andamento";

/**
 * Contexto do pertencimento, todo resolvido pelo tenant (nunca pelo pedido): empresa comprovada, unidade vista depois de
 * decidirUnidade (inclusive a única, que o resolvedor seleciona) e o regime da 139 com a principal.
 */
export type ContextoPertencimento = {
  empresaId: string;
  unidadeVista: string | null;
  emRegime: boolean;
  principalId: string | null;
};

/**
 * R2-21/R3-11: a ocupação é comprovadamente da empresa e da unidade vista?
 *  - empresa da ocupação = empresa comprovada (nula nunca prova);
 *  - unidade vista X: a ocupação é de X (legado sem unidade não prova, mesmo ocupando pelo mesmo_recurso);
 *  - no regime, vista nula = principal, gravada como unidade nula (139): só a ocupação sem unidade prova (o id da
 *    principal gravado não é o modelo e o mesmo_recurso nem o faz conflitar com a vista nula);
 *  - fora do regime, vista nula (empresa inteira ou sem unidade agendável): nunca prova. Dois nulos não bastam (R3-11),
 *    nem uma unidade gravada que deixou de ser agendável (Etapa A r1, Astra P1-1).
 */
export function pertencimentoComprovado(o: Pick<OcupacaoDoDia, "empresaId" | "estabelecimentoId">, c: ContextoPertencimento) {
  if (!o.empresaId || o.empresaId !== c.empresaId) return false;
  if (c.unidadeVista) return o.estabelecimentoId === c.unidadeVista;
  return c.emRegime && Boolean(c.principalId) && o.estabelecimentoId === null;
}

/**
 * A mesma prova para a unidade GRAVADA NO FECHAMENTO, no SQL que libera os detalhes: a pré-reserva ocupa pela unidade do
 * aceite, mas os dados pessoais são do fechamento (Etapa A r1, Astra P1-2). Divergência = sem detalhe = "Horário ocupado".
 * Vale para todas as origens, por defesa. null = nenhuma unidade de fechamento prova (vista sem pertencimento possível).
 */
export function filtroUnidadeDoFechamento(c: ContextoPertencimento, parametro: string): { sql: string; valor: string | null } | null {
  if (c.unidadeVista) return { sql: `f.estabelecimento_id = ${parametro}::uuid`, valor: c.unidadeVista };
  if (c.emRegime && c.principalId) return { sql: "f.estabelecimento_id IS NULL", valor: null };
  return null;
}

/** Contexto do pertencimento a partir do que escopoEUnidadesDaEmpresa resolveu (a rota nova e a lista mensal de pré-reservas). */
export function contextoDoEscopo(
  empresaId: string, lido: { escopo: EscopoAgenda; emRegime: boolean; principalId: string | null },
): ContextoPertencimento {
  return { empresaId, unidadeVista: lido.escopo.estabelecimentoId ?? null, emRegime: lido.emRegime, principalId: lido.principalId };
}

const hora = (texto: string) => texto.slice(0, 5);

function periodoDoBloqueio(b: BloqueioAgendaRecord) {
  return b.diaInteiro || !b.horarioInicio || !b.horarioFim ? "Dia inteiro" : `${hora(b.horarioInicio)}–${hora(b.horarioFim)}`;
}

/** Chave da ocupação para os detalhes: a remarcação lê a revisão; as outras, o fechamento. */
export const chaveDetalhe = (o: Pick<OcupacaoDoDia, "origem" | "fechamentoId" | "revisaoId">) =>
  o.origem === "REVISAO_DESTINO" && o.revisaoId ? `R:${o.revisaoId}` : `${o.origem === "PRE_RESERVA" ? "P" : "F"}:${o.fechamentoId}`;

export type EntradaCausas = {
  dia: DisponibilidadeDataPublica;
  regra: RegraCapacidadeAgenda | null;
  bloqueios: BloqueioAgendaRecord[];
  ocupacoes: OcupacaoDoDia[];
  contexto: ContextoPertencimento;
  /** Detalhes já lidos (chaveDetalhe), só das ocupações com pertencimento comprovado. */
  detalhes: Map<string, DetalheOcupante>;
  /** Nome dos salões do tenant (id → nome). */
  saloes: Map<string, string>;
};

/** Ocupações (com pertencimento comprovado) que aparecem como causa em algum horário indisponível do dia. */
export function ocupacoesComDetalhe(e: Omit<EntradaCausas, "detalhes" | "saloes">) {
  const lista = new Map<string, OcupacaoDoDia>();
  for (const periodo of e.dia.periodos) {
    for (const h of periodo.horarios) {
      if (h.status !== "INDISPONIVEL") continue;
      const candidato = { inicioMinutos: horaParaMinutos(h.inicio), fimMinutos: horaParaMinutos(h.fim) };
      for (const { ocupacao } of explicarImpedimentoCandidato(e.regra, periodo.configuracaoId, candidato, e.ocupacoes).ocupacoes) {
        if (pertencimentoComprovado(ocupacao, e.contexto)) lista.set(chaveDetalhe(ocupacao), ocupacao);
      }
    }
  }
  return [...lista.values()];
}

/**
 * Causas de cada horário INDISPONÍVEL do dia (os disponíveis não aparecem). Ordem: bloqueios, depois as ocupações pela
 * regra física (início, fim), depois a frase do motivo quando não há ocupação (sem salão candidato).
 */
export function montarCausas(e: EntradaCausas): PeriodoComCausas[] {
  const bloqueiosDoDia = e.bloqueios.filter((b) => b.data === e.dia.data);
  return e.dia.periodos.map((periodo) => ({
    configuracaoId: periodo.configuracaoId,
    horarios: periodo.horarios.filter((h) => h.status === "INDISPONIVEL").map((h) => {
      const candidato = { inicioMinutos: horaParaMinutos(h.inicio), fimMinutos: horaParaMinutos(h.fim) };
      const causas: CausaIndisponibilidade[] = bloqueiosDoDia
        .filter((b) => bloqueioConflitaComCandidato(b, candidato))
        .map((b) => ({ tipo: "BLOQUEIO", motivo: b.motivo, observacoes: b.observacoes ?? null, periodo: periodoDoBloqueio(b), alcance: b.alcance ?? "GLOBAL" }));
      const explicacao = explicarImpedimentoCandidato(e.regra, periodo.configuracaoId, candidato, e.ocupacoes);
      const vistas = new Set<string>();
      let ocupadoGenerico = false;
      const ocupacoes = [...explicacao.ocupacoes].sort((a, b) =>
        a.ocupacao.horarioInicio.localeCompare(b.ocupacao.horarioInicio) || a.ocupacao.horarioFim.localeCompare(b.ocupacao.horarioFim));
      for (const { ocupacao: o, regra } of ocupacoes) {
        const chave = `${o.origem}|${o.fechamentoId}|${o.revisaoId ?? ""}|${o.horarioInicio}|${o.horarioFim}`;
        if (vistas.has(chave)) continue;
        vistas.add(chave);
        const detalhe = pertencimentoComprovado(o, e.contexto) ? e.detalhes.get(chaveDetalhe(o)) : undefined;
        if (!detalhe) {
          // Uma linha genérica por horário: sem intervalo, regra nem quantidade das ocupações alheias.
          if (!ocupadoGenerico) causas.push({ tipo: "OCUPADO", texto: TEXTO_OCUPADO });
          ocupadoGenerico = true;
          continue;
        }
        causas.push({
          tipo: "FESTA", origem: o.origem, regra, inicio: hora(o.horarioInicio), fim: hora(o.horarioFim),
          salao: o.salaoId ? e.saloes.get(o.salaoId) ?? null : null,
          aviso: o.origem === "REVISAO_DESTINO" ? AVISO_REMARCACAO : null,
          ...detalhe,
        });
      }
      if (explicacao.semSalao) causas.push({ tipo: "MOTIVO", texto: TEXTO_SEM_SALAO });
      if (causas.length === 0) causas.push({ tipo: "MOTIVO", texto: TEXTO_INDISPONIVEL });
      return { inicio: h.inicio, fim: h.fim, ajusteMinutos: h.ajusteMinutos, causas };
    }),
  }));
}

type Sondagem = { ocupacoes: boolean; mesmo_recurso: boolean; pre_reserva: boolean; festas: boolean };

async function sondar(db: DbExecutor): Promise<Sondagem | null> {
  // Tolerância a schema: as funções usadas são conferidas antes (to_regprocedure); sem elas, nenhuma causa é inventada.
  const r = await db.query<Sondagem>(
    `SELECT to_regprocedure('public.kidmais094_ocupacoes(date,date)') IS NOT NULL AS ocupacoes,
            to_regprocedure('public.kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)') IS NOT NULL AS mesmo_recurso,
            to_regclass('public.pre_reserva_recebimentos') IS NOT NULL AND to_regclass('public.pre_reserva_aceites') IS NOT NULL AS pre_reserva,
            to_regclass('public.festas') IS NOT NULL AS festas`,
  );
  const s = r.rows[0];
  if (!s?.ocupacoes || !s.mesmo_recurso) return null;
  // Mesma condição de listarFechamentosConfirmadosPorPeriodo para ler pela 094: o conjunto de ocupações é o mesmo.
  if (!(await agendaPorEscopoInstalada(db)) || !(await capacidadeAgendaInstalada(db))) return null;
  return s;
}

/** As ocupações do recurso, pela mesma fonte e o mesmo filtro da disponibilidade, com origem, revisão e dono. */
async function lerOcupacoes(db: DbExecutor, escopo: EscopoAgenda, data: string): Promise<OcupacaoDoDia[]> {
  const fonte = fonteOcupacoesDoRecurso(await ocupacoesPorEmpresaInstaladas(db));
  const r = await db.query<{ fechamento_id: string; revisao_id: string | null; origem: OrigemOcupacao; data: string; horario_inicio: string;
    horario_fim: string; empresa_id: string | null; estabelecimento_id: string | null; configuracao_agenda_id: string | null; salao_id: string | null }>(
    `SELECT o.fechamento_id::text AS fechamento_id, o.revisao_id::text AS revisao_id, o.origem, o.data::text AS data,
            o.horario_inicio::text AS horario_inicio, o.horario_fim::text AS horario_fim, o.empresa_id::text AS empresa_id,
            o.estabelecimento_id::text AS estabelecimento_id, o.configuracao_agenda_id::text AS configuracao_agenda_id, o.salao_id::text AS salao_id
       FROM ${fonte}
      WHERE kidmais062_mesmo_recurso($3::uuid, $4::uuid, o.empresa_id, o.estabelecimento_id)
      ORDER BY o.data ASC, o.horario_inicio ASC`,
    [data, data, escopo.empresaId ?? null, escopo.estabelecimentoId ?? null],
  );
  return r.rows.filter((l) => l.data === data).map((l) => ({
    fechamentoId: l.fechamento_id, revisaoId: l.revisao_id, origem: l.origem, data: l.data, horarioInicio: l.horario_inicio,
    horarioFim: l.horario_fim, empresaId: l.empresa_id, estabelecimentoId: l.estabelecimento_id,
    configuracaoAgendaId: l.configuracao_agenda_id, salaoId: l.salao_id,
  }));
}

type LinhaDetalhe = { chave: string; contratante: string | null; aniversariante: string | null; idade: number | string | null; tema: string | null;
  pacote: string | null; convidados: number | string | null; festa_id: string | null; garantida_ate: string | null; fechamento_id: string };

const numero = (v: number | string | null) => (v == null ? null : Number(v));
const texto = (v: string | null) => (v && v.trim() ? v.trim() : null);

/**
 * Detalhes presos à empresa comprovada no próprio SQL (fechamento, cliente, pacote e salão da empresa; aniversariante do
 * cliente; Festa pelo contrato do fechamento da empresa). Junções opcionais: o que faltar volta null ("não informado").
 */
async function lerDetalhes(db: DbExecutor, empresaId: string, ocupacoes: OcupacaoDoDia[], s: Sondagem, contexto: ContextoPertencimento) {
  const detalhes = new Map<string, DetalheOcupante>();
  const unidade = filtroUnidadeDoFechamento(contexto, "$3");
  if (!unidade) return detalhes;
  const extra = unidade.valor === null ? [] : [unidade.valor];
  const fechamentos = [...new Set(ocupacoes.filter((o) => o.origem !== "REVISAO_DESTINO" || !o.revisaoId).map((o) => o.fechamentoId))];
  const revisoes = [...new Set(ocupacoes.filter((o) => o.origem === "REVISAO_DESTINO" && o.revisaoId).map((o) => o.revisaoId!))];
  const festa = s.festas
    ? `(SELECT festa.id::text FROM festas festa JOIN contratos k ON k.id = festa.contrato_id
         WHERE k.fechamento_id = f.id AND festa.invalidada_em IS NULL ORDER BY festa.criado_em DESC LIMIT 1)`
    : "NULL::text";
  const garantia = s.pre_reserva
    ? `(SELECT to_char(max(p.garantia_ate) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
          FROM pre_reserva_recebimentos p
          JOIN pre_reserva_aceites a ON (a.empresa_id, a.fechamento_id, a.sequencia) = (p.empresa_id, p.fechamento_id, p.aceite_sequencia)
         WHERE p.empresa_id = f.empresa_id AND p.fechamento_id = f.id AND p.garantia_ate > statement_timestamp() AND p.encerramento IS NULL)`
    : "NULL::text";
  const campos = (x: string) => `cli.nome_completo AS contratante, aniv.nome AS aniversariante, ${x}.idade_aniversariante_evento AS idade,
            ${x}.tema_festa AS tema, pac.nome AS pacote, ${x}.convidados, ${festa} AS festa_id, f.id::text AS fechamento_id`;
  const juncoes = (x: string) => `LEFT JOIN clientes cli ON cli.id = ${x}.cliente_id AND cli.empresa_id = f.empresa_id
       LEFT JOIN aniversariantes aniv ON aniv.id = ${x}.aniversariante_id AND aniv.cliente_id = cli.id
       LEFT JOIN pacotes pac ON pac.id = ${x}.pacote_id AND pac.empresa_id = f.empresa_id`;
  const linhas: LinhaDetalhe[] = [];
  if (fechamentos.length) {
    linhas.push(...(await db.query<LinhaDetalhe>(
      `SELECT f.id::text AS chave, ${campos("f")}, ${garantia} AS garantida_ate
         FROM fechamentos f
         ${juncoes("f")}
        WHERE f.empresa_id = $1::uuid AND f.id = ANY($2::uuid[]) AND ${unidade.sql}`,
      [empresaId, fechamentos, ...extra],
    )).rows.map((l) => ({ ...l, chave: `F:${l.chave}` })));
  }
  if (revisoes.length) {
    linhas.push(...(await db.query<LinhaDetalhe>(
      `SELECT r.id::text AS chave, ${campos("r")}, NULL::text AS garantida_ate
         FROM fechamento_revisoes r
         JOIN fechamentos f ON f.id = r.fechamento_id AND f.empresa_id = $1::uuid
         ${juncoes("r")}
        WHERE r.id = ANY($2::uuid[]) AND ${unidade.sql}`,
      [empresaId, revisoes, ...extra],
    )).rows.map((l) => ({ ...l, chave: `R:${l.chave}` })));
  }
  for (const l of linhas) {
    const base: DetalheOcupante = {
      contratante: texto(l.contratante), aniversariante: texto(l.aniversariante), idade: numero(l.idade), tema: texto(l.tema),
      pacote: texto(l.pacote), convidados: numero(l.convidados), link: l.festa_id ? `/admin/festas/${encodeURIComponent(l.festa_id)}` : null,
      garantidaAte: null,
    };
    detalhes.set(l.chave, base);
    // A pré-reserva usa os dados do mesmo pedido, com a garantia e o link da revisão comercial (como a Agenda já faz).
    if (l.chave.startsWith("F:")) {
      detalhes.set(`P:${l.fechamento_id}`, { ...base, link: `/admin/fechamentos/${encodeURIComponent(l.fechamento_id)}/revisao`, garantidaAte: l.garantida_ate });
    }
  }
  return detalhes;
}

async function lerSaloes(db: DbExecutor, empresaId: string, ocupacoes: OcupacaoDoDia[]) {
  const ids = [...new Set(ocupacoes.map((o) => o.salaoId).filter((x): x is string => Boolean(x)))];
  if (!ids.length) return new Map<string, string>();
  const r = await db.query<{ id: string; nome: string }>(
    `SELECT id::text AS id, nome FROM agenda_saloes WHERE empresa_id = $1::uuid AND id = ANY($2::uuid[])`,
    [empresaId, ids],
  );
  return new Map(r.rows.map((l) => [l.id, l.nome]));
}

/**
 * Causas do dia na unidade pedida (validada contra as unidades do tenant, como no GET da Agenda). Os horários e o status
 * são os da mesma chamada da Agenda (duração do pacote mais curto, combinados incluídos, sem pacote nem convidados).
 */
export async function ocupantesDoDia(db: DbExecutor, empresaId: string, unidadeId: string | null, data: string): Promise<OcupantesDoDia> {
  // Contrato de validação independente do schema (Etapa A r1, Astra P3-3): data de calendário e unidade do tenant
  // (quando há escopo por unidade) são conferidas antes de responder suportado=false.
  if (!dataIsoValida(data)) throw new AvailabilityServiceError("DATA_INVALIDA", "Informe datas válidas no formato YYYY-MM-DD.", 400);
  const lido = await escopoEUnidadesDaEmpresa(db, empresaId, unidadeId);
  const sondagem = await sondar(db);
  if (!sondagem) return { suportado: false, periodos: [] };
  let dia: DisponibilidadeDataPublica;
  try {
    dia = await consultarDisponibilidadeData(data, db, undefined, lido.escopo, { duracaoMinutos: null, incluirCombinados: true });
  } catch (erro) {
    if (erro instanceof AvailabilityServiceError && erro.code === "AGENDA_NAO_CONFIGURADA") return { suportado: true, periodos: [] };
    throw erro;
  }
  if (!dia.periodos.some((p) => p.horarios.some((h) => h.status === "INDISPONIVEL"))) return { suportado: true, periodos: [] };
  const regra = await lerRegraCapacidadeAgenda(db, lido.escopo, { incluirCombinados: true });
  const bloqueios = await listarBloqueiosAtivosPorPeriodo(data, data, db, lido.escopo);
  const ocupacoes = await lerOcupacoes(db, lido.escopo, data);
  const contexto = contextoDoEscopo(empresaId, lido);
  const comDetalhe = ocupacoesComDetalhe({ dia, regra, bloqueios, ocupacoes, contexto });
  const detalhes = comDetalhe.length ? await lerDetalhes(db, empresaId, comDetalhe, sondagem, contexto) : new Map<string, DetalheOcupante>();
  const saloes = comDetalhe.length ? await lerSaloes(db, empresaId, comDetalhe) : new Map<string, string>();
  return {
    suportado: true,
    periodos: montarCausas({ dia, regra, bloqueios, ocupacoes, contexto, detalhes, saloes }).filter((p) => p.horarios.length > 0),
  };
}
