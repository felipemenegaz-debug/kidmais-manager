import { erroLimitesEscolhas } from "./limites-escolhas.ts";
import type { DbExecutor } from "../db/contracts.ts";
import { randomUUID } from "node:crypto";
import { auditarMutacaoComercial } from "./auditoria-comercial.ts";
import { exigirVinculoNaEmpresa, sqlPacoteAdicionalMesmaEmpresa } from "./integridade-tenant.ts";
import { sqlPacoteExcluido } from "./pacote-excluido.ts";
import { filtroEmpresa } from "./tenant.ts";
import { catalogoBuffetPorEmpresa } from "./catalogo-buffet-estrutura.ts";
import { duracaoAceita } from "../disponibilidade/services/horario.utils.ts";
import { pacoteSemSalaoNaAgendaPorSalao } from "../agenda/salao-do-pacote.ts";
import { AVISO_SALAO_DO_PACOTE_ORIGEM } from "../agenda/saloes-liberacao.ts";
import { catalogoAusente, catalogoCompleto, catalogoRegra } from "../db/catalogo-regra-equipe.ts";
import { efeitoDeApagarRevisao } from "../db/regra-do-pacote.ts";

export class PacoteAdminError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  readonly details: unknown;
  constructor(code: string, message: string, httpStatus: number, details: unknown = null) {
    super(message);
    this.name = "PacoteAdminError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

export type PacoteAdmin = {
  id: string;
  empresaId: string;
  codigo: string;
  nome: string;
  descricao: string | null;
  duracaoMinutos: number | null;
  convidadosMinimos: number | null;
  convidadosMaximos: number | null;
  diasPermitidos: number[];
  ativo: boolean;
  vigente: boolean;
  arquivadoEm: string | null;
  revisaoAnteriorId: string | null;
  utilizado: boolean;
};

type Contexto = { empresaId: string; usuarioId: string; requestId: string; motivo?: string };

type ComposicaoRelacional = {
  adicionais: Array<{ adicionalId: string; modalidade: string; ativo: boolean }>;
  buffet: Array<{ categoriaId: string; modoItens: string; escolhasMin: number; escolhasMax: number; ativo: boolean }>;
  itens: Array<{ categoriaId: string; itemId: string }>;
};

const usado = `EXISTS (SELECT 1 FROM fechamentos f WHERE f.pacote_id = p.id)
  OR EXISTS (SELECT 1 FROM fechamento_pacote_snapshots s WHERE s.pacote_id = p.id)
  OR EXISTS (SELECT 1 FROM fechamento_revisoes r WHERE r.pacote_id = p.id)`;

function registrarMutacao(
  tx: DbExecutor,
  ctx: Contexto,
  acao: string,
  entidadeId: string,
  antes: unknown,
  depois: unknown,
  motivo: string,
) {
  return auditarMutacaoComercial(tx, {
    usuarioId: ctx.usuarioId,
    requestId: ctx.requestId,
    acao,
    entidadeTipo: "PACOTE",
    entidadeId,
    empresaId: ctx.empresaId,
    antes: antes && typeof antes === "object" ? antes as Record<string, unknown> : null,
    depois: depois && typeof depois === "object" ? depois as Record<string, unknown> : null,
    motivo,
  });
}

function recusar(code: string, message: string, status: number): never {
  throw new PacoteAdminError(code, message, status);
}

/**
 * Pareceres do Astra (25/10/2026, P2): na agenda por salão, nenhum caminho deixa um pacote "em todos os salões" —
 * editar, revisar (a sucessora herda os salões antes desta conferência), ativar e duplicar passam por aqui, venham da
 * tela, da IA, da importação ou das categorias. Desativar e arquivar não exigem. A recusa desfaz a transação.
 */
async function exigirSalaoNaAgendaPorSalao(tx: DbExecutor, empresaId: string, pacoteId: string) {
  if (await pacoteSemSalaoNaAgendaPorSalao(tx, empresaId, pacoteId)) recusar("DADOS_INVALIDOS", AVISO_SALAO_DO_PACOTE_ORIGEM, 409);
}

/**
 * Parecer do Astra (P2): limite único de duração (5 min a 23h59) em toda gravação de pacote — criação, duplicação,
 * edição, revisão e importação passam por aqui. Ausente continua permitido. Fotografias históricas não são tocadas.
 */
function exigirDuracaoValida(duracaoMinutos: number | null | undefined) {
  if (duracaoMinutos == null) return;
  if (duracaoAceita(duracaoMinutos) === null) {
    recusar("DURACAO_INVALIDA", `A duração do pacote (${duracaoMinutos} min) está fora do limite aceito (5 min a 23h59). Corrija a duração antes de salvar.`, 409);
  }
}

function map(row: Record<string, unknown>): PacoteAdmin {
  return {
    id: String(row.id),
    empresaId: String(row.empresa_id),
    codigo: String(row.codigo),
    nome: String(row.nome),
    descricao: row.descricao == null ? null : String(row.descricao),
    duracaoMinutos: row.duracao_minutos == null ? null : Number(row.duracao_minutos),
    convidadosMinimos: row.convidados_minimos == null ? null : Number(row.convidados_minimos),
    convidadosMaximos: row.convidados_maximos == null ? null : Number(row.convidados_maximos),
    diasPermitidos: Array.isArray(row.dias) ? (row.dias as unknown[]).map((dia) => Number(dia)) : [],
    ativo: Boolean(row.ativo),
    vigente: Boolean(row.vigente),
    arquivadoEm: row.arquivado_em == null ? null : String(row.arquivado_em),
    revisaoAnteriorId: row.revisao_anterior_id == null ? null : String(row.revisao_anterior_id),
    utilizado: Boolean(row.utilizado),
  };
}

async function buscar(tx: DbExecutor, empresaId: string, id: string, travar = false) {
  const result = await tx.query(
    `SELECT p.id, p.empresa_id, p.codigo, p.nome, p.descricao, p.duracao_minutos,
            p.convidados_minimos, p.convidados_maximos, p.ativo, p.vigente,
            p.arquivado_em, p.revisao_anterior_id, (${usado}) AS utilizado
       FROM pacotes p
      WHERE p.id = $1::uuid AND p.empresa_id = $2::uuid AND NOT ${sqlPacoteExcluido("p")}${travar ? " FOR UPDATE" : ""}`,
    [id, empresaId],
  );
  return result.rows[0] ? map(result.rows[0] as Record<string, unknown>) : null;
}

export async function listarPacotesAdmin(tx: DbExecutor, empresaId: string) {
  const result = await tx.query(
    `SELECT p.id, p.empresa_id, p.codigo, p.nome, p.descricao, p.duracao_minutos,
            p.convidados_minimos, p.convidados_maximos, p.ativo, p.vigente,
            p.arquivado_em, p.revisao_anterior_id, (${usado}) AS utilizado,
            COALESCE((
              SELECT array_agg(DISTINCT r.dia_semana ORDER BY r.dia_semana)
                FROM regras_disponibilidade_pacote r
               WHERE r.pacote_id = p.id
                 AND r.ativo
                 AND r.estado = 'DISPONIVEL'
                 AND r.vigencia_inicio <= CURRENT_DATE
                 AND (r.vigencia_fim IS NULL OR r.vigencia_fim >= CURRENT_DATE)
            ), ARRAY[]::smallint[]) AS dias
       FROM pacotes p
      WHERE p.${filtroEmpresa}
        AND (p.vigente OR p.arquivado_em IS DISTINCT FROM NULL)
      ORDER BY p.ordem_exibicao, p.codigo`,
    [empresaId],
  );
  return result.rows.map((row) => map(row as Record<string, unknown>));
}

export async function consultarPacoteAdmin(tx: DbExecutor, empresaId: string, id: string) {
  return buscar(tx, empresaId, id);
}

export async function historicoPacoteAdmin(tx: DbExecutor, empresaId: string, id: string) {
  const atual = await buscar(tx, empresaId, id);
  if (!atual) recusar("NAO_ENCONTRADO", "Pacote não encontrado nesta empresa.", 404);
  const result = await tx.query(
    `SELECT p.id, p.empresa_id, p.codigo, p.nome, p.descricao, p.duracao_minutos,
            p.convidados_minimos, p.convidados_maximos, p.ativo, p.vigente,
            p.arquivado_em, p.revisao_anterior_id, (${usado}) AS utilizado
       FROM pacotes p
      WHERE p.${filtroEmpresa} AND p.codigo = $2
      ORDER BY p.criado_em, p.id`,
    [empresaId, atual.codigo],
  );
  return result.rows.map((row) => map(row as Record<string, unknown>));
}

async function empresaExiste(tx: DbExecutor, empresaId: string) {
  const result = await tx.query(`SELECT id FROM empresas WHERE id = $1::uuid`, [empresaId]);
  if (!result.rows[0]) recusar("NAO_ENCONTRADO", "Empresa não encontrada.", 404);
}

export async function criarPacoteAdmin(
  tx: DbExecutor,
  input: {
    empresaId: string;
    codigo?: string;
    nome: string;
    descricao: string | null;
    duracaoMinutos: number | null;
    convidadosMinimos?: number | null;
    convidadosMaximos?: number | null;
  },
  ctx: Contexto,
) {
  if (input.empresaId !== ctx.empresaId) recusar("EMPRESA_DIVERGENTE", "O pacote não pode ser criado em outra empresa.", 403);
  exigirDuracaoValida(input.duracaoMinutos);
  await empresaExiste(tx, ctx.empresaId);
  // Código técnico só nasce aqui. Revisões continuam usando o código original.
  // O índice (empresa_id, codigo) WHERE vigente garante a unicidade no banco.
  const cadastro = { ...input, codigo: input.codigo ?? `P_${randomUUID().replaceAll('-', '').toUpperCase()}` };
  const result = await tx.query(
    `INSERT INTO pacotes (
       empresa_id, codigo, nome, descricao, duracao_minutos, convidados_minimos, convidados_maximos,
       ordem_exibicao, ativo, vigente
     ) VALUES (
       $1::uuid, $2, $3, $4, $5, $6, $7,
       (SELECT COALESCE(MAX(ordem_exibicao), 0) + 1 FROM pacotes WHERE empresa_id = $1::uuid),
       true, true
     ) RETURNING id`,
    [ctx.empresaId, cadastro.codigo, input.nome, input.descricao, input.duracaoMinutos, input.convidadosMinimos ?? null, input.convidadosMaximos ?? null],
  );
  const id = String((result.rows[0] as { id: string }).id);
  await registrarMutacao(tx, ctx, "PACOTE_CRIADO", id, null, cadastro, ctx.motivo ?? "Criação administrativa");
  return (await buscar(tx, ctx.empresaId, id))!;
}

export async function duplicarPacoteAdmin(tx: DbExecutor, origemId: string, codigo: string | undefined, ctx: Contexto) {
  const origem = await buscar(tx, ctx.empresaId, origemId, true);
  if (!origem) recusar("NAO_ENCONTRADO", "Pacote não encontrado nesta empresa.", 404);
  const criado = await criarPacoteAdmin(tx, {
    empresaId: ctx.empresaId,
    codigo,
    nome: nomeCopia(origem.nome),
    descricao: origem.descricao,
    duracaoMinutos: origem.duracaoMinutos,
    convidadosMinimos: origem.convidadosMinimos,
    convidadosMaximos: origem.convidadosMaximos,
  }, ctx);
  await clonarAgregadoPacote(tx, origem.id, criado.id);
  await exigirSalaoNaAgendaPorSalao(tx, ctx.empresaId, criado.id);
  return (await buscar(tx, ctx.empresaId, criado.id))!;
}

function nomeCopia(nome: string) {
  const sufixo = " Cópia";
  const base = nome.trim();
  if (base.length + sufixo.length <= 160) return `${base}${sufixo}`;
  return `${base.slice(0, 160 - sufixo.length).trimEnd()}${sufixo}`;
}

export async function editarPacoteNaoUtilizado(
  tx: DbExecutor,
  id: string,
  input: {
    nome: string;
    descricao: string | null;
    duracaoMinutos: number | null;
    convidadosMinimos?: number | null;
    convidadosMaximos?: number | null;
  },
  ctx: Contexto,
) {
  const atual = await buscar(tx, ctx.empresaId, id, true);
  if (!atual) recusar("NAO_ENCONTRADO", "Pacote não encontrado nesta empresa.", 404);
  if (atual.utilizado) recusar("REVISAO_UTILIZADA", "Pacote utilizado. A mudança futura cria uma revisão.", 409);
  exigirDuracaoValida(input.duracaoMinutos);
  if (atual.arquivadoEm) recusar("ARQUIVADO", "Pacote arquivado não é editado por esta ação.", 409);
  const convidadosMinimos = input.convidadosMinimos === undefined ? atual.convidadosMinimos : input.convidadosMinimos;
  const convidadosMaximos = input.convidadosMaximos === undefined ? atual.convidadosMaximos : input.convidadosMaximos;
  const result = await tx.query(
    `UPDATE pacotes
        SET nome = $3, descricao = $4, duracao_minutos = $5, convidados_minimos = $6, convidados_maximos = $7
      WHERE id = $1::uuid AND empresa_id = $2::uuid AND vigente AND arquivado_em IS NULL
      RETURNING id`,
    [id, ctx.empresaId, input.nome, input.descricao, input.duracaoMinutos, convidadosMinimos, convidadosMaximos],
  );
  if (result.rowCount !== 1) recusar("CONFLITO", "A revisão vigente mudou durante a edição.", 409);
  await exigirSalaoNaAgendaPorSalao(tx, ctx.empresaId, id);
  await registrarMutacao(tx, ctx, "PACOTE_EDITADO", id, atual, input, ctx.motivo ?? "Edição administrativa");
  return (await buscar(tx, ctx.empresaId, id))!;
}

/**
 * Passo interno da revisão, SEM a guarda do salão (agenda com um salão, 25/10/2026): quem chamar precisa conferir o
 * salão da sucessora antes do COMMIT — criarRevisaoPacoteAdmin confere antes de promover; salvarPacoteComercial confere
 * em definirSaloesPacote. Consumidor novo: use criarRevisaoPacoteAdmin.
 */
export async function inserirRevisaoPacoteAdmin(
  tx: DbExecutor,
  id: string,
  input: {
    nome: string;
    descricao: string | null;
    duracaoMinutos: number | null;
    convidadosMinimos?: number | null;
    convidadosMaximos?: number | null;
  },
  ctx: Contexto,
  opcoes?: { preservarSituacao?: boolean },
) {
  if (!ctx.motivo || ctx.motivo.trim().length < 3) recusar("DADOS_INVALIDOS", "A nova revisão exige um motivo.", 409);
  exigirDuracaoValida(input.duracaoMinutos);
  const atual = await buscar(tx, ctx.empresaId, id, true);
  if (!atual) recusar("NAO_ENCONTRADO", "Pacote não encontrado nesta empresa.", 404);
  if (!atual.vigente) recusar("CONFLITO", "A revisão informada não é a vigente.", 409);
  if (!atual.utilizado) recusar("REVISAO_LIVRE", "A revisão ainda não utilizada pode ser editada.", 409);
  // Padrão da tela: a revisão nasce ativa. `preservarSituacao` (Human Gate da IA) mantém a situação da
  // revisão de origem, para nenhuma ativação acontecer fora do que o preview mostrou.
  const ativo = opcoes?.preservarSituacao ? atual.ativo : true;
  const criada = await tx.query(
    `INSERT INTO pacotes (
       empresa_id, codigo, nome, descricao, duracao_minutos, convidados_minimos, convidados_maximos,
       ordem_exibicao, ativo, vigente, revisao_anterior_id
     ) VALUES (
       $1::uuid, $2, $3, $4, $5, $6, $7,
       (SELECT ordem_exibicao FROM pacotes WHERE id = $8::uuid),
       $9::boolean, false, $8::uuid
     ) RETURNING id`,
    [
      ctx.empresaId,
      atual.codigo,
      input.nome,
      input.descricao,
      input.duracaoMinutos,
      input.convidadosMinimos === undefined ? atual.convidadosMinimos : input.convidadosMinimos,
      input.convidadosMaximos === undefined ? atual.convidadosMaximos : input.convidadosMaximos,
      id,
      ativo,
    ],
  );
  const novaId = String((criada.rows[0] as { id: string }).id);
  await clonarAgregadoPacote(tx, id, novaId);
  return { origem: atual, novaId };
}

/** Passo interno da revisão, SEM a guarda do salão: mesmo contrato de inserirRevisaoPacoteAdmin (conferir antes do COMMIT). */
export async function promoverRevisaoPacoteAdmin(
  tx: DbExecutor,
  id: string,
  novaId: string,
  input: {
    nome: string;
    descricao: string | null;
    duracaoMinutos: number | null;
    convidadosMinimos?: number | null;
    convidadosMaximos?: number | null;
  },
  ctx: Contexto,
  opcoes?: { silenciarAuditoria?: boolean; origem?: PacoteAdmin },
) {
  exigirDuracaoValida(input.duracaoMinutos);
  const atual = opcoes?.origem ?? await buscar(tx, ctx.empresaId, id, true);
  if (!atual) recusar("NAO_ENCONTRADO", "Pacote não encontrado nesta empresa.", 404);
  const retirada = await tx.query(
    `UPDATE pacotes SET vigente = false
      WHERE id = $1::uuid AND empresa_id = $2::uuid AND vigente
      RETURNING id`,
    [id, ctx.empresaId],
  );
  if (retirada.rowCount !== 1) recusar("CONFLITO", "A revisão vigente mudou durante a correção.", 409);
  const promovida = await tx.query(
    `UPDATE pacotes SET vigente = true
      WHERE id = $1::uuid AND empresa_id = $2::uuid AND NOT vigente
      RETURNING id`,
    [novaId, ctx.empresaId],
  );
  if (promovida.rowCount !== 1) recusar("CONFLITO", "A revisão vigente mudou durante a correção.", 409);
  if (!opcoes?.silenciarAuditoria) {
    const motivo = ctx.motivo?.trim() ?? "";
    if (motivo.length < 3) recusar("DADOS_INVALIDOS", "A nova revisão exige um motivo.", 409);
    await registrarMutacao(tx, ctx, "PACOTE_REVISADO", novaId, atual, { ...input, revisaoAnteriorId: id }, motivo);
  }
  return (await buscar(tx, ctx.empresaId, novaId))!;
}

export async function criarRevisaoPacoteAdmin(
  tx: DbExecutor,
  id: string,
  input: {
    nome: string;
    descricao: string | null;
    duracaoMinutos: number | null;
    convidadosMinimos?: number | null;
    convidadosMaximos?: number | null;
  },
  ctx: Contexto,
  opcoes?: { silenciarAuditoria?: boolean; preservarSituacao?: boolean },
) {
  const criada = await inserirRevisaoPacoteAdmin(tx, id, input, ctx, { preservarSituacao: opcoes?.preservarSituacao });
  await preservarPrecosDaRevisao(tx, ctx, id, criada.novaId);
  await exigirSalaoNaAgendaPorSalao(tx, ctx.empresaId, criada.novaId);
  return promoverRevisaoPacoteAdmin(tx, id, criada.novaId, input, ctx, { ...opcoes, origem: criada.origem });
}

async function precosCorrentes(tx: DbExecutor, empresaId: string, pacoteId: string) {
  const result = await tx.query<{ n: number }>(
    `SELECT count(*)::int AS n
       FROM precos_pacote pp
       JOIN tabelas_preco t ON t.id = pp.tabela_preco_id
      WHERE pp.pacote_id = $2::uuid
        AND pp.ativo
        AND t.empresa_id = $1::uuid
        AND t.publicada_em IS NOT NULL
        AND t.substituida_em IS NULL
        AND t.vigencia_inicio <= CURRENT_DATE
        AND (t.vigencia_fim IS NULL OR t.vigencia_fim >= CURRENT_DATE)`,
    [empresaId, pacoteId],
  );
  return Number(result.rows[0]?.n ?? 0);
}

const PRECO_NAO_PRESERVADO = "Não foi possível preservar o preço atual deste pacote. Nenhuma alteração foi salva.";

/** A revisão nova só fica vigente depois de receber um preço comercial válido. */
async function preservarPrecosDaRevisao(tx: DbExecutor, ctx: Contexto, origemId: string, novaId: string) {
  const antes = await precosCorrentes(tx, ctx.empresaId, origemId);
  const { copiarPrecosPacote } = await import("./pacote-precos.ts");
  await copiarPrecosPacote(tx, ctx.empresaId, origemId, novaId, ctx);
  const depois = await precosCorrentes(tx, ctx.empresaId, novaId);
  if (depois < 1 || (antes > 0 && depois !== antes)) {
    recusar("PRECO_INCOMPLETO", PRECO_NAO_PRESERVADO, 409);
  }
}

/** A revisão clona composição, buffet, desconto e disponibilidade. O preço corrente é copiado à parte. */
async function clonarAgregadoPacote(tx: DbExecutor, origemId: string, novaId: string) {
  await tx.query(
    `INSERT INTO pacote_adicionais (pacote_id, adicional_id, modalidade, ativo)
     SELECT $1::uuid, adicional_id, modalidade, ativo
       FROM pacote_adicionais
      WHERE pacote_id = $2::uuid`,
    [novaId, origemId],
  );
  await tx.query(
    `INSERT INTO pacote_buffet_categorias (pacote_id, categoria_id, modo_itens, escolhas_min, escolhas_max, ativo)
     SELECT $1::uuid, categoria_id, modo_itens, escolhas_min, escolhas_max, ativo
       FROM pacote_buffet_categorias
      WHERE pacote_id = $2::uuid`,
    [novaId, origemId],
  );
  await tx.query(
    `INSERT INTO pacote_buffet_itens (pacote_id, categoria_id, item_id)
     SELECT $1::uuid, categoria_id, item_id
       FROM pacote_buffet_itens
      WHERE pacote_id = $2::uuid`,
    [novaId, origemId],
  );
  const especificos = await tx.query<{ ok: boolean }>(
    `SELECT to_regclass('public.pacote_itens_especificos') IS NOT NULL AS ok`,
  );
  if (especificos.rows[0]?.ok) {
    await tx.query(
      `INSERT INTO pacote_itens_especificos (pacote_id, item_id)
       SELECT $1::uuid, item_id FROM pacote_itens_especificos WHERE pacote_id = $2::uuid`,
      [novaId, origemId],
    );
  }
  // Parecer do Astra (25/10/2026, P2): duplicar ou revisar não pode soltar o pacote do salão (vazio = todos os salões).
  const saloes = await tx.query<{ ok: boolean }>(`SELECT to_regclass('public.pacote_saloes') IS NOT NULL AS ok`);
  if (saloes.rows[0]?.ok) {
    await tx.query(
      `INSERT INTO pacote_saloes (pacote_id, salao_id) SELECT $1::uuid, salao_id FROM pacote_saloes WHERE pacote_id = $2::uuid`,
      [novaId, origemId],
    );
  }
  await tx.query(
    `INSERT INTO regras_desconto_pacote (
       pacote_id, dia_semana, configuracao_agenda_id, percentual, base_calculo, codigo, titulo,
       prioridade, vigencia_inicio, vigencia_fim, ativo, observacoes
     )
     SELECT $1::uuid, dia_semana, configuracao_agenda_id, percentual, base_calculo, codigo, titulo,
            prioridade, vigencia_inicio, vigencia_fim, ativo, observacoes
       FROM regras_desconto_pacote
      WHERE pacote_id = $2::uuid`,
    [novaId, origemId],
  );
  await tx.query(
    `INSERT INTO regras_disponibilidade_pacote (
       pacote_id, dia_semana, configuracao_agenda_id, estado,
       vigencia_inicio, vigencia_fim, ativo, observacoes
     )
     SELECT $1::uuid, dia_semana, configuracao_agenda_id, estado,
            vigencia_inicio, vigencia_fim, ativo, observacoes
       FROM regras_disponibilidade_pacote
      WHERE pacote_id = $2::uuid`,
    [novaId, origemId],
  );
}

async function lerComposicao(tx: DbExecutor, pacoteId: string): Promise<ComposicaoRelacional> {
  const adicionais = await tx.query<{ adicional_id: string; modalidade: string; ativo: boolean }>(
    `SELECT adicional_id, modalidade, ativo
       FROM pacote_adicionais
      WHERE pacote_id = $1::uuid
      ORDER BY adicional_id`,
    [pacoteId],
  );
  const buffet = await tx.query<{ categoria_id: string; modo_itens: string; escolhas_min: number; escolhas_max: number; ativo: boolean }>(
    `SELECT categoria_id, modo_itens, escolhas_min, escolhas_max, ativo
       FROM pacote_buffet_categorias
      WHERE pacote_id = $1::uuid
      ORDER BY categoria_id`,
    [pacoteId],
  );
  const itens = await tx.query<{ categoria_id: string; item_id: string }>(
    `SELECT categoria_id, item_id
       FROM pacote_buffet_itens
      WHERE pacote_id = $1::uuid
      ORDER BY categoria_id, item_id`,
    [pacoteId],
  );
  return {
    adicionais: adicionais.rows.map((row) => ({ adicionalId: row.adicional_id, modalidade: row.modalidade, ativo: row.ativo })),
    buffet: buffet.rows.map((row) => ({
      categoriaId: row.categoria_id,
      modoItens: row.modo_itens,
      escolhasMin: Number(row.escolhas_min),
      escolhasMax: Number(row.escolhas_max),
      ativo: row.ativo,
    })),
    itens: itens.rows.map((row) => ({ categoriaId: row.categoria_id, itemId: row.item_id })),
  };
}

export async function alterarComposicaoPacoteAdmin(
  tx: DbExecutor,
  id: string,
  mudanca:
    | { tipo: "vinculo"; adicionalId: string; modalidade: "INCLUSO" | "EXTRA" | "INDISPONIVEL" }
    | { tipo: "buffet"; categoriaId: string; ativo: boolean; escolhasMin: number; escolhasMax: number },
  ctx: Contexto,
) {
  if (!ctx.motivo || ctx.motivo.trim().length < 3) recusar("DADOS_INVALIDOS", "A mudança de composição exige um motivo.", 409);
  const atual = await buscar(tx, ctx.empresaId, id, true);
  if (!atual) recusar("NAO_ENCONTRADO", "Pacote não encontrado nesta empresa.", 404);
  if (atual.arquivadoEm) recusar("ARQUIVADO", "Pacote arquivado não recebe composição por esta ação.", 409);
  if (mudanca.tipo === "buffet") {
    const erro = erroLimitesEscolhas(mudanca.escolhasMin, mudanca.escolhasMax);
    if (erro) recusar("LIMITE_BUFFET", erro, 409);
  }
  if (mudanca.tipo === "vinculo") {
    await exigirVinculoNaEmpresa(tx, ctx.empresaId, {
      sql: sqlPacoteAdicionalMesmaEmpresa(),
      params: [id, mudanca.adicionalId],
    });
  } else if (await catalogoBuffetPorEmpresa(tx)) {
    // 078: só categoria do catálogo da própria empresa (o gatilho do banco também recusa).
    const dona = await tx.query(`SELECT 1 FROM buffet_categorias WHERE id = $1::uuid AND empresa_id = $2::uuid`, [mudanca.categoriaId, ctx.empresaId]);
    if (!dona.rowCount) recusar("DADOS_INVALIDOS", "Escolha apenas categorias do buffet desta empresa.", 409);
  }
  const composicaoAntes = await lerComposicao(tx, id);
  const destino = atual.utilizado
    ? await criarRevisaoPacoteAdmin(tx, id, {
      nome: atual.nome,
      descricao: atual.descricao,
      duracaoMinutos: atual.duracaoMinutos,
      convidadosMinimos: atual.convidadosMinimos,
      convidadosMaximos: atual.convidadosMaximos,
    }, ctx, { silenciarAuditoria: true })
    : atual;
  if (mudanca.tipo === "vinculo") {
    await tx.query(
      `INSERT INTO pacote_adicionais (pacote_id, adicional_id, modalidade)
       VALUES ($1::uuid, $2::uuid, $3)
       ON CONFLICT (pacote_id, adicional_id) DO UPDATE SET modalidade = EXCLUDED.modalidade, ativo = true`,
      [destino.id, mudanca.adicionalId, mudanca.modalidade],
    );
  } else {
    await tx.query(
      `INSERT INTO pacote_buffet_categorias (pacote_id, categoria_id, modo_itens, escolhas_min, escolhas_max, ativo)
       VALUES (
         $1::uuid, $2::uuid,
         CASE WHEN EXISTS (
           SELECT 1 FROM pacote_buffet_itens
            WHERE pacote_id = $1::uuid AND categoria_id = $2::uuid
         ) THEN 'SELECIONADOS' ELSE 'TODOS_ATIVOS' END,
         $3, $4, $5
       )
       ON CONFLICT (pacote_id, categoria_id)
       DO UPDATE SET
         escolhas_min = EXCLUDED.escolhas_min,
         escolhas_max = EXCLUDED.escolhas_max,
         ativo = EXCLUDED.ativo,
         modo_itens = CASE
           WHEN pacote_buffet_categorias.modo_itens = 'SELECIONADOS'
            AND EXISTS (
              SELECT 1 FROM pacote_buffet_itens
               WHERE pacote_id = pacote_buffet_categorias.pacote_id
                 AND categoria_id = pacote_buffet_categorias.categoria_id
            )
           THEN 'SELECIONADOS'
           ELSE 'TODOS_ATIVOS'
         END`,
      [destino.id, mudanca.categoriaId, mudanca.escolhasMin, mudanca.escolhasMax, mudanca.ativo],
    );
  }
  const composicaoDepois = await lerComposicao(tx, destino.id);
  await registrarMutacao(tx, ctx, "PACOTE_COMPOSICAO", destino.id, composicaoAntes, composicaoDepois, ctx.motivo);
  return (await buscar(tx, ctx.empresaId, destino.id))!;
}

export async function alterarSituacaoPacoteAdmin(
  tx: DbExecutor,
  id: string,
  situacao: "ativar" | "desativar" | "arquivar",
  ctx: Contexto,
) {
  const atual = await buscar(tx, ctx.empresaId, id, true);
  if (!atual) recusar("NAO_ENCONTRADO", "Pacote não encontrado nesta empresa.", 404);
  if (atual.arquivadoEm && situacao !== "arquivar") {
    recusar("ARQUIVADO", "A restauração de um pacote arquivado não está disponível.", 409);
  }
  if (situacao === "ativar") await exigirSalaoNaAgendaPorSalao(tx, ctx.empresaId, id);
  const result = await tx.query(
    `UPDATE pacotes
        SET ativo = $3,
            vigente = CASE WHEN $4 THEN false ELSE vigente END,
            arquivado_em = CASE WHEN $4 THEN clock_timestamp() ELSE arquivado_em END
      WHERE id = $1::uuid AND empresa_id = $2::uuid
      RETURNING id`,
    [id, ctx.empresaId, situacao === "ativar", situacao === "arquivar"],
  );
  if (result.rowCount !== 1) recusar("CONFLITO", "A situação do pacote não foi alterada.", 409);
  await registrarMutacao(tx, ctx, "PACOTE_SITUACAO", id, atual, { situacao }, ctx.motivo ?? situacao);
  return (await buscar(tx, ctx.empresaId, id))!;
}

const TABELAS_DO_PROPRIO_PACOTE = new Set([
  "pacote_adicionais",
  "pacote_buffet_categorias",
  "pacote_buffet_itens",
  "regras_disponibilidade_pacote",
  "regras_desconto_pacote",
  "precos_pacote",
  "tabela_preco_escopos",
  "pacote_itens_especificos",
  "pacote_saloes",
]);

/**
 * 169 (M02-F1c.1): a regra de equipe é configuração do pacote e não impede apagar a revisão que a guarda. M02-F1c.4: ela
 * vale para todas as revisões; ao apagar uma revisão, a regra em vigor passa para a anterior, e a exclusão é recusada se
 * outra regra passaria a valer no lugar dela. Só sai junto a regra sem uso ou a do pacote sem revisão anterior. A exceção à
 * recusa de FK composta vale SÓ para esta FK conhecida, pelo nome (r2, P3-5 do Astra): outra FK composta em equipe_regras,
 * ou em qualquer tabela, continua bloqueando a exclusão.
 */
const FK_REGRA_EQUIPE = { tabela: "equipe_regras", nome: "kidmais169_regras_pacote_fk" } as const;
type VinculoPacote = { tabela: string; coluna: string; composto: boolean; nome: string };
const ehFkRegraEquipe = (v: VinculoPacote) => v.tabela === FK_REGRA_EQUIPE.tabela && v.nome === FK_REGRA_EQUIPE.nome;

/**
 * Sentinela do catálogo da 169 antes da auditoria e de qualquer DELETE (r2, P3-5 do Astra): ausente (nenhuma das quatro
 * tabelas, nem a proteção contra faixas sobrepostas, nem a FK) → exclusão como antes; completa (as quatro tabelas e a
 * proteção, pela MESMA verificação do serviço da regra, e a FK composta conhecida) → a regra sai junto; qualquer outro
 * estado → 409 sem apagar nada. r3 (P3 do Astra): sem o EXCLUDE kidmais169_faixas_sem_sobreposicao não é completa.
 */
async function estadoRegraEquipe(tx: DbExecutor, vinculos: VinculoPacote[]): Promise<"AUSENTE" | "COMPLETA"> {
  const catalogo = await catalogoRegra(tx);
  const fk = vinculos.some(ehFkRegraEquipe);
  if (catalogoAusente(catalogo) && !fk) return "AUSENTE";
  if (catalogoCompleto(catalogo) && fk) return "COMPLETA";
  recusar("EM_USO", "A regra de equipe deste banco está incompleta. O pacote não foi apagado.", 409);
}

function identificadorSql(nome: string) {
  if (!/^[a-z_][a-z0-9_]*$/.test(nome)) recusar("EM_USO", "Não foi possível conferir todos os vínculos deste pacote. Ele não foi apagado.", 409);
  return nome;
}

/** 151 instalada (propostas do fechamento negociado). Sem ela, as consultas abaixo nem são montadas. */
export async function propostasInstaladas(tx: DbExecutor) {
  const r = await tx.query<{ ok: boolean }>(`SELECT to_regclass('public.proposta_fechamento_versoes') IS NOT NULL AS ok`);
  return r.rows[0]?.ok === true;
}

const MENSAGEM_PROPOSTA_PACOTE ="Este pacote está numa proposta de fechamento negociado já publicada. A proposta guarda o pacote e o preço que mostrou ao cliente, então ele não pode ser apagado.";

const MENSAGEM_PRECO_EM_USO = "O preço deste pacote já foi usado em uma festa ou contrato. Ele não pode ser excluído, mas continua arquivado e não aparece para os clientes.";

const MENSAGEM_REGRA_EQUIPE_EM_VIGOR = "A regra de equipe em uso está neste pacote, e outra revisão dele guarda uma regra diferente. Apagar trocaria a equipe sugerida das festas, então ele continua guardado.";

function mensagemDeUso(tabela: string) {
  // 151: versão publicada de proposta (fechamento negociado por link) guarda pacote e linha de preço de referência.
  if (tabela.startsWith("proposta_fechamento")) return MENSAGEM_PROPOSTA_PACOTE;
  if (tabela.includes("fechamento") || tabela.includes("snapshot") || tabela.includes("festa") || tabela.includes("contrato")) {
    return "Este pacote já foi usado em uma festa ou contrato. Apagar removeria esse histórico, então ele continua guardado.";
  }
  if (tabela === "pacotes") return "Existe uma revisão ligada a este pacote. Ele continua guardado.";
  if (tabela.includes("preco") || tabela.includes("escopo")) {
    return MENSAGEM_PRECO_EM_USO;
  }
  return "Este pacote ainda está ligado a outros registros. Ele não pode ser apagado.";
}

export async function definirDisponibilidadePacoteAdmin(
  tx: DbExecutor,
  id: string,
  escolha: { disponibilidade: Array<{ dia: number; horarioId: string }> },
  ctx: Contexto,
) {
  const atual = await buscar(tx, ctx.empresaId, id, true);
  if (!atual) recusar("NAO_ENCONTRADO", "Pacote não encontrado nesta empresa.", 404);
  if (atual.arquivadoEm) recusar("ARQUIVADO", "Pacote arquivado não recebe disponibilidade por esta ação.", 409);
  const vistos = new Set<string>();
  const pares = escolha.disponibilidade.filter((par) => {
    if (!Number.isInteger(par.dia) || par.dia < 1 || par.dia > 7) {
      recusar("DADOS_INVALIDOS", "Escolha um dia da semana válido.", 409);
    }
    const chave = `${par.dia}:${par.horarioId}`;
    if (vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  });
  const paresDias = pares.map((par) => par.dia);
  const paresHorarios = pares.map((par) => par.horarioId);
  const horarios = [...new Set(paresHorarios)];
  if (horarios.length > 0) {
    // 062: turnos de outra empresa não valem; os modelos globais e os da própria empresa, sim. to_jsonb lê a coluna
    // quando ela existe (com a 062) e devolve nulo sem ela, com a mesma consulta antes e depois da migration.
    const existentes = await tx.query<{ id: string }>(
      `SELECT id FROM configuracao_agenda c WHERE ativo AND id = ANY($1::uuid[])
          AND (to_jsonb(c)->>'empresa_id' IS NULL OR to_jsonb(c)->>'empresa_id' = $2::text)`,
      [horarios, ctx.empresaId],
    );
    if (existentes.rows.length !== horarios.length) {
      recusar("DADOS_INVALIDOS", "Escolha apenas horários que o calendário já usa.", 409);
    }
  }
  // Só encerra o que a tela mostra: a regra de horário inativo (removido da Agenda ou o técnico do modo livre) fica como
  // está. Ela não vende nada enquanto o horário estiver inativo, e o modo livre volta com os pacotes que tinha.
  await tx.query(
    `UPDATE regras_disponibilidade_pacote r
        SET vigencia_fim = CURRENT_DATE - 1
      WHERE r.pacote_id = $1::uuid
        AND r.ativo
        AND (r.vigencia_fim IS NULL OR r.vigencia_fim >= CURRENT_DATE)
        AND r.vigencia_inicio < CURRENT_DATE
        AND EXISTS (SELECT 1 FROM configuracao_agenda c WHERE c.id = r.configuracao_agenda_id AND c.ativo)
        AND NOT EXISTS (
          SELECT 1 FROM unnest($2::smallint[], $3::uuid[]) AS e(dia, horario)
           WHERE e.dia = r.dia_semana AND e.horario = r.configuracao_agenda_id
        )`,
    [id, paresDias, paresHorarios],
  );
  await tx.query(
    `UPDATE regras_disponibilidade_pacote r
        SET ativo = false
      WHERE r.pacote_id = $1::uuid
        AND r.ativo
        AND r.vigencia_inicio >= CURRENT_DATE
        AND EXISTS (SELECT 1 FROM configuracao_agenda c WHERE c.id = r.configuracao_agenda_id AND c.ativo)
        AND NOT EXISTS (
          SELECT 1 FROM unnest($2::smallint[], $3::uuid[]) AS e(dia, horario)
           WHERE e.dia = r.dia_semana AND e.horario = r.configuracao_agenda_id
        )`,
    [id, paresDias, paresHorarios],
  );
  if (paresDias.length > 0) {
    // Par mantido: a regra DISPONIVEL aberta que já vale fica como está. O gatilho de vigência da 006 roda antes do
    // ON CONFLICT, então uma regra nova de hoje sobre ela seria recusada como sobreposta. As demais regras ativas do
    // par que alcançam hoje ou depois (outro estado, fim marcado, início futuro) saem da frente antes da regra nova.
    const mantida = `r.estado = 'DISPONIVEL' AND r.vigencia_inicio <= CURRENT_DATE AND r.vigencia_fim IS NULL`;
    await tx.query(
      `UPDATE regras_disponibilidade_pacote r
          SET vigencia_fim = CURRENT_DATE - 1
        WHERE r.pacote_id = $1::uuid
          AND r.ativo
          AND r.vigencia_inicio < CURRENT_DATE
          AND (r.vigencia_fim IS NULL OR r.vigencia_fim >= CURRENT_DATE)
          AND NOT (${mantida})
          AND EXISTS (
            SELECT 1 FROM unnest($2::smallint[], $3::uuid[]) AS e(dia, horario)
             WHERE e.dia = r.dia_semana AND e.horario = r.configuracao_agenda_id
          )`,
      [id, paresDias, paresHorarios],
    );
    await tx.query(
      `UPDATE regras_disponibilidade_pacote r
          SET ativo = false
        WHERE r.pacote_id = $1::uuid
          AND r.ativo
          AND r.vigencia_inicio >= CURRENT_DATE
          AND NOT (${mantida})
          AND EXISTS (
            SELECT 1 FROM unnest($2::smallint[], $3::uuid[]) AS e(dia, horario)
             WHERE e.dia = r.dia_semana AND e.horario = r.configuracao_agenda_id
          )`,
      [id, paresDias, paresHorarios],
    );
    await tx.query(
      `INSERT INTO regras_disponibilidade_pacote (
         pacote_id, dia_semana, configuracao_agenda_id, estado, vigencia_inicio, ativo
       )
       SELECT $1::uuid, e.dia, e.horario, 'DISPONIVEL', CURRENT_DATE, true
         FROM unnest($2::smallint[], $3::uuid[]) AS e(dia, horario)
        WHERE NOT EXISTS (
          SELECT 1 FROM regras_disponibilidade_pacote r
           WHERE r.pacote_id = $1::uuid
             AND r.ativo
             AND r.dia_semana = e.dia
             AND r.configuracao_agenda_id = e.horario
             AND ${mantida}
        )
       ON CONFLICT (pacote_id, dia_semana, configuracao_agenda_id, vigencia_inicio)
       DO UPDATE SET estado = 'DISPONIVEL', ativo = true, vigencia_fim = NULL`,
      [id, paresDias, paresHorarios],
    );
  }
  await registrarMutacao(tx, ctx, "PACOTE_DISPONIBILIDADE", id, atual, { disponibilidade: pares }, ctx.motivo ?? "PACOTE_EDITADO");
  return (await buscar(tx, ctx.empresaId, id))!;
}

export async function definirCategoriasPacoteAdmin(
  tx: DbExecutor,
  id: string,
  categorias: Array<{ categoriaId: string; escolhas: number; escolhasMin?: number }>,
  ctx: Contexto,
) {
  if (!ctx.motivo || ctx.motivo.trim().length < 3) recusar("DADOS_INVALIDOS", "A mudança de composição exige um motivo.", 409);
  const atual = await buscar(tx, ctx.empresaId, id, true);
  if (!atual) recusar("NAO_ENCONTRADO", "Pacote não encontrado nesta empresa.", 404);
  if (atual.arquivadoEm) recusar("ARQUIVADO", "Pacote arquivado não recebe composição por esta ação.", 409);
  for (const categoria of categorias) {
    const erro = erroLimitesEscolhas(categoria.escolhasMin ?? 0, categoria.escolhas);
    if (erro) recusar("LIMITE_BUFFET", erro, 409);
  }
  const ids = [...new Set(categorias.map((categoria) => categoria.categoriaId))];
  if (ids.length > 0) {
    // 078: só categorias do catálogo da própria empresa; antes dela, qualquer categoria cadastrada (catálogo global).
    const porEmpresa = await catalogoBuffetPorEmpresa(tx);
    const existentes = await tx.query<{ id: string }>(
      `SELECT id FROM buffet_categorias WHERE id = ANY($1::uuid[]) ${porEmpresa ? "AND empresa_id = $2::uuid" : ""}`,
      porEmpresa ? [ids, ctx.empresaId] : [ids],
    );
    if (existentes.rows.length !== ids.length) recusar("DADOS_INVALIDOS", "Escolha apenas categorias do buffet já cadastradas.", 409);
  }
  const destino = atual.utilizado
    ? await criarRevisaoPacoteAdmin(tx, id, {
      nome: atual.nome,
      descricao: atual.descricao,
      duracaoMinutos: atual.duracaoMinutos,
      convidadosMinimos: atual.convidadosMinimos,
      convidadosMaximos: atual.convidadosMaximos,
    }, ctx, { silenciarAuditoria: true })
    : atual;
  const antes = await lerComposicao(tx, destino.id);
  for (const categoria of categorias) {
    if (categoria.escolhasMin !== undefined) continue;
    const existente = antes.buffet.find(item => item.categoriaId === categoria.categoriaId);
    const erro = erroLimitesEscolhas(existente?.escolhasMin ?? 0, categoria.escolhas);
    if (erro) recusar("LIMITE_BUFFET", erro, 409);
  }
  await tx.query(
    `UPDATE pacote_buffet_categorias r
        SET ativo = false
      WHERE r.pacote_id = $1::uuid AND r.ativo
        AND NOT (r.categoria_id = ANY($2::uuid[]))
        AND EXISTS (SELECT 1 FROM buffet_categorias c WHERE c.id = r.categoria_id AND c.ativo)`,
    [destino.id, ids],
  );
  for (const categoria of categorias) {
    await tx.query(
      `INSERT INTO pacote_buffet_categorias (pacote_id, categoria_id, modo_itens, escolhas_min, escolhas_max, ativo)
       VALUES (
         $1::uuid, $2::uuid,
         CASE WHEN EXISTS (
           SELECT 1 FROM pacote_buffet_itens
            WHERE pacote_id = $1::uuid AND categoria_id = $2::uuid
         ) THEN 'SELECIONADOS' ELSE 'TODOS_ATIVOS' END,
         COALESCE($4::int, 0), $3, true
       )
       ON CONFLICT (pacote_id, categoria_id)
       DO UPDATE SET
         escolhas_min = COALESCE($4::int, pacote_buffet_categorias.escolhas_min),
         escolhas_max = EXCLUDED.escolhas_max,
         ativo = true`,
      [destino.id, categoria.categoriaId, categoria.escolhas, categoria.escolhasMin ?? null],
    );
  }
  const depois = await lerComposicao(tx, destino.id);
  await registrarMutacao(tx, ctx, "PACOTE_COMPOSICAO", destino.id, antes, depois, ctx.motivo);
  return (await buscar(tx, ctx.empresaId, destino.id))!;
}

/** `empresaId`: empresa comprovada; o pacote e os itens precisam ser dela (com a 078, itens do catálogo da empresa). */
export async function definirItensEspecificosPacoteAdmin(tx: DbExecutor, id: string, itemIds: string[], empresaId: string) {
  const pacote = await tx.query(`SELECT 1 FROM pacotes WHERE id = $1::uuid AND empresa_id = $2::uuid`, [id, empresaId]);
  if (!pacote.rowCount) recusar("NAO_ENCONTRADO", "Pacote não encontrado nesta empresa.", 404);
  const tabela = await tx.query<{ ok: boolean }>(
    `SELECT to_regclass('public.pacote_itens_especificos') IS NOT NULL AS ok`,
  );
  const ids = [...new Set(itemIds)];
  if (!tabela.rows[0]?.ok) {
    if (ids.length === 0) return;
    recusar("DADOS_INVALIDOS", "Não foi possível guardar os itens deste pacote. Nenhuma alteração foi salva.", 409);
  }
  if (ids.length > 0) {
    const porEmpresa = await catalogoBuffetPorEmpresa(tx);
    const existentes = await tx.query<{ id: string }>(
      `SELECT id FROM buffet_itens WHERE id = ANY($1::uuid[]) ${porEmpresa ? "AND empresa_id = $2::uuid" : ""}`,
      porEmpresa ? [ids, empresaId] : [ids],
    );
    if (existentes.rows.length !== ids.length) recusar("DADOS_INVALIDOS", "Escolha apenas itens do buffet já cadastrados.", 409);
  }
  await tx.query(
    `DELETE FROM pacote_itens_especificos WHERE pacote_id = $1::uuid AND NOT (item_id = ANY($2::uuid[]))`,
    [id, ids],
  );
  if (ids.length === 0) return;
  await tx.query(
    `INSERT INTO pacote_itens_especificos (pacote_id, item_id)
     SELECT $1::uuid, item_id FROM unnest($2::uuid[]) AS item_id
     ON CONFLICT (pacote_id, item_id) DO NOTHING`,
    [id, ids],
  );
}

/**
 * O que é só configuração do pacote. Sai nas duas formas de exclusão: um pacote fora de vista não pode continuar prendendo
 * item do buffet, adicional ou salão. Preço e escopo só saem de tabela ainda não publicada.
 */
async function apagarConfiguracaoDoPacote(tx: DbExecutor, id: string, vinculos: VinculoPacote[]) {
  await tx.query(
    `DELETE FROM tabela_preco_escopo_faixas f
      USING tabela_preco_escopos e, tabelas_preco t
      WHERE f.escopo_id = e.id
        AND e.pacote_id = $1::uuid
        AND t.id = e.tabela_preco_id AND t.publicada_em IS NULL`,
    [id],
  );
  await tx.query(`DELETE FROM tabela_preco_escopos e USING tabelas_preco t WHERE e.pacote_id = $1::uuid AND t.id = e.tabela_preco_id AND t.publicada_em IS NULL`, [id]);
  await tx.query(`DELETE FROM precos_pacote pp USING tabelas_preco t WHERE pp.pacote_id = $1::uuid AND t.id = pp.tabela_preco_id AND t.publicada_em IS NULL`, [id]);
  await tx.query(`DELETE FROM pacote_buffet_itens WHERE pacote_id = $1::uuid`, [id]);
  await tx.query(`DELETE FROM pacote_buffet_categorias WHERE pacote_id = $1::uuid`, [id]);
  await tx.query(`DELETE FROM pacote_adicionais WHERE pacote_id = $1::uuid`, [id]);
  await tx.query(`DELETE FROM regras_disponibilidade_pacote WHERE pacote_id = $1::uuid`, [id]);
  await tx.query(`DELETE FROM regras_desconto_pacote WHERE pacote_id = $1::uuid`, [id]);
  // Tolerantes a schema (050 e 093): só se a tabela existe, pelo catálogo já lido.
  const existe = (tabela: string) => vinculos.some((v) => v.tabela === tabela);
  if (existe("pacote_itens_especificos")) await tx.query(`DELETE FROM pacote_itens_especificos WHERE pacote_id = $1::uuid`, [id]);
  if (existe("pacote_saloes")) await tx.query(`DELETE FROM pacote_saloes WHERE pacote_id = $1::uuid`, [id]);
}

/**
 * Exclui pacote arquivado que nunca foi usado em festa, contrato ou proposta (D-EX-1). Sem preço publicado, a linha é apagada.
 * Com preço publicado, que o banco protege, o preço e a linha ficam guardados e o pacote some das telas (`sqlPacoteExcluido`).
 * Pacote usado continua bloqueado: esta função não apaga fechamento, snapshot, contrato, festa nem preço publicado.
 */
export async function excluirPacoteArquivadoAdmin(tx: DbExecutor, id: string, ctx: Contexto) {
  const atual = await buscar(tx, ctx.empresaId, id, true);
  if (!atual) recusar("NAO_ENCONTRADO", "Pacote não encontrado nesta empresa.", 404);
  if (!atual.arquivadoEm) recusar("NAO_ARQUIVADO", "Arquive o pacote antes de excluir.", 409);
  const vinculos = await tx.query<VinculoPacote>(
    `SELECT c.relname AS tabela, a.attname AS coluna, cardinality(fk.conkey) <> 1 AS composto, fk.conname AS nome
       FROM pg_constraint fk
       JOIN pg_class c ON c.oid = fk.conrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = fk.conkey[1]
      WHERE fk.contype = 'f'
        AND fk.confrelid = 'public.pacotes'::regclass
        AND n.nspname = 'public'`,
  );
  if (vinculos.rows.some((vinculo) => vinculo.composto && !ehFkRegraEquipe(vinculo))) {
    recusar("EM_USO", "Este pacote tem um vínculo que esta exclusão não consegue conferir. Ele não foi apagado.", 409);
  }
  for (const vinculo of vinculos.rows) {
    if (TABELAS_DO_PROPRIO_PACOTE.has(vinculo.tabela) || ehFkRegraEquipe(vinculo)) continue;
    const tabela = identificadorSql(vinculo.tabela);
    const coluna = identificadorSql(vinculo.coluna);
    const contagem = await tx.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${tabela} WHERE ${coluna} = $1::uuid`,
      [id],
    );
    if (Number(contagem.rows[0]?.n ?? 0) > 0) recusar("EM_USO", mensagemDeUso(tabela), 409);
  }
  const precoEmUso = await tx.query(
    `SELECT 1
       FROM precos_pacote pp
       JOIN tabelas_preco t ON t.id = pp.tabela_preco_id
      WHERE pp.pacote_id = $1::uuid
        AND (
          t.empresa_id IS DISTINCT FROM $2::uuid
          OR EXISTS (SELECT 1 FROM fechamentos f WHERE f.preco_pacote_id = pp.id)
          OR EXISTS (SELECT 1 FROM fechamento_pacote_snapshots s WHERE s.preco_pacote_id = pp.id)
          OR EXISTS (SELECT 1 FROM fechamento_revisoes r WHERE r.preco_pacote_id = pp.id)
        )
      LIMIT 1`,
    [id, ctx.empresaId],
  );
  if (precoEmUso.rows[0]) recusar("EM_USO", MENSAGEM_PRECO_EM_USO, 409);
  // 151 (tolerante a schema): linha de preço usada como referência de proposta publicada.
  if (await propostasInstaladas(tx)) {
    const precoEmProposta = await tx.query(
      `SELECT 1
         FROM precos_pacote pp
        WHERE pp.pacote_id = $1::uuid
          AND EXISTS (SELECT 1 FROM proposta_fechamento_versoes v WHERE v.preco_pacote_id = pp.id)
        LIMIT 1`,
      [id],
    );
    if (precoEmProposta.rows[0]) recusar("EM_USO", MENSAGEM_PROPOSTA_PACOTE, 409);
  }
  // D-EX-1: preço que já entrou numa tabela publicada não impede mais a exclusão. Ele fica guardado, e o pacote sai de vista.
  const publicado = await tx.query(
    `SELECT 1 FROM tabelas_preco t
      WHERE t.publicada_em IS NOT NULL
        AND (EXISTS (SELECT 1 FROM precos_pacote pp WHERE pp.tabela_preco_id = t.id AND pp.pacote_id = $1::uuid)
          OR EXISTS (SELECT 1 FROM tabela_preco_escopos e WHERE e.tabela_preco_id = t.id AND e.pacote_id = $1::uuid))
      LIMIT 1`,
    [id],
  );
  if (publicado.rows[0]) {
    await registrarMutacao(tx, ctx, "PACOTE_EXCLUIDO", id, atual, { precoPublicadoGuardado: true }, ctx.motivo ?? "PACOTE_EXCLUIDO");
    await apagarConfiguracaoDoPacote(tx, id, vinculos.rows);
    // A regra de equipe fica com a linha: a família de revisões não muda, então nenhuma festa troca de regra.
    const escondido = await tx.query(
      `UPDATE pacotes SET ativo = false, vigente = false, arquivado_em = NULL
        WHERE id = $1::uuid AND empresa_id = $2::uuid AND arquivado_em IS NOT NULL`,
      [id, ctx.empresaId],
    );
    if (escondido.rowCount !== 1) recusar("CONFLITO", "O pacote não foi excluído.", 409);
    return { id };
  }
  const regraEquipe = await estadoRegraEquipe(tx, vinculos.rows);
  // M02-F1c.4 r2 (P2-3 do Astra): decidido antes da auditoria e de qualquer remoção.
  const efeitoRegra = regraEquipe === "COMPLETA" && atual.revisaoAnteriorId
    ? await efeitoDeApagarRevisao(tx, ctx.empresaId, id, atual.revisaoAnteriorId)
    : "SEM_EFEITO";
  if (efeitoRegra === "TROCARIA") recusar("EM_USO", MENSAGEM_REGRA_EQUIPE_EM_VIGOR, 409);
  await registrarMutacao(tx, ctx, "PACOTE_EXCLUIDO", id, atual, null, ctx.motivo ?? "PACOTE_EXCLUIDO");
  await apagarConfiguracaoDoPacote(tx, id, vinculos.rows);
  if (regraEquipe === "COMPLETA") {
    // M02-F1c.4: a regra é do pacote e vale para todas as revisões. Apagar a última revisão (sem uso) não pode levar a regra das
    // festas contratadas nas anteriores: ela passa para a revisão anterior, que continua guardada, com o mesmo id e a mesma
    // revisão da regra. Uma regra que já não estava em vigor sai junto com a revisão apagada.
    if (efeitoRegra === "TRANSFERIR") {
      await tx.query(`UPDATE equipe_regras SET pacote_id = $3::uuid WHERE pacote_id = $1::uuid AND empresa_id = $2::uuid`,
        [id, ctx.empresaId, atual.revisaoAnteriorId]);
    }
    await tx.query(`DELETE FROM equipe_regra_faixa_funcoes WHERE empresa_id = $2::uuid AND regra_id IN (SELECT id FROM equipe_regras WHERE pacote_id = $1::uuid AND empresa_id = $2::uuid)`, [id, ctx.empresaId]);
    await tx.query(`DELETE FROM equipe_regra_faixas WHERE empresa_id = $2::uuid AND regra_id IN (SELECT id FROM equipe_regras WHERE pacote_id = $1::uuid AND empresa_id = $2::uuid)`, [id, ctx.empresaId]);
    await tx.query(`DELETE FROM equipe_regra_funcoes WHERE empresa_id = $2::uuid AND regra_id IN (SELECT id FROM equipe_regras WHERE pacote_id = $1::uuid AND empresa_id = $2::uuid)`, [id, ctx.empresaId]);
    await tx.query(`DELETE FROM equipe_regras WHERE pacote_id = $1::uuid AND empresa_id = $2::uuid`, [id, ctx.empresaId]);
  }
  const apagado = await tx.query(
    `DELETE FROM pacotes
      WHERE id = $1::uuid AND empresa_id = $2::uuid AND arquivado_em IS NOT NULL`,
    [id, ctx.empresaId],
  );
  if (apagado.rowCount !== 1) recusar("CONFLITO", "O pacote não foi apagado.", 409);
  return { id };
}
