import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { z } from "zod";
import * as errosDoServidor from "../http/erros-do-servidor.ts";
import * as rotaObservada from "../log/rota.ts";
import * as registroDoLog from "../log/registro.ts";

// 161: GET e POST do link do cliente são só da Gestão da empresa comprovada. A rota real é transpilada e roda com
// dependências falsas: nenhum banco, sessão ou serviço real é carregado.
const clienteId = "00000000-0000-4000-8000-000000000161";
const GESTAO = { papelAtual: "REPRESENTANTE_AUTORIZADO", empresaComprovada: "emp-1", usuarioId: "u-1" };
const OPERADOR = { papelAtual: "OPERADOR", empresaComprovada: "emp-1", usuarioId: "u-2" };
const SEGREDO = Buffer.alloc(32, 9);
const ACOES = ["GERAR", "MOSTRAR", "COPIAR_LINK", "COPIAR_MENSAGEM", "GERAR_NOVO"];
type Handler = (request: unknown, contexto: { params: Promise<{ id: string }> }) => Promise<Response>;
type Opcoes = { tenant?: typeof GESTAO; area?: boolean; chave?: boolean; segredo?: Buffer | null; falha?: Error };

function carregar(o: Opcoes = {}) {
  const tenant = o.tenant ?? GESTAO;
  const segredo = o.segredo === undefined ? SEGREDO : o.segredo;
  const chamadas: string[] = [];
  const argumentos: Record<string, unknown[]> = {};
  class AreaFamiliaError extends Error {
    readonly code: string; readonly httpStatus: number;
    constructor(code: string, mensagem: string, httpStatus: number) { super(mensagem); this.code = code; this.httpStatus = httpStatus; }
  }
  const servico = (nome: string) => async (...args: unknown[]) => {
    chamadas.push(nome); argumentos[nome] = args;
    if (o.falha) throw new AreaFamiliaError("CLIENTE_NAO_ENCONTRADO", "Cliente não encontrado.", 404);
    return { nome };
  };
  const dependencias: Record<string, unknown> = {
    zod: { z },
    "@/lib/area-familia/admin": { AreaFamiliaError },
    "@/lib/area-familia/http": { areaFamiliaLigada: () => o.area !== false, linkClienteLigado: () => o.chave !== false, segredoLinkArea: () => segredo },
    "@/lib/area-familia/link-cliente": { estadoLinkCliente: servico("estado"), executarAcaoLinkCliente: servico("acao") },
    "@/lib/area-familia/varias-festas": { repetirSeTravaOcupada: <T>(fn: () => Promise<T>) => { chamadas.push("repetir"); return fn(); } },
    "@/lib/http/api-response": {
      jsonNoStore: (corpo: unknown, init?: ResponseInit) => Response.json(corpo, init),
      apiErrorResponse: (erro: { httpStatus?: number }) => Response.json({ ok: false }, { status: erro.httpStatus ?? 500 }),
    },
    "@/lib/http/admin-crm-api": { exigirApiAdminCrmDisponivel: async () => { chamadas.push("sessao"); return { sessao: "sintetica" }; } },
    "@/lib/http/erros-do-servidor": errosDoServidor,
    "@/lib/log/rota": rotaObservada,
    "@/lib/log/registro": registroDoLog,
    "@/lib/saas/provar-tenant": {
      withTenantTransaction: async (_s: unknown, _e: unknown, fn: (tx: unknown, t: typeof GESTAO) => unknown) => fn({}, tenant),
      // Mesma regra de lib/saas/provar-tenant.ts (painel-rota.test.ts confere o texto da guarda real).
      exigirGestaoNoTenant: (t: typeof GESTAO, mensagem: string) => {
        chamadas.push("guarda");
        if (t.papelAtual !== "REPRESENTANTE_AUTORIZADO") throw Object.assign(new Error(mensagem), { httpStatus: 403 });
      },
    },
  };
  const exports: Record<string, unknown> = {};
  const codigo = ts.transpileModule(readFileSync(new URL("../../app/api/admin/clientes/[id]/area-familia/route.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("require", "exports", codigo)((nome: string) => {
    assert.ok(Object.hasOwn(dependencias, nome), `dependência inesperada: ${nome}`);
    return dependencias[nome];
  }, exports);
  return { GET: exports.GET as Handler, POST: exports.POST as Handler, chamadas, argumentos };
}
const contexto = (id = clienteId) => ({ params: Promise.resolve({ id }) });
const pedido = (corpo?: unknown) => ({
  nextUrl: new URL("https://app.exemplo.test/api/admin/clientes/x/area-familia"),
  json: async () => { if (corpo === undefined) throw new Error("sem corpo"); return corpo; },
});
async function emSilencio<T>(fn: () => Promise<T>) {
  const linhas: string[] = [];
  const originais = { error: console.error, warn: console.warn, log: console.log };
  for (const k of ["error", "warn", "log"] as const) console[k] = (...x: unknown[]) => { linhas.push(x.map(String).join(" ")); };
  try { return { valor: await fn(), linhas }; } finally { Object.assign(console, originais); }
}

test("GET: só a gestão lê o estado; a empresa vem do tenant comprovado", async () => {
  const operador = carregar({ tenant: OPERADOR });
  assert.equal((await operador.GET(pedido(), contexto())).status, 403);
  assert.deepEqual(operador.chamadas, ["sessao", "guarda"]);
  const gestao = carregar();
  assert.equal((await gestao.GET(pedido(), contexto())).status, 200);
  assert.deepEqual(gestao.chamadas, ["sessao", "guarda", "estado"]);
  assert.deepEqual(gestao.argumentos.estado.slice(1), [{ empresaId: "emp-1", usuarioId: "u-1" }, clienteId, { ligado: true, segredo: SEGREDO }]);
});

test("GET com a chave desligada ainda responde o estado (INDISPONIVEL vem do serviço); com a área desligada, 404", async () => {
  const semChave = carregar({ chave: false, segredo: null });
  assert.equal((await semChave.GET(pedido(), contexto())).status, 200);
  assert.deepEqual(semChave.argumentos.estado[3], { ligado: false, segredo: null });
  const semArea = carregar({ area: false });
  assert.equal((await semArea.GET(pedido(), contexto())).status, 404);
  assert.deepEqual(semArea.chamadas, []);
});

test("POST: operador recebe 403 em toda ação; gestão executa uma vez, com o segredo do servidor", async () => {
  for (const acao of ACOES) {
    const operador = carregar({ tenant: OPERADOR });
    assert.equal((await operador.POST(pedido({ acao }), contexto())).status, 403, acao);
    assert.deepEqual(operador.chamadas, ["sessao", "repetir", "guarda"], acao);
    const gestao = carregar();
    assert.equal((await gestao.POST(pedido({ acao }), contexto())).status, 200, acao);
    assert.deepEqual(gestao.chamadas, ["sessao", "repetir", "guarda", "acao"], acao);
    assert.deepEqual(gestao.argumentos.acao.slice(1), [{ empresaId: "emp-1", usuarioId: "u-1" }, clienteId, acao, SEGREDO], acao);
  }
});

test("POST: chave ou área desligada é 404; corpo ou id inválido é 400; nada chega ao serviço", async () => {
  for (const o of [{ chave: false }, { area: false }]) {
    const r = carregar(o);
    assert.equal((await r.POST(pedido({ acao: "GERAR" }), contexto())).status, 404);
    assert.deepEqual(r.chamadas, []);
  }
  for (const corpo of [undefined, null, {}, { acao: "REVOGAR" }, { acao: "GERAR", empresaId: "emp-2" }]) {
    const r = carregar();
    assert.equal((await r.POST(pedido(corpo), contexto())).status, 400, JSON.stringify(corpo));
    assert.deepEqual(r.chamadas, ["sessao"]);
  }
  assert.equal((await carregar().POST(pedido({ acao: "GERAR" }), contexto("nao-uuid"))).status, 400);
  assert.equal((await carregar().GET(pedido(), contexto("nao-uuid"))).status, 400);
});

test("POST sem o segredo: 503 com código fixo e o serviço nem é chamado", async () => {
  const r = carregar({ segredo: null });
  const { valor: resposta } = await emSilencio(() => r.POST(pedido({ acao: "MOSTRAR" }), contexto()));
  assert.equal(resposta.status, 503);
  assert.equal((await resposta.json()).codigo, "CONFIGURACAO_INDISPONIVEL");
  assert.deepEqual(r.chamadas, ["sessao"]);
});

test("cliente de outro buffet: o 404 do serviço chega como 404, sem dizer mais", async () => {
  const r = carregar({ falha: new Error("x") });
  const { valor: resposta, linhas } = await emSilencio(() => r.POST(pedido({ acao: "GERAR" }), contexto()));
  assert.equal(resposta.status, 404);
  assert.deepEqual(await resposta.json(), { ok: false, erro: "Cliente não encontrado.", codigo: "CLIENTE_NAO_ENCONTRADO" });
  assert.ok(!linhas.join("\n").includes(SEGREDO.toString("base64")), "o segredo nunca vai ao log");
});
