import type { DbExecutor } from "../db/contracts.ts";
import { ambienteDoDeploy } from "../oportunidades/ambiente.ts";
import { SQL_MENSAGEM_PROPOSTA } from "../oportunidades/mensagem-proposta.ts";
import { sqlSinalSemBaixaNoInstante, sqlSituacaoSinalNoInstante, SITUACOES_SINAL_PREVISTO } from "../financeiro/sinais-pre-reserva.ts";
import { dataBrasiliaSql, sqlDataRecebimento } from "../financeiro/data-recebimento.ts";
import { SQL_ATRIBUICAO_OPORTUNIDADE } from "./atribuicao.ts";
import { MarketingError } from "./erros.ts";
import { dataCivilValida, SQL_CONTRATO_IMPORTADO, SQL_VALOR_CONTRATADO, validarPeriodo } from "./metricas.ts";
import { ORIGEM_DESCONHECIDA } from "./origens.ts";
import { hojeSaoPaulo } from "./utm.ts";

/**
 * Conversão por campanha (decisões de Felipe de 03/12/2026; nota "Revisao conversao por campanha 20261203").
 * Módulo ÚNICO de leitura: a rota do painel, o Copiloto e o MCP chamam `resumoConversaoCampanha` e
 * `detalheConversaoCampanha` e não calculam nada. Resumo e detalhe saem da MESMA base (`carregarBaseConversao`) e das
 * MESMAS funções puras (`itensDoIndicador`): cada número do resumo é o tamanho (ou a soma) da lista do detalhe.
 *
 * Definições (versão VERSAO_DEFINICOES):
 *   oportunidade      negociação com o contato vinculado a ela, contato sem negociação ou negociação sem contato;
 *   pessoa            cliente (o principal, se mesclado); sem cliente, telefone normalizado — que aponta para o cliente
 *                     quando exatamente um cliente tem aquele telefone; sem telefone, a própria oportunidade;
 *   cartões visíveis  o mesmo corte de ambiente da lista de contatos do Marketing: cartão do Wall-e de outro ambiente
 *                     não entra (nem no "medido desde"); cartão anonimizado CONTA, mas sem campanha, nome de campanha
 *                     nem motivo de correção (a regra do detalhe de Marketing fora da revisão de privacidade);
 *   linha             atribuição efetiva da oportunidade (SQL_ATRIBUICAO_OPORTUNIDADE): campanha; origem conhecida sem
 *                     campanha (indicação, orgânico...); origem desconhecida (inclusive contato só de WhatsApp sem
 *                     atribuição, na leitura); origem não registrada; "anterior à medição" quando a oportunidade começou
 *                     (data conhecida) antes do primeiro contato registrado da empresa ("medido desde") E não tem
 *                     campanha nem origem (atribuição registrada vence; decisão de 03/12/2026). Sem primeiro contato
 *                     não há medição: nada vai para "anterior" e o cabeçalho avisa;
 *   atribuição        a VIGENTE no momento da leitura: a data de referência corta os fatos (contatos, propostas,
 *                     contratos, lançamentos), não a atribuição — uma correção feita depois reapresenta todo período
 *                     (e aparece em `correcoesDepoisDoPeriodo`);
 *   id da pessoa      opaco e estável (`cliente:<uuid>` ou `pessoa:<id da primeira oportunidade>`); a chave por telefone
 *                     é só interna e nunca sai do módulo;
 *   proposta enviada  só evidência disponível até a referência: REGISTRADA (ação "Enviar proposta" FEITA),
 *                     IDENTIFICADA_NA_CONVERSA (regra única de mensagem-proposta.ts) e, sem nenhuma das duas,
 *                     INFERIDA_PELA_ETAPA (marco Contrato/Sinal/Fechada ou contrato criado, datada pelo primeiro deles):
 *                     sem data de envio, só entra na safra. Nível e primeira data escolhidos DEPOIS do corte. Revisão não
 *                     conta de novo;
 *   safra (estado)    partição por pessoa: assinou > em aberto > perdida (assinaram + em aberto + perdidas = contatos),
 *                     avaliada por oportunidade; quem assinou e tem outra oportunidade aberta leva `outrasEmAberto`;
 *   contrato          conta pela data `assinado_em`, qualquer que seja o status atual; cancelamento conta pela data
 *                     `cancelado_em`, com valor, sem tirar o contrato do mês da assinatura. Contrato importado não tem
 *                     data de assinatura confiável: fica fora de todo período, na lacuna "sem data de assinatura";
 *   recebido          recebimentos CONFIRMADOS − estornos CONFIRMADOS − devoluções CONCLUÍDAS, cada um pela própria data
 *                     civil: recebimento pela MESMA expressão do Financeiro (data-recebimento.ts: baixa manual à
 *                     meia-noite UTC = a data escolhida; Pix da pré-reserva = instante real em São Paulo); estorno e
 *                     devolução pelo instante real em São Paulo. A seleção e o corte usam a mesma data civil;
 *                     sinal Pix da pré-reserva confirmado no período fica FORA do recebido, em "recebido sem contrato
 *                     vinculado", quando NA REFERÊNCIA ainda estava em garantia ou como crédito do contrato e sem baixa
 *                     (situação reconstruída pelas datas da formalização, reversão, devolução e da garantia);
 *   perda             pela data `perdida_em`; perda legada sem data não retroage: só conta como perdida numa leitura
 *                     com referência hoje ou depois (limitação PERDA_SEM_DATA na cobertura);
 *   importado         a lacuna só existe a partir do instante da integração (`contrato_importacoes.conferido_em`);
 *   taxa              denominador 0 → valor null ("sem dados"); denominador < 10 → basePequena (a tela mostra "2 de 3");
 *   valores           sem a permissão financeira resolvida pelo servidor, todo valor em reais vem como
 *                     { indisponivel: "SEM_PERMISSAO_FINANCEIRO" } (nunca 0), no resumo e no detalhe.
 * Datas em America/Sao_Paulo, períodos inclusivos. Fatos depois da data de referência não entram.
 */
export const VERSAO_DEFINICOES = "conversao-campanha/2026-12-03.5";
export const UNIVERSO = "contatos registrados";

export const SEM_PERMISSAO_FINANCEIRO = { indisponivel: "SEM_PERMISSAO_FINANCEIRO" } as const;
export type ValorReais = number | null | typeof SEM_PERMISSAO_FINANCEIRO;

export type Leitura = "SAFRA" | "MOVIMENTO";
export type Unidade = "PESSOA" | "PEDIDO" | "OPORTUNIDADE" | "CONTRATO" | "LANCAMENTO" | "SINAL";
export type NivelProposta = "REGISTRADA" | "IDENTIFICADA_NA_CONVERSA" | "INFERIDA_PELA_ETAPA";
export type TipoLinha = "CAMPANHA" | "ORIGEM" | "DESCONHECIDA" | "NAO_REGISTRADA" | "ANTERIOR_A_MEDICAO" | "TOTAL";
export const LINHA_TOTAL = "total";
/** Notas do cabeçalho: o que a leitura corta e o que não corta (vão junto para a tela, o Copiloto e o MCP). */
export const NOTAS_DEFINICOES = [
  "A data de referência corta os fatos (contatos, propostas, contratos, cancelamentos e lançamentos); a campanha de cada oportunidade é a atribuição vigente no momento da leitura, mesmo que corrigida depois do período.",
  "Contratos importados não têm data de assinatura confiável: ficam fora de todo período e aparecem como lacuna a partir do dia em que foram integrados.",
  "A cobertura é sempre parcial: propostas enviadas sem nenhum registro, mensagem ou etapa não são mensuráveis.",
] as const;

export type FiltroConversao = {
  /** Empresa COMPROVADA pelo servidor (sessão/tenant), nunca vinda do pedido. */
  empresaId: string;
  de: string;
  ate: string;
  unidadeId?: string | null;
  /** Data de referência (inclusiva): fatos posteriores não entram. Precisa ser igual ou posterior a `ate`. */
  referencia: string;
  /** Permissões já resolvidas pelo servidor. `valores`: pode ver valores em reais. */
  permissoes: { valores: boolean };
  /** Instante da leitura (testes); padrão: agora. */
  agora?: Date;
};

