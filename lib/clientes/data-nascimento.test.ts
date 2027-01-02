import test from "node:test";
import assert from "node:assert/strict";
import { ERRO_NASCIMENTO, erroNascimento, idadeDaFesta, lerNascimento, temNascimento, textoIdadeDaFesta } from "./data-nascimento.ts";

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
  for (const [nascimento, festa, idade] of [
    ["1907-05-15", FESTA, 120], // completa 120 no dia
    ["1907-06-01", FESTA, 120], // faz 120 em 17 dias
    ["1907-05-14", FESTA, null], // completou 120 na véspera
    ["1906-07-15", FESTA, null],
    ["1906-07-14", FESTA, null], // faz 121 em 60 dias
    ["1906-05-15", FESTA, null], // 121 no dia
    ["1907-01-01", "2027-12-15", null], // a janela de 60 dias passa a virada do ano
    ["1908-02-29", "2028-02-29", 120],
    ["1908-02-29", "2028-12-31", null], // 28/02/2029 em 59 dias
  ] as const) {
    if (idade !== null) assert.equal(idadeDaFesta(nascimento, festa)?.idade, idade, `${nascimento} em ${festa}`);
    assert.equal(erroNascimento(nascimento, festa, HOJE), idade === null ? ERRO_NASCIMENTO.antiga : null, `${nascimento} em ${festa}`);
  }
  assert.equal(erroNascimento("1900-01-01", "", HOJE), ERRO_NASCIMENTO.antiga, "sem data da festa, conta hoje");
});

test("só uma data de calendário dispensa a idade digitada", () => {
  for (const sim of ["2020-12-01", "2024-02-29"]) assert.ok(temNascimento(sim));
  for (const nao of ["2020-02-31", "01/12/2020", "", null, undefined, 20201201]) assert.ok(!temNascimento(nao), String(nao));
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
