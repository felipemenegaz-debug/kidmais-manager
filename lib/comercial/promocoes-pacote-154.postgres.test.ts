import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import type { TenantComprovado } from "../saas/provar-tenant.ts";
import {
  carregar, catalogoNativo, cenario, cpfValido, dia, executor, id, poolNaTransacao, representante, ambienteAssinatura, type Cenario,
} from "../../scripts/integracao-importados-test-support.ts";
import { conectarDescartavel, encerrarDescartavel } from "./postgres-descartavel.ts";
import { lerPromocoesAdmin, salvarPromocaoAdmin } from "./promocoes-pagamento-admin.ts";
import { promocoesPacoteInstaladas, promocoesPublicasDaEmpresa } from "./promocoes-pacote-db.ts";
import { regrasPagamentoInstaladas } from "./regras-pagamento.ts";
import { CODIGO_DESCONTO_DIA, diaSemanaIso } from "./descontos-dia.ts";
import { calcularResumoComercial } from "./services/pricing.service.ts";

/**
 * Promoções de pacote (migration 154, Felipe 07/12/2026, modelo A) no PostgreSQL DESCARTÁVEL, com os serviços reais:
 *   - CHECKs e gatilho: conflito só entre ativas com pacote > 0, mesma base, períodos e dias cruzados (vazio = todos),
 *     também em duas conexões concorrentes; linha do modelo antigo (153) não conflita;
 *   - cotação: dia 15% + promoção 10% = 25%; teto de 50%; dia da semana fora da promoção não soma; base fechamento
 *     vencida não vale; base festa vale pela data da festa; entre duas que valem, só a maior;
 *   - admin: Gestão só da própria empresa (equipe 403; id de outra empresa 404), versão 409, sobreposição 409,
 *     modelo antigo 409 na edição, auditoria, escrita só na tabela de promoções e na auditoria;
 *   - calendário público: `promocoesPublicasDaEmpresa` só com as que ainda podem valer, nenhuma = null;
 *   - fechamento público ponta a ponta grava a soma (25%) em `desconto_percentual`.
 */
let a: Client;
let b: Client;
let tx: DbExecutor;
const ESPERADAS = new Set(["empresa_promocoes_pagamento", "auditoria"]);

async function emTransacao<T>(trabalho: () => Promise<T>): Promise<T> {
  await a.query("BEGIN");
  try {
    const r = await trabalho();
    await a.query("COMMIT");
    return r;
  } catch (e) {
    await a.query("ROLLBACK");
    throw e;
  }
}

async function salvarMedindo(tenant: TenantComprovado, corpo: unknown) {
  const contar = async () => new Map((await a.query<{ relname: string; n: string }>(
    "SELECT relname, (n_tup_ins + n_tup_upd + n_tup_del)::text AS n FROM pg_stat_xact_user_tables")).rows.map((r) => [r.relname, Number(r.n)] as const));
  return emTransacao(async () => {
    const antes = await contar();
    const estado = await salvarPromocaoAdmin(tx, tenant, corpo, { requestId: null });
    const depois = await contar();
    return { estado, escritas: [...depois].filter(([nome, n]) => n > (antes.get(nome) ?? 0)).map(([nome]) => nome).sort() };
  });
}

const rejeita = async (p: Promise<unknown>, codigo: string, status: number) =>
  assert.rejects(p, (e: { code?: string; httpStatus?: number }) => e.code === codigo && e.httpStatus === status, codigo);
const hojeSp = async () => (await a.query<{ d: string }>("SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS d")).rows[0]!.d;
const somar = async (d: string, n: number) => (await a.query<{ d: string }>("SELECT to_char($1::date + $2::int, 'YYYY-MM-DD') AS d", [d, n])).rows[0]!.d;
type Promo = { nome: string; inicio: string; fim: string; pct: number; dias?: number[]; base?: "festa" | "fechamento"; ativa?: boolean };
const inserir = (db: Client, empresa: string, p: Promo) => db.query<{ id: string }>(
  `INSERT INTO empresa_promocoes_pagamento (empresa_id, nome, inicio, fim, pix_avista_percentual, pix_parcelado_percentual, cartao_percentual,
     pacote_percentual, dias_semana, base, ativa)
   VALUES ($1::uuid, $2, $3::date, $4::date, 0, 0, 0, $5, $6::smallint[], $7, $8) RETURNING id::text AS id`,
  [empresa, p.nome, p.inicio, p.fim, p.pct, p.dias ?? [], p.base ?? "festa", p.ativa ?? true]);
