import test from "node:test";
import assert from "node:assert/strict";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import type { TenantComprovado } from "../saas/provar-tenant.ts";
import { catalogoNativo, cenario, executor, poolNaTransacao, representante } from "../../scripts/integracao-importados-test-support.ts";
import { conectarDescartavel, encerrarDescartavel } from "./postgres-descartavel.ts";
import { diaSemanaIso, regraDoDia } from "./descontos-dia.ts";
import { lerDescontoDiaAdmin } from "./descontos-dia-admin.ts";
import { descontosPublicosDaEmpresa } from "./descontos-dia-publico.ts";
import { lerDescontosDataAdmin, salvarDescontoDataAdmin } from "./descontos-data-admin.ts";
import { lerPromocoesAdmin } from "./promocoes-pagamento-admin.ts";
import { ofertasDoIntervalo } from "./oferta-intervalo.ts";
import { calcularResumoComercial } from "./services/pricing.service.ts";

/**
 * Desconto de uma data (28/12/2026) no PostgreSQL DESCARTÁVEL, com os serviços reais: 15% do dia + 10% de promoção = 25%
 * antes; com 20% na data, a cotação e o cartão do pacote cobram 20%; a véspera e a semana seguinte não mudam; trocar o
 * percentual preserva a linha antiga; remover volta ao que valia; equipe 403; outra empresa não lê nem remove.
 */
let a: Client;
let tx: DbExecutor;
test.before(async () => { a = await conectarDescartavel(); tx = executor(a); });
test.after(async () => { if (a) await encerrarDescartavel(a); });

