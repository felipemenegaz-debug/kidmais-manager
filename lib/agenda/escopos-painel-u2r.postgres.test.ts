import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from "../comercial/postgres-descartavel.ts";
import { cenario, representante } from "../../scripts/integracao-importados-test-support.ts";
import { idSalaoFixture } from "../../scripts/guarda-salao-fixture-test-support.ts";
import { carregarComBanco, executor, leituraDoTenantNaSuite, pedido } from "../marketing/harness-postgres.ts";
import type { DbExecutor } from "../db/contracts.ts";

/**
 * U2r passo 2 (LOCAL 01/12/2026): lista de escopos do painel com a principal, no regime de várias unidades (139/140).
 * Modelo descartável 131 (tem a 062 e a 093, não tem a 139); a suíte instala 133, 138, 139 e 140 dentro de uma
 * transação desfeita. Critérios da seção 12 do plano (u2r-plano-tecnico.md):
 *  18  o GET da agenda não troca unidade inválida pela primeira da lista no regime (e o escritor também recusa);
 *  19  idas de escoposDaEmpresa iguais às de 73959dc7 fora do regime: 1 sem a 093, 2 sem a 062, 4 com elegível, 5 sem;
 *  20  provas que discriminam: nomes distintos, P habilitada antes do regime, B e C elegíveis, regime sem elegível,
 *      gravação com a versão lida e as três tabelas, Salões do dia separados entre principal e B;
 *  21  efeito no GET de Pacotes (rótulo dos horários próprios e herdados), registrado.
 * Inércia: configuracao-unidade.ts e a rota da agenda de 73959dc7 (cópias fixas, conferidas pelo hash do blob) contra
 * as novas, fora do regime: DTOs, erros, ordem e idas iguais; diferenças de texto SQL listadas e fixadas aqui.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const BASE = [
  "database/checks/20261123_133_precheck.sql", "database/migrations/20261123_133_ocupacoes_por_empresa.sql", "database/checks/20261123_133_postcheck.sql",
  "database/checks/20261130_138_precheck.sql", "database/migrations/20261130_138_unidades_liberacao.sql", "database/checks/20261130_138_postcheck.sql",
  "database/checks/20261130_139_precheck.sql", "database/migrations/20261130_139_unidades_regime.sql", "database/checks/20261130_139_postcheck.sql",
  "database/checks/20261130_140_precheck.sql", "database/migrations/20261130_140_unidades_composicao.sql", "database/checks/20261130_140_postcheck.sql",
].map(ler);
const ARQUIVO = "lib/agenda/escopos-painel-u2r.postgres.test.ts";
const CFG_ANTERIOR = "lib/agenda/configuracao-unidade-anterior-73959dc7.ts";
const ROTA_ANTERIOR = "lib/agenda/rota-agenda-anterior-73959dc7.ts";
const BLOBS: Record<string, string> = {
  [CFG_ANTERIOR]: "ff815d5476f46bb32deb2449883be89a10309c48", // git rev-parse 73959dc7:lib/agenda/configuracao-unidade.ts
  [ROTA_ANTERIOR]: "4de87e700450eb970b5a67354590c7dbae6046d8", // git rev-parse 73959dc7:app/api/admin/configuracoes/agenda/route.ts
};
const DIA = "2027-03-20";
const HABILITAR = `INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
  VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova U2r')`;
const UNIDADES_ANTIGA = /^SELECT id::text AS id, codigo, nome FROM public\.estabelecimentos\s+WHERE empresa_id = \$1::uuid AND public\.kidmais062_unidade_agendavel\(empresa_id, id\) ORDER BY nome, id$/;

/** 02/01/2027: a contagem de festas do horário passou a descontar o contrato cancelado. Mudança proposital, fora do regime também. */
const FESTAS_ANTIGA = `SELECT configuracao_agenda_id::text AS id, count(*)::int AS quantidade, min(data_evento)::text AS proxima, max(data_evento)::text AS ultima
  FROM fechamentos WHERE configuracao_agenda_id = ANY($1::uuid[]) AND data_evento >= CURRENT_DATE AND status <> 'CANCELADO' GROUP BY configuracao_agenda_id`;
const FESTAS_NOVA = `SELECT f.configuracao_agenda_id::text AS id, count(*)::int AS quantidade, min(f.data_evento)::text AS proxima, max(f.data_evento)::text AS ultima
  FROM fechamentos f WHERE f.configuracao_agenda_id = ANY($1::uuid[]) AND f.data_evento >= CURRENT_DATE AND f.status <> 'CANCELADO'
  AND NOT EXISTS (SELECT 1 FROM contratos c WHERE c.fechamento_id = f.id AND c.status = 'CANCELADO') GROUP BY f.configuracao_agenda_id`;
