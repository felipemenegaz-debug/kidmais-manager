import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from "../comercial/postgres-descartavel.ts";
import { cenario, representante } from "../../scripts/integracao-importados-test-support.ts";
import { carregarComBanco, executor, pedido } from "../marketing/harness-postgres.ts";
import * as escopoAtual from "./escopo.ts";
import { SONDAGEM_154 } from "../comercial/promocoes-pacote-db.ts";

/**
 * U2r passo 3 (LOCAL 01/12/2026): "marcar livre" e os escritores de bloqueios antigos no regime de várias unidades.
 * Modelo descartável 131 (tem a 062 e a 063, não tem a 139); a suíte instala 133, 138, 139 e 140 dentro de uma
 * transação desfeita. Critérios da seção 14 do plano (u2r-plano-tecnico.md), todos pela rota POST real:
 *  22  "livre" recusa quando sobra bloqueio ativo conflitante (cobre o turno, dia inteiro); encostar não recusa;
 *      GLOBAL conflitante tem precedência (BLOQUEIO_SEM_DONO) mesmo com o da EMPRESA antes na lista;
 *  23  BLOQUEIO_DE_OUTRO_ALCANCE com os dois textos; B com bloqueio e habilitação revogada (escopo nulo, fora do regime):
 *      a recusa nova e a saída (desativar_bloqueio pelo id);
 *  24  no regime, os escritores antigos recusam logo depois das travas de entrada, da concessão (FOR SHARE) e dos 403,
 *      antes da trava da configuração, das travas de habilitação/data/bloqueio e de qualquer INSERT/UPDATE (idas medidas);
 *  25  RESOLUCAO_FECHADA_NO_REGIME com o texto do plano;
 *  26  ids ativos depois de cada POST; geral + exato de C; só o geral; as recusas novas não chegam a montarConfigAdmin.
 * Inércia fora do regime: rota e escritores de cbd60862 (cópias fixas, blob conferido) contra os novos: mesmo status,
 * mesmo corpo e a mesma lista de SQL nos caminhos preservados. A única diferença é a recusa nova do "livre", provada à parte.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const BASE = [
  "database/checks/20261123_133_precheck.sql", "database/migrations/20261123_133_ocupacoes_por_empresa.sql", "database/checks/20261123_133_postcheck.sql",
  "database/checks/20261130_138_precheck.sql", "database/migrations/20261130_138_unidades_liberacao.sql", "database/checks/20261130_138_postcheck.sql",
  "database/checks/20261130_139_precheck.sql", "database/migrations/20261130_139_unidades_regime.sql", "database/checks/20261130_139_postcheck.sql",
  "database/checks/20261130_140_precheck.sql", "database/migrations/20261130_140_unidades_composicao.sql", "database/checks/20261130_140_postcheck.sql",
].map(ler);
const ROTA = "app/api/admin/disponibilidade/route.ts";
const ROTA_ANTERIOR = "lib/disponibilidade/rota-disponibilidade-anterior-cbd60862.ts.txt";
const LEGADOS_ANTERIOR = "lib/disponibilidade/bloqueios-legados-anterior-cbd60862.ts";
const BLOBS: Record<string, string> = {
  [ROTA_ANTERIOR]: "798c8625b05a71673034dc8954503b830039b149", // git rev-parse cbd60862:app/api/admin/disponibilidade/route.ts
  [LEGADOS_ANTERIOR]: "50fdbf7dae8e662739e467418d0d4206f6c6cd9c", // git rev-parse cbd60862:lib/disponibilidade/bloqueios-legados.ts
};
const HABILITAR = `INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
  VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova U2r')`;
const TEXTO_REGIME = "Este horário está bloqueado para todas as unidades. Libere o bloqueio na unidade principal.";
const TEXTO_OUTRO = "Este horário continua bloqueado por outro bloqueio desta data. Desative esse bloqueio na lista de bloqueios do dia.";
const TEXTO_SEM_DONO = "Este horário tem um bloqueio anterior à separação da agenda por empresa. Ele só pode ser liberado depois da atribuição do dono.";
const TEXTO_FECHADA = "A liberação de bloqueios antigos pelo painel está fechada para empresas com mais de uma unidade.";
// Ida da lista de bloqueios do dia (listarBloqueiosAtivosPorPeriodo) e as de montarConfigAdmin (listarTodosBloqueiosAtivos, código da empresa).
const LISTA_DO_DIA = /FROM bloqueios_agenda\s+WHERE ativo = true\s+AND data BETWEEN \$1::date AND \$2::date/;
const LISTA_TODOS = /FROM bloqueios_agenda\s+WHERE ativo = true\s+AND kidmais062_bloqueio_aplica\(empresa_id, estabelecimento_id, \$1::uuid, \$2::uuid\)/;
const CODIGO_EMPRESA = /^SELECT codigo FROM public\.empresas WHERE id = \$1::uuid$/;
const CONTROLE = /^(SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT) /;
// O que o critério 24 proíbe antes da recusa no regime.
const DEPOIS_DA_RECUSA = /pg_locks|kidmais062_travar_habilitacao|kidmais:agenda:'|^\s*INSERT|^\s*UPDATE/;

type Rota = { POST(r: unknown): Promise<Response> };
type Corpo = { ok: boolean; codigo?: string; erro?: string; config?: { bloqueios: { id: string }[] } & Record<string, unknown> };
type Sessao = { usuario_id: string; papel: string; autenticado_em: string; consultado_em: string };

function clienteContado(a: Client) {
  const sql: string[] = [];
  const c = { query: (text: string, values?: unknown[]) => { sql.push(text); return a.query(text, values); } } as unknown as Client;
  return { c, sql };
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
  await a.query("SET CONSTRAINTS ALL IMMEDIATE");
  await a.query("SET CONSTRAINTS ALL DEFERRED");
  for (const sql of BASE) await a.query(semTransacaoExplicita(sql));
}
async function regime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query("ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda");
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture U2r')`,
    [empresa, principal, b, ator]);
  await a.query("ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda");
  assert.equal((await a.query("SELECT tgenabled FROM pg_trigger WHERE tgname = 'kidmais_139_guarda'")).rows[0].tgenabled, "O", "guarda da 139 religada");
}
const agora = () => new Date().toISOString();
const sessaoDe = (usuario: string, autenticadoEm = agora()): Sessao => ({ usuario_id: usuario, papel: "ADMINISTRATIVO", autenticado_em: autenticadoEm, consultado_em: agora() });
async function conceder(a: Client, usuario: string) {
  await a.query("INSERT INTO plataforma_desenvolvedores (usuario_id, concedido_por, motivo) VALUES ($1, 'Teste U2r p3', 'Concessão sintética da prova U2r p3')", [usuario]);
}

/** POST real da rota (antiga: cópia fixa de cbd60862 com os escritores de cbd60862 injetados). */
async function post(a: Client, sessao: Sessao, corpo: Record<string, unknown>, versao: "antigo" | "novo" = "novo") {
  const { c, sql } = clienteContado(a);
  const cache = new Map();
  const extras: Record<string, unknown> = {
    "http/admin-crm-api": {
      exigirApiAdminCrmDisponivel: async () => sessao,
      contextoCrmDaRequest: () => ({ usuarioId: sessao.usuario_id, origem: "CRM_INTERNO", requestId: randomUUID(), ip: null, userAgent: "u2r-p3" }),
    },
  };
  if (versao === "antigo") extras["lib/disponibilidade/bloqueios-legados"] = carregarComBanco(LEGADOS_ANTERIOR, c, () => sessao, {}, cache);
  const rota = carregarComBanco(versao === "antigo" ? ROTA_ANTERIOR : ROTA, c, () => sessao, extras, cache) as unknown as Rota;
  const r = await rota.POST(pedido("http://localhost/api/admin/disponibilidade", corpo, "POST"));
  return { status: r.status, corpo: await r.json() as Corpo, sql };
}

