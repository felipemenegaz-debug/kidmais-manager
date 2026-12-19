import { NextRequest } from "next/server";
import { z } from "zod";
import {
  AgendaConfiguracaoError,
  agendaConfiguravelInstalada,
  cancelarDesativacao,
  criarSalaoCombinado,
  desativarHorarioAPartirDe,
  desativarSalao,
  escopoJaConfigurado,
  escoposERegimeDaEmpresa,
  lerAgendaEscopo,
  salvarAgendaEscopo,
} from "@/lib/agenda/configuracao-unidade";
import { AJUSTE_INICIO_MAXIMO } from "@/lib/agenda/ajuste-inicio";
import { traduzirErroSalao } from "@/lib/agenda/salao-apresentacao";
import { versaoInformada } from "@/lib/agenda/versao-agenda";
import { exigirGestaoNoTenant, withTenantTransaction } from "@/lib/saas/provar-tenant";
import { withTenantLeitura } from "@/lib/autenticacao/leitura-do-tenant";
import { exigirApiAdminCrmDisponivel, tokenAdmin } from "@/lib/http/admin-crm-api";
import { apiErrorResponse, jsonNoStore } from "@/lib/http/api-response";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuid = z.string().uuid();
const hora = z.string().regex(/^\d{2}:\d{2}$/);
const salvar = z.object({
  acao: z.literal("salvar"),
  /** Assistente da primeira entrada: qualquer usuário da unidade, só enquanto ela não foi configurada. */
  origem: z.enum(["ASSISTENTE", "CONFIGURACOES"]),
  estabelecimentoId: uuid.nullable(),
  modo: z.enum(["FIXO", "LIVRE"]),
  capacidadeTipo: z.enum(["POR_HORARIO", "POR_SALAO"]),
  limiteFestasDia: z.number().int().min(1).max(50).nullable(),
  intervaloMinimoMinutos: z.number().int().min(0).max(480),
  saloes: z.array(z.object({
    id: uuid.optional(),
    nome: z.string().trim().min(1).max(80),
    capacidadeConvidados: z.number().int().positive().max(10000).nullable(),
  }).strict()).max(30),
  horarios: z.array(z.object({
    id: uuid.optional(),
    nome: z.string().trim().min(1).max(80),
    inicio: hora,
    fim: hora,
    dias: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    capacidade: z.number().int().min(1).max(20),
    saloes: z.array(z.string().trim().min(1).max(80)).max(30),
    // H-1: minutos que a festa pode começar antes ou depois (0 = desligado). Opcional: ausente mantém o valor gravado.
    // O serviço exige múltiplo de 30 para valor novo (um valor antigo igual ao gravado continua aceito).
    ajusteInicioMinutos: z.number().int().min(0).max(AJUSTE_INICIO_MAXIMO).optional(),
    // H-2: o par antes/depois (0–180 cada). Por horário vale um formato só: nenhum, o legado sozinho ou o par completo
    // (o serviço repete a regra e decide passo, forma canônica e a presença da coluna da 143).
    ajusteInicioAntesMinutos: z.number().int().min(0).max(AJUSTE_INICIO_MAXIMO).optional(),
    ajusteInicioDepoisMinutos: z.number().int().min(0).max(AJUSTE_INICIO_MAXIMO).optional(),
  }).strict().refine(
    (h) => (h.ajusteInicioAntesMinutos === undefined) === (h.ajusteInicioDepoisMinutos === undefined)
      && !(h.ajusteInicioMinutos !== undefined && h.ajusteInicioAntesMinutos !== undefined),
    { message: "Informe o ajuste do início de uma forma só: o valor único ou os minutos antes e depois." },
  )).max(20),
}).strict();
const desativar = z.object({ acao: z.literal("desativar"), horarioId: uuid, aPartirDe: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();
const cancelar = z.object({ acao: z.literal("cancelar_desativacao"), horarioId: uuid }).strict();
// 098: salão combinado ("salão inteiro") e desativação de salão (D5: recusada com festas de hoje em diante).
const criarCombinado = z.object({
  acao: z.literal("criar_combinado"),
  estabelecimentoId: uuid.nullable(),
  nome: z.string().trim().min(1).max(80),
  capacidadeConvidados: z.number().int().positive().max(10000).nullable(),
  membros: z.array(uuid).min(2).max(30),
}).strict();
const desativarSalaoCorpo = z.object({ acao: z.literal("desativar_salao"), salaoId: uuid }).strict();
const corpo = z.discriminatedUnion("acao", [salvar, desativar, cancelar, criarCombinado, desativarSalaoCorpo]);

const GESTAO = "Apenas quem tem Gestão pode alterar a agenda.";

export const GET = rota("/api/admin/configuracoes/agenda", async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const parametros = request.nextUrl.searchParams;
    const data = await withTenantLeitura(sessao, tokenAdmin(request), parametros.get("empresaId"), async (tx, tenant) => {
      const empresaId = tenant.empresaComprovada;
      const gestao = tenant.papelAtual === "REPRESENTANTE_AUTORIZADO";
      if (!(await agendaConfiguravelInstalada(tx))) return { instalada: false, gestao, escopos: [], agenda: null };
      const { escopos, emRegime } = await escoposERegimeDaEmpresa(tx, empresaId);
      const pedida = parametros.get("unidadeId");
      const achado = escopos.find((e) => e.estabelecimentoId === (pedida || null));
      // U2r passo 2 (critério 18): no regime da 139 a unidade inválida (inclusive o id da principal) é recusada, sem cair
      // na primeira da lista, também no pedido de pendências; fora dele, o retorno de antes.
      if (emRegime && !achado) throw new AgendaConfiguracaoError("UNIDADE_INVALIDA", "Escolha uma unidade ativa desta empresa.", 409);
      if (parametros.get("pendentes") === "1") return { instalada: true, gestao, escopos, pendentes: escopos.filter((e) => !e.configurado) };
      const escolhido = achado ?? escopos[0];
      const agenda = escolhido ? await lerAgendaEscopo(tx, empresaId, escolhido.estabelecimentoId) : null;
      return { instalada: true, gestao, escopos, agenda };
    });
    return jsonNoStore({ ok: true, data });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = rota("/api/admin/configuracoes/agenda", async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const bruto = await request.json();
    const pedido = z.object({ empresaId: z.string().optional() }).passthrough().parse(bruto);
    // Versão da agenda (parecer do Astra, P2-1): retirada ANTES do parse estrito, para toda ação; só uma string no formato
    // exato é candidata e qualquer outro valor vira null, que o serviço recusa com 409 AGENDA_MUDOU (nunca 400 nem "pular").
    const { empresaId: _ignorado, versaoAgenda: versaoBruta, ...resto } = bruto as Record<string, unknown>;
    void _ignorado;
    const versaoEsperada = versaoInformada(versaoBruta);
    const input = corpo.parse(resto);
    const data = await withTenantTransaction(sessao, pedido.empresaId, async (tx, tenant) => {
      const ctx = { empresaId: tenant.empresaComprovada, usuarioId: sessao.usuario_id, requestId: crypto.randomUUID() };
      if (input.acao === "salvar") {
        const assistente = input.origem === "ASSISTENTE"
          && !(await escopoJaConfigurado(tx, ctx.empresaId, input.estabelecimentoId));
        if (!assistente) exigirGestaoNoTenant(tenant, GESTAO);
        const { acao: _acao, origem: _origem, ...dados } = input;
        void _acao;
        void _origem;
        return salvarAgendaEscopo(tx, { ...dados, versaoEsperada }, ctx, assistente ? "ASSISTENTE" : "CONFIGURACOES");
      }
      exigirGestaoNoTenant(tenant, GESTAO);
      if (input.acao === "desativar") return desativarHorarioAPartirDe(tx, ctx, input.horarioId, input.aPartirDe);
      if (input.acao === "criar_combinado") {
        const { acao: _acao, ...dados } = input;
        void _acao;
        return criarSalaoCombinado(tx, ctx, dados);
      }
      if (input.acao === "desativar_salao") return desativarSalao(tx, ctx, input.salaoId);
      await cancelarDesativacao(tx, ctx, input.horarioId);
      return { cancelado: true };
    });
    return jsonNoStore({ ok: true, data }, { status: 201 });
  } catch (error) {
    // 102: CHECK do salão (ex.: máximo abaixo de sentados/mínimo) vira mensagem amigável; outros erros seguem intactos.
    return apiErrorResponse(traduzirErroSalao(error));
  }
});
