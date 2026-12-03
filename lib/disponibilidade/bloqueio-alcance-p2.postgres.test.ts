import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from "../comercial/postgres-descartavel.ts";
import { cenario, representante } from "../../scripts/integracao-importados-test-support.ts";
import { carregarComBanco, cliente, comercial, contratoAssinado, fechamento, pedido } from "../marketing/harness-postgres.ts";
import { travarConfiguracaoAgenda } from "../agenda/trava-configuracao.ts";
import { consultaDoRelatorio, relatorioReconciliacao } from "../../scripts/festa-019-relatorio.mjs";

/**
 * D1 P2 (LOCAL 03/12/2026): alcance do bloqueio novo no regime de várias unidades (plano unidades-d1-20261203 §7.6–7.8,
 * critérios C6 e C8). Modelo descartável 131; a suíte instala 133, 138, 139, 140 e a 150 (pré, migration, pós) dentro de uma
 * transação desfeita. O regime é semeado pelo dono (guarda da 139 desligada só no INSERT, religada e conferida).
 *  §7.6  pela rota POST real, com bloqueios nulo, de P e de B ativos no mesmo horário: "bloqueado" + ESTA/TODAS grava o alvo
 *        traduzido e substitui só o bloqueio exato desse alvo; "livre" segue no escopo visto; sem aplicarA no regime, 400
 *        antes da trava e de qualquer escrita; criar_bloqueio confere o duplicado no alvo traduzido.
 *  §7.8  GET e POST no regime devolvem unidades = [B] e regime.principalNome; o rótulo `alcance` separa "todas" (EMPRESA) de
 *        "só esta" (UNIDADE) nas duas vistas.
 *  C6    fora do regime, a rota de a4363549 (cópia fixa, blob conferido) e a nova respondem igual (a nova só acrescenta
 *        `regime: null`) e gravam a mesma linha, com aplicarA ausente, null, TODAS, ESTA ou inválido.
 *  C8    relatório da reconciliação (scripts/festa-019-relatorio.mjs) com a 150 e o regime: contrato de B × bloqueio de P =
 *        falso; × bloqueio nulo = verdadeiro; contrato da principal × bloqueio de P = verdadeiro; bloqueio de outra empresa
 *        = falso. A consulta sem o predicado (a de antes) daria verdadeiro nos quatro.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const BASE = [
  "database/checks/20261123_133_precheck.sql", "database/migrations/20261123_133_ocupacoes_por_empresa.sql", "database/checks/20261123_133_postcheck.sql",
  "database/checks/20261130_138_precheck.sql", "database/migrations/20261130_138_unidades_liberacao.sql", "database/checks/20261130_138_postcheck.sql",
  "database/checks/20261130_139_precheck.sql", "database/migrations/20261130_139_unidades_regime.sql", "database/checks/20261130_139_postcheck.sql",
  "database/checks/20261130_140_precheck.sql", "database/migrations/20261130_140_unidades_composicao.sql", "database/checks/20261130_140_postcheck.sql",
  "database/checks/20261203_150_precheck.sql", "database/migrations/20261203_150_bloqueio_so_principal.sql", "database/checks/20261203_150_postcheck.sql",
].map(ler);
const ROTA = "app/api/admin/disponibilidade/route.ts";
const ROTA_ANTERIOR = "lib/disponibilidade/rota-disponibilidade-anterior-a4363549.ts.txt";
const BLOB_ANTERIOR = "1b979640e8492b8989699dee1998abccc85916bf"; // git rev-parse a4363549:app/api/admin/disponibilidade/route.ts
const HABILITAR = `INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
  VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova D1 P2')`;
const CONTROLE = /^(SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT) /;
// Nada disso pode acontecer antes da recusa de aplicarA: trava da configuração, travas de habilitação/data e escritas.
const DEPOIS_DA_RECUSA = /kidmais:agenda-config:|kidmais062_travar_habilitacao|kidmais:agenda:'|^\s*INSERT|^\s*UPDATE|^\s*DELETE/;

type Sessao = { usuario_id: string; papel: string; autenticado_em: string; consultado_em: string };
type Bloqueio = { id: string; alcance: string };
type Config = { bloqueios: Bloqueio[]; unidades: { id: string; nome: string }[]; unidadeId: string | null; regime?: { principalNome: string } | null } & Record<string, unknown>;
type Corpo = { ok?: boolean; codigo?: string; erro?: string; config?: Config } & Record<string, unknown>;

const agora = () => new Date().toISOString();
const sessaoDe = (usuario: string): Sessao => ({ usuario_id: usuario, papel: "ADMINISTRATIVO", autenticado_em: agora(), consultado_em: agora() });

function clienteContado(a: Client) {
  const sql: string[] = [];
  const c = { query: (text: string, values?: unknown[]) => { sql.push(text); return a.query(text, values); } } as unknown as Client;
  return { c, sql };
}
function carregarRota(a: Client, sessao: Sessao, versao: "anterior" | "nova") {
  const { c, sql } = clienteContado(a);
  const extras: Record<string, unknown> = {
    "http/admin-crm-api": {
      exigirApiAdminCrmDisponivel: async () => sessao,
      contextoCrmDaRequest: () => ({ usuarioId: sessao.usuario_id, origem: "CRM_INTERNO", requestId: randomUUID(), ip: null, userAgent: "d1-p2" }),
    },
  };
  const rota = carregarComBanco(versao === "anterior" ? ROTA_ANTERIOR : ROTA, c, () => sessao, extras, new Map()) as unknown as
    { GET(r: unknown): Promise<Response>; POST(r: unknown): Promise<Response> };
  return { rota, sql };
}
async function post(a: Client, sessao: Sessao, corpo: Record<string, unknown>, versao: "anterior" | "nova" = "nova") {
  const { rota, sql } = carregarRota(a, sessao, versao);
  const r = await rota.POST(pedido("http://localhost/api/admin/disponibilidade", corpo, "POST"));
  return { status: r.status, corpo: await r.json() as Corpo, sql };
}
async function get(a: Client, sessao: Sessao, consulta: Record<string, string>, versao: "anterior" | "nova" = "nova") {
  const { rota, sql } = carregarRota(a, sessao, versao);
  const url = new URL("http://localhost/api/admin/disponibilidade");
  for (const [k, v] of Object.entries(consulta)) url.searchParams.set(k, v);
  const r = await rota.GET(pedido(url.href));
  return { status: r.status, corpo: await r.json() as Config & { ok?: boolean }, sql };
}

async function comTransacao(corpo: (a: Client) => Promise<void>) {
  process.env.FESTA_ENABLED = "true";
  const a = await conectarDescartavel();
  try {
    await a.query("BEGIN");
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await a.query("SET CONSTRAINTS ALL DEFERRED");
    for (const sql of BASE) await a.query(semTransacaoExplicita(sql));
    await corpo(a);
  } finally {
    await a.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(a);
  }
}
async function regime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query("ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda");
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture D1 P2')`,
    [empresa, principal, b, ator]);
  await a.query("ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda");
  assert.equal((await a.query("SELECT tgenabled FROM pg_trigger WHERE tgname = 'kidmais_139_guarda'")).rows[0].tgenabled, "O", "guarda da 139 religada");
}
async function turno(a: Client, codigo: string) {
  return (await a.query("SELECT id::text AS id FROM configuracao_agenda WHERE codigo = $1", [codigo])).rows[0].id as string;
}
/** Bloqueio exato do turno da fixture (10:00–22:00). */
async function bloqueio(a: Client, data: string, empresa: string | null, unidade: string | null) {
  const r = await a.query(`INSERT INTO bloqueios_agenda (data, dia_inteiro, horario_inicio, horario_fim, motivo, empresa_id, estabelecimento_id)
    VALUES ($1::date, false, '10:00', '22:00', 'Prova D1 P2', $2::uuid, $3::uuid) RETURNING id::text AS id`, [data, empresa, unidade]);
  return r.rows[0].id as string;
}
async function estado(a: Client, ids: Record<string, string>) {
  const r = await a.query("SELECT id::text AS id, ativo FROM bloqueios_agenda WHERE id = ANY ($1::uuid[])", [Object.values(ids)]);
  const lido = new Map(r.rows.map((x) => [x.id as string, x.ativo as boolean]));
  for (const [k, id] of Object.entries(ids)) assert.ok(lido.has(id), `bloqueio ${k} (${id}) não existe mais`);
  return Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, lido.get(id)!]));
}
/** Bloqueios ativos da data criados pela rota (fora dos ids da fixture), como (empresa, unidade). */
async function novos(a: Client, data: string, fixture: string[]) {
  const r = await a.query(`SELECT empresa_id::text AS e, estabelecimento_id::text AS u, dia_inteiro AS d FROM bloqueios_agenda
    WHERE ativo AND data = $1::date AND NOT (id = ANY ($2::uuid[])) ORDER BY estabelecimento_id NULLS FIRST`, [data, fixture]);
  return r.rows.map((x) => ({ e: x.e as string | null, u: x.u as string | null, d: x.d as boolean }));
}
const totalBloqueios = async (a: Client) => (await a.query("SELECT count(*)::int AS n, count(*) FILTER (WHERE ativo)::int AS ativos FROM bloqueios_agenda")).rows[0] as { n: number; ativos: number };
const agenda = (empresa: string, cfg: string, data: string, status: "bloqueado" | "livre", extra: Record<string, unknown> = {}) =>
  ({ empresaId: empresa, tipo: "agenda", data, configuracaoId: cfg, status, ...extra });

