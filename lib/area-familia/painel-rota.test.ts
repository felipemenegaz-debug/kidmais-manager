import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { z } from "zod";
import * as errosDoServidor from "../http/erros-do-servidor.ts";
// Observabilidade 6b-1: a rota importa o invólucro rota(); o teste usa o módulo real (transparente).
import * as rotaObservada from "../log/rota.ts";
// Observabilidade 6b-2b: as linhas de erro do piloto passam pelo logger real (tabela de eventos).
import * as registroDoLog from "../log/registro.ts";

// AF-R3: o painel "Acesso da família" (GET e POST) é só da Gestão da empresa comprovada. A rota real é transpilada e
// roda com dependências falsas: nenhum banco, sessão ou serviço real é carregado.

const festaId = "00000000-0000-4000-8000-000000000123";
const GESTAO = { papelAtual: "REPRESENTANTE_AUTORIZADO", empresaComprovada: "emp-1", usuarioId: "u-1" };
const OPERADOR = { papelAtual: "OPERADOR", empresaComprovada: "emp-1", usuarioId: "u-2" };
type Handler = (request: unknown, contexto: { params: Promise<{ festaId: string }> }) => Promise<Response>;

function carregarRota(tenant: typeof GESTAO, o: { segredo?: Buffer | null; com161?: boolean } = {}) {
  const chamadas: string[] = [];
  const repeticoes = { n: 0 };
  class AreaFamiliaError extends Error {}
  const argumentos: Record<string, unknown[]> = {};
  const servico = (nome: string, resultado: unknown = { nome }) => async (...args: unknown[]) => { chamadas.push(nome); argumentos[nome] = args; return resultado; };
  const dependencias: Record<string, unknown> = {
    zod: { z },
    "@/lib/area-familia/admin": {
      AreaFamiliaError,
      resumoAreaFamilia: servico("resumo"),
      gerarLinkArea: servico("gerarLink"),
      desconectarTodos: servico("desconectar"),
      cadastrarSegundo: servico("cadastrar"),
      removerSegundo: servico("remover"),
    },
    // A rota repete "Desconectar todos" e "Gerar link" se a trava estiver ocupada (156 e 161); aqui só conta e executa uma vez.
    "@/lib/area-familia/varias-festas": { repetirSeTravaOcupada: <T>(fn: () => Promise<T>) => { repeticoes.n++; return fn(); } },
    "@/lib/area-familia/http": { areaFamiliaLigada: () => true, pepperIdentidade: () => "p".repeat(32), segredoLinkEmUso: () => o.segredo ?? null },
    "@/lib/area-familia/link-cliente": {
      gerarLinkPelaFesta: servico("linkDoCliente", o.com161 === false ? null : { caminho: "/sintetico", expiraEm: "2027-01-01" }),
      mostrarLinkDoSegundo: servico("mostrarSegundo"),
    },
    "@/lib/http/api-response": {
      jsonNoStore: (corpo: unknown, init?: ResponseInit) => Response.json(corpo, init),
      apiErrorResponse: (erro: { httpStatus?: number }) => Response.json({ ok: false }, { status: erro.httpStatus ?? 500 }),
    },
    "@/lib/http/admin-crm-api": { exigirApiAdminCrmDisponivel: async () => ({ sessao: "sintetica" }) },
    "@/lib/http/erros-do-servidor": errosDoServidor,
    "@/lib/saas/provar-tenant": {
      withTenantTransaction: async (_s: unknown, _e: unknown, fn: (tx: unknown, t: typeof GESTAO) => unknown) => fn({}, tenant),
      // Mesma regra de lib/saas/provar-tenant.ts (conferida abaixo pelo texto da guarda real).
      exigirGestaoNoTenant: (t: typeof GESTAO, mensagem: string) => {
        chamadas.push("guarda");
        if (t.papelAtual !== "REPRESENTANTE_AUTORIZADO") throw Object.assign(new Error(mensagem), { httpStatus: 403 });
      },
    },
  };
  const exports: Record<string, unknown> = {};
  const codigo = ts.transpileModule(readFileSync(new URL("../../app/api/admin/festas/[festaId]/area-familia/route.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("require", "exports", codigo)((nome: string) => {
    if (nome === '@/lib/log/rota') return rotaObservada; if (nome === '@/lib/log/registro') return registroDoLog; assert.ok(Object.hasOwn(dependencias, nome), `dependência inesperada: ${nome}`);
    return dependencias[nome];
  }, exports);
  return { GET: exports.GET as Handler, POST: exports.POST as Handler, chamadas, argumentos, repeticoes };
}

const contexto = () => ({ params: Promise.resolve({ festaId }) });
const pedidoGet = () => ({ nextUrl: new URL(`https://app.exemplo.test/api/admin/festas/${festaId}/area-familia`) });
const pedidoPost = (corpo: unknown) => ({ json: async () => corpo });

test("GET do painel: operador recebe 403 e o resumo nem é lido", async () => {
  const rota = carregarRota(OPERADOR);
  const resposta = await rota.GET(pedidoGet(), contexto());
  assert.equal(resposta.status, 403);
  assert.deepEqual(rota.chamadas, ["guarda"]);
});

test("GET do painel: gestão passa pela guarda antes do resumo", async () => {
  const rota = carregarRota(GESTAO);
  const resposta = await rota.GET(pedidoGet(), contexto());
  assert.equal(resposta.status, 200);
  assert.deepEqual(rota.chamadas, ["guarda", "resumo"]);
});

test("POST do painel: operador recebe 403 em toda ação; gestão executa", async () => {
  const acoes = [
    { acao: "GERAR_LINK", papel: "CONTRATANTE" },
    { acao: "DESCONECTAR_TODOS" },
    { acao: "CADASTRAR_SEGUNDO", nome: "Maria Teste", whatsapp: "11988887777" },
    { acao: "REMOVER_SEGUNDO", pessoaId: festaId },
  ];
  for (const corpo of acoes) {
    const operador = carregarRota(OPERADOR);
    assert.equal((await operador.POST(pedidoPost(corpo), contexto())).status, 403, corpo.acao);
    assert.deepEqual(operador.chamadas, ["guarda"], corpo.acao);
    const gestao = carregarRota(GESTAO);
    assert.equal((await gestao.POST(pedidoPost(corpo), contexto())).status, 200, corpo.acao);
    assert.equal(gestao.chamadas[0], "guarda", corpo.acao);
    assert.equal(gestao.chamadas.length, 2, corpo.acao);
    assert.equal(gestao.repeticoes.n, ["GERAR_LINK", "DESCONECTAR_TODOS"].includes(corpo.acao) ? 1 : 0, `${corpo.acao}: repete se a trava estiver ocupada`);
  }
});

test("161 desligada: gerar link segue o caminho de antes e mostrar o do segundo responde indisponível, sem tocar no banco", async () => {
  const gerar = carregarRota(GESTAO);
  assert.equal((await gerar.POST(pedidoPost({ acao: "GERAR_LINK", papel: "CONTRATANTE" }), contexto())).status, 200);
  assert.deepEqual(gerar.chamadas, ["guarda", "gerarLink"]);
  assert.equal(gerar.argumentos.gerarLink[4], null, "sem segredo: token aleatório");
  const mostrar = carregarRota(GESTAO);
  const r = await mostrar.POST(pedidoPost({ acao: "MOSTRAR_LINK_SEGUNDO", motivo: "MOSTRAR" }), contexto());
  assert.equal(r.status, 503);
  assert.equal((await r.json()).codigo, "LINK_CLIENTE_INDISPONIVEL");
  assert.deepEqual(mostrar.chamadas, []);
});

test("161 ligada: o contratante recebe o link do cliente; o segundo, o da festa; mostrar é só da gestão", async () => {
  const segredo = Buffer.alloc(32, 7);
  const contratante = carregarRota(GESTAO, { segredo });
  assert.equal((await contratante.POST(pedidoPost({ acao: "GERAR_LINK", papel: "CONTRATANTE" }), contexto())).status, 200);
  assert.deepEqual(contratante.chamadas, ["guarda", "linkDoCliente"]);
  // Chave ligada e banco ainda sem a 161: volta ao link da festa.
  const semBanco = carregarRota(GESTAO, { segredo, com161: false });
  assert.equal((await semBanco.POST(pedidoPost({ acao: "GERAR_LINK", papel: "CONTRATANTE" }), contexto())).status, 200);
  assert.deepEqual(semBanco.chamadas, ["guarda", "linkDoCliente", "gerarLink"]);
  const segundo = carregarRota(GESTAO, { segredo });
  assert.equal((await segundo.POST(pedidoPost({ acao: "GERAR_LINK", papel: "SEGUNDO_RESPONSAVEL" }), contexto())).status, 200);
  assert.deepEqual(segundo.chamadas, ["guarda", "gerarLink"]);
  assert.equal(segundo.argumentos.gerarLink[4], segredo);
  const corpo = { acao: "MOSTRAR_LINK_SEGUNDO", motivo: "COPIAR_LINK" };
  const mostrar = carregarRota(GESTAO, { segredo });
  assert.equal((await mostrar.POST(pedidoPost(corpo), contexto())).status, 200);
  assert.deepEqual(mostrar.chamadas, ["guarda", "mostrarSegundo"]);
  const operador = carregarRota(OPERADOR, { segredo });
  assert.equal((await operador.POST(pedidoPost(corpo), contexto())).status, 403);
  assert.deepEqual(operador.chamadas, ["guarda"]);
  // Motivo fora da lista: recusado pelo schema, antes da guarda e do serviço.
  const invalido = carregarRota(GESTAO, { segredo });
  assert.notEqual((await invalido.POST(pedidoPost({ acao: "MOSTRAR_LINK_SEGUNDO", motivo: "OUTRO" }), contexto())).status, 200);
  assert.deepEqual(invalido.chamadas, []);
});

test("guarda falsa espelha a real; cartão da área só é montado para a gestão", () => {
  const real = readFileSync(new URL("../saas/provar-tenant.ts", import.meta.url), "utf8");
  assert.match(real, /export function exigirGestaoNoTenant\(tenant: TenantComprovado, mensagem: string\): void \{\s+if \(tenant\.papelAtual !== "REPRESENTANTE_AUTORIZADO"\) throw/);
  const console = readFileSync(new URL("../../components/festas/FestaConsole.tsx", import.meta.url), "utf8");
  const montagens = console.match(/[^{}]*<AreaFamiliaPainel\b/g) ?? [];
  assert.equal(montagens.length, 1);
  assert.match(montagens[0], /festaId&&gestao&&<AreaFamiliaPainel\b/);
});
