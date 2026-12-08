import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import { cliente, comercial, fechamento } from "../../marketing/harness-postgres.ts";
import { travarConfiguracaoAgenda } from "../../agenda/trava-configuracao.ts";
import { cenario, dia } from "../../../scripts/integracao-importados-test-support.ts";

/**
 * F4a 11.E: o script de volta `scripts/contratos/soltar-reservas.cjs` contra o PostgreSQL DESCARTÁVEL restaurado do modelo 146.
 * O script roda pelo próprio `executar(argv, env, deps)`, com um adaptador de conexão que só abre o banco descartável
 * (identidade conferida por `conectarDescartavel`). Casos:
 *  - --listar só lê; --autorizado encerra todas as abertas (válidas e vencidas) como SOLTA_DESLIGAMENTO, audita cada uma,
 *    deixa a criação suspensa e zero abertas; rodar de novo é retomável e mantém o instante da primeira suspensão;
 *  - criador antigo segurando a compartilhada `kidmais:f4:criacao` e que solta depois: o script espera no passo 2 (barreira por
 *    pg_locks), o criador grava e faz COMMIT, o passo 4 encerra também essa linha;
 *  - criador antigo nunca solto: o script falha com "Criação suspensa; drenagem pendente: criador antigo ainda ativo", lista o
 *    PID coletado pela observadora, e a suspensão continua;
 *  - linha de controle apagada: --listar mostra SEM_LINHA_UNICA e --autorizado para antes de gravar.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const exigir = createRequire(import.meta.url);
type Script = {
  executar: (argv: string[], env: NodeJS.ProcessEnv, deps: Record<string, unknown>) => Promise<{ modo: string; abertas?: number; encerradas?: number }>;
  ERRO_DRENAGEM: string; ACAO: string; Parada: new (...a: unknown[]) => Error;
};
const script = exigir("../../../scripts/contratos/soltar-reservas.cjs") as Script;
const CHAVE = "hashtextextended('kidmais:f4:criacao', 0)";

let a: Client;
let proximoDia = 700;
const abertos: Client[] = [];
test.before(async () => { if (opt()) a = await conectarDescartavel(); });
test.after(async () => {
  for (const c of abertos) await c.end().catch(() => undefined);
  if (a) await encerrarDescartavel(a);
});
const outra = async () => { const c = await conectarDescartavel({ travar: false }); abertos.push(c); return c; };

/** Adaptador: o script faz `new Client(cfg)` + `connect()`; aqui a conexão é sempre a do banco descartável. */
class ClienteDescartavel {
  private c: Client | null = null;
  private readonly cfg: { application_name?: string };
  constructor(cfg: { application_name?: string }) { this.cfg = cfg; }
  async connect() { this.c = await conectarDescartavel({ travar: false }); await this.c.query("SELECT set_config('application_name', $1, false)", [this.cfg.application_name ?? "soltar"]); }
  query(sql: string, v?: unknown[]) { return (this.c as Client).query(sql, v); }
  async end() { await this.c?.end(); }
}
const ambiente = {
  nome: "descartavel",
  alvo: (app: string) => ({ application_name: app }),
  sqlIdentidade: "SELECT current_database() AS db",
  identidade: (id: { db: string }) => { if (id?.db !== "kidmais_pacotes_v1_descartavel") throw new Error("banco errado"); },
};
async function rodar(argv: string[], extra: Record<string, unknown> = {}) {
  const log: string[] = [];
  const r = await script.executar(["--ambiente", "staging", ...argv], {} as NodeJS.ProcessEnv, { ambiente, Client: ClienteDescartavel, log: (t: string) => log.push(t), ...extra });
  return { r, log };
}