async function empresaNoRegime(a: Client) {
  const A = await cenario(a, 2);
  const [P, B] = A.unidades as [string, string];
  const rep = (await representante(a, A)).usuarioId;
  for (const u of [P, B]) await a.query(HABILITAR, [A.empresa, u, rep]);
  await regime(a, A.empresa, P, B, A.usuario);
  return { A, P, B, cfg: await turno(a, A.agendaCodigo), s: sessaoDe(A.usuario) };
}

test("cópia fixa da rota de a4363549 (blob conferido, LF)", () => {
  const t = Buffer.from(readFileSync(ROTA_ANTERIOR, "utf8").replace(/\r\n/g, "\n"), "utf8");
  assert.equal(createHash("sha1").update(Buffer.concat([Buffer.from(`blob ${t.length}\0`), t])).digest("hex"), BLOB_ANTERIOR);
});

test("§7.6 bloqueado: ESTA/TODAS gravam o alvo traduzido e substituem só o exato desse alvo", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    const { A, P, B, cfg, s } = await empresaNoRegime(a);
    const casos: Array<[string, string, string | undefined, "ESTA" | "TODAS", Record<string, boolean>, string | null]> = [
      ["ESTA vendo a principal", "2027-07-01", undefined, "ESTA", { nulo: true, deP: false, deB: true }, P],
      ["TODAS vendo B", "2027-07-02", B, "TODAS", { nulo: false, deP: true, deB: true }, null],
      ["ESTA vendo B", "2027-07-03", B, "ESTA", { nulo: true, deP: true, deB: false }, B],
      ["TODAS vendo a principal", "2027-07-04", undefined, "TODAS", { nulo: false, deP: true, deB: true }, null],
    ];
    for (const [caso, dia, unidadeId, aplicarA, esperado, gravada] of casos) {
      const ids = { nulo: await bloqueio(a, dia, A.empresa, null), deP: await bloqueio(a, dia, A.empresa, P), deB: await bloqueio(a, dia, A.empresa, B) };
      const r = await post(a, s, agenda(A.empresa, cfg, dia, "bloqueado", { ...(unidadeId ? { unidadeId } : {}), aplicarA }));
      assert.equal(r.status, 200, `${caso}: ${JSON.stringify(r.corpo)}`);
      assert.deepEqual(await estado(a, ids), esperado, `${caso}: só o exato do alvo sai`);
      assert.deepEqual(await novos(a, dia, Object.values(ids)), [{ e: A.empresa, u: gravada, d: false }], `${caso}: uma linha nova no alvo traduzido`);
    }
    // Sem bloqueio anterior: "só esta" vista da principal grava P e a vista de B continua livre dele.
    const dia5 = "2027-07-05";
    const r5 = await post(a, s, agenda(A.empresa, cfg, dia5, "bloqueado", { aplicarA: "ESTA" }));
    assert.equal(r5.status, 200, JSON.stringify(r5.corpo));
    assert.deepEqual(await novos(a, dia5, []), [{ e: A.empresa, u: P, d: false }]);
    const visaoB = await a.query(`SELECT count(*)::int AS n FROM bloqueios_agenda WHERE ativo AND data = $1::date
      AND kidmais062_bloqueio_aplica(empresa_id, estabelecimento_id, $2::uuid, $3::uuid)`, [dia5, A.empresa, B]);
    assert.equal(visaoB.rows[0].n, 0, "o bloqueio da principal não alcança B");
  });
});

