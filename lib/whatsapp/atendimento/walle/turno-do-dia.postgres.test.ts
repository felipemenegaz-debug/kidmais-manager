import test from "node:test";
import assert from "node:assert/strict";
import type { DbExecutor } from "../../../db/contracts.ts";
import { conectarDescartavel } from "../../../comercial/postgres-descartavel.ts";
import { cod } from "../harness-postgres.ts";
import { entenderPorRegras } from "./entendimento.ts";
import { catalogosWallE, fontesPostgres } from "./fontes-postgres.ts";
import { resolverWallE } from "./resolver.ts";

/**
 * Production 11/12/2026 (Kidmais), revisão Fable r1 (P2-1): "à noite" num domingo anotava a "Noite 3" (19h às 22h), que só
 * existe de segunda a sexta; o domingo tem a noite das 17h às 21h. Esta suíte prova, no schema atual e com dias_semana
 * reais (093), o caminho de ponta a ponta:
 *
 *  T1 o catálogo do Wall-e (catalogosWallE) traz os turnos de TODOS os dias (a origem do defeito);
 *  T2 fontesPostgres.turnosDoDia devolve só os turnos da data (domingo × quarta), com a hora em HH:MM;
 *  T3 resolverWallE com as fontes reais: "à noite" no domingo fica com a noite do domingo; na quarta, com a Noite 3.
 *
 * PostgreSQL descartável, só pelo check:v1:postgres com opt-in. Dados sintéticos; nenhuma rede, nenhum modelo.
 */
const SENHA = `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`;
const hoje = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date());
const somarDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Primeira data a partir de hoje+30 com o dia da semana pedido (0 = domingo). */
const proxima = (dia: number) => { let d = somarDias(hoje, 30); while (new Date(`${d}T12:00:00Z`).getUTCDay() !== dia) d = somarDias(d, 1); return d; };
const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

test("Wall-e: turno pela palavra resolvido contra os turnos DO DIA (dias_semana reais)", { timeout: 300_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") {
    t.skip("opt-in ausente: harness PostgreSQL não executado");
    return;
  }
  const c = await conectarDescartavel();
  const ex = c as unknown as DbExecutor;
  try {
    const id = async (sql: string, v: unknown[]) => (await c.query<{ id: string }>(sql, v)).rows[0].id;
    const e = await id(`INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Buffet sintético (turno do dia)', 'PROVISIONAMENTO') RETURNING id`, [cod("td")]);
    await c.query(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [e]);
    const u = await id(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Harness turno do dia', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id`, [`${cod("u")}@example.test`, SENHA]);
    const m = await id(`INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), 'REPRESENTANTE_AUTORIZADO') RETURNING id`, [e, u]);
    await c.query(`UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid`, [m]);
    const turno = (codigo: string, nome: string, inicio: string, fim: string, ordem: number, dias: number[] | null) => c.query(
      `INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, tolerancia_inicio_minutos, passo_inicio_minutos,
                                        ordem_exibicao, ativo, empresa_id, estabelecimento_id, horario_livre, dias_semana)
       VALUES ($1, $2, $3, $4, 0, 30, $5, true, $6::uuid, NULL, false, $7::smallint[])`, [codigo, nome, inicio, fim, ordem, e, dias]);
    await turno("ALMOCO_TD", "Almoço", "11:00", "15:00", 1, null);
    await turno("NOITE_TD", "Noite", "17:00", "21:00", 2, [6, 7]);
    await turno("NOITE3_TD", "Noite 3", "19:00", "22:00", 3, [1, 2, 3, 4, 5]);
    const domingo = proxima(0), quarta = proxima(3);

    // T1
    const config = { ativo: true, nome: "Buffet sintético", perguntas: [], limites: { respostasPor24h: 20 } };
    const catalogos = await catalogosWallE(ex, e, config, hoje);
    assert.deepEqual(catalogos.turnos.map((x) => x.codigo).sort(), ["ALMOCO_TD", "NOITE3_TD", "NOITE_TD"], "T1: o catálogo tem os turnos de todos os dias");
    // T2
    const fontes = fontesPostgres(ex, { empresaId: e, ambiente: "staging", hoje, linkContratoProprio: async () => null });
    assert.deepEqual(await fontes.turnosDoDia!(domingo, null), [
      { codigo: "ALMOCO_TD", nome: "Almoço", inicio: "11:00", fim: "15:00" }, { codigo: "NOITE_TD", nome: "Noite", inicio: "17:00", fim: "21:00" }], "T2: domingo");
    assert.deepEqual((await fontes.turnosDoDia!(quarta, null)).map((x) => x.codigo), ["ALMOCO_TD", "NOITE3_TD"], "T2: quarta");
    // T3
    const responder = async (data: string) => {
      const texto = `Quero fechar dia ${br(data)} à noite para 40 convidados`;
      return resolverWallE({ texto, entendimento: entenderPorRegras(texto, catalogos, {}), contexto: {}, config, catalogos, agora: new Date().toISOString() }, fontes);
    };
    const noDomingo = await responder(domingo);
    assert.equal(noDomingo.contexto.turno, "NOITE_TD", "T3: a noite do domingo");
    assert.doesNotMatch(noDomingo.saidas.map((s) => s.texto ?? "").join("\n"), /19h às 22h/, "T3: nada da Noite 3 no domingo");
    const naQuarta = await responder(quarta);
    assert.equal(naQuarta.contexto.turno, "NOITE3_TD", "T3: na quarta, a Noite 3");
  } finally {
    await c.end();
  }
});