type Bloq = { data: string; dia?: boolean; ini?: string; fim?: string; empresa?: string | null; unidade?: string | null; autor?: string | null };
async function bloqueio(a: Client, b: Bloq) {
  const r = await a.query(`INSERT INTO bloqueios_agenda (data, dia_inteiro, horario_inicio, horario_fim, motivo, criado_por_usuario_id, empresa_id, estabelecimento_id)
    VALUES ($1::date, $2, $3::time, $4::time, 'Prova U2r p3', $5::uuid, $6::uuid, $7::uuid) RETURNING id::text AS id`,
  [b.data, b.dia ?? false, b.dia ? null : b.ini ?? "10:00", b.dia ? null : b.fim ?? "22:00", b.autor ?? null, b.empresa ?? null, b.unidade ?? null]);
  return r.rows[0].id as string;
}
/**
 * `ativo` lido de cada id, na ordem dos dados de entrada, para comparar com deepEqual. Lê todas as linhas pedidas (ativas
 * ou não) e falha se algum id não existir: um bloqueio apagado nunca passa por "inativo".
 */
async function estado(a: Client, ids: Record<string, string>) {
  const r = await a.query("SELECT id::text AS id, ativo FROM bloqueios_agenda WHERE id = ANY ($1::uuid[])", [Object.values(ids)]);
  const lido = new Map(r.rows.map((x) => [x.id as string, x.ativo as boolean]));
  for (const [k, id] of Object.entries(ids)) assert.ok(lido.has(id), `bloqueio ${k} (${id}) não existe mais: apagado`);
  return Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, lido.get(id)!]));
}
/**
 * Ids dos bloqueios ativos da data que alcançam o escopo (empresa, unidade), pela regra do banco (139). Responde só "o que
 * ainda bloqueia"; cada uso vem junto de `estado` sobre os mesmos ids, que falha se algum deles tiver sido apagado.
 */
async function alcancam(a: Client, data: string, empresa: string, unidade: string | null) {
  const r = await a.query(`SELECT id::text AS id FROM bloqueios_agenda WHERE ativo AND data = $1::date
    AND kidmais062_bloqueio_aplica(empresa_id, estabelecimento_id, $2::uuid, $3::uuid) ORDER BY id`, [data, empresa, unidade]);
  return r.rows.map((x) => x.id as string);
}
/** Resoluções gravadas para o bloqueio (agenda_062_bloqueios_resolucao). Usada só onde o esperado é 0 e junto da conferência de que o bloqueio existe. */
async function resolucoes(a: Client, bloqueioId: string) {
  return (await a.query("SELECT count(*)::int AS n FROM agenda_062_bloqueios_resolucao WHERE bloqueio_id = $1::uuid", [bloqueioId])).rows[0].n as number;
}
/** Recusa nova: código, texto e nenhuma ida de montarConfigAdmin; a última ida útil é a lista do dia. */
function recusaNova(r: Awaited<ReturnType<typeof post>>, codigo: string, texto: string, caso: string) {
  assert.deepEqual([r.status, r.corpo.codigo, r.corpo.erro], [409, codigo, texto], `${caso}: ${JSON.stringify(r.corpo)}`);
  assert.ok(!r.sql.some((s) => LISTA_TODOS.test(s) || CODIGO_EMPRESA.test(s)), `${caso}: não chega a montarConfigAdmin`);
  const uteis = r.sql.filter((s) => !CONTROLE.test(s));
  assert.match(uteis.at(-1)!, LISTA_DO_DIA, `${caso}: a recusa vem logo depois da lista do dia`);
}
async function turno(a: Client, codigo: string) {
  return (await a.query("SELECT id::text AS id FROM configuracao_agenda WHERE codigo = $1", [codigo])).rows[0].id as string;
}
const livre = (empresa: string, configuracaoId: string, data: string, unidadeId?: string) =>
  ({ empresaId: empresa, ...(unidadeId ? { unidadeId } : {}), tipo: "agenda", data, configuracaoId, status: "livre" });
