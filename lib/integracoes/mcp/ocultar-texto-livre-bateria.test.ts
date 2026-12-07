import test from "node:test";
import assert from "node:assert/strict";
import { EXCECOES_VISIVEIS, ocultarTextoLivreParaAssistente as ocultar } from "./ocultar-texto-livre.ts";

/**
 * Bateria do ocultador do assistente (redesenho após o Astra r6: ocultar por padrão, liberar por exceção).
 * Propriedades conferidas sobre a SAÍDA, para qualquer entrada:
 * (1) nenhuma sequência de 8 dígitos ou mais (somados, com as junções da regra) sobra fora das exceções (data, hora,
 *     valor em reais);
 * (2) nenhum "@" sobrevive;
 * (3) exceções e números curtos (menos de 8 dígitos) saem intactos.
 * As entradas vêm de formatos conhecidos (dados × separadores × contexto) e de um gerador aleatório com semente fixa
 * sobre dígitos, separadores, letras e palavras de contexto.
 */
const MARCA = /\[[^\]\n]{1,40} omitid[oa]s?\]/gu;
// Mesma junção da regra (Astra r7): de 1 a 4 caracteres entre traços Unicode, espaços horizontais de qualquer tipo,
// ponto, barra, parênteses e "+", menos ponto colado seguido de espaço (fim de frase); dígito é qualquer \p{Nd}.
// Escrita aqui de novo, de propósito, para o teste não depender da expressão do ocultador.
const SEQUENCIA = /\p{Nd}+(?:(?!\.[\p{Zs}\t])[\p{Pd}\p{Zs}\t./+()]{1,4}\p{Nd}+)*/gu;
const digitos = (t: string) => t.replace(/\P{Nd}/gu, "").length;

/** Sequências com 8+ dígitos que sobraram na saída fora das exceções (vazio = invariante cumprida). */
function sobras(saida: string) {
  // Marcador e exceção viram um sinal que não é junção, para não unir artificialmente os números vizinhos.
  const limpa = saida.replace(MARCA, "|").replace(EXCECOES_VISIVEIS, "|");
  return (limpa.match(SEQUENCIA) ?? []).filter((s) => digitos(s) >= 8);
}

function conferirInvariantes(entrada: string, falhas: string[]) {
  const saida = ocultar(entrada);
  const s = sobras(saida);
  if (s.length || saida.includes("@")) falhas.push(`${JSON.stringify(entrada)} => ${JSON.stringify(saida)} sobras ${JSON.stringify(s)}`);
  return saida;
}

