import type { DbExecutor } from "../db/contracts.ts";
import type { TenantComprovado } from "../saas/provar-tenant.ts";
import { exigirGestaoNoTenant } from "../saas/provar-tenant.ts";
import { listarConfiguracoesAgendaAtivas } from "../disponibilidade/repositories/disponibilidade.repository.ts";
import { horarioValeNaData } from "../disponibilidade/services/availability.service.ts";
import { escopoEUnidadesDaEmpresa } from "../disponibilidade/escopo.ts";
import { auditarMutacaoComercial } from "./auditoria-comercial.ts";
import { dataDeCalendario } from "./descontos-dia-admin.ts";
import { CODIGO_DESCONTO_DATA, diaSemanaIso, PADRAO_CODIGO_DESCONTO_DATA, TETO_DESCONTO_DIA } from "./descontos-dia.ts";
import { PacoteAdminError } from "./pacotes-admin.ts";

/**
 * Desconto de uma data (28/12/2026, pedido de Felipe): na Agenda, a Gestão define o desconto de UM pacote, em UMA data e
 * UM horário. Volta a função que existia até 18/11/2026, agora cobrada: a regra fica em `regras_desconto_pacote` (006), a
 * tabela que a cotação já lê, com vigência de um dia só e o horário preenchido. Sem migration.
 *
 *   - O percentual é o TOTAL do pacote naquela data: a regra do horário vence a do dia da semana (ordem que já existia na
 *     cotação) e a promoção de pacote (154) não soma nela. O Pix segue a regra de sempre, como com o desconto do dia.
 *   - Percentual e título de uma linha nunca mudam, e nenhuma linha é apagada (fechamentos apontam para elas): trocar o
 *     desconto desativa a linha e grava outra, com o próximo código livre (`DATA_ESPECIAL`, `DATA_ESPECIAL_2`…).
 *   - Mesma trava do desconto por dia da semana; histórico pela `auditoria`, na mesma transação.
 */
export const ENTIDADE_DESCONTO_DATA = "EMPRESA_DESCONTO_DATA";
export const MOTIVO_DESCONTO_DATA = "Agenda › Desconto desta data";
const GESTAO = "Somente a Gestão do buffet pode ver e alterar o desconto de uma data.";
/** Antes das demais regras do mesmo horário (100 é a da tela do dia da semana). */
const PRIORIDADE = 1;
const TRAVA_EXCLUSIVA = "SELECT pg_advisory_xact_lock(hashtextextended('descontos-dia:' || $1::text, 0))";
const MAX_DIAS_A_FRENTE = 730;
export const TITULO_MAX = 80;

export type DescontoDeData = {
  id: string; data: string; pacoteCodigo: string; pacoteNome: string; configuracaoId: string;
  horarioNome: string; inicio: string; fim: string; percentual: number; titulo: string | null;
};
export type EstadoDescontosData = { hoje: string; descontos: DescontoDeData[] };
export type PedidoDescontoData =
  | { acao: "salvar"; data: string; pacoteCodigo: string; configuracaoId: string; unidadeId: string | null; percentual: number; titulo: string | null }
  | { acao: "remover"; id: string };

function erro(codigo: string, mensagem: string, status: number): never {
  throw new PacoteAdminError(codigo, mensagem, status);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** Validação do pedido (sem banco). Campo extra é recusado (lista fechada). */
export function validarDescontoData(raw: unknown): PedidoDescontoData {
  const invalido = () => erro("DADOS_INVALIDOS", "Dados inválidos.", 400);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return invalido();
  const r = raw as Record<string, unknown>;
  const so = (campos: string[]) => { if (Object.keys(r).some((k) => !campos.includes(k))) invalido(); };
  if (r.acao === "remover") {
    so(["acao", "id"]);
    if (!uuid(r.id)) return invalido();
    return { acao: "remover", id: r.id.toLowerCase() };
  }
  if (r.acao !== "salvar") return invalido();
  so(["acao", "data", "pacoteCodigo", "configuracaoId", "unidadeId", "percentual", "titulo"]);
  if (typeof r.data !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.data) || !dataDeCalendario(r.data)) return erro("DATA_INVALIDA", "Escolha a data da festa.", 400);
  if (typeof r.pacoteCodigo !== "string" || !/^[A-Za-z0-9_]{2,50}$/.test(r.pacoteCodigo) || !uuid(r.configuracaoId)) return invalido();
  if (r.unidadeId !== undefined && r.unidadeId !== null && !uuid(r.unidadeId)) return invalido();
  const n = r.percentual;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1) return erro("DESCONTO_INVALIDO", `Informe o desconto em número inteiro (1 a ${TETO_DESCONTO_DIA}).`, 400);
  if (n > TETO_DESCONTO_DIA) return erro("DESCONTO_ACIMA_DO_TETO", `O desconto passa do limite de ${TETO_DESCONTO_DIA}%. Confira se não houve erro de digitação.`, 400);
  if (r.titulo !== undefined && r.titulo !== null && typeof r.titulo !== "string") return invalido();
  const titulo = typeof r.titulo === "string" ? r.titulo.replace(/\s+/g, " ").trim() : "";
  if (/\p{Cc}/u.test(titulo) || [...titulo].length > TITULO_MAX) return erro("TITULO_INVALIDO", `O texto para o cliente pode ter até ${TITULO_MAX} letras.`, 400);
  return { acao: "salvar", data: r.data, pacoteCodigo: r.pacoteCodigo, configuracaoId: r.configuracaoId.toLowerCase(),
    unidadeId: r.unidadeId ? String(r.unidadeId) : null, percentual: n, titulo: titulo || null };
}

