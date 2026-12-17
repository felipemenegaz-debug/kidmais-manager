import assert from "node:assert/strict";
import test from "node:test";
import { gerarPdfContratoOficial, renderizarContratoOficial, type ContratoOficialTemplateVersao } from "./index.ts";
import { CLAUSULA_CINCO_SEM_LEMBRANCINHA_V7 } from "./oficial/festas-v7.ts";
import { MODELOS_OFICIAIS } from "./oficial/configuracao.ts";
import type { ContratoSnapshot } from "../repositories/models.ts";
import { SNAP_V3_COM_SALAO } from "./salao-snapshots.test-apoio.ts";

/** Contrato V7 (07/12/2026): a Cláusula 5 (18 lembrancinhas) só nos pacotes que incluem lembrancinha. */
const hash = "c".repeat(64);
const oficial = (codigo: string, templateVersao: ContratoOficialTemplateVersao = 7) => {
  const snapshot = structuredClone(SNAP_V3_COM_SALAO) as ContratoSnapshot;
  snapshot.evento.pacote.codigo = codigo;
  const d = renderizarContratoOficial({ snapshot, numeroVersao: 1, snapshotHash: hash, geradoEm: "2026-12-07T12:00:00Z", templateVersao });
  assert.ok(d, codigo);
  return d;
};

const COM_LEMBRANCINHA = ["MINI_FESTA", "COMPLETA", "PREMIUM"];
const SEM_LEMBRANCINHA = ["POCKET", "COMPACTA", "ESSENCIAL", "PIZZA_PARTY"];

test("V7: código, versão e layout; todos os pacotes oficiais cobertos", () => {
  const d = oficial("POCKET");
  assert.equal(d.templateVersao, 7);
  assert.equal(d.modeloCodigo, "KIDMAIS_POCKET_V7");
  assert.equal(d.layout, "compacto");
  assert.deepEqual([...COM_LEMBRANCINHA, ...SEM_LEMBRANCINHA].sort(), Object.keys(MODELOS_OFICIAIS).sort(), "todos os pacotes oficiais cobertos");
});

test("V7: pacotes sem lembrancinha não prometem as 18 lembrancinhas", () => {
  for (const codigo of SEM_LEMBRANCINHA) {
    const d = oficial(codigo);
    const v6 = oficial(codigo, 6);
    assert.match(v6.clausulas[4].texto, /até 18 lembrancinhas/, `${codigo}: a V6 prometia`);
    assert.deepEqual(d.clausulas[4], { numero: 5, texto: CLAUSULA_CINCO_SEM_LEMBRANCINHA_V7 }, codigo);
    assert.doesNotMatch(JSON.stringify(d), /18 lembrancinhas|R\$ 12,00 a unidade/, codigo);
    assert.deepEqual(d.clausulas.filter((_, i) => i !== 4), v6.clausulas.filter((_, i) => i !== 4), `${codigo}: demais cláusulas iguais à V6`);
    assert.deepEqual(d.clausulas.map((c) => c.numero), v6.clausulas.map((c) => c.numero), `${codigo}: numeração igual`);
  }
});

test("V7: pacotes com lembrancinha ficam com o texto da V6", () => {
  for (const codigo of COM_LEMBRANCINHA) {
    const d = oficial(codigo);
    const v6 = oficial(codigo, 6);
    assert.deepEqual(d.clausulas, v6.clausulas, codigo);
    assert.deepEqual({ ...d, modeloCodigo: "", templateVersao: 0 }, { ...v6, modeloCodigo: "", templateVersao: 0 }, `${codigo}: só código e versão mudam`);
  }
});

test("V7: PDF do Pocket sai sem a cláusula das lembrancinhas", () => {
  const pdf = gerarPdfContratoOficial(oficial("POCKET")).toString("latin1");
  assert.doesNotMatch(pdf, /18 lembrancinhas/);
  assert.ok(pdf.includes("O pacote contratado não inclui lembrancinhas."), "a frase sai com a negação");
});