const DADOS = [
  // fixo sem DDD
  "3456-7890", "3456 7890", "3456.7890", "34567890",
  // fixo com DDD (com parênteses, colado, com o 0 de longa distância)
  "61 3456-7890", "(61) 3456-7890", "(61)3456-7890", "61 34567890", "6134567890", "61.3456.7890", "061 3456-7890",
  // celular sem e com DDD
  "99876-5432", "9 9876-5432", "998765432", "9.9876.5432", "95123-4567",
  "61 99876-5432", "(61) 99876-5432", "(61) 9 9876-5432", "61998765432", "61 9 9876 5432",
  // com DDI
  "+55 61 99876-5432", "+5561998765432", "+55 (61) 9 9876-5432", "+55 61 3456 7890", "55 61 99876 5432", "+55 (61) 3456-7890",
  // documentos, e-mail (com dígitos antes e depois do @) e CEP
  "123.456.789-09", "12345678909", "123 456 789 09", "12.345.678/0001-95", "12345678000195",
  "ana.souza+festa@mail.com.br", "joao2024@x.com", "ana.souza@buffet.34567890.com.br", "34567890@buffet.com",
  "70000-000", "CEP 70000-000",
  // número longo que não é contato (pedido, protocolo): custo aceito, sai também
  "20261204", "1234-5678",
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

/** A saída começa com o texto de antes e termina com o de depois; o miolo, sem os marcadores, não tem dígito. */
function conferirContexto(antes: string, miolo: string, depois: string, falhas: string[]) {
  const entrada = antes + miolo + depois;
  const saida = conferirInvariantes(entrada, falhas);
  const meio = saida.startsWith(antes) && saida.endsWith(depois) ? saida.slice(antes.length, saida.length - depois.length) : null;
  if (meio === null || /\p{Nd}/u.test(meio.replace(MARCA, ""))) falhas.push(`contexto: ${JSON.stringify(entrada)} => ${JSON.stringify(saida)}`);
}

test("bateria: cada dado sozinho no meio de texto com quantidades, valores, datas e horas", () => {
  const falhas: string[] = [];
  for (const d of DADOS) for (const a of ANTES) for (const b of DEPOIS) conferirContexto(a, d, b, falhas);
  assert.deepEqual(falhas.slice(0, 20), [], `${falhas.length} falhas`);
});

test("bateria: dois dados entre barra, vírgula, ponto e vírgula, e/ou, quebra de linha, parênteses e hífen", () => {
  const falhas: string[] = [];
  for (const d1 of DADOS) for (const d2 of DADOS) for (const s of SEPARADORES) conferirContexto("", d1 + s + d2 + (FECHA[s] ?? ""), "", falhas);
  assert.deepEqual(falhas.slice(0, 20), [], `${falhas.length} falhas`);
});

test("bateria: par de dados com texto antes e depois", () => {
  const falhas: string[] = [];
  DADOS.forEach((d1, i) => {
    const d2 = DADOS[(i + 7) % DADOS.length];
    for (const s of SEPARADORES) for (const a of ANTES) for (const b of DEPOIS) conferirContexto(a, d1 + s + d2 + (FECHA[s] ?? ""), b, falhas);
  });
  assert.deepEqual(falhas.slice(0, 20), [], `${falhas.length} falhas`);
});

// Gerador determinístico (mulberry32): a mesma semente dá sempre as mesmas entradas.
function gerador(semente: number) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PECAS_ALEATORIAS = [
  ..."0123456789".split(""), ..."0123456789".split(""), ..."0123456789".split(""),
  "-", ".", "/", "(", ")", "+", ",", ";", ":", " ", " ", "  ", "\n", " - ", " / ", " e ",
  "a", "x", "R$", "R$ ", "reais", " reais", " adultos", " anos", "h", "@", " arroba ", " ponto com", "nº ", "RG ", "CEP ",
];

test("invariante sobre a saída: 20.000 entradas aleatórias (semente fixa) de dígitos, separadores e palavras", () => {
  const sorteio = gerador(20261207);
  const falhas: string[] = [];
  const inicio = Date.now();
  for (let i = 0; i < 20000; i++) {
    const n = 3 + Math.floor(sorteio() * 40);
    let entrada = "";
    for (let j = 0; j < n; j++) entrada += PECAS_ALEATORIAS[Math.floor(sorteio() * PECAS_ALEATORIAS.length)];
    conferirInvariantes(entrada, falhas);
  }
  assert.deepEqual(falhas.slice(0, 20), [], `${falhas.length} falhas`);
  assert.ok(Date.now() - inicio < 30000, "sem retrocesso catastrófico nas expressões");
});

test("invariante sobre a saída: entradas aleatórias só de dígitos e separadores de junção", () => {
  const sorteio = gerador(7);
  const pecas = [..."0123456789".split(""), "-", ".", "/", "(", ")", "+", " ", " - ", " / "];
  const falhas: string[] = [];
  for (let i = 0; i < 20000; i++) {
    const n = 8 + Math.floor(sorteio() * 30);
    let entrada = "";
    for (let j = 0; j < n; j++) entrada += pecas[Math.floor(sorteio() * pecas.length)];
    conferirInvariantes(entrada, falhas);
  }
  assert.deepEqual(falhas.slice(0, 20), [], `${falhas.length} falhas`);
});

const EXCECOES = [
  "04/12", "4/12", "04/12/2026", "04/12/26", "04-12-2026", "04.12.2026", "2026-12-04", "10:30", "10:30:00", "14h", "14h30",
  "9h", "R$ 2.500,00", "R$ 1.234,56", "R$ 250", "R$ 12.345.678,00", "R$ 34567890", "R$1.200", "1.200 reais", "1200 reais",
  "34567890,12 reais", "2.500,00 reais",
];
const CURTOS = ["1", "12", "123", "1234", "12345", "123456", "1234567", "12-34", "1.234", "35,5%", "3456 7", "99876-54"];

// Astra r7: junções e dígitos fora do ASCII. Traços Unicode (hífen, não separável, figura, meia-risca, travessão, menos
// largo), espaços exóticos (NBSP, fino, ideográfico, tab) e repetidos; algarismos arábico-índicos, persas, devanágari e
// de largura total (a normalização NFKC já os leva ao ASCII), sozinhos e misturados.
const TRACOS = ["-", "‐", "‑", "‒", "–", "—", "―", "﹣", "－"];
const ESPACOS = [" ", "  ", "   ", "\t", " ", " ", "　", " ", "  "];
const SISTEMAS = ["0123456789", "٠١٢٣٤٥٦٧٨٩",
  "۰۱۲۳۴۵۶۷۸۹", "०१२३४५६७८९",
  "０１２３４５６７８９"];

test("invariante sobre a saída: 20.000 entradas aleatórias com traços, espaços e algarismos Unicode (Astra r7)", () => {
  const sorteio = gerador(20261207 + 7);
  const um = <T,>(lista: T[]) => lista[Math.floor(sorteio() * lista.length)];
  const falhas: string[] = [];
  for (let i = 0; i < 20000; i++) {
    const n = 4 + Math.floor(sorteio() * 30);
    const misto = sorteio() < 0.3, sistema = um(SISTEMAS);
    let entrada = sorteio() < 0.3 ? "Fone: " : "";
    for (let j = 0; j < n; j++) {
      const r = sorteio();
      if (r < 0.6) entrada += (misto ? um(SISTEMAS) : sistema)[Math.floor(sorteio() * 10)];
      else if (r < 0.75) entrada += um(TRACOS);
      else if (r < 0.9) entrada += um(ESPACOS);
      else entrada += um([".", "/", "(", ")", "+", " (", ") ", " - ", " / ", " e ", ", "]);
    }
    conferirInvariantes(entrada, falhas);
  }
  assert.deepEqual(falhas.slice(0, 20), [], `${falhas.length} falhas`);
});

test("bateria: cada dado com traços e espaços Unicode e em outros sistemas de algarismos", () => {
  const falhas: string[] = [];
  const telefones = ["3456-7890", "99876-5432", "61 3456-7890", "(61) 99876-5432", "+55 61 99876-5432", "123.456.789-09"];
  const ascii = SISTEMAS[0];
  for (const tel of telefones) for (const sistema of SISTEMAS) for (const traco of TRACOS) for (const espaco of ESPACOS) {
    const dado = tel.replace(/[0-9]/g, (d) => sistema[ascii.indexOf(d)]).replace(/-/g, traco).replace(/ /g, espaco);
    for (const a of ANTES) for (const b of DEPOIS) conferirContexto(a, dado, b, falhas);
  }
  assert.deepEqual(falhas.slice(0, 20), [], `${falhas.length} falhas`);
});

test("bateria: e-mail é o token inteiro em volta do @, com apóstrofo, aspas e pontuação de borda", () => {
  const E = "[e-mail omitido]";
  const casos: [string, string][] = [
    ["ana.souza'silva@example.invalid", E],
    ["escreva para ana.souza'silva@example.invalid hoje", `escreva para ${E} hoje`],
    ['"ana.silva"@example.invalid', E],
    ["o'brien+festa=1&x@example.invalid", E],
    ["(ana@example.invalid)", `(${E})`],
    ['"ana@example.invalid".', `"${E}".`],
    ["ana@example.invalid, bia@example.invalid; caio@x.invalid", `${E}, ${E}; ${E}`],
    ["Contato:ana@example.invalid", `Contato:${E}`],
    ["3456-7890/ana@example.invalid", `[telefone omitido]/${E}`],
    ["@", E],
    ["a@b@c", E],
  ];
  for (const [entrada, esperado] of casos) assert.equal(ocultar(entrada), esperado, entrada);
});

test("exceções e números curtos saem intactos, sozinhos e entre palavras", () => {
  const falhas: string[] = [];
  for (const t of [...EXCECOES, ...CURTOS]) if (ocultar(t) !== t) falhas.push(`${t} => ${ocultar(t)}`);
  const sorteio = gerador(42);
  // Separadores que não são junção. Quebra de linha fica fora, e o valor de 8 dígitos sem "R$" também: o ocultador do
  // Wall-e, que roda depois, lê CPF e telefone através da quebra de linha e lê "30. 34567890" como DDD e telefone
  // (oculta a mais, nunca a menos). Esses dois ficam conferidos sozinhos na lista acima.
  const todos = [...EXCECOES, ...CURTOS].filter((t) => t !== "34567890,12 reais"), palavras = [" e ", " festa ", " às ", " com ", ", ", "; ", ". "];
  for (let i = 0; i < 5000; i++) {
    let t = todos[Math.floor(sorteio() * todos.length)];
    const n = 1 + Math.floor(sorteio() * 4);
    for (let j = 0; j < n; j++) t += palavras[Math.floor(sorteio() * palavras.length)] + todos[Math.floor(sorteio() * todos.length)];
    if (ocultar(t) !== t) falhas.push(`${JSON.stringify(t)} => ${JSON.stringify(ocultar(t))}`);
  }
  assert.deepEqual(falhas.slice(0, 20), [], `${falhas.length} falhas`);
});

test("bateria: casos do Astra r5, r6 e r7 e fronteiras decididas, com a saída inteira", () => {
  const T = "[telefone omitido]", E = "[e-mail omitido]";
  const casos: [string, string][] = [
    // r6 P1: dois celulares unidos por barra viram um marcador só (nenhum dígito sobra)
    ["Telefones: 95123-4567/95123-4568", `Telefones: ${T}`],
    ["Telefones: 3456-7890/3456-7891", `Telefones: ${T}`],
    ["Telefones: 3456-7890 / 3456-7891", `Telefones: ${T}`],
    ["Telefones: 3456-7890, 3456-7891", `Telefones: ${T}, ${T}`],
    ["fone 3456 . 7890", `fone ${T}`],
    ["fone 3456.7890. Até amanhã", `fone ${T}. Até amanhã`],
    ["às 10h. 3456-7890", `às 10h. ${T}`],
    ["Festa 04/12/2026, fone 3456-7890/99876-5432", `Festa 04/12/2026, fone ${T}`],
    ["04/12 e 05/12", "04/12 e 05/12"],
    // r7 P1: hífen não separável (U+2011) e dois espaços entre os grupos
    ["Fone: 95123‑4567", `Fone: ${T}`],
    ["Fone: 95123  4567", `Fone: ${T}`],
    ["Fone: 95123 – 4567, até amanhã", `Fone: ${T}, até amanhã`],
    // r7 P2: algarismos arábico-índicos, sozinhos e misturados com ASCII
    ["Telefone: ٩٥١٢٣٤٥٦٧", `Telefone: ${T}`],
    ["Telefone: 951٢٣-45٦٧", `Telefone: ${T}`],
    ["Telefone: ३५१२३ ४५६७ 2 adultos", `Telefone: ${T} 2 adultos`],
    // r7 P2: apóstrofo na parte local do e-mail
    ["ana.souza'silva@example.invalid", E],
    // r6 P2: o e-mail inteiro sai, com dígitos antes ou depois do @
    ["ana.souza@buffet.34567890.com.br", E],
    ["escreva para ana.souza@buffet.34567890.com.br hoje", `escreva para ${E} hoje`],
    ["34567890@buffet.com.br", E],
    ["ana arroba 34567890 ponto com", E],
    // fronteira: a quantidade depois do número fica quando o que sobra antes ainda tem 8 dígitos
    ["Telefone: 34567890 2 adultos", `Telefone: ${T} 2 adultos`],
    ["Telefone: 3456 7890 2 adultos", `Telefone: ${T} 2 adultos`],
    ["Telefone: (61) 3456-7890 15 convidados", `Telefone: ${T} 15 convidados`],
    ["cel 61 99876-5432 3 crianças", `cel ${T} 3 crianças`],
    // na dúvida, oculta: sem os 8 dígitos antes, a quantidade sai junto
    ["1234567 8 adultos", `${T} adultos`],
    // exceção vizinha fica; exceção colada por hífen, ponto ou barra não vale
    ["Dia 04/12 3456-7890", `Dia 04/12 ${T}`],
    ["às 10:30 3456-7890", `às 10:30 ${T}`],
    ["R$ 250,50 3456-7890", `R$ 250,50 ${T}`],
    ["14h30 3456-7890 às 9h", `14h30 ${T} às 9h`],
    ["3456-7890/04/12", T],
    // valor: "R$" e "reais" com milhar e centavos ficam; número que continua outro grupo não é valor
    ["34567890,12 reais", "34567890,12 reais"],
    ["3456 7890 reais", `${T} reais`],
    ["R$ 3456 7890", `R$ ${T}`],
    ["34567890,61 3456-7890", `${T},${T}`],
    // número curto solto antes do telefone entra na sequência (custo aceito)
    ["dia 15 3456-7890", `dia ${T}`],
  ];
  for (const [entrada, esperado] of casos) assert.equal(ocultar(entrada), esperado, entrada);
});
