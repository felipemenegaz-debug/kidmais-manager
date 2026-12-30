import { createHash, randomBytes } from "node:crypto";
import type { DbExecutor } from "../../db/contracts.ts";
import { withTransacaoLeitura } from "../../db/postgres.ts";
import { consultarSessao } from "../../autenticacao/service.ts";
import { exigirGestaoNoTenant, executarNoTenantLeitura, type TenantComprovado, type TenantLido } from "../../saas/provar-tenant.ts";
import { travarConfiguracaoAgenda } from "../../agenda/trava-configuracao.ts";
import { saloesQueServemNoDestino } from "../../agenda/salao-festa.ts";
import { escopoEUnidadesDaEmpresa } from "../../disponibilidade/escopo.ts";
import { ehDonaDaConfigLegada } from "../../disponibilidade/config-legada.ts";
import {
  consultarDisponibilidadeData, DURACAO_PADRAO_MINUTOS, duracaoDoPacoteDaEmpresa, revalidarHorarioSelecionado,
} from "../../disponibilidade/services/availability.service.ts";
import { AvailabilityServiceError, isAvailabilityServiceError } from "../../disponibilidade/services/errors.ts";
import { buscarPacoteVigenteDaEmpresaPorCodigo } from "../../comercial/repositories/index.ts";
import { codigoDoPacoteDoPainel } from "../../comercial/pacotes-v1.ts";
import { obterContextoComercial, precificarAdicionais } from "../../comercial/services/pricing.service.ts";
import { PricingServiceError } from "../../comercial/services/errors.ts";
import { observacoesDasEscolhas } from "../../comercial/adicionais-escolhas.ts";
import { ITEM_DE_ESCOLHA_SQL } from "../../comercial/itens-de-escolha.ts";
import { lerRegrasPagamento, percentualDaForma, promocaoDaCondicao, REGRAS_LEGADAS, type PromocaoNaCondicao } from "../../comercial/regras-pagamento.ts";
import type { CondicaoPix } from "../../comercial/condicao-pagamento.ts";
import { recusaVencimentoUnico, sugerirParcelamentoPix } from "../../pagamentos/services/sugestao-pix.ts";
import { prazoQuitacaoDaEmpresa } from "../../pagamentos/pix/prazo-quitacao-leitura.ts";
import { avisoPrazoVencido, limiteQuitacaoPix } from "../../pagamentos/services/prazo-quitacao.ts";
import { PagamentoServiceError } from "../../pagamentos/services/errors.ts";
import { comporProposta, type Composicao } from "./composicao.ts";
import {
  conjuntoDaVersao, exigirOpcoes, gravarOpcoes, LETRAS, naOpcao, opcoesDaProposta, opcoesInstaladas, soltarOpcoesDoRascunho, type LinhaOpcao,
} from "./conjunto.ts";
import { PropostaError } from "./erros.ts";
import { situacaoPosConclusao, type EstadoPosConclusao } from "./situacao-pos-conclusao.ts";
import {
  cancelarSchema, daDataSchema, FILTRO_PRINCIPAL, entradaConjuntoSchema, entradaPropostaSchema, listarSchema, novoLinkSchema, prepararConjuntoSchema,
  prepararSchema, publicarConjuntoSchema, publicarSchema, salvarConjuntoSchema, salvarRascunhoSchema, temOpcoes,
  type EntradaConjunto, type EntradaProposta, type EstadoEsperado, type FiltrosLista,
} from "./esquemas.ts";

/**
 * Fechamento negociado por link — serviço do PAINEL (plano "Fechamento negociado por link 20261204", Etapa 2).
 * Fora daqui: link público, página da cliente, conclusão, fechamento negociado, snapshot do contrato.
 *
 * Toda escrita roda no tenant comprovado (withTenantTransaction: empresa FOR UPDATE), depois a configuração da agenda
 * COMPARTILHADA (`travarConfiguracaoAgenda`, linha JA_TRAVADA) e só então a proposta FOR UPDATE. A prévia roda na
 * transação de leitura (REPEATABLE READ READ ONLY), sem trava, no molde de previaFechamentoAdministrativo.
 * Papéis: Equipe (ADMINISTRATIVO) prepara e salva rascunho; publicar, revisar, gerar novo link e cancelar publicada exigem
 * Gestão (`exigirGestaoNoTenant`). A proposta não ocupa a agenda: a disponibilidade FÍSICA é conferida no instante
 * (sem trava de data), e as regras comerciais de pacote, dia, período e mínimo NÃO são consultadas (F-1, F-3).
 */
export type ContextoProposta = { requestId: string | null; userAgent: string | null };
type Tenant = TenantComprovado | TenantLido;

const FORMATO_CONTEUDO = 1;
const ORIGEM_AUDITORIA = "PROPOSTA_FECHAMENTO";
export const HORARIO_INDISPONIVEL = new Set(["HORARIO_NAO_DISPONIVEL", "SEM_SALAO_PARA_CONVIDADOS"]);

// ---------------------------------------------------------------------------------------------------------------------
// Utilidades

export function sha256Hex(texto: string) {
  return createHash("sha256").update(texto, "utf8").digest("hex");
}

/** JSON com chaves ordenadas e sem `undefined`: o mesmo valor dá sempre o mesmo texto (resumo e hash). */
export function serializacaoEstavel(valor: unknown): string {
  const normalizar = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : normalizar(x)));
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.keys(v as Record<string, unknown>).sort()
        .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
        .map((k) => [k, normalizar((v as Record<string, unknown>)[k])]));
    }
    return v;
  };
  return JSON.stringify(normalizar(valor));
}

/**
 * Etapa 5 r3 (Astra r2 P1): assinatura das condições RESOLVIDAS que a Gestão conferiu na prévia e que a gravação congela:
 * horário, unidade, salão efetivo, pacote, convidados, cobrança, composição em centavos, forma com percentual e condição
 * Pix, adicionais (identidade, preço unitário e total) e referência estrutural. Calculada só pelo servidor, com o mesmo
 * `serializacaoEstavel` do hash da versão; o conteúdo resolvido não depende do relógio (a validade vem da entrada).
 */
export function assinaturaCondicoes(c: ConteudoProposta): string {
  return sha256Hex(serializacaoEstavel({
    horario: { data: c.data, inicio: c.inicio, fim: c.fim, configuracaoId: c.configuracaoId, periodoNome: c.periodoNome, ajusteMinutos: c.ajusteMinutos },
    unidade: c.unidade?.id ?? null,
    salao: c.salao?.id ?? null,
    pacote: c.pacote.id,
    convidados: c.convidados,
    cobranca: c.cobranca,
    composicao: c.composicao,
    pagamento: c.pagamento,
    adicionais: c.adicionais.map((a) => ({ adicionalId: a.adicionalId, precoAdicionalId: a.precoAdicionalId, quantidade: a.quantidade,
      quantidadeCobrada: a.quantidadeCobrada, valorUnitarioCentavos: a.valorUnitarioCentavos, valorTotalCentavos: a.valorTotalCentavos })),
    referenciaEstrutural: c.referenciaEstrutural,
  }));
}

/**
 * Gravação presa à prévia (r3): as condições recalculadas sob as travas precisam ter a assinatura que a tela conferiu.
 * Diferente = 409 CONDICOES_MUDARAM com a prévia nova (para a tela mostrar e pedir nova confirmação), antes de qualquer
 * escrita. O aviso do prazo do Pix vai junto na prévia nova, fora do conteúdo e da assinatura.
 */
export function conferirAssinaturaCondicoes(conteudo: ConteudoProposta, conferida: string, avisoPrazoPix: string | null) {
  const atual = assinaturaCondicoes(conteudo);
  if (atual === conferida) return;
  recusar("CONDICOES_MUDARAM", "As condições mudaram desde a prévia. Confira os valores novos e confirme de novo.", 409,
    { previa: { horario: { situacao: "LIVRE", mensagem: null }, conteudo, assinaturaCondicoes: atual, avisoPrazoPix } });
}

const centavosDe = (reais: number | string) => Math.round(Number(reais) * 100);
const reaisTexto = (centavos: number) => (centavos / 100).toFixed(2);

function recusar(codigo: string, mensagem: string, status = 409, detalhes: Record<string, unknown> | null = null): never {
  throw new PropostaError(codigo, mensagem, status, detalhes);
}

/** Sem a 151: 503 NAO_INSTALADO, antes de qualquer outra leitura. */
export async function exigirPropostasInstaladas(tx: DbExecutor) {
  const r = await tx.query<{ ok: boolean }>(
    `SELECT to_regclass('public.propostas_fechamento') IS NOT NULL
        AND to_regclass('public.proposta_fechamento_versoes') IS NOT NULL
        AND to_regclass('public.proposta_fechamento_versao_adicionais') IS NOT NULL
        AND to_regclass('public.proposta_fechamento_versao_buffet') IS NOT NULL AS ok`,
  );
  if (r.rows[0]?.ok !== true) recusar("NAO_INSTALADO", "O fechamento negociado ainda não está instalado.", 503);
}

