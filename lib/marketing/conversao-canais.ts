import { z } from "zod";
import type { DbExecutor } from "../db/contracts.ts";
import { podeLerFinanceiro } from "../financeiro/leitura.ts";
import { exigirRecursoPlano } from "../assinatura/recursos-plano.ts";
import type { TenantComprovado } from "../saas/provar-tenant.ts";
import { exigirUnidadeDaEmpresa } from "./campanhas.ts";
import { exigirCapacidadeMarketing } from "./capacidades.ts";
import { ocultarTextoLivreParaAssistente } from "../integracoes/mcp/ocultar-texto-livre.ts";
import {
  dataCivil, detalheConversaoCampanha, resumoConversaoCampanha, type DetalheConversao, type Leitura, type ResumoConversao,
} from "./conversao-campanha.ts";
import { MarketingError } from "./erros.ts";
import { periodoPadrao } from "./metricas.ts";
import { hojeSaoPaulo } from "./utm.ts";

/**
 * Conversão por campanha (F2): o ÚNICO caminho dos dois canais (painel e MCP) até o módulo da F1.
 * Nenhum canal soma, divide ou arredonda: todos devolvem exatamente o JSON de `resumoConversaoCampanha` /
 * `detalheConversaoCampanha`. Cada canal decide só QUEM pode (sessão, tenant, plano, capacidade, escopo) e se os valores
 * em reais aparecem (`valores`, decidido pela porta financeira única `podeLerFinanceiro`).
 *
 * Unidade: no painel e no MCP vem do pedido e é provada aqui (`exigirUnidadeDaEmpresa`).
 * A pergunta em linguagem natural pelo Copiloto não faz parte desta entrega.
 * Estado atual (rodada 3, simplificação 1): nenhum canal recebe data de referência. A leitura é sempre do estado atual
 * dos registros; a referência é hoje em São Paulo pelo relógio da leitura e volta no cabeçalho (`filtros.referencia`),
 * junto com `lidoEm`.
 * Linha (simplificação 3): chave PÚBLICA opaca devolvida pelo resumo (`campanha:<uuid>`, `origem:<hash>`, `desconhecida`,
 * `nao_registrada`, `anterior`, `total`); o detalhe confere que ela existe na leitura e recusa sem ecoar o texto.
 */
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(dataCivil, "Data inexistente.");
export const entradaResumoConversao = z.object({
  de: data, ate: data, unidadeId: z.string().uuid().optional(),
}).strict();
/** Formato das chaves públicas de linha (o conjunto real é conferido pelo módulo na leitura). */
export const FORMATO_CHAVE_LINHA = /^(total|desconhecida|nao_registrada|anterior|campanha:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|origem:[0-9a-f]{12})$/;
const pedidoDetalhe = {
  leitura: z.enum(["SAFRA", "MOVIMENTO"]),
  indicador: z.string().min(1).max(64).regex(/^[A-Za-z]+$/),
  linha: z.string().max(64).regex(FORMATO_CHAVE_LINHA),
};
export const entradaDetalheConversao = entradaResumoConversao.extend(pedidoDetalhe).strict();
export type PedidoConversao = {
  de: string; ate: string; unidadeId?: string | null;
  detalhe?: { leitura: Leitura; indicador: string; linha: string };
};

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
 * (`codigoPersonalizado`: "Indicação Bia 61 99876-5432" ⇒ "P_INDICACAO_BIA_61_99876_5432"). Esse código sai nos rótulos
 * estruturais (origemCodigo, comoConheceu), que não passam pelo ocultador; a chave da linha já é opaca (`origem:<hash>`). Dentro de um código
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
 * Canal de IA (MCP): TODO texto livre da resposta passa pelo ocultador do assistente (e-mail inteiro e toda
 * sequência de 8 dígitos ou mais, salvo data civil válida isolada, depois o do Wall-e até estabilizar:
 * lib/integracoes/mcp/ocultar-texto-livre.ts),
 * em qualquer profundidade; só os campos de CAMPOS_ESTRUTURAIS_CONVERSAO ficam como
 * estão. A TELA recebe o texto completo. Quem corrigiu e o motivo das correções de atribuição não saem para a IA
 * (semAutoriaDasCorrecoes). Números, ids, datas e níveis são idênticos aos do painel:
 * MCP = mascararConversaoParaIa(painel).
 */
