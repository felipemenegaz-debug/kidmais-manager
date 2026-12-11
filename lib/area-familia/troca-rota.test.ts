import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * Rota da troca de festa (156): a recuperação de uma troca já gravada vem antes de tudo e não conta no limite; o cookie
 * que já é o da festa pedida responde ok sem cookie novo; a recuperação é repetida depois de uma recusa da transação.
 */
test("rota da troca: recuperar antes do limite e sem contar; cookie já na festa pedida é ok; recupera de novo após recusa", () => {
  const s = readFileSync("app/b/[empresa]/minha-festa/api/trocar/route.ts", "utf8");
  assert.match(s, /const corpo = z\.object\(\{ festa: z\.string\(\)\.uuid\(\), chave: z\.string\(\)\.uuid\(\) \}\)\.strict\(\);/);
  const recuperar = s.indexOf("const recuperada = await recuperarTroca(db(), empresa, pedido, dados.data.festa);");
  const devolve = s.indexOf("if (recuperada) return comCookie(empresa, recuperada);");
  const mesma = s.indexOf('if (sessao.papel === "CONTRATANTE" && sessao.festaId === dados.data.festa.toLowerCase()) {');
  const limite = s.indexOf("limitarTrocaDaSessao(");
  const transacao = s.indexOf("trocarFesta(tx, sessao, dados.data.festa, aparelho, pedido)");
  assert.ok(recuperar > 0 && recuperar < devolve && devolve < mesma && mesma < limite && limite < transacao, "ordem: recuperar, mesma festa, limite, troca");
  assert.equal((s.match(/limitarTrocaDaSessao\(/g) ?? []).length, 1, "o limite só no caminho que grava");
  const depois = s.indexOf("const gravada = await recuperarTroca(db(), empresa, pedido, dados.data.festa);");
  assert.ok(depois > transacao, "recusa por sessão ou filha ativa tenta recuperar a mesma troca");
  assert.ok(!/console\.[a-z]+\([^)]*token/.test(s), "nada de token em log");
});

test("recuperarTroca: uma consulta, sem lerSessao nem escrita", () => {
  const s = readFileSync("lib/area-familia/varias-festas.ts", "utf8");
  const corpo = s.slice(s.indexOf("export async function recuperarTroca("), s.indexOf("/** Cadastro de uma sessão de contratante com a 156:"));
  assert.ok(corpo.length > 100);
  assert.ok(!corpo.includes("lerSessao(") && !/\b(UPDATE|INSERT|DELETE)\b/.test(corpo) && !/FOR (UPDATE|SHARE)/.test(corpo), "sem escrita e sem travas");
  assert.equal((corpo.match(/conexao\.query/g) ?? []).length, 1, "a filha e o vínculo com o cookie no mesmo SELECT");
  for (const marca of ["fi.revogada_em IS NULL AND fi.expira_em > clock_timestamp()", "r.revogada_em IS NULL AND r.expira_em > clock_timestamp()",
    "e.codigo = $2 AND e.status = 'ATIVA'", "p.papel = 'CONTRATANTE' AND p.festa_id = $4::uuid", "s.motivo_revogacao = 'TROCA_DE_FESTA'"]) {
    assert.ok(corpo.includes(marca), marca);
  }
});
