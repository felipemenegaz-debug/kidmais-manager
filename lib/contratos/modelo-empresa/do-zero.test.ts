import test from "node:test";
import assert from "node:assert/strict";
import { CAMPOS_OBRIGATORIOS } from "./campos.ts";
import { conteudoRascunhoSchema, diagnosticoModelo, problemasDoConteudo } from "./conteudo.ts";
import { ESQUELETO_CONTRATO, MARCA_ESCREVER, NOME_RASCUNHO_DO_ZERO, trechosAEscrever } from "./esqueleto.ts";
import { acaoModeloEmUsoSchema } from "./rota-schemas.ts";
import { documentoDaPrevia } from "./servico.ts";
import { avisoDoZeroAberto, desfechoRascunhoEncerrado, estadoNuncaTeveModelo } from "../../../components/admin/modelo-contrato/emUso.ts";

/** Área Documentos (D-DOC-2 de Felipe, 07/12/2026): "Criar do zero" com o esqueleto B, sem texto jurídico pronto. */
const ID = "6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d";

test("esqueleto: vale como rascunho, tem os 7 obrigatórios e nenhuma cláusula sem marca para escrever", () => {
  assert.deepEqual(conteudoRascunhoSchema.parse(ESQUELETO_CONTRATO), ESQUELETO_CONTRATO);
  assert.equal(CAMPOS_OBRIGATORIOS.length, 7);
  const d = diagnosticoModelo(ESQUELETO_CONTRATO);
  assert.equal(d.incluidos, d.total, "nenhum obrigatório faltando");
  assert.deepEqual(trechosAEscrever(ESQUELETO_CONTRATO), ["Cláusula 1", "Cláusula 2", "Cláusula 3", "Cláusula 4", "Cláusula 5"]);
  assert.equal(ESQUELETO_CONTRATO.contratada.nome, "", "razão social vem do Perfil; nunca inventada");
  assert.equal(ESQUELETO_CONTRATO.cidadeAssinatura, "");
  assert.ok(NOME_RASCUNHO_DO_ZERO.length >= 1 && NOME_RASCUNHO_DO_ZERO.length <= 200);
});

test("publicar: a marca do esqueleto bloqueia e diz onde; sem marca, o bloqueio sai", () => {
  const problemas = problemasDoConteudo(ESQUELETO_CONTRATO);
  assert.deepEqual(problemas, ['Escreva o texto no lugar de "[escreva aqui …]" em: Cláusula 1, Cláusula 2, Cláusula 3, Cláusula 4, Cláusula 5.']);
  const escrito = { ...ESQUELETO_CONTRATO, clausulas: ESQUELETO_CONTRATO.clausulas.map((c) => ({ ...c, texto: c.texto.replace(/\[escreva aqui[^\]]*\]/g, "Texto do buffet.") })) };
  assert.deepEqual(problemasDoConteudo(escrito), []);
  // Maiúsculas, título, preâmbulo e observações também contam.
  const marcado = { ...escrito, titulo: "[Escreva aqui o título]", preambulo: [`${MARCA_ESCREVER}]`], observacoes: ["ok", `${MARCA_ESCREVER} algo]`] };
  marcado.clausulas = [{ titulo: "[ESCREVA AQUI]", texto: marcado.clausulas[0].texto }, ...marcado.clausulas.slice(1)];
  assert.deepEqual(trechosAEscrever(marcado), ["o título", "o preâmbulo", "Cláusula 1", "as observações"]);
  // Contratada e cidade da assinatura também vão ao documento (revisão Astra r1).
  const naCidade = { ...escrito, cidadeAssinatura: "[escreva aqui a cidade]", contratada: { ...escrito.contratada, representante: "[Escreva aqui o nome]" } };
  assert.deepEqual(problemasDoConteudo(naCidade, naCidade.contratada), ['Escreva o texto no lugar de "[escreva aqui …]" em: o representante da contratada, a cidade da assinatura.']);
  // Contratada do Perfil (efetiva) sem marca: a marca do bloco do modelo, que o Perfil substitui, não bloqueia (revisão Astra r2).
  const comEndereco = { ...escrito, cidadeAssinatura: "Goiânia/GO", contratada: { ...escrito.contratada, endereco: "[escreva aqui o endereço]" } };
  assert.deepEqual(problemasDoConteudo(comEndereco, { ...comEndereco.contratada, endereco: "Rua do Perfil, 10" }), []);
  assert.deepEqual(problemasDoConteudo(comEndereco), [], "sem a contratada, ela não é examinada");
  assert.deepEqual(problemasDoConteudo(comEndereco, comEndereco.contratada), ['Escreva o texto no lugar de "[escreva aqui …]" em: o endereço da contratada.']);
  // A mensagem das marcas vem primeiro: o limite de 4 mensagens da recusa nunca a corta.
  const muitos = { ...ESQUELETO_CONTRATO, clausulas: ESQUELETO_CONTRATO.clausulas.map((c) => ({ ...c, texto: c.texto.replace(/\{\{[^}]+\}\}/g, "") })) };
  const p = problemasDoConteudo(muitos);
  assert.ok(p.length > 4);
  assert.match(p[0], /^Escreva o texto no lugar de "\[escreva aqui …\]" em: Cláusula 1/);
});

