import { PADRAO_CODIGO_DESCONTO_DATA } from "../descontos-dia.ts";
import type { DbExecutor } from "../../db/contracts.ts";
import { db } from "../../db/postgres.ts";
import { recusarCatalogoPublicoSemTenant } from "../autorizacao-tenant.ts";
import { centavosPorPontos } from "../modelo-preco.ts";
import { limitesPizzaParty } from "../pacotes-v1.ts";
import type {
  AdicionalComPrecoRecord,
  BuscarPrecoPacoteAplicavelInput,
  BuscarPrecosAdicionaisInput,
  BuscarRegraComercialInput,
  CategoriaHorario,
  ListarPacotesElegibilidadeInput,
  PacoteComElegibilidadeRecord,
  PacoteRecord,
  PrecoPacoteRecord,
  RegraCategoriaHorarioRecord,
  RegraDescontoPacoteRecord,
  RegraElegibilidadePacoteRecord,
  TabelaPrecoRecord,
  UnidadeCobrancaAdicional,
} from "./models";

function executor(custom?: DbExecutor) {
  return custom ?? db();
}

type PacoteRow = {
  id: string;
  codigo: string;
  nome: string;
  descricao: string | null;
  convidados_minimos: number | null;
  convidados_maximos: number | null;
  duracao_minutos: number | null;
  ordem_exibicao: number;
  ativo: boolean;
  empresa_id?: string | null;
};

type TabelaPrecoRow = {
  id: string;
  codigo: string;
  nome: string;
  vigencia_inicio: string;
  vigencia_fim: string | null;
  ativa: boolean;
};

type RegraCategoriaHorarioRow = {
  id: string;
  dia_semana: number;
  configuracao_agenda_id: string;
  categoria_horario: CategoriaHorario;
  vigencia_inicio: string;
  vigencia_fim: string | null;
};

type PrecoPacoteRow = {
  id: string;
  tabela_preco_id: string;
  pacote_id: string;
  convidados_min: number;
  convidados_max: number | null;
  tipo_calculo: "FIXO" | "POR_CONVIDADO" | "PONTO";
  valor: string | number;
  categoria_horario: "GERAL" | CategoriaHorario;
  observacoes: string | null;
};

type RegraElegibilidadeRow = {
  id: string;
  pacote_id: string;
  dia_semana: number;
  configuracao_agenda_id: string;
  estado: "DISPONIVEL" | "INDISPONIVEL" | "SOB_CONSULTA";
  vigencia_inicio: string;
  vigencia_fim: string | null;
  observacoes: string | null;
};

type PacoteElegibilidadeRow = PacoteRow & {
  elegibilidade: "DISPONIVEL" | "INDISPONIVEL" | "SOB_CONSULTA" | null;
  regra_elegibilidade_id: string | null;
};

type AdicionalComPrecoRow = {
  id: string;
  codigo: string;
  nome: string;
  descricao: string | null;
  categoria: string;
  unidade_cobranca: UnidadeCobrancaAdicional;
  ordem_exibicao: number;
  ativo: boolean;
  preco_id: string | null;
  tabela_preco_id: string | null;
  convidados_min: number | null;
  convidados_max: number | null;
  valor: string | number | null;
  preco_observacoes: string | null;
};

type RegraDescontoRow = {
  id: string;
  pacote_id: string;
  dia_semana: number;
  configuracao_agenda_id: string | null;
  percentual: string | number;
  base_calculo: "PACOTE";
  codigo: string;
  titulo: string | null;
  prioridade: number;
  vigencia_inicio: string;
  vigencia_fim: string | null;
  observacoes: string | null;
};

const pacoteColumns = `
  id,
  codigo,
  nome,
  descricao,
  convidados_minimos,
  convidados_maximos,
  duracao_minutos,
  ordem_exibicao,
  ativo,
  empresa_id
`;

function limitesConvidados(row: PacoteRow) {
  const minimo = row.convidados_minimos === null ? null : Number(row.convidados_minimos);
  const maximo = row.convidados_maximos === null ? null : Number(row.convidados_maximos);
  if (row.codigo !== "PIZZA_PARTY") return { minimo, maximo };
  const efetivo = limitesPizzaParty({ minimo, maximo });
  return row.convidados_minimos === null || row.convidados_maximos === null
    ? { minimo: efetivo.minimo, maximo: efetivo.maximo }
    : { minimo, maximo };
}