const semEspacos = (sql: string) => sql.replace(/\s+/g, " ").trim();
/** O par inteiro, só com espaços normalizados: qualquer outra mudança nessa consulta reprova. */
const contagemDeFestas = ([v, n]: [string, string]) => semEspacos(v) === semEspacos(FESTAS_ANTIGA) && semEspacos(n) === semEspacos(FESTAS_NOVA);

type Cfg = typeof import("./configuracao-unidade.ts");
type Escopo = { estabelecimentoId: string | null; nome: string; configurado: boolean };
type Rota = { GET(r: unknown): Promise<Response>; POST(r: unknown): Promise<Response> };
type Empresa = Awaited<ReturnType<typeof cenario>>;

/** Executor que conta as idas reais (o que chega ao cliente pg). */
function contado(a: Client) {
  const sql: string[] = [];
  const ex: DbExecutor = { async query(text, values) { sql.push(text); const r = await a.query(text, values as unknown[]); return { rows: r.rows, rowCount: r.rowCount }; } };
  return { ex, sql };
}
/** Cliente que conta as idas, para as rotas reais (o executor do harness chama `query` dele). */
function clienteContado(a: Client) {
  const sql: string[] = [];
  const c = { query: (text: string, values?: unknown[]) => { sql.push(text); return a.query(text, values); } } as unknown as Client;
  return { c, sql };
}
/** Módulo de configuração antigo ou novo, com o banco do harness (o repositório da disponibilidade importa db/postgres). */
function modulo(a: Client, versao: "antigo" | "novo"): Cfg {
  return carregarComBanco(versao === "antigo" ? CFG_ANTERIOR : "lib/agenda/configuracao-unidade.ts", a, () => null, {}, new Map()) as unknown as Cfg;
}
/** Rota (agenda ou pacotes) com o código antigo (cópias fixas) ou o novo. */
function rota(c: Client, sessao: unknown, versao: "antigo" | "novo", qual: "agenda" | "pacotes" = "agenda"): Rota {
  const cache = new Map();
  const extras: Record<string, unknown> = {};
  if (versao === "antigo") extras["lib/agenda/configuracao-unidade"] = carregarComBanco(CFG_ANTERIOR, c, () => sessao, {}, cache);
  const arquivo = qual === "pacotes" ? "app/api/admin/configuracoes/pacotes/route.ts"
    : versao === "antigo" ? ROTA_ANTERIOR : "app/api/admin/configuracoes/agenda/route.ts";
  return carregarComBanco(arquivo, c, () => sessao, extras, cache) as unknown as Rota;
}
/**
 * Só as idas do trabalho da rota. Desde 18/12/2026 o GET novo prova a empresa na leitura sem travas, com menos idas que a
 * prova travada da rota antiga: as idas de cada prova saem de uma execução dela com trabalho vazio, na mesma versão.
 * Desconta por QUANTIDADE: cada ida da prova tira uma só da rota (o número do SAVEPOINT da suíte não conta). Uma prova ou um
 * SAVEPOINT repetido sobra como trabalho e aparece na comparação.
 */
async function idasDoTrabalho(a: Client, usuario: string, empresa: string, sql: string[], prova: "travada" | "leitura") {
  const { c, sql: daProva } = clienteContado(a);
  const sessao = sessaoDe(usuario);
  if (prova === "travada") {
    const { withTenantTransaction } = carregarComBanco("lib/saas/provar-tenant.ts", c, () => sessao) as unknown as typeof import("../saas/provar-tenant.ts");
    await withTenantTransaction(sessao, empresa, async () => undefined);
  } else {
    const { executarNoTenantLeituraConferida } = carregarComBanco("lib/saas/provar-tenant.ts", c, () => sessao) as unknown as typeof import("../saas/provar-tenant.ts");
    await leituraDoTenantNaSuite(c, () => ({ executarNoTenantLeituraConferida })).withTenantLeitura(sessao, "", empresa, async () => undefined);
  }
  return descontar(sql, daProva, `a rota usou a prova ${prova}`);
}
function descontar(sql: string[], daProva: string[], mensagem: string) {
  const semNumero = (texto: string) => texto.replace(/\bmk_sp_\d+\b/, "mk_sp");
  const faltam = daProva.map(semNumero);
  const trabalho = sql.filter((texto) => {
    const i = faltam.indexOf(semNumero(texto));
    if (i >= 0) faltam.splice(i, 1);
    return i < 0;
  });
  assert.deepEqual(faltam, [], mensagem);
  return trabalho;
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
  // Gatilhos adiados das fixtures disparados antes do DDL.
  await a.query("SET CONSTRAINTS ALL IMMEDIATE");
  await a.query("SET CONSTRAINTS ALL DEFERRED");
  for (const sql of BASE) await a.query(semTransacaoExplicita(sql));
}
/** Fixture do regime como nas suítes da 139/140: guarda desligada só no INSERT e religada antes das asserções. */
async function regime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query("ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda");
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture U2r')`,
    [empresa, principal, b, ator]);
  await a.query("ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda");
  assert.equal((await a.query("SELECT tgenabled FROM pg_trigger WHERE tgname = 'kidmais_139_guarda'")).rows[0].tgenabled, "O", "guarda da 139 religada");
}
/** Saída comparável: valor ou nome + código do erro (cada módulo tem a própria classe de erro). */
async function resultado<T>(f: () => Promise<T>) {
  try {
    return { ok: true as const, valor: await f() };
  } catch (e) {
    const x = e as { name?: string; code?: string; message?: string };
    return { ok: false as const, erro: `${x.name}:${x.code ?? x.message}` };
  }
}
const sessaoDe = (usuario: string) => ({ usuario_id: usuario, papel: "ADMINISTRATIVO" });

