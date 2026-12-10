import assert from "node:assert/strict";
import test from "node:test";
import { capacidadeForaDaContratacaoAtiva, importacaoContratosAtiva } from "./flags.ts";

test("R-5: qualquer capacidade fora da contratação ligada é detectada; sem a chave-mestra nada abre", () => {
  const base = { INTELIGENCIA_ENABLED: "true" };
  assert.equal(capacidadeForaDaContratacaoAtiva(base), false);
  for (const flag of ["AI_READ_ENABLED", "AI_ADMIN_ACTIONS_ENABLED", "AI_OPERACIONAL_ENABLED", "AI_DEMERZEL_ENABLED"]) {
    assert.equal(capacidadeForaDaContratacaoAtiva({ ...base, [flag]: "true" }), true, flag);
    assert.equal(capacidadeForaDaContratacaoAtiva({ [flag]: "true" }), false, `${flag} sem a chave-mestra`);
    assert.equal(capacidadeForaDaContratacaoAtiva({ ...base, [flag]: "1" }), false, `${flag} só liga com "true"`);
  }
});

test("textos 2026-12-10 (A3): a importação de contratos saiu da lista fora da contratação e tem conferência própria", () => {
  const base = { INTELIGENCIA_ENABLED: "true", AI_CONTRACT_IMPORT_ENABLED: "true" };
  assert.equal(capacidadeForaDaContratacaoAtiva(base), false);
  assert.equal(importacaoContratosAtiva(base), true);
  assert.equal(importacaoContratosAtiva({ AI_CONTRACT_IMPORT_ENABLED: "true" }), false, "sem a chave-mestra");
  assert.equal(importacaoContratosAtiva({ ...base, AI_CONTRACT_IMPORT_ENABLED: "1" }), false);
});
