import type { Correcao, Indicador, ItemDetalhe, LinhaRef, NivelProposta, Taxa, TipoLinha, Unidade, ValorReais } from "./conversao-campanha.ts";
import { percentual, reais } from "./apresentacao.ts";
import { ROTULO_CANAL_ATENDIMENTO } from "./origens.ts";

/**
 * Apresentação da conversão por campanha (F2). Só formata o que o módulo da F1 devolveu: nenhuma conta nova aqui.
 * Valor escondido pela permissão vira texto claro (nunca R$ 0); taxa com base pequena mostra só "2 de 3".
 */
export const ROTULO_UNIDADE: Record<Unidade, [string, string]> = {
  PESSOA: ["pessoa", "pessoas"], PEDIDO: ["pedido", "pedidos"], OPORTUNIDADE: ["proposta", "propostas"],
  CONTRATO: ["contrato", "contratos"], LANCAMENTO: ["lançamento", "lançamentos"], SINAL: ["sinal", "sinais"],
};
export const TEXTO_SEM_PERMISSAO = "sem acesso ao Financeiro";
export const TEXTO_SEM_VALOR = "sem valor registrado";

export function unidadeTexto(unidade: Unidade, quantidade: number) {
  const [um, varios] = ROTULO_UNIDADE[unidade];
  return `${quantidade} ${quantidade === 1 ? um : varios}`;
}

/** Valor em reais: número → R$; null → sem valor registrado; sem permissão → texto, nunca R$ 0. */
export function valorTexto(v: ValorReais | undefined): string | null {
  if (v === undefined) return null;
  if (v === null) return TEXTO_SEM_VALOR;
  if (typeof v === "object") return TEXTO_SEM_PERMISSAO;
  return reais(v);
}

export function taxaTexto(t: Taxa | undefined) {
  if (!t || t.semDados) return "sem dados";
  if (t.valor === null) return `${t.numerador} de ${t.denominador}`;
  return `${percentual(t.valor)} (${t.numerador} de ${t.denominador})`;
}

/** Nome da linha: campanha → nome; origem → rótulo de "Como conheceu"; demais → texto fixo. */
export function nomeDaLinhaConversao(l: Pick<LinhaRef, "tipo" | "campanhaNome" | "comoConheceu">, rotulos: Array<{ codigo: string; rotulo: string }>) {
  const rotulo = (codigo: string | null) => (codigo ? rotulos.find((o) => o.codigo === codigo)?.rotulo ?? codigo : null);
  const fixos: Record<TipoLinha, string> = {
    CAMPANHA: "Campanha", ORIGEM: "Origem", DESCONHECIDA: "Desconhecida (sem evidência)", NAO_REGISTRADA: "Origem não registrada",
    ANTERIOR_A_MEDICAO: "Anterior à medição", TOTAL: "Total",
  };
  if (l.tipo === "CAMPANHA") return l.campanhaNome ?? fixos.CAMPANHA;
  if (l.tipo === "ORIGEM") return rotulo(l.comoConheceu) ?? fixos.ORIGEM;
  return fixos[l.tipo];
}

/** Colunas de cada bloco (os indicadores vêm do módulo; a tela escolhe só quais mostrar). */
export const COLUNAS_SAFRA = [
  { indicador: "contatos", rotulo: "Contatos" }, { indicador: "proposta", rotulo: "Com proposta" },
  { indicador: "assinaram", rotulo: "Assinaram" }, { indicador: "cancelaram", rotulo: "Cancelaram" },
  { indicador: "emAberto", rotulo: "Em aberto" }, { indicador: "perdidas", rotulo: "Perdidas" },
  { indicador: "contratos", rotulo: "Contratos" }, { indicador: "recebidoLiquido", rotulo: "Recebido líquido" },
] as const;
export const TAXAS_SAFRA = [
  { taxa: "contatoProposta", rotulo: "Contato → proposta" }, { taxa: "propostaContrato", rotulo: "Proposta → contrato" },
  { taxa: "contatoContrato", rotulo: "Contato → contrato" },
] as const;
export const COLUNAS_MOVIMENTO = [
  { indicador: "propostas", rotulo: "Propostas" }, { indicador: "contratos", rotulo: "Contratos assinados" },
  { indicador: "cancelamentos", rotulo: "Cancelamentos" }, { indicador: "recebidoLiquido", rotulo: "Recebido líquido" },
  { indicador: "recebidoSemContratoVinculado", rotulo: "Sinal sem contrato" },
] as const;

/** Quantidade e, quando o indicador tem valor, o valor (ou o texto de valor indisponível). */
export function celulaTexto(ind: Indicador | undefined) {
  if (!ind) return { quantidade: "sem dados", valor: null, semValor: null };
  return { quantidade: unidadeTexto(ind.unidade, ind.quantidade), valor: valorTexto(ind.valorCentavos), semValor: semValorTexto(ind.semValor) };
}

