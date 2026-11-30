import assert from "node:assert/strict";
import test from "node:test";
import type { DbExecutor } from "../db/contracts.ts";
import type { ConfiguracaoAgendaRecord, RegraCapacidadeAgenda } from "../disponibilidade/repositories/models.ts";
import { ocupacaoImpedeCandidato } from "../disponibilidade/services/availability.service.ts";
import { gerarHorariosCandidatos } from "../disponibilidade/services/horario.utils.ts";
import { AJUSTE_INICIO_OPCOES, textoAjusteInicio } from "./ajuste-inicio.ts";
import { ajusteInicioAGravar, exigirIdaSoComSaloes, salvarAgendaEscopo, type AgendaEscopo, type SalvarAgenda } from "./configuracao-unidade.ts";
import { AVISO_IDA_SO_SALOES } from "./saloes-liberacao.ts";

// H-1 (29/11/2026): ajuste do início por horário (o mesmo valor antes e depois), sem migration.

const semBanco: DbExecutor = { async query() { throw new Error("o banco não deveria ser consultado"); } };
const ctx = { empresaId: "11111111-1111-4111-8111-111111111111", usuarioId: "u", requestId: "r" };
const base: SalvarAgenda = {
  estabelecimentoId: null, modo: "FIXO", capacidadeTipo: "POR_HORARIO", limiteFestasDia: 3, intervaloMinimoMinutos: 60,
  saloes: [], horarios: [{ nome: "Tarde", inicio: "15:00", fim: "19:00", dias: [6], capacidade: 1, saloes: [] }], versaoEsperada: null,
};

test("H-1: opções da tela e texto para o buffet", () => {
  assert.deepEqual([...AJUSTE_INICIO_OPCOES], [30, 60, 90, 120, 150, 180]);
  assert.match(textoAjusteInicio(0), /só podem escolher o horário de início original/);
  assert.match(textoAjusteInicio(60), /até 60 minutos antes ou depois/);
  assert.match(textoAjusteInicio(30), /até 30 minutos antes ou depois/);
  // O texto não promete um passo: um horário antigo com 45 de 15 em 15 mantém o passo dele.
  assert.match(textoAjusteInicio(45), /até 45 minutos antes ou depois do horário original, quando a agenda do dia permitir./);
  for (const m of [30, 45, 60, 180]) assert.doesNotMatch(textoAjusteInicio(m), /em d+ minutos|de d+ em d+/);
});

test("H-1: valor fora de 0–180 ou quebrado é recusado antes de consultar o banco", async () => {
  for (const ajuste of [-30, 181, 210, 1.5, Number.NaN]) {
    const entrada = { ...base, horarios: [{ ...base.horarios[0]!, ajusteInicioMinutos: ajuste }] };
    await assert.rejects(salvarAgendaEscopo(semBanco, entrada, ctx, "CONFIGURACOES"), /entre 0 e 180 minutos/, String(ajuste));
  }
  for (const ajuste of [0, 30, 180, undefined]) {
    const entrada = { ...base, horarios: [{ ...base.horarios[0]!, ajusteInicioMinutos: ajuste }] };
    await assert.rejects(salvarAgendaEscopo(semBanco, entrada, ctx, "CONFIGURACOES"), /banco não deveria/, `válido: ${ajuste}`);
  }
});

