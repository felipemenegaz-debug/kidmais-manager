import { z } from "zod";
import { dataIsoValida } from "../../disponibilidade/services/horario.utils.ts";
import { LIMITE_CENTAVOS, LIMITE_CONVIDADOS } from "./composicao.ts";

/**
 * Esquemas ESTRITOS (chave desconhecida = 400) das entradas do painel do fechamento negociado (Etapa 2).
 * Dinheiro sempre em CENTAVOS inteiros; datas de calendário; horas HH:MM. A empresa e o usuário nunca vêm daqui: são os
 * da sessão comprovada (Tenant Context).
 */
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const CODIGO_ADICIONAL = /^[A-Z0-9_]{1,80}$/;

const textoAparado = (minimo: number, maximo: number, rotulo: string) =>
  z.string().transform((s) => s.trim()).pipe(z.string().min(minimo, `${rotulo}: mínimo de ${minimo} caracteres.`).max(maximo, `${rotulo}: máximo de ${maximo} caracteres.`));
/**
 * UUID canônico (R2 P2-4): aceita qualquer grafia e devolve em minúsculas, como o PostgreSQL escreve `id::text`. Toda
 * comparação da fatia (em JS ou contra o conteúdo congelado) usa esta forma; maiúsculas se comportam igual a minúsculas.
 */
export const uuidCanonico = z.string().uuid().transform((s) => s.toLowerCase());
const centavos = z.number().int().min(1).max(LIMITE_CENTAVOS);
const centavosOuZero = z.number().int().min(0).max(LIMITE_CENTAVOS);

export const cobrancaSchema = z.discriminatedUnion("modo", [
  z.object({ modo: z.literal("POR_CONVIDADO"), valorPorConvidadoCentavos: centavos }).strict(),
  z.object({ modo: z.literal("VALOR_FECHADO"), valorCentavos: centavos }).strict(),
]);

const adicionalSchema = z.object({
  codigo: z.string().regex(CODIGO_ADICIONAL),
  quantidade: z.number().int().min(1).max(10_000),
  escolhas: z.array(uuidCanonico).max(30).optional(),
}).strict();

const condicaoPixSchema = z.object({
  entradaCentavos: centavosOuZero.nullable(),
  parcelaCentavos: centavos.nullable(),
  quantidadeParcelas: z.number().int().min(1).max(60).nullable(),
}).strict();

const camposDaProposta = {
  nomeReferencia: textoAparado(1, 200, "Nome de referência"),
  unidadeId: uuidCanonico.nullable(),
  data: z.string().refine(dataIsoValida, "Data inválida."),
  configuracaoId: uuidCanonico,
  inicio: z.string().regex(HORA),
  fim: z.string().regex(HORA),
  /**
   * Turno fixo: minutos antes/depois do padrão. Horário livre: minutos desde 00:00 (15:00 = 900), por isso o teto é o último
   * minuto do dia. A agenda confere se o ajuste é o do início escolhido (revalidarHorarioSelecionado).
   */
  ajusteMinutos: z.number().int().min(-720).max(1439),
  pacote: z.string().min(1).max(80),
  convidados: z.number().int().min(1).max(LIMITE_CONVIDADOS),
  minimoFaturavel: z.number().int().min(1).max(LIMITE_CONVIDADOS),
  cobranca: cobrancaSchema,
  adicionais: z.array(adicionalSchema).max(50),
  formaPagamento: z.enum(["PIX_AVISTA", "PIX_PARCELADO", "CARTAO_CIELO"]),
  condicaoPix: condicaoPixSchema.nullable().optional(),
  salaoId: uuidCanonico.nullable().optional(),
  validaAte: z.string().datetime({ offset: true }),
  motivoInterno: textoAparado(3, 2000, "Motivo interno"),
};

function conferir(valor: { adicionais: Array<{ codigo: string }>; formaPagamento: string; condicaoPix?: unknown }, ctx: z.RefinementCtx) {
  const codigos = valor.adicionais.map((a) => a.codigo);
  if (new Set(codigos).size !== codigos.length) ctx.addIssue({ code: "custom", path: ["adicionais"], message: "Adicional repetido." });
  if (valor.condicaoPix != null && valor.formaPagamento !== "PIX_PARCELADO") {
    ctx.addIssue({ code: "custom", path: ["condicaoPix"], message: "Condição de Pix só com Pix parcelado." });
  }
}

export const entradaPropostaSchema = z.object(camposDaProposta).strict().superRefine(conferir);
export type EntradaProposta = z.infer<typeof entradaPropostaSchema>;

