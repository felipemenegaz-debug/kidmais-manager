import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * Rota da troca de festa (156): a recuperação de uma troca já gravada vem antes de tudo e não conta no limite; o cookie
 * que já é o da festa pedida responde ok sem cookie novo; a recuperação é repetida depois de uma recusa da transação.
 */
test("rota da troca: recuperar antes de tudo e sem contar; sessão sem marcar uso; 156 antes do ok; origem divergente recusa", () => {
  const s = readFileSync("app/b/[empresa]/minha-festa/api/trocar/route.ts", "utf8");
  assert.match(s, /const corpo = z\.object\(\{ festa: z\.string\(\)\.uuid\(\), chave: z\.string\(\)\.uuid\(\), origem: z\.string\(\)\.uuid\(\) \}\)\.strict\(\);/);
  const pos = (marca: string) => { const i = s.indexOf(marca); assert.ok(i > 0, marca); return i; };
  const ordem = [
    "const recuperada = await recuperarTroca(db(), empresa, pedido, dados.data.festa);",
    "if (recuperada) return comCookie(empresa, recuperada);",
    "const sessao = await lerSessao(db(), empresa, token, { marcarUso: false });",
    "if (!(await variasFestasDisponivel(db()))) return TROCA_INDISPONIVEL();",
    'if (sessao.papel === "CONTRATANTE" && sessao.festaId === dados.data.festa.toLowerCase()) {',
    "if (sessao.festaId !== dados.data.origem.toLowerCase()) return FESTA_TROCADA();",
    "limitarTrocaDaSessao(",
    "trocarFesta(tx, sessao, dados.data.festa, aparelho, pedido)",
    "const gravada = await recuperarTroca(db(), empresa, pedido, dados.data.festa);",
  ].map(pos);
  assert.deepEqual([...ordem].sort((x, y) => x - y), ordem, "ordem: recuperar, sessão, 156, mesma festa, origem, limite, troca, recuperar de novo");
  assert.equal((s.match(/lerSessao\(/g) ?? []).length, 1, "uma leitura da sessão, sem marcar uso");
  assert.equal((s.match(/limitarTrocaDaSessao\(/g) ?? []).length, 1, "o limite só no caminho que grava");
  assert.ok(!/console\.[a-z]+\([^)]*token/.test(s), "nada de token em log");
});

test("tela da troca: manda a origem, um pedido por vez entre abas, troca pendente antes do erro", () => {
  const s = readFileSync("components/area-familia/AreaFamilia.tsx", "utf8");
  assert.ok(s.includes("{ festa, chave: chaveDela, origem }"), "corpo com a origem");
  assert.ok(s.includes("travas.request("), "Web Locks entre abas");
  assert.ok(s.includes("await emFila(() => trocarAgora(id));"), "toda troca passa pela fila");
  assert.ok(s.includes('if (codigoDe(r) === "FESTA_INDISPONIVEL") {') && s.includes("for (const f of pendentes(id))"), "repete a troca pendente");
  assert.ok(s.includes('["SESSAO_ENCERRADA", "FESTA_TROCADA"].includes(codigoDe(r) ?? "")'), "FESTA_TROCADA recarrega");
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
