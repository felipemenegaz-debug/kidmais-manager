import type { DbExecutor } from "../db/contracts.ts";
import { sqlMotivoExclusaoTriagem } from "./auditoria-triagem.ts";
import { ORIGEM_DESCONHECIDA } from "./origens.ts";
import { sqlAtribuicaoOportunidadeVisivel, sqlCorteAmbienteCartao, sqlFiltroUnidadeOportunidade, tabelaAnonimizacaoExiste } from "./atribuicao.ts";
import { ambienteDoDeploy } from "../oportunidades/ambiente.ts";
import { sqlDataRecebimento } from "../financeiro/data-recebimento.ts";
import { hojeSaoPaulo } from "./utm.ts";

/**
 * Painel de Marketing — definições (também mostradas na tela; docs/MARKETING_LOCAL_20261014.md):
 *
 * Modelo de atribuição (decisão de 03/12/2026): TOQUE ÚNICO pela atribuição EFETIVA da oportunidade
 * (SQL_ATRIBUICAO_OPORTUNIDADE em atribuicao.ts): a da negociação; sem ela, a do contato vinculado; contato só de
 * WhatsApp sem atribuição conta como DESCONHECIDA na leitura. Contato, negociação e contrato da mesma oportunidade caem
 * SEMPRE na mesma linha. Origem da negociação = a VIGENTE da negociação (fechamento). Cada contrato conta para no máximo
 * uma campanha/origem; receita nunca é somada a várias campanhas. Negociação sem origem própria que é a PRIMEIRA do
 * cliente conta pela primeira origem do cliente (herdada na leitura, nada é gravado; SQL_ORIGEM_NEGOCIACAO em
 * atribuicao.ts; decisão de 30/10/2026). Contrato sem origem de negociação (nem herdada) vai para
 * "Origem não registrada"; origem DESCONHECIDA fica em linha própria. Atribuição é associação registrada, não prova de
 * causa: o painel não mostra retorno sobre investimento.
 *
 * Unidade (filtro): a unidade EFETIVA da oportunidade (sqlUnidadeEfetivaOportunidade em atribuicao.ts): a da negociação;
 * sem negociação, ou com a negociação sem unidade, a do contato vinculado. É a mesma da conversão por campanha.
 *
 * Período (datas em America/Sao_Paulo, inclusivas):
 *   cliques             eventos de clique no período (link de campanha e botão de WhatsApp contados separadamente);
 *   contatos            contatos válidos recebidos no período, pela atribuição efetiva da oportunidade (a da negociação
 *                       quando há vínculo). Contatos brutos incluem também spam, duplicados, testes, fornecedores e enganos;
 *   negociações         fechamentos iniciados no período, pela origem da negociação;
 *   contratos           contratos com `assinado_em` no período, QUALQUER que seja o status atual (decisão de 03/12/2026: o
 *                       cancelamento posterior não tira o contrato do mês da assinatura). Contrato importado não tem data
 *                       de assinatura confiável e não entra em período nenhum (lacuna em conversao-campanha.ts);
 *   cancelamentos       contratos com `cancelado_em` no período (linha separada; não são descontados de "contratos");
 *   receita contratada  soma do valor contratado vigente dos contratos assinados no período (ajuste contratual > valor do
 *                       pagamento > snapshot da versão), em centavos. Contrato SEM valor legível nas três fontes não vira
 *                       zero (correção R3): é contado em `contratosSemValor`; a receita fica COMPLETA (todos com valor),
 *                       PARCIAL (subtotal só dos conhecidos) ou INDISPONIVEL (nenhum valor conhecido → null). Valor 0
 *                       legível é zero real. Sem contrato no período, 0 (não há receita a somar);
 *   receita recebida    recebimentos CONFIRMADOS no período (pela data civil do Financeiro, sqlDataRecebimento) − estornos CONFIRMADOS no período − devoluções CONCLUÍDAS no
 *                       período, de qualquer contrato, pela origem da negociação do contrato;
 *   conversão           dos contatos válidos RECEBIDOS no período, quantos estão vinculados a negociação com contrato assinado
 *                       (com data de assinatura, mesmo que cancelado depois) ÷ contatos recebidos no período. Sem contato no período: indisponível (null), nunca 0%.
 */
export type SituacaoReceita = "COMPLETA" | "PARCIAL" | "INDISPONIVEL";

