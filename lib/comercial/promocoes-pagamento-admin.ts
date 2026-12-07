import type { DbExecutor } from "../db/contracts.ts";
import type { TenantComprovado } from "../saas/provar-tenant.ts";
import { exigirGestaoNoTenant } from "../saas/provar-tenant.ts";
import { auditarMutacaoComercial } from "./auditoria-comercial.ts";
import { dataDeCalendario } from "./descontos-dia-admin.ts";
import { PacoteAdminError } from "./pacotes-admin.ts";
import { regrasNormais, regrasPagamentoInstaladas, type RegrasPagamento } from "./regras-pagamento.ts";

/**
 * Promoções de pagamento da PRÓPRIA empresa (migration 153, Felipe 07/12/2026), na tela Descontos e formas de pagamento.
 *
 *   - Durante [inicio, fim] (dias inclusivos, data do FECHAMENTO em America/Sao_Paulo), os percentuais da promoção
 *     SUBSTITUEM os da forma de pagamento (não somam). Quem aplica é `lerRegrasPagamento`; aqui só se cadastra.
 *   - Só a Gestão (REPRESENTANTE_AUTORIZADO) lê e grava; a empresa é sempre a da sessão; `id` de outra empresa = 404.
 *   - No máximo uma promoção ativa por dia: conferido aqui (erro legível) e pelo gatilho da 153 (23P01), sob a mesma
 *     trava consultiva por empresa.
 *   - Sem exclusão: desativar. Promoção encerrada não muda (o histórico das condições gravadas aponta para ela).
 *   - Cada mudança vai para a `auditoria` na mesma transação.
 *   - Vale só para fechamentos novos: a condição já criada guarda o percentual e o nome.
 */
export const TETO_PROMOCAO_PERCENTUAL = 50;
export const MAX_DIAS_PROMOCAO = 366;
export const ENTIDADE_PROMOCAO_PAGAMENTO = "EMPRESA_PROMOCAO_PAGAMENTO";
const MOTIVO_TELA = "Configurações › Descontos e formas de pagamento › Promoções";
const GESTAO = "Somente a Gestão do buffet pode ver e alterar as promoções.";
const TRAVA = "SELECT pg_advisory_xact_lock(hashtextextended('promocoes-pagamento:' || $1::text, 0))";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SituacaoPromocao = "AGENDADA" | "VIGENTE" | "ENCERRADA" | "DESATIVADA";
export type CamposPromocao = {
  nome: string; inicio: string; fim: string;
  pixAvistaPercentual: number; pixParceladoPercentual: number; cartaoPercentual: number;
};
export type PromocaoAdmin = CamposPromocao & { id: string; ativa: boolean; situacao: SituacaoPromocao; versao: string };
export type EstadoPromocoes =
  | { instalada: false }
  | {
      instalada: true;
      hoje: string;
      /** Regras normais da empresa (sem promoção), para a prévia "normal → promoção". */
      normais: RegrasPagamento;
      promocoes: PromocaoAdmin[];
    };
export type PedidoPromocao =
  | ({ acao: "criar" } & CamposPromocao)
  | ({ acao: "editar"; id: string; versao: string } & CamposPromocao)
  | { acao: "desativar"; id: string; versao: string };

type Linha = {
  id: string; nome: string; inicio: string; fim: string; pix_avista_percentual: number; pix_parcelado_percentual: number;
  cartao_percentual: number; ativa: boolean; versao: string;
};

function erro(codigo: string, mensagem: string, status: number): never {
  throw new PacoteAdminError(codigo, mensagem, status);
}

function percentual(valor: unknown, nome: string): number {
  const n = typeof valor === "string" && valor.trim() !== "" ? Number(valor.trim()) : valor;
  if (typeof n !== "number" || !Number.isFinite(n)) erro("DESCONTO_INVALIDO", `Informe o desconto do ${nome} em número (0 a ${TETO_PROMOCAO_PERCENTUAL}).`, 400);
  if (!Number.isInteger(n)) erro("DESCONTO_INVALIDO", `O desconto do ${nome} precisa ser um número inteiro, sem casas decimais.`, 400);
  if (n < 0) erro("DESCONTO_INVALIDO", `O desconto do ${nome} não pode ser negativo.`, 400);
  if (n > TETO_PROMOCAO_PERCENTUAL) erro("DESCONTO_ACIMA_DO_TETO", `O desconto do ${nome} passa do limite de ${TETO_PROMOCAO_PERCENTUAL}%. Confira se não houve erro de digitação.`, 400);
  return n;
}

function data(valor: unknown, nome: string): string {
  if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valor) || !dataDeCalendario(valor))
    erro("DATA_INVALIDA", `Informe a data de ${nome} válida.`, 400);
  return valor;
}