/** Linha do modelo antigo da 153 (só Pix/cartão, pacote 0). */
const inserirAntiga = (empresa: string, nome: string, inicio: string, fim: string) => a.query<{ id: string }>(
  `INSERT INTO empresa_promocoes_pagamento (empresa_id, nome, inicio, fim, pix_avista_percentual, pix_parcelado_percentual, cartao_percentual)
   VALUES ($1::uuid, $2, $3::date, $4::date, 15, 0, 5) RETURNING id::text AS id`, [empresa, nome, inicio, fim]);
const regra077 = (empresa: string, avista: number, parcelado: number) => a.query(
  `INSERT INTO empresa_regras_pagamento (empresa_id, pix_avista_percentual, pix_parcelado_percentual, cartao_rotulo, desconto_dia_util, motivo)
   VALUES ($1::uuid, $2, $3, 'Cartão de crédito', false, 'Teste da 154')
   ON CONFLICT (empresa_id) DO UPDATE SET pix_avista_percentual = EXCLUDED.pix_avista_percentual, pix_parcelado_percentual = EXCLUDED.pix_parcelado_percentual`,
  [empresa, avista, parcelado]);
/** Desconto do dia da semana: o percentual em todos os dias, para o pacote do cenário, desde hoje. */
const descontoDia = async (c: Cenario, percentual: number) => {
  const hoje = await hojeSp();
  for (let d = 1; d <= 7; d++) {
    await a.query(`INSERT INTO regras_desconto_pacote (pacote_id, dia_semana, configuracao_agenda_id, percentual, base_calculo, codigo, titulo, prioridade, vigencia_inicio, ativo)
      VALUES ($1::uuid, $2, NULL, $3, 'PACOTE', $4, $5, 100, $6::date, true)`, [c.pacote, d, percentual, CODIGO_DESCONTO_DIA, `${percentual}% de desconto todos os dias`, hoje]);
  }
};
const instalada = async () => (await regrasPagamentoInstaladas(tx)) && (await promocoesPacoteInstaladas(tx));

test.before(async () => {
  process.env.FESTA_ENABLED = "true";
  a = await conectarDescartavel();
  b = await conectarDescartavel({ travar: false });
  tx = executor(a);
});
test.after(async () => {
  if (b) await b.end().catch(() => undefined);
  if (a) await encerrarDescartavel(a);
});