const resumo = (sql: string[]) => sql.filter((s) => !CONTROLE.test(s)).map((s) => s.replace(/\s+/g, " ").trim().slice(0, 110));

test("cópias fixas de cbd60862 (blob conferido, LF)", () => {
  for (const [arquivo, blob] of Object.entries(BLOBS)) {
    const t = Buffer.from(readFileSync(arquivo, "utf8").replace(/\r\n/g, "\n"), "utf8");
    assert.equal(createHash("sha1").update(Buffer.concat([Buffer.from(`blob ${t.length}\0`), t])).digest("hex"), blob, arquivo);
  }
});

test("critério 22: cobre o turno, dia inteiro, encostar, GLOBAL + EMPRESA com a da EMPRESA antes (fora do regime, pela rota)", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    await instalarBase(a);
    const E = await cenario(a, 1);
    const [U] = E.unidades as [string];
    const rep = (await representante(a, E)).usuarioId;
    await a.query(HABILITAR, [E.empresa, U, rep]);
    const cfg = await turno(a, E.agendaCodigo); // 10:00–22:00, global
    const s = sessaoDe(E.usuario);
    const doEscopo = { empresa: E.empresa, unidade: U };

    // Cobre o turno (09:00–23:00) e dia inteiro: recusa; o exato do escopo (que seria desativado) continua ativo.
    const porDia: Record<string, Record<string, string>> = {};
    for (const [caso, dia, extra] of [["cobre o turno", "2027-04-01", { ini: "09:00", fim: "23:00" }], ["dia inteiro", "2027-04-02", { dia: true }],
      ["sobrepõe o início", "2027-04-03", { ini: "08:00", fim: "10:30" }]] as const) {
      const ids = { exato: await bloqueio(a, { data: dia, ...doEscopo }), resto: await bloqueio(a, { data: dia, ...doEscopo, ...extra }) };
      const r = await post(a, s, livre(E.empresa, cfg, dia));
      recusaNova(r, "BLOQUEIO_DE_OUTRO_ALCANCE", TEXTO_OUTRO, caso);
      assert.deepEqual(await estado(a, ids), { exato: true, resto: true }, `${caso}: nada muda`);
      porDia[dia] = ids;
    }
    // Encostar (22:00–23:00 e 08:00–10:00) não conflita: sucesso, o exato sai e os que encostam ficam.
    const dia4 = "2027-04-04";
    const ids4 = { exato: await bloqueio(a, { data: dia4, ...doEscopo }), depois: await bloqueio(a, { data: dia4, ...doEscopo, ini: "22:00", fim: "23:00" }),
      antes: await bloqueio(a, { data: dia4, ...doEscopo, ini: "08:00", fim: "10:00" }) };
    const r4 = await post(a, s, livre(E.empresa, cfg, dia4));
    assert.equal(r4.status, 200, JSON.stringify(r4.corpo));
    assert.deepEqual(await estado(a, ids4), { exato: false, depois: true, antes: true });

    // GLOBAL + EMPRESA: a da EMPRESA (dia inteiro) vem antes na lista; a GLOBAL (11–13) conflita depois. Precedência: SEM_DONO.
    const dia5 = "2027-04-05";
    const ids5 = { exato: await bloqueio(a, { data: dia5, ...doEscopo }), empresa: await bloqueio(a, { data: dia5, empresa: E.empresa, dia: true }),
      global: await bloqueio(a, { data: dia5, ini: "11:00", fim: "13:00" }) };
    const ordem = await a.query(`SELECT id::text AS id FROM bloqueios_agenda WHERE ativo AND data = $1::date AND kidmais062_bloqueio_aplica(empresa_id, estabelecimento_id, $2::uuid, $3::uuid)
      ORDER BY data ASC, dia_inteiro DESC, horario_inicio ASC NULLS FIRST, criado_em ASC`, [dia5, E.empresa, U]);
    assert.deepEqual(ordem.rows.map((x) => x.id), [ids5.empresa, ids5.exato, ids5.global], "a da EMPRESA vem antes da GLOBAL na lista lida");
    const r5 = await post(a, s, livre(E.empresa, cfg, dia5));
    recusaNova(r5, "BLOQUEIO_SEM_DONO", TEXTO_SEM_DONO, "GLOBAL + EMPRESA");
    assert.deepEqual(await estado(a, ids5), { exato: true, empresa: true, global: true });
    // Também com as duas cronometradas: EMPRESA 09–12 antes da GLOBAL 11–13.
    const dia6 = "2027-04-06";
    const ids6 = { empresa: await bloqueio(a, { data: dia6, empresa: E.empresa, ini: "09:00", fim: "12:00" }), global: await bloqueio(a, { data: dia6, ini: "11:00", fim: "13:00" }) };
    recusaNova(await post(a, s, livre(E.empresa, cfg, dia6)), "BLOQUEIO_SEM_DONO", TEXTO_SEM_DONO, "GLOBAL + EMPRESA cronometradas");
    assert.deepEqual(await estado(a, ids6), { empresa: true, global: true });
    // GLOBAL de dia inteiro: antes passava (só a GLOBAL exata recusava); agora SEM_DONO (efeito declarado).
    const dia7 = "2027-04-07";
    const ids7 = { global: await bloqueio(a, { data: dia7, dia: true }) };
    recusaNova(await post(a, s, livre(E.empresa, cfg, dia7)), "BLOQUEIO_SEM_DONO", TEXTO_SEM_DONO, "GLOBAL de dia inteiro");
    assert.deepEqual(await estado(a, ids7), { global: true });

    // Contraste com a rota de cbd60862 (dentro de savepoint, desfeito): respondia sucesso com o horário ainda bloqueado.
    // Estado por id logo depois de cada POST antigo (antes do desfazer) e de novo depois do desfazer.
    const contraste: Array<[string, Record<string, string>, Record<string, boolean>]> = [
      ["2027-04-01", porDia["2027-04-01"]!, { exato: false, resto: true }],
      ["2027-04-02", porDia["2027-04-02"]!, { exato: false, resto: true }],
      ["2027-04-05", ids5, { exato: false, empresa: true, global: true }],
      ["2027-04-07", ids7, { global: true }],
    ];
    for (const [dia, idsDia, depoisAntiga] of contraste) {
      const antes = await estado(a, idsDia);
      await a.query("SAVEPOINT contraste");
      const v = await post(a, s, livre(E.empresa, cfg, dia), "antigo");
      const depois = await estado(a, idsDia);
      await a.query("ROLLBACK TO SAVEPOINT contraste");
      console.log(`U2r p3 crit. 22 contraste ${dia}: antiga ${v.status} ${v.corpo.codigo ?? "ok"}`);
      assert.equal(v.status, 200, `antiga em ${dia}: sucesso com bloqueio conflitante`);
      assert.deepEqual(depois, depoisAntiga, `antiga em ${dia}: o exato sai e o conflitante fica`);
      assert.deepEqual(await estado(a, idsDia), antes, `${dia}: o desfazer devolve o estado`);
    }
  });
});