test("§7.6 livre: segue no escopo visto; conflito de outro alcance recusa e nada muda", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    const { A, P, B, cfg, s } = await empresaNoRegime(a);
    // Principal com nulo, P e B: desativaria só o nulo; P sobra e conflita → 409 e os três ativos.
    const d1 = "2027-08-01";
    const ids1 = { nulo: await bloqueio(a, d1, A.empresa, null), deP: await bloqueio(a, d1, A.empresa, P), deB: await bloqueio(a, d1, A.empresa, B) };
    const r1 = await post(a, s, agenda(A.empresa, cfg, d1, "livre"));
    assert.deepEqual([r1.status, r1.corpo.codigo], [409, "BLOQUEIO_DE_OUTRO_ALCANCE"], JSON.stringify(r1.corpo));
    assert.deepEqual(await estado(a, ids1), { nulo: true, deP: true, deB: true }, "recusa desfaz: os três ativos");
    // Principal só com nulo e B: sai só o nulo; B fica (não alcança a principal).
    const d2 = "2027-08-02";
    const ids2 = { nulo: await bloqueio(a, d2, A.empresa, null), deB: await bloqueio(a, d2, A.empresa, B) };
    const r2 = await post(a, s, agenda(A.empresa, cfg, d2, "livre"));
    assert.equal(r2.status, 200, JSON.stringify(r2.corpo));
    assert.deepEqual(await estado(a, ids2), { nulo: false, deB: true });
    // B com nulo, P e B: o nulo conflitante → a recusa que já existia (texto do regime); nada muda.
    const d3 = "2027-08-03";
    const ids3 = { nulo: await bloqueio(a, d3, A.empresa, null), deP: await bloqueio(a, d3, A.empresa, P), deB: await bloqueio(a, d3, A.empresa, B) };
    const r3 = await post(a, s, agenda(A.empresa, cfg, d3, "livre", { unidadeId: B }));
    assert.deepEqual([r3.status, r3.corpo.codigo, r3.corpo.erro], [409, "BLOQUEIO_DE_OUTRO_ALCANCE",
      "Este horário está bloqueado para todas as unidades. Libere o bloqueio na unidade principal."], JSON.stringify(r3.corpo));
    assert.deepEqual(await estado(a, ids3), { nulo: true, deP: true, deB: true });
    // B com P e B: sai só o de B; o de P fica.
    const d4 = "2027-08-04";
    const ids4 = { deP: await bloqueio(a, d4, A.empresa, P), deB: await bloqueio(a, d4, A.empresa, B) };
    const r4 = await post(a, s, agenda(A.empresa, cfg, d4, "livre", { unidadeId: B }));
    assert.equal(r4.status, 200, JSON.stringify(r4.corpo));
    assert.deepEqual(await estado(a, ids4), { deP: true, deB: false });
    // "livre" com aplicarA qualquer: ignorado (não cria bloqueio).
    const d5 = "2027-08-05";
    const ids5 = { deB: await bloqueio(a, d5, A.empresa, B) };
    const r5 = await post(a, s, agenda(A.empresa, cfg, d5, "livre", { unidadeId: B, aplicarA: "QUALQUER" }));
    assert.equal(r5.status, 200, JSON.stringify(r5.corpo));
    assert.deepEqual(await estado(a, ids5), { deB: false });
  });
});

