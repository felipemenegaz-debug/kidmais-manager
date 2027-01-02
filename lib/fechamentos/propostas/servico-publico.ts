import { z } from "zod";
import type { DbExecutor } from "../../db/contracts.ts";
import { travarConfiguracaoAgenda } from "../../agenda/trava-configuracao.ts";
import { preferidoInstalado, saloesQueServemNoDestino } from "../../agenda/salao-festa.ts";
import { escopoDaEmpresa } from "../../disponibilidade/escopo.ts";
import { adquirirLockConfirmacaoAgenda } from "../../disponibilidade/repositories/disponibilidade.repository.ts";
import { revalidarHorarioSelecionado } from "../../disponibilidade/services/availability.service.ts";
import { isAvailabilityServiceError } from "../../disponibilidade/services/errors.ts";
import { obterContextoComercial } from "../../comercial/services/pricing.service.ts";
import { PricingServiceError } from "../../comercial/services/errors.ts";
import { faltaEscolha } from "../../comercial/limites-escolhas.ts";
import { buscarClienteCanonicoPorId, registrarEventoHistorico, type ClienteRecord } from "../../clientes/repositories/index.ts";
import { camposFaltantesParaContrato, pessoaJuridicaDisponivel } from "../../clientes/services/index.ts";
import { temNascimento } from "../../clientes/data-nascimento.ts";
import { criarIdentityServiceComAmbiente } from "../../identidade/services/index.ts";
import { exigirModeloCompativelNoFechamento } from "../services/modelo-pj.ts";
import {
  atualizarClienteConfirmado, criarNovoCliente, resolverAniversariante, resolverResponsavelAdicional,
  travarClienteParaVinculo, validarDadosClientePublico, type ContextoCadastroPublico, type DadosClienteFechamentoPublico,
} from "../services/fechamento-publico.service.ts";
import { criarFechamentoNegociadoNaTransacao, type AdicionalNegociado } from "../services/fechamento.service.ts";
import { gravarEscolhasBuffet } from "../services/escolhas-buffet.service.ts";
import { FechamentoServiceError } from "../services/errors.ts";
import type { CategoriaHorario, FormaPagamentoPretendida } from "../repositories/models.ts";
import { conjuntoDaVersao, opcoesDaProposta, versaoDaConclusao, type LinhaOpcao } from "./conjunto.ts";
import { PropostaError } from "./erros.ts";
import { propostaIndisponivel } from "./empresa-publica.ts";
import { selarContextoProposta } from "./contexto-identificacao.ts";
import { exigirPropostasInstaladas, serializacaoEstavel, sha256Hex, type ConteudoProposta } from "./servico-admin.ts";

/**
 * Fechamento negociado por link — lado do CLIENTE (Etapa 4): abrir a proposta pelo token e concluí-la.
 *
 * O token chega só no corpo (a página o lê do `#`). A empresa vem do código do endereço (`empresaDaPropostaPublica`,
 * chamada pela rota) e a proposta é procurada pela empresa E pelo hash do token. A unidade vem da VERSÃO publicada e é
 * conferida no tenant. Nada de motivo interno, autor, ids internos nem nome de referência sai daqui.
 */

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const ORIGEM_AUDITORIA = "PROPOSTA_FECHAMENTO";
const HORARIO_INDISPONIVEL = new Set(["HORARIO_NAO_DISPONIVEL", "SEM_SALAO_PARA_CONVIDADOS"]);

function recusar(codigo: string, mensagem: string, status = 409, detalhes: Record<string, unknown> | null = null): never {
  throw new PropostaError(codigo, mensagem, status, detalhes);
}
function precisaRevisao(motivo: string): never {
  return recusar("PROPOSTA_PRECISA_REVISAO", "Esta proposta precisa ser revisada pelo buffet antes de ser concluída. Fale com a equipe.", 409, { motivo });
}

/**
 * r3 do Astra (P2): a MESMA regra da geração do contrato (`camposFaltantesParaContrato`, usada por `gerarContrato`), sem
 * lista própria: nome ou razão social, CPF ou CNPJ, WhatsApp ou telefone, e-mail e endereço.
 */
function exigirCadastroContratual(cliente: ClienteRecord | null) {
  const faltantes = cliente ? camposFaltantesParaContrato(cliente) : [{ campo: "cliente", label: "cadastro" }];
  if (faltantes.length > 0) {
    recusar("CADASTRO_INCOMPLETO", "Seu cadastro está sem dados obrigatórios do contrato (como contato ou endereço). Autorize a atualização do cadastro com os dados preenchidos ou fale com o buffet.", 409,
      { campos: faltantes.map((c) => c.campo) });
  }
}

/**
 * r3 do Astra (P2): cliente NOVA com documento que já tem cadastro (ou que colide na gravação) recebe a MESMA recusa
 * genérica, sem confirmar o vínculo cadastral: mesmo código, mesmo HTTP e mesmo texto para CPF, CNPJ e corrida no índice.
 * Nada é gravado (a rota desfaz a transação) e a proposta continua aberta.
 */
const RECUSAS_DE_CADASTRO_NOVO = new Set(["CPF_EXISTENTE_REQUER_VALIDACAO", "CNPJ_EXISTENTE_REQUER_VALIDACAO", "PEDIDO_NAO_CONCLUIDO"]);
export const MENSAGEM_CADASTRO_NAO_CONCLUIDO = "Não foi possível concluir com estes dados. Fale com o buffet para continuar.";
async function criarClienteNovaSemRevelar(dados: DadosClienteFechamentoPublico, cadastro: ContextoCadastroPublico, empresaId: string, tx: DbExecutor) {
  try {
    return await criarNovoCliente(dados, cadastro, empresaId, tx);
  } catch (e) {
    if (e instanceof FechamentoServiceError && RECUSAS_DE_CADASTRO_NOVO.has(e.code)) recusar("CADASTRO_NAO_CONCLUIDO", MENSAGEM_CADASTRO_NAO_CONCLUIDO, 409);
    throw e;
  }
}

export const protocoloDoFechamento = (fechamentoId: string) => `KM-${fechamentoId.slice(0, 8).toUpperCase()}`;

