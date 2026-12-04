import test from "node:test";
import assert from "node:assert/strict";
import { MENSAGEM_CAMPO_CURTO, camposCurtos, conteudoModeloSchema, conteudoEdicaoSchema, conteudoRascunhoSchema, type ConteudoModelo } from "./conteudo.ts";
import { CODIGO_PENDENCIA, MENSAGEM_PREVIA_SEM_RAZAO_SOCIAL, comporContratada, erroContratada, mensagemPendencias, pendenciasPublicacao, type PerfilSede } from "./contratada.ts";
import { leituraContratoSchema } from "./leitura.ts";
import { acaoModeloSchema, corpoPatchModeloSchema } from "./rota-schemas.ts";
import { previaModeloContrato, salvarRevisaoContrato } from "./servico.ts";

/**
 * Modelo de contrato importado com a razão social e a cidade da assinatura em branco (staging, 03/12/2026): o rascunho
 * aceita os dois vazios; publicar e prévia recusam com a mensagem que nomeia o campo, pelo valor EFETIVO.
 */
const D1: ConteudoModelo = {
  titulo: "Contrato de Festa",
  contratada: { nome: "Buffet do Modelo", documento: "12.345.678/0001-95", endereco: "Rua do Modelo, 1", representante: "Ana Souza" },
  preambulo: [],
  clausulas: [
    { titulo: "Objeto", texto: "Festa {{festa.pacote}} em {{festa.data}}, das {{festa.inicio}} às {{festa.fim}}, {{festa.convidados}} convidados." },
    { titulo: "Valor", texto: "Total de {{valor.total}}, {{pagamento.condicao}}." },
  ],
  observacoes: [],
  cidadeAssinatura: "Goiânia/GO",
};
const vazio = (nome: string, cidade: string): ConteudoModelo => ({ ...D1, contratada: { ...D1.contratada, nome }, cidadeAssinatura: cidade });
const PERFIL: PerfilSede = { versao: 5, razao_social: "Buffet do Perfil Ltda", cnpj: "11222333000181", sede_cep: "74000000", sede_logradouro: "Rua B", sede_numero: "2", sede_sem_numero: false, sede_complemento: null, sede_bairro: "Centro", sede_cidade: "Goiânia", sede_uf: "GO" };

const AMBOS = "Antes de publicar, preencha a razão social da contratada e a cidade da assinatura.";
const SO_NOME = "Antes de publicar, preencha a razão social da contratada.";
const SO_CIDADE = "Antes de publicar, preencha a cidade da assinatura.";

test("schema de rascunho: nome e/ou cidade vazios (ou só espaços) passam; o estrito continua recusando", () => {
  for (const [nome, cidade] of [["", "Goiânia/GO"], ["Buffet", ""], ["", ""], ["   ", "  "]]) {
    const r = conteudoRascunhoSchema.parse(vazio(nome, cidade));
    assert.equal(r.contratada.nome, nome.trim());
    assert.equal(r.cidadeAssinatura, cidade.trim());
    assert.deepEqual(r.clausulas, D1.clausulas);
    assert.equal(conteudoModeloSchema.safeParse(vazio(nome, cidade)).success, false, "publicado segue estrito");
  }
});

test("schema de rascunho: continua estrito em tudo o mais (campo extra, tipo errado, sem cláusulas, limites)", () => {
  assert.equal(conteudoRascunhoSchema.safeParse({ ...D1, extra: 1 }).success, false);
  assert.equal(conteudoRascunhoSchema.safeParse({ ...D1, contratada: { ...D1.contratada, cnpj: "x" } }).success, false, "extra na contratada");
  assert.equal(conteudoRascunhoSchema.safeParse({ ...D1, contratada: { ...D1.contratada, nome: 5 } }).success, false);
  assert.equal(conteudoRascunhoSchema.safeParse({ ...D1, cidadeAssinatura: null }).success, false);
  assert.equal(conteudoRascunhoSchema.safeParse({ ...D1, clausulas: [] }).success, false);
  assert.equal(conteudoRascunhoSchema.safeParse({ ...D1, titulo: "" }).success, false, "título continua obrigatório");
  assert.equal(conteudoRascunhoSchema.safeParse({ ...D1, cidadeAssinatura: "x".repeat(121) }).success, false);
  assert.equal(conteudoRascunhoSchema.safeParse({ ...D1, contratada: { ...D1.contratada, nome: "x".repeat(201) } }).success, false);
  assert.equal(conteudoRascunhoSchema.safeParse({ ...D1, contratadaOrigem: { origem: "ERRO", perfilVersao: null } }).success, false);
});

