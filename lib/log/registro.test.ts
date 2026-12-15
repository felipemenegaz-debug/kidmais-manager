import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import {
  CABECALHO_REQUISICAO,
  anotarEmpresa,
  comContexto,
  contextoAtual,
  ehIdDeRequisicao,
  gerarIdDeRequisicao,
  type ContextoDaRequisicao,
} from "./contexto.ts";
import { OMITIDO, camposSeguros, linhaDeLog, registrar } from "./registro.ts";

const ID_A = "0b5f2a4e-6c1d-4e8f-9a2b-3c4d5e6f7a8b";
const ID_B = "1c6a3b5f-7d2e-4f9a-8b3c-4d5e6f7a8b9c";
const EMPRESA_A = "aaaaaaaa-1111-4222-8333-444444444444";
const EMPRESA_B = "bbbbbbbb-1111-4222-8333-444444444444";
/** Pares declarados em lib/log/eventos.ts usados aqui: a linha lenta da 6b-1 e um evento só com `status`. */
const LENTA = ["[Kidmais requisição]", "lenta"] as const;
const SO_STATUS = ["[Asaas webhook]", "serviço respondeu"] as const;
const P = SO_STATUS.join(" ");
const ctx = (req: string, rota = "/api/x/[id]"): ContextoDaRequisicao => ({ req, rota, metodo: "GET" });

function jsonDaLinha(linha: string): Record<string, unknown> {
  return JSON.parse(linha.slice(linha.indexOf("{")));
}

test("logger: formato `<prefixo> <evento> {json}`; chaves do evento só no formato da finalidade", () => {
  const contexto: ContextoDaRequisicao = { ...ctx(ID_A), empresa: EMPRESA_A };
  const linha = linhaDeLog("[Kidmais requisição]", "lenta", { metodo: "GET", status: 200, ms: 1500 }, contexto);
  assert.equal(linha, `[Kidmais requisição] lenta {"req":"${ID_A}","rota":"/api/x/[id]","metodo":"GET","status":200,"ms":1500,"empresa":"${EMPRESA_A}"}`);
  assert.deepEqual(camposSeguros(...LENTA, { metodo: "PROPFIND", status: 200.5, ms: "1500" }), { metodo: OMITIDO, status: OMITIDO, ms: OMITIDO });
  assert.deepEqual(camposSeguros(...LENTA, { metodo: null, status: null, ms: null }),{ metodo: null, status: null, ms: null });
  // Contexto com req ou rota fora do formato: camposDoContexto continua validando, e eles não saem.
  const torto = { req: "11111111-1111-1111-1111-111111111111", rota: "/api/clientes/12345678901", metodo: "GET" } as ContextoDaRequisicao;
  assert.equal(linhaDeLog("[Kidmais teste]", "evento", {}, torto), '[Kidmais teste] evento {"empresa":null}');
});

test("logger r1: req, rota e empresa só do contexto; o evento não informa nem sobrescreve", () => {
  const tentativa = { rota: "/api/x/cliente-sintetico", req: ID_B, empresa: EMPRESA_B, status: 200 };
  const linhas: string[] = [];
  // Dentro do contexto aberto: os valores do contexto, nunca os do evento.
  comContexto(ctx(ID_A), () => {
    anotarEmpresa(EMPRESA_A);
    registrar(...SO_STATUS, tentativa, "aviso", (l) => linhas.push(l));
  });
  // Contexto explícito (o que lib/log/rota.ts passa na linha lenta), fora de qualquer fluxo aberto.
  linhas.push(linhaDeLog(...SO_STATUS, tentativa, { ...ctx(ID_A), empresa: EMPRESA_A }));
  for (const linha of linhas) {
    assert.equal(linha, `${P} {"req":"${ID_A}","rota":"/api/x/[id]","status":200,"empresa":"${EMPRESA_A}"}`);
    assert.ok(!linha.includes("cliente-sintetico") && !linha.includes(ID_B) && !linha.includes(EMPRESA_B), linha);
  }
  // Fora de contexto: os três não aparecem.
  assert.equal(linhaDeLog(...SO_STATUS, tentativa), `${P} {"status":200}`);
});

test("logger r1: chaves fora da lista fechada são descartadas (id de usuário, id de sessão em formato de código)", () => {
  // `codigo` existe na tabela, mas não está declarado neste evento: some como as demais.
  const linha = linhaDeLog(...SO_STATUS, { usuarioId: 37, sessao: "SESSAO_ABC123", sessionId: "A1B2C3D4", codigo: "FALHA_ENVIO_OTP", status: 500 });
  assert.equal(linha, `${P} {"status":500}`);
  for (const proibido of ["usuarioId", "37", "sessao", "SESSAO_ABC123", "sessionId", "A1B2C3D4", "codigo", "FALHA_ENVIO_OTP", OMITIDO]) {
    assert.ok(!linha.includes(proibido), `vazou ${proibido}: ${linha}`);
  }
});

