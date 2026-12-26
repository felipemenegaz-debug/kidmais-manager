import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EVENTOS } from "../log/eventos.ts";
import { cicloLimpeza, codigoDaFalha, ESPERA_CONTINUACAO_MS, ESPERA_MS, iniciarLimpeza, modoDaLimpeza, PRIMEIRA_ESPERA_MS, registrarResumo } from "./limpeza-prazo-embutida.ts";
import type { ResumoLimpeza } from "./limpeza-prazo.ts";

const resumo = (x: Partial<ResumoLimpeza> = {}): ResumoLimpeza => ({ modo: "contar", analisados: 10, empresas: 2, falhas: 0, codigosFalha: [], continuar: null,
  decisoes: { NO_PRAZO: 4, ESCALADO: 1, CONVITE_ABERTO: 1, NO_APLICATIVO: 1, NUNCA_TRABALHOU: 2, TRABALHOU: 1 }, ...x });

test("a limpeza por prazo nasce desligada: só os dois valores exatos ligam; qualquer outro desliga", () => {
  for (const v of [undefined, "", "true", "1", "on", "false", "ligado", "deletar"]) assert.equal(modoDaLimpeza({ EQUIPE_LIMPEZA_PRAZO: v }), null, String(v));
  assert.equal(modoDaLimpeza({}), null);
  assert.equal(modoDaLimpeza({ EQUIPE_LIMPEZA_PRAZO: "contar" }), "contar"); assert.equal(modoDaLimpeza({ EQUIPE_LIMPEZA_PRAZO: "apagar" }), "apagar");
  // As outras chaves da equipe não ligam a limpeza.
  assert.equal(modoDaLimpeza({ EQUIPE_ENABLED: "true", EQUIPE_APP_ENABLED: "true" }), null);
});

test("desligada não agenda nada; ligada espera antes do primeiro ciclo e só agenda o próximo quando o anterior termina", async () => {
  const nada = () => assert.fail("desligada não age");
  assert.equal(iniciarLimpeza({}, { processar: nada, agendar: nada, saida: nada }), false);
  const agenda: { fn: () => void; ms: number }[] = [], modos: unknown[] = [], logs: string[] = [];
  let soltos = 0;
  const respostas: (() => ResumoLimpeza | null)[] = [() => resumo({ modo: "apagar", continuar: "x" }), () => { throw new Error("nome de alguém"); }, () => null];
  assert.equal(iniciarLimpeza({ EQUIPE_LIMPEZA_PRAZO: "apagar" }, { saida: (m) => logs.push(m), agendar: (fn, ms) => { agenda.push({ fn, ms }); return { unref: () => soltos++ }; },
    processar: async (modo, inicio) => { modos.push([modo, inicio]); return respostas.shift()!(); } }), true);
  assert.deepEqual([agenda.length, agenda[0].ms, modos.length], [1, PRIMEIRA_ESPERA_MS, 0], "nada roda na subida do servidor");
  const rodar = async (n: number) => { agenda[n].fn(); await new Promise((f) => setImmediate(f)); };
  await rodar(0); assert.deepEqual([agenda.length, agenda[1].ms], [2, ESPERA_CONTINUACAO_MS]);
  await rodar(1); assert.deepEqual([agenda.length, agenda[2].ms], [3, ESPERA_MS], "falhou: tenta no dia seguinte, do começo");
  await rodar(2); assert.equal(agenda.length, 4);
  assert.deepEqual(modos, [["apagar", null], ["apagar", "x"], ["apagar", null]]); assert.equal(soltos, 4, "o timer não segura o desligamento");
  assert.equal(logs[0], '[Kidmais equipe] limpeza por prazo ligada {"motivo":"apagar"}'); assert.ok(!logs.join().includes("nome de alguém"), "o erro não vai para o log");
  assert.match(logs.at(-1)!, /sem a migration no banco \{"motivo":"apagar"\}/);
});

test("o log tem só o resultado e a contagem, em eventos declarados, e separa contar de apagar", async () => {
  const linhas = (r: ResumoLimpeza) => { const l: string[] = []; registrarResumo(r, (x) => l.push(x)); return l; };
  assert.deepEqual(linhas(resumo({ decisoes: { NO_PRAZO: 7, ESCALADO: 0, CONVITE_ABERTO: 0, NO_APLICATIVO: 0, NUNCA_TRABALHOU: 2, TRABALHOU: 1 } })), [["ANALISADOS", 10], ["EMPRESAS", 2], ["NO_PRAZO", 7], ["NUNCA_TRABALHOU", 2], ["TRABALHOU", 1]]
    .map(([motivo, quantidade]) => `[Kidmais equipe] limpeza por prazo contada ${JSON.stringify({ motivo, quantidade })}`));
  const apagou = linhas(resumo({ modo: "apagar", falhas: 1, codigosFalha: ["55P03"], continuar: "3f0c5b1e-0000-4000-8000-000000000000" }));
  assert.ok(apagou.includes('[Kidmais equipe] limpeza por prazo feita {"motivo":"FALHAS","quantidade":1}') && apagou.includes('[Kidmais equipe] falha na limpeza por prazo {"falha":"55P03"}'));
  assert.doesNotMatch(apagou.join(), /contada|3f0c5b1e|omitido/);
  assert.doesNotMatch(linhas(resumo({ codigosFalha: ["SEM_CODIGO"], falhas: 1 })).join(), /omitido/);
  const nada = linhas(resumo({ analisados: 0, empresas: 0, decisoes: { NO_PRAZO: 0, ESCALADO: 0, CONVITE_ABERTO: 0, NO_APLICATIVO: 0, NUNCA_TRABALHOU: 0, TRABALHOU: 0 } }));
  assert.deepEqual(nada, ['[Kidmais equipe] limpeza por prazo contada {"motivo":"ANALISADOS","quantidade":0}'], "ciclo vazio ainda deixa rastro de que rodou");
  // Falha do ciclo inteiro: a linha completa, só com o código. Erro de conexão do Node não é SQLSTATE.
  const falhou = async (erro: unknown) => { const l: string[] = []; assert.equal(await cicloLimpeza({ processar: async () => { throw erro; }, saida: (x) => l.push(x) }, "apagar"), null); return l; };
  const doBanco = Object.assign(new Error("Key (nome)=(Alguém)"), { code: "57014", table: "prestadores", routine: "ProcessInterrupts" });
  assert.deepEqual(await falhou(doBanco), ['[Kidmais equipe] ciclo da limpeza por prazo falhou {"falha":"57014"}']);
  for (const e of [Object.assign(new Error("x"), { code: "ECONNRESET" }), Object.assign(new Error("x"), { code: "EPIPE" }), new Error("x"), null, "x"]) assert.deepEqual(await falhou(e), ['[Kidmais equipe] ciclo da limpeza por prazo falhou {"falha":"SEM_CODIGO"}']);
  assert.deepEqual([codigoDaFalha({ code: "P0001" }), codigoDaFalha({ code: "SITUACAO_MUDOU" })], ["P0001", "SITUACAO_MUDOU"]);
  assert.equal(await cicloLimpeza({ processar: async () => resumo({ continuar: "x" }), saida: () => {} }, "contar"), "x");
  const fonte = readFileSync(new URL("./limpeza-prazo-embutida.ts", import.meta.url), "utf8"), pares = EVENTOS.filter((e) => e.prefixo === "[Kidmais equipe]");
  assert.equal(pares.length, 6);
  for (const e of pares) assert.ok(fonte.includes(`registrar('${e.prefixo}', '${e.evento}'`), `par declarado sem uso: ${e.evento}`);
});