test("critério 23: B com bloqueio e habilitação revogada (escopo nulo, fora do regime): recusa nova e saída por desativar_bloqueio", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    await instalarBase(a);
    const F = await cenario(a, 1);
    const [B] = F.unidades as [string];
    const rep = (await representante(a, F)).usuarioId;
    await a.query(HABILITAR, [F.empresa, B, rep]);
    const cfg = await turno(a, F.agendaCodigo);
    const dia = "2027-05-01";
    const doB = await bloqueio(a, { data: dia, empresa: F.empresa, unidade: B, autor: F.usuario });
    await a.query(`UPDATE agenda_062_unidades_habilitacao SET revogada_em = clock_timestamp(), revogada_por = $2::uuid, revogada_papel = 'REPRESENTANTE_AUTORIZADO',
      motivo_revogacao = 'Revogação da prova U2r p3' WHERE estabelecimento_id = $1::uuid AND revogada_em IS NULL`, [B, rep]);
    const lido = await escopoAtual.escopoEUnidadesDaEmpresa(executor(a), F.empresa, null);
    assert.deepEqual([lido.escopo.estabelecimentoId, lido.emRegime, lido.unidades.length], [null, false, 0], "escopo nulo, fora do regime, sem unidade elegível");
    const s = sessaoDe(F.usuario);

    await a.query("SAVEPOINT contraste");
    const v = await post(a, s, livre(F.empresa, cfg, dia), "antigo");
    assert.equal(v.status, 200, "antes: sucesso");
    assert.deepEqual(await estado(a, { doB }), { doB: true }, "antes: sucesso com o bloqueio de B ainda ativo");
    await a.query("ROLLBACK TO SAVEPOINT contraste");
    assert.deepEqual(await estado(a, { doB }), { doB: true }, "o desfazer devolve o estado");

    const r = await post(a, s, livre(F.empresa, cfg, dia));
    recusaNova(r, "BLOQUEIO_DE_OUTRO_ALCANCE", TEXTO_OUTRO, "B revogada");
    assert.doesNotMatch(r.corpo.erro!, /escolher a unidade/i);
    assert.deepEqual(await estado(a, { doB }), { doB: true });
    // Saída: desativar_bloqueio pelo id, no mesmo escopo nulo.
    const d = await post(a, s, { empresaId: F.empresa, tipo: "desativar_bloqueio", bloqueioId: doB });
    assert.equal(d.status, 200, JSON.stringify(d.corpo));
    assert.deepEqual(await estado(a, { doB }), { doB: false });
    const r2 = await post(a, s, livre(F.empresa, cfg, dia));
    assert.equal(r2.status, 200, JSON.stringify(r2.corpo));
    assert.deepEqual(await estado(a, { doB }), { doB: false }, "depois de r2: o de B continua inativo");
    assert.deepEqual(await alcancam(a, dia, F.empresa, null), [], "depois de r2: nada ativo alcança o escopo nulo");
  });
});

