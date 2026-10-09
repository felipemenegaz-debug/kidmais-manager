/* eslint-disable @typescript-eslint/no-require-imports */
// PROVA DE ROLLBACK DO CÓDIGO (r47 integrada): o código do staging 9ddb955 rodando sobre o schema ATUALIZADO
// (inventário integrado, com 060/065/076/077/078). Só no cluster descartável provado pela receita oficial, só nos
// bancos de trabalho que ela gerencia. Três provas:
//   P1 — o schema integrado, sem os objetos do atendimento, é IDÊNTICO ao do staging (catálogo + contagem de linhas):
//        o código antigo não enxerga nenhuma diferença nos objetos que pode usar;
//   P2 — as únicas ligações dos objetos novos com objetos antigos (FKs dos novos para empresas/usuários/unidades);
//   P3 — os downs 078→077→076→065→060 (com os checks de rollback) devolvem o schema EXATO do staging.
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const raiz = process.cwd();
const receita = require(path.join(raiz, "scripts/regressao-v1-postgres-receita.cjs"));
const ATENDIMENTO = ["060", "065", "076", "077", "078"];
const NOVO = /whatsapp_atendimento|whatsapp_prontas|whatsapp_arquivos|whatsapp_mensagens_|kidmais078_/;
const A = "kidmais_pacotes_v1_descartavel", B = "kidmais_pacotes_v1_rollback";
const ler = (r) => fs.readFileSync(path.join(raiz, r), "utf8");