// ---------------------------------------------------------------------------------------------------------------------
// Esquemas (estritos: chave desconhecida = 400)

const tokenSchema = z.string().regex(TOKEN, "Link inválido.");
export const abrirSchema = z.object({ token: tokenSchema }).strict();

const texto = (max: number) => z.string().trim().max(max);
const opcional = (max: number) => texto(max).nullable().optional();
const clienteSchema = z.object({
  nomeCompleto: z.string().trim().min(3).max(180),
  cpf: z.string().max(20).default(""),
  cnpj: opcional(20), nomeFantasia: opcional(180), representanteNome: opcional(180), representanteCpf: opcional(20),
  rg: opcional(30), telefone: opcional(30), whatsapp: opcional(30),
  email: z.string().trim().email().max(254),
  cep: z.string().trim().min(8).max(9), logradouro: z.string().trim().min(2).max(200), numero: z.string().trim().min(1).max(20),
  complemento: opcional(120), bairro: z.string().trim().min(2).max(120), cidade: z.string().trim().min(2).max(120),
  uf: z.string().trim().length(2),
}).strict().refine((d) => Boolean(d.cnpj?.trim()) || d.cpf.replace(/\D/g, "").length >= 11, { path: ["cpf"], message: "Informe o CPF." });

/**
 * Campos que o navegador NUNCA manda (valor, unidade, pacote, horário, mínimo, desconto): declarados `never` para a
 * recusa ser explícita (400 DADOS_INVALIDOS), além do `.strict()`.
 */
const PROIBIDOS = [
  "valor", "valorTotal", "valorProposto", "valorCombinado", "totalExibidoCentavos", "valorPorConvidado", "cobranca", "composicao",
  "estabelecimentoId", "unidade", "unidadeId", "pacote", "pacoteId", "horarioInicio", "horarioFim", "inicio", "fim", "data", "dataFesta",
  "configuracaoId", "convidados", "minimoFaturavel", "desconto", "descontoPercentual", "formaPagamento", "condicaoPix", "salaoId",
] as const;
const nuncas = Object.fromEntries(PROIBIDOS.map((k) => [k, z.never().optional()])) as Record<(typeof PROIBIDOS)[number], z.ZodOptional<z.ZodNever>>;

export const concluirSchema = z.object({
  token: tokenSchema,
  versaoId: z.string().uuid().transform((s) => s.toLowerCase()),
  conteudoHash: z.string().regex(/^[0-9a-f]{64}$/),
  chaveIntencao: z.string().min(16).max(200),
  identidade: z.discriminatedUnion("tipo", [
    z.object({ tipo: z.literal("NOVO_CLIENTE") }).strict(),
    // Prova ausente ou em branco não é erro de formato: é falta de identidade (401 IDENTIDADE_OBRIGATORIA, P2-6 do Astra r1).
    z.object({ tipo: z.literal("CLIENTE_EXISTENTE"), provaToken: z.string().max(512).nullable().optional(), atualizarCadastro: z.boolean() }).strict(),
  ]),
  cliente: clienteSchema,
  // Com a data de nascimento, a idade é recalculada: a digitada não conta, não recusa e não muda o resumo da repetição.
  aniversariante: z.preprocess((a) => a && typeof a === "object" && temNascimento((a as Record<string, unknown>).dataNascimento) ? { ...a, idade: null } : a, z.object({
    aniversarianteIdExistente: z.string().uuid().nullable().optional(),
    nome: z.string().trim().max(180),
    idade: z.number().int().min(0).max(120).nullable().optional(),
    dataNascimento: z.string().date().nullable().optional(),
  }).strict()),
  temaFesta: opcional(200),
  responsavelAdicionalNome: opcional(180),
  observacoesCliente: opcional(2000),
  buffet: z.discriminatedUnion("modo", [
    z.object({ modo: z.literal("DEPOIS") }).strict(),
    z.object({ modo: z.literal("AGORA"), escolhas: z.array(z.string().regex(/^b[0-9a-f]{20}$/)).max(40 * 30) }).strict(),
  ]),
  ...nuncas,
}).strict();
export type EntradaConclusao = z.infer<typeof concluirSchema>;

// ---------------------------------------------------------------------------------------------------------------------
// Leitura da proposta pelo token

type LinhaPublica = {
  id: string; situacao: string; versao_vigente_id: string | null; chave_conclusao: string | null; resumo_conclusao: string | null;
  versao_id: string | null; conteudo: ConteudoProposta | null; conteudo_hash: string | null; valida_ate: string | null; vencida: boolean | null;
  estabelecimento_id: string | null; pacote_id: string | null; tabela_preco_id: string | null; preco_pacote_id: string | null;
};

async function propostaPeloToken(tx: DbExecutor, empresaId: string, token: string, travar: boolean): Promise<LinhaPublica | null> {
  // A proposta é travada SOZINHA (FOR UPDATE OF p): a versão não é travada (publicada é imutável).
  return (await tx.query<LinhaPublica>(
    `SELECT p.id::text AS id, p.situacao, p.versao_vigente_id::text AS versao_vigente_id, p.chave_conclusao, p.resumo_conclusao,
            v.id::text AS versao_id, v.conteudo, v.conteudo_hash, v.valida_ate::text AS valida_ate,
            (v.valida_ate <= clock_timestamp()) AS vencida, v.estabelecimento_id::text AS estabelecimento_id,
            v.pacote_id::text AS pacote_id, v.tabela_preco_id::text AS tabela_preco_id, v.preco_pacote_id::text AS preco_pacote_id
       FROM propostas_fechamento p
       LEFT JOIN proposta_fechamento_versoes v ON v.id = p.versao_vigente_id AND v.empresa_id = p.empresa_id AND v.publicada
      WHERE p.empresa_id = $1::uuid AND p.token_hash = $2
      ${travar ? "FOR UPDATE OF p" : ""}`, [empresaId, sha256Hex(token)])).rows[0] ?? null;
}

type VersaoPublica = Pick<LinhaPublica, "versao_id" | "conteudo" | "conteudo_hash" | "valida_ate" | "estabelecimento_id" | "pacote_id" | "tabela_preco_id" | "preco_pacote_id">;

