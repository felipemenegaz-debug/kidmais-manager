import type { BlocoLeitura, Correcao, Indicador, ItemDetalhe, LinhaRef, NivelProposta, Taxa, TipoLinha, Unidade, ValorReais } from "./conversao-campanha.ts";
import { percentual, reais } from "./apresentacao.ts";
import { ORIGEM_ANUNCIO_META, ROTULO_ANUNCIO_META } from "./origem-anuncio.ts";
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
  // Anúncio da Meta fica fora da lista de escolha (só o sistema grava): o nome vem daqui, nunca o código.
  const rotulo = (codigo: string | null) => (codigo === ORIGEM_ANUNCIO_META ? ROTULO_ANUNCIO_META : codigo ? rotulos.find((o) => o.codigo === codigo)?.rotulo ?? codigo : null);
  const fixos: Record<TipoLinha, string> = {
    CAMPANHA: "Campanha", ORIGEM: "Origem", DESCONHECIDA: "Origem desconhecida", NAO_REGISTRADA: "Sem origem informada",
    ANTERIOR_A_MEDICAO: "De antes da medição", TOTAL: "Total",
  };
  if (l.tipo === "CAMPANHA") return l.campanhaNome ?? fixos.CAMPANHA;
  if (l.tipo === "ORIGEM") return rotulo(l.comoConheceu) ?? fixos.ORIGEM;
  return fixos[l.tipo];
}

/**
 * Um lado de uma correção de origem ("Origens corrigidas depois do período", Fable r9): o nome da campanha ou o rótulo
 * da origem, com o mesmo texto das linhas da tabela (DESCONHECIDA → "Origem desconhecida"); nunca o código cru.
 */
export function nomeDaOrigemCorrigida(lado: Pick<Correcao["anterior"], "campanhaNome" | "origemCodigo">, rotulos: Array<{ codigo: string; rotulo: string }>) {
  if (lado.campanhaNome) return lado.campanhaNome;
  if (lado.origemCodigo === "DESCONHECIDA") return nomeDaLinhaConversao({ tipo: "DESCONHECIDA", campanhaNome: null, comoConheceu: null }, rotulos);
  return nomeDaLinhaConversao({ tipo: "ORIGEM", campanhaNome: null, comoConheceu: lado.origemCodigo }, rotulos);
}

/**
 * Colunas da tabela de cada bloco (os indicadores vêm do módulo; a tela escolhe só quais mostrar). `tipo`: só a
 * contagem, só o valor (contagem embaixo) ou contagem com o valor embaixo.
 */
export type TipoColuna = "QUANTIDADE" | "VALOR" | "QUANTIDADE_E_VALOR";
export const COLUNAS_SAFRA: ReadonlyArray<{ indicador: string; rotulo: string; tipo: TipoColuna }> = [
  { indicador: "contatos", rotulo: "Contatos", tipo: "QUANTIDADE" }, { indicador: "proposta", rotulo: "Com proposta", tipo: "QUANTIDADE" },
  { indicador: "assinaram", rotulo: "Fecharam", tipo: "QUANTIDADE" }, { indicador: "contratos", rotulo: "Valor dos contratos", tipo: "VALOR" },
];
export const TAXAS_SAFRA = [
  { taxa: "contatoProposta", rotulo: "Contato → proposta" }, { taxa: "propostaContrato", rotulo: "Proposta → contrato" },
  { taxa: "contatoContrato", rotulo: "Contato → contrato" },
] as const;
/** Única taxa na tabela; numerador e denominador abrem as listas. As outras duas ficam em "Mais detalhes". */
export const TAXA_PRINCIPAL = { taxa: "contatoContrato", rotulo: "Conversão" } as const;
export const TAXAS_DETALHE = TAXAS_SAFRA.filter((t) => t.taxa !== TAXA_PRINCIPAL.taxa);
export const COLUNAS_MOVIMENTO: ReadonlyArray<{ indicador: string; rotulo: string; tipo: TipoColuna }> = [
  { indicador: "propostas", rotulo: "Propostas enviadas", tipo: "QUANTIDADE" }, { indicador: "contratos", rotulo: "Contratos assinados", tipo: "QUANTIDADE_E_VALOR" },
  { indicador: "recebidoLiquido", rotulo: "Recebido", tipo: "VALOR" },
];

/**
 * A soma das linhas passa do Total em alguma coluna que conta pessoas? O Total conta cada pessoa uma vez; quem tem
 * negociações com origens ou campanhas diferentes aparece em mais de uma linha. A tela só compara para decidir se mostra a
 * explicação (`NOTA_SOMA_DAS_LINHAS`); nenhum número novo é exibido.
 */
export function somaDasLinhasPassaDoTotal(bloco: Pick<BlocoLeitura, "linhas" | "total">, colunas: ReadonlyArray<{ indicador: string }>) {
  return colunas.some(({ indicador }) => {
    const total = bloco.total.indicadores[indicador];
    if (!total || total.unidade !== "PESSOA") return false;
    return bloco.linhas.reduce((soma, l) => soma + (l.indicadores[indicador]?.quantidade ?? 0), 0) > total.quantidade;
  });
}
export const NOTA_SOMA_DAS_LINHAS = "O Total conta cada pessoa uma vez. Quem tem contatos ou negociações com origens ou campanhas diferentes aparece em mais de uma linha; por isso a soma das linhas pode passar do Total.";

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
 * "Mais detalhes" de cada bloco: o que não está na tabela, cada item com a sua lista. Na safra, os três níveis de
 * proposta seguem separados; no movimento, recebimentos, estornos e devoluções.
 */
