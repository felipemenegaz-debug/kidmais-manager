import type { DbExecutor } from "../db/contracts.ts";
import { ambienteDoDeploy } from "../oportunidades/ambiente.ts";
import { SQL_MENSAGEM_PROPOSTA } from "../oportunidades/mensagem-proposta.ts";
import { sqlSinalSemBaixaNoInstante, sqlSituacaoSinalNoInstante, SITUACOES_SINAL_PREVISTO } from "../financeiro/sinais-pre-reserva.ts";
import { dataBrasiliaSql, sqlDataRecebimento } from "../financeiro/data-recebimento.ts";
import { sqlAtribuicaoLigadaAAnonimizado, sqlAtribuicaoOportunidadeVisivelCom132, sqlCartaoAnonimizado, sqlCorteAmbienteCartao, sqlFiltroUnidadeOportunidade } from "./atribuicao.ts";
import { sqlMotivoExclusaoTriagem } from "./auditoria-triagem.ts";
import { MarketingError } from "./erros.ts";
import { dataCivilValida, fimEfetivoDosFatos, SQL_CONTRATO_IMPORTADO, SQL_VALOR_CONTRATADO, validarPeriodo } from "./metricas.ts";
import { ORIGEM_DESCONHECIDA } from "./origens.ts";
import { hojeSaoPaulo } from "./utm.ts";

/**
 * Conversão por campanha (decisões de Felipe de 03/12/2026; nota "Revisao conversao por campanha 20261203").
 * Módulo ÚNICO de leitura: a rota do painel e o MCP chamam `resumoConversaoCampanha` e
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
 *   estado atual      a leitura é SEMPRE do estado atual dos registros (rodada 3, simplificação 1: sem releitura
 *                     histórica). A data de referência é hoje em São Paulo, derivada do relógio da leitura (`agora`, só
 *                     injetável em teste); nenhum canal a recebe. Reler um período passado mostra os fatos daquele período
 *                     como estão registrados hoje (valor vigente do contrato, atribuição vigente, pessoa identificada
 *                     hoje). Só o período pedido (de–até) e o corte de fatos futuros em relação a hoje são aplicados;
 *   atribuição        a VIGENTE no momento da leitura; correções registradas depois do fim do período aparecem em
 *                     `correcoesDepoisDoPeriodo` (lista das alterações, não reconstrução do crédito de cada data);
 *   id da pessoa      opaco e estável (`cliente:<uuid>` ou `pessoa:<id da primeira oportunidade>`); a chave por telefone
 *                     é só interna e nunca sai do módulo;
 *   proposta enviada  só evidência registrada até hoje: REGISTRADA (ação "Enviar proposta" FEITA),
 *                     IDENTIFICADA_NA_CONVERSA (regra única de mensagem-proposta.ts) e, sem nenhuma das duas,
 *                     INFERIDA_PELA_ETAPA (marco Contrato/Sinal/Fechada ou contrato criado, datada pelo primeiro deles):
 *                     sem data de envio, só entra na safra. Nível e primeira data escolhidos DEPOIS do corte. Revisão não
 *                     conta de novo;
 *   safra (estado)    partição por pessoa: assinou > em aberto > arquivada > perdida (assinaram + em aberto + arquivadas + perdidas = contatos),
 *                     avaliada por oportunidade; quem assinou e tem outra oportunidade aberta leva `outrasEmAberto`;
 *   contrato          conta pela data `assinado_em`, qualquer que seja o status atual; cancelamento conta pela data
 *                     `cancelado_em`, com valor, sem tirar o contrato do mês da assinatura. Contrato importado não tem
 *                     data de assinatura confiável: fica fora de todo período, na lacuna "sem data de assinatura";
 *   recebido          recebimentos CONFIRMADOS − estornos CONFIRMADOS − devoluções CONCLUÍDAS, cada um pela própria data
 *                     civil: recebimento pela MESMA expressão do Financeiro (data-recebimento.ts: baixa manual à
 *                     meia-noite UTC = a data escolhida; Pix da pré-reserva = instante real em São Paulo); estorno e
 *                     devolução pelo instante real em São Paulo. A seleção e o corte usam a mesma data civil;
 *                     sinal Pix da pré-reserva confirmado no período fica FORA do recebido, em "recebido sem contrato
 *                     vinculado", quando HOJE está em garantia ou como crédito do contrato e sem baixa CONFIRMADA; com a
 *                     baixa, ele aparece só nos recebimentos, pela data do Pix (nunca nos dois lugares);
 *   perda             pela data `perdida_em`; perda legada sem data conta como perdida no estado atual, sem data
 *                     (limitação PERDA_SEM_DATA na cobertura);
 *   importado         a lacuna só existe a partir do instante da integração (`contrato_importacoes.conferido_em`);
 *   taxa              denominador 0 → valor null ("sem dados"); denominador < 10 → basePequena (a tela mostra "2 de 3");
 *   valores           sem a permissão financeira resolvida pelo servidor, todo valor em reais vem como
 *                     { indisponivel: "SEM_PERMISSAO_FINANCEIRO" } (nunca 0), no resumo e no detalhe.
 * Datas em America/Sao_Paulo, períodos inclusivos. Fatos depois de hoje não entram.
 */
export const VERSAO_DEFINICOES = "conversao-campanha/2026-12-18.1";
export const UNIVERSO = "contatos registrados";

export const SEM_PERMISSAO_FINANCEIRO = { indisponivel: "SEM_PERMISSAO_FINANCEIRO" } as const;
export type ValorReais = number | null | typeof SEM_PERMISSAO_FINANCEIRO;

export type Leitura = "SAFRA" | "MOVIMENTO";
export type Unidade = "PESSOA" | "PEDIDO" | "OPORTUNIDADE" | "CONTRATO" | "LANCAMENTO" | "SINAL";
export type NivelProposta = "REGISTRADA" | "IDENTIFICADA_NA_CONVERSA" | "INFERIDA_PELA_ETAPA";
export type TipoLinha = "CAMPANHA" | "ORIGEM" | "DESCONHECIDA" | "NAO_REGISTRADA" | "ANTERIOR_A_MEDICAO" | "TOTAL";
export const LINHA_TOTAL = "total";
/** Notas do cabeçalho: o que a leitura corta e o que não corta (vão junto para a tela e o MCP). */
export const NOTAS_DEFINICOES = [
  "Os números refletem o estado atual dos registros; reler um período passado mostra os fatos daquele período como estão registrados hoje (valor vigente do contrato, atribuição vigente, pessoa identificada hoje).",
  "Pedidos brutos incluem tudo que foi registrado no período. Spam, duplicados e arquivos por teste, fornecedor ou engano ficam fora da base válida e das taxas.",
  "Contratos importados não têm data de assinatura confiável: ficam fora de todo período e aparecem como lacuna a partir do dia em que foram integrados.",
  "A cobertura é sempre parcial: propostas enviadas sem nenhum registro, mensagem ou etapa não são mensuráveis.",
] as const;

