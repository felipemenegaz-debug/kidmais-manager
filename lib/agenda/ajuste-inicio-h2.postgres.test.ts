import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { consultarDisponibilidadeData, revalidarHorarioSelecionado } from "../disponibilidade/services/availability.service.ts";
import { lerAgendaEscopo, salvarAgendaEscopo, type AgendaEscopo, type SalvarAgenda } from "./configuracao-unidade.ts";

/**
 * H-2a (30/11/2026) no PostgreSQL DESCARTÁVEL, modelo 136 (a cadeia até a antecessora da 143, sem a coluna nova).
 * Plano H-2 §7: sem a 143 o servidor recusa assimetria e aceita o simétrico; o precheck recusa divergências (dentro de
 * transação desfeita); a 143 é aplicada NESTE processo e a mesma conexão passa a oferecer o "depois" sem reiniciar
 * (sem cache); CHECKs novos; fluxo 0/60 → gravação → versão → público (0, +30, +60) → revalidação do horário escolhido;
 * auditoria com os dois valores; o cliente da H-1 (só o campo legado) preserva o "depois" e, mudando, grava simétrico;
 * o postcheck recusa forma divergente.
 */
let client: Client;
let tx: DbExecutor;
const sufixo = randomBytes(3).toString("hex");
let A: string;
let usuario: string;
const ctx = () => ({ empresaId: A, usuarioId: usuario, requestId: randomUUID() });
const sql = (caminho: string) => readFileSync(new URL(`../../${caminho}`, import.meta.url), "utf8");
const PRECHECK = "database/checks/20261130_143_precheck.sql";
const MIGRATION = "database/migrations/20261130_143_ajuste_inicio_depois.sql";
const POSTCHECK = "database/checks/20261130_143_postcheck.sql";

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
/** Roda dentro de uma transação que é sempre desfeita. */
async function desfeita(trabalho: () => Promise<void>) {
  await client.query("BEGIN");
  try { await trabalho(); } finally { await client.query("ROLLBACK"); }
}
async function recusa(promessa: Promise<unknown>, trecho: RegExp) {
  await assert.rejects(promessa, (e: unknown) => trecho.test(e instanceof Error ? e.message : String(e)));
}
async function proxima(diaIso: number) {
  const r = await client.query<{ d: string }>(
    `SELECT (CURRENT_DATE + g)::text AS d FROM generate_series(1, 7) g WHERE extract(isodow FROM CURRENT_DATE + g) = $1 LIMIT 1`, [diaIso]);
  return r.rows[0].d;
}
async function colunaExiste() {
  return (await client.query<{ ok: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.configuracao_agenda'::regclass
                     AND attname = 'tolerancia_inicio_depois_minutos' AND NOT attisdropped) AS ok`)).rows[0].ok;
}
/** antes/depois(gravado, "-" = NULL)/passo por nome, só da empresa A. */
async function gravados() {
  const comDepois = await colunaExiste();
  const r = await client.query<{ nome: string; antes: number; depois: number | null; passo: number }>(
    `SELECT nome, tolerancia_inicio_minutos AS antes, ${comDepois ? "tolerancia_inicio_depois_minutos" : "NULL::smallint"} AS depois,
            passo_inicio_minutos AS passo
       FROM configuracao_agenda WHERE empresa_id = $1::uuid AND ativo AND NOT horario_livre ORDER BY ordem_exibicao`, [A]);
  return r.rows.map((x) => `${x.nome}:${x.antes}/${x.depois ?? "-"}/${x.passo}`);
}
/** Entrada de salvamento a partir da leitura, com o ajuste de cada horário trocado (par, legado ou nada). */
type Ajuste = { par: [number, number] } | { legado: number } | "nada";
function entradaDe(agenda: AgendaEscopo, ajustes: Record<string, Ajuste> = {}): SalvarAgenda {
  return {
    versaoEsperada: agenda.versaoAgenda,
    estabelecimentoId: null, modo: "FIXO", capacidadeTipo: "POR_HORARIO", limiteFestasDia: 4, intervaloMinimoMinutos: 60,
    saloes: [],
    horarios: agenda.horarios.map((h) => {
      const base = { id: h.id, nome: h.nome, inicio: h.inicio, fim: h.fim, dias: h.dias, capacidade: h.capacidade, saloes: [] as string[] };
      const a = ajustes[h.nome];
      if (a === undefined) return { ...base, ajusteInicioAntesMinutos: h.ajusteInicioAntesMinutos, ajusteInicioDepoisMinutos: h.ajusteInicioDepoisMinutos };
      if (a === "nada") return base;
      if ("legado" in a) return { ...base, ajusteInicioMinutos: a.legado };
      return { ...base, ajusteInicioAntesMinutos: a.par[0], ajusteInicioDepoisMinutos: a.par[1] };
    }),
  };
}
const salvar = async (entrada: SalvarAgenda) => emTransacao(() => salvarAgendaEscopo(tx, entrada, ctx(), "CONFIGURACOES"));
const ler = () => lerAgendaEscopo(tx, A, null);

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

test("modelo sem a 143 e fixtures: uma empresa, um usuário, dois horários próprios", async () => {
  assert.equal(await colunaExiste(), false, "o modelo desta suíte é o 136 (sem a coluna do depois)");
  A = (await client.query<{ id: string }>(
    `INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Buffet H2', 'PROVISIONAMENTO') RETURNING id::text AS id`, [`eh2a${sufixo}`])).rows[0].id;
  usuario = (await client.query<{ id: string }>(
    `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Ana H2', $2, 'ADMINISTRATIVO', true) RETURNING id::text AS id`,
    [`anah2${sufixo}@exemplo.test`, `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`])).rows[0].id;
  const lida = await ler();
  await emTransacao(() => salvarAgendaEscopo(tx, {
    versaoEsperada: lida.versaoAgenda,
    estabelecimentoId: null, modo: "FIXO", capacidadeTipo: "POR_HORARIO", limiteFestasDia: 4, intervaloMinimoMinutos: 60,
    saloes: [],
    horarios: [
      { nome: "Tarde", inicio: "16:00", fim: "20:00", dias: [6, 7], capacidade: 1, saloes: [] },
      { nome: "Noite", inicio: "20:30", fim: "23:00", dias: [6], capacidade: 1, saloes: [], ajusteInicioMinutos: 0 },
    ],
  }, ctx(), "ASSISTENTE"));
  assert.deepEqual(await gravados(), ["Tarde:0/-/30", "Noite:0/-/30"]);
});