test("Ver em PDF: com o modelo em uso, a prévia identifica a versão e o modelo dele; sem, segue a prévia do rascunho", () => {
  const escrito = { ...ESQUELETO_CONTRATO, contratada: { nome: "Buffet Teste Ltda", documento: "", endereco: "", representante: "" }, cidadeAssinatura: "Goiânia/GO",
    clausulas: ESQUELETO_CONTRATO.clausulas.map((c) => ({ ...c, texto: c.texto.replace(/\[escreva aqui[^\]]*\]/g, "Texto do buffet.") })) };
  const emUso = documentoDaPrevia(escrito, { modelo: { id: ID, versao: 2 } });
  assert.equal(emUso.templateVersao, 2);
  assert.equal(emUso.modeloCodigo, "EMPRESA_6F1C2B8E3D4A_V2");
  assert.match(JSON.stringify(emUso), /Modelo de contrato da empresa, versão 2\./);
  assert.equal(documentoDaPrevia(escrito).templateVersao, 1);
});

test("corpo do POST: criar sem modeloId; ver com modeloId; nada a mais", () => {
  assert.deepEqual(acaoModeloEmUsoSchema.parse({ acao: "criar" }), { acao: "criar" });
  assert.equal(acaoModeloEmUsoSchema.parse({ acao: "criar", empresaId: ID }).empresaId, ID);
  assert.deepEqual(acaoModeloEmUsoSchema.parse({ acao: "ver", modeloId: ID }), { acao: "ver", modeloId: ID });
  for (const ruim of [{ acao: "criar", modeloId: ID }, { acao: "ver" }, { acao: "ver", modeloId: "x" }, { acao: "criar", conteudo: {} }]) {
    assert.equal(acaoModeloEmUsoSchema.safeParse(ruim).success, false, JSON.stringify(ruim));
  }
});

test("textos: nunca prometem texto padrão a buffet sem modelo", () => {
  assert.equal(avisoDoZeroAberto(false), "");
  assert.match(avisoDoZeroAberto(true), /reaberto/);
  const sem = estadoNuncaTeveModelo("SEM_CONTRATO");
  assert.match(sem, /não é possível gerar contratos/);
  assert.doesNotMatch(sem, /padrão|oficial/i);
  assert.match(estadoNuncaTeveModelo("OFICIAL_KIDMAIS"), /modelo oficial da Kidmais/);
  assert.match(desfechoRascunhoEncerrado("DESCARTADA", false, true, true), /crie de novo do zero/);
  assert.match(desfechoRascunhoEncerrado("DESCARTADA", false, true), /importe o arquivo de novo/);
});
