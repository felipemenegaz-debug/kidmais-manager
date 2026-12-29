import type { DbExecutor } from "../db/contracts.ts";
import type { DisponibilidadeDataPublica, HorarioCandidatoPublico } from "../disponibilidade/services/models.ts";
import { PACOTES_CONTRATAVEIS_V1, codigoDaOfertaDaDona } from "./pacotes-v1.ts";
import { regrasPublicasDoPacote } from "./disponibilidade-pacote-publica.ts";
import type { SaloesPorConvidados } from "../disponibilidade/services/availability.service.ts";
import { CONVIDADOS_CONSULTA_MAXIMO } from "../fechamentos/convidados-consulta.ts";
import { motivoPacoteNoPeriodo, type OfertaPeriodo } from "./venda-periodo.ts";

import { descontoSobreBase, ehDescontoDeData, PADRAO_CODIGO_DESCONTO_DATA } from "./descontos-dia.ts";
import { centavosPorPontos } from "./modelo-preco.ts";
import { promocaoDoDia, somarDescontos } from "./promocoes-pacote.ts";
import { lerPromocoesPacote } from "./promocoes-pacote-db.ts";

/** Preço do cartão da etapa Pacote. `percentualDia`/`promocao` só quando uma promoção de pacote vale na data. */
export type PrecoCartao = { base: number; liquido: number; percentual: number; faturados: number; percentualDia?: number; promocao?: { nome: string; percentual: number } };

type FaixaCartao = { exata: boolean; tipo: string; min: number; max: number | null; valor: string };

export function precoDoMinimo(linhas: FaixaCartao[], minimo: number) {
  const exatas = linhas.filter(l => l.exata);
  const categoria = exatas.length ? exatas : linhas;
  const pontos = categoria.filter(l => l.tipo === "PONTO");
  if (pontos.length) {
    const calculo = centavosPorPontos(pontos.map(p => ({ convidados: p.min, valor: p.valor })), minimo);
    return calculo ? calculo.centavos / 100 : null;
  }
  // Mesma precedência da cotação: faixa aplicável exata antes de GERAL, depois maior início.
  const faixa = linhas.filter(l => l.min <= minimo && (l.max === null || l.max >= minimo))
    .sort((a, b) => Number(b.exata) - Number(a.exata) || b.min - a.min)[0];
  if (!faixa) return null;
  return Math.round(Number(faixa.valor) * 100) * (faixa.tipo === "POR_CONVIDADO" ? minimo : 1) / 100;
}

type Linha = Parameters<typeof regrasPublicasDoPacote>[0][number] & {
  pacote: string; minimo: number | null; maximo: number | null;
  precos_cartao?: FaixaCartao[];
  percentual_cartao?: number;
  desconto_codigo_cartao?: string | null;
  datas_com_preco: string[]; saloes: string[];
};

// A existência de preço segue a categoria e a precedência de buscarPrecoPacoteAplicavel.
// Entre pontos consecutivos a cotação interpola, inclusive nos dois extremos.
const tabelaECategoria = (dia: string, configuracao: string) => `
  JOIN LATERAL (
    SELECT (array_agg(t.id))[1] AS id FROM tabelas_preco t
     WHERE t.empresa_id = p.empresa_id AND t.publicada_em IS NOT NULL AND t.substituida_em IS NULL
       AND t.vigencia_inicio <= ${dia}::date AND (t.vigencia_fim IS NULL OR t.vigencia_fim >= ${dia}::date)
     HAVING count(*) = 1
  ) tabela ON true
  JOIN LATERAL (
    SELECT cat.categoria_horario FROM regras_categoria_horario cat
     WHERE cat.ativo AND cat.dia_semana = extract(isodow FROM ${dia}::date)
       AND cat.configuracao_agenda_id = ${configuracao}
       AND cat.vigencia_inicio <= ${dia}::date AND (cat.vigencia_fim IS NULL OR cat.vigencia_fim >= ${dia}::date)
     ORDER BY cat.vigencia_inicio DESC LIMIT 1
  ) categoria ON true`;

