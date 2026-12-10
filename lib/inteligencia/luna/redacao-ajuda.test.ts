import assert from "node:assert/strict";
import test from "node:test";
import { pareceDuvidaDeUso } from "../conversa.ts";
import { LIMITE_RESPOSTA_AJUDA, mensagensRedacaoAjuda, montarRespostaAjuda, unidadesDaAjuda } from "./redacao-ajuda.ts";

const TRECHOS = [
  "Conectar o WhatsApp da empresa › Como conectar:\n1. Em Conectar WhatsApp Business, digite sua senha no campo Confirme sua senha.\n2. Clique em Preparar conexão.\n3. Clique em Continuar na Meta.\n\nDepois de conectar, a tela avisa que a conta foi conferida. O envio será ativado numa próxima etapa.",
  "Salões, pacotes e itens › Onde fica:\nAbra Configurações › Pacotes para criar um pacote. Cada pacote aceita de 10 a 80 convidados.\n- Pacotes arquivados não aparecem no fechamento.",
];

test("ajuda extrativa: trechos viram unidades (passo e item inteiros, parágrafo em frases); o cabeçalho nunca é unidade", () => {
  const u = unidadesDaAjuda(TRECHOS);
  assert.deepEqual(u.map((x) => x.texto), [
    "1. Em Conectar WhatsApp Business, digite sua senha no campo Confirme sua senha.",
    "2. Clique em Preparar conexão.",
    "3. Clique em Continuar na Meta.",
    "Depois de conectar, a tela avisa que a conta foi conferida.",
    "O envio será ativado numa próxima etapa.",
    "Abra Configurações › Pacotes para criar um pacote.",
    "Cada pacote aceita de 10 a 80 convidados.",
    "- Pacotes arquivados não aparecem no fechamento.",
  ]);
  assert.deepEqual(u.map((x) => x.id), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(u[0].origem, "Conectar o WhatsApp da empresa › Como conectar");
  assert.equal(u[5].origem, "Salões, pacotes e itens › Onde fica");
  assert.deepEqual(u.map((x) => x.passo), [true, true, true, false, false, false, false, false]);
});

test("ajuda extrativa: a resposta é só texto do artigo, na ordem do artigo, com os passos renumerados", () => {
  assert.equal(montarRespostaAjuda([3, 1, 2], TRECHOS), "1. Em Conectar WhatsApp Business, digite sua senha no campo Confirme sua senha.\n2. Clique em Preparar conexão.\n3. Clique em Continuar na Meta.");
  // Passos 2 e 3 escolhidos sem o 1: renumerados a partir de 1 (não sobra "2." solto).
  assert.equal(montarRespostaAjuda([2, 3, 4], TRECHOS), "1. Clique em Preparar conexão.\n2. Clique em Continuar na Meta.\nDepois de conectar, a tela avisa que a conta foi conferida.");
  assert.equal(montarRespostaAjuda([6, 7], TRECHOS), "Abra Configurações › Pacotes para criar um pacote.\nCada pacote aceita de 10 a 80 convidados.");
  // Toda linha da resposta existe, palavra por palavra, em algum trecho (fora a numeração).
  const fonte = TRECHOS.join("\n");
  for (const linha of montarRespostaAjuda([1, 2, 3, 4, 5, 6, 7, 8], TRECHOS)!.split("\n")) assert.ok(fonte.includes(linha.replace(/^\d+\. /, "")), linha);
});

test("ajuda extrativa: id inexistente, repetido ou seleção vazia não produzem texto; excesso é cortado no limite", () => {
  assert.equal(montarRespostaAjuda([], TRECHOS), null);
  assert.equal(montarRespostaAjuda([0, 99, -3], TRECHOS), null);
  assert.equal(montarRespostaAjuda([2, 2, 2, 99], TRECHOS), "1. Clique em Preparar conexão.");
  const longo = [`Artigo › Seção:\n${Array.from({ length: 30 }, (_, i) => `- Item ${i + 1} com um texto razoavelmente comprido para ocupar espaço na resposta final.`).join("\n")}`];
  const texto = montarRespostaAjuda(Array.from({ length: 30 }, (_, i) => i + 1), longo)!;
  assert.ok(texto.length <= LIMITE_RESPOSTA_AJUDA && texto.split("\n").length <= 12);
});

test("ajuda extrativa: o modelo recebe a pergunta minimizada e no máximo 3 trechos, como unidades numeradas", () => {
  const m = mensagensRedacaoAjuda({ pergunta: "Como conecto? Meu CPF é 123.456.789-09", trechos: ["A:\na.", "B:\nb.", "C:\nc.", "D:\nd."] });
  const dados = JSON.parse(m[1].conteudo) as { pergunta: string; unidades: Array<{ id: number; artigo: string; texto: string }> };
  assert.deepEqual(dados.unidades, [{ id: 1, artigo: "A", texto: "a." }, { id: 2, artigo: "B", texto: "b." }, { id: 3, artigo: "C", texto: "c." }]);
  assert.ok(!dados.pergunta.includes("123.456.789-09"));
  assert.match(m[0].conteudo, /NÃO escreve a resposta/);
});

test("dúvida de uso: perguntas de como/onde/o que e mensagens terminadas em '?' valem a busca na ajuda", () => {
  for (const sim of ["Como eu faço uma pré reserva?", "onde fica a agenda", "O que é fechamento negociado", "Tem como mudar o horário", "Oi, como funciona a tela Resultados", "não consigo conectar o whatsapp", "A promoção vale no sábado?"]) {
    assert.equal(pareceDuvidaDeUso(sim), true, sim);
  }
  for (const nao of ["blablabla xyz", "crie um pacote Premium", "contratos pendentes", "obrigado"]) assert.equal(pareceDuvidaDeUso(nao), false, nao);
});
