import test from "node:test";
import assert from "node:assert/strict";
import { carregarModulo, executorFalso } from "../acessos/teste-carregador.ts";
import type { DbExecutor } from "../db/contracts.ts";
import { SONDAGEM_AGENDA_UNIDADES } from "../db/sondagens-catalogo.ts";

/**
 * U2r passo 2: nome da principal na lista de escopos com executor simulado. Com a linha do nome, ela; sem linha, o
 * nome genérico de sempre ("Empresa"). Fora do regime a consulta do nome não roda. O banco real fica nas suítes PG.
 */
type Cfg = typeof import("./configuracao-unidade.ts");
const cfg = carregarModulo("lib/agenda/configuracao-unidade.ts", {
  "db/postgres": { db: () => { throw new Error("sem banco"); }, withTransaction: () => { throw new Error("sem banco"); } },
}) as unknown as Cfg;

function banco(o: { regime: boolean; nome?: string | null; semLinhaDoNome?: boolean; unidades?: number }) {
  const unidades = Array.from({ length: o.unidades ?? 0 }, (_, i) => ({ id: `00000000-0000-0000-0000-00000000000${i + 1}`, codigo: `u${i}`, nome: `Unidade ${i + 1}` }));
  const falso = executorFalso([
    [/to_regclass\('public\.agenda_escopo_config'\)/, () => [{ ok: true }]],
    [new RegExp(SONDAGEM_AGENDA_UNIDADES.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), () => [{ regime: o.regime, instalada: true }]],
    [/FROM agenda_escopo_config WHERE empresa_id/, () => []],
    [/empresa_unidades_regime r ON r\.empresa_id = emp\.empresa_id/, () => (unidades.length ? unidades.map((u) => ({ em_regime: true, ...u })) : [{ em_regime: true, id: null, codigo: null, nome: null }])],
    [/coalesce\(e\.nome, emp\.nome\)/, () => (o.semLinhaDoNome ? [] : [{ nome: o.nome ?? null }])],
    [/kidmais062_unidade_agendavel\(empresa_id, id\) ORDER BY nome, id/, () => unidades],
    [/^SELECT nome FROM empresas WHERE id/, () => [{ nome: "Empresa Fora" }]],
  ]);
  return Object.assign(falso as unknown as DbExecutor, { executados: falso.executados });
}

test("no regime: a principal primeiro, com o nome do estabelecimento; 5 idas", async () => {
  const db = banco({ regime: true, nome: "Matriz", unidades: 1 });
  const lista = await cfg.escoposDaEmpresa(db, "e");
  assert.deepEqual(lista.map((e) => [e.estabelecimentoId, e.nome]), [[null, "Matriz"], ["00000000-0000-0000-0000-000000000001", "Unidade 1"]]);
  assert.equal(db.executados.length, 5);
});

test("no regime sem a linha do nome: o genérico de sempre", async () => {
  const db = banco({ regime: true, semLinhaDoNome: true });
  assert.deepEqual(await cfg.escoposDaEmpresa(db, "e"), [{ estabelecimentoId: null, nome: "Empresa", configurado: false }]);
});

test("fora do regime: sem a consulta do nome da principal", async () => {
  const sem = banco({ regime: false });
  assert.deepEqual(await cfg.escoposDaEmpresa(sem, "e"), [{ estabelecimentoId: null, nome: "Empresa Fora", configurado: false }]);
  assert.equal(sem.executados.length, 5);
  const com = banco({ regime: false, unidades: 2 });
  assert.equal((await cfg.escoposDaEmpresa(com, "e")).length, 2);
  assert.equal(com.executados.length, 4);
  for (const db of [sem, com]) assert.ok(!db.executados.some((x) => /coalesce\(e\.nome, emp\.nome\)/.test(x.sql)));
});
