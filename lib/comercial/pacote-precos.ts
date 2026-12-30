import { randomUUID } from "node:crypto";
import type { DbExecutor } from "../db/contracts.ts";
import { auditarMutacaoComercial } from "./auditoria-comercial.ts";
import { faixasContiguas, gradesIguais, pontosDeFaixas, pontosDePorConvidado, validarFaixas, validarGrades, validarPontos, type CategoriaPreco, type FaixaFixa, type GradePreco, type PontoPreco } from "./modelo-preco.ts";
import { PacoteAdminError } from "./pacotes-admin.ts";
import { sqlPacoteExcluido } from "../db/pacote-excluido.ts";

type Contexto = { empresaId: string; usuarioId: string; requestId: string; motivo?: string };

export type LeituraFaixas = {
  editavel: boolean;
  faixas: FaixaFixa[];
  /** Preço por quantidades cheias (092). Vazio enquanto o pacote usa faixas. */
  pontos: PontoPreco[];
  /** Faixas antigas editáveis: o pacote cobra por elas até o buffet confirmar a conversão para quantidades cheias. */
  aConfirmar: boolean;
  /** Proposta de conversão, quando aConfirmar e os limites do pacote são conhecidos. */
  proposta?: PontoPreco[];
  /** Preço por convidado único (o mesmo em todo horário): a conversão parte de valor × convidados. */
  porConvidado?: { valor: string };
  aviso: string | null;
  /** As grades como estão na tabela (promocional, nobre, por convidado). */
  grades?: Array<{ categoria: string; porConvidado: boolean; faixas: FaixaFixa[] }>;
  /**
   * Só faixas de preço fixo: a tela edita as grades por horário, com { grades } (Felipe, 28/12/2026). `editavel` continua
   * dizendo se um preço ÚNICO para todo horário pode ser gravado (IA), que apagaria a diferença entre nobre e promocional.
   */
  porFaixa?: boolean;
};

const AVISO_HORARIO = "Este pacote tem preços diferentes conforme o horário. Altere cada horário na tela Pacotes.";
const AVISO_POR_CONVIDADO = "Este pacote cobra por convidado. A tela de faixas não altera esse cálculo.";
const PRECO_BLOQUEADO = "Não consegui aplicar o preço novo sem mudar o que já foi contratado. Nada foi salvo.";
const PRECO_MUDOU = "Os preços deste pacote mudaram depois que você abriu a tela. Abra o pacote de novo para ver os preços atuais. Nada foi salvo.";
const PRECO_NAO_SALVO = "Não foi possível guardar os preços. Nada foi salvo.";
const PRECO_NAO_PRESERVADO = "Não foi possível preservar o preço atual deste pacote. Nenhuma alteração foi salva.";

/** Pontos (092) ou faixas fixas (modelo anterior, ainda gravado pela ação de pacotes da IA). */
export type PrecosInformados = FaixaFixa[] | { pontos: PontoPreco[]; conversao?: boolean } | {
  grades: GradePreco[];
  /** O que a tela leu ao abrir: outra pessoa pode ter mudado um horário nesse meio-tempo, e a grade enviada o desfaria. */
  anteriores: GradePreco[];
};

function pontosIguais(atuais: PontoPreco[], anteriores: PontoPreco[]) {
  return atuais.length === anteriores.length
    && atuais.every((ponto, indice) => ponto.convidados === anteriores[indice]?.convidados && ponto.valor === anteriores[indice]?.valor);
}

type Prontos = { tipo: "FAIXAS"; faixas: FaixaFixa[] } | { tipo: "PONTOS"; pontos: PontoPreco[]; conversao: boolean } | { tipo: "GRADES"; grades: GradePreco[] };

function gradesDaLeitura(leitura: LeituraFaixas): GradePreco[] {
  return (leitura.grades ?? []).map((g) => ({ categoria: g.categoria as CategoriaPreco, faixas: g.faixas }));
}

/**
 * Grades por horário só trocam as grades que a tela leu (mesmo modelo, faixas e valores); preço único não entra em
 * pacote com preços por horário. Chamar com a tabela corrente travada.
 */
function exigirGravavel(precos: PrecosInformados, leitura: LeituraFaixas) {
  if (!Array.isArray(precos) && "grades" in precos) {
    if (!leitura.porFaixa || !gradesIguais(precos.anteriores, gradesDaLeitura(leitura))) recusar("PRECO_MUDOU", PRECO_MUDOU, 409);
  } else if (!leitura.editavel) recusar("PRECO_NAO_EDITAVEL", leitura.aviso ?? PRECO_BLOQUEADO, 409);
}

function prontosDe(precos: PrecosInformados, limites: { minimo: number; maximo: number }, leitura?: LeituraFaixas): Prontos {
  if (!Array.isArray(precos) && "grades" in precos) {
    return { tipo: "GRADES", grades: validarGrades(precos.grades, leitura ? gradesDaLeitura(leitura) : [], limites) };
  }
  if (Array.isArray(precos)) return { tipo: "FAIXAS", faixas: validarFaixas(precos, limites) };
  return { tipo: "PONTOS", pontos: validarPontos(precos.pontos, limites), conversao: Boolean(precos.conversao) };
}

function vazio(prontos: Prontos) {
  if (prontos.tipo === "GRADES") return prontos.grades.length === 0;
  return prontos.tipo === "FAIXAS" ? prontos.faixas.length === 0 : prontos.pontos.length === 0;
}

function iguais(prontos: Prontos, leitura: LeituraFaixas) {
  if (prontos.tipo === "GRADES") {
    const atuais = gradesDaLeitura(leitura);
    return prontos.grades.length === atuais.length
      && prontos.grades.every((g) => faixasIguais(g.faixas, atuais.find((a) => a.categoria === g.categoria)?.faixas ?? []));
  }
  if (!leitura.editavel) return false;
  if (prontos.tipo === "FAIXAS") return leitura.pontos.length === 0 && faixasIguais(prontos.faixas, leitura.faixas);
  return leitura.faixas.length === 0 && pontosIguais(prontos.pontos, leitura.pontos);
}

function faixasIguais(atuais: FaixaFixa[], anteriores: FaixaFixa[]) {
  if (atuais.length !== anteriores.length) return false;
  return atuais.every((faixa, indice) => {
    const anterior = anteriores[indice];
    return anterior
      && faixa.convidadosMin === anterior.convidadosMin
      && faixa.convidadosMax === anterior.convidadosMax
      && faixa.valor === anterior.valor;
  });
}

function recusar(code: string, message: string, status: number): never {
  throw new PacoteAdminError(code, message, status);
}