/** Situação da receita contratada a partir dos contadores (pura). */
export function situacaoReceita(contratos: number, semValor: number): SituacaoReceita {
  if (semValor <= 0) return "COMPLETA";
  return semValor >= contratos ? "INDISPONIVEL" : "PARCIAL";
}

export type FiltroPeriodo = { de: string; ate: string; unidadeId: string | null; /** Relógio da leitura (testes); padrão: agora. */ agora?: Date };

/**
 * Fim EFETIVO dos fatos de uma leitura de Marketing = o menor entre o fim pedido e hoje em São Paulo (relógio da leitura).
 * Código ÚNICO do painel legado (painelMarketing) e da conversão por campanha (fimDosFatos): nenhum fato posterior a hoje
 * entra em período nenhum; o cabeçalho mantém o período pedido.
 */
export function fimEfetivoDosFatos(ate: string, agora: Date = new Date()) {
  const hoje = hojeSaoPaulo(agora);
  return ate < hoje ? ate : hoje;
}

export type LinhaPainel = {
  chave: string;
  campanhaId: string | null;
  campanhaNome: string | null;
  origemCodigo: string | null;
  orcamentoCentavos: number | null;
  cliquesLink: number;
  cliquesWhatsapp: number;
  contatos: number;
  contatosBrutos: number;
  contatosComContrato: number;
  negociacoes: number;
  contratos: number;
  cancelamentos: number;
  /** Soma dos valores conhecidos; null quando há contratos e nenhum tem valor legível. */
  receitaContratadaCentavos: number | null;
  /** Contratos assinados no período sem valor legível (não somados como zero). */
  contratosSemValor: number;
  receitaContratadaSituacao: SituacaoReceita;
  /** null quando o acesso não inclui o Financeiro (painelSemValores). */
  receitaRecebidaCentavos: number | null;
  conversao: number | null;
};

export type PainelMarketing = {
  periodo: FiltroPeriodo;
  linhas: LinhaPainel[];
  total: LinhaPainel;
  negociacoesSemOrigem: number;
  /** Negociações do período sem origem própria contadas pela origem do cliente (primeira negociação dele). */
  negociacoesHerdadas: number;
};

const SEM_REGISTRO = "SEM_REGISTRO";

function periodo(coluna: string, de: string, ate: string) {
  return `${coluna} >= (${de}::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AND ${coluna} < ((${ate}::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')`;
}

/** Valor contratado vigente em centavos (ajuste > pagamento > snapshot). NULL quando ilegível. */
export const SQL_VALOR_CONTRATADO = `COALESCE(
  (SELECT aj.obrigacao_depois_centavos FROM pagamento_gestoes g JOIN pagamento_ajustes_contratuais aj ON aj.pagamento_id = g.pagamento_id
    WHERE g.contrato_id = ct.id AND NOT EXISTS (SELECT 1 FROM pagamento_ajustes_contratuais n WHERE n.ajuste_anterior_id = aj.id)
    ORDER BY aj.criado_em DESC LIMIT 1),
  (SELECT round(p.valor_total_contratado * 100)::bigint FROM pagamentos p JOIN contrato_versoes v ON v.id = p.contrato_versao_id
    WHERE v.contrato_id = ct.id AND p.status <> 'CANCELADO' ORDER BY v.numero_versao DESC LIMIT 1),
  (SELECT CASE WHEN (v.snapshot->'comercial'->>'valorFinalContrato') ~ '^[0-9]+(\\.[0-9]+)?$'
               THEN round((v.snapshot->'comercial'->>'valorFinalContrato')::numeric * 100)::bigint END
     FROM contrato_versoes v WHERE v.contrato_id = ct.id AND v.status IN ('ASSINADA', 'ATIVA') ORDER BY v.numero_versao DESC LIMIT 1))`;

/**
 * Contrato `ct` integrado pela importação (061): `assinado_em` recebe o instante da INTEGRAÇÃO (repositorio.ts,
 * inserirContrato), não a data em que a família assinou, e não há data original gravada. Sem data de assinatura
 * confiável, o contrato não entra em período nenhum (decisão de 03/12/2026) e aparece como lacuna.
 */
export const SQL_CONTRATO_IMPORTADO = `EXISTS (SELECT 1 FROM contrato_importacoes ci WHERE ci.contrato_id = ct.id)`;