const diasEntre = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Tamanho do nome em caracteres (pontos de código), como o char_length do PostgreSQL (Astra r1 P3). */
export const tamanhoDoNome = (nome: string) => [...nome].length;

function campos(r: Record<string, unknown>): CamposPromocao {
  if (typeof r.nome !== "string") erro("NOME_INVALIDO", "Dê um nome para a promoção (3 a 80 letras).", 400);
  const nome = r.nome.replace(/\s+/g, " ").trim();
  // Caractere de controle (U+0000 o PostgreSQL nem aceita em text) é erro de formulário, não de servidor (Astra r2 P3).
  if (/[\u0000-\u001f\u007f]/.test(nome)) erro("NOME_INVALIDO", "O nome da promoção tem um caractere inválido.", 400);
  if (tamanhoDoNome(nome) < 3 || tamanhoDoNome(nome) > 80) erro("NOME_INVALIDO", "O nome da promoção precisa ter de 3 a 80 letras.", 400);
  const inicio = data(r.inicio, "início");
  const fim = data(r.fim, "fim");
  if (fim < inicio) erro("PERIODO_INVALIDO", "O fim da promoção não pode ser antes do início.", 400);
  if (diasEntre(inicio, fim) + 1 > MAX_DIAS_PROMOCAO) erro("PERIODO_INVALIDO", `A promoção pode durar no máximo ${MAX_DIAS_PROMOCAO} dias.`, 400);
  const pixAvistaPercentual = percentual(r.pixAvistaPercentual, "Pix à vista");
  const pixParceladoPercentual = percentual(r.pixParceladoPercentual, "Pix parcelado");
  const cartaoPercentual = percentual(r.cartaoPercentual, "cartão");
  if (pixAvistaPercentual + pixParceladoPercentual + cartaoPercentual === 0)
    erro("DESCONTO_INVALIDO", "A promoção precisa de desconto em pelo menos uma forma de pagamento.", 400);
  return { nome, inicio, fim, pixAvistaPercentual, pixParceladoPercentual, cartaoPercentual };
}

function referencia(r: Record<string, unknown>): { id: string; versao: string } {
  // id fora do formato é tratado como inexistente (404), como o de outra empresa: não revela nada.
  if (typeof r.id !== "string" || !UUID.test(r.id)) erro("PROMOCAO_NAO_ENCONTRADA", "Promoção não encontrada.", 404);
  if (typeof r.versao !== "string" || !r.versao || r.versao.length > 64) erro("DADOS_INVALIDOS", "Dados inválidos.", 400);
  return { id: r.id.toLowerCase(), versao: r.versao };
}

/** Validação do pedido (sem banco). Lista fechada de campos por ação; empresa nunca vem do pedido. */
export function validarPedidoPromocao(raw: unknown): PedidoPromocao {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) erro("DADOS_INVALIDOS", "Dados inválidos.", 400);
  const r = raw as Record<string, unknown>;
  const CAMPOS = ["nome", "inicio", "fim", "pixAvistaPercentual", "pixParceladoPercentual", "cartaoPercentual"];
  const permitidos: Record<string, string[]> = {
    criar: ["acao", ...CAMPOS], editar: ["acao", "id", "versao", ...CAMPOS], desativar: ["acao", "id", "versao"],
  };
  const acao = typeof r.acao === "string" && Object.hasOwn(permitidos, r.acao) ? r.acao : null;
  if (!acao || Object.keys(r).some((k) => !permitidos[acao]!.includes(k))) erro("DADOS_INVALIDOS", "Dados inválidos.", 400);
  if (acao === "criar") return { acao, ...campos(r) };
  if (acao === "editar") return { acao, ...referencia(r), ...campos(r) };
  return { acao: "desativar", ...referencia(r) };
}

export function situacaoDa(p: { ativa: boolean; inicio: string; fim: string }, hoje: string): SituacaoPromocao {
  if (!p.ativa) return "DESATIVADA";
  if (p.fim < hoje) return "ENCERRADA";
  return p.inicio <= hoje ? "VIGENTE" : "AGENDADA";
}

const camposDa = (l: Linha): CamposPromocao => ({
  nome: l.nome, inicio: l.inicio, fim: l.fim, pixAvistaPercentual: Number(l.pix_avista_percentual),
  pixParceladoPercentual: Number(l.pix_parcelado_percentual), cartaoPercentual: Number(l.cartao_percentual),
});

/** Só os campos da promoção, sem ação, id e versão (mesma ordem de camposDa, para comparar). */
const soCampos = (p: CamposPromocao): CamposPromocao => ({
  nome: p.nome, inicio: p.inicio, fim: p.fim, pixAvistaPercentual: p.pixAvistaPercentual,
  pixParceladoPercentual: p.pixParceladoPercentual, cartaoPercentual: p.cartaoPercentual,
});

