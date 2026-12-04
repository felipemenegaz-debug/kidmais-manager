import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from "../comercial/postgres-descartavel.ts";
import { carregarComBanco, cliente, comercial, fechamento } from "../marketing/harness-postgres.ts";
import { carregar, cenario, comSalaoEscolhido, decisoes, id, importacao, integrar, representante, type Cenario, type Evento, type Servico } from "../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../agenda/trava-configuracao.ts";

/**
 * D1 P1 (150, LOCAL 03/12/2026): bloqueio feito vendo uma unidade vale só para ela. No regime, o bloqueio da unidade principal
 * grava o id da principal (P) e só alcança a vista da principal (unidade nula); B e C não o veem. Fora do regime, o predicado é o
 * da 139. Modelo descartável 131; a suíte instala 133, 138, 139 e 140 e aplica a 150 (pré, migration, pós) dentro de uma
 * transação desfeita no fim. Fases da fixture (critério C5): a 150 é aplicada e conferida com o regime VAZIO; o regime é semeado
 * depois (guarda da 139 desligada só no INSERT e religada antes das asserções); o down que precisa do pós da 139 roda com o
 * regime vazio. Provas do plano §7.11: 1 (equivalência fora do regime, com a célula de 7.10), 2 (matriz no regime), 3 a 6 (os
 * quatro chamadores do predicado), 7 (gatilho, com e sem habilitação prévia de P, §7.9 e C7; r2: schema fixo contra tabela temporária homônima), 8 (catálogo), 9 (r2: EXPLAIN ANALYZE do SQL real do repositório) e o
 * down descartável (C4: gatilho desligado ou religado a outra função recusa sem alteração). As corridas A e B e o registro estão
 * em scripts/registro-migrations-banco.postgres.test.cjs.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const BASE = [
  "database/checks/20261123_133_precheck.sql", "database/migrations/20261123_133_ocupacoes_por_empresa.sql", "database/checks/20261123_133_postcheck.sql",
  "database/checks/20261130_138_precheck.sql", "database/migrations/20261130_138_unidades_liberacao.sql", "database/checks/20261130_138_postcheck.sql",
  "database/checks/20261130_139_precheck.sql", "database/migrations/20261130_139_unidades_regime.sql", "database/checks/20261130_139_postcheck.sql",
  "database/checks/20261130_140_precheck.sql", "database/migrations/20261130_140_unidades_composicao.sql", "database/checks/20261130_140_postcheck.sql",
].map(ler);
const [PRE150, MIG150, POS150] = ["database/checks/20261203_150_precheck.sql", "database/migrations/20261203_150_bloqueio_so_principal.sql", "database/checks/20261203_150_postcheck.sql"].map(ler);
const DOWN150 = ler("database/rollback/20261203_150_bloqueio_so_principal_down.sql");
const POS139 = ler("database/checks/20261130_139_postcheck.sql");
const PREDICADO = "kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)";
const ATIVA = "kidmais062_unidade_ativa()";
const HELPER = "kidmais150_principal_ou_fora(uuid,uuid)";
const H = {
  predicado139: "496f858dcebdf35f5e91cbaa1dfcb42b885839ad4d5b4eff7471f7cc9af6940a",
  ativa062: "b054a56b0425215d63b8acdb1789410b135ed90b9eae0a3822fe0a957dd43901",
  predicado150: "353ac410ccb37c12895a48fc0c6661c8b00382dfc22cbfcd49c0d1d965f5153b",
  ativa150: "af17958e0f925f49ee6d1e63836dfab168da2560a20f591027d2bc4b22261937",
  helper150: "1c8967698dd0e23fa793800c15b64af60f07b01bb861a098401a2987dbecf968",
};
const FORMAS = [
  "bloqueios_agenda:bloqueios_agenda_062_unidade_trg:23:kidmais062_unidade_ativa():O:true::0",
  "configuracao_agenda:configuracao_agenda_062_unidade_trg:23:kidmais062_unidade_ativa():O:true::0",
];
const R062 = /062: unidade não elegível para agenda ou de outra empresa/;
type Repo = typeof import("./repositories/disponibilidade.repository.ts");
type Revisao = typeof import("../fechamentos/repositories/revisao.repository.ts");

async function instalar150(a: Client) {
  for (const sql of [PRE150, MIG150, POS150]) await a.query(semTransacaoExplicita(sql));
}
async function rejeita(a: Client, sql: string, padrao: RegExp, rotulo: string, params?: unknown[]) {
  await a.query("SAVEPOINT rejeita");
  try { await assert.rejects(a.query(sql, params), padrao, rotulo); } finally { await a.query("ROLLBACK TO SAVEPOINT rejeita"); }
}
/** Fixture do regime (ativação fechada): só o dono, com a guarda da 139 desligada só neste INSERT e religada antes das asserções. */
async function regime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query("ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda");
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture D1 150')`,
    [empresa, principal, b, ator]);
  await a.query("ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda");
  const g = (await a.query("SELECT tgenabled FROM pg_trigger WHERE tgname = 'kidmais_139_guarda'")).rows[0];
  assert.equal(g.tgenabled, "O", "guarda da 139 religada antes das asserções");
}
async function habilitar(a: Client, c: { empresa: string }, unidade: string) {
  const rep = await representante(a, c as never);
  await a.query(`INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova 150')`, [c.empresa, unidade, rep.usuarioId]);
}
async function novaUnidade(a: Client, empresa: string, nome: string) {
  return id(a, `INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, $3, 'SUSPENSO') RETURNING id`, [empresa, `u-${randomUUID().slice(0, 8)}`, nome]);
}
async function comTransacao(corpo: (a: Client) => Promise<void>) {
  process.env.FESTA_ENABLED = "true";
  process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED = "true";
  const a = await conectarDescartavel();
  try {
    await a.query("BEGIN");
    for (const sql of BASE) await a.query(semTransacaoExplicita(sql));
    await a.query("SET LOCAL quote_all_identifiers = off");
    await corpo(a);
  } finally {
    await a.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(a);
  }
}
const travar = (a: Client, emp: string) => travarConfiguracaoAgenda(a as never, emp, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
/** Estado comparável dos dois corpos (hash do pg_get_functiondef sem CR, OID) e dos dois gatilhos da 062 (forma completa). */
async function estado(a: Client) {
  const f = (await a.query(`SELECT p.oid::regprocedure::text AS f, p.oid::int AS oid,
      encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') AS h
      FROM pg_proc p WHERE p.oid IN (to_regprocedure('public.${PREDICADO}'), to_regprocedure('public.${ATIVA}'), to_regprocedure('public.${HELPER}')) ORDER BY 1`)).rows;
  const g = (await a.query(`SELECT t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgtype::text || ':' || t.tgfoid::regprocedure::text || ':'
      || t.tgenabled::text || ':' || (t.tgqual IS NULL)::text || ':' || t.tgattr::text || ':' || t.tgnargs::text AS forma
      FROM pg_trigger t WHERE t.tgname IN ('bloqueios_agenda_062_unidade_trg', 'configuracao_agenda_062_unidade_trg') ORDER BY 1`)).rows.map((r) => r.forma as string);
  return { funcoes: Object.fromEntries(f.map((r) => [r.f, { oid: r.oid, h: r.h }])), gatilhos: g };
}
const hashes = (e: Awaited<ReturnType<typeof estado>>) => [e.funcoes[PREDICADO]?.h, e.funcoes[ATIVA]?.h];
const aplica = async (a: Client, be: string | null, bu: string | null, e: string | null, u: string | null) =>
  (await a.query("SELECT public.kidmais062_bloqueio_aplica($1::uuid, $2::uuid, $3::uuid, $4::uuid) AS v", [be, bu, e, u])).rows[0].v as boolean;
const BLOQUEIO = `INSERT INTO bloqueios_agenda (empresa_id, estabelecimento_id, data, dia_inteiro, motivo, ativo) VALUES ($1::uuid, $2::uuid, $3::date, true, $4, $5) RETURNING id::text`;
/** Uma escrita isolada (SAVEPOINT desfeito): ok com as linhas, ou código e mensagem. */
async function tentativa(a: Client, sql: string, params: unknown[]) {
  await a.query("SAVEPOINT t");
  try {
    const r = await a.query(sql, params);
    return { ok: true as const, linhas: r.rows };
  } catch (e) {
    const x = e as { code?: string; message: string };
    return { ok: false as const, code: x.code, message: x.message };
  } finally { await a.query("ROLLBACK TO SAVEPOINT t"); }
}
const contaMotivo = async (a: Client, motivo: string) => (await a.query("SELECT count(*)::int n FROM bloqueios_agenda WHERE motivo = $1", [motivo])).rows[0].n as number;

test("150 instalação (regime vazio, C5): pré, migration e pós passam; um nome novo (o helper) e os dois corpos mudam (OID preservado); gatilhos com a mesma forma; reaplicação recusada pelo pré", async () => {
  await comTransacao(async (a) => {
    const antes = await estado(a);
    assert.deepEqual(hashes(antes), [H.predicado139, H.ativa062], "origem = 139 (predicado) e 062 (gatilho), cópia fixa b559db70");
    assert.deepEqual(antes.gatilhos, FORMAS);
    const todas = async () => new Map((await a.query(`SELECT p.oid::regprocedure::text f, encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') h
        FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'`)).rows.map((r) => [r.f as string, r.h as string]));
    const funcoesAntes = await todas();
    // quote_all_identifiers ligado na sessão antes de cada arquivo: os arquivos fixam o próprio valor.
    for (const sql of [PRE150, MIG150, POS150]) {
      await a.query("SET LOCAL quote_all_identifiers = on");
      await a.query(semTransacaoExplicita(sql));
    }
    await a.query("SET LOCAL quote_all_identifiers = off");
    const depois = await estado(a);
    assert.deepEqual(hashes(depois), [H.predicado150, H.ativa150]);
    assert.equal(depois.funcoes[HELPER]?.h, H.helper150, "helper da 150");
    assert.equal(antes.funcoes[HELPER], undefined, "helper ausente antes");
    assert.equal(depois.funcoes[PREDICADO].oid, antes.funcoes[PREDICADO].oid, "CREATE OR REPLACE preserva o OID do predicado");
    assert.equal(depois.funcoes[ATIVA].oid, antes.funcoes[ATIVA].oid, "CREATE OR REPLACE preserva o OID do gatilho");
    assert.deepEqual(depois.gatilhos, FORMAS, "prova 8: forma dos dois gatilhos (tgtype, tgfoid, tgenabled O, sem WHEN, sem UPDATE OF)");
    const funcoesDepois = await todas();
    assert.deepEqual([...funcoesDepois.keys()].sort(), [...funcoesAntes.keys(), HELPER].sort(), "a 150 cria um nome só (o helper) e não apaga função");
    const mudaram = [...funcoesAntes].filter(([f, h]) => funcoesDepois.get(f) !== h).map(([f]) => f).sort();
    assert.deepEqual(mudaram, [ATIVA, PREDICADO].sort(), "das funções existentes, só os dois corpos mudaram");
    // Prova 8: o predicado e o helper seguem STABLE, não STRICT, linguagem sql, sem SET; nenhum é SECURITY DEFINER; o helper é do
    // mesmo dono que aplica (como kidmais139_em_regime) e não tem GRANT além do padrão (EXECUTE de PUBLIC, como a 139).
    const cat = (await a.query(`SELECT p.oid::regprocedure::text f, p.provolatile v, p.proisstrict s, p.prosecdef d, l.lanname l, p.proconfig IS NULL sem_set,
        pg_get_userbyid(p.proowner) = current_user dono, p.proacl IS NULL acl_padrao FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
        WHERE p.oid IN (to_regprocedure('public.${PREDICADO}'), to_regprocedure('public.${ATIVA}'), to_regprocedure('public.${HELPER}')) ORDER BY 1`)).rows;
    assert.deepEqual(cat.map((r) => ({ f: r.f, v: r.v, s: r.s, d: r.d, l: r.l })), [
      { f: PREDICADO, v: "s", s: false, d: false, l: "sql" },
      { f: ATIVA, v: "v", s: false, d: false, l: "plpgsql" },
      { f: HELPER, v: "s", s: false, d: false, l: "sql" },
    ]);
    const h = cat.find((r) => r.f === HELPER);
    assert.deepEqual([h.sem_set, h.dono, h.acl_padrao], [true, true, true], "helper sem SET, do dono que aplica, sem GRANT");
    assert.equal(cat.find((r) => r.f === PREDICADO).sem_set, true, "predicado sem SET (condição para expandir)");
    await rejeita(a, semTransacaoExplicita(PRE150), /150: o nome kidmais150_principal_ou_fora já existe no schema public/, "reaplicação recusada no pré (o helper já existe)");
    // O pós recusa regime semeado (C5): a fase de conferência é com o regime vazio.
    const Z = await cenario(a, 2);
    await a.query("SAVEPOINT pos_com_regime");
    await regime(a, Z.empresa, Z.unidades[0] as string, Z.unidades[1] as string, Z.usuario);
    await assert.rejects(a.query(semTransacaoExplicita(POS150)), /./, "pós da 150 com o regime semeado recusa (cópia da verificação da 139)");
    await a.query("ROLLBACK TO SAVEPOINT pos_com_regime");
    assert.deepEqual(hashes(await estado(a)), [H.predicado150, H.ativa150], "recusas sem alteração");
  });
});

test("prova 1: fora do regime, o predicado da 150 = o da 139 no produto completo {nulo, E1, E2} × {nulo, P, B, C}, com regime vazio e com o regime de outra empresa; célula de 7.10 verdadeira", async () => {
  await comTransacao(async (a) => {
    const E1 = await cenario(a, 3), E2 = await cenario(a, 1), E3 = await cenario(a, 2);
    const [P, B, C] = E1.unidades as [string, string, string];
    const nomes = new Map<string | null, string>([[null, "nulo"], [E1.empresa, "E1"], [E2.empresa, "E2"], [P, "P"], [B, "B"], [C, "C"]]);
    const EMP = [null, E1.empresa, E2.empresa], UNI = [null, P, B, C];
    const matriz = async () => {
      const m: Record<string, boolean> = {};
      for (const be of EMP) for (const bu of UNI) for (const e of EMP) for (const u of UNI)
        m[`${nomes.get(be)},${nomes.get(bu)}|${nomes.get(e)},${nomes.get(u)}`] = await aplica(a, be, bu, e, u);
      return m;
    };
    const comRegimeDeOutra = async () => {
      await a.query("SAVEPOINT outra");
      try { await regime(a, E3.empresa, E3.unidades[0] as string, E3.unidades[1] as string, E3.usuario); return await matriz(); }
      finally { await a.query("ROLLBACK TO SAVEPOINT outra"); }
    };
    assert.deepEqual(hashes(await estado(a)), [H.predicado139, H.ativa062], "antes: corpo da 139 (cópia fixa b559db70)");
    const antes = { vazio: await matriz(), outra: await comRegimeDeOutra() };
    assert.equal(Object.keys(antes.vazio).length, 144);
    await instalar150(a);
    assert.deepEqual(hashes(await estado(a)), [H.predicado150, H.ativa150]);
    const depois = { vazio: await matriz(), outra: await comRegimeDeOutra() };
    assert.deepEqual(depois.vazio, antes.vazio, "regime vazio: 150 = 139 em todas as 144 células");
    assert.deepEqual(depois.outra, antes.outra, "regime de outra empresa: 150 = 139 para E1 e E2");
    for (const m of [antes.vazio, antes.outra, depois.vazio, depois.outra]) {
      assert.equal(m["E1,P|E1,nulo"], true, "7.10: fora do regime, o bloqueio P alcança a consulta sem unidade da empresa");
      assert.equal(m["E1,P|E1,P"], true); assert.equal(m["E1,P|E1,B"], false, "fora do regime, P não alcança B");
      assert.equal(m["nulo,nulo|E2,B"], true, "GLOBAL alcança tudo"); assert.equal(m["E1,nulo|nulo,nulo"], true, "alvo sem empresa");
      assert.equal(m["E1,nulo|E2,nulo"], false, "empresas distintas");
    }
  });
});

test("prova 2: matriz no regime (bloqueio {nulo, P, B, C da 140} × vista {principal, B, C}): 139 e 150 só diferem em P na principal", async () => {
  await comTransacao(async (a) => {
    const A = await cenario(a, 3);
    const [P, B, C] = A.unidades as [string, string, string];
    await habilitar(a, A, B);
    const VISTAS: [string, string | null][] = [["principal", null], ["B", B], ["C", C]];
    const BLOQ: [string, string | null][] = [["nulo", null], ["P", P], ["B", B], ["C", C]];
    const matriz = async () => {
      const m: Record<string, boolean> = {};
      for (const [nb, bu] of BLOQ) for (const [nv, u] of VISTAS) m[`${nb}→${nv}`] = await aplica(a, A.empresa, bu, A.empresa, u);
      return m;
    };
    const noRegime = async () => {
      await a.query("SAVEPOINT reg");
      try {
        await regime(a, A.empresa, P, B, A.usuario);
        await habilitar(a, A, C); // C entra pela 140 já no regime (C2' só recusa a principal)
        return await matriz();
      } finally { await a.query("ROLLBACK TO SAVEPOINT reg"); }
    };
    const com139 = await noRegime();
    await instalar150(a);
    const com150 = await noRegime();
    const ESPERADO_150 = {
      "nulo→principal": true, "nulo→B": true, "nulo→C": true,
      "P→principal": true, "P→B": false, "P→C": false,
      "B→principal": false, "B→B": true, "B→C": false,
      "C→principal": false, "C→B": false, "C→C": true,
    };
    assert.deepEqual(com150, ESPERADO_150);
    assert.deepEqual(com139, { ...ESPERADO_150, "P→principal": false }, "a 139 não deixa P alcançar a principal");
    console.log("prova 2 matriz 150 " + JSON.stringify(com150));
  });
});

/** Empresa A no regime (P principal sem habilitação, B habilitada antes do regime), a 150 aplicada com o regime vazio antes. */
async function cenarioRegime(a: Client) {
  const A = await cenario(a, 2);
  const [P, B] = A.unidades as [string, string];
  await habilitar(a, A, B);
  const base = await comercial(a, A.empresa);
  const titular = await cliente(a, A.empresa, "Titular D1", null);
  await instalar150(a);
  await regime(a, A.empresa, P, B, A.usuario);
  return { A, P, B, base, titular };
}
async function festa(a: Client, s: Awaited<ReturnType<typeof cenarioRegime>>, data: string, unidade: string | null, status = "CONFIRMADO") {
  await travar(a, s.A.empresa);
  const f = await fechamento(a, s.A.empresa, s.base, s.titular, { data, status });
  if (unidade) await a.query("UPDATE fechamentos SET estabelecimento_id = $2 WHERE id = $1", [f, unidade]);
  const u = (await a.query("SELECT estabelecimento_id::text u FROM fechamentos WHERE id = $1", [f])).rows[0].u;
  assert.equal(u, unidade, "unidade da festa (sem autopreenchimento no regime)");
  return f;
}

test("provas 3 e 4: kidmais019_validar_destino e kidmais019_validar_contrato (gatilho adiado festa019_contrato) — P recusa a principal e não alcança B", async () => {
  await comTransacao(async (a) => {
    const s = await cenarioRegime(a);
    const rodar = async (bu: string | null, unidade: string | null, alvo: "destino" | "contrato") => {
      await a.query("SAVEPOINT caso");
      try {
        const DIA = "2028-07-10";
        const bloq = await id(a, BLOQUEIO, [s.A.empresa, bu, DIA, "Prova 150 chamadores", true]);
        const f = await festa(a, s, DIA, unidade, alvo === "contrato" ? "CONFIRMADO" : "AGUARDANDO_CONTRATO");
        const cid = await id(a, "INSERT INTO contratos (fechamento_id) VALUES ($1::uuid) RETURNING id::text", [f]);
        try {
          if (alvo === "destino") await a.query("SELECT public.kidmais019_validar_destino($1::uuid)", [cid]);
          else await a.query("SET CONSTRAINTS festa019_contrato IMMEDIATE");
        } catch (e) { return (e as Error).message; }
        const ainda = (await a.query("SELECT ativo, estabelecimento_id::text u FROM bloqueios_agenda WHERE id = $1", [bloq])).rows[0];
        assert.deepEqual(ainda, { ativo: true, u: bu }, "aceito: o bloqueio segue intacto, lido por id");
        return null;
      } finally { await a.query("ROLLBACK TO SAVEPOINT caso"); }
    };
    const DESTINO = /Horário indisponível: formalização não concluída/, CONTRATO = /Contratação conflita com bloqueio/;
    assert.match(await rodar(s.P, null, "destino") ?? "", DESTINO, "prova 3: destino na principal com P → recusa");
    assert.equal(await rodar(s.P, s.B, "destino"), null, "prova 3: destino em B com P → aceito");
    assert.match(await rodar(null, s.B, "destino") ?? "", DESTINO, "controle: bloqueio de todas recusa B");
    assert.match(await rodar(s.B, s.B, "destino") ?? "", DESTINO, "controle: bloqueio de B recusa B");
    assert.match(await rodar(s.P, null, "contrato") ?? "", CONTRATO, "prova 4: contrato ocupado na principal com P ativo → recusa");
    assert.equal(await rodar(s.P, s.B, "contrato"), null, "prova 4: contrato em B com P ativo → aceito");
    assert.match(await rodar(null, s.B, "contrato") ?? "", CONTRATO, "controle: bloqueio de todas recusa B");
  });
});

async function remarcacaoComDestino(a: Client, c: Cenario, ev: Evento) {
  const tx = { query: async (t: string, v?: readonly unknown[]) => { const r = await a.query(t, v as unknown[]); return { rows: r.rows, rowCount: r.rowCount }; } };
  const s = carregar<Servico>("lib/contratos/integracao-importados/servico.ts");
  const { coreNativo } = carregar<typeof import("../contratos/integracao-importados/composicao.ts")>("lib/contratos/integracao-importados/composicao.ts");
  const impId = (await importacao(a, c, ev)).id;
  const r = await integrar(s, coreNativo, a, c, impId, await comSalaoEscolhido(s, a, c, impId, decisoes(c, ev, { situacao: "NAO_CONFERIDO" })));
  const reserva = (await a.query(`SELECT f.id, v.id versao, v.snapshot, v.snapshot_hash FROM contratos k JOIN fechamentos f ON f.id = k.fechamento_id
      JOIN contrato_versoes v ON v.contrato_id = k.id WHERE k.id = $1`, [r.contratoId])).rows[0];
  const v2 = await id(a, `INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, motivo_nova_versao)
      VALUES ($1::uuid, 2, 'ATIVA', $2::jsonb, $3, 'Remarcação 150') RETURNING id`, [r.contratoId, JSON.stringify(reserva.snapshot), reserva.snapshot_hash]);
  await a.query(`UPDATE contrato_fluxos SET versao_em_preparacao_id = $2::uuid WHERE contrato_id = $1::uuid`, [r.contratoId, v2]);
  const { criarRevisaoOperacionalRegistro } = carregar<Revisao>("lib/fechamentos/repositories/revisao.repository.ts");
  const revisao = randomUUID();
  await criarRevisaoOperacionalRegistro(tx as never, { id: revisao, fechamentoId: reserva.id, contratoId: r.contratoId, versaoId: v2, baseId: reserva.versao,
    baseHash: reserva.snapshot_hash, motivo: "Remarcação", chave: randomUUID(), usuarioId: c.usuario });
  return { festa: reserva.id as string, revisao, contrato: r.contratoId as string };
}

test("prova 5: kidmais_validar_agenda_revisao (114) pelos dois ramos adiados — revisão com destino validado (fr_agenda_validar_trg) e festa confirmada (fr_confirmacao_agenda_trg); P recusa a principal, não B", async () => {
  await comTransacao(async (a) => {
    // A nasce sem unidades (a integração do importado segue o caminho de empresa sem unidade); depois ganha P e B.
    const A = await cenario(a, 0);
    const { festa: fRev, revisao } = await remarcacaoComDestino(a, A, { data: "2028-08-01", inicio: "09:00", fim: "13:00" });
    const P = await novaUnidade(a, A.empresa, "Principal"), B = await novaUnidade(a, A.empresa, "Unidade B");
    await habilitar(a, A, B);
    const base = await comercial(a, A.empresa), titular = await cliente(a, A.empresa, "Titular D1", null);
    await instalar150(a);
    await regime(a, A.empresa, P, B, A.usuario);
    const DESTINO = "2028-08-20";
    const ramoRevisao = async (bu: string | null, unidade: string | null) => {
      await a.query("SAVEPOINT caso");
      try {
        if (unidade) await a.query("UPDATE fechamentos SET estabelecimento_id = $2 WHERE id = $1", [fRev, unidade]);
        const bloq = await id(a, BLOQUEIO, [A.empresa, bu, DESTINO, "Prova 150 revisão", true]);
        await travar(a, A.empresa);
        await a.query(`UPDATE fechamento_revisoes SET data_evento = $2::date, hold_destino_adquirido_em = clock_timestamp() WHERE id = $1::uuid`, [revisao, DESTINO]);
        try { await a.query("SET CONSTRAINTS fr_agenda_validar_trg IMMEDIATE"); } catch (e) { return (e as Error).message; }
        assert.equal((await a.query("SELECT count(*)::int n FROM bloqueios_agenda WHERE id = $1 AND ativo", [bloq])).rows[0].n, 1);
        return null;
      } finally { await a.query("ROLLBACK TO SAVEPOINT caso"); }
    };
    const ramoFechamento = async (bu: string | null, unidade: string | null) => {
      await a.query("SAVEPOINT caso");
      try {
        const DIA = "2028-08-25";
        await id(a, BLOQUEIO, [A.empresa, bu, DIA, "Prova 150 confirmação", true]);
        await travar(a, A.empresa);
        const f = await fechamento(a, A.empresa, base, titular, { data: DIA, status: "CONFIRMADO" });
        if (unidade) await a.query("UPDATE fechamentos SET estabelecimento_id = $2 WHERE id = $1", [f, unidade]);
        try { await a.query("SET CONSTRAINTS fr_confirmacao_agenda_trg IMMEDIATE"); return null; } catch (e) { return (e as Error).message; }
      } finally { await a.query("ROLLBACK TO SAVEPOINT caso"); }
    };
    const RECUSA = /Conflito de agenda da revisão/;
    assert.match(await ramoRevisao(P, null) ?? "", RECUSA, "revisão com destino na principal e P → recusa");
    assert.equal(await ramoRevisao(P, B), null, "revisão com destino em B e P → aceito");
    assert.match(await ramoRevisao(null, B) ?? "", RECUSA, "controle: bloqueio de todas recusa a revisão em B");
    assert.equal(await ramoRevisao(B, null), null, "controle: no regime, bloqueio de B não alcança a principal");
    assert.match(await ramoFechamento(P, null) ?? "", RECUSA, "festa confirmada na principal e P → recusa");
    assert.equal(await ramoFechamento(P, B), null, "festa confirmada em B e P → aceito");
  });
});

test("prova 6: kidmais_proteger_bloqueio_revisao na direção inversa — INSERT e reativação de P contra ocupação da principal recusam (sem alteração); contra B, aceitos", async () => {
  await comTransacao(async (a) => {
    const s = await cenarioRegime(a);
    const PROTEGE = /Bloqueio conflita com contratação vigente/;
    const DIA = "2028-09-10";
    for (const [unidade, recusa] of [[null, true], [s.B, false]] as const) {
      await a.query("SAVEPOINT caso");
      try {
        // Reativação: o P inativo existe antes da festa; a festa ocupa o dia; depois tenta-se reativar.
        const inativo = await id(a, BLOQUEIO, [s.A.empresa, s.P, DIA, "Prova 150 reativação", false]);
        await festa(a, s, DIA, unidade);
        const novo = await tentativa(a, BLOQUEIO, [s.A.empresa, s.P, DIA, "Prova 150 inversa", true]);
        const reativa = await tentativa(a, "UPDATE bloqueios_agenda SET ativo = true WHERE id = $1 RETURNING ativo", [inativo]);
        if (recusa) {
          assert.ok(!novo.ok && PROTEGE.test(novo.message), `INSERT de P com festa na principal: ${JSON.stringify(novo)}`);
          assert.ok(!reativa.ok && PROTEGE.test(reativa.message), `reativação de P com festa na principal: ${JSON.stringify(reativa)}`);
        } else {
          assert.equal(novo.ok, true, `INSERT de P com festa em B: ${JSON.stringify(novo)}`);
          assert.deepEqual(reativa, { ok: true, linhas: [{ ativo: true }] }, "reativação de P com festa em B");
        }
        // Estado por id depois das tentativas (desfeitas por SAVEPOINT): nada mudou.
        assert.equal(await contaMotivo(a, "Prova 150 inversa"), 0);
        assert.equal((await a.query("SELECT ativo FROM bloqueios_agenda WHERE id = $1", [inativo])).rows[0].ativo, false, "o P inativo segue inativo");
        const geral = await tentativa(a, BLOQUEIO, [s.A.empresa, null, DIA, "Prova 150 inversa geral", true]);
        assert.ok(!geral.ok && PROTEGE.test(geral.message), "controle: bloqueio de todas recusa nos dois casos");
      } finally { await a.query("ROLLBACK TO SAVEPOINT caso"); }
    }
  });
});

test("prova 7 (+ 7.9 e C7): gatilho — P aceito em bloqueios só no regime e com a 150; configuração P recusa; P habilitada segue aceita pelo caminho normal; sem a 150 ou depois do down, P habilitada não alcança a principal", async () => {
  await comTransacao(async (a) => {
    const A = await cenario(a, 2), F = await cenario(a, 2), H2 = await cenario(a, 2);
    const [P, B] = A.unidades as [string, string];
    const [FP, FB] = F.unidades as [string, string];
    const [HP, HB] = H2.unidades as [string, string];
    await habilitar(a, A, B); await habilitar(a, F, FB);
    await habilitar(a, H2, HP); await habilitar(a, H2, HB); // H2: P habilitada ANTES do regime (7.9)
    const DIA = "2028-10-10";
    const CONFIG = `INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, ordem_exibicao, empresa_id, estabelecimento_id)
      VALUES ($1, 'Turno D1', '10:00', '18:00', 9, $2::uuid, $3::uuid) RETURNING id::text`;
    const cod = () => `D1${randomUUID().slice(0, 8).toUpperCase()}`;
    const matriz = async () => ({
      bloqueioP: await tentativa(a, BLOQUEIO, [A.empresa, P, DIA, "Prova 150 gatilho", true]),
      configP: await tentativa(a, CONFIG, [cod(), A.empresa, P]),
      bloqueioB: await tentativa(a, BLOQUEIO, [A.empresa, B, DIA, "Prova 150 gatilho", true]),
      foraBloqueioP: await tentativa(a, BLOQUEIO, [F.empresa, FP, DIA, "Prova 150 gatilho", true]),
      foraConfigP: await tentativa(a, CONFIG, [cod(), F.empresa, FP]),
      habBloqueioP: await tentativa(a, BLOQUEIO, [H2.empresa, HP, DIA, "Prova 150 gatilho", true]),
      habConfigP: await tentativa(a, CONFIG, [cod(), H2.empresa, HP]),
    });
    const ok = (r: Awaited<ReturnType<typeof tentativa>>, rotulo: string) => assert.equal(r.ok, true, `${rotulo}: ${JSON.stringify(r)}`);
    const nao = (r: Awaited<ReturnType<typeof tentativa>>, rotulo: string) =>
      assert.ok(!r.ok && r.code === "23514" && R062.test(r.message), `${rotulo} → 23514 da 062: ${JSON.stringify(r)}`);
    const comRegime = async (corpo: () => Promise<void>) => {
      await a.query("SAVEPOINT reg");
      try {
        await regime(a, A.empresa, P, B, A.usuario);
        await regime(a, H2.empresa, HP, HB, H2.usuario);
        await corpo();
      } finally { await a.query("ROLLBACK TO SAVEPOINT reg"); }
    };
    // Sem a 150 (139 + 140), no regime: P sem habilitação recusa; P habilitada aceita, mas não alcança a principal (estado que a
    // ativação deve impedir: abrir o regime exige a 150).
    await comRegime(async () => {
      const m = await matriz();
      nao(m.bloqueioP, "sem 150, regime, P sem habilitação"); nao(m.configP, "sem 150, configuração P");
      ok(m.bloqueioB, "B habilitada"); nao(m.foraBloqueioP, "fora do regime, P sem habilitação"); nao(m.foraConfigP, "fora do regime, configuração P");
      ok(m.habBloqueioP, "sem 150, P habilitada antes do regime"); ok(m.habConfigP, "sem 150, configuração P habilitada");
      assert.equal(await aplica(a, H2.empresa, HP, H2.empresa, null), false, "sem 150, P habilitada não alcança a vista nula");
    });
    await instalar150(a);
    const depois150 = await estado(a);
    await comRegime(async () => {
      const m = await matriz();
      ok(m.bloqueioP, "com 150, regime, P SEM habilitação: bloqueio aceito (exceção)");
      nao(m.configP, "com 150, configuração P sem habilitação (exceção só em bloqueios_agenda)");
      ok(m.bloqueioB, "B habilitada");
      nao(m.foraBloqueioP, "com 150, fora do regime, P sem habilitação");
      nao(m.foraConfigP, "com 150, fora do regime, configuração P");
      ok(m.habBloqueioP, "com 150, P habilitada: caminho normal da 062");
      ok(m.habConfigP, "com 150, configuração P habilitada continua aceita (7.9.3: a D1 não promete recusar)");
      assert.equal(await aplica(a, A.empresa, P, A.empresa, null), true, "com 150, P alcança a vista nula");
      assert.equal(await aplica(a, H2.empresa, HP, H2.empresa, null), true, "com 150, P habilitada alcança a vista nula");
      // Gatilho no UPDATE: o P gravado pode ser corrigido e desativado (mesmo caminho do INSERT).
      const pid = await id(a, BLOQUEIO, [A.empresa, P, DIA, "Prova 150 update", true]);
      ok(await tentativa(a, "UPDATE bloqueios_agenda SET motivo = 'Prova 150 update 2' WHERE id = $1 RETURNING id", [pid]), "UPDATE da descrição de P");
      ok(await tentativa(a, "UPDATE bloqueios_agenda SET ativo = false WHERE id = $1 RETURNING id", [pid]), "desativar P");
      nao(await tentativa(a, "UPDATE bloqueios_agenda SET estabelecimento_id = $2 WHERE id = $1 RETURNING id", [pid, FP]), "mover P para unidade de outra empresa");
    });
    assert.deepEqual(await estado(a), depois150, "nenhuma tentativa mudou corpos ou gatilhos");
    // Depois do down (regime vazio no down, C5; depois o regime volta): P habilitada aceita e fora da vista nula; sem habilitação, 23514 (C7).
    await a.query("SET LOCAL kidmais.rollback_150 = 'descartar-so-principal'");
    await a.query(semTransacaoExplicita(DOWN150));
    assert.deepEqual(hashes(await estado(a)), [H.predicado139, H.ativa062], "down devolve os corpos de origem");
    await a.query(semTransacaoExplicita(POS139));
    await comRegime(async () => {
      const m = await matriz();
      nao(m.bloqueioP, "depois do down, regime, P SEM habilitação → 23514 (C7)");
      ok(m.habBloqueioP, "depois do down, regime, P habilitada → aceita pelo caminho normal (C7)");
      assert.equal(await aplica(a, H2.empresa, HP, H2.empresa, null), false, "depois do down, P habilitada deixa de alcançar a vista nula (C7)");
    });
  });
});

test("prova 9 (r2): SQL real das duas listas do repositório, capturado do executor, com EXPLAIN (ANALYZE, BUFFERS) num cenário de 31 empresas e centenas de bloqueios analisados; 139 contra 150, dentro e fora do regime", async () => {
  await comTransacao(async (a) => {
    const repo = carregarComBanco("lib/disponibilidade/repositories/disponibilidade.repository.ts", a, () => ({})) as Repo;
    const A = await cenario(a, 2);
    const [P, B] = A.unidades as [string, string];
    await habilitar(a, A, P); await habilitar(a, A, B);
    const outras: string[] = [];
    for (let i = 0; i < 30; i++) outras.push((await cenario(a, 1)).empresa);
    await a.query(`INSERT INTO bloqueios_agenda (empresa_id, estabelecimento_id, data, dia_inteiro, motivo, ativo)
        SELECT t.e, NULL, DATE '2028-01-01' + ((t.n::int * 7 + k * 29) % 366), true, 'Prova 150 explain ' || t.n || '-' || k, true
          FROM unnest($1::uuid[]) WITH ORDINALITY AS t(e, n), generate_series(1, 12) AS k`, [outras]);
    let pDaA = 0;
    for (let i = 0; i < 36; i++) {
      const u = i % 3 === 0 ? P : i % 3 === 1 ? B : null;
      if (u === P) pDaA++;
      await a.query(BLOQUEIO, [A.empresa, u, `2028-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`, `Prova 150 explain A ${i}`, true]);
    }
    const total = (await a.query("SELECT count(*)::int n FROM bloqueios_agenda WHERE ativo")).rows[0].n as number;
    assert.ok(total >= 390, `centenas de bloqueios ativos (${total})`);
    await a.query("ANALYZE bloqueios_agenda");
    await a.query("ANALYZE empresa_unidades_regime");
    type Captura = { text: string; params: unknown[]; linhas: number };
    // Executor gravador: o repositório monta o SQL e os parâmetros; a prova explica exatamente o que ele mandou.
    const capturar = async (chamar: (db: never) => Promise<unknown[]>): Promise<Captura> => {
      const vistos: { text: string; params: unknown[] }[] = [];
      const db = { query: (text: string, params?: unknown[]) => { vistos.push({ text, params: params ?? [] }); return a.query(text, params); } };
      const linhas = (await chamar(db as never)).length;
      const q = vistos.filter((v) => /FROM bloqueios_agenda/.test(v.text));
      assert.equal(q.length, 1, "uma leitura de bloqueios_agenda por chamada");
      assert.match(q[0].text, /AND kidmais062_bloqueio_aplica\(empresa_id, estabelecimento_id, \$\d::uuid, \$\d::uuid\)/, "SQL do repositório com o predicado (062 instalada)");
      return { ...q[0], linhas };
    };
    const nos = (n: Record<string, unknown>): Record<string, unknown>[] => [n, ...((n.Plans as Record<string, unknown>[] | undefined) ?? []).flatMap(nos)];
    const explicar = async (c: Captura) => {
      const r = (await a.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${c.text}`, c.params)).rows[0]["QUERY PLAN"][0];
      const plano = r.Plan as Record<string, unknown>;
      const n = nos(plano);
      return {
        texto: JSON.stringify(plano),
        condEmpresa: n.some((x) => /empresa_id = /.test(String(x["Index Cond"] ?? ""))),
        buffers: Number(plano["Shared Hit Blocks"] ?? 0) + Number(plano["Shared Read Blocks"] ?? 0),
        removidas: n.reduce((s, x) => s + Number(x["Rows Removed by Filter"] ?? 0) + Number(x["Rows Removed by Index Recheck"] ?? 0), 0),
        linhas: Number(plano["Actual Rows"]),
        nos: n.map((x) => `${x["Node Type"]}:${x["Relation Name"] ?? x["Index Name"] ?? ""}`),
      };
    };
    const ler = async (rotulo: string) => {
      const c = {
        periodoPrincipal: await capturar((db) => repo.listarBloqueiosAtivosPorPeriodo("2028-11-01", "2028-11-30", db, { empresaId: A.empresa, estabelecimentoId: null } as never)),
        periodoB: await capturar((db) => repo.listarBloqueiosAtivosPorPeriodo("2028-11-01", "2028-11-30", db, { empresaId: A.empresa, estabelecimentoId: B } as never)),
        todosPrincipal: await capturar((db) => repo.listarTodosBloqueiosAtivos(db, { empresaId: A.empresa, estabelecimentoId: null } as never)),
        todosB: await capturar((db) => repo.listarTodosBloqueiosAtivos(db, { empresaId: A.empresa, estabelecimentoId: B } as never)),
      };
      const e = {
        periodoPrincipal: await explicar(c.periodoPrincipal), periodoB: await explicar(c.periodoB),
        todosPrincipal: await explicar(c.todosPrincipal), todosB: await explicar(c.todosB),
      };
      for (const k of CASOS) assert.equal(e[k].linhas, c[k].linhas, `${rotulo} ${k}: o EXPLAIN ANALYZE devolve as mesmas linhas que o repositório`);
      console.log(`prova 9 ${rotulo} ${JSON.stringify(Object.fromEntries(CASOS.map((k) => [k, { params: c[k].params, linhas: c[k].linhas, condEmpresa: e[k].condEmpresa, buffers: e[k].buffers, removidas: e[k].removidas, nos: e[k].nos }])))}`);
      return { c, e };
    };
    const CASOS = ["periodoPrincipal", "periodoB", "todosPrincipal", "todosB"] as const;
    const comRegime = async (rotulo: string) => {
      await a.query("SAVEPOINT reg");
      try {
        await regime(a, A.empresa, P, B, A.usuario);
        await a.query("ANALYZE empresa_unidades_regime");
        return await ler(rotulo);
      } finally { await a.query("ROLLBACK TO SAVEPOINT reg"); }
    };
    // Ordem igual para as duas versões (no regime primeiro): a linha desfeita do regime deixa uma página morta em empresa_unidades_regime;
    // medir a 139 fora do regime antes dessa página e a 150 depois compararia tabelas físicas diferentes (0 x 1 página lida por chamada).
    const dentro139 = await comRegime("139 no regime"), fora139 = await ler("139 fora do regime");
    await instalar150(a);
    const dentro150 = await comRegime("150 no regime"), fora150 = await ler("150 fora do regime");
    for (const [onde, x139, x150] of [["fora do regime", fora139, fora150], ["no regime", dentro139, dentro150]] as const) {
      for (const k of CASOS) {
        const v139 = x139.e[k], v150 = x150.e[k];
        // O predicado é expandido (inline) no plano: o nome dele não aparece; o corpo antigo da P1, com subconsulta, não expandia.
        assert.ok(!v139.texto.includes("kidmais062_bloqueio_aplica"), `139 ${onde} ${k}: predicado expandido`);
        assert.ok(!v150.texto.includes("kidmais062_bloqueio_aplica"), `150 ${onde} ${k}: predicado expandido (${v150.nos})`);
        if (v139.condEmpresa) assert.ok(v150.condEmpresa, `150 ${onde} ${k}: Index Cond por empresa_id onde a 139 tinha (${v150.nos})`);
        assert.ok(v150.condEmpresa || (v150.buffers <= v139.buffers && v150.removidas <= v139.removidas),
          `150 ${onde} ${k}: Index Cond por empresa ou não lê mais que a 139 (buffers ${v150.buffers} x ${v139.buffers}, descartadas ${v150.removidas} x ${v139.removidas})`);
        assert.ok(v150.removidas <= v139.removidas, `150 ${onde} ${k}: não descarta mais linhas que a 139 (${v150.removidas} x ${v139.removidas})`);
      }
    }
    for (const x of [fora139, dentro139, fora150, dentro150]) assert.ok(x.e.todosPrincipal.condEmpresa, `lista de todos da principal: Index Cond por empresa_id (${x.e.todosPrincipal.nos})`);
    for (const k of CASOS) assert.equal(fora150.c[k].linhas, fora139.c[k].linhas, `fora do regime, ${k}: mesmas linhas`);
    assert.equal(dentro150.c.periodoB.linhas, dentro139.c.periodoB.linhas, "no regime, a vista B por período não muda");
    assert.equal(dentro150.c.todosB.linhas, dentro139.c.todosB.linhas, "no regime, a vista B não muda");
    assert.equal(dentro150.c.todosPrincipal.linhas - dentro139.c.todosPrincipal.linhas, pDaA, `no regime, a vista da principal passa a ver os ${pDaA} bloqueios P`);
  });
});

test("gatilho com schema fixo (r2): com public.empresa_unidades_regime vazia e uma tabela temporária homônima com (empresa, P), o INSERT do bloqueio de P sem habilitação continua recusado (23514), sem linha gravada", async () => {
  await comTransacao(async (a) => {
    const A = await cenario(a, 2);
    const [P] = A.unidades as [string, string];
    await instalar150(a);
    assert.equal((await a.query("SELECT count(*)::int n FROM public.empresa_unidades_regime")).rows[0].n, 0, "regime de public vazio");
    await a.query("CREATE TEMP TABLE empresa_unidades_regime (empresa_id uuid, principal_id uuid) ON COMMIT DROP");
    await a.query("INSERT INTO pg_temp.empresa_unidades_regime VALUES ($1::uuid, $2::uuid)", [A.empresa, P]);
    assert.equal((await a.query("SELECT count(*)::int n FROM empresa_unidades_regime")).rows[0].n, 1, "o nome sem schema resolve para a temporária (pg_temp vem primeiro)");
    const antes = await estado(a);
    const r = await tentativa(a, BLOQUEIO, [A.empresa, P, "2028-12-02", "Prova 150 temp", true]);
    assert.equal(r.ok, false, "INSERT recusado");
    assert.equal(r.ok ? null : r.code, "23514");
    assert.match(r.ok ? "" : r.message, R062);
    assert.equal(await contaMotivo(a, "Prova 150 temp"), 0, "nenhuma linha gravada");
    assert.deepEqual(await estado(a), antes, "corpos e gatilhos iguais");
  });
});

test("down descartável (C4 e §7.5): sem confirmação, P ativo no regime, corpo derivado, mistura, gatilho desligado ou religado a outra função → recusa sem alteração; com regime vazio, volta à origem e o pós da 139 passa", async () => {
  await comTransacao(async (a) => {
    const A = await cenario(a, 2);
    const [P, B] = A.unidades as [string, string];
    await habilitar(a, A, B);
    await instalar150(a);
    const instalado = await estado(a);
    const semMudanca = async (rotulo: string) => assert.deepEqual(await estado(a), instalado, `${rotulo}: corpos, OIDs e gatilhos iguais`);
    await rejeita(a, semTransacaoExplicita(DOWN150), /150 rollback: confirme com SET kidmais\.rollback_150/, "sem confirmação");
    await semMudanca("sem confirmação");
    await a.query("SET LOCAL kidmais.rollback_150 = 'descartar-so-principal'");
    // P ativo no regime: recusa (o P inativo não conta).
    await a.query("SAVEPOINT p");
    await regime(a, A.empresa, P, B, A.usuario);
    const pid = await id(a, BLOQUEIO, [A.empresa, P, "2028-12-01", "Prova 150 down", true]);
    await rejeita(a, semTransacaoExplicita(DOWN150), /há 1 bloqueio\(s\) ativo\(s\) só da unidade principal no regime/, "P ativo");
    await semMudanca("P ativo");
    assert.equal((await a.query("SELECT ativo FROM bloqueios_agenda WHERE id = $1", [pid])).rows[0].ativo, true);
    await a.query("ROLLBACK TO SAVEPOINT p");
    // C4: gatilho desligado, com os dois corpos novos intactos.
    for (const [rotulo, preparo] of [
      ["bloqueios desligado", "ALTER TABLE bloqueios_agenda DISABLE TRIGGER bloqueios_agenda_062_unidade_trg"],
      ["configuração desligado", "ALTER TABLE configuracao_agenda DISABLE TRIGGER configuracao_agenda_062_unidade_trg"],
      ["religado a outra função", `DROP TRIGGER bloqueios_agenda_062_unidade_trg ON bloqueios_agenda;
        CREATE TRIGGER bloqueios_agenda_062_unidade_trg BEFORE INSERT OR UPDATE ON bloqueios_agenda FOR EACH ROW EXECUTE FUNCTION kidmais139_regime_guarda()`],
    ] as const) {
      await a.query("SAVEPOINT c4");
      await a.query(preparo);
      const antes = await estado(a);
      assert.deepEqual(hashes(antes), [H.predicado150, H.ativa150], `${rotulo}: corpos novos intactos`);
      assert.notDeepEqual(antes.gatilhos, FORMAS, `${rotulo}: forma divergente montada`);
      await rejeita(a, semTransacaoExplicita(DOWN150), /150 rollback: REVISAR — o gatilho .* está ausente, desligado, ligado a outra função ou com forma divergente; nada foi desfeito/, rotulo);
      assert.deepEqual(await estado(a), antes, `${rotulo}: recusa sem alteração (hashes e tgenabled iguais)`);
      await a.query("ROLLBACK TO SAVEPOINT c4");
    }
    await semMudanca("depois de C4");
    // Corpo derivado (só o predicado trocado por outro texto) e mistura (predicado de origem + gatilho da 150): REVISAR.
    await a.query("SAVEPOINT deriva");
    await a.query(`CREATE OR REPLACE FUNCTION public.kidmais062_bloqueio_aplica(be uuid, bu uuid, e uuid, u uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$`);
    const derivado = await estado(a);
    await rejeita(a, semTransacaoExplicita(DOWN150), /150 rollback: REVISAR/, "corpo derivado");
    assert.deepEqual(await estado(a), derivado, "corpo derivado: sem alteração");
    await a.query("ROLLBACK TO SAVEPOINT deriva");
    // Sucesso com o regime vazio (C5), depois "nada a desfazer".
    await a.query(semTransacaoExplicita(DOWN150));
    const volta = await estado(a);
    assert.deepEqual(hashes(volta), [H.predicado139, H.ativa062], "corpos de origem");
    assert.equal(volta.funcoes[HELPER], undefined, "o down apaga o helper da 150");
    assert.equal(volta.funcoes[PREDICADO].oid, instalado.funcoes[PREDICADO].oid, "OID preservado");
    assert.deepEqual(volta.gatilhos, FORMAS);
    await a.query(semTransacaoExplicita(POS139));
    await a.query(semTransacaoExplicita(DOWN150));
    assert.deepEqual(await estado(a), volta, "segunda execução: nada a desfazer");
    // Mistura: só o gatilho da 150 de volta, predicado de origem.
    await a.query("SAVEPOINT mistura");
    const corpoAtiva150 = MIG150.slice(MIG150.indexOf("CREATE OR REPLACE FUNCTION public.kidmais062_unidade_ativa()"), MIG150.lastIndexOf("END $$;") + "END $$;".length);
    await a.query(corpoAtiva150);
    assert.deepEqual(hashes(await estado(a)), [H.predicado139, H.ativa150], "mistura montada");
    await rejeita(a, semTransacaoExplicita(DOWN150), /150 rollback: REVISAR — helper ou corpos misturados ou derivados/, "mistura");
    await a.query("ROLLBACK TO SAVEPOINT mistura");
  });
});