export function mascararConversaoParaIa<T extends ResumoConversao | DetalheConversao>(r: T): T {
  return semAutoriaDasCorrecoes(mascararProfundo(r, null, (t) => ocultarTextoLivreParaAssistente(t)) as T);
}

/**
 * Rodada 3 do Astra (P2): a trilha das correções de atribuição sai para a IA só com o que muda os números (data, alvo,
 * origem e campanha antes e depois). Quem corrigiu (nome do usuário interno) e o motivo digitado (texto livre interno)
 * ficam só na tela: a permissão oportunidades:read não os descreve, e a contagem não depende deles. Opção mais
 * conservadora que ampliar o consentimento: o dado não sai, em vez de sair avisado.
 */
function semAutoriaDasCorrecoes<T extends ResumoConversao | DetalheConversao>(r: T): T {
  if (!("correcoesDepoisDoPeriodo" in r)) return r;
  const itens = r.correcoesDepoisDoPeriodo.itens.map((item) => Object.fromEntries(Object.entries(item).filter(([k]) => k !== "autor" && k !== "motivo")));
  return { ...r, correcoesDepoisDoPeriodo: { ...r.correcoesDepoisDoPeriodo, itens } } as T;
}

/** Plano MARKETING e capacidade MARKETING_VISUALIZAR (mesma ordem de `rotaMarketing`): MCP. */
export async function exigirLeituraConversao(tx: DbExecutor, tenant: TenantComprovado) {
  await exigirRecursoPlano(tx, tenant.empresaComprovada, "MARKETING");
  await exigirCapacidadeMarketing(tx, tenant, "MARKETING_VISUALIZAR");
}

export async function lerConversaoNoTenant(
  tx: DbExecutor, tenant: TenantComprovado, pedido: PedidoConversao, opcoes: { valores: boolean; agora?: Date },
): Promise<ResumoConversao | DetalheConversao> {
  const empresaId = tenant.empresaComprovada;
  const unidadeId = await exigirUnidadeDaEmpresa(tx, empresaId, pedido.unidadeId ?? null);
  const agora = opcoes.agora ?? new Date();
  const filtro = {
    empresaId, de: pedido.de, ate: pedido.ate, unidadeId, permissoes: { valores: opcoes.valores }, agora,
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
  for (const chave of ["unidadeId", ...(detalhe ? ["leitura", "indicador", "linha"] : [])]) {
    const v = parametros.get(chave);
    if (v) bruto[chave] = v;
  }
  const lido = (detalhe ? entradaDetalheConversao : entradaResumoConversao).safeParse(bruto);
  if (!lido.success) {
    const campo = String(lido.error.issues[0]?.path[0] ?? "");
    if (campo === "unidadeId") throw new MarketingError("MARKETING_UNIDADE_INVALIDA", "Unidade não encontrada nesta empresa.", 404);
    if (campo === "de" || campo === "ate") throw new MarketingError("MARKETING_PERIODO_INVALIDO", "Período inválido (até 2 anos, início antes do fim).", 400);
    if (campo === "leitura") throw new MarketingError("MARKETING_LEITURA_INVALIDA", "Leitura desconhecida.", 400);
    if (campo === "linha") throw new MarketingError("MARKETING_LINHA_INVALIDA", "Linha desconhecida.", 400);
    throw new MarketingError("MARKETING_INDICADOR_INVALIDO", "Indicador desconhecido.", 400);
  }
  return paraPedido(lido.data);
}

/** Entrada já validada por um dos schemas acima ⇒ pedido do módulo (sem transformar nada). */
export function paraPedido(entrada: { de: string; ate: string; unidadeId?: string | null; leitura?: Leitura; indicador?: string; linha?: string }): PedidoConversao {
  return {
    de: entrada.de, ate: entrada.ate, unidadeId: entrada.unidadeId ?? null,
    ...(entrada.leitura && entrada.indicador && entrada.linha ? { detalhe: { leitura: entrada.leitura, indicador: entrada.indicador, linha: entrada.linha } } : {}),
  };
}