const SELECT_LINHA = `SELECT id::text AS id, nome, inicio::text AS inicio, fim::text AS fim, pix_avista_percentual, pix_parcelado_percentual,
       cartao_percentual, ativa, atualizado_em::text AS versao
  FROM public.empresa_promocoes_pagamento`;

async function instalada(tx: DbExecutor) {
  // As promoções só valem com a 077 (sem ela, lerRegrasPagamento devolve o legado e ignora a 153).
  if (!await regrasPagamentoInstaladas(tx)) return false;
  return (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.empresa_promocoes_pagamento') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

async function hojeSaoPaulo(tx: DbExecutor) {
  // Mesmo instante que lerRegrasPagamento usa (now(): o da transação), para a situação e a regra concordarem.
  return (await tx.query<{ d: string }>("SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS d")).rows[0]!.d;
}

export async function lerPromocoesAdmin(tx: DbExecutor, tenant: TenantComprovado): Promise<EstadoPromocoes> {
  exigirGestaoNoTenant(tenant, GESTAO);
  if (!await instalada(tx)) return { instalada: false };
  const empresaId = tenant.empresaComprovada;
  const hoje = await hojeSaoPaulo(tx);
  // Astra r1 P2-3: vigente e agendadas aparecem SEMPRE (sem limite; não se sobrepõem), na ordem do calendário; o
  // histórico (encerradas e desativadas) vem depois, das mais recentes, até 50.
  const abertas = (await tx.query<Linha>(
    `${SELECT_LINHA} WHERE empresa_id = $1::uuid AND ativa AND fim >= $2::date ORDER BY inicio, criado_em`, [empresaId, hoje])).rows;
  const historico = (await tx.query<Linha>(
    `${SELECT_LINHA} WHERE empresa_id = $1::uuid AND NOT (ativa AND fim >= $2::date) ORDER BY fim DESC, criado_em DESC LIMIT 50`, [empresaId, hoje])).rows;
  const linhas = [...abertas, ...historico];
  return {
    instalada: true,
    hoje,
    normais: await regrasNormais(tx, empresaId),
    promocoes: linhas.map((l) => ({ id: l.id, ...camposDa(l), ativa: l.ativa, situacao: situacaoDa(l, hoje), versao: l.versao })),
  };
}

async function sobreposta(tx: DbExecutor, empresaId: string, c: { inicio: string; fim: string }, exceto: string | null) {
  return (await tx.query<{ nome: string }>(
    `SELECT nome FROM public.empresa_promocoes_pagamento
      WHERE empresa_id = $1::uuid AND ativa AND inicio <= $3::date AND $2::date <= fim AND ($4::uuid IS NULL OR id <> $4::uuid)
      ORDER BY inicio LIMIT 1`, [empresaId, c.inicio, c.fim, exceto])).rows[0]?.nome ?? null;
}

function recusarSobreposicao(nome: string): never {
  erro("PROMOCAO_SOBREPOSTA", `Já existe a promoção ativa “${nome}” nesse período. Ajuste as datas ou desative a outra antes.`, 409);
}

/** O gatilho da 153 é a última barreira; com a trava tomada antes, só dispara em corrida que a trava não cobriu. */
async function comGatilho<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if ((e as { code?: string; constraint?: string })?.code === "23P01" && (e as { constraint?: string }).constraint === "kidmais153_sem_sobreposicao")
      erro("PROMOCAO_SOBREPOSTA", "Já existe promoção ativa nesse período. Atualize a página e confira.", 409);
    throw e;
  }
}

