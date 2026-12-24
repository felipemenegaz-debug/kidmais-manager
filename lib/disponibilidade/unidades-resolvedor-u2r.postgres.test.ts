import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from "../comercial/postgres-descartavel.ts";
import { cenario, representante } from "../../scripts/integracao-importados-test-support.ts";
import { carregarModulo } from "../acessos/teste-carregador.ts";
import { carregarComBanco, executor, pedido } from "../marketing/harness-postgres.ts";
import type { DbExecutor } from "../db/contracts.ts";
import { SONDAGEM_AGENDA_UNIDADES } from "../db/sondagens-catalogo.ts";
import * as novo from "./escopo.ts";
import { listarConfiguracoesAgendaAtivas } from "./repositories/disponibilidade.repository.ts";
import { consultarDisponibilidadeData } from "./services/availability.service.ts";
import { AvailabilityServiceError } from "./services/errors.ts";

/**
 * U2r passo 1 (LOCAL 01/12/2026): resolvedor de unidade em escopo.ts no regime de várias unidades (139/140).
 * Modelo descartável 131 (tem a 062, não tem a 139); a suíte instala 133, 138, 139 e 140 dentro de uma transação desfeita.
 * Critérios da seção 11 do plano (u2r-plano-tecnico.md):
 *  12  mesmas idas reais ao banco no GET de app/api/admin/disponibilidade/route.ts (contadas abaixo do reaproveitamento);
 *  13  a principal sai da lista pela identidade, com P habilitada ANTES do regime (a 062 ainda a considera agendável);
 *  15  unidadesDaEmpresa direta: uma consulta, mesma ordem e projeção; lista vazia no LEFT JOIN LATERAL;
 *  16  a marca é por empresa: A no regime e X fora, na mesma fixture; A2 no regime sem elegível = emRegime e lista vazia;
 *  17  turnos distinguíveis para principal (nível empresa), B e global; o que a contratação grava (turno e unidade nula).
 * Inércia: o escopo.ts de f1126657 (cópia fixa, conferida pelo hash do blob) contra o novo, fora do regime: saída, erro,
 * ordem e idas iguais; as diferenças de texto SQL são listadas e fixadas aqui.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const BASE = [
  "database/checks/20261123_133_precheck.sql", "database/migrations/20261123_133_ocupacoes_por_empresa.sql", "database/checks/20261123_133_postcheck.sql",
  "database/checks/20261130_138_precheck.sql", "database/migrations/20261130_138_unidades_liberacao.sql", "database/checks/20261130_138_postcheck.sql",
  "database/checks/20261130_139_precheck.sql", "database/migrations/20261130_139_unidades_regime.sql", "database/checks/20261130_139_postcheck.sql",
  "database/checks/20261130_140_precheck.sql", "database/migrations/20261130_140_unidades_composicao.sql", "database/checks/20261130_140_postcheck.sql",
].map(ler);
const ANTERIOR = "lib/disponibilidade/escopo-anterior-f1126657.ts";
const BLOB_ANTERIOR = "a3b5680d9db8b26d259a87ed0bbdd44dd09beca3"; // git rev-parse f1126657:lib/disponibilidade/escopo.ts
const SONDAGEM_ANTIGA = "SELECT to_regprocedure('public.kidmais062_ocupacoes_escopo(date,date)') IS NOT NULL AS instalada";
const DIA = "2027-03-20";
const HABILITAR = `INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
  VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova U2r')`;

type Modulo = typeof novo;
type Resolvido = Awaited<ReturnType<Modulo["escopoEUnidadesDaEmpresa"]>>;

/** Executor que conta as idas reais (o que chega ao cliente pg). */
function contado(a: Client) {
  const sql: string[] = [];
  const ex: DbExecutor = { async query(text, values) { sql.push(text); const r = await a.query(text, values as unknown[]); return { rows: r.rows, rowCount: r.rowCount }; } };
  return { ex, sql };
}
/** Cliente que conta as idas, para a rota real (o executor do harness chama `query` dele). */
function clienteContado(a: Client) {
  const sql: string[] = [];
  const c = { query: (text: string, values?: unknown[]) => { sql.push(text); return a.query(text, values); } } as unknown as Client;
  return { c, sql };
}
function anterior(cache = new Map()): Modulo {
  return carregarModulo(ANTERIOR, {}, cache) as unknown as Modulo;
}
async function comTransacao(corpo: (a: Client) => Promise<void>) {
  const a = await conectarDescartavel();
  try {
    await a.query("BEGIN");
    await corpo(a);
  } finally {
    await a.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(a);
  }
}
async function instalarBase(a: Client) {
  for (const sql of BASE) await a.query(semTransacaoExplicita(sql));
}
/** Fixture do regime como nas suítes da 139/140: só o dono, guarda desligada só no INSERT e religada antes das asserções. */
async function regime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query("ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda");
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture U2r')`,
    [empresa, principal, b, ator]);
  await a.query("ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda");
  assert.equal((await a.query("SELECT tgenabled FROM pg_trigger WHERE tgname = 'kidmais_139_guarda'")).rows[0].tgenabled, "O", "guarda da 139 religada");
}
/** Resultado comparável: o resolvido (sem `emRegime`, que o código antigo não tem) ou o código do erro. */
async function resultado(f: () => Promise<Resolvido>) {
  try {
    const { escopo, porEscopo, unidades } = await f();
    return { ok: true, escopo, porEscopo, unidades };
  } catch (e) {
    return { ok: false, code: e instanceof Error && "code" in e ? (e as { code: string }).code : String(e) };
  }
}
async function codigo(f: () => Promise<unknown>) {
  // O módulo antigo tem a própria cópia da classe de erro: compara pelo nome e pelo código, não por instanceof.
  try { await f(); return "OK"; } catch (e) {
    const x = e as { name?: string; code?: string; message?: string };
    return e instanceof AvailabilityServiceError || x.name === "AvailabilityServiceError" ? String(x.code) : `OUTRO: ${x.message}`;
  }
}

