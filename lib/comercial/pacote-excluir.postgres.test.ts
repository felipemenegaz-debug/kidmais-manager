import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import { pacoteDaEmpresa, pacotesDaEmpresa } from "../contratos/integracao-importados/repositorio.ts";
import { salvarPacoteComercial } from "./pacote-comercial.ts";
import { gravarPrecoAdicional, lerPrecosCorrentes, publicarTabelaSucessora, substituirPrecosAdicionalNaTabela } from "./pacote-precos.ts";
import { alterarSituacaoPacoteAdmin, duplicarPacoteAdmin, consultarPacoteAdmin, excluirPacoteArquivadoAdmin, historicoPacoteAdmin, listarPacotesAdmin } from "./pacotes-admin.ts";
import { consultarQuadroTabelaAdmin, incluirPrecoPacoteAdmin, simularTabelaPublicada, substituirEscopoTabelaAdmin } from "./tabelas-preco-admin.ts";
import { conectarDescartavel, encerrarDescartavel } from "./postgres-descartavel.ts";

/**
 * D-EX-1 (Felipe, 29/12/2026) no PostgreSQL DESCARTÁVEL: excluir pacote arquivado que nunca foi usado.
 *  E1 com preço publicado: some das telas, a configuração sai e o preço publicado fica;
 *  E2 a próxima tabela de preços não leva o pacote excluído, mesmo com o preço dele já inválido;
 *  E3 usado em fechamento: recusa e nada muda;
 *  E4 sem preço publicado: a linha é apagada, mesmo com item específico;
 *  E5 revisão sem uso de um pacote usado: some, e a revisão da festa fica;
 *  E7 aba antiga gravando ao mesmo tempo que a exclusão: em qualquer ordem, o rascunho termina sem o pacote;
 *  E6 só havia pacote excluído com preço: o adicional pede o preço de um pacote, e o pacote novo publica normalmente.
 * Dados sintéticos; nenhuma rede.
 */
const SENHA = `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`;
const cod = (p: string) => `${p}${randomBytes(4).toString("hex")}`;
const pular = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel";
let client: Client;
let tx: DbExecutor;
let turno: string;

type Dono = { empresa: string; usuario: string };

async function emTransacao<T>(fn: () => Promise<T>) {
  await client.query("BEGIN");
  try { const r = await fn(); await client.query("COMMIT"); return r; } catch (erro) { await client.query("ROLLBACK"); throw erro; }
}
const id = async (sql: string, v: unknown[]) => (await client.query<{ id: string }>(sql, v)).rows[0].id;
const n = async (sql: string, v: unknown[]) => Number((await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, v)).rows[0].n);