const somaDias = (base: string, n: number) => new Date(Date.parse(`${base}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
async function recusa(p: () => Promise<unknown>, codigo: string, status: number) {
  await a.query("SAVEPOINT recusa");
  await assert.rejects(p(), (e: { code?: string; httpStatus?: number }) => { assert.deepEqual([e.code, e.httpStatus], [codigo, status]); return true; });
  await a.query("ROLLBACK TO SAVEPOINT recusa");
}

test("desconto de uma data: total cobrado, sem somar dia nem promoção; troca, remoção e isolamento", { timeout: 300_000 }, async () => {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  try {
    const A = await cenario(a, 0);
    const nativo = await catalogoNativo(a, A);
    const B = await cenario(a, 0);
    await catalogoNativo(a, B);
    const gA = await representante(a, A) as TenantComprovado;
    const gB = await representante(a, B) as TenantComprovado;
    // O horário do cenário vira da própria empresa A (como na agenda por empresa).
    await a.query("UPDATE configuracao_agenda SET empresa_id = $2::uuid WHERE id = $1::uuid", [nativo.turno, A.empresa]);
    const { hoje } = await lerDescontosDataAdmin(tx, gA);
    const data = somaDias(hoje, 40);
    for (let d = 1; d <= 7; d++)
      await a.query(`INSERT INTO regras_desconto_pacote (pacote_id, dia_semana, configuracao_agenda_id, percentual, base_calculo, codigo, titulo, prioridade, vigencia_inicio, ativo)
        VALUES ($1::uuid, $2, NULL, 15, 'PACOTE', 'DIA_UTIL_15', '15% de desconto', 100, $3::date, true)`, [A.pacote, d, somaDias(hoje, -30)]);
    await a.query(`INSERT INTO empresa_promocoes_pagamento (empresa_id, nome, inicio, fim, pix_avista_percentual, pix_parcelado_percentual, cartao_percentual, pacote_percentual, dias_semana, base, ativa)
      VALUES ($1::uuid, 'Verão', $2::date, $3::date, 0, 0, 0, 10, '{}', 'festa', true)`, [A.empresa, hoje, somaDias(hoje, 90)]);
    const cotar = async (d: string) => (await calcularResumoComercial({ data: d, configuracaoAgendaId: nativo.turno, pacoteId: A.pacote, convidados: 30, empresaEsperada: A.empresa }, tx));
    const codigo = (await a.query<{ codigo: string }>("SELECT codigo FROM pacotes WHERE id = $1::uuid", [A.pacote])).rows[0]!.codigo;
    const codigoB = (await a.query<{ codigo: string }>("SELECT codigo FROM pacotes WHERE id = $1::uuid", [B.pacote])).rows[0]!.codigo;
    const cartao = async () => (await ofertasDoIntervalo(tx, A.empresa, false, data, data, undefined, false, nativo.turno, 30)).find((o) => o.codigo === codigo)!.precoData;
    assert.equal((await cotar(data)).pacote.desconto.percentual, 25);
    assert.equal((await cartao())!.percentual, 25);

    const corpo = { acao: "salvar", data, pacoteCodigo: codigo, configuracaoId: nativo.turno, percentual: 20 };
    const salvar = (t: TenantComprovado, c: unknown) => salvarDescontoDataAdmin(tx, t, c, { requestId: null });
    await recusa(() => lerDescontosDataAdmin(tx, A.tenant as TenantComprovado), "PAPEL_NAO_AUTORIZADO", 403);
    await recusa(() => salvar(A.tenant as TenantComprovado, corpo), "PAPEL_NAO_AUTORIZADO", 403);
    await recusa(() => salvar(gA, { ...corpo, data: somaDias(hoje, -1) }), "DATA_NO_PASSADO", 400);
    await recusa(() => salvar(gA, { ...corpo, pacoteCodigo: "NAO_EXISTE" }), "PACOTE_INVALIDO", 400);
    await recusa(() => salvar(gB, { ...corpo, pacoteCodigo: codigoB }), "HORARIO_INVALIDO", 400);

    const e1 = await salvar(gA, corpo);
    assert.deepEqual(e1.descontos.map((d) => [d.data, d.pacoteCodigo, d.configuracaoId, d.percentual, d.titulo]), [[data, codigo, nativo.turno, 20, "20% de desconto nesta data"]]);
    const r = await cotar(data);
    assert.deepEqual([r.pacote.desconto.percentual, r.pacote.desconto.titulo, r.pacote.desconto.promocao, r.valorDescontoPacote],
      [20, "20% de desconto nesta data", null, Math.round(r.valorTabelaPacoteBase * 20) / 100]);
    const c = (await cartao())!;
    assert.deepEqual([c.percentual, c.promocao, c.liquido], [20, undefined, r.valorTabelaPacoteAplicado], "o cartão mostra o que a cotação cobra");
    for (const d of [-1, 1, 7]) assert.equal((await cotar(somaDias(data, d))).pacote.desconto.percentual, 25, `dia ${d}: sem mudança`);
    const pub = (await descontosPublicosDaEmpresa(tx, A.empresa))![codigo]!.filter((x) => x.especial);
    assert.deepEqual(pub.map((x) => [x.dia, x.percentual, x.vigenciaInicio, x.vigenciaFim, x.configuracaoId]), [[diaSemanaIso(data), 20, data, data, nativo.turno]]);
    // Empate (revisão r1, P1): outra regra do mesmo horário, prioridade 1 e início no mesmo dia. A da data vence nas três leituras.
    await a.query("SAVEPOINT empate");
    await a.query(`INSERT INTO regras_desconto_pacote (pacote_id, dia_semana, configuracao_agenda_id, percentual, base_calculo, codigo, titulo, prioridade, vigencia_inicio, ativo)
      VALUES ($1::uuid, $2, $3::uuid, 15, 'PACOTE', 'AAA_EMPATE', 'Empate', 1, $4::date, true)`, [A.pacote, diaSemanaIso(data), nativo.turno, data]);
    assert.equal((await cotar(data)).pacote.desconto.percentual, 20);
    assert.equal((await cartao())!.percentual, 20);
    const regras = (await descontosPublicosDaEmpresa(tx, A.empresa))![codigo]!;
    for (const lista of [regras, [...regras].reverse()]) assert.equal(regraDoDia(lista, data, nativo.turno)?.percentual, 20);
    await a.query("ROLLBACK TO SAVEPOINT empate");
    // Horário que não funciona na data (revisão r1, P2): dia da semana incompatível e desativação programada.
    await a.query("SAVEPOINT horario");
    await a.query("UPDATE configuracao_agenda SET dias_semana = $2::smallint[] WHERE id = $1::uuid", [nativo.turno, [diaSemanaIso(somaDias(data, 1))]]);
    await recusa(() => salvar(gA, { ...corpo, percentual: 30 }), "HORARIO_FORA_DA_DATA", 400);
    await a.query("UPDATE configuracao_agenda SET dias_semana = NULL, desativado_a_partir_de = $2::date WHERE id = $1::uuid", [nativo.turno, data]);
    await recusa(() => salvar(gA, { ...corpo, percentual: 30 }), "HORARIO_FORA_DA_DATA", 400);
    await a.query("ROLLBACK TO SAVEPOINT horario");
    const promos = await lerPromocoesAdmin(tx, gA);
    assert.equal(promos.instalada && promos.maiorDescontoDia, 15, "a prévia da promoção não usa o desconto da data");
    const tela = await lerDescontoDiaAdmin(tx, gA);
    assert.ok(tela.disponivel && tela.outrasRegras === 0, "a tela do dia da semana continua editável e não conta a data");

    // Igual não grava; trocar guarda a linha antiga; voltar ao valor anterior também funciona.
    const linhas = async () => (await a.query<{ codigo: string; pct: string; ativo: boolean }>(
      "SELECT codigo, percentual::int::text AS pct, ativo FROM regras_desconto_pacote WHERE pacote_id = $1::uuid AND codigo LIKE 'DATA%' ORDER BY codigo", [A.pacote])).rows.map((l) => `${l.codigo}:${l.pct}:${l.ativo}`);
    await salvar(gA, corpo);
    assert.deepEqual(await linhas(), ["DATA_ESPECIAL:20:true"]);
    await salvar(gA, { ...corpo, percentual: 5, titulo: "Data especial" });
    assert.equal((await cotar(data)).pacote.desconto.percentual, 5, "menor que o do dia: vale o que a Gestão definiu");
    const e3 = await salvar(gA, corpo);
    assert.deepEqual(await linhas(), ["DATA_ESPECIAL:20:false", "DATA_ESPECIAL_2:5:false", "DATA_ESPECIAL_3:20:true"]);

    assert.deepEqual((await lerDescontosDataAdmin(tx, gB)).descontos, []);
    await recusa(() => salvar(gB, { acao: "remover", id: e3.descontos[0]!.id }), "DESCONTO_DATA_NAO_ENCONTRADO", 404);
    assert.deepEqual((await salvar(gA, { acao: "remover", id: e3.descontos[0]!.id })).descontos, []);
    assert.equal((await cotar(data)).pacote.desconto.percentual, 25, "removido: volta o que valia");
    await recusa(() => salvar(gA, { acao: "remover", id: e3.descontos[0]!.id }), "DESCONTO_DATA_NAO_ENCONTRADO", 404);
    const aud = (await a.query<{ acao: string }>("SELECT acao FROM auditoria WHERE entidade_tipo = 'EMPRESA_DESCONTO_DATA' AND entidade_id = $1::uuid ORDER BY criado_em, id", [A.empresa])).rows.map((x) => x.acao).sort();
    assert.deepEqual(aud, ["DESCONTO_DATA_CONFIGURADO", "DESCONTO_DATA_CONFIGURADO", "DESCONTO_DATA_CONFIGURADO", "DESCONTO_DATA_REMOVIDO"]);
  } finally {
    await a.query("ROLLBACK");
    restaurarPool();
  }
});