test("§7.6 sem aplicarA válido no regime: 400 antes da trava e de qualquer escrita (mutante k)", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    const { A, P, B, cfg, s } = await empresaNoRegime(a);
    const dia = "2027-09-01";
    const ids = { nulo: await bloqueio(a, dia, A.empresa, null), deP: await bloqueio(a, dia, A.empresa, P), deB: await bloqueio(a, dia, A.empresa, B) };
    const antes = await totalBloqueios(a);
    const corpos: Array<[string, Record<string, unknown>]> = [];
    for (const [vista, unidade] of [["principal", undefined], ["B", B]] as const) {
      for (const aplicarA of [undefined, null, "", "esta", "AMBAS", 1]) {
        const extra = { ...(unidade ? { unidadeId: unidade } : {}), ...(aplicarA === undefined ? {} : { aplicarA }) };
        corpos.push([`agenda ${vista} aplicarA=${JSON.stringify(aplicarA)}`, agenda(A.empresa, cfg, dia, "bloqueado", extra)]);
        corpos.push([`criar_bloqueio ${vista} aplicarA=${JSON.stringify(aplicarA)}`,
          { empresaId: A.empresa, ...extra, tipo: "criar_bloqueio", data: dia, escopo: "dia_inteiro", motivo: "Prova D1 P2" }]);
      }
    }
    for (const [caso, corpo] of corpos) {
      const r = await post(a, s, corpo);
      assert.deepEqual([r.status, r.corpo.codigo, r.corpo.erro], [400, "ALCANCE_DO_BLOQUEIO_OBRIGATORIO",
        "Escolha se o bloqueio vale para todas as unidades ou só para esta."], `${caso}: ${JSON.stringify(r.corpo)}`);
      const indevidas = r.sql.filter((q) => !CONTROLE.test(q) && DEPOIS_DA_RECUSA.test(q));
      assert.deepEqual(indevidas, [], `${caso}: nenhuma trava de configuração nem escrita antes da recusa`);
    }
    assert.deepEqual(await totalBloqueios(a), antes, "nenhuma linha nova nem alterada");
    assert.deepEqual(await estado(a, ids), { nulo: true, deP: true, deB: true });
  });
});

