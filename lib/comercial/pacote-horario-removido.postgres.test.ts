import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import { conectarDescartavel, encerrarDescartavel } from "./postgres-descartavel.ts";
import { painelPacoteAdmin, salvarPacoteComercial } from "./pacote-comercial.ts";
import { lerAgendaEscopo, salvarAgendaEscopo, type AgendaEscopo, type SalvarAgenda } from "../agenda/configuracao-unidade.ts";

/**
 * Pacote com horário removido da Agenda (28/12/2026, print de production: "Escolha apenas horários que o calendário já
 * usa." ao salvar a Festa Essencial depois de remover a Noite 2). A tela recebia o horário removido, não o mostrava e o
 * devolvia ao salvar. No PostgreSQL DESCARTÁVEL, modelo 143.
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
test.before(async () => {
  client = await conectarDescartavel();
  tx = {
    async query<Row extends object>(text: string, values?: readonly unknown[]) {
      const r = await client.query(text, values as unknown[]);
      return { rows: r.rows as Row[], rowCount: r.rowCount };
    },
  };
  A = (await client.query<{ id: string }>(
    `INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Buffet removido', 'PROVISIONAMENTO') RETURNING id::text AS id`, [`erem${sufixo}`])).rows[0].id;
  usuario = (await client.query<{ id: string }>(
    `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Ana removido', $2, 'ADMINISTRATIVO', true) RETURNING id::text AS id`,
    [`anarem${sufixo}@exemplo.test`, `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`])).rows[0].id;
});

test.after(async () => {
  if (client) await encerrarDescartavel(client);
});

test("pacote que usava um horário removido da Agenda continua salvando", async () => {
  await emTransacao(async () => salvarAgendaEscopo(tx, entrada(await ler(), [], [
    { nome: "Primeiro", inicio: "11:00", fim: "15:00" }, { nome: "Noite 2", inicio: "18:00", fim: "22:00" },
  ]), ctx(), "ASSISTENTE"));
  const ids = new Map((await ler()).horarios.map((h) => [h.nome, h.id]));
  const [primeiro, noite2] = [ids.get("Primeiro")!, ids.get("Noite 2")!];
  const dados = { nome: "Festa Essencial", descricao: null, duracaoMinutos: 240, convidadosMinimos: 50, convidadosMaximos: 150, categorias: [] };
  const seg = (horarioId: string) => ({ dia: 1, horarioId });
  const salvarPacote = (id: string | undefined, disponibilidade: { dia: number; horarioId: string }[]) => emTransacao(() =>
    salvarPacoteComercial(tx, { ...dados, id, disponibilidade, faixas: id ? null : [{ convidadosMin: 50, convidadosMax: 150, valor: "8490.00" }] }, ctx()));
  const pacote = (await salvarPacote(undefined, [seg(primeiro), seg(noite2)])).pacote.id;
  // Uma regra antiga e outra do dia: o salvamento encerra cada caso por um caminho.
  const antiga = (horarioId: string) => client.query(
    `UPDATE regras_disponibilidade_pacote SET vigencia_inicio = CURRENT_DATE - 30 WHERE pacote_id = $1::uuid AND configuracao_agenda_id = $2::uuid`, [pacote, horarioId]);
  await antiga(primeiro);
  const vigentes = async () => (await client.query<{ id: string }>(
    `SELECT configuracao_agenda_id::text AS id FROM regras_disponibilidade_pacote WHERE pacote_id = $1::uuid AND ativo AND estado = 'DISPONIVEL'
       AND (vigencia_fim IS NULL OR vigencia_fim >= CURRENT_DATE) ORDER BY 1`, [pacote])).rows.map((r) => r.id);
  const painel = async () => (await painelPacoteAdmin(tx, A, pacote))!.disponibilidade;
  assert.equal((await painel()).length, 2);

  await salvar(entrada(await ler(), ["Primeiro"]));
  assert.deepEqual(await painel(), [seg(primeiro)], "o removido não volta para a tela");
  await salvarPacote(pacote, await painel());
  assert.deepEqual(await vigentes(), [primeiro, noite2].sort(), "a regra do horário inativo fica como estava");

  await antiga(noite2);
  await salvarPacote(pacote, []);
  assert.deepEqual(await vigentes(), [noite2], "o horário ativo desmarcado é encerrado; o inativo, não");
  await assert.rejects(salvarPacote(pacote, [seg(noite2)]), /Escolha apenas horários que o calendário já usa/);

  // Reativado (ex.: volta ao modo livre), o horário reaparece no pacote e pode ser desmarcado.
  await client.query(`UPDATE configuracao_agenda SET ativo = true WHERE id = $1::uuid`, [noite2]);
  assert.deepEqual(await painel(), [seg(noite2)]);
  await salvarPacote(pacote, []);
  assert.deepEqual(await vigentes(), []);

  // Regra que já começou e tem fim marcado para depois de hoje: desmarcar também encerra.
  const terca = { dia: 2, horarioId: primeiro };
  await salvarPacote(pacote, [terca]);
  await client.query(
    `UPDATE regras_disponibilidade_pacote SET vigencia_inicio = CURRENT_DATE - 1, vigencia_fim = CURRENT_DATE + 1
      WHERE pacote_id = $1::uuid AND configuracao_agenda_id = $2::uuid AND dia_semana = 2`, [pacote, primeiro]);
  assert.deepEqual(await painel(), [terca]);
  await salvarPacote(pacote, []);
  assert.deepEqual(await painel(), []);
  assert.deepEqual(await vigentes(), []);
});
