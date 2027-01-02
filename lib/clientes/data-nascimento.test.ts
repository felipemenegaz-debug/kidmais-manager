import test from "node:test";
import assert from "node:assert/strict";
import { ERRO_NASCIMENTO, erroNascimento, idadeDaFesta, lerNascimento, textoIdadeDaFesta } from "./data-nascimento.ts";

const FESTA = "2027-05-15", HOJE = "2027-01-02";
const texto = (nascimento: string, festa = FESTA) => { const i = idadeDaFesta(nascimento, festa); return i && textoIdadeDaFesta(i); };

test("idade da festa: no dia, até 60 dias antes do aniversário e depois disso", () => {
  assert.equal(texto("2021-05-15"), "6 anos", "no próprio dia");
  assert.equal(texto("2021-05-16"), "6 anos, que faz em 16/05");
  assert.equal(texto("2021-07-14"), "6 anos, que faz em 14/07", "60 dias");
  assert.equal(texto("2021-07-15"), "5 anos", "61 dias");
  assert.equal(texto("2026-06-01"), "1 ano, que faz em 01/06");
  assert.equal(texto("2027-01-10"), "Menos de 1 ano");
  assert.equal(texto("1987-05-03"), "40 anos", "adulto");
});

test("idade da festa: virada do ano e 29 de fevereiro", () => {
  assert.equal(texto("2021-01-10", "2026-12-20"), "6 anos, que faz em 10/01");
  assert.equal(texto("2024-02-29"), "3 anos");
  assert.equal(texto("2024-02-29", "2027-02-27"), "3 anos, que faz em 28/02");
  assert.equal(texto("2024-02-29", "2027-02-28"), "3 anos");
  assert.equal(texto("2024-02-29", "2028-02-28"), "4 anos, que faz em 29/02");
});

test("data guardada que não permite a conta não vira idade", () => {
  for (const ruim of [null, undefined, "", "2021-02-31", "2028-01-01", "1800-01-01"]) assert.equal(idadeDaFesta(ruim, FESTA), null, String(ruim));
  assert.equal(idadeDaFesta("2021-05-15", ""), null, "sem data da festa");
});

test("a data aceita nunca passa de 120 anos na festa", () => {
  assert.equal(erroNascimento("1907-01-01", FESTA, HOJE), null);
  assert.equal(idadeDaFesta("1907-01-01", FESTA)?.idade, 120);
  assert.equal(idadeDaFesta("1907-06-01", FESTA)?.idade, 120);
  assert.equal(erroNascimento("1906-12-31", FESTA, HOJE), ERRO_NASCIMENTO.antiga);
});

test("texto digitado: em branco passa; incompleta, inexistente, futura e antiga são recusadas", () => {
  assert.deepEqual(lerNascimento("  ", FESTA, HOJE), { iso: null, erro: null });
  assert.deepEqual(lerNascimento("20/05/2021", FESTA, HOJE), { iso: "2021-05-20", erro: null });
  const erro = (t: string) => lerNascimento(t, FESTA, HOJE).erro;
  assert.equal(erro("20/05"), ERRO_NASCIMENTO.incompleta);
  assert.equal(erro("2021-05-20"), ERRO_NASCIMENTO.incompleta);
  assert.equal(erro("31/02/2021"), ERRO_NASCIMENTO.inexistente);
  assert.equal(erro("03/01/2027"), ERRO_NASCIMENTO.futura, "amanhã, mesmo antes da festa");
  assert.equal(erro("20/05/0021"), ERRO_NASCIMENTO.antiga);
});
