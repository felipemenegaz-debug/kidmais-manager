import test from "node:test";
import assert from "node:assert/strict";
import { MENSAGEM_CAMPO_CURTO, camposCurtos, conteudoModeloSchema, conteudoEdicaoSchema, conteudoRascunhoSchema, type ConteudoModelo } from "./conteudo.ts";
import { CODIGO_PENDENCIA, MARCA_PENDENCIA, comMarcasDaPrevia, comporContratada, erroContratada, mensagemPendencias, pendenciasPublicacao, type PerfilSede } from "./contratada.ts";
import { leituraContratoSchema } from "./leitura.ts";
import { acaoModeloSchema, corpoPatchModeloSchema } from "./rota-schemas.ts";
import { AVISO_PREVIA_A_PREENCHER, documentoDaPrevia, previaModeloContrato, publicarModeloContrato, salvarRevisaoContrato } from "./servico.ts";

/**
 * Modelo de contrato importado com a razão social e a cidade da assinatura em branco (staging, 03/12/2026): o rascunho
 * aceita os dois vazios; publicar recusa com a mensagem que nomeia o campo, pelo valor EFETIVO. A prévia gera o PDF
 * com a marca "[… a preencher]" no lugar do campo pendente (decisão de Felipe, 04/12/2026).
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

// Decisão de Felipe (04/12/2026): a prévia com campo pendente GERA o PDF, com a marca no lugar do campo.
const MARCA_NOME = "[razão social da contratada a preencher]";
const MARCA_CIDADE = "[cidade da assinatura a preencher]";
const textoDoDocumento = (d: ReturnType<typeof documentoDaPrevia>) => [...d.contratada, ...d.assinatura].join("\n");
const AVISO = "PRÉVIA COM DADOS FICTÍCIOS — sem valor contratual.";
const AVISO_SEM_PERFIL = "PRÉVIA COM DADOS FICTÍCIOS E SEM OS DADOS DO PERFIL — sem valor contratual.";

/** Gera PDF e documento; confere marcas, aviso e que a entrada não mudou. */
function confereMarcas(c: ConteudoModelo, esperado: { nome: boolean; cidade: boolean }, opcoes: { semPerfil?: boolean } = {}) {
  const antes = structuredClone(c);
  const pdf = previaModeloContrato(c, opcoes);
  assert.ok(Buffer.isBuffer(pdf) && pdf.length > 1000, "gera o PDF");
  const doc = documentoDaPrevia(c, opcoes);
  const texto = textoDoDocumento(doc);
  assert.equal(texto.includes(MARCA_NOME), esperado.nome, `marca da razão social: ${texto}`);
  assert.equal(texto.includes(MARCA_CIDADE), esperado.cidade, `marca da cidade: ${texto}`);
  if (esperado.nome) {
    assert.ok(doc.contratada[0].startsWith(`CONTRATADA: ${MARCA_NOME}`));
    assert.ok(doc.assinatura.includes(`CONTRATADA: ${MARCA_NOME}`));
  }
  if (esperado.cidade) assert.ok(doc.assinatura[0].startsWith(`${MARCA_CIDADE}. Contrato criado em `));
  const base = opcoes.semPerfil ? AVISO_SEM_PERFIL : AVISO;
  assert.equal(doc.avisoHomologacao, esperado.nome || esperado.cidade ? `${base} ${AVISO_PREVIA_A_PREENCHER}` : base);
  assert.match(String(doc.avisoHomologacao), /sem valor contratual/);
  assert.deepEqual(c, antes, "o rascunho de entrada não é alterado");
}

test("prévia: rascunho incompleto gera o PDF com a marca no lugar do campo pendente (não recusa)", () => {
  assert.equal(MARCA_PENDENCIA.razao_social, MARCA_NOME);
  assert.equal(MARCA_PENDENCIA.cidade_assinatura, MARCA_CIDADE);
  confereMarcas(vazio("", "Goiânia/GO"), { nome: true, cidade: false });
  confereMarcas(vazio("Buffet", "  "), { nome: false, cidade: true });
  confereMarcas(vazio("", ""), { nome: true, cidade: true });
  confereMarcas(vazio("Buffet", "G"), { nome: false, cidade: true });
  confereMarcas(D1, { nome: false, cidade: false });
  const doc = documentoDaPrevia(D1);
  assert.ok(doc.contratada[0].startsWith("CONTRATADA: Buffet do Modelo"));
  assert.ok(doc.assinatura[0].startsWith("Goiânia/GO. Contrato criado em "));
});

test("comMarcasDaPrevia: pura, só nos campos pendentes; sem pendência devolve igual", () => {
  const entrada = vazio("A", " ");
  const antes = structuredClone(entrada);
  const r = comMarcasDaPrevia(entrada);
  assert.deepEqual(r.pendencias, ["razao_social", "cidade_assinatura"]);
  assert.equal(r.conteudo.contratada.nome, MARCA_NOME);
  assert.equal(r.conteudo.cidadeAssinatura, MARCA_CIDADE);
  assert.equal(r.conteudo.contratada.documento, D1.contratada.documento, "o resto da contratada fica");
  assert.deepEqual(r.conteudo.clausulas, D1.clausulas);
  assert.deepEqual(entrada, antes, "entrada intacta");
  assert.notEqual(r.conteudo, entrada);
  const sem = comMarcasDaPrevia(D1);
  assert.deepEqual(sem.pendencias, []);
  assert.deepEqual(sem.conteudo, D1);
});

