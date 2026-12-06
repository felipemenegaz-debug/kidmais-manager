import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { abrirContextoProposta, selarContextoProposta, TTL_CONTEXTO_PROPOSTA_MS } from "./contexto-identificacao.ts";

/** P1-1 do Astra r1: o contexto de identificação da proposta é selado pelo servidor, curto e preso à empresa. */
const PEPPER = "p".repeat(32);
const hashDe = (token: string) => createHash("sha256").update(token).digest("hex");
const TOKEN_HASH = hashDe("t".repeat(43));

test("selo abre só na mesma empresa, dentro do prazo e com o mesmo pepper; adulterado ou sem pepper = null", () => {
  const empresa = randomUUID();
  const proposta = randomUUID();
  const agora = 1_800_000_000_000;
  const selo = selarContextoProposta(empresa, proposta, TOKEN_HASH, agora, PEPPER)!;
  assert.ok(selo);
  assert.deepEqual(abrirContextoProposta(empresa, selo, agora + 1, PEPPER), { empresaId: empresa, propostaId: proposta, tokenHash: TOKEN_HASH, expiraEm: agora + TTL_CONTEXTO_PROPOSTA_MS });
  assert.equal(abrirContextoProposta(randomUUID(), selo, agora + 1, PEPPER), null, "outra empresa");
  assert.equal(abrirContextoProposta(empresa, selo, agora + TTL_CONTEXTO_PROPOSTA_MS, PEPPER), null, "vencido");
  assert.equal(abrirContextoProposta(empresa, selo, agora + 1, "q".repeat(32)), null, "outro pepper");
  const bytes = Buffer.from(selo, "base64url");
  bytes[bytes.length - 1] ^= 1;
  assert.equal(abrirContextoProposta(empresa, bytes.toString("base64url"), agora + 1, PEPPER), null, "adulterado");
  for (const ruim of [null, undefined, "", "curto", "*".repeat(80)]) assert.equal(abrirContextoProposta(empresa, ruim, agora, PEPPER), null);
  assert.equal(selarContextoProposta(empresa, proposta, TOKEN_HASH, agora, null), null, "sem pepper não há contexto (nem OTP)");
  assert.equal(selarContextoProposta(empresa, proposta, "nao-e-hash", agora, PEPPER), null, "sem hash do token não há selo");
});

test("r2 (P1): o selo leva o hash do token da abertura, autenticado; cada link gera um selo de geração própria", () => {
  const empresa = randomUUID();
  const proposta = randomUUID();
  const agora = 1_800_000_000_000;
  const antigo = hashDe("a".repeat(43));
  const novo = hashDe("b".repeat(43));
  const seloAntigo = selarContextoProposta(empresa, proposta, antigo, agora, PEPPER)!;
  const seloNovo = selarContextoProposta(empresa, proposta, novo, agora, PEPPER)!;
  assert.equal(abrirContextoProposta(empresa, seloAntigo, agora + 1, PEPPER)?.tokenHash, antigo);
  assert.equal(abrirContextoProposta(empresa, seloNovo, agora + 1, PEPPER)?.tokenHash, novo);
  assert.ok(seloNovo.length <= 600 && seloNovo.length >= 60, String(seloNovo.length));
});