// Só no caminho com convidados (20/12/2026, disponibilidade lenta): antes, para cada linha pacote×regra e cada dia, a
// consulta buscava a tabela do dia, a categoria do dia e checava o preço. Agora cada coisa é calculada uma vez:
//   regras_oferta     — (pacote, convidados faturados, configuração, dia da semana) distintos das regras da empresa;
//   dias_oferta       — tabela de preço do dia (só quando há UMA vigente: HAVING count(*) = 1);
//   categorias_oferta — categoria por (configuração, dia), a de maior vigencia_inicio;
//   precos_oferta     — o CASE de PONTO/exata/GERAL por combinação distinta (pacote, convidados, tabela, categoria);
//   datas_oferta      — as datas, em ordem, por (pacote, configuração, dia da semana), juntadas à linha por LEFT JOIN.
// A empresa da tabela é $1 porque a consulta principal só traz pacotes de p.empresa_id = $1. regras_oferta cobre um
// superconjunto das linhas da consulta principal (sem o filtro de código $4): sobra só trabalho, nunca falta data.
const ctesDatasComPreco = `WITH regras_oferta AS MATERIALIZED (
  SELECT DISTINCT p.id AS pacote_id, greatest($5::int, p.convidados_minimos) AS convidados, r.configuracao_agenda_id, r.dia_semana
    FROM pacotes p
    JOIN regras_disponibilidade_pacote r ON r.pacote_id = p.id AND r.ativo
     AND r.vigencia_inicio <= $3::date AND (r.vigencia_fim IS NULL OR r.vigencia_fim >= $2::date)
   WHERE p.empresa_id = $1::uuid AND p.ativo AND p.vigente AND p.arquivado_em IS NULL
), dias_oferta AS MATERIALIZED (
  SELECT dia::date AS dia, tabela.id AS tabela_id
    FROM generate_series($2::date::timestamp, $3::date::timestamp, interval '1 day') dia
    JOIN LATERAL (
      SELECT (array_agg(t.id))[1] AS id FROM tabelas_preco t
       WHERE t.empresa_id = $1::uuid AND t.publicada_em IS NOT NULL AND t.substituida_em IS NULL
         AND t.vigencia_inicio <= dia::date AND (t.vigencia_fim IS NULL OR t.vigencia_fim >= dia::date)
       HAVING count(*) = 1
    ) tabela ON true
), categorias_oferta AS MATERIALIZED (
  SELECT cfg.id AS configuracao_id, d.dia, extract(isodow FROM d.dia)::int AS dia_semana, d.tabela_id, categoria.categoria_horario
    FROM (SELECT DISTINCT configuracao_agenda_id AS id FROM regras_oferta) cfg
    CROSS JOIN dias_oferta d
    JOIN LATERAL (
      SELECT cat.categoria_horario FROM regras_categoria_horario cat
       WHERE cat.ativo AND cat.dia_semana = extract(isodow FROM d.dia)
         AND cat.configuracao_agenda_id = cfg.id
         AND cat.vigencia_inicio <= d.dia AND (cat.vigencia_fim IS NULL OR cat.vigencia_fim >= d.dia)
       ORDER BY cat.vigencia_inicio DESC LIMIT 1
    ) categoria ON true
), precos_oferta AS MATERIALIZED (
  SELECT k.* FROM (
    SELECT DISTINCT ro.pacote_id, ro.convidados, cc.tabela_id, cc.categoria_horario
      FROM regras_oferta ro
      JOIN (SELECT DISTINCT configuracao_id, dia_semana, tabela_id, categoria_horario FROM categorias_oferta) cc
        ON cc.configuracao_id = ro.configuracao_agenda_id AND cc.dia_semana = ro.dia_semana
  ) k
  WHERE (
    SELECT CASE
      WHEN count(*) FILTER (WHERE ponto AND exata) > 0 THEN
        k.convidados BETWEEN min(convidados_min) FILTER (WHERE ponto AND exata) AND max(convidados_min) FILTER (WHERE ponto AND exata)
      WHEN count(*) FILTER (WHERE exata) = 0 AND count(*) FILTER (WHERE ponto) > 0 THEN
        k.convidados BETWEEN min(convidados_min) FILTER (WHERE ponto) AND max(convidados_min) FILTER (WHERE ponto)
      ELSE bool_or(convidados_min <= k.convidados AND (convidados_max IS NULL OR convidados_max >= k.convidados)) END
    FROM (SELECT pp.*, pp.tipo_calculo = 'PONTO' AS ponto, pp.categoria_horario = k.categoria_horario AS exata
            FROM precos_pacote pp WHERE pp.ativo AND pp.tabela_preco_id = k.tabela_id AND pp.pacote_id = k.pacote_id
              AND pp.categoria_horario IN (k.categoria_horario, 'GERAL')) precos)
), datas_oferta AS MATERIALIZED (
  SELECT ro.pacote_id, ro.configuracao_agenda_id, ro.dia_semana, array_agg(c.dia::text ORDER BY c.dia) AS datas
    FROM regras_oferta ro
    JOIN categorias_oferta c ON c.configuracao_id = ro.configuracao_agenda_id AND c.dia_semana = ro.dia_semana
    JOIN precos_oferta o ON o.pacote_id = ro.pacote_id AND o.convidados = ro.convidados
     AND o.tabela_id = c.tabela_id AND o.categoria_horario = c.categoria_horario
   GROUP BY ro.pacote_id, ro.configuracao_agenda_id, ro.dia_semana
)`;

