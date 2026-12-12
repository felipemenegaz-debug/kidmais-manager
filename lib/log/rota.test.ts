import assert from "node:assert/strict";
import test from "node:test";
import { CABECALHO_REQUISICAO, anotarEmpresa, contextoAtual, ehIdDeRequisicao } from "./contexto.ts";
import { LIMIAR_LENTA_MS, rota } from "./rota.ts";

const ID = "0b5f2a4e-6c1d-4e8f-9a2b-3c4d5e6f7a8b";
const EMPRESA = "aaaaaaaa-1111-4222-8333-444444444444";

function pedido(cabecalhos: Record<string, string> = {}, metodo = "GET") {
  return new Request("https://exemplo.test/api/x/123?token=segredo", { method: metodo, headers: cabecalhos });
}

/** Relógio controlado: devolve os valores na ordem (início, fim). */
function relogio(...valores: number[]) {
  let i = 0;
  return () => valores[Math.min(i++, valores.length - 1)];
}

test("rota: mesmos argumentos (inclusive o segundo, com params), mesmo this e a MESMA promessa e resposta", async () => {
  const resposta = new Response("ok", { status: 201 });
  const segundo = { params: Promise.resolve({ id: "123" }) };
  let recebidos: unknown[] = [];
  const thisRecebidos: unknown[] = [];
  let promessaDoHandler: Promise<Response> | undefined;
  const handler = function (this: unknown, ...args: unknown[]) {
    recebidos = args;
    thisRecebidos.push(this);
    promessaDoHandler = Promise.resolve(resposta);
    return promessaDoHandler;
  };
  const GET = rota("/api/x/[id]", handler as (req: Request, ctx: typeof segundo) => Promise<Response>, { saida: () => {} });
  const req = pedido();
  const alvo = { marca: 1 };
  const devolvida = GET.call(alvo, req, segundo);
  assert.equal(devolvida, promessaDoHandler, "a mesma promessa do handler");
  assert.equal(await devolvida, resposta, "a mesma resposta (identidade)");
  assert.equal(recebidos.length, 2);
  assert.equal(recebidos[0], req);
  assert.equal(recebidos[1], segundo);
  assert.deepEqual(thisRecebidos.length, 1);
  assert.equal(thisRecebidos[0], alvo);
});

test("rota: handler síncrono devolve o mesmo valor; erro síncrono e rejeição são os MESMOS", async () => {
  const resposta = new Response(null, { status: 204 });
  assert.equal(rota<(req: Request) => unknown>("/api/s", () => resposta, { saida: () => {} })(pedido()), resposta);
  const erro = new Error("falha");
  assert.throws(() => rota<(req: Request) => unknown>("/api/s", () => { throw erro; }, { saida: () => {} })(pedido()), (e) => e === erro);
  const rejeicao = rota<(req: Request) => Promise<unknown>>("/api/s", async () => { throw erro; }, { saida: () => {} })(pedido());
  await assert.rejects(rejeicao, (e) => e === erro);
  const valorEstranho = { não: "é erro" };
  await assert.rejects(rota<(req: Request) => Promise<unknown>>("/api/s", () => Promise.reject(valorEstranho), { saida: () => {} })(pedido()), (e) => e === valorEstranho);
});

test("rota: contexto com o id do cabeçalho só no formato exato; senão id novo; método e modelo literal", async () => {
  const vistos: Array<ReturnType<typeof contextoAtual>> = [];
  const GET = rota<(req: Request) => Promise<unknown>>("/api/x/[id]", async () => { vistos.push(contextoAtual() && { ...contextoAtual()! }); return new Response(); });
  await GET(pedido({ [CABECALHO_REQUISICAO]: ID }));
  await GET(pedido({ [CABECALHO_REQUISICAO]: "maria@exemplo.com.br" }, "POST"));
  await GET(pedido({ [CABECALHO_REQUISICAO]: ID.toUpperCase() }));
  assert.deepEqual(vistos[0], { req: ID, rota: "/api/x/[id]", metodo: "GET" });
  assert.ok(ehIdDeRequisicao(vistos[1]?.req) && vistos[1]?.req !== ID);
  assert.equal(vistos[1]?.metodo, "POST");
  assert.ok(ehIdDeRequisicao(vistos[2]?.req) && vistos[2]?.req !== ID.toUpperCase().toLowerCase());
  assert.equal(contextoAtual(), undefined, "o contexto não vaza para fora");
});

