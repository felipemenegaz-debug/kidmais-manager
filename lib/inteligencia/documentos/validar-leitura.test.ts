import assert from "node:assert/strict";
import test from "node:test";
import { leituraSchema } from "../../comercial/importacao-tabela/esquema.ts";
import { leituraContratoSchema } from "../../contratos/modelo-empresa/leitura.ts";
import { validarLeitura } from "./validar-leitura.ts";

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
  assert.match(avisos.join("\n"), /aparada ao limite.*pacotes\.0\.selo/);
  assert.doesNotMatch(avisos.join("\n"), /x{20}|item 7/, "o log não leva conteúdo do documento");
});

test("divergência que não é tamanho continua recusada, com diagnóstico só de caminho e código", () => {
  avisos.length = 0;
  assert.throws(() => validarLeitura(leituraSchema, JSON.stringify({ ...tabela, pacotes: [{ ...pacote, cobranca: "SEGREDO" }] }), "tabela de preços"));
  assert.match(avisos.join("\n"), /"etapa":"schema".*"caminho":"pacotes\.0\.cobranca"/);
  assert.doesNotMatch(avisos.join("\n"), /SEGREDO/);
  avisos.length = 0;
  assert.throws(() => validarLeitura(leituraSchema, '{"pacotes": [', "tabela de preços"));
  assert.match(avisos.join("\n"), /"etapa":"json","tamanho":13/);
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
  assert.match(avisos.join("\n"), /"etapa":"json"/);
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
    assert.match(avisos.join("\n"), /"etapa":"schema"/);
  }
});