/** Empresas fora do regime para a inércia: uma elegível, duas (ordem por nome contrária à de criação) e nenhuma. */
async function empresasForaDoRegime(a: Client) {
  const E1 = await cenario(a, 1), E2 = await cenario(a, 2), E0 = await cenario(a, 1);
  const r1 = (await representante(a, E1)).usuarioId, r2 = (await representante(a, E2)).usuarioId;
  await a.query(HABILITAR, [E1.empresa, E1.unidades[0], r1]);
  for (const u of E2.unidades) await a.query(HABILITAR, [E2.empresa, u, r2]);
  await a.query("UPDATE estabelecimentos SET nome = 'Zeta' WHERE id = $1::uuid", [E2.unidades[0]]);
  await a.query("UPDATE estabelecimentos SET nome = 'Alfa' WHERE id = $1::uuid", [E2.unidades[1]]);
  return [E1, E2, E0];
}
type Empresa = Awaited<ReturnType<typeof cenario>>;

/** Antigo × novo para cada empresa e pedido: mesma saída/erro e mesmas idas; devolve os pares de SQL que diferem. */
async function compararResolvedor(a: Client, empresas: Empresa[], estrangeira: string) {
  const velho = anterior();
  const diferencas = new Set<string>();
  for (const e of empresas) {
    for (const pedida of [undefined, null, e.unidades[0], e.unidades[1], estrangeira]) {
      for (const exigirUnidade of [false, true]) {
        const cv = contado(a), cn = contado(a);
        const rv = await resultado(() => velho.escopoEUnidadesDaEmpresa(cv.ex, e.empresa, pedida, { exigirUnidade }));
        const rn = await resultado(() => novo.escopoEUnidadesDaEmpresa(cn.ex, e.empresa, pedida, { exigirUnidade }));
        const rotulo = `${e.unidades.length} unidade(s), pedida ${pedida === e.unidades[0] ? "1ª" : pedida === e.unidades[1] ? "2ª" : pedida}, exigir ${exigirUnidade}`;
        assert.deepEqual(rn, rv, `saída/erro iguais: ${rotulo}`);
        assert.equal(cn.sql.length, cv.sql.length, `mesmas idas: ${rotulo}`);
        cv.sql.forEach((s, i) => { if (s !== cn.sql[i]) diferencas.add(JSON.stringify([s, cn.sql[i]])); });
        if (rn.ok) {
          const r = await novo.escopoEUnidadesDaEmpresa(executor(a), e.empresa, pedida, { exigirUnidade });
          assert.equal(r.emRegime, false, `fora do regime: ${rotulo}`);
        }
      }
    }
    // unidadesDaEmpresa e agendaPorEscopoInstalada diretas: mesmas linhas e uma ida cada.
    const cv = contado(a), cn = contado(a);
    assert.deepEqual(await novo.unidadesDaEmpresa(cn.ex, e.empresa), await velho.unidadesDaEmpresa(cv.ex, e.empresa));
    assert.equal(await novo.agendaPorEscopoInstalada(cn.ex), await velho.agendaPorEscopoInstalada(cv.ex));
    assert.deepEqual([cn.sql.length, cv.sql.length], [2, 2]);
    cv.sql.forEach((s, i) => { if (s !== cn.sql[i]) diferencas.add(JSON.stringify([s, cn.sql[i]])); });
  }
  return [...diferencas].map((d) => JSON.parse(d) as [string, string]);
}