test("§7.6 criar_bloqueio: duplicado conferido no alvo traduzido", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    const { A, P, B, s } = await empresaNoRegime(a);
    const dia = "2027-10-01";
    const criar = (aplicarA: string, unidadeId?: string) =>
      ({ empresaId: A.empresa, ...(unidadeId ? { unidadeId } : {}), aplicarA, tipo: "criar_bloqueio", data: dia, escopo: "dia_inteiro", motivo: "Prova D1 P2" });
    const r1 = await post(a, s, criar("ESTA"));
    assert.equal(r1.status, 200, JSON.stringify(r1.corpo));
    assert.deepEqual(await novos(a, dia, []), [{ e: A.empresa, u: P, d: true }], "só esta vista da principal grava P");
    const r2 = await post(a, s, criar("ESTA"));
    assert.deepEqual([r2.status, r2.corpo.codigo], [409, "BLOQUEIO_DUPLICADO"], "o mesmo alvo (P) é duplicado");
    const r3 = await post(a, s, criar("TODAS"));
    assert.equal(r3.status, 200, `TODAS não é duplicado do de P: ${JSON.stringify(r3.corpo)}`);
    const r4 = await post(a, s, criar("ESTA", B));
    assert.equal(r4.status, 200, `ESTA vendo B não é duplicado do nulo: ${JSON.stringify(r4.corpo)}`);
    const r5 = await post(a, s, criar("TODAS", B));
    assert.deepEqual([r5.status, r5.corpo.codigo], [409, "BLOQUEIO_DUPLICADO"], "TODAS vendo B = o nulo, já existe");
    assert.deepEqual(await novos(a, dia, []), [{ e: A.empresa, u: null, d: true }, ...[{ e: A.empresa, u: P, d: true }, { e: A.empresa, u: B, d: true }]
      .sort((x, y) => (x.u! < y.u! ? -1 : 1))]);
  });
});

