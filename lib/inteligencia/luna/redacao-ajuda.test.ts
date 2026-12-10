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

test("ajuda extrativa: a resposta é só texto do artigo, na ordem e com a numeração do artigo", () => {
  const passos = "1. Em Conectar WhatsApp Business, digite sua senha no campo Confirme sua senha.\n2. Clique em Preparar conexão.\n3. Clique em Continuar na Meta.";
  assert.equal(montarRespostaAjuda([3, 1, 2], TRECHOS), passos);
  assert.equal(montarRespostaAjuda([6, 7], TRECHOS), "Abra Configurações › Pacotes para criar um pacote.\nCada pacote aceita de 10 a 80 convidados.");
  // Toda linha da resposta existe, palavra por palavra, em algum trecho.
  const fonte = TRECHOS.join("\n");
  for (const linha of montarRespostaAjuda([1, 2, 3, 4, 5, 6, 7, 8], TRECHOS)!.split("\n")) assert.ok(fonte.includes(linha), linha);
});

test("ajuda extrativa: o servidor completa a lista — nenhum passo do começo ou do meio some, qualquer que seja a seleção", () => {
  const passos = "1. Em Conectar WhatsApp Business, digite sua senha no campo Confirme sua senha.\n2. Clique em Preparar conexão.\n3. Clique em Continuar na Meta.";
  // Modelo pulou o passo 2 (1 e 3), ou começou do 2, ou escolheu só o último: saem do 1 até o último escolhido.
  assert.equal(montarRespostaAjuda([1, 3], TRECHOS), passos);
  assert.equal(montarRespostaAjuda([3], TRECHOS), passos);
  assert.equal(montarRespostaAjuda([2, 4], TRECHOS), "1. Em Conectar WhatsApp Business, digite sua senha no campo Confirme sua senha.\n2. Clique em Preparar conexão.\nDepois de conectar, a tela avisa que a conta foi conferida.");
  // Passos depois do último escolhido não entram (o modelo decide até onde a resposta vai).
  assert.equal(montarRespostaAjuda([1], TRECHOS), "1. Em Conectar WhatsApp Business, digite sua senha no campo Confirme sua senha.");
  // Duas listas na mesma seção (a numeração recomeça em 1): cada uma é completada sozinha, sem fundir.
  const duas = ["Artigo › Seção:\nPara criar:\n1. Abra a tela.\n2. Clique em Novo.\nPara editar:\n1. Abra o registro.\n2. Clique em Editar.\n3. Salve."];
  assert.equal(montarRespostaAjuda([7], duas), "Para editar:\n1. Abra o registro.\n2. Clique em Editar.\n3. Salve.");
  assert.equal(montarRespostaAjuda([3], duas), "Para criar:\n1. Abra a tela.\n2. Clique em Novo.");
});

test("ajuda extrativa: frase de abertura e itens andam juntos; seções diferentes saem separadas; texto longo aponta o artigo", () => {
  const lista = ["Pacotes › O que dá para fazer:\nNa lista de pacotes você pode:\n- Criar um pacote.\n- Arquivar um pacote.\nO preço fica na tabela vigente."];
  // Só a abertura ⇒ a lista inteira; só um item ⇒ a abertura e o item.
  assert.equal(montarRespostaAjuda([1], lista), "Na lista de pacotes você pode:\n- Criar um pacote.\n- Arquivar um pacote.");
  assert.equal(montarRespostaAjuda([3], lista), "Na lista de pacotes você pode:\n- Arquivar um pacote.");
  assert.equal(montarRespostaAjuda([4], lista), "O preço fica na tabela vigente.");
  // Seções diferentes: linha em branco entre elas.
  assert.equal(montarRespostaAjuda([2, 6], TRECHOS), "1. Em Conectar WhatsApp Business, digite sua senha no campo Confirme sua senha.\n2. Clique em Preparar conexão.\n\nAbra Configurações › Pacotes para criar um pacote.");
  // Procedimento que não cabe no limite nunca sai pela metade: a resposta aponta o artigo.
  const longo = [`Agenda › Como configurar:\n${Array.from({ length: 20 }, (_, i) => `${i + 1}. Passo ${i + 1} com um texto razoavelmente comprido para ocupar bastante espaço na resposta final do Copiloto.`).join("\n")}`];
  assert.equal(montarRespostaAjuda([20], longo), "O passo a passo é longo e está completo na ajuda, em Agenda › Como configurar. Abra o artigo abaixo.");
  assert.ok(montarRespostaAjuda([5], longo)!.split("\n").length === 5 && montarRespostaAjuda([5], longo)!.length <= LIMITE_RESPOSTA_AJUDA);
});

test("ajuda extrativa: id inexistente ou repetido é descartado; sem unidade válida não há texto", () => {
  assert.equal(montarRespostaAjuda([], TRECHOS), null);
  assert.equal(montarRespostaAjuda([0, 99, -3], TRECHOS), null);
  assert.equal(montarRespostaAjuda([4, 4, 4, 99], TRECHOS), "Depois de conectar, a tela avisa que a conta foi conferida.");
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