test("H-1: o que gravar (legado) — ausente mantém, igual mantém o passo antigo, novo exige 30 em 30", () => {
  const g = (antes: number, passo: number, depois: number | null = null) => ({ antes, depois, passo });
  const legado = (ajusteInicioMinutos?: number) => ({ ajusteInicioMinutos });
  // Horário novo sem valor: como antes da H-1 (0, NULL, passo 30).
  assert.deepEqual(ajusteInicioAGravar(legado(), null, "Tarde", true), g(0, 30));
  // Existente sem valor: não mexe (inclusive passo legado diferente de 30).
  assert.deepEqual(ajusteInicioAGravar(legado(), g(45, 15), "Tarde", true), g(45, 15));
  // Igual ao gravado: mantém tolerância e passo legados (a tela reenvia o valor que leu).
  assert.deepEqual(ajusteInicioAGravar(legado(45), g(45, 15), "Tarde", true), g(45, 15));
  // Valor novo: passo vira 30.
  assert.deepEqual(ajusteInicioAGravar(legado(60), g(30, 30), "Tarde", true), g(60, 30));
  assert.deepEqual(ajusteInicioAGravar(legado(60), g(45, 15), "Tarde", true), g(60, 30));
  assert.deepEqual(ajusteInicioAGravar(legado(90), null, "Tarde", false), g(90, 30));
  // Desligar: tolerância 0; o passo não importa e fica como estava (o CHECK aceita qualquer passo com 0).
  assert.deepEqual(ajusteInicioAGravar(legado(0), g(45, 15), "Tarde", true), g(0, 15));
  assert.deepEqual(ajusteInicioAGravar(legado(0), null, "Tarde", true), g(0, 30));
  // Valor novo fora do passo de 30: recusado com o nome do horário (§11.5: antes do SQL; 60 → 45 nunca chega ao CHECK).
  assert.throws(() => ajusteInicioAGravar(legado(45), g(30, 30), "Tarde", true), /horário Tarde precisa ser de 30 em 30/);
  assert.throws(() => ajusteInicioAGravar(legado(45), g(60, 30), "Tarde", true), /horário Tarde precisa ser de 30 em 30/);
  assert.throws(() => ajusteInicioAGravar(legado(15), null, "Noite", true), /horário Noite precisa ser de 30 em 30/);
});

const turno = (inicio: string, fim: string, tolerancia: number, passo = 30): ConfiguracaoAgendaRecord => ({
  id: "T", codigo: "TURNO_1", nome: "Tarde", horarioInicioPadrao: inicio, horarioFimPadrao: fim,
  toleranciaInicioMinutos: tolerancia, passoInicioMinutos: passo, ordemExibicao: 1, ativo: true,
});
const inicios = (c: ConfiguracaoAgendaRecord) => gerarHorariosCandidatos(c).map((x) => `${x.inicio}-${x.fim}:${x.ajusteMinutos}`);

test("H-1: candidatos com 0, 30 e 60 minutos, sempre com a duração do horário", () => {
  assert.deepEqual(inicios(turno("15:00:00", "19:00:00", 0)), ["15:00-19:00:0"], "desligado = só o original");
  assert.deepEqual(inicios(turno("15:00:00", "19:00:00", 30)), ["14:30-18:30:-30", "15:00-19:00:0", "15:30-19:30:30"]);
  assert.deepEqual(inicios(turno("15:00:00", "19:00:00", 60)),
    ["14:00-18:00:-60", "14:30-18:30:-30", "15:00-19:00:0", "15:30-19:30:30", "16:00-20:00:60"]);
});

test("H-1: limite do dia — nenhum candidato antes da meia-noite de início nem terminando na meia-noite ou depois", () => {
  // 19:30–23:00 com 60: 20:30 terminaria 24:00, 20:00 termina 23:30 (cabe).
  assert.deepEqual(inicios(turno("19:30:00", "23:00:00", 60)), ["18:30-22:00:-60", "19:00-22:30:-30", "19:30-23:00:0", "20:00-23:30:30"]);
  // 00:30–04:30 com 60: 23:30 do dia anterior não existe.
  assert.deepEqual(inicios(turno("00:30:00", "04:30:00", 60)), ["00:00-04:00:-30", "00:30-04:30:0", "01:00-05:00:30", "01:30-05:30:60"]);
});

