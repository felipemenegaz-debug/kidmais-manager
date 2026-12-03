import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from "../comercial/postgres-descartavel.ts";
import { cenario } from "../../scripts/integracao-importados-test-support.ts";
import { bloqueioAplica, mesmoRecurso, type EscopoAgenda } from "./escopo.ts";

/**
 * U2r passo 6 (LOCAL 02/12/2026): espelhos TS da 139 (seção 21 do plano u2r-plano-tecnico.md, 21.3 item 2). Modelo
 * descartável 131 (tem a 062, não tem a 139); a suíte instala 133, 138, 139 e 140 dentro de uma transação desfeita.
 * Fixture da seção 6.2: a empresa A entra no regime pelo dono (guarda kidmais_139_guarda desligada só no INSERT, religada e
 * conferida com tgenabled = 'O'); a empresa C fica fora. Para cada combinação da matriz (empresa nula, A, C; unidade nula,
 * U1, U2; nos dois lados), `SELECT public.kidmais062_mesmo_recurso(...)` e `SELECT public.kidmais062_bloqueio_aplica(...)`
 * comparados com mesmoRecurso e bloqueioAplica, com `emRegime` = kidmais139_em_regime da empresa comum aos dois lados
 * (nula quando não há empresa comum: a função devolve falso). Inclui a simetria de mesmo_recurso e a empresa nula de um lado.
 * Antes do regime, a mesma matriz com A fora dele (emRegime falso em toda casa).
 * D1 P2 (03/12/2026): a suíte aplica também a 150 (pré, migration, pós) e o espelho do bloqueio recebe o principal_id do
 * regime da empresa comum (nulo fora dele), como o predicado da 150. Com A no regime e principal U1, a casa (A,U1)x(A,nula)
 * de bloqueio_aplica passa a valer (o bloqueio "só esta" da principal) e (A,U2)x(A,nula) segue falsa.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const BASE = [
  "database/checks/20261123_133_precheck.sql", "database/migrations/20261123_133_ocupacoes_por_empresa.sql", "database/checks/20261123_133_postcheck.sql",
  "database/checks/20261130_138_precheck.sql", "database/migrations/20261130_138_unidades_liberacao.sql", "database/checks/20261130_138_postcheck.sql",
  "database/checks/20261130_139_precheck.sql", "database/migrations/20261130_139_unidades_regime.sql", "database/checks/20261130_139_postcheck.sql",
  "database/checks/20261130_140_precheck.sql", "database/migrations/20261130_140_unidades_composicao.sql", "database/checks/20261130_140_postcheck.sql",
].map(ler);
const D150 = ["database/checks/20261203_150_precheck.sql", "database/migrations/20261203_150_bloqueio_so_principal.sql", "database/checks/20261203_150_postcheck.sql"].map(ler);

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
  for (const sql of [...BASE, ...D150]) await a.query(semTransacaoExplicita(sql));
}
/** Seção 6.2, item 1: só o dono desliga a guarda, insere e religa; tgenabled conferido antes de qualquer asserção. */
async function entrarNoRegime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query("ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda");
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture U2r p6')`,
    [empresa, principal, b, ator]);
  await a.query("ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda");
  assert.equal((await a.query("SELECT tgenabled FROM pg_trigger WHERE tgname = 'kidmais_139_guarda'")).rows[0].tgenabled, "O", "guarda da 139 religada");
  // A guarda religada continua recusando escrita (savepoint: a transação da prova segue).
  await a.query("SAVEPOINT guarda");
  await assert.rejects(a.query("DELETE FROM empresa_unidades_regime WHERE empresa_id = $1::uuid", [empresa]), /139: regime de unidades fechado/);
  await a.query("ROLLBACK TO SAVEPOINT guarda");
}

type Casa = { a: EscopoAgenda; b: EscopoAgenda; nome: string };
function matriz(A: string, C: string, U1: string, U2: string): Casa[] {
  const nomes: Record<string, string> = { [A]: "A", [C]: "C", [U1]: "U1", [U2]: "U2" };
  const lados: EscopoAgenda[] = [null, A, C].flatMap((e) => [null, U1, U2].map((u) => ({ empresaId: e, estabelecimentoId: u })));
  const n = (l: EscopoAgenda) => `(${l.empresaId ? nomes[l.empresaId] : "nula"},${l.estabelecimentoId ? nomes[l.estabelecimentoId] : "nula"})`;
  return lados.flatMap((a) => lados.map((b) => ({ a, b, nome: `${n(a)}${n(b)}` })));
}

/**
 * Compara a matriz inteira com o SQL. Devolve quantas casas consultaram o regime (empresa comum no regime) e quantas
 * deram resultado diferente do que dariam fora dele, para a prova não passar com uma fixture inerte.
 */
