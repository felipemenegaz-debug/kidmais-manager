import assert from "node:assert/strict";
import test from "node:test";
import { carregarModulo } from "../acessos/teste-carregador.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import * as postgres from "../db/postgres.ts";
import { validarAmbienteFesta } from "../festas/ambiente.ts";
import { VALIDADE_CONFERENCIA_MS } from "./conferencia-recente.ts";

/**
 * A rota real de /api/health no PostgreSQL descartável: `db()` e `databaseHealthCheck()` de lib/db/postgres.ts sobre um
 * pool mínimo posto no lugar do pool global (o mesmo `__kidmaisPgPool` que getPool() lê; nunca DATABASE_URL), que conta as
 * consultas. Só o OTP é dublado. O relógio é o padrão (`performance.now()`), adiantado pelo teste. A estrutura muda numa
 * transação da mesma conexão, desfeita no fim.
 */
type Global = typeof globalThis & { __kidmaisPgPool?: unknown };

test("health: 3 consultas na primeira chamada e 1 dentro do prazo; estrutura alterada só aparece depois dele", async (t) => {
  const g = globalThis as Global;
  const anterior = g.__kidmaisPgPool;
  const a = await conectarDescartavel();
  try {
    let consultas: string[] = [];
    let bancoDePe = true;
    g.__kidmaisPgPool = {
      async query(sql: string, valores?: unknown[]) {
        consultas.push(sql);
        if (!bancoDePe) throw new Error("conexão recusada");
        return a.query(sql, valores);
      },
    };
    const relogioReal = performance.now.bind(performance);
    let adiantado = 0;
    t.mock.method(performance, "now", () => relogioReal() + adiantado);
    t.mock.method(console, "error", () => undefined);

    let otps = 0;
    const rota = carregarModulo("app/api/health/route.ts", {
      "db/postgres": postgres,
      "identidade/delivery": { validarConfiguracaoOtpAmbiente: () => { otps++; return { provider: "whatsapp_cloud", status: "ready" }; } },
    }) as unknown as { GET: () => Promise<Response> };
    const chamar = async () => {
      consultas = [];
      const otpsAntes = otps;
      const r = await rota.GET();
      assert.equal(r.headers.get("cache-control"), "no-store");
      assert.equal(otps, otpsAntes + 1, "OTP conferido a cada chamada");
      assert.equal(consultas[0], "SELECT 1 AS ok", "banco conferido a cada chamada");
      return { status: r.status, corpo: await r.json(), consultas: consultas.length };
    };
    const pronto = { ok: true, status: "ready", components: { database: "ready", festa: "ready", otp: "ready" } };
    const indisponivel = { ok: false, status: "unavailable" };

    assert.deepEqual(await chamar(), { status: 200, corpo: pronto, consultas: 3 });
    assert.deepEqual(await chamar(), { status: 200, corpo: pronto, consultas: 1 });

    bancoDePe = false;
    assert.deepEqual(await chamar(), { status: 503, corpo: indisponivel, consultas: 1 }, "banco caído, com sucesso guardado");
    bancoDePe = true;

    await a.query("BEGIN");
    await a.query("ALTER TABLE festas ADD COLUMN coluna_fora_do_contrato integer");
    await assert.rejects(validarAmbienteFesta(postgres.db()), /instalação não validada/, "quem usa a conferência direta recusa na hora");
    assert.deepEqual(await chamar(), { status: 200, corpo: pronto, consultas: 1 }, "dentro do prazo");

    adiantado = VALIDADE_CONFERENCIA_MS;
    // A conferência para na primeira das duas consultas, a que vê a coluna a mais.
    assert.deepEqual(await chamar(), { status: 503, corpo: indisponivel, consultas: 2 }, "depois do prazo");
    assert.deepEqual(await chamar(), { status: 503, corpo: indisponivel, consultas: 2 }, "a falha não fica guardada");

    await a.query("ROLLBACK");
    assert.deepEqual(await chamar(), { status: 200, corpo: pronto, consultas: 3 }, "estrutura de volta, sem esperar prazo");
  } finally {
    g.__kidmaisPgPool = anterior;
    await encerrarDescartavel(a);
  }
});
