import test from "node:test";
import assert from "node:assert/strict";
import { carregarModulo } from "../acessos/teste-carregador.ts";

const ESCOPO = { empresaId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", estabelecimentoId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };

function carregar(regra: unknown, ativos: Array<{ id: string; ok?: boolean }>) {
  const escopos: unknown[] = [];
  const m = carregarModulo("lib/disponibilidade/horarios-efetivos.ts", {
    "disponibilidade/repositories/disponibilidade.repository": {
      lerRegraCapacidadeAgenda: async (_db: unknown, escopo: unknown) => (escopos.push(escopo), regra),
      listarConfiguracoesAgendaAtivas: async (_db: unknown, escopo: unknown) => (escopos.push(escopo), ativos),
    },
    "disponibilidade/services/availability.service": { horarioValeNaData: (c: { ok?: boolean }) => c.ok !== false },
  }, new Map()) as { horariosEfetivosDaData: (db: unknown, escopo: unknown, data: string) => Promise<Set<string>> };
  return { ids: async () => [...await m.horariosEfetivosDaData({}, ESCOPO, "2027-01-21")], escopos };
}

test("agenda do cliente: horários efetivos — os ativos do escopo na data; no modo livre, só o horário técnico", async () => {
  for (const regra of [null, { modo: "FIXO", horarioLivre: null }, { modo: "LIVRE", horarioLivre: null }]) {
    const fixo = carregar(regra, [{ id: "H1" }, { id: "h2", ok: false }]);
    assert.deepEqual(await fixo.ids(), ["h1"], "fora do dia da semana não entra");
    assert.deepEqual(fixo.escopos, [ESCOPO, ESCOPO], "sempre empresa e unidade do endereço");
  }
  assert.deepEqual(await carregar({ modo: "LIVRE", horarioLivre: { id: "LIVRE" } }, [{ id: "h1" }]).ids(), ["livre"]);
});