test("rota: requisição lenta gera UMA linha com {req, rota, metodo, status, ms, empresa}; normal não gera", async () => {
  const linhas: string[] = [];
  const saida = (l: string) => linhas.push(l);
  const lenta = rota<(req: Request) => Promise<unknown>>("/api/x/[id]", async () => { anotarEmpresa(EMPRESA); return new Response(null, { status: 202 }); }, { relogio: relogio(100, 100 + LIMIAR_LENTA_MS + 234.4), saida });
  await lenta(pedido({ [CABECALHO_REQUISICAO]: ID }));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(linhas, [`[Kidmais requisição] lenta {"req":"${ID}","rota":"/api/x/[id]","metodo":"GET","status":202,"ms":1234,"empresa":"${EMPRESA}"}`]);

  linhas.length = 0;
  const normal = rota<(req: Request) => Promise<unknown>>("/api/x/[id]", async () => new Response(), { relogio: relogio(0, LIMIAR_LENTA_MS - 1), saida });
  await normal(pedido());
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(linhas, [], "abaixo do limiar, nenhuma linha");

  // No limiar exato, sem empresa, e com erro: status null.
  const comErro = rota<(req: Request) => Promise<unknown>>("/api/x/[id]", async () => { throw new Error("maria@exemplo.com.br"); }, { relogio: relogio(0, LIMIAR_LENTA_MS), saida });
  await assert.rejects(comErro(pedido({ [CABECALHO_REQUISICAO]: ID }, "DELETE")));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(linhas, [`[Kidmais requisição] lenta {"req":"${ID}","rota":"/api/x/[id]","metodo":"DELETE","status":null,"ms":1000,"empresa":null}`]);
  const linhaComErro = String(linhas[0]);
  assert.ok(!linhaComErro.includes("maria") && !linhaComErro.includes("token") && !linhaComErro.includes("123"));
});

test("rota r1: o limiar compara a duração bruta (999,6 ms sem linha; 1.000 ms com linha), só o JSON arredonda", async () => {
  const linhas: string[] = [];
  const com = (fim: number) => rota<(req: Request) => Promise<unknown>>("/api/x/[id]", async () => new Response(), { relogio: relogio(0, fim), saida: (l) => linhas.push(l) });
  await com(999.6)(pedido({ [CABECALHO_REQUISICAO]: ID }));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(linhas, [], "999,6 ms não chega ao limiar (antes arredondava para 1000 e emitia)");
  await com(1000)(pedido({ [CABECALHO_REQUISICAO]: ID }));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(linhas, [`[Kidmais requisição] lenta {"req":"${ID}","rota":"/api/x/[id]","metodo":"GET","status":200,"ms":1000,"empresa":null}`]);
  linhas.length = 0;
  await com(1000.4)(pedido({ [CABECALHO_REQUISICAO]: ID }));
  await new Promise((r) => setImmediate(r));
  const linhaArredondada = String(linhas[0]);
  assert.equal(JSON.parse(linhaArredondada.slice(linhaArredondada.indexOf("{"))).ms, 1000, "o JSON leva o inteiro arredondado");
});

test("rota: falha do log nunca derruba a rota (saída, relógio e cabeçalhos que lançam)", async () => {
  const resposta = new Response();
  const quebrada = rota<(req: Request) => Promise<unknown>>("/api/x", async () => resposta, { relogio: relogio(0, 5000), saida: () => { throw new Error("saída quebrada"); } });
  assert.equal(await quebrada(pedido()), resposta);
  const relogioQuebrado = rota<(req: Request) => Promise<unknown>>("/api/x", async () => resposta, { relogio: () => { throw new Error("relógio"); }, saida: () => {} });
  assert.equal(await relogioQuebrado(pedido()), resposta);
  const hostil = { get headers() { throw new Error("cabeçalhos"); }, get method() { throw new Error("método"); } };
  assert.equal(await rota<(req: Request) => Promise<unknown>>("/api/x", async () => resposta, { saida: () => {} })(hostil as unknown as Request), resposta);
  assert.equal(await rota<(req: Request) => Promise<unknown>>("/api/x", async () => resposta, { saida: () => {} })(undefined as unknown as Request), resposta);
});

test("rota: handler chamando outro do mesmo arquivo passa direto, sem contexto nem linha novos", async () => {
  const linhas: string[] = [];
  const GET = rota<(req: Request) => Promise<unknown>>("/api/x", async () => contextoAtual()?.req, { relogio: relogio(0, 9999), saida: (l) => linhas.push(l) });
  const HEAD = rota("/api/x", async (req: Request) => GET(req), { relogio: relogio(0, 9999), saida: (l) => linhas.push(l) });
  assert.equal(await HEAD(pedido({ [CABECALHO_REQUISICAO]: ID })), ID);
  await new Promise((r) => setImmediate(r));
  assert.equal(linhas.length, 1, "só a linha do de fora");
});

test("rota: modelo fora do formato não vaza para a linha", async () => {
  const linhas: string[] = [];
  await rota<(req: Request) => Promise<unknown>>("/api/clientes/12345678901?x=maria", async () => new Response(), { relogio: relogio(0, 2000), saida: (l) => linhas.push(l) })(pedido());
  await new Promise((r) => setImmediate(r));
  assert.equal(linhas.length, 1);
  assert.ok(!linhas[0].includes("12345678901") && !linhas[0].includes("maria"), linhas[0]);
});
