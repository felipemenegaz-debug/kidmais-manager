import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { ambienteAssinatura, carregar, catalogoNativo, cenario, cpfValido, dia, executor, id } from "../../scripts/integracao-importados-test-support.ts";

/**
 * F2 (revisão do coordenador, P1 r1 e r2) no PostgreSQL DESCARTÁVEL: a prévia da revisão do fechamento administrativo
 * roda numa transação REPEATABLE READ READ ONLY aberta ANTES de consultar a sessão (withTransacaoLeitura).
 *  1. Com a transação da prévia ABERTA, outra conexão faz `FOR UPDATE NOWAIT` na empresa, no usuário e na membership.
 *  2. Outra conexão troca `empresa_ativa_id` da sessão e confirma no meio da prévia: as leituras seguintes da prévia
 *     continuam no instantâneo inicial (a sessão ainda aponta a empresa A e a prévia sai LIVRE para A).
 *  3. Escrita (UPDATE) e trava (SELECT ... FOR UPDATE) dentro da transação da prévia falham com 25006.
 * Controle: a prova da criação (provarTenant, com trava) faz o NOWAIT da outra conexão falhar com 55P03.
 *
 * Revisão r2 (P3): o cenário precisa ser CONFIRMADO (duas conexões), então roda num banco EXCLUSIVO `kidmais_019_<n>`
 * copiado do modelo 145 e apagado no `finally` (o mesmo padrão de lib/agenda/documental-ida-saloes.postgres.test.ts;
 * o nome segue a regra que conectarDescartavel aceita). Nada fica no banco descartável compartilhado — nem a
 * configuração de agenda nem as regras de horário que o cenário altera.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const MODELO_145 = "kidmais_v1_modelo_145";
const INICIO_LEITURA = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY";
let admin: Client;

type Admin = typeof import("./services/fechamento-administrativo.service.ts");
type Tenant = typeof import("../saas/provar-tenant.ts");
const endereco = `'11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP'`;

test.before(async () => {
  if (!opt()) return;
  admin = await conectarDescartavel();
});
test.after(async () => {
  if (admin) await encerrarDescartavel(admin);
});

/** Banco exclusivo do teste: criado do modelo 145 e apagado no fim, passe ou falhe. */
async function comBancoExclusivo(corpo: (a: Client, b: Client) => Promise<void>) {
  assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [MODELO_145])).rowCount, 1, "modelo 145 ausente no cluster");
  const nome = `kidmais_019_${process.pid}${Date.now() % 100_000}`;
  await admin.query("SET statement_timeout = 0");
  try { await admin.query(`CREATE DATABASE ${nome} TEMPLATE ${MODELO_145}`); }
  catch (erro) { await admin.query("SET statement_timeout = '30s'"); throw erro; }
  // Revisão r3 (P3): a limpeza vale desde o CREATE bem-sucedido. Cada passo dela (fechar b, fechar a, prazo, DROP) é
  // tentado mesmo que o anterior falhe; se o teste falhou, o erro dele é o que sobe (os da limpeza só vão ao log).
  const falhasDaLimpeza: unknown[] = [];
  const tentar = async (passo: () => Promise<unknown>) => { try { await passo(); } catch (erro) { falhasDaLimpeza.push(erro); } };
  let corpoFalhou = false;
  let a: Client | null = null;
  let b: Client | null = null;
  try {
    await admin.query("SET statement_timeout = '30s'");
    a = await conectarDescartavel({ database: nome, travar: false });
    b = await conectarDescartavel({ database: nome, travar: false });
    await corpo(a, b);
  } catch (erro) {
    corpoFalhou = true;
    throw erro;
  } finally {
    await tentar(async () => { if (b) await encerrarDescartavel(b, false); });
    await tentar(async () => { if (a) await encerrarDescartavel(a, false); });
    await tentar(() => admin.query("SET statement_timeout = 0"));
    await tentar(() => admin.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`));
    await tentar(() => admin.query("SET statement_timeout = '30s'"));
    if (falhasDaLimpeza.length && corpoFalhou) console.error("limpeza do banco exclusivo falhou depois do erro do teste:", falhasDaLimpeza);
    if (falhasDaLimpeza.length && !corpoFalhou) throw falhasDaLimpeza[0];
  }
}

type Ganchos = { antes?: (sql: string) => Promise<void>; depois?: (sql: string, linhas: unknown[]) => Promise<void> };
/**
 * Pool global que entrega a conexão `a` SEM traduzir o início da transação: o comando real de withTransacaoLeitura vai ao banco.
 * Revisão r3 (P2): `a` fica reservada ao cliente de connect(); pool.query (db()) FALHA, para que um auxiliar que consulte fora
 * da transação da prévia não receba o instantâneo dela por engano.
 */
function poolDaPrevia(a: Client, ganchos: Ganchos) {
  const g = globalThis as { __kidmaisPgPool?: unknown };
  const anterior = g.__kidmaisPgPool;
  const enviados: string[] = [];
  g.__kidmaisPgPool = {
    query: async (sql: string) => { throw new Error(`consulta fora da transação da prévia: ${sql.slice(0, 120)}`); },
    connect: async () => ({
      query: async (sql: string, v?: unknown[]) => {
        enviados.push(sql);
        await ganchos.antes?.(sql);
        const r = await a.query(sql, v);
        await ganchos.depois?.(sql, r.rows);
        return r;
      },
      release() {},
    }),
  };
  return { enviados, restaurar: () => { g.__kidmaisPgPool = anterior; } };
}

const SESSAO_DA_AUTENTICACAO = /FROM sessoes_administrativas s JOIN usuarios_administrativos u/;
const SESSAO_DO_TENANT = /AS empresa_ativa_id FROM sessoes_administrativas s\s+WHERE s\.id=/;
const MEMBERSHIPS_DO_TENANT = /FROM memberships m\s+JOIN empresas/;

test("prévia em REPEATABLE READ READ ONLY: sem trava, instantâneo coerente com troca de empresa confirmada no meio, escrita recusada (25006)", { skip: !opt(), timeout: 600_000 }, async () => {
  const restaurarAmbiente = ambienteAssinatura();
  try {
    await comBancoExclusivo(async (a, b) => {
      // Cenário CONFIRMADO no banco exclusivo; a sessão seleciona A e o usuário também é membro ativo de B.
      await a.query("BEGIN");
      const c = await cenario(a, 0);
      const nativo = await catalogoNativo(a, c);
      const cliente = await id(a, `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
        VALUES ('Pessoa Física Sintética', $1, $2::uuid, $3, ${endereco}) RETURNING id`, [cpfValido(), c.empresa, `${randomUUID()}@example.invalid`]);
      const aniversariante = await id(a, `INSERT INTO aniversariantes (cliente_id, nome) VALUES ($1::uuid, 'Aniversariante') RETURNING id`, [cliente]);
      await a.query("UPDATE sessoes_administrativas SET empresa_ativa_id = $1::uuid WHERE usuario_id = $2::uuid", [c.empresa, c.usuario]);
      const empresaB = await id(a, `INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Empresa B', 'PROVISIONAMENTO') RETURNING id`, [`b-${randomUUID().slice(0, 8)}`]);
      await a.query(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [empresaB]);
      const membershipB = await id(a, `INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), 'ADMINISTRATIVO') RETURNING id`, [empresaB, c.usuario]);
      await a.query(`UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid`, [membershipB]);
      await a.query("COMMIT");

      const entrada = {
        pacote: "completa", dataFesta: dia(150), configuracaoId: nativo.turno, horarioInicio: "10:00", horarioFim: "22:00", ajusteHorario: "0",
        statusDisponibilidade: "disponivel", convidadosPagantes: 30, buffetDefinicao: "depois", adicionaisSelecionados: [],
        valorCombinado: "100,00", formaPagamento: "pix_avista", aniversarianteId: aniversariante, idadeAniversariante: 6,
      };
      const contexto = { token: c.token, requestId: randomUUID(), userAgent: null, empresaSolicitada: c.empresa };
      const servico = carregar<Admin>("lib/fechamentos/services/fechamento-administrativo.service.ts");
      const nowait = async (sql: string, valor: string) => (await b.query(`${sql} FOR UPDATE NOWAIT`, [valor])).rows.length;
      const empresaDaSessao = async () => (await b.query<{ e: string }>("SELECT empresa_ativa_id::text AS e FROM sessoes_administrativas WHERE usuario_id = $1::uuid", [c.usuario])).rows[0].e;

      // 1 + 3. Com a transação da prévia aberta (logo depois da prova de tenant): outra conexão trava sem esperar;
      // dentro da transação da prévia, UPDATE e SELECT ... FOR UPDATE são recusados com 25006.
      const travas: number[] = [];
      const recusas: string[] = [];
      const p1 = poolDaPrevia(a, { depois: async (sql) => {
        if (!MEMBERSHIPS_DO_TENANT.test(sql) || travas.length) return;
        travas.push(await nowait("SELECT id FROM empresas WHERE id = $1::uuid", c.empresa));
        travas.push(await nowait("SELECT id FROM usuarios_administrativos WHERE id = $1::uuid", c.usuario));
        travas.push(await nowait("SELECT id FROM memberships WHERE id = $1::uuid", c.membership));
        for (const tentativa of ["UPDATE empresas SET nome = nome WHERE id = $1::uuid", "SELECT id FROM empresas WHERE id = $1::uuid FOR UPDATE"]) {
          await a.query("SAVEPOINT tentativa_escrita");
          try { await a.query(tentativa, [c.empresa]); recusas.push("aceitou"); }
          catch (e) { recusas.push(String((e as { code?: string }).code)); }
          finally { await a.query("ROLLBACK TO SAVEPOINT tentativa_escrita"); }
        }
      } });
      try {
        const previa = await servico.previaFechamentoAdministrativo(cliente, entrada, contexto);
        assert.equal(previa.horario.situacao, "LIVRE", "a prévia percorreu sessão, tenant, pacote, horário e cálculo");
        assert.ok((previa.conta?.totalTabelaCentavos ?? 0) > 0);
      } finally { p1.restaurar(); }
      assert.equal(p1.enviados[0], INICIO_LEITURA, "a transação da prévia abre RR READ ONLY");
      assert.ok(SESSAO_DA_AUTENTICACAO.test(p1.enviados[1]), "a sessão é a PRIMEIRA consulta (o instantâneo nasce nela)");
      assert.equal(p1.enviados.at(-1), "COMMIT");
      assert.deepEqual(travas, [1, 1, 1], "empresa, usuário e membership livres com a prévia aberta");
      assert.deepEqual(recusas, ["25006", "25006"], "UPDATE e FOR UPDATE recusados dentro da transação da prévia");

      // 2. Depois da consulta da sessão, outra conexão troca a empresa ativa para B e CONFIRMA. A prévia segue no
      // instantâneo inicial: a releitura da sessão na prova de tenant ainda vê A e a prévia sai LIVRE para A.
      let trocou = false;
      const vistoPeloTenant: unknown[] = [];
      const p2 = poolDaPrevia(a, { depois: async (sql, linhas) => {
        if (SESSAO_DA_AUTENTICACAO.test(sql) && !trocou) {
          await b.query("UPDATE sessoes_administrativas SET empresa_ativa_id = $1::uuid WHERE usuario_id = $2::uuid", [empresaB, c.usuario]);
          trocou = true;
        }
        if (SESSAO_DO_TENANT.test(sql)) vistoPeloTenant.push(...linhas);
      } });
      try {
        const previa = await servico.previaFechamentoAdministrativo(cliente, entrada, contexto);
        assert.equal(previa.horario.situacao, "LIVRE");
        assert.ok((previa.conta?.totalTabelaCentavos ?? 0) > 0);
      } finally { p2.restaurar(); }
      assert.ok(trocou, "a troca confirmada aconteceu com a prévia em andamento");
      assert.deepEqual(vistoPeloTenant, [{ empresa_ativa_id: c.empresa }], "a releitura da sessão ficou no instantâneo inicial (A)");
      assert.equal(await empresaDaSessao(), empresaB, "fora da prévia, a troca para B está confirmada");

      // Controle: a prova da criação (com trava) segura a empresa até o fim da transação ⇒ a outra conexão recebe 55P03.
      await b.query("UPDATE sessoes_administrativas SET empresa_ativa_id = $1::uuid WHERE usuario_id = $2::uuid", [c.empresa, c.usuario]);
      const tenant = carregar<Tenant>("lib/saas/provar-tenant.ts");
      await a.query("BEGIN");
      try {
        const comprovado = await tenant.provarTenant(executor(a), { usuario_id: c.usuario, papel: "ADMINISTRATIVO" }, c.empresa);
        assert.equal(comprovado.empresaComprovada, c.empresa);
        await assert.rejects(nowait("SELECT id FROM empresas WHERE id = $1::uuid", c.empresa), (e: { code?: string }) => e.code === "55P03");
        // E a prova de leitura, na mesma situação, comprova a mesma empresa e o mesmo papel sem esperar por ninguém.
        await b.query(INICIO_LEITURA);
        try {
          const leitura = await tenant.provarTenantParaLeitura(executor(b), { usuario_id: c.usuario, papel: "ADMINISTRATIVO" }, c.empresa);
          assert.deepEqual(leitura, comprovado);
        } finally { await b.query("ROLLBACK"); }
      } finally {
        await a.query("ROLLBACK");
      }
    });
  } finally {
    restaurarAmbiente();
  }
});