/** GET real da Agenda (antigo × novo escopo.ts): mesma resposta e o mesmo número de idas abaixo do reaproveitamento. */
async function compararGet(a: Client, e: Empresa, consulta: Record<string, string>) {
  const chamar = async (modulo: "antigo" | "novo") => {
    const { c, sql } = clienteContado(a);
    const sessao = { usuario_id: e.usuario, papel: "ADMINISTRATIVO" };
    const cache = new Map();
    const extras: Record<string, unknown> = {
      "http/admin-crm-api": {
        exigirApiAdminCrmDisponivel: async () => sessao,
        contextoCrmDaRequest: () => ({ usuarioId: e.usuario, origem: "CRM_INTERNO", requestId: randomUUID(), ip: null, userAgent: "u2r" }),
      },
    };
    if (modulo === "antigo") extras["lib/disponibilidade/escopo"] = anterior(cache);
    const rota = carregarComBanco("app/api/admin/disponibilidade/route.ts", c, () => sessao, extras, cache) as { GET(r: unknown): Promise<Response> };
    const url = new URL("http://localhost/api/admin/disponibilidade");
    for (const [k, v] of Object.entries({ empresaId: e.empresa, data: DIA, ...consulta })) url.searchParams.set(k, v);
    const r = await rota.GET(pedido(url.href));
    return { status: r.status, corpo: await r.json(), sql };
  };
  const v = await chamar("antigo"), n = await chamar("novo");
  assert.equal(n.status, v.status, `GET ${JSON.stringify(consulta)}: status`);
  assert.deepEqual(n.corpo, v.corpo, `GET ${JSON.stringify(consulta)}: resposta`);
  assert.equal(n.sql.length, v.sql.length, `GET ${JSON.stringify(consulta)}: idas (${v.sql.length} antes)`);
  const dif: Array<[string, string]> = [];
  v.sql.forEach((s, i) => { if (s !== n.sql[i]) dif.push([s, n.sql[i]!]); });
  return { status: n.status, idas: n.sql.length, dif, sondagens: n.sql.filter((s) => s === SONDAGEM_AGENDA_UNIDADES).length };
}

test("cópia fixa do escopo.ts de f1126657 (blob conferido)", () => {
  // LF antes do comprimento e do hash: um checkout com CRLF não muda o blob que o git guarda.
  const t = Buffer.from(readFileSync(ANTERIOR, "utf8").replace(/\r\n/g, "\n"), "utf8");
  const blob = createHash("sha1").update(Buffer.concat([Buffer.from(`blob ${t.length}\0`), t])).digest("hex");
  assert.equal(blob, BLOB_ANTERIOR);
});

