import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { travarConfiguracaoAgenda } from "../agenda/trava-configuracao.ts";
import { carregarComBanco, cliente, cod, comercial, contratoAssinado, empresa, executor, fechamento, vincular, SENHA_FALSA } from "../marketing/harness-postgres.ts";

/**
 * Cliente recorrente (subfatia 3a, 12/12/2026) no PostgreSQL DESCARTÁVEL. Dados 100% sintéticos (telefones 5511955551xxx,
 * e-mails @recorrente.test). Só leitura: a contagem não grava nada.
 *   - contrato assinado conta; negociação sem contrato e contrato cancelado não contam;
 *   - cadastro mesclado soma no principal, e ler pelo mesclado dá o mesmo número;
 *   - outra empresa não alcança; a negociação de outra empresa devolve null;
 *   - "exceto" tira a própria negociação; importação de contrato antigo (IMPORTADA, não integrada) conta.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";

type Festas = {
  contarFestasContratadas(tx: unknown, e: string, ids: string[], exceto?: string | null): Promise<Map<string, number>>;
  outrasFestasDoClienteDaNegociacao(tx: unknown, e: string, f: string): Promise<number | null>;
};

async function id(c: Client, sql: string, params: unknown[]) {
  return (await c.query<{ id: string }>(sql, params)).rows[0].id;
}

/** Importação de contrato antigo concluída (IMPORTADA) para o cliente, sem integração em contrato_importacoes. */
async function importada(c: Client, empresaId: string, usuario: string, clienteId: string) {
  const pdf = Buffer.from(`%PDF-1.4\n% ${randomUUID()}\n%%EOF\n`);
  const doc = await id(c, `INSERT INTO ia_documentos (empresa_id, tipo, status, enviado_por) VALUES ($1::uuid, 'CONTRATO_HISTORICO', 'RECEBIDO', $2::uuid) RETURNING id::text AS id`, [empresaId, usuario]);
  const orig = await id(c, `INSERT INTO ia_documento_originais (documento_id, empresa_id, versao, nome_original, content_type, tamanho_bytes, sha256, conteudo, enviado_por)
     VALUES ($1::uuid, $2::uuid, 1, 'Contrato sintético.pdf', 'application/pdf', $3, encode(sha256($4), 'hex'), $4, $5::uuid) RETURNING id::text AS id`, [doc, empresaId, pdf.length, pdf, usuario]);
  const extr = await id(c, `INSERT INTO ia_extracoes (documento_id, empresa_id, original_id, metodo, schema_versao, status, resultado, correlation_id, iniciado_em, concluido_em)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'TEXTO_NATIVO', 1, 'SUCESSO', '{"cliente":{"nome":"Sintético"}}'::jsonb, 'rec3a', now(), now()) RETURNING id::text AS id`, [doc, empresaId, orig]);
  await c.query(`UPDATE ia_documentos SET status = 'EXTRAIDO' WHERE id = $1::uuid`, [doc]);
  const imp = await id(c, `INSERT INTO ia_importacoes (documento_id, empresa_id, extracao_id, status, versao, dados, criado_por)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'EM_REVISAO', 1, '{"cliente":{"nome":"Sintético"}}'::jsonb, $4::uuid) RETURNING id::text AS id`, [doc, empresaId, extr, usuario]);
  await c.query(`UPDATE ia_importacoes SET status = 'IMPORTADA', versao = versao + 1, cliente_id = $2::uuid, resultado = $3::jsonb WHERE id = $1::uuid`,
    [imp, clienteId, JSON.stringify({ clienteId, clienteAcao: "VINCULAR", contratoHistorico: {}, pendencias: [], importadoEm: new Date().toISOString(), importadoPor: usuario })]);
}