async function tx<T>(c: Client, corpo: () => Promise<T>) {
  await c.query("BEGIN");
  try { const r = await corpo(); await c.query("COMMIT"); return r; } catch (e) { await c.query("ROLLBACK").catch(() => undefined); throw e; }
}
type Fix = { empresa: string; usuario: string; agenda: string; titular: string; fechamento: string; contrato: string; versao: string; data: string };
/** Contrato aguardando assinatura com versão ativa em preparação (o necessário para a reserva nascer). */
async function negociacao(c: Client): Promise<Fix> {
  return tx(c, async () => {
    const e = await cenario(c, 0);
    const base = await comercial(c, e.empresa);
    await travarConfiguracaoAgenda(c, e.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const titular = await cliente(c, e.empresa, `Titular ${randomUUID().slice(0, 6)}`, null);
    const data = dia(proximoDia++);
    const f = await fechamento(c, e.empresa, base, titular, { data, status: "AGUARDANDO_CONTRATO" });
    const contrato = (await c.query<{ id: string }>(`INSERT INTO contratos (fechamento_id, status) VALUES ($1::uuid, 'AGUARDANDO_ASSINATURA') RETURNING id::text`, [f])).rows[0].id;
    const versao = (await c.query<{ id: string }>(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash) VALUES ($1::uuid, 1, 'ATIVA', '{}'::jsonb, $2) RETURNING id::text`,
      [contrato, "a".repeat(64)])).rows[0].id;
    await c.query(`INSERT INTO contrato_edicoes (contrato_versao_id, contrato_id, tipo, estado, dados_fonte, alteracoes, criado_por_usuario_id, atualizado_por_usuario_id)
       VALUES ($1::uuid, $2::uuid, 'INICIAL', 'EM_ELABORACAO', '{"schemaVersao":1}'::jsonb, '{}'::jsonb, $3::uuid, $3::uuid)`, [versao, contrato, e.usuario]);
    await c.query(`INSERT INTO contrato_fluxos (contrato_id, versao_em_preparacao_id) VALUES ($1::uuid, $2::uuid)`, [contrato, versao]);
    return { empresa: e.empresa, usuario: e.usuario, agenda: base.agenda, titular, fechamento: f, contrato, versao, data };
  });
}
const INSERIR = `INSERT INTO contrato_reservas_horario (empresa_id, fechamento_id, cliente_id, contrato_id, contrato_versao_id, data_evento, horario_inicio, horario_fim,
    estabelecimento_id, configuracao_agenda_id, salao_id, reservada_em, valida_ate, autor_id)
  VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::date, '14:00', '18:00', NULL, $7::uuid, NULL, now(), now() + interval '3 days', $8::uuid) RETURNING id::text`;
const inserir = async (c: Client, f: Fix) =>
  (await c.query<{ id: string }>(INSERIR, [f.empresa, f.fechamento, f.titular, f.contrato, f.versao, f.data, f.agenda, f.usuario])).rows[0].id;
/** Prazo vencido gravado direto (sem dormir): só nesta transação o gatilho de gravação fica desligado. */
async function vencer(id: string) {
  await tx(a, async () => {
    await a.query("ALTER TABLE contrato_reservas_horario DISABLE TRIGGER kidmais146_reserva_gravar");
    await a.query(`UPDATE contrato_reservas_horario SET reservada_em = now() - interval '4 days', valida_ate = now() - interval '1 day' WHERE id = $1::uuid`, [id]);
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await a.query("ALTER TABLE contrato_reservas_horario ENABLE TRIGGER kidmais146_reserva_gravar");
  });
}
const controle = async () => (await a.query<{ n: number; desde: string | null }>(`SELECT count(*)::int AS n, max(criacao_suspensa_em)::text AS desde FROM contrato_reservas_controle`)).rows[0];
const religar = () => a.query(`UPDATE contrato_reservas_controle SET criacao_suspensa_em = NULL WHERE id`);
const abertas = async () => (await a.query<{ n: number }>(`SELECT count(*)::int AS n FROM contrato_reservas_horario WHERE encerramento IS NULL`)).rows[0].n;
/** Barreira: espera até a conexão `pid` aparecer esperando a exclusiva de criação (prazo máximo, sem dormir à toa). */
async function esperarNaFila(observadora: Client, aplicacao: string) {
  const fim = Date.now() + 20_000;
  while (Date.now() < fim) {
    const r = await observadora.query<{ pid: number }>(`SELECT l.pid FROM pg_locks l JOIN pg_stat_activity s ON s.pid = l.pid
      WHERE l.locktype = 'advisory' AND NOT l.granted AND l.mode = 'ExclusiveLock' AND s.application_name = $1
        AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
        AND ((l.classid::bigint << 32) | l.objid::bigint) = ${CHAVE}`, [aplicacao]);
    if (r.rowCount) return r.rows[0].pid;
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error("o script não chegou a esperar a exclusiva");
}

test("11.E: --listar só lê; --autorizado encerra todas (válidas e vencidas), audita, suspende e é retomável", { skip: !opt(), timeout: 120_000 }, async () => {
  const X = await negociacao(a), Y = await negociacao(a), Z = await negociacao(a);
  const rX = await tx(a, () => inserir(a, X));
  const rY = await tx(a, () => inserir(a, Y));
  await vencer(rY);
  const rZ = await tx(a, () => inserir(a, Z));
  await tx(a, () => a.query(`UPDATE contrato_reservas_horario SET encerramento = 'SOLTA_OPERADOR', encerrada_em = now(), encerrada_por = $2::uuid WHERE id = $1::uuid`, [rZ, Z.usuario]));
  const antes = await abertas();
  const l = await rodar(["--listar"]);
  assert.equal(l.r.modo, "LISTAR");
  assert.equal(l.r.abertas, antes);
  assert.ok(l.log.includes("CONTROLE_146 linhas=1 criacao=LIGADA"), l.log.join("\n"));
  assert.equal((await controle()).desde, null, "--listar não suspende");
  assert.equal(await abertas(), antes, "--listar não encerra");

  const s = await rodar(["--autorizado", "Teste 11.E sim de Felipe"], { intervaloObservadora: 50 });
  assert.equal(s.r.encerradas, antes);
  assert.equal(await abertas(), 0);
  const desde = (await controle()).desde;
  assert.ok(desde, "criação suspensa");
  const linhas = (await a.query<{ id: string; encerramento: string; por: string | null }>(
    `SELECT id::text, encerramento, encerrada_por::text AS por FROM contrato_reservas_horario WHERE id = ANY($1::uuid[]) ORDER BY id`, [[rX, rY, rZ]])).rows;
  assert.deepEqual(Object.fromEntries(linhas.map((x) => [x.id, x.encerramento])), { [rX]: "SOLTA_DESLIGAMENTO", [rY]: "SOLTA_DESLIGAMENTO", [rZ]: "SOLTA_OPERADOR" });
  const aud = (await a.query<{ id: string; just: string }>(`SELECT entidade_id::text AS id, justificativa AS just FROM auditoria WHERE acao = $1 AND entidade_id = ANY($2::uuid[]) ORDER BY 1`,
    [script.ACAO, [rX, rY, rZ]])).rows;
  assert.deepEqual(aud.map((x) => x.id).sort(), [rX, rY].sort(), "auditoria só das que o script encerrou");
  assert.ok(aud.every((x) => x.just === "Teste 11.E sim de Felipe"));
  assert.ok(s.log.some((t) => t.startsWith("PASSO_1 CRIACAO_SUSPENSA")) && s.log.includes("PASSO_5 ABERTAS=0"), s.log.join("\n"));

  // Retomável: de novo, nada a encerrar e o instante da primeira suspensão fica.
  const s2 = await rodar(["--autorizado", "Teste 11.E sim de Felipe"], { intervaloObservadora: 50 });
  assert.equal(s2.r.encerradas, 0);
  assert.equal((await controle()).desde, desde, "coalesce mantém a primeira suspensão");
  assert.ok(s2.log.some((t) => t.startsWith("CONTROLE_146 linhas=1 criacao=SUSPENSA desde")));
  await religar();
});

test("11.E: criador antigo segurando a compartilhada: o script espera no passo 2 e encerra também a linha criada", { skip: !opt(), timeout: 120_000 }, async () => {
  const X = await negociacao(a);
  const criador = await outra(), observadora = await outra();
  await criador.query("BEGIN");
  await criador.query(`SELECT pg_advisory_xact_lock_shared(${CHAVE})`);
  const execucao = rodar(["--autorizado", "Teste 11.E criador antigo"], { intervaloObservadora: 50, lockTimeout: "20s" });
  await esperarNaFila(observadora, "kidmais-soltar-reservas-descartavel");
  // O criador já tinha lido o controle antes da suspensão: grava agora e faz COMMIT (o script segue esperando até aqui).
  const r = await inserir(criador, X);
  await criador.query("COMMIT");
  const { r: fim, log } = await execucao;
  assert.ok(fim.encerradas! >= 1);
  assert.equal((await a.query<{ e: string }>(`SELECT encerramento AS e FROM contrato_reservas_horario WHERE id = $1::uuid`, [r])).rows[0].e, "SOLTA_DESLIGAMENTO");
  assert.equal(await abertas(), 0);
  assert.ok(log.some((t) => t.startsWith("PASSO_2_3 DRENAGEM_OK")), log.join("\n"));
  await religar();
});

test("11.E: criador antigo nunca solto: falha explícita com o PID, suspensão continua", { skip: !opt(), timeout: 120_000 }, async () => {
  const criador = await outra();
  const pid = (await criador.query<{ p: number }>("SELECT pg_backend_pid() AS p")).rows[0].p;
  await criador.query("BEGIN");
  await criador.query(`SELECT pg_advisory_xact_lock_shared(${CHAVE})`);
  try {
    await assert.rejects(rodar(["--autorizado", "Teste 11.E nunca solto"], { intervaloObservadora: 50, lockTimeout: "1500ms" }), (e: Error & { saida?: string }) => {
      assert.ok(e instanceof script.Parada, String(e));
      assert.ok(String(e.saida).startsWith(script.ERRO_DRENAGEM), String(e.saida));
      assert.match(String(e.saida), new RegExp(`pids=[0-9,]*\\b${pid}\\b`), "PID coletado pela observadora");
      return true;
    });
    assert.ok((await controle()).desde, "suspensão continua");
  } finally {
    await criador.query("ROLLBACK");
    await religar();
  }
});

test("11.E: linha de controle apagada: --listar mostra SEM_LINHA_UNICA e --autorizado para antes de gravar", { skip: !opt(), timeout: 60_000 }, async () => {
  const X = await negociacao(a);
  const r = await tx(a, () => inserir(a, X));
  await a.query("DELETE FROM contrato_reservas_controle");
  try {
    const l = await rodar(["--listar"]);
    assert.ok(l.log.includes("CONTROLE_146 linhas=0 criacao=SEM_LINHA_UNICA"), l.log.join("\n"));
    await assert.rejects(rodar(["--autorizado", "Teste 11.E sem controle"]), (e: Error & { saida?: string }) => /^CONTROLE_SEM_LINHA_UNICA linhas=0/.test(String(e.saida)));
    assert.equal((await a.query<{ e: string | null }>(`SELECT encerramento AS e FROM contrato_reservas_horario WHERE id = $1::uuid`, [r])).rows[0].e, null, "nada encerrado");
  } finally {
    await a.query("INSERT INTO contrato_reservas_controle (id) VALUES (true)");
    await tx(a, () => a.query(`UPDATE contrato_reservas_horario SET encerramento = 'SOLTA_OPERADOR', encerrada_em = now(), encerrada_por = $2::uuid WHERE id = $1::uuid`, [r, X.usuario]));
  }
});

test("11.E (f4a-r1 P2-7): instalação parcial (reserva aberta, controle ausente): os dois modos param com código 1 sem mexer em nada", { skip: !opt(), timeout: 60_000 }, async () => {
  const X = await negociacao(a);
  const r = await tx(a, () => inserir(a, X));
  await a.query("ALTER TABLE contrato_reservas_controle RENAME TO contrato_reservas_controle_fora_p27");
  try {
    for (const argv of [["--listar"], ["--autorizado", "Teste P2-7 parcial"]]) {
      await assert.rejects(rodar(argv), (e: Error & { saida?: string; codigo?: number }) =>
        /^INSTALACAO_146_PARCIAL reservas=SIM controle=NAO/.test(String(e.saida)) && e.codigo === 1);
    }
    assert.equal((await a.query<{ e: string | null }>(`SELECT encerramento AS e FROM contrato_reservas_horario WHERE id = $1::uuid`, [r])).rows[0].e, null, "nada encerrado");
  } finally {
    await a.query("ALTER TABLE contrato_reservas_controle_fora_p27 RENAME TO contrato_reservas_controle");
    await tx(a, () => a.query(`UPDATE contrato_reservas_horario SET encerramento = 'SOLTA_OPERADOR', encerrada_em = now(), encerrada_por = $2::uuid WHERE id = $1::uuid`, [r, X.usuario]));
  }
});

// f4a-r3a nº 8: a convivência da volta com a liberação REAL já autorizada e com o aceite OTP legado REAL de duas datas (B→A),
// com a observadora presa e as chegadas sucessivas pelo serviço, está em `servicos-f4a.postgres.test.ts` ("F4a 11.E (f4a-r3a nº 8)"),
// que tem os serviços e o banco exclusivo do modelo 146. O ensaio anterior daqui (INSERT/UPDATE de fixture) saiu.