async function hojeSaoPaulo(tx: DbExecutor) {
  return (await tx.query<{ d: string }>("SELECT to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS d")).rows[0]!.d;
}

/** Descontos de data que ainda valem: de hoje em diante, nos pacotes à venda e nos horários ativos da empresa. */
export async function lerDescontosDataAdmin(tx: DbExecutor, tenant: TenantComprovado): Promise<EstadoDescontosData> {
  exigirGestaoNoTenant(tenant, GESTAO);
  const hoje = await hojeSaoPaulo(tx);
  const { rows } = await tx.query<Omit<DescontoDeData, "percentual"> & { percentual: string }>(
    `SELECT r.id::text AS id, r.vigencia_inicio::text AS data, p.codigo AS "pacoteCodigo", p.nome AS "pacoteNome",
            c.id::text AS "configuracaoId", c.nome AS "horarioNome", left(c.horario_inicio_padrao::text, 5) AS inicio,
            left(c.horario_fim_padrao::text, 5) AS fim, r.percentual::text AS percentual, r.titulo
       FROM public.regras_desconto_pacote r
       JOIN public.pacotes p ON p.id = r.pacote_id
       JOIN public.configuracao_agenda c ON c.id = r.configuracao_agenda_id
      WHERE p.empresa_id = $1::uuid AND p.ativo AND p.vigente AND c.ativo AND r.ativo AND r.codigo ~ $2
        AND r.vigencia_fim = r.vigencia_inicio AND r.vigencia_inicio >= $3::date
      ORDER BY r.vigencia_inicio, c.horario_inicio_padrao, p.ordem_exibicao, p.nome, r.id`,
    [tenant.empresaComprovada, PADRAO_CODIGO_DESCONTO_DATA, hoje]);
  return { hoje, descontos: rows.map((l) => ({ ...l, percentual: Number(l.percentual) })) };
}

