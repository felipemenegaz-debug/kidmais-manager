import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { linkClienteLigado, segredoLinkArea, segredoLinkEmUso } from "./regras-http.ts";
import { carregar } from "../../scripts/integracao-importados-test-support.ts";
import { derivarTokenLink, FORMATO_TOKEN_AREA, gerarTokenArea, hashTokenArea, tokenDoLinkDaFesta } from "./tokens.ts";

// 161: token calculado do id da linha, configuração (chave e segredo) e recuperação do link. Sem banco.
const { entradaPeloLinkDoCliente, recuperarTokenLink } = carregar<typeof import("./link-cliente.ts")>("lib/area-familia/link-cliente.ts");
const ID = "00000000-0000-4000-8000-00000000ab61";
const A = Buffer.alloc(32, 1);
const B = Buffer.alloc(32, 2);
const LIGADA = { AREA_FAMILIA_ENABLED: "true", AREA_FAMILIA_LINK_CLIENTE_ENABLED: "true", AREA_FAMILIA_LINK_SEGREDO: A.toString("base64") };

test("token: HMAC do tipo e do id, no formato de sempre, estável e separado por tipo, id e segredo", () => {
  const token = derivarTokenLink(A, "cliente", ID);
  assert.match(token, FORMATO_TOKEN_AREA);
  assert.equal(token, createHmac("sha256", A).update(`area-familia:link|v1|cliente|${ID}`).digest("base64url"));
  assert.equal(token, derivarTokenLink(A, "cliente", ID.toUpperCase()), "o id é canônico em minúsculas");
  const outros = [derivarTokenLink(A, "festa", ID), derivarTokenLink(B, "cliente", ID), derivarTokenLink(A, "cliente", ID.replace("61", "62"))];
  assert.equal(new Set([token, ...outros]).size, 4);
});

test("link da festa: com o segredo é calculado; sem, continua aleatório", () => {
  assert.equal(tokenDoLinkDaFesta(ID, A), derivarTokenLink(A, "festa", ID));
  assert.notEqual(tokenDoLinkDaFesta(ID, null), tokenDoLinkDaFesta(ID, null));
  assert.match(tokenDoLinkDaFesta(ID, null), FORMATO_TOKEN_AREA);
});

test("mostrar de novo: só se o token calculado confere com o hash gravado", () => {
  const token = derivarTokenLink(A, "cliente", ID);
  assert.equal(recuperarTokenLink(A, "cliente", ID, hashTokenArea(token)), token);
  assert.equal(recuperarTokenLink(B, "cliente", ID, hashTokenArea(token)), null, "segredo trocado");
  assert.equal(recuperarTokenLink(A, "festa", ID, hashTokenArea(token)), null, "outro tipo");
  assert.equal(recuperarTokenLink(A, "cliente", ID, hashTokenArea(gerarTokenArea())), null, "link aleatório de antes");
});

test("chave: desligada por padrão e só vale com a área ligada", () => {
  assert.equal(linkClienteLigado({}), false);
  assert.equal(linkClienteLigado({ AREA_FAMILIA_ENABLED: "true" }), false);
  assert.equal(linkClienteLigado({ AREA_FAMILIA_LINK_CLIENTE_ENABLED: "true" }), false);
  assert.equal(linkClienteLigado(LIGADA), true);
});

test("segredo: base64 com 32 bytes ou mais e diferente do pepper; senão, nada", () => {
  const valor = A.toString("base64");
  assert.deepEqual(segredoLinkArea({ AREA_FAMILIA_LINK_SEGREDO: ` ${valor}\n` }), A);
  const ruins = [undefined, "", "curto", Buffer.alloc(31, 1).toString("base64"), `${valor}!`, valor.slice(0, -1), "a".repeat(43)];
  for (const ruim of ruins) assert.equal(segredoLinkArea({ AREA_FAMILIA_LINK_SEGREDO: ruim }), null, String(ruim));
  assert.equal(segredoLinkArea({ AREA_FAMILIA_LINK_SEGREDO: valor, IDENTIDADE_OTP_PEPPER: valor }), null, "igual ao pepper");
});

test("entrada e geração: exigem a chave e o segredo (D-LC-7)", () => {
  assert.ok(entradaPeloLinkDoCliente(LIGADA));
  assert.deepEqual(segredoLinkEmUso(LIGADA), A);
  for (const troca of [{ AREA_FAMILIA_ENABLED: "false" }, { AREA_FAMILIA_LINK_CLIENTE_ENABLED: undefined }, { AREA_FAMILIA_LINK_SEGREDO: undefined }]) {
    const env = { ...LIGADA, ...troca };
    assert.equal(entradaPeloLinkDoCliente(env), undefined, JSON.stringify(Object.keys(troca)));
    assert.equal(segredoLinkEmUso(env), null, JSON.stringify(Object.keys(troca)));
  }
});

test("rotas da família: iniciar e confirmar passam a mesma entrada pelo link do cliente", () => {
  for (const rota of ["iniciar", "confirmar"]) {
    const texto = readFileSync(new URL(`../../app/b/[empresa]/minha-festa/api/${rota}/route.ts`, import.meta.url), "utf8");
    assert.match(texto, /linkCliente: entradaPeloLinkDoCliente\(\)/, rota);
  }
});