type Agregado = { campanha_id: string | null; origem_codigo: string | null; n: string; extra?: string | null; valor?: string | null; bruto?: string };

export async function painelMarketing(tx: DbExecutor, empresaId: string, filtro: FiltroPeriodo): Promise<PainelMarketing> {
  // Rodada 6 (P2): todo fato (cliques, contatos, negociações, assinaturas, cancelamentos, recebimentos) vai até o fim
  // EFETIVO (fimEfetivoDosFatos, o mesmo da conversão por campanha); o período devolvido continua o pedido.
  // Focal r3 (P2): UM instante por leitura, capturado na entrada; o fim efetivo e o limite das assinaturas usam o mesmo.
  const agora = filtro.agora ?? new Date();
  const p = [empresaId, filtro.de, fimEfetivoDosFatos(filtro.ate, agora), filtro.unidadeId];
  // Rodada 5 (P2): a MESMA seleção de cartões visíveis (ambiente do deploy, $5) e a MESMA ocultação de campanha da
  // conversão por campanha, por código compartilhado (atribuicao.ts): cartão de outro ambiente não conta nem fornece
  // origem (a negociação dele entra como sem cartão, como na conversão); cartão anonimizado e atribuição com origem em
  // cartão anonimizado contam pela origem, em linha sem campanha.
  // Base sem a 132 (estados antigos do schema): não há cartão do Wall-e nem anonimização; a consulta não cita a tabela
  // e não passa o $5 (parâmetro sem uso não tem tipo no PostgreSQL).
  const com132 = await tabelaAnonimizacaoExiste(tx);
  const pa = com132 ? [...p, ambienteDoDeploy()] : p;
  const corte = com132 ? sqlCorteAmbienteCartao("k", "$5") : "";
  const ATRIB = sqlAtribuicaoOportunidadeVisivel(com132);
  // Atribuição efetiva da oportunidade (negociação + contato vinculado), a MESMA para contato, negociação e contrato.
  const atribFechamento = `LEFT JOIN marketing_contatos k ON k.empresa_id = f.empresa_id AND k.fechamento_id = f.id${corte}
       LEFT JOIN LATERAL (${ATRIB}) a ON true`;
  // Astra r9 (P2): o filtro de unidade é o da unidade EFETIVA da oportunidade (negociação; sem ela, o contato vinculado),
  // o MESMO da conversão por campanha. Contato, negociação e contrato da mesma oportunidade caem na mesma unidade.
  const unidade = sqlFiltroUnidadeOportunidade("$4");

  const cliques = await tx.query<{ campanha_id: string | null; tipo: string; n: string }>(
    `SELECT e.campanha_id::text, e.tipo, count(*)::text AS n
       FROM marketing_eventos e LEFT JOIN marketing_sites s ON s.id = e.site_id AND s.empresa_id = e.empresa_id
      WHERE e.empresa_id = $1::uuid AND ${periodo("e.ocorrido_em", "$2", "$3")}
        AND ($4::uuid IS NULL OR s.estabelecimento_id = $4::uuid)
      GROUP BY e.campanha_id, e.tipo`, p);

  // Foco r2 (P2): "contatos com contrato" conta a assinatura já ocorrida até o fim do dia da LEITURA (São Paulo, o mesmo
  // relógio de fimEfetivoDosFatos), inclusive depois do período pedido; assinatura futura não conta.
  const hoje = hojeSaoPaulo(agora);
  const ph = `$${pa.length + 1}`;
  const contatos = await tx.query<Agregado>(
    `SELECT a.campanha_id::text, a.origem_codigo, count(*)::text AS bruto,
            count(*) FILTER (WHERE (${sqlMotivoExclusaoTriagem("k")}) IS NULL)::text AS n,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM contratos ct WHERE ct.fechamento_id = k.fechamento_id AND ct.assinado_em IS NOT NULL
              AND ct.assinado_em < ((${ph}::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
              AND NOT ${SQL_CONTRATO_IMPORTADO}))::text AS extra
       FROM marketing_contatos k
       LEFT JOIN fechamentos f ON f.id = k.fechamento_id AND f.empresa_id = k.empresa_id
       LEFT JOIN LATERAL (${ATRIB}) a ON true
      WHERE k.empresa_id = $1::uuid AND ${periodo("k.recebido_em", "$2", "$3")}${corte}
        AND ${unidade}
      GROUP BY a.campanha_id, a.origem_codigo`, [...pa, hoje]);

  const negociacoes = await tx.query<Agregado>(
    `SELECT a.campanha_id::text, a.origem_codigo, count(*)::text AS n
       FROM fechamentos f ${atribFechamento}
      WHERE f.empresa_id = $1::uuid AND ${periodo("f.iniciado_em", "$2", "$3")}
        AND ${unidade}
      GROUP BY a.campanha_id, a.origem_codigo`, pa);

  const contratos = await tx.query<Agregado>(
    `SELECT a.campanha_id::text, a.origem_codigo, count(*)::text AS n, COALESCE(sum(${SQL_VALOR_CONTRATADO}), 0)::text AS valor,
            count(*) FILTER (WHERE ${SQL_VALOR_CONTRATADO} IS NULL)::text AS extra
       FROM contratos ct JOIN fechamentos f ON f.id = ct.fechamento_id ${atribFechamento}
      WHERE f.empresa_id = $1::uuid AND ct.assinado_em IS NOT NULL AND NOT ${SQL_CONTRATO_IMPORTADO} AND ${periodo("ct.assinado_em", "$2", "$3")}
        AND ${unidade}
      GROUP BY a.campanha_id, a.origem_codigo`, pa);

  const cancelados = await tx.query<Agregado>(
    `SELECT a.campanha_id::text, a.origem_codigo, count(*)::text AS n
       FROM contratos ct JOIN fechamentos f ON f.id = ct.fechamento_id ${atribFechamento}
      WHERE f.empresa_id = $1::uuid AND ct.cancelado_em IS NOT NULL AND ${periodo("ct.cancelado_em", "$2", "$3")}
        AND ${unidade}
      GROUP BY a.campanha_id, a.origem_codigo`, pa);

  const recebido = await tx.query<Agregado>(
    `WITH movimentos AS (
       SELECT v.contrato_id, r.valor_bruto * 100 AS centavos
         FROM pagamento_recebimentos r JOIN pagamentos pg ON pg.id = r.pagamento_id JOIN contrato_versoes v ON v.id = pg.contrato_versao_id
        -- Data civil do recebimento = a do Financeiro e da conversão por campanha (sqlDataRecebimento): a baixa manual à
        -- meia-noite UTC vale o próprio dia; os dois endpoints da tela não divergem na virada do mês.
        WHERE r.status = 'CONFIRMADO' AND r.recebido_em IS NOT NULL AND ${sqlDataRecebimento("r", "v")} BETWEEN $2::date AND $3::date
       UNION ALL
       SELECT v.contrato_id, -es.valor * 100
         FROM pagamento_estornos es JOIN pagamento_recebimentos r ON r.id = es.recebimento_id JOIN pagamentos pg ON pg.id = r.pagamento_id
         JOIN contrato_versoes v ON v.id = pg.contrato_versao_id
        WHERE es.status = 'CONFIRMADO' AND ${periodo("es.confirmado_em", "$2", "$3")}
       UNION ALL
       SELECT g.contrato_id, -d.valor_centavos
         FROM pagamento_devolucoes d JOIN pagamento_gestoes g ON g.pagamento_id = d.pagamento_id
        WHERE d.estado = 'CONCLUIDA' AND ${periodo("d.devolvido_em", "$2", "$3")}
     )
     SELECT a.campanha_id::text, a.origem_codigo, count(DISTINCT ct.id)::text AS n, round(sum(m.centavos))::text AS valor
       FROM movimentos m JOIN contratos ct ON ct.id = m.contrato_id JOIN fechamentos f ON f.id = ct.fechamento_id ${atribFechamento}
      WHERE f.empresa_id = $1::uuid AND ${unidade}
      GROUP BY a.campanha_id, a.origem_codigo`, pa);

  const semOrigem = await tx.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM fechamentos f ${atribFechamento}
      WHERE f.empresa_id = $1::uuid AND a.fonte IS NULL AND ${periodo("f.iniciado_em", "$2", "$3")}
        AND ${unidade}`, pa);

  const herdadas = await tx.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM fechamentos f ${atribFechamento}
      WHERE f.empresa_id = $1::uuid AND a.fonte = 'CLIENTE_HERDADA' AND ${periodo("f.iniciado_em", "$2", "$3")}
        AND ${unidade}`, pa);

  const campanhas = await tx.query<{ id: string; nome: string; origem_codigo: string; orcamento_centavos: string | null }>(
    `SELECT id::text, nome, origem_codigo, orcamento_centavos::text FROM marketing_campanhas WHERE empresa_id = $1::uuid`, [empresaId]);

  return montarPainel({ de: filtro.de, ate: filtro.ate, unidadeId: filtro.unidadeId }, {
    cliques: cliques.rows, contatos: contatos.rows, negociacoes: negociacoes.rows, contratos: contratos.rows, cancelados: cancelados.rows,
    recebido: recebido.rows, campanhas: campanhas.rows, negociacoesSemOrigem: Number(semOrigem.rows[0]?.n ?? 0),
    negociacoesHerdadas: Number(herdadas.rows[0]?.n ?? 0),
  });
}

