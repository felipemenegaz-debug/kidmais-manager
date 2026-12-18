import assert from "node:assert/strict";
import test from "node:test";
import { leituraSchema } from "../../comercial/importacao-tabela/esquema.ts";
import { leituraContratoSchema } from "../../contratos/modelo-empresa/leitura.ts";
import { z } from "zod";
import { falhaDoCaminho, validarLeitura } from "./validar-leitura.ts";
import { OMITIDO, TAMANHO_MAXIMO_FALHA } from "../../log/eventos.ts";
import { linhaDeLog } from "../../log/registro.ts";

/** 6b-2e-2: o JSON da linha do logger (`<prefixo> <evento> {json}`). */
const jsonDe = (linha: string) => JSON.parse(linha.slice(linha.indexOf("{"))) as Record<string, unknown>;

const avisos: string[] = [];
console.warn = (...partes: unknown[]) => { avisos.push(partes.map(String).join(" ")); };

const pacote = {
  nome: "Festa Completa", pagina: 1, descricao: null, selo: null, duracao: null, convidadosMin: 1, convidadosMax: 50, inclusos: [],
  cobranca: "FAIXAS", grades: [{ horario: "UNICO", linhas: [{ de: 1, ate: 50, valor: 9790, rotulo: null }] }], valorPorConvidado: null, aPartirDe: null,
};
const tabela = { pacotes: [pacote], adicionais: [], comuns: [], horarios: [], informacoes: [], naoImportavel: [] };

test("texto e lista acima do limite são aparados no limite; o resto da leitura fica igual", () => {
  const r = leituraSchema.safeParse(tabela);
  assert.ok(r.success, "fixture dentro do schema");
  const longa = { ...tabela, pacotes: [{ ...pacote, selo: "x".repeat(500), inclusos: Array.from({ length: 80 }, (_, i) => `item ${i}`) }] };
  avisos.length = 0;
  const lido = validarLeitura(leituraSchema, JSON.stringify(longa), "tabela de preços");
  assert.equal(lido.pacotes[0].selo?.length, 80);
  assert.equal(lido.pacotes[0].inclusos.length, 60);
  assert.equal(lido.pacotes[0].grades[0].linhas[0].valor, 9790);
  // 6b-2e-2: linha do logger; o 1º caminho aparado em código (TOO_BIG à frente, sem índice) e o total de caminhos.
  assert.deepEqual(avisos, ['[Kidmais IA] leitura aparada ao limite {"motivo":"tabela de preços","falha":"TOO_BIG:PACOTES:SELO","quantidade":2}']);
  assert.doesNotMatch(avisos.join("\n"), /x{20}|item 7/, "o log não leva conteúdo do documento");
});

test("divergência que não é tamanho continua recusada, com diagnóstico só de caminho e código", () => {
  avisos.length = 0;
  assert.throws(() => validarLeitura(leituraSchema, JSON.stringify({ ...tabela, pacotes: [{ ...pacote, cobranca: "SEGREDO" }] }), "tabela de preços"), z.ZodError);
  // 6b-2e-2: o 1º problema em código (código do zod e caminho sem índice) e o total de problemas; o tamanho do texto sai.
  assert.deepEqual(avisos, ['[Kidmais IA] leitura fora do formato {"motivo":"tabela de preços","codigo":"SCHEMA","falha":"INVALID_VALUE:PACOTES:COBRANCA","quantidade":1}']);
  assert.doesNotMatch(avisos.join("\n"), /SEGREDO/);
  avisos.length = 0;
  assert.throws(() => validarLeitura(leituraSchema, '{"pacotes": [', "tabela de preços"), SyntaxError);
  assert.deepEqual(avisos, ['[Kidmais IA] leitura fora do formato {"motivo":"tabela de preços","codigo":"JSON","quantidade":13}']);
});

// ----- 6b-2e-2: prova direta das linhas, do retorno e das exceções -----

