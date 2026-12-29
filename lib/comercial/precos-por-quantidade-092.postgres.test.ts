import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import { aplicarPrecoDaRevisao, gravarFaixasPacote, lerFaixasPacote, pacotesComPrecoAConfirmar, publicarTabelaSucessora, substituirPrecosPacoteNaTabela } from "./pacote-precos.ts";
import { conectarDescartavel, encerrarDescartavel } from "./postgres-descartavel.ts";
import { buscarPrecoPacoteAplicavel } from "./repositories/comercial.repository.ts";

/**
 * 092 no PostgreSQL DESCARTÁVEL (modelo 089 + 092 aplicada aqui): preço por quantidades cheias (PONTO), conversão das
 * faixas antigas só na confirmação, cálculo da quantidade quebrada pela diferença até o próximo ponto, lacunas novas
 * na publicação (misturado, sem extremos, decrescente), isolamento entre empresas e rollback recusado com pontos.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arquivo = (p: string) => readFileSync(resolve(root, p), "utf8");

let client: Client;
let tx: DbExecutor;
const sufixo = randomBytes(3).toString("hex");
const ctx = (empresaId: string) => ({ empresaId, usuarioId: randomUUID(), requestId: randomUUID(), motivo: "PACOTE_EDITADO" });
const limites = { minimo: 50, maximo: 100 };

async function empresa(nome: string) {
  const r = await client.query<{ id: string }>(
    `INSERT INTO empresas (codigo, nome, status) VALUES ($1, $2, 'PROVISIONAMENTO') RETURNING id::text AS id`,
    [`e92${nome}${sufixo}`.toLowerCase(), `Empresa 092 ${nome}`],
  );
  return r.rows[0].id;
}

async function pacote(empresaId: string, codigo: string) {
  const r = await client.query<{ id: string }>(
    `INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente, convidados_minimos, convidados_maximos)
     VALUES ($1::uuid, $2, $3, 920, true, true, 50, 100) RETURNING id::text AS id`,
    [empresaId, codigo, `Pacote ${codigo}`],
  );
  return r.rows[0].id;
}

async function corrente(empresaId: string) {
  const r = await client.query<{ id: string }>(
    `SELECT id::text AS id FROM tabelas_preco
      WHERE empresa_id = $1::uuid AND publicada_em IS NOT NULL AND substituida_em IS NULL
        AND vigencia_inicio <= CURRENT_DATE AND (vigencia_fim IS NULL OR vigencia_fim >= CURRENT_DATE)`,
    [empresaId],
  );
  assert.equal(r.rows.length, 1, "uma tabela corrente");
  return r.rows[0].id;
}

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

/** Tabela não publicada só para ler as lacunas da 047/092 sobre um conjunto de pontos. */
async function lacunasDePontos(empresaId: string, pacoteId: string, linhas: Array<[number, string, string?]>) {
  await client.query("BEGIN");
  try {
    const t = await client.query<{ id: string }>(
      `INSERT INTO tabelas_preco (empresa_id, codigo, nome, vigencia_inicio, ativa)
       VALUES ($1::uuid, $2, 'Lacunas 092', CURRENT_DATE, false) RETURNING id::text AS id`,
      [empresaId, `L92_${randomBytes(4).toString("hex")}`.toUpperCase()],
    );
    const tabela = t.rows[0].id;
    const e = await client.query<{ id: string }>(
      `INSERT INTO tabela_preco_escopos (tabela_preco_id, pacote_id, categoria_horario, cobertura_continua)
       VALUES ($1::uuid, $2::uuid, 'GERAL', false) RETURNING id::text AS id`,
      [tabela, pacoteId],
    );
    for (const [q, valor, tipo] of linhas) {
      const max = tipo === "FIXO" ? q + 4 : q;
      await client.query(
        `INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, convidados_max, tipo_calculo, valor, categoria_horario)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, 'GERAL')`,
        [tabela, pacoteId, q, max, tipo ?? "PONTO", valor],
      );
      await client.query(
        `INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max) VALUES ($1::uuid, $2, $3)`,
        [e.rows[0].id, q, max],
      );
    }
    const r = await client.query<{ codigo: string }>(`SELECT codigo FROM kidmais_047_lacunas_escopo($1::uuid)`, [tabela]);
    return r.rows.map((l) => l.codigo);
  } finally {
    await client.query("ROLLBACK");
  }
}