test("3a: festas contratadas pelas consultas reais — assinado, cancelado, mescla, outra empresa, exceção e importada", { timeout: 120_000 }, async (t) => {
  if (!opt()) { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c = await conectarDescartavel();
  try {
    const festas = carregarComBanco("lib/clientes/festas-contratadas.ts", c, () => null) as unknown as Festas;
    const tx = executor(c);
    await c.query("BEGIN");
    const A = await empresa(c, "Recorrente A sintética"), B = await empresa(c, "Recorrente B sintética");
    const base = await comercial(c, A);
    await travarConfiguracaoAgenda(tx, A, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const lia = await cliente(c, A, "Lia Sintética", "11955551001", "lia@recorrente.test");
    const f1 = await fechamento(c, A, base, lia, { data: "2025-04-12", status: "CONFIRMADO" });
    await contratoAssinado(c, f1, 4500, null);
    // Negociação em andamento (sem contrato assinado): não conta.
    const aberta = await fechamento(c, A, base, lia, { data: "2026-04-11" });
    assert.equal((await festas.contarFestasContratadas(tx, A, [lia])).get(lia), 1);
    assert.equal(await festas.outrasFestasDoClienteDaNegociacao(tx, A, aberta), 1, "a negociação nova vê a festa anterior");
    assert.equal(await festas.outrasFestasDoClienteDaNegociacao(tx, A, f1), 0, "a própria festa fica fora");

    // Cadastro antigo com festa assinada, mesclado na Lia: soma no principal; ler pelo mesclado dá o mesmo.
    const antigo = await cliente(c, A, "Lia cadastro antigo", "11955551002", null);
    const f2 = await fechamento(c, A, base, antigo, { data: "2024-04-13", status: "CONFIRMADO" });
    await contratoAssinado(c, f2, 4500, null);
    await c.query("UPDATE clientes SET status = 'MESCLADO', cliente_principal_id = $2::uuid, mesclado_em = now() WHERE id = $1::uuid", [antigo, lia]);
    const m = await festas.contarFestasContratadas(tx, A, [lia, antigo]);
    assert.deepEqual([m.get(lia), m.get(antigo)], [2, 2]);
    assert.equal((await festas.contarFestasContratadas(tx, A, [lia], f1)).get(lia), 1, "exceto tira só a negociação indicada");

    // Contrato cancelado depois de assinado: deixa de contar.
    await c.query("UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE fechamento_id = $1::uuid", [f2]);
    assert.equal((await festas.contarFestasContratadas(tx, A, [lia])).get(lia), 1);

    // r2 Astra P2: cadeia de mescla. Ana (1 festa) mesclada em Bia; Bia depois mesclada em Lia. Pelos três ids, o mesmo total.
    const ana = await cliente(c, A, "Ana cadeia", "11955551003", null);
    const bia = await cliente(c, A, "Bia cadeia", "11955551004", null);
    const fa = await fechamento(c, A, base, ana, { data: "2023-04-15", status: "CONFIRMADO" });
    await contratoAssinado(c, fa, 4500, null);
    await c.query("UPDATE clientes SET status = 'MESCLADO', cliente_principal_id = $2::uuid, mesclado_em = now() WHERE id = $1::uuid", [ana, bia]);
    await c.query("UPDATE clientes SET status = 'MESCLADO', cliente_principal_id = $2::uuid, mesclado_em = now() WHERE id = $1::uuid", [bia, lia]);
    const cadeia = await festas.contarFestasContratadas(tx, A, [lia, bia, ana]);
    assert.deepEqual([cadeia.get(lia), cadeia.get(bia), cadeia.get(ana)], [2, 2, 2], "Lia 1 + Ana 1 (via Bia)");
    // Ciclo (dado corrompido, Lia → Ana → Bia → Lia): o caminho visitado encerra a recursão sem erro. As guardas do banco
    // recusam o ciclo; simula sem os gatilhos, só aqui. r3 Astra P3: preparo sem condição (falha reprova).
    await c.query("SAVEPOINT ciclo");
    await c.query("SET LOCAL session_replication_role = replica");
    await c.query("UPDATE clientes SET status = 'MESCLADO', cliente_principal_id = $2::uuid, mesclado_em = now() WHERE id = $1::uuid", [lia, ana]);
    await c.query("SET LOCAL session_replication_role = origin");
    const noCiclo = await festas.contarFestasContratadas(tx, A, [lia, ana]);
    assert.equal(noCiclo.get(lia), 2, "no ciclo, Lia 1 + Ana 1, sem repetir");
    assert.equal(noCiclo.get(ana), 2);
    await c.query("ROLLBACK TO SAVEPOINT ciclo");

    // r3 Astra P2: cadeia longa (22 cadastros, 21 vínculos) sem limite de profundidade; festa só nas duas pontas.
    const elos: string[] = [];
    for (let i = 0; i < 22; i += 1) elos.push(await cliente(c, A, "Elo " + i, null, null));
    const fPonta = await fechamento(c, A, base, elos[0], { data: "2021-04-17", status: "CONFIRMADO" });
    await contratoAssinado(c, fPonta, 4500, null);
    const fFinal = await fechamento(c, A, base, elos[21], { data: "2021-05-15", status: "CONFIRMADO" });
    await contratoAssinado(c, fFinal, 4500, null);
    for (let i = 0; i < 21; i += 1) {
      await c.query("UPDATE clientes SET status = 'MESCLADO', cliente_principal_id = $2::uuid, mesclado_em = now() WHERE id = $1::uuid", [elos[i], elos[i + 1]]);
    }
    const longa = await festas.contarFestasContratadas(tx, A, [elos[0], elos[21]]);
    assert.deepEqual([longa.get(elos[0]), longa.get(elos[21])], [2, 2], "as duas pontas somam as duas festas");

    // r2 Astra P2: fechamento histórico sem empresa comprovada (054) com contrato assinado não conta para o cliente de A.
    const semEmpresa = await fechamento(c, A, base, lia, { data: "2022-04-16", status: "CONFIRMADO" });
    await contratoAssinado(c, semEmpresa, 4500, null);
    await c.query("SAVEPOINT historico");
    // O gatilho da 054 recusa empresa nula em linha nova; o histórico anterior a ela existe. Simula sem os gatilhos, só aqui.
    await c.query("SET LOCAL session_replication_role = replica");
    await c.query("UPDATE fechamentos SET empresa_id = NULL WHERE id = $1::uuid", [semEmpresa]);
    await c.query("SET LOCAL session_replication_role = origin");
    assert.equal((await festas.contarFestasContratadas(tx, A, [lia])).get(lia), 2, "o histórico sem empresa fica fora");
    await c.query("ROLLBACK TO SAVEPOINT historico");
    await c.query("UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE fechamento_id = $1::uuid", [semEmpresa]);

    // Outra empresa: o cliente de A não é contado em B, e a negociação de A lida por B é null.
    assert.equal((await festas.contarFestasContratadas(tx, B, [lia])).get(lia) ?? 0, 0);
    assert.equal(await festas.outrasFestasDoClienteDaNegociacao(tx, B, aberta), null);

    // Contrato antigo importado (IMPORTADA, não integrado): conta como festa.
    const usuario = await id(c, `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Pessoa sintética', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`,
      [`${cod("u")}@recorrente.test`, SENHA_FALSA]);
    await vincular(c, A, usuario, "REPRESENTANTE_AUTORIZADO");
    await importada(c, A, usuario, lia);
    assert.equal((await festas.contarFestasContratadas(tx, A, [lia])).get(lia), 3, "Lia 1 + Ana 1 (cadeia) + importada 1");
    assert.equal(await festas.outrasFestasDoClienteDaNegociacao(tx, A, aberta), 3);
    await c.query("ROLLBACK");
  } finally {
    await encerrarDescartavel(c);
  }
});