test("critérios 23 e 26 no regime: geral + exato de C; só o geral; textos; ids ativos depois de cada POST", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    await instalarBase(a);
    const A = await cenario(a, 3);
    const [P, B, C] = A.unidades as [string, string, string];
    const rep = (await representante(a, A)).usuarioId;
    for (const u of [P, B, C]) await a.query(HABILITAR, [A.empresa, u, rep]);
    await regime(a, A.empresa, P, B, A.usuario);
    const cfg = await turno(a, A.agendaCodigo);
    const s = sessaoDe(A.usuario);

    // Geral (empresa, unidade nula = principal no regime) + exato de C.
    const dia = "2027-06-01";
    const ids = { geral: await bloqueio(a, { data: dia, empresa: A.empresa }), deC: await bloqueio(a, { data: dia, empresa: A.empresa, unidade: C }) };
    const rC = await post(a, s, livre(A.empresa, cfg, dia, C));
    recusaNova(rC, "BLOQUEIO_DE_OUTRO_ALCANCE", TEXTO_REGIME, "C com o geral");
    assert.doesNotMatch(rC.corpo.erro!, /escolher a unidade/i);
    assert.deepEqual(await estado(a, ids), { geral: true, deC: true }, "409 e os dois continuam ativos");
    const rB = await post(a, s, livre(A.empresa, cfg, dia, B));
    recusaNova(rB, "BLOQUEIO_DE_OUTRO_ALCANCE", TEXTO_REGIME, "B com o geral");
    assert.deepEqual(await estado(a, ids), { geral: true, deC: true });
    const rP = await post(a, s, livre(A.empresa, cfg, dia));
    assert.equal(rP.status, 200, JSON.stringify(rP.corpo));
    assert.deepEqual(await estado(a, ids), { geral: false, deC: true }, "pela principal só o geral sai; o exato de C fica");
    // C ainda bloqueada pelo próprio exato: livre por C agora tira o exato e responde sucesso.
    const rC2 = await post(a, s, livre(A.empresa, cfg, dia, C));
    assert.equal(rC2.status, 200, JSON.stringify(rC2.corpo));
    assert.deepEqual(await estado(a, ids), { geral: false, deC: false });

    // Só o geral: liberar pela principal deixa C livre.
    const dia2 = "2027-06-02";
    const so = { geral: await bloqueio(a, { data: dia2, empresa: A.empresa }) };
    const rP2 = await post(a, s, livre(A.empresa, cfg, dia2));
    assert.equal(rP2.status, 200, JSON.stringify(rP2.corpo));
    assert.deepEqual(await estado(a, so), { geral: false });
    assert.deepEqual(await alcancam(a, dia2, A.empresa, C), [], "nenhum bloqueio ativo alcança C");
    const rC3 = await post(a, s, livre(A.empresa, cfg, dia2, C));
    assert.equal(rC3.status, 200, "C livre");
    assert.deepEqual(await estado(a, so), { geral: false }, "depois de rC3: o geral continua inativo");
    assert.deepEqual(await alcancam(a, dia2, A.empresa, C), [], "depois de rC3: nenhum bloqueio ativo alcança C");
    assert.deepEqual(await alcancam(a, dia2, A.empresa, null), [], "depois de rC3: nada alcança a principal");

    // Regime, de C, com um bloqueio de B (não alcança C) e um de C cobrindo o turno: texto de "outro bloqueio" (não da empresa).
    const dia3 = "2027-06-03";
    const ids3 = { deB: await bloqueio(a, { data: dia3, empresa: A.empresa, unidade: B }), cobreC: await bloqueio(a, { data: dia3, empresa: A.empresa, unidade: C, dia: true }) };
    recusaNova(await post(a, s, livre(A.empresa, cfg, dia3, C)), "BLOQUEIO_DE_OUTRO_ALCANCE", TEXTO_OUTRO, "C com o próprio dia inteiro");
    assert.deepEqual(await estado(a, ids3), { deB: true, cobreC: true });
    // Pela principal, nenhum dos dois alcança: sucesso e nada muda.
    const rP3 = await post(a, s, livre(A.empresa, cfg, dia3));
    assert.equal(rP3.status, 200);
    assert.deepEqual(await estado(a, ids3), { deB: true, cobreC: true });
  });
});

