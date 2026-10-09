/* eslint-disable @typescript-eslint/no-require-imports */
// Ordem dos downs (achados da revisão): com o inventário integrado inteiro aplicado e tabelas vazias, roda um down FORA
// de ordem e observa se ele recusa ou conclui, e o que sobra. Só cluster descartável provado pela receita oficial.
const fs = require("node:fs"); const path = require("node:path"); const { randomBytes } = require("node:crypto"); const { pathToFileURL } = require("node:url");
const raiz = process.cwd(); const receita = require(path.join(raiz, "scripts/regressao-v1-postgres-receita.cjs"));
const ler = (r) => fs.readFileSync(path.join(raiz, r), "utf8"); const A = "kidmais_pacotes_v1_descartavel";
async function fixture046(c, a) { const email = (ler(`database/migrations/${a}`).match(/email_alvo text := '([^']+)'/) ?? [])[1]; const b64 = (n) => randomBytes(n).toString("base64").replace(/=+$/, "");
  await c.query(`INSERT INTO usuarios_administrativos (email, nome, cargo, senha_hash, papel, ativo) VALUES (lower(btrim($1)), 'Fixture', 'Fixture', $2, 'REPRESENTANTE_AUTORIZADO', true)`, [email, `scrypt$v=1$N=131072$r=8$p=1$${b64(16)}==$${b64(64)}==`]); }
async function aplicar(c, a, checks) { const ex = checks(a); if (a.split("_")[1] === "046") await fixture046(c, a);
  for (const x of ex.filter((y) => y.includes("precheck"))) await c.query(ler(`database/checks/${x}`)); await c.query(ler(`database/migrations/${a}`)); for (const x of ex.filter((y) => !y.includes("precheck"))) await c.query(ler(`database/checks/${x}`)); }
const down = (id) => fs.readdirSync(path.join(raiz, "database/rollback")).find((f) => f.split("_")[1] === id && f.endsWith("_down.sql"));
const OBJ = `SELECT to_regclass('public.whatsapp_atendimento_arquivos') IS NOT NULL AS arquivos, to_regclass('public.whatsapp_atendimento_mensagens') IS NOT NULL AS mensagens,
  to_regclass('public.whatsapp_atendimento_mensagens_prontas') IS NOT NULL AS prontas,
  EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.whatsapp_atendimento_mensagens_prontas') AND attname='estado' AND NOT attisdropped) AS prontas_estado_078,
  EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.whatsapp_atendimento_mensagens_prontas') AND attname='midia_url' AND NOT attisdropped) AS prontas_midia_077`;
(async () => {
  const inv = await import(pathToFileURL(path.join(raiz, "scripts/production/check-migrations.mjs")).href);
  const { porta, admin } = await receita.conectarAdmin();
  try {
    for (const [caso, sequencia] of [["077 com a 078 presente", ["077"]], ["060 com 065/076/077/078 presentes", ["060"]], ["060 e depois 077 (estado órfão)", ["060", "077"]]]) {
      await receita.removerBanco(admin, A); await admin.query(`CREATE DATABASE ${A} TEMPLATE template0`);
      const c = await receita.conectar(porta, A);
      try {
        for (const a of inv.approvedFiles) await aplicar(c, a, inv.requiredChecks);
        console.log(`=== ${caso}`);
        for (const id of sequencia) {
          try { if (id === "060") { const pre = fs.readdirSync(path.join(raiz, "database/checks")).find((f) => f.startsWith("20261001_060_rollback_precheck")); await c.query(ler(`database/checks/${pre}`)); }
            await c.query(ler(`database/rollback/${down(id)}`)); console.log(`  down ${id}: CONCLUIU (não recusou)`); }
          catch (e) { await c.query("ROLLBACK").catch(() => {}); console.log(`  down ${id}: RECUSOU/FALHOU — ${String(e.message).slice(0, 200)}`); }
        }
        console.log("  objetos depois:", JSON.stringify((await c.query(OBJ)).rows[0]));
      } finally { await c.end(); }
    }
    await receita.removerBanco(admin, A);
  } finally { await admin.end(); }
})().catch((e) => { console.error("Error " + e.message); process.exit(1); });