// Linha sem regra (LEFT JOIN) ou sem nenhuma data com preço: lista vazia, como no ARRAY(...) de antes.
const datasComPreco = "COALESCE(datas.datas, ARRAY[]::text[])";
const juncaoDatasComPreco = `
      LEFT JOIN datas_oferta datas ON datas.pacote_id = p.id AND datas.configuracao_agenda_id = r.configuracao_agenda_id
       AND datas.dia_semana = r.dia_semana`;

// Apenas para a etapa Pacote: preços da data e configuração escolhidas, no mesmo lote das regras.
const precosCartao = `(SELECT jsonb_agg(jsonb_build_object(
      'exata', pp.categoria_horario = categoria.categoria_horario, 'tipo', pp.tipo_calculo,
      'min', pp.convidados_min, 'max', pp.convidados_max, 'valor', pp.valor::text) ORDER BY pp.convidados_min)
    FROM precos_pacote pp
    ${tabelaECategoria("$2", "$5::uuid")}
    WHERE pp.ativo AND pp.pacote_id = p.id AND pp.tabela_preco_id = tabela.id
      AND pp.categoria_horario IN (categoria.categoria_horario, 'GERAL'))`;

// A regra de desconto que a cotação escolhe para a data e o horário do cartão ($2 e $5): percentual e código da mesma linha.
const juncaoDescontoCartao = `
      LEFT JOIN LATERAL (SELECT d.percentual, d.codigo FROM regras_desconto_pacote d
               WHERE d.ativo AND d.pacote_id = p.id AND d.dia_semana = extract(isodow FROM $2::date)
                 AND (d.configuracao_agenda_id = $5::uuid OR d.configuracao_agenda_id IS NULL)
                 AND d.vigencia_inicio <= $2::date AND (d.vigencia_fim IS NULL OR d.vigencia_fim >= $2::date)
               ORDER BY CASE WHEN d.configuracao_agenda_id = $5::uuid THEN 0 ELSE 1 END,
                        CASE WHEN d.codigo ~ '${PADRAO_CODIGO_DESCONTO_DATA}' THEN 0 ELSE 1 END, d.prioridade, d.vigencia_inicio DESC
               LIMIT 1) desconto_cartao ON true`;

