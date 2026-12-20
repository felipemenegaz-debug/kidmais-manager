import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { entradaDoTurno, intervaloLocal, TURNO_MAX_MINUTOS } from "./domain.ts";
import { calcularEquipe, descreverTurno, faixaDe, normalizarChave, type EntradaCalculo, type Regra } from "./regra-calculo.ts";
import { CASOS_FUSO } from "./fuso-casos.fixture.ts";

const regra: Regra = {
  pacoteId: "p1",
  funcoes: [
    { chave: "monitor", rotulo: "Monitor", minutosAntes: 60, minutosDepois: 60, valorCentavos: 15000 },
    { chave: "garçom", rotulo: "Garçom", minutosAntes: 30, minutosDepois: 90, valorCentavos: null },
  ],
  faixas: [
    { de: 1, ate: 50, quantidades: [{ chave: "garçom", quantidade: 2 }, { chave: "monitor", quantidade: 1 }] },
    { de: 51, ate: 80, quantidades: [{ chave: "monitor", quantidade: 2 }, { chave: "garçom", quantidade: 3 }] },
    { de: 100, ate: 120, quantidades: [] },
  ],
};
const base: EntradaCalculo = { pacoteId: "p1", convidados: 40, data: "2026-12-19", horaInicio: "14:00", horaFim: "18:00", regra };

test("motivos distintos quando não há sugestão, na ordem pacote → regra → convidados → faixa → horário", () => {
  assert.equal(calcularEquipe({ ...base, pacoteId: null }).ok === false && (calcularEquipe({ ...base, pacoteId: null }) as { motivo: string }).motivo, "PACOTE_NAO_IDENTIFICADO");
  const m = (e: Partial<EntradaCalculo>) => { const r = calcularEquipe({ ...base, ...e }); return r.ok ? "OK" : r.motivo; };
  assert.equal(m({ regra: null }), "SEM_REGRA");
  assert.equal(m({ pacoteId: "outro" }), "SEM_REGRA", "regra de outro pacote não vale");
  assert.equal(m({ convidados: null }), "CONVIDADOS_NAO_INFORMADOS");
  assert.equal(m({ convidados: -1 }), "CONVIDADOS_NAO_INFORMADOS");
  assert.equal(m({ convidados: 40.5 }), "CONVIDADOS_NAO_INFORMADOS");
  assert.equal(m({ convidados: 0 }), "FORA_DAS_FAIXAS", "nulo não é zero e zero não cai em 1–50");
  assert.equal(m({ data: null }), "HORARIO_NAO_INFORMADO");
  assert.equal(m({ horaFim: null }), "HORARIO_NAO_INFORMADO");
  assert.equal(m({ horaFim: "14:00" }), "HORARIO_SEM_DURACAO", "r2 (P3-2 do QA): início igual ao fim tem motivo próprio");
  assert.equal(m({ data: "2026-02-30" }), "HORARIO_NAO_INFORMADO");
});

test("bordas inclusivas e buraco sem faixa mais próxima", () => {
  const faixa = (n: number) => { const r = calcularEquipe({ ...base, convidados: n }); return r.ok ? `${r.faixa.de}-${r.faixa.ate}` : r.motivo; };
  assert.equal(faixa(1), "1-50");
  assert.equal(faixa(50), "1-50");
  assert.equal(faixa(51), "51-80");
  assert.equal(faixa(80), "51-80");
  assert.equal(faixa(81), "FORA_DAS_FAIXAS");
  assert.equal(faixa(99), "FORA_DAS_FAIXAS");
  assert.equal(faixa(100), "100-120");
  assert.equal(faixa(120), "100-120");
  assert.equal(faixa(121), "FORA_DAS_FAIXAS");
  assert.equal(faixaDe(regra.faixas, 0), null);
  const vazia = calcularEquipe({ ...base, convidados: 110 });
  assert.ok(vazia.ok && vazia.vagas.length === 0, "faixa sem funções: sugestão vazia");
});

test("vagas com folga por função, valor padrão e ordem das funções", () => {
  const r = calcularEquipe({ ...base, convidados: 60 });
  assert.ok(r.ok);
  assert.deepEqual(r.vagas.map((v) => [v.rotulo, v.quantidade, v.inicioLocal, v.fimLocal, v.valorCentavos]), [
    ["Monitor", 2, "2026-12-19T13:00", "2026-12-19T19:00", 15000],
    ["Garçom", 3, "2026-12-19T13:30", "2026-12-19T19:30", null],
  ]);
  assert.equal(r.vagas[0].inicio, "2026-12-19T16:00:00.000Z", "São Paulo é UTC−3 em dezembro");
});