function mapPacote(row: PacoteRow): PacoteRecord {
  const convidados = limitesConvidados(row);
  return {
    id: row.id,
    codigo: row.codigo,
    nome: row.nome,
    descricao: row.descricao,
    convidadosMinimos: convidados.minimo,
    convidadosMaximos: convidados.maximo,
    duracaoMinutos:
      row.duracao_minutos === null ? null : Number(row.duracao_minutos),
    ordemExibicao: Number(row.ordem_exibicao),
    ativo: row.ativo,
    empresaId: row.empresa_id ?? null,
  };
}

function mapTabelaPreco(row: TabelaPrecoRow): TabelaPrecoRecord {
  return {
    id: row.id,
    codigo: row.codigo,
    nome: row.nome,
    vigenciaInicio: row.vigencia_inicio,
    vigenciaFim: row.vigencia_fim,
    ativa: row.ativa,
  };
}

function mapRegraCategoriaHorario(
  row: RegraCategoriaHorarioRow,
): RegraCategoriaHorarioRecord {
  return {
    id: row.id,
    diaSemana: Number(row.dia_semana),
    configuracaoAgendaId: row.configuracao_agenda_id,
    categoriaHorario: row.categoria_horario,
    vigenciaInicio: row.vigencia_inicio,
    vigenciaFim: row.vigencia_fim,
  };
}

function mapPrecoPacote(row: PrecoPacoteRow): PrecoPacoteRecord {
  return {
    id: row.id,
    tabelaPrecoId: row.tabela_preco_id,
    pacoteId: row.pacote_id,
    convidadosMin: Number(row.convidados_min),
    convidadosMax:
      row.convidados_max === null ? null : Number(row.convidados_max),
    tipoCalculo: row.tipo_calculo,
    valor: Number(row.valor),
    categoriaHorario: row.categoria_horario,
    observacoes: row.observacoes,
  };
}

function mapRegraElegibilidade(
  row: RegraElegibilidadeRow,
): RegraElegibilidadePacoteRecord {
  return {
    id: row.id,
    pacoteId: row.pacote_id,
    diaSemana: Number(row.dia_semana),
    configuracaoAgendaId: row.configuracao_agenda_id,
    estado: row.estado,
    vigenciaInicio: row.vigencia_inicio,
    vigenciaFim: row.vigencia_fim,
    observacoes: row.observacoes,
  };
}

function mapPacoteElegibilidade(
  row: PacoteElegibilidadeRow,
): PacoteComElegibilidadeRecord {
  return {
    ...mapPacote(row),
    elegibilidade: row.elegibilidade,
    regraElegibilidadeId: row.regra_elegibilidade_id,
  };
}

function mapAdicionalComPreco(row: AdicionalComPrecoRow): AdicionalComPrecoRecord {
  return {
    id: row.id,
    codigo: row.codigo,
    nome: row.nome,
    descricao: row.descricao,
    categoria: row.categoria,
    unidadeCobranca: row.unidade_cobranca,
    ordemExibicao: Number(row.ordem_exibicao),
    ativo: row.ativo,
    preco:
      row.preco_id && row.tabela_preco_id && row.convidados_min !== null && row.valor !== null
        ? {
            id: row.preco_id,
            tabelaPrecoId: row.tabela_preco_id,
            adicionalId: row.id,
            convidadosMin: Number(row.convidados_min),
            convidadosMax:
              row.convidados_max === null ? null : Number(row.convidados_max),
            valor: Number(row.valor),
            observacoes: row.preco_observacoes,
          }
        : null,
  };
}

function mapRegraDesconto(row: RegraDescontoRow): RegraDescontoPacoteRecord {
  return {
    id: row.id,
    pacoteId: row.pacote_id,
    diaSemana: Number(row.dia_semana),
    configuracaoAgendaId: row.configuracao_agenda_id,
    percentual: Number(row.percentual),
    baseCalculo: row.base_calculo,
    codigo: row.codigo,
    titulo: row.titulo,
    prioridade: Number(row.prioridade),
    vigenciaInicio: row.vigencia_inicio,
    vigenciaFim: row.vigencia_fim,
    observacoes: row.observacoes,
  };
}

export async function listarPacotesAtivos(
  customDb?: DbExecutor,
): Promise<PacoteRecord[]> {
  const result = await executor(customDb).query<PacoteRow>(
    `SELECT ${pacoteColumns}
       FROM pacotes
      WHERE ativo = true
      ORDER BY ordem_exibicao ASC, nome ASC`,
  );

  return result.rows.map(mapPacote);
}

