import test from "node:test";
import assert from "node:assert/strict";
import { dataCivilValida, ocultarTextoLivreParaAssistente as ocultar } from "./ocultar-texto-livre.ts";

const N = "[número omitido]";
const E = "[e-mail omitido]";

/** Formatos brasileiros comuns: entrada → saída esperada. Todo número de 8 dígitos ou mais vira o mesmo marcador. */
const OCULTADOS: [string, string][] = [
  // celular, com e sem 9, com +55, espaços, pontos, hífens e parênteses
  ["61 99876-5432", N], ["(61) 99876-5432", `(${N}`], ["(61)998765432", `(${N}`], ["+55 61 99876-5432", `+${N}`],
  ["+5561998765432", `+${N}`], ["55 61 99876 5432", N], ["61.99876.5432", N], ["998765432", N], ["99876-5432", N],
  ["9 9876-5432", N], ["(61) 9 9876-5432", `(${N}`], ["8765-4321", N], ["87654321", N],
  ["whatsapp +55 61 99876 5432", `whatsapp +${N}`],
  // fixo, com e sem DDD, com e sem rótulo
  ["3456-7890", N], ["34567890", N], ["3456 7890", N], ["3456.7890", N], ["6134567890", N],
  ["Telefone fixo: 34567890", `Telefone fixo: ${N}`], ["Telefone: (61) 3456-7890", `Telefone: (${N}`],
  // CPF, CNPJ, RG e CEP: sem regra própria, saem pela regra geral
  ["123.456.789-09", N], ["12345678909", N], ["12.345.678/0001-95", N], ["RG: 12.345.678-9", `RG: ${N}`],
  ["RG 12345678-9 SSP/SP", `RG ${N} SSP/SP`], ["CEP 70000-000", `CEP ${N}`],
  // e-mail: o token inteiro
  ["ana+festa@mail.empresa.com.br", E], ["ANA@X.COM", E], ["escreva para ana@x.com hoje", `escreva para ${E} hoje`],
  // o caso do parecer, inteiro
  ["Telefone fixo: 34567890. RG: 12.345.678-9.", `Telefone fixo: ${N}. RG: ${N}.`],
];

/** Menos de 8 dígitos ou data civil válida isolada: ficam como estão. */
const INTACTOS = [
  "R$ 1.234,56", "R$ 2.500,00", "R$ 99.999,99", "04/12/2026", "4/12/2026", "04-12-2026", "04.12.2026", "29/02/2028",
  "29/02/2000", "30/11/2026", "04/12", "04/12/26", "10:30", "10:30:00", "14h30", "12 contratos", "1.234 pedidos",
  "35,5%", "Campanha Dia das Mães 2026", "pedido 1234567", "RG", "RG 1234", "Telefone: ", "dia 04/12/2026 às 10h",
  "pedido 1234 em 04/12/2026",
];

/** Custos aceitos da regra única (decisão de 07/12/2026). */
const CUSTO_ACEITO: [string, string][] = [
  ["R$ 100.000,00", `R$ ${N}`], ["R$ 12.345.678,00", `R$ ${N}`], ["R$ 34567890", `R$ ${N}`],
  ["34567890 2 adultos", `${N} adultos`], ["RG 12.345.678-9 2 adultos", `RG ${N} adultos`],
  ["31/11/2026", N], ["29/02/2027", N], ["00/12/2026", N], ["04/13/2026", N], ["2026-12-04", N],
  ["29/02/0000", N], ["01/01/0000", N],
  ["04/12/2026 10:30", N], ["dia 04/12/2026, 3456-7890", `dia ${N}`], ["04/12/2026/1", N],
  ["20261204", N], ["pedido 1234-5678", `pedido ${N}`], ["Pedido 34567890ABC", `Pedido ${N}ABC`],
  ["nº do pedido: 3456 7890", `no do pedido: ${N}`], ["ana arroba 34567890 ponto com", `ana arroba ${N} ponto com`],
];