test("inércia fora do regime (antigo × novo): sem a 139, com 139+140 e regime vazio, e com outra empresa no regime", async () => {
  await comTransacao(async (a) => {
    const empresas = await empresasForaDoRegime(a);
    const estrangeira = empresas[1]!.unidades[0]!; // unidade de E2 pedida pelas outras: UNIDADE_INVALIDA nos dois códigos
    // 1) Modelo 131 sem a 139.
    assert.equal((await a.query("SELECT to_regprocedure('public.kidmais139_em_regime(uuid)') IS NULL AS sem")).rows[0].sem, true, "modelo sem a 139");
    const dif1 = await compararResolvedor(a, empresas, estrangeira);
    assert.deepEqual(dif1, [[SONDAGEM_ANTIGA, SONDAGEM_AGENDA_UNIDADES]], "sem a 139 só a sondagem muda de texto");
    const gets1 = [];
    for (const e of empresas) for (const q of [{}, { unidadeId: e.unidades[0]! }] as Record<string, string>[]) gets1.push(await compararGet(a, e, q));
    assert.ok(gets1.some((g) => g.status === 200), "algum GET responde 200");
    for (const g of gets1) {
      assert.deepEqual(g.dif, g.dif.length ? [[SONDAGEM_ANTIGA, SONDAGEM_AGENDA_UNIDADES]] : [], "GET: só a sondagem muda");
      if (g.status === 200) assert.equal(g.sondagens, 1, "GET: a sondagem nova vai ao banco uma vez por requisição");
    }

    // 2) 133, 138, 139 e 140 instaladas, regime vazio (gatilhos adiados das fixtures disparados antes do DDL).
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await a.query("SET CONSTRAINTS ALL DEFERRED");
    await instalarBase(a);
    assert.equal((await a.query("SELECT count(*)::int n FROM empresa_unidades_regime")).rows[0].n, 0);
    const dif2 = await compararResolvedor(a, empresas, estrangeira);
    const UNIDADES_ANTIGA = dif2.find(([v]) => v !== SONDAGEM_ANTIGA)?.[0] ?? "";
    const REGIME_NOVA = dif2.find(([v]) => v !== SONDAGEM_ANTIGA)?.[1] ?? "";
    assert.match(UNIDADES_ANTIGA, /^SELECT id::text AS id, codigo, nome FROM public\.estabelecimentos\s+WHERE empresa_id = \$1::uuid AND public\.kidmais062_unidade_agendavel\(empresa_id, id\) ORDER BY nome, id$/);
    assert.match(REGIME_NOVA, /LEFT JOIN public\.empresa_unidades_regime r ON r\.empresa_id = emp\.empresa_id/);
    assert.match(REGIME_NOVA, /e\.id IS DISTINCT FROM r\.principal_id/);
    // Desempate como na consulta antiga, cujo `id` no ORDER BY é o alias `id::text` (r1 do Astra, P2).
    assert.match(REGIME_NOVA, /ORDER BY u\.nome, u\.id::text$/);
    assert.deepEqual(dif2, [[SONDAGEM_ANTIGA, SONDAGEM_AGENDA_UNIDADES], [UNIDADES_ANTIGA, REGIME_NOVA]],
      "com a 139: a sondagem e a consulta de unidades (dentro do resolvedor) mudam de texto; nada mais");
    for (const e of empresas) for (const q of [{}, { unidadeId: e.unidades[0]! }] as Record<string, string>[]) {
      const g = await compararGet(a, e, q);
      for (const par of g.dif) assert.ok([SONDAGEM_ANTIGA, UNIDADES_ANTIGA].includes(par[0]), `GET: diferença inesperada ${par[0]}`);
    }

    // 3) Outra empresa (A) no regime: as de fora continuam idênticas.
    const A = await cenario(a, 2);
    const repA = (await representante(a, A)).usuarioId;
    for (const u of A.unidades) await a.query(HABILITAR, [A.empresa, u, repA]);
    await regime(a, A.empresa, A.unidades[0]!, A.unidades[1]!, A.usuario);
    const dif3 = await compararResolvedor(a, empresas, estrangeira);
    assert.deepEqual(dif3, dif2, "A no regime não muda nada para as empresas de fora");
    for (const e of empresas) for (const q of [{}, { unidadeId: e.unidades[0]! }] as Record<string, string>[]) await compararGet(a, e, q);
    // Critério 12 também dentro do regime: o GET de A tem as mesmas idas com o código antigo e o novo (a resposta difere).
    const { c: cv, sql: sv } = clienteContado(a); const { c: cn, sql: sn } = clienteContado(a);
    const statusA: Record<string, number> = {};
    for (const [c, mod] of [[cv, "antigo"], [cn, "novo"]] as const) {
      const sessao = { usuario_id: A.usuario, papel: "ADMINISTRATIVO" };
      const cache = new Map();
      const extras: Record<string, unknown> = { "http/admin-crm-api": { exigirApiAdminCrmDisponivel: async () => sessao } };
      if (mod === "antigo") extras["lib/disponibilidade/escopo"] = anterior(cache);
      const rota = carregarComBanco("app/api/admin/disponibilidade/route.ts", c, () => sessao, extras, cache) as { GET(r: unknown): Promise<Response> };
      const r = await rota.GET(pedido(`http://localhost/api/admin/disponibilidade?empresaId=${A.empresa}&data=${DIA}`));
      statusA[mod] = r.status;
      await r.text();
    }
    // As idas só valem como prova se as duas respostas foram completas.
    assert.deepEqual(statusA, { antigo: 200, novo: 200 }, "A no regime: GET 200 com o código antigo e o novo");
    assert.equal(sn.length, sv.length, "A no regime: GET com as mesmas idas");
  });
});