test("leitura, PATCH e prévia aceitam o rascunho incompleto; publicar não leva conteúdo no corpo", () => {
  assert.equal(leituraContratoSchema.safeParse({ conteudo: vazio("", ""), avisos: [] }).success, true);
  assert.equal(corpoPatchModeloSchema.safeParse({ versao: 2, revisao: { conteudo: vazio("", ""), avisos: [] } }).success, true);
  assert.equal(acaoModeloSchema.safeParse({ acao: "previa", conteudo: vazio("", "") }).success, true);
  assert.equal(corpoPatchModeloSchema.safeParse({ versao: 2, revisao: { conteudo: { ...vazio("", ""), clausulas: [] }, avisos: [] } }).success, false);
});

test("pendências pelo valor efetivo: perfil completo fornece a razão social; cidade nunca vem da sede", () => {
  assert.deepEqual(pendenciasPublicacao(vazio("", ""), null), ["razao_social", "cidade_assinatura"]);
  assert.deepEqual(pendenciasPublicacao(vazio(" ", "Goiânia"), null), ["razao_social"]);
  assert.deepEqual(pendenciasPublicacao(vazio("Buffet", "G"), null), ["cidade_assinatura"]);
  assert.deepEqual(pendenciasPublicacao(D1, null), []);
  const doPerfil = comporContratada(PERFIL, vazio("", ""));
  assert.equal(doPerfil.estado, "PERFIL");
  assert.deepEqual(pendenciasPublicacao(vazio("", ""), doPerfil), ["cidade_assinatura"], "a sede do perfil não preenche a cidade");
  assert.deepEqual(pendenciasPublicacao(vazio("", "Goiânia/GO"), doPerfil), []);
  // Perfil incompleto ou ausente: vale o bloco do modelo (como em comporContratada).
  assert.deepEqual(pendenciasPublicacao(vazio("", "Goiânia/GO"), comporContratada({ ...PERFIL, sede_cep: null }, vazio("", ""))), ["razao_social"]);
  assert.deepEqual(pendenciasPublicacao(vazio("", "Goiânia/GO"), comporContratada(null, vazio("", ""))), ["razao_social"]);
  // A tela pode ter a contratada composta antes da edição: para origem do modelo vale o nome atual do rascunho.
  assert.deepEqual(pendenciasPublicacao(vazio("Buffet Novo", "Goiânia/GO"), comporContratada(null, vazio("", ""))), []);
  assert.deepEqual(pendenciasPublicacao(vazio("", "Goiânia/GO"), erroContratada("x")), ["razao_social"]);
});

test("mensagens: um, outro e ambos", () => {
  assert.equal(mensagemPendencias(["razao_social", "cidade_assinatura"]), AMBOS);
  assert.equal(mensagemPendencias(["razao_social"]), SO_NOME);
  assert.equal(mensagemPendencias(["cidade_assinatura"]), SO_CIDADE);
  assert.equal(mensagemPendencias([]), "");
});

test("prévia: rascunho incompleto é recusado com código próprio e a mensagem do campo (não erro genérico)", () => {
  for (const [c, msg] of [[vazio("", ""), AMBOS], [vazio("", "Goiânia/GO"), SO_NOME], [vazio("Buffet", "  "), SO_CIDADE]] as const) {
    assert.throws(() => previaModeloContrato(c), (e: { code?: string; httpStatus?: number; message?: string }) => e.code === CODIGO_PENDENCIA && e.httpStatus === 409 && e.message === msg);
  }
  const pdf = previaModeloContrato(D1);
  assert.ok(pdf.length > 1000, "completo gera o PDF");
});