test("CHECKs e gatilho: mesma base, períodos e dias cruzados; vazio cruza tudo; outra base, dias separados e modelo antigo não conflitam; concorrência", async (t) => {
  if (!(await instalada())) return t.skip("modelo sem a 077 ou a 154");
  const A = await cenario(a);
  const B = await cenario(a);
  const hoje = await hojeSp();
  const d10 = await somar(hoje, 10), d20 = await somar(hoje, 20), d15 = await somar(hoje, 15), d25 = await somar(hoje, 25);
  const check = (p: Promise<unknown>, nome: string) => assert.rejects(p, (e: { code?: string; constraint?: string }) => e.code === "23514" && e.constraint === nome, nome);

  await check(inserir(a, A.empresa, { nome: "Acima", inicio: d10, fim: d10, pct: 51 }), "kidmais154_percentuais");
  await check(inserir(a, A.empresa, { nome: "Dia 8", inicio: d10, fim: d10, pct: 10, dias: [8] }), "kidmais154_dias");
  await assert.rejects(inserir(a, A.empresa, { nome: "Base", inicio: d10, fim: d10, pct: 10, base: "x" as never }), (e: { code?: string }) => e.code === "23514");
  await assert.rejects(a.query(`INSERT INTO empresa_promocoes_pagamento (empresa_id, nome, inicio, fim, pix_avista_percentual, pix_parcelado_percentual, cartao_percentual)
     VALUES ($1::uuid, 'Zerada', $2::date, $2::date, 0, 0, 0)`, [A.empresa, d10]), (e: { code?: string }) => e.code === "23514", "sem nenhum percentual");

  await inserir(a, A.empresa, { nome: "Sex/Sáb festa", inicio: d10, fim: d20, pct: 10, dias: [5, 6] });
  const conflito = (p: Promise<unknown>) => assert.rejects(p, (e: { code?: string; constraint?: string }) => e.code === "23P01" && e.constraint === "kidmais154_sem_sobreposicao");
  await conflito(inserir(a, A.empresa, { nome: "Sábado cruzado", inicio: d15, fim: d25, pct: 5, dias: [6] }));
  await conflito(inserir(a, A.empresa, { nome: "Todos cruzado", inicio: d15, fim: d25, pct: 5 }));
  await inserir(a, A.empresa, { nome: "Seg-Qui no mesmo período", inicio: d15, fim: d25, pct: 5, dias: [1, 2, 3, 4] });
  await inserir(a, A.empresa, { nome: "Base fechamento no mesmo período", inicio: d15, fim: d25, pct: 5, dias: [6], base: "fechamento" });
  await inserir(a, A.empresa, { nome: "Desativada cruzada", inicio: d15, fim: d25, pct: 5, ativa: false });
  await inserirAntiga(A.empresa, "Modelo antigo cruzado", d15, d25);
  await inserir(a, B.empresa, { nome: "De B no mesmo período", inicio: d10, fim: d20, pct: 10, dias: [5, 6] });

  // Concorrência: as duas abrem transação; a segunda espera a trava da primeira e, depois do COMMIT, vê a linha e recusa.
  const d30 = await somar(hoje, 30), d40 = await somar(hoje, 40), d35 = await somar(hoje, 35);
  await a.query("BEGIN");
  await b.query("BEGIN");
  try {
    await inserir(a, A.empresa, { nome: "Corrida 1", inicio: d30, fim: d40, pct: 10 });
    const segunda = inserir(b, A.empresa, { nome: "Corrida 2", inicio: d35, fim: d35, pct: 10, dias: [3] }).then(() => null, (e: { code?: string }) => e.code ?? "sem-codigo");
    await new Promise((r) => setTimeout(r, 300));
    await a.query("COMMIT");
    assert.equal(await segunda, "23P01", "a segunda conexão é recusada depois da primeira confirmar");
  } finally {
    await b.query("ROLLBACK");
    await a.query("ROLLBACK").catch(() => undefined);
  }
  const corridas = (await a.query("SELECT nome FROM empresa_promocoes_pagamento WHERE empresa_id = $1::uuid AND nome LIKE 'Corrida%'", [A.empresa])).rows.map((r) => r.nome);
  assert.deepEqual(corridas, ["Corrida 1"]);

  // Fora de READ COMMITTED a ativa é recusada (trava da 153 mantida).
  await a.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
  try {
    await assert.rejects(inserir(a, A.empresa, { nome: "Serializável", inicio: await somar(hoje, 60), fim: await somar(hoje, 61), pct: 10 }),
      (e: { code?: string }) => e.code === "55000");
  } finally { await a.query("ROLLBACK"); }
});