async function novoDono(): Promise<Dono> {
  const e = await id(`INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Buffet exclusão', 'PROVISIONAMENTO') RETURNING id::text AS id`, [cod("excl")]);
  await client.query(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [e]);
  const u = await id(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Harness exclusão', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`, [`${cod("u")}@example.test`, SENHA]);
  const m = await id(`INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), 'REPRESENTANTE_AUTORIZADO') RETURNING id::text AS id`, [e, u]);
  await client.query(`UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid`, [m]);
  return { empresa: e, usuario: u };
}
const ctx = (d: Dono) => ({ empresaId: d.empresa, usuarioId: d.usuario, requestId: randomUUID(), motivo: "Teste de exclusão" });

async function salvar(d: Dono, nome: string, valor: string | null, pacoteId?: string) {
  return (await emTransacao(() => salvarPacoteComercial(tx, {
    id: pacoteId, nome, descricao: "Pacote do teste de exclusão", duracaoMinutos: 240, convidadosMinimos: 30, convidadosMaximos: 80,
    disponibilidade: [{ dia: 5, horarioId: turno }], faixas: valor ? [{ convidadosMin: 30, convidadosMax: 80, valor }] : [], categorias: [],
  }, ctx(d)))).pacote.id;
}
const arquivar = (d: Dono, p: string) => emTransacao(() => alterarSituacaoPacoteAdmin(tx, p, "arquivar", ctx(d)));
const excluir = (d: Dono, p: string) => emTransacao(() => excluirPacoteArquivadoAdmin(tx, p, ctx(d)));
const recusa = (fn: () => Promise<unknown>, code: string) => assert.rejects(fn, (e: { code?: string }) => e.code === code);
const naTela = async (d: Dono) => (await listarPacotesAdmin(tx, d.empresa)).map((p) => p.id);
const comPreco = async (d: Dono) => new Set((await lerPrecosCorrentes(tx, d.empresa)).pacotes.map((p) => p.pacoteId));
const precosDe = (p: string) => n("precos_pacote WHERE pacote_id = $1::uuid", [p]);

async function usar(d: Dono, p: string) {
  const preco = (await client.query<{ id: string; tabela: string; valor: string }>(
    `SELECT id::text AS id, tabela_preco_id::text AS tabela, valor::text AS valor FROM precos_pacote WHERE pacote_id = $1::uuid AND ativo LIMIT 1`, [p])).rows[0];
  await client.query(
    `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
       categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, desconto_percentual, valor_desconto_pacote,
       valor_pacote_aplicado, valor_adicionais, valor_tabela, status, origem_fechamento)
     VALUES (CURRENT_DATE + 40, TIME '10:00', TIME '14:00', $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'PADRAO', 'PADRAO', 40, 40, $6, 0, 0, $6, 0, $6,
             'RASCUNHO', 'ATENDIMENTO_KIDMAIS')`,
    [turno, d.empresa, p, preco.tabela, preco.id, preco.valor]);
}

test.before(async () => {
  if (pular()) return;
  client = await conectarDescartavel();
  tx = { async query<Row extends object>(text: string, values?: readonly unknown[]) {
    const r = await client.query(text, values as unknown[]);
    return { rows: r.rows as Row[], rowCount: r.rowCount };
  } };
  turno = await id(`SELECT id::text AS id FROM configuracao_agenda WHERE codigo = $1 AND ativo`, ["TURNO_1"]);
});
test.after(async () => { if (client) await encerrarDescartavel(client); });

const prova = (nome: string, fn: () => Promise<void>) => test(nome, { timeout: 300_000 }, async (t) => {
  if (pular()) { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  await fn();
});

prova("E1/E2: com preço publicado some das telas, guarda o preço e não volta na próxima tabela", async () => {
  const d = await novoDono();
  const fica = await salvar(d, "Festa que fica", "4500.00");
  const erro = await salvar(d, "Aluguel criado com erro", "1000.00");
  await recusa(() => excluir(d, erro), "NAO_ARQUIVADO");
  await arquivar(d, erro);
  assert.ok((await naTela(d)).includes(erro), "arquivado ainda aparece");
  const guardados = await precosDe(erro);
  assert.ok(guardados > 0);
  const outra = await novoDono();
  await recusa(() => excluir(outra, erro), "NAO_ENCONTRADO");

  await excluir(d, erro);
  assert.deepEqual(await naTela(d), [fica]);
  assert.equal(await precosDe(erro), guardados, "o preço publicado fica guardado");
  assert.equal(await n("regras_disponibilidade_pacote WHERE pacote_id = $1::uuid", [erro]), 0, "a configuração sai");
  assert.deepEqual([...await comPreco(d)], [fica]);
  assert.deepEqual((await pacotesDaEmpresa(tx, d.empresa)).map((p) => p.id), [fica], "some da conferência de contrato importado");
  assert.equal(await pacoteDaEmpresa(tx, d.empresa, erro), null);
  assert.equal((await pacoteDaEmpresa(tx, d.empresa, fica))?.id, fica);
  assert.equal(await n("auditoria WHERE acao = 'PACOTE_EXCLUIDO' AND entidade_id::text = $1", [erro]), 1);
  // Uma aba antiga não traz o pacote de volta.
  await recusa(() => excluir(d, erro), "NAO_ENCONTRADO");
  for (const s of ["ativar", "arquivar"] as const) await recusa(() => emTransacao(() => alterarSituacaoPacoteAdmin(tx, erro, s, ctx(d))), "NAO_ENCONTRADO");
  await recusa(() => emTransacao(() => duplicarPacoteAdmin(tx, erro, undefined, ctx(d))), "NAO_ENCONTRADO");

  // A API de tabelas de preço também não mostra, não simula e não recebe de volta o pacote excluído.
  const hoje = (await client.query<{ d: string }>("SELECT CURRENT_DATE::text AS d")).rows[0].d;
  const simular = (pacoteId: string, categoriaHorario: string) => simularTabelaPublicada(tx, { empresaId: d.empresa, data: hoje, pacoteId, convidados: 40, categoriaHorario, sobConsulta: false });
  const { tabelaId } = await lerPrecosCorrentes(tx, d.empresa);
  assert.ok(await n("precos_pacote WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid", [tabelaId, erro]) > 0, "a tabela de hoje ainda guarda o preço dele");
  assert.equal((await simular(fica, "GERAL")).tipo, "PRECO");
  assert.equal((await simular(erro, "GERAL")).tipo, "AUSENTE");
  const quadro = JSON.stringify((await consultarQuadroTabelaAdmin(tx, d.empresa, tabelaId)).quadro);
  assert.ok(quadro.includes("Festa que fica") && !quadro.includes("Aluguel criado com erro"));
  const rascunho = await id(`INSERT INTO tabelas_preco (empresa_id, codigo, nome, vigencia_inicio, ativa) VALUES ($1::uuid, $2, 'Rascunho', CURRENT_DATE + 30, false) RETURNING id::text AS id`, [d.empresa, cod("T").toUpperCase()]);
  await recusa(() => emTransacao(() => incluirPrecoPacoteAdmin(tx, { empresaId: d.empresa, tabelaId: rascunho, pacoteId: erro, convidadosMin: 30, convidadosMax: 80, tipoCalculo: "FIXO", valor: "1000.00", categoriaHorario: "GERAL" } as never)), "NAO_ENCONTRADO");
  await recusa(() => emTransacao(() => substituirEscopoTabelaAdmin(tx, { empresaId: d.empresa, tabelaId: rascunho, combinacoes: [{ pacoteId: erro, categoriaHorario: "GERAL", coberturaContinua: true, limiteMin: 30, limiteMax: 80, faixas: [{ min: 30, max: 80 }] }] } as never)), "NAO_ENCONTRADO");
  assert.equal(await n("precos_pacote WHERE tabela_preco_id = $1::uuid", [rascunho]), 0);
  assert.equal(await n("tabela_preco_escopos WHERE tabela_preco_id = $1::uuid", [rascunho]), 0);

  // E2: o limite do pacote excluído já não combina com o preço dele. Copiado, travaria a publicação da empresa inteira.
  await client.query(`UPDATE pacotes SET convidados_maximos = 50 WHERE id = $1::uuid`, [erro]);
  const pendencias = await client.query<{ detalhe: string }>(`SELECT detalhe FROM kidmais_047_lacunas_escopo($1::uuid)`, [tabelaId]);
  const codigo = (await client.query<{ codigo: string }>(`SELECT codigo FROM pacotes WHERE id = $1::uuid`, [erro])).rows[0].codigo;
  assert.ok(pendencias.rows.length > 0 && pendencias.rows.every((l) => l.detalhe.startsWith(codigo)), "o banco ainda acusa o pacote excluído");
  const depois = (await consultarQuadroTabelaAdmin(tx, d.empresa, tabelaId)).quadro!;
  assert.deepEqual([depois.lacunas, depois.completo], [[], true]);
  assert.ok(!JSON.stringify(depois).includes(codigo), "nem o código aparece");
  await client.query(`UPDATE pacotes SET convidados_maximos = 50 WHERE id = $1::uuid`, [fica]);
  const doVisivel = (await consultarQuadroTabelaAdmin(tx, d.empresa, tabelaId)).quadro!;
  assert.ok(doVisivel.lacunas.length > 0 && !doVisivel.completo && !JSON.stringify(doVisivel).includes(codigo), "a pendência do pacote visível continua");
  await client.query(`UPDATE pacotes SET convidados_maximos = 80 WHERE id = $1::uuid`, [fica]);
  await salvar(d, "Festa que fica", "4700.00", fica);
  const corrente = (await lerPrecosCorrentes(tx, d.empresa)).tabelaId;
  assert.equal(await n("precos_pacote WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid", [corrente, erro]), 0);
  assert.equal(await n("tabela_preco_escopos WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid", [corrente, erro]), 0);
  assert.ok(await n("precos_pacote WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid", [corrente, fica]) > 0);
  assert.equal(await precosDe(erro), guardados, "a tabela antiga continua como estava");
});

prova("E3: usado em fechamento recusa e nada muda", async () => {
  const d = await novoDono();
  const p = await salvar(d, "Festa usada", "4500.00");
  await usar(d, p);
  await arquivar(d, p);
  await recusa(() => excluir(d, p), "EM_USO");
  assert.deepEqual(await naTela(d), [p]);
  assert.equal(await n("regras_disponibilidade_pacote WHERE pacote_id = $1::uuid", [p]), 1);
});

prova("E4: sem preço publicado a linha é apagada, mesmo com item específico", async () => {
  const d = await novoDono();
  const p = await salvar(d, "Festa sem preço", null);
  const item = await id(`INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($1::uuid, NULL, $2, 'Bolo') RETURNING id::text AS id`, [d.empresa, cod("I").toUpperCase()]);
  await client.query(`INSERT INTO pacote_itens_especificos (pacote_id, item_id) VALUES ($1::uuid, $2::uuid)`, [p, item]);
  await arquivar(d, p);
  await excluir(d, p);
  assert.equal(await n("pacotes WHERE id = $1::uuid", [p]), 0);
});

prova("E5: revisão sem uso de um pacote usado some, e a revisão da festa fica", async () => {
  const d = await novoDono();
  const antiga = await salvar(d, "Festa revista", "4500.00");
  await usar(d, antiga);
  const nova = await salvar(d, "Festa revista", "4800.00", antiga);
  assert.notEqual(nova, antiga);
  assert.ok((await comPreco(d)).has(nova), "a revisão nova publica o próprio preço enquanto nasce");
  await arquivar(d, nova);
  await excluir(d, nova);
  assert.deepEqual(await naTela(d), []);
  assert.equal(await n("fechamentos WHERE pacote_id = $1::uuid", [antiga]), 1);
  assert.ok(await precosDe(antiga) > 0);
  assert.deepEqual((await historicoPacoteAdmin(tx, d.empresa, antiga)).map((p) => p.id), [antiga], "o histórico não mostra a excluída");
  assert.deepEqual((await pacotesDaEmpresa(tx, d.empresa)).map((p) => p.id), [antiga]);

  // Sucessora apagada de verdade (sem preço publicado): a revisão usada não passa por excluída.
  await client.query(`UPDATE pacotes SET revisao_anterior_id = NULL WHERE id = $1::uuid`, [nova]);
  assert.equal((await consultarPacoteAdmin(tx, d.empresa, antiga))?.id, antiga);
  assert.equal((await pacoteDaEmpresa(tx, d.empresa, antiga))?.id, antiga);
});

prova("E6: só havia pacote excluído com preço: adicional pede um pacote, e o pacote novo publica", async () => {
  const d = await novoDono();
  const p = await salvar(d, "Único", "1000.00");
  const adicional = await id(`INSERT INTO adicionais (empresa_id, codigo, nome, categoria, categoria_id, unidade_cobranca, ordem_exibicao)
    SELECT $1::uuid, $2, 'Balão', c.codigo, c.id, 'UNIDADE', 1 FROM adicional_categorias c WHERE c.ativo ORDER BY c.codigo LIMIT 1 RETURNING id::text AS id`, [d.empresa, cod("A").toUpperCase()]);
  await arquivar(d, p);
  await excluir(d, p);
  await recusa(() => emTransacao(() => gravarPrecoAdicional(tx, d.empresa, adicional, "50.00", ctx(d))), "TABELA_NAO_PUBLICADA");
  await recusa(() => emTransacao(() => publicarTabelaSucessora(tx, d.empresa, ctx(d), async (tabelaId) => {
    await substituirPrecosAdicionalNaTabela(tx, tabelaId, adicional, [{ min: 1, max: 50, valor: 50 }, { min: 51, max: null, valor: 40 }]);
    return {};
  })), "TABELA_NAO_PUBLICADA");
  const novo = await salvar(d, "Outro", "2000.00");
  assert.deepEqual([...await comPreco(d)], [novo]);
  assert.deepEqual(await emTransacao(() => gravarPrecoAdicional(tx, d.empresa, adicional, "50.00", ctx(d))), { aplicado: true });
});

prova("E7: aba antiga gravando ao mesmo tempo que a exclusão não deixa o pacote no rascunho", async () => {
  const outro = await conectarDescartavel({ travar: false });
  const txOutro = { query: (text: string, v?: readonly unknown[]) => outro.query(text, v as unknown[]) } as unknown as DbExecutor;
  const pid = async (c: Client) => (await c.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  const [pidCliente, pidOutro] = [await pid(client), await pid(outro)];
  /** Espera a conexão `presa` ficar bloqueada pela outra. */
  const esperarTrava = async (livre: Client, presa: number) => {
    for (let i = 0; i < 200; i += 1) {
      if ((await livre.query<{ n: number }>("SELECT cardinality(pg_blocking_pids($1)) AS n", [presa])).rows[0].n > 0) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.fail("a segunda transação não esperou a primeira");
  };
  try {
    for (const modo of ["preco", "escopo"] as const) for (const primeiro of ["gravacao", "exclusao"] as const) {
      const d = await novoDono();
      const p = await salvar(d, "Criado com erro", "1000.00");
      await arquivar(d, p);
      const rascunho = await id(`INSERT INTO tabelas_preco (empresa_id, codigo, nome, vigencia_inicio, ativa) VALUES ($1::uuid, $2, 'Rascunho', CURRENT_DATE + 30, false) RETURNING id::text AS id`, [d.empresa, cod("T").toUpperCase()]);
      const gravar = () => modo === "preco"
        ? incluirPrecoPacoteAdmin(txOutro, { empresaId: d.empresa, tabelaId: rascunho, pacoteId: p, convidadosMin: 30, convidadosMax: 80, tipoCalculo: "FIXO", valor: "1000.00", categoriaHorario: "GERAL" })
        : substituirEscopoTabelaAdmin(txOutro, { empresaId: d.empresa, tabelaId: rascunho, combinacoes: [{ pacoteId: p, categoriaHorario: "GERAL", coberturaContinua: true, limiteConvidadosMin: 30, limiteConvidadosMax: 80, faixas: [{ convidadosMin: 30, convidadosMax: 80 }] }] });
      await outro.query("BEGIN");
      if (primeiro === "gravacao") {
        await gravar();
        const exclusao = excluir(d, p);
        exclusao.catch(() => {});
        await esperarTrava(outro, pidCliente);
        await outro.query("COMMIT");
        await exclusao;
      } else {
        await client.query("BEGIN");
        await excluirPacoteArquivadoAdmin(tx, p, ctx(d));
        const gravacao = Promise.resolve(gravar());
        gravacao.catch(() => {});
        await esperarTrava(client, pidOutro);
        await client.query("COMMIT");
        await recusa(() => gravacao, "NAO_ENCONTRADO");
        await outro.query("ROLLBACK");
      }
      assert.equal(await n("precos_pacote WHERE tabela_preco_id = $1::uuid", [rascunho]), 0, `${modo}, ${primeiro} primeiro`);
      assert.equal(await n("tabela_preco_escopos WHERE tabela_preco_id = $1::uuid", [rascunho]), 0, `${modo}, ${primeiro} primeiro`);
      assert.deepEqual(await naTela(d), []);
    }
  } finally { await client.query("ROLLBACK"); await outro.query("ROLLBACK"); await encerrarDescartavel(outro as never, false); }
});