export function urlConversao(consulta: string, detalhe?: { leitura: "SAFRA" | "MOVIMENTO"; indicador: string; linha: string }) {
  const p = new URLSearchParams(consulta);
  if (detalhe) { p.set("leitura", detalhe.leitura); p.set("indicador", detalhe.indicador); p.set("linha", detalhe.linha); }
  const q = p.toString();
  return `/api/admin/marketing/conversao${detalhe ? "/detalhe" : ""}${q ? `?${q}` : ""}`;
}

/**
 * Rodada 1 do Astra (P3-1): cada taxa abre a lista do numerador e a do denominador (os mesmos indicadores do módulo).
 */
export const TERMOS_DA_TAXA: Record<(typeof TAXAS_SAFRA)[number]["taxa"], { numerador: string; denominador: string }> = {
  contatoProposta: { numerador: "proposta", denominador: "contatos" },
  propostaContrato: { numerador: "assinaram", denominador: "proposta" },
  contatoContrato: { numerador: "assinaram", denominador: "contatos" },
};

/**
 * Rodada 1 do Astra (P2-b): seções expansíveis, cada uma com a sua lista. Pedidos e os três níveis de "Proposta enviada"
 * na safra; recebimentos, estornos e devoluções separados no movimento.
 */
export const SECOES_SAFRA = [
  { indicador: "pedidos", rotulo: "Pedidos (inclusive repetidos)" },
  { indicador: "propostaRegistrada", rotulo: "Proposta enviada · registrada" },
  { indicador: "propostaIdentificadaNaConversa", rotulo: "Proposta enviada · identificada na conversa" },
  { indicador: "propostaInferidaPelaEtapa", rotulo: "Proposta enviada · inferida pela etapa (sem data de envio)" },
  // Rodada 2 (classe 6): cancelamentos da safra com quantidade, valor, subtotal sem valor e lista.
  { indicador: "cancelamentos", rotulo: "Cancelamentos da safra" },
] as const;
export const SECOES_MOVIMENTO = [
  { indicador: "recebimentos", rotulo: "Recebimentos" },
  { indicador: "estornos", rotulo: "Estornos" },
  { indicador: "devolucoes", rotulo: "Devoluções" },
] as const;

export const ROTULO_NIVEL: Record<NivelProposta, string> = {
  REGISTRADA: "proposta registrada", IDENTIFICADA_NA_CONVERSA: "proposta identificada na conversa", INFERIDA_PELA_ETAPA: "proposta inferida pela etapa",
};

/**
 * Rodada 3 (P2 da tela): valor de uma célula ou linha de seção com o subtotal explícito. Com item sem valor, o valor
 * mostrado é SUBTOTAL dos itens com valor e a contagem dos sem valor vem junto, por linha (campanha ou origem) e no total.
 */
export function valorComSubtotalTexto(ind: Pick<Indicador, "valorCentavos" | "semValor"> | undefined): string | null {
  if (!ind) return null;
  const valor = valorTexto(ind.valorCentavos);
  const sem = semValorTexto(ind.semValor);
  if (!sem) return valor;
  return valor && valor !== TEXTO_SEM_VALOR ? `subtotal ${valor} · ${sem}` : sem;
}

/** Rodada 1 do Astra (P2-c): subtotal visível dos itens sem valor (nunca somados como zero). */
export function semValorTexto(semValor: number | undefined) {
  return semValor ? `${semValor} ${semValor === 1 ? "item sem valor registrado" : "itens sem valor registrado"}` : null;
}

/** Uma linha da lista do detalhe: nome, data (ou "sem data"), nível da proposta, outras em aberto, motivo e valor. */
export function itemTexto(i: Pick<ItemDetalhe, "nome" | "data" | "nivel" | "importado" | "motivo" | "outrasEmAberto" | "valorCentavos">, dataBr: (d: string) => string) {
  const partes = [i.nome, i.data ? dataBr(i.data) : "sem data"];
  if (i.nivel) partes.push(ROTULO_NIVEL[i.nivel]);
  if (typeof i.outrasEmAberto === "number" && i.outrasEmAberto > 0) partes.push(`${i.outrasEmAberto} outra${i.outrasEmAberto === 1 ? "" : "s"} em aberto`);
  if (i.importado) partes.push("importado");
  if (i.motivo) partes.push(i.motivo);
  const v = valorTexto(i.valorCentavos);
  if (v) partes.push(v);
  return partes.join(" · ");
}

/** Rodada 1 do Astra (P2-g): quem corrigiu e quando; sem autor, "autor não registrado". */
export function autoriaTexto(c: Pick<Correcao, "autor" | "registradoEm">) {
  const quando = new Date(c.registradoEm);
  const instante = Number.isNaN(quando.getTime()) ? c.registradoEm
    : quando.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return `${c.autor ?? "autor não registrado"}, ${instante}`;
}

/**
 * Rodada 2 (classe 6): o detalhe usa os filtros EFETIVOS que o resumo devolveu (período e unidade já resolvidos pelo
 * servidor), nunca a consulta da página, que pode ter mudado ou omitir o padrão. Rodada 3: sem referência (a leitura é
 * sempre a de hoje).
 */
