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
  ajusteMinutos: z.number().int().min(-720).max(720),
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

/** Preparar e salvar rascunho: a mesma entrada (rascunho guarda o que veio, validado). */
export const prepararSchema = entradaPropostaSchema;
export const salvarRascunhoSchema = entradaPropostaSchema;
export const previaSchema = entradaPropostaSchema;

/** Chave de idempotência da publicação: texto opaco do cliente (o banco guarda só o sha256). */
const chavePublicacao = z.string().regex(/^[A-Za-z0-9_.:-]{16,200}$/, "Chave de publicação inválida.");

export const publicarSchema = z.object({
  ...camposDaProposta,
  chavePublicacao,
  /** Versão vigente que a tela viu: null para a primeira publicação; a vigente para a revisão (R2-6). */
  versaoBaseEsperada: uuidCanonico.nullable(),
}).strict().superRefine(conferir);
export type EntradaPublicacao = z.infer<typeof publicarSchema>;

export const cancelarSchema = z.object({ motivo: textoAparado(3, 2000, "Motivo") }).strict();
export const novoLinkSchema = z.object({}).strict();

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
}).strict();
export type FiltrosLista = z.infer<typeof listarSchema>;

export const daDataSchema = z.object({
  data: z.string().refine(dataIsoValida, "Data inválida."),
  unidadeId: filtroUnidade,
}).strict();