test("cotação: 15% do dia + 10% da promoção = 25%; teto 50%; dia fora não soma; base fechamento vencida não vale; só a maior; outra empresa não vê", { timeout: 120_000 }, async (t) => {
  if (!(await instalada())) return t.skip("modelo sem a 077 ou a 154");
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  try {
    const A = await cenario(a, 0);
    const nativo = await catalogoNativo(a, A);
    const B = await cenario(a, 0);
    const nativoB = await catalogoNativo(a, B);
    const hoje = await hojeSp();
    const dataFesta = dia(40);
    const iso = diaSemanaIso(dataFesta);
    const outroDia = iso === 7 ? 6 : 7;
    const cotar = async (c: Cenario = A, turno = nativo.turno) => (await calcularResumoComercial(
      { data: dataFesta, configuracaoAgendaId: turno, pacoteId: c.pacote, convidados: 30, empresaEsperada: c.empresa }, tx)).pacote.desconto;

    await descontoDia(A, 15);
    const so = await cotar();
    assert.deepEqual([so.percentual, so.percentualDia, so.promocao ?? null], [15, 15, null]);

    await a.query("SAVEPOINT p");
    const { rows: [{ id: promoId }] } = await inserir(a, A.empresa, { nome: "Black Friday", inicio: hoje, fim: dataFesta, pct: 10, dias: [iso] });
    const soma = await cotar();
    assert.deepEqual([soma.percentual, soma.percentualDia, soma.promocao], [25, 15, { id: promoId, nome: "Black Friday", percentual: 10 }]);
    assert.equal(soma.valor, Math.round(so.valor / 15 * 25 * 100) / 100, "valor do desconto proporcional à soma");
    assert.match(soma.titulo ?? "", /Black Friday/);
    assert.equal((await cotar(B, nativoB.turno)).percentual, 0, "a promoção de A não vale para B");

    // Festa 10% × fechamento 30% no mesmo negócio: só a maior soma (15 + 30 = 45).
    await inserir(a, A.empresa, { nome: "Fechando hoje", inicio: hoje, fim: hoje, pct: 30, base: "fechamento" });
    const maior = await cotar();
    assert.deepEqual([maior.percentual, maior.promocao?.nome], [45, "Fechando hoje"], "só a maior vale");
    await a.query("ROLLBACK TO SAVEPOINT p");

    await a.query("SAVEPOINT q");
    await inserir(a, A.empresa, { nome: "Gigante", inicio: dataFesta, fim: dataFesta, pct: 40 });
    const teto = await cotar();
    assert.deepEqual([teto.percentual, teto.percentualDia, teto.promocao?.percentual], [50, 15, 40]);
    await a.query("ROLLBACK TO SAVEPOINT q");

    await a.query("SAVEPOINT r");
    await inserir(a, A.empresa, { nome: "Outro dia", inicio: hoje, fim: dataFesta, pct: 10, dias: [outroDia] });
    assert.equal((await cotar()).percentual, 15, "dia da semana da festa fora da promoção");
    await a.query("ROLLBACK TO SAVEPOINT r");

    await a.query("SAVEPOINT s");
    const ontem = await somar(hoje, -1);
    await inserir(a, A.empresa, { nome: "Fechamento vencido", inicio: await somar(hoje, -5), fim: ontem, pct: 10, base: "fechamento" });
    await inserir(a, A.empresa, { nome: "Fechamento futuro", inicio: await somar(hoje, 1), fim: await somar(hoje, 3), pct: 10, base: "fechamento" });
    await inserir(a, A.empresa, { nome: "Desativada", inicio: hoje, fim: dataFesta, pct: 10, ativa: false });
    await inserirAntiga(A.empresa, "Antiga 153", hoje, dataFesta);
    assert.equal((await cotar()).percentual, 15, "vencida, futura, desativada e modelo antigo não somam");
    await a.query("ROLLBACK TO SAVEPOINT s");

    await a.query("SAVEPOINT u");
    await inserir(a, A.empresa, { nome: "Fechando hoje", inicio: hoje, fim: hoje, pct: 10, base: "fechamento" });
    const fech = await cotar();
    assert.deepEqual([fech.percentual, fech.promocao?.nome], [25, "Fechando hoje"], "base fechamento vale pela data de hoje");
    await a.query("ROLLBACK TO SAVEPOINT u");

    // Só promoção, sem desconto do dia (empresa B): 10% com origem na promoção.
    await inserir(a, B.empresa, { nome: "Só promo", inicio: hoje, fim: dataFesta, pct: 10 });
    const soPromo = await cotar(B, nativoB.turno);
    assert.deepEqual([soPromo.percentual, soPromo.percentualDia, soPromo.promocao?.nome], [10, 0, "Só promo"]);
  } finally {
    await a.query("ROLLBACK");
    restaurarPool();
  }
});

