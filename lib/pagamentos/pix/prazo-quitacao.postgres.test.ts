import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, cenario, congelarEAssinarKidmais, cpfValido, executor, id, poolNaTransacao, validarAgora, type Cenario,
} from "../../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../../agenda/trava-configuracao.ts";
import { limiteQuitacaoPix, somarDiasCivis } from "../services/prazo-quitacao.ts";

/**
 * Prazo de quitação do Pix parcelado (176, D-BX-5) no PostgreSQL DESCARTÁVEL, pelo caminho real: a Gestão configura, o contrato
 * nasce com o número copiado, o cliente assina e o plano automático respeita o prazo da VERSÃO. Roda na 176 e na 177 (código
 * novo sobre o banco anterior: tudo como antes, limite no dia da festa). Cada teste termina em ROLLBACK.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
let a: Client;
let com176 = false;
type Operar = Parameters<typeof congelarEAssinarKidmais>[1];
type Forma = "PIX_AVISTA" | "PIX_PARCELADO";
const CHAVE = "PLANO_FINANCEIRO_AUTOMATICO_ENABLED";
const MODELO = {
  titulo: "Contrato", contratada: { nome: "Buffet Teste Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 2", representante: "Pessoa Teste" },
  preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste",
  clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} das {{festa.inicio}} às {{festa.fim}} ({{festa.pacote}}), {{festa.convidados}} convidados, {{valor.total}}, {{pagamento.condicao}}. {{contratante.tipo_documento}} {{contratante.documento}}." }],
};

/** Data civil de São Paulo, como a assinatura; o `dia` do apoio usa UTC e erraria entre 21h e meia-noite. */
let relogio = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
/** Uma data só por cenário, fixada pelo emTx: nenhuma asserção relê o relógio. */
let hoje = "";
const dia = (deslocamento: number) => somarDiasCivis(hoje, deslocamento);
const repo = () => carregar<typeof import("../../contratos/repositories/contrato.repository.ts")>("lib/contratos/repositories/contrato.repository.ts");
const empresaServico = () => carregar<typeof import("./prazo-quitacao-empresa.ts")>("lib/pagamentos/pix/prazo-quitacao-empresa.ts");
const pagamentos = () => carregar<typeof import("../services/pagamento.service.ts")>("lib/pagamentos/services/pagamento.service.ts");

/** O contrato é gerado e assinado com o relógio real. Se o dia vira no meio, o cenário (desfeito pelo ROLLBACK) roda de novo no dia novo. */
async function emTx(corpo: () => Promise<void>) {
  for (;;) {
    hoje = relogio();
    let falha: { erro: unknown } | null = null;
    try { await umaVez(corpo); } catch (erro) { falha = { erro }; }
    if (relogio() !== hoje) continue;
    if (falha) throw falha.erro;
    return;
  }
}
async function umaVez(corpo: () => Promise<void>) {
  const antes = process.env[CHAVE];
  process.env[CHAVE] = "true";
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try { await corpo(); } finally {
    await a.query("ROLLBACK"); restaurarAmbiente(); restaurarPool();
    if (antes === undefined) delete process.env[CHAVE]; else process.env[CHAVE] = antes;
  }
}
async function codigoDe(chamar: () => Promise<unknown>) {
  await a.query("SAVEPOINT s");
  try { await chamar(); return "OK"; } catch (e) { await a.query("ROLLBACK TO SAVEPOINT s"); return (e as { code?: string; name?: string }).code ?? (e as Error).name; }
}
const tenant = (empresaId: string, usuarioId: string, papelAtual = "REPRESENTANTE_AUTORIZADO") => ({ empresaComprovada: empresaId, membershipId: "m", usuarioId, papelAtual }) as never;
const sessao = (usuarioId: string) => ({ usuario_id: usuarioId }) as never;
const contexto = () => ({ requestId: randomUUID(), ip: null, userAgent: "teste-176" });
const salvar = (c: Cenario, dias: number, versao: number | null, papel?: string) =>
  empresaServico().alterarPrazoQuitacao(executor(a) as never, tenant(c.empresa, c.usuario, papel), sessao(c.usuario), { dias, versao }, contexto());