// ---------------------------------------------------------------------------------------------------------------
// Base (uma ida ao banco por tabela; tudo o mais é puro)
// ---------------------------------------------------------------------------------------------------------------
export type OportunidadeBase = {
  id: string; tipo: "CONTATO" | "FECHAMENTO"; contatoId: string | null; fechamentoId: string | null; clienteId: string | null;
  nome: string; clienteChave: string | null; telefone: string | null; clienteTelefone: string | null;
  contatoEm: string | null; inicioEm: string | null; canal: string | null;
  campanhaId: string | null; campanhaNome: string | null; origemCodigo: string | null; fonteAtribuicao: string | null;
  /** Alvo da atribuição que dá o crédito (`FECHAMENTO:<id>`, `CLIENTE:<id>`, `CONTATO:<id>`); null sem atribuição registrada. */
  atribuicaoAlvo: string | null;
  propostaRegistradaEm: string | null; propostaConversaEm: string | null;
  /** Data do primeiro marco (Contrato, Sinal, Fechada) ou contrato criado que sustenta a inferência; null sem inferência. */
  propostaInferidaEm: string | null;
  perdida: boolean; perdidaEm: string | null; perdaMotivo: string | null;
  /** Cartão do Wall-e anonimizado: conta, mas sem campanha (regra do detalhe de Marketing). */
  anonimizado: boolean;
  /**
   * Interno (nunca sai do módulo): as vigentes de cada nível da cadeia de crédito, para a trilha decidir se uma correção
   * MUDOU a atribuição efetiva (estado anterior × novo). Ausente: a trilha usa só `atribuicaoAlvo`.
   */
  cadeia?: CadeiaAtribuicao;
};
export type NivelAtribuicao = { campanhaId: string | null; origemCodigo: string };
export type CadeiaAtribuicao = {
  fechamento: NivelAtribuicao | null; cliente: NivelAtribuicao | null; contato: NivelAtribuicao | null;
  /** É a primeira negociação do cliente (a única que herda a origem do cliente). */
  primeiraDoCliente: boolean; clienteId: string | null; whatsapp: boolean;
};
export type ContratoBase = {
  id: string; oportunidadeId: string; nome: string; assinadoEm: string | null; canceladoEm: string | null;
  valorCentavos: number | null; importado: boolean;
};
export type LancamentoBase = { id: string; contratoId: string; tipo: "RECEBIMENTO" | "ESTORNO" | "DEVOLUCAO"; em: string; centavos: number };
export type SinalBase = { id: string; oportunidadeId: string; nome: string; em: string; centavos: number };
export type CorrecaoBase = {
  id: string; alvoTipo: "CLIENTE" | "FECHAMENTO" | "CONTATO"; alvoId: string; data: string; registradoEm: string; motivo: string | null;
  autor: string | null; anterior: { campanhaId: string | null; campanhaNome: string | null; origemCodigo: string };
  nova: { campanhaId: string | null; campanhaNome: string | null; origemCodigo: string };
  /** Correção de cartão anonimizado: motivo e campanhas já chegam cortados (só a origem fica). */
  anonimizada: boolean;
  /** Interno (nunca sai do módulo): estado anterior e novo do nível corrigido, sem corte, para a trilha. */
  estados?: { anterior: NivelAtribuicao; nova: NivelAtribuicao };
};
export type BaseConversao = {
  medidoDesde: string | null;
  oportunidades: OportunidadeBase[];
  contratos: ContratoBase[];
  lancamentos: LancamentoBase[];
  sinais: SinalBase[];
  correcoes: CorrecaoBase[];
  /** Conversas do WhatsApp com mensagem recebida no período e sem cartão; null quando não mensurável. */
  conversasSemCartao: number | null;
};

const SP = "America/Sao_Paulo";
const dia = (coluna: string) => `((${coluna}) AT TIME ZONE '${SP}')::date::text`;
/** Instante em que termina (exclusivo) o dia civil `parametro` em São Paulo: só os fatos necessários saem do banco. */
const fimDoDia = (parametro: string) => `((${parametro}::date + 1)::timestamp AT TIME ZONE '${SP}')`;
/**
 * O MESMO corte de ambiente da lista de contatos do Marketing (contatos.ts, CORTE_AMBIENTE_WALLE) e de
 * `exigirContatoEditavel`: cartão do Wall-e de outro ambiente não é visível.
 */
const corteAmbiente = (alias: string, parametro: string) =>
  ` AND NOT EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades wo WHERE wo.contato_id = ${alias}.id AND wo.ambiente IS DISTINCT FROM ${parametro}::text)`;
/** A mesma condição de anonimização da lista de contatos (contatos.ts, ANONIMIZADO_WALLE). */
const anonimizado = (contato: string) =>
  `EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades wa WHERE wa.contato_id = ${contato} AND wa.anonimizado_em IS NOT NULL)`;

/** Data civil real AAAA-MM-DD (2027-02-31 não existe). Caminho comum aos três canais (validarFiltro). */
/** Ano 0000 existe no Date do JavaScript, mas o PostgreSQL recusa no cast para date. Uma só regra com o painel antigo. */
export function dataCivil(texto: string) {
  return dataCivilValida(texto);
}

export function validarFiltro(f: FiltroConversao) {
  if (!dataCivil(f.de) || !dataCivil(f.ate) || !validarPeriodo(f.de, f.ate)) throw new MarketingError("MARKETING_PERIODO_INVALIDO", "Período inválido (até 2 anos, início antes do fim).", 400);
  if (!dataCivil(f.referencia) || f.referencia < f.ate) {
    throw new MarketingError("MARKETING_REFERENCIA_INVALIDA", "A data de referência precisa ser igual ou posterior ao fim do período.", 400);
  }
}