test("calendário público: só as que ainda podem valer; nenhuma = null; campos públicos sem empresa", async (t) => {
  if (!(await instalada())) return t.skip("modelo sem a 077 ou a 154");
  const A = await cenario(a);
  const B = await cenario(a);
  const hoje = await hojeSp();
  assert.equal(await promocoesPublicasDaEmpresa(tx, A.empresa), null);
  await inserir(a, A.empresa, { nome: "Festa dezembro", inicio: await somar(hoje, 5), fim: await somar(hoje, 30), pct: 10, dias: [6, 5] });
  await inserir(a, A.empresa, { nome: "Fechamento futuro", inicio: await somar(hoje, 2), fim: await somar(hoje, 4), pct: 10, base: "fechamento" });
  await inserir(a, A.empresa, { nome: "Fechando hoje", inicio: hoje, fim: hoje, pct: 5, base: "fechamento" });
  await inserir(a, A.empresa, { nome: "Encerrada", inicio: await somar(hoje, -9), fim: await somar(hoje, -1), pct: 10 });
  await inserirAntiga(A.empresa, "Antiga", hoje, await somar(hoje, 3));
  const pub = (await promocoesPublicasDaEmpresa(tx, A.empresa))!;
  assert.equal(pub.hoje, hoje);
  assert.deepEqual(pub.lista.map((p) => [p.nome, p.percentual, p.dias, p.base]).sort(),
    [["Festa dezembro", 10, [5, 6], "festa"], ["Fechando hoje", 5, [], "fechamento"]].sort());
  assert.deepEqual(Object.keys(pub.lista[0]!).sort(), ["base", "dias", "fim", "id", "inicio", "nome", "percentual"]);
  assert.equal(await promocoesPublicasDaEmpresa(tx, B.empresa), null);
  assert.equal(await promocoesPublicasDaEmpresa(tx, null), null);
});