/**
 * Camada adicional do Wall-e (nomes, endereço, nascimento), por último. Só oculta a mais; a data com rótulo de
 * nascimento sai mesmo isolada, e um endereço pode engolir um marcador vizinho (troca por outro marcador).
 */
const CAMADA_WALLE: [string, string][] = [
  ["Meu filho Pedro Henrique faz 5 anos", "Meu filho [nome omitido] faz 5 anos"],
  ["sou a mãe da Ana Souza, fone 61 99876-5432", `sou a mãe da [nome omitido], fone ${N}`],
  ["meu nome é Carla, ana@x.com", `meu nome é [nome omitido], ${E}`],
  ["Rua das Flores, 123, apto 4", "[endereço omitido], apto 4"], ["Avenida Brasil 1500", "[endereço omitido]"],
  ["SQN 210 bloco B apto 101", "[endereço omitido]"], ["Ligar para (61) 3456-7890, Rua X 12", `Ligar para (${N}, [endereço omitido]`],
  ["Rua das Flores 34567890 12", `Rua das Flores ${N}`],
  ["nascimento: 04/12/2020", "nascimento: [data de nascimento omitida]"],
  ["nasc 12/03/2019 e 34567890", `nasc [data de nascimento omitida] e ${N}`],
  // sem rótulo de nascimento, a camada não muda a data isolada nem a data com hora
  ["04/12/2026", "04/12/2026"], ["04/12/2026 10:30", N],
];

test("ocultador do assistente: a camada do Wall-e oculta nome, endereço e nascimento por último", () => {
  for (const [entrada, esperado] of CAMADA_WALLE) {
    assert.equal(ocultar(entrada), esperado, entrada);
    assert.equal(ocultar(esperado), esperado, `idempotente: ${entrada}`);
  }
});

test("ocultador do assistente: formatos comuns de telefone, documento, CEP e e-mail saem ocultos", () => {
  for (const [entrada, esperado] of OCULTADOS) assert.equal(ocultar(entrada), esperado, entrada);
});

test("ocultador do assistente: números curtos e datas civis válidas isoladas ficam como estão", () => {
  for (const t of INTACTOS) assert.equal(ocultar(t), t, t);
});

test("ocultador do assistente: custos aceitos (valor alto, número vizinho, data inválida ou colada)", () => {
  for (const [entrada, esperado] of CUSTO_ACEITO) assert.equal(ocultar(entrada), esperado, entrada);
});

test("data civil: meses de 30 e 31 dias e fevereiro com e sem ano bissexto", () => {
  assert.equal(dataCivilValida(30, 11, 2026), true);
  assert.equal(dataCivilValida(31, 11, 2026), false);
  assert.equal(dataCivilValida(31, 12, 2026), true);
  assert.equal(dataCivilValida(28, 2, 2027), true);
  assert.equal(dataCivilValida(29, 2, 2027), false);
  assert.equal(dataCivilValida(29, 2, 2028), true);
  assert.equal(dataCivilValida(29, 2, 1900), false);
  assert.equal(dataCivilValida(29, 2, 2000), true);
  assert.equal(dataCivilValida(0, 1, 2026), false);
  assert.equal(dataCivilValida(1, 13, 2026), false);
  // Anos 0001–9999 (Astra r9): o ano 0000 não existe no calendário civil do projeto.
  assert.equal(dataCivilValida(29, 2, 0), false);
  assert.equal(dataCivilValida(1, 1, 0), false);
  assert.equal(dataCivilValida(1, 1, 1), true);
  assert.equal(dataCivilValida(31, 12, 9999), true);
  assert.equal(dataCivilValida(1, 1, 10000), false);
});
// A ida e volta do rascunho (ocultado na leitura, original preservado na escrita) é coberta ponta a ponta pela
// listagem do MCP em lib/oportunidades/fila-comercial.postgres.test.ts.