test("logger: texto livre, e-mail, caminho concreto, query, objeto aninhado e lista não saem", () => {
  const sentinelas = {
    texto: "Falha ao enviar para Maria da Silva",
    email: "maria@exemplo.com.br",
    caminho: "/api/clientes/3f2a/contratos?token=segredo",
    query: "busca=Maria",
    aninhado: { email: "maria@exemplo.com.br", nivel: { senha: "x" } },
    lista: ["maria@exemplo.com.br"],
    cpf: "12345678901",
    codigoComDigitos: "ERRO_12345678",
    funcao: () => "maria@exemplo.com.br",
    simbolo: Symbol("maria"),
    grande: 10n,
    infinito: Infinity,
  };
  const linha = linhaDeLog("[Kidmais teste]", "evento", sentinelas);
  for (const proibido of ["Maria", "maria", "exemplo", "/api/clientes", "token", "segredo", "busca", "senha", "12345678"]) {
    assert.ok(!linha.includes(proibido), `vazou ${proibido}: ${linha}`);
  }
  assert.equal(linha, "[Kidmais teste] evento {}", "chaves fora da lista fechada nem aparecem");
  // Os mesmos valores nas chaves aceitas: cada uma rejeita o que não é da sua finalidade.
  for (const valor of Object.values(sentinelas)) {
    assert.deepEqual(camposSeguros(...LENTA, { metodo: valor, status: valor, ms: valor }), { metodo: OMITIDO, status: OMITIDO, ms: OMITIDO }, typeof valor);
  }
});

test("logger: só as chaves próprias da lista saem, na ordem fixa; herdadas e outras somem", () => {
  assert.deepEqual(camposSeguros(...LENTA, Object.create({ status: 500 })), {});
  const dados = camposSeguros(...LENTA, { ms: 12, total: 3, ativo: false, status: 201, metodo: "POST", "x-y": 1 });
  assert.deepEqual(Object.keys(dados), ["metodo", "status", "ms"]);
  assert.deepEqual(dados, { metodo: "POST", status: 201, ms: 12 });
});

test("logger: erro só pela forma segura (erroParaLog), nunca a mensagem", () => {
  const erro = Object.assign(new Error("duplicate key (email)=(maria@exemplo.com.br)"), { code: "23505", detail: "Key (email)=(maria@exemplo.com.br)" });
  const linha = linhaDeLog("[Kidmais IA]", "leitura do contrato falhou", { erro });
  assert.ok(!linha.includes("maria"), linha);
  assert.deepEqual((jsonDaLinha(linha).erro as Record<string, unknown>).codigo, "23505");
});

test("logger: prefixo e evento fora do formato viram marcadores fixos", () => {
  assert.equal(linhaDeLog("maria@exemplo.com.br", "Evento com Maiúscula", {}), "[Kidmais log] evento {}");
  assert.equal(linhaDeLog("[Kidmais requisição]", "lenta"), "[Kidmais requisição] lenta {}");
});

test("logger: nunca lança (getter hostil, Proxy, saída que lança)", () => {
  const hostil = new Proxy({}, { ownKeys() { throw new Error("maria"); } });
  assert.equal(linhaDeLog("[Kidmais teste]", "evento", hostil), "[Kidmais teste] evento {}");
  const getter = Object.defineProperty({}, "status", { enumerable: true, get() { throw new Error("maria@exemplo.com.br"); } });
  assert.equal(linhaDeLog(...SO_STATUS, getter), `${P} {"status":"${OMITIDO}"}`);
  assert.doesNotThrow(() => registrar("[Kidmais teste]", "evento", {}, "aviso", () => { throw new Error("saída quebrada"); }));
});

test("contexto: o logger acrescenta req, rota e empresa do contexto aberto (empresa null se não comprovada)", () => {
  const linhas: string[] = [];
  comContexto(ctx(ID_A), () => {
    registrar(...SO_STATUS, { status: 200 }, "aviso", (l) => linhas.push(l));
    anotarEmpresa(EMPRESA_A);
    registrar(...SO_STATUS, { status: 200 }, "aviso", (l) => linhas.push(l));
  });
  registrar(...SO_STATUS, { status: 200 }, "aviso", (l) => linhas.push(l));
  assert.deepEqual(linhas, [
    `${P} {"req":"${ID_A}","rota":"/api/x/[id]","status":200,"empresa":null}`,
    `${P} {"req":"${ID_A}","rota":"/api/x/[id]","status":200,"empresa":"${EMPRESA_A}"}`,
    `${P} {"status":200}`,
  ]);
});

