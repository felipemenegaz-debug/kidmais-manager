import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

/**
 * Os roteiros de evidência (scripts/evidencia-*-next-start.cjs) sobem o instrumentation.ts real: banco, credenciais e
 * flags de jobs do shell não podem chegar ao `next build` nem ao `next start`.
 */
const { ambienteDoFilho } = createRequire(import.meta.url)("../../scripts/evidencia-ambiente.cjs") as {
  ambienteDoFilho: (pai: Record<string, string | undefined>, proprias?: Record<string, string>) => Record<string, string>;
};

const SENTINELAS = {
  DATABASE_URL: "postgres://sentinela.invalid/nao-usar",
  KIDMAIS_HOMOLOGACAO_DATABASE_URL: "postgres://sentinela.invalid/nao-usar",
  PGHOST: "sentinela.invalid",
  PGPASSWORD: "sentinela-ficticia",
  META_CAPI_EMBUTIDO: "on",
  SENTINELA_API_KEY: "credencial-ficticia",
  NODE_OPTIONS: "--no-warnings",
};
const PROPRIAS = { NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" };

test("ambiente da evidência: um filho de verdade não recebe banco, credencial nem flag de job do pai", () => {
  const ambiente = ambienteDoFilho({ ...process.env, ...SENTINELAS }, PROPRIAS);
  const r = spawnSync(process.execPath, ["-e", "process.stdout.write(JSON.stringify(process.env))"], { env: ambiente as NodeJS.ProcessEnv, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const doFilho = JSON.parse(r.stdout) as Record<string, string>;
  for (const nome of Object.keys(SENTINELAS)) assert.ok(!(nome in doFilho), `${nome} chegou ao filho`);
  assert.equal(doFilho.NODE_ENV, "production");
  assert.equal(doFilho.NEXT_TELEMETRY_DISABLED, "1");
});

test("ambiente da evidência: só a lista de sistema (Windows e Linux) e as próprias, que prevalecem", () => {
  assert.deepEqual(
    ambienteDoFilho({ Path: "C:\\node", SystemRoot: "C:\\Windows", TEMP: "D:\\t", NODE_ENV: "development", RENDER: "true", ...SENTINELAS }, PROPRIAS),
    { Path: "C:\\node", SystemRoot: "C:\\Windows", TEMP: "D:\\t", ...PROPRIAS },
  );
  assert.deepEqual(
    ambienteDoFilho({ PATH: "/usr/bin", HOME: "/home/x", TMPDIR: undefined, LANG: "pt_BR.UTF-8", ...SENTINELAS }, PROPRIAS),
    { PATH: "/usr/bin", HOME: "/home/x", LANG: "pt_BR.UTF-8", ...PROPRIAS },
  );
});

for (const roteiro of ["evidencia-erros-next-start.cjs", "evidencia-requisicao-next-start.cjs"]) {
  test(`ambiente da evidência: ${roteiro} usa a lista no build e no start`, () => {
    const fonte = readFileSync(new URL(`../../scripts/${roteiro}`, import.meta.url), "utf8");
    assert.deepEqual(fonte.match(/process\.env\b.*/g), ['process.env, { NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" });']);
    assert.match(fonte, /const ambiente = ambienteDoFilho\(process\.env, \{/);
    const filhos = fonte.match(/spawn(?:Sync)?\(process\.execPath, .*/g) ?? [];
    assert.equal(filhos.length, 2, "next build e next start");
    for (const filho of filhos) assert.match(filho, /\benv: ambiente\b/);
  });
}