async function fixture046(client, arquivo) {
  const email = (ler(`database/migrations/${arquivo}`).match(/email_alvo text := '([^']+)'/) ?? [])[1];
  if (!email) throw new Error("046: e-mail não encontrado");
  const b64 = (n) => randomBytes(n).toString("base64").replace(/=+$/, "");
  await client.query(`INSERT INTO usuarios_administrativos (email, nome, cargo, senha_hash, papel, ativo)
    VALUES (lower(btrim($1)), 'Representante Fixture Sintética', 'Fixture de teste', $2, 'REPRESENTANTE_AUTORIZADO', true)`,
  [email, `scrypt$v=1$N=131072$r=8$p=1$${b64(16)}==$${b64(64)}==`]);
}
async function aplicar(client, arquivo, checks) {
  const exigidos = checks(arquivo);
  if (arquivo.split("_")[1] === "046") await fixture046(client, arquivo);
  for (const c of exigidos.filter((x) => x.includes("precheck"))) await client.query(ler(`database/checks/${c}`));
  await client.query(ler(`database/migrations/${arquivo}`));
  for (const c of exigidos.filter((x) => !x.includes("precheck"))) await client.query(ler(`database/checks/${c}`));
}
const CONSULTAS = [
  ["rel", `SELECT n.nspname||'.'||c.relname||' '||c.relkind::text||' acl='||coalesce(c.relacl::text,'') AS l FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r','v','m','S','p','f')`],
  ["col", `SELECT c.relname||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||' nn='||a.attnotnull||' def='||coalesce(pg_get_expr(d.adbin,d.adrelid),'')||' cmt='||coalesce(col_description(c.oid,a.attnum),'') AS l FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE n.nspname='public' AND c.relkind IN ('r','v','m','p') AND a.attnum>0 AND NOT a.attisdropped`],
  ["con", `SELECT conrelid::regclass::text||' '||conname||' '||pg_get_constraintdef(oid) AS l FROM pg_constraint WHERE connamespace='public'::regnamespace AND conrelid<>0`],
  ["idx", `SELECT indexdef AS l FROM pg_indexes WHERE schemaname='public'`],
  ["trg", `SELECT pg_get_triggerdef(oid) AS l FROM pg_trigger WHERE NOT tgisinternal`],
  ["fn", `SELECT p.proname||'('||pg_get_function_identity_arguments(p.oid)||') '||md5(p.prosrc) AS l FROM pg_proc p WHERE p.pronamespace='public'::regnamespace`],
  ["view", `SELECT viewname||' '||md5(definition) AS l FROM pg_views WHERE schemaname='public'`],
  ["pol", `SELECT tablename||' '||policyname||' '||coalesce(qual,'')||' '||coalesce(with_check,'') AS l FROM pg_policies`],
  ["enum", `SELECT t.typname||' '||string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS l FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid GROUP BY t.typname`],
  ["ext", `SELECT extname||' '||extversion AS l FROM pg_extension`],
  ["tcmt", `SELECT c.relname||' '||obj_description(c.oid,'pg_class') AS l FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND obj_description(c.oid,'pg_class') IS NOT NULL`],
];
async function catalogo(client) {
  const linhas = [];
  for (const [k, q] of CONSULTAS) for (const r of (await client.query(q)).rows) linhas.push(`${k} ${r.l}`);
  const tabelas = (await client.query(`SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p') ORDER BY 1`)).rows;
  for (const { relname } of tabelas) linhas.push(`linhas ${relname} ${(await client.query(`SELECT count(*)::int AS n FROM "${relname}"`)).rows[0].n}`);
  return linhas.sort();
}
function diferenca(x, y) { const sy = new Set(y), sx = new Set(x); return { soX: x.filter((l) => !sy.has(l)), soY: y.filter((l) => !sx.has(l)) }; }
async function principal() {
  const inv = await import(pathToFileURL(path.join(raiz, "scripts/production/check-migrations.mjs")).href);
  const arquivos = [...inv.approvedFiles];
  const id = (a) => a.split("_")[1];
  const faltam = ATENDIMENTO.filter((x) => !arquivos.some((a) => id(a) === x));
  if (faltam.length) throw new Error("inventário sem " + faltam.join(","));
  const { porta, admin } = await receita.conectarAdmin();
  let falhas = 0;
  const ok = (cond, msg) => { console.log(`${cond ? "ok" : "not ok"} - ${msg}`); if (!cond) falhas++; };
  try {
    for (const [banco, filtro] of [[A, () => true], [B, (a) => !ATENDIMENTO.includes(id(a))]]) {
      await receita.removerBanco(admin, banco);
      await admin.query(`CREATE DATABASE ${banco} TEMPLATE template0`);
      const c = await receita.conectar(porta, banco);
      try { const lista = arquivos.filter(filtro); for (const a of lista) await aplicar(c, a, inv.requiredChecks); console.log(`=== ${banco}: ${lista.length} migrations aplicadas (última ${lista.at(-1)})`); } finally { await c.end(); }
    }
    const ca = await receita.conectar(porta, A), cb = await receita.conectar(porta, B);
    try {
      const catA = await catalogo(ca), catB = await catalogo(cb);
      ok(catB.every((l) => !NOVO.test(l)), `staging (B) não tem nenhum objeto com o padrão do atendimento (${catB.length} linhas de catálogo)`);
      const novos = catA.filter((l) => NOVO.test(l));
      const d1 = diferenca(catA.filter((l) => !NOVO.test(l)), catB);
      for (const l of [...d1.soX.map((x) => "  só integrado: " + x), ...d1.soY.map((x) => "  só staging: " + x)].slice(0, 40)) console.log(l);
      ok(d1.soX.length === 0 && d1.soY.length === 0, `P1: fora do atendimento, schema integrado = schema do staging (${catA.length - novos.length} linhas; ${novos.length} linhas do atendimento)`);
      const fks = (await ca.query(`SELECT conrelid::regclass::text AS de, confrelid::regclass::text AS para, conname, confdeltype FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace ORDER BY 1,3`)).rows
        .filter((r) => NOVO.test(r.de) && !NOVO.test(r.para));
      for (const r of fks) console.log(`  P2 FK ${r.de}.${r.conname} → ${r.para} (on delete ${{ a: "NO ACTION", r: "RESTRICT", c: "CASCADE", n: "SET NULL", d: "SET DEFAULT" }[r.confdeltype]})`);
      const alvos = [...new Set(fks.map((r) => r.para))].sort();
      ok(fks.every((r) => r.confdeltype !== "c" && r.confdeltype !== "n" && r.confdeltype !== "d"), `P2: ${fks.length} FKs dos objetos novos para ${alvos.join(", ")}; nenhuma CASCADE/SET NULL (o código antigo não altera nem apaga dados por elas)`);
      const trgAntigos = catA.filter((l) => l.startsWith("trg ") && NOVO.test(l) && !/ON (public\.)?whatsapp_/.test(l));
      ok(trgAntigos.length === 0, "P2: nenhum trigger novo em tabela antiga");
      // P3: downs na ordem inversa, com os checks de rollback existentes.
      const checks = fs.readdirSync(path.join(raiz, "database/checks"));
      const downs = fs.readdirSync(path.join(raiz, "database/rollback"));
      for (const x of [...ATENDIMENTO].reverse()) {
        const pre = checks.find((f) => f.split("_")[1] === x && /_rollback_precheck\.sql$/.test(f));
        const pos = checks.find((f) => f.split("_")[1] === x && /_rollback_postcheck\.sql$/.test(f));
        const down = downs.find((f) => f.split("_")[1] === x && /_down\.sql$/.test(f));
        if (!down) throw new Error("sem down da " + x);
        if (pre) await ca.query(ler(`database/checks/${pre}`));
        await ca.query(ler(`database/rollback/${down}`));
        if (pos) await ca.query(ler(`database/checks/${pos}`));
        console.log(`  down ${x}: ${down}${pre ? " + " + pre : ""}${pos ? " + " + pos : ""}`);
      }
      const d3 = diferenca(await catalogo(ca), catB);
      for (const l of [...d3.soX.map((x) => "  só integrado após downs: " + x), ...d3.soY.map((x) => "  só staging: " + x)].slice(0, 40)) console.log(l);
      ok(d3.soX.length === 0 && d3.soY.length === 0, `P3: após 078→077→076→065→060, schema = staging exato (${catB.length} linhas, catálogo e contagens)`);
    } finally { await ca.end(); await cb.end(); }
    for (const banco of [A, B]) await receita.removerBanco(admin, banco);
  } finally { await admin.end(); }
  console.log(`# pass/fail da prova de catálogo: ${falhas === 0 ? "PASS" : "FALHA"} (${falhas} falhas)`);
  process.exit(falhas === 0 ? 0 : 1);
}
principal().catch((e) => { console.error("Error " + (e instanceof Error ? e.message : String(e))); process.exit(1); });
