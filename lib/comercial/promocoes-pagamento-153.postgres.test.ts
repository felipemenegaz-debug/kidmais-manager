import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import type { TenantComprovado } from "../saas/provar-tenant.ts";
import {
  carregar, catalogoNativo, cenario, cpfValido, dia, executor, id, poolNaTransacao, representante, ambienteAssinatura,
} from "../../scripts/integracao-importados-test-support.ts";
import { conectarDescartavel, encerrarDescartavel } from "./postgres-descartavel.ts";
import { lerPromocoesAdmin, salvarPromocaoAdmin } from "./promocoes-pagamento-admin.ts";
import { lerRegrasPagamento, regraConferidaNaCriacao, regrasPagamentoInstaladas, RegrasPagamentoMudaramError } from "./regras-pagamento.ts";

/**
 * Promoções de pagamento (migration 153, Felipe 07/12/2026) no PostgreSQL DESCARTÁVEL (modelo 153), com os serviços reais:
 *   - vigência pela data de HOJE em America/Sao_Paulo, limites inclusivos, qualquer fuso na sessão; desativada não vale;
 *   - substitui (não soma) e grava percentual e nome; 409 quando o cliente viu o percentual normal;
 *   - sobreposição recusada pelo serviço (409) e pelo gatilho, também em duas conexões concorrentes;
 *   - admin: Gestão só da própria empresa (equipe 403; id de outra empresa 404 sem efeito), versão (409), auditoria, e a
 *     transação só escreve na 153 e na auditoria;
 *   - fechamento público ponta a ponta: 409 com 10% exibido, grava 15% e o nome da promoção na condição.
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
const inserir = (db: Client, empresa: string, nome: string, inicio: string, fim: string, pct: [number, number, number], ativa = true) => db.query(
  `INSERT INTO empresa_promocoes_pagamento (empresa_id, nome, inicio, fim, pix_avista_percentual, pix_parcelado_percentual, cartao_percentual, ativa)
   VALUES ($1::uuid, $2, $3::date, $4::date, $5, $6, $7, $8) RETURNING id::text AS id`, [empresa, nome, inicio, fim, ...pct, ativa]);
const regra077 = (empresa: string, avista: number, parcelado: number) => a.query(
  `INSERT INTO empresa_regras_pagamento (empresa_id, pix_avista_percentual, pix_parcelado_percentual, cartao_rotulo, desconto_dia_util, motivo)
   VALUES ($1::uuid, $2, $3, 'Cartão de crédito', false, 'Teste da 153')
   ON CONFLICT (empresa_id) DO UPDATE SET pix_avista_percentual = EXCLUDED.pix_avista_percentual, pix_parcelado_percentual = EXCLUDED.pix_parcelado_percentual`,
  [empresa, avista, parcelado]);
const instalada153 = async () => (await a.query("SELECT to_regclass('public.empresa_promocoes_pagamento') IS NOT NULL AS ok")).rows[0].ok === true;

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

test("vigência: hoje em São Paulo, limites inclusivos, qualquer fuso na sessão; desativada, encerrada e agendada não valem", async (t) => {
  if (!(await regrasPagamentoInstaladas(tx)) || !(await instalada153())) return t.skip("modelo sem a 077 ou a 153");
  const A = await cenario(a);
  await regra077(A.empresa, 10, 3);
  const hoje = await hojeSp();
  const ontem = await somar(hoje, -1);
  const amanha = await somar(hoje, 1);
  await inserir(a, A.empresa, "Ontem", ontem, ontem, [40, 40, 40]);
  await inserir(a, A.empresa, "Amanhã", amanha, amanha, [41, 41, 41]);
  await inserir(a, A.empresa, "Desativada hoje", hoje, hoje, [42, 42, 42], false);
  const normal = await lerRegrasPagamento(tx, A.empresa);
  assert.deepEqual([normal?.pixAvistaPercentual, normal?.pixParceladoPercentual, normal?.cartaoPercentual, normal?.promocao], [10, 3, undefined, undefined]);
  const { rows: [{ id: promoId }] } = await inserir(a, A.empresa, "Black Friday", hoje, hoje, [15, 0, 5]);
  for (const fuso of ["UTC", "Pacific/Kiritimati", "Pacific/Pago_Pago", "America/Sao_Paulo"]) {
    await a.query(`SET TIME ZONE '${fuso}'`);
    const r = await lerRegrasPagamento(tx, A.empresa);
    assert.deepEqual([r?.pixAvistaPercentual, r?.pixParceladoPercentual, r?.cartaoPercentual, r?.promocao?.nome, r?.promocao?.id], [15, 0, 5, "Black Friday", promoId], `fuso da sessão ${fuso}`);
  }
  await a.query("RESET TIME ZONE");
  const B = await cenario(a);
  const deB = await lerRegrasPagamento(tx, B.empresa);
  assert.equal(deB?.promocao, undefined, "a promoção de A não vale para B");
  assert.deepEqual(await regraConferidaNaCriacao(tx, A.empresa, "CARTAO_CIELO", 5), { descontoPercentual: 5, promocao: { id: promoId, nome: "Black Friday" } });
  await assert.rejects(regraConferidaNaCriacao(tx, A.empresa, "PIX_AVISTA", 10), (e) => e instanceof RegrasPagamentoMudaramError && e.vigente === 15);
});

test("sobreposição: gatilho recusa (23P01), inclusive em duas conexões concorrentes; mudar a empresa é recusado", async (t) => {
  if (!(await regrasPagamentoInstaladas(tx)) || !(await instalada153())) return t.skip("modelo sem a 077 ou a 153");
  const A = await cenario(a);
  const B = await cenario(a);
  const hoje = await hojeSp();
  const d10 = await somar(hoje, 10), d20 = await somar(hoje, 20), d15 = await somar(hoje, 15), d25 = await somar(hoje, 25);
  await inserir(a, A.empresa, "Primeira", d10, d20, [10, 0, 0]);
  await assert.rejects(inserir(a, A.empresa, "Cruzada", d15, d25, [10, 0, 0]), (e: { code?: string }) => e.code === "23P01");
  await inserir(a, A.empresa, "Desativada cruzada", d15, d25, [10, 0, 0], false);
  await inserir(a, B.empresa, "De B no mesmo período", d10, d20, [10, 0, 0]);

  // Concorrência: as duas abrem transação; a segunda espera a trava da primeira e, depois do COMMIT, vê a linha e recusa.
  const d30 = await somar(hoje, 30), d40 = await somar(hoje, 40), d35 = await somar(hoje, 35);
  await a.query("BEGIN");
  await b.query("BEGIN");
  try {
    await inserir(a, A.empresa, "Corrida 1", d30, d40, [10, 0, 0]);
    const segunda = inserir(b, A.empresa, "Corrida 2", d35, d35, [10, 0, 0]).then(() => null, (e: { code?: string }) => e.code ?? "sem-codigo");
    await new Promise((r) => setTimeout(r, 300));
    await a.query("COMMIT");
    assert.equal(await segunda, "23P01", "a segunda conexão é recusada depois da primeira confirmar");
  } finally {
    await b.query("ROLLBACK");
    await a.query("ROLLBACK").catch(() => undefined);
  }
  const corridas = (await a.query("SELECT nome FROM empresa_promocoes_pagamento WHERE empresa_id = $1::uuid AND nome LIKE 'Corrida%'", [A.empresa])).rows.map((r) => r.nome);
  assert.deepEqual(corridas, ["Corrida 1"]);
  const { rows: [{ id: idA }] } = await a.query("SELECT id::text AS id FROM empresa_promocoes_pagamento WHERE empresa_id = $1::uuid AND nome = 'Primeira'", [A.empresa]);
  await assert.rejects(a.query("UPDATE empresa_promocoes_pagamento SET empresa_id = $2::uuid WHERE id = $1::uuid", [idA, B.empresa]), (e: { code?: string }) => e.code === "23514");
});

test("admin: Gestão só da própria empresa, equipe 403, id de outra empresa 404, versão 409, sobreposição 409, auditoria e escrita só na 153", async (t) => {
  if (!(await regrasPagamentoInstaladas(tx)) || !(await instalada153())) return t.skip("modelo sem a 077 ou a 153");
  const A = await cenario(a);
  const B = await cenario(a);
  await regra077(A.empresa, 10, 3);
  const gestaoA = await representante(a, A) as TenantComprovado;
  const gestaoB = await representante(a, B) as TenantComprovado;
  const hoje = await hojeSp();
  const fim = await somar(hoje, 3);
  const ontem = await somar(hoje, -1), amanha = await somar(hoje, 1), fim5 = await somar(hoje, 5);
  const corpo = { acao: "criar", nome: "Black Friday", inicio: hoje, fim, pixAvistaPercentual: 15, pixParceladoPercentual: 0, cartaoPercentual: 5 };

  await rejeita(emTransacao(() => lerPromocoesAdmin(tx, A.tenant as TenantComprovado)), "PAPEL_NAO_AUTORIZADO", 403);
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, A.tenant as TenantComprovado, corpo, { requestId: null })), "PAPEL_NAO_AUTORIZADO", 403);
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { ...corpo, inicio: ontem }, { requestId: null })), "INICIO_NO_PASSADO", 400);

  const criada = await salvarMedindo(gestaoA, corpo);
  assert.deepEqual(criada.escritas.filter((n) => !ESPERADAS.has(n)), [], `escreveu fora: ${criada.escritas.join(",")}`);
  assert.ok(criada.estado.instalada);
  const p = criada.estado.promocoes[0]!;
  assert.deepEqual([p.nome, p.situacao, p.pixAvistaPercentual, p.cartaoPercentual, criada.estado.normais.pixAvistaPercentual, criada.estado.hoje], ["Black Friday", "VIGENTE", 15, 5, 10, hoje]);
  const aud = (await a.query("SELECT acao, usuario_id::text AS u, entidade_id::text AS e FROM auditoria WHERE entidade_tipo = 'EMPRESA_PROMOCAO_PAGAMENTO' AND entidade_id = $1::uuid ORDER BY criado_em", [p.id])).rows;
  assert.deepEqual(aud.map((r) => [r.acao, r.u]), [["PROMOCAO_PAGAMENTO_CRIADA", gestaoA.usuarioId]]);

  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { ...corpo, nome: "Outra", inicio: fim, fim }, { requestId: null })), "PROMOCAO_SOBREPOSTA", 409);
  // B não vê, não edita e não desativa a promoção de A; nada muda e nada é auditado.
  const deB = await emTransacao(() => lerPromocoesAdmin(tx, gestaoB));
  assert.ok(deB.instalada);
  assert.deepEqual(deB.promocoes, []);
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoB, { acao: "desativar", id: p.id, versao: p.versao }, { requestId: null })), "PROMOCAO_NAO_ENCONTRADA", 404);
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoB, { ...corpo, acao: "editar", id: p.id, versao: p.versao, nome: "Sequestro" }, { requestId: null })), "PROMOCAO_NAO_ENCONTRADA", 404);
  assert.equal((await lerRegrasPagamento(tx, B.empresa))?.promocao, undefined);

  // Já começou: o início não muda; o fim pode; versão velha dá 409.
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { ...corpo, acao: "editar", id: p.id, versao: p.versao, inicio: amanha }, { requestId: null })), "INICIO_NO_PASSADO", 400);
  const editada = await salvarMedindo(gestaoA, { ...corpo, acao: "editar", id: p.id, versao: p.versao, fim: fim5, pixAvistaPercentual: 12 });
  assert.deepEqual(editada.escritas.filter((n) => !ESPERADAS.has(n)), []);
  assert.ok(editada.estado.instalada);
  const p2 = editada.estado.promocoes[0]!;
  assert.notEqual(p2.versao, p.versao);
  assert.equal((await lerRegrasPagamento(tx, A.empresa))?.pixAvistaPercentual, 12, "fechamentos novos usam a edição");
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { acao: "desativar", id: p.id, versao: p.versao }, { requestId: null })), "PROMOCAO_VERSAO", 409);

  const desativada = await salvarMedindo(gestaoA, { acao: "desativar", id: p2.id, versao: p2.versao });
  assert.ok(desativada.estado.instalada);
  assert.equal(desativada.estado.promocoes[0]!.situacao, "DESATIVADA");
  assert.equal((await lerRegrasPagamento(tx, A.empresa))?.pixAvistaPercentual, 10, "desativada: volta ao normal");
  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { ...corpo, acao: "editar", id: p2.id, versao: desativada.estado.instalada ? desativada.estado.promocoes[0]!.versao : "" }, { requestId: null })), "PROMOCAO_DESATIVADA", 409);
  const acoes = (await a.query("SELECT acao FROM auditoria WHERE entidade_tipo = 'EMPRESA_PROMOCAO_PAGAMENTO' AND entidade_id = $1::uuid ORDER BY criado_em", [p.id])).rows.map((r) => r.acao);
  assert.deepEqual(acoes, ["PROMOCAO_PAGAMENTO_CRIADA", "PROMOCAO_PAGAMENTO_ALTERADA", "PROMOCAO_PAGAMENTO_DESATIVADA"]);
  assert.equal(Number((await a.query("SELECT count(*)::int n FROM empresa_promocoes_pagamento WHERE empresa_id = $1::uuid", [B.empresa])).rows[0].n), 0);
});

test("fechamento público ponta a ponta: 10% exibido na promoção → 409 com as regras da promoção; 15% grava percentual e nome", { timeout: 300_000 }, async (t) => {
  if (!(await regrasPagamentoInstaladas(tx)) || !(await instalada153())) return t.skip("modelo sem a 077 ou a 153");
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try {
    const c = await cenario(a, 0);
    const nativo = await catalogoNativo(a, c);
    await regra077(c.empresa, 10, 3);
    const hoje = await hojeSp();
    const { rows: [{ id: promoId }] } = await inserir(a, c.empresa, "Black Friday", hoje, hoje, [15, 0, 5]);
    const publico = carregar<typeof import("../fechamentos/services/fechamento-publico.service.ts")>("lib/fechamentos/services/fechamento-publico.service.ts");
    const identidade = carregar<typeof import("../identidade/services/index.ts")>("lib/identidade/services/index.ts");
    const cpf = cpfValido();
    await id(a, `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
       VALUES ('Pessoa Física Sintética', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`,
      [cpf, c.empresa, `${randomUUID()}@example.invalid`]);
    const prova = async () => {
      let codigo = "";
      const servico = identidade.criarIdentityServiceComAmbiente((async (x: { codigo: string }) => { codigo = x.codigo; }) as never);
      const desafio = await servico.iniciarDesafio({ cpf, canal: "WHATSAPP", escopo: { empresaId: c.empresa, incluirLegadoSemEmpresa: false } } as never, executor(a));
      return (await servico.confirmarCodigo({ validacaoId: desafio.validacaoId, codigo }, executor(a))).provaToken;
    };
    const criar = async (data: string, exibido: number) => publico.criarFechamentoPublicoComIdentidade({
      dataEvento: data, horarioInicio: "10:00", horarioFim: "22:00", configuracaoAgendaId: nativo.turno, pacoteId: c.pacote,
      convidados: 30, adicionais: [], valorProposto: 100, formaPagamentoPretendida: "PIX_AVISTA", buffetStatus: "PENDENTE", empresaEsperada: c.empresa,
      descontoFormaPagamentoExibido: exibido,
      identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: await prova(), atualizarCadastro: false },
      cliente: { nomeCompleto: "Pessoa Física Sintética", cpf, telefone: "11999998888", whatsapp: "11999998888", email: `${randomUUID()}@example.invalid`,
        cep: "01001000", logradouro: "Rua Sintética", numero: "1", complemento: null, bairro: "Centro", cidade: "São Paulo", uf: "SP" },
      aniversariante: { nome: `Aniversariante ${data}`, temaPadrao: null }, cpfSemRevelarCadastro: true,
    } as never);
    const fechamentos = async () => Number((await a.query(`SELECT count(*)::int n FROM fechamentos WHERE empresa_id = $1::uuid`, [c.empresa])).rows[0].n);
    const antes = await fechamentos();
    await assert.rejects(criar(dia(170), 10), (e: { code?: string; httpStatus?: number; details?: { pagamento?: { pixAvistaPercentual?: number; promocao?: { nome?: string } }; vigente?: number } }) => {
      assert.deepEqual([e.code, e.httpStatus, e.details?.vigente, e.details?.pagamento?.pixAvistaPercentual, e.details?.pagamento?.promocao?.nome],
        ["REGRAS_PAGAMENTO_MUDARAM", 409, 15, 15, "Black Friday"]);
      return true;
    });
    assert.equal(await fechamentos(), antes, "nada gravado no 409");
    const criado = await criar(dia(170), 15);
    const condicao = (await a.query<{ c: { descontoPercentual?: number; promocao?: { id: string; nome: string } } }>(
      `SELECT condicao_pagamento c FROM fechamentos WHERE id = $1::uuid`, [criado.fechamento.id])).rows[0]!.c;
    assert.deepEqual([condicao.descontoPercentual, condicao.promocao], [15, { id: promoId, nome: "Black Friday" }], "15% (não 25%) e o nome da promoção");
  } finally {
    await a.query("ROLLBACK");
    restaurarAmbiente();
    restaurarPool();
  }
});

test("Astra r1/r2: ativa fora de READ COMMITTED recusada (55000), inclusive o caso misto SERIALIZABLE × RC; encerrada não desativa (409); lista traz a vigente antes de 50+ do histórico", async (t) => {
  if (!(await regrasPagamentoInstaladas(tx)) || !(await instalada153())) return t.skip("modelo sem a 077 ou a 153");
  const A = await cenario(a);
  const gestaoA = await representante(a, A) as TenantComprovado;
  const hoje = await hojeSp();
  const d50 = await somar(hoje, 50), d60 = await somar(hoje, 60);

  // RR e SERIALIZABLE: o retrato da transação é anterior à trava; o gatilho recusa a ativa e aceita a desativada.
  for (const nivel of ["REPEATABLE READ", "SERIALIZABLE"]) {
    await a.query(`BEGIN ISOLATION LEVEL ${nivel}`);
    try {
      await assert.rejects(inserir(a, A.empresa, "Ativa " + nivel, d50, d60, [10, 0, 0]),
        (e: { code?: string; constraint?: string }) => e.code === "55000" && e.constraint === "kidmais153_isolamento", nivel);
    } finally { await a.query("ROLLBACK"); }
    await a.query(`BEGIN ISOLATION LEVEL ${nivel}`);
    try { await inserir(a, A.empresa, "Desativada " + nivel, d50, d60, [10, 0, 0], false); } finally { await a.query("ROLLBACK"); }
  }
  // Caso misto do Astra r2: a SERIALIZABLE tira o retrato antes de outra conexão (READ COMMITTED) gravar e confirmar.
  await b.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
  try {
    await b.query("SELECT count(*) FROM empresa_promocoes_pagamento WHERE empresa_id = $1::uuid", [A.empresa]);
    await inserir(a, A.empresa, "Gravada em RC", d50, d60, [10, 0, 0]);
    await assert.rejects(inserir(b, A.empresa, "Sobreposta em SERIALIZABLE", d50, d50, [10, 0, 0]),
      (e: { code?: string }) => e.code === "55000", "a serializável é recusada antes de conferir com retrato velho");
  } finally { await b.query("ROLLBACK"); }
  assert.equal(Number((await a.query("SELECT count(*)::int AS n FROM empresa_promocoes_pagamento WHERE empresa_id = $1::uuid AND ativa AND inicio <= $2::date AND $2::date <= fim", [A.empresa, d50])).rows[0].n), 1);
  await a.query("UPDATE empresa_promocoes_pagamento SET ativa = false WHERE empresa_id = $1::uuid AND nome = 'Gravada em RC'", [A.empresa]);

  // Histórico com 55 desativadas e 1 encerrada ainda ativa, mais a vigente criada por último.
  for (let i = 0; i < 55; i++) {
    const ini = await somar(hoje, -200 - i * 2);
    await inserir(a, A.empresa, `Antiga ${i}`, ini, ini, [5, 0, 0], false);
  }
  const ontem = await somar(hoje, -1), semanaPassada = await somar(hoje, -7);
  await inserir(a, A.empresa, "Encerrada", semanaPassada, ontem, [10, 0, 0]);
  await inserir(a, A.empresa, "Vigente", hoje, await somar(hoje, 2), [15, 0, 5]);
  const lista = await emTransacao(() => lerPromocoesAdmin(tx, gestaoA));
  assert.ok(lista.instalada);
  assert.equal(lista.promocoes[0]!.nome, "Vigente");
  assert.equal(lista.promocoes[0]!.situacao, "VIGENTE");
  assert.equal(lista.promocoes.length, 51, "abertas sem limite + 50 do histórico");
  const encerrada = lista.promocoes.find((p) => p.nome === "Encerrada");
  assert.ok(encerrada, "a encerrada mais recente está no histórico");
  assert.equal(encerrada.situacao, "ENCERRADA");

  await rejeita(emTransacao(() => salvarPromocaoAdmin(tx, gestaoA, { acao: "desativar", id: encerrada.id, versao: encerrada.versao }, { requestId: null })), "PROMOCAO_ENCERRADA", 409);
  assert.equal((await a.query("SELECT ativa FROM empresa_promocoes_pagamento WHERE id = $1::uuid", [encerrada.id])).rows[0].ativa, true, "nada mudou");
});
