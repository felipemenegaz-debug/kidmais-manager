import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { conectarDescartavel } from "../../../comercial/postgres-descartavel.ts";
import { criarPacoteAdmin } from "../../../comercial/pacotes-admin.ts";
import { salvarPacoteComercial } from "../../../comercial/pacote-comercial.ts";
import { publicarTabelaSucessora, substituirPrecosPacoteNaTabela } from "../../../comercial/pacote-precos.ts";
import type { DbExecutor } from "../../../db/contracts.ts";
import { cod } from "../harness-postgres.ts";
import { fontesPostgres } from "./fontes-postgres.ts";

/**
 * F3 (10/12/2026, P2 da revisão r2 do Fable): o Wall-e diz o valor por convidado ("R$ 75,00 por convidado × 40") a partir de
 * `PrecoCalculado.porConvidado`, que o fontesPostgres.preco monta do resumo comercial. Esta suíte prova o mapeamento no
 * schema atual, pelos mesmos serviços da tela de pacotes:
 *
 *  P1 regra POR_CONVIDADO: porConvidado = { valor da regra, base = valor × convidados faturados } e o valor total igual à base;
 *  P2 abaixo do mínimo: faturados = mínimo do pacote, minimoAplicado, base = valor × mínimo;
 *  P3 regra de valor fixo: porConvidado null (o texto de antes, sem "por convidado");
 *  P4 isolamento: o pacote por convidado da empresa A não existe pelas fontes da empresa B.
 *
 * PostgreSQL descartável, só pelo check:v1:postgres com opt-in. Dados sintéticos; nenhuma rede, nenhum modelo.
 */
const SENHA = `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`;
const hoje = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date());
const data = new Date(Date.parse(`${hoje}T12:00:00Z`) + 45 * 86_400_000).toISOString().slice(0, 10);

