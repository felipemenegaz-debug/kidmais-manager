import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import { ambienteAssinatura, carregar, catalogoNativo, cenario, cpfValido, dia, executor, id, poolNaTransacao } from "../../../scripts/integracao-importados-test-support.ts";

/**
 * F3a-1 (chave da intenção na criação do fechamento administrativo) no PostgreSQL DESCARTÁVEL, num banco EXCLUSIVO
 * `kidmais_019_<n>` copiado do modelo 145 e apagado no `finally` (padrão de lib/fechamentos/previa-sem-trava.postgres.test.ts):
 * cada criação confirma de verdade (COMMIT) e a corrida usa duas conexões.
 *  1. Mesma chave e mesmo pedido duas vezes ⇒ um fechamento, uma auditoria FECHAMENTO_CRIADO; a repetição devolve
 *     `reutilizado: true`, mesmo com o horário já ocupado por ele e com um total de tabela visto divergente (nenhum
 *     TOTAL_TABELA_MUDOU: a busca da intenção vem antes da agenda e do preço). O status devolvido é o ATUAL: um pedido
 *     com valor negociado nasce AGUARDANDO_APROVACAO, é aprovado pela revisão comercial e a repetição devolve o novo status.
 *     Sem UPDATE direto: o preço já utilizado é protegido (precos_pacote_calculo_utilizado_trg, 030) e o status segue
 *     fechamentos_status_negociacao_check (007/012).
 *  2. Mesma chave com outro pedido, ou do representante (outro autor) ⇒ 409 INTENCAO_JA_USADA, nada gravado.
 *  3. Duas criações concorrentes com a mesma chave (duas conexões) ⇒ as duas respondem, um fechamento só.
 *  4. Outra empresa com a mesma chave cria o dela (a busca é pelo cliente); sem chave, a auditoria não leva os campos.
 *  5. Criar e gerar o contrato duas vezes (repetição da tela) ⇒ um contrato.
 * Só roda pelo `check:v1:postgres` com KIDMAIS_POSTGRES_DESCARTAVEL (nunca staging/produção nem `kidmais_manager`).
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const MODELO_145 = "kidmais_v1_modelo_145";
let admin: Client;

type Admin = typeof import("./fechamento-administrativo.service.ts");
type Contratos = typeof import("../../contratos/services/contrato.service.ts");
type Revisao = typeof import("./revisao-comercial.service.ts");
const MODELO = {
  titulo: "Contrato F3a-1", contratada: { nome: "Buffet F3a Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 2", representante: "Pessoa Teste" },
  preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste", clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} para {{contratante.nome}}." }],
};

test.before(async () => { if (opt()) admin = await conectarDescartavel(); });
test.after(async () => { if (admin) await encerrarDescartavel(admin); });

/** Banco exclusivo do teste: criado do modelo 145 e apagado no fim, passe ou falhe. */
async function comBancoExclusivo(corpo: (a: Client, b: Client) => Promise<void>) {
  assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [MODELO_145])).rowCount, 1, "modelo 145 ausente no cluster");
  const nome = `kidmais_019_${process.pid}${Date.now() % 100_000}`;
  await admin.query("SET statement_timeout = 0");
  try { await admin.query(`CREATE DATABASE ${nome} TEMPLATE ${MODELO_145}`); }
  catch (erro) { await admin.query("SET statement_timeout = '30s'"); throw erro; }
  const falhas: unknown[] = [];
  const tentar = async (passo: () => Promise<unknown>) => { try { await passo(); } catch (erro) { falhas.push(erro); } };
  let corpoFalhou = false, a: Client | null = null, b: Client | null = null;
  try {
    await admin.query("SET statement_timeout = '30s'");
    a = await conectarDescartavel({ database: nome, travar: false });
    b = await conectarDescartavel({ database: nome, travar: false });
    await corpo(a, b);
  } catch (erro) { corpoFalhou = true; throw erro; }
  finally {
    await tentar(async () => { if (b) await encerrarDescartavel(b, false); });
    await tentar(async () => { if (a) await encerrarDescartavel(a, false); });
    await tentar(() => admin.query("SET statement_timeout = 0"));
    await tentar(() => admin.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`));
    await tentar(() => admin.query("SET statement_timeout = '30s'"));
    if (falhas.length && corpoFalhou) console.error("limpeza do banco exclusivo falhou depois do erro do teste:", falhas);
    if (falhas.length && !corpoFalhou) throw falhas[0];
  }
}
/** Pool global com clientes reais (BEGIN/COMMIT de verdade): cada connect() entrega o próximo da fila, ou `a`. */
function poolReal(a: Client, fila: Client[] = []) {
  const g = globalThis as { __kidmaisPgPool?: unknown };
  const anterior = g.__kidmaisPgPool;
  g.__kidmaisPgPool = {
    query: (sql: string, v?: unknown[]) => a.query(sql, v),
    connect: async () => { const c = fila.shift() ?? a; return { query: (sql: string, v?: unknown[]) => c.query(sql, v), release() {} }; },
  };
  return () => { g.__kidmaisPgPool = anterior; };
}
/** Setup numa transação explícita (serviços em SAVEPOINT), confirmada no fim. */
async function confirmado<T>(a: Client, corpo: () => Promise<T>) {
  await a.query("BEGIN");
  const restaurar = poolNaTransacao(a);
  try { const r = await corpo(); await a.query("COMMIT"); return r; }
  catch (erro) { await a.query("ROLLBACK"); throw erro; }
  finally { restaurar(); }
}
async function recusa(p: Promise<unknown>, codigo: string) {
  await assert.rejects(p, (e: unknown) => {
    const x = e as { code?: string; httpStatus?: number; message?: string };
    assert.equal(x.code, codigo, String(x.message)); assert.equal(x.httpStatus, 409); return true;
  });
}

/** Empresa com catálogo nativo e modelo de contrato; cliente completo com aniversariante. */
async function empresa(a: Client) {
  return confirmado(a, async () => {
    const c = await cenario(a, 0);
    const nativo = await catalogoNativo(a, c);
    await a.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, 1, $2::jsonb, $3, $4::uuid)`,
      [c.empresa, JSON.stringify(MODELO), "f".repeat(64), c.usuario]);
    const cliente = await id(a, `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
       VALUES ('Cliente F3a', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`,
      [cpfValido(), c.empresa, `${randomUUID()}@example.invalid`]);
    const aniversariante = await id(a, `INSERT INTO aniversariantes (cliente_id, nome) VALUES ($1::uuid, 'Aniversariante') RETURNING id`, [cliente]);
    return { c, nativo, cliente, aniversariante };
  });
}
type Empresa = Awaited<ReturnType<typeof empresa>>;
const pedido = (e: Empresa, data: string, extra: Record<string, unknown> = {}) => ({
  pacote: "completa", dataFesta: data, configuracaoId: e.nativo.turno, horarioInicio: "10:00", horarioFim: "22:00", ajusteHorario: "0",
  statusDisponibilidade: "disponivel", convidadosPagantes: 30, buffetDefinicao: "depois", adicionaisSelecionados: [],
  valorCombinado: "100,00", formaPagamento: "pix_avista", aniversarianteId: e.aniversariante, idadeAniversariante: 6, ...extra,
});
const contexto = (e: Empresa, token = e.c.token) => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: e.c.empresa });
const contar = async (a: Client, sql: string, v: unknown[]) => Number((await a.query(sql, v)).rows[0].n);
const fechamentosDo = (a: Client, cliente: string) => contar(a, "SELECT count(*)::int AS n FROM fechamentos WHERE cliente_id = $1::uuid", [cliente]);
const auditoriasDa = (a: Client, chave: string) =>
  contar(a, "SELECT count(*)::int AS n FROM auditoria WHERE acao = 'FECHAMENTO_CRIADO' AND dados_depois->>'chaveIntencao' = $1", [chave]);