// Revisão Astra r1 (P2): a exceção é só para VAZIO. Com valor, valem os 2 caracteres do publicado.
test("rascunho: 1 caractere (aparado) na razão social ou na cidade é recusado; vazio e 2+ passam; máximos mantidos", () => {
  for (const [nome, cidade] of [["A", "Goiânia/GO"], ["Buffet", "G"], [" A ", " G "], ["A", ""]]) {
    const r = conteudoRascunhoSchema.safeParse(vazio(nome, cidade));
    assert.equal(r.success, false, `${nome}|${cidade}`);
    assert.ok(!r.success && r.error.issues.every((i) => i.message === MENSAGEM_CAMPO_CURTO), "só a regra do mínimo");
  }
  for (const [nome, cidade] of [["", ""], ["AB", "GO"], ["  ", "Goiânia"]]) assert.equal(conteudoRascunhoSchema.safeParse(vazio(nome, cidade)).success, true);
  assert.equal(conteudoRascunhoSchema.safeParse(vazio("x".repeat(201), "")).success, false);
  assert.equal(conteudoRascunhoSchema.safeParse(vazio("", "x".repeat(121))).success, false);
  assert.equal(leituraContratoSchema.safeParse({ conteudo: vazio("A", ""), avisos: [] }).success, false, "leitura da IA");
  assert.equal(corpoPatchModeloSchema.safeParse({ versao: 2, revisao: { conteudo: vazio("", "G"), avisos: [] } }).success, false, "PATCH");
});

test("Salvar com 1 caractere: recusado antes de qualquer gravação", async () => {
  const sqls: string[] = [];
  const tx = { async query(sql: string) { sqls.push(sql); return { rows: [{ ok: true, existe: true }], rowCount: 1 }; } };
  await assert.rejects(salvarRevisaoContrato(tx as never, { empresaId: "e", usuarioId: "u", requestId: "r" } as never, "id", 1, { conteudo: vazio("A", "Goiânia/GO"), avisos: [] }), (e: { issues?: { message: string }[] }) => Boolean(e.issues?.some((i) => i.message === MENSAGEM_CAMPO_CURTO)));
  assert.ok(!sqls.some((s) => /UPDATE importacoes_comerciais/.test(s)), "nada gravado");
});

test("prévia (edição não salva): 1 caractere chega ao serviço e volta com a mensagem do campo, não 'Dados inválidos'", () => {
  assert.equal(acaoModeloSchema.safeParse({ acao: "previa", conteudo: vazio("A", "G") }).success, true);
  assert.equal(conteudoEdicaoSchema.safeParse({ ...vazio("A", "G"), extra: 1 }).success, false, "continua estrito");
  for (const [c, msg] of [[vazio("A", "Goiânia/GO"), SO_NOME], [vazio("Buffet", "G"), SO_CIDADE], [vazio("A", " G "), AMBOS]] as const) {
    assert.throws(() => previaModeloContrato(c), (e: { code?: string; message?: string }) => e.code === CODIGO_PENDENCIA && e.message === msg);
  }
});

// Revisão Astra r2 (P3): prévia sem Gestão usa o bloco do modelo; a razão social vazia não é pendência confirmada.
test("prévia sem Gestão (semPerfil): razão social vazia explica que a Gestão confere; a cidade continua pendência", () => {
  const rejeita = (c: ConteudoModelo, msg: string) =>
    assert.throws(() => previaModeloContrato(c, { semPerfil: true }), (e: { code?: string; httpStatus?: number; message?: string }) => e.code === CODIGO_PENDENCIA && e.httpStatus === 409 && e.message === msg);
  rejeita(vazio("", "Goiânia/GO"), MENSAGEM_PREVIA_SEM_RAZAO_SOCIAL);
  rejeita(vazio("A", "Goiânia/GO"), MENSAGEM_PREVIA_SEM_RAZAO_SOCIAL);
  rejeita(vazio("", " "), `${MENSAGEM_PREVIA_SEM_RAZAO_SOCIAL} ${SO_CIDADE}`);
  rejeita(vazio("Buffet", ""), SO_CIDADE);
  assert.ok(!/Antes de publicar, preencha a razão social/.test(MENSAGEM_PREVIA_SEM_RAZAO_SOCIAL));
  assert.ok(previaModeloContrato(D1, { semPerfil: true }).length > 1000, "completo gera o PDF");
});

test("camposCurtos: mensagem da tela antes de salvar", () => {
  assert.equal(camposCurtos(vazio("A", "Goiânia/GO")), `Razão social da contratada: ${MENSAGEM_CAMPO_CURTO}`);
  assert.equal(camposCurtos(vazio("Buffet", " G")), `Cidade da assinatura: ${MENSAGEM_CAMPO_CURTO}`);
  assert.equal(camposCurtos(vazio("A", "G")), `Razão social da contratada e Cidade da assinatura: ${MENSAGEM_CAMPO_CURTO}`);
  assert.equal(camposCurtos(vazio("", "")), null);
  assert.equal(camposCurtos(D1), null);
});