test("§7.8 GET e POST no regime: unidades = [B], regime.principalNome e o rótulo alcance nas duas vistas", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    const { A, P, B, cfg, s } = await empresaNoRegime(a);
    const nomeP = (await a.query("SELECT nome FROM estabelecimentos WHERE id = $1::uuid", [P])).rows[0].nome as string;
    const dia = "2027-11-01";
    const ids = { nulo: await bloqueio(a, dia, A.empresa, null), deP: await bloqueio(a, dia, A.empresa, P), deB: await bloqueio(a, dia, A.empresa, B) };
    const rotulos = (c: Config) => Object.fromEntries(c.bloqueios.filter((b) => Object.values(ids).includes(b.id))
      .map((b) => [Object.entries(ids).find(([, id]) => id === b.id)![0], b.alcance]));

    const gp = await get(a, s, { empresaId: A.empresa, data: dia });
    assert.equal(gp.status, 200, JSON.stringify(gp.corpo));
    assert.deepEqual(gp.corpo.unidades.map((u) => u.id), [B], "GET principal: só B na lista");
    assert.deepEqual(gp.corpo.regime, { principalNome: nomeP });
    assert.deepEqual(rotulos(gp.corpo), { nulo: "EMPRESA", deP: "UNIDADE" }, "vista da principal: todas + só esta (P); o de B não aparece");

    const gb = await get(a, s, { empresaId: A.empresa, data: dia, unidadeId: B });
    assert.equal(gb.status, 200, JSON.stringify(gb.corpo));
    assert.deepEqual(gb.corpo.unidades.map((u) => u.id), [B]);
    assert.deepEqual(gb.corpo.regime, { principalNome: nomeP });
    assert.deepEqual(rotulos(gb.corpo), { nulo: "EMPRESA", deB: "UNIDADE" }, "vista de B: todas + só esta (B); o de P não aparece");

    const p = await post(a, s, agenda(A.empresa, cfg, "2027-11-02", "bloqueado", { unidadeId: B, aplicarA: "ESTA" }));
    assert.equal(p.status, 200, JSON.stringify(p.corpo));
    assert.deepEqual(p.corpo.config!.unidades.map((u) => u.id), [B], "POST devolve a mesma lista do GET");
    assert.deepEqual(p.corpo.config!.regime, { principalNome: nomeP });
  });
});

test("C6 fora do regime: rota de a4363549 × nova, mesma resposta (só + regime: null) e a mesma gravação, qualquer aplicarA", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    const F = await cenario(a, 2);
    const [U1, U2] = F.unidades as [string, string];
    const rep = (await representante(a, F)).usuarioId;
    for (const u of [U1, U2]) await a.query(HABILITAR, [F.empresa, u, rep]);
    const cfg = await turno(a, F.agendaCodigo);
    const s = sessaoDe(F.usuario);
    // Astra r1 (P3): só o id do bloqueio criado na própria chamada vira "<novo>"; ids de unidades, configurações e bloqueios
    // que já existiam ficam como estão. Os carimbos de tempo saem.
    const idsDeBloqueios = async () => new Set((await a.query("SELECT id::text AS id FROM bloqueios_agenda")).rows.map((x) => x.id as string));
    const semVolateis = (c: unknown, novos: Set<string> = new Set()) => JSON.parse(JSON.stringify(c), (k, v) =>
      (["criadoEm", "atualizadoEm", "geradoEm"].includes(k) ? undefined : typeof v === "string" && novos.has(v) ? "<novo>" : v));
    const novosDesde = async (antes: Set<string>) => new Set([...(await idsDeBloqueios())].filter((id) => !antes.has(id)));
    const dia = "2027-12-01";
    const linhas = async () => (await a.query(`SELECT empresa_id::text AS e, estabelecimento_id::text AS u, dia_inteiro, horario_inicio::text, horario_fim::text, motivo, ativo
      FROM bloqueios_agenda WHERE data = $1::date ORDER BY estabelecimento_id NULLS FIRST, ativo`, [dia])).rows;
    // Astra r1 (P3): resultado fixado por operação (status, código e a unidade da linha nova ativa), além da igualdade.
    const operacoes: Array<[string, Record<string, unknown>, number, string | null, string | null]> = [
      ["agenda bloqueado (empresa)", agenda(F.empresa, cfg, dia, "bloqueado"), 200, null, null],
      ["agenda bloqueado (U2)", agenda(F.empresa, cfg, dia, "bloqueado", { unidadeId: U2 }), 200, null, U2],
      ["criar_bloqueio (U1)", { empresaId: F.empresa, unidadeId: U1, tipo: "criar_bloqueio", data: dia, escopo: "dia_inteiro", motivo: "Prova D1 P2" }, 200, null, U1],
      ["agenda livre (U2)", agenda(F.empresa, cfg, dia, "livre", { unidadeId: U2 }), 409, "BLOQUEIO_DE_OUTRO_ALCANCE", null],
    ];
    let comparados = 0;
    for (const [rotulo, op, statusEsperado, codigoEsperado, unidadeEsperada] of operacoes) {
      for (const aplicarA of [undefined, null, "TODAS", "ESTA", "INVALIDO"]) {
        const corpo = aplicarA === undefined ? op : { ...op, aplicarA };
        const antes = await idsDeBloqueios();
        await a.query("SAVEPOINT c6");
        const v = await post(a, s, corpo, "anterior");
        const gravadoAntes = await linhas();
        const novosV = await novosDesde(antes);
        await a.query("ROLLBACK TO SAVEPOINT c6");
        const n = await post(a, s, corpo, "nova");
        const gravadoDepois = await linhas();
        const novosN = await novosDesde(antes);
        const ativosNovos = (await a.query("SELECT estabelecimento_id::text AS u FROM bloqueios_agenda WHERE ativo AND id = ANY ($1::uuid[])", [[...novosN]])).rows.map((x) => x.u as string | null);
        await a.query("ROLLBACK TO SAVEPOINT c6");
        const caso = `${rotulo} aplicarA=${JSON.stringify(aplicarA)}`;
        assert.equal(n.status, v.status, `${caso}: status`);
        assert.equal(n.status, statusEsperado, `${caso}: status esperado (${JSON.stringify(n.corpo)})`);
        if (codigoEsperado) assert.equal(n.corpo.codigo, codigoEsperado, `${caso}: código`);
        assert.deepEqual(ativosNovos, statusEsperado === 200 ? [unidadeEsperada] : [], `${caso}: linha nova ativa no alvo esperado`);
        if (v.status !== 200) {
          // Recusa igual nas duas (ex.: liberar U2 com o bloqueio da empresa ativo): mesmo corpo e nada gravado.
          assert.deepEqual(n.corpo, v.corpo, `${caso}: mesma recusa`);
          assert.deepEqual(gravadoDepois, gravadoAntes, `${caso}: mesma gravação`);
          comparados++;
          continue;
        }
        assert.equal(n.corpo.config!.regime, null, `${caso}: fora do regime, regime: null`);
        const { regime: _r, ...configNova } = n.corpo.config!;
        void _r;
        assert.ok(!("regime" in v.corpo.config!), `${caso}: a rota anterior não tinha regime`);
        assert.deepEqual(semVolateis({ ...n.corpo, config: configNova }, novosN), semVolateis(v.corpo, novosV), `${caso}: mesmo corpo`);
        assert.deepEqual(gravadoDepois, gravadoAntes, `${caso}: mesma gravação`);
        comparados++;
      }
      // Estado entre operações: aplica a operação pela rota nova (sem aplicarA) para a próxima partir de um estado real.
      await post(a, s, op);
    }
    assert.equal(comparados, 20);
    // GET fora do regime: o mesmo corpo, só + regime: null.
    const consultas: Record<string, string>[] = [{ empresaId: F.empresa, data: dia }, { empresaId: F.empresa, data: dia, unidadeId: U1 }];
    for (const consulta of consultas) {
      const v = await get(a, s, consulta, "anterior"), n = await get(a, s, consulta, "nova");
      assert.equal(n.status, 200);
      assert.equal(n.corpo.regime, null);
      const { regime: _r, ...resto } = n.corpo;
      void _r;
      assert.deepEqual(semVolateis(resto), semVolateis(v.corpo), `GET ${JSON.stringify(consulta)}`);
    }
  });
});