/** GET real da agenda: status, corpo e idas. */
async function getAgenda(a: Client, e: { empresa: string }, usuario: string, versao: "antigo" | "novo", consulta: Record<string, string> = {}) {
  const { c, sql } = clienteContado(a);
  const url = new URL("http://localhost/api/admin/configuracoes/agenda");
  for (const [k, v] of Object.entries({ empresaId: e.empresa, ...consulta })) url.searchParams.set(k, v);
  const r = await rota(c, sessaoDe(usuario), versao).GET(pedido(url.href));
  return { status: r.status, corpo: await r.json() as { ok: boolean; codigo?: string; data?: { escopos: Escopo[]; agenda: { escopo: Escopo; versaoAgenda: string; horarios: { id: string; nome: string }[]; saloes: { id: string; nome: string }[] } | null } }, sql };
}
async function salvar(a: Client, e: { empresa: string }, usuario: string, estabelecimentoId: string | null, versaoAgenda: string, nomes: { salao: string; horario: string; inicio: string; fim: string },
  versao: "antigo" | "novo" = "novo", extra: Record<string, unknown> = {}) {
  const r = await rota(a, sessaoDe(usuario), versao).POST(pedido("http://localhost/api/admin/configuracoes/agenda", {
    empresaId: e.empresa, acao: "salvar", origem: "CONFIGURACOES", versaoAgenda, estabelecimentoId, modo: "FIXO", capacidadeTipo: "POR_HORARIO",
    limiteFestasDia: null, intervaloMinimoMinutos: 0, saloes: [{ nome: nomes.salao, capacidadeConvidados: 100 }],
    horarios: [{ nome: nomes.horario, inicio: nomes.inicio, fim: nomes.fim, dias: [1, 2, 3, 4, 5, 6, 7], capacidade: 1, saloes: [] }], ...extra,
  }, "POST"));
  return { status: r.status, corpo: await r.json() as { ok: boolean; codigo?: string } };
}
const NOMES_X = { salao: "Salão X", horario: "X", inicio: "10:00", fim: "12:00" };
/** POST salvar com unidade malformada: exatamente a resposta da rota antiga e as mesmas idas ao banco (nenhuma a mais). */
async function postMalformadoComoAntes(a: Client, alvo: { empresa: string }, usuario: string, versaoLida: string, caso: string, extra: Record<string, unknown> = {}) {
  const cv = clienteContado(a), cn = clienteContado(a);
  const pv = await salvar(cv.c, alvo, usuario, "lixo", versaoLida, NOMES_X, "antigo", extra);
  const pn = await salvar(cn.c, alvo, usuario, "lixo", versaoLida, NOMES_X, "novo", extra);
  assert.equal(pv.status, 400, `POST antigo lixo (${caso})`);
  assert.deepEqual([pn.status, pn.corpo], [pv.status, pv.corpo], `POST lixo (${caso}): resposta da rota antiga`);
  assert.deepEqual(cn.sql, cv.sql, `POST lixo (${caso}): nenhuma ida além das da rota antiga`);
}

/** Empresas fora do regime: uma elegível, duas (ordem por nome contrária à de criação) e nenhuma. */
async function empresasForaDoRegime(a: Client) {
  const E1 = await cenario(a, 1), E2 = await cenario(a, 2), E0 = await cenario(a, 1);
  const r1 = (await representante(a, E1)).usuarioId, r2 = (await representante(a, E2)).usuarioId;
  await a.query(HABILITAR, [E1.empresa, E1.unidades[0], r1]);
  for (const u of E2.unidades) await a.query(HABILITAR, [E2.empresa, u, r2]);
  await a.query("UPDATE estabelecimentos SET nome = 'Zeta' WHERE id = $1::uuid", [E2.unidades[0]]);
  await a.query("UPDATE estabelecimentos SET nome = 'Alfa' WHERE id = $1::uuid", [E2.unidades[1]]);
  return [E1, E2, E0];
}

