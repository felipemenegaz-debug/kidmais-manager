import test from "node:test";
import assert from "node:assert/strict";
import {
  descricaoPromocao, normalizarDias, promocaoDoDia, promocaoPublicaDaLinha, promocaoValeNaData, promocoesDoJson, promocoesPublicas,
  somarDescontos, tituloComPromocao, type PromocaoPacotePublica,
} from "./promocoes-pacote.ts";

const p = (o: Partial<PromocaoPacotePublica>): PromocaoPacotePublica => ({
  id: "a", nome: "Natal Kids", inicio: "2026-12-01", fim: "2026-12-31", percentual: 10, dias: [], base: "festa", ...o,
});
// 2026-12-10 é quinta (ISO 4); 2026-12-07 é segunda (ISO 1).
const QUINTA = "2026-12-10";
const SEGUNDA = "2026-12-07";

test("base festa: vale pela data da festa, limites inclusivos, qualquer dia de fechamento", () => {
  const promo = p({});
  assert.equal(promocaoValeNaData(promo, "2026-12-01", "2026-11-15"), true);
  assert.equal(promocaoValeNaData(promo, "2026-12-31", "2027-01-20"), true);
  assert.equal(promocaoValeNaData(promo, "2026-11-30", "2026-12-10"), false);
  assert.equal(promocaoValeNaData(promo, "2027-01-01", "2026-12-10"), false);
});

test("base fechamento: vale pela data de hoje, para festa em qualquer data", () => {
  const promo = p({ base: "fechamento" });
  assert.equal(promocaoValeNaData(promo, "2027-05-20", "2026-12-31"), true);
  assert.equal(promocaoValeNaData(promo, "2026-12-10", "2027-01-01"), false);
  assert.equal(promocaoValeNaData(promo, "2026-12-10", "2026-11-30"), false);
});

test("dias da semana são sempre os da festa; vazio = todos", () => {
  assert.equal(promocaoValeNaData(p({ dias: [4, 5, 6] }), QUINTA, "2026-12-01"), true);
  assert.equal(promocaoValeNaData(p({ dias: [4, 5, 6] }), SEGUNDA, "2026-12-01"), false);
  // Base fechamento: hoje é quinta, mas a festa é segunda → não vale.
  assert.equal(promocaoValeNaData(p({ base: "fechamento", dias: [4] }), SEGUNDA, QUINTA), false);
  assert.equal(promocaoValeNaData(p({ base: "fechamento", dias: [1] }), SEGUNDA, QUINTA), true);
  assert.equal(promocaoValeNaData(p({ dias: [] }), SEGUNDA, "2026-12-01"), true);
});

test("percentual zero ou data inválida não vale", () => {
  assert.equal(promocaoValeNaData(p({ percentual: 0 }), QUINTA, "2026-12-01"), false);
  assert.equal(promocaoValeNaData(p({}), "10/12/2026", "2026-12-01"), false);
  assert.equal(promocaoValeNaData(p({}), QUINTA, ""), false);
});

test("duas valendo (festa e fechamento): só a maior; empate pelo início mais antigo, depois id", () => {
  const festa = p({ id: "f", percentual: 10 });
  const fechamento = p({ id: "c", base: "fechamento", percentual: 12 });
  assert.equal(promocaoDoDia([festa, fechamento], QUINTA, "2026-12-05")?.id, "c");
  assert.equal(promocaoDoDia([festa, fechamento], QUINTA, "2027-01-02")?.id, "f");
  const antiga = p({ id: "z", inicio: "2026-11-20", percentual: 10 });
  assert.equal(promocaoDoDia([festa, antiga], QUINTA, "2026-12-05")?.id, "z");
  const gemeas = [p({ id: "b" }), p({ id: "a" })];
  assert.equal(promocaoDoDia(gemeas, QUINTA, "2026-12-05")?.id, "a");
  assert.equal(promocaoDoDia([], QUINTA, "2026-12-05"), null);
});

test("soma com teto de 50%", () => {
  assert.equal(somarDescontos(15, 10), 25);
  assert.equal(somarDescontos(0, 10), 10);
  assert.equal(somarDescontos(45, 10), 50);
  assert.equal(somarDescontos(16.15, 0), 16.15);
  assert.equal(somarDescontos(-1, 5), 5);
  // Astra r1 P1: regra do dia antiga acima de 50% (a tabela aceita até 100%) fica exatamente como antes; a promoção não reduz.
  assert.equal(somarDescontos(60, 0), 60);
  assert.equal(somarDescontos(60, 10), 60);
  assert.equal(somarDescontos(50, 10), 50);
});

test("frases para o cliente e título gravado", () => {
  assert.equal(descricaoPromocao(p({ dias: [4, 5, 6] })), "Natal Kids: 10% para festas de 01/12 a 31/12 (de quinta a sábado)");
  assert.equal(descricaoPromocao(p({ dias: [5, 6] })), "Natal Kids: 10% para festas de 01/12 a 31/12 (sextas e sábados)");
  assert.equal(descricaoPromocao(p({})), "Natal Kids: 10% para festas de 01/12 a 31/12");
  assert.equal(descricaoPromocao(p({ base: "fechamento" })), "Natal Kids: 10% fechando até 31/12");
  assert.equal(descricaoPromocao(p({ base: "fechamento", dias: [2] })), "Natal Kids: 10% fechando até 31/12 (festas em terças)");
  const aplicada = { id: "a", nome: "Natal Kids", percentual: 10 };
  assert.equal(tituloComPromocao("15% de desconto de segunda a quinta", 15, aplicada), "15% de desconto de segunda a quinta + Natal Kids (10%)");
  assert.equal(tituloComPromocao(null, 0, aplicada), "Natal Kids (10%)");
  // Astra r1 P3: regra do dia sem título ainda aparece no título gravado.
  assert.equal(tituloComPromocao(null, 15, aplicada), "15% do dia + Natal Kids (10%)");
  assert.equal(tituloComPromocao("  ", 15, aplicada), "15% do dia + Natal Kids (10%)");
  assert.equal(tituloComPromocao("15% de desconto de segunda a quinta", 15, null), "15% de desconto de segunda a quinta");
});

test("linha do banco, dias normalizados e lista pública", () => {
  const l = promocaoPublicaDaLinha({ id: "x", nome: "N", inicio: "2026-12-01", fim: "2026-12-31", pacote_percentual: "10", dias_semana: "{6,4,4}", base: "festa" });
  assert.deepEqual(l.dias, [4, 6]);
  assert.equal(l.percentual, 10);
  assert.deepEqual(normalizarDias([1, 2, 3, 4, 5, 6, 7]), []);
  assert.deepEqual(normalizarDias([9, 0, 3]), [3]);
  const lista = [p({ id: "passada", fim: "2026-11-30" }), p({ id: "festa" }), p({ id: "fech-futura", base: "fechamento", inicio: "2026-12-20" }), p({ id: "fech-hoje", base: "fechamento" })];
  assert.deepEqual(promocoesPublicas(lista, "2026-12-07").map((x) => x.id), ["festa", "fech-hoje"]);
});

test("JSON da API: descarta o que não tem formato", () => {
  const bom = { id: "a", nome: "N", inicio: "2026-12-01", fim: "2026-12-31", percentual: 10, dias: [4], base: "festa" };
  assert.equal(promocoesDoJson([bom, { ...bom, percentual: 60 }, { ...bom, base: "x" }, { ...bom, inicio: "1/12" }, null, 3]).length, 1);
  assert.deepEqual(promocoesDoJson("x"), []);
});
