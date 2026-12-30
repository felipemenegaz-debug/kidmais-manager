import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import type { PedidoLembrete } from "./pausas.ts";
import { pedidoLembrete, conciliarCobranca, conectarProvedorPix, contrato, criarSimuladorAsaas, decidirLembrete, desconectarProvedorPix, emitirPixDaParcela, ENV, HOJE, instalarPool, jaConferi,
  lista, listarLembretes, codigo, novaEmpresaCom, opt, situacao, somarDias, transacaoSalva, umId, VENCE, type Deps, type Empresa, type Lista } from "./fixture.postgres.test-apoio.ts";

/**
 * Lembretes (fatia 1b) no PostgreSQL DESCARTÁVEL: pausar uma mensagem ou a família, voltar e liberar a parcela presa por um Pix
 * que não foi pago, pelo serviço da rota. Roda na 188 e, na 187 (sem ela), prova a lista de antes e o 503. Nenhuma rede.
 */

/** Identidade sintética da suíte (senha em formato válido que não autentica). */
const usuario = (db: Client) =>
  umId(db, `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Teste Pix', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id`,
    [`${codigo()}@example.test`, `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`]);
const novaEmpresa = (db: Client) => novaEmpresaCom(db, usuario);
const ctx = () => ({ requestId: randomUUID(), ip: null, userAgent: null });
const recusado = (codigo: string, status: number) => (e: unknown) => {
  const x = e as { code?: string; httpStatus?: number; message?: string };
  assert.deepEqual([x.code, x.httpStatus], [codigo, status], x.message);
  return true;
};
const daParcela = (l: Lista, parcela: string, tipo?: string) => [...l.livres, ...l.impedidas].filter((x) => (!tipo || x.tipo === tipo) && x.parcelas.some((p) => p.parcelaId === parcela));

/** Sem `operacao`, cada pausa é um clique novo. */
type ClienteDe<P> = P extends { operacao: string } ? Omit<P, "operacao"> & { operacao?: string } : P;
type Pedido = ClienteDe<PedidoLembrete>;
async function preparar(corpo: (db: Client, A: Empresa, decidir: (p: Pedido, e?: Empresa) => Promise<Lista>) => Promise<void>, sem188 = false) {
  const db = await conectarDescartavel() as unknown as Client;
  const flag = process.env.PIX_PARCELA_PROVEDOR_ENABLED;
  process.env.PIX_PARCELA_PROVEDOR_ENABLED = "on";
  try {
    const instalada = (await db.query("SELECT to_regclass('public.lembrete_pausas') IS NOT NULL AS ok")).rows[0].ok as boolean;
    if (instalada === sem188) return;
    await db.query("BEGIN");
    instalarPool(db);
    const A = await novaEmpresa(db);
    await corpo(db, A, (p, e = A) => decidirLembrete(e.sessao as never, null, (p.acao === "pausar" ? { operacao: randomUUID(), ...p } : p) as PedidoLembrete, ctx()));
  } finally {
    if (flag === undefined) delete process.env.PIX_PARCELA_PROVEDOR_ENABLED; else process.env.PIX_PARCELA_PROVEDOR_ENABLED = flag;
    delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
    await encerrarDescartavel(db);
  }
}
/** O comando falha com a mensagem e a transação externa continua. */
async function recusa(db: Client, sql: string, valores: unknown[], re: RegExp) {
  await db.query("SAVEPOINT recusa");
  await assert.rejects(db.query(sql, valores), (e) => { assert.match((e as Error).message, re); return true; });
  await db.query("ROLLBACK TO SAVEPOINT recusa");
}

test("sem a 188: a lista é a de antes e decidir responde 503", { skip: !opt(), timeout: 300_000 }, () => preparar(async (db, A, decidir) => {
  const c = await contrato(db, A, [{ valor: 100, vencimento: VENCE }]);
  const l = await lista(db, A.id);
  assert.equal(l.podePausar, false);
  assert.equal(situacao(l, c.parcelas[0]), "LIVRE");
  await assert.rejects(decidir({ acao: "pausar", chaves: l.livres[0].chaves, alcance: "MENSAGEM" }), recusado("LEMBRETES_INDISPONIVEL", 503));
}, true));

