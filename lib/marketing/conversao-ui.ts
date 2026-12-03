import type { Indicador, LinhaRef, Taxa, TipoLinha, Unidade, ValorReais } from "./conversao-campanha.ts";
import { percentual, reais } from "./apresentacao.ts";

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
  if (!ind) return { quantidade: "sem dados", valor: null };
  return { quantidade: unidadeTexto(ind.unidade, ind.quantidade), valor: valorTexto(ind.valorCentavos) };
}

export function urlConversao(consulta: string, detalhe?: { leitura: "SAFRA" | "MOVIMENTO"; indicador: string; linha: string }) {
  const p = new URLSearchParams(consulta);
  if (detalhe) { p.set("leitura", detalhe.leitura); p.set("indicador", detalhe.indicador); p.set("linha", detalhe.linha); }
  const q = p.toString();
  return `/api/admin/marketing/conversao${detalhe ? "/detalhe" : ""}${q ? `?${q}` : ""}`;
}