/** Antigo × novo fora do regime: escoposDaEmpresa, lerAgendaEscopo e o GET da agenda; devolve os pares de SQL que diferem. */
async function compararForaDoRegime(a: Client, empresas: Empresa[], estrangeira: string) {
  const velho = modulo(a, "antigo"), novo = modulo(a, "novo");
  const dif = new Set<string>();
  const anotar = (v: string[], n: string[]) => v.forEach((s, i) => { if (s !== n[i]) dif.add(JSON.stringify([s, n[i]])); });
  for (const e of empresas) {
    const cv = contado(a), cn = contado(a);
    const lv = await velho.escoposDaEmpresa(cv.ex, e.empresa);
    const ln = await novo.escoposDaEmpresa(cn.ex, e.empresa);
    assert.deepEqual(ln, lv, "escoposDaEmpresa: mesma lista, na ordem da consulta antiga");
    assert.equal(cn.sql.length, cv.sql.length, "escoposDaEmpresa: mesmas idas");
    assert.equal(cn.sql.length, e.unidades.length > 0 && lv[0]!.estabelecimentoId !== null ? 4 : 5, "critério 19: 4 com elegível, 5 sem");
    anotar(cv.sql, cn.sql);
    for (const unidade of [null, e.unidades[0]!, e.unidades[1] ?? null, estrangeira]) {
      const xv = contado(a), xn = contado(a);
      const rv = await resultado(() => velho.lerAgendaEscopo(xv.ex, e.empresa, unidade));
      const rn = await resultado(() => novo.lerAgendaEscopo(xn.ex, e.empresa, unidade));
      assert.deepEqual(rn, rv, "lerAgendaEscopo: DTO/erro iguais");
      assert.equal(xn.sql.length, xv.sql.length, "lerAgendaEscopo: mesmas idas");
      anotar(xv.sql, xn.sql);
    }
    for (const consulta of [{}, { unidadeId: "" }, { unidadeId: e.unidades[0]! }, { unidadeId: e.unidades[1] ?? randomUUID() }, { unidadeId: estrangeira }, { unidadeId: "lixo" }, { pendentes: "1" },
      { pendentes: "1", unidadeId: "lixo" }, { pendentes: "1", unidadeId: e.unidades[0] ?? randomUUID() }, { pendentes: "1", unidadeId: estrangeira }] as Record<string, string>[]) {
      const gv = await getAgenda(a, e, e.usuario, "antigo", consulta), gn = await getAgenda(a, e, e.usuario, "novo", consulta);
      assert.equal(gv.status, 200, `GET antigo ${JSON.stringify(consulta)}`);
      assert.deepEqual([gn.status, gn.corpo], [gv.status, gv.corpo], `GET ${JSON.stringify(consulta)}: resposta`);
      const iv = await idasDoTrabalho(a, e.usuario, e.empresa, gv.sql, "travada"), idasNovas = await idasDoTrabalho(a, e.usuario, e.empresa, gn.sql, "leitura");
      assert.ok(iv.length > 0);
      assert.equal(idasNovas.length, iv.length, `GET ${JSON.stringify(consulta)}: idas`);
      assert.ok(gn.sql.length <= gv.sql.length && !gn.sql.some((texto) => /FOR (UPDATE|SHARE)/.test(texto)), "nenhuma ida a mais e nenhuma trava na leitura");
      anotar(iv, idasNovas);
    }
    // POST salvar com unidade malformada e versão lida válida: a resposta e as idas da rota antiga; também com outro campo
    // inválido, com sessão sem vínculo com a empresa pedida e com empresa inexistente.
    const versaoLida = (await getAgenda(a, e, e.usuario, "novo")).corpo.data!.agenda!.versaoAgenda;
    assert.match(versaoLida, /\S/);
    await postMalformadoComoAntes(a, e, e.usuario, versaoLida, "fora do regime");
    await postMalformadoComoAntes(a, e, e.usuario, versaoLida, "fora do regime, modo inválido", { modo: "X" });
    await postMalformadoComoAntes(a, e, empresas.find((x) => x !== e)!.usuario, versaoLida, "fora do regime, sem vínculo");
    await postMalformadoComoAntes(a, { empresa: randomUUID() }, e.usuario, versaoLida, "empresa inexistente");
    // Pacotes (critério 21): fora do regime, a mesma resposta e as mesmas idas.
    const pv = clienteContado(a), pn = clienteContado(a);
    const url = `http://localhost/api/admin/configuracoes/pacotes?empresaId=${e.empresa}`;
    const rv = await rota(pv.c, sessaoDe(e.usuario), "antigo", "pacotes").GET(pedido(url));
    const rn = await rota(pn.c, sessaoDe(e.usuario), "novo", "pacotes").GET(pedido(url));
    assert.equal(rv.status, 200);
    assert.deepEqual([rn.status, await rn.json()], [rv.status, await rv.json()], "pacotes: mesma resposta");
    assert.equal(pn.sql.length, pv.sql.length, "pacotes: mesmas idas");
    anotar(pv.sql, pn.sql);
  }
  return [...dif].map((d) => JSON.parse(d) as [string, string]);
}