export async function salvarPromocaoAdmin(tx: DbExecutor, tenant: TenantComprovado, raw: unknown, ctx: { requestId: string | null }): Promise<EstadoPromocoes> {
  exigirGestaoNoTenant(tenant, GESTAO);
  const pedido = validarPedidoPromocao(raw);
  if (!await instalada(tx))
    erro("PROMOCOES_INDISPONIVEIS", "As promoções ainda não estão disponíveis neste ambiente. Nada foi salvo.", 503);
  const empresaId = tenant.empresaComprovada;
  await tx.query(TRAVA, [empresaId]);
  const hoje = await hojeSaoPaulo(tx);
  const auditar = (acao: string, id: string, antes: Record<string, unknown> | null, depois: Record<string, unknown>) =>
    auditarMutacaoComercial(tx, {
      usuarioId: tenant.usuarioId, requestId: ctx.requestId, acao, entidadeTipo: ENTIDADE_PROMOCAO_PAGAMENTO,
      entidadeId: id, empresaId, antes, depois, motivo: MOTIVO_TELA,
    });

  if (pedido.acao === "criar") {
    const novo = soCampos(pedido);
    if (novo.inicio < hoje) erro("INICIO_NO_PASSADO", "A promoção não pode começar antes de hoje.", 400);
    const outra = await sobreposta(tx, empresaId, novo, null);
    if (outra) recusarSobreposicao(outra);
    const id = (await comGatilho(() => tx.query<{ id: string }>(
      `INSERT INTO public.empresa_promocoes_pagamento
         (empresa_id, nome, inicio, fim, pix_avista_percentual, pix_parcelado_percentual, cartao_percentual)
       VALUES ($1::uuid, $2, $3::date, $4::date, $5, $6, $7) RETURNING id::text AS id`,
      [empresaId, novo.nome, novo.inicio, novo.fim, novo.pixAvistaPercentual, novo.pixParceladoPercentual, novo.cartaoPercentual]))).rows[0]!.id;
    await auditar("PROMOCAO_PAGAMENTO_CRIADA", id, null, { ...novo, ativa: true });
    return lerPromocoesAdmin(tx, tenant);
  }

  // Editar e desativar: a linha tem de ser da empresa da sessão (senão 404, sem revelar que existe) e da versão vista.
  const atual = (await tx.query<Linha>(`${SELECT_LINHA} WHERE id = $1::uuid AND empresa_id = $2::uuid FOR UPDATE`, [pedido.id, empresaId])).rows[0];
  if (!atual) erro("PROMOCAO_NAO_ENCONTRADA", "Promoção não encontrada.", 404);
  if (atual.versao !== pedido.versao) erro("PROMOCAO_VERSAO", "A promoção foi alterada por outra pessoa. Atualize a página e confira antes de salvar.", 409);
  const antes = { ...camposDa(atual), ativa: atual.ativa };

  if (pedido.acao === "desativar") {
    if (!atual.ativa) return lerPromocoesAdmin(tx, tenant);
    // Astra r1 P2-4: encerrada não muda, nem para desativada (a tela aberta desde o último dia não reescreve o histórico).
    if (atual.fim < hoje) erro("PROMOCAO_ENCERRADA", "Esta promoção já terminou e não muda mais. Atualize a página.", 409);
    await tx.query(
      `UPDATE public.empresa_promocoes_pagamento
          SET ativa = false, atualizado_em = GREATEST(clock_timestamp(), atualizado_em + interval '1 microsecond')
        WHERE id = $1::uuid AND empresa_id = $2::uuid`, [atual.id, empresaId]);
    await auditar("PROMOCAO_PAGAMENTO_DESATIVADA", atual.id, antes, { ...camposDa(atual), ativa: false });
    return lerPromocoesAdmin(tx, tenant);
  }

  const novo = soCampos(pedido);
  if (!atual.ativa) erro("PROMOCAO_DESATIVADA", "Promoção desativada não muda. Crie uma nova.", 409);
  if (atual.fim < hoje) erro("PROMOCAO_ENCERRADA", "Promoção encerrada não muda. Crie uma nova.", 409);
  // Já começou: o início fica (fechamentos feitos nela apontam para ela). Agendada: o novo início não pode ser no passado.
  if (atual.inicio <= hoje ? novo.inicio !== atual.inicio : novo.inicio < hoje)
    erro("INICIO_NO_PASSADO", atual.inicio <= hoje ? "A promoção já começou: a data de início não muda." : "A promoção não pode começar antes de hoje.", 400);
  if (novo.fim < hoje) erro("PERIODO_INVALIDO", "O fim da promoção não pode ser antes de hoje. Para encerrar agora, desative.", 400);
  if (JSON.stringify(camposDa(atual)) === JSON.stringify(novo)) return lerPromocoesAdmin(tx, tenant);
  const outra = await sobreposta(tx, empresaId, novo, atual.id);
  if (outra) recusarSobreposicao(outra);
  await comGatilho(() => tx.query(
    `UPDATE public.empresa_promocoes_pagamento
        SET nome = $3, inicio = $4::date, fim = $5::date, pix_avista_percentual = $6, pix_parcelado_percentual = $7, cartao_percentual = $8,
            atualizado_em = GREATEST(clock_timestamp(), atualizado_em + interval '1 microsecond')
      WHERE id = $1::uuid AND empresa_id = $2::uuid`,
    [atual.id, empresaId, novo.nome, novo.inicio, novo.fim, novo.pixAvistaPercentual, novo.pixParceladoPercentual, novo.cartaoPercentual]));
  await auditar("PROMOCAO_PAGAMENTO_ALTERADA", atual.id, antes, { ...novo, ativa: true });
  return lerPromocoesAdmin(tx, tenant);
}