test("admin: Gestão só da própria empresa, equipe 403, outra empresa 404, versão 409, sobreposição 409, modelo antigo 409, auditoria e escrita só na tabela", async (t) => {
  if (!(await instalada())) return t.skip("modelo sem a 077 ou a 154");
  const A = await cenario(a);
  const B = await cenario(a);
  await descontoDia(A, 15);
  const gestaoA = await representante(a, A) as TenantComprovado;
  const gestaoB = await representante(a, B) as TenantComprovado;
  const hoje = await hojeSp();
  const fim = await somar(hoje, 3), amanha = await somar(hoje, 1), fim5 = await somar(hoje, 5), ontem = await somar(hoje, -1);
  const corpo = { acao: "criar", nome: "Black Friday", inicio: hoje, fim, pacotePercentual: 10, diasSemana: [6, 5], base: "festa" };

  await rejeita(emTransacao(() => lerPromocoesAdmin(tx, A.tenant as TenantComprovado)), "PAPEL_NAO_AUTORIZADO", 403);
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, A.tenant as TenantComprovado, corpo, { requestId: null })), "PAPEL_NAO_AUTORIZADO", 403);
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { ...corpo, inicio: ontem }, { requestId: null })), "INICIO_NO_PASSADO", 400);
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { ...corpo, pacotePercentual: 51 }, { requestId: null })), "DESCONTO_ACIMA_DO_TETO", 400);
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { ...corpo, diasSemana: [0] }, { requestId: null })), "DIAS_INVALIDOS", 400);
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { ...corpo, base: "cliente" }, { requestId: null })), "BASE_INVALIDA", 400);

  const criada = await salvarMedindo(gestaoA, corpo);
  assert.deepEqual(criada.escritas.filter((n) => !ESPERADAS.has(n)), [], `escreveu fora: ${criada.escritas.join(",")}`);
  assert.ok(criada.estado.instalada);
  assert.equal(criada.estado.maiorDescontoDia, 15);
  const p = criada.estado.promocoes[0]!;
  assert.deepEqual([p.nome, p.situacao, p.pacotePercentual, p.diasSemana, p.base, p.modeloAntigo, criada.estado.hoje],
    ["Black Friday", "VIGENTE", 10, [5, 6], "festa", false, hoje]);
  const linha = (await a.query("SELECT pix_avista_percentual + pix_parcelado_percentual + cartao_percentual AS antigos FROM empresa_promocoes_pagamento WHERE id = $1::uuid", [p.id])).rows[0];
  assert.equal(Number(linha.antigos), 0, "Pix e cartão da 153 gravados em zero");
  const aud = (await a.query("SELECT acao, usuario_id::text AS u FROM auditoria WHERE entidade_tipo = 'EMPRESA_PROMOCAO_PAGAMENTO' AND entidade_id = $1::uuid ORDER BY criado_em", [p.id])).rows;
  assert.deepEqual(aud.map((r) => [r.acao, r.u]), [["PROMOCAO_PAGAMENTO_CRIADA", gestaoA.usuarioId]]);

  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { ...corpo, nome: "Outra", diasSemana: [6] }, { requestId: null })), "PROMOCAO_SOBREPOSTA", 409);
  // Outra base ou outros dias no mesmo período: aceitas.
  const fechamento = await salvarMedindo(gestaoA, { ...corpo, nome: "Fechando já", base: "fechamento" });
  assert.ok(fechamento.estado.instalada && fechamento.estado.promocoes.length === 2);
  const semana = await salvarMedindo(gestaoA, { ...corpo, nome: "Dias úteis", diasSemana: [1, 2, 3, 4] });
  assert.ok(semana.estado.instalada && semana.estado.promocoes.length === 3);

  // B não vê, não edita e não desativa a promoção de A.
  const deB = await emTransacao(() => lerPromocoesAdmin(tx, gestaoB));
  assert.ok(deB.instalada);
  assert.deepEqual([deB.promocoes, deB.maiorDescontoDia], [[], null]);
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoB, { acao: "desativar", id: p.id, versao: p.versao }, { requestId: null })), "PROMOCAO_NAO_ENCONTRADA", 404);
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoB, { ...corpo, acao: "editar", id: p.id, versao: p.versao, nome: "Sequestro" }, { requestId: null })), "PROMOCAO_NAO_ENCONTRADA", 404);

  // Já começou: o início não muda; o fim, o % e os dias podem; versão velha dá 409.
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { ...corpo, acao: "editar", id: p.id, versao: p.versao, inicio: amanha }, { requestId: null })), "INICIO_NO_PASSADO", 400);
  const editada = await salvarMedindo(gestaoA, { ...corpo, acao: "editar", id: p.id, versao: p.versao, fim: fim5, pacotePercentual: 12, diasSemana: [5, 6, 7] });
  assert.deepEqual(editada.escritas.filter((n) => !ESPERADAS.has(n)), []);
  assert.ok(editada.estado.instalada);
  const p2 = editada.estado.promocoes.find((x) => x.id === p.id)!;
  assert.deepEqual([p2.pacotePercentual, p2.diasSemana, p2.fim], [12, [5, 6, 7], fim5]);
  assert.notEqual(p2.versao, p.versao);
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { acao: "desativar", id: p.id, versao: p.versao }, { requestId: null })), "PROMOCAO_VERSAO", 409);

  // Modelo antigo: aparece sem efeito, não edita (409), desativa.
  const { rows: [{ id: antigaId }] } = await inserirAntiga(A.empresa, "Antiga 153", await somar(hoje, 100), await somar(hoje, 101));
  const comAntiga = await emTransacao(() => lerPromocoesAdmin(tx, gestaoA));
  assert.ok(comAntiga.instalada);
  const antiga = comAntiga.promocoes.find((x) => x.id === antigaId)!;
  assert.deepEqual([antiga.modeloAntigo, antiga.pacotePercentual], [true, 0]);
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { ...corpo, acao: "editar", id: antigaId, versao: antiga.versao, inicio: antiga.inicio, fim: antiga.fim }, { requestId: null })), "PROMOCAO_MODELO_ANTIGO", 409);
  const semAntiga = await salvarMedindo(gestaoA, { acao: "desativar", id: antigaId, versao: antiga.versao });
  assert.ok(semAntiga.estado.instalada);
  assert.equal(semAntiga.estado.promocoes.find((x) => x.id === antigaId)!.situacao, "DESATIVADA");

  const desativada = await salvarMedindo(gestaoA, { acao: "desativar", id: p2.id, versao: p2.versao });
  assert.ok(desativada.estado.instalada);
  assert.equal(desativada.estado.promocoes.find((x) => x.id === p.id)!.situacao, "DESATIVADA");
  const acoes = (await a.query("SELECT acao FROM auditoria WHERE entidade_tipo = 'EMPRESA_PROMOCAO_PAGAMENTO' AND entidade_id = $1::uuid ORDER BY criado_em", [p.id])).rows.map((r) => r.acao);
  assert.deepEqual(acoes, ["PROMOCAO_PAGAMENTO_CRIADA", "PROMOCAO_PAGAMENTO_ALTERADA", "PROMOCAO_PAGAMENTO_DESATIVADA"]);
  assert.equal(Number((await a.query("SELECT count(*)::int n FROM empresa_promocoes_pagamento WHERE empresa_id = $1::uuid", [B.empresa])).rows[0].n), 0);
});