test("sem a 143: leitura sem o depois disponível; assimetria recusada sem gravar; simétrico pelo par aceito", async () => {
  let atual = await ler();
  assert.equal(atual.ajusteDepoisDisponivel, false);
  assert.deepEqual(atual.horarios.map((h) => [h.ajusteInicioMinutos, h.ajusteInicioAntesMinutos, h.ajusteInicioDepoisMinutos]), [[0, 0, 0], [0, 0, 0]]);
  await recusa(salvar(entradaDe(atual, { Tarde: { par: [0, 60] }, Noite: { par: [30, 30] } })), /ainda não estão disponíveis/);
  assert.deepEqual(await gravados(), ["Tarde:0/-/30", "Noite:0/-/30"], "nada gravado, nem a outra mudança");
  await salvar(entradaDe(atual, { Tarde: { par: [60, 60] } }));
  assert.deepEqual(await gravados(), ["Tarde:60/-/30", "Noite:0/-/30"]);
  atual = await ler();
  assert.deepEqual(atual.horarios.map((h) => h.ajusteInicioDepoisMinutos), [60, 0]);
  // O público continua simétrico (−60 a +60).
  const dia = await consultarDisponibilidadeData(await proxima(6), tx, undefined, { empresaId: A, estabelecimentoId: null });
  assert.deepEqual(dia.periodos.find((p) => p.nome === "Tarde")!.horarios.map((h) => h.ajusteMinutos), [-60, -30, 0, 30, 60]);
});