test("C8 relatório da reconciliação com a 150 e o regime: conflito_bloqueio respeita empresa e unidade", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    const { A, P, B } = await empresaNoRegime(a);
    const X = await cenario(a, 1);
    for (const e of [A.empresa, X.empresa]) await travarConfiguracaoAgenda(a as never, e, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const base = await comercial(a, A.empresa);
    const cli = await cliente(a, A.empresa, "Cliente D1 P2", "61999990000");
    const contrato = async (data: string, unidade: string | null) => {
      const f = await fechamento(a, A.empresa, base, cli, { data, status: "CONTRATO_ASSINADO" });
      if (unidade) await a.query("UPDATE fechamentos SET estabelecimento_id = $2::uuid WHERE id = $1::uuid", [f, unidade]);
      return (await contratoAssinado(a, f, 4500, null)).contrato;
    };
    const diaInteiro = async (data: string, empresa: string, unidade: string | null) =>
      a.query(`INSERT INTO bloqueios_agenda (data, dia_inteiro, motivo, empresa_id, estabelecimento_id) VALUES ($1::date, true, 'Prova D1 P2 C8', $2::uuid, $3::uuid)`, [data, empresa, unidade]);
    const casos = {
      bComP: await contrato("2028-01-03", B),
      bComNulo: await contrato("2028-01-04", B),
      principalComP: await contrato("2028-01-05", null),
      outraEmpresa: await contrato("2028-01-06", null),
    };
    await diaInteiro("2028-01-03", A.empresa, P);
    await diaInteiro("2028-01-04", A.empresa, null);
    await diaInteiro("2028-01-05", A.empresa, P);
    await diaInteiro("2028-01-06", X.empresa, null);
    const porId = (linhas: Array<{ contrato_id: string; conflito_bloqueio: boolean }>) =>
      Object.fromEntries(Object.entries(casos).map(([k, id]) => [k, linhas.find((l) => l.contrato_id === id)?.conflito_bloqueio]));

    await a.query("SAVEPOINT leitura");
    const novo = porId(await relatorioReconciliacao(a) as never);
    await a.query("ROLLBACK TO SAVEPOINT leitura");
    assert.deepEqual(novo, { bComP: false, bComNulo: true, principalComP: true, outraEmpresa: false });
    const antigo = porId((await a.query(consultaDoRelatorio(false))).rows as never);
    assert.deepEqual(antigo, { bComP: true, bComNulo: true, principalComP: true, outraEmpresa: true }, "a consulta de antes marcava os quatro");
  });
});

