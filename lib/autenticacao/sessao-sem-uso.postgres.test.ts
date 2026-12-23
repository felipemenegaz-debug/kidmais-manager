import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { NextRequest } from "next/server.js";
import type { Client } from "pg";
import { carregarModulo } from "../acessos/teste-carregador.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import * as postgres from "../db/postgres.ts";

/**
 * Saída por falta de uso (22/12/2026) no PostgreSQL DESCARTÁVEL: a rota real de leitura da sessão, com a guarda, a
 * consulta e o relógio do banco reais. Nada simula o vencimento: a sessão começa a poucos segundos dos 30 minutos e o
 * teste espera passar.
 */
const ligado = process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ORIGEM = "http://localhost:3000";
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Sessao = { id: string; token: string; csrf: string };

async function sessaoComAtividadeHa(c: Client, intervalo: string): Promise<Sessao> {
  const token = randomBytes(32).toString("base64url"), csrf = randomBytes(32).toString("base64url");
  const usuario = (await c.query<{ id: string }>(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo, senha_alterada_em)
    VALUES ($1, 'Pessoa sem uso', $2, 'ADMINISTRATIVO', true, clock_timestamp() - interval '3 hours') RETURNING id`,
  [`sem-uso-${randomUUID()}@example.test`, `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`])).rows[0].id;
  const { id } = (await c.query<{ id: string }>(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, criado_em, autenticado_em, ultima_atividade_em, expira_em)
    VALUES ($1::uuid, $2, $3, clock_timestamp() - interval '2 hours', clock_timestamp() - interval '2 hours', clock_timestamp() - $4::interval, clock_timestamp() + interval '6 hours') RETURNING id`,
  [usuario, hash(token), hash(csrf), intervalo])).rows[0];
  return { id, token, csrf };
}

test("sessão perto dos 30 minutos: leitura marcada não a renova; leitura comum renova", { skip: !ligado, timeout: 120_000 }, async (t) => {
  const c = await conectarDescartavel();
  const g = globalThis as { __kidmaisPgPool?: unknown };
  const poolAnterior = g.__kidmaisPgPool, origemAnterior = process.env.ADMIN_AUTH_ORIGIN;
  g.__kidmaisPgPool = { query: (sql: string, valores?: unknown[]) => c.query(sql, valores), connect: async () => { throw new Error("sem transação neste teste"); } };
  delete process.env.ADMIN_AUTH_ORIGIN;
  try {
    const rota = carregarModulo("app/api/admin/autenticacao/route.ts", { "db/postgres": postgres }) as { GET: (r: NextRequest) => Promise<Response> };
    const ler = async (s: Sessao, marca: boolean, method = "GET") => {
      const r = await rota.GET(new NextRequest(`${ORIGEM}/api/admin/autenticacao`, { method, headers: { host: "localhost:3000", cookie: `kidmais_admin_dev=${s.token}; kidmais_admin_csrf_dev=${s.csrf}`, ...(marca ? { "x-kidmais-sem-uso": "1" } : {}) } }));
      const corpo = await r.json() as { ok: boolean; data: { usuarioId: string | null } };
      assert.deepEqual([r.status, corpo.ok], [200, true], JSON.stringify(corpo));
      return corpo.data.usuarioId !== null;
    };
    const atividade = async (s: Sessao) => (await c.query<{ em: string }>("SELECT ultima_atividade_em::text AS em FROM sessoes_administrativas WHERE id = $1::uuid", [s.id])).rows[0].em;
    const parada = async (s: Sessao) => (await c.query<{ seg: number }>("SELECT extract(epoch FROM clock_timestamp() - ultima_atividade_em)::float8 AS seg FROM sessoes_administrativas WHERE id = $1::uuid", [s.id])).rows[0].seg;

    await t.test("só leituras marcadas: vence, e nenhuma muda a hora", async () => {
      const s = await sessaoComAtividadeHa(c, "29 minutes 55 seconds");
      const antes = await atividade(s);
      let aceitas = 0, recusou = false;
      for (let i = 0; i < 60 && !recusou; i++) {
        if (await ler(s, true, i % 2 ? "HEAD" : "GET")) aceitas++; else recusou = true;
        assert.equal(await atividade(s), antes);
        if (!recusou) await dormir(250);
      }
      assert.ok(aceitas >= 1, "a sessão ainda valia no começo");
      assert.ok(recusou, "a sessão venceu com as leituras marcadas");
      assert.ok(await parada(s) >= 1800);
      assert.equal(await ler(s, false), false, "vencida, a leitura comum também é recusada");
      assert.equal(await atividade(s), antes);
    });

    await t.test("leitura comum: renova e continua aceita depois do limite antigo", async () => {
      const s = await sessaoComAtividadeHa(c, "29 minutes 55 seconds");
      assert.equal(await ler(s, true), true);
      assert.equal(await ler(s, false), true);
      assert.ok(await parada(s) < 60);
      await dormir(6_000);
      assert.equal(await ler(s, true), true);
    });

    await t.test("vencida ou revogada: marcada é recusada como a comum", async () => {
      const vencida = await sessaoComAtividadeHa(c, "31 minutes"), revogada = await sessaoComAtividadeHa(c, "1 minute");
      await c.query("UPDATE sessoes_administrativas SET revogado_em = clock_timestamp() WHERE id = $1::uuid", [revogada.id]);
      for (const s of [vencida, revogada]) for (const marca of [true, false]) assert.equal(await ler(s, marca), false);
    });
  } finally {
    g.__kidmaisPgPool = poolAnterior;
    if (origemAnterior === undefined) delete process.env.ADMIN_AUTH_ORIGIN; else process.env.ADMIN_AUTH_ORIGIN = origemAnterior;
    await encerrarDescartavel(c);
  }
});