export async function buscarPacoteAtivoPorId(
  pacoteId: string,
  customDb?: DbExecutor,
): Promise<PacoteRecord | null> {
  const result = await executor(customDb).query<PacoteRow>(
    `SELECT ${pacoteColumns}
       FROM pacotes
      WHERE id = $1::uuid
        AND ativo = true
      LIMIT 1`,
    [pacoteId],
  );

  return result.rows[0] ? mapPacote(result.rows[0]) : null;
}

export async function buscarPacoteAtivoPorCodigo(
  codigo: string,
  customDb?: DbExecutor,
): Promise<PacoteRecord | null> {
  void codigo;
  void customDb;
  recusarCatalogoPublicoSemTenant();
}

/**
 * Pacote VIGENTE e ativo da empresa COMPROVADA pelo Tenant Context, pelo código. Substitui, no Fechamento
 * administrativo, a busca pública por código (que continua recusada sem tenant). Nada aqui escolhe entre empresas:
 * outra empresa, legado sem empresa, arquivado, inativo ou mais de uma linha (ambiguidade) ⇒ null.
 */
export async function buscarPacoteVigenteDaEmpresaPorCodigo(
  empresaId: string,
  codigo: string,
  customDb: DbExecutor,
): Promise<PacoteRecord | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(empresaId)) recusarCatalogoPublicoSemTenant();
  const result = await customDb.query<PacoteRow>(
    `SELECT ${pacoteColumns}
       FROM pacotes
      WHERE empresa_id = $1::uuid
        AND codigo = $2
        AND vigente
        AND ativo
        AND arquivado_em IS NULL`,
    [empresaId, codigo],
  );
  return result.rows.length === 1 && String(result.rows[0].empresa_id ?? "").toLowerCase() === empresaId.toLowerCase() ? mapPacote(result.rows[0]) : null;
}

/**
 * Todos os pacotes contratáveis da empresa (vigentes, ativos, não arquivados), na ordem da tela de Pacotes — os
 * mesmos filtros de `buscarPacoteVigenteDaEmpresaPorCodigo`, para a lista e a busca por código nunca divergirem.
 * Inclui os criados por "Novo pacote" (código P_…).
 */
export async function listarPacotesContrataveisDaEmpresa(
  empresaId: string,
  customDb: DbExecutor,
): Promise<PacoteRecord[]> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(empresaId)) recusarCatalogoPublicoSemTenant();
  const result = await customDb.query<PacoteRow>(
    `SELECT ${pacoteColumns}
       FROM pacotes
      WHERE empresa_id = $1::uuid
        AND vigente
        AND ativo
        AND arquivado_em IS NULL
      ORDER BY ordem_exibicao, codigo`,
    [empresaId],
  );
  return result.rows
    .filter((row) => String(row.empresa_id ?? "").toLowerCase() === empresaId.toLowerCase())
    .map(mapPacote);
}

/**
 * Retorna a tabela ativa aplicável à data informada.
 * Caso futuramente exista mais de uma tabela ativa por erro/configuração,
 * a de vigência mais recente prevalece de forma determinística.
 */
async function tabelaPrecoTemEmpresa(db: DbExecutor) {
  const coluna = await db.query(
    `SELECT 1 AS ok
       FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'tabelas_preco'
        AND column_name = 'empresa_id'`,
  );
  return Boolean(coluna.rows[0]);
}

export async function buscarTabelaPrecoVigente(
  data: string,
  customDb?: DbExecutor,
): Promise<TabelaPrecoRecord | null> {
  const db = executor(customDb);
  const legado = await tabelaPrecoTemEmpresa(db);
  const result = await db.query<TabelaPrecoRow>(
    `SELECT
       id,
       codigo,
       nome,
       vigencia_inicio::text AS vigencia_inicio,
       vigencia_fim::text AS vigencia_fim,
       ativa
     FROM tabelas_preco
     WHERE ativa = true
       AND vigencia_inicio <= $1::date
       AND (vigencia_fim IS NULL OR vigencia_fim >= $1::date)
       ${legado ? "AND empresa_id IS NULL" : ""}
     ORDER BY vigencia_inicio DESC, criado_em DESC
     LIMIT 1`,
    [data],
  );

  return result.rows[0] ? mapTabelaPreco(result.rows[0]) : null;
}

