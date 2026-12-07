import test from "node:test";
import assert from "node:assert/strict";
import { ocultarTextoLivreParaAssistente as ocultar } from "./ocultar-texto-livre.ts";

/**
 * Bateria gerada do ocultador do assistente (Astra r5): cada dado sensível, sozinho e em par com outro, entre
 * separadores e no meio de texto com números que não são dado pessoal (quantidades, valores, datas, horas, idades).
 * Propriedades, conferidas juntas pela comparação com o molde: (1) nenhum dígito do dado sensível sobra — o dado inteiro
 * vira um marcador; (2) os números e a pontuação em volta ficam como estavam.
 */
const DADOS = [
  // fixo sem DDD
  "3456-7890", "3456 7890", "3456.7890", "34567890",
  // fixo com DDD (com parênteses, colado, com o 0 de longa distância)
  "61 3456-7890", "(61) 3456-7890", "(61)3456-7890", "61 34567890", "6134567890", "61.3456.7890", "061 3456-7890",
  // celular sem e com DDD
  "99876-5432", "9 9876-5432", "998765432", "9.9876.5432",
  "61 99876-5432", "(61) 99876-5432", "(61) 9 9876-5432", "61998765432", "61 9 9876 5432",
  // com DDI
  "+55 61 99876-5432", "+5561998765432", "+55 (61) 9 9876-5432", "+55 61 3456 7890", "55 61 99876 5432", "+55 (61) 3456-7890",
  // documentos, e-mail e CEP
  "123.456.789-09", "12345678909", "123 456 789 09", "12.345.678/0001-95", "12345678000195",
  "ana.souza+festa@mail.com.br", "joao2024@x.com", "70000-000", "CEP 70000-000",
];
const SEPARADORES = ["/", " / ", ", ", "; ", " e ", " ou ", "\n", " (", ",", ";", " - "];
const FECHA: Record<string, string> = { " (": ")" };
const ANTES = [
  "", "Contatos: ", "Dia 04/12 às 10:30, ", "Festa 04/12/2026, 80 convidados, R$ 2.500,00. Fones: ",
  "Mãe (35 anos) pediu retorno: ", "2 adultos e 3 crianças; ",
];
const DEPOIS = [
  "", " 2 adultos", ", 15 convidados", " até 14h", " sinal R$ 250,50", ". Volta dia 05/12/2026 às 9h30", " (5 anos)", ".",
  "!", " 3 crianças e 2 adultos",
];
const MARCADOR = /\[(?:telefone|documento|e-mail|CEP) omitido\]/g;

function conferir(entrada: string, molde: string, falhas: string[]) {
  const saida = ocultar(entrada);
  if (saida.replace(MARCADOR, "#") !== molde) falhas.push(`${JSON.stringify(entrada)} => ${JSON.stringify(saida)}`);
}

test("bateria: cada dado sozinho no meio de texto com quantidades, valores, datas e horas", () => {
  const falhas: string[] = [];
  for (const d of DADOS) for (const a of ANTES) for (const b of DEPOIS) conferir(a + d + b, `${a}#${b}`, falhas);
  assert.deepEqual(falhas.slice(0, 20), [], `${falhas.length} falhas`);
});

test("bateria: dois dados entre barra, vírgula, ponto e vírgula, e/ou, quebra de linha, parênteses e hífen", () => {
  const falhas: string[] = [];
  for (const d1 of DADOS) for (const d2 of DADOS) for (const s of SEPARADORES) {
    const f = FECHA[s] ?? "";
    conferir(d1 + s + d2 + f, `#${s}#${f}`, falhas);
  }
  assert.deepEqual(falhas.slice(0, 20), [], `${falhas.length} falhas`);
});

test("bateria: par de dados com texto antes e depois", () => {
  const falhas: string[] = [];
  DADOS.forEach((d1, i) => {
    const d2 = DADOS[(i + 7) % DADOS.length];
    for (const s of SEPARADORES) for (const a of ANTES) for (const b of DEPOIS) {
      const f = FECHA[s] ?? "";
      conferir(a + d1 + s + d2 + f + b, `${a}#${s}#${f}${b}`, falhas);
    }
  });
  assert.deepEqual(falhas.slice(0, 20), [], `${falhas.length} falhas`);
});

test("bateria: casos do Astra r5 e ambiguidades decididas, com a saída inteira", () => {
  const T = "[telefone omitido]";
  const casos: [string, string][] = [
    // P1: barra entre dois telefones completos; datas com barra continuam datas
    ["Telefones: 3456-7890/3456-7891", `Telefones: ${T}/${T}`],
    ["Telefones: 3456-7890 / 3456-7891", `Telefones: ${T} / ${T}`],
    ["Festa 04/12/2026, fone 3456-7890/99876-5432", `Festa 04/12/2026, fone ${T}/${T}`],
    ["04/12 e 05/12", "04/12 e 05/12"],
    // P3: o fim do telefone é o fim do último grupo; a quantidade seguinte fica
    ["Telefone: 34567890 2 adultos", `Telefone: ${T} 2 adultos`],
    ["Telefone: 3456 7890 2 adultos", `Telefone: ${T} 2 adultos`],
    ["Telefone: (61) 3456-7890 15 convidados", `Telefone: ${T} 15 convidados`],
    ["cel 61 99876-5432 3 crianças", `cel ${T} 3 crianças`],
    // número antes do telefone que é hora, valor ou data fica (não é DDD)
    ["Dia 04/12 3456-7890", `Dia 04/12 ${T}`],
    ["às 10:30 3456-7890", `às 10:30 ${T}`],
    ["R$ 250,50 3456-7890", `R$ 250,50 ${T}`],
    // vírgula decimal colada a 8 dígitos é valor; seguida de outro número, é lista de telefones (na dúvida, oculta)
    ["34567890,12 reais", "34567890,12 reais"],
    ["34567890,61 3456-7890", `${T},${T}`],
    // ambiguidade aceita: número solto de 2 dígitos logo antes de telefone é lido como DDD e sai junto
    ["dia 15 3456-7890", `dia ${T}`],
  ];
  for (const [entrada, esperado] of casos) assert.equal(ocultar(entrada), esperado, entrada);
});