/**
 * Preparar e salvar rascunho: a mesma entrada (rascunho guarda o que veio, validado). Etapa 3 (r1 Astra P2): preparar
 * aceita a chave de intenção da tela (texto opaco, o banco guarda só o sha256 na auditoria), para a repetição devolver
 * a mesma proposta em vez de criar outra.
 */
const chaveIntencao = z.string().regex(/^[A-Za-z0-9_.:-]{16,200}$/, "Chave de intenção inválida.");
export const prepararSchema = z.object({ ...camposDaProposta, chaveIntencao: chaveIntencao.optional() }).strict().superRefine(conferir);
/**
 * Etapa 3 r4 (Astra r3, troca de desenho): estado da proposta que a tela viu, OBRIGATÓRIO em toda gravação sobre proposta
 * existente (salvar, publicar, revisar, novo link, cancelar). O serviço compara os três campos sob a trava da proposta,
 * antes de qualquer UPDATE; qualquer diferença = 409 PROPOSTA_ALTERADA, nada gravado. A tela reenvia o `estado` do GET.
 * r5: quatro campos (com a geração do link).
 */
const SITUACOES_GRAVADAS = ["RASCUNHO", "EMITIDA", "CONCLUIDA", "CANCELADA"] as const;
export const estadoEsperadoSchema = z.object({
  situacao: z.enum(SITUACOES_GRAVADAS),
  /** Versão vigente que a tela viu; null explícito quando ainda não há publicação. */
  versaoVigenteId: uuidCanonico.nullable(),
  /** Marca do rascunho que a tela carregou (sha256 calculado pelo servidor); null explícito quando não havia rascunho. */
  marcaRascunho: z.string().regex(/^[0-9a-f]{64}$/, "Marca de rascunho inválida.").nullable(),
  /**
   * Etapa 3 r5 (Astra r4 P1): geração do link que a tela viu (valor opaco calculado pelo servidor; muda na mesma transação
   * da primeira emissão e de cada rotação); null explícito quando ainda não há link.
   */
  geracaoLink: z.string().regex(/^[0-9a-f]{64}$/, "Geração do link inválida.").nullable(),
}).strict();
export type EstadoEsperado = z.infer<typeof estadoEsperadoSchema>;

export const salvarRascunhoSchema = z.object({ ...camposDaProposta, estadoEsperado: estadoEsperadoSchema }).strict().superRefine(conferir);
export const previaSchema = entradaPropostaSchema;

/** Chave de idempotência da publicação: texto opaco do cliente (o banco guarda só o sha256). */
const chavePublicacao = z.string().regex(/^[A-Za-z0-9_.:-]{16,200}$/, "Chave de publicação inválida.");

export const publicarSchema = z.object({
  ...camposDaProposta,
  chavePublicacao,
  /** Estado que a tela viu (r4): substitui a versão-base isolada; entra no resumo da repetição idempotente. */
  estadoEsperado: estadoEsperadoSchema,
  /**
   * r3 (Astra r2 P1): assinatura das condições resolvidas devolvida pela prévia que a Gestão conferiu. A gravação recalcula
   * sob as travas e compara; diferente = 409 CONDICOES_MUDARAM com a prévia nova. Fica fora do resumo da repetição.
   */
  assinaturaCondicoes: z.string().regex(/^[0-9a-f]{64}$/, "Confira a prévia antes de publicar."),
}).strict().superRefine(conferir);
export type EntradaPublicacao = z.infer<typeof publicarSchema>;

/**
 * Orçamento com 2 ou 3 opções (186): os campos comuns são os da proposta; cada opção tem o nome que a família vê, o pacote, a
 * cobrança e os adicionais. O término (`fim`) não vem da tela: segue o pacote de cada opção e quem calcula é o servidor.
 * `recomendada` = posição na lista. As mesmas rotas recebem os dois formatos; a presença de `opcoes` escolhe o esquema.
 */