test("virada do dia: festa 22:00–02:00 e folga que cruza a meia-noite", () => {
  const r = calcularEquipe({ ...base, horaInicio: "22:00", horaFim: "02:00", convidados: 10 });
  assert.ok(r.ok);
  const g = r.vagas.find((v) => v.chave === "garçom")!;
  assert.equal(g.inicioLocal, "2026-12-19T21:30");
  assert.equal(g.fimLocal, "2026-12-20T03:30");
  const cedo = calcularEquipe({ ...base, horaInicio: "00:30", horaFim: "03:00", convidados: 10 });
  assert.ok(cedo.ok);
  assert.equal(cedo.vagas.find((v) => v.chave === "monitor")!.inicioLocal, "2026-12-18T23:30", "folga antes volta ao dia anterior");
});

test("chave normalizada", () => {
  assert.equal(normalizarChave("  Garçom   de   Salão "), "garçom de salão");
});

// r2 (P2-1 do Astra): a sugestão só oferece turnos que o comando de vaga da F1 grava (turnoLocal + CHECK da 167). O que
// passa de 24 h, dá horas iguais ou não se reconstrói vira ajuste de folga, com a quantidade preservada.
const longa = (antes: number, depois: number): Regra => ({
  pacoteId: "p1",
  funcoes: [
    { chave: "monitor", rotulo: "Monitor", minutosAntes: 60, minutosDepois: 60, valorCentavos: null },
    { chave: "limpeza", rotulo: "Limpeza", minutosAntes: antes, minutosDepois: depois, valorCentavos: null },
  ],
  faixas: [{ de: 1, ate: 100, quantidades: [{ chave: "limpeza", quantidade: 4 }, { chave: "monitor", quantidade: 2 }] }],
});

test("turno válido atravessando a meia-noite sai como vaga, com a entrada que a F1 grava", () => {
  const r = calcularEquipe({ ...base, horaInicio: "22:00", horaFim: "02:00", convidados: 10 });
  assert.ok(r.ok);
  assert.deepEqual(r.ajustes, []);
  const m = r.vagas.find((v) => v.chave === "monitor")!;
  assert.deepEqual(m.entrada, { data: "2026-12-19", horaInicio: "21:00", horaFim: "03:00" });
  const volta = intervaloLocal(m.entrada.data, m.entrada.horaInicio, m.entrada.horaFim);
  assert.equal(volta.inicio.toISOString(), m.inicio);
  assert.equal(volta.fim.toISOString(), m.fim);
});

test("exatamente 24 h depois da folga: ajuste de folga, não vaga; a quantidade é preservada", () => {
  const r = calcularEquipe({ ...base, regra: longa(360, 360), horaInicio: "08:00", horaFim: "20:00", convidados: 10 });
  assert.ok(r.ok);
  assert.deepEqual(r.vagas.map((v) => v.chave), ["monitor"], "a outra função segue normal");
  assert.equal(r.ajustes.length, 1);
  const a = r.ajustes[0];
  assert.deepEqual([a.chave, a.quantidade, a.motivo, a.inicioLocal, a.fimLocal], ["limpeza", 4, "TURNO_LONGO", "2026-12-19T02:00", "2026-12-20T02:00"]);
  assert.match(a.mensagem, /^Limpeza: com 360 min antes e 360 min depois, o turno iria das 02:00 de 19\/12 às 02:00 de 20\/12 \(24 horas\)\. Uma vaga precisa durar menos de 24 horas/);
  assert.throws(() => intervaloLocal("2026-12-19", "02:00", "02:00"), /diferente do início/, "horas iguais: o turnoLocal do comando da F1 recusa (turno vazio)");
});

test("mais de 24 h depois da folga: ajuste de folga com a duração", () => {
  const r = calcularEquipe({ ...base, regra: longa(420, 420), horaInicio: "08:00", horaFim: "20:00", convidados: 10 });
  assert.ok(r.ok);
  assert.equal(r.vagas.some((v) => v.chave === "limpeza"), false);
  assert.deepEqual(r.ajustes.map((a) => [a.chave, a.quantidade, a.motivo]), [["limpeza", 4, "TURNO_LONGO"]]);
  assert.match(r.ajustes[0].mensagem, /\(26 horas\)/);
  const quase = calcularEquipe({ ...base, regra: longa(359, 360), horaInicio: "08:00", horaFim: "20:00", convidados: 10 });
  assert.ok(quase.ok && quase.ajustes.length === 0 && quase.vagas.find((v) => v.chave === "limpeza")!.entrada.horaInicio === "02:01", "23 h 59 min cabe");
});

test("início na véspera: a entrada usa a data local do início e a prévia avisa", () => {
  const r = calcularEquipe({ ...base, horaInicio: "00:30", horaFim: "03:00", convidados: 10 });
  assert.ok(r.ok);
  const m = r.vagas.find((v) => v.chave === "monitor")!;
  assert.deepEqual(m.entrada, { data: "2026-12-18", horaInicio: "23:30", horaFim: "04:00" });
  assert.equal(descreverTurno(m.inicioLocal, m.fimLocal, "2026-12-19"), "23:30 (começa na véspera, 18/12) às 04:00");
  assert.equal(descreverTurno("2026-12-19T21:00", "2026-12-20T03:00", "2026-12-19"), "21:00 às 03:00 (termina 20/12)");
  assert.equal(descreverTurno("2026-12-19T13:00", "2026-12-19T19:00", "2026-12-19"), "13:00 às 19:00");
});

