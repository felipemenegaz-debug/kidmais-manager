import test from "node:test";
import assert from "node:assert/strict";
import { escalaNaoTerminou, limparDados, MOTIVO_REMOVIDO, NOME_REMOVIDO, trabalhou, type EscalaDoPrazo } from "./remocao-dados-regra.ts";

const ANA = "00000000-0000-4000-8000-0000000000a1", BIA = "00000000-0000-4000-8000-0000000000b1";

test("troca: sai o nome e o motivo de quem saiu; o nome da outra pessoa fica", () => {
  const dados = { de: { prestadorId: ANA, nome: "Ana" }, para: { prestadorId: BIA, nome: "Bia" }, motivo: "Ana ficou doente", avisos: [], resultado: { vagaId: "v" } };
  const r = limparDados("TITULAR_TROCADO", dados, ANA, false);
  assert.deepEqual(r.dados, { ...dados, de: { prestadorId: ANA, nome: NOME_REMOVIDO }, motivo: MOTIVO_REMOVIDO });
  assert.equal(r.motivoAntes, "Ana ficou doente");
  // Quem entrou pede a remoção: a frase pode falar dela ("Bia cobriu o turno") e também sai; o nome da outra pessoa fica.
  const b = limparDados("TITULAR_TROCADO", { ...dados, motivo: "Bia cobriu o turno" }, BIA, true);
  assert.deepEqual(b.dados, { ...dados, para: { prestadorId: BIA, nome: NOME_REMOVIDO }, motivo: MOTIVO_REMOVIDO });
  assert.equal(b.motivoAntes, "Bia cobriu o turno");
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
  // Só a revogação à mão tem texto livre: vale pela origem, não pelas palavras.
  const comando = { vagaId: "v", ofertaId: "o" };
  for (const motivo of ["Ana pediu para sair", "Contratação cancelada a pedido de Ana", "Contratação cancelada: Ana"])
    assert.deepEqual(limparDados("OFERTA_REVOGADA", { nome: "Ana", motivo, resultado: comando }, ANA, true).dados, { nome: NOME_REMOVIDO, motivo: MOTIVO_REMOVIDO, resultado: comando });
  for (const dados of [{ motivo: "O profissional foi inativado." }, { motivo: "A pessoa foi escalada direto nesta função.", resultado: { ...comando, encerrada: true } }])
    assert.equal(limparDados("OFERTA_REVOGADA", dados, ANA, true).mudou, false);
});

test("trabalhou: só quem esteve no turno mantém o nome; na dúvida, o registro fica", () => {
  const h = (n: number) => new Date(Date.UTC(2026, 11, 10, n)), agora = h(20);
  const e = (x: Partial<EscalaDoPrazo> = {}): EscalaDoPrazo => ({ inicio: h(12), fim: h(16), entrouEm: h(1), saiuEm: null, canceladaEm: null, comValor: false, tipo: null, avisadoEm: null, contestado: false, ...x });
  const casos: [string, Partial<EscalaDoPrazo>, boolean][] = [
    ["seguiu até o fim", {}, true], ["turno futuro", { inicio: h(21), fim: h(23) }, false],
    ["saiu antes", { saiuEm: h(11) }, false], ["saiu no meio", { saiuEm: h(14) }, true], ["saiu depois, a vaga mudou", { saiuEm: h(18) }, true],
    ["faltou", { tipo: "FALTA_SEM_AVISO" }, false], ["falta contestada", { tipo: "FALTA_SEM_AVISO", contestado: true }, true],
    ["desistência contestada, com saída antes do turno", { tipo: "DESISTIU", avisadoEm: h(10), saiuEm: h(10), contestado: true }, true],
    ["motivo aceito, não foi", { tipo: "MOTIVO_ACEITO" }, false], ["motivo aceito no meio", { tipo: "MOTIVO_ACEITO", saiuEm: h(14) }, true],
    ["desistiu antes", { tipo: "DESISTIU", avisadoEm: h(10) }, false], ["dispensada no meio", { tipo: "DISPENSADO_PELO_BUFFET", avisadoEm: h(13) }, true],
    ["festa cancelada antes", { canceladaEm: h(5) }, false], ["cancelada depois do turno", { canceladaEm: h(18) }, true],
    ["escalada só depois do fim, sem valor", { entrouEm: h(17) }, false], ["escalada depois, com valor combinado", { entrouEm: h(17), comValor: true }, true], ["escalada depois e o buffet diz que cumpriu", { entrouEm: h(17), tipo: "CUMPRIU" }, true],
  ];
  for (const [nome, x, esperado] of casos) assert.equal(trabalhou(e(x), agora), esperado, nome);
});

test("escala aberta: festa sem horário no contrato vai até o fim do dia de São Paulo", () => {
  const turno = new Date("2026-12-20T13:00:00Z"), semHorario = { data: "2026-12-20" };
  assert.equal(escalaNaoTerminou(turno, semHorario, new Date("2026-12-20T12:59:00Z")), true, "turno em andamento");
  assert.equal(escalaNaoTerminou(turno, semHorario, new Date("2026-12-20T13:01:00Z")), true, "turno acabou, festa não");
  assert.equal(escalaNaoTerminou(turno, semHorario, new Date("2026-12-21T02:59:58Z")), true, "último instante do dia");
  assert.equal(escalaNaoTerminou(turno, semHorario, new Date("2026-12-21T03:00:00Z")), false, "dia seguinte");
  const comHorario = { data: "2026-12-20", horarioInicio: "10:00", horarioFim: "14:00" };
  assert.equal(escalaNaoTerminou(turno, comHorario, new Date("2026-12-20T16:59:00Z")), true);
  assert.equal(escalaNaoTerminou(turno, comHorario, new Date("2026-12-20T17:00:00Z")), false);
  assert.equal(escalaNaoTerminou(turno, null, new Date("2026-12-20T13:01:00Z")), false);
});