function chaveDe(campanhaId: string | null, origem: string | null) {
  if (campanhaId) return `c:${campanhaId}`;
  return `o:${origem ?? SEM_REGISTRO}`;
}

function vazia(chave: string, campanhaId: string | null, origemCodigo: string | null): LinhaPainel {
  return {
    chave, campanhaId, campanhaNome: null, origemCodigo, orcamentoCentavos: null, cliquesLink: 0, cliquesWhatsapp: 0, contatos: 0, contatosBrutos: 0,
    contatosComContrato: 0, negociacoes: 0, contratos: 0, cancelamentos: 0, receitaContratadaCentavos: 0, contratosSemValor: 0, receitaContratadaSituacao: "COMPLETA",
    receitaRecebidaCentavos: 0, conversao: null,
  };
}

/** Agregação pura (testada sem banco). Linhas sem nenhum número são omitidas, exceto campanhas ativas sem resultado. */
export function montarPainel(
  periodo: FiltroPeriodo,
  dados: {
    cliques: Array<{ campanha_id: string | null; tipo: string; n: string }>;
    contatos: Agregado[]; negociacoes: Agregado[]; contratos: Agregado[]; cancelados: Agregado[]; recebido: Agregado[];
    campanhas: Array<{ id: string; nome: string; origem_codigo: string; orcamento_centavos: string | null }>;
    negociacoesSemOrigem: number;
    negociacoesHerdadas?: number;
  },
): PainelMarketing {
  const linhas = new Map<string, LinhaPainel>();
  const linha = (campanhaId: string | null, origem: string | null) => {
    const chave = chaveDe(campanhaId, origem);
    let l = linhas.get(chave);
    if (!l) { l = vazia(chave, campanhaId, campanhaId ? null : origem ?? SEM_REGISTRO); linhas.set(chave, l); }
    return l;
  };
  for (const c of dados.cliques) {
    // Clique sem campanha (botão de WhatsApp fora de campanha) vai para "sem campanha"; nunca vira contato.
    const l = linha(c.campanha_id, c.campanha_id ? null : SEM_REGISTRO);
    if (c.tipo === "CLIQUE_LINK_CAMPANHA") l.cliquesLink += Number(c.n);
    else l.cliquesWhatsapp += Number(c.n);
  }
  for (const c of dados.contatos) {
    const l = linha(c.campanha_id, c.origem_codigo);
    l.contatos += Number(c.n);
    l.contatosBrutos += Number(c.bruto ?? c.n);
    l.contatosComContrato += Number(c.extra ?? 0);
  }
  for (const c of dados.negociacoes) linha(c.campanha_id, c.origem_codigo).negociacoes += Number(c.n);
  for (const c of dados.contratos) {
    const l = linha(c.campanha_id, c.origem_codigo);
    l.contratos += Number(c.n);
    // `valor` = soma só dos valores legíveis (SUM ignora nulos); `extra` = contratos sem valor legível.
    l.receitaContratadaCentavos = (l.receitaContratadaCentavos ?? 0) + Number(c.valor ?? 0);
    l.contratosSemValor += Number(c.extra ?? 0);
  }
  for (const c of dados.cancelados) linha(c.campanha_id, c.origem_codigo).cancelamentos += Number(c.n);
  for (const c of dados.recebido) { const l = linha(c.campanha_id, c.origem_codigo); l.receitaRecebidaCentavos = (l.receitaRecebidaCentavos ?? 0) + Number(c.valor ?? 0); }
  for (const camp of dados.campanhas) {
    const l = linhas.get(`c:${camp.id}`);
    if (!l) continue;
    l.campanhaNome = camp.nome;
    l.origemCodigo = camp.origem_codigo;
    l.orcamentoCentavos = camp.orcamento_centavos === null ? null : Number(camp.orcamento_centavos);
  }
  const total = vazia("total", null, null);
  for (const l of linhas.values()) {
    l.conversao = l.contatos > 0 ? l.contatosComContrato / l.contatos : null;
    for (const campo of ["cliquesLink", "cliquesWhatsapp", "contatos", "contatosBrutos", "contatosComContrato", "negociacoes", "contratos", "cancelamentos",
      "contratosSemValor"] as const) total[campo] += l[campo];
    total.receitaRecebidaCentavos = (total.receitaRecebidaCentavos ?? 0) + (l.receitaRecebidaCentavos ?? 0);
    total.receitaContratadaCentavos = (total.receitaContratadaCentavos ?? 0) + (l.receitaContratadaCentavos ?? 0);
    l.receitaContratadaSituacao = situacaoReceita(l.contratos, l.contratosSemValor);
    if (l.receitaContratadaSituacao === "INDISPONIVEL") l.receitaContratadaCentavos = null;
  }
  total.receitaContratadaSituacao = situacaoReceita(total.contratos, total.contratosSemValor);
  if (total.receitaContratadaSituacao === "INDISPONIVEL") total.receitaContratadaCentavos = null;
  total.conversao = total.contatos > 0 ? total.contatosComContrato / total.contatos : null;
  const ordem = (l: LinhaPainel) => (l.campanhaId ? 0 : l.origemCodigo === ORIGEM_DESCONHECIDA ? 2 : l.origemCodigo === SEM_REGISTRO ? 3 : 1);
  return {
    periodo,
    linhas: [...linhas.values()].sort((a, b) => ordem(a) - ordem(b) || b.contratos - a.contratos || b.contatos - a.contatos || a.chave.localeCompare(b.chave)),
    total,
    negociacoesSemOrigem: dados.negociacoesSemOrigem,
    negociacoesHerdadas: dados.negociacoesHerdadas ?? 0,
  };
}