export type FiltroConversao = {
  /** Empresa COMPROVADA pelo servidor (sessão/tenant), nunca vinda do pedido. */
  empresaId: string;
  de: string;
  ate: string;
  unidadeId?: string | null;
  /** Permissões já resolvidas pelo servidor. `valores`: pode ver valores em reais. */
  permissoes: { valores: boolean };
  /**
   * Relógio da leitura (só teste e paridade entre canais); padrão: agora. A data de referência é hoje em São Paulo
   * derivada dele: fatos depois dela não entram. Nenhum canal público a recebe (rodada 3, simplificação 1).
   */
  agora?: Date;
};

/** Data de referência da leitura: hoje em São Paulo pelo relógio da leitura. */
export function referenciaDaLeitura(filtro: Pick<FiltroConversao, "agora">) {
  return hojeSaoPaulo(filtro.agora ?? new Date());
}

/**
 * Rodada 5 (P2): último dia em que um fato pode ser SELECIONADO pelo período = o menor entre o fim pedido e hoje.
 * Vale para a safra (contato no período), o movimento (proposta, assinatura, cancelamento, lançamento e sinal, cada
 * data separadamente), a cobertura (conversas sem cartão) e a trilha de correções. O cabeçalho mantém o período pedido
 * e informa o corte (`corteDeFatos`). Código compartilhado com o painel legado (metricas.ts, fimEfetivoDosFatos).
 */
export function fimDosFatos(filtro: Pick<FiltroConversao, "ate" | "agora">) {
  return fimEfetivoDosFatos(filtro.ate, filtro.agora ?? new Date());
}