export const DETALHES_SAFRA = [
  { indicador: "cancelaram", rotulo: "Cancelaram" },
  { indicador: "emAberto", rotulo: "Em aberto" },
  { indicador: "arquivadas", rotulo: "Arquivadas" },
  { indicador: "perdidas", rotulo: "Perdidas" },
  { indicador: "recebidoLiquido", rotulo: "Recebido" },
  { indicador: "pedidosBrutos", rotulo: "Pedidos registrados" },
  { indicador: "pedidos", rotulo: "Pedidos válidos" },
  { indicador: "propostaRegistrada", rotulo: "Proposta enviada · registrada" },
  { indicador: "propostaIdentificadaNaConversa", rotulo: "Proposta enviada · vista na conversa" },
  { indicador: "propostaInferidaPelaEtapa", rotulo: "Proposta enviada · sem registro de envio" },
  { indicador: "cancelamentos", rotulo: "Contratos cancelados" },
] as const;
export const DETALHES_MOVIMENTO = [
  { indicador: "cancelamentos", rotulo: "Cancelamentos" },
  { indicador: "recebidoSemContratoVinculado", rotulo: "Sinal sem contrato" },
  { indicador: "recebimentos", rotulo: "Recebimentos" },
  { indicador: "estornos", rotulo: "Estornos" },
  { indicador: "devolucoes", rotulo: "Devoluções" },
] as const;

/** Regra dos zeros: item com total zero sai de "Mais detalhes" (lista vazia) e entra numa linha só. */
export function separarPorOcorrencia<T extends { indicador: string; rotulo: string }>(itens: readonly T[], total: Record<string, Indicador | undefined>) {
  const com = itens.filter((i) => (total[i.indicador]?.quantidade ?? 0) > 0);
  return { com, sem: itens.filter((i) => !com.includes(i)).map((i) => i.rotulo) };
}

export function semOcorrenciasTexto(rotulos: readonly string[]) {
  if (rotulos.length === 0) return null;
  const lista = rotulos.length === 1 ? rotulos[0] : `${rotulos.slice(0, -1).join(", ")} e ${rotulos[rotulos.length - 1]}`;
  return `Sem ocorrências no período: ${lista}.`;
}

/**
 * Valor de uma célula: null quando a quantidade é zero (a tela mostra "—", nunca "R$ 0,00"). `reais` só com valor
 * conhecido; `nota` diz por que não há valor ou que o valor é subtotal.
 */
export function valorDaCelula(ind: Indicador | undefined) {
  if (!ind || ind.quantidade === 0) return null;
  const v = ind.valorCentavos;
  const sem = semValorTexto(ind.semValor);
  const nota = v !== null && typeof v === "object" ? [TEXTO_SEM_PERMISSAO, sem].filter(Boolean).join(" · ")
    : v === null ? TEXTO_SEM_VALOR
    : sem ? `subtotal · ${sem}` : null;
  return { quantidade: unidadeTexto(ind.unidade, ind.quantidade), reais: typeof v === "number" ? reais(v) : null, nota };
}

/** Taxa com numerador e denominador separados (cada um abre a sua lista); sem base, null. */
export function partesDaTaxa(t: Taxa | undefined) {
  if (!t || t.semDados) return null;
  return { porcentagem: t.valor === null ? null : percentual(t.valor), numerador: t.numerador, denominador: t.denominador };
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
/** Motivos da cobertura parcial em linguagem simples, pelo código; código desconhecido usa a descrição do servidor. */
const TEXTO_MOTIVO: Record<string, (n: number | null) => string> = {
  CONVERSAS_WHATSAPP_SEM_CARTAO: (n) => n === null ? "Conversas do WhatsApp que não viraram cartão: com este filtro, não dá para contar."
    : `${plural(n, "conversa", "conversas")} do WhatsApp no período que não ${n === 1 ? "virou" : "viraram"} cartão.`,
  ANTERIOR_A_MEDICAO: (n) => `${plural(n ?? 0, "negociação começou", "negociações começaram")} antes da medição, sem origem: ${(n ?? 0) === 1 ? "fica" : "ficam"} na linha “De antes da medição”.`,
  SEM_DATA_DE_ASSINATURA: (n) => `${plural(n ?? 0, "contrato importado", "contratos importados")} sem data de assinatura: não entram em nenhum período.`,
  PROPOSTA_SO_INFERIDA: (n) => `${plural(n ?? 0, "pessoa", "pessoas")} com proposta sem registro de envio: contam em “Com proposta”, não em “Propostas enviadas”.`,
  PROPOSTA_HISTORICO_SEM_EVIDENCIA: () => "Propostas enviadas sem nenhum registro no sistema não têm como ser contadas.",
  PERDA_SEM_DATA: (n) => `${plural(n ?? 0, "negociação perdida", "negociações perdidas")} sem a data da perda (registros antigos): contam como perdidas.`,
  SEM_PRIMEIRO_CONTATO: () => "Ainda não há contato registrado: negociações sem origem ficam em “Sem origem informada”.",
};
export function motivoTexto(m: { codigo: string; quantidade: number | null; descricao: string }) {
  const texto = TEXTO_MOTIVO[m.codigo];
  if (texto) return texto(m.quantidade);
  return `${m.quantidade === null ? "" : `${m.quantidade} · `}${m.descricao}`;
}

export const ROTULO_NIVEL: Record<NivelProposta, string> = {
  REGISTRADA: "proposta registrada", IDENTIFICADA_NA_CONVERSA: "proposta vista na conversa", INFERIDA_PELA_ETAPA: "proposta sem registro de envio",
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
