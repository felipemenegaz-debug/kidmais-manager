import assert from "node:assert/strict";
import test from "node:test";
import { pareceDuvidaDeUso } from "../conversa.ts";
import { mensagensRedacaoAjuda, montarRespostaAjuda } from "./redacao-ajuda.ts";

const SECOES = [
  "Conectar o WhatsApp › Como conectar:\nPara conectar:\n1. Abra Configurações.\n   - Se pedir senha, digite a sua.\n2. Clique em Conectar.\n3. Confirme na Meta.",
  "Conectar o WhatsApp › Problemas comuns:\nSe a conexão cair, clique em Restaurar.",
  "Pacotes › Como criar um pacote:\nNa lista de pacotes você pode:\n- criar\n- editar",
];

test("ajuda por seção: a resposta é a seção escolhida, inteira e sem nenhuma alteração", () => {
  assert.equal(montarRespostaAjuda(1, SECOES), SECOES[0]);
  assert.equal(montarRespostaAjuda(2, SECOES), SECOES[1]);
  assert.equal(montarRespostaAjuda(3, SECOES), SECOES[2]);
});

test("ajuda por seção: número fora das seções oferecidas não vira texto", () => {
  for (const n of [0, -1, 4, 99, 1.5, Number.NaN]) assert.equal(montarRespostaAjuda(n, SECOES), null, String(n));
  // Só as três primeiras seções são oferecidas ao modelo; a quarta não pode ser escolhida.
  assert.equal(montarRespostaAjuda(4, [...SECOES, "Outra › Seção:\ntexto"]), null);
  assert.equal(montarRespostaAjuda(1, []), null);
});

test("ajuda por seção: o modelo recebe a pergunta minimizada e no máximo 3 seções numeradas, com o texto inteiro", () => {
  const m = mensagensRedacaoAjuda({ pergunta: "Como conecto? Meu CPF é 123.456.789-09", trechos: [...SECOES, "Outra › Seção:\ntexto"] });
  const dados = JSON.parse(m[1].conteudo) as { pergunta: string; secoes: Array<{ numero: number; texto: string }> };
  assert.deepEqual(dados.secoes, SECOES.map((texto, i) => ({ numero: i + 1, texto })));
  assert.ok(!dados.pergunta.includes("123.456.789-09"));
  assert.match(m[0].conteudo, /NÃO escreve a resposta/);
});

test("ajuda por seção: seções indicadas pelo título levam a regra mais exigente; as da busca, não", () => {
  const daBusca = mensagensRedacaoAjuda({ pergunta: "Como eu faço uma pré reserva?", trechos: SECOES });
  const indicadas = mensagensRedacaoAjuda({ pergunta: "Como eu faço uma pré reserva?", trechos: SECOES, indicadas: true });
  // Mesmos dados ao modelo nos dois casos: só a instrução muda.
  assert.equal(indicadas[1].conteudo, daBusca[1].conteudo);
  assert.ok(indicadas[0].conteudo.startsWith(daBusca[0].conteudo));
  assert.doesNotMatch(daBusca[0].conteudo, /escolhidas só pelo título/);
  assert.match(indicadas[0].conteudo, /escolhidas só pelo título/);
  assert.match(indicadas[0].conteudo, /não fala dele, devolva respondeu=false/);
  assert.match(indicadas[0].conteudo, /"funcionário" e "usuário"/);
  assert.match(indicadas[0].conteudo, /Na dúvida, devolva respondeu=false\.$/);
  // indicadas: false é o mesmo que ausente.
  assert.equal(mensagensRedacaoAjuda({ pergunta: "x", trechos: SECOES, indicadas: false })[0].conteudo, daBusca[0].conteudo);
});

test("dúvida de uso: perguntas de como/onde/o que e mensagens terminadas em '?' valem a busca na ajuda", () => {
  for (const sim of ["Como eu faço uma pré reserva?", "onde fica a agenda", "O que é fechamento negociado", "Tem como mudar o horário", "Oi, como funciona a tela Resultados", "não consigo conectar o whatsapp", "A promoção vale no sábado?"]) {
    assert.equal(pareceDuvidaDeUso(sim), true, sim);
  }
  for (const nao of ["blablabla xyz", "crie um pacote Premium", "contratos pendentes", "obrigado"]) assert.equal(pareceDuvidaDeUso(nao), false, nao);
});