test("critérios 24 e 25: escritores antigos no regime recusam depois das travas de entrada, da concessão e dos 403, antes de tudo o mais (idas medidas)", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    await instalarBase(a);
    const A = await cenario(a, 3), X = await cenario(a, 1);
    const [P, B, C] = A.unidades as [string, string, string];
    const [X1] = X.unidades as [string];
    const repA = (await representante(a, A)).usuarioId, repX = (await representante(a, X)).usuarioId;
    for (const u of [P, B, C]) await a.query(HABILITAR, [A.empresa, u, repA]);
    await a.query(HABILITAR, [X.empresa, X1, repX]);
    await regime(a, A.empresa, P, B, A.usuario);
    await conceder(a, A.usuario);
    await conceder(a, X.usuario);
    const dia = "2027-07-01";
    const legadoA = await bloqueio(a, { data: dia, autor: A.usuario });
    const legadoX = await bloqueio(a, { data: "2027-07-02", autor: X.usuario });
    const motivo = "Atribuição da prova U2r p3";
    const linhas: string[] = [];
    const registrar = (nome: string, r: Awaited<ReturnType<typeof post>>) => {
      linhas.push(`${nome}: ${r.status} ${r.corpo.codigo ?? "ok"} | ${resumo(r.sql).length} idas`);
      resumo(r.sql).forEach((s, i) => linhas.push(`  ${String(i + 1).padStart(2)} ${s}`));
    };

    // 403 continuam antes da recusa do regime (mesma ordem): sem concessão e sem reautenticação.
    // Depois de CADA 403/409: legadoA ativo, sem dono e sem resolução gravada (critério 26).
    const intacto = async (caso: string) => {
      assert.deepEqual(await estado(a, { legadoA }), { legadoA: true }, `${caso}: legadoA continua ativo`);
      assert.equal((await a.query("SELECT count(*)::int AS n FROM bloqueios_agenda WHERE id = $1::uuid AND empresa_id IS NULL AND estabelecimento_id IS NULL", [legadoA])).rows[0].n, 1,
        `${caso}: legadoA continua sem dono`);
      assert.equal(await resolucoes(a, legadoA), 0, `${caso}: nenhuma resolução gravada`);
    };
    const semConcessao = (await representante(a, A)).usuarioId;
    const r403a = await post(a, sessaoDe(semConcessao), { empresaId: A.empresa, unidadeId: C, tipo: "resolver_bloqueio_legado", bloqueioId: legadoA, motivo });
    assert.deepEqual([r403a.status, r403a.corpo.codigo], [403, "SEM_AUTORIDADE"]);
    await intacto("403 SEM_AUTORIDADE");
    const r403b = await post(a, sessaoDe(A.usuario, new Date(Date.now() - 3_600_000).toISOString()),
      { empresaId: A.empresa, unidadeId: C, tipo: "resolver_bloqueio_legado", bloqueioId: legadoA, motivo });
    assert.deepEqual([r403b.status, r403b.corpo.codigo], [403, "REAUTENTICACAO"]);
    await intacto("403 REAUTENTICACAO");

    // Escritor da plataforma: sessão válida, concessão e argumentos válidos (C habilitada, motivo).
    for (const [nome, unidadeId] of [["plataforma no regime, de C", C], ["plataforma no regime, da principal", undefined]] as const) {
      const r = await post(a, sessaoDe(A.usuario), { empresaId: A.empresa, ...(unidadeId ? { unidadeId } : {}), tipo: "resolver_bloqueio_legado", bloqueioId: legadoA, motivo });
      registrar(nome, r);
      assert.deepEqual([r.status, r.corpo.codigo, r.corpo.erro], [409, "RESOLUCAO_FECHADA_NO_REGIME", TEXTO_FECHADA], `${nome}: ${JSON.stringify(r.corpo)}`);
      const uteis = r.sql.filter((s) => !CONTROLE.test(s));
      assert.match(uteis.at(-1)!, /FOR SHARE OF d$/, `${nome}: a última ida é a leitura da concessão (FOR SHARE)`);
      assert.match(uteis.at(-2)!, /to_regclass\('public\.plataforma_desenvolvedores'\)/);
      assert.ok(!uteis.some((s) => DEPOIS_DA_RECUSA.test(s)), `${nome}: nenhuma trava de configuração/habilitação/data/bloqueio nem escrita`);
      await intacto(nome);
    }
    // Escritor da empresa (desativar_bloqueio de bloqueio antigo): recusa antes da investigação de propriedade.
    for (const [nome, unidadeId] of [["empresa no regime, de C", C], ["empresa no regime, da principal", undefined]] as const) {
      const r = await post(a, sessaoDe(A.usuario), { empresaId: A.empresa, ...(unidadeId ? { unidadeId } : {}), tipo: "desativar_bloqueio", bloqueioId: legadoA, motivo });
      registrar(nome, r);
      assert.deepEqual([r.status, r.corpo.codigo, r.corpo.erro], [409, "RESOLUCAO_FECHADA_NO_REGIME", TEXTO_FECHADA], `${nome}: ${JSON.stringify(r.corpo)}`);
      const uteis = r.sql.filter((s) => !CONTROLE.test(s));
      assert.match(uteis.at(-1)!, /^SELECT id FROM bloqueios_agenda WHERE id=\$1::uuid AND empresa_id IS NULL AND ativo$/, `${nome}: última ida = bloqueioLegadoSemDono da rota`);
      assert.ok(!uteis.some((s) => /pg_locks|kidmais062_travar_habilitacao|kidmais:agenda:'|^\s*INSERT|^\s*UPDATE|FROM memberships m WHERE m\.usuario_id|criado_por_usuario_id::text FROM bloqueios_agenda/.test(s)),
        `${nome}: nada da investigação de propriedade, travas ou escrita`);
      await intacto(nome);
    }

    // Fora do regime (X, uma unidade): o mesmo começo (mesmos textos e ordem) e, depois, a trava da configuração.
    for (const [nome, tipo, recusa] of [["plataforma fora do regime", "resolver_bloqueio_legado", "resolver"], ["empresa fora do regime", "desativar_bloqueio", "empresa"]] as const) {
      await a.query("SAVEPOINT fora");
      const r = await post(a, sessaoDe(X.usuario), { empresaId: X.empresa, tipo, bloqueioId: legadoX, motivo });
      // Estado logo depois do POST (antes do desfazer): legadoX atribuído a X/X1, inativo, com uma resolução de X.
      const atribuido = (await a.query(`SELECT ativo, empresa_id::text AS empresa, estabelecimento_id::text AS unidade,
        (SELECT empresa_id::text FROM agenda_062_bloqueios_resolucao WHERE bloqueio_id = b.id) AS resolucao FROM bloqueios_agenda b WHERE id = $1::uuid`, [legadoX])).rows[0];
      await a.query("ROLLBACK TO SAVEPOINT fora");
      registrar(nome, r);
      assert.equal(r.status, 200, `${nome}: ${JSON.stringify(r.corpo)}`);
      assert.deepEqual(atribuido, { ativo: false, empresa: X.empresa, unidade: X1, resolucao: X.empresa }, `${nome}: estado depois do POST`);
      await a.query("SAVEPOINT dentro");
      const noRegime = await post(a, sessaoDe(A.usuario), { empresaId: A.empresa, unidadeId: C, tipo, bloqueioId: legadoA, motivo });
      assert.equal(noRegime.status, 409, `${nome}: no regime recusa`);
      await intacto(`${nome}, contraparte no regime`);
      await a.query("ROLLBACK TO SAVEPOINT dentro");
      const ur = noRegime.sql.filter((s) => !CONTROLE.test(s)), uf = r.sql.filter((s) => !CONTROLE.test(s));
      assert.deepEqual(uf.slice(0, ur.length), ur, `${nome}: mesmo começo (idas ${ur.length}) dentro e fora do regime`);
      assert.match(uf[ur.length]!, /pg_locks/, `${nome}: fora do regime a próxima ida é a guarda da trava da configuração (${recusa})`);
    }
    console.log(`U2r p3 crit. 24 idas por etapa:\n${linhas.join("\n")}`);
  });
});

