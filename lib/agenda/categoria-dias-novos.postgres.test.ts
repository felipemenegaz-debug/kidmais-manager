import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { lerAgendaEscopo, salvarAgendaEscopo, type AgendaEscopo, type SalvarAgenda } from "./configuracao-unidade.ts";

/**
 * Categoria de preço dos dias novos de um horário existente (28/12/2026, print de production: "Noite 2" criada só na
 * sexta e depois estendida a segunda–quinta ficava "Sem pacote para 50 convidados" nesses dias, com os pacotes marcados).
 * Sem regras_categoria_horario no dia, nenhum pacote tem preço. No PostgreSQL DESCARTÁVEL, modelo 143.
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
/** Entrada a partir da leitura, trocando só os dias da Noite 2. */
const entrada = (agenda: AgendaEscopo, dias: number[]): SalvarAgenda => ({
  versaoEsperada: agenda.versaoAgenda,
  estabelecimentoId: null, modo: "FIXO", capacidadeTipo: "POR_HORARIO", limiteFestasDia: null, intervaloMinimoMinutos: 60, saloes: [],
  horarios: agenda.horarios.filter((h) => !h.herdado).length
    ? agenda.horarios.map((h) => ({ id: h.id, nome: h.nome, inicio: h.inicio, fim: h.fim, dias, capacidade: h.capacidade, saloes: [] }))
    : [{ nome: "Noite 2", inicio: "18:00", fim: "22:00", dias, capacidade: 1, saloes: [] }],
});
const salvar = (e: SalvarAgenda) => emTransacao(() => salvarAgendaEscopo(tx, e, ctx(), "CONFIGURACOES"));
/** dia:categoria das regras ativas que valem hoje, em ordem de dia. */
async function categorias() {
  const r = await client.query<{ x: string }>(
    `SELECT r.dia_semana || ':' || r.categoria_horario AS x FROM regras_categoria_horario r JOIN configuracao_agenda c ON c.id = r.configuracao_agenda_id
      WHERE c.empresa_id = $1::uuid AND r.ativo AND r.vigencia_inicio <= CURRENT_DATE AND (r.vigencia_fim IS NULL OR r.vigencia_fim >= CURRENT_DATE)
      ORDER BY r.dia_semana`, [A]);
  return r.rows.map((l) => l.x);
}
async function auditorias() {
  const r = await client.query<{ depois: { categoriasCriadas?: { dias: number[] }[] } }>(
    `SELECT dados_depois AS depois FROM auditoria WHERE dados_depois->>'empresaId' = $1::text AND acao = 'AGENDA_ATUALIZADA' ORDER BY criado_em`, [A]);
  return r.rows.map((l) => l.depois.categoriasCriadas?.map((c) => c.dias) ?? null);
}
const alterarRegra = (dia: number, set: string) => client.query(
  `UPDATE regras_categoria_horario SET ${set} WHERE dia_semana = $1 AND ativo
     AND configuracao_agenda_id IN (SELECT id FROM configuracao_agenda WHERE empresa_id = $2::uuid)`, [dia, A]);

test.before(async () => {
  client = await conectarDescartavel();
  tx = {
    async query<Row extends object>(text: string, values?: readonly unknown[]) {
      const r = await client.query(text, values as unknown[]);
      return { rows: r.rows as Row[], rowCount: r.rowCount };
    },
  };
  A = (await client.query<{ id: string }>(
    `INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Buffet categorias', 'PROVISIONAMENTO') RETURNING id::text AS id`, [`ecat${sufixo}`])).rows[0].id;
  usuario = (await client.query<{ id: string }>(
    `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Ana categorias', $2, 'ADMINISTRATIVO', true) RETURNING id::text AS id`,
    [`anacat${sufixo}@exemplo.test`, `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`])).rows[0].id;
});

test.after(async () => {
  if (client) await encerrarDescartavel(client);
});

// Um cenário só, em ordem: cada etapa parte da agenda deixada pela anterior.
test("categoria de preço dos dias de um horário existente", async (t) => {
  await t.test("horário criado só na sexta tem categoria só na sexta", async () => {
    await emTransacao(async () => salvarAgendaEscopo(tx, entrada(await ler(), [5]), ctx(), "ASSISTENTE"));
    assert.deepEqual(await categorias(), ["5:PADRAO"]);
  });

  await t.test("dias acrescentados ganham categoria; a que já existia (nobre na sexta) não muda", async () => {
    await alterarRegra(5, "categoria_horario = 'NOBRE'");
    await salvar(entrada(await ler(), [1, 2, 3, 4, 5]));
    assert.deepEqual(await categorias(), ["1:PADRAO", "2:PADRAO", "3:PADRAO", "4:PADRAO", "5:NOBRE"]);
    assert.deepEqual(await auditorias(), [[[1, 2, 3, 4]]]);
  });

  await t.test("salvar a mesma agenda não cria regra nem auditoria", async () => {
    await salvar(entrada(await ler(), [1, 2, 3, 4, 5]));
    assert.equal((await categorias()).length, 5);
    assert.equal((await auditorias()).length, 1);
  });

  await t.test("salvar conserta o horário que já estava sem categoria, inclusive com regra desativada ou vencida, e audita", async () => {
    await alterarRegra(4, "ativo = false"); // mesma data de início da regra nova: reativa em vez de colidir
    await alterarRegra(3, "vigencia_inicio = CURRENT_DATE - 10, vigencia_fim = CURRENT_DATE - 1");
    assert.deepEqual(await categorias(), ["1:PADRAO", "2:PADRAO", "5:NOBRE"]);
    await salvar(entrada(await ler(), [1, 2, 3, 4, 5]));
    assert.deepEqual(await categorias(), ["1:PADRAO", "2:PADRAO", "3:PADRAO", "4:PADRAO", "5:NOBRE"]);
    assert.deepEqual((await auditorias()).at(-1), [[3, 4]]);
  });

  await t.test("dia repetido na entrada cria uma regra só e é auditado uma vez", async () => {
    await salvar(entrada(await ler(), [5, 6, 6]));
    assert.deepEqual((await categorias()).filter((c) => c.startsWith("6:")), ["6:PADRAO"]);
    assert.deepEqual((await auditorias()).at(-1), [[6]]);
  });

  await t.test("modo livre: salvar sem alterações conserta o horário técnico que perdeu a categoria de um dia", async () => {
    const livre = async (): Promise<SalvarAgenda> => ({ ...entrada(await ler(), [5]), modo: "LIVRE", horarios: [] });
    const quintaLivre = async () => (await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM regras_categoria_horario r JOIN configuracao_agenda c ON c.id = r.configuracao_agenda_id
        WHERE c.empresa_id = $1::uuid AND c.horario_livre AND r.ativo AND r.dia_semana = 4`, [A])).rows[0]!.n;
    await salvar(await livre());
    assert.equal(await quintaLivre(), 1);
    assert.equal((await auditorias()).at(-1), null, "o horário técnico novo já nasce completo");
    await client.query(
      `UPDATE regras_categoria_horario SET ativo = false WHERE dia_semana = 4
         AND configuracao_agenda_id IN (SELECT id FROM configuracao_agenda WHERE empresa_id = $1::uuid AND horario_livre)`, [A]);
    const antes = (await auditorias()).length;
    await salvar(await livre());
    assert.equal(await quintaLivre(), 1);
    assert.deepEqual((await auditorias()).slice(antes), [[[4]]]);
    await salvar(await livre());
    assert.equal((await auditorias()).length, antes + 1, "nada a consertar: sem auditoria nova");
  });
});
