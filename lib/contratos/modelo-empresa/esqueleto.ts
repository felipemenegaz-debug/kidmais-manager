import type { ConteudoModelo } from "./conteudo.ts";

/**
 * "Criar do zero" (área Documentos, decisão D-DOC-2 de Felipe, 07/12/2026: esqueleto B). O rascunho começa com
 * cláusulas de títulos comuns e os 7 campos obrigatórios já inseridos, SEM texto jurídico pronto: onde o buffet precisa
 * escrever, fica a marca abaixo. Publicar recusa enquanto houver marca (problemasDoConteudo), para o esqueleto nunca
 * virar contrato como está. Razão social (do Perfil) e cidade da assinatura começam vazias: pendências de hoje.
 */
export const MARCA_ESCREVER = "[escreva aqui";

export const ESQUELETO_CONTRATO: ConteudoModelo = {
  titulo: "Contrato de prestação de serviços de festa",
  contratada: { nome: "", documento: "", endereco: "", representante: "" },
  preambulo: [],
  clausulas: [
    { titulo: "Objeto", texto: "Pacote contratado: {{festa.pacote}}. [escreva aqui o que o buffet entrega neste pacote]" },
    { titulo: "Data, horário e convidados", texto: "Data da festa: {{festa.data}}, das {{festa.inicio}} às {{festa.fim}}. Convidados contratados: {{festa.convidados}}. [escreva aqui as regras de horário e de convidados a mais]" },
    { titulo: "Valor e pagamento", texto: "Valor total: {{valor.total}}. Condição de pagamento: {{pagamento.condicao}}. [escreva aqui as regras de pagamento e de atraso]" },
    { titulo: "Cancelamento e remarcação", texto: "[escreva aqui as regras de cancelamento e de remarcação]" },
    { titulo: "Disposições finais", texto: "[escreva aqui o foro e as demais condições]" },
  ],
  observacoes: [],
  cidadeAssinatura: "",
};

/** Nome do rascunho na lista (coluna arquivo_nome, 1 a 200 caracteres). */
export const NOME_RASCUNHO_DO_ZERO = "Contrato criado do zero";

const ROTULO_CONTRATADA = {
  nome: "a razão social da contratada", documento: "o documento da contratada", endereco: "o endereço da contratada", representante: "o representante da contratada",
} as const;

/**
 * Onde ainda há marca do esqueleto, em tudo que vai ao documento: "o título", cada campo da contratada pelo nome, "o
 * preâmbulo", "Cláusula N", "as observações" ou "a cidade da assinatura" (contratada e cidade: revisão Astra r1/r2).
 * A contratada só entra quando é passada: deve ser a EFETIVA (a do Perfil substitui a do modelo; revisão Astra r2, P2).
 */
export function trechosAEscrever(
  c: Pick<ConteudoModelo, "titulo" | "preambulo" | "clausulas" | "observacoes"> & Partial<Pick<ConteudoModelo, "contratada" | "cidadeAssinatura">>,
): string[] {
  const tem = (t: string | null | undefined) => (t ?? "").toLowerCase().includes(MARCA_ESCREVER);
  const onde: string[] = [];
  if (tem(c.titulo)) onde.push("o título");
  if (c.contratada) for (const [campo, rotulo] of Object.entries(ROTULO_CONTRATADA)) if (tem(c.contratada[campo as keyof typeof ROTULO_CONTRATADA])) onde.push(rotulo);
  if (c.preambulo.some(tem)) onde.push("o preâmbulo");
  c.clausulas.forEach((x, i) => { if (tem(x.titulo) || tem(x.texto)) onde.push(`Cláusula ${i + 1}`); });
  if (c.observacoes.some(tem)) onde.push("as observações");
  if (tem(c.cidadeAssinatura)) onde.push("a cidade da assinatura");
  return onde;
}

/** Mensagem única das marcas, a mesma na tela (problemasDoConteudo) e na recusa da publicação. */
export function mensagemMarcas(onde: string[]): string {
  return `Escreva o texto no lugar de "[escreva aqui …]" em: ${onde.join(", ")}.`;
}