export type TabelaPrecoEmpresa = TabelaPrecoRecord & { publicada: boolean };

/** Tabela publicada corrente da empresa que cobre a data. Mais de uma é ambíguo e o cálculo recusa. */
export async function listarTabelasPrecoDaEmpresa(
  empresaId: string,
  data: string,
  customDb?: DbExecutor,
): Promise<TabelaPrecoEmpresa[]> {
  const result = await executor(customDb).query<TabelaPrecoRow & { publicada: boolean }>(
    `SELECT
       id,
       codigo,
       nome,
       vigencia_inicio::text AS vigencia_inicio,
       vigencia_fim::text AS vigencia_fim,
       ativa,
       publicada_em IS NOT NULL AS publicada
     FROM tabelas_preco
     WHERE empresa_id = $1::uuid
       AND publicada_em IS NOT NULL
       AND substituida_em IS NULL
       AND vigencia_inicio <= $2::date
       AND (vigencia_fim IS NULL OR vigencia_fim >= $2::date)
     ORDER BY vigencia_inicio, criado_em`,
    [empresaId, data],
  );
  return result.rows.map((row) => ({ ...mapTabelaPreco(row), publicada: Boolean(row.publicada) }));
}

export async function buscarCategoriaHorarioAplicavel(
  data: string,
  configuracaoAgendaId: string,
  customDb?: DbExecutor,
): Promise<RegraCategoriaHorarioRecord | null> {
  const result = await executor(customDb).query<RegraCategoriaHorarioRow>(
    `SELECT
       id,
       dia_semana,
       configuracao_agenda_id,
       categoria_horario,
       vigencia_inicio::text AS vigencia_inicio,
       vigencia_fim::text AS vigencia_fim
     FROM regras_categoria_horario
     WHERE ativo = true
       AND dia_semana = EXTRACT(ISODOW FROM $1::date)::smallint
       AND configuracao_agenda_id = $2::uuid
       AND vigencia_inicio <= $1::date
       AND (vigencia_fim IS NULL OR vigencia_fim >= $1::date)
     ORDER BY vigencia_inicio DESC
     LIMIT 1`,
    [data, configuracaoAgendaId],
  );

  return result.rows[0] ? mapRegraCategoriaHorario(result.rows[0]) : null;
}

export async function buscarElegibilidadePacoteAplicavel(
  input: BuscarRegraComercialInput,
  customDb?: DbExecutor,
): Promise<RegraElegibilidadePacoteRecord | null> {
  const result = await executor(customDb).query<RegraElegibilidadeRow>(
    `SELECT
       id,
       pacote_id,
       dia_semana,
       configuracao_agenda_id,
       estado,
       vigencia_inicio::text AS vigencia_inicio,
       vigencia_fim::text AS vigencia_fim,
       observacoes
     FROM regras_disponibilidade_pacote
     WHERE ativo = true
       AND pacote_id = $1::uuid
       AND dia_semana = EXTRACT(ISODOW FROM $2::date)::smallint
       AND configuracao_agenda_id = $3::uuid
       AND vigencia_inicio <= $2::date
       AND (vigencia_fim IS NULL OR vigencia_fim >= $2::date)
     ORDER BY vigencia_inicio DESC
     LIMIT 1`,
    [input.pacoteId, input.data, input.configuracaoAgendaId],
  );

  return result.rows[0] ? mapRegraElegibilidade(result.rows[0]) : null;
}

/**
 * Lista os pacotes ativos já acompanhados do estado comercial para a data/turno.
 * `null` significa ausência de regra persistida e NÃO deve ser interpretado como
 * DISPONIVEL pelo Service.
 */
export async function listarPacotesAtivosComElegibilidade(
  input: ListarPacotesElegibilidadeInput,
  customDb?: DbExecutor,
): Promise<PacoteComElegibilidadeRecord[]> {
  const result = await executor(customDb).query<PacoteElegibilidadeRow>(
    `SELECT
       p.id,
       p.codigo,
       p.nome,
       p.descricao,
       p.convidados_minimos,
       p.convidados_maximos,
       p.duracao_minutos,
       p.ordem_exibicao,
       p.ativo,
       r.estado AS elegibilidade,
       r.id AS regra_elegibilidade_id
     FROM pacotes p
     LEFT JOIN LATERAL (
       SELECT regra.id, regra.estado
       FROM regras_disponibilidade_pacote regra
       WHERE regra.ativo = true
         AND regra.pacote_id = p.id
         AND regra.dia_semana = EXTRACT(ISODOW FROM $1::date)::smallint
         AND regra.configuracao_agenda_id = $2::uuid
         AND regra.vigencia_inicio <= $1::date
         AND (regra.vigencia_fim IS NULL OR regra.vigencia_fim >= $1::date)
       ORDER BY regra.vigencia_inicio DESC
       LIMIT 1
     ) r ON true
     WHERE p.ativo = true
       AND p.empresa_id IS NOT DISTINCT FROM $3::uuid
     ORDER BY p.ordem_exibicao ASC, p.nome ASC`,
    [input.data, input.configuracaoAgendaId, input.empresaId],
  );

  return result.rows.map(mapPacoteElegibilidade);
}