type LinhaPreco = {
  tabela_id: string;
  publicada: boolean;
  convidados_min: number;
  convidados_max: number | null;
  tipo_calculo: string;
  valor: string;
  categoria_horario: string;
};

async function linhasDaTabela(tx: DbExecutor, empresaId: string, pacoteId: string, tabelaId: string) {
  const result = await tx.query<LinhaPreco>(
    `SELECT t.id AS tabela_id, t.publicada_em IS NOT NULL AS publicada,
            pp.convidados_min, pp.convidados_max, pp.tipo_calculo, pp.valor::text AS valor, pp.categoria_horario
       FROM precos_pacote pp
       JOIN tabelas_preco t ON t.id = pp.tabela_preco_id
      WHERE pp.pacote_id = $1::uuid
        AND pp.ativo
        AND t.empresa_id = $2::uuid
        AND t.id = $3::uuid
      ORDER BY pp.categoria_horario, pp.convidados_min`,
    [pacoteId, empresaId, tabelaId],
  );
  return result.rows;
}

function gradesDe(linhas: LinhaPreco[]): NonNullable<LeituraFaixas["grades"]> {
  const grades: NonNullable<LeituraFaixas["grades"]> = [];
  for (const l of linhas) {
    let g = grades.find((x) => x.categoria === l.categoria_horario);
    if (!g) { g = { categoria: l.categoria_horario, porConvidado: l.tipo_calculo === "POR_CONVIDADO", faixas: [] }; grades.push(g); }
    g.faixas.push({ convidadosMin: Number(l.convidados_min), convidadosMax: l.convidados_max == null ? null : Number(l.convidados_max), valor: Number(l.valor).toFixed(2) });
  }
  return grades;
}

function naoEditavel(aviso: string, linhas: LinhaPreco[]): LeituraFaixas {
  return { editavel: false, faixas: [], pontos: [], aConfirmar: false, aviso, grades: gradesDe(linhas) };
}

type Limites = { minimo: number; maximo: number };

/**
 * Um valor por convidado, igual em todo horário: uma linha por categoria, todas com o mesmo valor
 * e cobrindo do mínimo ao máximo do pacote (sem isso a proposta inventaria preço para quantidades que a linha não cobria).
 */
function valorPorConvidadoUnico(linhas: LinhaPreco[], limites?: Limites) {
  if (!limites) return null;
  const categorias = new Set(linhas.map((linha) => linha.categoria_horario));
  const valores = new Set(linhas.map((linha) => Number(linha.valor).toFixed(2)));
  const cobre = linhas.every((linha) => Number(linha.convidados_min) <= limites.minimo
    && (linha.convidados_max == null || Number(linha.convidados_max) >= limites.maximo));
  // A proposta grava pontos GERAL: só converte se o preço já valia em todo horário (há linha GERAL, ou PADRAO e NOBRE).
  const todoHorario = categorias.has("GERAL") || (categorias.has("PADRAO") && categorias.has("NOBRE"));
  return cobre && todoHorario && categorias.size === linhas.length && valores.size === 1 ? [...valores][0]! : null;
}

export function classificar(linhas: LinhaPreco[], limites?: Limites): LeituraFaixas {
  if (linhas.length === 0) return { editavel: true, faixas: [], pontos: [], aConfirmar: false, aviso: null };
  if (linhas.every((linha) => linha.tipo_calculo === "POR_CONVIDADO")) {
    // Felipe, 07/12/2026: por convidado entra na mesma conversão das faixas antigas (proposta preenchida, a confirmar).
    const valor = valorPorConvidadoUnico(linhas, limites);
    if (valor) return { editavel: true, faixas: [], pontos: [], aConfirmar: true, porConvidado: { valor }, aviso: null };
    return naoEditavel(AVISO_POR_CONVIDADO, linhas);
  }
  if (linhas.some((linha) => linha.tipo_calculo === "POR_CONVIDADO")) return naoEditavel(AVISO_POR_CONVIDADO, linhas);
  if (linhas.every((linha) => linha.tipo_calculo === "PONTO")) {
    if (new Set(linhas.map((linha) => linha.categoria_horario)).size > 1) return naoEditavel(AVISO_HORARIO, linhas);
    const pontos = linhas
      .map((linha) => ({ convidados: Number(linha.convidados_min), valor: Number(linha.valor).toFixed(2) }))
      .sort((a, b) => a.convidados - b.convidados);
    return { editavel: true, faixas: [], pontos, aConfirmar: false, aviso: null };
  }
  if (linhas.some((linha) => linha.tipo_calculo !== "FIXO")) return naoEditavel(AVISO_HORARIO, linhas);
  const grupos = new Map<string, string>();
  for (const linha of linhas) {
    const chave = `${linha.convidados_min}:${linha.convidados_max ?? ""}:${linha.valor}`;
    const grupo = grupos.get(linha.categoria_horario) ?? "";
    grupos.set(linha.categoria_horario, `${grupo}|${chave}`);
  }
  const assinaturas = [...grupos.values()];
  // Preço só de um horário (nobre ou promocional sozinho): o preço único gravaria GERAL e passaria a valer no outro.
  const todoHorario = grupos.has("GERAL") || (grupos.has("PADRAO") && grupos.has("NOBRE"));
  if (new Set(assinaturas).size > 1 || !todoHorario) return { ...naoEditavel(AVISO_HORARIO, linhas), porFaixa: true };
  const categoria = linhas[0]?.categoria_horario;
  const faixas = linhas
    .filter((linha) => linha.categoria_horario === categoria)
    .map((linha) => ({
      convidadosMin: Number(linha.convidados_min),
      convidadosMax: linha.convidados_max == null ? null : Number(linha.convidados_max),
      valor: Number(linha.valor).toFixed(2),
    }));
  return { editavel: true, faixas, pontos: [], aConfirmar: true, aviso: null, grades: gradesDe(linhas), porFaixa: true };
}

const CORRENTE = `
  empresa_id = $1::uuid
  AND publicada_em IS NOT NULL
  AND substituida_em IS NULL
  AND vigencia_inicio <= CURRENT_DATE
  AND (vigencia_fim IS NULL OR vigencia_fim >= CURRENT_DATE)`;

async function tabelaDeHoje(tx: DbExecutor, empresaId: string) {
  const tabelas = await tx.query<{ id: string; publicada: boolean }>(
    `SELECT id, publicada_em IS NOT NULL AS publicada
       FROM tabelas_preco
      WHERE ${CORRENTE}
      ORDER BY vigencia_inicio, criado_em`,
    [empresaId],
  );
  if (tabelas.rows.length > 1) recusar("PRECO_AMBIGUO", "Há mais de um preço valendo ao mesmo tempo. Nada foi salvo.", 409);
  return tabelas.rows[0] ?? null;
}