const opcaoSchema = z.object({
  nome: textoAparado(1, 40, "Nome da opção"),
  pacote: camposDaProposta.pacote,
  cobranca: camposDaProposta.cobranca,
  adicionais: camposDaProposta.adicionais,
}).strict();
const camposDoConjunto = {
  nomeReferencia: camposDaProposta.nomeReferencia, unidadeId: camposDaProposta.unidadeId, data: camposDaProposta.data,
  configuracaoId: camposDaProposta.configuracaoId, inicio: camposDaProposta.inicio,
  // Horário livre: minutos desde 00:00 (14:00 = 840), até o último do dia. O término só sai de um início e ajuste da própria agenda.
  ajusteMinutos: z.number().int().min(-720).max(1439),
  convidados: camposDaProposta.convidados, minimoFaturavel: camposDaProposta.minimoFaturavel, formaPagamento: camposDaProposta.formaPagamento,
  condicaoPix: camposDaProposta.condicaoPix, salaoId: camposDaProposta.salaoId, validaAte: camposDaProposta.validaAte,
  motivoInterno: camposDaProposta.motivoInterno,
  opcoes: z.array(opcaoSchema).min(2, "Monte pelo menos 2 opções.").max(3, "O orçamento leva no máximo 3 opções."),
  recomendada: z.number().int().min(0).max(2),
};
function conferirConjunto(valor: { opcoes: Array<{ nome: string; adicionais: Array<{ codigo: string }> }>; recomendada: number; formaPagamento: string; condicaoPix?: unknown }, ctx: z.RefinementCtx) {
  conferir({ adicionais: [], formaPagamento: valor.formaPagamento, condicaoPix: valor.condicaoPix }, ctx);
  const vistos = new Set<string>();
  valor.opcoes.forEach((o, i) => {
    const nome = o.nome.toLowerCase();
    if (vistos.has(nome)) ctx.addIssue({ code: "custom", path: ["opcoes", i, "nome"], message: "Já existe uma opção com este nome." });
    vistos.add(nome);
    const codigos = o.adicionais.map((a) => a.codigo);
    if (new Set(codigos).size !== codigos.length) ctx.addIssue({ code: "custom", path: ["opcoes", i, "adicionais"], message: "Adicional repetido." });
  });
  if (valor.recomendada >= valor.opcoes.length) ctx.addIssue({ code: "custom", path: ["recomendada"], message: "Marque uma das opções como recomendada." });
}
export const entradaConjuntoSchema = z.object(camposDoConjunto).strict().superRefine(conferirConjunto);
export type EntradaConjunto = z.infer<typeof entradaConjuntoSchema>;
export const prepararConjuntoSchema = z.object({ ...camposDoConjunto, chaveIntencao: chaveIntencao.optional() }).strict().superRefine(conferirConjunto);
export const salvarConjuntoSchema = z.object({ ...camposDoConjunto, estadoEsperado: estadoEsperadoSchema }).strict().superRefine(conferirConjunto);
export const publicarConjuntoSchema = z.object({
  ...camposDoConjunto, chavePublicacao, estadoEsperado: estadoEsperadoSchema,
  // Uma assinatura por opção, em sequência: a recusa diz qual opção mudou desde a prévia.
  assinaturaCondicoes: z.string().regex(/^(?:[0-9a-f]{64}){2,3}$/, "Confira a prévia antes de publicar."),
}).strict().superRefine(conferirConjunto);

/** A entrada traz `opcoes`: é um orçamento com opções (o esquema estrito confere o resto). */
export function temOpcoes(raw: unknown): boolean {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) && Object.hasOwn(raw, "opcoes");
}

export const cancelarSchema = z.object({ motivo: textoAparado(3, 2000, "Motivo"), estadoEsperado: estadoEsperadoSchema }).strict();
export const novoLinkSchema = z.object({ estadoEsperado: estadoEsperadoSchema }).strict();

/**
 * Filtro de unidade das leituras (R1 P2-5): null = todas; "PRINCIPAL" = a principal do regime de unidades (versões com
 * estabelecimento_id NULL); UUID = a unidade (validada pela regra da agenda, `escopoEUnidadesDaEmpresa`).
 */
export const FILTRO_PRINCIPAL = "PRINCIPAL";
const filtroUnidade = z.union([z.literal(FILTRO_PRINCIPAL), uuidCanonico]).nullable();

export const SITUACOES = ["RASCUNHO", "EMITIDA", "EXPIRADA", "CONCLUIDA", "CANCELADA"] as const;
export const listarSchema = z.object({
  situacao: z.enum(SITUACOES).nullable(),
  unidadeId: filtroUnidade,
  data: z.string().refine(dataIsoValida, "Data inválida.").nullable(),
  busca: z.string().transform((s) => s.trim()).pipe(z.string().max(200)).nullable(),
  limite: z.number().int().min(1).max(200),
  /** Etapa 3 (r1 Astra P2): continuação ("Ver mais") depois desta proposta, na ordem estável da lista. */
  apos: uuidCanonico.nullable().optional(),
}).strict();
export type FiltrosLista = z.infer<typeof listarSchema>;

export const daDataSchema = z.object({
  data: z.string().refine(dataIsoValida, "Data inválida."),
  unidadeId: filtroUnidade,
}).strict();