/** Antigo × novo: mesmo status, mesmo corpo (ids de bloqueios criados na chamada normalizados) e a mesma lista de SQL. */
async function compararPar(a: Client, sessao: Sessao, nome: string, preparar: () => Promise<Record<string, unknown>>) {
  await a.query("SAVEPOINT caso");
  try {
    const corpo = await preparar();
    const antes = new Set((await a.query("SELECT id::text AS id FROM bloqueios_agenda")).rows.map((x) => x.id as string));
    const norm = (c: Corpo) => JSON.parse(JSON.stringify(c).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
      (id) => (c.config?.bloqueios.some((b) => b.id === id) && !antes.has(id) ? "<novo>" : id)));
    // Estado logo depois de cada POST (critério 26): ids ativos dos que já existiam, dono de cada um, quantos novos
    // ativos e as resoluções gravadas. Antigo e novo têm de deixar o mesmo estado.
    const retrato = async () => {
      const r = await a.query(`SELECT id::text AS id, ativo, empresa_id::text AS empresa, estabelecimento_id::text AS unidade FROM bloqueios_agenda ORDER BY id`);
      const velhos = r.rows.filter((x) => antes.has(x.id)).map((x) => `${x.id}:${x.ativo}:${x.empresa}:${x.unidade}`);
      const novos = r.rows.filter((x) => !antes.has(x.id)).map((x) => `<novo>:${x.ativo}:${x.empresa}:${x.unidade}`).sort();
      const res = (await a.query("SELECT bloqueio_id::text || ':' || empresa_id::text || ':' || coalesce(estabelecimento_id::text, '-') AS l FROM agenda_062_bloqueios_resolucao ORDER BY 1")).rows.map((x) => x.l as string);
      return { velhos, novos, res };
    };
    const inicial = await retrato();
    await a.query("SAVEPOINT par");
    const v = await post(a, sessao, corpo, "antigo");
    const ev = await retrato();
    await a.query("ROLLBACK TO SAVEPOINT par");
    assert.deepEqual(await retrato(), inicial, `${nome}: o desfazer devolve o estado`);
    const n = await post(a, sessao, corpo, "novo");
    const en = await retrato();
    // D1 P2: a rota nova acrescenta config.regime (null fora do regime); o resto é o mesmo corpo.
    const cfgNova = n.corpo.config as (Record<string, unknown> | undefined);
    if (cfgNova) { assert.equal(cfgNova.regime, null, `${nome}: fora do regime, regime: null`); delete cfgNova.regime; }
    assert.deepEqual([n.status, norm(n.corpo)], [v.status, norm(v.corpo)], `${nome}: resposta`);
    // Promoções no pacote, fase 2 (#732, 13a0eddd): a rota nova lê as promoções da empresa e, sem a 154 (todos os modelos
    // desta suíte), só faz a sondagem de catálogo dela, uma vez, e nada mais. Essa ida extra é retirada antes da comparação.
    const sondagens = n.sql.filter((q) => q === SONDAGEM_154).length;
    assert.ok(sondagens <= 1, `${nome}: no máximo uma sondagem da 154 (${sondagens})`);
    const nSql = n.sql.filter((q) => q !== SONDAGEM_154);
    // D1 P2: a lista de unidades da resposta passa a vir da consulta que também traz a principal do regime (mesma posição,
    // uma ida por outra). Só essa troca é aceita; qualquer outra diferença na lista de SQL falha.
    const trocas = nSql.map((q, i) => (q === v.sql[i] ? null : [q, v.sql[i]])).filter((x) => x !== null);
    assert.equal(nSql.length, v.sql.length, `${nome}: mesmo número de idas`);
    for (const [nova, antiga] of trocas as [string, string][]) {
      assert.match(nova, /^SELECT r\.empresa_id IS NOT NULL AS em_regime, r\.principal_id::text AS principal_id, p\.nome AS principal_nome,/, `${nome}: troca só da consulta de unidades`);
      assert.match(antiga, /^SELECT id::text AS id, codigo, nome FROM public\.estabelecimentos\s+WHERE empresa_id = \$1::uuid AND public\.kidmais062_unidade_agendavel\(empresa_id, id\) ORDER BY nome, id$/, `${nome}: a antiga era a de unidades`);
    }
    assert.ok(trocas.length <= 1, `${nome}: no máximo uma troca`);
    assert.equal(ev.velhos.length, antes.size, `${nome}: a antiga não apagou nenhum bloqueio`);
    assert.equal(en.velhos.length, antes.size, `${nome}: a nova não apagou nenhum bloqueio`);
    assert.deepEqual(en, ev, `${nome}: mesmo estado por id depois do POST`);
    if (n.status !== 200) assert.deepEqual(en, inicial, `${nome}: recusa não muda nada`);
    return `${nome}: ${v.status} ${v.corpo.codigo ?? "ok"} (${v.sql.length} idas)`;
  } finally {
    await a.query("ROLLBACK TO SAVEPOINT caso");
    await a.query("RELEASE SAVEPOINT caso");
  }
}

type Fora = { empresa: string; usuario: string; unidades: string[]; agendaCodigo: string; escopoUnidade: string | null };
async function empresasForaDoRegime(a: Client): Promise<Fora[]> {
  const E1 = await cenario(a, 1), E2 = await cenario(a, 0), E3 = await cenario(a, 2);
  const r1 = (await representante(a, E1)).usuarioId, r3 = (await representante(a, E3)).usuarioId;
  await a.query(HABILITAR, [E1.empresa, E1.unidades[0], r1]);
  for (const u of E3.unidades) await a.query(HABILITAR, [E3.empresa, u, r3]);
  for (const e of [E1, E2, E3]) await conceder(a, e.usuario);
  return [{ ...E1, escopoUnidade: E1.unidades[0]! }, { ...E2, escopoUnidade: null }, { ...E3, escopoUnidade: null }];
}

