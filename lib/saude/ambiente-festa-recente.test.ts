import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import sharp from "sharp";
import { carregarModulo } from "../acessos/teste-carregador.ts";
import * as postgres from "../db/postgres.ts";
import { assinaturaEstruturaFestaAtual, estruturaFesta016Sql } from "../festas/estrutura-016.ts";
import { estruturaFesta019Sql } from "../festas/estrutura-019.ts";
import { VALIDADE_CONFERENCIA_MS } from "./conferencia-recente.ts";

/**
 * As rotas reais do health, da miniatura e da biblioteca de convites, sem banco: `db()` de lib/db/postgres.ts sobre um
 * pool falso no lugar do global (nunca DATABASE_URL), que conta as conferências da estrutura. Cada rota é carregada com
 * a própria cópia dos módulos, como nos pacotes separados do Next. Dublados: OTP, sessão e os serviços da biblioteca.
 */
const CHAVE = Symbol.for("kidmais.saude.ambiente-festa-recente");
type Global = typeof globalThis & { __kidmaisPgPool?: unknown; [CHAVE]?: unknown };
type Rota = Record<"GET" | "POST", (r?: unknown) => Promise<Response>>;

async function montar(t: TestContext) {
  const g = globalThis as Global;
  const antes = { pool: g.__kidmaisPgPool, recente: g[CHAVE], convites: process.env.CONVITES_ENABLED };
  t.after(() => {
    g.__kidmaisPgPool = antes.pool;
    g[CHAVE] = antes.recente;
    if (antes.convites === undefined) delete process.env.CONVITES_ENABLED; else process.env.CONVITES_ENABLED = antes.convites;
  });
  // Processo novo: nenhum sucesso guardado.
  delete g[CHAVE];
  process.env.CONVITES_ENABLED = "true";

  const estado = { assinatura: assinaturaEstruturaFestaAtual as string, adiantado: 0 };
  let passos: string[] = [];
  g.__kidmaisPgPool = {
    async query(sql: string) {
      if (sql === "SELECT 1 AS ok") return { rows: [{ ok: 1 }], rowCount: 1 };
      if (sql === estruturaFesta016Sql) { passos.push("conferência"); return { rows: [{ assinatura: estado.assinatura }], rowCount: 1 }; }
      if (sql === estruturaFesta019Sql) return { rows: [{ valida: true }], rowCount: 1 };
      throw new Error(`consulta inesperada: ${sql.slice(0, 60)}`);
    },
  };
  const relogioReal = performance.now.bind(performance);
  t.mock.method(performance, "now", () => relogioReal() + estado.adiantado);
  t.mock.method(console, "error", () => undefined);

  const png = await sharp({ create: { width: 2, height: 3, channels: 3, background: "#fff" } }).png().toBuffer();
  const dubles = {
    "lib/db/postgres": postgres,
    "lib/identidade/delivery": { validarConfiguracaoOtpAmbiente: () => ({ provider: "whatsapp_cloud", status: "ready" }) },
    "lib/http/admin-crm-api": { exigirApiAdminCrmDisponivel: async () => { passos.push("sessão"); return { usuario_id: "u" }; } },
    "lib/convites/biblioteca": {
      miniaturaConvite: async () => png,
      listarConvites: async () => ({ itens: [] }),
      listarFestasParaConvite: async () => [],
      operarBiblioteca: async () => ({ id: "c" }),
    },
    "lib/convites/service": { habilitado: () => undefined, limitarHttp: async () => undefined },
  };
  const carregar = (arquivo: string) => carregarModulo(arquivo, dubles) as unknown as Rota;
  const health = carregar("app/api/health/route.ts");
  const miniatura = carregar("app/api/admin/convites/miniatura/route.ts");
  const biblioteca = carregar("app/api/admin/convites/biblioteca/route.ts");
  const pedido = (caminho: string, corpo?: unknown) => {
    const url = `http://localhost${caminho}`;
    const r = new Request(url, corpo === undefined ? {} : { method: "POST", body: JSON.stringify(corpo), headers: { "content-type": "application/json" } });
    return Object.assign(r, { nextUrl: new URL(url) });
  };
  const chamar = async (fn: () => Promise<Response>) => {
    passos = [];
    const r = await fn();
    const corpo = r.headers.get("content-type")?.startsWith("application/json") ? await r.json() as Record<string, unknown> : null;
    return { status: r.status, passos, corpo, cache: r.headers.get("cache-control") };
  };
  const rotas = {
    health: () => chamar(() => health.GET()),
    miniatura: () => chamar(() => miniatura.GET(pedido("/api/admin/convites/miniatura?conviteId=c"))),
    biblioteca: () => chamar(() => biblioteca.GET(pedido("/api/admin/convites/biblioteca"))),
    postar: () => chamar(() => biblioteca.POST(pedido("/api/admin/convites/biblioteca", { acao: "criar" }))),
  };
  return { estado, rotas };
}