/**
 * Orçamento com opções (186): as opções publicadas JUNTO com a vigente, na ordem, com a versão de cada uma; null = um pacote só.
 * A proposta já foi achada pela empresa e pelo token; versão de outro conjunto, de outra proposta ou de outra empresa não entra.
 */
async function opcoesEmVigor(tx: DbExecutor, empresaId: string, p: LinhaPublica): Promise<Array<{ opcao: LinhaOpcao; versao: VersaoPublica }> | null> {
  const conjunto = conjuntoDaVersao(await opcoesDaProposta(tx, empresaId, p.id), p.versao_id);
  if (!conjunto) return null;
  const versoes = (await tx.query<VersaoPublica>(
    `SELECT v.id::text AS versao_id, v.conteudo, v.conteudo_hash, v.valida_ate::text AS valida_ate, v.estabelecimento_id::text AS estabelecimento_id,
            v.pacote_id::text AS pacote_id, v.tabela_preco_id::text AS tabela_preco_id, v.preco_pacote_id::text AS preco_pacote_id
       FROM proposta_fechamento_versoes v
      WHERE v.empresa_id = $1::uuid AND v.proposta_id = $2::uuid AND v.publicada AND v.id = ANY($3::uuid[])`,
    [empresaId, p.id, conjunto.map((o) => o.versaoId)])).rows;
  const porId = new Map(versoes.map((v) => [v.versao_id, v]));
  // Conjunto incompleto nunca é oferecido pela metade (a 186 publica todas juntas).
  if (conjunto.some((o) => !porId.has(o.versaoId))) throw propostaIndisponivel();
  return conjunto.map((opcao) => ({ opcao, versao: porId.get(opcao.versaoId)! }));
}

/** Unidade da VERSÃO conferida no tenant (R3-2): a mesma decisão de escopo; divergente ou inválida = indisponível. */
async function unidadeDaVersao(tx: DbExecutor, empresaId: string, estabelecimentoId: string | null) {
  try {
    const escopo = await escopoDaEmpresa(tx, empresaId, estabelecimentoId, { exigirUnidade: true });
    if ((escopo.estabelecimentoId ?? null) !== (estabelecimentoId ?? null)) return null;
    return escopo;
  } catch {
    return null;
  }
}

/** Orçamento com opções já concluído: nome e valor da opção que virou pedido; null = um pacote só. */
async function opcaoConcluida(tx: DbExecutor, empresaId: string, propostaId: string) {
  const opcoes = await opcoesDaProposta(tx, empresaId, propostaId);
  if (!opcoes.length) return null;
  const versaoId = await versaoDaConclusao(tx, empresaId, propostaId);
  const opcao = opcoes.find((o) => o.versaoId === versaoId);
  if (!opcao) return null;
  const versao = (await tx.query<{ conteudo: ConteudoProposta }>(
    `SELECT conteudo FROM proposta_fechamento_versoes WHERE id = $1::uuid AND empresa_id = $2::uuid AND proposta_id = $3::uuid AND publicada`,
    [versaoId, empresaId, propostaId])).rows[0];
  return versao ? { nome: opcao.nome, valorContratoCentavos: versao.conteudo.composicao.valorContratoCentavos } : null;
}

async function protocoloDaProposta(tx: DbExecutor, empresaId: string, propostaId: string) {
  const f = (await tx.query<{ id: string }>(
    `SELECT id::text AS id FROM fechamentos WHERE empresa_id = $1::uuid AND proposta_id = $2::uuid`, [empresaId, propostaId])).rows[0];
  return f ? protocoloDoFechamento(f.id) : null;
}

/** O que o cliente vê: a proposta como publicada, sem ids internos, motivo, autor nem nome de referência. */
export function vistaDoCliente(c: ConteudoProposta, versaoId: string, conteudoHash: string) {
  return {
    situacao: "EMITIDA" as const,
    versaoId, conteudoHash, validaAte: c.validaAte,
    unidade: c.unidade ? { nome: c.unidade.nome } : null,
    data: c.data, inicio: c.inicio, fim: c.fim, periodoNome: c.periodoNome,
    salao: c.salao ? { nome: c.salao.nome } : null,
    pacote: { nome: c.pacote.nome },
    convidados: { ...c.convidados },
    cobranca: { ...c.cobranca },
    composicao: { ...c.composicao },
    adicionais: c.adicionais.map((a) => ({
      nome: a.nome, unidadeCobranca: a.unidadeCobranca, quantidade: a.quantidade, quantidadeCobrada: a.quantidadeCobrada,
      valorUnitarioCentavos: a.valorUnitarioCentavos, valorTotalCentavos: a.valorTotalCentavos, observacao: a.observacao,
    })),
    pacoteComposicao: {
      inclusos: c.pacoteComposicao.inclusos.map((i) => ({ nome: i.nome })),
      itensEspecificos: c.pacoteComposicao.itensEspecificos.map((i) => ({ nome: i.nome })),
      buffet: c.pacoteComposicao.buffet.map((b) => ({
        codigo: b.codigo, nome: b.nome, escolhasMin: b.escolhasMin, escolhasMax: b.escolhasMax,
        opcoes: b.opcoes.map((o) => ({ chave: o.chave, nome: o.itemNome })),
      })),
    },
    pagamento: { forma: c.pagamento.forma, descontoPercentual: c.pagamento.descontoPercentual, condicaoPix: c.pagamento.condicaoPix },
  };
}
export type VistaProposta = ReturnType<typeof vistaDoCliente>;

/** Uma opção do orçamento para a família: a vista de sempre, com o nome e o selo de recomendada. */
export type VistaOpcao = VistaProposta & { nome: string; recomendada: boolean };

export type RespostaAbrir =
  /** `opcoes` só no orçamento com 2 ou 3; os campos de cima são os da recomendada. */
  | (VistaProposta & { contextoIdentificacao: string | null; opcoes?: VistaOpcao[] })
  | { situacao: "EXPIRADA" }
  /** `opcao` só no orçamento com 2 ou 3: a que virou pedido, como a família a escolheu (a revisão posterior não muda isto). */
  | { situacao: "CONCLUIDA"; protocolo: string | null; opcao?: { nome: string; valorContratoCentavos: number } };

