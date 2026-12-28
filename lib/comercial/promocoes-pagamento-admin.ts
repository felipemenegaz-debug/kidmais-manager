import type { DbExecutor } from "../db/contracts.ts";
import type { TenantComprovado } from "../saas/provar-tenant.ts";
import { exigirGestaoNoTenant } from "../saas/provar-tenant.ts";
import { auditarMutacaoComercial } from "./auditoria-comercial.ts";
import { dataDeCalendario } from "./descontos-dia-admin.ts";
import { PacoteAdminError } from "./pacotes-admin.ts";
import { descontosPublicosDaEmpresa } from "./descontos-dia-publico.ts";
import { hojeSaoPaulo, promocoesPacoteInstaladas } from "./promocoes-pacote-db.ts";
import { normalizarDias, promocaoPublicaDaLinha, TETO_PROMOCAO_PACOTE, type BasePromocao } from "./promocoes-pacote.ts";

/**
 * Promoções da PRÓPRIA empresa na tela Descontos e formas de pagamento. Desde a fase 2 (migration 154, modelo A de Felipe em
 * 07/12/2026) a promoção é um desconto no PACOTE, somado ao do dia da semana na cotação (teto de 50% na soma):
 *
 *   - Campos: nome, período [inicio, fim] (inclusivo), % no pacote (1 a 50), dias da semana ISO (nenhum = todos) e a base do
 *     período: 'festa' (a data da festa cai no período) ou 'fechamento' (o dia em que o cliente fecha, America/Sao_Paulo).
 *     Quem aplica é a cotação (lib/comercial/promocoes-pacote.ts); aqui só se cadastra. Pix e cartão da 153 ficam 0.
 *   - Só a Gestão (REPRESENTANTE_AUTORIZADO) lê e grava; a empresa é sempre a da sessão; `id` de outra empresa = 404.
 *   - Duas promoções ativas não se cruzam na mesma base (período e dias): conferido aqui (erro legível) e pelo gatilho da 154
 *     (23P01), sob a mesma trava consultiva por empresa. Bases diferentes podem coincidir: a cotação usa só a maior.
 *   - Linhas da fase 1 (só Pix/cartão, pacote 0) aparecem como modelo antigo, sem efeito: só se desativam.
 *   - Sem exclusão: desativar. Promoção encerrada não muda. Cada mudança vai para a `auditoria` na mesma transação.
 *   - Vale só para cotações novas: o fechamento já criado guarda o percentual somado e o título com o nome.
 */
export const TETO_PROMOCAO_PERCENTUAL = TETO_PROMOCAO_PACOTE;
export const MAX_DIAS_PROMOCAO = 366;
export const ENTIDADE_PROMOCAO_PAGAMENTO = "EMPRESA_PROMOCAO_PAGAMENTO";
const MOTIVO_TELA = "Configurações › Descontos e formas de pagamento › Promoções";
const GESTAO = "Somente a Gestão do buffet pode ver e alterar as promoções.";
const TRAVA = "SELECT pg_advisory_xact_lock(hashtextextended('promocoes-pagamento:' || $1::text, 0))";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SituacaoPromocao = "AGENDADA" | "VIGENTE" | "ENCERRADA" | "DESATIVADA";
export type CamposPromocao = {
  nome: string; inicio: string; fim: string;
  /** % no pacote (1 a 50). */
  pacotePercentual: number;
  /** Dias ISO (1 = segunda … 7 = domingo); vazio = todos. */
  diasSemana: number[];
  base: BasePromocao;
};
export type PromocaoAdmin = CamposPromocao & {
  id: string; ativa: boolean; situacao: SituacaoPromocao; versao: string;
  /** Linha da fase 1 (só Pix/cartão): não vale mais; só pode ser desativada. */
  modeloAntigo: boolean;
};
export type EstadoPromocoes =
  | { instalada: false }
  | {
      instalada: true;
      hoje: string;
      /** Maior desconto do dia da semana em vigor (para a prévia "15% + 10% = 25%"); null = nenhum. */
      maiorDescontoDia: number | null;
      promocoes: PromocaoAdmin[];
    };
export type PedidoPromocao =
  | ({ acao: "criar" } & CamposPromocao)
  | ({ acao: "editar"; id: string; versao: string } & CamposPromocao)
  | { acao: "desativar"; id: string; versao: string };

type Linha = {
  id: string; nome: string; inicio: string; fim: string; pacote_percentual: number; dias_semana: number[]; base: string;
  ativa: boolean; versao: string;
};

function erro(codigo: string, mensagem: string, status: number): never {
  throw new PacoteAdminError(codigo, mensagem, status);
}