export async function ofertasDoIntervalo(db: DbExecutor, empresa: string, kidmais: boolean, inicio: string, fim: string, convidados?: number, porSalao = false, configuracaoCartao?: string, quantidadeCartao?: number) {
  // $4 só liga o filtro do endereço da dona (null em /b). Desde a F2 todo código V1 também casa com o padrão de código
  // livre, então na dona o filtro efetivo é "código em maiúsculas" (sete V1 + extras); o corte fino é codigoDaOfertaDaDona.
  const params: unknown[] = [empresa, inicio, fim, kidmais ? PACOTES_CONTRATAVEIS_V1.map(p => p.codigo) : null];
  if (convidados) params.push(convidados);
  const incluirPrecoCartao = !convidados && Boolean(configuracaoCartao);
  if (incluirPrecoCartao) params.push(configuracaoCartao);
  const { rows } = await db.query<Linha>(`${convidados ? ctesDatasComPreco : ""}
    SELECT p.codigo AS pacote, p.convidados_minimos AS minimo, p.convidados_maximos AS maximo,
           ${incluirPrecoCartao ? precosCartao + ` AS precos_cartao,
             desconto_cartao.percentual AS percentual_cartao, desconto_cartao.codigo AS desconto_codigo_cartao,` : ""}
           r.dia_semana, r.estado, r.configuracao_agenda_id::text AS configuracao_id,
           c.codigo, r.vigencia_inicio::text, r.vigencia_fim::text,
           ${convidados ? datasComPreco : "ARRAY[]::text[]"} AS datas_com_preco,
           ${porSalao ? "ARRAY(SELECT ps.salao_id::text FROM pacote_saloes ps WHERE ps.pacote_id = p.id)" : "ARRAY[]::text[]"} AS saloes
      FROM pacotes p
      LEFT JOIN regras_disponibilidade_pacote r ON r.pacote_id = p.id AND r.ativo
       AND r.vigencia_inicio <= $3::date AND (r.vigencia_fim IS NULL OR r.vigencia_fim >= $2::date)
      LEFT JOIN configuracao_agenda c ON c.id = r.configuracao_agenda_id${convidados ? juncaoDatasComPreco : ""}${incluirPrecoCartao ? juncaoDescontoCartao : ""}
     WHERE p.empresa_id = $1::uuid AND p.ativo AND p.vigente AND p.arquivado_em IS NULL
       AND ($4::text[] IS NULL OR p.codigo = ANY($4::text[]) OR p.codigo ~ '^[A-Z][A-Z0-9_]{1,49}$')
     ORDER BY p.codigo, r.vigencia_inicio`, params);
  // Promoção de pacote (154) no preço do cartão, pela mesma regra da cotação (pricing.service): a maior que vale para a data
  // da festa, somada ao desconto do dia, com teto de 50%. Sem a 154 ou sem promoção, o cartão fica como antes.
  let promocaoCartao: { nome: string; percentual: number } | null = null;
  if (incluirPrecoCartao && quantidadeCartao) {
    const { hoje, promocoes } = await lerPromocoesPacote(db, empresa, inicio);
    const promo = hoje ? promocaoDoDia(promocoes, inicio, hoje) : null;
    promocaoCartao = promo ? { nome: promo.nome, percentual: promo.percentual } : null;
  }
  const pacotes = new Map<string, OfertaPeriodo & { precosAplicaveis?: Set<string>; precoNoMinimo?: number | null; precoData?: PrecoCartao | null }>();
  for (const row of rows) {
    // F2 (09/12/2026): na dona, os sete V1 e os extras dela (P_…); a mesma regra da lista (oferta-publica) e da cotação.
    if (kidmais && !codigoDaOfertaDaDona(row.pacote)) continue;
    let pacote = pacotes.get(row.pacote);
    if (!pacote) {
      const faturados = Math.max(quantidadeCartao ?? 0, row.minimo ?? 0);
      const base = incluirPrecoCartao && quantidadeCartao && (!row.maximo || quantidadeCartao <= row.maximo)
        ? precoDoMinimo(row.precos_cartao ?? [], faturados) : null;
      const percentualDia = Number(row.percentual_cartao ?? 0);
      // Desconto de uma data não soma promoção, como na cotação.
      const promocao = ehDescontoDeData(row.desconto_codigo_cartao) ? null : promocaoCartao;
      const percentual = somarDescontos(percentualDia, promocao?.percentual ?? 0);
      const precoData: PrecoCartao | null = base === null ? null : {
        base, faturados, percentual, liquido: descontoSobreBase(base, percentual).aplicado,
        ...(promocao ? { percentualDia, promocao } : {}),
      };
      pacote = { ...(incluirPrecoCartao && quantidadeCartao ? { precoData } : {}), codigo: row.pacote, convidadosMinimos: row.minimo, convidadosMaximos: row.maximo, disponibilidade: [],
        ...(incluirPrecoCartao && row.minimo ? { precoNoMinimo: precoDoMinimo(row.precos_cartao ?? [], row.minimo) } : {}),
        saloesPermitidos: row.saloes, ...(convidados ? { precosAplicaveis: new Set<string>() } : {}) };
      pacotes.set(row.pacote, pacote);
    }
    for (const data of row.datas_com_preco ?? []) pacote.precosAplicaveis?.add(data + "/" + row.configuracao_id);
    if (row.configuracao_id) pacote.disponibilidade.push(...regrasPublicasDoPacote([row]));
  }
  return [...pacotes.values()];
}