test("C13/C15/C16: principal fora da lista pela identidade (P habilitada antes do regime), A × X na mesma fixture, A2 sem elegível", async () => {
  await comTransacao(async (a) => {
    await instalarBase(a);
    const A = await cenario(a, 3), X = await cenario(a, 2), A2 = await cenario(a, 2);
    const [P, B, Z] = A.unidades as [string, string, string];
    const [X1] = X.unidades as [string, string];
    const [P2, B2] = A2.unidades as [string, string];
    const repA = (await representante(a, A)).usuarioId, repX = (await representante(a, X)).usuarioId, repA2 = (await representante(a, A2)).usuarioId;
    // P e B habilitadas ANTES do regime (Z nunca); X1 habilitada (X fora do regime); A2: só a principal habilitada.
    await a.query(HABILITAR, [A.empresa, P, repA]);
    await a.query(HABILITAR, [A.empresa, B, repA]);
    await a.query(HABILITAR, [X.empresa, X1, repX]);
    await a.query(HABILITAR, [A2.empresa, P2, repA2]);
    await regime(a, A.empresa, P, B, A.usuario);
    await regime(a, A2.empresa, P2, B2, A2.usuario);
    const ag = (await a.query("SELECT public.kidmais062_unidade_agendavel($1::uuid, $2::uuid) AS p, public.kidmais062_unidade_agendavel($1::uuid, $3::uuid) AS b",
      [A.empresa, P, B])).rows[0];
    assert.deepEqual(ag, { p: true, b: true }, "a 062 continua vendo P como agendável: a exclusão tem de ser pela identidade");
    const ex = executor(a);

    // C13 (M5): A no regime → a lista só tem B; omitir = nulo (também na gravação); pedir P ou Z = UNIDADE_INVALIDA.
    const c = contado(a);
    const rA = await novo.escopoEUnidadesDaEmpresa(c.ex, A.empresa);
    assert.deepEqual(rA, { escopo: { empresaId: A.empresa, estabelecimentoId: null }, porEscopo: true, unidades: rA.unidades, emRegime: true,
      principalId: P, principalNome: rA.principalNome });
    assert.equal(typeof rA.principalNome, "string", "D1 P2: o nome da principal vem na mesma ida");
    assert.deepEqual(rA.unidades.map((u) => u.id), [B], "só B: a principal saiu pela identidade");
    assert.equal(c.sql.length, 2, "sondagem + uma consulta (regime e unidades na mesma ida)");
    assert.equal((await novo.escopoEUnidadesDaEmpresa(ex, A.empresa, null, { exigirUnidade: true })).escopo.estabelecimentoId, null, "gravação sem unidade = principal");
    assert.equal(await codigo(() => novo.escopoDaEmpresa(ex, A.empresa, P)), "UNIDADE_INVALIDA", "pedir a principal física");
    assert.equal(await codigo(() => novo.escopoDaEmpresa(ex, A.empresa, P, { exigirUnidade: true })), "UNIDADE_INVALIDA");
    assert.equal(await codigo(() => novo.escopoDaEmpresa(ex, A.empresa, Z)), "UNIDADE_INVALIDA", "não habilitada");
    assert.equal(await codigo(() => novo.escopoDaEmpresa(ex, A.empresa, X1)), "UNIDADE_INVALIDA", "de outra empresa");
    assert.deepEqual(await novo.escopoDaEmpresa(ex, A.empresa, B, { exigirUnidade: true }), { empresaId: A.empresa, estabelecimentoId: B });
    // Contraste com o código antigo na mesma fixture: P na lista e, na gravação, a escolha obrigatória.
    const velho = anterior();
    assert.deepEqual((await velho.unidadesDaEmpresa(ex, A.empresa)).map((u) => u.id), [P, B]);
    assert.equal(await codigo(() => velho.escopoDaEmpresa(ex, A.empresa, null, { exigirUnidade: true })), "UNIDADE_OBRIGATORIA");
    assert.equal(await codigo(() => velho.escopoDaEmpresa(ex, A.empresa, P)), "OK", "antes, pedir P passava");

    // C15: unidadesDaEmpresa direta = uma consulta, sem regime, mesma ordem (nome, id) e projeção id/codigo/nome.
    const d = contado(a);
    const direta = await novo.unidadesDaEmpresa(d.ex, A.empresa);
    assert.equal(d.sql.length, 1);
    assert.ok(!d.sql[0]!.includes("empresa_unidades_regime"));
    assert.deepEqual(direta.map((u) => u.id), [P, B]);
    for (const u of direta) assert.deepEqual(Object.keys(u).sort(), ["codigo", "id", "nome"]);
    for (const u of rA.unidades) assert.deepEqual(Object.keys(u).sort(), ["codigo", "id", "nome"], "a lista do regime expõe a mesma projeção");
    // Ordem no regime: duas secundárias com nomes contrários à criação.
    await a.query("SAVEPOINT ordem");
    await a.query(HABILITAR, [A.empresa, Z, repA]);
    await a.query("UPDATE estabelecimentos SET nome = 'Alfa' WHERE id = $1::uuid", [Z]);
    assert.deepEqual((await novo.escopoEUnidadesDaEmpresa(ex, A.empresa)).unidades.map((u) => u.id), [Z, B], "ordem por nome");
    await a.query("UPDATE estabelecimentos SET nome = (SELECT nome FROM estabelecimentos WHERE id = $2::uuid) WHERE id = $1::uuid", [Z, B]);
    // Referência do empate: a consulta antiga (sem a principal), não uma ordenação calculada aqui.
    const empate = (await velho.unidadesDaEmpresa(ex, A.empresa)).map((u) => u.id).filter((id) => id !== P);
    assert.deepEqual(empate.length, 2);
    assert.deepEqual((await novo.escopoEUnidadesDaEmpresa(ex, A.empresa)).unidades.map((u) => u.id), empate, "empate de nome: a ordem da consulta antiga");
    await a.query("ROLLBACK TO SAVEPOINT ordem");

    // C16: X fora do regime, com uma única elegível, escolhe a própria; A2 no regime sem elegível = emRegime e lista vazia.
    assert.deepEqual(await novo.escopoEUnidadesDaEmpresa(ex, X.empresa),
      { escopo: { empresaId: X.empresa, estabelecimentoId: X1 }, porEscopo: true, unidades: await novo.unidadesDaEmpresa(ex, X.empresa), emRegime: false,
        principalId: null, principalNome: null });
    const rA2 = await novo.escopoEUnidadesDaEmpresa(ex, A2.empresa, null, { exigirUnidade: true });
    assert.deepEqual(rA2, { escopo: { empresaId: A2.empresa, estabelecimentoId: null }, porEscopo: true, unidades: [], emRegime: true,
      principalId: P2, principalNome: rA2.principalNome });
    assert.equal(await codigo(() => novo.escopoDaEmpresa(ex, A2.empresa, P2)), "UNIDADE_INVALIDA");
  });
});

