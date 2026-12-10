import assert from "node:assert/strict";
import test from "node:test";
import { pareceDuvidaDeUso } from "../conversa.ts";
import { LIMITE_REDACAO_AJUDA, conferirRedacaoAjuda, mensagensRedacaoAjuda } from "./redacao-ajuda.ts";

const TRECHOS = [
  "Conectar o WhatsApp da empresa › Como conectar: 1. Em Conectar WhatsApp Business, digite sua senha no campo Confirme sua senha.\n2. Clique em Preparar conexão.\n3. Clique em Continuar na Meta.",
  "Salões, pacotes e itens › Onde fica: Abra Configurações › Pacotes para criar um pacote. Cada pacote aceita de 10 a 80 convidados.",
];
const e = (pergunta = "Como conecto o WhatsApp?") => ({ pergunta, trechos: TRECHOS });

test("redação de ajuda: passo a passo numerado, com nomes dos trechos, é aceito e mantém as linhas", () => {
  const texto = "Faça assim:\n1. Digite sua senha no campo Confirme sua senha.\n2. Clique em **Preparar conexão**.\n3. Clique em Continuar na Meta.";
  assert.equal(conferirRedacaoAjuda(texto, e()), "Faça assim:\n1. Digite sua senha no campo Confirme sua senha.\n2. Clique em Preparar conexão.\n3. Clique em Continuar na Meta.");
});

test("redação de ajuda: a numeração dos passos não conta como número; outros números precisam estar nos trechos", () => {
  assert.ok(conferirRedacaoAjuda("1. Abra Configurações › Pacotes.\n2. O pacote aceita de 10 a 80 convidados.", e()));
  assert.equal(conferirRedacaoAjuda("1. Abra Configurações › Pacotes.\n2. O pacote aceita até 120 convidados.", e()), null);
  assert.equal(conferirRedacaoAjuda("A conexão leva 48 horas.", e()), null);
  // Número da PERGUNTA não é evidência: um prazo sugerido pelo usuário não vira prazo confirmado.
  assert.equal(conferirRedacaoAjuda("A conexão leva 48 horas.", e("A conexão leva 48 horas?")), null);
  assert.equal(conferirRedacaoAjuda("Sim, 7 salões seguem a mesma regra dos pacotes.", e("E com 7 salões?")), null);
});

test("redação de ajuda: caminho de menu só o que a ajuda escreve", () => {
  assert.ok(conferirRedacaoAjuda("Abra Configurações › Pacotes.", e()));
  assert.ok(conferirRedacaoAjuda("Abra configuracoes  ›  pacotes.", e()));
  assert.equal(conferirRedacaoAjuda("Abra Configurações › Promoções.", e()), null);
  assert.equal(conferirRedacaoAjuda("Abra Financeiro › Pacotes.", e()), null);
  // Sufixo inventado depois de um prefixo válido, e separadores alternativos.
  assert.equal(conferirRedacaoAjuda("Abra Configurações › Pacotes › Promoções.", e()), null);
  assert.ok(conferirRedacaoAjuda("Abra Configurações > Pacotes para criar um pacote.", e()));
  assert.equal(conferirRedacaoAjuda("Abra Configurações > Promoções.", e()), null);
  assert.equal(conferirRedacaoAjuda("Abra Configurações -> Pacotes -> Promoções.", e()), null);
  assert.equal(conferirRedacaoAjuda("Abra Configurações → Descontos.", e()), null);
  // Caminho com nome do meio inteiro, num mesmo trecho.
  const longo = { pergunta: "onde?", trechos: ["Abra Configurações › Itens do Buffet › Categorias para editar.", "Em Financeiro › Contas a receber ficam as parcelas."] };
  assert.ok(conferirRedacaoAjuda("Abra Configurações › Itens do Buffet › Categorias.", longo));
  assert.equal(conferirRedacaoAjuda("Abra Configurações › Itens › Categorias.", longo), null);
  assert.equal(conferirRedacaoAjuda("Abra Configurações › Itens do Buffet › Contas a receber.", longo), null);
});

test("redação de ajuda: sem link, endereço, HTML ou rota; tamanho e linhas limitados", () => {
  for (const ruim of ["Veja https://exemplo.com", "Acesse www.exemplo.com", "Clique <b>aqui</b>", "Veja [o artigo](/x)", "Abra /admin/configuracoes/pacotes", "Abra /configuracoes/pacotes", "Acesse suporte.example.com", "Escreva para ajuda.kidmais.com.br", "", "   "]) {
    assert.equal(conferirRedacaoAjuda(ruim, e()), null, ruim);
  }
  assert.equal(conferirRedacaoAjuda("a".repeat(LIMITE_REDACAO_AJUDA + 1), e()), null);
  assert.equal(conferirRedacaoAjuda(Array.from({ length: 15 }, () => "Clique em Preparar conexão.").join("\n"), e()), null);
});

test("redação de ajuda: o modelo recebe a pergunta minimizada e no máximo 3 trechos, como dados", () => {
  const m = mensagensRedacaoAjuda({ pergunta: "Como conecto? Meu CPF é 123.456.789-09", trechos: ["a", "b", "c", "d"] });
  const dados = JSON.parse(m[1].conteudo) as { pergunta: string; trechos: string[] };
  assert.deepEqual(dados.trechos, ["a", "b", "c"]);
  assert.ok(!dados.pergunta.includes("123.456.789-09"));
  assert.match(m[0].conteudo, /SOMENTE/);
});

test("dúvida de uso: perguntas de como/onde/o que e mensagens terminadas em '?' valem a busca na ajuda", () => {
  for (const sim of ["Como eu faço uma pré reserva?", "onde fica a agenda", "O que é fechamento negociado", "Tem como mudar o horário", "Oi, como funciona a tela Resultados", "não consigo conectar o whatsapp", "A promoção vale no sábado?"]) {
    assert.equal(pareceDuvidaDeUso(sim), true, sim);
  }
  for (const nao of ["blablabla xyz", "crie um pacote Premium", "contratos pendentes", "obrigado"]) assert.equal(pareceDuvidaDeUso(nao), false, nao);
});