async function conferirMatriz(a: Client, casas: Casa[]) {
  let comRegime = 0;
  let mudaramNoRegime = 0;
  for (const { a: x, b: y, nome } of casas) {
    const comum = x.empresaId !== null && x.empresaId === y.empresaId ? x.empresaId : null;
    const r = (await a.query(
      `SELECT public.kidmais062_mesmo_recurso($1::uuid, $2::uuid, $3::uuid, $4::uuid) AS mesmo,
              public.kidmais062_mesmo_recurso($3::uuid, $4::uuid, $1::uuid, $2::uuid) AS mesmo_inverso,
              public.kidmais062_bloqueio_aplica($1::uuid, $2::uuid, $3::uuid, $4::uuid) AS aplica,
              public.kidmais139_em_regime($5::uuid) AS em_regime,
              (SELECT r.principal_id::text FROM empresa_unidades_regime r WHERE r.empresa_id = $5::uuid) AS principal`,
      [x.empresaId, x.estabelecimentoId, y.empresaId, y.estabelecimentoId, comum],
    )).rows[0] as { mesmo: boolean; mesmo_inverso: boolean; aplica: boolean; em_regime: boolean; principal: string | null };
    assert.equal(typeof r.mesmo, "boolean", `${nome}: mesmo_recurso nunca nulo`);
    assert.equal(typeof r.aplica, "boolean", `${nome}: bloqueio_aplica nunca nulo`);
    const emRegime = r.em_regime;
    assert.equal(r.mesmo, mesmoRecurso(x, y, emRegime), `mesmo_recurso${nome} emRegime=${emRegime}`);
    assert.equal(r.mesmo_inverso, mesmoRecurso(y, x, emRegime), `mesmo_recurso inverso${nome} emRegime=${emRegime}`);
    assert.equal(r.mesmo, r.mesmo_inverso, `simetria de mesmo_recurso no banco${nome}`);
    assert.equal(r.principal !== null, emRegime, `${nome}: principal lido só no regime`);
    assert.equal(r.aplica, bloqueioAplica(x, y, r.principal), `bloqueio_aplica${nome} principal=${r.principal}`);
    if (emRegime) {
      comRegime++;
      if (mesmoRecurso(x, y, false) !== r.mesmo || bloqueioAplica(x, y, null) !== r.aplica) mudaramNoRegime++;
    }
  }
  return { casas: casas.length, comRegime, mudaramNoRegime };
}

test("U2r passo 6: espelhos TS da 139 contra kidmais062_mesmo_recurso e kidmais062_bloqueio_aplica", { timeout: 300_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") {
    t.skip("PostgreSQL descartável sem opt-in");
    return;
  }
  await comTransacao(async (a) => {
    await instalarBase(a);
    const A = await cenario(a, 2);
    const C = await cenario(a, 2);
    const [U1, U2] = A.unidades as [string, string];
    const casas = matriz(A.empresa, C.empresa, U1, U2);
    assert.equal(casas.length, 81);

    // Antes do regime: nenhuma empresa no regime; o espelho com emRegime falso bate em toda a matriz.
    const antes = await conferirMatriz(a, casas);
    assert.deepEqual(antes, { casas: 81, comRegime: 0, mudaramNoRegime: 0 });

    await entrarNoRegime(a, A.empresa, U1, U2, A.usuario);
    const regime = (await a.query("SELECT public.kidmais139_em_regime($1::uuid) AS a, public.kidmais139_em_regime($2::uuid) AS c, public.kidmais139_em_regime(NULL) AS nula",
      [A.empresa, C.empresa])).rows[0];
    assert.deepEqual(regime, { a: true, c: false, nula: false }, "A no regime, C fora, empresa nula = falso");

    // No regime: as 9 casas A×A leem o regime; 4 delas mudam (uma unidade nula e a outra não; em bloqueio_aplica, com a 150,
    // só (A,U2)x(A,nula), que já está entre as 4 de mesmo_recurso).
    const depois = await conferirMatriz(a, casas);
    assert.deepEqual(depois, { casas: 81, comRegime: 9, mudaramNoRegime: 4 });
    const casa = async (bu: string) => (await a.query("SELECT public.kidmais062_bloqueio_aplica($1::uuid, $2::uuid, $1::uuid, NULL) AS v", [A.empresa, bu])).rows[0].v as boolean;
    assert.deepEqual([await casa(U1), await casa(U2)], [true, false], "150: o da principal alcança a vista da principal; o de B não");
    assert.equal((await a.query("SELECT tgenabled FROM pg_trigger WHERE tgname = 'kidmais_139_guarda'")).rows[0].tgenabled, "O", "guarda segue ligada no fim");
  });
});