test("cópias fixas de 73959dc7 (blob conferido, LF)", () => {
  for (const [arquivo, blob] of Object.entries(BLOBS)) {
    const t = Buffer.from(readFileSync(arquivo, "utf8").replace(/\r\n/g, "\n"), "utf8");
    assert.equal(createHash("sha1").update(Buffer.concat([Buffer.from(`blob ${t.length}\0`), t])).digest("hex"), blob, arquivo);
  }
});

test("idas do trabalho: uma prova, um SAVEPOINT ou uma consulta repetida na rota aparece na contagem", async () => {
  await comTransacao(async (a) => {
    const [E1] = await empresasForaDoRegime(a);
    for (const [versao, prova] of [["antigo", "travada"], ["novo", "leitura"]] as const) {
      const { sql } = await getAgenda(a, E1, E1.usuario, versao);
      const contar = async (idas: string[]) => (await idasDoTrabalho(a, E1.usuario, E1.empresa, idas, prova)).length;
      const n = await contar(sql);
      assert.ok(n > 0);
      const vinculo = sql.find((texto) => /FROM memberships m\s+JOIN empresas/.test(texto))!;
      assert.equal(await contar([...sql, vinculo]), n + 1, `${prova}: consulta da prova repetida`);
      assert.equal(await contar([...sql, "SAVEPOINT mk_sp_9", "RELEASE SAVEPOINT mk_sp_9"]), n + 2, `${prova}: SAVEPOINT a mais`);
      await assert.rejects(contar(sql.filter((texto) => texto !== vinculo)), /a rota usou a prova/, `${prova}: prova incompleta`);
    }
  });
});

test("critério 19: idas isoladas de escoposDaEmpresa (antigo × novo): 1 sem a 093, 2 sem a 062, 4 com elegível, 5 sem", async () => {
  await comTransacao(async (a) => {
    const [E1, , E0] = await empresasForaDoRegime(a);
    const velho = modulo(a, "antigo"), novo = modulo(a, "novo");
    const medir = async (e: Empresa) => {
      const cv = contado(a), cn = contado(a);
      const v = await velho.escoposDaEmpresa(cv.ex, e.empresa), n = await novo.escoposDaEmpresa(cn.ex, e.empresa);
      assert.deepEqual(n, v);
      assert.deepEqual(cn.sql, cv.sql, "sem a 139: o mesmo texto SQL, na mesma ordem");
      return cn.sql.length;
    };
    await a.query("SAVEPOINT s093");
    await a.query("ALTER TABLE agenda_escopo_config RENAME TO agenda_escopo_config_u2r");
    assert.equal(await medir(E1), 1, "sem a 093");
    await a.query("ROLLBACK TO SAVEPOINT s093");
    await a.query("SAVEPOINT s062");
    await a.query("ALTER FUNCTION kidmais062_ocupacoes_escopo(date,date) RENAME TO kidmais062_ocupacoes_escopo_u2r");
    assert.equal(await medir(E1), 2, "com a 093 e sem a 062");
    await a.query("ROLLBACK TO SAVEPOINT s062");
    assert.equal(await medir(E1), 4, "com elegível");
    assert.equal(await medir(E0), 5, "sem elegível, fora do regime");
  });
});

test("inércia fora do regime (antigo × novo): sem a 139, com 139+140 e regime vazio, e com outra empresa no regime", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    const empresas = await empresasForaDoRegime(a);
    const estrangeira = empresas[1]!.unidades[0]!;
    assert.equal((await a.query("SELECT to_regprocedure('public.kidmais139_em_regime(uuid)') IS NULL AS sem")).rows[0].sem, true, "modelo sem a 139");
    const dif1 = await compararForaDoRegime(a, empresas, estrangeira);
    assert.deepEqual(dif1.filter((d) => !contagemDeFestas(d)), [], "sem a 139: nenhum texto SQL muda, fora a contagem de festas");

    await instalarBase(a);
    const dif2 = await compararForaDoRegime(a, empresas, estrangeira);
    const unidades = dif2.filter((d) => !contagemDeFestas(d));
    assert.ok(unidades.length > 0);
    for (const [v, n] of unidades) {
      assert.match(v, UNIDADES_ANTIGA, "com a 139 só muda a consulta de unidades");
      assert.match(n, /LEFT JOIN public\.empresa_unidades_regime r ON r\.empresa_id = emp\.empresa_id/);
      assert.match(n, /ORDER BY u\.nome, u\.id::text$/);
    }
    assert.equal(new Set(unidades.map(([, n]) => n)).size, 1, "uma única consulta nova (a do passo 1)");

    const A = await cenario(a, 2);
    const repA = (await representante(a, A)).usuarioId;
    for (const u of A.unidades) await a.query(HABILITAR, [A.empresa, u, repA]);
    await regime(a, A.empresa, A.unidades[0]!, A.unidades[1]!, A.usuario);
    assert.deepEqual(await compararForaDoRegime(a, empresas, estrangeira), dif2, "A no regime não muda nada para as de fora");
  });
});