const prazoDaVersao = (versaoId: string) => repo().lerPrazoQuitacaoDaVersao(versaoId, executor(a) as never);

type Gerado = { c: Cenario; nativo: Awaited<ReturnType<typeof catalogoNativo>>; contratoId: string; versaoId: string; fechamentoId: string; cpf: string };
/** Contrato nativo gerado pelo serviço real, ainda sem assinatura; festa daqui a `diasAteFesta`. `antes` roda antes de o contrato nascer. */
async function gerar(diasAteFesta: number, forma: Forma, antes?: (c: Cenario) => Promise<unknown>): Promise<Gerado> {
  const c = await cenario(a, 0);
  const nativo = await catalogoNativo(a, c);
  await a.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, 1, $2::jsonb, $3, $4::uuid)`,
    [c.empresa, JSON.stringify(MODELO), "a".repeat(64), c.usuario]);
  const cpf = cpfValido();
  const clienteId = await id(a,
    `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
     VALUES ('Cliente Plano Sintético', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`,
    [cpf, c.empresa, `${randomUUID()}@example.invalid`]);
  const aniversariante = await id(a, `INSERT INTO aniversariantes (cliente_id, nome) VALUES ($1::uuid, 'Aniversariante') RETURNING id`, [clienteId]);
  await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
  const fechamento = await id(a, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
        categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, aniversariante_id, status)
      SELECT $1::date, '10:00', '22:00', $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 30, 30, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $5::uuid, $6::uuid, 'AGUARDANDO_CONTRATO'
        FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid LIMIT 1 RETURNING fechamentos.id`,
    [dia(diasAteFesta), nativo.turno, c.empresa, c.pacote, clienteId, aniversariante]);
  await a.query("UPDATE fechamentos SET forma_pagamento_pretendida = $2 WHERE id = $1", [fechamento, forma]);
  await antes?.(c);
  const contratos = carregar<typeof import("../../contratos/services/contrato.service.ts")>("lib/contratos/services/contrato.service.ts");
  const gerado = await contratos.gerarContrato({ fechamentoId: fechamento } as never, { usuarioId: c.usuario, origem: "SISTEMA", executor: executor(a) } as never) as { contrato: { id: string }; versao: { id: string } };
  return { c, nativo, contratoId: gerado.contrato.id, versaoId: gerado.versao.id, fechamentoId: fechamento, cpf };
}
/** O buffet assina e libera; o cliente assina com código. */
async function assinar(x: Gerado) {
  const adm = carregar<typeof import("../../contratos/services/administrativo.service.ts")>("lib/contratos/services/administrativo.service.ts");
  await congelarEAssinarKidmais(a, adm.operarContrato as unknown as Operar, x.versaoId, x.c.empresa, x.c.token, x.nativo.tokenRepresentante);
  await validarAgora(a);
  await assinarComoCliente(x.contratoId, x.cpf);
  await validarAgora(a);
}
const parcelas = async (x: Gerado) => (await a.query<{ vencimento: string; centavos: number }>(`SELECT p.vencimento::text AS vencimento, (p.valor_previsto * 100)::int AS centavos
    FROM pagamento_parcelas p JOIN pagamento_planos pl ON pl.id = p.plano_id JOIN pagamentos pg ON pg.id = pl.pagamento_id
    JOIN contrato_versoes cv ON cv.id = pg.contrato_versao_id WHERE cv.contrato_id = $1::uuid ORDER BY p.numero`, [x.contratoId])).rows;

test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  com176 = (await a.query<{ ok: boolean }>("SELECT to_regclass('public.empresa_pix_prazo_quitacao') IS NOT NULL AS ok")).rows[0].ok;
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