test("contexto: atravessa await, timers e o equivalente do after() (snapshot), e anotarEmpresa fora do formato é ignorada", async () => {
  await comContexto(ctx(ID_A), async () => {
    await Promise.resolve();
    assert.equal(contextoAtual()?.req, ID_A);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(contextoAtual()?.req, ID_A);
    await new Promise((r) => setImmediate(r));
    anotarEmpresa("maria@exemplo.com.br");
    assert.equal(contextoAtual()?.empresa, undefined);
    anotarEmpresa(EMPRESA_A);
    // O after() do Next guarda um snapshot do AsyncLocalStorage e roda depois da resposta, fora do fluxo original.
    const depois = AsyncLocalStorage.snapshot();
    setTimeout(() => {}, 0);
    (globalThis as Record<string, unknown>).__depois6b1 = depois;
  });
  const depois = (globalThis as Record<string, unknown>).__depois6b1 as <R>(fn: () => R) => R;
  delete (globalThis as Record<string, unknown>).__depois6b1;
  assert.equal(contextoAtual(), undefined, "fora do fluxo, sem contexto");
  assert.equal(depois(() => contextoAtual()?.empresa), EMPRESA_A, "o snapshot leva o contexto e a empresa");
  anotarEmpresa(EMPRESA_A); // sem contexto: nada acontece, não lança
});

test("contexto: duas requisições simultâneas não se misturam", async () => {
  const linhas: string[] = [];
  const atender = (req: string, empresa: string, espera: number) =>
    comContexto(ctx(req), async () => {
      await new Promise((r) => setTimeout(r, espera));
      anotarEmpresa(empresa);
      await new Promise((r) => setTimeout(r, 15 - espera));
      registrar("[Kidmais teste]", "fim", {}, "aviso", (l) => linhas.push(l));
    });
  await Promise.all([atender(ID_A, EMPRESA_A, 10), atender(ID_B, EMPRESA_B, 2)]);
  const porReq = Object.fromEntries(linhas.map((l) => { const d = jsonDaLinha(l); return [d.req, d.empresa]; }));
  assert.deepEqual(porReq, { [ID_A]: EMPRESA_A, [ID_B]: EMPRESA_B });
});

test("contexto: uma instância por processo (Symbol.for no globalThis), compartilhada por cópias do módulo", async () => {
  const copia = await import(`./contexto.ts?copia=${Date.now()}`);
  comContexto(ctx(ID_A), () => assert.equal(copia.contextoAtual()?.req, ID_A));
  assert.ok((globalThis as Record<symbol, unknown>)[Symbol.for("kidmais.contextoDaRequisicao")] instanceof AsyncLocalStorage);
});

test("id da requisição: gerado no formato exato; o cabeçalho do proxy.ts é o mesmo nome", () => {
  const id = gerarIdDeRequisicao();
  assert.ok(ehIdDeRequisicao(id));
  for (const ruim of ["", "x", ID_A.toUpperCase(), ` ${ID_A}`, `${ID_A},${ID_B}`, "11111111-1111-1111-1111-111111111111"]) assert.ok(!ehIdDeRequisicao(ruim), ruim);
  const proxy = readFileSync("proxy.ts", "utf8");
  assert.ok(proxy.includes(`cabecalhos.set("${CABECALHO_REQUISICAO}", crypto.randomUUID());`), "proxy.ts põe o id no cabeçalho de pedido");
});

test("lib/log importa só node:async_hooks, lib/db/erro-seguro.ts e os vizinhos (caminho relativo com .ts, roda fora do Next)", () => {
  // 6c-1: lib/log/consulta-lenta.ts também usa node:crypto (hash do SQL) e o gancho de lib/db/observador-de-consulta.ts.
  const permitidos = new Set(["node:async_hooks", "node:crypto", "../db/erro-seguro.ts", "../db/observador-de-consulta.ts", "./contexto.ts", "./eventos.ts", "./registro.ts"]);
  for (const nome of readdirSync("lib/log").filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts"))) {
    const fonte = ts.createSourceFile(nome, readFileSync(`lib/log/${nome}`, "utf8"), ts.ScriptTarget.Latest, true);
    for (const st of fonte.statements) {
      if (!(ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) || !st.moduleSpecifier) continue;
      const especificador = (st.moduleSpecifier as ts.StringLiteral).text;
      assert.ok(permitidos.has(especificador), `lib/log/${nome} importa ${especificador}`);
    }
    assert.ok(!/\b(?:require|import)\s*\(/.test(readFileSync(`lib/log/${nome}`, "utf8")), `lib/log/${nome}: sem import dinâmico`);
  }
});