test("fechamento público ponta a ponta: grava a soma 15% + 10% = 25% em desconto_percentual e o Pix da regra normal", { timeout: 300_000 }, async (t) => {
  if (!(await instalada())) return t.skip("modelo sem a 077 ou a 154");
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try {
    const c = await cenario(a, 0);
    const nativo = await catalogoNativo(a, c);
    await regra077(c.empresa, 10, 3);
    await descontoDia(c, 15);
    const hoje = await hojeSp();
    const data = dia(170);
    await inserir(a, c.empresa, { nome: "Black Friday", inicio: hoje, fim: data, pct: 10 });
    const publico = carregar<typeof import("../fechamentos/services/fechamento-publico.service.ts")>("lib/fechamentos/services/fechamento-publico.service.ts");
    const identidade = carregar<typeof import("../identidade/services/index.ts")>("lib/identidade/services/index.ts");
    const cpf = cpfValido();
    await id(a, `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
       VALUES ('Pessoa Física Sintética', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`,
      [cpf, c.empresa, `${randomUUID()}@example.invalid`]);
    let codigo = "";
    const servico = identidade.criarIdentityServiceComAmbiente((async (x: { codigo: string }) => { codigo = x.codigo; }) as never);
    const desafio = await servico.iniciarDesafio({ cpf, canal: "WHATSAPP", escopo: { empresaId: c.empresa, incluirLegadoSemEmpresa: false } } as never, executor(a));
    const provaToken = (await servico.confirmarCodigo({ validacaoId: desafio.validacaoId, codigo }, executor(a))).provaToken;
    const criado = await publico.criarFechamentoPublicoComIdentidade({
      dataEvento: data, horarioInicio: "10:00", horarioFim: "22:00", configuracaoAgendaId: nativo.turno, pacoteId: c.pacote,
      convidados: 30, adicionais: [], valorProposto: 100, formaPagamentoPretendida: "PIX_AVISTA", buffetStatus: "PENDENTE", empresaEsperada: c.empresa,
      descontoFormaPagamentoExibido: 10,
      identidade: { tipo: "CLIENTE_EXISTENTE", provaToken, atualizarCadastro: false },
      cliente: { nomeCompleto: "Pessoa Física Sintética", cpf, telefone: "11999998888", whatsapp: "11999998888", email: `${randomUUID()}@example.invalid`,
        cep: "01001000", logradouro: "Rua Sintética", numero: "1", complemento: null, bairro: "Centro", cidade: "São Paulo", uf: "SP" },
      aniversariante: { nome: `Aniversariante ${data}`, temaPadrao: null }, cpfSemRevelarCadastro: true,
    } as never);
    const f = (await a.query<{ pct: string; c: { descontoPercentual?: number; promocao?: unknown } }>(
      `SELECT desconto_percentual::text pct, condicao_pagamento c FROM fechamentos WHERE id = $1::uuid`, [criado.fechamento.id])).rows[0]!;
    assert.equal(Number(f.pct), 25, "soma do dia com a promoção no pacote");
    assert.deepEqual([f.c.descontoPercentual, f.c.promocao ?? null], [10, null], "Pix normal, sem a substituição da 153");
  } finally {
    await a.query("ROLLBACK");
    restaurarAmbiente();
    restaurarPool();
  }
});
