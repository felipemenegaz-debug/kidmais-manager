import test from "node:test";
import assert from "node:assert/strict";
import { MAX_PASSADAS_CAMADA, ocultarComPassadas, ocultarTextoLivreParaAssistente as ocultar } from "./ocultar-texto-livre.ts";

/**
 * Bateria do ocultador do assistente (regra única, Astra r8). O VERIFICADOR abaixo é independente da expressão de
 * produção: é um laço simples sobre os caracteres da SAÍDA, que afirma, para qualquer entrada,
 * (1) nenhum "@" sobra;
 * (2) nenhuma sequência de grupos de dígitos (\p{Nd}) unidos por 1 a 4 caracteres que não são letra nem dígito soma
 *     8 dígitos ou mais, salvo quando a sequência é exatamente uma data civil válida dd/mm/aaaa (ou com "-" ou ".");
 * (3) ocultar é idempotente: ocultar(ocultar(x)) = ocultar(x). A camada do Wall-e, por último, é repetida até
 *     estabilizar; as três afirmações valem sobre a saída final.
 */
const N = "[número omitido]";
const E = "[e-mail omitido]";

const ehLetra = (c: string) => /\p{L}/u.test(c);
const ehDigito = (c: string) => /\p{Nd}/u.test(c);
// Zeros dos sistemas de algarismos usados nas entradas (a normalização leva os de largura total ao ASCII).
const ZEROS = [0x30, 0x660, 0x6f0, 0x966, 0x9e6];
function valorDoDigito(c: string) {
  const p = c.codePointAt(0)!;
  const zero = ZEROS.find((z) => p >= z && p <= z + 9);
  return zero === undefined ? NaN : p - zero;
}

/** Data dd/mm/aaaa válida, conferida à mão: três grupos (1–2, 1–2, 4 dígitos) e o mesmo separador de um caractere. */
function ehDataValida(cs: string[]) {
  const grupos: string[][] = [[]];
  const seps: string[] = [];
  for (const c of cs) {
    if (ehDigito(c)) grupos[grupos.length - 1].push(c);
    else { seps.push(c); grupos.push([]); }
  }
  if (grupos.length !== 3 || seps[0] !== seps[1] || !["/", "-", "."].includes(seps[0])) return false;
  const [d, m, a] = grupos;
  if (d.length < 1 || d.length > 2 || m.length < 1 || m.length > 2 || a.length !== 4) return false;
  const num = (g: string[]) => g.reduce((n, c) => n * 10 + valorDoDigito(c), 0);
  const dia = num(d), mes = num(m), ano = num(a);
  // Calendário civil do projeto: anos 0001–9999 (o ano 0000 não existe; Astra r9).
  if (Number.isNaN(dia + mes + ano) || ano < 1 || ano > 9999 || mes < 1 || mes > 12 || dia < 1) return false;
  const bissexto = ano % 400 === 0 || (ano % 4 === 0 && ano % 100 !== 0);
  const diasNoMes = mes === 2 ? (bissexto ? 29 : 28) : [4, 6, 9, 11].includes(mes) ? 30 : 31;
  return dia <= diasNoMes;
}

/** Violações das propriedades (1) e (2) na saída; vazio = cumpridas. */
export function violacoes(saida: string): string[] {
  const falhas: string[] = [];
  if (saida.includes("@")) falhas.push("@");
  const cs = [...saida];
  let i = 0;
  while (i < cs.length) {
    if (!ehDigito(cs[i])) { i++; continue; }
    const inicio = i;
    let digitos = 0;
    let fim = i;
    for (;;) {
      while (fim < cs.length && ehDigito(cs[fim])) { digitos++; fim++; }
      let k = 0;
      while (fim + k < cs.length && !ehDigito(cs[fim + k]) && !ehLetra(cs[fim + k])) k++;
      if (k >= 1 && k <= 4 && fim + k < cs.length && ehDigito(cs[fim + k])) fim += k;
      else break;
    }
    const seq = cs.slice(inicio, fim);
    if (digitos >= 8 && !ehDataValida(seq)) falhas.push(seq.join(""));
    i = fim;
  }
  return falhas;
}

/** Maior número de passadas da camada do Wall-e visto nas entradas conferidas (a passada sem mudança conta). */
let maxPassadas = 0;
function conferir(entrada: string, falhas: string[]) {
  const { texto: saida, passadas } = ocultarComPassadas(entrada);
  maxPassadas = Math.max(maxPassadas, passadas);
  if (passadas >= MAX_PASSADAS_CAMADA) falhas.push(`teto de passadas atingido: ${JSON.stringify(entrada)}`);
  const v = violacoes(saida);
  if (v.length) falhas.push(`${JSON.stringify(entrada)} => ${JSON.stringify(saida)} sobras ${JSON.stringify(v)}`);
  if (ocultar(saida) !== saida) falhas.push(`não idempotente: ${JSON.stringify(entrada)} => ${JSON.stringify(saida)} => ${JSON.stringify(ocultar(saida))}`);
  return saida;
}

