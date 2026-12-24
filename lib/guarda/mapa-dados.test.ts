import assert from "node:assert/strict";
import test from "node:test";
import { CLASSES, CLASSES_POR_MEDIDA, colunasDaClasse, conferirMapa, MAPA } from "./mapa-dados.ts";
import { MEDIDAS } from "./plano-lote.ts";

/** Guarda fase 3 (20/11/2026): invariantes do mapa dos dados pessoais (a cobertura do schema é da suíte .postgres). */
test("classes válidas e colunas-chave do cliente, do contrato e das campanhas no lugar certo", () => {
  for (const [t, cs] of Object.entries(MAPA)) for (const [c, k] of Object.entries(cs)) assert.ok(CLASSES.includes(k), `${t}.${c}: ${k}`);
  for (const c of ["nome_completo", "cpf", "rg", "email", "telefone", "whatsapp", "logradouro", "cnpj"]) assert.equal(MAPA.clientes[c], "CLIENTE", c);
  for (const c of ["nome", "observacoes"]) assert.equal(MAPA.aniversariantes[c], "CLIENTE");
  for (const c of ["cpf", "nome", "email", "telefone"]) assert.equal(MAPA.responsaveis_adicionais[c], "CLIENTE");
  assert.equal(MAPA.contrato_versoes.snapshot, "CONTRATO");
  assert.equal(MAPA.contrato_documentos.conteudo_pdf, "CONTRATO");
  assert.equal(MAPA.contrato_assinaturas.identidade_snapshot, "CONTRATO");
  assert.equal(MAPA.pagamento_devolucoes.beneficiario_snapshot, "CONTRATO");
  assert.equal(MAPA.festa_pessoas.nome, "CONTRATO");
  assert.equal(MAPA.convite_familias.nome, "CONTRATO");
  for (const c of ["nome", "email", "telefone", "mensagem"]) assert.equal(MAPA.marketing_contatos[c], "CAMPANHA");
  assert.equal(MAPA.whatsapp_atendimento_conversas.contato, "CAMPANHA");
  assert.equal(MAPA.whatsapp_atendimento_mensagens.texto, "CAMPANHA");
  // Textos r2 (Astra r1, P2-5): a referência da mídia de voz recebida é dado da conversa, como as demais referências de mídia.
  for (const c of ["entrada_midia_id", "midia_url", "midia_nome"]) assert.equal(MAPA.whatsapp_atendimento_mensagens[c], "CAMPANHA", c);
  for (const c of ["entrada_midia_tipo", "texto_origem"]) assert.equal(MAPA.whatsapp_atendimento_mensagens[c], "SEM_DADO_PESSOAL", c);
  assert.equal(MAPA.satisfacao_respostas.comentario, "CAMPANHA");
  assert.equal(MAPA.usuarios_administrativos.email, "EMPRESA");
});

test("M02-F2 r6 (P2 do Astra): equipe e convites com a classe certa; os conflitos confirmados da oferta são histórico", () => {
  // O inventário da suíte .postgres só prova que a coluna está no mapa; aqui é a classe (o que cada medida alcança).
  const esperado: Record<string, Record<string, string>> = {
    prestadores: { nome: "EMPRESA", telefone: "EMPRESA", funcoes: "EMPRESA", tipo: "SEM_DADO_PESSOAL" },
    festa_vagas: { tarefas: "CONTRATO", encerrada_motivo: "HISTORICO", funcao: "SEM_DADO_PESSOAL" },
    festa_designacoes: { motivo_fim: "HISTORICO" },
    festa_equipe_eventos: { dados: "HISTORICO", valores: "HISTORICO", payload_hash: "SEM_DADO_PESSOAL", tipo: "SEM_DADO_PESSOAL" },
    festa_vaga_reservas: { termos_hash: "SEM_DADO_PESSOAL" },
    // conflitos_autorizados guarda, por elemento, a escala e o intervalo exato de trabalho do profissional da própria oferta.
    festa_vaga_ofertas: { termos: "HISTORICO", motivo_fim: "HISTORICO", conflitos_autorizados: "HISTORICO", estado: "SEM_DADO_PESSOAL", termos_hash: "SEM_DADO_PESSOAL", token_hash: "SEM_DADO_PESSOAL" },
    festa_vaga_aceites: { termos: "HISTORICO", origem: "SEM_DADO_PESSOAL", termos_hash: "SEM_DADO_PESSOAL" },
    festa_equipe_convite_eventos: { dados: "HISTORICO", valores: "HISTORICO", origem: "SEM_DADO_PESSOAL", payload_hash: "SEM_DADO_PESSOAL", tipo: "SEM_DADO_PESSOAL" },
  };
  for (const [tabela, colunas] of Object.entries(esperado)) assert.deepEqual({ ...MAPA[tabela] }, colunas, tabela);
  assert.ok(colunasDaClasse("HISTORICO").some((x) => x.tabela === "festa_vaga_ofertas" && x.coluna === "conflitos_autorizados"));
  for (const m of MEDIDAS) assert.ok(CLASSES_POR_MEDIDA[m].includes(MAPA.festa_vaga_ofertas.conflitos_autorizados), m);
});

test("marca de saída é a única coisa preservada; cada medida alcança só as suas classes", () => {
  assert.deepEqual(colunasDaClasse("PRESERVAR_SAIDA"), [{ tabela: "marketing_saidas_contato", coluna: "valor" }]);
  assert.deepEqual(Object.keys(CLASSES_POR_MEDIDA).sort(), [...MEDIDAS].sort());
  for (const m of MEDIDAS) for (const k of ["EMPRESA", "SEM_DADO_PESSOAL", "PRESERVAR_SAIDA"] as const) assert.ok(!CLASSES_POR_MEDIDA[m].includes(k), `${m} ${k}`);
  assert.ok(!CLASSES_POR_MEDIDA.PARAR_CAMPANHA.includes("CONTRATO") && !CLASSES_POR_MEDIDA.PARAR_CAMPANHA.includes("CLIENTE"));
  assert.ok(!CLASSES_POR_MEDIDA.ELIMINAR_SO_CONTRATO.includes("CAMPANHA") && !CLASSES_POR_MEDIDA.ELIMINAR_SO_CONTRATO.includes("CLIENTE"));
  for (const k of ["CLIENTE", "CONTRATO", "CAMPANHA", "HISTORICO"] as const) assert.ok(CLASSES_POR_MEDIDA.ANONIMIZAR_TUDO.includes(k));
});

test("conferirMapa aponta coluna nova sem classe e coluna citada que sumiu", () => {
  const todas = Object.entries(MAPA).flatMap(([tabela, cs]) => Object.keys(cs).map((coluna) => ({ tabela, coluna })));
  assert.deepEqual(conferirMapa(todas), { faltam: [], sobram: [] });
  const r = conferirMapa([...todas.filter((x) => !(x.tabela === "clientes" && x.coluna === "rg")), { tabela: "clientes", coluna: "apelido" }]);
  assert.deepEqual(r, { faltam: ["clientes.apelido"], sobram: ["clientes.rg"] });
});
