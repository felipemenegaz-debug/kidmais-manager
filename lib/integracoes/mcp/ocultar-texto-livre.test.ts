import test from "node:test";
import assert from "node:assert/strict";
import { ocultarTextoLivreParaAssistente as ocultar } from "./ocultar-texto-livre.ts";

const T = "[telefone omitido]";
const D = "[documento omitido]";
const E = "[e-mail omitido]";

/** Formatos brasileiros comuns: entrada → saída esperada para o assistente. */
const OCULTADOS: [string, string][] = [
  // celular, com e sem 9, com +55, espaços, pontos, hífens e parênteses
  ["61 99876-5432", T], ["(61) 99876-5432", T], ["(61)998765432", T], ["+55 61 99876-5432", T], ["+5561998765432", T],
  ["55 61 99876 5432", T], ["61.99876.5432", T], ["998765432", T], ["99876-5432", T], ["9 9876-5432", T],
  ["(61) 9 9876-5432", T], ["+55 (61) 9 9876-5432", T], ["8765-4321", T], ["61 8765-4321", T], ["87654321", T],
  ["whatsapp +55 61 99876 5432", `whatsapp ${T}`], ["61998765432", D],
  // fixo, com e sem DDD, com e sem separador, com e sem rótulo
  ["3456-7890", T], ["34567890", T], ["3456 7890", T], ["3456.7890", T], ["61 3456-7890", T], ["6134567890", T],
  ["(61) 34567890", T], ["+55 61 3456 7890", T], ["Telefone fixo: 34567890", `Telefone fixo: ${T}`],
  ["tel 34567890", `tel ${T}`], ["Telefone: (61) 3456-7890", `Telefone: ${T}`], ["liga pra 3456.7890", `liga pra ${T}`],
  // CPF e CNPJ, com e sem pontuação
  ["123.456.789-09", D], ["12345678909", D], ["123 456 789 09", D], ["12.345.678/0001-95", D], ["12345678000195", D],
  // RG identificado por rótulo
  ["RG: 12.345.678-9", `RG: ${D}`], ["RG 123456789", `RG ${D}`], ["identidade 12.345.678-X", `identidade ${D}`],
  ["RG nº 1.234.567", `RG no ${D}`], ["RG: MG-12.345.678", `RG: ${D}`], ["RG 12345678-9 SSP/SP", `RG ${D} SSP/SP`],
  ["Identidade: 1234567 SSP/DF", `Identidade: ${D} SSP/DF`], ["cédula de identidade nº 12.345.678-9", `cédula de identidade no ${D}`],
  // e-mail com subdomínio e com "+"; CEP como já era
  ["ana+festa@mail.empresa.com.br", E], ["ANA@X.COM", E], ["CEP 70000-000", "[CEP omitido]"],
  // o caso do parecer, inteiro
  ["Telefone fixo: 34567890. RG: 12.345.678-9.", `Telefone fixo: ${T}. RG: ${D}.`],
];

/** Não são dado pessoal: ficam iguais (valores em reais, datas, quantidades, rótulos sem número). */
const INTACTOS = [
  "R$ 1.234,56", "R$ 12.345.678,00", "R$ 34567890", "R$ 3456 7890", "R$ 2.500,00", "04/12/2026", "2026-12-04", "20261204",
  "2026-12-04T10:00:00.000Z", "12 contratos", "1.234 pedidos", "35,5%", "Campanha Dia das Mães 2026", "2026 2027",
  "contato 2026-12-04", "contato 04/12/2026", "fone 12 convidados", "ref 12345678", "pedido 1234-5678", "10:30",
  "RG", "identidade", "telefone fixo", "RG 1234", "Org 12345678", "ORG 123456789", "Telefone: ", "RG: ",
];

/** Frases inteiras: o dado sai, a pontuação e o resto da frase ficam (saída completa fixada). */
const FRASES: [string, string][] = [
  // vírgula de pontuação depois do telefone sem DDD (a vírgula decimal continua segurando o número)
  ["Bia 34567890, prefere manhã", `Bia ${T}, prefere manhã`],
  ["Bia 3456 7890, prefere manhã", `Bia ${T}, prefere manhã`],
  ["Bia 3456-7890, prefere manhã", `Bia ${T}, prefere manhã`],
  ["Bia 3456.7890, prefere manhã", `Bia ${T}, prefere manhã`],
  ["tel 3456-7890, à tarde", `tel ${T}, à tarde`],
  ["contato 34567890, ok", `contato ${T}, ok`],
  ["Bia 34567890 confirmou", `Bia ${T} confirmou`],
  ["R$ 1.234,56, sinal pago", "R$ 1.234,56, sinal pago"],
  ["R$ 34567890, à vista", "R$ 34567890, à vista"],
  ["valor 3456,78, ok", "valor 3456,78, ok"],
  // RG: indicador de número depois dos dois-pontos e fim da captura no fim do RG
  ["RG: n° 12.345.678-9", `RG: n° ${D}`],
  ["RG: nº 12.345.678-9", `RG: no ${D}`],
  ["RG 12.345.678-9 2 adultos", `RG ${D} 2 adultos`],
  ["RG nº 12.345.678-9, 3 crianças", `RG no ${D}, 3 crianças`],
  ["RG 12 345 678 2 adultos", `RG ${D} 2 adultos`],
  ["RG 123456789 2 adultos", `RG ${D} 2 adultos`],
  ["identidade 12.345.678-X 4 convidados", `identidade ${D} 4 convidados`],
  // referência comercial depois de rótulo fica; telefone sem rótulo continua oculto
  ["pedido 34567890", "pedido 34567890"],
  ["Pedido 34567890ABC", "Pedido 34567890ABC"],
  ["pedido nº 34567890", "pedido no 34567890"],
  ["nº do pedido: 3456 7890", "no do pedido: 3456 7890"],
  ["protocolo 34567890", "protocolo 34567890"],
  ["código 34567890", "código 34567890"],
  ["ref. 34567890", "ref. 34567890"],
  ["referência 3456.7890", "referência 3456.7890"],
  ["34567890ABC", "34567890ABC"],
  ["pedido 1234 e telefone 34567890", `pedido 1234 e telefone ${T}`],
  ["Bia 34567890 fez o pedido 34567891", `Bia ${T} fez o pedido 34567891`],
  // data compacta e par de anos depois de rótulo de contato
  ["contato 20261204", "contato 20261204"],
  ["contato 2026 2027", "contato 2026 2027"],
  ["telefone 20261204", "telefone 20261204"],
  ["contato 2026.2027", "contato 2026.2027"],
  ["contato 34567890 em 20261204", `contato ${T} em 20261204`],
];

test("ocultador do assistente: frases com pontuação, RG com limites, referências e datas depois de rótulo", () => {
  for (const [entrada, esperado] of FRASES) assert.equal(ocultar(entrada), esperado, entrada);
});

test("ocultador do assistente: formatos brasileiros comuns de telefone, CPF, CNPJ, RG e e-mail saem ocultos", () => {
  for (const [entrada, esperado] of OCULTADOS) assert.equal(ocultar(entrada), esperado, entrada);
});

test("ocultador do assistente: valores, datas, quantidades e rótulos sem número ficam como estão", () => {
  for (const t of INTACTOS) assert.equal(ocultar(t), t, t);
});
// A ida e volta do rascunho (ocultado na leitura, original preservado na escrita) é coberta ponta a ponta pela
// listagem do MCP em lib/oportunidades/fila-comercial.postgres.test.ts.