/** Recusa de cada rota, igual à de antes do sucesso guardado: `responder` dos convites dá 500 a este erro; o health, 503. */
const RECUSA_CONVITES = { status: 500, corpo: { ok: false, erro: "Não foi possível concluir. Tente novamente mais tarde." } };
const RECUSA = {
  health: { status: 503, corpo: { ok: false, status: "unavailable" } },
  miniatura: RECUSA_CONVITES,
  biblioteca: RECUSA_CONVITES,
};

/** Passos esperados: a conferência (quando há) vem antes da sessão, e o health não tem sessão. */
const passosDe = (nome: string, confere: boolean) => [...(confere ? ["conferência"] : []), ...(nome === "health" ? [] : ["sessão"])];

for (const primeira of ["health", "miniatura", "biblioteca"] as const) {
  test(`sucesso conferido por ${primeira} serve às três leituras até vencer`, async (t) => {
    const { estado, rotas } = await montar(t);
    const conferir = async (nome: typeof primeira, confere: boolean, momento: string) => {
      const r = await rotas[nome]();
      assert.equal(r.status, 200, `${nome}, ${momento}`);
      assert.equal(r.cache, "no-store");
      assert.deepEqual(r.passos, passosDe(nome, confere), `${nome}, ${momento}`);
    };
    await conferir(primeira, true, "primeira chamada");
    for (const nome of ["health", "miniatura", "biblioteca"] as const) await conferir(nome, false, "dentro do prazo");
    estado.adiantado = VALIDADE_CONFERENCIA_MS;
    await conferir(primeira, true, "vencido");
    for (const nome of ["health", "miniatura", "biblioteca"] as const) await conferir(nome, false, "renovado");
  });
}

test("estrutura errada recusa nas três leituras, antes da sessão, e não é guardada", async (t) => {
  const { estado, rotas } = await montar(t);
  estado.assinatura = "incompleta";
  for (let i = 0; i < 2; i++) {
    for (const nome of ["health", "miniatura", "biblioteca"] as const) {
      const r = await rotas[nome]();
      assert.deepEqual(r.passos, ["conferência"], `${nome}: confere de novo e para antes da sessão`);
      assert.deepEqual({ status: r.status, corpo: r.corpo }, RECUSA[nome], nome);
      assert.equal(r.cache, "no-store");
    }
  }
  estado.assinatura = assinaturaEstruturaFestaAtual;
  assert.deepEqual((await rotas.miniatura()).passos, ["conferência", "sessão"], "estrutura de volta, sem esperar prazo");
});

test("POST da biblioteca confere sempre, mesmo com sucesso guardado, e recusa na hora", async (t) => {
  const { estado, rotas } = await montar(t);
  await rotas.health();
  for (let i = 0; i < 2; i++) {
    const r = await rotas.postar();
    assert.equal(r.status, 200);
    assert.deepEqual(r.passos, ["conferência", "sessão"]);
  }
  estado.assinatura = "incompleta";
  assert.deepEqual((await rotas.biblioteca()).passos, ["sessão"], "a leitura usa o guardado");
  const recusado = await rotas.postar();
  assert.deepEqual(recusado.passos, ["conferência"]);
  assert.deepEqual({ status: recusado.status, corpo: recusado.corpo }, RECUSA_CONVITES);
});