let A: string;
let B: string;
let pacoteA: string;
let pacoteB: string;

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

test("fixtures antes da 092: pacotes com faixas FIXO publicadas", async () => {
  A = await empresa("A");
  B = await empresa("B");
  pacoteA = await pacote(A, `P92A${sufixo}`.toUpperCase());
  pacoteB = await pacote(B, `P92B${sufixo}`.toUpperCase());
  const faixas = [
    { convidadosMin: 50, convidadosMax: 59, valor: "4500.00" },
    { convidadosMin: 60, convidadosMax: 89, valor: "4900.00" },
    { convidadosMin: 90, convidadosMax: 100, valor: "6100.00" },
  ];
  await emTransacao(() => gravarFaixasPacote(tx, A, pacoteA, faixas, limites, ctx(A)));
  await emTransacao(() => gravarFaixasPacote(tx, B, pacoteB, faixas, limites, ctx(B)));
  // Sem a 092, PONTO é barrado pela CHECK antiga.
  await recusa(
    emTransacao(() => gravarFaixasPacote(tx, A, pacoteA, { pontos: [{ convidados: 50, valor: "4500" }, { convidados: 100, valor: "6500" }] }, limites, ctx(A))),
    /tipo_calculo_check|violates check constraint/,
  );
});

test("092: precheck, migration e postcheck; segunda aplicação é recusada", async () => {
  await client.query(arquivo("database/checks/20261022_092_precheck.sql"));
  await client.query(arquivo("database/migrations/20261022_092_precos_por_quantidade.sql"));
  await client.query(arquivo("database/checks/20261022_092_postcheck.sql"));
  await recusa(client.query(arquivo("database/migrations/20261022_092_precos_por_quantidade.sql")), /092: precheck falhou/);
  await client.query("ROLLBACK").catch(() => undefined);
});

test("faixas antigas continuam cobrando e ficam a confirmar, com proposta", async () => {
  const tabela = await corrente(A);
  const leitura = await lerFaixasPacote(tx, A, pacoteA, limites);
  assert.equal(leitura.aConfirmar, true);
  assert.deepEqual(leitura.proposta?.map((p) => [p.convidados, p.valor]), [[50, "4500.00"], [60, "4900.00"], [90, "6100.00"], [100, "6100.00"]]);
  assert.equal((await pacotesComPrecoAConfirmar(tx, A)).has(pacoteA), false, "faixas se editam direto: a conversão não é pendência");
  const preco = await buscarPrecoPacoteAplicavel({ tabelaPrecoId: tabela, pacoteId: pacoteA, categoriaHorario: "PADRAO", convidados: 53 }, tx);
  assert.equal(preco?.tipoCalculo, "FIXO");
  assert.equal(preco?.valor, 4500, "até confirmar, 53 paga a faixa 50–59");
});

