import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { centavosPorPontos, pontosDePorConvidado } from "./modelo-preco.ts";
import { classificar } from "./pacote-precos.ts";

// Felipe, 07/12/2026: preço por convidado deixa de ser só leitura e entra na conversão para quantidades cheias.
const fonte = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "pacote-precos.ts"), "utf8");

const POCKET = { minimo: 20, maximo: 20 };

function linha(valor: string, categoria = "GERAL", tipo = "POR_CONVIDADO", min = 20, max: number | null = null) {
  return { tabela_id: "t", publicada: true, convidados_min: min, convidados_max: max, tipo_calculo: tipo, valor, categoria_horario: categoria };
}

test("proposta por convidado: mínimo e máximo valem valor × convidados e nada muda no meio", () => {
  assert.deepEqual(pontosDePorConvidado("190.00", { minimo: 20, maximo: 20 }), [{ convidados: 20, valor: "3800.00" }]);
  const pontos = pontosDePorConvidado("170.00", { minimo: 30, maximo: 49 });
  assert.deepEqual(pontos, [{ convidados: 30, valor: "5100.00" }, { convidados: 49, valor: "8330.00" }]);
  for (let n = 30; n <= 49; n += 1) assert.equal(centavosPorPontos(pontos, n)?.centavos, 17000 * n);
  assert.deepEqual(pontosDePorConvidado("89.90", { minimo: 3, maximo: 7 }), [{ convidados: 3, valor: "269.70" }, { convidados: 7, valor: "629.30" }]);
});

test("um valor por convidado igual em todo horário fica editável, a confirmar", () => {
  const uma = classificar([linha("190.00")], POCKET);
  assert.equal(uma.editavel, true);
  assert.equal(uma.aConfirmar, true);
  assert.deepEqual(uma.porConvidado, { valor: "190.00" });
  assert.equal(uma.aviso, null);
  const duas = classificar([linha("190", "PADRAO"), linha("190.00", "NOBRE")], POCKET);
  assert.equal(duas.editavel, true);
  assert.deepEqual(duas.porConvidado, { valor: "190.00" });
});

test("por convidado que a tela não junta continua só leitura", () => {
  for (const linhas of [
    [linha("190.00", "PADRAO"), linha("210.00", "NOBRE")],
    [linha("190.00", "GERAL", "POR_CONVIDADO", 20, 40), linha("180.00", "GERAL", "POR_CONVIDADO", 41, null)],
    [linha("190.00"), linha("4500.00", "GERAL", "FIXO", 50, 60)],
  ]) {
    const leitura = classificar(linhas, POCKET);
    assert.equal(leitura.editavel, false);
    assert.equal(leitura.aConfirmar, false);
    assert.equal(leitura.porConvidado, undefined);
  }
});

test("faixas fixas se editam direto e a lista de pacotes a confirmar só tem por convidado", () => {
  const fixas = classificar([linha("4500.00", "GERAL", "FIXO", 20, 30)]);
  assert.equal(fixas.aConfirmar, true);
  assert.equal(fixas.porConvidado, undefined);
  assert.equal(fixas.faixas.length, 1);
  assert.equal(fixas.porFaixa, true);
  assert.match(fonte, /HAVING bool_and\(pp\.tipo_calculo = 'POR_CONVIDADO'\)/);
  assert.match(fonte, /pontosDePorConvidado\(leitura\.porConvidado\.valor, limites\)/);
});

test("por convidado que não cobre todo o pacote, ou sem limites, continua só leitura", () => {
  const parcial = classificar([linha("190.00", "GERAL", "POR_CONVIDADO", 20, 30)], { minimo: 20, maximo: 50 });
  assert.equal(parcial.editavel, false);
  assert.equal(parcial.porConvidado, undefined);
  const acimaDoMinimo = classificar([linha("190.00", "GERAL", "POR_CONVIDADO", 25, null)], { minimo: 20, maximo: 50 });
  assert.equal(acimaDoMinimo.editavel, false);
  const cobre = classificar([linha("190.00", "GERAL", "POR_CONVIDADO", 1, 60)], { minimo: 20, maximo: 50 });
  assert.equal(cobre.aConfirmar, true);
  assert.equal(classificar([linha("190.00")]).editavel, false);
});