export async function lerFaixasPacote(
  tx: DbExecutor,
  empresaId: string,
  pacoteId: string,
  limites?: { minimo: number; maximo: number },
): Promise<LeituraFaixas> {
  const tabela = await tabelaDeHoje(tx, empresaId);
  if (!tabela) return { editavel: true, faixas: [], pontos: [], aConfirmar: false, aviso: null };
  const leitura = classificar(await linhasDaTabela(tx, empresaId, pacoteId, tabela.id), limites);
  if (leitura.aConfirmar && limites) {
    leitura.proposta = leitura.porConvidado
      ? pontosDePorConvidado(leitura.porConvidado.valor, limites)
      : pontosDeFaixas(leitura.faixas, limites);
  }
  return leitura;
}

/**
 * Pacotes que só ficam editáveis depois de confirmar a conversão: os de preço por convidado. Os de faixas se editam
 * direto na tela (Felipe, 28/12/2026), então a conversão deles é opcional e não vira pendência.
 */
export async function pacotesComPrecoAConfirmar(tx: DbExecutor, empresaId: string): Promise<Set<string>> {
  const tabela = await tabelaDeHoje(tx, empresaId);
  if (!tabela) return new Set();
  const linhas = await tx.query<{ pacote_id: string; minimo: number | null; maximo: number | null }>(
    `SELECT pp.pacote_id::text AS pacote_id, p.convidados_minimos AS minimo, p.convidados_maximos AS maximo
       FROM precos_pacote pp
       JOIN pacotes p ON p.id = pp.pacote_id
      WHERE pp.tabela_preco_id = $1::uuid
        AND pp.ativo
        AND NOT ${sqlPacoteExcluido("p")}
      GROUP BY pp.pacote_id, p.convidados_minimos, p.convidados_maximos
     HAVING bool_and(pp.tipo_calculo = 'POR_CONVIDADO')`,
    [tabela.id],
  );
  const ids = new Set<string>();
  for (const linha of linhas.rows) {
    const limites = linha.minimo != null && linha.maximo != null ? { minimo: Number(linha.minimo), maximo: Number(linha.maximo) } : undefined;
    const leitura = classificar(await linhasDaTabela(tx, empresaId, linha.pacote_id, tabela.id), limites);
    if (leitura.aConfirmar) ids.add(linha.pacote_id);
  }
  return ids;
}

function codigoTabela() {
  return `PCOM_${randomUUID().replaceAll("-", "").slice(0, 24).toUpperCase()}`;
}

