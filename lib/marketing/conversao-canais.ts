import { z } from "zod";
import type { DbExecutor } from "../db/contracts.ts";
import { podeLerFinanceiro } from "../financeiro/leitura.ts";
import { exigirRecursoPlano } from "../assinatura/recursos-plano.ts";
import type { TenantComprovado } from "../saas/provar-tenant.ts";
import { exigirUnidadeDaEmpresa } from "./campanhas.ts";
import { exigirCapacidadeMarketing } from "./capacidades.ts";
import { ocultarDadosPessoais } from "../whatsapp/atendimento/core.ts";
import {
  dataCivil, detalheConversaoCampanha, resumoConversaoCampanha, type DetalheConversao, type Leitura, type ResumoConversao,
} from "./conversao-campanha.ts";
import { MarketingError } from "./erros.ts";
import { periodoPadrao } from "./metricas.ts";
import { hojeSaoPaulo } from "./utm.ts";

/**
 * Conversão por campanha (F2): o ÚNICO caminho dos três canais (painel, Copiloto e MCP) até o módulo da F1.
 * Nenhum canal soma, divide ou arredonda: todos devolvem exatamente o JSON de `resumoConversaoCampanha` /
 * `detalheConversaoCampanha`. Cada canal decide só QUEM pode (sessão, tenant, plano, capacidade, escopo) e se os valores
 * em reais aparecem (`valores`, decidido pela porta financeira única `podeLerFinanceiro`).
 *
 * Unidade: no painel e no MCP vem do pedido e é provada aqui (`exigirUnidadeDaEmpresa`); no Copiloto vem só da unidade
 * comprovada no contexto da tela, nunca do modelo.
 * Referência: padrão = hoje em São Paulo; quando o período termina depois de hoje, o padrão é o fim do período (a
 * referência nunca pode ser anterior ao fim).
 */
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(dataCivil, "Data inexistente.");
export const entradaResumoConversao = z.object({
  de: data, ate: data, unidadeId: z.string().uuid().optional(), referencia: data.optional(),
}).strict();
const pedidoDetalhe = {
  leitura: z.enum(["SAFRA", "MOVIMENTO"]),
  indicador: z.string().min(1).max(64).regex(/^[A-Za-z]+$/),
  linha: z.string().min(1).max(120),
};
export const entradaDetalheConversao = entradaResumoConversao.extend(pedidoDetalhe).strict();
/**
 * Copiloto: sem unidade (a unidade é a comprovada na tela). Período opcional: a pergunta em texto livre ("como está a
 * conversão por campanha?") chega pelo /conversa sem datas e usa o mesmo período padrão do painel.
 */
const baseConversaoCopiloto = z.object({
  de: data.optional(), ate: data.optional(), referencia: data.optional(),
  /** Rodada 2 (classe 5): nome (ou código) da campanha como o operador escreveu; resolvido só dentro do tenant. */
  campanha: z.string().trim().min(1).max(120).optional(),
}).strict();
type PeriodoCopiloto = { de?: string; ate?: string };
const periodoCoerente = <T extends z.ZodType<PeriodoCopiloto>>(schema: T) => schema
  .refine((p) => !p.de === !p.ate, "Período incompleto: informe início e fim.")
  .refine((p) => !p.de || !p.ate || p.de <= p.ate, "Início depois do fim.");
export const entradaResumoConversaoCopiloto = periodoCoerente(baseConversaoCopiloto);
export const entradaDetalheConversaoCopiloto = periodoCoerente(baseConversaoCopiloto.extend(pedidoDetalhe).strict());

export type PedidoConversao = {
  de: string; ate: string; unidadeId?: string | null; referencia?: string;
  detalhe?: { leitura: Leitura; indicador: string; linha: string };
};

/** Período padrão do painel (/api/admin/marketing/resumo) quando o pedido não traz datas (Copiloto pelo /conversa). */
export function periodoDoPedido(entrada: { de?: string; ate?: string }, agora: Date = new Date()) {
  const padrao = periodoPadrao(hojeSaoPaulo(agora));
  return { de: entrada.de ?? padrao.de, ate: entrada.ate ?? padrao.ate };
}

/**
 * Campos ESTRUTURAIS da resposta (ids, códigos, datas, níveis, enums): os únicos textos que saem para os canais de IA
 * sem passar pelo ocultador. Qualquer outro texto — nome da pessoa, nome de campanha (nas linhas, na trilha e nos
 * itens), autor, motivo, descrição, notas e qualquer campo futuro — é texto livre e é mascarado. Lista de permissão,
 * não de bloqueio: campo novo nasce mascarado.
 */