/** O que o cliente pode comprar em cada período livre de um dia; só o que o selo de desconto usa. */
export type VendaDoDia = { data: string; periodos: { configuracaoId: string; status: string; motivoComercial?: string; horarios: { status: string; pacotesVendaveis?: string[] }[] }[] };

/**
 * Quantidades em que o preço de algum pacote COMEÇA a existir depois do mínimo dele (tabela com buraco ou que inicia mais
 * alto). Com o preço cobrindo desde o mínimo, o caso normal, a lista é vazia.
 */
async function iniciosDePreco(db: DbExecutor, empresa: string, inicio: string, fim: string): Promise<number[]> {
  const { rows } = await db.query<{ quantidade: number }>(`
    WITH precos AS (
      SELECT pp.pacote_id, pp.tabela_preco_id, pp.categoria_horario, pp.tipo_calculo = 'PONTO' AS ponto, pp.convidados_min, pp.convidados_max,
             COALESCE(p.convidados_minimos, 1) AS minimo,
             min(pp.convidados_min) OVER (PARTITION BY pp.pacote_id, pp.tabela_preco_id, pp.categoria_horario, pp.tipo_calculo) AS primeiro
        FROM precos_pacote pp
        JOIN pacotes p ON p.id = pp.pacote_id AND p.empresa_id = $1::uuid AND p.ativo AND p.vigente AND p.arquivado_em IS NULL
        JOIN tabelas_preco t ON t.id = pp.tabela_preco_id AND t.empresa_id = p.empresa_id AND t.publicada_em IS NOT NULL AND t.substituida_em IS NULL
         AND t.vigencia_inicio <= $3::date AND (t.vigencia_fim IS NULL OR t.vigencia_fim >= $2::date)
       WHERE pp.ativo
    )
    SELECT DISTINCT a.convidados_min::int AS quantidade FROM precos a
     WHERE a.convidados_min > a.minimo
       AND CASE WHEN a.ponto THEN a.convidados_min = a.primeiro ELSE NOT EXISTS (
         SELECT 1 FROM precos b WHERE NOT b.ponto AND b.pacote_id = a.pacote_id AND b.tabela_preco_id = a.tabela_preco_id
           AND b.categoria_horario = a.categoria_horario AND b.convidados_min < a.convidados_min
           AND (b.convidados_max IS NULL OR b.convidados_max >= a.convidados_min - 1)) END`, [empresa, inicio, fim]);
  return rows.map((r) => Number(r.quantidade));
}

/**
 * Venda ao cliente em cada dia, para a Agenda do painel (28/12/2026): tudo o que ALGUM cliente veria à venda. O painel não
 * tem número de convidados e a venda só começa em poucos deles: 1 (a oferta cobra a partir do mínimo de cada pacote), o
 * mínimo de cada salão e onde um preço começa. Para cada um roda a mesma oferta do cliente, e o resultado é a união.
 */