test("turno de menos de 24 h que o comando não reconstrói (mudança de horário de verão de 2018) vira ajuste", () => {
  // 04/11/2018: São Paulo passou de UTC−3 para UTC−2. 10:00 do dia 3 até 10:00 do dia 4 são 23 h reais com horas iguais.
  const r = calcularEquipe({ ...base, regra: longa(120, 660), data: "2018-11-03", horaInicio: "12:00", horaFim: "22:00", convidados: 10 });
  assert.ok(r.ok);
  assert.deepEqual(r.ajustes.map((a) => [a.chave, a.motivo, a.inicioLocal, a.fimLocal]), [["limpeza", "TURNO_NAO_REPRESENTAVEL", "2018-11-03T10:00", "2018-11-04T10:00"]]);
  assert.match(r.ajustes[0].mensagem, /não consegue registrar/);
});

test("r3 (P2 do Astra): horário repetido ou inexistente segue o AT TIME ZONE do PostgreSQL, na festa e na vaga", () => {
  const semFolga: Regra = { pacoteId: "p1", funcoes: [{ chave: "monitor", rotulo: "Monitor", minutosAntes: 0, minutosDepois: 0, valorCentavos: null }],
    faixas: [{ de: 1, ate: 100, quantidades: [{ chave: "monitor", quantidade: 1 }] }] };
  for (const c of CASOS_FUSO) {
    const festa = intervaloLocal(c.data, c.horaInicio, c.horaFim);
    assert.deepEqual([festa.inicio.toISOString(), festa.fim.toISOString()], [c.inicio, c.fim], `${c.nome}: festa`);
    const r = calcularEquipe({ ...base, regra: semFolga, data: c.data, horaInicio: c.horaInicio, horaFim: c.horaFim, convidados: 10 });
    assert.ok(r.ok, c.nome);
    assert.deepEqual(r.ajustes, [], `${c.nome}: sem pedido de ajuste`);
    const v = r.vagas[0];
    assert.deepEqual([v.inicio, v.fim], [c.inicio, c.fim], `${c.nome}: vaga`);
    // A entrada que a prévia oferece ao comando da F1 volta aos mesmos instantes.
    const volta = intervaloLocal(v.entrada.data, v.entrada.horaInicio, v.entrada.horaFim);
    assert.deepEqual([volta.inicio.toISOString(), volta.fim.toISOString()], [c.inicio, c.fim], `${c.nome}: entrada`);
  }
  // O caso do Astra: 1 h 30 de turno (não 2 h 30), começando às 23:30 de São Paulo no fuso -03.
  const astra = calcularEquipe({ ...base, regra: semFolga, data: "2019-02-16", horaInicio: "23:30", horaFim: "01:00", convidados: 10 });
  assert.ok(astra.ok);
  assert.deepEqual(astra.vagas[0].entrada, { data: "2019-02-16", horaInicio: "23:30", horaFim: "01:00" });
  assert.equal(new Date(astra.vagas[0].fim).getTime() - new Date(astra.vagas[0].inicio).getTime(), 90 * 60_000);
  // A primeira ocorrência de 23:30 (-02) o comando da F1 não grava: com 60 min de folga antes, o turno começaria nela.
  const primeira = calcularEquipe({ ...base, regra: { ...semFolga, funcoes: [{ ...semFolga.funcoes[0], minutosAntes: 60 }] },
    data: "2019-02-16", horaInicio: "23:30", horaFim: "01:00", convidados: 10 });
  assert.ok(primeira.ok);
  assert.deepEqual(primeira.vagas, []);
  assert.deepEqual(primeira.ajustes.map((a) => [a.motivo, a.inicioLocal]), [["TURNO_NAO_REPRESENTAVEL", "2019-02-16T23:30"]]);
});

test("TURNO_MAX_MINUTOS é o limite do CHECK da 167", () => {
  const sql = readFileSync("database/migrations/20261217_167_equipe_festa.sql", "utf8");
  const m = /fim\s*-\s*inicio\s*<=\s*interval\s*'(\d+)\s*hours'/i.exec(sql);
  assert.ok(m, "CHECK de duração da vaga na 167");
  assert.equal(Number(m[1]) * 60, TURNO_MAX_MINUTOS);
  assert.equal(entradaDoTurno({ inicio: new Date("2026-12-19T05:00:00Z"), fim: new Date("2026-12-20T05:00:00Z") }), null);
  assert.deepEqual(entradaDoTurno({ inicio: new Date("2026-12-19T05:00:00Z"), fim: new Date("2026-12-20T04:59:00Z") }), { data: "2026-12-19", horaInicio: "02:00", horaFim: "01:59" });
  assert.equal(entradaDoTurno({ inicio: new Date("2026-12-19T05:00:00Z"), fim: new Date("2026-12-19T05:00:00Z") }), null);
});