test("C8 sem o predicado: a consulta é a de antes, byte a byte depois de normalizar espaços", () => {
  const anterior = ler("scripts/festa-019-reconciliar.mjs");
  assert.ok(!anterior.includes("SELECT c.id AS contrato_id"), "o script não tem mais a consulta embutida");
  const original = `SELECT c.id AS contrato_id,cf.versao_vigente_id,
      public.kidmais019_formalizacao(c.id,cf.versao_vigente_id) AS elegivel,
      EXISTS(SELECT 1 FROM festas ft WHERE ft.contrato_id=c.id AND ft.invalidada_em IS NOT NULL) AS possui_invalidada,
      EXISTS(SELECT 1 FROM public.kidmais_ocupacoes_operacionais(f.data_evento,f.data_evento) o
        WHERE o.fechamento_id<>f.id AND o.horario_inicio<f.horario_fim AND o.horario_fim>f.horario_inicio) AS conflito_contrato,
      EXISTS(SELECT 1 FROM bloqueios_agenda b WHERE b.ativo AND b.data=f.data_evento AND (b.dia_inteiro OR b.horario_inicio IS NULL OR b.horario_fim IS NULL OR (b.horario_inicio<f.horario_fim AND b.horario_fim>f.horario_inicio))) AS conflito_bloqueio
      FROM contratos c JOIN fechamentos f ON f.id=c.fechamento_id LEFT JOIN contrato_fluxos cf ON cf.contrato_id=c.id
      WHERE c.status='ASSINADO' AND NOT EXISTS(SELECT 1 FROM festas ft WHERE ft.contrato_id=c.id AND ft.invalidada_em IS NULL)
      ORDER BY c.id`;
  const norm = (q: string) => q.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")").trim();
  assert.equal(norm(consultaDoRelatorio(false)), norm(original));
  assert.equal(norm(consultaDoRelatorio(true)), norm(original.replace(
    "(b.horario_inicio<f.horario_fim AND b.horario_fim>f.horario_inicio))) AS conflito_bloqueio",
    "(b.horario_inicio<f.horario_fim AND b.horario_fim>f.horario_inicio)) AND public.kidmais062_bloqueio_aplica(b.empresa_id,b.estabelecimento_id,f.empresa_id,f.estabelecimento_id)) AS conflito_bloqueio")));
});

test("C8 banco anterior à 062: sondagem falsa → a consulta de antes; verdadeira → com o predicado (mesma transação)", async () => {
  for (const instalado of [false, true]) {
    const idas: string[] = [];
    const falso = { query: async (sql: string) => { idas.push(sql); return { rows: idas.length === 1 ? [{ instalado }] : [{ contrato_id: "x" }] }; } };
    const linhas = await relatorioReconciliacao(falso as never);
    assert.deepEqual(linhas, [{ contrato_id: "x" }]);
    assert.equal(idas.length, 2, "sondagem + consulta");
    assert.match(idas[0], /^SELECT to_regprocedure\('public\.kidmais062_bloqueio_aplica\(uuid,uuid,uuid,uuid\)'\) IS NOT NULL AS instalado$/);
    assert.equal(idas[1], consultaDoRelatorio(instalado));
  }
});