/** Fixa o relógio da leitura UMA vez: a situação do Pix, a data de referência e o `lidoEm` saem do mesmo instante. */
function comRelogio<T extends FiltroConversao>(filtro: T): T {
  return filtro.agora ? filtro : { ...filtro, agora: new Date() };
}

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
  arquivada?: boolean;
  excluidaPelaTriagem?: boolean;
  perdida: boolean; perdidaEm: string | null; perdaMotivo: string | null;
  /** Rodada 6 (P2): só o CARTÃO desta oportunidade anonimizado a pedido do titular — decide o nome, o aviso e o editor. */
  anonimizado: boolean;
  /**
   * Campanha e textos ocultos: o cartão anonimizado OU a atribuição efetiva com origem não visível (sqlAtribuicaoOculta:
   * cartão anonimizado ou de outro ambiente, inclusive herdada). Conta, mas sem campanha e sem motivo de correção.
   */
  atribuicaoOculta: boolean;
  /**
   * Interno: cliente da negociação e se ela é a primeira dele (a única que pode herdar a origem do cliente). A trilha
   * lista as correções de qualquer nível ligado à oportunidade: negociação, contato e o cliente quando há herança possível.
   */
  cadeia?: CadeiaAtribuicao;
};
export type CadeiaAtribuicao = { primeiraDoCliente: boolean; clienteId: string | null };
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
  /** Correção ligada a cartão anonimizado: motivo e campanhas já chegam cortados (só a origem fica). */
  anonimizada: boolean;
};
export type BaseConversao = {
  medidoDesde: string | null;
  oportunidades: OportunidadeBase[];
  contratos: ContratoBase[];
  lancamentos: LancamentoBase[];
  /**
   * Contratos com lançamento no período (carga "SO_EXISTENCIA", em que `lancamentos` vem vazio). Ausente: derivado dos
   * lançamentos carregados.
   */
  contratosComMovimento?: string[];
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
 * Seleção de cartões visíveis e anonimização: código COMPARTILHADO com o painel legado (metricas.ts) e a mesma condição
 * da lista de contatos (atribuicao.ts, sqlCorteAmbienteCartao e sqlCartaoAnonimizado).
 */
const corteAmbiente = sqlCorteAmbienteCartao;
const anonimizado = sqlCartaoAnonimizado;

/** Data civil real AAAA-MM-DD (2027-02-31 não existe). Caminho comum aos três canais (validarFiltro). */
/** Ano 0000 existe no Date do JavaScript, mas o PostgreSQL recusa no cast para date. Uma só regra com o painel antigo. */
export function dataCivil(texto: string) {
  return dataCivilValida(texto);
}

export function validarFiltro(f: FiltroConversao) {
  if (!dataCivil(f.de) || !dataCivil(f.ate) || !validarPeriodo(f.de, f.ate)) throw new MarketingError("MARKETING_PERIODO_INVALIDO", "Período inválido (até 2 anos, início antes do fim).", 400);
}

/**
 * Lançamentos que a leitura usa (rodada 3 do Astra, P3): só de negociações presentes na leitura (já com o filtro de unidade)
 * e até hoje; dentro delas, os do período (movimento: linhas, validação da linha e indicadores) e, quando pedido, todos os
 * da safra (contato no período), que o recebido líquido da safra soma até hoje. "COMPLETO" = a carga antiga (todos os
 * lançamentos da empresa até hoje), só para o teste de paridade provar que o recorte não muda número nenhum.
 * "SO_EXISTENCIA" (rodada 4 do Astra, P3): nenhum lançamento individual; só os contratos com movimento no período, que
 * decidem as linhas do movimento, a validação da linha e o cabeçalho (detalhes cujo indicador não soma lançamentos).
 */
export type CargaLancamentos = "RESUMO" | "SO_PERIODO" | "SO_EXISTENCIA" | "COMPLETO";

/** Indicadores do movimento feitos de lançamentos (os únicos, com o recebido líquido da safra, que os carregam). */
const MOVIMENTO_DE_LANCAMENTOS: ReadonlySet<string> = new Set(["recebimentos", "estornos", "devolucoes", "recebidoLiquido"]);

/** Detalhe: só o recebido líquido da safra lê lançamentos fora do período; quem não soma lançamento não lê nenhum. */
export function cargaDoDetalhe(leitura: Leitura, indicador: string): CargaLancamentos {
  if (leitura === "SAFRA") return indicador === "recebidoLiquido" ? "RESUMO" : "SO_EXISTENCIA";
  return MOVIMENTO_DE_LANCAMENTOS.has(indicador) ? "SO_PERIODO" : "SO_EXISTENCIA";
}

/**
 * `correcoes`: lê as correções de atribuição posteriores ao período (a trilha `correcoesDepoisDoPeriodo`), que só o resumo
 * mostra. O detalhe não as lê (Astra r5, P3): nenhum dado de correção (motivo, autor, campanha anterior) é consultado.
 */
export async function carregarBaseConversao(tx: DbExecutor, filtro: FiltroConversao, carga: CargaLancamentos = "RESUMO",
  opcoes: { correcoes?: boolean } = {}): Promise<BaseConversao> {
  validarFiltro(filtro);
  const empresa = filtro.empresaId;
  const hoje = referenciaDaLeitura(filtro);
  const fim = fimDosFatos(filtro);
  // Instante da leitura (o mesmo do `lidoEm`): a situação ATUAL da garantia do Pix é avaliada nele, não no fim do dia.
  const instante = (filtro.agora ?? new Date()).toISOString();
  const ambiente = ambienteDoDeploy();
  // Rodada 6 (P2): "medido desde" = o primeiro contato VISÍVEL recebido até hoje em São Paulo (cartão futuro não abre medição).
  const medido = await tx.query<{ d: string | null }>(
    `SELECT ${dia("min(k.recebido_em)")} AS d FROM marketing_contatos k WHERE k.empresa_id = $1::uuid${corteAmbiente("k", "$2")}
        AND k.recebido_em < ${fimDoDia("$3")}`, [empresa, ambiente, hoje]);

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
            -- Cartão anonimizado: a saída usa o nome anonimizado do cartão, mesmo com cliente identificado vinculado (a chave
            -- interna de pessoa continua a do cliente, para deduplicar).
            CASE WHEN coalesce(${anonimizado("k.id")}, false) THEN coalesce(k.nome, 'Sem nome') ELSE coalesce(cl.nome_completo, k.nome, 'Sem nome') END AS nome, coalesce(clp.id, cl.id)::text AS cliente_chave,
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
            -- A regra única de visibilidade (sqlAtribuicaoOportunidadeVisivelCom132, a mesma do painel legado): cartão
            -- anonimizado ou atribuição efetiva com origem em cartão anonimizado (herdada do cliente inclusive) ⇒ conta, sem campanha.
            coalesce(a.oculta, false) AS atribuicao_oculta,
            (${sqlMotivoExclusaoTriagem("k")}) IS NOT NULL AS excluida_pela_triagem,
            (f.id IS NULL AND k.status IN ('ARQUIVADO','ARQUIVADO_ATENDIMENTO','SPAM','DUPLICADO')) AS arquivada,
            CASE WHEN f.id IS NOT NULL THEN f.status IN ('CANCELADO','RECUSADO','EXPIRADO') ELSE k.status = 'DESCARTADO' END AS perdida,
            CASE WHEN f.id IS NOT NULL THEN ${dia("f.perdida_em")} ELSE ${dia("k.perdida_em")} END AS perdida_em,
            CASE WHEN f.id IS NOT NULL THEN f.perda_motivo ELSE k.perda_motivo END AS perda_motivo,
            f.cliente_id::text AS cad_cliente,
            (f.id IS NOT NULL AND f.cliente_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fechamentos f0 WHERE f0.empresa_id = f.empresa_id
               AND f0.cliente_id = f.cliente_id AND (f0.iniciado_em, f0.id) < (f.iniciado_em, f.id))) AS cad_primeira
       FROM base b
       LEFT JOIN marketing_contatos k ON k.id = b.contato_id
       LEFT JOIN fechamentos f ON f.id = b.fechamento_id
       LEFT JOIN clientes cl ON cl.id = coalesce(f.cliente_id, k.cliente_id) AND cl.empresa_id = $1::uuid
       LEFT JOIN clientes clp ON clp.id = cl.cliente_principal_id AND clp.empresa_id = $1::uuid
       LEFT JOIN LATERAL (${sqlAtribuicaoOportunidadeVisivelCom132(ambiente)}) a ON true
       LEFT JOIN marketing_atribuicoes ae ON ae.id = a.atribuicao_id AND ae.empresa_id = $1::uuid
       LEFT JOIN marketing_campanhas cp ON cp.id = a.campanha_id AND cp.empresa_id = $1::uuid
       LEFT JOIN LATERAL (SELECT min(oa.encerrada_em) AS registrada FROM oportunidades_acoes oa
          WHERE oa.empresa_id = $1::uuid AND oa.tipo = 'Enviar proposta' AND oa.resultado = 'FEITA'
            AND (oa.contato_id = k.id OR oa.fechamento_id = f.id)) pr ON true
       LEFT JOIN LATERAL (
         SELECT min(m.criada_em) AS conversa
         FROM whatsapp_atendimento_oportunidades w
         -- Com mais de um pedido na conversa, cada saída pertence à janela de um único cartão.
         CROSS JOIN LATERAL (
           SELECT bool_or((outro.recebido_em, outro.id) < (k.recebido_em, k.id)) AS tem_anterior,
                  min(outro.recebido_em) FILTER (WHERE (outro.recebido_em, outro.id) > (k.recebido_em, k.id)) AS proximo
           FROM whatsapp_atendimento_oportunidades wo
           JOIN marketing_contatos outro ON outro.id = wo.contato_id AND outro.empresa_id = w.empresa_id
           WHERE wo.empresa_id = w.empresa_id AND wo.ambiente = w.ambiente AND wo.conversa_id = w.conversa_id
             AND wo.contato_id <> w.contato_id
         ) janela
         JOIN whatsapp_atendimento_mensagens m ON m.empresa_id = w.empresa_id AND m.ambiente = w.ambiente AND m.conversa_id = w.conversa_id
         WHERE w.empresa_id = $1::uuid AND w.ambiente = $3::text AND w.contato_id = k.id
           AND (janela.tem_anterior IS NOT TRUE OR m.criada_em >= k.recebido_em)
           AND (janela.proximo IS NULL OR m.criada_em < janela.proximo)
           AND ${SQL_MENSAGEM_PROPOSTA}
       ) pc ON true
      WHERE ${sqlFiltroUnidadeOportunidade("$2")}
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
      ORDER BY 1`, [empresa, hoje]);

  // Negociações da leitura (as linhas de ops já respeitam a unidade) e as da safra (contato no período, como em contexto()).
  const negociacoes = ops.rows.map((r) => r.fechamento_id).filter((v): v is string => typeof v === "string");
  const safra = ops.rows.filter((r) => typeof r.fechamento_id === "string" && noPeriodo(r.contato_em as string | null, filtro.de, fim))
    .map((r) => r.fechamento_id as string);
  // Data civil de cada lançamento = a MESMA do Financeiro (lib/financeiro/data-recebimento.ts): a baixa manual
  // (meia-noite UTC exata) vale o próprio dia; o Pix da pré-reserva, estorno e devolução valem a data de Brasília do
  // instante real. O corte de fatos futuros (depois de hoje) usa essa mesma data civil.
  const fonteLancamentos = `(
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
     ) m JOIN contratos ct ON ct.id = m.contrato_id JOIN fechamentos f ON f.id = ct.fechamento_id`;
  const lancamentos = carga === "SO_EXISTENCIA" ? { rows: [] } : await tx.query<{ id: string; contrato_id: string; tipo: LancamentoBase["tipo"]; em: string; centavos: string }>(
    `SELECT m.id::text, m.contrato_id::text, m.tipo, m.dia::text AS em, round(m.centavos)::text AS centavos FROM ${fonteLancamentos}
      WHERE f.empresa_id = $1::uuid AND m.dia <= $2::date
        AND ($3::boolean OR (f.id = ANY($4::uuid[]) AND ((m.dia >= $5::date AND m.dia <= $6::date) OR f.id = ANY($7::uuid[]))))
      ORDER BY 1`, [empresa, hoje, carga === "COMPLETO", negociacoes, filtro.de, fim, carga === "RESUMO" ? safra : []]);
  // Rodada 4 do Astra (P3): no detalhe que não soma lançamentos, só a existência de movimento no período por contrato
  // (o que decide as linhas do movimento, a validação da linha e o cabeçalho), sem ler valor nem lançamento individual.
  const comMovimento = carga === "SO_EXISTENCIA" ? await tx.query<{ contrato_id: string }>(
    `SELECT DISTINCT m.contrato_id::text FROM ${fonteLancamentos}
      WHERE f.empresa_id = $1::uuid AND m.dia <= $2::date AND f.id = ANY($3::uuid[]) AND m.dia >= $4::date AND m.dia <= $5::date
      ORDER BY 1`, [empresa, hoje, negociacoes, filtro.de, fim]) : null;

  // Sinal da pré-reserva: parte da confirmação do Pix (data de Brasília do instante real) e é classificado pela situação
  // ATUAL no INSTANTE da leitura (`lidoEm`, rodada 5): a garantia que vence hoje às 18h ainda vale numa leitura às 10h.
  // Os limites civis (de e fim dos fatos) só escolhem o período do Pix. Com a baixa PRE_RESERVA CONFIRMADA, o sinal sai daqui e entra só nos
  // recebimentos, pela data do Pix (sqlDataRecebimento): o sinal de novembro baixado em dezembro aparece uma vez, em novembro.
  const instalada = (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.pre_reserva_recebimentos') IS NOT NULL AS ok")).rows[0]?.ok;
  const sinais = instalada ? await tx.query<{ id: string; oportunidade_id: string; nome: string; em: string; centavos: string }>(
    // Rodada 3 do Astra (P1): o EndToEndId do Pix é identificador bancário e nunca sai desta leitura (nem no painel nem no
    // MCP, com ou sem financeiro:read). O id do item é opaco e estável: a ordem do Pix dentro da negociação, contada sobre
    // TODOS os Pix dela (antes dos filtros de período e situação), então o mesmo sinal tem o mesmo id em qualquer leitura.
    `SELECT 'sinal:' || r.fechamento_id::text || ':' || r.ordem::text AS id, r.fechamento_id::text AS oportunidade_id, coalesce(cl.nome_completo, 'Sem nome') AS nome,
            ${dia("r.confirmado_em")} AS em, r.valor_centavos::text AS centavos
       FROM (SELECT p.*, row_number() OVER (PARTITION BY p.fechamento_id ORDER BY p.confirmado_em, p.end_to_end_id) AS ordem
               FROM pre_reserva_recebimentos p WHERE p.empresa_id = $1::uuid) r
       JOIN fechamentos f ON f.empresa_id = r.empresa_id AND f.id = r.fechamento_id
       LEFT JOIN clientes cl ON cl.id = f.cliente_id AND cl.empresa_id = $1::uuid
      WHERE r.empresa_id = $1::uuid AND r.confirmado_em IS NOT NULL
        AND r.confirmado_em >= ($3::date::timestamp AT TIME ZONE '${SP}') AND r.confirmado_em < ${fimDoDia("$4")}
        AND ${sqlSituacaoSinalNoInstante("$5::timestamptz")} = ANY($2::text[])
        AND ${sqlSinalSemBaixaNoInstante("$5::timestamptz")} ORDER BY 1`,
    [empresa, [...SITUACOES_SINAL_PREVISTO], filtro.de, fim, instante]) : { rows: [] };

  // Só as correções registradas depois do fim do período (as únicas que a leitura mostra), e só para o resumo.
  const correcoes = opcoes.correcoes === false ? { rows: [] as Record<string, string | boolean | null>[] } : await tx.query<Record<string, string | boolean | null>>(
    `SELECT a.id::text, a.alvo_tipo, a.alvo_id::text, ${dia("a.registrado_em")} AS data, a.registrado_em::text AS registrado_em, a.motivo,
            u.nome AS autor, ant.campanha_id::text AS ant_campanha_id, cpa.nome AS ant_campanha_nome, ant.origem_codigo AS ant_origem,
            a.campanha_id::text AS nova_campanha_id, cpn.nome AS nova_campanha_nome, a.origem_codigo AS nova_origem,
            ${sqlAtribuicaoLigadaAAnonimizado("a", ambiente)} AS anonimizada
       FROM marketing_atribuicoes a
       JOIN marketing_atribuicoes ant ON ant.id = a.substitui_id AND ant.empresa_id = a.empresa_id
       LEFT JOIN marketing_campanhas cpa ON cpa.id = ant.campanha_id AND cpa.empresa_id = a.empresa_id
       LEFT JOIN marketing_campanhas cpn ON cpn.id = a.campanha_id AND cpn.empresa_id = a.empresa_id
       LEFT JOIN usuarios_administrativos u ON u.id = a.registrado_por
      WHERE a.empresa_id = $1::uuid AND a.registrado_em >= ${fimDoDia("$2")} ORDER BY a.registrado_em, a.id`, [empresa, fim]);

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
      [empresa, ambiente, filtro.de, fim]);
    conversasSemCartao = r.rows[0]?.n ?? 0;
  }

  const txt = (v: unknown) => (v === null || v === undefined ? null : String(v));
  // Nome anonimizado da oportunidade ligada a cartão anonimizado: contratos e sinais dela saem com ele (nunca o do cliente).
  const nomeAnonimizado = new Map(ops.rows.filter((r) => r.anonimizado === true).map((r) => [String(r.id), String(r.nome)]));
  return {
    medidoDesde: medido.rows[0]?.d ?? null,
    oportunidades: ops.rows.map((r) => {
      // Cartão anonimizado ou atribuição oculta: conta, mas a campanha some (a regra do detalhe de Marketing fora da revisão
      // de privacidade). O nome, o aviso e o editor seguem só o cartão anonimizado.
      const oculto = r.anonimizado === true || r.atribuicao_oculta === true;
      return {
        id: String(r.id), tipo: r.tipo as OportunidadeBase["tipo"], contatoId: txt(r.contato_id), fechamentoId: txt(r.fechamento_id),
        clienteId: txt(r.cliente_id), nome: String(r.nome), clienteChave: txt(r.cliente_chave), telefone: txt(r.telefone),
        clienteTelefone: txt(r.cliente_telefone), contatoEm: txt(r.contato_em), inicioEm: txt(r.inicio_em), canal: txt(r.canal),
        campanhaId: oculto ? null : txt(r.campanha_id), campanhaNome: oculto ? null : txt(r.campanha_nome), origemCodigo: txt(r.origem_codigo),
        fonteAtribuicao: txt(r.fonte_atribuicao), atribuicaoAlvo: txt(r.atribuicao_alvo),
        propostaRegistradaEm: txt(r.proposta_registrada_em), propostaConversaEm: txt(r.proposta_conversa_em), propostaInferidaEm: txt(r.proposta_inferida_em),
        excluidaPelaTriagem: r.excluida_pela_triagem === true,
        arquivada: r.arquivada === true, perdida: r.perdida === true, perdidaEm: txt(r.perdida_em), perdaMotivo: txt(r.perda_motivo), anonimizado: r.anonimizado === true, atribuicaoOculta: oculto,
        cadeia: { primeiraDoCliente: r.cad_primeira === true, clienteId: txt(r.cad_cliente) },
      };
    }),
    contratos: contratos.rows.map((r) => ({
      id: String(r.id), oportunidadeId: String(r.oportunidade_id), nome: nomeAnonimizado.get(String(r.oportunidade_id)) ?? String(r.nome), assinadoEm: txt(r.assinado_em),
      canceladoEm: txt(r.cancelado_em), valorCentavos: r.valor === null ? null : Number(r.valor), importado: r.importado === true,
    })),
    lancamentos: lancamentos.rows.map((r) => ({ id: r.id, contratoId: r.contrato_id, tipo: r.tipo, em: r.em, centavos: Number(r.centavos) })),
    ...(comMovimento ? { contratosComMovimento: comMovimento.rows.map((r) => r.contrato_id) } : {}),
    sinais: sinais.rows.map((r) => ({ id: r.id, oportunidadeId: r.oportunidade_id, nome: nomeAnonimizado.get(r.oportunidade_id) ?? r.nome, em: r.em, centavos: Number(r.centavos) })),
    correcoes: correcoes.rows.map((r) => {
      const oculta = r.anonimizada === true;
      return {
        id: String(r.id), alvoTipo: r.alvo_tipo as CorrecaoBase["alvoTipo"], alvoId: String(r.alvo_id), data: String(r.data),
        registradoEm: String(r.registrado_em), motivo: oculta ? null : txt(r.motivo), autor: txt(r.autor),
        anterior: { campanhaId: oculta ? null : txt(r.ant_campanha_id), campanhaNome: oculta ? null : txt(r.ant_campanha_nome), origemCodigo: String(r.ant_origem) },
        nova: { campanhaId: oculta ? null : txt(r.nova_campanha_id), campanhaNome: oculta ? null : txt(r.nova_campanha_nome), origemCodigo: String(r.nova_origem) },
        anonimizada: oculta,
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

/**
 * Chave PÚBLICA de uma linha de origem sem campanha: opaca e estável dentro do tenant (hash curto do código, nunca o
 * código `P_...`), igual nos três canais e distinta por origem. FNV-1a de 64 bits em JavaScript puro (sem node:crypto:
 * a tela também importa este módulo), 12 dígitos hexadecimais.
 */
export function chaveOrigem(codigo: string) {
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(codigo)) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x100000001b3n);
  return `origem:${h.toString(16).padStart(16, "0").slice(0, 12)}`;
}

export type LinhaRef = { chave: string; tipo: TipoLinha; campanhaId: string | null; campanhaNome: string | null; comoConheceu: string | null };

/** Linha da oportunidade: atribuição registrada vence; "anterior à medição" só sem campanha e sem origem (decisão de 03/12/2026). */
export function linhaDaOportunidade(op: OportunidadeBase, medidoDesde: string | null): LinhaRef {
  // Só com início da medição E início da oportunidade conhecidos; sem primeiro contato não há medição (fica em não registrada).
  if (medidoDesde && op.inicioEm && op.inicioEm < medidoDesde && !op.campanhaId && !op.origemCodigo) return { chave: "anterior", tipo: "ANTERIOR_A_MEDICAO", campanhaId: null, campanhaNome: null, comoConheceu: op.origemCodigo };
  if (op.campanhaId) return { chave: `campanha:${op.campanhaId}`, tipo: "CAMPANHA", campanhaId: op.campanhaId, campanhaNome: op.campanhaNome, comoConheceu: op.origemCodigo };
  if (op.origemCodigo === ORIGEM_DESCONHECIDA) return { chave: "desconhecida", tipo: "DESCONHECIDA", campanhaId: null, campanhaNome: null, comoConheceu: ORIGEM_DESCONHECIDA };
  if (!op.origemCodigo) return { chave: "nao_registrada", tipo: "NAO_REGISTRADA", campanhaId: null, campanhaNome: null, comoConheceu: null };
  return { chave: chaveOrigem(op.origemCodigo), tipo: "ORIGEM", campanhaId: null, campanhaNome: null, comoConheceu: op.origemCodigo };
}

const FORCA: Record<NivelProposta, number> = { REGISTRADA: 3, IDENTIFICADA_NA_CONVERSA: 2, INFERIDA_PELA_ETAPA: 1 };

export type EvidenciaProposta = {
  /** Nível mais forte disponível até hoje. */
  nivel: NivelProposta;
  /** Primeira evidência DATADA até hoje (envio); null quando só inferida. */
  data: string | null;
  /** Nível da evidência que dá a data (o movimento conta por ela); null quando só inferida. */
  nivelDaData: NivelProposta | null;
};

/**
 * Evidência de proposta com corte de fatos futuros: só entra o que existe até `referencia` (hoje na leitura); nível e
 * primeira data são escolhidos DEPOIS do corte. A inferência é datada pelo marco/contrato que a sustenta, mas nunca dá
 * data de envio.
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
 * (tela mostra só "n de d"; o MCP recebe valor null com basePequena true): numerador e denominador seguem.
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
  pedidos: { unidade: "PEDIDO", valor: false, descricao: "Pedidos válidos registrados no período, inclusive pedidos diferentes da mesma pessoa." },
  pedidosBrutos: { unidade: "PEDIDO", valor: false, descricao: "Todos os pedidos registrados no período, inclusive os excluídos pela triagem." },
  contatos: { unidade: "PESSOA", valor: false, descricao: "Pessoas com pelo menos um pedido válido registrado no período. Cada uma está em exatamente um estado: assinaram, em aberto, arquivadas ou perdidas." },
  proposta: { unidade: "PESSOA", valor: false, descricao: "Pessoas com proposta enviada até hoje (evidência disponível até ela)." },
  propostaRegistrada: { unidade: "PESSOA", valor: false, descricao: "Proposta enviada: nível mais forte REGISTRADA." },
  propostaIdentificadaNaConversa: { unidade: "PESSOA", valor: false, descricao: "Proposta enviada: nível mais forte IDENTIFICADA_NA_CONVERSA." },
  propostaInferidaPelaEtapa: { unidade: "PESSOA", valor: false, descricao: "Proposta enviada: só INFERIDA_PELA_ETAPA (marco ou contrato registrado; sem data de envio)." },
  assinaram: { unidade: "PESSOA", valor: false, descricao: "Pessoas com contrato assinado até hoje (estado que vence os outros); outrasEmAberto diz quantas outras oportunidades dela seguem abertas." },
  cancelaram: { unidade: "PESSOA", valor: false, descricao: "Das que assinaram, pessoas com contrato cancelado até hoje." },
  arquivadas: { unidade: "PESSOA", valor: false, descricao: "Pessoas com contato arquivado válido, sem assinatura nem oportunidade ativa." },
  emAberto: { unidade: "PESSOA", valor: false, descricao: "Pessoas sem contrato assinado com ao menos uma oportunidade em aberto (quem assinou fica em assinaram, com outrasEmAberto)." },
  perdidas: { unidade: "PESSOA", valor: false, descricao: "Pessoas com todas as oportunidades perdidas, sem assinatura, oportunidade aberta ou contato arquivado." },
  contratos: { unidade: "CONTRATO", valor: true, descricao: "Contratos assinados da safra até hoje; valor contratado." },
  cancelamentos: { unidade: "CONTRATO", valor: true, descricao: "Contratos da safra cancelados até hoje; valor contratado." },
  recebidoLiquido: { unidade: "LANCAMENTO", valor: true, descricao: "Recebido − estornos − devoluções dos contratos da safra até hoje." },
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
  /** Contratos com lançamento no período (existência; não depende de os lançamentos individuais estarem carregados). */
  comMovimento: Set<string>;
  /** Sinais da pré-reserva por oportunidade (índice feito uma vez: nenhuma linha percorre todos os sinais). */
  sinaisDa: Map<string, SinalBase[]>;
  /** Hoje em São Paulo pelo relógio da leitura: a data de referência (fatos depois dela não entram). */
  hoje: string;
  /** min(fim pedido, hoje): último dia em que um fato é selecionado pelo período (fimDosFatos). */
  fim: string;
  /** Índice feito UMA vez por leitura e linha (`total` = todas): oportunidades elegíveis. */
  porLinha: Record<Leitura, Map<string, OportunidadeBase[]>>;
  safraValidaPorLinha: Map<string, OportunidadeBase[]>;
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
  const de = filtro.de;
  const referencia = referenciaDaLeitura(filtro);
  const fim = fimDosFatos(filtro);
  // Contratos com lançamento no período: da consulta de existência (carga sem lançamentos) ou dos lançamentos carregados.
  const comMovimento = new Set(base.contratosComMovimento ?? base.lancamentos.filter((l) => noPeriodo(l.em, de, fim)).map((l) => l.contratoId));
  // Movimento: só oportunidades com ALGUM fato no período (proposta datada, assinatura, cancelamento, lançamento ou sinal).
  // As linhas do movimento nascem desses fatos; nenhuma campanha histórica sem fato vira linha candidata.
  const temFatoNoPeriodo = (o: OportunidadeBase) => {
    const e = evidenciaProposta(o, referencia);
    if (e?.data && noPeriodo(e.data, de, fim)) return true;
    for (const c of contratosDa.get(o.id) ?? []) {
      if ((!c.importado && noPeriodo(c.assinadoEm, de, fim)) || noPeriodo(c.canceladoEm, de, fim)) return true;
      if (comMovimento.has(c.id)) return true;
    }
    return (sinaisDa.get(o.id) ?? []).some((s) => noPeriodo(s.em, de, fim));
  };
  for (const o of base.oportunidades) {
    const chave = linha.get(o.id)!.chave;
    // Safra: só quem teve contato no período. Movimento: só quem tem fato no período.
    if (noPeriodo(o.contatoEm, de, fim)) { pôr("SAFRA", chave, o); pôr("SAFRA", LINHA_TOTAL, o); }
    if (!o.excluidaPelaTriagem && temFatoNoPeriodo(o)) { pôr("MOVIMENTO", chave, o); pôr("MOVIMENTO", LINHA_TOTAL, o); }
  }
  return {
    base, filtro, pessoa: chavesDePessoa(base.oportunidades.filter((o) => !o.excluidaPelaTriagem)), linha, contratosDa, lancamentosDo, comMovimento, sinaisDa,
    hoje: referencia, fim, porLinha, oportunidade, itens: new Map(),
    safraValidaPorLinha: new Map([...porLinha.SAFRA].map(([chave, ops]) => [chave, ops.filter((o) => !o.excluidaPelaTriagem)])),
  };
}

const porData = (a: ItemDetalhe, b: ItemDetalhe) => (a.data ?? "").localeCompare(b.data ?? "") || a.id.localeCompare(b.id);
const itemContrato = (c: ContratoBase, data: string | null): ItemDetalhe =>
  ({ tipo: "CONTRATO", id: c.id, nome: c.nome, data, oportunidadeIds: [c.oportunidadeId], contratoId: c.id, ...(c.importado ? { importado: true as const } : {}), valorCentavos: c.valorCentavos });
const itemLancamento = (l: LancamentoBase, nome: string, oportunidadeId: string, sinal: 1 | -1): ItemDetalhe =>
  ({ tipo: "LANCAMENTO", id: l.id, nome, data: l.em, oportunidadeIds: [oportunidadeId], lancamento: l.tipo, contratoId: l.contratoId, valorCentavos: sinal * l.centavos });

function contratosAssinadosAte(ctx: Contexto, ops: OportunidadeBase[]) {
  return ops.flatMap((o) => (ctx.contratosDa.get(o.id) ?? []).filter((c) => !c.importado && ate(c.assinadoEm, ctx.hoje)));
}

type EstadoOportunidade = "ASSINOU" | "ABERTA" | "ARQUIVADA" | "PERDIDA";
/** Estado ATUAL de UMA oportunidade; a pessoa é avaliada depois (assinou > em aberto > arquivada > perdida). */
function estadoDa(ctx: Contexto, o: OportunidadeBase): EstadoOportunidade {
  if (contratosAssinadosAte(ctx, [o]).length > 0) return "ASSINOU";
  if (o.arquivada) return "ARQUIVADA";
  if (!o.perdida) return "ABERTA";
  // Estado atual: perda datada até hoje vale; perda SEM data (legado) também vale, sem data (limitação PERDA_SEM_DATA).
  return o.perdidaEm === null || o.perdidaEm <= ctx.hoje ? "PERDIDA" : "ABERTA";
}

function itensSafra(ctx: Contexto, ops: OportunidadeBase[], indicador: IndicadorSafra): ItemDetalhe[] {
  const ref = ctx.hoje;
  if (indicador === "pedidos" || indicador === "pedidosBrutos") {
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
    // Pessoa com alguma oportunidade ligada a cartão anonimizado: sai com o nome anonimizado (nunca o do cliente).
    const nome = (ordenadas.find((o) => o.anonimizado) ?? ordenadas[0]).nome;
    const item = (extra: Partial<ItemDetalhe> = {}): ItemDetalhe =>
      ({ tipo: "PESSOA", id: idPessoa, nome, data: ordenadas[0].contatoEm, oportunidadeIds: ordenadas.map((o) => o.id), ...extra });
    if (indicador === "contatos") { itens.push(item()); continue; }
    if (indicador.startsWith("proposta")) {
      // Evidência cortada em hoje ANTES de escolher nível e data; data do item = primeira evidência datada (null se só inferida).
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
    // Partição: cada oportunidade tem um estado; a pessoa fica em exatamente um (assinou > em aberto > arquivada > perdida).
    const estados = dela.map((o) => estadoDa(ctx, o));
    const abertas = estados.filter((e) => e === "ABERTA").length;
    const estado: EstadoOportunidade = estados.includes("ASSINOU") ? "ASSINOU" : abertas > 0 ? "ABERTA" : estados.includes("ARQUIVADA") ? "ARQUIVADA" : "PERDIDA";
    if (indicador === "arquivadas" && estado === "ARQUIVADA") itens.push(item());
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
  const { de } = ctx.filtro;
  const { fim } = ctx;
  const referencia = ctx.hoje;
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
  const porLinha = leitura === "SAFRA" && indicador !== "pedidosBrutos" ? ctx.safraValidaPorLinha : ctx.porLinha[leitura];
  const ops = porLinha.get(linha) ?? [];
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
export type Correcao = Omit<CorrecaoBase, "alvoId" | "id"> & { id: string };
export type Cabecalho = {
  filtros: { de: string; ate: string; unidadeId: string | null; referencia: string };
  /** Período pedido terminando depois de hoje: os fatos são selecionados só até `ate` (= hoje); null sem corte. */
  corteDeFatos: { ate: string; descricao: string } | null;
  lidoEm: string; versaoDefinicoes: string; universo: string; medidoDesde: string | null;
  /** Como os números são contados: estado atual dos registros (sem releitura histórica). */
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
  correcoesDepoisDoPeriodo: { quantidade: number; observacao: string; itens: Correcao[] };
};
export type DetalheConversao = Cabecalho & {
  /** `linhaRef`: tipo e nome da linha pedida (a chave opaca não diz qual é a campanha ou origem). */
  leitura: Leitura; indicador: string; linha: string; linhaRef: LinhaRef; unidade: Unidade; quantidade: number; valorCentavos?: ValorReais; semValor?: number; itens: ItemDetalhe[];
};

const corteDescricao = (fim: string) =>
  `O período pedido termina depois de hoje: os fatos (contatos, propostas, assinaturas, cancelamentos, lançamentos e sinais) foram selecionados só até ${fim.split("-").reverse().join("/")}.`;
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
  const anteriores = new Set(base.oportunidades.filter((o) => !o.excluidaPelaTriagem && ctx.linha.get(o.id)!.tipo === "ANTERIOR_A_MEDICAO").map((o) => o.id));
  const anterioresNoPeriodo = new Set([
    ...Object.keys(INDICADORES_SAFRA).flatMap((c) => itensComContexto(ctx, "SAFRA", c, "anterior")),
    ...Object.keys(INDICADORES_MOVIMENTO).flatMap((c) => itensComContexto(ctx, "MOVIMENTO", c, "anterior")),
  ].flatMap((i) => i.oportunidadeIds).filter((id) => anteriores.has(id)));
  // Os itens de lançamento do movimento dessa linha = as oportunidades com contrato com lançamento no período; vale também
  // quando os lançamentos individuais não foram carregados (rodada 4 do Astra, P3). O recebido líquido da safra não
  // acrescenta ninguém: toda oportunidade da safra já está em `pedidos`.
  for (const o of ctx.porLinha.MOVIMENTO.get("anterior") ?? [])
    if (anteriores.has(o.id) && (ctx.contratosDa.get(o.id) ?? []).some((c) => ctx.comMovimento.has(c.id))) anterioresNoPeriodo.add(o.id);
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
  const perdasSemData = (ctx.safraValidaPorLinha.get(LINHA_TOTAL) ?? []).filter((o) => o.perdida && o.perdidaEm === null).length;
  motivos.push({ codigo: "PERDA_SEM_DATA", quantidade: perdasSemData,
    descricao: "Oportunidades da safra perdidas sem data registrada (legado): contam como perdidas no estado atual, sem data da perda." });
  if (!base.medidoDesde) {
    motivos.push({ codigo: "SEM_PRIMEIRO_CONTATO", quantidade: null,
      descricao: "A empresa ainda não registrou nenhum contato visível: não há início de medição, e negociações sem origem ficam em \"origem não registrada\"." });
  }
  return {
    filtros: { de: filtro.de, ate: filtro.ate, unidadeId: filtro.unidadeId ?? null, referencia: ctx.hoje },
    corteDeFatos: ctx.fim < filtro.ate ? { ate: ctx.fim, descricao: corteDescricao(ctx.fim) } : null,
    lidoEm: (filtro.agora ?? new Date()).toISOString(), versaoDefinicoes: VERSAO_DEFINICOES, universo: UNIVERSO, medidoDesde: base.medidoDesde,
    notas: ctx.fim < filtro.ate ? [...NOTAS_DEFINICOES, corteDescricao(ctx.fim)] : [...NOTAS_DEFINICOES],
    permissoes: { valores: filtro.permissoes.valores },
    cobertura: { parcial: motivos.some((m) => m.quantidade === null || m.quantidade > 0), motivos },
  };
}

/**
 * Níveis de atribuição ligados à oportunidade (rodada 3, simplificação 1): a negociação, o contato vinculado e o cliente
 * quando há herança possível (primeira negociação dele). A trilha lista as correções desses níveis registradas depois do
 * fim do período; ela mostra as alterações, não reconstrói o crédito de cada data.
 */
function niveisDaOportunidade(o: OportunidadeBase): string[] {
  const alvos = new Set<string>();
  if (o.fechamentoId) alvos.add(`FECHAMENTO:${o.fechamentoId}`);
  if (o.contatoId) alvos.add(`CONTATO:${o.contatoId}`);
  if (o.tipo === "FECHAMENTO" && o.cadeia?.primeiraDoCliente && o.cadeia.clienteId) alvos.add(`CLIENTE:${o.cadeia.clienteId}`);
  if (o.atribuicaoAlvo) alvos.add(o.atribuicaoAlvo);
  return [...alvos];
}

export const OBSERVACAO_CORRECOES = "A lista mostra as correções de origem ou campanha registradas depois do fim do período em qualquer nível ligado às oportunidades lidas (negociação, contato vinculado e cliente quando há herança possível). Ela mostra as alterações, não reconstrói o crédito de cada data: os números usam a atribuição vigente hoje.";

/** Resumo puro (testado sem banco) a partir da base. */
export function montarResumoConversao(base: BaseConversao, filtro: FiltroConversao): ResumoConversao {
  validarFiltro(filtro);
  const ctx = contexto(base, filtro);
  const safra = bloco(ctx, "SAFRA", Object.keys(INDICADORES_SAFRA));
  const movimento = bloco(ctx, "MOVIMENTO", Object.keys(INDICADORES_MOVIMENTO));
  const lacuna = base.contratos.filter((c) => c.importado && ctx.oportunidade.has(c.oportunidadeId)).map((c) => itemContrato(c, null)).sort(porData);
  // A lacuna de atribuição pede correção apenas para as oportunidades da base válida.
  const presentes = new Set([safra, movimento].flatMap((b) => Object.keys(b.total.indicadores)
    .filter((c) => c !== "pedidosBrutos").flatMap((c) => itensComContexto(ctx, b.leitura, c, LINHA_TOTAL)).flatMap((i) => i.oportunidadeIds)));
  // A trilha de atribuição inclui a base bruta, com a mesma proteção dos dados anonimizados.
  const porAlvo = new Map<string, OportunidadeBase[]>();
  const historico = new Set([...presentes, ...(ctx.porLinha.SAFRA.get(LINHA_TOTAL) ?? []).map((o) => o.id)]);
  for (const id of historico) {
    const o = ctx.oportunidade.get(id)!;
    for (const a of niveisDaOportunidade(o)) { const l = porAlvo.get(a); if (l) l.push(o); else porAlvo.set(a, [o]); }
  }
  const correcoes: Correcao[] = base.correcoes.flatMap(({ alvoId, ...c }) => {
    const ligadas = c.data > ctx.fim ? porAlvo.get(`${c.alvoTipo}:${alvoId}`) ?? [] : [];
    if (ligadas.length === 0) return [];
    // A mesma regra de visibilidade: correção ligada a uma oportunidade de cartão anonimizado (inclusive a do cliente que
    // a negociação do cartão herda) sai sem motivo e sem campanha.
    // O corte vale também aqui (não só no SQL do carregamento): correção marcada anonimizada nunca sai com o texto.
    if (!c.anonimizada && !ligadas.some((o) => o.atribuicaoOculta)) return [c];
    return [{ ...c, motivo: null, anonimizada: true, anterior: { ...c.anterior, campanhaId: null, campanhaNome: null }, nova: { ...c.nova, campanhaId: null, campanhaNome: null } }];
  });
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
    correcoesDepoisDoPeriodo: { quantidade: correcoes.length, observacao: OBSERVACAO_CORRECOES, itens: correcoes },
  };
}

/**
 * Detalhe puro: a lista que reproduz exatamente o número do resumo (mesmos filtros e permissões). `linha` é a chave
 * PÚBLICA devolvida pelo resumo: validada contra as chaves que existem nesta leitura; fora do conjunto, erro genérico
 * sem ecoar o texto recebido.
 */
export function montarDetalheConversao(base: BaseConversao, filtro: FiltroConversao, pedido: { leitura: Leitura; indicador: string; linha: string }): DetalheConversao {
  validarFiltro(filtro);
  const ctx = contexto(base, filtro);
  if (pedido.leitura !== "SAFRA" && pedido.leitura !== "MOVIMENTO") throw new MarketingError("MARKETING_LEITURA_INVALIDA", "Leitura desconhecida.", 400);
  // Chave existente nesta leitura = em qualquer um dos dois blocos do mesmo período (o resumo lista a linha se ela aparece
  // na safra OU no movimento); no bloco em que ela não tem oportunidade, a lista é vazia (0), igual ao número do resumo.
  const opsDaLinha = [...(ctx.porLinha.SAFRA.get(pedido.linha) ?? []), ...(ctx.porLinha.MOVIMENTO.get(pedido.linha) ?? [])];
  if (pedido.linha !== LINHA_TOTAL && !opsDaLinha.length) throw new MarketingError("MARKETING_LINHA_INVALIDA", "Linha desconhecida.", 400);
  const { ind, itens } = indicador(ctx, pedido.leitura, pedido.indicador, pedido.linha);
  // A referência vem da leitura pedida, como no resumo (bloco): na mesma campanha, a primeira oportunidade da safra e a
  // do movimento podem ter origens diferentes, e o `comoConheceu` do detalhe tem de ser o da linha que o resumo mostrou.
  // Linha sem oportunidade na leitura pedida (lista vazia) não aparece no resumo dela: vale a da outra leitura.
  const opsDaLeitura = ctx.porLinha[pedido.leitura].get(pedido.linha) ?? [];
  const linhaRef: LinhaRef = pedido.linha === LINHA_TOTAL
    ? { chave: LINHA_TOTAL, tipo: "TOTAL", campanhaId: null, campanhaNome: null, comoConheceu: null }
    : ctx.linha.get((opsDaLeitura[0] ?? opsDaLinha[0]).id)!;
  return {
    ...cabecalho(base, filtro, ctx), leitura: pedido.leitura, indicador: pedido.indicador, linha: pedido.linha, linhaRef,
    unidade: ind.unidade, quantidade: ind.quantidade, valorCentavos: ind.valorCentavos, ...(ind.semValor !== undefined ? { semValor: ind.semValor } : {}),
    itens: itens.map((i) => (i.valorCentavos === undefined ? i : { ...i, valorCentavos: ocultar(i.valorCentavos, filtro.permissoes.valores) })),
  };
}

export async function resumoConversaoCampanha(tx: DbExecutor, filtro: FiltroConversao): Promise<ResumoConversao> {
  const f = comRelogio(filtro);
  return montarResumoConversao(await carregarBaseConversao(tx, f), f);
}

export async function detalheConversaoCampanha(tx: DbExecutor, filtro: FiltroConversao & { leitura: Leitura; indicador: string; linha: string }): Promise<DetalheConversao> {
  const f = comRelogio(filtro);
  return montarDetalheConversao(await carregarBaseConversao(tx, f, cargaDoDetalhe(f.leitura, f.indicador), { correcoes: false }), f, f);
}