test("preço por convidado só muda pela confirmação, na tela, na revisão e no Wall-e", () => {
  const vezes = (texto: string, trecho: string) => texto.split(trecho).length - 1;
  assert.ok(fonte.includes('if (leitura.porConvidado && !(prontos.tipo === "PONTOS" && prontos.conversao))'));
  assert.equal(vezes(fonte, "exigirConfirmacaoPorConvidado(leitura, prontos);"), 2);
  assert.equal(vezes(fonte, "...antesDe(leitura), tabelaCorrenteId"), 1);
  assert.equal(vezes(fonte, "tabelaCorrenteId: origemTabelaId, ...antesDe(leitura) }"), 1);
  assert.ok(fonte.includes("{ porConvidado: leitura.porConvidado }"));
  assert.ok(fonte.includes("classificar(await linhasDaTabela(tx, empresaId, pacoteId, origemId), limites)"));
  assert.ok(fonte.includes("classificar(linhas, limites)"));
  const walle = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../inteligencia/acoes/pacotes.ts"), "utf8");
  assert.ok(walle.includes('if (painel.faixas.porConvidado) throw new InteligenciaError("PRECO_A_CONFIRMAR"'));
});

// Astra r2 (P3): comportamento dos dois caminhos de gravação, com banco simulado.
type Consulta = { sql: string; params: unknown[] };
function bancoFalso(linhas: ReturnType<typeof linha>[]) {
  const consultas: Consulta[] = [];
  const tx = {
    async query(sql: string, params: unknown[] = []) {
      consultas.push({ sql, params });
      if (/FROM tabelas_preco[\s\S]*FOR UPDATE/.test(sql)) return { rows: [{ id: "t" }], rowCount: 1 };
      if (/FROM precos_pacote pp[\s\S]*JOIN tabelas_preco t/.test(sql)) return { rows: linhas, rowCount: linhas.length };
      if (sql.includes("count(*)::int AS n")) return { rows: [{ n: 1 }], rowCount: 1 };
      if (/RETURNING/.test(sql)) return { rows: [{ id: "nova" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  };
  const escritas = () => consultas.filter((c) => /^\s*(INSERT|UPDATE|DELETE)\b/i.test(c.sql));
  return { tx: tx as never, consultas, escritas };
}
const CTX = { empresaId: "e", usuarioId: "u", requestId: "r" };
const POCKET_LINHA = () => [linha("190.00", "GERAL", "POR_CONVIDADO", 1, null)];

test("gravação direta: por convidado sem confirmação é recusado antes de qualquer escrita; vazio não muda nada", async () => {
  const { gravarFaixasPacote } = await import("./pacote-precos.ts");
  const semConfirmar = bancoFalso(POCKET_LINHA());
  await assert.rejects(
    gravarFaixasPacote(semConfirmar.tx, "e", "p", { pontos: [{ convidados: 20, valor: "4000.00" }] }, POCKET, CTX),
    (erro: { code?: string }) => erro.code === "PRECO_A_CONFIRMAR",
  );
  assert.equal(semConfirmar.escritas().length, 0);
  const faixas = bancoFalso(POCKET_LINHA());
  await assert.rejects(gravarFaixasPacote(faixas.tx, "e", "p", [{ convidadosMin: 20, convidadosMax: 20, valor: "4000.00" }], POCKET, CTX),
    (erro: { code?: string }) => erro.code === "PRECO_A_CONFIRMAR");
  assert.equal(faixas.escritas().length, 0);
  const vazio = bancoFalso(POCKET_LINHA());
  assert.deepEqual(await gravarFaixasPacote(vazio.tx, "e", "p", [], POCKET, CTX), { aplicado: true, aviso: null });
  assert.equal(vazio.escritas().length, 0);
  const omitido = bancoFalso(POCKET_LINHA());
  assert.deepEqual(await gravarFaixasPacote(omitido.tx, "e", "p", null, POCKET, CTX), { aplicado: true, aviso: null });
  assert.equal(omitido.consultas.length, 0);
});

test("gravação direta: a leitura vem da tabela travada (trava antes de ler)", async () => {
  const { gravarFaixasPacote } = await import("./pacote-precos.ts");
  const banco = bancoFalso(POCKET_LINHA());
  await assert.rejects(gravarFaixasPacote(banco.tx, "e", "p", { pontos: [{ convidados: 20, valor: "4000.00" }] }, POCKET, CTX));
  const trava = banco.consultas.findIndex((c) => /FOR UPDATE/.test(c.sql));
  const leitura = banco.consultas.findIndex((c) => /FROM precos_pacote pp/.test(c.sql));
  assert.ok(trava >= 0 && leitura > trava);
  assert.equal(banco.consultas[leitura]!.params[2], "t");
});

test("revisão do pacote: por convidado sem confirmação é recusado antes de qualquer escrita", async () => {
  const { aplicarPrecoDaRevisao } = await import("./pacote-precos.ts");
  const banco = bancoFalso(POCKET_LINHA());
  await assert.rejects(
    aplicarPrecoDaRevisao(banco.tx, "e", "p", "p2", { pontos: [{ convidados: 20, valor: "4000.00" }] }, POCKET, CTX),
    (erro: { code?: string }) => erro.code === "PRECO_A_CONFIRMAR",
  );
  assert.equal(banco.escritas().length, 0);
});

test("conversão confirmada: grava e a auditoria leva o valor por convidado anterior", async () => {
  const { gravarFaixasPacote } = await import("./pacote-precos.ts");
  const banco = bancoFalso(POCKET_LINHA());
  await gravarFaixasPacote(banco.tx, "e", "p", { pontos: [{ convidados: 20, valor: "3800.00" }], conversao: true }, POCKET, CTX);
  assert.ok(banco.escritas().length > 0);
  const auditoria = JSON.stringify(banco.consultas.map((c) => c.params));
  assert.match(auditoria, /porConvidado[^}]*190\.00/);
  assert.match(auditoria, /PRECO_PACOTE_CONVERTIDO/);
});

test("uma linha só de um horário (PADRAO) não vira preço GERAL", () => {
  assert.equal(classificar([linha("190.00", "PADRAO", "POR_CONVIDADO", 1, null)], POCKET).editavel, false);
  assert.equal(classificar([linha("190.00", "NOBRE", "POR_CONVIDADO", 1, null)], POCKET).editavel, false);
  assert.equal(classificar([linha("190.00", "PADRAO", "POR_CONVIDADO", 1, null), linha("190.00", "NOBRE", "POR_CONVIDADO", 1, null)], POCKET).aConfirmar, true);
});

// Astra r3 (P2): GERAL já cobre todo horário, mesmo com uma linha PADRAO de mesmo valor.
test("GERAL junto de PADRAO, mesmo valor e limites, também fica a confirmar", () => {
  const leitura = classificar([linha("190.00", "GERAL", "POR_CONVIDADO", 1, null), linha("190.00", "PADRAO", "POR_CONVIDADO", 1, null)], POCKET);
  assert.equal(leitura.aConfirmar, true);
  assert.deepEqual(leitura.porConvidado, { valor: "190.00" });
  assert.equal(classificar([linha("190.00", "GERAL", "POR_CONVIDADO", 1, null), linha("200.00", "PADRAO", "POR_CONVIDADO", 1, null)], POCKET).editavel, false);
});

// Astra r3 (P3): os dois ramos da revisão do pacote com comportamento, não só a recusa.
test("revisão do pacote: preço omitido copia a linha por convidado para o pacote novo", async () => {
  const { aplicarPrecoDaRevisao } = await import("./pacote-precos.ts");
  const banco = bancoFalso(POCKET_LINHA());
  assert.deepEqual(await aplicarPrecoDaRevisao(banco.tx, "e", "p", "p2", null, POCKET, CTX), { aplicado: true, aviso: null });
  const copia = banco.escritas().filter((c) => /INSERT INTO precos_pacote/.test(c.sql));
  assert.ok(copia.some((c) => c.params.includes("p") && c.params.includes("p2")), "copia o preço do pacote de origem para o novo");
  assert.match(JSON.stringify(banco.consultas.map((c) => c.params)), /precoPreservado/);
});

test("revisão do pacote: conversão confirmada grava os pontos no pacote novo e audita os R$ 190 por convidado", async () => {
  const { aplicarPrecoDaRevisao } = await import("./pacote-precos.ts");
  const banco = bancoFalso(POCKET_LINHA());
  await aplicarPrecoDaRevisao(banco.tx, "e", "p", "p2", { pontos: [{ convidados: 20, valor: "3800.00" }], conversao: true }, POCKET, CTX);
  // Astra r4 (P3): a escrita certa é o ponto do pacote novo na tabela nova, não qualquer escrita com 3800 e p2.
  const pontos = banco.escritas().filter((c) => /INSERT INTO precos_pacote/.test(c.sql) && /'PONTO'/.test(c.sql));
  assert.deepEqual(pontos.map((c) => c.params), [["nova", "p2", 20, "3800.00"]]);
  const auditoria = JSON.stringify(banco.consultas.map((c) => c.params));
  assert.match(auditoria, /porConvidado[^}]*190\.00/);
  assert.match(auditoria, /PRECO_PACOTE_CONVERTIDO/);
});

// Astra r3 (P2) / Fable r2 (P3): editar a quantidade cheia aparece na comparação antes de confirmar.
test("confirmação do Pocket: 20 convidados de R$ 3.800 para R$ 4.000 mostra o aumento", async () => {
  const modeloPreco = await import("./modelo-preco.ts");
  const { achar, carregarComponente, cssFalso, texto } = await import("../../components/admin/teste-componente.ts");
  const precos = carregarComponente("components/admin/PrecosPorQuantidade.tsx", { "./PreencherPrecos": { PreencherPrecos: () => null },
    "@/lib/comercial/modelo-preco": modeloPreco, "./precos-quantidade.module.css": cssFalso, "./workspace.module.css": cssFalso,
  }).modulo;
  const nova = () => carregarComponente("components/admin/ConfirmarPrecosPacote.tsx", {
    "@/lib/comercial/modelo-preco": modeloPreco, "./AdminPrimaryButton": { AdminPrimaryButton: "button" }, "./PrecosPorQuantidade": precos,
    "./precos-quantidade.module.css": cssFalso, "./workspace.module.css": cssFalso,
  });
  const props = { nome: "Kidmais Pocket", faixas: [], porConvidado: { valor: "190.00" }, minimo: 20, maximo: 20,
    carregando: false, onVoltar: () => {}, onConfirmar: () => {} };
  const editado = texto(nova().render("ConfirmarPrecosPacote", { ...props, proposta: [{ convidados: 20, valor: "4000.00" }] }));
  assert.match(editado, /1 com preço novo/);
  assert.match(editado, /\+\s?R\$\s?200,00/);
  assert.doesNotMatch(editado, /Nenhuma quantidade muda de preço/);
  const igual = texto(nova().render("ConfirmarPrecosPacote", { ...props, proposta: [{ convidados: 20, valor: "3800.00" }] }));
  assert.match(igual, /preço não muda/);
  assert.match(igual, /Nenhuma quantidade muda de preço/);
  assert.ok(achar(nova().render("ConfirmarPrecosPacote", { ...props, proposta: [{ convidados: 20, valor: "3800.00" }] }), "button", "Confirmar novos preços"));
});