export const CAMPOS_ESTRUTURAIS_CONVERSAO: ReadonlySet<string> = new Set([
  "id", "chave", "tipo", "alvoTipo", "leitura", "indicador", "linha", "unidade", "nivel", "nivelDaData", "lancamento",
  "contratoId", "oportunidadeIds", "data", "de", "ate", "referencia", "unidadeId", "lidoEm", "registradoEm",
  "versaoDefinicoes", "codigo", "campanhaId", "origemCodigo", "comoConheceu", "medidoDesde", "indisponivel", "porOndeChegou",
]);
/** Objetos cujos VALORES são enums do módulo indexados por código de indicador (ex.: `unidades.pedidos = "PEDIDO"`). */
const MAPAS_ESTRUTURAIS = new Set(["unidades"]);

/**
 * Revisão adversarial da classe 2: a origem PERSONALIZADA tem código derivado do rótulo digitado pela empresa
 * (`codigoPersonalizado`: "Indicação Bia 61 99876-5432" ⇒ "P_INDICACAO_BIA_61_99876_5432"). Esse código sai em campos
 * estruturais (origemCodigo, comoConheceu, chave e linha "origem:P_…"), que não passam pelo ocultador. Dentro de um código
 * P_, qualquer sequência de números com 6 dígitos ou mais (telefone, CPF, CNPJ, mesmo separada por "_") vira OCULTO.
 * O código das origens padrão e os ids não têm "P_" nem dígitos assim e ficam iguais.
 */
export function codigoEstruturalParaIa(valor: string) {
  return valor.replace(/\bP_[A-Z0-9_]+/g, (codigo) =>
    codigo.replace(/\d+(?:_\d+)*/g, (numeros) => (numeros.replace(/_/g, "").length >= 6 ? "OCULTO" : numeros)));
}

function mascararProfundo(valor: unknown, chave: string | null, livre: (t: string) => string): unknown {
  if (typeof valor === "string") return chave !== null && CAMPOS_ESTRUTURAIS_CONVERSAO.has(chave) ? codigoEstruturalParaIa(valor) : livre(valor);
  if (Array.isArray(valor)) return valor.map((v) => mascararProfundo(v, chave, livre));
  if (valor && typeof valor === "object") {
    const mapa = chave !== null && MAPAS_ESTRUTURAIS.has(chave);
    return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, mapa && typeof v === "string" ? v : mascararProfundo(v, k, livre)]));
  }
  return valor;
}

/**
 * Canais de IA (Copiloto e MCP): TODO texto livre da resposta passa pelo MESMO ocultador de dados pessoais do Wall-e
 * (e-mail, telefone, CPF e afins), em qualquer profundidade; só os campos de CAMPOS_ESTRUTURAIS_CONVERSAO ficam como
 * estão. A TELA recebe o texto completo. Números, ids, datas e níveis são idênticos aos do painel:
 * Copiloto/MCP = mascararConversaoParaIa(painel).
 */
export function mascararConversaoParaIa<T extends ResumoConversao | DetalheConversao>(r: T): T {
  return mascararProfundo(r, null, (t) => ocultarDadosPessoais(t)) as T;
}

export type CampanhaResolvida = { tipo: "UMA"; id: string; nome: string } | { tipo: "NENHUMA" } | { tipo: "VARIAS"; nomes: string[] };