export async function auditar(tx: DbExecutor, tenant: TenantComprovado, ctx: ContextoProposta, acao: string, propostaId: string,
  antes: Record<string, unknown> | null, depois: Record<string, unknown> | null, justificativa: string | null = null) {
  // Nunca o token nem o hash dele. A empresa entra nos dois lados (molde auditarMutacaoComercial).
  await tx.query(
    `INSERT INTO auditoria (ator_tipo, usuario_id, acao, entidade_tipo, entidade_id, dados_antes, dados_depois, justificativa, origem, request_id, user_agent)
     VALUES ('USUARIO', $1::uuid, $2, 'PROPOSTA_FECHAMENTO', $3::uuid, $4::jsonb, $5::jsonb, $6, $7, $8, $9)`,
    [tenant.usuarioId, acao, propostaId,
      antes ? JSON.stringify({ empresaId: tenant.empresaComprovada, ...antes }) : null,
      depois ? JSON.stringify({ empresaId: tenant.empresaComprovada, ...depois }) : null,
      justificativa, ORIGEM_AUDITORIA, ctx.requestId, ctx.userAgent],
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Conteúdo congelado (formato 1)

export type AdicionalCongelado = {
  adicionalId: string; codigo: string; nome: string; unidadeCobranca: string; precoAdicionalId: string;
  quantidade: number; quantidadeCobrada: number; valorUnitarioCentavos: number; valorTotalCentavos: number;
  escolhas: string[]; observacao: string | null;
};
export type OpcaoBuffetCongelada = { chave: string; itemId: string; itemNome: string };
export type CategoriaBuffetCongelada = {
  categoriaId: string; codigo: string; nome: string; modo: string; escolhasMin: number; escolhasMax: number; opcoes: OpcaoBuffetCongelada[];
};
export type ConteudoProposta = {
  formato: 1;
  nomeReferencia: string;
  unidade: { id: string; nome: string } | null;
  data: string; inicio: string; fim: string; configuracaoId: string; periodoNome: string | null; ajusteMinutos: number;
  salao: { id: string; nome: string } | null;
  /** descricao/duracaoMinutos congelados na publicação (Etapa 4, P2-2); versões publicadas antes não os têm (ausentes). */
  pacote: { id: string; codigo: string; nome: string; convidadosMaximos: number | null; descricao?: string | null; duracaoMinutos?: number | null };
  convidados: { reais: number; minimoFaturavel: number; faturados: number };
  cobranca: { modo: "POR_CONVIDADO" | "VALOR_FECHADO"; centavos: number };
  composicao: Composicao;
  adicionais: AdicionalCongelado[];
  pacoteComposicao: {
    inclusos: Array<{ adicionalId: string; codigo: string; nome: string }>;
    buffet: CategoriaBuffetCongelada[];
    itensEspecificos: Array<{ itemId: string; categoriaId: string | null; codigo: string; nome: string }>;
  };
  /**
   * `promocao` (153, Astra r1 P2-2): a promoção que definiu o percentual na publicação, congelada com ele; o aceite a copia
   * para a condição. Ausente fora de promoção e em toda versão anterior (o hash da versão publicada não muda).
   */
  pagamento: { forma: string; descontoPercentual: number; condicaoPix: CondicaoPix | null; promocao?: PromocaoNaCondicao };
  referenciaEstrutural: ReferenciaEstrutural;
  validaAte: string;
};

/**
 * Referência estrutural congelada (F-1; R1 P1-1 e P2-1): a tabela e a linha de preço de pacote da tabela vigente, só como
 * REFERÊNCIA (o preço cobrado é o negociado, em `cobranca`). `categoriaHorario` é a categoria do HORÁRIO da festa
 * (obrigatória); `categoriaLinha`, a da linha escolhida. Os ids são revalidados na conclusão; os demais campos mostram
 * a referência como estava na publicação, mesmo que o catálogo mude depois.
 */
export type ReferenciaEstrutural = {
  tabelaPrecoId: string; tabelaCodigo: string; tabelaNome: string;
  precoPacoteId: string; tipoCalculo: string; convidadosMin: number; convidadosMax: number | null;
  categoriaLinha: string; valorLinhaCentavos: number;
  categoriaHorario: string;
};

export type Resolvido = {
  conteudo: ConteudoProposta;
  estabelecimentoId: string | null;
  pacoteId: string;
  tabelaPrecoId: string;
  precoPacoteId: string;
  /** D-BX-5: o prazo de quitação já passou hoje e o limite do Pix parcelado voltou a ser o dia da festa. */
  avisoPrazoPix: string | null;
  validaAte: string;
  motivo: string;
};

/** Chave estável da opção de buffet na versão (R4-3): deriva do par categoria/item, não do nome. */
export function chaveOpcaoBuffet(categoriaId: string, itemId: string) {
  return `b${sha256Hex(`${categoriaId}:${itemId}`).slice(0, 20)}`;
}

async function composicaoDoPacote(tx: DbExecutor, pacoteId: string, empresaId: string): Promise<ConteudoProposta["pacoteComposicao"]> {
  const inclusos = await tx.query<{ id: string; codigo: string; nome: string }>(
    `SELECT a.id::text AS id, a.codigo, a.nome
       FROM pacote_adicionais pa JOIN adicionais a ON a.id = pa.adicional_id
      WHERE pa.pacote_id = $1::uuid AND pa.ativo AND pa.modalidade = 'INCLUSO' AND a.ativo
      ORDER BY a.ordem_exibicao, a.codigo`, [pacoteId]);
  // A 151 exige a 078: categorias e itens são sempre da empresa do pacote (a empresa comprovada).
  const buffet = await tx.query<{ categoria_id: string; codigo: string; nome: string; modo: string; min: number; max: number; item_id: string | null; item_nome: string | null }>(
    `SELECT c.id::text AS categoria_id, c.codigo, c.nome, r.modo_itens AS modo, r.escolhas_min AS min, r.escolhas_max AS max,
            i.id::text AS item_id, i.nome AS item_nome
       FROM pacote_buffet_categorias r
       JOIN pacotes p ON p.id = r.pacote_id AND p.empresa_id = $2::uuid
       JOIN buffet_categorias c ON c.id = r.categoria_id AND c.ativo AND c.empresa_id = p.empresa_id
       LEFT JOIN buffet_itens i ON i.categoria_id = c.id AND i.ativo AND i.empresa_id = p.empresa_id AND ${ITEM_DE_ESCOLHA_SQL}
      WHERE r.pacote_id = $1::uuid AND r.ativo
      ORDER BY c.ordem_exibicao, c.codigo, i.nome, i.id`, [pacoteId, empresaId]);
  const categorias = new Map<string, CategoriaBuffetCongelada>();
  for (const l of buffet.rows) {
    let c = categorias.get(l.categoria_id);
    if (!c) {
      c = { categoriaId: l.categoria_id, codigo: l.codigo, nome: l.nome, modo: l.modo, escolhasMin: Number(l.min), escolhasMax: Number(l.max), opcoes: [] };
      categorias.set(l.categoria_id, c);
    }
    if (l.item_id && l.item_nome) c.opcoes.push({ chave: chaveOpcaoBuffet(l.categoria_id, l.item_id), itemId: l.item_id, itemNome: l.item_nome });
  }
  const temEspecificos = (await tx.query<{ ok: boolean }>(`SELECT to_regclass('public.pacote_itens_especificos') IS NOT NULL AS ok`)).rows[0]?.ok === true;
  const especificos = temEspecificos ? (await tx.query<{ id: string; categoria_id: string | null; codigo: string; nome: string }>(
    `SELECT i.id::text AS id, i.categoria_id::text AS categoria_id, i.codigo, i.nome
       FROM pacote_itens_especificos e JOIN buffet_itens i ON i.id = e.item_id
      WHERE e.pacote_id = $1::uuid ORDER BY i.nome, i.codigo`, [pacoteId])).rows : [];
  return {
    inclusos: inclusos.rows.map((r) => ({ adicionalId: r.id, codigo: r.codigo, nome: r.nome })),
    buffet: [...categorias.values()],
    itensEspecificos: especificos.map((r) => ({ itemId: r.id, categoriaId: r.categoria_id, codigo: r.codigo, nome: r.nome })),
  };
}

/**
 * Condição de Pix parcelado contra o valor do contrato (R1 P2-4), pela regra do financeiro (sem duplicá-la): a mesma
 * `sugerirParcelamentoPix` que monta o plano depois da assinatura, com a data civil de hoje (Brasília) como referência
 * e o prazo de quitação que o contrato novo receberia agora (D-BX-5). Pedido com contrato não aceita revisão da proposta
 * (situacao-pos-conclusao), então aqui nunca há versão de contrato a herdar.
 */
function conferirCondicaoPix(condicao: CondicaoPix, valorContratoCentavos: number, dataFesta: string, hoje: string, prazoDias: number | null) {
  let sugestao: ReturnType<typeof sugerirParcelamentoPix>;
  try {
    sugestao = sugerirParcelamentoPix(valorContratoCentavos / 100, dataFesta, hoje, {
      entrada: condicao.entradaCentavos === null ? null : condicao.entradaCentavos / 100,
      valorParcela: condicao.parcelaCentavos === null ? null : condicao.parcelaCentavos / 100,
      quantidadeParcelas: condicao.quantidadeParcelas,
    }, prazoDias);
  } catch (erro) {
    if (erro instanceof PagamentoServiceError) recusar("CONDICAO_PIX_INVALIDA", erro.message, 409, { valorContratoCentavos });
    throw erro;
  }
  if (sugestao.contraproposta) {
    recusar("CONDICAO_PIX_INVALIDA", sugestao.motivo ?? "A condição do Pix parcelado não cabe no valor do contrato.", 409,
      { valorContratoCentavos, quantidadeMaxima: sugestao.quantidadeMaxima });
  }
  // Entrada igual ao total, sem saldo, segue aceita na proposta (decisão da R1); aqui só o saldo sem entrada em uma data.
  const unico = sugestao.saldoParcelado > 0 ? recusaVencimentoUnico(sugestao) : null;
  if (unico) recusar("CONDICAO_PIX_INVALIDA", unico, 409, { valorContratoCentavos, quantidadeMaxima: sugestao.quantidadeMaxima });
}

/**
 * Resolve e valida a entrada contra a empresa comprovada: unidade, pacote, horário (físico), salão, adicionais (vínculo
 * EXTRA e tabela comum), referência estrutural, composição do pacote, conta e validade. Não grava nada.
 */
/**
 * Etapa 5: `fisicoMantido` (só a revisão da proposta CONCLUIDA, quando data, horário, período, ajuste, salão, pacote e
 * convidados NÃO mudam) pula a revalidação física e a escolha do salão e reaproveita o período e o salão da vigente.
 * Ausente (todos os chamadores das etapas 2 e 3): comportamento de sempre.
 */
export type FisicoMantido = { periodoNome: string | null; salao: { id: string; nome: string } | null };

/** Etapa 5 r2: id do pacote vigente da empresa para o código da tela (a mesma tradução de resolverProposta), ou null. */
export async function pacoteIdDaEntrada(tx: DbExecutor, empresaId: string, pacoteTela: string): Promise<string | null> {
  const dona = await ehDonaDaConfigLegada(tx, empresaId);
  const codigo = codigoDoPacoteDoPainel(pacoteTela, dona);
  return codigo ? (await buscarPacoteVigenteDaEmpresaPorCodigo(empresaId, codigo, tx))?.id ?? null : null;
}
export async function resolverProposta(tx: DbExecutor, empresaId: string, entrada: EntradaProposta, fisicoMantido: FisicoMantido | null = null): Promise<Resolvido> {
  // Unidade (R4-2): a decidida pela regra da agenda da empresa; com mais de uma, a escolha é obrigatória.
  const unidades = await escopoEUnidadesDaEmpresa(tx, empresaId, entrada.unidadeId, { exigirUnidade: true });
  const estabelecimentoId = unidades.escopo.estabelecimentoId;
  const unidade = estabelecimentoId
    ? { id: estabelecimentoId, nome: unidades.unidades.find((u) => u.id === estabelecimentoId)?.nome
        ?? (unidades.principalId === estabelecimentoId ? unidades.principalNome : null) ?? "Unidade" }
    : null;

  // Pacote vigente da empresa comprovada (mesma tradução da tela do fechamento do painel).
  const dona = await ehDonaDaConfigLegada(tx, empresaId);
  const codigo = codigoDoPacoteDoPainel(entrada.pacote, dona);
  const pacote = codigo ? await buscarPacoteVigenteDaEmpresaPorCodigo(empresaId, codigo, tx) : null;
  if (!codigo || !pacote) recusar("PACOTE_INVALIDO", "Pacote não disponível nesta empresa.", 404);
  if (pacote.convidadosMaximos !== null && entrada.convidados > pacote.convidadosMaximos) {
    recusar("CONVIDADOS_ACIMA_DO_PACOTE", `O pacote ${pacote.nome} comporta até ${pacote.convidadosMaximos} convidados.`, 409,
      { convidadosMaximos: pacote.convidadosMaximos });
  }

  // Disponibilidade FÍSICA do horário na unidade, com os convidados reais (capacidade do salão).
  const horario = fisicoMantido ? { periodo: { nome: fisicoMantido.periodoNome } } : await revalidarHorarioSelecionado({
    data: entrada.data, configuracaoId: entrada.configuracaoId, inicio: entrada.inicio, fim: entrada.fim,
    ajusteMinutos: entrada.ajusteMinutos, pacoteCodigo: codigo, incluirCombinados: true, convidados: entrada.convidados,
  }, tx, unidades.escopo);

  // Salão (R2-13): só no escopo POR_SALAO; o pedido precisa servir; sem pedido, o primeiro que serve.
  const servem = fisicoMantido ? null : await saloesQueServemNoDestino(tx, {
    data: entrada.data, inicio: entrada.inicio, fim: entrada.fim, configuracaoId: entrada.configuracaoId, pacoteId: pacote.id,
    empresaId, estabelecimentoId, convidados: entrada.convidados,
  }, entrada.salaoId ?? null);
  let salao: { id: string; nome: string } | null = null;
  if (fisicoMantido) {
    salao = fisicoMantido.salao;
  } else if (servem === null) {
    if (entrada.salaoId) recusar("SALAO_NAO_SE_APLICA", "Esta unidade não escolhe salão por festa.", 409);
  } else if (servem.length === 0) {
    if (entrada.salaoId) recusar("SALAO_NAO_SERVE", "O salão escolhido não serve a este horário e a estes convidados.", 409);
    recusar("SEM_SALAO_PARA_CONVIDADOS", `Nenhum salão livre neste horário comporta ${entrada.convidados} convidados.`, 409);
  } else {
    salao = { id: servem[0].id, nome: servem[0].nome };
  }

  // Adicionais (R3-5): o caminho de preço do repositório (tabela vigente da empresa na data), vínculo EXTRA ao pacote.
  const precificados = await precificarAdicionais({
    data: entrada.data, convidados: entrada.convidados, empresaId,
    itens: entrada.adicionais.map((a) => ({ codigo: a.codigo, quantidade: a.quantidade })),
  }, tx);
  if (entrada.adicionais.length) {
    const vinculados = new Set((await tx.query<{ codigo: string }>(
      `SELECT a.codigo FROM pacote_adicionais pa JOIN adicionais a ON a.id = pa.adicional_id
        WHERE pa.pacote_id = $1::uuid AND pa.ativo AND pa.modalidade = 'EXTRA' AND a.ativo AND a.codigo = ANY($2::text[])`,
      [pacote.id, entrada.adicionais.map((a) => a.codigo)])).rows.map((r) => r.codigo));
    const fora = entrada.adicionais.map((a) => a.codigo).filter((c) => !vinculados.has(c));
    if (fora.length) recusar("ADICIONAL_NAO_VINCULADO", "Adicional não oferecido como extra neste pacote.", 409, { codigos: fora });
  }
  const observacoes = await observacoesDasEscolhas(tx, precificados.itens, entrada.adicionais);
  const tabelaPrecoId = precificados.tabelaPreco.id;

  // Referência estrutural (F-1): linha REAL do mesmo pacote na tabela vigente; a categoria do horário só ordena.
  // A categoria do horário é obrigatória (R1 P1-1): sem regra de categoria para o horário, a proposta é recusada, como
  // no fechamento comum (o contrato herda a categoria).
  let categoriaHorario: string;
  try {
    categoriaHorario = (await obterContextoComercial({ data: entrada.data, configuracaoAgendaId: entrada.configuracaoId, empresaId, tabelaPrecoId }, tx)).categoriaHorario;
  } catch (erro) {
    if (erro instanceof PricingServiceError && erro.code === "CATEGORIA_HORARIO_NAO_CONFIGURADA") {
      recusar("CATEGORIA_HORARIO_NAO_CONFIGURADA", erro.message, 409);
    }
    throw erro;
  }
  // Metadados da linha congelados como REFERÊNCIA (R1 P2-1), separados do preço negociado; os ids são revalidados na conclusão.
  const referencia = (await tx.query<{ id: string; tabela_codigo: string; tabela_nome: string; tipo_calculo: string;
    convidados_min: number; convidados_max: number | null; categoria_horario: string; valor: string }>(
    `SELECT pp.id::text AS id, t.codigo AS tabela_codigo, t.nome AS tabela_nome, pp.tipo_calculo,
            pp.convidados_min, pp.convidados_max, pp.categoria_horario, pp.valor::text AS valor
       FROM precos_pacote pp JOIN tabelas_preco t ON t.id = pp.tabela_preco_id
      WHERE pp.tabela_preco_id = $1::uuid AND pp.pacote_id = $2::uuid
      ORDER BY (pp.categoria_horario = $3) DESC NULLS LAST,
               (pp.convidados_min <= $4 AND (pp.convidados_max IS NULL OR pp.convidados_max >= $4)) DESC,
               pp.ativo DESC, pp.convidados_min, pp.id
      LIMIT 1`, [tabelaPrecoId, pacote.id, categoriaHorario, entrada.convidados])).rows[0];
  if (!referencia) {
    recusar("PACOTE_SEM_LINHA_NA_TABELA", `O pacote ${pacote.nome} não tem nenhuma linha na tabela de preço vigente nesta data. Cadastre o pacote na tabela antes de publicar.`, 409,
      { tabelaPrecoId });
  }
  const referenciaEstrutural: ReferenciaEstrutural = {
    tabelaPrecoId, tabelaCodigo: referencia.tabela_codigo, tabelaNome: referencia.tabela_nome,
    precoPacoteId: referencia.id, tipoCalculo: referencia.tipo_calculo,
    convidadosMin: Number(referencia.convidados_min),
    convidadosMax: referencia.convidados_max === null ? null : Number(referencia.convidados_max),
    categoriaLinha: referencia.categoria_horario, valorLinhaCentavos: centavosDe(referencia.valor),
    categoriaHorario,
  };

  const adicionais: AdicionalCongelado[] = precificados.itens.map((item) => {
    const pedido = entrada.adicionais.find((a) => a.codigo === item.codigo)!;
    const unitario = centavosDe(item.valorUnitarioAplicado);
    const total = centavosDe(item.valorTotal);
    return {
      adicionalId: item.adicionalId, codigo: item.codigo, nome: item.nome, unidadeCobranca: item.unidadeCobranca,
      precoAdicionalId: item.precoRegraId, quantidade: item.quantidade,
      quantidadeCobrada: item.unidadeCobranca === "CONVIDADO" ? entrada.convidados * item.quantidade : item.quantidade,
      valorUnitarioCentavos: unitario, valorTotalCentavos: total,
      escolhas: [...new Set(pedido.escolhas ?? [])], observacao: observacoes.get(item.adicionalId) ?? null,
    };
  });

  // Conta: desconto só da forma de pagamento, com o percentual da regra da empresa NESTE momento (congelado na versão).
  const regras = (await lerRegrasPagamento(tx, empresaId)) ?? REGRAS_LEGADAS;
  const descontoPercentual = percentualDaForma(regras, entrada.formaPagamento);
  const promocao = promocaoDaCondicao(regras);
  const composicao = comporProposta({
    convidados: entrada.convidados, minimoFaturavel: entrada.minimoFaturavel, cobranca: entrada.cobranca,
    adicionaisCentavos: adicionais.map((a) => a.valorTotalCentavos), forma: entrada.formaPagamento, descontoPercentual,
  });
  const condicaoPix = entrada.formaPagamento === "PIX_PARCELADO" && entrada.condicaoPix
    && (entrada.condicaoPix.entradaCentavos !== null || entrada.condicaoPix.parcelaCentavos !== null || entrada.condicaoPix.quantidadeParcelas !== null)
    ? { ...entrada.condicaoPix } : null;

  // Validade: no futuro e antes do início da festa (horário de Brasília). `hoje` é a data civil de Brasília (Pix).
  // R2 P2-3: a validade futura e o dia civil saem do MESMO instante corrente (`clock_timestamp()`, lido uma vez),
  // depois das travas da prova do tenant; nunca do início da transação (`now()`), que pode ter ficado para trás na espera.
  // A comparação com o início do evento não depende do relógio; a publicação ainda confere de novo logo antes de gravar.
  const validade = (await tx.query<{ futura: boolean; antes: boolean; normal: string; hoje: string }>(
    `WITH agora AS (SELECT clock_timestamp() AS t)
     SELECT $1::timestamptz > agora.t AS futura,
            $1::timestamptz < (($2::date + $3::time) AT TIME ZONE 'America/Sao_Paulo') AS antes,
            to_char($1::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS normal,
            to_char((agora.t AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS hoje
       FROM agora`,
    [entrada.validaAte, entrada.data, entrada.inicio])).rows[0];
  if (!validade.futura) recusar("VALIDADE_NO_PASSADO", "A validade da proposta precisa estar no futuro.", 400);
  if (!validade.antes) recusar("VALIDADE_APOS_EVENTO", "A validade da proposta precisa terminar antes do início da festa.", 400);

  // Condição do Pix parcelado (R1 P2-4): conferida contra o valor do CONTRATO (já com o desconto da forma) pela mesma
  // regra do financeiro (`sugerirParcelamentoPix`): entrada acima do total ou condição que viraria contraproposta = 409.
  const prazoDias = entrada.formaPagamento === "PIX_PARCELADO" ? await prazoQuitacaoDaEmpresa(tx, empresaId) : null;
  if (condicaoPix) conferirCondicaoPix(condicaoPix, composicao.valorContratoCentavos, entrada.data, validade.hoje, prazoDias);
  // Aviso só para a equipe, fora do conteúdo congelado (a cliente não vê e a assinatura das condições não muda).
  const avisoPrazoPix = avisoPrazoVencido(limiteQuitacaoPix(entrada.data, validade.hoje, prazoDias));

  // Composição do pacote (R1 P2-2): categoria com menos opções distintas que o mínimo de escolhas não publica.
  const pacoteComposicao = await composicaoDoPacote(tx, pacote.id, empresaId);
  for (const categoria of pacoteComposicao.buffet) {
    const distintas = new Set(categoria.opcoes.map((o) => o.itemId)).size;
    if (distintas < categoria.escolhasMin) {
      recusar("BUFFET_SEM_OPCOES_SUFICIENTES",
        `A categoria ${categoria.nome} do buffet pede ${categoria.escolhasMin} escolha(s), mas tem ${distintas} opção(ões) ativa(s). Ajuste o cardápio antes de continuar.`,
        409, { categoriaId: categoria.categoriaId, categoria: categoria.nome, escolhasMin: categoria.escolhasMin, opcoes: distintas });
    }
  }

  const conteudo: ConteudoProposta = {
    formato: FORMATO_CONTEUDO,
    nomeReferencia: entrada.nomeReferencia,
    unidade,
    data: entrada.data, inicio: entrada.inicio, fim: entrada.fim, configuracaoId: entrada.configuracaoId,
    periodoNome: horario.periodo.nome ?? null, ajusteMinutos: entrada.ajusteMinutos,
    salao,
    pacote: { id: pacote.id, codigo: pacote.codigo, nome: pacote.nome, convidadosMaximos: pacote.convidadosMaximos,
      descricao: pacote.descricao ?? null, duracaoMinutos: pacote.duracaoMinutos ?? null },
    convidados: { reais: entrada.convidados, minimoFaturavel: entrada.minimoFaturavel, faturados: composicao.faturados },
    cobranca: entrada.cobranca.modo === "POR_CONVIDADO"
      ? { modo: "POR_CONVIDADO", centavos: entrada.cobranca.valorPorConvidadoCentavos }
      : { modo: "VALOR_FECHADO", centavos: entrada.cobranca.valorCentavos },
    composicao,
    adicionais,
    pacoteComposicao,
    pagamento: { forma: entrada.formaPagamento, descontoPercentual, condicaoPix, ...(promocao ? { promocao } : {}) },
    referenciaEstrutural,
    validaAte: validade.normal,
  };
  return { conteudo, estabelecimentoId, pacoteId: pacote.id, tabelaPrecoId, precoPacoteId: referencia.id, avisoPrazoPix, validaAte: validade.normal, motivo: entrada.motivoInterno };
}

// ---------------------------------------------------------------------------------------------------------------------
// Orçamento com opções (186): resolve cada opção pelo MESMO `resolverProposta` da proposta de um pacote

/** Opção resolvida: `entrada` já no formato da proposta de um pacote (com o término calculado). `nome` null = um pacote só. */
type Parte = { nome: string | null; recomendada: boolean; entrada: EntradaProposta; r: Resolvido };

/**
 * Assinatura das condições do conjunto: uma por opção, em sequência (64 caracteres cada), com o nome, a recomendada e TODO o
 * conteúdo que será congelado e mostrado à família, inclusive os inclusos e o cardápio do pacote. Ficam separadas para a
 * publicação dizer qual opção mudou. A de um pacote só continua a de sempre.
 */
function assinaturaDasPartes(partes: Parte[]): string {
  if (partes.length === 1) return assinaturaCondicoes(partes[0].r.conteudo);
  return partes.map((p) => sha256Hex(serializacaoEstavel({ nome: p.nome, recomendada: p.recomendada, conteudo: p.r.conteudo }))).join("");
}

/** Publicação do conjunto presa à prévia: diferença = 409 com a prévia nova e as opções que mudaram, antes de gravar (regra 9). */
function conferirAssinaturaDasPartes(partes: Parte[], conferida: string) {
  const atual = assinaturaDasPartes(partes);
  if (atual === conferida) return;
  // Por posição: a opção acrescentada depois da prévia também aparece; a retirada não tem mais nome, só a letra.
  const mudaram = partes.flatMap((_, i) => atual.slice(i * 64, i * 64 + 64) === conferida.slice(i * 64, i * 64 + 64) ? [] : [i]);
  const quais = mudaram.map((i) => `${LETRAS[i]}, ${partes[i].nome}`);
  const retiradas = LETRAS.slice(partes.length, conferida.length / 64);
  const frases = [
    ...(quais.length ? [`${quais.length === 1 ? "Opção" : "Opções"} ${quais.join("; ")}: as condições mudaram desde a prévia.`] : []),
    ...retiradas.map((letra) => `Opção ${letra}: retirada depois da prévia.`),
  ];
  recusar("CONDICOES_MUDARAM", `${frases.join(" ")} Confira os valores novos e confirme de novo.`, 409,
    { previa: previaDasPartes(partes), ...(mudaram.length ? { opcao: mudaram[0], opcoes: mudaram } : {}) });
}

/** Entre as versões em preparação, a recomendada representa o conjunto (criação repetida, lista e detalhe). */
const RECOMENDADA_PRIMEIRO = (v: "v" | "x") => `EXISTS (SELECT 1 FROM proposta_fechamento_opcoes o WHERE o.versao_id = ${v}.id AND o.recomendada) DESC, `;
const recomendadaDe = (partes: Parte[]) => partes.find((p) => p.recomendada) ?? partes[0];

export type PreviaProposta =
  | { horario: { situacao: "LIVRE"; mensagem: null }; conteudo: ConteudoProposta; assinaturaCondicoes: string; avisoPrazoPix: string | null;
      opcoes?: Array<{ nome: string | null; recomendada: boolean; conteudo: ConteudoProposta }> }
  | { horario: { situacao: "OCUPADO"; mensagem: string }; conteudo: null; assinaturaCondicoes: null; avisoPrazoPix?: undefined; opcoes?: undefined };

/** Prévia conferida: um pacote = os campos de sempre; opções = os campos da recomendada e, em `opcoes`, cada uma. */
function previaDasPartes(partes: Parte[]): PreviaProposta {
  const { r } = recomendadaDe(partes);
  return {
    horario: { situacao: "LIVRE" as const, mensagem: null }, conteudo: r.conteudo, assinaturaCondicoes: assinaturaDasPartes(partes), avisoPrazoPix: r.avisoPrazoPix,
    ...(partes.length > 1 ? { opcoes: partes.map((p) => ({ nome: p.nome, recomendada: p.recomendada, conteudo: p.r.conteudo })) } : {}),
  };
}

/** Término da festa na opção: o do horário escolhido (mesma configuração, início e ajuste) com a duração do pacote dela. */
async function fimDoPacote(tx: DbExecutor, empresaId: string, codigo: string, entrada: EntradaConjunto, escopo: Parameters<typeof consultarDisponibilidadeData>[3]) {
  const duracaoMinutos = (await duracaoDoPacoteDaEmpresa(tx, empresaId, codigo)) ?? DURACAO_PADRAO_MINUTOS;
  const dia = await consultarDisponibilidadeData(entrada.data, tx, undefined, escopo, { duracaoMinutos, incluirCombinados: true, convidados: entrada.convidados });
  const horario = dia.periodos.find((p) => p.configuracaoId === entrada.configuracaoId)?.horarios
    .find((h) => h.inicio === entrada.inicio && h.ajusteMinutos === entrada.ajusteMinutos);
  if (!horario) throw new AvailabilityServiceError("HORARIO_NAO_DISPONIVEL", "Este horário não está disponível para o pacote. Escolha outro início.", 409);
  return horario.fim;
}

/**
 * As opções, na ordem da tela. O salão é um só (regra 3): sem escolha da equipe, o primeiro que serve a TODAS as opções.
 * Qualquer recusa diz a opção (regra 9) e nada é gravado.
 */
async function resolverConjunto(tx: DbExecutor, empresaId: string, entrada: EntradaConjunto): Promise<Parte[]> {
  const { opcoes, recomendada, ...comum } = entrada;
  const { escopo } = await escopoEUnidadesDaEmpresa(tx, empresaId, comum.unidadeId, { exigirUnidade: true });
  const dona = await ehDonaDaConfigLegada(tx, empresaId);
  const entradas: EntradaProposta[] = [];
  let comuns: Array<{ id: string }> | null = null, semComum = -1;
  for (const [i, o] of opcoes.entries()) {
    await naOpcao(i, o.nome, async () => {
      const codigo = codigoDoPacoteDoPainel(o.pacote, dona);
      const pacote = codigo ? await buscarPacoteVigenteDaEmpresaPorCodigo(empresaId, codigo, tx) : null;
      if (!codigo || !pacote) recusar("PACOTE_INVALIDO", "Pacote não disponível nesta empresa.", 404);
      const fim = await fimDoPacote(tx, empresaId, codigo, entrada, escopo);
      entradas.push({ ...comum, fim, pacote: o.pacote, cobranca: o.cobranca, adicionais: o.adicionais });
      if (comum.salaoId) return;
      const servem = await saloesQueServemNoDestino(tx, { data: comum.data, inicio: comum.inicio, fim, configuracaoId: comum.configuracaoId, pacoteId: pacote.id,
        empresaId, estabelecimentoId: escopo.estabelecimentoId, convidados: comum.convidados }, null);
      // Lista vazia: a recusa da própria opção (sem salão para os convidados) sai do resolverProposta, abaixo.
      if (servem?.length) comuns = comuns === null ? servem : comuns.filter((s) => servem.some((x) => x.id === s.id));
      if (comuns?.length === 0 && semComum < 0) semComum = i;
    });
  }
  const salaoComum = (comuns as Array<{ id: string }> | null)?.[0]?.id ?? null;
  const partes: Parte[] = [];
  for (const [i, o] of opcoes.entries()) {
    const daOpcao = salaoComum ? { ...entradas[i], salaoId: salaoComum } : entradas[i];
    const r = await naOpcao(i, o.nome, () => resolverProposta(tx, empresaId, daOpcao));
    // O rascunho guarda o que a equipe escolheu; o salão automático não vira escolha dela.
    partes.push({ nome: o.nome, recomendada: i === recomendada, entrada: entradas[i], r });
  }
  // A opção apontada é a que eliminou o último salão comum às anteriores.
  if (semComum >= 0) {
    await naOpcao(semComum, opcoes[semComum].nome, async () =>
      recusar("SEM_SALAO_COMUM", "Nenhum salão livre neste horário serve a ela e às opções anteriores. Troque o pacote dela ou o horário.", 409));
  }
  return partes;
}

async function resolverPartes(tx: DbExecutor, empresaId: string, entrada: EntradaProposta | EntradaConjunto): Promise<Parte[]> {
  if ("opcoes" in entrada) return resolverConjunto(tx, empresaId, entrada);
  return [{ nome: null, recomendada: true, entrada, r: await resolverProposta(tx, empresaId, entrada) }];
}

// ---------------------------------------------------------------------------------------------------------------------
// Proposta e versões

type LinhaProposta = { id: string; situacao: string; versao_vigente_id: string | null; nome_referencia: string; token_emitido_em: string | null };

/**
 * Id da proposta canônico (R2 P2-4): UUID em qualquer grafia vira minúsculas antes de qualquer uso (SQL, resumo da
 * publicação idempotente, auditoria); fora do formato, inexistente (404), como na rota.
 */
export function idCanonico(propostaId: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(propostaId ?? "")) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  return propostaId.toLowerCase();
}

export async function travarProposta(tx: DbExecutor, empresaId: string, propostaId: string): Promise<LinhaProposta> {
  const linha = (await tx.query<LinhaProposta>(
    `SELECT id::text AS id, situacao, versao_vigente_id::text AS versao_vigente_id, nome_referencia, token_emitido_em::text AS token_emitido_em
       FROM propostas_fechamento WHERE id = $1::uuid AND empresa_id = $2::uuid FOR UPDATE`, [propostaId, empresaId])).rows[0];
  if (!linha) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  return linha;
}

/** Ordem de travas: empresa (já travada pela prova do tenant) → configuração da agenda compartilhada → proposta. */
export async function entrar(tx: DbExecutor, tenant: TenantComprovado) {
  await exigirPropostasInstaladas(tx);
  await travarConfiguracaoAgenda(tx, tenant.empresaComprovada, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
}

/**
 * Etapa 3 r4 (Astra r3, troca de desenho): estado da proposta que a tela reenvia em toda gravação. `situacao` é a gravada
 * (EXPIRADA é só de leitura), `versaoVigenteId` a vigente, `marcaRascunho` o sha256 da linha do rascunho (id, número,
 * conteúdo, unidade, validade, motivo e base); null quando não há rascunho. Qualquer salvamento que mude o rascunho muda a
 * marca, então uma tela que não viu o trabalho de outra pessoa não grava por cima dele.
 * r5 (Astra r4 P1): `geracaoLink` = sha256 de um rótulo, do id da proposta e do instante de emissão do link
 * (`token_emitido_em`, em microssegundos); muda na primeira emissão e em cada rotação. Não deriva do token nem do hash dele.
 */
export type EstadoProposta = EstadoEsperado;

export async function estadoDaProposta(tx: DbExecutor, empresaId: string, propostaId: string): Promise<EstadoProposta | null> {
  const p = (await tx.query<{ situacao: EstadoProposta["situacao"]; versao_vigente_id: string | null; link_emitido_em: string | null }>(
    `SELECT situacao, versao_vigente_id::text AS versao_vigente_id,
            to_char(token_emitido_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS link_emitido_em
       FROM propostas_fechamento WHERE id = $1::uuid AND empresa_id = $2::uuid`,
    [propostaId, empresaId])).rows[0];
  if (!p) return null;
  const rascunhos = (await tx.query<{ id: string; numero: number; conteudo: unknown; estabelecimento_id: string | null; valida_ate: string | null;
    motivo_interno: string | null; versao_base_id: string | null }>(
    `SELECT id::text AS id, numero, conteudo, estabelecimento_id::text AS estabelecimento_id,
            to_char(valida_ate AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS valida_ate, motivo_interno, versao_base_id::text AS versao_base_id
       FROM proposta_fechamento_versoes
      WHERE empresa_id = $1::uuid AND proposta_id = $2::uuid AND NOT publicada ORDER BY numero`, [empresaId, propostaId])).rows;
  const linhas = rascunhos.map((r) => ({ id: r.id, numero: r.numero, conteudo: r.conteudo, estabelecimentoId: r.estabelecimento_id,
    validaAte: r.valida_ate, motivoInterno: r.motivo_interno, versaoBaseId: r.versao_base_id }));
  // Com opções (2 ou 3 versões em preparação), a marca cobre todas, os nomes, a ordem e a recomendada; com um pacote, é a de sempre.
  const daMarca = linhas.length > 1
    ? { versoes: linhas, opcoes: (await opcoesDaProposta(tx, empresaId, propostaId)).filter((o) => linhas.some((l) => l.id === o.versaoId))
      .map((o) => ({ versaoId: o.versaoId, ordem: o.ordem, nome: o.nome, recomendada: o.recomendada })) }
    : linhas[0] ?? null;
  return {
    situacao: p.situacao,
    versaoVigenteId: p.versao_vigente_id ?? null,
    marcaRascunho: daMarca ? sha256Hex(serializacaoEstavel(daMarca)) : null,
    geracaoLink: p.link_emitido_em ? sha256Hex(`geracao-link:${propostaId}:${p.link_emitido_em}`) : null,
  };
}

/**
 * Conferência sob a trava da proposta, ANTES de qualquer UPDATE: o estado que a tela viu tem de ser o real nos quatro campos.
 * Diferença = 409 PROPOSTA_ALTERADA, nada gravado; os detalhes trazem só a situação e o número da vigente.
 */
export async function conferirEstado(tx: DbExecutor, empresaId: string, propostaId: string, esperado: EstadoEsperado) {
  const real = await estadoDaProposta(tx, empresaId, propostaId);
  if (!real) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  if (real.situacao === esperado.situacao && real.versaoVigenteId === esperado.versaoVigenteId && real.marcaRascunho === esperado.marcaRascunho
    && real.geracaoLink === esperado.geracaoLink) return;
  const numeroVigente = real.versaoVigenteId
    ? (await tx.query<{ numero: number }>(`SELECT numero FROM proposta_fechamento_versoes WHERE id = $1::uuid AND empresa_id = $2::uuid`,
      [real.versaoVigenteId, empresaId])).rows[0]?.numero ?? null
    : null;
  recusar("PROPOSTA_ALTERADA", "Esta proposta mudou desde que você a abriu. Para não gravar por cima, abra a versão atual.", 409,
    { situacao: real.situacao, numeroVigente });
}

async function rascunhoDaProposta(tx: DbExecutor, empresaId: string, propostaId: string) {
  return (await tx.query<{ id: string; numero: number; versao_base_id: string | null }>(
    `SELECT id::text AS id, numero, versao_base_id::text AS versao_base_id FROM proposta_fechamento_versoes
      WHERE empresa_id = $1::uuid AND proposta_id = $2::uuid AND NOT publicada ORDER BY numero DESC`, [empresaId, propostaId])).rows;
}

async function novaVersao(tx: DbExecutor, tenant: TenantComprovado, propostaId: string, base: string | null) {
  return (await tx.query<{ id: string; numero: number }>(
    `INSERT INTO proposta_fechamento_versoes (empresa_id, proposta_id, numero, versao_base_id, preparado_por)
     SELECT $1::uuid, $2::uuid, COALESCE(max(numero), 0) + 1, $3::uuid, $4::uuid
       FROM proposta_fechamento_versoes WHERE proposta_id = $2::uuid
     RETURNING id::text AS id, numero`, [tenant.empresaComprovada, propostaId, base, tenant.usuarioId])).rows[0];
}

/**
 * As versões em preparação para `partes`, na ordem das opções e com a base na vigente: reaproveita as que existem, cria as que
 * faltam e apaga as que sobram (opção retirada, ou volta para um pacote só). O conjunto do rascunho é sempre regravado.
 */
async function versoesEmPreparacao(tx: DbExecutor, tenant: TenantComprovado, propostaId: string, vigenteId: string | null, partes: Parte[]) {
  const empresaId = tenant.empresaComprovada;
  const existentes = (await rascunhoDaProposta(tx, empresaId, propostaId)).reverse();
  if (existentes.length > 1) await soltarOpcoesDoRascunho(tx, empresaId, propostaId);
  const sobras = existentes.slice(partes.length).map((v) => v.id);
  if (sobras.length) await tx.query(`DELETE FROM proposta_fechamento_versoes WHERE empresa_id = $1::uuid AND id = ANY($2::uuid[]) AND NOT publicada`, [empresaId, sobras]);
  const versoes: Array<{ id: string; numero: number }> = [];
  for (let i = 0; i < partes.length; i++) {
    const existente = existentes[i];
    // Base do rascunho = a vigente conferida (a tela viu as duas); corrige rascunho antigo com base diferente.
    if (existente && (existente.versao_base_id ?? null) !== (vigenteId ?? null)) {
      await tx.query(`UPDATE proposta_fechamento_versoes SET versao_base_id = $3::uuid WHERE id = $1::uuid AND empresa_id = $2::uuid AND NOT publicada`,
        [existente.id, empresaId, vigenteId]);
    }
    versoes.push(existente ?? await novaVersao(tx, tenant, propostaId, vigenteId));
  }
  if (partes.length > 1) {
    await gravarOpcoes(tx, empresaId, propostaId, partes.map((p, i) => ({ versaoId: versoes[i].id, nome: p.nome!, recomendada: p.recomendada })));
  }
  return versoes;
}

/** Grava o rascunho na versão em preparação (conteúdo para a tela, unidade, validade e motivo; sem trio e sem filhos). */
async function gravarRascunho(tx: DbExecutor, empresaId: string, versaoId: string, entrada: EntradaProposta, r: Resolvido) {
  await tx.query(
    `UPDATE proposta_fechamento_versoes
        SET conteudo = $3::jsonb, estabelecimento_id = $4::uuid, unidade_definida = true, valida_ate = $5::timestamptz, motivo_interno = $6
      WHERE id = $1::uuid AND empresa_id = $2::uuid AND NOT publicada`,
    [versaoId, empresaId, JSON.stringify({ ...r.conteudo, entrada }), r.estabelecimentoId, r.validaAte, r.motivo]);
}

export type RespostaRascunho = {
  propostaId: string; versaoId: string; numero: number; situacao: string; conteudo: ConteudoProposta; repetida?: boolean;
  /** Estado ATUAL depois da gravação (r4): a tela o reenvia na próxima. */
  estado: EstadoProposta;
  /**
   * Só na criação (r4): marca do rascunho que ESTE pedido criou. Na repetição, a tela compara com `estado`: rascunho com a
   * mesma marca e sem vigente = nada mudou desde a criação; qualquer outra coisa = alguém mexeu, quadro de conflito.
   */
  marcaCriacao?: string | null;
};

/**
 * Etapa 3 (r1 Astra P2): proposta já criada com esta intenção (auditoria PROPOSTA_FECHAMENTO_PREPARADA da empresa, molde
 * `fechamentoDaIntencao`; a 151 não tem coluna para a chave e não muda), procurada entre as do MESMO autor (índice
 * auditoria(usuario_id, criado_em)). Mesma entrada ⇒ a proposta com o estado ATUAL e `repetida`, sem gravar nada; entrada
 * diferente ⇒ 409, nunca outra proposta.
 */
async function propostaDaIntencao(tx: DbExecutor, tenant: TenantComprovado, intencao: { chave: string; resumo: string }): Promise<RespostaRascunho | null> {
  const linha = (await tx.query<{ id: string; resumo: string | null; marca: string | null }>(
    `SELECT entidade_id::text AS id, dados_depois->>'resumoPedido' AS resumo, dados_depois->>'marcaRascunho' AS marca
       FROM auditoria
      WHERE usuario_id = $3::uuid AND acao = 'PROPOSTA_FECHAMENTO_PREPARADA' AND entidade_tipo = 'PROPOSTA_FECHAMENTO'
        AND dados_depois->>'empresaId' = $1 AND dados_depois->>'chaveIntencao' = $2
      ORDER BY criado_em LIMIT 1`, [tenant.empresaComprovada, intencao.chave, tenant.usuarioId])).rows[0];
  if (!linha) return null;
  if (linha.resumo !== intencao.resumo) {
    recusar("INTENCAO_JA_USADA", "Esta chave de criação já foi usada em outro pedido.", 409);
  }
  // A vigente; sem ela, a do rascunho, com a mesma escolha da criação e do detalhe (com opções, a recomendada).
  const com186 = await opcoesInstaladas(tx);
  const atual = (await tx.query<{ situacao: string; versao_id: string; numero: number; conteudo: ConteudoProposta }>(
    `SELECT p.situacao, v.id::text AS versao_id, v.numero, v.conteudo - 'entrada' AS conteudo
       FROM propostas_fechamento p
       JOIN proposta_fechamento_versoes v ON v.proposta_id = p.id AND v.empresa_id = p.empresa_id
      WHERE p.id = $1::uuid AND p.empresa_id = $2::uuid
      ORDER BY (v.id = p.versao_vigente_id) DESC NULLS LAST, ${com186 ? RECOMENDADA_PRIMEIRO("v") : ""}v.numero DESC LIMIT 1`, [linha.id, tenant.empresaComprovada])).rows[0];
  if (!atual) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  const estado = await estadoDaProposta(tx, tenant.empresaComprovada, linha.id);
  if (!estado) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  return { propostaId: linha.id, versaoId: atual.versao_id, numero: atual.numero, situacao: atual.situacao, conteudo: atual.conteudo, repetida: true,
    estado, marcaCriacao: linha.marca ?? null };
}

export async function prepararProposta(tx: DbExecutor, tenant: TenantComprovado, raw: unknown, ctx: ContextoProposta): Promise<RespostaRascunho> {
  const { chaveIntencao, ...entrada } = temOpcoes(raw) ? prepararConjuntoSchema.parse(raw) : prepararSchema.parse(raw);
  await entrar(tx, tenant);
  if ("opcoes" in entrada) await exigirOpcoes(tx);
  // Criação idempotente (etapa 3): depois das travas de entrar (empresa e agenda), duas repetições simultâneas se enfileiram.
  const intencao = chaveIntencao ? { chave: sha256Hex(chaveIntencao), resumo: sha256Hex(serializacaoEstavel(entrada)) } : null;
  if (intencao) {
    const repetida = await propostaDaIntencao(tx, tenant, intencao);
    if (repetida) return repetida;
  }
  const partes = await resolverPartes(tx, tenant.empresaComprovada, entrada);
  const proposta = (await tx.query<{ id: string }>(
    `INSERT INTO propostas_fechamento (empresa_id, nome_referencia, criado_por) VALUES ($1::uuid, $2, $3::uuid) RETURNING id::text AS id`,
    [tenant.empresaComprovada, entrada.nomeReferencia, tenant.usuarioId])).rows[0];
  const versoes = await versoesEmPreparacao(tx, tenant, proposta.id, null, partes);
  for (const [i, p] of partes.entries()) await gravarRascunho(tx, tenant.empresaComprovada, versoes[i].id, p.entrada, p.r);
  const principal = recomendadaDe(partes);
  const versao = versoes[partes.indexOf(principal)];
  const estado = await estadoDaProposta(tx, tenant.empresaComprovada, proposta.id);
  if (!estado) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  await auditar(tx, tenant, ctx, "PROPOSTA_FECHAMENTO_PREPARADA", proposta.id, null, { situacao: "RASCUNHO", versaoId: versao.id, numero: versao.numero,
    marcaRascunho: estado.marcaRascunho, ...opcoesNaAuditoria(partes, versoes), ...(intencao ? { chaveIntencao: intencao.chave, resumoPedido: intencao.resumo } : {}) });
  return { propostaId: proposta.id, versaoId: versao.id, numero: versao.numero, situacao: "RASCUNHO", conteudo: principal.r.conteudo,
    estado, marcaCriacao: estado.marcaRascunho };
}

/** Só com opções: quais versões e nomes foram gravados (a auditoria da proposta de um pacote não muda). */
function opcoesNaAuditoria(partes: Parte[], versoes: Array<{ id: string; numero: number }>) {
  return partes.length > 1
    ? { opcoes: partes.map((p, i) => ({ versaoId: versoes[i].id, numero: versoes[i].numero, nome: p.nome, recomendada: p.recomendada,
      valorContratoCentavos: p.r.conteudo.composicao.valorContratoCentavos })) }
    : {};
}

/** Edita a versão em preparação. Proposta EMITIDA: o rascunho é a próxima versão (base = vigente). Um único rascunho. */
export async function salvarRascunho(tx: DbExecutor, tenant: TenantComprovado, propostaId: string, raw: unknown, ctx: ContextoProposta): Promise<RespostaRascunho> {
  propostaId = idCanonico(propostaId);
  const { estadoEsperado, ...entrada } = temOpcoes(raw) ? salvarConjuntoSchema.parse(raw) : salvarRascunhoSchema.parse(raw);
  await entrar(tx, tenant);
  if ("opcoes" in entrada) await exigirOpcoes(tx);
  const proposta = await travarProposta(tx, tenant.empresaComprovada, propostaId);
  // Etapa 3 r4: o estado que a tela viu (situação, vigente e marca do rascunho), sob a trava, antes de qualquer UPDATE.
  await conferirEstado(tx, tenant.empresaComprovada, propostaId, estadoEsperado);
  if (proposta.situacao !== "RASCUNHO" && proposta.situacao !== "EMITIDA") {
    recusar("PROPOSTA_SITUACAO_INVALIDA", "Esta proposta não aceita mais alterações.", 409, { situacao: proposta.situacao });
  }
  const partes = await resolverPartes(tx, tenant.empresaComprovada, entrada);
  const versoes = await versoesEmPreparacao(tx, tenant, propostaId, proposta.versao_vigente_id, partes);
  for (const [i, p] of partes.entries()) await gravarRascunho(tx, tenant.empresaComprovada, versoes[i].id, p.entrada, p.r);
  const principal = recomendadaDe(partes);
  const versao = versoes[partes.indexOf(principal)];
  if (proposta.situacao === "RASCUNHO" && proposta.nome_referencia !== entrada.nomeReferencia) {
    await tx.query(`UPDATE propostas_fechamento SET nome_referencia = $3 WHERE id = $1::uuid AND empresa_id = $2::uuid`,
      [propostaId, tenant.empresaComprovada, entrada.nomeReferencia]);
  }
  await auditar(tx, tenant, ctx, "PROPOSTA_FECHAMENTO_RASCUNHO_SALVO", propostaId, null,
    { situacao: proposta.situacao, versaoId: versao.id, numero: versao.numero, ...opcoesNaAuditoria(partes, versoes) });
  const estado = await estadoDaProposta(tx, tenant.empresaComprovada, propostaId);
  if (!estado) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  return { propostaId, versaoId: versao.id, numero: versao.numero, situacao: proposta.situacao, conteudo: principal.r.conteudo, estado };
}

export type RespostaPublicacao = {
  propostaId: string; versaoId: string; numero: number; conteudoHash: string; situacao: "EMITIDA";
  /** Token bruto do link: só na PRIMEIRA publicação; null na revisão e na repetição. */
  token: string | null;
  repetida: boolean;
  /** Estado ATUAL depois da publicação (r4); na repetição, o estado atual. */
  estado: EstadoProposta;
};

async function publicar(tx: DbExecutor, tenant: TenantComprovado, propostaId: string, raw: unknown, ctx: ContextoProposta, operacao: "PUBLICAR" | "REVISAR"): Promise<RespostaPublicacao> {
  propostaId = idCanonico(propostaId);
  const entradaPub = temOpcoes(raw) ? publicarConjuntoSchema.parse(raw) : publicarSchema.parse(raw);
  exigirGestaoNoTenant(tenant, operacao === "PUBLICAR" ? "Só a Gestão publica a proposta." : "Só a Gestão publica a revisão da proposta.");
  await entrar(tx, tenant);
  if ("opcoes" in entradaPub) await exigirOpcoes(tx);
  const proposta = await travarProposta(tx, tenant.empresaComprovada, propostaId);
  // r3: a assinatura das condições conferidas fica fora do resumo da repetição (a repetição pela chave continua vindo antes).
  const { chavePublicacao, estadoEsperado, assinaturaCondicoes: conferida, ...entrada } = entradaPub;

  // Idempotência (R3-8, R4-4): pela chave e pelo resumo estável das ENTRADAS (com o estado que a tela viu), antes da
  // conferência do estado (r4: a repetição encontra o estado já mudado pela própria publicação), de catálogo, agenda e validade.
  const chaveHash = sha256Hex(chavePublicacao);
  const resumo = sha256Hex(serializacaoEstavel({ operacao, propostaId, estadoEsperado, entrada }));
  const anterior = (await tx.query<{ id: string; numero: number; conteudo_hash: string; resumo_entradas: string }>(
    `SELECT id::text AS id, numero, conteudo_hash, resumo_entradas FROM proposta_fechamento_versoes
      WHERE empresa_id = $1::uuid AND proposta_id = $2::uuid AND chave_publicacao = $3 AND publicada`,
    [tenant.empresaComprovada, propostaId, chaveHash])).rows[0];
  if (anterior) {
    if (anterior.resumo_entradas !== resumo) {
      recusar("CHAVE_PUBLICACAO_REUTILIZADA", "Esta chave de publicação já foi usada com outro conteúdo.", 409);
    }
    const estadoAtual = await estadoDaProposta(tx, tenant.empresaComprovada, propostaId);
    if (!estadoAtual) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
    return { propostaId, versaoId: anterior.id, numero: anterior.numero, conteudoHash: anterior.conteudo_hash, situacao: "EMITIDA", token: null, repetida: true,
      estado: estadoAtual };
  }

  // Etapa 3 r4: situação, vigente e marca do rascunho que a tela viu, sob a trava, antes de qualquer UPDATE.
  await conferirEstado(tx, tenant.empresaComprovada, propostaId, estadoEsperado);
  if (proposta.situacao !== "RASCUNHO" && proposta.situacao !== "EMITIDA") {
    recusar("PROPOSTA_SITUACAO_INVALIDA", "Esta proposta não pode mais ser publicada.", 409, { situacao: proposta.situacao });
  }
  if (operacao === "PUBLICAR" && proposta.situacao !== "RASCUNHO") {
    recusar("PROPOSTA_JA_PUBLICADA", "Esta proposta já foi publicada; publique uma revisão.", 409);
  }
  if (operacao === "REVISAR" && proposta.situacao !== "EMITIDA") {
    recusar("PROPOSTA_NAO_PUBLICADA", "Só proposta publicada recebe revisão.", 409, { situacao: proposta.situacao });
  }

  const partes = await resolverPartes(tx, tenant.empresaComprovada, entrada);
  const principal = recomendadaDe(partes);
  const { r } = principal;
  // r3 (Astra r2 P1): o que é publicado é o que a Gestão conferiu na prévia (regra de pagamento, preços, salão), antes de gravar.
  if (partes.length > 1) {
    conferirAssinaturaDasPartes(partes, conferida);
  } else {
    conferirAssinaturaCondicoes(r.conteudo, conferida, r.avisoPrazoPix);
  }
  // Tudo ou nada: as versões, as opções e a vigente mudam na mesma transação. A recomendada leva a chave da publicação (a
  // repetição a encontra) e as outras uma derivada dela, com `|`, que o esquema da chave não aceita: nenhuma chave enviada pela
  // tela cai nela. A vigente é a recomendada até a família escolher.
  const versoes = await versoesEmPreparacao(tx, tenant, propostaId, proposta.versao_vigente_id, partes);
  const hashes: string[] = [];
  for (const [i, p] of partes.entries()) {
    const chave = p === principal ? chaveHash : sha256Hex(`${chaveHash}|opcao|${i + 1}`);
    hashes.push((await gravarVersaoPublicada(tx, tenant, propostaId, proposta.versao_vigente_id, p.r, chave, resumo, versoes[i])).conteudoHash);
  }
  const versao = versoes[partes.indexOf(principal)];
  const conteudoHash = hashes[partes.indexOf(principal)];

  let token: string | null = null;
  if (operacao === "PUBLICAR") {
    token = randomBytes(32).toString("base64url");
    await tx.query(
      `UPDATE propostas_fechamento SET situacao = 'EMITIDA', versao_vigente_id = $3::uuid, nome_referencia = $4,
              token_hash = $5, token_emitido_em = now()
        WHERE id = $1::uuid AND empresa_id = $2::uuid`,
      [propostaId, tenant.empresaComprovada, versao.id, entrada.nomeReferencia, sha256Hex(token)]);
  } else {
    // Revisão (R1 P2-6): o nome de referência da proposta acompanha a vigente (detalhe, lista e busca).
    await tx.query(`UPDATE propostas_fechamento SET versao_vigente_id = $3::uuid, nome_referencia = $4 WHERE id = $1::uuid AND empresa_id = $2::uuid`,
      [propostaId, tenant.empresaComprovada, versao.id, entrada.nomeReferencia]);
  }
  await auditar(tx, tenant, ctx, operacao === "PUBLICAR" ? "PROPOSTA_FECHAMENTO_PUBLICADA" : "PROPOSTA_FECHAMENTO_REVISADA", propostaId,
    { situacao: proposta.situacao, versaoVigenteId: proposta.versao_vigente_id },
    { situacao: "EMITIDA", versaoVigenteId: versao.id, numero: versao.numero, conteudoHash, validaAte: r.validaAte,
      valorContratoCentavos: r.conteudo.composicao.valorContratoCentavos, ...opcoesNaAuditoria(partes, versoes) });
  const estado = await estadoDaProposta(tx, tenant.empresaComprovada, propostaId);
  if (!estado) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  return { propostaId, versaoId: versao.id, numero: versao.numero, conteudoHash, situacao: "EMITIDA", token, repetida: false, estado };
}

/**
 * Etapa 5: gravação da VERSÃO publicada, comum à publicação, à revisão da emitida e à revisão da concluída
 * (`servico-pos-conclusao.ts`). Extraída de `publicar` sem mudar a ordem nem o SQL: rascunho existente (ou versão nova
 * com base = vigente) → conteúdo, unidade, validade, trio e base → filhos (adicionais e buffet) → validade pelo relógio
 * atual → publicada (hash, autor, chave e resumo). A proposta NÃO é atualizada aqui: cada chamador troca a vigente.
 */
export async function gravarVersaoPublicada(tx: DbExecutor, tenant: TenantComprovado, propostaId: string, vigenteId: string | null, r: Resolvido,
  chaveHash: string, resumo: string, emPreparacao: { id: string; numero: number } | null = null) {
  const versao = emPreparacao ?? (await rascunhoDaProposta(tx, tenant.empresaComprovada, propostaId))[0] ?? await novaVersao(tx, tenant, propostaId, vigenteId);
  const conteudoHash = sha256Hex(serializacaoEstavel(r.conteudo));

  // Ordem da 151: versão (ainda não publicada) com trio, unidade, conteúdo e validade → filhos → publicada → proposta.
  // r4: a base da versão publicada é a vigente conferida acima (a tela viu a vigente e o rascunho consumido).
  await tx.query(
    `UPDATE proposta_fechamento_versoes
        SET conteudo = $3::jsonb, estabelecimento_id = $4::uuid, unidade_definida = true, valida_ate = $5::timestamptz,
            motivo_interno = $6, pacote_id = $7::uuid, tabela_preco_id = $8::uuid, preco_pacote_id = $9::uuid, versao_base_id = $10::uuid
      WHERE id = $1::uuid AND empresa_id = $2::uuid AND NOT publicada`,
    [versao.id, tenant.empresaComprovada, JSON.stringify(r.conteudo), r.estabelecimentoId, r.validaAte, r.motivo, r.pacoteId, r.tabelaPrecoId, r.precoPacoteId,
      vigenteId]);
  for (const a of r.conteudo.adicionais) {
    await tx.query(
      `INSERT INTO proposta_fechamento_versao_adicionais (empresa_id, proposta_id, versao_id, tabela_preco_id, adicional_id, preco_adicional_id,
         nome_aplicado, unidade_cobranca_aplicada, quantidade, valor_unitario_aplicado, valor_total)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7, $8, $9, $10::numeric, $11::numeric)`,
      [tenant.empresaComprovada, propostaId, versao.id, r.tabelaPrecoId, a.adicionalId, a.precoAdicionalId, a.nome, a.unidadeCobranca,
        a.quantidade, reaisTexto(a.valorUnitarioCentavos), reaisTexto(a.valorTotalCentavos)]);
  }
  let ordem = 0;
  for (const categoria of r.conteudo.pacoteComposicao.buffet) {
    for (const opcao of categoria.opcoes) {
      await tx.query(
        `INSERT INTO proposta_fechamento_versao_buffet (empresa_id, proposta_id, versao_id, chave, categoria_id, item_id, categoria_nome_publicado, item_nome_publicado, ordem)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6::uuid, $7, $8, $9)`,
        [tenant.empresaComprovada, propostaId, versao.id, opcao.chave, categoria.categoriaId, opcao.itemId, categoria.nome, opcao.itemNome, ++ordem]);
    }
  }
  // Validade da NOVA publicação pelo relógio atual (R1 P2-7): now() é o início da transação, que pode ter esperado as
  // travas; clock_timestamp() é o instante desta conferência, logo antes de virar publicada. A repetição idempotente
  // já voltou lá em cima, antes daqui.
  const aindaValida = (await tx.query<{ ok: boolean }>(`SELECT $1::timestamptz > clock_timestamp() AS ok`, [r.validaAte])).rows[0]?.ok === true;
  if (!aindaValida) recusar("VALIDADE_NO_PASSADO", "A validade da proposta venceu antes da publicação. Ajuste a validade e publique de novo.", 400);
  await tx.query(
    `UPDATE proposta_fechamento_versoes
        SET publicada = true, conteudo_hash = $3, publicado_por = $4::uuid, publicado_em = now(), chave_publicacao = $5, resumo_entradas = $6
      WHERE id = $1::uuid AND empresa_id = $2::uuid AND NOT publicada`,
    [versao.id, tenant.empresaComprovada, conteudoHash, tenant.usuarioId, chaveHash, resumo]);
  return { versao, conteudoHash };
}

export function publicarProposta(tx: DbExecutor, tenant: TenantComprovado, propostaId: string, raw: unknown, ctx: ContextoProposta) {
  return publicar(tx, tenant, propostaId, raw, ctx, "PUBLICAR");
}

/** Revisão da proposta EMITIDA: nova versão publicada, mesma mecânica; o link (token) não muda. */
export function publicarRevisao(tx: DbExecutor, tenant: TenantComprovado, propostaId: string, raw: unknown, ctx: ContextoProposta) {
  return publicar(tx, tenant, propostaId, raw, ctx, "REVISAR");
}

/** Troca o link: novo token (devolvido uma vez), o anterior deixa de valer. Só proposta EMITIDA. */
export async function gerarNovoLink(tx: DbExecutor, tenant: TenantComprovado, propostaId: string, raw: unknown, ctx: ContextoProposta) {
  propostaId = idCanonico(propostaId);
  const { estadoEsperado } = novoLinkSchema.parse(raw);
  exigirGestaoNoTenant(tenant, "Só a Gestão gera um novo link da proposta.");
  await entrar(tx, tenant);
  const proposta = await travarProposta(tx, tenant.empresaComprovada, propostaId);
  await conferirEstado(tx, tenant.empresaComprovada, propostaId, estadoEsperado);
  if (proposta.situacao !== "EMITIDA") recusar("PROPOSTA_SITUACAO_INVALIDA", "Só proposta publicada e em aberto recebe novo link.", 409, { situacao: proposta.situacao });
  const token = randomBytes(32).toString("base64url");
  // r5: clock_timestamp() (e não now()), para a geração do link mudar mesmo numa segunda rotação na mesma transação.
  await tx.query(`UPDATE propostas_fechamento SET token_hash = $3, token_emitido_em = clock_timestamp() WHERE id = $1::uuid AND empresa_id = $2::uuid`,
    [propostaId, tenant.empresaComprovada, sha256Hex(token)]);
  await auditar(tx, tenant, ctx, "PROPOSTA_FECHAMENTO_LINK_RENOVADO", propostaId,
    { situacao: proposta.situacao, linkEmitidoEm: proposta.token_emitido_em }, { situacao: proposta.situacao, linkRenovado: true });
  const estado = await estadoDaProposta(tx, tenant.empresaComprovada, propostaId);
  return { propostaId, token, estado };
}

/** Cancela (terminal). Rascunho: Equipe; proposta publicada: Gestão. O motivo vai para a auditoria. */
export async function cancelarProposta(tx: DbExecutor, tenant: TenantComprovado, propostaId: string, raw: unknown, ctx: ContextoProposta) {
  propostaId = idCanonico(propostaId);
  const { motivo, estadoEsperado } = cancelarSchema.parse(raw);
  await entrar(tx, tenant);
  const proposta = await travarProposta(tx, tenant.empresaComprovada, propostaId);
  // Etapa 3 r4 (Astra r3 P1 :459): tela em RASCUNHO depois de outra aba publicar = 409, a proposta segue EMITIDA.
  await conferirEstado(tx, tenant.empresaComprovada, propostaId, estadoEsperado);
  if (proposta.situacao !== "RASCUNHO" && proposta.situacao !== "EMITIDA") {
    recusar("PROPOSTA_SITUACAO_INVALIDA", "Esta proposta não pode ser cancelada.", 409, { situacao: proposta.situacao });
  }
  if (proposta.situacao === "EMITIDA") exigirGestaoNoTenant(tenant, "Só a Gestão cancela proposta publicada.");
  await tx.query(`UPDATE propostas_fechamento SET situacao = 'CANCELADA', cancelado_em = now(), cancelado_por = $3::uuid
     WHERE id = $1::uuid AND empresa_id = $2::uuid`, [propostaId, tenant.empresaComprovada, tenant.usuarioId]);
  await auditar(tx, tenant, ctx, "PROPOSTA_FECHAMENTO_CANCELADA", propostaId, { situacao: proposta.situacao }, { situacao: "CANCELADA" }, motivo);
  const estado = await estadoDaProposta(tx, tenant.empresaComprovada, propostaId);
  return { propostaId, situacao: "CANCELADA" as const, estado };
}

// ---------------------------------------------------------------------------------------------------------------------
// Leituras

/** Prévia SÓ LEITURA no tenant: as mesmas validações da publicação; horário indisponível vira OCUPADO. */
export async function previaNoTenant(tx: DbExecutor, tenant: Tenant, raw: unknown): Promise<PreviaProposta> {
  const entrada = temOpcoes(raw) ? entradaConjuntoSchema.parse(raw) : entradaPropostaSchema.parse(raw);
  await exigirPropostasInstaladas(tx);
  if ("opcoes" in entrada) await exigirOpcoes(tx);
  try {
    return previaDasPartes(await resolverPartes(tx, tenant.empresaComprovada, entrada));
  } catch (erro) {
    if (!isAvailabilityServiceError(erro) && !(erro instanceof PropostaError)) throw erro;
    if (!HORARIO_INDISPONIVEL.has(erro.code)) throw erro;
    return { horario: { situacao: "OCUPADO" as const, mensagem: erro.message }, conteudo: null, assinaturaCondicoes: null };
  }
}

export type CredencialLeitura = { token: string; empresaSolicitada: string | null };

/** Prévia pela rota: transação REPEATABLE READ READ ONLY aberta antes da sessão (molde previaFechamentoAdministrativo). */
export async function previaProposta(raw: unknown, credencial: CredencialLeitura) {
  return withTransacaoLeitura(async (tx) => {
    const sessao = await consultarSessao(credencial.token, tx);
    return executarNoTenantLeitura(tx, sessao, credencial.empresaSolicitada, (t, tenant) => previaNoTenant(t, tenant, raw));
  });
}

type LinhaLista = {
  id: string; situacao: string; nome_referencia: string; criado_em: string; cancelado_em: string | null;
  versao_id: string | null; numero: number | null; publicada: boolean | null; estabelecimento_id: string | null; valida_ate: string | null;
  expirada: boolean; conteudo: Partial<ConteudoProposta> | null; tem_rascunho: boolean; opcoes: number;
};

/**
 * Versão que representa a proposta: RASCUNHO (e cancelada sem publicação) → a em preparação (com opções, a recomendada); demais
 * → a vigente (a recomendada até a família escolher; depois, a escolhida). `com186`: a tabela das opções existe.
 */
const VERSAO_DA_LISTA = (com186: boolean) => `
  LEFT JOIN LATERAL (
    SELECT x.id, x.numero, x.publicada, x.estabelecimento_id, x.valida_ate, x.conteudo
      FROM proposta_fechamento_versoes x
     WHERE x.empresa_id = p.empresa_id AND x.proposta_id = p.id
       AND ((p.versao_vigente_id IS NULL AND NOT x.publicada) OR x.id = p.versao_vigente_id)
     ORDER BY ${com186 ? RECOMENDADA_PRIMEIRO("x") : ""}x.numero DESC LIMIT 1) v ON true`;

function itemDaLista(l: LinhaLista) {
  const c = l.conteudo ?? {};
  return {
    id: l.id,
    situacao: l.situacao === "EMITIDA" && l.expirada ? "EXPIRADA" : l.situacao,
    nomeReferencia: l.nome_referencia,
    criadoEm: l.criado_em,
    canceladoEm: l.cancelado_em,
    versao: l.versao_id ? { id: l.versao_id, numero: l.numero, publicada: l.publicada } : null,
    temRascunho: l.tem_rascunho,
    /** Quantas opções o orçamento tem (2 ou 3); 0 = um pacote só. */
    opcoes: l.opcoes,
    unidade: c.unidade ?? null,
    data: c.data ?? null, inicio: c.inicio ?? null, fim: c.fim ?? null,
    salao: c.salao ?? null,
    pacote: c.pacote ? { codigo: c.pacote.codigo, nome: c.pacote.nome } : null,
    convidados: c.convidados?.reais ?? null,
    valorContratoCentavos: c.composicao?.valorContratoCentavos ?? null,
    validaAte: l.valida_ate,
  };
}

const COLUNAS_LISTA = (com186: boolean) => `p.id::text AS id, p.situacao, p.nome_referencia, p.criado_em::text AS criado_em, p.cancelado_em::text AS cancelado_em,
       v.id::text AS versao_id, v.numero, v.publicada, v.estabelecimento_id::text AS estabelecimento_id,
       to_char(v.valida_ate AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS valida_ate,
       (p.situacao = 'EMITIDA' AND v.valida_ate <= statement_timestamp()) AS expirada, v.conteudo - 'entrada' AS conteudo,
       EXISTS (SELECT 1 FROM proposta_fechamento_versoes r WHERE r.empresa_id = p.empresa_id AND r.proposta_id = p.id AND NOT r.publicada) AS tem_rascunho,
       ${com186 ? "(SELECT count(*)::int FROM proposta_fechamento_opcoes o WHERE o.conjunto_id = (SELECT d.conjunto_id FROM proposta_fechamento_opcoes d WHERE d.versao_id = v.id))" : "0"} AS opcoes`;

/**
 * Filtro de unidade das leituras (R1 P2-5), pela regra da agenda (`escopoEUnidadesDaEmpresa`, como ocupantes-do-dia):
 * null = todas; PRINCIPAL = a principal do regime (versões com estabelecimento_id NULL; fora do regime, 409); UUID = a
 * unidade, que precisa ser elegível nesta empresa (a principal do regime não é pedível pelo id: 409, como na Agenda).
 */
type FiltroUnidade = { modo: "TODAS" | "PRINCIPAL" | "UNIDADE"; unidadeId: string | null };
async function filtroDeUnidade(tx: DbExecutor, empresaId: string, pedido: string | null): Promise<FiltroUnidade> {
  if (pedido === null) return { modo: "TODAS", unidadeId: null };
  if (pedido === FILTRO_PRINCIPAL) {
    const lido = await escopoEUnidadesDaEmpresa(tx, empresaId, null);
    if (!lido.emRegime) recusar("UNIDADE_PRINCIPAL_SEM_REGIME", "Esta empresa não está no regime de várias unidades; escolha a unidade pelo nome.", 409);
    return { modo: "PRINCIPAL", unidadeId: null };
  }
  // UUID canônico (R2 P2-4): a regra da agenda compara com `id::text` (minúsculas); a grafia do pedido não muda o resultado.
  const unidadeId = pedido.toLowerCase();
  const lido = await escopoEUnidadesDaEmpresa(tx, empresaId, unidadeId);
  if (!lido.porEscopo || lido.escopo.estabelecimentoId !== unidadeId) recusar("UNIDADE_INVALIDA", "Escolha uma unidade ativa desta empresa.", 409);
  return { modo: "UNIDADE", unidadeId };
}
const FILTRO_UNIDADE_SQL = (modo: string, id: string) =>
  `(${modo} = 'TODAS' OR (${modo} = 'PRINCIPAL' AND v.estabelecimento_id IS NULL) OR (${modo} = 'UNIDADE' AND v.estabelecimento_id = ${id}::uuid))`;

export async function listarPropostas(tx: DbExecutor, tenant: Tenant, filtros: unknown) {
  const f: FiltrosLista = listarSchema.parse(filtros);
  await exigirPropostasInstaladas(tx);
  const unidade = await filtroDeUnidade(tx, tenant.empresaComprovada, f.unidadeId);
  const com186 = await opcoesInstaladas(tx);
  const busca = f.busca ? `%${f.busca.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const linhas = (await tx.query<LinhaLista>(
    `SELECT ${COLUNAS_LISTA(com186)}
       FROM propostas_fechamento p ${VERSAO_DA_LISTA(com186)}
      WHERE p.empresa_id = $1::uuid
        AND ($2::text IS NULL
             OR ($2 = 'EXPIRADA' AND p.situacao = 'EMITIDA' AND v.valida_ate <= statement_timestamp())
             OR ($2 = 'EMITIDA' AND p.situacao = 'EMITIDA' AND v.valida_ate > statement_timestamp())
             OR ($2 NOT IN ('EXPIRADA', 'EMITIDA') AND p.situacao = $2))
        AND ${FILTRO_UNIDADE_SQL("$3::text", "$7")}
        AND ($4::text IS NULL OR v.conteudo->>'data' = $4)
        AND ($5::text IS NULL OR p.nome_referencia ILIKE $5)
        AND ($8::uuid IS NULL OR (p.criado_em, p.id) < (SELECT c.criado_em, c.id FROM propostas_fechamento c WHERE c.id = $8::uuid AND c.empresa_id = $1::uuid))
      ORDER BY p.criado_em DESC, p.id DESC
      LIMIT $6`,
    [tenant.empresaComprovada, f.situacao, unidade.modo, f.data, busca, f.limite, unidade.unidadeId, f.apos ?? null])).rows;
  // Etapa 5: para as concluídas, a situação do pedido (aguardando contrato, contrato emitido, em assinatura, assinado, cancelado).
  const itens = [];
  for (const l of linhas) {
    const item = itemDaLista(l);
    const pedido: EstadoPosConclusao | null = l.situacao === "CONCLUIDA" ? await situacaoPosConclusao(tx, tenant.empresaComprovada, l.id) : null;
    itens.push({ ...item, pedido });
  }
  return itens;
}

/**
 * Para a Agenda: propostas em aberto da data (rascunho e emitidas; as vencidas saem como EXPIRADA, para a revisão com
 * nova validade — etapa 3, r1 Astra P2), na unidade pedida (ou todas).
 */
export async function propostasDaData(tx: DbExecutor, tenant: Tenant, filtros: unknown) {
  const f = daDataSchema.parse(filtros);
  await exigirPropostasInstaladas(tx);
  const unidade = await filtroDeUnidade(tx, tenant.empresaComprovada, f.unidadeId);
  const com186 = await opcoesInstaladas(tx);
  const linhas = (await tx.query<LinhaLista>(
    `SELECT ${COLUNAS_LISTA(com186)}
       FROM propostas_fechamento p ${VERSAO_DA_LISTA(com186)}
      WHERE p.empresa_id = $1::uuid
        AND p.situacao IN ('RASCUNHO', 'EMITIDA')
        AND v.conteudo->>'data' = $2
        AND ${FILTRO_UNIDADE_SQL("$3::text", "$4")}
      ORDER BY v.conteudo->>'inicio', p.criado_em, p.id`,
    [tenant.empresaComprovada, f.data, unidade.modo, unidade.unidadeId])).rows;
  return linhas.map(itemDaLista);
}

/**
 * Detalhe: proposta, versão vigente (conteúdo congelado) e rascunho. A conta da vigente é refeita com o percentual
 * CONGELADO na versão (nunca a regra vigente) e conferida contra a gravada.
 */
export async function obterProposta(tx: DbExecutor, tenant: Tenant, propostaId: string) {
  propostaId = idCanonico(propostaId);
  await exigirPropostasInstaladas(tx);
  const p = (await tx.query<{ id: string; situacao: string; nome_referencia: string; versao_vigente_id: string | null; token_emitido_em: string | null;
    criado_em: string; cancelado_em: string | null }>(
    `SELECT id::text AS id, situacao, nome_referencia, versao_vigente_id::text AS versao_vigente_id, token_emitido_em::text AS token_emitido_em,
            criado_em::text AS criado_em, cancelado_em::text AS cancelado_em
       FROM propostas_fechamento WHERE id = $1::uuid AND empresa_id = $2::uuid`, [propostaId, tenant.empresaComprovada])).rows[0];
  if (!p) recusar("PROPOSTA_NAO_ENCONTRADA", "Proposta não encontrada.", 404);
  const versoes = (await tx.query<{ id: string; numero: number; publicada: boolean; versao_base_id: string | null; conteudo: ConteudoProposta & { entrada?: unknown };
    conteudo_hash: string | null; valida_ate: string | null; motivo_interno: string | null; publicado_em: string | null; estabelecimento_id: string | null;
    publicado_por_nome: string | null }>(
    `SELECT v.id::text AS id, v.numero, v.publicada, v.versao_base_id::text AS versao_base_id, v.conteudo, v.conteudo_hash,
            to_char(v.valida_ate AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS valida_ate, v.motivo_interno,
            v.publicado_em::text AS publicado_em,
            v.estabelecimento_id::text AS estabelecimento_id, u.nome AS publicado_por_nome
       FROM proposta_fechamento_versoes v
       LEFT JOIN usuarios_administrativos u ON u.id = v.publicado_por
      WHERE v.proposta_id = $1::uuid AND v.empresa_id = $2::uuid ORDER BY v.numero`,
    [propostaId, tenant.empresaComprovada])).rows;
  const vigente = versoes.find((v) => v.id === p.versao_vigente_id) ?? null;
  const opcoes = await opcoesDaProposta(tx, tenant.empresaComprovada, propostaId);
  const opcaoDe = new Map(opcoes.map((o) => [o.versaoId, o]));
  const emPreparacao = versoes.filter((v) => !v.publicada);
  const rascunho = emPreparacao.find((v) => opcaoDe.get(v.id)?.recomendada) ?? emPreparacao[0] ?? null;
  // Opção escolhida pela família: a versão que a CONCLUSÃO gravou no próprio evento (a revisão do pedido troca a vigente depois, e
  // os horários são os do início de cada transação, então não servem para ordenar). O conjunto mostrado é o dela.
  const daConclusao = p.situacao === "CONCLUIDA" && opcoes.length
    ? (await tx.query<{ versao: string | null }>(
      `SELECT dados_depois->>'versaoVigenteId' AS versao FROM auditoria
        WHERE entidade_tipo = 'PROPOSTA_FECHAMENTO' AND entidade_id = $1::uuid AND acao = 'PROPOSTA_FECHAMENTO_CONCLUIDA'
          AND dados_antes->>'empresaId' = $2 ORDER BY criado_em LIMIT 1`, [propostaId, tenant.empresaComprovada])).rows[0]?.versao ?? null
    : null;
  const escolhidaId = p.situacao === "CONCLUIDA" ? daConclusao ?? vigente?.id ?? null : null;
  const detalhar = (conjunto: LinhaOpcao[] | null) => conjunto?.map((o) => {
    const v = versoes.find((x) => x.id === o.versaoId)!;
    return { versaoId: o.versaoId, numero: v.numero, nome: o.nome, recomendada: o.recomendada, conteudo: v.conteudo };
  }) ?? null;
  let composicaoConferida: boolean | null = null;
  let composicao: Composicao | null = null;
  if (vigente) {
    const c = vigente.conteudo;
    composicao = comporProposta({
      convidados: c.convidados.reais, minimoFaturavel: c.convidados.minimoFaturavel,
      cobranca: c.cobranca.modo === "POR_CONVIDADO"
        ? { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: c.cobranca.centavos }
        : { modo: "VALOR_FECHADO", valorCentavos: c.cobranca.centavos },
      adicionaisCentavos: c.adicionais.map((a) => a.valorTotalCentavos),
      forma: c.pagamento.forma as EntradaProposta["formaPagamento"],
      descontoPercentual: c.pagamento.descontoPercentual,
    });
    composicaoConferida = serializacaoEstavel(composicao) === serializacaoEstavel(c.composicao)
      && sha256Hex(serializacaoEstavel(c)) === vigente.conteudo_hash;
  }
  const expirada = p.situacao === "EMITIDA" && vigente?.valida_ate != null && Date.parse(vigente.valida_ate) <= Date.now();
  // Etapa 3 (tela): o fechamento criado pela conclusão, pelo índice único fechamentos(proposta_id), para o caminho da revisão.
  const doPedido = p.situacao === "CONCLUIDA"
    ? (await tx.query<{ id: string; salao_id: string | null; salao_nome: string | null }>(
      `SELECT f.id::text AS id, f.salao_id::text AS salao_id, s.nome AS salao_nome
         FROM fechamentos f LEFT JOIN agenda_saloes s ON s.id = f.salao_id AND s.empresa_id = f.empresa_id
        WHERE f.empresa_id = $2::uuid AND f.proposta_id = $1::uuid`,
      [propostaId, tenant.empresaComprovada])).rows[0] ?? null
    : null;
  const fechamentoId = doPedido?.id ?? null;
  // r3 (Astra r2 P2): salão EFETIVO do pedido da concluída, com a origem. Atribuído pela equipe (fechamentos.salao_id) vem
  // antes da preferência (o salão da proposta), como na emissão e na revisão; a tela mostra este e trava o seletor.
  const salaoEfetivo: { id: string; nome: string; origem: "EQUIPE" | "PROPOSTA" } | null = doPedido?.salao_id
    ? { id: doPedido.salao_id, nome: doPedido.salao_nome ?? "atribuído pela equipe", origem: "EQUIPE" }
    : doPedido && vigente?.conteudo.salao ? { id: vigente.conteudo.salao.id, nome: vigente.conteudo.salao.nome, origem: "PROPOSTA" } : null;
  // Etapa 3 r4: estado pronto para a tela reenviar em toda gravação (situação gravada, vigente e marca do rascunho).
  const estado = await estadoDaProposta(tx, tenant.empresaComprovada, propostaId);
  // Etapa 5: situação do pedido da concluída (revisável ou bloqueada, com o caminho: contrato, festa ou pedido).
  const pedido = p.situacao === "CONCLUIDA" ? await situacaoPosConclusao(tx, tenant.empresaComprovada, propostaId) : null;
  return {
    id: p.id,
    estado,
    pedido,
    salaoEfetivo,
    situacao: expirada ? "EXPIRADA" : p.situacao,
    nomeReferencia: p.nome_referencia,
    criadoEm: p.criado_em,
    canceladoEm: p.cancelado_em,
    linkEmitidoEm: p.token_emitido_em,
    fechamentoId,
    /** Orçamento com opções em vigor (publicado): as opções na ordem e, depois da conclusão, a escolhida. null = um pacote só. */
    conjunto: ((opcoesDele) => opcoesDele ? { escolhidaId, opcoes: opcoesDele } : null)(detalhar(conjuntoDaVersao(opcoes, escolhidaId ?? p.versao_vigente_id))),
    vigente: vigente ? {
      id: vigente.id, numero: vigente.numero, versaoBaseId: vigente.versao_base_id, publicadoEm: vigente.publicado_em,
      validaAte: vigente.valida_ate, motivoInterno: vigente.motivo_interno, conteudoHash: vigente.conteudo_hash,
      conteudo: vigente.conteudo, composicao, composicaoConferida,
    } : null,
    rascunho: rascunho ? {
      id: rascunho.id, numero: rascunho.numero, versaoBaseId: rascunho.versao_base_id, validaAte: rascunho.valida_ate,
      motivoInterno: rascunho.motivo_interno, conteudo: rascunho.conteudo, opcoes: detalhar(conjuntoDaVersao(opcoes, rascunho.id)),
    } : null,
    // Etapa 3 (histórico só leitura): quem publicou, validade e valor do contrato de cada versão publicada.
    versoes: versoes.map((v) => ({
      id: v.id, numero: v.numero, publicada: v.publicada, publicadoEm: v.publicado_em,
      publicadoPor: v.publicada ? v.publicado_por_nome : null,
      validaAte: v.publicada ? v.valida_ate : null,
      valorContratoCentavos: v.publicada ? (v.conteudo?.composicao?.valorContratoCentavos ?? null) : null,
      opcao: opcaoDe.has(v.id) ? { conjuntoId: opcaoDe.get(v.id)!.conjuntoId, nome: opcaoDe.get(v.id)!.nome, recomendada: opcaoDe.get(v.id)!.recomendada } : null,
    })),
  };
}
