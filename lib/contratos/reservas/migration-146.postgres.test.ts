import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import { cliente, comercial, fechamento } from "../../marketing/harness-postgres.ts";
import { travarConfiguracaoAgenda } from "../../agenda/trava-configuracao.ts";
import { cenario, dia, representante } from "../../../scripts/integracao-importados-test-support.ts";

/**
 * F4a, migration 146 (reserva do horário ao liberar), no PostgreSQL DESCARTÁVEL restaurado do modelo 146 (o inventário inteiro
 * até a 151, depois a 146). Especificação F4a §11 (orquestracao/loop/contratos-f4-plano-20261206/especificacao-f4a.md):
 *  - 11.G: cadeia (anterior_id), sucessão conferida no COMMIT, DELETE recusado, nascimento aberto, instante dentro da transação,
 *    microssegundos comparados no PostgreSQL, fronteira exata do vencimento por statement_timestamp();
 *  - vencimento x garantia do sinal no mesmo destino (G<R, G=R, G>R) e em outro destino (duas linhas);
 *  - 11.E: a linha de controle é única (PK booleana com CHECK (id));
 *  - 11.B.4: cada FK das tabelas escritas depois da data X tem exatamente uma justificativa (tabela abaixo); FK nova reprova;
 *  - 11.I: kidmais146_destino_reservavel igual à kidmais019_validar_destino no domínio comum, e as duas divergências de propósito;
 *  - 11.F: multiplicidade (EXCEPT ALL nos dois sentidos) de kidmais094_ocupacoes e kidmais133_ocupacoes_escopo antes e depois
 *    da 146, num banco exclusivo copiado do modelo 151, com a tabela vazia e depois com dados da F4.
 * Só roda pelo `check:v1:postgres` com KIDMAIS_POSTGRES_DESCARTAVEL (nunca staging/produção).
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(f, "utf8");
const PRE = ler("database/checks/20261207_146_precheck.sql");
const UP = ler("database/migrations/20261207_146_reserva_ao_liberar.sql");
const POS = ler("database/checks/20261207_146_postcheck.sql");
const MODELO_151 = "kidmais_v1_modelo_151";

let a: Client;
let proximoDia = 400;
test.before(async () => { if (opt()) { a = await conectarDescartavel(); await a.query(POS); } });
test.after(async () => { if (a) await encerrarDescartavel(a); });

type Erro = { code?: string; message?: string; constraint?: string };
async function tx<T>(c: Client, corpo: () => Promise<T>) {
  await c.query("BEGIN");
  try { const r = await corpo(); await c.query("COMMIT"); return r; }
  catch (e) { await c.query("ROLLBACK").catch(() => undefined); throw e; }
}
/** A transação inteira precisa falhar (no comando ou no COMMIT) com um dos códigos; nada fica gravado. */
async function recusa(rotulo: string, corpo: () => Promise<unknown>, codigos: string[], trecho?: RegExp) {
  let erro: Erro | null = null;
  await a.query("BEGIN");
  try { await corpo(); await a.query("COMMIT"); }
  catch (e) { erro = e as Erro; }
  finally { await a.query("ROLLBACK").catch(() => undefined); }
  assert.ok(erro, `${rotulo}: deveria ter sido recusado`);
  assert.ok(codigos.includes(String(erro.code)), `${rotulo}: código ${erro.code} (${erro.message})`);
  if (trecho) assert.match(String(erro.message), trecho, rotulo);
}
const trava = (empresa: string, c: Client = a) => travarConfiguracaoAgenda(c, empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
const um = async <T extends object>(sql: string, v: unknown[] = []) => (await a.query<T>(sql, v)).rows[0];

type Fix = { empresa: string; usuario: string; agenda: string; titular: string; fechamento: string; contrato: string; versao: string; data: string };
/** Fechamento AGUARDANDO_CONTRATO (não ocupa), contrato aguardando assinatura e versão ativa. Dentro de uma transação. */
async function negociacao(c: Client, empresa: string, usuario: string, base: Awaited<ReturnType<typeof comercial>>, data: string, opcoes: { unidade?: string | null } = {}): Promise<Fix> {
  await travarConfiguracaoAgenda(c, empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
  const titular = await cliente(c, empresa, `Titular ${randomUUID().slice(0, 6)}`, null);
  const f = await fechamento(c, empresa, base, titular, { data, status: "AGUARDANDO_CONTRATO" });
  if (opcoes.unidade) await c.query(`UPDATE fechamentos SET estabelecimento_id = $2::uuid WHERE id = $1::uuid`, [f, opcoes.unidade]);
  const contrato = (await c.query<{ id: string }>(`INSERT INTO contratos (fechamento_id, status) VALUES ($1::uuid, 'AGUARDANDO_ASSINATURA') RETURNING id::text`, [f])).rows[0].id;
  const versao = (await c.query<{ id: string }>(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash) VALUES ($1::uuid, 1, 'ATIVA', '{}'::jsonb, $2) RETURNING id::text`,
    [contrato, "a".repeat(64)])).rows[0].id;
  await c.query(`INSERT INTO contrato_edicoes (contrato_versao_id, contrato_id, tipo, estado, dados_fonte, alteracoes, criado_por_usuario_id, atualizado_por_usuario_id)
     VALUES ($1::uuid, $2::uuid, 'INICIAL', 'EM_ELABORACAO', '{"schemaVersao":1}'::jsonb, '{}'::jsonb, $3::uuid, $3::uuid)`, [versao, contrato, usuario]);
  await c.query(`INSERT INTO contrato_fluxos (contrato_id, versao_em_preparacao_id) VALUES ($1::uuid, $2::uuid)`, [contrato, versao]);
  return { empresa, usuario, agenda: base.agenda, titular, fechamento: f, contrato, versao, data };
}
async function empresaComNegociacao(c: Client = a, unidades = 0) {
  return tx(c, async () => {
    const e = await cenario(c, unidades);
    const base = await comercial(c, e.empresa);
    const data = dia(proximoDia++);
    return { e, base, fix: await negociacao(c, e.empresa, e.usuario, base, data) };
  });
}
const INSERIR = `INSERT INTO contrato_reservas_horario (empresa_id, fechamento_id, cliente_id, contrato_id, contrato_versao_id, data_evento, horario_inicio, horario_fim,
    estabelecimento_id, configuracao_agenda_id, salao_id, reservada_em, valida_ate, autor_id, anterior_id)
  VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::date, '14:00', '18:00', NULL, $7::uuid, NULL, now(), now() + interval '3 days', $8::uuid, $9::uuid) RETURNING id::text`;
const inserir = async (f: Fix, anterior: string | null = null, c: Client = a) =>
  (await c.query<{ id: string }>(INSERIR, [f.empresa, f.fechamento, f.titular, f.contrato, f.versao, f.data, f.agenda, f.usuario, anterior])).rows[0].id;
// Um único t por chamada (como o serviço): o prazo é t + 3 dias exatos.
const SUCEDER = `WITH t AS (SELECT clock_timestamp() AS t)
  SELECT kidmais146_suceder($1::uuid, $2, t.t, $3::uuid, $4::uuid, $5::date, '14:00', '18:00', NULL, $6::uuid, NULL, t.t + interval '3 days')::text AS id FROM t`;
const suceder = async (f: Fix, reserva: string, motivo = "RENOVADA") =>
  (await a.query<{ id: string }>(SUCEDER, [reserva, motivo, f.usuario, f.versao, f.data, f.agenda])).rows[0].id;
/** Prazo gravado direto (sem dormir): o gatilho de gravação é desligado só nesta transação. */
async function prazo(id: string, expr: string, nascida?: string) {
  await a.query("SET CONSTRAINTS ALL IMMEDIATE");
  await a.query("ALTER TABLE contrato_reservas_horario DISABLE TRIGGER kidmais146_reserva_gravar");
  await a.query(`UPDATE contrato_reservas_horario SET valida_ate = ${expr}${nascida ? `, reservada_em = ${nascida}` : ""} WHERE id = $1::uuid`, [id]);
  // O gatilho adiado da sucessão enfileirou um evento: conferir agora, antes de religar o gatilho de gravação.
  await a.query("SET CONSTRAINTS ALL IMMEDIATE");
  await a.query("ALTER TABLE contrato_reservas_horario ENABLE TRIGGER kidmais146_reserva_gravar");
}
const origens = async (f: Fix) => (await a.query<{ origem: string }>(
  `SELECT origem FROM kidmais094_ocupacoes($1::date, $1::date) WHERE fechamento_id = $2::uuid ORDER BY 1`, [f.data, f.fechamento])).rows.map((r) => r.origem);
const origensEscopo = async (f: Fix) => (await a.query<{ origem: string }>(
  `SELECT origem FROM kidmais133_ocupacoes_escopo($1::date, $1::date, $3::uuid, NULL) WHERE fechamento_id = $2::uuid ORDER BY 1`, [f.data, f.fechamento, f.empresa])).rows.map((r) => r.origem);

test("146 11.G: anterior_id só pela cadeia do próprio contrato; caminho normal UPDATE+INSERT aceito", { skip: !opt(), timeout: 120_000 }, async () => {
  const { e: eX, base: bX, fix: X } = await empresaComNegociacao();
  const { fix: Y } = await empresaComNegociacao();
  const R1 = await tx(a, () => inserir(X));
  const RY = await tx(a, async () => { const r = await inserir(Y); await a.query(SUCEDER, [r, "SUBSTITUIDA", Y.usuario, Y.versao, Y.data, Y.agenda]); return r; });
  // Outro contrato da mesma empresa.
  const X2 = await tx(a, () => negociacao(a, eX.empresa, eX.usuario, bX, dia(proximoDia++)));
  const R2 = await tx(a, () => inserir(X2));
  await recusa("anterior de outro contrato da mesma empresa", () => inserir(X, R2), ["23514", "23503"], /predecessora/);
  await recusa("anterior de outra empresa (já encerrada SUBSTITUIDA)", () => inserir(X, RY), ["23514", "23503"]);
  await recusa("predecessora ainda aberta", () => inserir(X, R1), ["23514"], /predecessora/);
  await recusa("anterior_id = id", () => a.query(INSERIR.replace("(empresa_id,", "(id, empresa_id,").replace("VALUES ($1::uuid,", "VALUES ($10::uuid, $1::uuid,"),
    [X.empresa, X.fechamento, X.titular, X.contrato, X.versao, X.data, X.agenda, X.usuario, null, null].map((v, i) => (i === 8 ? "00000000-0000-4000-8000-000000000146" : i === 9 ? "00000000-0000-4000-8000-000000000146" : v))),
  ["23514"]);
  // Caminho normal: encerra e cria a sucessora no mesmo t (pela função e à mão).
  const S1 = await tx(a, () => suceder(X, R1));
  const S2 = await tx(a, async () => {
    const t = (await um<{ t: string }>("SELECT clock_timestamp()::text AS t")).t;
    await a.query(`UPDATE contrato_reservas_horario SET encerramento = 'SUBSTITUIDA', encerrada_em = $2::timestamptz, encerrada_por = $3::uuid WHERE id = $1::uuid`, [S1, t, X.usuario]);
    return (await a.query<{ id: string }>(INSERIR.replace("now(), now() + interval '3 days'", "$10::timestamptz, $10::timestamptz + interval '3 days'"),
      [X.empresa, X.fechamento, X.titular, X.contrato, X.versao, X.data, X.agenda, X.usuario, S1, t])).rows[0].id;
  });
  await recusa("segunda sucessora", () => inserir(X, R1), ["23505"]);
  await recusa("UPDATE de anterior_id na aberta", () => a.query(`UPDATE contrato_reservas_horario SET anterior_id = $2::uuid WHERE id = $1::uuid`, [S2, R1]), ["23514"]);
  await recusa("UPDATE de anterior_id junto com o encerramento", () => a.query(
    `UPDATE contrato_reservas_horario SET anterior_id = NULL, encerramento = 'SOLTA_OPERADOR', encerrada_em = now() WHERE id = $1::uuid`, [S2]), ["23514"], /imutáveis/);
  await recusa("ciclo de duas linhas (predecessora apontando para a sucessora)", () => a.query(
    `UPDATE contrato_reservas_horario SET anterior_id = $2::uuid WHERE id = $1::uuid`, [R1, S1]), ["23514"], /imutável/);
  const cadeia = (await a.query<{ id: string; anterior_id: string | null; encerramento: string | null; renovacoes: number }>(
    `SELECT id::text, anterior_id::text, encerramento, renovacoes FROM contrato_reservas_horario WHERE contrato_id = $1::uuid ORDER BY reservada_em, id`, [X.contrato])).rows;
  assert.deepEqual(cadeia.map((r) => [r.id, r.anterior_id, r.encerramento, r.renovacoes]),
    [[R1, null, "RENOVADA", 0], [S1, R1, "SUBSTITUIDA", 1], [S2, S1, null, 0]]);
});

test("146 11.G: sucessão conferida no COMMIT (diferida), SAVEPOINT desfeito e SET CONSTRAINTS ALL IMMEDIATE só antecipa", { skip: !opt(), timeout: 120_000 }, async () => {
  const { fix: X } = await empresaComNegociacao();
  const R = await tx(a, () => inserir(X));
  // RENOVADA sozinha: o UPDATE passa, o COMMIT falha.
  await a.query("BEGIN");
  await a.query(`UPDATE contrato_reservas_horario SET encerramento = 'RENOVADA', encerrada_em = now() WHERE id = $1::uuid`, [R]);
  await assert.rejects(a.query("COMMIT"), (e: Erro) => e.code === "23514" && /sem exatamente uma sucessora/.test(String(e.message)));
  await a.query("ROLLBACK").catch(() => undefined);
  // SET CONSTRAINTS ALL IMMEDIATE antecipa a mesma recusa.
  await a.query("BEGIN");
  await a.query(`UPDATE contrato_reservas_horario SET encerramento = 'SUBSTITUIDA', encerrada_em = now() WHERE id = $1::uuid`, [R]);
  await assert.rejects(a.query("SET CONSTRAINTS ALL IMMEDIATE"), (e: Erro) => e.code === "23514");
  await a.query("ROLLBACK");
  // Sucessora com reservada_em diferente do encerrada_em da predecessora: o COMMIT falha.
  await a.query("BEGIN");
  await a.query(`UPDATE contrato_reservas_horario SET encerramento = 'RENOVADA', encerrada_em = now() WHERE id = $1::uuid`, [R]);
  await a.query(INSERIR.replace("now(), now() + interval '3 days'", "clock_timestamp(), clock_timestamp() + interval '3 days'"),
    [X.empresa, X.fechamento, X.titular, X.contrato, X.versao, X.data, X.agenda, X.usuario, R]);
  await assert.rejects(a.query("COMMIT"), (e: Erro) => e.code === "23514");
  await a.query("ROLLBACK").catch(() => undefined);
  // Outro encerramento com sucessora: recusado no COMMIT (só RENOVADA/SUBSTITUIDA têm sucessora).
  await recusa("SOLTA_OPERADOR com sucessora", async () => {
    await a.query(`UPDATE contrato_reservas_horario SET encerramento = 'SOLTA_OPERADOR', encerrada_em = now() WHERE id = $1::uuid`, [R]);
    await inserir(X, R);
    await a.query(`SET CONSTRAINTS ALL IMMEDIATE`);
  }, ["23514"]);
  // SAVEPOINT desfeito no meio da sucessão: nada fica e o COMMIT passa.
  await tx(a, async () => {
    await a.query("SAVEPOINT sucessao");
    await suceder(X, R);
    await a.query("ROLLBACK TO SAVEPOINT sucessao");
  });
  assert.deepEqual((await a.query(`SELECT encerramento FROM contrato_reservas_horario WHERE contrato_id = $1::uuid`, [X.contrato])).rows, [{ encerramento: null }]);
  // Renovação válida dentro de SAVEPOINT, depois da simulação desfeita (como a renovação faz).
  const S = await tx(a, async () => {
    await trava(X.empresa);
    await a.query("SAVEPOINT kidmais_f4_simulacao");
    await a.query(`UPDATE fechamentos SET convidados = convidados WHERE id = $1::uuid`, [X.fechamento]);
    await a.query("ROLLBACK TO SAVEPOINT kidmais_f4_simulacao");
    await a.query("SAVEPOINT renovar");
    const s = await suceder(X, R);
    await a.query("RELEASE SAVEPOINT renovar");
    return s;
  });
  const linhas = (await a.query<{ ok: boolean }>(
    `SELECT p.encerrada_em = s.reservada_em AND s.valida_ate = s.reservada_em + interval '3 days' AND s.renovacoes = 1 AS ok
       FROM contrato_reservas_horario p JOIN contrato_reservas_horario s ON s.anterior_id = p.id WHERE s.id = $1::uuid`, [S])).rows;
  assert.deepEqual(linhas, [{ ok: true }]);
  // INSERT com anterior_id de predecessora encerrada em transação anterior: recusado (sucessora única).
  await recusa("sucessora tardia", () => inserir(X, R), ["23505", "23514"]);
});

test("146 11.G (D-F4a-2): cadeia íntegra venha de onde vier; par direto coerente aceito, pares diretos incoerentes recusados", { skip: !opt(), timeout: 120_000 }, async () => {
  const { fix: X } = await empresaComNegociacao();
  const { fix: Y } = await empresaComNegociacao();
  const encerrar = (id: string, motivo: string, quando = "now()") =>
    a.query(`UPDATE contrato_reservas_horario SET encerramento = '${motivo}', encerrada_em = ${quando} WHERE id = $1::uuid`, [id]);
  const comInstante = (expr: string) => INSERIR.replace("now(), now() + interval '3 days'", `${expr}, ${expr} + interval '3 days'`);
  const argumentos = (f: Fix, anterior: string) => [f.empresa, f.fechamento, f.titular, f.contrato, f.versao, f.data, f.agenda, f.usuario, anterior];
  // Par direto coerente (sem kidmais146_suceder): encerrar RENOVADA e inserir a sucessora no mesmo instante, mesmo contrato.
  const R = await tx(a, () => inserir(X));
  const S = await tx(a, async () => { await encerrar(R, "RENOVADA"); return inserir(X, R); });
  const par = (await a.query<{ ok: boolean }>(
    `SELECT p.encerramento = 'RENOVADA' AND p.encerrada_em = s.reservada_em AND s.encerramento IS NULL AS ok
       FROM contrato_reservas_horario p JOIN contrato_reservas_horario s ON s.anterior_id = p.id WHERE s.id = $1::uuid`, [S])).rows;
  assert.deepEqual(par, [{ ok: true }], "par direto coerente aceito: a garantia é a cadeia, não o chamador");
  // Também SUBSTITUIDA direta coerente.
  const S2 = await tx(a, async () => { await encerrar(S, "SUBSTITUIDA"); return inserir(X, S); });
  // Pares diretos incoerentes: todos recusados e nada fica.
  const antes = (await a.query(`SELECT count(*)::int n FROM contrato_reservas_horario WHERE contrato_id IN ($1::uuid, $2::uuid)`, [X.contrato, Y.contrato])).rows[0].n;
  await recusa("instante divergente", async () => {
    await encerrar(S2, "RENOVADA");
    await a.query(comInstante("clock_timestamp()"), argumentos(X, S2));
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
  }, ["23514"]);
  await recusa("encerrada RENOVADA sem sucessora", async () => { await encerrar(S2, "RENOVADA"); await a.query("SET CONSTRAINTS ALL IMMEDIATE"); }, ["23514"]);
  await recusa("duas sucessoras", async () => { await encerrar(S2, "RENOVADA"); await inserir(X, S2); await inserir(X, S2); }, ["23505"]);
  await recusa("sucessora em outro contrato", async () => { await encerrar(S2, "RENOVADA"); await inserir(Y, S2); }, ["23503", "23514"]);
  await recusa("predecessora com outro motivo", async () => { await encerrar(S2, "SOLTA_OPERADOR"); await inserir(X, S2); }, ["23514"]);
  await recusa("predecessora ainda aberta", () => inserir(X, S2), ["23514"]);
  assert.equal((await a.query(`SELECT count(*)::int n FROM contrato_reservas_horario WHERE contrato_id IN ($1::uuid, $2::uuid)`, [X.contrato, Y.contrato])).rows[0].n, antes);
  assert.equal((await a.query<{ e: string | null }>(`SELECT encerramento e FROM contrato_reservas_horario WHERE id = $1::uuid`, [S2])).rows[0].e, null);
});

test("146 11.G: DELETE recusado (sucessora, predecessora, aberta, encerrada) e cadeia intacta", { skip: !opt(), timeout: 120_000 }, async () => {
  const { fix: X } = await empresaComNegociacao();
  const R = await tx(a, () => inserir(X));
  const S = await tx(a, () => suceder(X, R));
  const { fix: Y } = await empresaComNegociacao();
  const Z = await tx(a, async () => { const z = await inserir(Y); await a.query(`UPDATE contrato_reservas_horario SET encerramento = 'SOLTA_OPERADOR', encerrada_em = now() WHERE id = $1::uuid`, [z]); return z; });
  for (const [rotulo, id] of [["sucessora", S], ["predecessora", R], ["encerrada sem cadeia", Z]] as const) {
    await recusa(`DELETE da ${rotulo}`, () => a.query(`DELETE FROM contrato_reservas_horario WHERE id = $1::uuid`, [id]), ["23514"], /não se apaga/);
  }
  await recusa("DELETE de tudo", () => a.query(`DELETE FROM contrato_reservas_horario`), ["23514"]);
  assert.equal(Number((await um<{ n: string }>(`SELECT count(*) n FROM contrato_reservas_horario WHERE id = ANY($1::uuid[])`, [[R, S, Z]])).n), 3);
});

test("146 11.G: nascimento aberto, instante dentro da transação e microssegundos comparados no PostgreSQL", { skip: !opt(), timeout: 120_000 }, async () => {
  const { fix: X } = await empresaComNegociacao();
  const comInstante = (expr: string) => INSERIR.replace("now(), now() + interval '3 days'", `${expr}, ${expr} + interval '3 days'`);
  const v = [X.empresa, X.fechamento, X.titular, X.contrato, X.versao, X.data, X.agenda, X.usuario, null];
  await recusa("reservada_em antes do início da transação", () => a.query(comInstante("(transaction_timestamp() - interval '1 microsecond')"), v), ["23514"], /fora da transação/);
  await recusa("reservada_em no futuro", () => a.query(comInstante("(clock_timestamp() + interval '1 second')"), v), ["23514"], /fora da transação/);
  // Nascimento com qualquer campo do encerramento (gatilho ligado): recusado.
  for (const [rotulo, colunas, valores] of [["só encerrada_em", "encerrada_em", "now()"], ["só encerrada_por", "encerrada_por", "$8::uuid"],
    ["motivo sem instante", "encerramento", "'SOLTA_OPERADOR'"]] as const) {
    await recusa(`nasce com ${rotulo}`, () => a.query(INSERIR.replace("valida_ate, autor_id, anterior_id)", `valida_ate, autor_id, anterior_id, ${colunas})`)
      .replace("$8::uuid, $9::uuid)", `$8::uuid, $9::uuid, ${valores})`), v), ["23514"]);
  }
  // Nascimento com encerramento, direto (gatilho ligado).
  await recusa("INSERT já encerrada", () => a.query(INSERIR.replace("valida_ate, autor_id, anterior_id)", "valida_ate, autor_id, anterior_id, encerramento, encerrada_em)")
    .replace("$8::uuid, $9::uuid)", "$8::uuid, $9::uuid, 'SOLTA_OPERADOR', now())"), v), ["23514"], /nasce aberta/);
  // Microssegundos: o t capturado no PostgreSQL é o mesmo em encerrada_em, reservada_em e no prazo (+3 dias exatos).
  const R = await tx(a, () => inserir(X));
  const r = await tx(a, async () => um<{ ok: boolean; t: string; us: number }>(
    `WITH t AS (SELECT clock_timestamp() AS t), s AS (
       SELECT kidmais146_suceder($1::uuid, 'RENOVADA', t.t, $2::uuid, $3::uuid, $4::date, '14:00', '18:00', NULL, $5::uuid, NULL, t.t + interval '3 days') AS id, t.t FROM t)
     SELECT true AS ok, s.t::text AS t, (extract(microseconds FROM s.t)::bigint % 1000)::int AS us, s.id::text AS sid FROM s`, [R, X.usuario, X.versao, X.data, X.agenda]));
  const prova = await um<{ igual: boolean; prazo: boolean; texto: string }>(
    `SELECT p.encerrada_em = s.reservada_em AND s.reservada_em = $2::timestamptz AS igual, s.valida_ate - s.reservada_em = interval '3 days' AS prazo,
            s.reservada_em::text AS texto
       FROM contrato_reservas_horario s JOIN contrato_reservas_horario p ON p.id = s.anterior_id WHERE p.id = $1::uuid`, [R, r.t]);
  assert.deepEqual([prova.igual, prova.prazo, prova.texto], [true, true, r.t], "t idêntico até o microssegundo");
});

test("146 11.G: vencimento por statement_timestamp() com fronteira exata (igual não ocupa; +1 µs ocupa)", { skip: !opt(), timeout: 120_000 }, async () => {
  const { fix: X } = await empresaComNegociacao();
  const R = await tx(a, () => inserir(X));
  assert.deepEqual(await origens(X), ["RESERVA_CONTRATO"]);
  assert.deepEqual(await origensEscopo(X), ["RESERVA_CONTRATO"]);
  // Dentro de um DO, statement_timestamp() é o mesmo em todos os comandos: o prazo é gravado exatamente nele.
  await a.query("BEGIN");
  try {
    await a.query("ALTER TABLE contrato_reservas_horario DISABLE TRIGGER kidmais146_reserva_gravar");
    await a.query(`DO $$
      DECLARE n int; m int;
      BEGIN
        UPDATE contrato_reservas_horario SET valida_ate = statement_timestamp() WHERE id = '${R}';
        SELECT count(*) INTO n FROM kidmais094_ocupacoes('${X.data}', '${X.data}') o WHERE o.origem = 'RESERVA_CONTRATO' AND o.fechamento_id = '${X.fechamento}';
        SELECT count(*) INTO m FROM kidmais133_ocupacoes_escopo('${X.data}', '${X.data}', '${X.empresa}', NULL) o WHERE o.origem = 'RESERVA_CONTRATO' AND o.fechamento_id = '${X.fechamento}';
        IF n <> 0 OR m <> 0 THEN RAISE EXCEPTION 'valida_ate = agora ocupou (% %)', n, m; END IF;
        UPDATE contrato_reservas_horario SET valida_ate = statement_timestamp() + interval '1 microsecond' WHERE id = '${R}';
        SELECT count(*) INTO n FROM kidmais094_ocupacoes('${X.data}', '${X.data}') o WHERE o.origem = 'RESERVA_CONTRATO' AND o.fechamento_id = '${X.fechamento}';
        SELECT count(*) INTO m FROM kidmais133_ocupacoes_escopo('${X.data}', '${X.data}', '${X.empresa}', NULL) o WHERE o.origem = 'RESERVA_CONTRATO' AND o.fechamento_id = '${X.fechamento}';
        IF n <> 1 OR m <> 1 THEN RAISE EXCEPTION 'agora + 1 µs não ocupou (% %)', n, m; END IF;
        UPDATE contrato_reservas_horario SET valida_ate = statement_timestamp() - interval '1 microsecond' WHERE id = '${R}';
        SELECT count(*) INTO n FROM kidmais094_ocupacoes('${X.data}', '${X.data}') o WHERE o.origem = 'RESERVA_CONTRATO' AND o.fechamento_id = '${X.fechamento}';
        IF n <> 0 THEN RAISE EXCEPTION 'agora - 1 µs ocupou'; END IF;
      END $$`);
  } finally { await a.query("ROLLBACK"); }
  // Encerrada não ocupa, mesmo no prazo.
  await tx(a, () => a.query(`UPDATE contrato_reservas_horario SET encerramento = 'SOLTA_OPERADOR', encerrada_em = now(), encerrada_por = $2::uuid WHERE id = $1::uuid`, [R, X.usuario]));
  assert.deepEqual(await origens(X), []);
});

test("146: reserva x garantia do sinal (G<R, G=R, G>R, sem reserva) no mesmo destino e em outro destino", { skip: !opt(), timeout: 120_000 }, async () => {
  const garantir = async (f: Fix, inicio: string, garantia: string, confirmado = "now()") => {
    await trava(f.empresa);
    await a.query(`INSERT INTO pre_reserva_aceites(empresa_id,fechamento_id,cliente_id,inicio_evento,fim_evento,preco_aceito_centavos,sinal_centavos,recebedor,chave_pix,termos_versao,termos_aceitos)
      VALUES($1,$2,$3,($4::date + $5::time) AT TIME ZONE 'America/Sao_Paulo',($4::date + time '18:00') AT TIME ZONE 'America/Sao_Paulo',25000,10000,'Teste','pix@example.test','1','Teste')`,
    [f.empresa, f.fechamento, f.titular, f.data, inicio]);
    const e2e = `E${String(Date.now()).padStart(20, "0").slice(-20)}${randomUUID().replace(/-/g, "").slice(0, 11)}`;
    await a.query(`INSERT INTO pre_reserva_recebimentos(empresa_id,fechamento_id,end_to_end_id,valor_centavos,confirmado_por,sinal_garantido_centavos,confirmado_em,garantia_ate)
      VALUES($1,$2,$3,10000,$4,10000,${confirmado},${garantia})`, [f.empresa, f.fechamento, e2e, f.usuario]);
  };
  // Mesmo destino, G e R válidas: só a PRE_RESERVA (sem linha dupla).
  const { fix: A1 } = await empresaComNegociacao();
  const RA = await tx(a, async () => { await garantir(A1, "14:00", "now() + interval '1 day'"); return inserir(A1); });
  assert.deepEqual(await origens(A1), ["PRE_RESERVA"], "G e R válidas, mesmo destino");
  assert.deepEqual(await origensEscopo(A1), ["PRE_RESERVA"]);
  // G vencida, R válida (G < R): a reserva aparece.
  const { fix: A2 } = await empresaComNegociacao();
  await tx(a, async () => { await garantir(A2, "14:00", "now() - interval '1 hour'", "now() - interval '3 days'"); await inserir(A2); });
  assert.deepEqual(await origens(A2), ["RESERVA_CONTRATO"], "G vencida");
  // R vencida, G válida (G > R): só a garantia.
  await tx(a, () => prazo(RA, "now() - interval '1 microsecond'"));
  assert.deepEqual(await origens(A1), ["PRE_RESERVA"], "R vencida");
  // G e R no mesmo instante (G = R), já passado: nada ocupa.
  const { fix: A3 } = await empresaComNegociacao();
  await tx(a, async () => {
    await garantir(A3, "14:00", "now() - interval '1 hour'", "now() - interval '3 days'");
    const r = await inserir(A3);
    await prazo(r, "(SELECT garantia_ate FROM pre_reserva_recebimentos WHERE fechamento_id = '" + A3.fechamento + "')", "now() - interval '3 days'");
  });
  assert.deepEqual(await origens(A3), [], "G = R vencidas");
  // Outro destino (início diferente), as duas válidas: duas linhas.
  const { fix: A4 } = await empresaComNegociacao();
  await tx(a, async () => { await garantir(A4, "13:00", "now() + interval '1 day'"); await inserir(A4); });
  assert.deepEqual(await origens(A4), ["PRE_RESERVA", "RESERVA_CONTRATO"], "destinos diferentes");
  assert.deepEqual(await origensEscopo(A4), ["PRE_RESERVA", "RESERVA_CONTRATO"]);
  // Sem reserva: só a garantia (como hoje).
  const { fix: A5 } = await empresaComNegociacao();
  await tx(a, () => garantir(A5, "14:00", "now() + interval '1 day'"));
  assert.deepEqual(await origens(A5), ["PRE_RESERVA"]);
  // Soltar com sinal ativo: a garantia continua, a reserva sai.
  await tx(a, () => a.query(`UPDATE contrato_reservas_horario SET encerramento = 'SOLTA_OPERADOR', encerrada_em = now() WHERE fechamento_id = $1::uuid`, [A4.fechamento]));
  assert.deepEqual(await origens(A4), ["PRE_RESERVA"]);
});

test("146 11.E: a linha de controle é única (PK booleana com CHECK (id)) e nasce ligada", { skip: !opt() }, async () => {
  assert.deepEqual((await a.query(`SELECT id, criacao_suspensa_em FROM contrato_reservas_controle`)).rows, [{ id: true, criacao_suspensa_em: null }]);
  await recusa("segunda linha true", () => a.query(`INSERT INTO contrato_reservas_controle (id) VALUES (true)`), ["23505"]);
  await recusa("linha false", () => a.query(`INSERT INTO contrato_reservas_controle (id) VALUES (false)`), ["23514"]);
  // Índices únicos obrigatórios (independentes da medição de custo).
  const unicos = (await a.query<{ nome: string; def: string }>(
    `SELECT indexrelid::regclass::text AS nome, pg_get_indexdef(indexrelid) AS def FROM pg_index WHERE indrelid = 'contrato_reservas_horario'::regclass AND indisunique AND NOT indisprimary ORDER BY 1`)).rows;
  assert.deepEqual(unicos.map((u) => u.nome), ["kidmais146_reserva_aberta_por_contrato", "kidmais146_reserva_chave_uk", "kidmais146_reserva_contrato_id_uk", "kidmais146_reserva_sucessora_unica"]);
  assert.match(unicos[0].def, /\(contrato_id\) WHERE \(encerramento IS NULL\)/);
  assert.match(unicos[1].def, /\(empresa_id, contrato_id, chave_idempotencia\) WHERE \(chave_idempotencia IS NOT NULL\)/);
  assert.match(unicos[3].def, /\(anterior_id\) WHERE \(anterior_id IS NOT NULL\)/);
});

/**
 * 11.B.4: cada FK das tabelas escritas depois da data X (formalização e simulação) tem exatamente uma justificativa.
 * 1 = pré-trava FOR KEY SHARE antes de X (travarCatalogo); 2 = trava comum anterior que impede o editor de estar no meio;
 * 3 = criada na própria transação depois de X; 4 = não escrita nos ramos da F4 (motivo).
 */
const JUSTIFICATIVAS: Record<string, [1 | 2 | 3 | 4, string]> = {
  "fechamento_adicionais.fechamento_adicionais_adicional_fk": [1, "adicionais FOR KEY SHARE"],
  "fechamento_adicionais.fechamento_adicionais_fechamento_fk": [2, "o próprio fechamento, lido FOR UPDATE no passo 1"],
  "fechamento_adicionais.fechamento_adicionais_preco_fk": [1, "precos_adicional FOR KEY SHARE"],
  "fechamento_pacote_composicao.fechamento_pacote_composicao_adicional_fk": [1, "adicionais FOR KEY SHARE"],
  "fechamento_pacote_composicao.fechamento_pacote_composicao_categoria_fk": [1, "buffet_categorias FOR KEY SHARE"],
  "fechamento_pacote_composicao.fechamento_pacote_composicao_snapshot_fk": [3, "snapshot criado na transação (029:132-134)"],
  "fechamento_pacote_itens_especificos.fechamento_pacote_itens_especificos_categoria_id_fkey": [1, "buffet_categorias FOR KEY SHARE"],
  "fechamento_pacote_itens_especificos.fechamento_pacote_itens_especificos_item_id_fkey": [1, "buffet_itens FOR KEY SHARE"],
  "fechamento_pacote_itens_especificos.fechamento_pacote_itens_especificos_snapshot_id_fkey": [3, "snapshot criado na transação (051:14-15)"],
  "fechamento_pacote_snapshots.fechamento_pacote_snapshots_anterior_fk": [2, "snapshot anterior do mesmo fechamento (fechamento FOR UPDATE; snapshot imutável)"],
  "fechamento_pacote_snapshots.fechamento_pacote_snapshots_anterior_mesmo_fechamento_fk": [2, "idem, par (anterior, fechamento)"],
  "fechamento_pacote_snapshots.fechamento_pacote_snapshots_ator_fk": [2, "usuário travado por provarTenant antes da empresa (provar-tenant.ts:53)"],
  "fechamento_pacote_snapshots.fechamento_pacote_snapshots_desconto_fk": [1, "regras_desconto_pacote FOR KEY SHARE"],
  "fechamento_pacote_snapshots.fechamento_pacote_snapshots_fechamento_fk": [2, "o próprio fechamento FOR UPDATE"],
  "fechamento_pacote_snapshots.fechamento_pacote_snapshots_pacote_fk": [1, "pacotes FOR KEY SHARE"],
  "fechamento_pacote_snapshots.fechamento_pacote_snapshots_preco_fk": [1, "precos_pacote FOR KEY SHARE"],
  "fechamento_pacote_snapshots.fechamento_pacote_snapshots_tabela_fk": [1, "tabelas_preco FOR KEY SHARE"],
  "fechamentos.fechamentos_054_empresa_fk": [2, "empresa FOR UPDATE em provarTenant (provar-tenant.ts:59-70)"],
  "fechamentos.fechamentos_062_estabelecimento_fk": [2, "kidmais062_travar_habilitacao(unidade) antes de X"],
  "fechamentos.fechamentos_106_salao_preferido_fk": [4, "salao_preferido_id não é escrito pela simulação nem pelo aceite"],
  "fechamentos.fechamentos_aniversariante_fk": [4, "aniversariante não muda na liberação nem no aceite"],
  "fechamentos.fechamentos_cliente_fk": [4, "cliente não muda na liberação nem no aceite"],
  "fechamentos.fechamentos_configuracao_agenda_fk": [2, "kidmais:agenda-config compartilhada + configuracao_agenda FOR KEY SHARE (travarConfiguracaoAgenda)"],
  "fechamentos.fechamentos_pacote_fk": [1, "pacotes FOR KEY SHARE"],
  "fechamentos.fechamentos_pacote_snapshot_vigente_fk": [3, "snapshot vigente criado na transação"],
  "fechamentos.fechamentos_preco_pacote_fk": [1, "precos_pacote FOR KEY SHARE"],
  "fechamentos.fechamentos_regra_desconto_fk": [1, "regras_desconto_pacote FOR KEY SHARE"],
  "fechamentos.fechamentos_responsavel_adicional_fk": [4, "responsável adicional não muda na liberação nem no aceite"],
  "fechamentos.fechamentos_salao_id_fkey": [2, "cadastro de salões pega kidmais:agenda-config exclusiva antes (094:34; travarSalao)"],
  "fechamentos.fechamentos_tabela_preco_fk": [1, "tabelas_preco FOR KEY SHARE"],
  "fechamentos.kidmais151_fechamento_versao_fk": [4, "proposta_id/proposta_versao_id não são escritas pela liberação nem pelo aceite"],
  "festas.festas_contrato_id_fkey": [2, "contrato travado FOR UPDATE no aceite antes de X"],
  "festas.festas_contrato_id_versao_contratual_criacao_id_fkey": [2, "versão do contrato travado (versão assinada imutável)"],
  "festas.festas_criado_por_fkey": [2, "usuário travado por provarTenant (ou nulo no aceite público)"],
  "festas.festas_invalidada_por_fkey": [4, "invalidação não acontece no aceite"],
  "festa_eventos.festa_eventos_festa_id_fkey": [3, "festa criada na transação"],
  "festa_eventos.festa_eventos_usuario_id_fkey": [2, "usuário travado por provarTenant (ou nulo, SISTEMA)"],
  "festa_eventos.festa_eventos_versao_contratual_id_fkey": [2, "versão do contrato travado"],
};
const TABELAS_DEPOIS_DE_X = ["fechamentos", "fechamento_adicionais", "fechamento_pacote_snapshots", "fechamento_pacote_composicao", "fechamento_pacote_itens_especificos", "festas", "festa_eventos"];
const PRE_TRAVADAS = ["pacotes", "tabelas_preco", "precos_pacote", "regras_desconto_pacote", "adicionais", "precos_adicional", "buffet_categorias", "buffet_itens"];

test("146 11.B.4: cada FK das tabelas escritas depois de X tem exatamente uma justificativa; FK nova reprova", { skip: !opt() }, async () => {
  const fks = (await a.query<{ chave: string; alvo: string }>(
    `SELECT conrelid::regclass::text || '.' || conname AS chave, confrelid::regclass::text AS alvo FROM pg_constraint
      WHERE contype = 'f' AND conrelid::regclass::text = ANY($1::text[]) ORDER BY 1`, [TABELAS_DEPOIS_DE_X])).rows;
  assert.deepEqual(fks.map((f) => f.chave), Object.keys(JUSTIFICATIVAS).sort(), "FK sem justificativa (nova) ou justificativa órfã");
  for (const f of fks) {
    const [tipo] = JUSTIFICATIVAS[f.chave];
    // A justificativa 1 só vale para alvo que a F4 pré-trava FOR KEY SHARE (travarCatalogo).
    if (tipo === 1) assert.ok(PRE_TRAVADAS.includes(f.alvo), `${f.chave}: alvo ${f.alvo} não é pré-travado`);
    if (PRE_TRAVADAS.includes(f.alvo)) assert.equal(tipo, 1, `${f.chave}: alvo pré-travado deve ser justificativa 1`);
  }
  const travas = ler("lib/contratos/reservas/fontes.ts");
  for (const alvo of PRE_TRAVADAS) assert.match(travas, new RegExp(`\\b${alvo}\\b`), `travarCatalogo não cita ${alvo}`);
});

test("146 11.I: kidmais146_destino_reservavel igual à kidmais019_validar_destino no domínio comum; divergências de propósito", { skip: !opt(), timeout: 120_000 }, async () => {
  const destino = (f: Fix, unidade: string | null = null) => um<{ motivo: string | null }>(
    `SELECT kidmais146_destino_reservavel($1::uuid, $2::date, '14:00', '18:00', $3::uuid, $4::uuid, $5::uuid, NULL) AS motivo`, [f.fechamento, f.data, f.empresa, unidade, f.agenda]);
  const valida019 = async (f: Fix) => {
    await a.query("SAVEPOINT v019");
    try { await a.query(`SELECT kidmais019_validar_destino($1::uuid)`, [f.contrato]); await a.query("RELEASE SAVEPOINT v019"); return null; }
    catch (e) { await a.query("ROLLBACK TO SAVEPOINT v019"); return String((e as Erro).code); }
  };
  const comparar = async (rotulo: string, f: Fix, esperado: string | null, unidade: string | null = null) => {
    await a.query("BEGIN");
    try {
      const m = (await destino(f, unidade)).motivo;
      const v = await valida019(f);
      assert.equal(m, esperado, `${rotulo}: 146`);
      assert.equal(v === null, m === null, `${rotulo}: 019 ${v} x 146 ${m}`);
    } finally { await a.query("ROLLBACK"); }
  };
  const { e, base, fix: L } = await empresaComNegociacao(a, 1);
  await comparar("livre", L, null);
  // Conflito: outra festa confirmada da empresa no mesmo horário e na mesma configuração.
  const outra = await tx(a, async () => {
    await travarConfiguracaoAgenda(a, e.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const t = await cliente(a, e.empresa, "Ocupante", null);
    return fechamento(a, e.empresa, base, t, { data: L.data, status: "CONFIRMADO" });
  });
  await comparar("conflito", L, "CONFLITO");
  await tx(a, async () => { await trava(e.empresa); return a.query(`UPDATE fechamentos SET status = 'CANCELADO' WHERE id = $1::uuid`, [outra]); }).catch(async () => {
    await tx(a, async () => { await trava(e.empresa); return a.query(`UPDATE fechamentos SET data_evento = data_evento + 1 WHERE id = $1::uuid`, [outra]); });
  });
  await comparar("livre de novo", L, null);
  // Bloqueio do dia inteiro na empresa.
  const bloqueio = await tx(a, async () => (await trava(e.empresa), await a.query<{ id: string }>(
    `INSERT INTO bloqueios_agenda (data, dia_inteiro, motivo, empresa_id) VALUES ($1::date, true, 'Prova 146', $2::uuid) RETURNING id::text`, [L.data, e.empresa])).rows[0].id);
  await comparar("bloqueio", L, "BLOQUEIO");
  await tx(a, async () => { await trava(e.empresa); await a.query(`UPDATE bloqueios_agenda SET ativo = false WHERE id = $1::uuid`, [bloqueio]); });
  // Unidade: a 062 só aceita gravar a unidade no fechamento com habilitação vigente; depois a habilitação é revogada.
  const U = e.unidade as string;
  const rep = await tx(a, () => representante(a, e));
  const habilitar = () => tx(a, async () => { await trava(e.empresa); await a.query(`INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
    VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova 146')`, [e.empresa, U, rep.usuarioId]); });
  const revogar = () => tx(a, async () => { await trava(e.empresa); await a.query(`UPDATE agenda_062_unidades_habilitacao SET revogada_por = $3::uuid, revogada_papel = 'REPRESENTANTE_AUTORIZADO', motivo_revogacao = 'Prova 146',
    revogada_em = clock_timestamp() WHERE empresa_id = $1::uuid AND estabelecimento_id = $2::uuid AND revogada_em IS NULL`, [e.empresa, U, rep.usuarioId]); });
  await habilitar();
  const N = await tx(a, () => negociacao(a, e.empresa, e.usuario, base, dia(proximoDia++), { unidade: U }));
  await comparar("unidade habilitada", N, null, U);
  // Fechamento com a unidade que já ocupa (CONFIRMADO) em outro dia.
  const ocupando = await tx(a, async () => {
    const f = await negociacao(a, e.empresa, e.usuario, base, dia(proximoDia++), { unidade: U });
    await a.query(`UPDATE fechamentos SET status = 'CONFIRMADO' WHERE id = $1::uuid`, [f.fechamento]);
    return f;
  });
  await revogar();
  // Unidade sem habilitação e fechamento que ainda não ocupa: as duas recusam.
  await comparar("unidade sem habilitação", N, "UNIDADE_SEM_HABILITACAO", U);
  // Divergência de propósito: fechamento que já ocupa no mesmo horário — 019 aceita, 146 recusa (reserva nova é ocupação nova).
  await a.query("BEGIN");
  try {
    assert.equal((await destino(ocupando, U)).motivo, "UNIDADE_SEM_HABILITACAO", "146 recusa (reserva nova é ocupação nova)");
    assert.equal(await valida019(ocupando), null, "019 aceita (já ocupa no mesmo horário)");
  } finally { await a.query("ROLLBACK"); }
  // Habilitada de novo: as duas aceitam.
  await habilitar();
  await comparar("unidade habilitada de novo", N, null, U);
});