test("F3a-1: chave da intenção torna a criação do fechamento administrativo repetível (modelo 145, banco exclusivo, COMMIT real)", { skip: !opt(), timeout: 900_000 }, async () => {
  const restaurarAmbiente = ambienteAssinatura();
  try {
    await comBancoExclusivo(async (a, b) => {
      const restaurarPool = poolReal(a);
      try {
        const adm = carregar<Admin>("lib/fechamentos/services/fechamento-administrativo.service.ts");
        const contratos = carregar<Contratos>("lib/contratos/services/contrato.service.ts");
        const revisao = carregar<Revisao>("lib/fechamentos/services/revisao-comercial.service.ts");
        const e = await empresa(a);

        // 1. Mesma chave e mesmo pedido: um fechamento; a repetição devolve o status atual, sem recalcular agenda e preço.
        // O pedido original fica numa variável: as repetições variam só o que o cenário pede (a data não é recalculada pelo relógio).
        const chave = randomUUID();
        const original = pedido(e, dia(150), { chaveIntencao: chave });
        const r1 = await adm.criarFechamentoAdministrativo(e.cliente, original as never, contexto(e));
        assert.equal(r1.status, "AGUARDANDO_CONTRATO"); assert.equal(r1.reutilizado, undefined);
        const auditoria = (await a.query(`SELECT dados_depois->>'resumoPedido' AS resumo, usuario_id::text AS usuario FROM auditoria
            WHERE acao = 'FECHAMENTO_CRIADO' AND entidade_id = $1::uuid`, [r1.fechamentoId])).rows;
        assert.equal(auditoria.length, 1); assert.match(auditoria[0].resumo, /^[0-9a-f]{64}$/); assert.equal(auditoria[0].usuario, e.c.usuario);
        // Total visto divergente (1 centavo): sem a precedência da intenção, seria 409 TOTAL_TABELA_MUDOU.
        const r2 = await adm.criarFechamentoAdministrativo(e.cliente, { ...original, chaveIntencao: chave.toUpperCase(), totalTabelaVistoCentavos: 1 } as never, contexto(e));
        assert.deepEqual(r2, { fechamentoId: r1.fechamentoId, status: "AGUARDANDO_CONTRATO", clienteId: e.cliente, reutilizado: true });
        assert.equal(await fechamentosDo(a, e.cliente), 1); assert.equal(await auditoriasDa(a, chave), 1);
        await recusa(adm.criarFechamentoAdministrativo(e.cliente, pedido(e, dia(155), { totalTabelaVistoCentavos: 1 }) as never, contexto(e)), "TOTAL_TABELA_MUDOU");
        assert.equal(await fechamentosDo(a, e.cliente), 1, "controle: o total divergente recusa um pedido novo");

        // 2. Mesma chave com outro pedido ou outro autor (representante, que também cria): recusa, nada gravado.
        await recusa(adm.criarFechamentoAdministrativo(e.cliente, { ...original, convidadosPagantes: 31 } as never, contexto(e)), "INTENCAO_JA_USADA");
        await recusa(adm.criarFechamentoAdministrativo(e.cliente, original as never, contexto(e, e.nativo.tokenRepresentante)), "INTENCAO_JA_USADA");
        assert.equal(await fechamentosDo(a, e.cliente), 1); assert.equal(await auditoriasDa(a, chave), 1);

        // 5. Criar e gerar duas vezes (a tela repetindo depois de uma resposta perdida): um contrato.
        const gerar = () => confirmado(a, () => contratos.gerarContrato({ fechamentoId: r1.fechamentoId } as never,
          { usuarioId: e.c.usuario, origem: "SISTEMA", executor: executor(a) }) as Promise<{ contrato: { id: string } }>);
        const g1 = await gerar(), g2 = await gerar();
        assert.equal(g2.contrato.id, g1.contrato.id);
        assert.equal(await contar(a, "SELECT count(*)::int AS n FROM contratos WHERE fechamento_id = $1::uuid", [r1.fechamentoId]), 1);
        // O status devolvido na repetição é o de agora, não o da criação: valor negociado ⇒ AGUARDANDO_APROVACAO; aprovado
        // pela revisão comercial (transição válida) ⇒ a repetição da mesma intenção devolve AGUARDANDO_CONTRATO.
        const aprovar = randomUUID();
        const negociado = pedido(e, dia(154), { valorCombinado: "90,00", chaveIntencao: aprovar });
        const n1 = await adm.criarFechamentoAdministrativo(e.cliente, negociado as never, contexto(e));
        assert.equal(n1.status, "AGUARDANDO_APROVACAO");
        const pendente = (await a.query(`SELECT id::text AS id FROM aprovacoes_negociacao WHERE fechamento_id = $1::uuid AND status = 'PENDENTE'`, [n1.fechamentoId])).rows[0].id;
        await confirmado(a, () => revisao.revisarComercial(n1.fechamentoId, e.c.empresa, { solicitacaoId: pendente, decisao: "APROVAR", valorBaseAprovado: "90.00", motivo: "Aprovado" },
          { usuarioId: e.c.usuario, origem: "FECHAMENTO_ADMIN" }, executor(a)));
        const n2 = await adm.criarFechamentoAdministrativo(e.cliente, negociado as never, contexto(e));
        assert.deepEqual(n2, { fechamentoId: n1.fechamentoId, status: "AGUARDANDO_CONTRATO", clienteId: e.cliente, reutilizado: true });
        assert.equal(await fechamentosDo(a, e.cliente), 2); assert.equal(await auditoriasDa(a, aprovar), 1);

        // 3. Corrida: duas conexões, mesma chave nova ⇒ as duas respondem (a segunda espera a trava do cliente e acha a auditoria).
        const corrida = randomUUID();
        const pedidoCorrida = pedido(e, dia(152), { chaveIntencao: corrida });
        const restaurarCorrida = poolReal(a, [a, b]);
        const resultados = await Promise.allSettled([0, 1].map(() => adm.criarFechamentoAdministrativo(e.cliente, pedidoCorrida as never, contexto(e))));
        restaurarCorrida();
        assert.deepEqual(resultados.map((s) => s.status), ["fulfilled", "fulfilled"], JSON.stringify(resultados.map((s) => s.status === "rejected" ? String(s.reason) : "ok")));
        const ok = resultados.map((s) => (s as PromiseFulfilledResult<Awaited<ReturnType<Admin["criarFechamentoAdministrativo"]>>>).value);
        assert.equal(ok.filter((r) => r.reutilizado).length, 1); assert.equal(ok[0].fechamentoId, ok[1].fechamentoId);
        assert.equal(await auditoriasDa(a, corrida), 1); assert.equal(await fechamentosDo(a, e.cliente), 3);

        // 4. Outra empresa, mesma chave: cria o dela. Sem chave: a auditoria não leva chaveIntencao nem resumoPedido.
        const f = await empresa(a);
        const outra = await adm.criarFechamentoAdministrativo(f.cliente, pedido(f, dia(150), { chaveIntencao: chave }) as never, contexto(f));
        assert.equal(outra.reutilizado, undefined); assert.notEqual(outra.fechamentoId, r1.fechamentoId); assert.equal(await auditoriasDa(a, chave), 2);
        const semChave = await adm.criarFechamentoAdministrativo(f.cliente, pedido(f, dia(153)) as never, contexto(f));
        const dados = (await a.query(`SELECT dados_depois FROM auditoria WHERE acao = 'FECHAMENTO_CRIADO' AND entidade_id = $1::uuid`, [semChave.fechamentoId])).rows[0].dados_depois;
        assert.equal("chaveIntencao" in dados, false); assert.equal("resumoPedido" in dados, false);
      } finally { restaurarPool(); }
    });
  } finally { restaurarAmbiente(); }
});