test("pausar e voltar: uma mensagem, a família, repetição, tela velha, outra empresa e permissão", { skip: !opt(), timeout: 600_000 }, () => preparar(async (db, A, decidir) => {
  const B = await novaEmpresa(db);
  const c = await contrato(db, A, [{ valor: 100, vencimento: VENCE }, { valor: 200, vencimento: VENCE }], { evento: somarDias(HOJE, 28) });
  const outra = await contrato(db, A, [{ valor: 300, vencimento: VENCE }]);
  const antes = await lista(db, A.id);
  assert.equal(antes.podePausar, true);
  const m = daParcela(antes, c.parcelas[0], "PARCELA_ANTES")[0];
  assert.equal(m.parcelas.length, 2, "duas parcelas, uma mensagem");
  const linhas = async () => (await db.query<{ alcance: string; valendo: boolean }>("SELECT alcance, desfeita_em IS NULL AS valendo FROM lembrete_pausas WHERE empresa_id = $1::uuid ORDER BY criada_em, id", [A.id])).rows;

  // Uma mensagem: só ela sai, sem texto para copiar, e as outras não mudam de dia.
  const pausada = await decidir({ acao: "pausar", chaves: m.chaves, alcance: "MENSAGEM" });
  const linha = pausada.impedidas.find((x) => x.chave === m.chave)!;
  assert.deepEqual([linha.motivo, linha.texto, linha.parcelas.length, linha.envio], ["PAUSADO_MENSAGEM", null, 2, m.envio]);
  const semEla = antes.livres.filter((x) => x.chave !== m.chave).map((x) => [x.chave, x.envio]);
  assert.deepEqual(pausada.livres.map((x) => [x.chave, x.envio]), semEla);
  assert.deepEqual(await lista(db, A.id), pausada, "o que a rota devolve é o que a tela lê depois");
  assert.deepEqual(await linhas(), [{ alcance: "MENSAGEM", valendo: true }, { alcance: "MENSAGEM", valendo: true }], "uma por parcela");
  await assert.rejects(decidir({ acao: "pausar", chaves: m.chaves, alcance: "MENSAGEM" }), recusado("LEMBRETE_MUDOU", 409), "outro clique na mesma mensagem recebe a lista nova");
  assert.equal((await linhas()).length, 2);
  // Tela velha: a mensagem precisa juntar exatamente o que a pessoa viu, e a volta aponta pausas que existem.
  const voltarM = { acao: "voltar" as const, pausas: linha.pausas };
  await assert.rejects(decidir({ acao: "pausar", chaves: [...m.chaves, `PARCELA_ANTES:${randomUUID()}:${VENCE}`], alcance: "MENSAGEM" }), recusado("LEMBRETE_MUDOU", 409));
  await assert.rejects(decidir({ acao: "pausar", clienteId: randomUUID(), alcance: "FAMILIA" }), recusado("LEMBRETE_MUDOU", 409));
  await assert.rejects(decidir({ acao: "voltar", pausas: [linha.pausas[0]] }), recusado("LEMBRETE_MUDOU", 409), "metade da mensagem");
  await assert.rejects(decidir({ acao: "voltar", pausas: [randomUUID()] }), recusado("LEMBRETE_MUDOU", 409));

  // Outra empresa não alcança a mensagem, nem pedindo a empresa alheia.
  await assert.rejects(decidir(voltarM, B), recusado("LEMBRETE_MUDOU", 409));
  await assert.rejects(decidirLembrete(B.sessao as never, A.id, voltarM, ctx()));
  assert.deepEqual(await lista(db, A.id), pausada, "nada mudou, e a mensagem do dia continua livre");
  assert.equal(daParcela(pausada, c.parcelas[0], "PARCELA_NO_DIA")[0].motivo, null);

  const voltou = await decidir(voltarM);
  assert.deepEqual(voltou, antes, "voltar devolve a lista inteira de antes");
  assert.deepEqual(await decidir(voltarM), antes, "repetir a volta não é erro");
  assert.deepEqual((await linhas()).map((x) => x.valendo), [false, false], "a história fica");

  // Pausar, outra pessoa voltar e o primeiro pedido chegar de novo: a decisão mais nova fica.
  for (const pedido of [{ acao: "pausar" as const, operacao: randomUUID(), alcance: "MENSAGEM" as const, chaves: m.chaves }, { acao: "pausar" as const, operacao: randomUUID(), alcance: "FAMILIA" as const, clienteId: c.cliente }]) {
    const feita = (await decidir(pedido)).impedidas.find((x) => x.chave === m.chave)!;
    // Duas pessoas ao mesmo tempo: a segunda é recusada, não recebe um sucesso sem registro.
    await assert.rejects(decidir({ ...pedido, operacao: randomUUID() }), recusado("LEMBRETE_MUDOU", 409), "pausada por outro pedido");
    if (pedido.alcance === "MENSAGEM") {
      const [k1, k2] = pedido.chaves, k3 = daParcela(antes, outra.parcelas[0], "PARCELA_ANTES")[0].chaves[0];
      assert.deepEqual((await decidir({ ...pedido, chaves: [k2, k1] })).impedidas.find((x) => x.chave === m.chave), feita, "a ordem não importa");
      for (const chaves of [[k1], [k2], [k1, k3], [k3, k2], [k1, k2, k3]]) await assert.rejects(decidir({ ...pedido, chaves }), recusado("LEMBRETE_MUDOU", 409), "a operação vale para o grupo inteiro");
    }
    assert.deepEqual(await decidir({ acao: "voltar", pausas: feita.pausas }), antes);
    const n = (await linhas()).length;
    assert.deepEqual(await decidir(pedido), antes, "o pedido repetido não pausa de novo");
    assert.equal((await linhas()).length, n);
    // O id de uma linha da pausa não é a operação: usado como tal, é um pedido novo, e pausa de verdade.
    for (const id of feita.pausas) {
      const nova = (await decidir({ ...pedido, operacao: id })).impedidas.find((x) => x.chave === m.chave)!;
      assert.match(nova.motivo!, /^PAUSADO_/);
      assert.deepEqual(await decidir({ acao: "voltar", pausas: nova.pausas }), antes);
    }
    await assert.rejects(decidir({ acao: "pausar", operacao: pedido.operacao, alcance: "MENSAGEM", chaves: daParcela(antes, outra.parcelas[0], "PARCELA_ANTES")[0].chaves }), recusado("LEMBRETE_MUDOU", 409), "a operação é de outro alvo");
  }

  // Família inteira: parcela e festa; a outra família não sente.
  const voltarAvulsa = { acao: "voltar" as const, pausas: (await decidir({ acao: "pausar", chaves: m.chaves, alcance: "MENSAGEM" })).impedidas.find((x) => x.chave === m.chave)!.pausas };
  const pausarFamilia = { acao: "pausar" as const, operacao: randomUUID(), alcance: "FAMILIA" as const, clienteId: c.cliente };
  const familia = await decidir(pausarFamilia);
  assert.deepEqual(await decidir(pausarFamilia), familia, "repetir não empilha");
  // Clique velho para voltar a mensagem não reativa a família.
  await assert.rejects(decidir(voltarAvulsa), recusado("LEMBRETE_MUDOU", 409));
  await assert.rejects(decidir({ acao: "pausar", chaves: m.chaves, alcance: "MENSAGEM" }), recusado("LEMBRETE_MUDOU", 409), "já está pausada");
  const dela = antes.livres.filter((x) => x.clienteId === c.cliente);
  assert.ok(dela.length >= 4 && dela.some((x) => x.festa), "parcela e festa");
  assert.deepEqual(familia.impedidas.filter((x) => x.clienteId === c.cliente).map((x) => [x.chave, x.motivo]), dela.map((x) => [x.chave, "PAUSADO_FAMILIA"]));
  assert.equal(situacao(familia, outra.parcelas[0]), "LIVRE");
  // Parcela nova da família pausada também não entra.
  const voltarFamilia = { acao: "voltar" as const, pausas: familia.impedidas.find((x) => x.chave === m.chave)!.pausas };
  const deNovo = await decidir(voltarFamilia);
  assert.deepEqual(deNovo.impedidas.map((x) => [x.chave, x.motivo]), [[m.chave, "PAUSADO_MENSAGEM"]], "a pausa só da mensagem continua");
  assert.deepEqual(await decidir(voltarFamilia), deNovo, "repetir a volta da família não desfaz a pausa da mensagem");

  // Parcela nova no mesmo vencimento: a tela velha não pausa o que a pessoa não viu.
  const replica = async (sql: string, v: unknown[]) => { await db.query("SET LOCAL session_replication_role = replica"); await db.query(sql, v); await db.query("SET LOCAL session_replication_role = origin"); };
  const n = await contrato(db, A, [{ valor: 50, vencimento: VENCE }, { valor: 60, vencimento: somarDias(VENCE, 7) }]);
  const vista = daParcela(await lista(db, A.id), n.parcelas[0], "PARCELA_ANTES")[0];
  await replica("UPDATE pagamento_parcelas SET vencimento = $2::date WHERE id = $1::uuid", [n.parcelas[1], VENCE]);
  await assert.rejects(decidir({ acao: "pausar", chaves: vista.chaves, alcance: "MENSAGEM" }), recusado("LEMBRETE_MUDOU", 409));
  assert.equal(daParcela(await lista(db, A.id), n.parcelas[1], "PARCELA_ANTES")[0].chaves.length, 2);

  // Mudou o vencimento: é outra mensagem.
  await db.query("SET LOCAL session_replication_role = replica");
  await db.query("UPDATE pagamento_parcelas SET vencimento = $2::date WHERE id = ANY ($1::uuid[])", [c.parcelas, somarDias(VENCE, 1)]);
  await db.query("SET LOCAL session_replication_role = origin");
  assert.ok(!(await lista(db, A.id)).impedidas.some((x) => x.motivo === "PAUSADO_MENSAGEM"));

  // Quem decidiu fica registrado.
  const auditoria = (await db.query<{ acao: string; usuario: string; n: number }>("SELECT acao, usuario_id::text AS usuario, count(*)::int AS n FROM auditoria WHERE origem = 'LEMBRETES' GROUP BY 1, 2 ORDER BY 1")).rows;
  assert.deepEqual(auditoria, [{ acao: "LEMBRETE_PAUSADO", usuario: A.gestor, n: 8 }, { acao: "LEMBRETE_VOLTOU", usuario: A.gestor, n: 7 }]);

  // O banco recusa o que o serviço nunca faz.
  const sql = "INSERT INTO lembrete_pausas (empresa_id, cliente_id, alcance, tipo, parcela_id, referencia, criada_por, operacao) VALUES ($1::uuid, $2::uuid, 'MENSAGEM', 'PARCELA_ANTES', $3::uuid, $4::date, $5::uuid, gen_random_uuid())";
  await recusa(db, sql, [A.id, c.cliente, outra.parcelas[0], VENCE, A.gestor], /a parcela não é desta família/);
  await recusa(db, sql, [B.id, c.cliente, c.parcelas[0], VENCE, B.gestor], /a família não é desta empresa/);
  await recusa(db, "INSERT INTO lembrete_pausas (empresa_id, cliente_id, alcance, tipo, criada_por, operacao) VALUES ($1::uuid, $2::uuid, 'FAMILIA', 'FESTA', $3::uuid, gen_random_uuid())", [A.id, c.cliente, A.gestor], /kidmais188_pausa_alvo/);
  const festaDaOutra = await umId(db, "SELECT id FROM festas WHERE contrato_id = $1::uuid", [outra.contrato]);
  await recusa(db, "INSERT INTO lembrete_pausas (empresa_id, cliente_id, alcance, tipo, festa_id, referencia, criada_por, operacao) VALUES ($1::uuid, $2::uuid, 'MENSAGEM', 'FESTA', $3::uuid, $4::date, $5::uuid, gen_random_uuid())", [A.id, c.cliente, festaDaOutra, VENCE, A.gestor], /a festa não é desta família/);
  await recusa(db, "DELETE FROM lembrete_pausas", [], /pausa não é apagada/);
  await recusa(db, "UPDATE lembrete_pausas SET desfeita_em = NULL, desfeita_por = NULL WHERE desfeita_em IS NOT NULL", [], /só pode ser desfeita, uma vez/);
  await recusa(db, "TRUNCATE lembrete_pausas", [], /não aceita TRUNCATE/);
}));