test("6b-2e-2: schema que reprova lança o MESMO ZodError do safeParse e emite uma linha só, sem dado do documento", () => {
  const texto = JSON.stringify({ ...tabela, pacotes: [{ ...pacote, nome: 42, cobranca: "SEGREDO" }] });
  const esperado = leituraSchema.safeParse(JSON.parse(texto));
  assert.equal(esperado.success, false);
  avisos.length = 0;
  let lancado: unknown;
  try { validarLeitura(leituraSchema, texto, "tabela de preços"); } catch (e) { lancado = e; }
  assert.ok(lancado instanceof z.ZodError);
  assert.deepEqual(lancado.issues, esperado.error?.issues, "a exceção é a do schema, sem mudança");
  assert.equal(avisos.length, 1);
  assert.deepEqual(jsonDe(avisos[0]), { motivo: "tabela de preços", codigo: "SCHEMA", falha: falhaDoCaminho(esperado.error!.issues[0].code, esperado.error!.issues[0].path), quantidade: esperado.error!.issues.length });
  assert.ok(avisos[0].startsWith("[Kidmais IA] leitura fora do formato {"), avisos[0]);
  assert.doesNotMatch(avisos[0], /SEGREDO|Festa Completa|caminhos|problemas|tamanho|etapa/);
});

test("6b-2e-2: texto aparado retorna a leitura aparada e emite leitura aparada ao limite; aparar sem convergir lança como antes", () => {
  const contrato = {
    titulo: "Contrato de Festa", contratada: { nome: "Buffet Alegria", documento: "", endereco: "", representante: "" },
    preambulo: [], clausulas: [{ titulo: null, texto: "a".repeat(5000) }], observacoes: [], cidadeAssinatura: "Goiânia/GO",
  };
  avisos.length = 0;
  const lido = validarLeitura(leituraContratoSchema, JSON.stringify({ conteudo: contrato, avisos: [] }), "modelo de contrato");
  assert.equal(lido.conteudo.clausulas[0].texto, "a".repeat(4000));
  assert.deepEqual(avisos, ['[Kidmais IA] leitura aparada ao limite {"motivo":"modelo de contrato","falha":"TOO_BIG:CONTEUDO:CLAUSULAS:TEXTO","quantidade":1}']);

  // Problema "aparável" cujo caminho não existe: nada é aparado, as 8 rodadas acabam e sai a etapa APARAR.
  const teimoso = z.object({ a: z.string() }).superRefine((_v, ctx) => {
    ctx.addIssue({ code: "too_big", origin: "string", maximum: 1, inclusive: true, path: ["x", "y"], message: "teimoso" });
  });
  for (const [texto, quantidade] of [['{"a":"b"}', 9], [JSON.stringify({ a: "b".repeat(10_000) }), OMITIDO]] as const) {
    avisos.length = 0;
    assert.throws(() => validarLeitura(teimoso as unknown as z.ZodType<{ a: string }>, texto, "modelo de contrato"), { name: "Error", message: "leitura fora do formato" });
    assert.deepEqual(avisos.map(jsonDe), [{ motivo: "modelo de contrato", codigo: "APARAR", quantidade }], "acima de 9999 a quantidade sai [omitido]");
  }
});

test("6b-2e P3: chave literal com ponto aparada vira uma parte só (TOO_BIG:A_B), sem se partir em duas", () => {
  const comPonto = z.object({ "a.b": z.string().max(3) }).strict();
  avisos.length = 0;
  const lido = validarLeitura(comPonto as unknown as z.ZodType<{ "a.b": string }>, JSON.stringify({ "a.b": "abcdef" }), "modelo de contrato");
  assert.deepEqual(lido, { "a.b": "abc" }, "o valor aparado fica no limite");
  assert.deepEqual(avisos, ['[Kidmais IA] leitura aparada ao limite {"motivo":"modelo de contrato","falha":"TOO_BIG:A_B","quantidade":1}']);
});

