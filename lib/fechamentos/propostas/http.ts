import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import type { DbExecutor } from "../../db/contracts.ts";
import { exigirApiAdminCrmDisponivel } from "../../http/admin-crm-api.ts";
import { apiErrorResponse, jsonNoStore } from "../../http/api-response.ts";
import { registrarFalhaDeServico } from "../../http/erros-do-servidor.ts";
import { withTenantTransaction, type TenantComprovado } from "../../saas/provar-tenant.ts";
import { enderecoPublicoAbsoluto } from "../rota-publica.ts";
import { PropostaError } from "./erros.ts";
import { fechamentoNegociadoNoAmbiente } from "./revisar-proposta.ts";
import type { ContextoProposta } from "./servico-admin.ts";

/**
 * Apoio das rotas do painel do fechamento negociado (Etapa 2).
 * - Chave FECHAMENTO_NEGOCIADO_ENABLED: padrão DESLIGADO; desligada, toda rota responde 404 como se não existisse.
 * - Sem a 151 no banco: 503 NAO_INSTALADO (o serviço confere com to_regclass; 42P01 residual também vira 503).
 * - Erros no formato { ok:false, codigo, erro, detalhes }.
 */
export function fechamentoNegociadoLigado(env: Record<string, string | undefined> = process.env) {
  // r2: a mesma função das listas e das guardas ("Revisar proposta" só existe com a chave ligada).
  return fechamentoNegociadoNoAmbiente(env);
}

export function respostaDesligada() {
  return jsonNoStore({ ok: false, codigo: "NAO_ENCONTRADO", erro: "Recurso não encontrado.", detalhes: null }, { status: 404 });
}

export function contextoDaRequisicao(request: NextRequest): ContextoProposta {
  return { requestId: randomUUID(), userAgent: request.headers.get("user-agent")?.slice(0, 1000) ?? null };
}

export function empresaSolicitada(request: NextRequest) {
  return request.nextUrl.searchParams.get("empresaId");
}

/**
 * Filtros da consulta (R1 P2-8): confere as chaves ORIGINAIS antes de normalizar. Aceita só as da rota e `empresaId`
 * (empresa solicitada, conferida pela prova do tenant); chave desconhecida ou repetida → 400 DADOS_INVALIDOS.
 * Devolve cada filtro da rota com texto vazio normalizado para null.
 */
export function filtrosDaConsulta<K extends string>(request: NextRequest, permitidas: readonly K[]): Record<K, string | null> {
  const p = request.nextUrl.searchParams;
  const chaves = [...p.keys()];
  const aceitas = new Set<string>([...permitidas, "empresaId"]);
  const desconhecidos = [...new Set(chaves.filter((k) => !aceitas.has(k)))];
  const repetidos = [...new Set(chaves.filter((k, i) => chaves.indexOf(k) !== i))];
  if (desconhecidos.length || repetidos.length) {
    throw new PropostaError("DADOS_INVALIDOS", "Filtro desconhecido ou repetido.", 400, { desconhecidos, repetidos });
  }
  return Object.fromEntries(permitidas.map((k) => [k, p.get(k) || null])) as Record<K, string | null>;
}

export type ContextoRotaId = { params: Promise<{ id: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Id da rota dinâmica: fora do formato é tratado como inexistente (404), sem distinguir de outra empresa. */
export async function idDaRota(context: ContextoRotaId) {
  const id = (await context.params).id;
  if (!UUID.test(id)) throw new PropostaError("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  return id.toLowerCase();
}

/** Corpo JSON; corpo vazio vira {} (rotas sem campos, como novo link). JSON malformado → 400. */
export async function corpoJson(request: NextRequest): Promise<unknown> {
  const texto = await request.text();
  if (texto.trim() === "") return {};
  try {
    return JSON.parse(texto);
  } catch {
    throw new PropostaError("DADOS_INVALIDOS", "Dados inválidos.", 400);
  }
}

/**
 * Molde das rotas que gravam ou leem com o tenant comprovado (travado): chave → sessão (origem/CSRF nas mutações) →
 * withTenantTransaction → { ok:true, data }. A prévia não usa este molde (transação de leitura, sem trava).
 */
export async function rotaNoTenant<T>(
  request: NextRequest,
  trabalho: (tx: DbExecutor, tenant: TenantComprovado, ctx: ContextoProposta) => Promise<T>,
  status = 200,
) {
  if (!fechamentoNegociadoLigado()) return respostaDesligada();
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const ctx = contextoDaRequisicao(request);
    const data = await withTenantTransaction(sessao, empresaSolicitada(request), (tx, tenant) => trabalho(tx, tenant, ctx));
    return jsonNoStore({ ok: true, data }, { status });
  } catch (error) {
    return respostaErroProposta(error);
  }
}

export function respostaErroProposta(error: unknown) {
  if (error instanceof PropostaError) {
    registrarFalhaDeServico("[Kidmais Proposta API]", error, error.httpStatus);
    return jsonNoStore({ ok: false, codigo: error.code, erro: error.message, detalhes: error.details ?? null }, { status: error.httpStatus });
  }
  if (error instanceof ZodError) {
    const campos = error.issues.map((i) => ({ campo: i.path.join("."), mensagem: i.message }));
    return jsonNoStore({ ok: false, codigo: "DADOS_INVALIDOS", erro: "Dados inválidos.", detalhes: { campos } }, { status: 400 });
  }
  if ((error as { code?: unknown } | null)?.code === "42P01") {
    registrarFalhaDeServico("[Kidmais Proposta API]", error, 503);
    return jsonNoStore({ ok: false, codigo: "NAO_INSTALADO", erro: "O fechamento negociado ainda não está instalado.", detalhes: null }, { status: 503 });
  }
  return apiErrorResponse(error);
}

/**
 * Endereço do buffet (/b/<código>) na origem configurada no servidor, para a tela montar o link da proposta (etapa 3).
 * Vai junto com o token (publicar e novo link, r3 Astra r2 P2): o link aparece mesmo se a releitura do detalhe falhar.
 */
export async function enderecoDoBuffet(tx: DbExecutor, empresaId: string) {
  const codigo = (await tx.query<{ codigo: string | null }>("SELECT codigo FROM public.empresas WHERE id = $1::uuid", [empresaId])).rows[0]?.codigo ?? null;
  return codigo ? enderecoPublicoAbsoluto(process.env.SITE_URL || process.env.ADMIN_AUTH_ORIGIN, codigo) : null;
}