test("desempate de nome igual: antigo × novo na mesma ordem, fora do regime e no regime (ORDER BY nome, id::text)", async () => {
  await comTransacao(async (a) => {
    await instalarBase(a);
    const ex = executor(a);
    const velho = anterior();
    // Fora do regime: quatro unidades elegíveis, todas com o MESMO nome.
    const F = await cenario(a, 4);
    const repF = (await representante(a, F)).usuarioId;
    for (const u of F.unidades) {
      await a.query(HABILITAR, [F.empresa, u, repF]);
      await a.query("UPDATE estabelecimentos SET nome = 'Mesma' WHERE id = $1::uuid", [u]);
    }
    const foraV = (await velho.escopoEUnidadesDaEmpresa(ex, F.empresa)).unidades;
    const foraN = await novo.escopoEUnidadesDaEmpresa(ex, F.empresa);
    assert.equal(foraN.emRegime, false);
    assert.equal(foraV.length, 4);
    assert.deepEqual(foraN.unidades, foraV, "fora do regime: a mesma lista, na mesma ordem");
    // No regime: P principal; as três secundárias com o mesmo nome. A nova = a antiga sem P, na mesma ordem.
    const R = await cenario(a, 4);
    const repR = (await representante(a, R)).usuarioId;
    const [P, B] = R.unidades as [string, string, string, string];
    for (const u of R.unidades) await a.query(HABILITAR, [R.empresa, u, repR]);
    for (const u of R.unidades.slice(1)) await a.query("UPDATE estabelecimentos SET nome = 'Mesma' WHERE id = $1::uuid", [u]);
    await regime(a, R.empresa, P, B, R.usuario);
    const regV = (await velho.unidadesDaEmpresa(ex, R.empresa)).filter((u) => u.id !== P);
    const regN = await novo.escopoEUnidadesDaEmpresa(ex, R.empresa);
    assert.equal(regN.emRegime, true);
    assert.equal(regV.length, 3);
    assert.deepEqual(regN.unidades, regV, "no regime: a lista antiga sem a principal, na mesma ordem");
    // O desempate (`ORDER BY u.nome, u.id::text`, igual ao antigo) fica fixado pelo texto do SQL no teste de inércia.
  });
});