test("virada do dia no meio do cenário: roda de novo com a data nova; sem virada, a falha aparece", { skip: !opt(), timeout: 60_000 }, async () => {
  const real = relogio, datas = ["2026-12-22", "2026-12-23"], vistas: string[] = [];
  relogio = () => (datas.length > 1 ? datas.shift()! : datas[0]);
  try {
    await emTx(async () => { vistas.push(dia(0)); assert.equal(hoje, "2026-12-23"); });
    assert.deepEqual(vistas, ["2026-12-22", "2026-12-23"]);
    await assert.rejects(emTx(async () => { throw new Error("falha do cenário"); }), /falha do cenário/);
  } finally { relogio = real; }
});

test("configuração: padrão 7, só a Gestão altera, com versão, limites, auditoria e isolamento entre empresas", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const A = await cenario(a, 0), B = await cenario(a, 0), s = empresaServico();
    const ler = (c: Cenario, papel?: string) => s.consultarPrazoQuitacao(executor(a) as never, tenant(c.empresa, c.usuario, papel));
    if (!com176) {
      assert.deepEqual(await ler(A), { instalado: false, dias: null, versao: null, podeEditar: true });
      assert.equal(await codigoDe(() => salvar(A, 5, null)), "PRAZO_QUITACAO_INDISPONIVEL");
      return;
    }
    assert.deepEqual(await ler(A), { instalado: true, dias: 7, versao: null, podeEditar: true });
    assert.equal((await ler(A, "EQUIPE")).podeEditar, false);
    assert.equal(await codigoDe(() => salvar(A, 5, null, "EQUIPE")), "PRAZO_QUITACAO_SEM_PERMISSAO");
    for (const dias of [-1, 31, 2.5]) assert.equal(await codigoDe(() => salvar(A, dias, null)), "ZodError");
    assert.equal(await codigoDe(() => salvar(A, 5, 1)), "PRAZO_QUITACAO_VERSAO", "versão de uma linha que não existe");
    assert.deepEqual(await salvar(A, 0, null), { dias: 0, versao: 1 });
    assert.equal(await codigoDe(() => salvar(A, 5, null)), "PRAZO_QUITACAO_VERSAO", "tela antiga, sem a versão gravada");
    assert.deepEqual(await salvar(A, 0, 1), { dias: 0, versao: 1 }, "valor igual não escreve");
    assert.deepEqual(await salvar(A, 30, 1), { dias: 30, versao: 2 });
    assert.deepEqual(await ler(B), { instalado: true, dias: 7, versao: null, podeEditar: true }, "a outra empresa não muda");
    const auditoria = (await a.query("SELECT entidade_id, dados_antes, dados_depois FROM auditoria WHERE acao = 'PIX_PRAZO_QUITACAO_ALTERADO' AND entidade_id = ANY($1::uuid[]) ORDER BY (dados_depois->>'versao')::int", [[A.empresa, B.empresa]])).rows;
    assert.deepEqual(auditoria.map((x) => [x.entidade_id, x.dados_antes.dias, x.dados_depois.dias]), [[A.empresa, 7, 0], [A.empresa, 0, 30]]);
  });
});