test("precheck da 143 recusa divergências (coluna integer, coluna com default, restrição kidmais_143_* homônima ou NOT VALID); nada fica", async () => {
  // Sem divergência, passa.
  await client.query(sql(PRECHECK));
  const casos: Array<[string, string, RegExp]> = [
    ["coluna integer", "ALTER TABLE configuracao_agenda ADD COLUMN tolerancia_inicio_depois_minutos integer", /já existe/],
    ["coluna com default", "ALTER TABLE configuracao_agenda ADD COLUMN tolerancia_inicio_depois_minutos smallint DEFAULT 0", /já existe/],
    ["restrição homônima com outra expressão",
      "ALTER TABLE configuracao_agenda ADD CONSTRAINT kidmais_143_tolerancia_depois CHECK (passo_inicio_minutos > 0)", /kidmais_143_/],
    ["restrição NOT VALID",
      "ALTER TABLE configuracao_agenda ADD CONSTRAINT kidmais_143_tolerancia_depois_passo CHECK (tolerancia_inicio_minutos >= 0) NOT VALID", /kidmais_143_/],
  ];
  for (const [nome, divergencia, motivo] of casos) {
    await desfeita(async () => {
      await client.query(divergencia);
      await recusa(client.query(sql(PRECHECK)), motivo);
    });
    assert.equal(await colunaExiste(), false, nome);
  }
  const sobras = await client.query(`SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais\\_143\\_%'`);
  assert.equal(sobras.rowCount, 0);
});

test("a 143 aplicada neste processo: a mesma conexão passa a oferecer o depois (sem cache), sem mudar linha nenhuma", async () => {
  const antes = await gravados();
  await client.query(sql(PRECHECK));
  await client.query(sql(MIGRATION));
  await client.query(sql(POSTCHECK));
  assert.equal(await colunaExiste(), true);
  assert.equal((await ler()).ajusteDepoisDisponivel, true);
  assert.deepEqual(await gravados(), antes, "nenhuma linha muda: o depois nasce NULL");
  // Aplicada, o precheck recusa uma segunda aplicação.
  await recusa(client.query(sql(PRECHECK)), /já existe/);
});

test("CHECKs da 143: recusam 190, −30 e 45 com passo 30; aceitam NULL, 0 e 60", async () => {
  const tarde = `UPDATE configuracao_agenda SET tolerancia_inicio_depois_minutos = $2 WHERE empresa_id = $1::uuid AND nome = 'Tarde'`;
  for (const [valor, restricao] of [[190, "kidmais_143_tolerancia_depois"], [-30, "kidmais_143_tolerancia_depois"], [45, "kidmais_143_tolerancia_depois_passo"]] as const) {
    await desfeita(async () => {
      await assert.rejects(client.query(tarde, [A, valor]), (e: { constraint?: string }) => e.constraint === restricao);
    });
  }
  for (const valor of [null, 0, 60]) await desfeita(async () => { await client.query(tarde, [A, valor]); });
});

test("fluxo 0/60: grava antes 0 e depois 60, a versão muda, a leitura devolve o par e o público oferece 0, +30 e +60", async () => {
  const atual = await ler();
  const agenda = await salvar(entradaDe(atual, { Tarde: { par: [0, 60] } }));
  assert.notEqual(agenda.versaoAgenda, atual.versaoAgenda);
  assert.deepEqual(await gravados(), ["Tarde:0/60/30", "Noite:0/-/30"]);
  const tarde = (await ler()).horarios[0]!;
  assert.deepEqual([tarde.ajusteInicioMinutos, tarde.ajusteInicioAntesMinutos, tarde.ajusteInicioDepoisMinutos], [0, 0, 60]);
  const sabado = await proxima(6);
  const dia = await consultarDisponibilidadeData(sabado, tx, undefined, { empresaId: A, estabelecimentoId: null });
  const periodo = dia.periodos.find((p) => p.nome === "Tarde")!;
  assert.deepEqual(periodo.horarios.map((h) => `${h.inicio}-${h.fim}:${h.ajusteMinutos}`), ["16:00-20:00:0", "16:30-20:30:30", "17:00-21:00:60"]);
  // O horário escolhido é revalidado pelo mesmo conjunto: +60 aceito, −30 recusado.
  const pedido = (inicio: string, fim: string, ajusteMinutos: number) => revalidarHorarioSelecionado(
    { data: sabado, configuracaoId: periodo.configuracaoId, codigoPeriodo: periodo.codigo, inicio, fim, ajusteMinutos } as Parameters<typeof revalidarHorarioSelecionado>[0],
    tx, { empresaId: A, estabelecimentoId: null });
  assert.equal((await pedido("17:00", "21:00", 60)).candidato.ajusteMinutos, 60);
  await recusa(pedido("15:30", "19:30", -30), /não está mais disponível/);
  // Mudar só o depois (60/60 ⇒ 60/0) também muda a versão.
  const simetrico = await salvar(entradaDe(await ler(), { Tarde: { par: [60, 60] } }));
  assert.deepEqual(await gravados(), ["Tarde:60/-/30", "Noite:0/-/30"], "depois igual ao antes grava NULL");
  const soAntes = await salvar(entradaDe(await ler(), { Tarde: { par: [60, 0] } }));
  assert.notEqual(soAntes.versaoAgenda, simetrico.versaoAgenda);
  assert.deepEqual(await gravados(), ["Tarde:60/0/30", "Noite:0/-/30"]);
});