test("prévia: outras recusas iguais (campo desconhecido 409; schema de edição continua estrito)", () => {
  const desconhecido = { ...vazio("", ""), clausulas: [...D1.clausulas, { titulo: null, texto: "{{campo.inexistente}}" }] };
  assert.throws(() => previaModeloContrato(desconhecido), (e: { code?: string; httpStatus?: number }) => e.code === "CAMPO_DESCONHECIDO" && e.httpStatus === 409);
  assert.throws(() => previaModeloContrato({ ...D1, extra: 1 } as ConteudoModelo), (e: { issues?: unknown[] }) => Array.isArray(e.issues));
  assert.throws(() => previaModeloContrato({ ...D1, clausulas: [] }), (e: { issues?: unknown[] }) => Array.isArray(e.issues));
});

test("publicar com pendência continua recusando 409 com a mesma mensagem (sem gravar)", async () => {
  for (const [c, msg] of [[vazio("", ""), AMBOS], [vazio("", "Goiânia/GO"), SO_NOME], [vazio("Buffet", "  "), SO_CIDADE], [vazio("A", "Goiânia/GO"), SO_NOME]] as const) {
    const sqls: string[] = [];
    // Empresa sem perfil (perfilDoTenantOuNulo → nenhuma linha): a contratada é a do modelo.
    const tx = { async query(sql: string) {
      sqls.push(sql);
      if (/to_regclass/.test(sql)) return { rows: [{ ok: true }], rowCount: 1 };
      if (/FROM importacoes_comerciais/.test(sql)) return { rows: [{ revisao: { conteudo: c, avisos: [] }, versao: 3, situacao: "RASCUNHO" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    } };
    const efetiva = comporContratada(null, c);
    const conferida = { origem: efetiva.origem!, perfilVersao: efetiva.perfilVersao, sha256: efetiva.sha256! };
    await assert.rejects(
      publicarModeloContrato(tx as never, { empresaId: "00000000-0000-4000-8000-000000000001", usuarioId: "u", requestId: "r" }, "id", 3, { revisadoPorPessoa: true }, conferida),
      (e: { code?: string; httpStatus?: number; message?: string }) => {
        assert.equal(e.code, CODIGO_PENDENCIA, String(e.message));
        assert.equal(e.httpStatus, 409);
        assert.equal(e.message, msg);
        return true;
      },
    );
    assert.ok(!sqls.some((s) => /INSERT INTO modelos_contrato_empresa|SET situacao = 'PUBLICADA'/.test(s)), "nada publicado");
  }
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

test("prévia (edição não salva): 1 caractere chega ao serviço e gera o PDF com a marca no lugar, não 'Dados inválidos'", () => {
  assert.equal(acaoModeloSchema.safeParse({ acao: "previa", conteudo: vazio("A", "G") }).success, true);
  assert.equal(conteudoEdicaoSchema.safeParse({ ...vazio("A", "G"), extra: 1 }).success, false, "continua estrito");
  confereMarcas(vazio("A", "Goiânia/GO"), { nome: true, cidade: false });
  confereMarcas(vazio("Buffet", "G"), { nome: false, cidade: true });
  confereMarcas(vazio("A", " G "), { nome: true, cidade: true });
  // O 1 caractere não aparece no documento: a marca o substitui.
  assert.ok(!documentoDaPrevia(vazio("Buffet", "G")).assinatura[0].startsWith("G,"));
});

// Revisão Astra r2 (P3) e decisão de Felipe (04/12/2026): sem Gestão a prévia usa o bloco do modelo; razão social em
// branco sai com a marca (o perfil pode fornecê-la na publicação), com o aviso "sem os dados do perfil".
test("prévia sem Gestão (semPerfil): razão social em branco gera com a marca; a cidade também", () => {
  confereMarcas(vazio("", "Goiânia/GO"), { nome: true, cidade: false }, { semPerfil: true });
  confereMarcas(vazio("A", "Goiânia/GO"), { nome: true, cidade: false }, { semPerfil: true });
  confereMarcas(vazio("", " "), { nome: true, cidade: true }, { semPerfil: true });
  confereMarcas(vazio("Buffet", ""), { nome: false, cidade: true }, { semPerfil: true });
  confereMarcas(D1, { nome: false, cidade: false }, { semPerfil: true });
});

test("camposCurtos: mensagem da tela antes de salvar", () => {
  assert.equal(camposCurtos(vazio("A", "Goiânia/GO")), `Razão social da contratada: ${MENSAGEM_CAMPO_CURTO}`);
  assert.equal(camposCurtos(vazio("Buffet", " G")), `Cidade da assinatura: ${MENSAGEM_CAMPO_CURTO}`);
  assert.equal(camposCurtos(vazio("A", "G")), `Razão social da contratada e Cidade da assinatura: ${MENSAGEM_CAMPO_CURTO}`);
  assert.equal(camposCurtos(vazio("", "")), null);
  assert.equal(camposCurtos(D1), null);
});