const normalizarNome = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/["“”']/g, "").replace(/\s+/g, " ").trim();

/**
 * Copiloto (rodada 2, classe 5): campanha citada pelo operador ⇒ uma campanha DO TENANT comprovado. Igualdade do nome
 * ou do código normalizados (sem acento, caixa, aspas, espaços extras); sem igualdade, nome ou código que contém o texto.
 * Arquivadas entram (o período pode ser antigo). Nomes devolvidos já passam pelo ocultador (saem para a IA).
 */
export async function resolverCampanhaConversao(tx: DbExecutor, empresaId: string, citada: string): Promise<CampanhaResolvida> {
  const alvo = normalizarNome(citada);
  if (!alvo) return { tipo: "NENHUMA" };
  const { rows } = await tx.query<{ id: string; nome: string; codigo: string }>(
    "SELECT id::text AS id, nome, codigo FROM marketing_campanhas WHERE empresa_id = $1::uuid ORDER BY nome, id", [empresaId]);
  const iguais = rows.filter((c) => normalizarNome(c.nome) === alvo || normalizarNome(c.codigo) === alvo);
  const candidatas = iguais.length ? iguais : rows.filter((c) => normalizarNome(c.nome).includes(alvo) || normalizarNome(c.codigo).includes(alvo));
  if (candidatas.length === 1) return { tipo: "UMA", id: candidatas[0].id, nome: ocultarDadosPessoais(candidatas[0].nome) };
  if (!candidatas.length) return { tipo: "NENHUMA" };
  return { tipo: "VARIAS", nomes: candidatas.slice(0, 10).map((c) => ocultarDadosPessoais(c.nome)) };
}

/** Texto do operador ecoado de volta à IA: o mesmo ocultador (o operador pode ter colado um telefone na pergunta). */
export const textoLivreParaIa = (t: string) => ocultarDadosPessoais(t);

/** Plano MARKETING e capacidade MARKETING_VISUALIZAR (mesma ordem de `rotaMarketing`): Copiloto e MCP. */
export async function exigirLeituraConversao(tx: DbExecutor, tenant: TenantComprovado) {
  await exigirRecursoPlano(tx, tenant.empresaComprovada, "MARKETING");
  await exigirCapacidadeMarketing(tx, tenant, "MARKETING_VISUALIZAR");
}

export function referenciaPadrao(ate: string, agora: Date = new Date()) {
  const hoje = hojeSaoPaulo(agora);
  return ate > hoje ? ate : hoje;
}

export async function lerConversaoNoTenant(
  tx: DbExecutor, tenant: TenantComprovado, pedido: PedidoConversao, opcoes: { valores: boolean; agora?: Date },
): Promise<ResumoConversao | DetalheConversao> {
  const empresaId = tenant.empresaComprovada;
  const unidadeId = await exigirUnidadeDaEmpresa(tx, empresaId, pedido.unidadeId ?? null);
  const agora = opcoes.agora ?? new Date();
  const filtro = {
    empresaId, de: pedido.de, ate: pedido.ate, unidadeId, referencia: pedido.referencia ?? referenciaPadrao(pedido.ate, agora),
    permissoes: { valores: opcoes.valores }, agora,
  };
  return pedido.detalhe ? detalheConversaoCampanha(tx, { ...filtro, ...pedido.detalhe }) : resumoConversaoCampanha(tx, filtro);
}

/**
 * Corpo das rotas do painel (resumo e detalhe), já dentro de `rotaMarketing` (plano MARKETING + MARKETING_VISUALIZAR):
 * pedido da URL + porta financeira única. O teste de paridade chama esta mesma função com o relógio fixo.
 */
export function conversaoDoPainel(tx: DbExecutor, tenant: TenantComprovado, parametros: URLSearchParams, detalhe: boolean, agora: Date = new Date()) {
  return lerConversaoNoTenant(tx, tenant, pedidoDaUrl(parametros, detalhe, agora), { valores: podeLerFinanceiro(tenant), agora });
}

/** Pedido do painel a partir da URL: período padrão igual ao de /api/admin/marketing/resumo; unidade malformada recusa. */
export function pedidoDaUrl(parametros: URLSearchParams, detalhe: boolean, agora: Date = new Date()): PedidoConversao {
  const padrao = periodoPadrao(hojeSaoPaulo(agora));
  const bruto: Record<string, string> = {
    de: parametros.get("de") || padrao.de,
    ate: parametros.get("ate") || padrao.ate,
  };
  for (const chave of ["unidadeId", "referencia", ...(detalhe ? ["leitura", "indicador", "linha"] : [])]) {
    const v = parametros.get(chave);
    if (v) bruto[chave] = v;
  }
  const lido = (detalhe ? entradaDetalheConversao : entradaResumoConversao).safeParse(bruto);
  if (!lido.success) {
    const campo = String(lido.error.issues[0]?.path[0] ?? "");
    if (campo === "unidadeId") throw new MarketingError("MARKETING_UNIDADE_INVALIDA", "Unidade não encontrada nesta empresa.", 404);
    if (campo === "referencia") throw new MarketingError("MARKETING_REFERENCIA_INVALIDA", "Data de referência inválida.", 400);
    if (campo === "de" || campo === "ate") throw new MarketingError("MARKETING_PERIODO_INVALIDO", "Período inválido (até 2 anos, início antes do fim).", 400);
    if (campo === "leitura") throw new MarketingError("MARKETING_LEITURA_INVALIDA", "Leitura desconhecida.", 400);
    throw new MarketingError("MARKETING_INDICADOR_INVALIDO", "Indicador desconhecido.", 400);
  }
  return paraPedido(lido.data);
}

/** Entrada já validada por um dos schemas acima ⇒ pedido do módulo (sem transformar nada). */
export function paraPedido(entrada: { de: string; ate: string; unidadeId?: string | null; referencia?: string; leitura?: Leitura; indicador?: string; linha?: string }): PedidoConversao {
  return {
    de: entrada.de, ate: entrada.ate, unidadeId: entrada.unidadeId ?? null,
    ...(entrada.referencia ? { referencia: entrada.referencia } : {}),
    ...(entrada.leitura && entrada.indicador && entrada.linha ? { detalhe: { leitura: entrada.leitura, indicador: entrada.indicador, linha: entrada.linha } } : {}),
  };
}