test("H-1: com 60 minutos o intervalo entre festas e o limite de festas do dia continuam valendo", () => {
  const candidatos = gerarHorariosCandidatos(turno("15:00:00", "19:00:00", 60));
  const regra: RegraCapacidadeAgenda = {
    capacidadeTipo: "POR_SALAO", limiteFestasDia: null, intervaloMinimoMinutos: 60,
    capacidadePorHorario: {}, saloesPorHorario: { T: ["S1"] }, saloesDoEscopo: ["S1"],
  };
  const manha = { fechamentoId: "f1", data: "2026-12-05", horarioInicio: "10:00:00", horarioFim: "13:30:00", configuracaoAgendaId: "M", salaoId: "S1" };
  // Festa da manhã termina 13:30; com 60 min de intervalo, a próxima pode começar às 14:30, não às 14:00.
  assert.deepEqual(candidatos.map((c) => ocupacaoImpedeCandidato(regra, "T", c, [manha])), [true, false, false, false, false]);
  const noite = { ...manha, fechamentoId: "f2", horarioInicio: "20:30:00", horarioFim: "23:00:00", configuracaoAgendaId: "N" };
  // Festa da noite começa 20:30; fim 20:00 + 60 de intervalo passa de 20:30, fim 19:30 + 60 encosta (cabe).
  assert.deepEqual(candidatos.map((c) => ocupacaoImpedeCandidato(regra, "T", c, [noite])), [false, false, false, false, true]);
  // Limite de 1 festa no dia: nenhum ajuste escapa.
  assert.deepEqual(candidatos.map((c) => ocupacaoImpedeCandidato({ ...regra, limiteFestasDia: 1 }, "T", c, [manha])), [true, true, true, true, true]);
  // Por horário (capacidade 1), a mesma festa do horário com o intervalo impede os ajustes próximos.
  const porHorario: RegraCapacidadeAgenda = { capacidadeTipo: "POR_HORARIO", limiteFestasDia: null, intervaloMinimoMinutos: 60,
    capacidadePorHorario: { T: 1 }, saloesPorHorario: {}, saloesDoEscopo: [] };
  const mesma = { ...manha, fechamentoId: "f3", horarioInicio: "09:00:00", horarioFim: "13:00:00", configuracaoAgendaId: "T", salaoId: null };
  assert.deepEqual(candidatos.map((c) => ocupacaoImpedeCandidato(porHorario, "T", c, [mesma])), [false, false, false, false, false],
    "13:00 + 60 = 14:00: o primeiro candidato encosta");
  const mesmaTarde = { ...mesma, horarioFim: "13:30:00" };
  assert.deepEqual(candidatos.map((c) => ocupacaoImpedeCandidato(porHorario, "T", c, [mesmaTarde])), [true, false, false, false, false]);
});

test("H-1: na ida a mais de um salão, mudar o ajuste do início é recusado (fica para outro salvamento)", () => {
  const antes = {
    escopo: { estabelecimentoId: null, nome: "Unidade", configurado: true },
    config: { modo: "FIXO", capacidadeTipo: "POR_HORARIO", limiteFestasDia: 4, intervaloMinimoMinutos: 60, configuradoPor: null, configuradoEm: "2026-10-31" },
    saloes: [{ id: "s1", nome: "Salão 1", capacidadeConvidados: 80 }],
    combinados: [],
    horarios: [
      { id: "h1", codigo: "TURNO_1", nome: "Manhã", inicio: "10:00", fim: "14:00", dias: [6, 7], capacidade: 1, desativadoAPartirDe: null, saloes: [], ajusteInicioMinutos: 30, ajusteInicioAntesMinutos: 30, ajusteInicioDepoisMinutos: 30, herdado: false, festasFuturas: { quantidade: 0, proxima: null, ultima: null } },
    ],
    versaoAgenda: "v", maisDeUmSalaoLiberado: true, ajusteDepoisDisponivel: true,
  } as AgendaEscopo;
  const ida = (ajuste?: number): SalvarAgenda => ({
    estabelecimentoId: null, modo: "FIXO", capacidadeTipo: "POR_SALAO", limiteFestasDia: 4, intervaloMinimoMinutos: 60,
    saloes: [{ id: "s1", nome: "Salão 1", capacidadeConvidados: 80 }, { nome: "Salão 2", capacidadeConvidados: 60 }],
    horarios: [{ id: "h1", nome: "Manhã", inicio: "10:00", fim: "14:00", dias: [6, 7], capacidade: 2, saloes: ["Salão 1", "Salão 2"], ajusteInicioMinutos: ajuste }],
    versaoEsperada: "v",
  });
  assert.doesNotThrow(() => exigirIdaSoComSaloes(ida(), antes), "ausente");
  assert.doesNotThrow(() => exigirIdaSoComSaloes(ida(30), antes), "igual ao gravado");
  for (const ajuste of [0, 60]) {
    assert.throws(() => exigirIdaSoComSaloes(ida(ajuste), antes), (e: Error) => e.message === AVISO_IDA_SO_SALOES, String(ajuste));
  }
});
