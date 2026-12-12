import test from "node:test";
import assert from "node:assert/strict";
import { contarFestasContratadas, ehRecorrente, outrasFestasDoClienteDaNegociacao, seloRecorrente } from "./festas-contratadas.ts";

// Cliente recorrente (subfatia 3a, 12/12/2026): regra do selo e montagem da consulta (o SQL real é provado no PG descartável).
const A = "11111111-1111-4111-8111-111111111111";
const C1 = "22222222-2222-4222-8222-222222222222";
const C2 = "33333333-3333-4333-8333-333333333333";
const F = "44444444-4444-4444-8444-444444444444";

function falso(tabelas: { importacoes: boolean; integracao: boolean }, linhas: Array<{ cliente_id: string; festas: number }> = [], negociacao: { cliente_id: string | null } | null = null) {
  const chamadas: Array<{ sql: string; params: unknown[] }> = [];
  return {
    chamadas,
    tx: {
      async query(sql: string, params: unknown[] = []) {
        chamadas.push({ sql, params });
        if (sql.includes("clientes:festas-tabelas")) return { rows: [tabelas] };
        if (sql.includes("clientes:festas-negociacao")) return { rows: negociacao ? [negociacao] : [] };
        return { rows: linhas };
      },
    } as never,
  };
}

test("selo: recorrente a partir de 2 festas; 0, 1, nulo e ausente não têm selo", () => {
  assert.equal(ehRecorrente(2), true);
  assert.equal(ehRecorrente(1), false);
  assert.equal(ehRecorrente(0), false);
  assert.equal(ehRecorrente(null), false);
  assert.equal(ehRecorrente(undefined), false);
  assert.equal(seloRecorrente(3), "Cliente recorrente · 3 festas");
  assert.equal(seloRecorrente(1), null);
  assert.equal(seloRecorrente(undefined), null);
});

test("lista vazia ou só ids inválidos: nenhuma consulta", async () => {
  const f = falso({ importacoes: true, integracao: true });
  assert.equal((await contarFestasContratadas(f.tx, A, [])).size, 0);
  assert.equal((await contarFestasContratadas(f.tx, A, ["x", "1; DROP TABLE clientes"])).size, 0);
  assert.equal(f.chamadas.length, 0);
});

test("ids repetidos viram um; empresa e exceção vão como parâmetro; importadas entram só com a tabela", async () => {
  const f = falso({ importacoes: true, integracao: true }, [{ cliente_id: C1, festas: 2 }, { cliente_id: C2, festas: 0 }]);
  const m = await contarFestasContratadas(f.tx, A, [C1, C1, C2], F);
  assert.deepEqual([...m.entries()], [[C1, 2], [C2, 0]]);
  const principal = f.chamadas.find((c) => c.sql.includes("clientes:festas-contratadas"))!;
  assert.deepEqual(principal.params, [A, [C1, C2], F]);
  assert.match(principal.sql, /ia_importacoes/);
  assert.match(principal.sql, /contrato_importacoes/);
  assert.match(principal.sql, /k\.assinado_em IS NOT NULL AND k\.cancelado_em IS NULL/);
  assert.match(principal.sql, /f\.status IS DISTINCT FROM 'CANCELADO'/);
  assert.match(principal.sql, /c\.empresa_id = \$1::uuid/);
  assert.match(principal.sql, /f\.empresa_id = \$1::uuid/, "r2 Astra P2: fechamento histórico sem empresa não conta");
  assert.match(principal.sql, /WITH RECURSIVE/, "r2 Astra P2: cadeia de mescla A → B → C");
  assert.match(principal.sql, /NOT p\.id = ANY\(s\.caminho\)/);
  assert.match(principal.sql, /NOT m\.id = ANY\(g\.caminho\)/);
});

test("sem as tabelas de importação: conta só as festas do Core", async () => {
  const f = falso({ importacoes: false, integracao: false }, [{ cliente_id: C1, festas: 1 }]);
  await contarFestasContratadas(f.tx, A, [C1]);
  const principal = f.chamadas.find((c) => c.sql.includes("clientes:festas-contratadas"))!;
  assert.doesNotMatch(principal.sql, /ia_importacoes/);
  assert.deepEqual(principal.params, [A, [C1], null]);
});

test("exceção inválida é recusada antes de consultar", async () => {
  const f = falso({ importacoes: false, integracao: false });
  await assert.rejects(contarFestasContratadas(f.tx, A, [C1], "nao-e-uuid"), /fechamento inválido/);
  assert.equal(f.chamadas.length, 0);
});

test("negociação: de outra empresa ou sem cliente = null; senão conta as outras festas do cliente", async () => {
  assert.equal(await outrasFestasDoClienteDaNegociacao(falso({ importacoes: false, integracao: false }).tx, A, "x"), null);
  assert.equal(await outrasFestasDoClienteDaNegociacao(falso({ importacoes: false, integracao: false }, [], null).tx, A, F), null);
  assert.equal(await outrasFestasDoClienteDaNegociacao(falso({ importacoes: false, integracao: false }, [], { cliente_id: null }).tx, A, F), null);
  const f = falso({ importacoes: false, integracao: false }, [{ cliente_id: C1, festas: 1 }], { cliente_id: C1 });
  assert.equal(await outrasFestasDoClienteDaNegociacao(f.tx, A, F), 1);
  const neg = f.chamadas.find((c) => c.sql.includes("clientes:festas-negociacao"))!;
  assert.deepEqual(neg.params, [F, A], "a negociação é lida com a empresa da sessão");
  assert.deepEqual(f.chamadas.find((c) => c.sql.includes("clientes:festas-contratadas"))!.params, [A, [C1], F], "a própria negociação fica fora");
});
