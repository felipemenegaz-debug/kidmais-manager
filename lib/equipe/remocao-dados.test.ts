import test from "node:test";
import assert from "node:assert/strict";
import { limparDados, MOTIVO_REMOVIDO, NOME_REMOVIDO } from "./remocao-dados-regra.ts";

const ANA = "00000000-0000-4000-8000-0000000000a1", BIA = "00000000-0000-4000-8000-0000000000b1";

test("troca: sai o nome e o motivo de quem saiu; o nome de quem entrou fica", () => {
  const dados = { de: { prestadorId: ANA, nome: "Ana" }, para: { prestadorId: BIA, nome: "Bia" }, motivo: "Ana ficou doente", avisos: [], resultado: { vagaId: "v" } };
  const r = limparDados("TITULAR_TROCADO", dados, ANA, false);
  assert.deepEqual(r.dados, { ...dados, de: { prestadorId: ANA, nome: NOME_REMOVIDO }, motivo: MOTIVO_REMOVIDO });
  assert.equal(r.motivoAntes, "Ana ficou doente");
  // Quem entrou pede a remoção: o motivo é sobre a outra pessoa e não muda.
  const b = limparDados("TITULAR_TROCADO", dados, BIA, true);
  assert.deepEqual(b.dados, { ...dados, para: { prestadorId: BIA, nome: NOME_REMOVIDO } });
  assert.equal(b.motivoAntes, null);
});

test("vaga encerrada, retirada e titular encerrado: nome em qualquer nível; motivo do sistema fica", () => {
  assert.deepEqual(limparDados("VAGA_ENCERRADA", { motivo: "Ana faltou", titular: { prestadorId: ANA, nome: "Ana" } }, ANA, true).dados, { motivo: MOTIVO_REMOVIDO, titular: { prestadorId: ANA, nome: NOME_REMOVIDO } });
  assert.equal(limparDados("VAGA_ENCERRADA", { motivo: "Sem festa", titular: null }, ANA, true).motivoAntes, null);
  const sistema = { titularEncerrado: { prestadorId: ANA, nome: "Ana" }, motivo: "Os termos da vaga mudaram depois do aceite." };
  assert.deepEqual(limparDados("VAGA_ATUALIZADA", sistema, ANA, true).dados, { ...sistema, titularEncerrado: { prestadorId: ANA, nome: NOME_REMOVIDO } });
});

test("cadastro e convite: nome e funções saem; evento de outra pessoa não muda; repetir não muda de novo", () => {
  assert.deepEqual(limparDados("PRESTADOR_CRIADO", { nome: "Ana", tipo: "PESSOA", funcoes: ["Monitor"], ativo: true }, ANA, true).dados, { nome: NOME_REMOVIDO, tipo: "PESSOA", ativo: true });
  const lado = { nome: "Ana", tipo: "PESSOA", funcoes: ["Monitor"], ativo: true };
  assert.deepEqual(limparDados("PRESTADOR_ATUALIZADO", { antes: lado, depois: lado }, ANA, true).dados, { antes: { tipo: "PESSOA", ativo: true }, depois: { tipo: "PESSOA", ativo: true } });
  const convite = limparDados("OFERTA_CRIADA", { nome: "Ana", termos: { funcao: "Monitor" } }, ANA, true);
  assert.deepEqual(convite.dados, { nome: NOME_REMOVIDO, termos: { funcao: "Monitor" } });
  assert.equal(limparDados("OFERTA_CRIADA", convite.dados, ANA, true).mudou, false);
  assert.equal(limparDados("RESERVA_REORDENADA", { antes: [ANA, BIA], depois: [BIA, ANA] }, ANA, false).mudou, false);
  assert.equal(limparDados("OFERTA_CRIADA", { nome: "Bia" }, ANA, false).mudou, false);
});