test("6b-2e-2: falhaDoCaminho converte o caminho do zod em código aceito pela chave falha", () => {
  const falha = (valor: string) => jsonDe(linhaDeLog("[Kidmais IA]", "leitura aparada ao limite", { motivo: "tabela de preços", falha: valor })).falha;
  // Exemplo do plano; índice numérico (número ou texto só de dígitos) sai.
  assert.equal(falhaDoCaminho("invalid_type", ["pacotes", 3, "itens", 0, "nome"]), "INVALID_TYPE:PACOTES:ITENS:NOME");
  assert.equal(falhaDoCaminho("too_big", "pacotes.0.selo".split(".")), "TOO_BIG:PACOTES:SELO");
  assert.equal(falhaDoCaminho("invalid_value", []), "INVALID_VALUE");
  // Caractere fora de [A-Z0-9_] vira `_` (acento, ponto, espaço, hífen, símbolo).
  assert.equal(falhaDoCaminho("custom", ["preço-final", "a b", Symbol("s")]), "CUSTOM:PRE_O_FINAL:A_B:SYMBOL_S_");
  for (const c of ["INVALID_TYPE:PACOTES:ITENS:NOME", "TOO_BIG:PACOTES:SELO", "CUSTOM:PRE_O_FINAL:A_B:SYMBOL_S_"]) assert.equal(falha(c), c);
  // Corte no último `:` que cabe em 120.
  const longo = falhaDoCaminho("too_big", Array.from({ length: 30 }, (_, i) => `campo${String.fromCharCode(97 + (i % 26))}`));
  assert.ok(longo.length <= TAMANHO_MAXIMO_FALHA, String(longo.length));
  assert.equal(longo.length, 119, "TOO_BIG e 16 partes de 6 caracteres");
  assert.ok(longo.split(":").every((p) => /^[A-Z0-9_]+$/.test(p)), "corta só no separador, nunca no meio da parte");
  assert.equal(longo, ["TOO_BIG", ...Array.from({ length: 30 }, (_, i) => `CAMPO${String.fromCharCode(65 + (i % 26))}`)].join(":").slice(0, longo.length));
  assert.equal(longo.length + 1 + "CAMPOX".length > TAMANHO_MAXIMO_FALHA, true, "a próxima parte não caberia");
  assert.equal(falha(longo), longo);
  // Parte do caminho que sozinha passa de 120: o corte deixa só o código do zod.
  assert.equal(falhaDoCaminho("too_big", ["x".repeat(130)]), "TOO_BIG");
  // Sem `:` dentro dos 120 não há onde cortar: o validador omite.
  const semCorte = falhaDoCaminho("x".repeat(130), ["a"]);
  assert.ok(semCorte.length > TAMANHO_MAXIMO_FALHA);
  assert.equal(falha(semCorte), OMITIDO);
  // 8 dígitos seguidos (telefone, CPF) numa chave: o validador omite.
  const comDigitos = falhaDoCaminho("invalid_key", ["contato12345678"]);
  assert.equal(comDigitos, "INVALID_KEY:CONTATO12345678");
  assert.equal(falha(comDigitos), OMITIDO);
  // Chave vazia gera parte vazia, fora do formato FALHA: o validador omite.
  assert.equal(falha(falhaDoCaminho("custom", ["", "a"])), OMITIDO);
});

test("modelo de contrato: cláusula longa aparada, lista de avisos aparada", () => {
  const conteudo = {
    titulo: "Contrato de Festa", contratada: { nome: "Buffet Alegria", documento: "12.345.678/0001-90", endereco: "Goiânia/GO", representante: "João" },
    preambulo: [], clausulas: [{ titulo: null, texto: "a".repeat(5000) }], observacoes: [], cidadeAssinatura: "Goiânia/GO",
  };
  const lido = validarLeitura(leituraContratoSchema, JSON.stringify({ conteudo, avisos: Array.from({ length: 50 }, () => "aviso") }), "modelo de contrato");
  assert.equal(lido.conteudo.clausulas[0].texto.length, 4000);
  assert.equal(lido.avisos.length, 40);
});

