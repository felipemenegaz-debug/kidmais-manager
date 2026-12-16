import test from "node:test";
import assert from "node:assert/strict";
import { cliqueDoGoogle, consumirProtocolo, criarProtocolo, retirarProtocolo, sortearToken, textoDoProtocolo } from "./protocolo-whatsapp.ts";
import { numeroCanonico } from "../whatsapp/numero-canonico.ts";

const T1 = "0123456789", T2 = "ABCDEFGHJK";

test("token: 10 caracteres do alfabeto sem ambíguos, sempre diferente, e o texto volta ao mesmo token", () => {
  const vistos = new Set<string>();
  for (let i = 0; i < 500; i++) {
    const t = sortearToken();
    assert.match(t, /^[0-9A-HJKMNP-TV-Z]{10}$/);
    vistos.add(t);
    assert.deepEqual(retirarProtocolo(`Olá!\n${textoDoProtocolo(t)}`), { texto: "Olá!", token: t });
  }
  assert.equal(vistos.size, 500);
});

test("retirarProtocolo: sai do texto em qualquer posição; ambíguo não vale; texto comum intacto", () => {
  const p = textoDoProtocolo(T1);
  assert.deepEqual(retirarProtocolo(`${p}\nQuero orçamento`), { texto: "Quero orçamento", token: T1 });
  assert.deepEqual(retirarProtocolo(`Oi. ${p.toLowerCase()} obrigado`), { texto: "Oi. obrigado", token: T1 });
  assert.deepEqual(retirarProtocolo(p), { texto: "Protocolo do site", token: T1 }, "só o protocolo: fica o rótulo, sem o código");
  assert.deepEqual(retirarProtocolo(`a\n${p}\n${p}`), { texto: "a", token: T1 }, "o mesmo repetido");
  assert.deepEqual(retirarProtocolo(`a\n${p}\n${textoDoProtocolo(T2)}`), { texto: "a", token: null }, "dois distintos: ambíguo, mas os dois saem");
  for (const t of [null, "", "Oi, quero orçamento", "Protocolo do site", "Protocolo do site: 1234", `Protocolo do site: ${T1}`, "Protocolo do site: IIIII-LLLLL", `Protocolo: ${T1.slice(0, 5)}-${T1.slice(5)}`, `${p}9`])
    assert.deepEqual(retirarProtocolo(t), { texto: t, token: null }, String(t));
});

test("clique do Google: só com identificador que prova o anúncio; gad_source e fbclid sozinhos não provam", () => {
  for (const c of ["gclid", "gbraid", "wbraid", "gad_campaignid"]) assert.equal(cliqueDoGoogle({ [c]: "x" }), true, c);
  for (const ids of [{}, { gad_source: "1" }, { fbclid: "x" }]) assert.equal(cliqueDoGoogle(ids), false);
});

test("número canônico: nono dígito e pontuação são o mesmo; o código do país nunca é presumido; fora do formato é null", () => {
  const alvo = numeroCanonico("5561980000000");
  for (const n of ["+55 61 98000-0000", "https://wa.me/5561980000000", "556180000000"]) assert.equal(numeroCanonico(n), alvo, n);
  assert.notEqual(numeroCanonico("5561980000001"), alvo);
  // O fixo com um 9 na frente é outro número: só celular antigo (6 a 9) ganhou o nono dígito.
  assert.notEqual(numeroCanonico("+55 (11) 3456-7890"), numeroCanonico("+55 (11) 93456-7890"));
  assert.equal(numeroCanonico("+55 (11) 93456-7890"), "5511934567890");
  assert.equal(numeroCanonico("+55 (11) 96456-7890"), "551164567890");
  // Número de outro país com 11 dígitos não vira celular brasileiro (França +33 9… e DDD 33).
  assert.equal(numeroCanonico("+33 9 72 12 34 56"), "33972123456");
  assert.notEqual(numeroCanonico("+33 9 72 12 34 56"), numeroCanonico("https://wa.me/5533972123456"));
  for (const n of [null, undefined, "", "123", "1".repeat(16)]) assert.equal(numeroCanonico(n), null);
});

test("criar: sem origem comprovável, ambiente desconhecido ou número inválido, nenhuma consulta ao banco", async () => {
  const tx = { query: async () => assert.fail("não deve consultar") };
  const base = { empresaId: "e", siteId: "s", estabelecimentoId: null, ambiente: "staging", numero: "5561900000000", campanhaId: null, identificadores: {} };
  for (const c of [base, { ...base, identificadores: { fbclid: "x" } }, { ...base, identificadores: { gad_source: "1" } },
    { ...base, ambiente: null, campanhaId: "c" }, { ...base, ambiente: "local", campanhaId: "c" }, { ...base, numero: "1", campanhaId: "c" }])
    assert.equal(await criarProtocolo(tx as never, c), null);
  assert.equal(await consumirProtocolo(tx as never, { empresaId: "e", ambiente: "staging", numero: null, token: T1, em: new Date().toISOString() }), null);
});