function percentual(valor: unknown): number {
  const n = typeof valor === "string" && valor.trim() !== "" ? Number(valor.trim()) : valor;
  if (typeof n !== "number" || !Number.isFinite(n)) erro("DESCONTO_INVALIDO", `Informe o desconto no pacote em número (1 a ${TETO_PROMOCAO_PERCENTUAL}).`, 400);
  if (!Number.isInteger(n)) erro("DESCONTO_INVALIDO", "O desconto no pacote precisa ser um número inteiro, sem casas decimais.", 400);
  if (n < 1) erro("DESCONTO_INVALIDO", "O desconto no pacote precisa ser de pelo menos 1%.", 400);
  if (n > TETO_PROMOCAO_PERCENTUAL) erro("DESCONTO_ACIMA_DO_TETO", `O desconto no pacote passa do limite de ${TETO_PROMOCAO_PERCENTUAL}%. Confira se não houve erro de digitação.`, 400);
  return n;
}

function dias(valor: unknown): number[] {
  if (valor === undefined) return [];
  if (!Array.isArray(valor) || valor.length > 7 || valor.some((d) => typeof d !== "number" || !Number.isInteger(d) || d < 1 || d > 7))
    erro("DIAS_INVALIDOS", "Escolha os dias da semana da promoção (ou nenhum, para todos).", 400);
  return normalizarDias(valor as number[]);
}

function base(valor: unknown): BasePromocao {
  if (valor !== "festa" && valor !== "fechamento") erro("BASE_INVALIDA", "Escolha se o período vale pela data da festa ou pela data do fechamento.", 400);
  return valor;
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
  return { nome, inicio, fim, pacotePercentual: percentual(r.pacotePercentual), diasSemana: dias(r.diasSemana), base: base(r.base) };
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
  const CAMPOS = ["nome", "inicio", "fim", "pacotePercentual", "diasSemana", "base"];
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

const camposDa = (l: Linha): CamposPromocao => {
  const p = promocaoPublicaDaLinha(l);
  return { nome: l.nome, inicio: l.inicio, fim: l.fim, pacotePercentual: p.percentual, diasSemana: p.dias, base: p.base };
};

/** Só os campos da promoção, sem ação, id e versão (mesma ordem de camposDa, para comparar). */
const soCampos = (p: CamposPromocao): CamposPromocao => ({
  nome: p.nome, inicio: p.inicio, fim: p.fim, pacotePercentual: p.pacotePercentual, diasSemana: p.diasSemana, base: p.base,
});

const SELECT_LINHA = `SELECT id::text AS id, nome, inicio::text AS inicio, fim::text AS fim, pacote_percentual,
       dias_semana::int[] AS dias_semana, base, ativa, atualizado_em::text AS versao
  FROM public.empresa_promocoes_pagamento`;

/** Cadastro só com a 154 (sem ela as linhas seriam do modelo antigo, que não vale mais). */
const instalada = (tx: DbExecutor) => promocoesPacoteInstaladas(tx);

async function maiorDescontoDia(tx: DbExecutor, empresaId: string): Promise<number | null> {
  const porPacote = await descontosPublicosDaEmpresa(tx, empresaId);
  const todos = Object.values(porPacote ?? {}).flat().filter((r) => !r.especial).map((r) => r.percentual); // desconto de uma data não soma promoção
  return todos.length ? Math.max(...todos) : null;
}

export async function lerPromocoesAdmin(tx: DbExecutor, tenant: TenantComprovado): Promise<EstadoPromocoes> {
  exigirGestaoNoTenant(tenant, GESTAO);
  if (!await instalada(tx)) return { instalada: false };
  return lerInstaladas(tx, tenant);
}

/** Leitura com a 154 já conferida (o POST sonda uma vez só; Astra r1 P3). */
async function lerInstaladas(tx: DbExecutor, tenant: TenantComprovado): Promise<EstadoPromocoes> {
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
    maiorDescontoDia: await maiorDescontoDia(tx, empresaId),
    promocoes: linhas.map((l) => ({
      id: l.id, ...camposDa(l), ativa: l.ativa, situacao: situacaoDa(l, hoje), versao: l.versao, modeloAntigo: !(Number(l.pacote_percentual) > 0),
    })),
  };
}

/** Mesma regra do gatilho da 154: ativa, de pacote, mesma base, período cruzado e dias que se cruzam (vazio = todos). */
async function sobreposta(tx: DbExecutor, empresaId: string, c: CamposPromocao, exceto: string | null) {
  return (await tx.query<{ nome: string }>(
    `SELECT nome FROM public.empresa_promocoes_pagamento
      WHERE empresa_id = $1::uuid AND ativa AND pacote_percentual > 0 AND base = $5
        AND inicio <= $3::date AND $2::date <= fim AND ($4::uuid IS NULL OR id <> $4::uuid)
        AND (cardinality(dias_semana) = 0 OR cardinality($6::smallint[]) = 0 OR dias_semana && $6::smallint[])
      ORDER BY inicio LIMIT 1`, [empresaId, c.inicio, c.fim, exceto, c.base, c.diasSemana])).rows[0]?.nome ?? null;
}

function recusarSobreposicao(nome: string): never {
  erro("PROMOCAO_SOBREPOSTA", `Já existe a promoção ativa “${nome}” nesse período e nesses dias. Ajuste as datas ou os dias, ou desative a outra antes.`, 409);
}