export function consultaDosFiltros(f: { de: string; ate: string; unidadeId: string | null }) {
  const p = new URLSearchParams({ de: f.de, ate: f.ate });
  if (f.unidadeId) p.set("unidadeId", f.unidadeId);
  return p.toString();
}

/**
 * Revisão adversarial da classe 6: cliques e orçamento vêm do painel antigo (outra consulta). O custo por contrato divide
 * o orçamento pelos contratos do movimento; só vale quando os dois leram o MESMO período e a mesma unidade. Painel antigo
 * ainda com o filtro anterior (resposta atrasada) ⇒ a seção não aparece, em vez de misturar dois períodos.
 */
export function cliquesDoMesmoPeriodo(cliques: { de: string; ate: string; unidadeId: string | null } | null, conversao: { de: string; ate: string; unidadeId: string | null }) {
  return cliques !== null && cliques.de === conversao.de && cliques.ate === conversao.ate && (cliques.unidadeId ?? null) === (conversao.unidadeId ?? null);
}

/**
 * Homologação visual (03/12): "por onde chegou" com os rótulos do cadastro (Formulário do site, WhatsApp…), nunca o
 * código cru. Código fora da lista cai em "Outro"; repetidos aparecem uma vez.
 */
export function canaisTexto(codigos: readonly string[]) {
  const rotulos = codigos.map((c) => (ROTULO_CANAL_ATENDIMENTO as Record<string, string>)[c] ?? ROTULO_CANAL_ATENDIMENTO.OUTRO);
  return [...new Set(rotulos)].join(", ");
}

/**
 * Homologação visual (03/12): abaixo da taxa, dois links curtos com a contagem ("ver os 3" e "ver os 4") no lugar de
 * "numerador / denominador". O nome acessível diz a taxa, a linha, a coluna da lista e o papel na conta.
 * Sem base (denominador 0) ou sem taxa, não há lista a abrir.
 */
export function linksDaTaxa(t: Taxa | undefined, taxa: (typeof TAXAS_SAFRA)[number]["taxa"], nome: string) {
  if (!t || t.semDados) return [];
  const rotuloTaxa = TAXAS_SAFRA.find((x) => x.taxa === taxa)!.rotulo;
  const coluna = (indicador: string) => COLUNAS_SAFRA.find((c) => c.indicador === indicador)?.rotulo ?? indicador;
  const termos = TERMOS_DA_TAXA[taxa];
  return ([["numerador", termos.numerador, t.numerador], ["denominador", termos.denominador, t.denominador]] as const).map(([papel, indicador, n]) => ({
    papel, indicador,
    texto: `ver ${n === 1 ? "o" : "os"} ${n}`,
    rotuloAcessivel: `${rotuloTaxa} · ${nome}: ver ${n === 1 ? "o" : "os"} ${n} de “${coluna(indicador)}” (${papel} da taxa). Ver lista`,
  }));
}

type JanelaMovimento = { matchMedia?: (consulta: string) => { matches: boolean } } | null | undefined;
type Focavel = { focus: (opcoes?: { preventScroll?: boolean }) => void; isConnected?: boolean };
type Rolavel = Focavel & { scrollIntoView: (opcoes: { behavior: "auto" | "smooth"; block: "start" }) => void };

/** Quem pediu menos movimento no sistema não recebe rolagem animada. Sem janela (servidor/teste) ⇒ false. */
export function prefereMenosMovimento(janela: JanelaMovimento = typeof window === "undefined" ? null : window) {
  return typeof janela?.matchMedia === "function" && janela.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Homologação visual (03/12): a lista abre longe do número clicado. Ao abrir (ou trocar de indicador), rola o título
 * da lista para o topo da área visível e leva o foco a ele (sem um segundo salto de rolagem).
 */
export function levarAoDetalhe(titulo: Rolavel | null | undefined, janela: JanelaMovimento = typeof window === "undefined" ? null : window) {
  if (!titulo) return;
  titulo.scrollIntoView({ behavior: prefereMenosMovimento(janela) ? "auto" : "smooth", block: "start" });
  titulo.focus({ preventScroll: true });
}

/** "Fechar lista" devolve o foco ao número que a abriu, se ele ainda está na página. */
export function devolverFoco(origem: Focavel | null | undefined) {
  if (origem && origem.isConnected !== false) origem.focus();
}

export type EstadoDaCarga = "PRONTO" | "CARREGANDO" | "FALHA";
/**
 * Rodada 2 (classe 6): só mostra dados que são da URL pedida AGORA. Enquanto a resposta da URL atual não chega, carrega
 * (nunca mostra a lista ou o resumo anterior com o título novo); a falha da URL atual vence dados antigos.
 */
export function estadoDaCarga(c: { url: string; dadosDe: string | null; temDados: boolean; falha: unknown; carregando: boolean }): EstadoDaCarga {
  if (c.carregando) return "CARREGANDO";
  if (c.falha) return "FALHA";
  return c.temDados && c.dadosDe === c.url ? "PRONTO" : "CARREGANDO";
}