test("a hora é a de quando a vez chega: quem esperou a trava e passou das 18h não decide pela lista de hoje", { skip: !opt(), timeout: 300_000 }, () => preparar(async (db, A) => {
  const dia = "2030-01-16", as17 = new Date(`${dia}T20:00:00Z`), as18 = new Date(`${dia}T21:00:01Z`);
  const c = await contrato(db, A, [{ valor: 100, vencimento: dia }], { evento: "2030-06-01" });
  const deHoje = (await listarLembretes(db as never, A.id, as17)).livres.find((x) => x.parcelas.some((p) => p.parcelaId === c.parcelas[0]))!;
  assert.equal(deHoje.envio, dia);
  const consultas: string[] = [];
  const original = db.query.bind(db) as (...a: unknown[]) => unknown;
  (db as { query: unknown }).query = (...a: unknown[]) => { consultas.push(String((a[0] as { text?: string })?.text ?? a[0])); return original(...a); };
  try {
    const relogio = () => { assert.ok(consultas.some((q) => /empresas[\s\S]*FOR (NO KEY )?UPDATE/.test(q)), "a hora só é lida com a empresa travada"); return as18; };
    await assert.rejects(decidirLembrete(A.sessao as never, null, { acao: "pausar", operacao: randomUUID(), alcance: "MENSAGEM", chaves: deHoje.chaves }, ctx(), relogio), recusado("LEMBRETE_MUDOU", 409));
  } finally { (db as { query: unknown }).query = original; }
  await decidirLembrete(A.sessao as never, null, { acao: "pausar", operacao: randomUUID(), alcance: "MENSAGEM", chaves: deHoje.chaves }, ctx(), () => as17);
}));