// Staging 03/12/2026: PDF com a razão social (pág. 1) e o local da assinatura (pág. 4) em branco. A IA devolvia JSON
// bem formado e a validação recusava com too_small em conteudo.contratada.nome e conteudo.cidadeAssinatura.
const contratoBase = {
  titulo: "Contrato de Prestação de Serviços de Festa",
  contratada: { nome: "Buffet Alegria", documento: "", endereco: "", representante: "" },
  preambulo: ["Pelo presente instrumento particular..."],
  clausulas: [
    { titulo: "Objeto", texto: "Festa em {{festa.data}}, das {{festa.inicio}} às {{festa.fim}}." },
    { titulo: "Preço", texto: "Total de {{valor.total}}, {{pagamento.condicao}}." },
    { titulo: null, texto: "Foro da comarca." },
  ],
  observacoes: [],
  cidadeAssinatura: "Goiânia/GO",
};
const respostaIa = (nome: string, cidade: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ conteudo: { ...contratoBase, contratada: { ...contratoBase.contratada, nome }, cidadeAssinatura: cidade, ...extra }, avisos: ["Razão social em branco no PDF."] });

test("modelo de contrato: razão social e/ou cidade da assinatura em branco no PDF são aceitas como vazias, sem inventar valor", () => {
  for (const [nome, cidade] of [["", "Goiânia/GO"], ["Buffet Alegria", ""], ["", ""], ["   ", " \t "]]) {
    avisos.length = 0;
    const lido = validarLeitura(leituraContratoSchema, respostaIa(nome, cidade), "modelo de contrato");
    assert.equal(lido.conteudo.contratada.nome, nome.trim());
    assert.equal(lido.conteudo.cidadeAssinatura, cidade.trim());
    assert.doesNotMatch(JSON.stringify(lido), /A preencher/);
    assert.deepEqual(lido.conteudo.clausulas, contratoBase.clausulas, "cláusulas e ordem preservadas");
    assert.deepEqual(lido.conteudo.preambulo, contratoBase.preambulo);
    assert.deepEqual(lido.avisos, ["Razão social em branco no PDF."]);
    assert.doesNotMatch(avisos.join("\n"), /fora do formato/);
  }
});

test("modelo de contrato: JSON malformado, tipo errado, campo extra e sem cláusulas continuam recusados", () => {
  avisos.length = 0;
  assert.throws(() => validarLeitura(leituraContratoSchema, respostaIa("", "").slice(0, 80), "modelo de contrato"));
  // 6b-2e-2: a etapa virou `codigo` na linha do logger.
  assert.deepEqual(avisos, ['[Kidmais IA] leitura fora do formato {"motivo":"modelo de contrato","codigo":"JSON","quantidade":80}']);
  for (const ruim of [
    JSON.stringify({ conteudo: { ...contratoBase, contratada: { ...contratoBase.contratada, nome: 123 } }, avisos: [] }),
    JSON.stringify({ conteudo: { ...contratoBase, cidadeAssinatura: null }, avisos: [] }),
    respostaIa("", "", { inventado: "x" }),
    JSON.stringify({ conteudo: { ...contratoBase, contratada: { ...contratoBase.contratada, cnpj: "x" } }, avisos: [] }),
    respostaIa("", "", { clausulas: [] }),
    // Revisão Astra r1: a exceção é só para vazio; 1 caractere (aparado) continua recusado.
    respostaIa("A", "Goiânia/GO"),
    respostaIa("Buffet Alegria", " G "),
    JSON.stringify({ conteudo: contratoBase }),
  ]) {
    avisos.length = 0;
    assert.throws(() => validarLeitura(leituraContratoSchema, ruim, "modelo de contrato"));
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /^\[Kidmais IA\] leitura fora do formato \{"motivo":"modelo de contrato","codigo":"SCHEMA","falha":"[A-Z0-9_:]+","quantidade":\d+\}$/);
  }
});