async function travarEmpresa(tx: DbExecutor, empresaId: string) {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext('kidmais-048-supersessao'))`);
  await tx.query(`SELECT kidmais_037_trava_publicacao($1::uuid)`, [empresaId]);
}

async function travarCorrente(tx: DbExecutor, empresaId: string) {
  const tabelas = await tx.query<{ id: string }>(
    `SELECT id
       FROM tabelas_preco
      WHERE ${CORRENTE}
      FOR UPDATE`,
    [empresaId],
  );
  if (tabelas.rows.length > 1) recusar("PRECO_AMBIGUO", "Há mais de um preço valendo ao mesmo tempo. Nada foi salvo.", 409);
  return tabelas.rows[0]?.id ?? null;
}

async function criarNaoPublicada(tx: DbExecutor, empresaId: string, origemId: string | null) {
  const criada = origemId
    ? await tx.query<{ id: string }>(
      `INSERT INTO tabelas_preco (empresa_id, codigo, nome, vigencia_inicio, vigencia_fim, ativa)
       SELECT $1::uuid, $2, $3, vigencia_inicio, vigencia_fim, false
         FROM tabelas_preco
        WHERE id = $4::uuid
          AND empresa_id = $1::uuid
          AND publicada_em IS NOT NULL
          AND substituida_em IS NULL
       RETURNING id`,
      [empresaId, codigoTabela(), "Preços dos pacotes", origemId],
    )
    : await tx.query<{ id: string }>(
      `INSERT INTO tabelas_preco (empresa_id, codigo, nome, vigencia_inicio, vigencia_fim, ativa)
       VALUES ($1::uuid, $2, $3, CURRENT_DATE, NULL, false)
       RETURNING id`,
      [empresaId, codigoTabela(), "Preços dos pacotes"],
    );
  return criada.rows[0]?.id ?? recusar("DADOS_INVALIDOS", PRECO_NAO_SALVO, 500);
}

/** Copia a tabela inteira, menos o pacote excluído: ele não é mais vendido e ninguém conseguiria corrigir o preço dele. */
async function copiarAgregado(tx: DbExecutor, empresaId: string, origemId: string, destinoId: string) {
  await tx.query(
    `INSERT INTO precos_pacote (
       tabela_preco_id, pacote_id, convidados_min, convidados_max, tipo_calculo, valor, categoria_horario, ativo
     )
     SELECT $1::uuid, pp.pacote_id, pp.convidados_min, pp.convidados_max, pp.tipo_calculo, pp.valor, pp.categoria_horario, pp.ativo
       FROM precos_pacote pp
       JOIN pacotes p ON p.id = pp.pacote_id
      WHERE pp.tabela_preco_id = $2::uuid
        AND pp.ativo
        AND p.empresa_id = $3::uuid
        AND NOT ${sqlPacoteExcluido("p")}`,
    [destinoId, origemId, empresaId],
  );
  await tx.query(
    `INSERT INTO precos_adicional (
       tabela_preco_id, adicional_id, convidados_min, convidados_max, valor, observacoes, ativo
     )
     SELECT $1::uuid, adicional_id, convidados_min, convidados_max, valor, observacoes, ativo
       FROM precos_adicional
      WHERE tabela_preco_id = $2::uuid
        AND ativo`,
    [destinoId, origemId],
  );
  await tx.query(
    `WITH copiados AS (
       INSERT INTO tabela_preco_escopos (
         tabela_preco_id, pacote_id, categoria_horario, cobertura_continua,
         limite_convidados_min, limite_convidados_max
       )
       SELECT $1::uuid, o.pacote_id, o.categoria_horario, o.cobertura_continua,
              o.limite_convidados_min, o.limite_convidados_max
         FROM tabela_preco_escopos o
         JOIN pacotes p ON p.id = o.pacote_id
        WHERE o.tabela_preco_id = $2::uuid
          AND NOT ${sqlPacoteExcluido("p")}
       RETURNING id, pacote_id, categoria_horario
     )
     INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max)
     SELECT c.id, f.convidados_min, f.convidados_max
       FROM copiados c
       JOIN tabela_preco_escopos e
         ON e.tabela_preco_id = $2::uuid
        AND e.pacote_id = c.pacote_id
        AND e.categoria_horario = c.categoria_horario
       JOIN tabela_preco_escopo_faixas f ON f.escopo_id = e.id`,
    [destinoId, origemId],
  );
}

/** Uma grade por categoria de horário; o preço único da empresa sem horários entra como GERAL. */
async function substituirGrades(
  tx: DbExecutor,
  tabelaId: string,
  pacoteId: string,
  grades: GradePreco[],
  limites: { minimo: number; maximo: number },
) {
  await tx.query(
    `DELETE FROM tabela_preco_escopo_faixas f
      USING tabela_preco_escopos e
      WHERE f.escopo_id = e.id
        AND e.tabela_preco_id = $1::uuid
        AND e.pacote_id = $2::uuid`,
    [tabelaId, pacoteId],
  );
  await tx.query(
    `DELETE FROM tabela_preco_escopos WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid`,
    [tabelaId, pacoteId],
  );
  await tx.query(
    `DELETE FROM precos_pacote WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid`,
    [tabelaId, pacoteId],
  );
  for (const { categoria, faixas } of grades) {
    if (faixas.length === 0) continue;
    for (const faixa of faixas) {
      await tx.query(
        `INSERT INTO precos_pacote (
           tabela_preco_id, pacote_id, convidados_min, convidados_max, tipo_calculo, valor, categoria_horario
         ) VALUES ($1::uuid, $2::uuid, $3, $4, 'FIXO', $5, $6)`,
        [tabelaId, pacoteId, faixa.convidadosMin, faixa.convidadosMax, faixa.valor, categoria],
      );
    }
    const escopo = await tx.query<{ id: string }>(
      `INSERT INTO tabela_preco_escopos (
         tabela_preco_id, pacote_id, categoria_horario, cobertura_continua,
         limite_convidados_min, limite_convidados_max
       ) VALUES ($1::uuid, $2::uuid, $4, $3, NULL, NULL)
       RETURNING id`,
      [tabelaId, pacoteId, faixasContiguas(faixas, limites), categoria],
    );
    const escopoId = escopo.rows[0]?.id ?? recusar("DADOS_INVALIDOS", PRECO_NAO_SALVO, 500);
    for (const faixa of faixas) {
      await tx.query(
        `INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max)
         VALUES ($1::uuid, $2, $3)`,
        [escopoId, faixa.convidadosMin, faixa.convidadosMax],
      );
    }
  }
}

async function substituirPontos(tx: DbExecutor, tabelaId: string, pacoteId: string, prontos: PontoPreco[]) {
  await tx.query(
    `DELETE FROM tabela_preco_escopo_faixas f
      USING tabela_preco_escopos e
      WHERE f.escopo_id = e.id
        AND e.tabela_preco_id = $1::uuid
        AND e.pacote_id = $2::uuid`,
    [tabelaId, pacoteId],
  );
  await tx.query(
    `DELETE FROM tabela_preco_escopos WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid`,
    [tabelaId, pacoteId],
  );
  await tx.query(
    `DELETE FROM precos_pacote WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid`,
    [tabelaId, pacoteId],
  );
  if (prontos.length === 0) return;
  for (const ponto of prontos) {
    await tx.query(
      `INSERT INTO precos_pacote (
         tabela_preco_id, pacote_id, convidados_min, convidados_max, tipo_calculo, valor, categoria_horario
       ) VALUES ($1::uuid, $2::uuid, $3, $3, 'PONTO', $4, 'GERAL')`,
      [tabelaId, pacoteId, ponto.convidados, ponto.valor],
    );
  }
  // Os pontos não são faixas contínuas: o escopo declara cada ponto, e o cálculo preenche o meio.
  const escopo = await tx.query<{ id: string }>(
    `INSERT INTO tabela_preco_escopos (
       tabela_preco_id, pacote_id, categoria_horario, cobertura_continua,
       limite_convidados_min, limite_convidados_max
     ) VALUES ($1::uuid, $2::uuid, 'GERAL', false, NULL, NULL)
     RETURNING id`,
    [tabelaId, pacoteId],
  );
  const escopoId = escopo.rows[0]?.id ?? recusar("DADOS_INVALIDOS", PRECO_NAO_SALVO, 500);
  for (const ponto of prontos) {
    await tx.query(
      `INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max)
       VALUES ($1::uuid, $2, $2)`,
      [escopoId, ponto.convidados],
    );
  }
}

async function substituirPrecos(
  tx: DbExecutor,
  tabelaId: string,
  pacoteId: string,
  prontos: Prontos,
  limites: { minimo: number; maximo: number },
) {
  if (prontos.tipo === "PONTOS") await substituirPontos(tx, tabelaId, pacoteId, prontos.pontos);
  else await substituirGrades(tx, tabelaId, pacoteId, prontos.tipo === "GRADES" ? prontos.grades : [{ categoria: "GERAL", faixas: prontos.faixas }], limites);
}

function depoisDe(prontos: Prontos) {
  if (prontos.tipo === "GRADES") return { grades: prontos.grades };
  return prontos.tipo === "PONTOS" ? { pontos: prontos.pontos } : { faixas: prontos.faixas };
}

function acaoDe(prontos: Prontos) {
  return prontos.tipo === "PONTOS" && prontos.conversao ? "PRECO_PACOTE_CONVERTIDO" : "PRECO_PACOTE_INCLUIDO";
}

/** Motivo legível de cada lacuna da tabela (047/092), para a pessoa saber o que corrigir. */
const MOTIVO_LACUNA: Record<string, string> = {
  ESCOPO_AUSENTE: "falta a cobertura de convidados declarada",
  COMBINACAO_SEM_FAIXA: "há uma categoria de horário sem preço",
  FAIXA_INVALIDA: "há uma faixa de convidados inválida",
  FAIXA_SOBREPOSTA: "há faixas de convidados sobrepostas",
  FAIXA_FORA_DO_LIMITE: "há preço fora do mínimo e do máximo de convidados do pacote",
  FAIXA_COM_BURACO: "há quantidades de convidados sem preço",
  FAIXA_SEM_PRECO: "há uma faixa sem preço",
  PRECO_FORA_DO_ESCOPO: "há preço fora da cobertura declarada",
  PONTO_MISTURADO: "o pacote mistura quantidades cheias com faixas",
  PONTO_SEM_EXTREMOS: "faltam os preços do mínimo ou do máximo de convidados",
  PONTO_DECRESCENTE: "um preço é menor que o da quantidade anterior",
};

/** Mensagem da recusa por lacuna: o pacote (nome) e o motivo, quando conhecidos; senão a genérica. */
export function mensagemLacuna(codigo: string, nomePacote: string | null) {
  const motivo = MOTIVO_LACUNA[codigo];
  return nomePacote && motivo
    ? `Não foi possível guardar os preços: no pacote ${nomePacote}, ${motivo}. Corrija esse pacote e tente de novo. Nada foi salvo.`
    : PRECO_NAO_SALVO;
}

async function validarCompleta(tx: DbExecutor, tabelaId: string) {
  const lacuna = await tx.query<{ codigo: string; detalhe: string | null }>(
    `SELECT codigo, detalhe FROM kidmais_047_lacunas_escopo($1::uuid) LIMIT 1`,
    [tabelaId],
  );
  const l = lacuna.rows[0];
  if (!l) return;
  // Navegador de 22/10 (P3): dizer qual pacote (pelo nome, quando houver) e o motivo, não só "nada foi salvo".
  const codigoPacote = l.detalhe?.split(" · ")[0] ?? null;
  const nome = codigoPacote ? (await tx.query<{ nome: string }>(
    `SELECT p.nome FROM pacotes p JOIN tabelas_preco t ON t.empresa_id = p.empresa_id
      WHERE t.id = $1::uuid AND p.codigo = $2 AND p.vigente LIMIT 1`,
    [tabelaId, codigoPacote],
  )).rows[0]?.nome ?? codigoPacote : null;
  recusar("PRECO_INCOMPLETO", mensagemLacuna(l.codigo, nome), 409);
}

async function ligarSupersessao(tx: DbExecutor, empresaId: string, anteriorId: string, sucessoraId: string) {
  const ligada = await tx.query<{ id: string }>(
    `UPDATE tabelas_preco
        SET substituida_por_id = $3::uuid,
            substituida_em = clock_timestamp()
      WHERE id = $1::uuid
        AND empresa_id = $2::uuid
        AND publicada_em IS NOT NULL
        AND substituida_em IS NULL
        AND substituida_por_id IS NULL
      RETURNING id`,
    [anteriorId, empresaId, sucessoraId],
  );
  if (!ligada.rows[0]) recusar("PRECO_AMBIGUO", "Há mais de um preço valendo ao mesmo tempo. Nada foi salvo.", 409);
}

async function publicar(tx: DbExecutor, empresaId: string, tabelaId: string) {
  const publicada = await tx.query<{ id: string }>(
    `UPDATE tabelas_preco
        SET publicada_em = clock_timestamp()
      WHERE id = $1::uuid
        AND empresa_id = $2::uuid
        AND publicada_em IS NULL
        AND ativa = false
      RETURNING id`,
    [tabelaId, empresaId],
  );
  if (!publicada.rows[0]) recusar("PRECO_INCOMPLETO", PRECO_NAO_SALVO, 409);
}

async function exigirUmaCorrente(tx: DbExecutor, empresaId: string) {
  const tabelas = await tx.query<{ n: number }>(
    `SELECT count(*)::int AS n
       FROM tabelas_preco
      WHERE ${CORRENTE}`,
    [empresaId],
  );
  if (Number(tabelas.rows[0]?.n) !== 1) recusar("PRECO_AMBIGUO", "Há mais de um preço valendo ao mesmo tempo. Nada foi salvo.", 409);
}

async function concluirTabela(
  tx: DbExecutor,
  empresaId: string,
  origemId: string | null,
  tabelaId: string,
  ctx: Contexto,
  auditoria: { antes: Record<string, unknown> | null; depois: Record<string, unknown> },
  acao = "PRECO_PACOTE_INCLUIDO",
) {
  await validarCompleta(tx, tabelaId);
  if (origemId) await ligarSupersessao(tx, empresaId, origemId, tabelaId);
  await publicar(tx, empresaId, tabelaId);
  await exigirUmaCorrente(tx, empresaId);
  await auditarMutacaoComercial(tx, {
    usuarioId: ctx.usuarioId,
    requestId: ctx.requestId,
    motivo: ctx.motivo ?? "PACOTE_EDITADO",
    acao,
    entidadeTipo: "TABELA_PRECO",
    entidadeId: tabelaId,
    empresaId,
    antes: auditoria.antes,
    depois: auditoria.depois,
  });
}

const PRECO_A_CONFIRMAR = "Este pacote ainda cobra por convidado. Confirme a conversão para quantidades cheias antes de mudar os preços. Nada foi salvo.";

/** Preço por convidado só sai pela confirmação da conversão (pontos com conversao: true). */
function exigirConfirmacaoPorConvidado(leitura: LeituraFaixas, prontos: Prontos) {
  if (leitura.porConvidado && !(prontos.tipo === "PONTOS" && prontos.conversao)) {
    recusar("PRECO_A_CONFIRMAR", PRECO_A_CONFIRMAR, 409);
  }
}

function antesDe(leitura: LeituraFaixas) {
  return {
    faixas: leitura.faixas,
    pontos: leitura.pontos,
    ...(leitura.porConvidado ? { porConvidado: leitura.porConvidado } : {}),
    ...(leitura.porFaixa ? { grades: gradesDaLeitura(leitura) } : {}),
  };
}

export async function gravarFaixasPacote(
  tx: DbExecutor,
  empresaId: string,
  pacoteId: string,
  precos: PrecosInformados | null,
  limites: { minimo: number; maximo: number },
  ctx: Contexto,
) {
  if (precos == null) return { aplicado: true, aviso: null as string | null };
  // Trava e lê a mesma tabela corrente: a confirmação, a comparação, a cópia e a auditoria usam o mesmo preço.
  await travarEmpresa(tx, empresaId);
  const origemId = await travarCorrente(tx, empresaId);
  const leitura = origemId
    ? classificar(await linhasDaTabela(tx, empresaId, pacoteId, origemId), limites)
    : { editavel: true, faixas: [], pontos: [], aConfirmar: false, aviso: null } satisfies LeituraFaixas;
  exigirGravavel(precos, leitura);
  const prontos = prontosDe(precos, limites, leitura);
  if (iguais(prontos, leitura) || (vazio(prontos) && leitura.faixas.length === 0 && leitura.pontos.length === 0)) {
    return { aplicado: true, aviso: null };
  }
  exigirConfirmacaoPorConvidado(leitura, prontos);
  const tabelaId = await criarNaoPublicada(tx, empresaId, origemId);
  if (origemId) await copiarAgregado(tx, empresaId, origemId, tabelaId);
  await substituirPrecos(tx, tabelaId, pacoteId, prontos, limites);
  await concluirTabela(tx, empresaId, origemId, tabelaId, ctx, {
    antes: { ...antesDe(leitura), tabelaCorrenteId: origemId },
    depois: { pacoteId, ...depoisDe(prontos), sucessoraDe: origemId },
  }, acaoDe(prontos));
  return { aplicado: true, aviso: null as string | null };
}

async function copiarPacoteNaTabela(tx: DbExecutor, origemTabelaId: string, origemPacoteId: string, destinoTabelaId: string, destinoPacoteId: string) {
  await tx.query(
    `INSERT INTO precos_pacote (
       tabela_preco_id, pacote_id, convidados_min, convidados_max, tipo_calculo, valor, categoria_horario, ativo
     )
     SELECT $1::uuid, $2::uuid, convidados_min, convidados_max, tipo_calculo, valor, categoria_horario, ativo
       FROM precos_pacote
      WHERE tabela_preco_id = $3::uuid
        AND pacote_id = $4::uuid
        AND ativo`,
    [destinoTabelaId, destinoPacoteId, origemTabelaId, origemPacoteId],
  );
  await tx.query(
    `WITH copiados AS (
       INSERT INTO tabela_preco_escopos (
         tabela_preco_id, pacote_id, categoria_horario, cobertura_continua,
         limite_convidados_min, limite_convidados_max
       )
       SELECT $1::uuid, $2::uuid, categoria_horario, cobertura_continua,
              limite_convidados_min, limite_convidados_max
         FROM tabela_preco_escopos
        WHERE tabela_preco_id = $3::uuid
          AND pacote_id = $4::uuid
       RETURNING id, categoria_horario
     )
     INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max)
     SELECT c.id, f.convidados_min, f.convidados_max
       FROM copiados c
       JOIN tabela_preco_escopos e
         ON e.tabela_preco_id = $3::uuid
        AND e.pacote_id = $4::uuid
        AND e.categoria_horario = c.categoria_horario
       JOIN tabela_preco_escopo_faixas f ON f.escopo_id = e.id`,
    [destinoTabelaId, destinoPacoteId, origemTabelaId, origemPacoteId],
  );
}

/**
 * Faixa sem fim só é publicada em pacote sem máximo (047/092). A revisão que define o máximo, sem mexer no preço, fecha
 * nele a faixa copiada: o valor é o mesmo e o pacote original continua como estava.
 */
async function fecharFaixaSemFim(tx: DbExecutor, tabelaId: string, pacoteId: string, maximo: number) {
  await tx.query(
    `UPDATE precos_pacote SET convidados_max = $3
      WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid AND convidados_max IS NULL AND convidados_min <= $3`,
    [tabelaId, pacoteId, maximo],
  );
  await tx.query(
    `UPDATE tabela_preco_escopo_faixas f SET convidados_max = $3
       FROM tabela_preco_escopos e
      WHERE f.escopo_id = e.id AND e.tabela_preco_id = $1::uuid AND e.pacote_id = $2::uuid
        AND f.convidados_max IS NULL AND f.convidados_min <= $3`,
    [tabelaId, pacoteId, maximo],
  );
}

/**
 * Uma revisão de pacote utilizado e a troca de faixas compartilham a mesma sucessora.
 * O save não pode publicar B e em seguida substituir B por C.
 */
export async function aplicarPrecoDaRevisao(
  tx: DbExecutor,
  empresaId: string,
  origemPacoteId: string,
  destinoPacoteId: string,
  precos: PrecosInformados | null,
  limites: { minimo: number; maximo: number },
  ctx: Contexto,
) {
  await travarEmpresa(tx, empresaId);
  const origemTabelaId = await travarCorrente(tx, empresaId);
  const linhas = origemTabelaId ? await linhasDaTabela(tx, empresaId, origemPacoteId, origemTabelaId) : [];
  if (precos == null) {
    if (!origemTabelaId || linhas.length === 0) recusar("PRECO_INCOMPLETO", PRECO_NAO_PRESERVADO, 409);
    const tabelaId = await criarNaoPublicada(tx, empresaId, origemTabelaId);
    await copiarAgregado(tx, empresaId, origemTabelaId, tabelaId);
    await copiarPacoteNaTabela(tx, origemTabelaId, origemPacoteId, tabelaId, destinoPacoteId);
    if (linhas.some((l) => l.convidados_max == null)) await fecharFaixaSemFim(tx, tabelaId, destinoPacoteId, limites.maximo);
    await concluirTabela(tx, empresaId, origemTabelaId, tabelaId, ctx, {
      antes: { pacoteOrigemId: origemPacoteId, tabelaCorrenteId: origemTabelaId },
      depois: { pacoteId: destinoPacoteId, precoPreservado: true, sucessoraDe: origemTabelaId },
    });
    return { aplicado: true, aviso: null as string | null };
  }
  const leitura = classificar(linhas, limites);
  exigirGravavel(precos, leitura);
  const prontos = prontosDe(precos, limites, leitura);
  if (vazio(prontos)) recusar("PRECO_INCOMPLETO", PRECO_NAO_PRESERVADO, 409);
  if (!origemTabelaId) {
    const tabelaId = await criarNaoPublicada(tx, empresaId, null);
    await substituirPrecos(tx, tabelaId, destinoPacoteId, prontos, limites);
    await concluirTabela(tx, empresaId, null, tabelaId, ctx, {
      antes: null,
      depois: { pacoteId: destinoPacoteId, ...depoisDe(prontos) },
    }, acaoDe(prontos));
    return { aplicado: true, aviso: null as string | null };
  }
  const manter = iguais(prontos, leitura);
  if (!manter) exigirConfirmacaoPorConvidado(leitura, prontos);
  const tabelaId = await criarNaoPublicada(tx, empresaId, origemTabelaId);
  await copiarAgregado(tx, empresaId, origemTabelaId, tabelaId);
  await copiarPacoteNaTabela(tx, origemTabelaId, origemPacoteId, tabelaId, destinoPacoteId);
  if (!manter) await substituirPrecos(tx, tabelaId, destinoPacoteId, prontos, limites);
  await concluirTabela(tx, empresaId, origemTabelaId, tabelaId, ctx, {
    antes: { pacoteOrigemId: origemPacoteId, tabelaCorrenteId: origemTabelaId, ...antesDe(leitura) },
    depois: { pacoteId: destinoPacoteId, ...(manter ? antesDe(leitura) : depoisDe(prontos)), sucessoraDe: origemTabelaId },
  }, manter ? undefined : acaoDe(prontos));
  return { aplicado: true, aviso: null as string | null };
}

export async function copiarPrecosPacote(
  tx: DbExecutor,
  empresaId: string,
  origemId: string,
  destinoId: string,
  ctx: Contexto,
) {
  const leitura = await tabelaDeHoje(tx, empresaId);
  if (!leitura) return;
  const linhas = await linhasDaTabela(tx, empresaId, origemId, leitura.id);
  if (linhas.length === 0) return;
  await travarEmpresa(tx, empresaId);
  const origemTabelaId = await travarCorrente(tx, empresaId);
  if (!origemTabelaId) recusar("PRECO_AMBIGUO", "Há mais de um preço valendo ao mesmo tempo. Nada foi salvo.", 409);
  const tabelaId = await criarNaoPublicada(tx, empresaId, origemTabelaId);
  await copiarAgregado(tx, empresaId, origemTabelaId, tabelaId);
  await copiarPacoteNaTabela(tx, origemTabelaId, origemId, tabelaId, destinoId);
  await concluirTabela(tx, empresaId, origemTabelaId, tabelaId, ctx, {
    antes: { pacoteOrigemId: origemId, tabelaCorrenteId: origemTabelaId },
    depois: { pacoteId: destinoId, sucessoraDe: origemTabelaId },
  });
}

export type PrecoAdicionalAtual = { valor: string | null; faixas: number };

/** Preço de cada adicional da empresa na tabela publicada de hoje. Sem tabela corrente: `tabelaCorrente` falso. */
export async function lerPrecosAdicionais(tx: DbExecutor, empresaId: string) {
  const tabela = await tabelaDeHoje(tx, empresaId);
  const precos = new Map<string, PrecoAdicionalAtual>();
  if (!tabela) return { tabelaCorrente: false, precos };
  const linhas = await tx.query<{ adicional_id: string; faixas: number; valor: string | null }>(
    `SELECT pa.adicional_id::text AS adicional_id, count(*)::int AS faixas,
            CASE WHEN count(*) = 1 AND min(pa.convidados_min) = 1 AND bool_and(pa.convidados_max IS NULL)
                 THEN min(pa.valor)::text END AS valor
       FROM precos_adicional pa
       JOIN adicionais a ON a.id = pa.adicional_id AND a.empresa_id = $2::uuid
      WHERE pa.tabela_preco_id = $1::uuid AND pa.ativo
      GROUP BY pa.adicional_id`,
    [tabela.id, empresaId],
  );
  for (const linha of linhas.rows) precos.set(linha.adicional_id, { valor: linha.valor, faixas: Number(linha.faixas) });
  return { tabelaCorrente: true, precos };
}

const PRECO_DE_PACOTE_ANTES = "Publique a tabela de preços dos pacotes antes de definir o valor do adicional.";

/**
 * Preço único do adicional (qualquer número de convidados) pela mesma sucessão das faixas de pacote: nova tabela
 * copiada da corrente, troca só as linhas deste adicional, publica e substitui a anterior. `null` tira o preço (o
 * adicional deixa de ser oferecido). Sem tabela publicada não há de onde copiar os pacotes: recusa.
 */
export async function gravarPrecoAdicional(
  tx: DbExecutor,
  empresaId: string,
  adicionalId: string,
  valor: string | null,
  ctx: Contexto,
) {
  if (valor !== null && (!/^\d{1,8}(\.\d{1,2})?$/.test(valor) || !Number.isFinite(Number(valor)))) {
    recusar("DADOS_INVALIDOS", "Informe um valor válido para o adicional.", 400);
  }
  await travarEmpresa(tx, empresaId);
  const origemId = await travarCorrente(tx, empresaId);
  if (!origemId) {
    recusar("TABELA_NAO_PUBLICADA", PRECO_DE_PACOTE_ANTES, 409);
  }
  const atuais = await tx.query<{ convidados_min: number; convidados_max: number | null; valor: string }>(
    `SELECT convidados_min, convidados_max, valor::text AS valor
       FROM precos_adicional
      WHERE tabela_preco_id = $1::uuid AND adicional_id = $2::uuid AND ativo`,
    [origemId, adicionalId],
  );
  const unica = atuais.rows.length === 1 && Number(atuais.rows[0].convidados_min) === 1 && atuais.rows[0].convidados_max == null
    ? atuais.rows[0].valor : null;
  if (valor === null ? atuais.rows.length === 0 : unica !== null && Number(unica) === Number(valor)) return { aplicado: false };
  const tabelaId = await criarNaoPublicada(tx, empresaId, origemId);
  await copiarAgregado(tx, empresaId, origemId, tabelaId);
  // Só fica sem pacote quando todos os que tinham preço foram excluídos: é o mesmo caso de não haver tabela publicada.
  if (!(await tx.query(`SELECT 1 FROM tabela_preco_escopos WHERE tabela_preco_id = $1::uuid LIMIT 1`, [tabelaId])).rows[0]) {
    recusar("TABELA_NAO_PUBLICADA", PRECO_DE_PACOTE_ANTES, 409);
  }
  await tx.query(`DELETE FROM precos_adicional WHERE tabela_preco_id = $1::uuid AND adicional_id = $2::uuid`, [tabelaId, adicionalId]);
  if (valor !== null) {
    await tx.query(
      `INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor)
       VALUES ($1::uuid, $2::uuid, 1, NULL, $3)`,
      [tabelaId, adicionalId, valor],
    );
  }
  await concluirTabela(tx, empresaId, origemId, tabelaId, ctx, {
    antes: { adicionalId, faixas: atuais.rows, tabelaCorrenteId: origemId },
    depois: { adicionalId, valor, sucessoraDe: origemId },
  }, "PRECO_ADICIONAL_ALTERADO");
  return { aplicado: true };
}

/**
 * Uma tabela sucessora montada por quem chama (importação do PDF): copia a corrente, deixa `preencher` trocar as
 * linhas que quiser na tabela nova (ainda não publicada) e publica uma vez, com a mesma conferência de escopo e
 * supersessão das faixas de pacote. Sem tabela corrente, nasce a primeira (vigente desde hoje).
 */
export async function publicarTabelaSucessora(
  tx: DbExecutor,
  empresaId: string,
  ctx: Contexto,
  preencher: (tabelaId: string, origemId: string | null) => Promise<Record<string, unknown>>,
  acao = "PRECO_TABELA_IMPORTADA",
) {
  await travarEmpresa(tx, empresaId);
  const origemId = await travarCorrente(tx, empresaId);
  const tabelaId = await criarNaoPublicada(tx, empresaId, origemId);
  if (origemId) await copiarAgregado(tx, empresaId, origemId, tabelaId);
  const depois = await preencher(tabelaId, origemId);
  const lacunas = await tx.query<{ codigo: string; detalhe: string }>(`SELECT codigo, detalhe FROM kidmais_047_lacunas_escopo($1::uuid)`, [tabelaId]);
  if (lacunas.rows.some((l) => l.codigo === "ESCOPO_AUSENTE")) recusar("TABELA_NAO_PUBLICADA", PRECO_DE_PACOTE_ANTES, 409);
  if (lacunas.rows.length) {
    recusar("PRECO_INCOMPLETO", `A tabela importada ficou incompleta: ${lacunas.rows.slice(0, 3).map((l) => `${l.codigo} (${l.detalhe})`).join("; ")}. Nada foi publicado.`, 409);
  }
  await concluirTabela(tx, empresaId, origemId, tabelaId, ctx, { antes: { tabelaCorrenteId: origemId }, depois: { ...depois, sucessoraDe: origemId } }, acao);
  return { tabelaId, origemId };
}

/** Troca, na tabela ainda não publicada, os preços de um pacote por grades (FIXO) ou cobrança por convidado. */
export async function substituirPrecosPacoteNaTabela(
  tx: DbExecutor,
  tabelaId: string,
  pacoteId: string,
  precos:
    | { tipo: "FAIXAS"; grades: Array<{ categoria: "PADRAO" | "NOBRE" | "GERAL"; faixas: Array<{ min: number; max: number | null; valor: number }> }> }
    | { tipo: "POR_CONVIDADO"; minimo: number; maximo: number | null; valor: number },
) {
  await tx.query(
    `DELETE FROM tabela_preco_escopo_faixas f USING tabela_preco_escopos e
      WHERE f.escopo_id = e.id AND e.tabela_preco_id = $1::uuid AND e.pacote_id = $2::uuid`,
    [tabelaId, pacoteId],
  );
  await tx.query(`DELETE FROM tabela_preco_escopos WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid`, [tabelaId, pacoteId]);
  await tx.query(`DELETE FROM precos_pacote WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid`, [tabelaId, pacoteId]);
  const grades = precos.tipo === "FAIXAS"
    ? precos.grades.map((g) => ({ categoria: g.categoria, tipo: "FIXO", faixas: g.faixas }))
    : [{ categoria: "GERAL" as const, tipo: "POR_CONVIDADO", faixas: [{ min: precos.minimo, max: precos.maximo, valor: precos.valor }] }];
  for (const grade of grades) {
    if (!grade.faixas.length) continue;
    const escopo = await tx.query<{ id: string }>(
      `INSERT INTO tabela_preco_escopos (tabela_preco_id, pacote_id, categoria_horario, cobertura_continua, limite_convidados_min, limite_convidados_max)
       VALUES ($1::uuid, $2::uuid, $3, true, NULL, NULL) RETURNING id`,
      [tabelaId, pacoteId, grade.categoria],
    );
    for (const f of grade.faixas) {
      if (!(f.valor > 0)) recusar("DADOS_INVALIDOS", "Todo preço importado precisa ser maior que zero.", 409);
      await tx.query(
        `INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, convidados_max, tipo_calculo, valor, categoria_horario)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7)`,
        [tabelaId, pacoteId, f.min, f.max, grade.tipo, f.valor.toFixed(2), grade.categoria],
      );
      await tx.query(
        `INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max) VALUES ($1::uuid, $2, $3)`,
        [escopo.rows[0].id, f.min, f.max],
      );
    }
  }
}

/** Troca, na tabela ainda não publicada, os preços de um adicional (uma linha por faixa; rótulo em observações). */
export async function substituirPrecosAdicionalNaTabela(
  tx: DbExecutor,
  tabelaId: string,
  adicionalId: string,
  faixas: ReadonlyArray<{ min: number; max: number | null; valor: number; rotulo?: string | null }>,
) {
  await tx.query(`DELETE FROM precos_adicional WHERE tabela_preco_id = $1::uuid AND adicional_id = $2::uuid`, [tabelaId, adicionalId]);
  let anterior: number | null = 0;
  for (const f of [...faixas].sort((a, b) => a.min - b.min)) {
    if (!Number.isInteger(f.min) || f.min < 1 || (f.max != null && f.max < f.min) || anterior === null || f.min <= anterior) {
      recusar("DADOS_INVALIDOS", "As faixas de convidados do adicional se sobrepõem ou estão fora de ordem.", 409);
    }
    if (!(f.valor >= 0) || f.valor > 99_999_999) recusar("DADOS_INVALIDOS", "Informe um valor válido para o adicional.", 409);
    await tx.query(
      `INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor, observacoes)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6)`,
      [tabelaId, adicionalId, f.min, f.max, f.valor.toFixed(2), f.rotulo?.trim() || null],
    );
    anterior = f.max;
  }
}

/** Faixas atuais (tabela publicada de hoje) de pacotes e adicionais da empresa, para revisão e telas. */
export async function lerPrecosCorrentes(tx: DbExecutor, empresaId: string) {
  const tabela = await tabelaDeHoje(tx, empresaId);
  if (!tabela) return { tabelaId: null as string | null, pacotes: [], adicionais: [] };
  const pacotes = await tx.query<{ pacote_id: string; categoria_horario: string; tipo_calculo: string; convidados_min: number; convidados_max: number | null; valor: string }>(
    `SELECT pp.pacote_id::text AS pacote_id, pp.categoria_horario, pp.tipo_calculo, pp.convidados_min, pp.convidados_max, pp.valor::text AS valor
       FROM precos_pacote pp JOIN pacotes p ON p.id = pp.pacote_id AND p.empresa_id = $2::uuid AND NOT ${sqlPacoteExcluido("p")}
      WHERE pp.tabela_preco_id = $1::uuid AND pp.ativo
      ORDER BY pp.pacote_id, pp.categoria_horario, pp.convidados_min`,
    [tabela.id, empresaId],
  );
  const adicionais = await tx.query<{ adicional_id: string; convidados_min: number; convidados_max: number | null; valor: string; observacoes: string | null }>(
    `SELECT pa.adicional_id::text AS adicional_id, pa.convidados_min, pa.convidados_max, pa.valor::text AS valor, pa.observacoes
       FROM precos_adicional pa JOIN adicionais a ON a.id = pa.adicional_id AND a.empresa_id = $2::uuid
      WHERE pa.tabela_preco_id = $1::uuid AND pa.ativo
      ORDER BY pa.adicional_id, pa.convidados_min`,
    [tabela.id, empresaId],
  );
  return {
    tabelaId: tabela.id as string | null,
    pacotes: pacotes.rows.map((l) => ({ pacoteId: l.pacote_id, categoria: l.categoria_horario as "PADRAO" | "NOBRE" | "GERAL", porConvidado: l.tipo_calculo === "POR_CONVIDADO", min: Number(l.convidados_min), max: l.convidados_max == null ? null : Number(l.convidados_max), valor: Number(l.valor) })),
    adicionais: adicionais.rows.map((l) => ({ adicionalId: l.adicional_id, min: Number(l.convidados_min), max: l.convidados_max == null ? null : Number(l.convidados_max), valor: Number(l.valor), rotulo: l.observacoes })),
  };
}
