import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 189 (visita e degustação) — ciclo no PostgreSQL DESCARTÁVEL sobre a 187: precheck, up e postcheck passam; repetidos recusam sem alterar
 * nada; nada existente muda; o down recusa com linha gravada, sem confirmação e com o registro ocupado, e o confirmado volta ao
 * catálogo exato. As recusas das linhas (outra empresa, outra unidade, situação incoerente) ficam em visitas.postgres.test.ts.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261230_189_visitas.sql"), DOWN = ler("rollback/20261230_189_visitas_down.sql");
const PRE = ler("checks/20261230_189_precheck.sql"), POS = ler("checks/20261230_189_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_189 = 'remover-visitas-vazias';";
let a: Client, b: Client;
test.before(async () => { if (!opt()) return; a = await conectarDescartavel(); b = await conectarDescartavel({ travar: false }); });
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

async function catalogo() {
  const q = async (sql: string) => (await a.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    restricoes: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    colunas: await q(`SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '-') AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
    funcoes: await q(`SELECT p.oid::regprocedure::text || md5(p.prosrc) AS x FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace ORDER BY 1`),
  };
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("189: ciclo, recusas sem efeito e down de volta à anterior exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const antes = await catalogo();
  await recusa(POS, /189/, "postcheck antes da 189");
  await recusa(CONFIRMA + DOWN, /a 189 não está aplicada/, "down sem a 189");
  await a.query("RESET kidmais.rollback_189");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const depois = await catalogo();
  for (const k of Object.keys(antes) as Array<keyof typeof antes>) {
    assert.deepEqual(antes[k].filter((x) => !depois[k].includes(x)), [], `${k}: nada existente muda`);
    for (const novo of depois[k].filter((x) => !antes[k].includes(x))) assert.match(novo, /^visita|public\.visita|kidmais189_/);
  }
  await recusa(PRE, /189/, "precheck repetido");
  await recusa(UP, /189: já aplicada/, "up repetido");
  await recusa(DOWN, /189 rollback: confirme/, "down sem confirmação");
  for (const chave of ["staging:189", "production:189"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /o registro de migrations está usando a 189 agora/, chave); } finally { await b.query("SELECT pg_advisory_unlock_all()"); }
  }
  assert.deepEqual(await catalogo(), depois);

  // Uma linha em qualquer das cinco segura o down (sem gatilhos nem FKs, só para o down ver).
  const linhas: Array<[string, string]> = [
    ["visita_configuracoes", "(empresa_id, tipo, duracao_min, folga_min, vagas, antecedencia_dias, janela_dias, codigo_convite, atualizado_por) VALUES (gen_random_uuid(), 'VISITA', 45, 15, 1, 1, 30, repeat('a', 22), gen_random_uuid())"],
    ["visita_periodos", "VALUES (gen_random_uuid(), gen_random_uuid(), 1, '10:00', '12:00')"],
    ["visita_dias_fechados", "VALUES (gen_random_uuid(), gen_random_uuid(), '2027-01-01')"],
    ["visitas", "(empresa_id, tipo, contato_id, origem, situacao, data, inicio, fim, pessoas, chave_hash, pedido_hash) VALUES (gen_random_uuid(), 'VISITA', gen_random_uuid(), 'EQUIPE', 'CONFIRMADA', '2027-01-01', '10:00', '10:45', 2, repeat('a', 64), repeat('b', 64))"],
    ["visita_links", "(token_hash, empresa_id, visita_id) VALUES (repeat('a', 64), gen_random_uuid(), gen_random_uuid())"],
  ];
  for (const [tabela, valores] of linhas) {
    await a.query("SET session_replication_role = replica");
    await a.query(`INSERT INTO ${tabela} ${valores}`);
    try { await recusa(CONFIRMA + DOWN, /há horário ou visita gravada/, tabela); }
    finally { await a.query("SET session_replication_role = replica"); await a.query(`DELETE FROM ${tabela}`); await a.query("SET session_replication_role = origin"); }
  }

  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), antes, "down volta ao catálogo exato");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), depois, "up de novo reproduz a 189");
  await a.query(CONFIRMA + DOWN); await a.query("RESET kidmais.rollback_189");
});

test("189: o postcheck acusa objeto adulterado", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(UP);
  try {
    for (const [sql, re] of [
      ["ALTER TABLE visitas ADD COLUMN extra int", /colunas divergentes/],
      ["ALTER TABLE visitas DROP CONSTRAINT kidmais189_visita_cartao", /restrições divergentes/],
      ["DROP INDEX kidmais189_visitas_data_idx", /índices divergentes/],
      ["CREATE TRIGGER intruso BEFORE INSERT ON visitas FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()", /gatilho inesperado/],
      ["ALTER TABLE visitas DROP CONSTRAINT kidmais189_visita_acao_fk, DROP CONSTRAINT kidmais189_visita_nova_acao_fk", /restrições divergentes/],
      ["ALTER TABLE oportunidades_acoes RENAME CONSTRAINT kidmais189_acoes_empresa_id_uk TO outra_uk", /chave de oportunidades_acoes/],
      ["ALTER TABLE festas ADD CONSTRAINT kidmais189_acoes_empresa_id_uk CHECK (true)", /fora das tabelas de visita/],
      ["ALTER TABLE festas ADD CONSTRAINT kidmais189_intrusa CHECK (true)", /fora das tabelas de visita/],
    ] as Array<[string, RegExp]>) {
      await a.query("BEGIN");
      await a.query(sql);
      await recusa(POS, re, sql);
    }
    await a.query(POS);
  } finally { await a.query(CONFIRMA + DOWN); await a.query("RESET kidmais.rollback_189"); }
});