test("confirmar a conversão grava pontos e a quantidade quebrada é calculada", async () => {
  await emTransacao(() => gravarFaixasPacote(tx, A, pacoteA, {
    pontos: [
      { convidados: 50, valor: "4500" }, { convidados: 60, valor: "4900" }, { convidados: 70, valor: "5300" },
      { convidados: 90, valor: "6100" }, { convidados: 100, valor: "6500" },
    ],
    conversao: true,
  }, limites, ctx(A)));
  const tabela = await corrente(A);
  const linhas = await client.query<{ tipo_calculo: string; convidados_min: number; convidados_max: number }>(
    `SELECT tipo_calculo, convidados_min, convidados_max FROM precos_pacote WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid ORDER BY convidados_min`,
    [tabela, pacoteA],
  );
  assert.deepEqual(linhas.rows.map((l) => [l.tipo_calculo, l.convidados_min, l.convidados_max]), [
    ["PONTO", 50, 50], ["PONTO", 60, 60], ["PONTO", 70, 70], ["PONTO", 90, 90], ["PONTO", 100, 100],
  ]);
  const auditoria = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM auditoria WHERE acao = 'PRECO_PACOTE_CONVERTIDO' AND entidade_id = $1::uuid`, [tabela],
  );
  assert.equal(auditoria.rows[0].n, 1);
  const preco = async (convidados: number, categoriaHorario: "PADRAO" | "NOBRE" = "PADRAO") =>
    buscarPrecoPacoteAplicavel({ tabelaPrecoId: tabela, pacoteId: pacoteA, categoriaHorario, convidados }, tx);
  assert.equal((await preco(53))?.valor, 4620);
  assert.equal((await preco(53))?.tipoCalculo, "PONTO");
  assert.deepEqual([(await preco(53))?.convidadosMin, (await preco(53))?.convidadosMax], [50, 60]);
  assert.equal((await preco(60))?.valor, 4900);
  assert.equal((await preco(75, "NOBRE"))?.valor, 5500, "70→90 em 20: 5300 + 5 × 40");
  assert.equal((await preco(100))?.valor, 6500);
  assert.equal(await preco(101), null);
  const leitura = await lerFaixasPacote(tx, A, pacoteA, limites);
  assert.equal(leitura.aConfirmar, false);
  assert.equal(leitura.pontos.length, 5);
  assert.equal((await pacotesComPrecoAConfirmar(tx, A)).has(pacoteA), false);
  // A empresa B não foi tocada.
  assert.equal((await lerFaixasPacote(tx, B, pacoteB, limites)).aConfirmar, true);
});

test("a publicação recusa pontos misturados, sem extremos ou decrescentes; a CHECK exige mínimo = máximo", async () => {
  assert.deepEqual(await lacunasDePontos(A, pacoteA, [[50, "10"], [100, "20"]]), []);
  assert.ok((await lacunasDePontos(A, pacoteA, [[50, "10"], [60, "9"], [100, "20"]])).includes("PONTO_DECRESCENTE"));
  assert.ok((await lacunasDePontos(A, pacoteA, [[60, "10"], [100, "20"]])).includes("PONTO_SEM_EXTREMOS"));
  assert.ok((await lacunasDePontos(A, pacoteA, [[50, "10"], [60, "12", "FIXO"], [100, "20"]])).includes("PONTO_MISTURADO"));
  await client.query("BEGIN");
  try {
    const t = await client.query<{ id: string }>(
      `INSERT INTO tabelas_preco (empresa_id, codigo, nome, vigencia_inicio, ativa)
       VALUES ($1::uuid, $2, 'Check 092', CURRENT_DATE, false) RETURNING id::text AS id`,
      [A, `C92_${randomBytes(4).toString("hex")}`.toUpperCase()],
    );
    await recusa(client.query(
      `INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, convidados_max, tipo_calculo, valor, categoria_horario)
       VALUES ($1::uuid, $2::uuid, 50, 60, 'PONTO', 10, 'GERAL')`,
      [t.rows[0].id, pacoteA],
    ), /precos_pacote_092_ponto_check/);
  } finally {
    await client.query("ROLLBACK");
  }
});

test("o servidor recusa preço menor que o anterior sem gravar nada", async () => {
  const antes = await corrente(A);
  await recusa(
    emTransacao(() => gravarFaixasPacote(tx, A, pacoteA, { pontos: [{ convidados: 50, valor: "4500" }, { convidados: 100, valor: "4000" }] }, limites, ctx(A))),
    /igual ou maior/,
  );
  assert.equal(await corrente(A), antes);
});

test("importar com nobre e promocional e editar na tela: só o horário mudado muda de preço", async () => {
  const C = await empresa("C");
  const p = await pacote(C, `P92C${sufixo}`.toUpperCase());
  const vizinho = await pacote(C, `P92V${sufixo}`.toUpperCase());
  const grade = (base: number) => [
    { min: 50, max: 50, valor: base }, { min: 51, max: 60, valor: base + 700 }, { min: 61, max: 100, valor: base + 1400 },
  ];
  await emTransacao(() => publicarTabelaSucessora(tx, C, ctx(C), async (t) => {
    for (const id of [p, vizinho]) {
      await substituirPrecosPacoteNaTabela(tx, t, id, { tipo: "FAIXAS", grades: [{ categoria: "NOBRE", faixas: grade(8890) }, { categoria: "PADRAO", faixas: grade(8490) }] });
    }
    return {};
  }));
  const importada = await corrente(C);
  const cotar = async (tabelaPrecoId: string, pacoteId: string, categoriaHorario: "PADRAO" | "NOBRE") => Promise.all(
    [50, 51, 55, 60, 61, 100].map(async (convidados) => (await buscarPrecoPacoteAplicavel({ tabelaPrecoId, pacoteId, categoriaHorario, convidados }, tx))?.valor),
  );
  const leitura = await lerFaixasPacote(tx, C, p, limites);
  assert.equal(leitura.porFaixa, true);
  assert.equal(leitura.editavel, false, "preço único não entra: apagaria a diferença");
  const grades = leitura.grades!.map((g) => ({ categoria: g.categoria as "NOBRE" | "PADRAO", faixas: g.faixas }));

  await emTransacao(() => gravarFaixasPacote(tx, C, p, { grades, anteriores: grades }, limites, ctx(C)));
  assert.equal(await corrente(C), importada, "salvar sem mudar o preço não publica tabela");

  const mudadas = grades.map((g) => g.categoria === "NOBRE"
    ? { ...g, faixas: g.faixas.map((f) => f.convidadosMin === 51 ? { ...f, valor: "9.790" } : f) } : g);
  await emTransacao(() => gravarFaixasPacote(tx, C, p, { grades: mudadas, anteriores: grades }, limites, ctx(C)));
  const editada = await corrente(C);
  const atuais = async () => (await lerFaixasPacote(tx, C, p, limites)).grades!.map((g) => ({ categoria: g.categoria as "NOBRE" | "PADRAO", faixas: g.faixas }));
  const lidas = await atuais();
  assert.notEqual(editada, importada);
  assert.deepEqual(await cotar(editada, p, "NOBRE"), [8890, 9790, 9790, 9790, 10290, 10290]);
  assert.deepEqual(await cotar(editada, p, "PADRAO"), [8490, 9190, 9190, 9190, 9890, 9890]);
  assert.deepEqual(await cotar(editada, vizinho, "NOBRE"), [8890, 9590, 9590, 9590, 10290, 10290], "o outro pacote não muda");
  assert.deepEqual(await cotar(importada, p, "NOBRE"), [8890, 9590, 9590, 9590, 10290, 10290], "a tabela já usada não é reescrita");

  // Recusas sem gravar nada: preço único, horário faltando e faixa apagada.
  await recusa(emTransacao(() => gravarFaixasPacote(tx, C, p, [{ convidadosMin: 50, convidadosMax: 100, valor: "9000" }], limites, ctx(C))), /conforme o horário/);
  await recusa(emTransacao(() => gravarFaixasPacote(tx, C, p, { grades: mudadas.slice(0, 1), anteriores: lidas }, limites, ctx(C))), /horários deste pacote mudaram/);
  await recusa(emTransacao(() => gravarFaixasPacote(tx, C, p, { grades: mudadas.map((g) => ({ ...g, faixas: g.faixas.filter((f) => f.convidadosMin !== 51) })), anteriores: lidas }, limites, ctx(C))), /falta o preço de 51 a 60 convidados/);
  // Outra aba, aberta antes, muda só o promocional: enviaria também o nobre antigo e desfaria o reajuste.
  const abaAntiga = grades.map((g) => g.categoria === "PADRAO" ? { ...g, faixas: g.faixas.map((f) => ({ ...f, valor: String(Number(f.valor) + 50) })) } : g);
  await recusa(emTransacao(() => gravarFaixasPacote(tx, C, p, { grades: abaAntiga, anteriores: grades }, limites, ctx(C))), /mudaram depois que você abriu a tela/);
  await recusa(emTransacao(() => aplicarPrecoDaRevisao(tx, C, p, vizinho, { grades: abaAntiga, anteriores: grades }, limites, ctx(C))), /mudaram depois que você abriu a tela/);
  assert.equal(await corrente(C), editada);

  // Pacote já usado em festa: a revisão recebe o preço novo e o pacote original mantém o dele.
  const revisado = await pacote(C, `P92R${sufixo}`.toUpperCase());
  const daRevisao = mudadas.map((g) => g.categoria === "PADRAO" ? { ...g, faixas: g.faixas.map((f) => ({ ...f, valor: String(Number(f.valor) + 100) })) } : { ...g, faixas: g.faixas.map((f) => ({ ...f, valor: f.valor === "9.790" ? "9790.00" : f.valor })) });
  await emTransacao(() => aplicarPrecoDaRevisao(tx, C, p, revisado, { grades: daRevisao, anteriores: lidas }, limites, ctx(C)));
  const final = await corrente(C);
  assert.deepEqual(await cotar(final, revisado, "PADRAO"), [8590, 9290, 9290, 9290, 9990, 9990]);
  assert.deepEqual(await cotar(final, revisado, "NOBRE"), [8890, 9790, 9790, 9790, 10290, 10290]);
  assert.deepEqual(await cotar(final, p, "PADRAO"), [8490, 9190, 9190, 9190, 9890, 9890]);

  // Faixa sem fim só é publicada em pacote sem máximo. Salvar na tela define o máximo, e a faixa passa a terminar nele.
  const aberto = await pacote(C, `P92F${sufixo}`.toUpperCase());
  await tx.query("UPDATE pacotes SET convidados_maximos = NULL WHERE id = $1::uuid", [aberto]);
  const importar = (precos: Parameters<typeof substituirPrecosPacoteNaTabela>[3]) => emTransacao(() => publicarTabelaSucessora(tx, C, ctx(C), async (t) => {
    await substituirPrecosPacoteNaTabela(tx, t, aberto, precos);
    return {};
  }));
  await importar({ tipo: "FAIXAS", grades: [{ categoria: "GERAL", faixas: [{ min: 50, max: null, valor: 8000 }] }] });
  // Pacote já usado que ganha o máximo SEM mexer no preço: a revisão mantém o valor e fecha a faixa; o original não muda.
  const revisadoAberto = await pacote(C, `P92G${sufixo}`.toUpperCase());
  await emTransacao(() => aplicarPrecoDaRevisao(tx, C, aberto, revisadoAberto, null, limites, ctx(C)));
  const faixasDe = async (id: string) => (await tx.query<{ minimo: number; maximo: number | null; valor: string }>(
    "SELECT convidados_min AS minimo, convidados_max AS maximo, valor::text AS valor FROM precos_pacote WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid AND ativo",
    [await corrente(C), id])).rows.map((r) => [r.minimo, r.maximo, Number(r.valor)]);
  assert.deepEqual(await faixasDe(revisadoAberto), [[50, 100, 8000]]);
  assert.deepEqual(await faixasDe(aberto), [[50, null, 8000]]);

  const sem = [{ categoria: "GERAL" as const, faixas: [{ convidadosMin: 50, convidadosMax: null, valor: "8000.00" }] }];
  const semNova = [{ ...sem[0], faixas: [{ ...sem[0].faixas[0], valor: "8.500" }] }];
  await emTransacao(async () => {
    await tx.query("UPDATE pacotes SET convidados_maximos = 100 WHERE id = $1::uuid", [aberto]);
    return gravarFaixasPacote(tx, C, aberto, { grades: semNova, anteriores: sem }, limites, ctx(C));
  });
  assert.deepEqual(await cotar(await corrente(C), aberto, "NOBRE"), [8500, 8500, 8500, 8500, 8500, 8500]);
  const escopo = await tx.query<{ cobertura_continua: boolean; valor: string; maximo: number | null }>(
    `SELECT e.cobertura_continua, pp.valor::text AS valor, pp.convidados_max AS maximo FROM tabela_preco_escopos e
       JOIN precos_pacote pp ON pp.tabela_preco_id = e.tabela_preco_id AND pp.pacote_id = e.pacote_id
      WHERE e.tabela_preco_id = $1::uuid AND e.pacote_id = $2::uuid`, [await corrente(C), aberto]);
  assert.deepEqual(escopo.rows.map((r) => [r.cobertura_continua, Number(r.valor), r.maximo]), [[true, 8500, 100]]);

  // Uma importação troca o modelo de cobrança com a tela aberta: a resposta manda abrir o pacote de novo.
  await importar({ tipo: "POR_CONVIDADO", minimo: 50, maximo: 100, valor: 190 });
  await recusa(emTransacao(() => gravarFaixasPacote(tx, C, aberto, { grades: sem, anteriores: semNova }, limites, ctx(C))), /mudaram depois que você abriu a tela/);
});

test("rollback da 092 recusado enquanto houver pontos", async () => {
  await recusa(client.query(arquivo("database/rollback/20261022_092_precos_por_quantidade_down.sql")), /092 rollback: há preços/);
  await client.query("ROLLBACK").catch(() => undefined);
});