/** O gatilho da 154 é a última barreira; com a trava tomada antes, só dispara em corrida que a trava não cobriu. */
async function comGatilho<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if ((e as { code?: string; constraint?: string })?.code === "23P01" && (e as { constraint?: string }).constraint === "kidmais154_sem_sobreposicao")
      erro("PROMOCAO_SOBREPOSTA", "Já existe promoção ativa nesse período e nesses dias. Atualize a página e confira.", 409);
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
         (empresa_id, nome, inicio, fim, pix_avista_percentual, pix_parcelado_percentual, cartao_percentual, pacote_percentual, dias_semana, base)
       VALUES ($1::uuid, $2, $3::date, $4::date, 0, 0, 0, $5, $6::smallint[], $7) RETURNING id::text AS id`,
      [empresaId, novo.nome, novo.inicio, novo.fim, novo.pacotePercentual, novo.diasSemana, novo.base]))).rows[0]!.id;
    await auditar("PROMOCAO_PAGAMENTO_CRIADA", id, null, { ...novo, ativa: true });
    return lerInstaladas(tx, tenant);
  }

  // Editar e desativar: a linha tem de ser da empresa da sessão (senão 404, sem revelar que existe) e da versão vista.
  const atual = (await tx.query<Linha>(`${SELECT_LINHA} WHERE id = $1::uuid AND empresa_id = $2::uuid FOR UPDATE`, [pedido.id, empresaId])).rows[0];
  if (!atual) erro("PROMOCAO_NAO_ENCONTRADA", "Promoção não encontrada.", 404);
  if (atual.versao !== pedido.versao) erro("PROMOCAO_VERSAO", "A promoção foi alterada por outra pessoa. Atualize a página e confira antes de salvar.", 409);
  const antes = { ...camposDa(atual), ativa: atual.ativa };

  if (pedido.acao === "desativar") {
    if (!atual.ativa) return lerInstaladas(tx, tenant);
    // Astra r1 P2-4: encerrada não muda, nem para desativada (a tela aberta desde o último dia não reescreve o histórico).
    if (atual.fim < hoje) erro("PROMOCAO_ENCERRADA", "Esta promoção já terminou e não muda mais. Atualize a página.", 409);
    await tx.query(
      `UPDATE public.empresa_promocoes_pagamento
          SET ativa = false, atualizado_em = GREATEST(clock_timestamp(), atualizado_em + interval '1 microsecond')
        WHERE id = $1::uuid AND empresa_id = $2::uuid`, [atual.id, empresaId]);
    await auditar("PROMOCAO_PAGAMENTO_DESATIVADA", atual.id, antes, { ...camposDa(atual), ativa: false });
    return lerInstaladas(tx, tenant);
  }

  const novo = soCampos(pedido);
  if (!atual.ativa) erro("PROMOCAO_DESATIVADA", "Promoção desativada não muda. Crie uma nova.", 409);
  if (!(Number(atual.pacote_percentual) > 0)) erro("PROMOCAO_MODELO_ANTIGO", "Esta promoção é do modelo antigo (Pix e cartão) e não vale mais. Desative-a e crie uma nova.", 409);
  if (atual.fim < hoje) erro("PROMOCAO_ENCERRADA", "Promoção encerrada não muda. Crie uma nova.", 409);
  // Já começou: o início fica (fechamentos feitos nela apontam para ela). Agendada: o novo início não pode ser no passado.
  if (atual.inicio <= hoje ? novo.inicio !== atual.inicio : novo.inicio < hoje)
    erro("INICIO_NO_PASSADO", atual.inicio <= hoje ? "A promoção já começou: a data de início não muda." : "A promoção não pode começar antes de hoje.", 400);
  if (novo.fim < hoje) erro("PERIODO_INVALIDO", "O fim da promoção não pode ser antes de hoje. Para encerrar agora, desative.", 400);
  if (JSON.stringify(camposDa(atual)) === JSON.stringify(novo)) return lerInstaladas(tx, tenant);
  const outra = await sobreposta(tx, empresaId, novo, atual.id);
  if (outra) recusarSobreposicao(outra);
  await comGatilho(() => tx.query(
    `UPDATE public.empresa_promocoes_pagamento
        SET nome = $3, inicio = $4::date, fim = $5::date, pacote_percentual = $6, dias_semana = $7::smallint[], base = $8,
            atualizado_em = GREATEST(clock_timestamp(), atualizado_em + interval '1 microsecond')
      WHERE id = $1::uuid AND empresa_id = $2::uuid`,
    [atual.id, empresaId, novo.nome, novo.inicio, novo.fim, novo.pacotePercentual, novo.diasSemana, novo.base]));
  await auditar("PROMOCAO_PAGAMENTO_ALTERADA", atual.id, antes, { ...novo, ativa: true });
  return lerInstaladas(tx, tenant);
}