test("liberar: só o Pix que a pessoa viu e conferiu; fato novo segura de novo; nenhum dinheiro é gravado", { skip: !opt(), timeout: 600_000 }, () => preparar(async (db, A, decidir) => {
  const sim = criarSimuladorAsaas({ hoje: () => HOJE });
  const deps = (): Deps => ({ env: ENV, fetch: sim.fetch, agora: () => new Date(), transacao: transacaoSalva(db) });
  const conectar = () => conectarProvedorPix(deps(), A.sessao as never, A.id, { credencial: "cred-lb", provedor: "FALSO" }, ctx());
  const emitir = async (parcela: string) => {
    const r = await emitirPixDaParcela(deps(), A.id, parcela);
    assert.equal(r.ok, true, JSON.stringify(r));
    return (await db.query<{ id: string; externo: string }>("SELECT id::text, id_externo AS externo FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid ORDER BY criado_em DESC LIMIT 1", [parcela])).rows[0];
  };
  const dinheiro = async () => Number((await db.query("SELECT count(*)::int AS n FROM pagamento_recebimentos")).rows[0].n);
  const presa = (l: Lista, parcela: string) => l.impedidas.find((x) => x.parcelas.some((p) => p.parcelaId === parcela))!;
  await conectar();
  const c = await contrato(db, A, [{ valor: 100, vencimento: VENCE }]), d = await contrato(db, A, [{ valor: 100, vencimento: VENCE }]);
  const p = c.parcelas[0], q = d.parcelas[0];

  // Pix para conferir não se libera: primeiro alguém olha em Contas a receber.
  const conferir = async (parcela: string) => {
    const e = await emitir(parcela);
    sim.pagar("cred-lb", e.externo, { liquido: 98 });
    sim.estornar("cred-lb", e.externo, 100);
    assert.equal(await conciliarCobranca(deps(), A.id, e.id), "CONFERIR");
    return (await db.query<{ id: string; revisao: number }>("SELECT id::text, revisao FROM pix_a_conferir WHERE parcela_id = $1::uuid AND estado = 'ABERTO'", [parcela])).rows[0];
  };
  const l1 = await conferir(p);
  const aberta = await lista(db, A.id);
  assert.deepEqual([presa(aberta, p).motivo, presa(aberta, p).liberar], ["PIX_CONFERIR", null]);
  await assert.rejects(decidir({ acao: "liberar", parcelaId: p, fatos: [{ origem: "CONFERENCIA", id: l1.id }] }), recusado("LEMBRETE_MUDOU", 409));
  assert.equal((await jaConferi(deps(), A.sessao as never, { linhaId: l1.id, revisao: l1.revisao })).ok, true);

  const conferida = presa(await lista(db, A.id), p);
  assert.deepEqual([conferida.motivo, conferida.liberar], ["PIX_CONFERIDO_SEM_BAIXA", { parcelaId: p, fatos: [{ origem: "CONFERENCIA", id: l1.id }] }]);
  await assert.rejects(decidir({ acao: "liberar", parcelaId: p, fatos: [{ origem: "CONFERENCIA", id: randomUUID() }] }), recusado("LEMBRETE_MUDOU", 409), "fato que não é o da tela");
  const pedido = { acao: "liberar" as const, ...conferida.liberar! };
  assert.ok(pedidoLembrete.safeParse({ ...pedido, fatos: Array.from({ length: 120 }, () => ({ origem: "COBRANCA", id: randomUUID() })) }).success, "a rota aceita quantos fatos a tela mostrar");
  const antes = await dinheiro();
  // Chegou um impedimento novo com a janela aberta: o motivo mostrado é o mesmo, mas já não se libera.
  const festaId = await umId(db, "SELECT id FROM festas WHERE contrato_id = $1::uuid", [c.contrato]);
  for (const chega of [
    () => db.query("INSERT INTO area_familia_avisos_pagamento (festa_id, empresa_id, pessoa_id, parcela_id, parcela_numero, saldo_centavos) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 1, 10000)", [festaId, A.id, randomUUID(), p]),
    () => db.query("UPDATE parcela_cobrancas_pix SET sem_conclusao_desde = clock_timestamp(), estado = 'ATIVA', motivo_cancelamento = NULL WHERE parcela_id = $1::uuid", [p]),
  ]) {
    await db.query("SAVEPOINT chega");
    await db.query("SET LOCAL session_replication_role = replica");
    await chega();
    await db.query("SET LOCAL session_replication_role = origin");
    const x = presa(await lista(db, A.id), p);
    assert.deepEqual([x.motivo, x.liberar], ["PIX_CONFERIDO_SEM_BAIXA", null]);
    await assert.rejects(decidir(pedido), recusado("LEMBRETE_MUDOU", 409));
    await db.query("ROLLBACK TO SAVEPOINT chega");
  }
  const solta = await decidir(pedido);
  assert.equal(situacao(solta, p), "LIVRE");
  assert.match(daParcela(solta, p)[0].texto!, /100,00/, "a cobrança continua pelo valor inteiro");
  assert.deepEqual(await decidir(pedido), solta, "repetir não é erro");
  assert.equal(await dinheiro(), antes);

  // Outro Pix na mesma parcela: segura de novo, e a liberação antiga não vale para ele.
  const l2 = await conferir(p);
  assert.equal(situacao(await lista(db, A.id), p), "PIX_CONFERIR");
  assert.equal((await jaConferi(deps(), A.sessao as never, { linhaId: l2.id, revisao: l2.revisao })).ok, true);
  const nova = presa(await lista(db, A.id), p);
  assert.deepEqual(nova.liberar!.fatos, [{ origem: "CONFERENCIA", id: l2.id }], "só o que ainda não foi liberado");
  const comNova = await lista(db, A.id);
  assert.deepEqual(await decidir(pedido), comNova, "o pedido antigo repetido não é erro, e a parcela segue presa pelo Pix novo");
  await assert.rejects(decidir({ ...pedido, fatos: [...pedido.fatos, ...nova.liberar!.fatos] }), recusado("LEMBRETE_MUDOU", 409));

  // Conta desligada com Pix aberto: libera, e um pagamento descoberto depois segura outra vez.
  const e3 = await emitir(q);
  await desconectarProvedorPix(deps(), A.sessao as never, A.id, ctx());
  const desligada = presa(await lista(db, A.id), q);
  assert.deepEqual([desligada.motivo, desligada.liberar!.fatos], ["PIX_DESCONECTADO", [{ origem: "COBRANCA", id: e3.id }]]);
  // A conferência da outra parcela com o MESMO id da cobrança: liberar uma não solta a outra.
  await db.query("SET LOCAL session_replication_role = replica");
  await db.query("UPDATE pix_a_conferir SET id = $2::uuid WHERE id = $1::uuid", [l2.id, e3.id]);
  await db.query("SET LOCAL session_replication_role = origin");
  const soltaQ = await decidir({ acao: "liberar", ...desligada.liberar! });
  assert.deepEqual([situacao(soltaQ, q), situacao(soltaQ, p)], ["LIVRE", "PIX_CONFERIDO_SEM_BAIXA"]);
  await assert.rejects(decidir({ acao: "liberar", parcelaId: q, fatos: [{ origem: "CONFERENCIA", id: e3.id }] }), recusado("LEMBRETE_MUDOU", 409), "origem trocada não é repetição");
  sim.pagar("cred-lb", e3.externo, { liquido: 98 });
  await conectar();
  assert.equal(await conciliarCobranca(deps(), A.id, e3.id), "CONFERIR");
  assert.equal(situacao(await lista(db, A.id), q), "PIX_CONFERIR", "o dinheiro que apareceu vale mais que a liberação");

  // Sem resposta do Asaas não tem botão: o sistema ainda está tentando.
  const s = await contrato(db, A, [{ valor: 100, vencimento: VENCE }]);
  const e4 = await emitir(s.parcelas[0]);
  await db.query("UPDATE parcela_cobrancas_pix SET sem_conclusao_desde = clock_timestamp() WHERE id = $1::uuid", [e4.id]);
  const semResposta = presa(await lista(db, A.id), s.parcelas[0]);
  assert.deepEqual([semResposta.motivo, semResposta.liberar], ["PIX_SEM_RESPOSTA", null]);

  const inserir = "INSERT INTO lembrete_liberacoes (empresa_id, parcela_id, conferencia_id, cobranca_id, liberada_por) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid)";
  await recusa(db, inserir, [A.id, q, l2.id, null, A.gestor], /já conferido desta parcela/);
  await recusa(db, inserir, [A.id, s.parcelas[0], null, e4.id, A.gestor], /conta desligada desta parcela/);
  await recusa(db, inserir, [A.id, p, e3.id, e4.id, A.gestor], /conta desligada|kidmais188_liberacao_fato/);
  await recusa(db, "UPDATE lembrete_liberacoes SET liberada_em = now()", [], /não aceita UPDATE/);
  await recusa(db, "DELETE FROM lembrete_liberacoes", [], /não aceita DELETE/);
  assert.equal(await dinheiro(), antes);
}));