test("C17: turnos distinguíveis — principal (nível empresa) com e sem turno próprio, B nunca entra; o que a contratação grava", async () => {
  await comTransacao(async (a) => {
    await instalarBase(a);
    const A = await cenario(a, 2);
    const [P, B] = A.unidades as [string, string];
    const repA = (await representante(a, A)).usuarioId;
    await a.query(HABILITAR, [A.empresa, P, repA]);
    await a.query(HABILITAR, [A.empresa, B, repA]);
    await regime(a, A.empresa, P, B, A.usuario);
    const ex = executor(a);
    const turno = async (codigo: string, empresa: string | null, unidade: string | null, inicio: string) => (await a.query(
      `INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, ordem_exibicao, empresa_id, estabelecimento_id)
       VALUES ($1, $1, $2::time, ($2::time + interval '4 hours')::time, 1, $3::uuid, $4::uuid) RETURNING id::text AS id`, [codigo, inicio, empresa, unidade])).rows[0].id as string;
    const TB = await turno(`B_${randomUUID().slice(0, 6)}`, A.empresa, B, "09:00");
    const globais = (await a.query(`SELECT id::text AS id FROM configuracao_agenda WHERE empresa_id IS NULL AND ativo
      AND coalesce((to_jsonb(configuracao_agenda) ->> 'horario_livre')::boolean, false) = false`)).rows.map((r) => r.id as string).sort();
    assert.ok(globais.length > 0);

    const escopo = await novo.escopoDaEmpresa(ex, A.empresa);
    assert.deepEqual(escopo, { empresaId: A.empresa, estabelecimentoId: null }, "sem unidade no regime = principal");
    // Sem turno próprio da principal: os globais; o de B nunca.
    const semProprio = (await listarConfiguracoesAgendaAtivas(ex, escopo)).map((t) => t.id).sort();
    assert.deepEqual(semProprio, globais);
    assert.ok(!semProprio.includes(TB));
    // Com turno próprio (no regime a principal é a unidade nula: turno da empresa sem unidade): só ele.
    const TP = await turno(`P_${randomUUID().slice(0, 6)}`, A.empresa, null, "17:00");
    assert.deepEqual((await listarConfiguracoesAgendaAtivas(ex, escopo)).map((t) => t.id), [TP]);
    // B pedida: só o de B.
    assert.deepEqual((await listarConfiguracoesAgendaAtivas(ex, await novo.escopoDaEmpresa(ex, A.empresa, B))).map((t) => t.id), [TB]);

    // O que a contratação grava (porta de horários da IA, composicao.ts:87, e fechamento administrativo :167/:181):
    // o turno vem do dia calculado com o escopo do resolvedor e a unidade gravada é a do escopo (nula = principal).
    const gravacao = await novo.escopoDaEmpresa(ex, A.empresa, null, { exigirUnidade: true });
    assert.equal(gravacao.estabelecimentoId, null, "estabelecimento_id gravado: nulo");
    const dia = await consultarDisponibilidadeData(DIA, ex, undefined, gravacao, { incluirCombinados: true });
    const turnos = [...new Set(dia.periodos.map((p) => p.configuracaoId))];
    assert.deepEqual(turnos, [TP], "o turno que a contratação gravaria é o da principal, nunca o de B nem um global");
  });
});