export async function vendaDosDias(db: DbExecutor, empresa: string, dona: boolean, dias: DisponibilidadeDataPublica[], saloes: SaloesPorConvidados): Promise<VendaDoDia[]> {
  if (!dias.length) return [];
  const inicio = dias[0]!.data, fim = dias[dias.length - 1]!.data;
  const quantidades = [...new Set([1, ...saloes.minimos, ...await iniciosDePreco(db, empresa, inicio, fim)])].filter((n) => n >= 1 && n <= CONVIDADOS_CONSULTA_MAXIMO);
  const porQuantidade: DisponibilidadeDataPublica[][] = [];
  for (const n of quantidades) {
    const livres = new Map([...saloes.livres].map(([horario, para]) => [horario, para(n)] as const));
    const ofertas = await ofertasDoIntervalo(db, empresa, dona, inicio, fim, n, livres.size > 0);
    porQuantidade.push(dias.map((dia) => aplicarOferta(dia, ofertas, dona, n, livres)));
  }
  return dias.map((dia, d) => ({ data: dia.data, periodos: dia.periodos.map((p, i) => {
    const versoes = porQuantidade.map((lista) => lista[d]!.periodos[i]!);
    const aVenda = versoes.some((v) => v.status === "DISPONIVEL");
    const motivo = aVenda ? undefined : versoes[0]!.motivoComercial;
    return {
      configuracaoId: p.configuracaoId, status: aVenda ? "DISPONIVEL" : "INDISPONIVEL", ...(motivo ? { motivoComercial: motivo } : {}),
      horarios: p.horarios.map((_h, k) => {
        const pacotes = [...new Set(versoes.flatMap((v) => v.horarios[k]!.pacotesVendaveis ?? []))];
        return { status: versoes.some((v) => v.horarios[k]!.status === "DISPONIVEL") ? "DISPONIVEL" : "INDISPONIVEL", pacotesVendaveis: pacotes };
      }),
    };
  }) }));
}

export function aplicarOferta(dia: DisponibilidadeDataPublica, ofertas: OfertaPeriodo[], kidmais: boolean, n: number, saloesLivres?: ReadonlyMap<HorarioCandidatoPublico, string[]>): DisponibilidadeDataPublica {
  const semRegras = !ofertas.some(p => p.disponibilidade.length);
  const periodos = dia.periodos.map(p => {
    if (p.status !== "DISPONIVEL") return p;
    const elegiveis = ofertas.filter(o => motivoPacoteNoPeriodo(o, kidmais, n, dia.data, p.configuracaoId) === null);
    let minimo = Infinity;
    const horarios = p.horarios.map(h => {
      if (h.status !== "DISPONIVEL") return h;
      const livres = saloesLivres?.get(h);
      const vendaveis = elegiveis.filter(o => !livres || livres.some(id => !o.saloesPermitidos?.length || o.saloesPermitidos.includes(id)));
      for (const o of vendaveis) minimo = Math.min(minimo, o.convidadosMinimos ?? n);
      return { ...h, pacotesVendaveis: vendaveis.map(o => o.codigo), status: vendaveis.length ? "DISPONIVEL" as const : "INDISPONIVEL" as const };
    });
    if (Number.isFinite(minimo)) {
      return { ...p, horarios, ...(minimo > n ? { minimoFaturavel: minimo, avisoMinimoFaturavel: `Para ${n} convidados, a cobrança começa em ${minimo} convidados.` } : {}) };
    }
    const motivoComercial = semRegras ? "O buffet não tem venda online configurada para este intervalo." : `Sem pacote para ${n} convidados nesta data e período.`;
    return { ...p, status: "INDISPONIVEL" as const, motivoComercial, horarios };
  });
  const automaticos = ofertas.filter(o => !(kidmais && o.codigo === "PIZZA_PARTY") && o.disponibilidade.some(r => r.estado === "DISPONIVEL"));
  const minimo = Math.min(...automaticos.map(o => o.convidadosMinimos ?? 1));
  return { ...dia, periodos, ...(Number.isFinite(minimo) && minimo > n ? { minimoFaturavel: minimo } : {}) };
}
