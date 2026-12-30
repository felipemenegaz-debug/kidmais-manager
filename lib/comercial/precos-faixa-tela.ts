import { LIMITE_CENTAVOS } from "./condicao-pagamento.ts";
import { ModeloPrecoError, normalizarValorInformado, validarGrades, type CategoriaPreco, type FaixaFixa, type GradePreco } from "./modelo-preco.ts";

/** Linha da tela: texto como digitado; o servidor valida de novo (validarGrades). */
export type FaixaForm = { min: string; max: string; valor: string };
export type GradeForm = { categoria: CategoriaPreco; faixas: FaixaForm[] };
export type Limites = { minimo: number; maximo: number };

export const NOME_HORARIO: Record<CategoriaPreco, string> = { NOBRE: "Horário nobre", PADRAO: "Horário promocional", GERAL: "Todos os horários" };
const ORDEM: CategoriaPreco[] = ["NOBRE", "PADRAO", "GERAL"];

export const textoPreco = (centavos: number) => (centavos / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** null quando não dá para ler ou passa do maior preço que o servidor aceita. */
export function centavosDigitados(texto: string) {
  const limpo = normalizarValorInformado(texto);
  const centavos = /^\d+(\.\d{1,2})?$/.test(limpo) ? Math.round(Number(limpo) * 100) : null;
  return centavos != null && centavos <= LIMITE_CENTAVOS ? centavos : null;
}

export function gradesParaTela(grades: ReadonlyArray<{ categoria: string; faixas: FaixaFixa[] }>): GradeForm[] {
  return ORDEM.flatMap((categoria) => grades.filter((g) => g.categoria === categoria).map((g) => ({
    categoria,
    faixas: [...g.faixas].sort((a, b) => a.convidadosMin - b.convidadosMin).map((f) => ({
      min: String(f.convidadosMin), max: f.convidadosMax == null ? "" : String(f.convidadosMax), valor: textoPreco(Math.round(Number(f.valor) * 100)),
    })),
  })));
}

export function gradesDaTela(grades: GradeForm[]): GradePreco[] {
  return grades.map((g) => ({
    categoria: g.categoria,
    faixas: g.faixas.map((f) => ({ convidadosMin: Number(f.min), convidadosMax: f.max.trim() ? Number(f.max) : null, valor: normalizarValorInformado(f.valor) })),
  }));
}

/** Horários com as mesmas faixas ficam lado a lado na mesma tabela; senão, cada um tem a sua. Devolve os índices. */
export function blocosDaTela(grades: GradeForm[]): number[][] {
  const assinatura = (g: GradeForm) => g.faixas.map((f) => `${f.min}-${f.max}`).join();
  const blocos = new Map<string, number[]>();
  grades.forEach((g, i) => blocos.set(assinatura(g), [...(blocos.get(assinatura(g)) ?? []), i]));
  return [...blocos.values()];
}

export function gradesMudaram(grades: GradeForm[], originais: GradeForm[]) {
  const chave = (lista: GradeForm[]) => JSON.stringify(lista.map((g) => g.faixas.map((f) => [f.min.trim(), f.max.trim(), centavosDigitados(f.valor) ?? f.valor])));
  return chave(grades) !== chave(originais);
}

/** Primeiro preço que não dá para ler, com o horário e a faixa. */
export function precoInvalido(grades: GradeForm[], horario: CategoriaPreco | "TODOS" = "TODOS"): string | null {
  for (const g of grades) {
    if (horario !== "TODOS" && g.categoria !== horario) continue;
    const ruim = g.faixas.find((f) => !centavosDigitados(f.valor));
    if (ruim) return `${NOME_HORARIO[g.categoria]}: confira o preço de ${ruim.min || "?"} a ${ruim.max || "?"} convidados.`;
  }
  return null;
}

export function erroDasGrades(grades: GradeForm[], originais: GradeForm[], limites: Limites): string | null {
  const invalido = precoInvalido(grades);
  if (invalido) return invalido;
  try {
    validarGrades(gradesDaTela(grades), gradesDaTela(originais), limites);
    return null;
  } catch (error) {
    return error instanceof ModeloPrecoError ? error.message : "Confira as faixas e os preços.";
  }
}

/** Preço que valia para a primeira quantidade desta faixa, para mostrar "antes" ao lado do novo. */
export function precoAnterior(original: GradeForm | undefined, faixa: FaixaForm) {
  const n = Number(faixa.min);
  const antes = original?.faixas.find((f) => Number(f.min) <= n && (!f.max || Number(f.max) >= n));
  return antes ? centavosDigitados(antes.valor) : null;
}

/** Reajuste digitado. Em %, ponto e vírgula são decimais (até 4 casas); em R$, a mesma grafia dos preços. null = inválido. */
export function valorDoReajuste(texto: string, tipo: "%" | "R$"): number | null {
  const limpo = texto.trim();
  if (tipo === "%") return /^-?\d{1,3}([.,]\d{1,4})?$/.test(limpo) ? Number(limpo.replace(",", ".")) : null;
  const negativo = limpo.startsWith("-");
  const centavos = centavosDigitados(negativo ? limpo.slice(1) : limpo);
  return centavos == null ? null : (negativo ? -centavos : centavos) / 100;
}

export type Arredondamento = "nenhum" | "10" | "final90";

function arredondar(centavos: number, modo: Arredondamento) {
  if (modo === "10") return Math.round(centavos / 1000) * 1000;
  if (modo === "final90") return Math.max(9000, Math.round((centavos + 1000) / 10000) * 10000 - 1000);
  return Math.round(centavos);
}

/**
 * Reajuste por % ou por valor (negativo reduz). null, sem mudar nada, quando algum preço ficaria zerado, passaria do limite
 * ou não dá para ler: pular uma célula faria as outras subirem duas vezes quando a pessoa a corrigisse e reaplicasse.
 */
export function reajustarGrades(
  grades: GradeForm[],
  reajuste: { tipo: "%" | "R$"; valor: number; horario: CategoriaPreco | "TODOS"; arredondamento: Arredondamento },
): GradeForm[] | null {
  let invalido = false;
  const novas = grades.map((g) => reajuste.horario !== "TODOS" && g.categoria !== reajuste.horario ? g : {
    ...g,
    faixas: g.faixas.map((f) => {
      const atual = centavosDigitados(f.valor);
      if (!atual) { invalido = true; return f; }
      // Tudo em inteiros até a última divisão, para meio centavo não se perder (8.001,00 + 0,5% = 8.041,01).
      const bruto = reajuste.tipo === "%"
        ? atual * (1_000_000 + Math.round(reajuste.valor * 10_000)) / 1_000_000
        : atual + Math.round(reajuste.valor * 100);
      const novo = bruto > 0 ? arredondar(bruto, reajuste.arredondamento) : 0;
      if (novo <= 0 || novo > LIMITE_CENTAVOS) invalido = true;
      return { ...f, valor: textoPreco(novo) };
    }),
  });
  return invalido ? null : novas;
}