/** 11.F: banco exclusivo copiado do modelo 151 (sem a 146), fontes antigas antes e depois da 146 aplicada nele. */
test("146 11.F: multiplicidade das fontes antigas igual antes e depois (tabela vazia e com dados da F4)", { skip: !opt(), timeout: 300_000 }, async () => {
  assert.equal((await a.query("SELECT 1 FROM pg_database WHERE datname = $1", [MODELO_151])).rowCount, 1, "modelo 151 ausente no cluster");
  const nome = `kidmais_019_${process.pid}${Date.now() % 100_000}`;
  await a.query("SET statement_timeout = 0");
  await a.query(`CREATE DATABASE ${nome} TEMPLATE ${MODELO_151}`);
  let b: Client | null = null;
  try {
    b = await conectarDescartavel({ database: nome, travar: false });
    const c = b;
    // Dados: duas empresas; festa confirmada (com e sem unidade), pré-reserva garantida, negociação sem ocupar.
    const dados = await tx(c, async () => {
      const lista: Array<{ empresa: string; unidade: string; f: Fix; dataConf: string }> = [];
      for (let i = 0; i < 2; i++) {
        const e = await cenario(c, 1);
        const base = await comercial(c, e.empresa);
        const rep = await representante(c, e);
        await c.query(`INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
          VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova 146')`, [e.empresa, e.unidade, rep.usuarioId]);
        await travarConfiguracaoAgenda(c, e.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
        const dataConf = dia(600 + i);
        const t1 = await cliente(c, e.empresa, "Confirmada", null);
        await fechamento(c, e.empresa, base, t1, { data: dataConf, status: "CONFIRMADO" });
        const t2 = await cliente(c, e.empresa, "Confirmada na unidade", null);
        const fu = await fechamento(c, e.empresa, base, t2, { data: dataConf, status: "AGUARDANDO_CONTRATO" });
        await c.query(`UPDATE fechamentos SET estabelecimento_id = $2::uuid, horario_inicio = '19:00', horario_fim = '22:00' WHERE id = $1::uuid`, [fu, e.unidade]);
        await c.query(`UPDATE fechamentos SET status = 'CONFIRMADO' WHERE id = $1::uuid`, [fu]);
        const f = await negociacao(c, e.empresa, e.usuario, base, dia(610 + i));
        await c.query(`INSERT INTO pre_reserva_aceites(empresa_id,fechamento_id,cliente_id,inicio_evento,fim_evento,preco_aceito_centavos,sinal_centavos,recebedor,chave_pix,termos_versao,termos_aceitos)
          VALUES($1,$2,$3,($4::date + time '10:00') AT TIME ZONE 'America/Sao_Paulo',($4::date + time '12:00') AT TIME ZONE 'America/Sao_Paulo',25000,10000,'Teste','pix@example.test','1','Teste')`,
        [e.empresa, f.fechamento, f.titular, f.data]);
        await c.query(`INSERT INTO pre_reserva_recebimentos(empresa_id,fechamento_id,end_to_end_id,valor_centavos,confirmado_por,sinal_garantido_centavos,confirmado_em,garantia_ate)
          VALUES($1,$2,$3,10000,$4,10000,now(),now() + interval '7 days')`, [e.empresa, f.fechamento, `E1234567820261207000${i}Ab123456789`, e.usuario]);
        lista.push({ empresa: e.empresa, unidade: e.unidade as string, f, dataConf });
      }
      return lista;
    });
    const [E1] = dados;
    const ini = dia(590), fim = dia(630);
    const consultas: Array<[string, string]> = [
      ["094 dia", `SELECT * FROM kidmais094_ocupacoes('${E1.dataConf}', '${E1.dataConf}')`],
      ["094 mês", `SELECT * FROM kidmais094_ocupacoes('${ini}', '${fim}')`],
      ["094 tudo", `SELECT * FROM kidmais094_ocupacoes('-infinity', 'infinity')`],
      ["133 empresa dia", `SELECT * FROM kidmais133_ocupacoes_escopo('${E1.dataConf}', '${E1.dataConf}', '${E1.empresa}', NULL)`],
      ["133 empresa mês", `SELECT * FROM kidmais133_ocupacoes_escopo('${ini}', '${fim}', '${E1.empresa}', NULL)`],
      ["133 empresa unidade mês", `SELECT * FROM kidmais133_ocupacoes_escopo('${ini}', '${fim}', '${E1.empresa}', '${E1.unidade}')`],
      ["133 sem empresa dia", `SELECT * FROM kidmais133_ocupacoes_escopo('${E1.dataConf}', '${E1.dataConf}', NULL, NULL)`],
      ["133 sem empresa mês", `SELECT * FROM kidmais133_ocupacoes_escopo('${ini}', '${fim}', NULL, NULL)`],
      ["133 sem empresa unidade mês", `SELECT * FROM kidmais133_ocupacoes_escopo('${ini}', '${fim}', NULL, '${E1.unidade}')`],
    ];
    const fotografar = async (tabela: string) => {
      await c.query(`CREATE TEMP TABLE ${tabela} (q text, fechamento_id uuid, revisao_id uuid, origem text, data date, horario_inicio time, horario_fim time,
        empresa_id uuid, estabelecimento_id uuid, configuracao_agenda_id uuid, salao_id uuid)`);
      for (const [q, sql] of consultas) await c.query(`INSERT INTO ${tabela} SELECT '${q}', o.* FROM (${sql}) o`);
    };
    const diferenca = async (x: string, y: string, filtro = "true") => Number((await c.query<{ n: string }>(
      `SELECT count(*) n FROM ((SELECT * FROM ${x} WHERE ${filtro} EXCEPT ALL SELECT * FROM ${y} WHERE ${filtro})
         UNION ALL (SELECT * FROM ${y} WHERE ${filtro} EXCEPT ALL SELECT * FROM ${x} WHERE ${filtro})) d`)).rows[0].n);
    await fotografar("antes");
    const porOrigem = (await c.query<{ origem: string; n: string }>(`SELECT origem, count(*) n FROM antes GROUP BY 1 ORDER BY 1`)).rows;
    assert.deepEqual(porOrigem.map((r) => r.origem), ["CONFIRMADA", "PRE_RESERVA"], "as fontes antigas têm dados na amostra");
    await c.query(PRE);
    await c.query(UP);
    await c.query(POS);
    await fotografar("depois");
    assert.equal(await diferenca("antes", "depois"), 0, "tabela vazia: multiconjunto idêntico");
    // Com dados da F4: reserva aberta numa negociação nova (mesmo dia da confirmada) e reserva no mesmo destino da garantia.
    const esperadas = await tx(c, async () => {
      const e = E1;
      const ids: string[] = [];
      const f2 = await (async () => {
        const pac = (await c.query<{ pacote_id: string; tabela_preco_id: string; preco_pacote_id: string }>(
          `SELECT pacote_id::text, tabela_preco_id::text, preco_pacote_id::text FROM fechamentos WHERE id = $1::uuid`, [e.f.fechamento])).rows[0];
        return negociacao(c, e.empresa, e.f.usuario, { pacote: pac.pacote_id, tabela: pac.tabela_preco_id, preco: pac.preco_pacote_id, agenda: e.f.agenda }, dia(620));
      })();
      ids.push(await inserir(f2, null, c));
      ids.push(await inserir(e.f, null, c)); // destino diferente da garantia (10h-12h x 14h-18h): as duas aparecem
      return { f2, ids };
    });
    await fotografar("com_f4");
    assert.equal(await diferenca("antes", "com_f4", "origem <> 'RESERVA_CONTRATO'"), 0, "com dados da F4: fontes antigas idênticas");
    const novas = (await c.query<{ q: string; fechamento_id: string }>(`SELECT q, fechamento_id::text FROM com_f4 WHERE origem = 'RESERVA_CONTRATO' ORDER BY 1, 2`)).rows;
    const esperado: Array<{ q: string; fechamento_id: string }> = [];
    const doisFechamentos = [esperadas.f2.fechamento, E1.f.fechamento].sort();
    for (const [q] of consultas) {
      // As reservas são nos dias 610 e 620, sem unidade: fora das consultas de um dia (600); dentro das de mês, de tudo e com unidade.
      const dias = q.includes("dia") ? [] : doisFechamentos;
      for (const f of dias) esperado.push({ q, fechamento_id: f });
    }
    assert.deepEqual(novas, esperado.sort((x, y) => (x.q + x.fechamento_id).localeCompare(y.q + y.fechamento_id)), "origem nova = esperado montado à parte");
  } finally {
    if (b) await encerrarDescartavel(b, false);
    await a.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`);
    await a.query("SET statement_timeout = '30s'");
  }
});

// f4a-r2 P2-15 (§11.H): ciclo inteiro dos downs num banco exclusivo copiado do modelo 151, sem tentativa no registro.
// Hashes medidos com a mesma expressão dos downs (pg_get_functiondef sem CR, sha256). Cada down também confere os seus.
const HASH_FUNCOES = `SELECT p.oid::regprocedure::text AS f, encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') AS h
  FROM pg_proc p WHERE p.proname IN ('kidmais094_ocupacoes','kidmais133_ocupacoes_escopo','kidmais062_bloqueio_aplica','kidmais062_unidade_ativa',
  'kidmais062_mesmo_recurso','kidmais062_unidade_fechamento') ORDER BY 1`;
const ETAPAS_DOWN: Array<{ nome: string; arquivo: string; ajuste: string; hashes: Record<string, string>; somem: string[] }> = [
  { nome: "146", arquivo: "database/rollback/20261207_146_reserva_ao_liberar_down.sql", ajuste: "SET kidmais.rollback_146 = 'descartar-reservas'",
    hashes: { "kidmais094_ocupacoes(date,date)": "2fd9540c61c1d30bd64e53e912b90799e3cd6ab48d38f04ea82efe3f21385646",
      "kidmais133_ocupacoes_escopo(date,date,uuid,uuid)": "d164f7447f337558a3e4b8974fc5fbb65ad4c438c9d86cb317f09d75828c51d5",
      "kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)": "353ac410ccb37c12895a48fc0c6661c8b00382dfc22cbfcd49c0d1d965f5153b",
      "kidmais062_unidade_ativa()": "af17958e0f925f49ee6d1e63836dfab168da2560a20f591027d2bc4b22261937" },
    somem: ["to_regclass('public.contrato_reservas_horario')", "to_regclass('public.contrato_reservas_controle')"] },
  { nome: "150", arquivo: "database/rollback/20261203_150_bloqueio_so_principal_down.sql", ajuste: "SET kidmais.rollback_150 = 'descartar-so-principal'",
    hashes: { "kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)": "496f858dcebdf35f5e91cbaa1dfcb42b885839ad4d5b4eff7471f7cc9af6940a",
      "kidmais062_unidade_ativa()": "b054a56b0425215d63b8acdb1789410b135ed90b9eae0a3822fe0a957dd43901" },
    somem: ["to_regprocedure('public.kidmais150_principal_ou_fora(uuid,uuid)')"] },
  { nome: "140", arquivo: "database/rollback/20261130_140_unidades_composicao_down.sql", ajuste: "SET kidmais.rollback_140 = 'descartar-composicao'",
    hashes: { "kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)": "496f858dcebdf35f5e91cbaa1dfcb42b885839ad4d5b4eff7471f7cc9af6940a" },
    somem: ["to_regprocedure('public.kidmais140_composicao_guarda()')"] },
  { nome: "139", arquivo: "database/rollback/20261130_139_unidades_regime_down.sql", ajuste: "SET kidmais.rollback_139 = 'descartar-regime'",
    hashes: { "kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)": "ea837a721bd9e81d6c33287eaafb563ff34d5ed145985d729a9b274a9428cb69",
      "kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)": "4688c181e17c27d9de09a8ab69655fc524d50d43e1c7079ec1b76b26119003bd",
      "kidmais062_unidade_fechamento()": "74234c8c852ef3170d414c838420406bba02fa412ecdc7cd7c70607729dacf74",
      "kidmais133_ocupacoes_escopo(date,date,uuid,uuid)": "69e124cd3e763990eb8e5ca54e688c3944158e15543583276db61c4c285f3baa" },
    somem: ["to_regclass('public.empresa_unidades_regime')", "to_regprocedure('public.kidmais139_regime_guarda()')"] },
  { nome: "133", arquivo: "database/rollback/20261123_133_ocupacoes_por_empresa_down.sql", ajuste: "SELECT 1",
    hashes: { "kidmais094_ocupacoes(date,date)": "2fd9540c61c1d30bd64e53e912b90799e3cd6ab48d38f04ea82efe3f21385646" },
    somem: ["to_regprocedure('public.kidmais133_ocupacoes_escopo(date,date,uuid,uuid)')"] },
];
test("146 11.H (f4a-r2 P2-15): down recusa com reserva aberta, passa depois de encerrada; ciclo 146 → 150 → 140 → 139 → 133 com hashes em cada etapa", { skip: !opt(), timeout: 300_000 }, async () => {
  assert.equal((await a.query("SELECT 1 FROM pg_database WHERE datname = $1", [MODELO_151])).rowCount, 1, "modelo 151 ausente no cluster");
  const nome = `kidmais_019_9${process.pid}${Date.now() % 100_000}`;
  await a.query("SET statement_timeout = 0");
  await a.query(`CREATE DATABASE ${nome} TEMPLATE ${MODELO_151}`);
  let b: Client | null = null;
  try {
    b = await conectarDescartavel({ database: nome, travar: false });
    const c = b;
    const hashes = async () => Object.fromEntries((await c.query<{ f: string; h: string }>(HASH_FUNCOES)).rows.map((r) => [r.f, r.h]));
    const antes = await hashes();
    await c.query(PRE); await c.query(UP); await c.query(POS);
    const { fix } = await empresaComNegociacao(c);
    const reserva = await tx(c, async () => { await trava(fix.empresa, c); return inserir(fix, null, c); });
    const rodar = async (etapa: (typeof ETAPAS_DOWN)[number]) => {
      await c.query(etapa.ajuste);
      try { await c.query(ler(etapa.arquivo)); }
      catch (e) { await c.query("ROLLBACK").catch(() => undefined); throw e; }
    };
    // Reserva aberta: o down da 146 recusa e nada muda.
    await assert.rejects(rodar(ETAPAS_DOWN[0]), /há reserva aberta/);
    assert.deepEqual(await hashes(), { ...antes, "kidmais094_ocupacoes(date,date)": "42163a904d0684ed1b2981516a43720a5870fea0ae63dded499120458e8dee66",
      "kidmais133_ocupacoes_escopo(date,date,uuid,uuid)": "5b93ea75690302e4b28a8be60a2ccbcdd7c8573f80358e3943bf060520d5af01" }, "recusa: corpos da 146 intactos");
    assert.equal((await c.query("SELECT 1 FROM contrato_reservas_horario WHERE id = $1::uuid AND encerrada_em IS NULL", [reserva])).rowCount, 1, "recusa: reserva ainda aberta");
    // Encerrada (como o script de soltar faz), o down passa.
    await c.query(`UPDATE contrato_reservas_horario SET encerramento = 'SOLTA_DESLIGAMENTO', encerrada_em = clock_timestamp(), encerrada_por = NULL WHERE id = $1::uuid`, [reserva]);
    let atual = antes;
    for (const etapa of ETAPAS_DOWN) {
      await rodar(etapa);
      const agora = await hashes();
      const esperado = { ...atual, ...etapa.hashes };
      if (etapa.nome === "133") delete esperado["kidmais133_ocupacoes_escopo(date,date,uuid,uuid)"];
      assert.deepEqual(agora, esperado, `down da ${etapa.nome}: corpos repostos`);
      if (etapa.nome === "146") assert.deepEqual(agora, antes, "down da 146: exatamente os corpos do modelo 151");
      for (const objeto of etapa.somem) assert.equal((await c.query<{ x: string | null }>(`SELECT ${objeto}::text AS x`)).rows[0].x, null, `down da ${etapa.nome}: ${objeto} sumiu`);
      atual = agora;
    }
  } finally {
    if (b) await encerrarDescartavel(b, false);
    await a.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`);
    await a.query("SET statement_timeout = '30s'");
  }
});