test("critérios 18, 20 e 21 no regime: lista com a principal, GET e escritor recusam unidade inválida, três tabelas, Salões do dia, Pacotes", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    await instalarBase(a);
    const A = await cenario(a, 4), X = await cenario(a, 1), A2 = await cenario(a, 2);
    const [P, B, C, Z] = A.unidades as [string, string, string, string];
    const [X1] = X.unidades as [string];
    const [P2, B2] = A2.unidades as [string, string];
    const repA = (await representante(a, A)).usuarioId, repX = (await representante(a, X)).usuarioId, repA2 = (await representante(a, A2)).usuarioId;
    // Nomes distintos: empresa "Empresa 061", principal "Matriz Lago"; B e C com nome contrário à criação; Z nunca habilitada.
    await a.query("UPDATE estabelecimentos SET nome = 'Matriz Lago' WHERE id = $1::uuid", [P]);
    await a.query("UPDATE estabelecimentos SET nome = 'Zeta Norte' WHERE id = $1::uuid", [B]);
    await a.query("UPDATE estabelecimentos SET nome = 'Alfa Sul' WHERE id = $1::uuid", [C]);
    await a.query("UPDATE estabelecimentos SET nome = 'Matriz Dois' WHERE id = $1::uuid", [P2]);
    for (const u of [P, B, C]) await a.query(HABILITAR, [A.empresa, u, repA]); // P habilitada ANTES do regime
    await a.query(HABILITAR, [X.empresa, X1, repX]);
    await a.query(HABILITAR, [A2.empresa, P2, repA2]); // A2: só a principal, nenhuma secundária elegível
    await regime(a, A.empresa, P, B, A.usuario);
    await regime(a, A2.empresa, P2, B2, A2.usuario);
    assert.equal((await a.query("SELECT public.kidmais062_unidade_agendavel($1::uuid, $2::uuid) AS p", [A.empresa, P])).rows[0].p, true,
      "a 062 ainda vê P como agendável: a exclusão tem de ser pela identidade");
    const empresaNome = (await a.query("SELECT nome FROM empresas WHERE id = $1::uuid", [A.empresa])).rows[0].nome as string;
    assert.notEqual(empresaNome, "Matriz Lago");
    const velho = modulo(a, "antigo"), novo = modulo(a, "novo");

    // Critério 20: lista completa. Referência da ordem das secundárias: a lista antiga (consulta antiga) sem P.
    const referencia = (await velho.escoposDaEmpresa(executor(a), A.empresa)).map((e) => e.estabelecimentoId).filter((id) => id !== P);
    assert.deepEqual(referencia.length, 2);
    const c1 = contado(a);
    const lista = await novo.escoposDaEmpresa(c1.ex, A.empresa);
    assert.equal(c1.sql.length, 5, "no regime: 093, sondagem, configurados, regime+unidades e o nome da principal");
    assert.deepEqual(lista, [
      { estabelecimentoId: null, nome: "Matriz Lago", configurado: false },
      ...referencia.map((id) => ({ estabelecimentoId: id, nome: id === B ? "Zeta Norte" : "Alfa Sul", configurado: false })),
    ]);
    assert.deepEqual(referencia, [C, B], "B+C na ordem por nome (contrária à criação)");
    assert.ok(!lista.some((e) => e.estabelecimentoId === P || e.estabelecimentoId === Z), "P ausente pelo id; Z não habilitada");
    // Fallback do nome: a mesma consulta da principal para uma empresa sem regime devolve o nome da empresa.
    const sqlNome = c1.sql[4]!;
    assert.match(sqlNome, /coalesce\(e\.nome, emp\.nome\)/);
    assert.deepEqual((await a.query(sqlNome, [X.empresa])).rows, [{ nome: (await a.query("SELECT nome FROM empresas WHERE id = $1::uuid", [X.empresa])).rows[0].nome }]);

    // Regime sem elegível: só a principal, 5 idas.
    const c2 = contado(a);
    assert.deepEqual(await novo.escoposDaEmpresa(c2.ex, A2.empresa), [{ estabelecimentoId: null, nome: "Matriz Dois", configurado: false }]);
    assert.equal(c2.sql.length, 5);

    // Critério 18 no GET: ausente/vazio = principal; B = B; P, Z, X1 e lixo = 409 UNIDADE_INVALIDA.
    for (const consulta of [{}, { unidadeId: "" }] as Record<string, string>[]) {
      const g = await getAgenda(a, A, A.usuario, "novo", consulta);
      assert.equal(g.status, 200, JSON.stringify(g.corpo));
      assert.deepEqual(g.corpo.data!.agenda!.escopo, lista[0], `GET ${JSON.stringify(consulta)} = principal`);
      assert.deepEqual(g.corpo.data!.escopos, lista);
    }
    const gB = await getAgenda(a, A, A.usuario, "novo", { unidadeId: B });
    assert.equal(gB.status, 200);
    assert.equal(gB.corpo.data!.agenda!.escopo.estabelecimentoId, B);
    for (const invalida of [P, Z, X1, "lixo", randomUUID()]) {
      const g = await getAgenda(a, A, A.usuario, "novo", { unidadeId: invalida });
      assert.deepEqual([g.status, g.corpo.codigo], [409, "UNIDADE_INVALIDA"], `GET com ${invalida === P ? "P" : invalida === X1 ? "X1" : invalida}`);
      // Contraste: o código antigo caía na primeira da lista (P, pelo id).
      const v = await getAgenda(a, A, A.usuario, "antigo", { unidadeId: invalida });
      if (invalida !== P) assert.equal(v.status, 200, "antes: unidade inválida virava a primeira da lista");
    }
    // Pendências (Astra r1 P2-1): a unidade explícita é validada antes do retorno de pendências.
    for (const invalida of [P, "lixo", X1]) {
      const g = await getAgenda(a, A, A.usuario, "novo", { pendentes: "1", unidadeId: invalida });
      assert.deepEqual([g.status, g.corpo.codigo], [409, "UNIDADE_INVALIDA"], `GET pendentes com ${invalida === P ? "P" : invalida === X1 ? "X1" : invalida}`);
    }
    for (const consulta of [{ pendentes: "1" }, { pendentes: "1", unidadeId: "" }, { pendentes: "1", unidadeId: B }] as Record<string, string>[]) {
      const g = await getAgenda(a, A, A.usuario, "novo", consulta);
      assert.equal(g.status, 200, `GET ${JSON.stringify(consulta)}`);
      assert.deepEqual((g.corpo.data as unknown as { pendentes: Escopo[] }).pendentes, lista, `GET ${JSON.stringify(consulta)}: pendências`);
    }
    const g2 = await getAgenda(a, A2, A2.usuario, "novo", { unidadeId: P2 });
    assert.deepEqual([g2.status, g2.corpo.codigo], [409, "UNIDADE_INVALIDA"], "A2: o id da principal é recusado");
    assert.equal((await getAgenda(a, A2, A2.usuario, "novo")).corpo.data!.agenda!.escopo.nome, "Matriz Dois");

    // Critério 18 no escritor e critério 20: gravar principal e B com a versão lida; P e X1 recusados.
    const versao = async (unidadeId?: string) => (await getAgenda(a, A, A.usuario, "novo", unidadeId ? { unidadeId } : {})).corpo.data!.agenda!.versaoAgenda;
    for (const invalida of [P, X1]) {
      const r = await salvar(a, A, repA, invalida, await versao(), NOMES_X);
      assert.deepEqual([r.status, r.corpo.codigo], [409, "UNIDADE_INVALIDA"], `escritor recusa ${invalida === P ? "P" : "X1"}`);
    }
    // Unidade malformada no regime: a validação do corpo de antes (400), sem nenhuma ida a mais; também sem vínculo.
    await postMalformadoComoAntes(a, A, repA, await versao(), "no regime");
    await postMalformadoComoAntes(a, A, repA, await versao(), "no regime, modo inválido", { modo: "X" });
    await postMalformadoComoAntes(a, A, repX, await versao(), "no regime, sessão de X pedindo A");
    const sp = await salvar(a, A, repA, null, await versao(), { salao: "Salão Lago", horario: "Tarde Lago", inicio: "14:00", fim: "18:00" });
    assert.equal(sp.status, 201, JSON.stringify(sp.corpo));
    assert.deepEqual((await novo.escoposDaEmpresa(executor(a), A.empresa)).map((e) => e.configurado), [true, false, false], "configurado por escopo");
    const sb = await salvar(a, A, repA, B, await versao(B), { salao: "Salão Norte", horario: "Manhã Norte", inicio: "09:00", fim: "12:00" });
    assert.equal(sb.status, 201, JSON.stringify(sb.corpo));
    const depois = await novo.escoposDaEmpresa(executor(a), A.empresa);
    assert.deepEqual(depois.map((e) => [e.estabelecimentoId, e.configurado]), [[null, true], [C, false], [B, true]]);
    for (const [tabela, coluna] of [["agenda_escopo_config", "estabelecimento_id"], ["configuracao_agenda", "estabelecimento_id"], ["agenda_saloes", "estabelecimento_id"]]) {
      const r = await a.query(`SELECT ${coluna}::text AS u, count(*)::int AS n FROM ${tabela} WHERE empresa_id = $1::uuid GROUP BY 1 ORDER BY 1 NULLS FIRST`, [A.empresa]);
      assert.deepEqual(r.rows, [{ u: null, n: 1 }, { u: B, n: 1 }], `${tabela}: empresa A, principal nula e B`);
    }
    const releitura = await getAgenda(a, A, A.usuario, "novo", { unidadeId: B });
    assert.deepEqual(releitura.corpo.data!.agenda!.horarios.map((h) => h.nome), ["Manhã Norte"]);
    assert.deepEqual(releitura.corpo.data!.agenda!.saloes.map((s) => s.nome), ["Salão Norte"]);
    const principal = (await getAgenda(a, A, A.usuario, "novo")).corpo.data!.agenda!;
    assert.deepEqual(principal.horarios.map((h) => h.nome), ["Tarde Lago"]);

    // Salões do dia: salões e ocupações distintos entre a principal (nula) e B.
    const saloes = carregarComBanco("lib/agenda/saloes-do-dia.ts", a, () => null, {}, new Map()) as unknown as typeof import("./saloes-do-dia.ts");
    const festa = (cfg: string, ini: string, fim: string, unidade: string | null) => idSalaoFixture(a, ARQUIVO,
      `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, estabelecimento_id, pacote_id, tabela_preco_id, preco_pacote_id,
          categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, status, salao_id)
        SELECT $1::date, $2::time, $3::time, $4::uuid, $5::uuid, $7::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 10, 10, 100, 100, 100,
               'ATENDIMENTO_KIDMAIS', NULL, 'AGUARDANDO_CONTRATO', NULL FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $6::uuid LIMIT 1 RETURNING fechamentos.id`,
      [DIA, ini, fim, cfg, A.empresa, A.pacote, unidade]);
    const fP = await festa(principal.horarios[0]!.id, "14:00", "18:00", null);
    const fB = await festa(releitura.corpo.data!.agenda!.horarios[0]!.id, "09:00", "12:00", B);
    await a.query("UPDATE fechamentos SET status = 'CONFIRMADO' WHERE id = ANY ($1::uuid[])", [[fP, fB]]);
    const diaP = await saloes.saloesDoDia(executor(a), A.empresa, null, DIA);
    const diaB = await saloes.saloesDoDia(executor(a), A.empresa, B, DIA);
    assert.deepEqual(diaP.map((s) => s.id), [principal.saloes[0]!.id]);
    assert.deepEqual(diaB.map((s) => s.id), [releitura.corpo.data!.agenda!.saloes[0]!.id]);
    assert.deepEqual(diaP.flatMap((s) => s.ocupacoes.map((o) => `${o.inicio}-${o.fim}`)), ["14:00-18:00"]);
    assert.deepEqual(diaB.flatMap((s) => s.ocupacoes.map((o) => `${o.inicio}-${o.fim}`)), ["09:00-12:00"]);
    const ids = async (u: string | null) => (await a.query(`SELECT DISTINCT o.fechamento_id::text AS id FROM kidmais094_ocupacoes($3::date, $3::date) o
        WHERE kidmais062_mesmo_recurso($1::uuid, $2::uuid, o.empresa_id, o.estabelecimento_id)`, [A.empresa, u, DIA])).rows.map((r) => r.id);
    assert.deepEqual([await ids(null), await ids(B)], [[fP], [fB]], "ocupações (fechamentos) distintos entre principal e B");

    // Critério 21: Pacotes no regime. Horários próprios da principal e de B, e C herdando os da empresa (= da principal).
    const pacotes = async (versao: "antigo" | "novo") => {
      const r = await rota(a, sessaoDe(A.usuario), versao, "pacotes").GET(pedido(`http://localhost/api/admin/configuracoes/pacotes?empresaId=${A.empresa}`));
      assert.equal(r.status, 200);
      return ((await r.json()) as { data: { horarios: { id: string; nome: string }[] } }).data.horarios;
    };
    const hn = await pacotes("novo"), hv = await pacotes("antigo");
    const idP = principal.horarios[0]!.id, idB = releitura.corpo.data!.agenda!.horarios[0]!.id;
    assert.deepEqual(hn.map((h) => [h.id, h.nome]), [[idP, "Tarde Lago (Matriz Lago)"], [idB, "Manhã Norte (Zeta Norte)"]],
      "novo: cada horário uma vez; o da principal (herdado por C) com o nome da principal");
    assert.deepEqual(new Set(hv.map((h) => h.id)), new Set([idP, idB]), "antigo: os mesmos horários");
    assert.equal(hv.find((h) => h.id === idP)?.nome, "Tarde Lago (Alfa Sul)", "antigo: o horário da principal levava o nome de C");
    console.log(`U2r p2 pacotes (regime): antigo ${JSON.stringify(hv.map((h) => h.nome))} | novo ${JSON.stringify(hn.map((h) => h.nome))}`);
  });
});