/**
 * Abre a proposta (leitura): mesma recusa para token inexistente, de outra empresa, substituído e proposta cancelada.
 * Só o token VIGENTE de proposta vencida recebe o aviso de vencimento, sem valores (R2-4).
 */
export async function abrirProposta(tx: DbExecutor, empresaId: string, raw: unknown): Promise<RespostaAbrir> {
  const parsed = abrirSchema.safeParse(raw);
  if (!parsed.success) throw propostaIndisponivel();
  await exigirPropostasInstaladas(tx);
  const p = await propostaPeloToken(tx, empresaId, parsed.data.token, false);
  if (!p) throw propostaIndisponivel();
  if (p.situacao === "CONCLUIDA") {
    const opcao = await opcaoConcluida(tx, empresaId, p.id);
    return { situacao: "CONCLUIDA", protocolo: await protocoloDaProposta(tx, empresaId, p.id), ...(opcao ? { opcao } : {}) };
  }
  if (p.situacao !== "EMITIDA" || !p.conteudo || !p.versao_id || !p.conteudo_hash) throw propostaIndisponivel();
  if (!(await unidadeDaVersao(tx, empresaId, p.estabelecimento_id))) throw propostaIndisponivel();
  if (p.vencida) return { situacao: "EXPIRADA" };
  // Contexto curto e selado da identificação (P1-1): só uma abertura VÁLIDA (EMITIDA, vigente, unidade conferida) o recebe,
  // preso ao hash DESTE token (r2, P1): gerar novo link revoga o selo da abertura anterior.
  const opcoes = await opcoesEmVigor(tx, empresaId, p);
  return {
    ...vistaDoCliente(p.conteudo, p.versao_id, p.conteudo_hash), contextoIdentificacao: selarContextoProposta(empresaId, p.id, sha256Hex(parsed.data.token)),
    ...(opcoes ? { opcoes: opcoes.map(({ opcao, versao }) => ({ ...vistaDoCliente(versao.conteudo!, versao.versao_id!, versao.conteudo_hash!),
      nome: opcao.nome, recomendada: opcao.recomendada })) } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Conclusão

export type ContextoPublico = { requestId: string | null; ip: string | null; userAgent: string | null };

/** Repetição válida: só o protocolo e o indicador (HTTP 200), sem afirmar estado comercial (P2-5). Criação: 201. */
export type RespostaConclusao = { protocolo: string; status: string; repetida: false } | { protocolo: string; repetida: true };

/** Escolhas do buffet resolvidas contra as opções da VERSÃO (R3-6), pelos nomes publicados. */
async function escolhasDaVersao(tx: DbExecutor, versaoId: string, conteudo: ConteudoProposta, buffet: EntradaConclusao["buffet"]) {
  if (buffet.modo === "DEPOIS") return { status: "PENDENTE" as const, resolvidas: null };
  const chaves = buffet.escolhas;
  if (new Set(chaves).size !== chaves.length) recusar("BUFFET_INVALIDO", "Escolhas do buffet inválidas.", 400);
  const linhas = (await tx.query<{ chave: string; categoria_id: string; item_id: string; categoria_nome_publicado: string; item_nome_publicado: string }>(
    `SELECT chave, categoria_id::text AS categoria_id, item_id::text AS item_id, categoria_nome_publicado, item_nome_publicado
       FROM proposta_fechamento_versao_buffet WHERE versao_id = $1::uuid ORDER BY ordem`, [versaoId])).rows;
  const porChave = new Map(linhas.map((l) => [l.chave, l]));
  const categorias = conteudo.pacoteComposicao.buffet;
  const codigoDe = new Map(categorias.map((c) => [c.categoriaId, c.codigo]));
  const porCodigo: Record<string, string[]> = {};
  const aplicadas = chaves.map((chave) => {
    const l = porChave.get(chave);
    const codigo = l ? codigoDe.get(l.categoria_id) : undefined;
    if (!l || !codigo) recusar("BUFFET_INVALIDO", "Opção de buffet indisponível nesta proposta.", 409);
    (porCodigo[codigo] ??= []).push(l.item_id);
    return { categoria: codigo, categoriaId: l.categoria_id, categoriaNome: l.categoria_nome_publicado, itemId: l.item_id, itemNome: l.item_nome_publicado };
  });
  const regras = categorias.map((c) => ({ codigo: c.codigo, nome: c.nome, min: c.escolhasMin, max: c.escolhasMax }));
  const acima = regras.find((r) => (porCodigo[r.codigo]?.length ?? 0) > r.max);
  if (acima) recusar("BUFFET_INVALIDO", `${acima.nome}: escolha no máximo ${acima.max}.`, 409);
  const pendencia = faltaEscolha(regras, porCodigo);
  if (pendencia) recusar("BUFFET_INVALIDO", pendencia, 409);
  if (!aplicadas.length) return { status: "DEFINIDO" as const, resolvidas: null };
  // Mesmos campos de texto do fluxo comum (resolverEscolhasBuffet), com os nomes PUBLICADOS na versão.
  const nomes = (codigo: string) => aplicadas.filter((e) => e.categoria === codigo).map((e) => e.itemNome).join(", ") || null;
  const conhecidos = ["SALGADOS", "BEBIDAS", "DOCES", "MASSA_BOLO", "RECHEIO_BOLO", "LEMBRANCINHAS", "EMPRATADOS", "BOMBONS"];
  const outros = [...new Set(aplicadas.filter((e) => !conhecidos.includes(e.categoria)).map((e) => e.categoria))]
    .map((codigo) => `${aplicadas.find((e) => e.categoria === codigo)!.categoriaNome}: ${nomes(codigo)}`).join("; ");
  return {
    status: "DEFINIDO" as const,
    resolvidas: {
      aplicadas,
      campos: {
        buffetSalgados: nomes("SALGADOS"), buffetDoces: nomes("DOCES"), buffetBebidas: nomes("BEBIDAS"),
        buffetBolo: [nomes("MASSA_BOLO") && `Massa: ${nomes("MASSA_BOLO")}`, nomes("RECHEIO_BOLO") && `Recheio: ${nomes("RECHEIO_BOLO")}`].filter(Boolean).join("; ") || null,
        buffetLembrancinha: nomes("LEMBRANCINHAS"), buffetEmpratado: nomes("EMPRATADOS"), buffetBombom: nomes("BOMBONS"),
        buffetOutros: outros || null,
      },
      outros,
    },
  };
}

type Referencia = {
  tabelaPrecoId: string; tabelaCodigo: string; tabelaNome: string; precoPacoteId: string; tipoCalculo: string;
  convidadosMin: number; convidadosMax: number | null; categoriaLinha: string; valorLinha: number; categoriaHorario: CategoriaHorario;
};

/**
 * Reancoragem da referência estrutural (R2-7; P2-1 do Astra r1), sem regra comercial: a tabela vigente na data AGORA.
 * - PACOTE: mesma tabela e linha congelada ainda coerente (mesmo pacote e tabela) = mantém a congelada; senão, outra linha
 *   do MESMO pacote na tabela resultante, com a ordem da publicação; sem linha = revisão.
 * - CADA ADICIONAL, separado: o par adicional/preço congelado continua se for coerente com a tabela resultante (o que a
 *   guarda da 053 confere no INSERT); senão, outra linha de preço do MESMO adicional nessa tabela; sem nenhuma = revisão.
 * Os valores cobrados são sempre os PUBLICADOS na versão: só as referências mudam. Revisão = 409 PROPOSTA_PRECISA_REVISAO.
 */
type AdicionalDaVersao = { adicional_id: string; preco_adicional_id: string };
type VersaoReferencia = Pick<LinhaPublica, "pacote_id" | "tabela_preco_id" | "preco_pacote_id">;
async function reancorar(tx: DbExecutor, empresaId: string, c: ConteudoProposta, v: VersaoReferencia, adicionaisVersao: AdicionalDaVersao[]) {
  let tabelaId: string; let categoriaHorario: string;
  try {
    const ctx = await obterContextoComercial({ data: c.data, configuracaoAgendaId: c.configuracaoId, empresaId }, tx);
    tabelaId = ctx.tabelaPreco.id; categoriaHorario = ctx.categoriaHorario;
  } catch (erro) {
    if (erro instanceof PricingServiceError) precisaRevisao("TABELA_OU_CATEGORIA");
    throw erro;
  }
  let referencia: Referencia | null = null;
  if (tabelaId === v.tabela_preco_id) {
    const ok = (await tx.query(`SELECT 1 FROM precos_pacote WHERE id = $1::uuid AND tabela_preco_id = $2::uuid AND pacote_id = $3::uuid`,
      [v.preco_pacote_id, v.tabela_preco_id, v.pacote_id])).rowCount === 1;
    if (ok) {
      const r = c.referenciaEstrutural;
      referencia = { tabelaPrecoId: r.tabelaPrecoId, tabelaCodigo: r.tabelaCodigo, tabelaNome: r.tabelaNome, precoPacoteId: r.precoPacoteId,
        tipoCalculo: r.tipoCalculo, convidadosMin: r.convidadosMin, convidadosMax: r.convidadosMax, categoriaLinha: r.categoriaLinha,
        valorLinha: r.valorLinhaCentavos / 100, categoriaHorario: r.categoriaHorario as CategoriaHorario };
    }
  }
  if (!referencia) {
    const linha = (await tx.query<{ id: string; tabela_codigo: string; tabela_nome: string; tipo_calculo: string;
      convidados_min: number; convidados_max: number | null; categoria_horario: string; valor: string }>(
      `SELECT pp.id::text AS id, t.codigo AS tabela_codigo, t.nome AS tabela_nome, pp.tipo_calculo,
              pp.convidados_min, pp.convidados_max, pp.categoria_horario, pp.valor::text AS valor
         FROM precos_pacote pp JOIN tabelas_preco t ON t.id = pp.tabela_preco_id
        WHERE pp.tabela_preco_id = $1::uuid AND pp.pacote_id = $2::uuid
        ORDER BY (pp.categoria_horario = $3) DESC NULLS LAST,
                 (pp.convidados_min <= $4 AND (pp.convidados_max IS NULL OR pp.convidados_max >= $4)) DESC,
                 pp.ativo DESC, pp.convidados_min, pp.id
        LIMIT 1`, [tabelaId, v.pacote_id, categoriaHorario, c.convidados.reais])).rows[0];
    if (!linha) precisaRevisao("PACOTE_SEM_LINHA_NA_TABELA");
    referencia = { tabelaPrecoId: tabelaId, tabelaCodigo: linha.tabela_codigo, tabelaNome: linha.tabela_nome, precoPacoteId: linha.id,
      tipoCalculo: linha.tipo_calculo, convidadosMin: Number(linha.convidados_min),
      convidadosMax: linha.convidados_max === null ? null : Number(linha.convidados_max),
      categoriaLinha: linha.categoria_horario, valorLinha: Number(linha.valor), categoriaHorario: categoriaHorario as CategoriaHorario };
  }
  // Cada par adicional/preço contra a tabela RESULTANTE (a do fechamento), adicional da própria empresa.
  const precoDoAdicional = new Map<string, string>();
  for (const a of adicionaisVersao) {
    const preco = (await tx.query<{ id: string }>(
      `SELECT pa.id::text AS id
         FROM precos_adicional pa JOIN adicionais ad ON ad.id = pa.adicional_id AND ad.empresa_id = $4::uuid
        WHERE pa.adicional_id = $1::uuid AND pa.tabela_preco_id = $2::uuid
        ORDER BY (pa.id = $3::uuid) DESC,
                 (pa.convidados_min <= $5 AND (pa.convidados_max IS NULL OR pa.convidados_max >= $5)) DESC,
                 pa.ativo DESC, pa.convidados_min, pa.id
        LIMIT 1`, [a.adicional_id, referencia.tabelaPrecoId, a.preco_adicional_id, empresaId, c.convidados.reais])).rows[0];
    if (!preco) precisaRevisao("ADICIONAL_SEM_PRECO_NA_TABELA");
    precoDoAdicional.set(a.adicional_id, preco.id);
  }
  return { referencia, precoDoAdicional };
}

/**
 * Campos comerciais e físicos de uma versão PUBLICADA para o fechamento negociado: referência reancorada (R2-7), itens com
 * os valores publicados, fotografia do pacote (descrição e duração congeladas, P2-2), composição publicada, convidados,
 * totais e pagamento. Extraído da conclusão (etapa 4) sem mudar o resultado, para a revisão pós-conclusão (etapa 5) aplicar
 * exatamente a mesma regra ao fechamento existente.
 */
export async function camposComerciaisDaVersao(
  tx: DbExecutor, empresaId: string, versao: VersaoReferencia & { id: string }, c: ConteudoProposta,
) {
  const adicionaisVersao = (await tx.query<{ adicional_id: string; preco_adicional_id: string; nome_aplicado: string; unidade_cobranca_aplicada: string;
    quantidade: number; valor_unitario_aplicado: string; valor_total: string }>(
    `SELECT adicional_id::text AS adicional_id, preco_adicional_id::text AS preco_adicional_id, nome_aplicado, unidade_cobranca_aplicada,
            quantidade, valor_unitario_aplicado::text AS valor_unitario_aplicado, valor_total::text AS valor_total
       FROM proposta_fechamento_versao_adicionais WHERE versao_id = $1::uuid ORDER BY nome_aplicado, adicional_id`, [versao.id])).rows;
  const { referencia, precoDoAdicional } = await reancorar(tx, empresaId, c, versao, adicionaisVersao);
  const observacoesPorAdicional = new Map(c.adicionais.map((a) => [a.adicionalId, a.observacao]));
  const adicionais: AdicionalNegociado[] = adicionaisVersao.map((a) => ({
    adicionalId: a.adicional_id, precoAdicionalId: precoDoAdicional.get(a.adicional_id) ?? precisaRevisao("ADICIONAL_SEM_PRECO_NA_TABELA"), nomeAplicado: a.nome_aplicado,
    unidadeCobrancaAplicada: a.unidade_cobranca_aplicada, quantidade: Number(a.quantidade),
    valorUnitarioCentavos: Math.round(Number(a.valor_unitario_aplicado) * 100), valorTotalCentavos: Math.round(Number(a.valor_total) * 100),
    observacoes: observacoesPorAdicional.get(a.adicional_id) ?? null,
  }));
  return {
    propostaVersaoId: versao.id,
    dataEvento: c.data, horarioInicio: c.inicio, horarioFim: c.fim, configuracaoAgendaId: c.configuracaoId,
    pacoteId: versao.pacote_id!,
    referencia,
    // Descrição e duração CONGELADAS na versão (P2-2); versão publicada antes disso não as tem: campo opcional ausente (null).
    pacoteFotografia: { id: c.pacote.id, codigo: c.pacote.codigo, nome: c.pacote.nome,
      descricao: c.pacote.descricao ?? null, duracaoMinutos: c.pacote.duracaoMinutos ?? null },
    composicaoPublicada: {
      inclusos: c.pacoteComposicao.inclusos,
      buffet: c.pacoteComposicao.buffet.map(({ categoriaId, codigo, nome, modo, escolhasMin, escolhasMax }) => ({ categoriaId, codigo, nome, modo, escolhasMin, escolhasMax })),
      itensEspecificos: c.pacoteComposicao.itensEspecificos,
    },
    convidados: c.convidados.reais, convidadosFaturados: c.convidados.faturados,
    pacoteCentavos: c.composicao.pacoteCentavos, adicionaisCentavos: c.composicao.adicionaisCentavos, totalCentavos: c.composicao.totalCentavos,
    adicionais,
    forma: c.pagamento.forma as FormaPagamentoPretendida,
    descontoPercentual: c.pagamento.descontoPercentual,
    condicaoPix: c.pagamento.condicaoPix,
    // 153 (Astra r1 P2-2): a promoção congelada na versão vai para a condição junto com o percentual.
    promocao: c.pagamento.promocao ?? null,
  };
}

/**
 * Conclusão pelo cliente. Ordem das travas (desenho da Etapa 4):
 *  1. empresa FOR KEY SHARE e 2. configuração da agenda compartilhada (travarConfiguracaoAgenda KEY_SHARE);
 *  3. proposta FOR UPDATE (pela empresa e pelo hash do token);
 *  4. REPETIÇÃO (mesma chave e mesmo resumo = só o protocolo; antes de prova, agenda e validade);
 *  5. situação, versão (no orçamento com opções, a escolhida entre as publicadas juntas), hash e validade (relógio corrente);
 *  6. cliente (prova/cadastro, FOR NO KEY UPDATE); 7. aniversariante; 8. data (advisory);
 *  9. revalidação física e salão da VERSÃO (sem regra comercial); 10. reancoragem da referência (R2-7);
 * 11. unidade publicada × a que o Core gravaria (R4-2); 12. a escolhida vira a vigente e INSERT do fechamento; 13. proposta CONCLUIDA.
 */
export async function concluirProposta(tx: DbExecutor, empresaId: string, raw: unknown, ctx: ContextoPublico): Promise<RespostaConclusao> {
  const entrada = concluirSchema.parse(raw);
  validarDadosClientePublico(entrada.cliente as DadosClienteFechamentoPublico);
  await exigirPropostasInstaladas(tx);

  // 1–2.
  await travarConfiguracaoAgenda(tx, empresaId, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
  // 3.
  const p = await propostaPeloToken(tx, empresaId, entrada.token, true);
  if (!p) throw propostaIndisponivel();

  // 4. Repetição: chave (hash) e resumo estável da entrada inteira, sem a chave.
  const { chaveIntencao, ...semChave } = entrada;
  const chaveHash = sha256Hex(chaveIntencao);
  const resumo = sha256Hex(serializacaoEstavel(semChave));
  if (p.chave_conclusao !== null) {
    if (p.chave_conclusao === chaveHash && p.resumo_conclusao === resumo) {
      const protocolo = await protocoloDaProposta(tx, empresaId, p.id);
      if (protocolo) return { protocolo, repetida: true };
    }
    recusar("PROPOSTA_JA_CONCLUIDA", "Esta proposta já foi concluída. Fale com o buffet se precisar de ajuda.", 409);
  }

  // 5.
  if (p.situacao === "CONCLUIDA") recusar("PROPOSTA_JA_CONCLUIDA", "Esta proposta já foi concluída. Fale com o buffet se precisar de ajuda.", 409);
  if (p.situacao !== "EMITIDA" || !p.conteudo || !p.versao_id || !p.conteudo_hash) throw propostaIndisponivel();
  // O navegador só diz QUAL opção; valores, pacote e cardápio são os da versão dela, congelada na publicação.
  const versaoVigenteId = p.versao_id;
  const opcoes = await opcoesEmVigor(tx, empresaId, p);
  const escolhida = opcoes?.find((o) => o.versao.versao_id === entrada.versaoId) ?? null;
  if (escolhida) Object.assign(p, escolhida.versao);
  if (p.versao_id !== entrada.versaoId || p.conteudo_hash !== entrada.conteudoHash) {
    recusar("PROPOSTA_REVISADA", "O buffet publicou uma revisão desta proposta. Confira a nova versão antes de concluir.", 409);
  }
  const vigente = (await tx.query<{ ok: boolean }>(`SELECT $1::timestamptz > clock_timestamp() AS ok`, [p.valida_ate])).rows[0]?.ok === true;
  if (!vigente) recusar("PROPOSTA_VENCIDA", "O prazo desta proposta terminou. Fale com o buffet para receber uma nova.", 409);
  const c = p.conteudo;
  const escopo = (await unidadeDaVersao(tx, empresaId, p.estabelecimento_id)) ?? precisaRevisao("UNIDADE");

  // 6. Cliente: prova (existente) ou cadastro novo, empresa, modelo PJ e trava da cliente antes da data (R3-3).
  const dados = entrada.cliente as DadosClienteFechamentoPublico;
  const cadastro: ContextoCadastroPublico = {
    identidade: entrada.identidade.tipo === "CLIENTE_EXISTENTE"
      ? { tipo: "CLIENTE_EXISTENTE", provaToken: (entrada.identidade.provaToken ?? "").trim(), atualizarCadastro: entrada.identidade.atualizarCadastro }
      : { tipo: "NOVO_CLIENTE" },
    requestId: ctx.requestId, ip: ctx.ip, userAgent: ctx.userAgent, cpfSemRevelarCadastro: true,
  };
  if (dados.cnpj?.trim() && !(await pessoaJuridicaDisponivel(tx))) {
    throw new FechamentoServiceError("PJ_INDISPONIVEL", "Pessoa jurídica ainda não está disponível nesta instalação.", 409, { motivo: "MIGRACAO_PENDENTE" });
  }
  let cliente: ClienteRecord;
  let provaToken: string | null = null;
  // Como no fluxo público de hoje: o serviço de identidade só nasce com prova (CLIENTE_EXISTENTE). Cliente nova não depende do
  // OTP (no staging com OTP desligado, criar o serviço já recusa com 503 e travaria a cliente nova).
  let identityService: ReturnType<typeof criarIdentityServiceComAmbiente> | null = null;
  if (entrada.identidade.tipo === "CLIENTE_EXISTENTE") {
    provaToken = (entrada.identidade.provaToken ?? "").trim();
    if (provaToken.length < 32) throw new FechamentoServiceError("IDENTIDADE_OBRIGATORIA", "Confirme sua identidade antes de concluir.", 401);
    identityService = criarIdentityServiceComAmbiente(async () => {});
    const resolvida = await identityService.resolverClientePorProva(provaToken, tx);
    const canonico = await buscarClienteCanonicoPorId(resolvida.clienteId, tx);
    if (!canonico) throw new FechamentoServiceError("IDENTIDADE_OBRIGATORIA", "O Cliente validado não está mais disponível.", 409);
    if (canonico.empresaId === null || canonico.empresaId !== empresaId) {
      throw new FechamentoServiceError("EMPRESA_INCOMPATIVEL", "Este cadastro não pode ser usado nesta contratação. Fale com a equipe.", 409);
    }
    cliente = (await atualizarClienteConfirmado(canonico, dados, cadastro, tx)).cliente;
  } else {
    cliente = await criarClienteNovaSemRevelar(dados, cadastro, empresaId, tx);
  }
  await exigirModeloCompativelNoFechamento(tx, cliente);
  await travarClienteParaVinculo(tx, cliente.id);
  // r2 (P2): o cadastro EFETIVO (mantido ou atualizado), relido sob a trava da cliente, precisa ter os campos do contrato.
  // Validar só o corpo não basta: sem autorização, o registro do banco fica como está. Recusa ANTES de consumir a prova.
  exigirCadastroContratual(await buscarClienteCanonicoPorId(cliente.id, tx));

  // 7.
  const aniversariante = await resolverAniversariante(cliente, {
    aniversarianteIdExistente: entrada.aniversariante.aniversarianteIdExistente ?? null,
    nome: entrada.aniversariante.nome, temaPadrao: entrada.temaFesta ?? null,
    dataNascimento: entrada.aniversariante.dataNascimento ?? null, idadeInformada: entrada.aniversariante.idade ?? null,
  }, c.data, cadastro, tx);
  const responsavel = await resolverResponsavelAdicional(cliente, entrada.responsavelAdicionalNome, cadastro, tx);

  // 8.
  await adquirirLockConfirmacaoAgenda(c.data, tx);

  // 9. Físico: horário livre na unidade da versão, com os convidados reais; salão da VERSÃO (sem trocar por outro).
  try {
    await revalidarHorarioSelecionado({
      data: c.data, configuracaoId: c.configuracaoId, inicio: c.inicio, fim: c.fim, ajusteMinutos: c.ajusteMinutos,
      pacoteCodigo: c.pacote.codigo, incluirCombinados: true, convidados: c.convidados.reais,
    }, tx, escopo);
  } catch (erro) {
    if (isAvailabilityServiceError(erro) && (HORARIO_INDISPONIVEL.has(erro.code) || erro.httpStatus === 409)) {
      recusar("HORARIO_INDISPONIVEL", "Este horário não está mais disponível. Fale com o buffet.", 409);
    }
    throw erro;
  }
  const servem = await saloesQueServemNoDestino(tx, {
    data: c.data, inicio: c.inicio, fim: c.fim, configuracaoId: c.configuracaoId, pacoteId: p.pacote_id!,
    empresaId, estabelecimentoId: p.estabelecimento_id, convidados: c.convidados.reais,
  }, c.salao?.id ?? null);
  if (servem === null) {
    if (c.salao) precisaRevisao("SALAO_NAO_SE_APLICA");
  } else {
    if (!c.salao) precisaRevisao("SALAO_AGORA_EXIGIDO");
    if (!servem.some((s) => s.id === c.salao!.id)) {
      recusar("SALAO_INDISPONIVEL", "O salão desta proposta não está mais disponível neste horário. Fale com o buffet.", 409);
    }
  }
  if (c.salao && !(await preferidoInstalado(tx))) precisaRevisao("SALAO_SEM_106");

  // 10. Referência reancorada e itens da versão (o mesmo montador da revisão pós-conclusão, etapa 5).
  const comerciais = await camposComerciaisDaVersao(tx, empresaId, { id: p.versao_id, pacote_id: p.pacote_id, tabela_preco_id: p.tabela_preco_id, preco_pacote_id: p.preco_pacote_id }, c);

  // 11. Unidade publicada × a que o Core gravaria (R4-2), antes do INSERT (e conferida de novo depois).
  const decidida = await escopoDaEmpresa(tx, empresaId, p.estabelecimento_id, { exigirUnidade: true });
  if ((decidida.estabelecimentoId ?? null) !== (p.estabelecimento_id ?? null)) precisaRevisao("UNIDADE_DIVERGENTE");

  const buffet = await escolhasDaVersao(tx, p.versao_id, c, entrada.buffet);
  // 12. Só a escolhida vira pedido (regra 8): a 151 exige que o fechamento aponte para a vigente e não deixa a conclusão trocá-la,
  // então a troca vem antes, sob a mesma trava. As outras opções ficam no histórico.
  if (p.versao_id !== versaoVigenteId) {
    await tx.query(`UPDATE propostas_fechamento SET versao_vigente_id = $3::uuid WHERE id = $1::uuid AND empresa_id = $2::uuid`, [p.id, empresaId, p.versao_id]);
  }
  const { fechamento } = await criarFechamentoNegociadoNaTransacao({
    propostaId: p.id, empresaId, estabelecimentoId: p.estabelecimento_id,
    ...comerciais,
    clienteId: cliente.id, aniversarianteId: aniversariante.aniversariante.id, responsavelAdicionalId: responsavel?.id ?? null,
    idadeAniversarianteEvento: aniversariante.idade, temaFesta: entrada.temaFesta ?? null,
    observacoesCliente: entrada.observacoesCliente ?? null,
    buffetStatus: buffet.status,
    buffet: buffet.resolvidas?.campos ?? {},
  }, tx);
  const gravada = (await tx.query<{ estabelecimento_id: string | null }>(
    `SELECT estabelecimento_id::text AS estabelecimento_id FROM fechamentos WHERE id = $1::uuid`, [fechamento.id])).rows[0];
  if ((gravada?.estabelecimento_id ?? null) !== (p.estabelecimento_id ?? null)) precisaRevisao("UNIDADE_GRAVADA_DIVERGENTE");
  if (buffet.resolvidas) await gravarEscolhasBuffet(tx, fechamento.id, buffet.resolvidas);
  if (c.salao) await tx.query(`UPDATE fechamentos SET salao_preferido_id = $2::uuid WHERE id = $1::uuid`, [fechamento.id, c.salao.id]);
  if (provaToken && identityService) await identityService.consumirProvaParaFechamento(provaToken, fechamento.id, tx);

  // 13.
  await tx.query(
    `UPDATE propostas_fechamento SET situacao = 'CONCLUIDA', chave_conclusao = $3, resumo_conclusao = $4, concluida_em = now()
      WHERE id = $1::uuid AND empresa_id = $2::uuid`, [p.id, empresaId, chaveHash, resumo]);
  await registrarEventoHistorico({
    clienteId: cliente.id, clienteOrigemId: cliente.id, tipoEvento: "FECHAMENTO_CRIADO", origem: "FECHAMENTO_PUBLICO",
    entidadeTipo: "FECHAMENTO", entidadeId: fechamento.id, detalhe: "Fechamento criado pela proposta negociada (link).",
    metadata: { status: fechamento.status, aniversarianteId: aniversariante.aniversariante.id, propostaId: p.id, versaoId: p.versao_id },
  }, tx);
  await tx.query(
    `INSERT INTO auditoria (ator_tipo, usuario_id, acao, entidade_tipo, entidade_id, dados_antes, dados_depois, justificativa, origem, request_id, ip, user_agent)
     VALUES ('CLIENTE', NULL, 'PROPOSTA_FECHAMENTO_CONCLUIDA', 'PROPOSTA_FECHAMENTO', $1::uuid, $2::jsonb, $3::jsonb, NULL, $4, $5, $6, $7)`,
    [p.id, JSON.stringify({ empresaId, situacao: "EMITIDA", versaoVigenteId }),
      JSON.stringify({ empresaId, situacao: "CONCLUIDA", fechamentoId: fechamento.id, valorContratoCentavos: c.composicao.valorContratoCentavos,
        ...(escolhida ? { versaoVigenteId: p.versao_id, opcaoEscolhida: escolhida.opcao.nome, opcoesNaoEscolhidas: opcoes!.filter((o) => o !== escolhida).map((o) => o.opcao.nome) } : {}) }),
      ORIGEM_AUDITORIA, ctx.requestId, ctx.ip, ctx.userAgent?.slice(0, 1000) ?? null]);
  return { protocolo: protocoloDoFechamento(fechamento.id), status: fechamento.status, repetida: false };
}
