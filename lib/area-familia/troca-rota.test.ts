import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { referenciaDaSessao } from "./tokens.ts";

/**
 * Rota da troca de festa (156): a recuperação de uma troca já gravada vem antes de tudo e não conta no limite; o cookie
 * que já é o da festa pedida responde ok sem cookie novo; a recuperação é repetida depois de uma recusa da transação.
 */
test("rota da troca: recuperar antes de tudo e sem contar; só recuperar para ali; sessão sem marcar uso; 156 antes do ok; outra sessão recusa", () => {
  const s = readFileSync("app/b/[empresa]/minha-festa/api/trocar/route.ts", "utf8");
  assert.ok(s.includes("festa: z.string().uuid(), chave: z.string().uuid(), origem: z.string().regex(/^[A-Za-z0-9_-]{43}$/), soRecuperar: z.literal(true).optional(),") && s.includes("}).strict();"));
  const pos = (marca: string) => { const i = s.indexOf(marca); assert.ok(i > 0, marca); return i; };
  const ordem = [
    "const recuperada = await recuperarTroca(db(), empresa, pedido, dados.data.festa);",
    "if (recuperada) return comCookie(empresa, recuperada);",
    "if (dados.data.soRecuperar) return NADA_A_RECUPERAR();",
    "const sessao = await lerSessao(db(), empresa, token, { marcarUso: false });",
    "const confirmada = await recuperarTroca(db(), empresa, pedido, dados.data.festa);",
    "return confirmada ? comCookie(empresa, confirmada) : SESSAO_ENCERRADA();",
    "if (!(await variasFestasDisponivel(db()))) return TROCA_INDISPONIVEL();",
    'if (sessao.papel === "CONTRATANTE" && sessao.festaId === dados.data.festa.toLowerCase()) {',
    "if (referenciaDaSessao(sessao.sessaoId, pepper) !== dados.data.origem) return FESTA_TROCADA();",
    "limitarTrocaDaSessao(",
    "trocarFesta(tx, sessao, dados.data.festa, aparelho, pedido)",
    "const gravada = await recuperarTroca(db(), empresa, pedido, dados.data.festa);",
  ].map(pos);
  assert.deepEqual([...ordem].sort((x, y) => x - y), ordem, "ordem: recuperar, só recuperar, sessão (caiu: recuperar), 156, mesma festa, outra sessão, limite, troca, recuperar de novo");
  assert.equal((s.match(/lerSessao\(/g) ?? []).length, 1, "uma leitura da sessão, sem marcar uso");
  assert.equal((s.match(/limitarTrocaDaSessao\(/g) ?? []).length, 1, "o limite só no caminho que grava");
  assert.ok(!/console\.[a-z]+\([^)]*token/.test(s), "nada de token em log");
});

test("tela da troca: manda a origem, um pedido por vez entre abas, troca pendente antes do erro", () => {
  const s = readFileSync("components/area-familia/AreaFamilia.tsx", "utf8");
  assert.ok(s.includes("{ festa, chave: chaveDela, origem, ...(soRecuperar ? { soRecuperar } : {}) }"), "corpo com a origem");
  const trocar = s.slice(s.indexOf("  async function trocar(id: string) {"), s.indexOf("  async function trocarAgora(id: string) {"));
  assert.ok(trocar.indexOf("if (!travas || !origem) {") < trocar.indexOf("setTrocando(id);"), "sem Web Locks não troca");
  assert.ok(trocar.indexOf("setTrocando(id);") < trocar.indexOf("await travas.request("), "marca antes de esperar a vez");
  assert.ok(s.includes('if (codigoDe(r) === "FESTA_INDISPONIVEL") {') && s.includes("const p = await pedir(f.id, chaveDaTroca(f.id), true);"), "pendente só recupera");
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

test("referência da sessão: opaca, estável e diferente por sessão (A → B → A tem outra)", () => {
  const um = randomUUID();
  const outro = randomUUID();
  assert.match(referenciaDaSessao(um, "p"), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(referenciaDaSessao(um, "p"), referenciaDaSessao(um.toUpperCase(), "p"));
  assert.notEqual(referenciaDaSessao(um, "p"), referenciaDaSessao(outro, "p"));
  assert.notEqual(referenciaDaSessao(um, "p"), referenciaDaSessao(um, "q"), "sem o pepper não se calcula");
});

test("rota de ação: sessão sem marcar uso e festa trocada recusada antes da cota", () => {
  const s = readFileSync("app/b/[empresa]/minha-festa/api/acao/route.ts", "utf8");
  const ler = s.indexOf("const sessao = await lerSessao(db(), empresa, token, { marcarUso: false });");
  const recusa = s.indexOf("if (festa.toLowerCase() !== sessao.festaId) {");
  const limite = s.indexOf("limitarAcaoDaSessao(");
  const presa = s.indexOf("agirComSessao(tx, empresa, token, sessao, festa,");
  assert.ok(ler > 0 && ler < recusa && recusa < limite && limite < presa, "ordem: sessão, recusa, cota, transação presa");
});