/** Matriz de operações dos caminhos preservados. `escopoUnidade` = unidade a que o escopo resolve (062 instalada). */
async function matriz(a: Client, empresas: Fora[], com062: boolean) {
  const linhas: string[] = [];
  const outra = empresas[1]!;
  for (const e of empresas) {
    const s = sessaoDe(e.usuario);
    const cfg = await turno(a, e.agendaCodigo);
    const doEscopo = { empresa: com062 ? e.empresa : null, unidade: com062 ? e.escopoUnidade : null, autor: e.usuario };
    const D = "2027-08-01";
    const base = { empresaId: e.empresa };
    const casos: Array<[string, () => Promise<Record<string, unknown>>]> = [
      ["agenda bloqueado", async () => ({ ...base, tipo: "agenda", data: D, configuracaoId: cfg, status: "bloqueado", motivo: "Prova" })],
      ["agenda livre com o exato", async () => { await bloqueio(a, { data: D, ...doEscopo }); return livre(e.empresa, cfg, D); }],
      ["agenda livre sem nada", async () => livre(e.empresa, cfg, D)],
      ["agenda livre encostando", async () => { await bloqueio(a, { data: D, ...doEscopo, ini: "22:00", fim: "23:00" }); return livre(e.empresa, cfg, D); }],
      ["agenda livre com GLOBAL exata", async () => { await bloqueio(a, { data: D }); return livre(e.empresa, cfg, D); }],
      ["agenda sem turno", async () => livre(e.empresa, randomUUID(), D)],
      ["criar_bloqueio personalizado", async () => ({ ...base, tipo: "criar_bloqueio", data: D, escopo: "personalizado", horarioInicio: "13:00", horarioFim: "15:00", motivo: "Prova" })],
      ["criar_bloqueio dia inteiro", async () => ({ ...base, tipo: "criar_bloqueio", data: D, escopo: "dia_inteiro", motivo: "Prova" })],
      ["criar_bloqueio duplicado", async () => { await bloqueio(a, { data: D, ...doEscopo, ini: "13:00", fim: "15:00" });
        return { ...base, tipo: "criar_bloqueio", data: D, escopo: "personalizado", horarioInicio: "13:00", horarioFim: "15:00", motivo: "Prova" }; }],
      ["criar_bloqueio intervalo inválido", async () => ({ ...base, tipo: "criar_bloqueio", data: D, escopo: "personalizado", horarioInicio: "15:00", horarioFim: "13:00", motivo: "Prova" })],
      ["desativar_bloqueio próprio", async () => ({ ...base, tipo: "desativar_bloqueio", bloqueioId: await bloqueio(a, { data: D, ...doEscopo }) })],
      ["desativar_bloqueio inexistente", async () => ({ ...base, tipo: "desativar_bloqueio", bloqueioId: randomUUID() })],
      ["desativar_bloqueio antigo do autor", async () => ({ ...base, tipo: "desativar_bloqueio", bloqueioId: await bloqueio(a, { data: D, autor: e.usuario }), motivo: "Liberação da prova" })],
      ["desativar_bloqueio antigo de outra", async () => ({ ...base, tipo: "desativar_bloqueio", bloqueioId: await bloqueio(a, { data: D, autor: outra === e ? empresas[0]!.usuario : outra.usuario }) })],
      ["resolver_bloqueio_legado", async () => ({ ...base, tipo: "resolver_bloqueio_legado", bloqueioId: await bloqueio(a, { data: D, autor: e.usuario }), motivo: "Atribuição da prova" })],
      ["pacote", async () => ({ ...base, tipo: "pacote", data: D, horario: "almoco", pacote: "mini", status: "consulta" })],
      ["corpo inválido", async () => ({ ...base, tipo: "desconhecido" })],
    ];
    for (const [nome, preparar] of casos) linhas.push(await compararPar(a, s, `${e.escopoUnidade ? "1 unidade" : `${e.unidades.length} unidades`} / ${nome}`, preparar));
    // Resolução sem concessão (403) com a mesma sessão de outro usuário da empresa.
    const semConcessao = (await representante(a, e)).usuarioId;
    linhas.push(await compararPar(a, sessaoDe(semConcessao), `${e.unidades.length} unidades / resolver sem concessão`,
      async () => ({ ...base, tipo: "resolver_bloqueio_legado", bloqueioId: await bloqueio(a, { data: D }), motivo: "Atribuição da prova" })));
  }
  return linhas;
}

test("inércia fora do regime (cbd60862 × nova): sem a 139, com 139+140 e regime vazio, e com outra empresa no regime", { timeout: 600_000 }, async () => {
  await comTransacao(async (a) => {
    const empresas = await empresasForaDoRegime(a);
    assert.equal((await a.query("SELECT to_regprocedure('public.kidmais139_em_regime(uuid)') IS NULL AS sem")).rows[0].sem, true, "modelo sem a 139");
    const l1 = await matriz(a, empresas, true);
    await instalarBase(a);
    const l2 = await matriz(a, empresas, true);
    const R = await cenario(a, 2);
    const repR = (await representante(a, R)).usuarioId;
    for (const u of R.unidades) await a.query(HABILITAR, [R.empresa, u, repR]);
    await regime(a, R.empresa, R.unidades[0]!, R.unidades[1]!, R.usuario);
    const l3 = await matriz(a, empresas, true);
    assert.deepEqual(l3, l2, "outra empresa no regime: nada muda para as de fora");
    console.log(`U2r p3 inércia (${l1.length} pares por cenário, 3 cenários)\n-- sem a 139:\n${l1.join("\n")}\n-- com 139+140, regime vazio:\n${l2.join("\n")}\n-- outra empresa no regime:\n${l3.join("\n")}`);
  });
});

test("diferença declarada fora do regime: empresa inteira com 2 unidades recusa \"livre\" com bloqueio de unidade (antes: sucesso)", { timeout: 300_000 }, async () => {
  await comTransacao(async (a) => {
    await instalarBase(a);
    const E = await cenario(a, 2);
    const rep = (await representante(a, E)).usuarioId;
    for (const u of E.unidades) await a.query(HABILITAR, [E.empresa, u, rep]);
    const cfg = await turno(a, E.agendaCodigo);
    const dia = "2027-09-01";
    const ids = { daEmpresa: await bloqueio(a, { data: dia, empresa: E.empresa }), daUnidade: await bloqueio(a, { data: dia, empresa: E.empresa, unidade: E.unidades[0]! }) };
    const s = sessaoDe(E.usuario);
    await a.query("SAVEPOINT contraste");
    const v = await post(a, s, livre(E.empresa, cfg, dia), "antigo");
    assert.equal(v.status, 200);
    assert.deepEqual(await estado(a, ids), { daEmpresa: false, daUnidade: true }, "antes: sucesso com o bloqueio da unidade ativo");
    await a.query("ROLLBACK TO SAVEPOINT contraste");
    assert.deepEqual(await estado(a, ids), { daEmpresa: true, daUnidade: true }, "o desfazer devolve o estado");
    const n = await post(a, s, livre(E.empresa, cfg, dia));
    recusaNova(n, "BLOQUEIO_DE_OUTRO_ALCANCE", TEXTO_OUTRO, "empresa inteira com bloqueio de unidade");
    assert.deepEqual(await estado(a, ids), { daEmpresa: true, daUnidade: true });
    // Idas da recusa = as da rota antiga até a lista do dia (inclusive): nada novo, só o desvio depois dela.
    const ut = (x: string[]) => x.filter((q) => !CONTROLE.test(q));
    const iv = ut(v.sql), inn = ut(n.sql);
    assert.deepEqual(inn, iv.slice(0, inn.length), "mesmas idas até a recusa");
  });
});