export const ORIGEM_SEM_REGISTRO = SEM_REGISTRO;

/** Período padrão: últimos 30 dias até hoje (America/Sao_Paulo). */
export function periodoPadrao(hojeIso: string) {
  const fim = new Date(`${hojeIso}T12:00:00Z`);
  const inicio = new Date(fim.getTime() - 29 * 86_400_000);
  return { de: inicio.toISOString().slice(0, 10), ate: hojeIso };
}

/**
 * Data civil real AAAA-MM-DD, anos 0001–9999. Revisão adversarial da classe 7 (conversão por campanha): o painel antigo,
 * na mesma tela, aceitava 2026-02-31 (o Date do JavaScript rola para 03/03) e 0000-01-01, e o PostgreSQL recusava no cast
 * (erro 500 em vez de 400). Esta é a regra única; `dataCivil` da conversão usa a mesma.
 */
export function dataCivilValida(texto: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto) || texto.startsWith("0000")) return false;
  const d = new Date(`${texto}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === texto;
}

export function validarPeriodo(de: string, ate: string) {
  if (!dataCivilValida(de) || !dataCivilValida(ate) || de > ate) return false;
  const dias = (Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000;
  return Number.isFinite(dias) && dias <= 731;
}

/**
 * Painel sem valores em reais, para quem não passa pela porta financeira (`podeLerFinanceiro`): receita contratada,
 * receita recebida e orçamento saem como null. As contagens ficam iguais. Sem o orçamento, a tela também não estima
 * o custo por contrato.
 */
export function painelSemValores(p: PainelMarketing): PainelMarketing {
  const linha = (l: LinhaPainel): LinhaPainel => ({ ...l, orcamentoCentavos: null, receitaContratadaCentavos: null,
    receitaContratadaSituacao: "INDISPONIVEL", receitaRecebidaCentavos: null });
  return { ...p, linhas: p.linhas.map(linha), total: linha(p.total) };
}