export async function salvarDescontoDataAdmin(tx: DbExecutor, tenant: TenantComprovado, raw: unknown, ctx: { requestId: string | null }): Promise<EstadoDescontosData> {
  exigirGestaoNoTenant(tenant, GESTAO);
  const pedido = validarDescontoData(raw);
  const empresaId = tenant.empresaComprovada;
  await tx.query(TRAVA_EXCLUSIVA, [empresaId]);
  const auditar = (acao: string, antes: Record<string, unknown> | null, depois: Record<string, unknown> | null) => auditarMutacaoComercial(tx, {
    usuarioId: tenant.usuarioId, requestId: ctx.requestId, acao, entidadeTipo: ENTIDADE_DESCONTO_DATA, entidadeId: empresaId, empresaId, antes, depois,
    motivo: MOTIVO_DESCONTO_DATA,
  });

  if (pedido.acao === "remover") {
    const removida = (await tx.query<{ data: string; pacoteCodigo: string; percentual: string; configuracaoId: string }>(
      `UPDATE public.regras_desconto_pacote r SET ativo = false FROM public.pacotes p
        WHERE p.id = r.pacote_id AND p.empresa_id = $1::uuid AND r.id = $2::uuid AND r.ativo AND r.codigo ~ $3
        RETURNING r.vigencia_inicio::text AS data, p.codigo AS "pacoteCodigo", r.percentual::text AS percentual, r.configuracao_agenda_id::text AS "configuracaoId"`,
      [empresaId, pedido.id, PADRAO_CODIGO_DESCONTO_DATA])).rows[0];
    if (!removida) return erro("DESCONTO_DATA_NAO_ENCONTRADO", "Este desconto já não está valendo. Atualize a página.", 404);
    await auditar("DESCONTO_DATA_REMOVIDO", { ...removida, percentual: Number(removida.percentual) }, null);
    return lerDescontosDataAdmin(tx, tenant);
  }

  const hoje = await hojeSaoPaulo(tx);
  if (pedido.data < hoje) erro("DATA_NO_PASSADO", "Esta data já passou. Escolha uma data de hoje em diante.", 400);
  const limite = new Date(Date.parse(`${hoje}T00:00:00Z`) + MAX_DIAS_A_FRENTE * 86_400_000).toISOString().slice(0, 10);
  if (pedido.data > limite) erro("DATA_DISTANTE", "A data está muito longe (mais de dois anos). Confira o ano.", 400);
  const pacote = (await tx.query<{ id: string }>(
    "SELECT id::text AS id FROM public.pacotes WHERE empresa_id = $1::uuid AND codigo = $2 AND ativo AND vigente", [empresaId, pedido.pacoteCodigo])).rows[0];
  if (!pacote) return erro("PACOTE_INVALIDO", "Este pacote não está mais à venda. Atualize a página.", 400);
  // O horário precisa ser um dos que a agenda da empresa (e da unidade vista) usa: id de outra empresa não passa.
  const { escopo } = await escopoEUnidadesDaEmpresa(tx, empresaId, pedido.unidadeId);
  const horario = (await listarConfiguracoesAgendaAtivas(tx, escopo)).find((c) => c.id === pedido.configuracaoId);
  if (!horario) return erro("HORARIO_INVALIDO", "Este horário não está mais na sua agenda. Atualize a página.", 400);
  if (!horarioValeNaData(horario, pedido.data)) erro("HORARIO_FORA_DA_DATA", "Este horário não funciona nesta data. Escolha outro horário.", 400);

  const dia = diaSemanaIso(pedido.data);
  const titulo = pedido.titulo ?? `${pedido.percentual}% de desconto nesta data`;
  const linhas = (await tx.query<{ id: string; percentual: string; titulo: string | null; ativo: boolean; codigo: string }>(
    `SELECT id::text AS id, percentual::text AS percentual, titulo, ativo, codigo FROM public.regras_desconto_pacote
      WHERE pacote_id = $1::uuid AND dia_semana = $2 AND configuracao_agenda_id = $3::uuid AND vigencia_inicio = $4::date AND codigo ~ $5 FOR UPDATE`,
    [pacote.id, dia, pedido.configuracaoId, pedido.data, PADRAO_CODIGO_DESCONTO_DATA])).rows;
  const ativas = linhas.filter((l) => l.ativo);
  if (ativas.length === 1 && Number(ativas[0]!.percentual) === pedido.percentual && ativas[0]!.titulo === titulo) return lerDescontosDataAdmin(tx, tenant);
  if (ativas.length) await tx.query("UPDATE public.regras_desconto_pacote SET ativo = false WHERE id = ANY($1::uuid[])", [ativas.map((l) => l.id)]);
  const usados = new Set(linhas.map((l) => l.codigo));
  let codigo = CODIGO_DESCONTO_DATA;
  for (let n = 2; usados.has(codigo); n++) codigo = `${CODIGO_DESCONTO_DATA}_${n}`;
  await tx.query(
    `INSERT INTO public.regras_desconto_pacote
       (pacote_id, dia_semana, configuracao_agenda_id, percentual, base_calculo, codigo, titulo, prioridade, vigencia_inicio, vigencia_fim, ativo, observacoes)
     VALUES ($1::uuid, $2, $3::uuid, $4, 'PACOTE', $5, $6, $7, $8::date, $8::date, true, $9)`,
    [pacote.id, dia, pedido.configuracaoId, pedido.percentual, codigo, titulo, PRIORIDADE, pedido.data, MOTIVO_DESCONTO_DATA]);
  const alvo = { data: pedido.data, pacoteCodigo: pedido.pacoteCodigo, configuracaoId: pedido.configuracaoId };
  await auditar("DESCONTO_DATA_CONFIGURADO", ativas.length ? { ...alvo, percentual: Number(ativas[0]!.percentual), titulo: ativas[0]!.titulo } : null,
    { ...alvo, percentual: pedido.percentual, titulo });
  return lerDescontosDataAdmin(tx, tenant);
}