test("contrato novo copia o prazo; mudar a configuração não mexe nele; nova versão herda, e contrato antigo continua sem prazo", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const x = await gerar(130, "PIX_PARCELADO", async (c) => { if (com176) await salvar(c, 12, null); });
    const padrao = await gerar(130, "PIX_PARCELADO");
    assert.equal(await prazoDaVersao(x.versaoId), com176 ? 12 : null);
    assert.equal(await prazoDaVersao(padrao.versaoId), com176 ? 7 : null, "empresa sem configuração: 7");
    const linha = (await a.query("SELECT snapshot, snapshot_hash FROM contrato_versoes WHERE id = $1::uuid", [x.versaoId])).rows[0];
    const { hashSnapshotContrato } = carregar<typeof import("../../contratos/services/snapshot-core.ts")>("lib/contratos/services/snapshot-core.ts");
    assert.equal(hashSnapshotContrato(linha.snapshot), linha.snapshot_hash);
    assert.doesNotMatch(JSON.stringify(linha.snapshot), /prazo_?quitacao/i, "o prazo não entra no snapshot");
    if (!com176) return;
    await salvar(x.c, 3, 1);
    assert.equal(await prazoDaVersao(x.versaoId), 12, "configuração nova só vale para contrato novo");
    // Nova versão pelo caminho real: contrato assinado, a equipe abre outra versão.
    const adm = carregar<typeof import("../../contratos/services/administrativo.service.ts")>("lib/contratos/services/administrativo.service.ts");
    const nova = async (g: Gerado) => (await (adm.operarContrato as unknown as Operar)(g.versaoId, { acao: "nova_versao", tipo: "NOVA_VERSAO", motivo: "Correção sintética", chaveCriacao: randomUUID() },
      g.c.token, contexto(), g.c.empresa) as { versaoId: string }).versaoId;
    await assinar(x);
    const v2 = await nova(x);
    assert.notEqual(v2, x.versaoId);
    assert.equal(await prazoDaVersao(v2), 12, "nova versão herda, mesmo com a configuração em 3");
    assert.equal(await prazoDaVersao(x.versaoId), 12);
    await a.query("UPDATE contrato_versoes SET prazo_quitacao_pix_dias = NULL WHERE id = $1::uuid", [padrao.versaoId]);
    await assinar(padrao);
    assert.equal(await prazoDaVersao(await nova(padrao)), null, "contrato anterior à regra continua sem prazo");
    assert.notEqual(await codigoDe(() => a.query("UPDATE contrato_versoes SET prazo_quitacao_pix_dias = 3 WHERE id = $1::uuid", [x.versaoId])), "OK", "versão assinada é imutável, também no prazo");
  });
});

test("plano automático: a última parcela respeita o prazo da versão, e o total não muda", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const x = await gerar(130, "PIX_PARCELADO", async (c) => { if (com176) await salvar(c, 30, null); });
    // A configuração muda depois de o contrato nascer: vale o que ficou na versão.
    if (com176) await salvar(x.c, 0, 1);
    await assinar(x);
    const p = await parcelas(x);
    assert.equal(p.reduce((s, y) => s + y.centavos, 0), 10_000);
    assert.equal(p[0].vencimento, hoje);
    // 130 dias comportam a assinatura e mais 4 mensais (até 124 dias); até 100 dias só mais 3 (até 92).
    assert.equal(p.length, com176 ? 4 : 5);
    assert.ok(p.at(-1)!.vencimento <= (com176 ? dia(100) : dia(130)));
  });
});

test("plano automático com festa perto: o restante vence no prazo; prazo já vencido usa o dia da festa; Pix à vista não muda", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const perto = await gerar(20, "PIX_PARCELADO");
    await assinar(perto);
    assert.deepEqual((await parcelas(perto)).map((y) => y.vencimento), com176 ? [hoje, dia(13)] : [], "sem a 176 segue a recusa de antes");
  });
  await emTx(async () => {
    const vencido = await gerar(5, "PIX_PARCELADO");
    await assinar(vencido);
    assert.deepEqual((await parcelas(vencido)).map((y) => y.vencimento), com176 ? [hoje, dia(5)] : []);
  });
  await emTx(async () => {
    const noDia = await gerar(7, "PIX_PARCELADO");
    await assinar(noDia);
    assert.deepEqual(await parcelas(noDia), com176 ? [1, 2].map(() => ({ vencimento: dia(0), centavos: 5000 })) : [], "assinatura no dia do prazo: as duas metades hoje");
  });
  await emTx(async () => {
    const avista = await gerar(5, "PIX_AVISTA");
    await assinar(avista);
    assert.deepEqual((await parcelas(avista)).map((y) => y.vencimento), [somarDiasCivis(hoje, 3)]);
  });
});