test("verificador independente: reconhece o que deveria ter saído", () => {
  assert.deepEqual(violacoes("95123_4567"), ["95123_4567"]);
  assert.deepEqual(violacoes("31/11/2026"), ["31/11/2026"]);
  assert.deepEqual(violacoes("30/11/2026"), []);
  assert.deepEqual(violacoes("29/02/0000"), ["29/02/0000"], "o ano 0000 não existe");
  assert.deepEqual(violacoes("01/01/0001"), []);
  assert.deepEqual(violacoes("29/02/2028 1"), ["29/02/2028 1"]);
  assert.deepEqual(violacoes("1234 ____5678"), []);
  assert.deepEqual(violacoes("1234 ___5678"), ["1234 ___5678"]);
  assert.deepEqual(violacoes("1234a5678"), []);
  assert.deepEqual(violacoes("x@y"), ["@"]);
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

const SISTEMAS = ["0123456789", "٠١٢٣٤٥٦٧٨٩", "۰۱۲۳۴۵۶۷۸۹", "०१२३४५६७८९", "০১২৩৪৫৬৭৮৯", "０１２３４５６７８９"];
// Todo o alfabeto de junção: traços Unicode, espaços de qualquer tipo, tab, quebras de linha, pontuação, símbolos,
// "_", "#", "*", aspas, moeda, marcas combinantes e caracteres invisíveis (a normalização remove alguns).
const JUNCOES = [
  "-", "‐", "‑", "‒", "–", "—", "―", "﹣", "－", " ", "  ", "\t", " ", " ", "　", " ", "\n", "\r\n",
  ".", ",", ";", ":", "/", "\\", "(", ")", "[", "]", "{", "}", "+", "_", "#", "*", "&", "%", "$", "€", "£", "!", "?",
  "'", '"', "“", "”", "«", "»", "|", "~", "^", "=", "<", ">", "°", "©", "®", "™", "§", "¶", "•", "…", "·", "́",
  "​", "⁠", "­", "😀", "✓", "→", "½", "²",
];
const PALAVRAS = ["a", "x", "Ç", "ñ", "R$", " reais", " adultos", " anos", "h", "@", "＠", " arroba ", " ponto com", "nº ", "RG ", "CEP ", "ana@x.com",
  // gatilhos da camada do Wall-e (nome, endereço, nascimento), que roda por último e não pode desfazer as garantias
  "Rua das Flores ", "rua ", "Av. ", "SQN ", " bloco B ", "nascimento ", "nasc ", "meu filho ", "sou a mãe da ", " Ana", " Pedro Souza"];
const DATAS = ["04/12/2026", "31/11/2026", "30/11/2026", "29/02/2027", "29/02/2028", "04-12-2026", "04.12.2026", "4/1/2026", "29/02/1900", "29/02/0000", "01/01/0001"];

test("invariantes sobre a saída: 40.000 entradas aleatórias (semente fixa) com todo o alfabeto de junção", () => {
  const sorteio = gerador(20261207);
  const um = <T,>(lista: T[]) => lista[Math.floor(sorteio() * lista.length)];
  const falhas: string[] = [];
  const inicio = Date.now();
  for (let i = 0; i < 40000; i++) {
    const n = 3 + Math.floor(sorteio() * 40);
    const misto = sorteio() < 0.3, sistema = um(SISTEMAS);
    let entrada = "";
    for (let j = 0; j < n; j++) {
      const r = sorteio();
      if (r < 0.55) entrada += (misto ? um(SISTEMAS) : sistema)[Math.floor(sorteio() * 10)];
      else if (r < 0.75) entrada += um(JUNCOES);
      else if (r < 0.8) entrada += um(JUNCOES).repeat(2 + Math.floor(sorteio() * 3));
      else if (r < 0.92) entrada += um(PALAVRAS);
      else entrada += um(DATAS);
    }
    conferir(entrada, falhas);
  }
  assert.deepEqual(falhas.slice(0, 20), [], `${falhas.length} falhas`);
  // A camada estabiliza bem abaixo do teto: no máximo 3 passadas (a última sem mudança) nas 40.000 entradas.
  assert.ok(maxPassadas <= 3, `máximo de passadas observado: ${maxPassadas}`);
  console.log(`máximo de passadas da camada do Wall-e nas 40.000 entradas: ${maxPassadas}`);
  assert.ok(Date.now() - inicio < 30000, "sem retrocesso catastrófico nas expressões");
});

test("invariantes sobre a saída: cada junção, repetida de 1 a 6 vezes, entre dois grupos de 4 dígitos", () => {
  const falhas: string[] = [];
  for (const j of JUNCOES) for (let r = 1; r <= 6; r++) for (const s of SISTEMAS) {
    const g = (x: string) => x.replace(/[0-9]/g, (d) => s[Number(d)]);
    const entrada = `Fone ${g("9512")}${j.repeat(r)}${g("4567")} ok`;
    const saida = conferir(entrada, falhas);
    // Até 4 caracteres de junção entre os grupos (depois da normalização), os 8 dígitos saem.
    const juncao = [...j.repeat(r).normalize("NFKC").replace(/[​⁠­]/g, "")];
    if (juncao.length >= 1 && juncao.length <= 4 && juncao.every((c) => !ehDigito(c) && !ehLetra(c)) && saida !== `Fone ${N} ok`)
      falhas.push(`junção ${JSON.stringify(j)}×${r}: ${JSON.stringify(saida)}`);
  }
  assert.deepEqual(falhas.slice(0, 20), [], `${falhas.length} falhas`);
});

test("bateria: casos do Astra r5 a r9 e fronteiras decididas, com a saída inteira", () => {
  const casos: [string, string][] = [
    // r9: o ano 0000 não existe no calendário civil do projeto (anos 0001–9999)
    ["29/02/0000", N],
    ["01/01/0001", "01/01/0001"],
    // r8: "_" e "#" são junção; RG e CEP sem regra própria; valor com milhar que continua por hífen; data inexistente;
    // e-mail com a palavra "arroba" no meio do endereço
    ["95123_4567", N],
    ["95123#4567", N],
    ["RG: 95123-4567", `RG: ${N}`],
    ["CEP 12345-678-9012", `CEP ${N}`],
    ["R$ 9.512-3456", `R$ ${N}`],
    ["R$ 9.512,34", "R$ 9.512,34"],
    ["31/11/2026", N],
    ["30/11/2026", "30/11/2026"],
    ["29/02/2027", N],
    ["29/02/2028", "29/02/2028"],
    ["ana.souza+contatoarrobaexemplo.com@buffet.com", E],
    // r7: hífen não separável (U+2011), dois espaços, meia-risca, apóstrofo no e-mail, algarismos arábico-índicos e
    // devanágari, sozinhos e misturados
    ["Fone: 95123‑4567", `Fone: ${N}`],
    ["Fone: 95123  4567", `Fone: ${N}`],
    ["Fone: 95123 – 4567, até amanhã", `Fone: ${N}, até amanhã`],
    ["ana.souza'silva@example.invalid", E],
    ["escreva para ana.souza'silva@example.invalid hoje", `escreva para ${E} hoje`],
    ["Telefone: ٩٥١٢٣٤٥٦٧", `Telefone: ${N}`],
    ["Telefone: 951٢٣-45٦٧", `Telefone: ${N}`],
    ["Telefone: ३५१२३ ४५६७ 2 adultos", `Telefone: ${N} adultos`],
    ["٠٤/١٢/٢٠٢٦", "٠٤/١٢/٢٠٢٦"],
    ["٣١/١١/٢٠٢٦", N],
    // r6: dois telefones unidos viram um marcador; fim de frase não separa mais; e-mail com dígitos é um token
    ["Telefones: 95123-4567/95123-4568", `Telefones: ${N}`],
    ["Telefones: 3456-7890 / 3456-7891", `Telefones: ${N}`],
    ["Telefones: 3456-7890, 3456-7891", `Telefones: ${N}`],
    ["fone 3456 . 7890", `fone ${N}`],
    ["fone 3456.7890. Até amanhã", `fone ${N}. Até amanhã`],
    ["às 10h. 3456-7890", `às 10h. ${N}`],
    ["Festa 04/12/2026, fone 3456-7890/99876-5432", `Festa 04/12/2026, fone ${N}`],
    ["04/12 e 05/12", "04/12 e 05/12"],
    ["ana.souza@buffet.34567890.com.br", E],
    ["34567890@buffet.com.br", E],
    // r5: e-mail inteiro, em lista e entre pontuação, vira um marcador por token
    ["(ana@example.invalid)", E],
    ['"ana.silva"@example.invalid', E],
    ["ana@example.invalid, bia@example.invalid; caio@x.invalid", `${E} ${E} ${E}`],
    ["Contato:ana@example.invalid", E],
    ["3456-7890/ana@example.invalid", E],
    ["@", E],
    ["a@b@c", E],
    // número curto vizinho sai junto (custo aceito); separado por letra, fica
    ["Telefone: 34567890 2 adultos", `Telefone: ${N} adultos`],
    ["Telefone: (61) 3456-7890 15 convidados", `Telefone: (${N} convidados`],
    ["Telefone: 34567890 e 2 adultos", `Telefone: ${N} e 2 adultos`],
    ["Dia 04/12 3456-7890", `Dia ${N}`],
    ["3456-7890/04/12", N],
    ["34567890,12 reais", `${N} reais`],
    ["dia 15 3456-7890", `dia ${N}`],
    // mais de 4 caracteres entre os grupos: limitação aceita
    ["3456 _-_ 7890", "3456 _-_ 7890"],
  ];
  const falhas: string[] = [];
  for (const [entrada, esperado] of casos) {
    const saida = conferir(entrada, falhas);
    if (saida !== esperado) falhas.push(`${JSON.stringify(entrada)} => ${JSON.stringify(saida)}, esperado ${JSON.stringify(esperado)}`);
  }
  assert.deepEqual(falhas, []);
});
