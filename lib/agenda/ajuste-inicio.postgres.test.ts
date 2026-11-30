import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { consultarDisponibilidadeData } from "../disponibilidade/services/availability.service.ts";
import { lerAgendaEscopo, salvarAgendaEscopo, type AgendaEscopo, type SalvarAgenda } from "./configuracao-unidade.ts";

/**
 * H-1 (29/11/2026) no PostgreSQL DESCARTÁVEL (modelo 114, o mesmo da suíte de versão da agenda; sem migration nova): o ajuste do início por horário grava em
 * configuracao_agenda.tolerancia_inicio_minutos/passo_inicio_minutos pelo serviço real, volta na leitura, quem não mexe
 * mantém o valor (inclusive passo legado), valor fora do passo é recusado sem gravar nada, uma empresa não altera a outra
 * e a disponibilidade pública oferece os inícios conforme o valor (0 = só o original; 60 = cinco inícios).
 */
let client: Client;
let tx: DbExecutor;
const sufixo = randomBytes(3).toString("hex");
let A: string;
let B: string;
let usuario: string;
const ctx = (empresaId: string) => ({ empresaId, usuarioId: usuario, requestId: randomUUID() });

async function emTransacao<T>(trabalho: () => Promise<T>): Promise<T> {
  await client.query("BEGIN");
  try {
    const r = await trabalho();
    await client.query("COMMIT");
    return r;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
async function recusa(promessa: Promise<unknown>, trecho: RegExp) {
  await assert.rejects(promessa, (e: unknown) => trecho.test(e instanceof Error ? e.message : String(e)));
}
async function proxima(diaIso: number) {
  const r = await client.query<{ d: string }>(
    `SELECT (CURRENT_DATE + g)::text AS d FROM generate_series(1, 7) g WHERE extract(isodow FROM CURRENT_DATE + g) = $1 LIMIT 1`,
    [diaIso],
  );
  return r.rows[0].d;
}
/** Tolerância e passo gravados, por nome do horário, só da empresa pedida. */
async function gravados(empresaId: string) {
  const r = await client.query<{ nome: string; tol: number; passo: number }>(
    `SELECT nome, tolerancia_inicio_minutos AS tol, passo_inicio_minutos AS passo
       FROM configuracao_agenda WHERE empresa_id = $1::uuid AND ativo AND NOT horario_livre ORDER BY ordem_exibicao`,
    [empresaId],
  );
  return r.rows.map((x) => `${x.nome}:${x.tol}/${x.passo}`);
}
/** Entrada de salvamento a partir da leitura, com mudanças por nome de horário (undefined = não envia o campo). */
function entradaDe(agenda: AgendaEscopo, ajustes: Record<string, number | undefined> = {}): SalvarAgenda {
  return {
    versaoEsperada: agenda.versaoAgenda,
    estabelecimentoId: null, modo: "FIXO", capacidadeTipo: "POR_HORARIO", limiteFestasDia: 4, intervaloMinimoMinutos: 60,
    saloes: [],
    horarios: agenda.horarios.map((h) => ({
      id: h.id, nome: h.nome, inicio: h.inicio, fim: h.fim, dias: h.dias, capacidade: h.capacidade, saloes: [],
      ...(h.nome in ajustes ? { ajusteInicioMinutos: ajustes[h.nome] } : { ajusteInicioMinutos: h.ajusteInicioMinutos }),
    })),
  };
}

test.before(async () => {
  client = await conectarDescartavel();
  tx = {
    async query<Row extends object>(text: string, values?: readonly unknown[]) {
      const r = await client.query(text, values as unknown[]);
      return { rows: r.rows as Row[], rowCount: r.rowCount };
    },
  };
});

test.after(async () => {
  if (client) await encerrarDescartavel(client);
});

test("fixtures: duas empresas e um usuário", async () => {
  const empresa = async (n: string) => (await client.query<{ id: string }>(
    `INSERT INTO empresas (codigo, nome, status) VALUES ($1, $2, 'PROVISIONAMENTO') RETURNING id::text AS id`,
    [`eh1${n}${sufixo}`.toLowerCase(), `Buffet H1 ${n}`],
  )).rows[0].id;
  A = await empresa("a");
  B = await empresa("b");
  usuario = (await client.query<{ id: string }>(
    `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Ana H1', $2, 'ADMINISTRATIVO', true) RETURNING id::text AS id`,
    [`anah1${sufixo}@exemplo.test`, `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`],
  )).rows[0].id;
});

test("assistente: herdado sem valor mantém o do herdado; valores escolhidos gravam com passo 30; novo sem valor nasce com 0", async () => {
  const lida = await lerAgendaEscopo(tx, A, null);
  const [h1, h2] = lida.horarios;
  assert.ok(h1 && h2, "dois horários herdados");
  const herdadoT1 = h1.ajusteInicioMinutos;
  assert.equal(typeof herdadoT1, "number", "a leitura devolve o ajuste também nos herdados");
  const agenda = await emTransacao(() => salvarAgendaEscopo(tx, {
    versaoEsperada: lida.versaoAgenda,
    estabelecimentoId: null, modo: "FIXO", capacidadeTipo: "POR_HORARIO", limiteFestasDia: 4, intervaloMinimoMinutos: 60,
    saloes: [],
    horarios: [
      { id: h1.id, nome: "Almoço", inicio: "11:00", fim: "15:00", dias: [6, 7], capacidade: 1, saloes: [] },
      { id: h2.id, nome: "Tarde", inicio: "16:00", fim: "20:00", dias: [6, 7], capacidade: 1, saloes: [], ajusteInicioMinutos: 60 },
      { nome: "Manhã", inicio: "08:00", fim: "10:00", dias: [6, 7], capacidade: 1, saloes: [] },
      { nome: "Noite", inicio: "20:30", fim: "23:00", dias: [6], capacidade: 1, saloes: [], ajusteInicioMinutos: 0 },
    ],
  }, ctx(A), "ASSISTENTE"));
  assert.deepEqual(agenda.horarios.map((h) => [h.nome, h.ajusteInicioMinutos]), [["Almoço", herdadoT1], ["Tarde", 60], ["Manhã", 0], ["Noite", 0]]);
  const g = await gravados(A);
  assert.equal(g[1], "Tarde:60/30");
  assert.equal(g[2], "Manhã:0/30");
  assert.equal(g[3], "Noite:0/30");
  // A leitura seguinte (GET da tela) devolve o mesmo.
  assert.deepEqual((await lerAgendaEscopo(tx, A, null)).horarios.map((h) => h.ajusteInicioMinutos), [herdadoT1, 60, 0, 0]);
});

test("configurações: mudar só o ajuste grava; ausente e igual mantêm; passo legado preservado quando o valor não muda", async () => {
  let atual = await lerAgendaEscopo(tx, A, null);
  await emTransacao(() => salvarAgendaEscopo(tx, entradaDe(atual, { "Almoço": 0, "Manhã": 120 }), ctx(A), "CONFIGURACOES"));
  const g = await gravados(A);
  assert.match(g[0]!, /^Almoço:0\//, "Almoço desligado (o passo fica como estava)");
  assert.deepEqual(g.slice(1), ["Tarde:60/30", "Manhã:120/30", "Noite:0/30"]);
  // Valor legado gravado por outro caminho (45 com passo 15): a tela reenvia 45 ou não envia; nada muda.
  await client.query(`UPDATE configuracao_agenda SET tolerancia_inicio_minutos = 45, passo_inicio_minutos = 15 WHERE empresa_id = $1::uuid AND nome = 'Tarde'`, [A]);
  atual = await lerAgendaEscopo(tx, A, null);
  assert.equal(atual.horarios[1]!.ajusteInicioMinutos, 45);
  await emTransacao(() => salvarAgendaEscopo(tx, { ...entradaDe(atual), intervaloMinimoMinutos: 30 }, ctx(A), "CONFIGURACOES"));
  assert.equal((await gravados(A))[1], "Tarde:45/15", "igual ao gravado");
  atual = await lerAgendaEscopo(tx, A, null);
  await emTransacao(() => salvarAgendaEscopo(tx, entradaDe(atual, { Tarde: undefined }), ctx(A), "CONFIGURACOES"));
  assert.equal((await gravados(A))[1], "Tarde:45/15", "ausente");
  // Valor novo fora do passo de 30: recusado, nada gravado (nem as outras mudanças do mesmo salvamento).
  atual = await lerAgendaEscopo(tx, A, null);
  const antes = await gravados(A);
  await recusa(emTransacao(() => salvarAgendaEscopo(tx, entradaDe(atual, { Tarde: 15, "Manhã": 30 }), ctx(A), "CONFIGURACOES")), /Tarde precisa ser de 30 em 30/);
  assert.deepEqual(await gravados(A), antes);
  // Mudar para um valor da tela troca o passo para 30.
  await emTransacao(() => salvarAgendaEscopo(tx, entradaDe(atual, { Tarde: 60 }), ctx(A), "CONFIGURACOES"));
  assert.equal((await gravados(A))[1], "Tarde:60/30");
});

test("disponibilidade pública: 60 oferece cinco inícios, 0 só o original, e o limite do dia corta o que passaria da meia-noite", async () => {
  const sabado = await proxima(6);
  const dia = await consultarDisponibilidadeData(sabado, tx, undefined, { empresaId: A, estabelecimentoId: null });
  const por = (nome: string) => dia.periodos.find((p) => p.nome === nome)!.horarios.map((h) => `${h.inicio}:${h.ajusteMinutos}`);
  assert.deepEqual(por("Tarde"), ["15:00:-60", "15:30:-30", "16:00:0", "16:30:30", "17:00:60"]);
  assert.deepEqual(por("Almoço"), ["11:00:0"]);
  assert.deepEqual(por("Noite"), ["20:30:0"]);
  // Manhã 08:00–10:00 com 120: 06:00 a 10:00, de 30 em 30.
  assert.deepEqual(por("Manhã"), ["06:00:-120", "06:30:-90", "07:00:-60", "07:30:-30", "08:00:0", "08:30:30", "09:00:60", "09:30:90", "10:00:120"]);
  // Noite 20:30–23:00 com 90: 21:30 e 22:00 terminariam 24:00 ou depois e não aparecem.
  const atual = await lerAgendaEscopo(tx, A, null);
  await emTransacao(() => salvarAgendaEscopo(tx, entradaDe(atual, { Noite: 90 }), ctx(A), "CONFIGURACOES"));
  const depois = await consultarDisponibilidadeData(sabado, tx, undefined, { empresaId: A, estabelecimentoId: null });
  assert.deepEqual(depois.periodos.find((p) => p.nome === "Noite")!.horarios.map((h) => h.inicio), ["19:00", "19:30", "20:00", "20:30", "21:00"]);
});

test("isolamento: a empresa B não vê nem altera os valores de A; o id de um horário de A é recusado na agenda de B", async () => {
  const deA = await gravados(A);
  const lidaB = await lerAgendaEscopo(tx, B, null);
  // B ainda usa os turnos globais: os valores de A não aparecem para B.
  assert.equal(lidaB.horarios.some((h) => h.nome === "Tarde" && h.ajusteInicioMinutos === 60), false);
  await emTransacao(() => salvarAgendaEscopo(tx, {
    versaoEsperada: lidaB.versaoAgenda,
    estabelecimentoId: null, modo: "FIXO", capacidadeTipo: "POR_HORARIO", limiteFestasDia: 2, intervaloMinimoMinutos: 0,
    saloes: [],
    horarios: [{ nome: "Tarde", inicio: "15:00", fim: "19:00", dias: [6], capacidade: 1, saloes: [], ajusteInicioMinutos: 150 }],
  }, ctx(B), "ASSISTENTE"));
  assert.deepEqual(await gravados(B), ["Tarde:150/30"]);
  assert.deepEqual(await gravados(A), deA, "salvar B não mexe em A");
  // B tenta salvar mandando o id de um horário de A.
  const idDeA = (await lerAgendaEscopo(tx, A, null)).horarios[1]!.id;
  const atualB = await lerAgendaEscopo(tx, B, null);
  await recusa(emTransacao(() => salvarAgendaEscopo(tx, {
    ...entradaDe(atualB),
    horarios: [...entradaDe(atualB).horarios, { id: idDeA, nome: "Intrusa", inicio: "10:00", fim: "12:00", dias: [6], capacidade: 1, saloes: [], ajusteInicioMinutos: 30 }],
  }, ctx(B), "CONFIGURACOES")), /Horário não encontrado nesta unidade/);
  assert.deepEqual(await gravados(A), deA);
  assert.deepEqual(await gravados(B), ["Tarde:150/30"]);
});