/**
 * Preço por quantidades cheias (092): com pontos na categoria (exata antes de GERAL), o valor de `convidados` sai
 * da diferença até o próximo ponto. A linha devolvida é a do ponto de baixo (âncora da fotografia), com o valor já
 * calculado e a faixa entre os dois pontos. null quando o pacote/categoria não tem pontos.
 */
async function precoPorPontos(input: BuscarPrecoPacoteAplicavelInput, customDb?: DbExecutor): Promise<PrecoPacoteRecord | null | undefined> {
  const result = await executor(customDb).query<PrecoPacoteRow>(
    `SELECT id, tabela_preco_id, pacote_id, convidados_min, convidados_max, tipo_calculo, valor, categoria_horario, observacoes
       FROM precos_pacote
      WHERE ativo = true
        AND tabela_preco_id = $1::uuid
        AND pacote_id = $2::uuid
        AND tipo_calculo = 'PONTO'
        AND categoria_horario IN ($3, 'GERAL')
      ORDER BY convidados_min`,
    [input.tabelaPrecoId, input.pacoteId, input.categoriaHorario],
  );
  if (result.rows.length === 0) return undefined;
  const exata = result.rows.filter((linha) => linha.categoria_horario === input.categoriaHorario);
  // A categoria vem antes do tipo de cálculo (parecer do Astra, P2): com pontos só em GERAL e preço próprio na
  // categoria exata (ex.: faixa FIXO NOBRE), vale o da categoria exata, pela consulta de faixas.
  if (exata.length === 0) {
    const propria = await executor(customDb).query<{ existe: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM precos_pacote WHERE ativo AND tabela_preco_id = $1::uuid AND pacote_id = $2::uuid
                        AND categoria_horario = $3 AND tipo_calculo <> 'PONTO') AS existe`,
      [input.tabelaPrecoId, input.pacoteId, input.categoriaHorario],
    );
    if (propria.rows[0]?.existe) return undefined;
  }
  const linhas = exata.length > 0 ? exata : result.rows.filter((linha) => linha.categoria_horario === "GERAL");
  const calculo = centavosPorPontos(
    linhas.map((linha) => ({ convidados: Number(linha.convidados_min), valor: Number(linha.valor).toFixed(2) })),
    input.convidados,
  );
  if (!calculo) return null;
  const ancora = linhas.find((linha) => Number(linha.convidados_min) === calculo.inferior.convidados);
  if (!ancora) return null;
  return {
    ...mapPrecoPacote(ancora),
    convidadosMin: calculo.inferior.convidados,
    convidadosMax: calculo.superior.convidados,
    valor: calculo.centavos / 100,
  };
}

/**
 * Resolve a faixa de preço do pacote. A categoria exata (PADRAO/NOBRE) tem
 * prioridade; GERAL é fallback apenas para pacotes sem variação de horário.
 * Pacotes com pontos (092) são calculados por precoPorPontos.
 */
export async function buscarPrecoPacoteAplicavel(
  input: BuscarPrecoPacoteAplicavelInput,
  customDb?: DbExecutor,
): Promise<PrecoPacoteRecord | null> {
  const porPontos = await precoPorPontos(input, customDb);
  if (porPontos !== undefined) return porPontos;
  const result = await executor(customDb).query<PrecoPacoteRow>(
    `SELECT
       id,
       tabela_preco_id,
       pacote_id,
       convidados_min,
       convidados_max,
       tipo_calculo,
       valor,
       categoria_horario,
       observacoes
     FROM precos_pacote
     WHERE ativo = true
       AND tabela_preco_id = $1::uuid
       AND pacote_id = $2::uuid
       AND convidados_min <= $3::smallint
       AND (convidados_max IS NULL OR convidados_max >= $3::smallint)
       AND categoria_horario IN ($4, 'GERAL')
     ORDER BY
       CASE WHEN categoria_horario = $4 THEN 0 ELSE 1 END,
       convidados_min DESC
     LIMIT 1`,
    [
      input.tabelaPrecoId,
      input.pacoteId,
      input.convidados,
      input.categoriaHorario,
    ],
  );

  return result.rows[0] ? mapPrecoPacote(result.rows[0]) : null;
}

/**
 * Retorna adicionais ativos e, quando existente, a faixa de preço aplicável ao
 * número de convidados. Sem preço aplicável, `preco` será null.
 * Só adicionais da empresa dona da tabela: o código é único por empresa, não no sistema.
 * Tabela inexistente não vira legado: o JOIN exige a tabela e não devolve nada sem ela.
 */
export async function listarAdicionaisAtivosComPreco(
  input: BuscarPrecosAdicionaisInput,
  customDb?: DbExecutor,
): Promise<AdicionalComPrecoRecord[]> {
  const codigos = input.codigos?.map((codigo) => codigo.trim().toUpperCase()) ?? [];

  const result = await executor(customDb).query<AdicionalComPrecoRow>(
    `SELECT
       a.id,
       a.codigo,
       a.nome,
       a.descricao,
       a.categoria,
       a.unidade_cobranca,
       a.ordem_exibicao,
       a.ativo,
       pa.id AS preco_id,
       pa.tabela_preco_id,
       pa.convidados_min,
       pa.convidados_max,
       pa.valor,
       pa.observacoes AS preco_observacoes
     FROM adicionais a
     JOIN tabelas_preco tabela
       ON tabela.id = $1::uuid
      AND a.empresa_id IS NOT DISTINCT FROM tabela.empresa_id
     LEFT JOIN LATERAL (
       SELECT preco.*
       FROM precos_adicional preco
       WHERE preco.ativo = true
         AND preco.tabela_preco_id = $1::uuid
         AND preco.adicional_id = a.id
         AND preco.convidados_min <= $2::smallint
         AND (preco.convidados_max IS NULL OR preco.convidados_max >= $2::smallint)
       ORDER BY preco.convidados_min DESC
       LIMIT 1
     ) pa ON true
     WHERE a.ativo = true
       AND (
         cardinality($3::text[]) = 0
         OR a.codigo = ANY($3::text[])
       )
     ORDER BY a.categoria ASC, a.ordem_exibicao ASC, a.nome ASC`,
    [input.tabelaPrecoId, input.convidados, codigos],
  );

  return result.rows.map(mapAdicionalComPreco);
}

/**
 * Retorna todas as regras de desconto válidas para o pacote/data.
 * Regras específicas do turno vêm antes das genéricas (configuração nula),
 * respeitando também a prioridade configurada.
 */
export async function listarDescontosPacoteAplicaveis(
  input: BuscarRegraComercialInput,
  customDb?: DbExecutor,
): Promise<RegraDescontoPacoteRecord[]> {
  const result = await executor(customDb).query<RegraDescontoRow>(
    `SELECT
       id,
       pacote_id,
       dia_semana,
       configuracao_agenda_id,
       percentual,
       base_calculo,
       codigo,
       titulo,
       prioridade,
       vigencia_inicio::text AS vigencia_inicio,
       vigencia_fim::text AS vigencia_fim,
       observacoes
     FROM regras_desconto_pacote
     WHERE ativo = true
       AND pacote_id = $1::uuid
       AND dia_semana = EXTRACT(ISODOW FROM $2::date)::smallint
       AND (
         configuracao_agenda_id = $3::uuid
         OR configuracao_agenda_id IS NULL
       )
       AND vigencia_inicio <= $2::date
       AND (vigencia_fim IS NULL OR vigencia_fim >= $2::date)
     ORDER BY
       CASE WHEN configuracao_agenda_id = $3::uuid THEN 0 ELSE 1 END,
       CASE WHEN codigo ~ $4 THEN 0 ELSE 1 END, -- desconto de uma data vence qualquer outra regra do horário
       prioridade ASC,
       vigencia_inicio DESC`,
    [input.pacoteId, input.data, input.configuracaoAgendaId, PADRAO_CODIGO_DESCONTO_DATA],
  );

  return result.rows.map(mapRegraDesconto);
}
