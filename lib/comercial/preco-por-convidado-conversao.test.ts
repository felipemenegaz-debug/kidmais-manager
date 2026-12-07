import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { centavosPorPontos, pontosDePorConvidado } from "./modelo-preco.ts";
import { classificar } from "./pacote-precos.ts";

// Felipe, 07/12/2026: preço por convidado deixa de ser só leitura e entra na conversão para quantidades cheias.
const fonte = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "pacote-precos.ts"), "utf8");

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
  const uma = classificar([linha("190.00")]);
  assert.equal(uma.editavel, true);
  assert.equal(uma.aConfirmar, true);
  assert.deepEqual(uma.porConvidado, { valor: "190.00" });
  assert.equal(uma.aviso, null);
  const duas = classificar([linha("190", "PADRAO"), linha("190.00", "NOBRE")]);
  assert.equal(duas.editavel, true);
  assert.deepEqual(duas.porConvidado, { valor: "190.00" });
});

test("por convidado que a tela não junta continua só leitura", () => {
  for (const linhas of [
    [linha("190.00", "PADRAO"), linha("210.00", "NOBRE")],
    [linha("190.00", "GERAL", "POR_CONVIDADO", 20, 40), linha("180.00", "GERAL", "POR_CONVIDADO", 41, null)],
    [linha("190.00"), linha("4500.00", "GERAL", "FIXO", 50, 60)],
  ]) {
    const leitura = classificar(linhas);
    assert.equal(leitura.editavel, false);
    assert.equal(leitura.aConfirmar, false);
    assert.equal(leitura.porConvidado, undefined);
  }
});

test("faixas fixas continuam como antes e a lista de pacotes a confirmar inclui por convidado", () => {
  const fixas = classificar([linha("4500.00", "GERAL", "FIXO", 20, 30)]);
  assert.equal(fixas.aConfirmar, true);
  assert.equal(fixas.porConvidado, undefined);
  assert.equal(fixas.faixas.length, 1);
  assert.match(fonte, /HAVING bool_and\(pp\.tipo_calculo IN \('FIXO', 'POR_CONVIDADO'\)\)/);
  assert.match(fonte, /pontosDePorConvidado\(leitura\.porConvidado\.valor, limites\)/);
});