export async function carregarBaseConversao(tx: DbExecutor, filtro: FiltroConversao): Promise<BaseConversao> {
  validarFiltro(filtro);
  const empresa = filtro.empresaId;
  const ambiente = ambienteDoDeploy();
  const medido = await tx.query<{ d: string | null }>(
    `SELECT ${dia("min(k.recebido_em)")} AS d FROM marketing_contatos k WHERE k.empresa_id = $1::uuid${corteAmbiente("k", "$2")}`, [empresa, ambiente]);

  const ops = await tx.query<Record<string, string | boolean | null>>(
    `WITH base AS (
       SELECT k.id AS contato_id, f.id AS fechamento_id FROM marketing_contatos k
         LEFT JOIN fechamentos f ON f.id = k.fechamento_id AND f.empresa_id = k.empresa_id
        WHERE k.empresa_id = $1::uuid${corteAmbiente("k", "$3")}
       UNION ALL
       -- Negociação sem cartão VISÍVEL (o de outro ambiente não conta): entra como negociação sem contato.
       SELECT NULL::uuid, f.id FROM fechamentos f
        WHERE f.empresa_id = $1::uuid AND NOT EXISTS (SELECT 1 FROM marketing_contatos k0 WHERE k0.empresa_id = $1::uuid AND k0.fechamento_id = f.id${corteAmbiente("k0", "$3")})
     )
     SELECT coalesce(f.id, k.id)::text AS id, CASE WHEN f.id IS NULL THEN 'CONTATO' ELSE 'FECHAMENTO' END AS tipo,
            k.id::text AS contato_id, f.id::text AS fechamento_id, cl.id::text AS cliente_id,
            coalesce(cl.nome_completo, k.nome, 'Sem nome') AS nome, coalesce(clp.id, cl.id)::text AS cliente_chave,
            k.telefone, coalesce(clp.telefone, cl.telefone) AS cliente_telefone,
            ${dia("k.recebido_em")} AS contato_em, ${dia("least(k.recebido_em, f.iniciado_em)")} AS inicio_em,
            coalesce(k.canal_atendimento, a.canal_atendimento) AS canal,
            a.campanha_id::text AS campanha_id, cp.nome AS campanha_nome, a.origem_codigo, a.fonte AS fonte_atribuicao,
            ae.alvo_tipo || ':' || ae.alvo_id::text AS atribuicao_alvo,
            ${dia("pr.registrada")} AS proposta_registrada_em, ${dia("pc.conversa")} AS proposta_conversa_em,
            ${dia(`least(
              (SELECT min(mc.ocorrido_em) FROM oportunidades_marcos mc WHERE mc.empresa_id = $1::uuid AND mc.fechamento_id = f.id AND mc.etapa IN ('Contrato','Sinal','Fechada')),
              (SELECT min(ct.criado_em) FROM contratos ct WHERE ct.fechamento_id = f.id))`)} AS proposta_inferida_em,
            coalesce(${anonimizado("k.id")}, false) AS anonimizado,
            CASE WHEN f.id IS NOT NULL THEN f.status IN ('CANCELADO','RECUSADO','EXPIRADO') ELSE k.status = 'DESCARTADO' END AS perdida,
            CASE WHEN f.id IS NOT NULL THEN ${dia("f.perdida_em")} ELSE ${dia("k.perdida_em")} END AS perdida_em,
            CASE WHEN f.id IS NOT NULL THEN f.perda_motivo ELSE k.perda_motivo END AS perda_motivo,
            fa.campanha_id::text AS cad_f_campanha, fa.origem_codigo AS cad_f_origem,
            ca.campanha_id::text AS cad_c_campanha, ca.origem_codigo AS cad_c_origem,
            ka.campanha_id::text AS cad_k_campanha, ka.origem_codigo AS cad_k_origem, f.cliente_id::text AS cad_cliente,
            (f.id IS NOT NULL AND f.cliente_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fechamentos f0 WHERE f0.empresa_id = f.empresa_id
               AND f0.cliente_id = f.cliente_id AND (f0.iniciado_em, f0.id) < (f.iniciado_em, f.id))) AS cad_primeira,
            coalesce(k.canal_atendimento = 'WHATSAPP', false) AS cad_whatsapp
       FROM base b
       LEFT JOIN marketing_contatos k ON k.id = b.contato_id
       LEFT JOIN fechamentos f ON f.id = b.fechamento_id
       LEFT JOIN clientes cl ON cl.id = coalesce(f.cliente_id, k.cliente_id) AND cl.empresa_id = $1::uuid
       LEFT JOIN clientes clp ON clp.id = cl.cliente_principal_id AND clp.empresa_id = $1::uuid
       LEFT JOIN LATERAL (${SQL_ATRIBUICAO_OPORTUNIDADE}) a ON true
       LEFT JOIN marketing_atribuicoes ae ON ae.id = a.atribuicao_id AND ae.empresa_id = $1::uuid
       LEFT JOIN marketing_campanhas cp ON cp.id = a.campanha_id AND cp.empresa_id = $1::uuid
       -- Vigentes de cada nível da cadeia (só para a trilha decidir se uma correção mudou a atribuição efetiva).
       LEFT JOIN marketing_atribuicoes fa ON fa.empresa_id = $1::uuid AND fa.alvo_tipo = 'FECHAMENTO' AND fa.alvo_id = f.id AND fa.vigente
       LEFT JOIN marketing_atribuicoes ca ON ca.empresa_id = $1::uuid AND ca.alvo_tipo = 'CLIENTE' AND ca.alvo_id = f.cliente_id AND ca.vigente
       LEFT JOIN marketing_atribuicoes ka ON ka.empresa_id = $1::uuid AND ka.alvo_tipo = 'CONTATO' AND ka.alvo_id = k.id AND ka.vigente
       LEFT JOIN LATERAL (SELECT min(oa.encerrada_em) AS registrada FROM oportunidades_acoes oa
          WHERE oa.empresa_id = $1::uuid AND oa.tipo = 'Enviar proposta' AND oa.resultado = 'FEITA'
            AND (oa.contato_id = k.id OR oa.fechamento_id = f.id)) pr ON true
       LEFT JOIN LATERAL (SELECT min(criada_em) AS conversa FROM whatsapp_atendimento_mensagens
          WHERE empresa_id = $1::uuid AND ambiente = $3::text
            AND conversa_id IN (SELECT w.conversa_id FROM whatsapp_atendimento_oportunidades w
                                 WHERE w.empresa_id = $1::uuid AND w.ambiente = $3::text AND w.contato_id = k.id)
            AND ${SQL_MENSAGEM_PROPOSTA}) pc ON true
      WHERE ($2::uuid IS NULL OR coalesce(f.estabelecimento_id, k.estabelecimento_id) = $2::uuid)
      ORDER BY 1`, [empresa, filtro.unidadeId ?? null, ambiente]);

  const contratos = await tx.query<Record<string, string | boolean | null>>(
    `SELECT ct.id::text, ct.fechamento_id::text AS oportunidade_id, coalesce(cl.nome_completo, 'Sem nome') AS nome,
            ${dia("ct.assinado_em")} AS assinado_em, ${dia("ct.cancelado_em")} AS cancelado_em,
            (${SQL_VALOR_CONTRATADO})::text AS valor, ${SQL_CONTRATO_IMPORTADO} AS importado
       FROM contratos ct JOIN fechamentos f ON f.id = ct.fechamento_id
       LEFT JOIN clientes cl ON cl.id = f.cliente_id AND cl.empresa_id = $1::uuid
      WHERE f.empresa_id = $1::uuid
        AND CASE WHEN ${SQL_CONTRATO_IMPORTADO}
                 -- Importado: existe para a leitura só a partir do instante da integração (nunca vira data de assinatura).
                 THEN EXISTS (SELECT 1 FROM contrato_importacoes ci WHERE ci.contrato_id = ct.id AND ci.conferido_em < ${fimDoDia("$2")})
                 ELSE (ct.assinado_em < ${fimDoDia("$2")} OR ct.cancelado_em < ${fimDoDia("$2")}) END
      ORDER BY 1`, [empresa, filtro.referencia]);

  const lancamentos = await tx.query<{ id: string; contrato_id: string; tipo: LancamentoBase["tipo"]; em: string; centavos: string }>(
    // Data civil de cada lançamento = a MESMA do Financeiro (lib/financeiro/data-recebimento.ts): a baixa manual
    // (meia-noite UTC exata) vale o próprio dia; o Pix da pré-reserva, estorno e devolução valem a data de Brasília do
    // instante real. O corte pela referência usa essa mesma data civil.
    `SELECT m.id::text, m.contrato_id::text, m.tipo, m.dia::text AS em, round(m.centavos)::text AS centavos FROM (
       SELECT r.id, v.contrato_id, 'RECEBIMENTO' AS tipo, ${sqlDataRecebimento("r", "v")} AS dia, r.valor_bruto * 100 AS centavos
         FROM pagamento_recebimentos r JOIN pagamentos pg ON pg.id = r.pagamento_id JOIN contrato_versoes v ON v.id = pg.contrato_versao_id
        WHERE r.status = 'CONFIRMADO' AND r.recebido_em IS NOT NULL
       UNION ALL
       SELECT es.id, v.contrato_id, 'ESTORNO', ${dataBrasiliaSql("es.confirmado_em")}, es.valor * 100
         FROM pagamento_estornos es JOIN pagamento_recebimentos r ON r.id = es.recebimento_id JOIN pagamentos pg ON pg.id = r.pagamento_id
         JOIN contrato_versoes v ON v.id = pg.contrato_versao_id
        WHERE es.status = 'CONFIRMADO' AND es.confirmado_em IS NOT NULL
       UNION ALL
       SELECT d.id, g.contrato_id, 'DEVOLUCAO', ${dataBrasiliaSql("d.devolvido_em")}, d.valor_centavos
         FROM pagamento_devolucoes d JOIN pagamento_gestoes g ON g.pagamento_id = d.pagamento_id
        WHERE d.estado = 'CONCLUIDA' AND d.devolvido_em IS NOT NULL
     ) m JOIN contratos ct ON ct.id = m.contrato_id JOIN fechamentos f ON f.id = ct.fechamento_id
      WHERE f.empresa_id = $1::uuid AND m.dia <= $2::date ORDER BY 1`, [empresa, filtro.referencia]);

  // Sinal da pré-reserva: parte da confirmação do Pix (data de Brasília do instante real) e é classificado pela situação
  // NA REFERÊNCIA (garantia, formalização, reversão, devolução e baixa, cada um pela própria data), não pela de hoje.
  const instalada = (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.pre_reserva_recebimentos') IS NOT NULL AS ok")).rows[0]?.ok;
  const sinais = instalada ? await tx.query<{ id: string; oportunidade_id: string; nome: string; em: string; centavos: string }>(
    `SELECT r.end_to_end_id AS id, r.fechamento_id::text AS oportunidade_id, coalesce(cl.nome_completo, 'Sem nome') AS nome,
            ${dia("r.confirmado_em")} AS em, r.valor_centavos::text AS centavos
       FROM pre_reserva_recebimentos r
       JOIN fechamentos f ON f.empresa_id = r.empresa_id AND f.id = r.fechamento_id
       LEFT JOIN clientes cl ON cl.id = f.cliente_id AND cl.empresa_id = $1::uuid
      WHERE r.empresa_id = $1::uuid AND r.confirmado_em IS NOT NULL
        AND r.confirmado_em >= ($3::date::timestamp AT TIME ZONE '${SP}') AND r.confirmado_em < ${fimDoDia("$4")}
        AND ${sqlSituacaoSinalNoInstante(fimDoDia("$5"))} = ANY($2::text[])
        AND ${sqlSinalSemBaixaNoInstante(fimDoDia("$5"))} ORDER BY 1`,
    [empresa, [...SITUACOES_SINAL_PREVISTO], filtro.de, filtro.ate, filtro.referencia]) : { rows: [] };

  // Só as correções registradas depois do fim do período (as únicas que a leitura mostra).
  const correcoes = await tx.query<Record<string, string | boolean | null>>(
    `SELECT a.id::text, a.alvo_tipo, a.alvo_id::text, ${dia("a.registrado_em")} AS data, a.registrado_em::text AS registrado_em, a.motivo,
            u.nome AS autor, ant.campanha_id::text AS ant_campanha_id, cpa.nome AS ant_campanha_nome, ant.origem_codigo AS ant_origem,
            a.campanha_id::text AS nova_campanha_id, cpn.nome AS nova_campanha_nome, a.origem_codigo AS nova_origem,
            EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades wa WHERE wa.anonimizado_em IS NOT NULL
                     AND (wa.contato_id = a.contato_id OR (a.alvo_tipo = 'CONTATO' AND wa.contato_id = a.alvo_id))) AS anonimizada
       FROM marketing_atribuicoes a
       JOIN marketing_atribuicoes ant ON ant.id = a.substitui_id AND ant.empresa_id = a.empresa_id
       LEFT JOIN marketing_campanhas cpa ON cpa.id = ant.campanha_id AND cpa.empresa_id = a.empresa_id
       LEFT JOIN marketing_campanhas cpn ON cpn.id = a.campanha_id AND cpn.empresa_id = a.empresa_id
       LEFT JOIN usuarios_administrativos u ON u.id = a.registrado_por
      WHERE a.empresa_id = $1::uuid AND a.registrado_em >= ${fimDoDia("$2")} ORDER BY a.registrado_em, a.id`, [empresa, filtro.ate]);

  // Conversas sem cartão: só mensurável com o ambiente do deploy e sem filtro de unidade (a conversa não tem unidade).
  let conversasSemCartao: number | null = null;
  if (ambiente && !filtro.unidadeId) {
    const r = await tx.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM whatsapp_atendimento_conversas cv
        WHERE cv.empresa_id = $1::uuid AND cv.ambiente = $2::text
          AND NOT EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades w WHERE w.empresa_id = $1::uuid AND w.conversa_id = cv.id)
          AND EXISTS (SELECT 1 FROM whatsapp_atendimento_mensagens m WHERE m.empresa_id = $1::uuid AND m.ambiente = $2::text
                       AND m.conversa_id = cv.id AND m.direcao = 'ENTRADA'
                       AND m.criada_em >= ($3::date::timestamp AT TIME ZONE '${SP}') AND m.criada_em < (($4::date + 1)::timestamp AT TIME ZONE '${SP}'))`,
      [empresa, ambiente, filtro.de, filtro.ate]);
    conversasSemCartao = r.rows[0]?.n ?? 0;
  }

  const txt = (v: unknown) => (v === null || v === undefined ? null : String(v));
  const nivel = (campanha: unknown, origem: unknown): NivelAtribuicao | null =>
    origem === null || origem === undefined ? null : { campanhaId: txt(campanha), origemCodigo: String(origem) };
  return {
    medidoDesde: medido.rows[0]?.d ?? null,
    oportunidades: ops.rows.map((r) => {
      // Cartão anonimizado: conta, mas a campanha some (a regra do detalhe de Marketing fora da revisão de privacidade).
      const oculto = r.anonimizado === true;
      return {
        id: String(r.id), tipo: r.tipo as OportunidadeBase["tipo"], contatoId: txt(r.contato_id), fechamentoId: txt(r.fechamento_id),
        clienteId: txt(r.cliente_id), nome: String(r.nome), clienteChave: txt(r.cliente_chave), telefone: txt(r.telefone),
        clienteTelefone: txt(r.cliente_telefone), contatoEm: txt(r.contato_em), inicioEm: txt(r.inicio_em), canal: txt(r.canal),
        campanhaId: oculto ? null : txt(r.campanha_id), campanhaNome: oculto ? null : txt(r.campanha_nome), origemCodigo: txt(r.origem_codigo),
        fonteAtribuicao: txt(r.fonte_atribuicao), atribuicaoAlvo: txt(r.atribuicao_alvo),
        propostaRegistradaEm: txt(r.proposta_registrada_em), propostaConversaEm: txt(r.proposta_conversa_em), propostaInferidaEm: txt(r.proposta_inferida_em),
        perdida: r.perdida === true, perdidaEm: txt(r.perdida_em), perdaMotivo: txt(r.perda_motivo), anonimizado: oculto,
        cadeia: {
          fechamento: nivel(r.cad_f_campanha, r.cad_f_origem), cliente: nivel(r.cad_c_campanha, r.cad_c_origem),
          contato: nivel(r.cad_k_campanha, r.cad_k_origem), primeiraDoCliente: r.cad_primeira === true,
          clienteId: txt(r.cad_cliente), whatsapp: r.cad_whatsapp === true,
        },
      };
    }),
    contratos: contratos.rows.map((r) => ({
      id: String(r.id), oportunidadeId: String(r.oportunidade_id), nome: String(r.nome), assinadoEm: txt(r.assinado_em),
      canceladoEm: txt(r.cancelado_em), valorCentavos: r.valor === null ? null : Number(r.valor), importado: r.importado === true,
    })),
    lancamentos: lancamentos.rows.map((r) => ({ id: r.id, contratoId: r.contrato_id, tipo: r.tipo, em: r.em, centavos: Number(r.centavos) })),
    sinais: sinais.rows.map((r) => ({ id: r.id, oportunidadeId: r.oportunidade_id, nome: r.nome, em: r.em, centavos: Number(r.centavos) })),
    correcoes: correcoes.rows.map((r) => {
      const oculta = r.anonimizada === true;
      return {
        id: String(r.id), alvoTipo: r.alvo_tipo as CorrecaoBase["alvoTipo"], alvoId: String(r.alvo_id), data: String(r.data),
        registradoEm: String(r.registrado_em), motivo: oculta ? null : txt(r.motivo), autor: txt(r.autor),
        anterior: { campanhaId: oculta ? null : txt(r.ant_campanha_id), campanhaNome: oculta ? null : txt(r.ant_campanha_nome), origemCodigo: String(r.ant_origem) },
        nova: { campanhaId: oculta ? null : txt(r.nova_campanha_id), campanhaNome: oculta ? null : txt(r.nova_campanha_nome), origemCodigo: String(r.nova_origem) },
        anonimizada: oculta,
        // Interno (sai antes da resposta): estado bruto de cada lado, para a trilha decidir se a efetiva mudou.
        estados: { anterior: nivel(r.ant_campanha_id, r.ant_origem)!, nova: nivel(r.nova_campanha_id, r.nova_origem)! },
      };
    }),
    conversasSemCartao,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Regras puras
// ---------------------------------------------------------------------------------------------------------------
/** Telefone só com dígitos, sem o 55 do Brasil (a mesma normalização da trava do funil). */
export function normalizarTelefone(telefone: string | null): string | null {
  const d = (telefone ?? "").replace(/\D/g, "");
  // Sem dígitos ou só zeros (o sentinela de anonimização do Wall-e, 0000000000): telefone ausente.
  const n = /^55\d{10,11}$/.test(d) ? d.slice(2) : d;
  return !n || /^0+$/.test(n) ? null : n;
}

/** Chave da pessoa de cada oportunidade: cliente (principal); senão telefone (o do cliente único com ele); senão a oportunidade. */
export function chavesDePessoa(ops: OportunidadeBase[]): Map<string, string> {
  const clientesDoTelefone = new Map<string, Set<string>>();
  for (const o of ops) {
    if (!o.clienteChave) continue;
    for (const t of [normalizarTelefone(o.telefone), normalizarTelefone(o.clienteTelefone)]) {
      if (!t) continue;
      const s = clientesDoTelefone.get(t) ?? new Set<string>();
      s.add(o.clienteChave);
      clientesDoTelefone.set(t, s);
    }
  }
  const chaves = new Map<string, string>();
  for (const o of ops) {
    if (o.clienteChave) { chaves.set(o.id, `cliente:${o.clienteChave}`); continue; }
    const t = normalizarTelefone(o.telefone);
    const clientes = t ? clientesDoTelefone.get(t) : undefined;
    if (clientes && clientes.size === 1) chaves.set(o.id, `cliente:${[...clientes][0]}`);
    else if (t) chaves.set(o.id, `telefone:${t}`);
    else chaves.set(o.id, `oportunidade:${o.id}`);
  }
  return chaves;
}

export type LinhaRef = { chave: string; tipo: TipoLinha; campanhaId: string | null; campanhaNome: string | null; comoConheceu: string | null };

/** Linha da oportunidade: atribuição registrada vence; "anterior à medição" só sem campanha e sem origem (decisão de 03/12/2026). */
export function linhaDaOportunidade(op: OportunidadeBase, medidoDesde: string | null): LinhaRef {
  // Só com início da medição E início da oportunidade conhecidos; sem primeiro contato não há medição (fica em não registrada).
  if (medidoDesde && op.inicioEm && op.inicioEm < medidoDesde && !op.campanhaId && !op.origemCodigo) return { chave: "anterior", tipo: "ANTERIOR_A_MEDICAO", campanhaId: null, campanhaNome: null, comoConheceu: op.origemCodigo };
  if (op.campanhaId) return { chave: `campanha:${op.campanhaId}`, tipo: "CAMPANHA", campanhaId: op.campanhaId, campanhaNome: op.campanhaNome, comoConheceu: op.origemCodigo };
  if (op.origemCodigo === ORIGEM_DESCONHECIDA) return { chave: "desconhecida", tipo: "DESCONHECIDA", campanhaId: null, campanhaNome: null, comoConheceu: ORIGEM_DESCONHECIDA };
  if (!op.origemCodigo) return { chave: "nao_registrada", tipo: "NAO_REGISTRADA", campanhaId: null, campanhaNome: null, comoConheceu: null };
  return { chave: `origem:${op.origemCodigo}`, tipo: "ORIGEM", campanhaId: null, campanhaNome: null, comoConheceu: op.origemCodigo };
}

const FORCA: Record<NivelProposta, number> = { REGISTRADA: 3, IDENTIFICADA_NA_CONVERSA: 2, INFERIDA_PELA_ETAPA: 1 };

export type EvidenciaProposta = {
  /** Nível mais forte disponível até a referência. */
  nivel: NivelProposta;
  /** Primeira evidência DATADA até a referência (envio); null quando só inferida. */
  data: string | null;
  /** Nível da evidência que dá a data (o movimento conta por ela); null quando só inferida. */
  nivelDaData: NivelProposta | null;
};

/**
 * Evidência de proposta com corte temporal: só entra o que existia até `referencia`; nível e primeira data são escolhidos
 * DEPOIS do corte (uma ação FEITA em dezembro não promove a conversa de novembro numa leitura com referência em novembro).
 * A inferência é datada pelo marco/contrato que a sustenta, mas nunca dá data de envio.
 */
export function evidenciaProposta(op: OportunidadeBase, referencia: string): EvidenciaProposta | null {
  const dentro = (d: string | null): d is string => d !== null && d <= referencia;
  const datadas: Array<{ nivel: NivelProposta; data: string }> = [];
  if (dentro(op.propostaRegistradaEm)) datadas.push({ nivel: "REGISTRADA", data: op.propostaRegistradaEm });
  if (dentro(op.propostaConversaEm)) datadas.push({ nivel: "IDENTIFICADA_NA_CONVERSA", data: op.propostaConversaEm });
  if (datadas.length > 0) {
    const primeira = [...datadas].sort((a, b) => a.data.localeCompare(b.data) || FORCA[b.nivel] - FORCA[a.nivel])[0];
    const nivel = [...datadas].sort((a, b) => FORCA[b.nivel] - FORCA[a.nivel])[0].nivel;
    return { nivel, data: primeira.data, nivelDaData: primeira.nivel };
  }
  if (dentro(op.propostaInferidaEm)) return { nivel: "INFERIDA_PELA_ETAPA", data: null, nivelDaData: null };
  return null;
}

/**
 * Taxa: denominador 0 ⇒ sem dados (valor null). Base pequena (denominador abaixo de 10) ⇒ valor null em TODOS os canais
 * (tela mostra só "n de d"; Copiloto e MCP recebem valor null com basePequena true): numerador e denominador seguem.
 */
export const BASE_MINIMA_TAXA = 10;
export type Taxa = { numerador: number; denominador: number; valor: number | null; semDados: boolean; basePequena: boolean };
export function taxa(numerador: number, denominador: number): Taxa {
  const basePequena = denominador > 0 && denominador < BASE_MINIMA_TAXA;
  return { numerador, denominador, valor: denominador > 0 && !basePequena ? numerador / denominador : null, semDados: denominador === 0, basePequena };
}

// ---------------------------------------------------------------------------------------------------------------
// Indicadores: a lista de itens É o número.
// ---------------------------------------------------------------------------------------------------------------
export type ItemDetalhe = {
  tipo: Unidade; id: string; nome: string; data: string | null; oportunidadeIds: string[];
  nivel?: NivelProposta; motivo?: string | null; lancamento?: LancamentoBase["tipo"]; contratoId?: string;
  /** Contrato importado (sem data de assinatura confiável): só aparece em cancelamentos do movimento e na lacuna. */
  importado?: true;
  /** Só em "assinaram": quantas outras oportunidades da pessoa seguem em aberto na referência. */
  outrasEmAberto?: number;
  valorCentavos?: ValorReais;
};

type Def = { unidade: Unidade; valor: boolean; descricao: string };
export const INDICADORES_SAFRA = {
  pedidos: { unidade: "PEDIDO", valor: false, descricao: "Contatos registrados no período (pedidos, inclusive repetidos)." },
  contatos: { unidade: "PESSOA", valor: false, descricao: "Pessoas com contato registrado no período. Cada uma está em exatamente um estado: assinaram, em aberto ou perdidas." },
  proposta: { unidade: "PESSOA", valor: false, descricao: "Pessoas com proposta enviada até a data de referência (evidência disponível até ela)." },
  propostaRegistrada: { unidade: "PESSOA", valor: false, descricao: "Proposta enviada: nível mais forte REGISTRADA." },
  propostaIdentificadaNaConversa: { unidade: "PESSOA", valor: false, descricao: "Proposta enviada: nível mais forte IDENTIFICADA_NA_CONVERSA." },
  propostaInferidaPelaEtapa: { unidade: "PESSOA", valor: false, descricao: "Proposta enviada: só INFERIDA_PELA_ETAPA (marco ou contrato até a referência; sem data de envio)." },
  assinaram: { unidade: "PESSOA", valor: false, descricao: "Pessoas com contrato assinado até a data de referência (estado que vence os outros); outrasEmAberto diz quantas outras oportunidades dela seguem abertas." },
  cancelaram: { unidade: "PESSOA", valor: false, descricao: "Das que assinaram, pessoas com contrato cancelado até a data de referência." },
  emAberto: { unidade: "PESSOA", valor: false, descricao: "Pessoas sem contrato assinado com ao menos uma oportunidade em aberto (quem assinou fica em assinaram, com outrasEmAberto)." },
  perdidas: { unidade: "PESSOA", valor: false, descricao: "Pessoas sem contrato assinado e sem oportunidade aberta: todas perdidas (motivo quando registrado)." },
  contratos: { unidade: "CONTRATO", valor: true, descricao: "Contratos assinados da safra até a data de referência; valor contratado." },
  cancelamentos: { unidade: "CONTRATO", valor: true, descricao: "Contratos da safra cancelados até a data de referência; valor contratado." },
  recebidoLiquido: { unidade: "LANCAMENTO", valor: true, descricao: "Recebido − estornos − devoluções dos contratos da safra até a data de referência." },
} as const satisfies Record<string, Def>;
export const INDICADORES_MOVIMENTO = {
  propostas: { unidade: "OPORTUNIDADE", valor: false, descricao: "Oportunidades com a PRIMEIRA proposta datada no período, com o nível da evidência que dá a data (inferida fica fora)." },
  contratos: { unidade: "CONTRATO", valor: true, descricao: "Contratos com assinatura no período, qualquer status atual; vendas contratadas." },
  cancelamentos: { unidade: "CONTRATO", valor: true, descricao: "Contratos com cancelamento no período; valor contratado. Inclui contrato importado (a data do cancelamento é confiável), marcado como importado: ele não aparece em contratos, que exigem data de assinatura confiável." },
  recebimentos: { unidade: "LANCAMENTO", valor: true, descricao: "Recebimentos confirmados no período." },
  estornos: { unidade: "LANCAMENTO", valor: true, descricao: "Estornos confirmados no período (valor positivo)." },
  devolucoes: { unidade: "LANCAMENTO", valor: true, descricao: "Devoluções concluídas no período (valor positivo)." },
  recebidoLiquido: { unidade: "LANCAMENTO", valor: true, descricao: "Recebimentos − estornos − devoluções no período." },
  recebidoSemContratoVinculado: { unidade: "SINAL", valor: true, descricao: "Sinal Pix da pré-reserva confirmado no período e ainda sem baixa no plano do contrato; fora do recebido." },
} as const satisfies Record<string, Def>;
export type IndicadorSafra = keyof typeof INDICADORES_SAFRA;
export type IndicadorMovimento = keyof typeof INDICADORES_MOVIMENTO;

/** Só as chaves PRÓPRIAS dos catálogos (`in` aceitaria `toString`, herdado de Object). */
export function indicadorValido(leitura: Leitura, indicador: string) {
  return Object.hasOwn(leitura === "SAFRA" ? INDICADORES_SAFRA : INDICADORES_MOVIMENTO, indicador);
}

type Contexto = {
  base: BaseConversao; filtro: FiltroConversao; pessoa: Map<string, string>; linha: Map<string, LinhaRef>;
  contratosDa: Map<string, ContratoBase[]>; lancamentosDo: Map<string, LancamentoBase[]>;
  /** Sinais da pré-reserva por oportunidade (índice feito uma vez: nenhuma linha percorre todos os sinais). */
  sinaisDa: Map<string, SinalBase[]>;
  /** Hoje em São Paulo: perda sem data só vale quando a referência é hoje ou depois. */
  hoje: string;
  /** Índice feito UMA vez por leitura e linha (`total` = todas): oportunidades elegíveis. */
  porLinha: Record<Leitura, Map<string, OportunidadeBase[]>>;
  oportunidade: Map<string, OportunidadeBase>;
  /** Itens já calculados por leitura/indicador/linha: o resumo, a trilha e o cabeçalho reutilizam as mesmas listas. */
  itens: Map<string, ItemDetalhe[]>;
};

const noPeriodo = (d: string | null, de: string, ate: string) => Boolean(d && d >= de && d <= ate);
const ate = (d: string | null, ref: string) => Boolean(d && d <= ref);

function contexto(base: BaseConversao, filtro: FiltroConversao): Contexto {
  const linha = new Map(base.oportunidades.map((o) => [o.id, linhaDaOportunidade(o, base.medidoDesde)]));
  const oportunidade = new Map(base.oportunidades.map((o) => [o.id, o]));
  const contratosDa = new Map<string, ContratoBase[]>();
  for (const c of base.contratos) if (oportunidade.has(c.oportunidadeId)) contratosDa.set(c.oportunidadeId, [...(contratosDa.get(c.oportunidadeId) ?? []), c]);
  const lancamentosDo = new Map<string, LancamentoBase[]>();
  for (const l of base.lancamentos) { const lista = lancamentosDo.get(l.contratoId); if (lista) lista.push(l); else lancamentosDo.set(l.contratoId, [l]); }
  const sinaisDa = new Map<string, SinalBase[]>();
  for (const s of base.sinais) { const lista = sinaisDa.get(s.oportunidadeId); if (lista) lista.push(s); else sinaisDa.set(s.oportunidadeId, [s]); }
  const porLinha: Record<Leitura, Map<string, OportunidadeBase[]>> = { SAFRA: new Map([[LINHA_TOTAL, []]]), MOVIMENTO: new Map([[LINHA_TOTAL, []]]) };
  const pôr = (leitura: Leitura, chave: string, o: OportunidadeBase) => {
    const m = porLinha[leitura];
    const lista = m.get(chave);
    if (lista) lista.push(o); else m.set(chave, [o]);
  };
  const { de, ate: fim, referencia } = filtro;
  // Movimento: só oportunidades com ALGUM fato no período (proposta datada, assinatura, cancelamento, lançamento ou sinal).
  // As linhas do movimento nascem desses fatos; nenhuma campanha histórica sem fato vira linha candidata.
  const temFatoNoPeriodo = (o: OportunidadeBase) => {
    const e = evidenciaProposta(o, referencia);
    if (e?.data && noPeriodo(e.data, de, fim)) return true;
    for (const c of contratosDa.get(o.id) ?? []) {
      if ((!c.importado && noPeriodo(c.assinadoEm, de, fim)) || noPeriodo(c.canceladoEm, de, fim)) return true;
      if ((lancamentosDo.get(c.id) ?? []).some((l) => noPeriodo(l.em, de, fim))) return true;
    }
    return (sinaisDa.get(o.id) ?? []).some((s) => noPeriodo(s.em, de, fim));
  };
  for (const o of base.oportunidades) {
    const chave = linha.get(o.id)!.chave;
    // Safra: só quem teve contato no período. Movimento: só quem tem fato no período.
    if (noPeriodo(o.contatoEm, de, fim)) { pôr("SAFRA", chave, o); pôr("SAFRA", LINHA_TOTAL, o); }
    if (temFatoNoPeriodo(o)) { pôr("MOVIMENTO", chave, o); pôr("MOVIMENTO", LINHA_TOTAL, o); }
  }
  return {
    base, filtro, pessoa: chavesDePessoa(base.oportunidades), linha, contratosDa, lancamentosDo, sinaisDa,
    hoje: hojeSaoPaulo(filtro.agora ?? new Date()), porLinha, oportunidade, itens: new Map(),
  };
}

const porData = (a: ItemDetalhe, b: ItemDetalhe) => (a.data ?? "").localeCompare(b.data ?? "") || a.id.localeCompare(b.id);
const itemContrato = (c: ContratoBase, data: string | null): ItemDetalhe =>
  ({ tipo: "CONTRATO", id: c.id, nome: c.nome, data, oportunidadeIds: [c.oportunidadeId], contratoId: c.id, ...(c.importado ? { importado: true as const } : {}), valorCentavos: c.valorCentavos });
const itemLancamento = (l: LancamentoBase, nome: string, oportunidadeId: string, sinal: 1 | -1): ItemDetalhe =>
  ({ tipo: "LANCAMENTO", id: l.id, nome, data: l.em, oportunidadeIds: [oportunidadeId], lancamento: l.tipo, contratoId: l.contratoId, valorCentavos: sinal * l.centavos });

function contratosAssinadosAte(ctx: Contexto, ops: OportunidadeBase[]) {
  return ops.flatMap((o) => (ctx.contratosDa.get(o.id) ?? []).filter((c) => !c.importado && ate(c.assinadoEm, ctx.filtro.referencia)));
}

type EstadoOportunidade = "ASSINOU" | "ABERTA" | "PERDIDA";
/** Estado de UMA oportunidade na referência; a pessoa é avaliada depois (assinou > em aberto > perdida). */
function estadoDa(ctx: Contexto, o: OportunidadeBase): EstadoOportunidade {
  if (contratosAssinadosAte(ctx, [o]).length > 0) return "ASSINOU";
  if (!o.perdida) return "ABERTA";
  // Perda datada: vale a partir da própria data. Perda SEM data (legado): não se sabe quando ocorreu, então não retroage;
  // só vale numa leitura com referência hoje ou depois (limitação PERDA_SEM_DATA na cobertura).
  return (o.perdidaEm === null ? ctx.filtro.referencia >= ctx.hoje : o.perdidaEm <= ctx.filtro.referencia) ? "PERDIDA" : "ABERTA";
}

function itensSafra(ctx: Contexto, ops: OportunidadeBase[], indicador: IndicadorSafra): ItemDetalhe[] {
  const ref = ctx.filtro.referencia;
  if (indicador === "pedidos") {
    return ops.map((o) => ({ tipo: "PEDIDO" as const, id: o.contatoId!, nome: o.nome, data: o.contatoEm, oportunidadeIds: [o.id] })).sort(porData);
  }
  const assinados = contratosAssinadosAte(ctx, ops);
  if (indicador === "contratos") return assinados.map((c) => itemContrato(c, c.assinadoEm)).sort(porData);
  if (indicador === "cancelamentos") return assinados.filter((c) => ate(c.canceladoEm, ref)).map((c) => itemContrato(c, c.canceladoEm)).sort(porData);
  if (indicador === "recebidoLiquido") {
    return assinados.flatMap((c) => (ctx.lancamentosDo.get(c.id) ?? []).filter((l) => ate(l.em, ref))
      .map((l) => itemLancamento(l, c.nome, c.oportunidadeId, l.tipo === "RECEBIMENTO" ? 1 : -1))).sort(porData);
  }
  // Indicadores por pessoa.
  const grupos = new Map<string, OportunidadeBase[]>();
  for (const o of ops) { const p = ctx.pessoa.get(o.id)!; grupos.set(p, [...(grupos.get(p) ?? []), o]); }
  const itens: ItemDetalhe[] = [];
  for (const [chave, dela] of grupos) {
    const ordenadas = [...dela].sort((a, b) => (a.contatoEm ?? "").localeCompare(b.contatoEm ?? "") || a.id.localeCompare(b.id));
    // id exposto opaco e estável: nunca a chave por telefone (que é só interna).
    const idPessoa = chave.startsWith("cliente:") ? chave : `pessoa:${ordenadas[0].id}`;
    const item = (extra: Partial<ItemDetalhe> = {}): ItemDetalhe =>
      ({ tipo: "PESSOA", id: idPessoa, nome: ordenadas[0].nome, data: ordenadas[0].contatoEm, oportunidadeIds: ordenadas.map((o) => o.id), ...extra });
    if (indicador === "contatos") { itens.push(item()); continue; }
    if (indicador.startsWith("proposta")) {
      // Evidência cortada na referência ANTES de escolher nível e data; data do item = primeira evidência datada (null se só inferida).
      const evidencias = dela.map((o) => evidenciaProposta(o, ref)).filter((e): e is EvidenciaProposta => e !== null);
      if (evidencias.length === 0) continue;
      const nivel = [...evidencias].sort((a, b) => FORCA[b.nivel] - FORCA[a.nivel])[0].nivel;
      const data = evidencias.map((e) => e.data).filter((d): d is string => d !== null).sort()[0] ?? null;
      const alvo: Record<string, NivelProposta | undefined> = {
        propostaRegistrada: "REGISTRADA", propostaIdentificadaNaConversa: "IDENTIFICADA_NA_CONVERSA", propostaInferidaPelaEtapa: "INFERIDA_PELA_ETAPA",
      };
      if (indicador === "proposta" || alvo[indicador] === nivel) itens.push(item({ nivel, data }));
      continue;
    }
    const contratos = contratosAssinadosAte(ctx, dela);
    if (indicador === "cancelaram") {
      const cancelados = contratos.map((c) => c.canceladoEm).filter((d): d is string => ate(d, ref)).sort();
      if (cancelados.length > 0) itens.push(item({ data: cancelados[0] }));
      continue;
    }
    // Partição: cada oportunidade tem um estado; a pessoa fica em exatamente um (assinou > em aberto > perdida).
    const estados = dela.map((o) => estadoDa(ctx, o));
    const abertas = estados.filter((e) => e === "ABERTA").length;
    const estado: EstadoOportunidade = estados.includes("ASSINOU") ? "ASSINOU" : abertas > 0 ? "ABERTA" : "PERDIDA";
    if (indicador === "assinaram" && estado === "ASSINOU") itens.push(item({ data: contratos.map((c) => c.assinadoEm!).sort()[0], outrasEmAberto: abertas }));
    if (indicador === "emAberto" && estado === "ABERTA") itens.push(item());
    if (indicador === "perdidas" && estado === "PERDIDA") {
      const ultima = [...dela].sort((a, b) => (b.perdidaEm ?? "").localeCompare(a.perdidaEm ?? "") || Number(Boolean(b.perdaMotivo)) - Number(Boolean(a.perdaMotivo)))[0];
      itens.push(item({ data: ultima.perdidaEm, motivo: ultima.perdaMotivo }));
    }
  }
  return itens.sort(porData);
}

function itensMovimento(ctx: Contexto, ops: OportunidadeBase[], indicador: IndicadorMovimento): ItemDetalhe[] {
  const { de, ate: fim, referencia } = ctx.filtro;
  if (indicador === "propostas") {
    return ops.flatMap((o) => {
      const e = evidenciaProposta(o, referencia);
      return e && e.data && e.nivelDaData && noPeriodo(e.data, de, fim)
        ? [{ tipo: "OPORTUNIDADE" as const, id: o.id, nome: o.nome, data: e.data, oportunidadeIds: [o.id], nivel: e.nivelDaData }] : [];
    }).sort(porData);
  }
  if (indicador === "recebidoSemContratoVinculado") {
    return ops.flatMap((o) => ctx.sinaisDa.get(o.id) ?? []).filter((s) => noPeriodo(s.em, de, fim))
      .map((s) => ({ tipo: "SINAL" as const, id: s.id, nome: s.nome, data: s.em, oportunidadeIds: [s.oportunidadeId], valorCentavos: s.centavos })).sort(porData);
  }
  const contratos = ops.flatMap((o) => ctx.contratosDa.get(o.id) ?? []);
  if (indicador === "contratos") return contratos.filter((c) => !c.importado && noPeriodo(c.assinadoEm, de, fim)).map((c) => itemContrato(c, c.assinadoEm)).sort(porData);
  if (indicador === "cancelamentos") return contratos.filter((c) => noPeriodo(c.canceladoEm, de, fim)).map((c) => itemContrato(c, c.canceladoEm)).sort(porData);
  const tipos: Record<string, LancamentoBase["tipo"][]> = {
    recebimentos: ["RECEBIMENTO"], estornos: ["ESTORNO"], devolucoes: ["DEVOLUCAO"], recebidoLiquido: ["RECEBIMENTO", "ESTORNO", "DEVOLUCAO"],
  };
  const liquido = indicador === "recebidoLiquido";
  return contratos.flatMap((c) => (ctx.lancamentosDo.get(c.id) ?? []).filter((l) => tipos[indicador].includes(l.tipo) && noPeriodo(l.em, de, fim))
    .map((l) => itemLancamento(l, c.nome, c.oportunidadeId, liquido && l.tipo !== "RECEBIMENTO" ? -1 : 1))).sort(porData);
}

/** Itens de um indicador numa linha (ou `total`). É a ÚNICA fonte dos números do resumo e das listas do detalhe. */
export function itensDoIndicador(base: BaseConversao, filtro: FiltroConversao, leitura: Leitura, indicador: string, linha: string): ItemDetalhe[] {
  return itensComContexto(contexto(base, filtro), leitura, indicador, linha);
}

function itensComContexto(ctx: Contexto, leitura: Leitura, indicador: string, linha: string): ItemDetalhe[] {
  if (!indicadorValido(leitura, indicador)) throw new MarketingError("MARKETING_INDICADOR_INVALIDO", "Indicador desconhecido.", 400);
  const chave = `${leitura}|${indicador}|${linha}`;
  const pronto = ctx.itens.get(chave);
  if (pronto) return pronto;
  const ops = ctx.porLinha[leitura].get(linha) ?? [];
  const itens = leitura === "SAFRA" ? itensSafra(ctx, ops, indicador as IndicadorSafra) : itensMovimento(ctx, ops, indicador as IndicadorMovimento);
  ctx.itens.set(chave, itens);
  return itens;
}

// ---------------------------------------------------------------------------------------------------------------
// Resumo e detalhe
// ---------------------------------------------------------------------------------------------------------------
export type Indicador = { unidade: Unidade; quantidade: number; valorCentavos?: ValorReais; semValor?: number };
export type LinhaResultado = LinhaRef & { porOndeChegou: string[]; indicadores: Record<string, Indicador>; taxas?: Record<string, Taxa> };
export type BlocoLeitura = { leitura: Leitura; unidades: Record<string, Unidade>; linhas: LinhaResultado[]; total: LinhaResultado };
export type Correcao = Omit<CorrecaoBase, "alvoId" | "id" | "estados"> & { id: string };
export type Cabecalho = {
  filtros: { de: string; ate: string; unidadeId: string | null; referencia: string };
  lidoEm: string; versaoDefinicoes: string; universo: string; medidoDesde: string | null;
  /** O que a data de referência corta (fatos) e o que não corta (atribuição vigente na leitura). */
  notas: readonly string[];
  permissoes: { valores: boolean };
  cobertura: { parcial: boolean; motivos: Array<{ codigo: string; quantidade: number | null; descricao: string }> };
};
/** Oportunidade da leitura sem campanha e sem origem conhecida: alvo do editor de origem e campanha que já existe. */
/**
 * `anonimizado`: cartão anonimizado conta na lacuna, mas não abre o editor nem o histórico de atribuições (a mesma regra
 * de visibilidade do detalhe de Marketing).
 */
export type ItemSemCampanha = { id: string; alvoTipo: "CONTATO" | "FECHAMENTO"; nome: string; data: string | null; linha: TipoLinha; anonimizado: boolean };
export type ResumoConversao = Cabecalho & {
  safra: BlocoLeitura; movimento: BlocoLeitura;
  lacunas: {
    semDataDeAssinatura: { quantidade: number; valorCentavos: ValorReais; semValor: number; itens: ItemDetalhe[] };
    semCampanha: { quantidade: number; itens: ItemSemCampanha[] };
  };
  correcoesDepoisDoPeriodo: { quantidade: number; itens: Correcao[] };
};
export type DetalheConversao = Cabecalho & {
  leitura: Leitura; indicador: string; linha: string; unidade: Unidade; quantidade: number; valorCentavos?: ValorReais; semValor?: number; itens: ItemDetalhe[];
};

const ocultar = (v: ValorReais | undefined, valores: boolean): ValorReais | undefined => (v === undefined ? undefined : valores ? v : SEM_PERMISSAO_FINANCEIRO);
const somar = (itens: ItemDetalhe[]) => {
  const conhecidos = itens.filter((i) => typeof i.valorCentavos === "number");
  const semValor = itens.length - conhecidos.length;
  return { valor: itens.length > 0 && conhecidos.length === 0 ? null : conhecidos.reduce((s, i) => s + (i.valorCentavos as number), 0), semValor };
};

function indicador(ctx: Contexto, leitura: Leitura, codigo: string, linha: string): { ind: Indicador; itens: ItemDetalhe[] } {
  const itens = itensComContexto(ctx, leitura, codigo, linha);
  const def: Def = leitura === "SAFRA" ? INDICADORES_SAFRA[codigo as IndicadorSafra] : INDICADORES_MOVIMENTO[codigo as IndicadorMovimento];
  const ind: Indicador = { unidade: def.unidade, quantidade: itens.length };
  if (def.valor) {
    const { valor, semValor } = somar(itens);
    ind.valorCentavos = ocultar(valor, ctx.filtro.permissoes.valores);
    if (def.unidade === "CONTRATO") ind.semValor = semValor;
  }
  return { ind, itens };
}

function bloco(ctx: Contexto, leitura: Leitura, cods: string[]): BlocoLeitura {
  const unidades = Object.fromEntries(cods.map((c) => [c, (leitura === "SAFRA" ? INDICADORES_SAFRA[c as IndicadorSafra] : INDICADORES_MOVIMENTO[c as IndicadorMovimento]).unidade]));
  // Só as linhas com oportunidade elegível nesta leitura (uma linha sem oportunidade não teria item nenhum).
  const refs = new Map<string, LinhaRef>();
  for (const [chave, ops] of ctx.porLinha[leitura]) if (chave !== LINHA_TOTAL) refs.set(chave, ctx.linha.get(ops[0].id)!);
  const montar = (ref: LinhaRef): LinhaResultado | null => {
    const indicadores: Record<string, Indicador> = {};
    const usadas = new Set<string>();
    let algum = false;
    for (const c of cods) {
      const { ind, itens } = indicador(ctx, leitura, c, ref.chave);
      indicadores[c] = ind;
      if (itens.length > 0) algum = true;
      for (const i of itens) for (const o of i.oportunidadeIds) usadas.add(o);
    }
    if (!algum && ref.chave !== LINHA_TOTAL) return null;
    const porOndeChegou = [...new Set([...usadas].map((id) => ctx.oportunidade.get(id)?.canal).filter((c): c is string => Boolean(c)))].sort();
    const linha: LinhaResultado = { ...ref, porOndeChegou, indicadores };
    if (leitura === "SAFRA") {
      const n = (c: string) => indicadores[c].quantidade;
      linha.taxas = { contatoProposta: taxa(n("proposta"), n("contatos")), propostaContrato: taxa(n("assinaram"), n("proposta")), contatoContrato: taxa(n("assinaram"), n("contatos")) };
    }
    return linha;
  };
  const ordem: Record<TipoLinha, number> = { CAMPANHA: 0, ORIGEM: 1, DESCONHECIDA: 2, NAO_REGISTRADA: 3, ANTERIOR_A_MEDICAO: 4, TOTAL: 5 };
  const linhas = [...refs.values()].map(montar).filter((l): l is LinhaResultado => l !== null)
    .sort((a, b) => ordem[a.tipo] - ordem[b.tipo] || (a.campanhaNome ?? a.comoConheceu ?? "").localeCompare(b.campanhaNome ?? b.comoConheceu ?? "") || a.chave.localeCompare(b.chave));
  // Total: deduplicação própria (pessoas únicas na empresa toda), nunca a soma das linhas.
  const total = montar({ chave: LINHA_TOTAL, tipo: "TOTAL", campanhaId: null, campanhaNome: null, comoConheceu: null })!;
  return { leitura, unidades, linhas, total };
}

function cabecalho(base: BaseConversao, filtro: FiltroConversao, ctx: Contexto): Cabecalho {
  const anteriores = new Set(base.oportunidades.filter((o) => ctx.linha.get(o.id)!.tipo === "ANTERIOR_A_MEDICAO").map((o) => o.id));
  const anterioresNoPeriodo = new Set([
    ...Object.keys(INDICADORES_SAFRA).flatMap((c) => itensComContexto(ctx, "SAFRA", c, "anterior")),
    ...Object.keys(INDICADORES_MOVIMENTO).flatMap((c) => itensComContexto(ctx, "MOVIMENTO", c, "anterior")),
  ].flatMap((i) => i.oportunidadeIds).filter((id) => anteriores.has(id)));
  const semData = base.contratos.filter((c) => c.importado && ctx.oportunidade.has(c.oportunidadeId)).length;
  const soInferidas = itensComContexto(ctx, "SAFRA", "propostaInferidaPelaEtapa", LINHA_TOTAL).length;
  const motivos: Cabecalho["cobertura"]["motivos"] = [
    { codigo: "CONVERSAS_WHATSAPP_SEM_CARTAO", quantidade: base.conversasSemCartao,
      descricao: base.conversasSemCartao === null ? "Conversas do WhatsApp sem cartão: não mensurável nesta leitura (ambiente ou filtro de unidade)."
        : "Conversas do WhatsApp com mensagem recebida no período e sem cartão de oportunidade: não entram nos contatos registrados." },
    { codigo: "ANTERIOR_A_MEDICAO", quantidade: anterioresNoPeriodo.size,
      descricao: "Oportunidades iniciadas antes do primeiro contato registrado, sem campanha e sem origem, com fatos no período: linha \"anterior à medição\". Quem tem atribuição registrada fica na linha dela." },
    { codigo: "SEM_DATA_DE_ASSINATURA", quantidade: semData, descricao: "Contratos importados sem data de assinatura confiável: fora de todo período (lacuna)." },
    { codigo: "PROPOSTA_SO_INFERIDA", quantidade: soInferidas,
      descricao: "Pessoas da safra com proposta só inferida pela etapa (marco ou contrato), sem registro nem mensagem identificável: contam na safra, mas o movimento não as data." },
  ];
  // Sempre: uma proposta entregue fora do sistema (sem registro, mensagem ou etapa) não deixa rastro nenhum, então a
  // ausência de inferências não prova cobertura completa. A cobertura de propostas é sempre parcial.
  motivos.push({ codigo: "PROPOSTA_HISTORICO_SEM_EVIDENCIA", quantidade: null,
    descricao: "Propostas enviadas sem registro, sem mensagem identificável e sem etapa que as sustente não são mensuráveis: a parcela histórica sem evidência não tem quantidade, e a cobertura é sempre parcial." });
  const perdasSemData = (ctx.porLinha.SAFRA.get(LINHA_TOTAL) ?? []).filter((o) => o.perdida && o.perdidaEm === null).length;
  motivos.push({ codigo: "PERDA_SEM_DATA", quantidade: perdasSemData,
    descricao: "Oportunidades da safra perdidas sem data registrada (legado): a perda não retroage; só conta como perdida numa leitura com referência hoje ou depois, antes disso fica em aberto." });
  if (!base.medidoDesde) {
    motivos.push({ codigo: "SEM_PRIMEIRO_CONTATO", quantidade: null,
      descricao: "A empresa ainda não registrou nenhum contato visível: não há início de medição, e negociações sem origem ficam em \"origem não registrada\"." });
  }
  return {
    filtros: { de: filtro.de, ate: filtro.ate, unidadeId: filtro.unidadeId ?? null, referencia: filtro.referencia },
    lidoEm: (filtro.agora ?? new Date()).toISOString(), versaoDefinicoes: VERSAO_DEFINICOES, universo: UNIVERSO, medidoDesde: base.medidoDesde,
    notas: [...NOTAS_DEFINICOES],
    permissoes: { valores: filtro.permissoes.valores },
    cobertura: { parcial: motivos.some((m) => m.quantidade === null || m.quantidade > 0), motivos },
  };
}

/** Chave do alvo de uma correção, no mesmo formato de `OportunidadeBase.atribuicaoAlvo`. */
const alvoDaCorrecao = (c: CorrecaoBase) => `${c.alvoTipo}:${c.alvoId}`;

type NiveisCadeia = Pick<CadeiaAtribuicao, "fechamento" | "cliente" | "contato">;
/**
 * Atribuição efetiva a partir dos níveis da cadeia: a MESMA ordem de SQL_ATRIBUICAO_OPORTUNIDADE (negociação própria →
 * herdada do cliente na primeira negociação, se a origem não for desconhecida → contato → WhatsApp desconhecida).
 */
function efetivaDaCadeia(cadeia: CadeiaAtribuicao, niveis: NiveisCadeia): string | null {
  const chave = (n: NivelAtribuicao) => `${n.origemCodigo}|${n.campanhaId ?? ""}`;
  if (niveis.fechamento) return chave(niveis.fechamento);
  if (cadeia.primeiraDoCliente && niveis.cliente && niveis.cliente.origemCodigo !== ORIGEM_DESCONHECIDA) return chave(niveis.cliente);
  if (niveis.contato) return chave(niveis.contato);
  return cadeia.whatsapp ? `${ORIGEM_DESCONHECIDA}|` : null;
}

/**
 * A correção `c` mudou a atribuição efetiva da oportunidade `o`? O alvo precisa estar na cadeia de `o` (a própria
 * negociação, o cliente quando é a primeira negociação dele, o contato) e a efetiva com o lado ANTERIOR no nível
 * corrigido precisa diferir da efetiva com o lado NOVO (demais níveis como estão na leitura). Assim a retirada da herança
 * do cliente entra (a efetiva muda), e a segunda negociação com campanha própria fica fora (a própria vence nos dois lados).
 * Sem cadeia/estados (bases antigas dos testes puros): o alvo que dá o crédito hoje.
 */
function correcaoMudouEfetiva(c: CorrecaoBase, o: OportunidadeBase): boolean {
  const cad = o.cadeia;
  if (!cad || !c.estados) return o.atribuicaoAlvo === alvoDaCorrecao(c);
  const nivel: keyof NiveisCadeia | null =
    c.alvoTipo === "FECHAMENTO" && o.tipo === "FECHAMENTO" && c.alvoId === o.fechamentoId ? "fechamento"
      : c.alvoTipo === "CLIENTE" && o.tipo === "FECHAMENTO" && cad.clienteId !== null && c.alvoId === cad.clienteId && cad.primeiraDoCliente ? "cliente"
        : c.alvoTipo === "CONTATO" && o.contatoId !== null && c.alvoId === o.contatoId ? "contato" : null;
  if (!nivel) return false;
  const niveis: NiveisCadeia = { fechamento: cad.fechamento, cliente: cad.cliente, contato: cad.contato };
  return efetivaDaCadeia(cad, { ...niveis, [nivel]: c.estados.anterior }) !== efetivaDaCadeia(cad, { ...niveis, [nivel]: c.estados.nova });
}

/** Resumo puro (testado sem banco) a partir da base. */
export function montarResumoConversao(base: BaseConversao, filtro: FiltroConversao): ResumoConversao {
  validarFiltro(filtro);
  const ctx = contexto(base, filtro);
  const safra = bloco(ctx, "SAFRA", Object.keys(INDICADORES_SAFRA));
  const movimento = bloco(ctx, "MOVIMENTO", Object.keys(INDICADORES_MOVIMENTO));
  const lacuna = base.contratos.filter((c) => c.importado && ctx.oportunidade.has(c.oportunidadeId)).map((c) => itemContrato(c, null)).sort(porData);
  // Oportunidades presentes: as dos itens já calculados do TOTAL (toda oportunidade de uma linha também está no total).
  const presentes = new Set([safra, movimento].flatMap((b) => Object.keys(b.total.indicadores)
    .flatMap((c) => itensComContexto(ctx, b.leitura, c, LINHA_TOTAL)).flatMap((i) => i.oportunidadeIds)));
  // Correções posteriores ao período que MUDARAM a atribuição efetiva de uma oportunidade presente (lado anterior × novo).
  // Índice por alvo: cada correção olha só as oportunidades da própria cadeia.
  const porAlvo = new Map<string, OportunidadeBase[]>();
  const indexar = (chave: string, o: OportunidadeBase) => { const l = porAlvo.get(chave); if (l) l.push(o); else porAlvo.set(chave, [o]); };
  for (const id of presentes) {
    const o = ctx.oportunidade.get(id)!;
    const alvos = new Set<string>();
    if (o.fechamentoId) alvos.add(`FECHAMENTO:${o.fechamentoId}`);
    if (o.contatoId) alvos.add(`CONTATO:${o.contatoId}`);
    if (o.cadeia?.clienteId) alvos.add(`CLIENTE:${o.cadeia.clienteId}`);
    if (o.atribuicaoAlvo) alvos.add(o.atribuicaoAlvo);
    for (const a of alvos) indexar(a, o);
  }
  const correcoes = base.correcoes
    .filter((c) => c.data > filtro.ate && (porAlvo.get(alvoDaCorrecao(c)) ?? []).some((o) => correcaoMudouEfetiva(c, o)))
    .map(({ alvoId: _alvo, estados: _estados, ...c }) => c); // eslint-disable-line @typescript-eslint/no-unused-vars
  const somaLacuna = somar(lacuna);
  // Sem campanha e sem origem conhecida (desconhecida ou não registrada), entre as oportunidades presentes na leitura.
  const semCampanha: ItemSemCampanha[] = [...presentes].map((id) => ctx.oportunidade.get(id)!)
    .filter((o) => ctx.linha.get(o.id)!.tipo === "DESCONHECIDA" || ctx.linha.get(o.id)!.tipo === "NAO_REGISTRADA")
    .map((o) => ({ id: o.id, alvoTipo: o.tipo === "FECHAMENTO" ? "FECHAMENTO" as const : "CONTATO" as const, nome: o.nome, data: o.contatoEm ?? o.inicioEm, linha: ctx.linha.get(o.id)!.tipo, anonimizado: o.anonimizado === true }))
    .sort((a, b) => (a.data ?? "").localeCompare(b.data ?? "") || a.id.localeCompare(b.id));
  return {
    ...cabecalho(base, filtro, ctx),
    safra, movimento,
    lacunas: {
      semDataDeAssinatura: {
        quantidade: lacuna.length, valorCentavos: ocultar(somaLacuna.valor, filtro.permissoes.valores)!, semValor: somaLacuna.semValor,
        itens: lacuna.map((i) => ({ ...i, valorCentavos: ocultar(i.valorCentavos, filtro.permissoes.valores) })),
      },
      semCampanha: { quantidade: semCampanha.length, itens: semCampanha },
    },
    correcoesDepoisDoPeriodo: { quantidade: correcoes.length, itens: correcoes },
  };
}

/** Detalhe puro: a lista que reproduz exatamente o número do resumo (mesmos filtros, permissões e referência). */
export function montarDetalheConversao(base: BaseConversao, filtro: FiltroConversao, pedido: { leitura: Leitura; indicador: string; linha: string }): DetalheConversao {
  validarFiltro(filtro);
  const ctx = contexto(base, filtro);
  if (pedido.leitura !== "SAFRA" && pedido.leitura !== "MOVIMENTO") throw new MarketingError("MARKETING_LEITURA_INVALIDA", "Leitura desconhecida.", 400);
  const { ind, itens } = indicador(ctx, pedido.leitura, pedido.indicador, pedido.linha);
  return {
    ...cabecalho(base, filtro, ctx), leitura: pedido.leitura, indicador: pedido.indicador, linha: pedido.linha,
    unidade: ind.unidade, quantidade: ind.quantidade, valorCentavos: ind.valorCentavos, ...(ind.semValor !== undefined ? { semValor: ind.semValor } : {}),
    itens: itens.map((i) => (i.valorCentavos === undefined ? i : { ...i, valorCentavos: ocultar(i.valorCentavos, filtro.permissoes.valores) })),
  };
}

export async function resumoConversaoCampanha(tx: DbExecutor, filtro: FiltroConversao): Promise<ResumoConversao> {
  return montarResumoConversao(await carregarBaseConversao(tx, filtro), filtro);
}

export async function detalheConversaoCampanha(tx: DbExecutor, filtro: FiltroConversao & { leitura: Leitura; indicador: string; linha: string }): Promise<DetalheConversao> {
  return montarDetalheConversao(await carregarBaseConversao(tx, filtro), filtro, filtro);
}