test("sugestão do Financeiro: um só vencimento é recusado na prévia; prazo que passou depois da assinatura vem marcado", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    process.env[CHAVE] = "false";
    const x = await gerar(5, "PIX_PARCELADO");
    await assinar(x);
    const pedir = (plano: object = {}) => pagamentos().criarPagamentoDoFechamento({ fechamentoId: x.fechamentoId, plano: { meioPagamento: "PIX", modalidade: "PARCELADO", ...plano } } as never,
      { usuarioId: x.c.usuario, origem: "TESTE_176", executor: executor(a) } as never) as unknown as Promise<{ sugestao: { prazoQuitacao?: { prazoVencido: boolean; prazoPerdido?: true }; plano: { parcelas: Array<{ vencimento: string }> } } }>;
    assert.equal(await codigoDe(() => pedir()), "SUGESTAO_PIX_INVALIDA");
    assert.equal(await codigoDe(() => pedir({ entrada: 20, quantidadeParcelas: 1 })), "OK");
    if (!com176) return;
    assert.deepEqual((({ prazoVencido, prazoPerdido }) => [prazoVencido, prazoPerdido])((await pedir({ entrada: 20 })).sugestao.prazoQuitacao!), [true, undefined], "assinado hoje, prazo já passado");
    // Relógio não anda no teste: a assinatura é recuada 10 dias só neste banco descartável (o prazo passou há 2 dias).
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query("UPDATE contrato_versoes SET assinado_em = assinado_em - interval '10 days' WHERE id = $1::uuid", [x.versaoId]);
    await a.query("SET LOCAL session_replication_role = origin");
    const depois = (await pedir({ entrada: 20 })).sugestao;
    assert.deepEqual([depois.prazoQuitacao!.prazoVencido, depois.prazoQuitacao!.prazoPerdido, depois.plano.parcelas.at(-1)!.vencimento], [false, true, dia(5)]);
  });
});

test("painel: entre a assinatura de uma versão em cartão e o reconhecimento, cada versão traz a própria regra", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const x = await gerar(130, "PIX_PARCELADO");
    await assinar(x);
    const { consultarPainelFinanceiro } = carregar<typeof import("../services/financeiro-consulta.service.ts")>("lib/pagamentos/services/financeiro-consulta.service.ts");
    type Painel = { reconhecida: { id: string }; vigente: { id: string }; prazoQuitacao: Record<"reconhecida" | "vigente", { dias: number; assinatura: string } | null> };
    const painel = async () => await consultarPainelFinanceiro(x.contratoId, executor(a) as never) as unknown as Painel;
    const regra = com176 ? { dias: 7, assinatura: hoje } : null;
    assert.deepEqual((await painel()).prazoQuitacao, { reconhecida: regra, vigente: regra });
    const adm = carregar<typeof import("../../contratos/services/administrativo.service.ts")>("lib/contratos/services/administrativo.service.ts");
    const v2 = (await (adm.operarContrato as unknown as Operar)(x.versaoId, { acao: "nova_versao", tipo: "NOVA_VERSAO", motivo: "Troca para cartão", chaveCriacao: randomUUID() },
      x.c.token, contexto(), x.c.empresa) as { versaoId: string }).versaoId;
    await assinar({ ...x, versaoId: v2 });
    // A troca da forma é escrita direto na versão 2, só neste banco descartável: o que se prova é a leitura do painel.
    const { hashSnapshotContrato } = carregar<typeof import("../../contratos/services/snapshot-core.ts")>("lib/contratos/services/snapshot-core.ts");
    const s2 = (await a.query("SELECT snapshot FROM contrato_versoes WHERE id = $1::uuid", [v2])).rows[0].snapshot;
    s2.comercial.formaPagamentoPretendida = "CARTAO_CIELO";
    if (s2.comercial.condicaoPagamento) s2.comercial.condicaoPagamento.forma = "CARTAO_CIELO";
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query("UPDATE contrato_versoes SET snapshot = $2::jsonb, snapshot_hash = $3 WHERE id = $1::uuid", [v2, JSON.stringify(s2), hashSnapshotContrato(s2)]);
    await a.query("SET LOCAL session_replication_role = origin");
    const depois = await painel();
    assert.deepEqual([depois.reconhecida.id, depois.vigente.id], [x.versaoId, v2]);
    assert.deepEqual(depois.prazoQuitacao, { reconhecida: regra, vigente: null });
  });
});