test("auditoria: o registro da agenda traz antes e depois dos dois lados", async () => {
  const r = await client.query<{ antes: { horarios: Array<Record<string, unknown>> }; depois: { horarios: Array<Record<string, unknown>> } }>(
    `SELECT dados_antes AS antes, dados_depois AS depois FROM auditoria
      WHERE entidade_tipo = 'AGENDA_ESCOPO' AND dados_depois ->> 'empresaId' = $1 ORDER BY criado_em DESC, id DESC LIMIT 1`, [A]);
  const ultimo = r.rows[0]!;
  const tarde = (l: Array<Record<string, unknown>>) => l.find((h) => h.nome === "Tarde")!;
  assert.deepEqual([tarde(ultimo.antes.horarios).ajusteInicioAntesMinutos, tarde(ultimo.antes.horarios).ajusteInicioDepoisMinutos], [60, 60]);
  assert.deepEqual([tarde(ultimo.depois.horarios).ajusteInicioAntesMinutos, tarde(ultimo.depois.horarios).ajusteInicioDepoisMinutos], [60, 0]);
});

test("cliente da H-1 (só o campo legado): reenviar o antes preserva o depois; mudar grava simétrico; nada preserva tudo", async () => {
  await salvar(entradaDe(await ler(), { Tarde: { par: [0, 60] } }));
  assert.deepEqual(await gravados(), ["Tarde:0/60/30", "Noite:0/-/30"]);
  await salvar({ ...entradaDe(await ler(), { Tarde: { legado: 0 }, Noite: { legado: 0 } }), intervaloMinimoMinutos: 30 });
  assert.deepEqual(await gravados(), ["Tarde:0/60/30", "Noite:0/-/30"], "o legado igual ao antes não apaga o depois");
  await salvar(entradaDe(await ler(), { Tarde: "nada", Noite: "nada" }));
  assert.deepEqual(await gravados(), ["Tarde:0/60/30", "Noite:0/-/30"], "sem campo mantém");
  await salvar(entradaDe(await ler(), { Tarde: { legado: 90 } }));
  assert.deepEqual(await gravados(), ["Tarde:90/-/30", "Noite:0/-/30"], "valor novo pelo legado grava simétrico (depois NULL)");
  // Legado de passo 15 (45/15): mudar só um lado pelo par é recusado, nada gravado.
  await client.query(`UPDATE configuracao_agenda SET tolerancia_inicio_minutos = 45, passo_inicio_minutos = 15, tolerancia_inicio_depois_minutos = NULL
                       WHERE empresa_id = $1::uuid AND nome = 'Tarde'`, [A]);
  await recusa(salvar(entradaDe(await ler(), { Tarde: { par: [45, 30] } })), /de 30 em 30/);
  assert.deepEqual(await gravados(), ["Tarde:45/-/15", "Noite:0/-/30"]);
});

test("postcheck da 143 recusa forma divergente (restrição NOT VALID, coluna com default); nada fica", async () => {
  await client.query(sql(POSTCHECK));
  await desfeita(async () => {
    await client.query(`ALTER TABLE configuracao_agenda DROP CONSTRAINT kidmais_143_tolerancia_depois,
                          ADD CONSTRAINT kidmais_143_tolerancia_depois CHECK (tolerancia_inicio_depois_minutos IS NULL OR tolerancia_inicio_depois_minutos BETWEEN 0 AND 180) NOT VALID`);
    await recusa(client.query(sql(POSTCHECK)), /forma divergente/);
  });
  await desfeita(async () => {
    await client.query(`ALTER TABLE configuracao_agenda ALTER COLUMN tolerancia_inicio_depois_minutos SET DEFAULT 0`);
    await recusa(client.query(sql(POSTCHECK)), /forma divergente/);
  });
  await client.query(sql(POSTCHECK));
});
