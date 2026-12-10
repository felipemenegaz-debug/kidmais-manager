import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { lerAgendaEscopo, salvarAgendaEscopo, type AgendaEscopo, type SalvarAgenda } from "./configuracao-unidade.ts";

/**
 * Código do horário novo (10/12/2026, print de staging: "Já existe um horário com o código HORARIO_3 nesta unidade.").
 * O código HORARIO_n de um horário novo precisa evitar TODOS os códigos do escopo, inclusive os de horários removidos
 * (ativo = false continua ocupando o índice único configuracao_agenda_062_codigo_escopo_uk), e os códigos já
 * escolhidos para outros horários novos do mesmo salvamento. No PostgreSQL DESCARTÁVEL, modelo 143.
 */
let client: Client;
let tx: DbExecutor;
const sufixo = randomBytes(3).toString("hex");
let A: string;
let usuario: string;
const ctx = () => ({ empresaId: A, usuarioId: usuario, requestId: randomUUID() });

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
const ler = () => lerAgendaEscopo(tx, A, null);
type Novo = { nome: string; inicio: string; fim: string };
/** Entrada a partir da leitura: mantém os horários de `manter` (por nome), nessa ordem, e acrescenta os novos no fim. */
function entrada(agenda: AgendaEscopo, manter: string[], novos: Novo[] = []): SalvarAgenda {
  const porNome = new Map(agenda.horarios.map((h) => [h.nome, h]));
  return {
    versaoEsperada: agenda.versaoAgenda,
    estabelecimentoId: null, modo: "FIXO", capacidadeTipo: "POR_HORARIO", limiteFestasDia: null, intervaloMinimoMinutos: 60,
    saloes: [],
    horarios: [
      ...manter.map((nome) => {
        const h = porNome.get(nome)!;
        return { id: h.id, nome: h.nome, inicio: h.inicio, fim: h.fim, dias: h.dias, capacidade: h.capacidade, saloes: [] as string[] };
      }),
      ...novos.map((n) => ({ nome: n.nome, inicio: n.inicio, fim: n.fim, dias: [1, 2, 3, 4, 5, 6, 7], capacidade: 1, saloes: [] as string[] })),
    ],
  };
}
const salvar = (e: SalvarAgenda) => emTransacao(() => salvarAgendaEscopo(tx, e, ctx(), "CONFIGURACOES"));
/** nome:código:ativo de todos os horários fixos da empresa A (inclusive os removidos). */
async function todos() {
  const r = await client.query<{ nome: string; codigo: string; ativo: boolean }>(
    `SELECT nome, codigo, ativo FROM configuracao_agenda WHERE empresa_id = $1::uuid AND NOT horario_livre ORDER BY codigo`, [A]);
  return r.rows.map((x) => `${x.nome}:${x.codigo}:${x.ativo ? "ativo" : "inativo"}`);
}

test.before(async () => {
  client = await conectarDescartavel();
  tx = {
    async query<Row extends object>(text: string, values?: readonly unknown[]) {
      const r = await client.query(text, values as unknown[]);
      return { rows: r.rows as Row[], rowCount: r.rowCount };
    },
  };
  A = (await client.query<{ id: string }>(
    `INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Buffet códigos', 'PROVISIONAMENTO') RETURNING id::text AS id`, [`ecod${sufixo}`])).rows[0].id;
  usuario = (await client.query<{ id: string }>(
    `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Ana códigos', $2, 'ADMINISTRATIVO', true) RETURNING id::text AS id`,
    [`anacod${sufixo}@exemplo.test`, `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`])).rows[0].id;
});

test.after(async () => {
  if (client) await encerrarDescartavel(client);
});

test("assistente grava três horários: HORARIO_1..3", async () => {
  const lida = await ler();
  await emTransacao(() => salvarAgendaEscopo(tx, {
    ...entrada(lida, [], [
      { nome: "Manhã", inicio: "10:00", fim: "13:00" },
      { nome: "Tarde", inicio: "14:00", fim: "17:00" },
      { nome: "Noite", inicio: "18:00", fim: "21:00" },
    ]),
  }, ctx(), "ASSISTENTE"));
  assert.deepEqual(await todos(), ["Manhã:HORARIO_1:ativo", "Tarde:HORARIO_2:ativo", "Noite:HORARIO_3:ativo"]);
});

test("remover o terceiro deixa HORARIO_3 inativo, ainda ocupando o código", async () => {
  await salvar(entrada(await ler(), ["Manhã", "Tarde"]));
  assert.deepEqual(await todos(), ["Manhã:HORARIO_1:ativo", "Tarde:HORARIO_2:ativo", "Noite:HORARIO_3:inativo"]);
});

test("horário novo na mesma posição do removido não colide com o código dele (caso do print)", async () => {
  await salvar(entrada(await ler(), ["Manhã", "Tarde"], [{ nome: "Fim de tarde", inicio: "17:30", fim: "21:30" }]));
  assert.deepEqual(await todos(), [
    "Manhã:HORARIO_1:ativo", "Tarde:HORARIO_2:ativo", "Noite:HORARIO_3:inativo", "Fim de tarde:HORARIO_4:ativo",
  ]);
  assert.deepEqual((await ler()).horarios.map((h) => h.nome), ["Manhã", "Tarde", "Fim de tarde"]);
});

test("dois horários novos no mesmo salvamento não recebem o mesmo código", async () => {
  // Ordem 3 → HORARIO_4 ocupado (ativo) → HORARIO_5; ordem 4 → começaria em HORARIO_5, já escolhido acima → HORARIO_6.
  await salvar(entrada(await ler(), ["Manhã", "Tarde", "Fim de tarde"], [
    { nome: "Noite A", inicio: "21:45", fim: "23:00" },
    { nome: "Madrugada", inicio: "23:15", fim: "23:45" },
  ]));
  assert.deepEqual(await todos(), [
    "Manhã:HORARIO_1:ativo", "Tarde:HORARIO_2:ativo", "Noite:HORARIO_3:inativo", "Fim de tarde:HORARIO_4:ativo",
    "Noite A:HORARIO_5:ativo", "Madrugada:HORARIO_6:ativo",
  ]);
});
