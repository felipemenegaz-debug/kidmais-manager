import test from "node:test";
import assert from "node:assert/strict";
import { calcularEquipe, faixaDe, normalizarChave, type EntradaCalculo, type Regra } from "./regra-calculo.ts";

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
  assert.equal(m({ horaFim: "14:00" }), "HORARIO_NAO_INFORMADO");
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