test("Wall-e F3: preço por convidado pelo fontesPostgres (regra POR_CONVIDADO × valor fixo)", { timeout: 300_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") {
    t.skip("opt-in ausente: harness PostgreSQL não executado");
    return;
  }
  const c = await conectarDescartavel();
  const ex = c as unknown as DbExecutor;
  try {
    const id = async (sql: string, v: unknown[]) => (await c.query<{ id: string }>(sql, v)).rows[0].id;
    const emTx = async <T>(f: () => Promise<T>) => {
      await c.query("BEGIN");
      try { const r = await f(); await c.query("COMMIT"); return r; } catch (erro) { await c.query("ROLLBACK"); throw erro; }
    };
    async function empresa(nome: string) {
      const e = await id(`INSERT INTO empresas (codigo, nome, status) VALUES ($1, $2, 'PROVISIONAMENTO') RETURNING id`, [cod("pc"), nome]);
      await c.query(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [e]);
      const u = await id(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Harness por convidado', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id`, [`${cod("u")}@example.test`, SENHA]);
      const m = await id(`INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), 'REPRESENTANTE_AUTORIZADO') RETURNING id`, [e, u]);
      await c.query(`UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid`, [m]);
      return { empresa: e, ctx: () => ({ empresaId: e, usuarioId: u, requestId: randomUUID(), motivo: "Criação administrativa" }) };
    }
    const turnos = (await c.query<{ id: string; codigo: string }>("SELECT id, codigo FROM configuracao_agenda WHERE ativo ORDER BY horario_inicio_padrao")).rows;
    assert.ok(turnos.length, "turnos globais no modelo");
    async function pacote(dono: Awaited<ReturnType<typeof empresa>>, codigo: string, nome: string, valor: string) {
      const cat = await id(`INSERT INTO buffet_categorias (empresa_id, codigo, nome, ordem_exibicao, ativo) VALUES ($1::uuid, $2, 'Salgados', 1, true) RETURNING id`, [dono.empresa, cod("CAT_")]);
      await c.query(`INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome, ordem_exibicao, ativo) VALUES ($1::uuid, $2::uuid, $3, 'Coxinha', 1, true)`, [dono.empresa, cat, cod("IT_")]);
      return emTx(async () => {
        const dados = { nome, descricao: null, duracaoMinutos: 240, convidadosMinimos: 30, convidadosMaximos: 100 };
        const criado = await criarPacoteAdmin(ex, { empresaId: dono.empresa, codigo, ...dados }, dono.ctx());
        const salvo = await salvarPacoteComercial(ex, { id: criado.id, ...dados,
          disponibilidade: [1, 2, 3, 4, 5, 6, 7].flatMap((dia) => turnos.map((x) => ({ dia, horarioId: x.id }))),
          faixas: [{ convidadosMin: 30, convidadosMax: 100, valor }], categorias: [{ categoriaId: cat, escolhas: 1 }] }, dono.ctx());
        return salvo.pacote.id as string;
      });
    }
    const A = await empresa("Buffet sintético A (por convidado)");
    const B = await empresa("Buffet sintético B (por convidado)");
    const porConvidado = await pacote(A, "P_SALAO_TESTE", "Aluguel do Salão", "75.00");
    await pacote(A, "COMPLETA", "Completa", "5200.00");
    await pacote(B, "COMPLETA", "Completa", "6100.00");
    // A tela grava faixas de valor fixo; a cobrança por convidado entra pela tabela sucessora (o caminho da importação).
    await emTx(() => publicarTabelaSucessora(ex, A.empresa, A.ctx(), async (tabelaId) => {
      await substituirPrecosPacoteNaTabela(ex, tabelaId, porConvidado, { tipo: "POR_CONVIDADO", minimo: 30, maximo: 100, valor: 75 });
      return { pacoteId: porConvidado };
    }));

    const fA = fontesPostgres(ex, { empresaId: A.empresa, ambiente: "staging", hoje, linkContratoProprio: async () => null });
    const turno = turnos[0].codigo;
    // P1
    const p1 = await fA.preco("P_SALAO_TESTE", data, turno, 40);
    assert.ok(!("erro" in p1), `P1: preço calculado (${JSON.stringify(p1)})`);
    assert.deepEqual(p1.porConvidado, { valor: 75, base: 3000 }, "P1: valor por convidado e base");
    assert.equal(p1.convidadosFaturados, 40, "P1: faturados");
    assert.equal(p1.minimoAplicado, false, "P1: sem mínimo");
    assert.equal(p1.valor, p1.desconto ? Math.round(3000 * (100 - p1.desconto.percentual)) / 100 : 3000, "P1: total = base (descontado, se houver)");
    // P2
    const p2 = await fA.preco("P_SALAO_TESTE", data, turno, 20);
    assert.ok(!("erro" in p2), `P2: preço calculado (${JSON.stringify(p2)})`);
    assert.deepEqual(p2.porConvidado, { valor: 75, base: 2250 }, "P2: base pelo mínimo do pacote");
    assert.equal(p2.convidadosFaturados, 30, "P2: faturados = mínimo");
    assert.equal(p2.minimoAplicado, true, "P2: mínimo aplicado");
    // P3
    const p3 = await fA.preco("COMPLETA", data, turno, 40);
    assert.ok(!("erro" in p3), `P3: preço calculado (${JSON.stringify(p3)})`);
    assert.equal(p3.porConvidado, null, "P3: valor fixo não diz por convidado");
    assert.equal(p3.desconto ? p3.valor < 5200 : p3.valor === 5200, true, "P3: valor da faixa fixa");
    // P4
    const fB = fontesPostgres(ex, { empresaId: B.empresa, ambiente: "staging", hoje, linkContratoProprio: async () => null });
    assert.deepEqual(await fB.preco("P_SALAO_TESTE", data, turno, 40), { erro: "FALHA" }, "P4: o pacote de A não existe para B");
    const p4 = await fB.preco("COMPLETA", data, turno, 40);
    assert.ok(!("erro" in p4) && p4.porConvidado === null, "P4: B lê o próprio pacote fixo");
  } finally {
    await c.query("ROLLBACK").catch(() => {});
    await c.end();
  }
});