test("rollback da 176: com a configuração vazia, o prazo padrão gravado num contrato basta para recusar", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com176) return t.skip("modelo sem a 176");
  await emTx(async () => {
    const x = await gerar(130, "PIX_PARCELADO");
    assert.equal((await a.query("SELECT count(*)::int AS n FROM empresa_pix_prazo_quitacao")).rows[0].n, 0);
    const down = readFileSync("database/rollback/20261222_176_prazo_quitacao_pix_down.sql", "utf8").replace(/^BEGIN[^;]*;/m, "").replace(/^COMMIT;/m, "");
    await a.query("SAVEPOINT s");
    await assert.rejects(a.query("SET LOCAL kidmais.rollback_176 = 'remover-prazo-quitacao-vazio';" + down), /há prazo de quitação gravado/);
    await a.query("ROLLBACK TO SAVEPOINT s");
    assert.equal(await prazoDaVersao(x.versaoId), 7);
  });
});

test("sugestão do Financeiro: mesma regra; a confirmação grava, e a parcela marcada à mão depois do prazo é aceita até a festa", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    process.env[CHAVE] = "false";
    const x = await gerar(130, "PIX_PARCELADO", async (c) => { if (com176) await salvar(c, 30, null); });
    await assinar(x);
    assert.equal((await parcelas(x)).length, 0);
    const ctx = { usuarioId: x.c.usuario, origem: "TESTE_176", executor: executor(a) } as never;
    const pedir = (confirmacao?: object) => pagamentos().criarPagamentoDoFechamento({ fechamentoId: x.fechamentoId, plano: { meioPagamento: "PIX", modalidade: "PARCELADO", entrada: 20, ...(confirmacao ? { confirmacao } : {}) } } as never, ctx);
    const previa = await pedir() as unknown as { sugestao: { hash: string; dataReferencia: string; prazoQuitacao?: unknown; plano: { parcelas: Array<{ vencimento: string }> } } };
    assert.deepEqual(previa.sugestao.prazoQuitacao, com176 ? limiteQuitacaoPix(dia(130), hoje, 30) : undefined);
    const datas = previa.sugestao.plano.parcelas.map((y) => y.vencimento);
    assert.equal(datas.length, com176 ? 4 : 5);
    await a.query("SAVEPOINT antes");
    await pedir({ hash: previa.sugestao.hash, dataReferencia: previa.sugestao.dataReferencia });
    assert.deepEqual((await parcelas(x)).map((y) => y.vencimento), datas);
    await a.query("ROLLBACK TO SAVEPOINT antes");
    const manual = (ultima: string) => pagamentos().criarPagamentoDoFechamento({ fechamentoId: x.fechamentoId, plano: { meioPagamento: "PIX", modalidade: "PARCELADO",
      parcelas: [{ valor: 40, vencimento: dia(1), confirmaReserva: true }, { valor: 60, vencimento: ultima, confirmaReserva: false }] } } as never, ctx);
    assert.notEqual(await codigoDe(() => manual(dia(131))), "OK", "depois da festa continua recusado");
    await manual(dia(130));
    assert.equal((await parcelas(x)).at(-1)!.vencimento, dia(130));
  });
});
