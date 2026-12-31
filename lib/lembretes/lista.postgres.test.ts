import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { codigo, novaEmpresaCom, contrato, transacaoSalva, instalarPool, executor, umId, opt, ENV, HOJE, VENCE, somarDias, criarSimuladorAsaas, conectarProvedorPix, desconectarProvedorPix, emitirPixDaParcela, conciliarCobranca, confirmarRecebimentoPix, jaConferi, linhasAbertasPix, registrarRecebimentoPagamento, listarLembretes, lista, situacao, type Deps } from "./fixture.postgres.test-apoio.ts";

/**
 * Lembretes (fatia 1a) no PostgreSQL DESCARTÁVEL: a lista sobre contratos formalizados e o caminho real do Pix do Asaas
 * (emitir, pagar no simulador, a rotina perceber, a pessoa confirmar ou marcar "Já conferi"). Nenhuma rede. Tudo numa
 * transação externa nunca confirmada; a lista roda em subtransação READ ONLY, como na rota: se gravasse, falharia.
 */

/** Identidade sintética da suíte (senha em formato válido que não autentica). */
const usuario = (db: Client) =>
  umId(db, `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Teste Pix', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id`,
    [`${codigo()}@example.test`, `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`]);
const novaEmpresa = (db: Client) => novaEmpresaCom(db, usuario);
test("lembretes: a lista acompanha o Pix do Asaas do começo ao fim, sem gravar nada", { skip: !opt(), timeout: 600_000 }, async () => {
  const cliente = await conectarDescartavel();
  const db = cliente as unknown as Client;
  const flag = process.env.PIX_PARCELA_PROVEDOR_ENABLED;
  process.env.PIX_PARCELA_PROVEDOR_ENABLED = "on";
  try {
    await db.query("BEGIN");
    instalarPool(db);
    const sim = criarSimuladorAsaas({ hoje: () => HOJE });
    const transacao = transacaoSalva(db);
    const deps = (): Deps => ({ env: ENV, fetch: sim.fetch, agora: () => new Date(), transacao });
    const A = await novaEmpresa(db);
    const B = await novaEmpresa(db);
    const c = await contrato(db, A, [{ valor: 100, vencimento: VENCE }, { valor: 200, vencimento: somarDias(VENCE, 60) }]);
    const outra = await contrato(db, A, [{ valor: 300, vencimento: VENCE }]);

    // Sem conta no Asaas: a lista funciona e a tela sabe avisar que o Pix não é percebido.
    const antes = await lista(db, A.id);
    assert.equal(antes.pix, "DESLIGADO");
    assert.equal(situacao(antes, c.parcelas[0]), "LIVRE");
    assert.equal(situacao(antes, c.parcelas[1]), null, "fora dos 30 dias");
    assert.deepEqual(await lista(db, A.id), antes, "repetir dá a mesma lista");
    const m = antes.livres.find((x) => x.parcelas[0]?.parcelaId === c.parcelas[0])!;
    assert.deepEqual([m.parcelas[0].numero, m.parcelas[0].total, m.parcelas[0].saldoCentavos, m.vencimento], [1, 2, 10000, VENCE]);
    assert.match(m.texto!, /parcela 1 de 2/);
    const deB = await lista(db, B.id);
    assert.deepEqual([deB.livres, deB.impedidas, deB.vencidas.quantidade], [[], [], 0], "outra empresa não vê nada");

    await conectarProvedorPix(deps(), A.sessao as never, A.id, { credencial: "cred-lb", provedor: "FALSO" }, { requestId: randomUUID() });
    assert.equal((await lista(db, A.id)).pix, "LIGADO");
    process.env.PIX_PARCELA_PROVEDOR_ENABLED = "off";
    assert.equal((await lista(db, A.id)).pix, "SO_ANTIGOS", "emissão desligada não é conta desligada");
    process.env.PIX_PARCELA_PROVEDOR_ENABLED = "on";

    // Pix gerado e não pago: ainda pode lembrar.
    const emitir = async (parcela: string) => {
      const r = await emitirPixDaParcela(deps(), A.id, parcela);
      assert.equal(r.ok, true, JSON.stringify(r));
      return (await db.query<{ id: string; externo: string }>("SELECT id::text, id_externo AS externo FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid ORDER BY criado_em DESC LIMIT 1", [parcela])).rows[0];
    };
    const e1 = await emitir(c.parcelas[0]);
    assert.equal(situacao(await lista(db, A.id), c.parcelas[0]), "LIVRE", "P4: gerado e não pago");

    // Emissão cuja resposta se perdeu: segura já, antes de qualquer conciliação.
    const incerta = await contrato(db, A, [{ valor: 100, vencimento: VENCE }]);
    // A resposta do POST se perde e nenhuma consulta depois dele conclui.
    let postou = false;
    const perdida = async (...a: Parameters<typeof sim.fetch>) => {
      if (postou) throw new Error("sem rede");
      const r = await sim.fetch(...a);
      if (a[1]?.method === "POST" && /\/payments$/.test(String(a[0]))) { postou = true; throw new Error("resposta perdida"); }
      return r;
    };
    await emitirPixDaParcela({ ...deps(), fetch: perdida as typeof fetch }, A.id, incerta.parcelas[0]).catch(() => null);
    assert.ok(postou);
    const estado = (await db.query<{ estado: string; marca: string | null }>("SELECT estado, sem_conclusao_desde::text AS marca FROM parcela_cobrancas_pix WHERE parcela_id = $1::uuid", [incerta.parcelas[0]])).rows;
    assert.deepEqual(estado, [{ estado: "INCERTA", marca: null }]);
    assert.equal(situacao(await lista(db, A.id), incerta.parcelas[0]), "PIX_SEM_RESPOSTA");

    // Provedor sem resposta (P5) e, voltando, livre de novo.
    await db.query("UPDATE parcela_cobrancas_pix SET sem_conclusao_desde = clock_timestamp() WHERE id = $1::uuid", [e1.id]);
    assert.equal(situacao(await lista(db, A.id), c.parcelas[0]), "PIX_SEM_RESPOSTA");
    await db.query("UPDATE parcela_cobrancas_pix SET sem_conclusao_desde = NULL WHERE id = $1::uuid", [e1.id]);

    // Pago: a rotina percebe e segura só esta parcela (P1); o clique dá baixa e ela some (P2).
    sim.pagar("cred-lb", e1.externo, { liquido: 98.5 });
    assert.equal(await conciliarCobranca(deps(), A.id, e1.id), "PRONTO");
    const recebido = await lista(db, A.id);
    assert.equal(situacao(recebido, c.parcelas[0]), "PIX_PRONTO");
    assert.equal(recebido.impedidas.find((x) => x.motivo === "PIX_PRONTO")!.texto, null, "sem texto de cobrança para copiar");
    assert.equal(situacao(recebido, outra.parcelas[0]), "LIVRE");
    const aberta = async (parcela: string) => (await db.query<{ id: string; revisao: number }>("SELECT id::text, revisao FROM pix_a_conferir WHERE parcela_id = $1::uuid AND estado = 'ABERTO'", [parcela])).rows[0];
    const abertas = await linhasAbertasPix(deps(), A.sessao as never);
    assert.equal(abertas.ok, true);
    const l1 = await aberta(c.parcelas[0]);
    const confirmado = await confirmarRecebimentoPix(deps(), A.sessao as never, { linhaId: l1.id, revisao: l1.revisao }, { token: A.token, requestId: randomUUID() });
    assert.equal(confirmado.ok, true, JSON.stringify(confirmado));
    assert.equal(situacao(await lista(db, A.id), c.parcelas[0]), null, "paga: some das duas abas");

    // "Já conferi" não é dinheiro: a parcela continua aberta e segurada (P3) até haver baixa.
    const e2 = await emitir(outra.parcelas[0]);
    sim.pagar("cred-lb", e2.externo, { liquido: 298 });
    sim.estornar("cred-lb", e2.externo, 100);
    assert.equal(await conciliarCobranca(deps(), A.id, e2.id), "CONFERIR");
    assert.equal(situacao(await lista(db, A.id), outra.parcelas[0]), "PIX_CONFERIR");
    const l2 = await aberta(outra.parcelas[0]);
    const visto = await jaConferi(deps(), A.sessao as never, { linhaId: l2.id, revisao: l2.revisao });
    assert.equal(visto.ok, true, JSON.stringify(visto));
    assert.equal(situacao(await lista(db, A.id), outra.parcelas[0]), "PIX_CONFERIDO_SEM_BAIXA");
    // Recebimento parcial registrado antes do clique: vale a hora em que foi confirmado, não a do registro.
    await db.query("SAVEPOINT parcial");
    await db.query("SET LOCAL session_replication_role = replica");
    const rec = await umId(db, `INSERT INTO pagamento_recebimentos (pagamento_id, valor_bruto, meio_pagamento, recebido_em, status, criado_em, confirmado_em)
      SELECT pl.pagamento_id, 100, 'PIX', now(), 'CONFIRMADO', now() - interval '1 day', now() - interval '1 day' FROM pagamento_parcelas pp JOIN pagamento_planos pl ON pl.id = pp.plano_id WHERE pp.id = $1::uuid RETURNING id`, [outra.parcelas[0]]);
    await db.query("INSERT INTO pagamento_recebimento_alocacoes (recebimento_id, parcela_id, valor_alocado) VALUES ($1::uuid, $2::uuid, 100)", [rec, outra.parcelas[0]]);
    assert.equal(situacao(await lista(db, A.id), outra.parcelas[0]), "PIX_CONFERIDO_SEM_BAIXA", "confirmado antes do clique não libera");
    await db.query("UPDATE pagamento_recebimentos SET confirmado_em = clock_timestamp() WHERE id = $1::uuid", [rec]);
    const saldo = await lista(db, A.id);
    assert.equal(situacao(saldo, outra.parcelas[0]), "LIVRE");
    assert.equal(saldo.livres.find((x) => x.parcelas[0]?.parcelaId === outra.parcelas[0])!.parcelas[0].saldoCentavos, 20_000, "só o que falta");
    await db.query("ROLLBACK TO SAVEPOINT parcial");

    // Conta desligada com QR aberto: ninguém perceberia o pagamento. Segura também depois de reconectar, antes da conciliação.
    const terceira = await contrato(db, A, [{ valor: 100, vencimento: VENCE }]);
    const e3 = await emitir(terceira.parcelas[0]);
    await desconectarProvedorPix(deps(), A.sessao as never, A.id, { requestId: randomUUID() });
    const desligada = await lista(db, A.id);
    assert.equal(situacao(desligada, terceira.parcelas[0]), "PIX_DESCONECTADO");
    assert.equal(situacao(desligada, outra.parcelas[0]), "PIX_CONFERIDO_SEM_BAIXA", "o que uma pessoa já olhou prevalece");
    assert.equal(desligada.pix, "DESLIGADO");
    sim.pagar("cred-lb", e3.externo, { liquido: 98 });
    await conectarProvedorPix(deps(), A.sessao as never, A.id, { credencial: "cred-lb", provedor: "FALSO" }, { requestId: randomUUID() });
    assert.equal(situacao(await lista(db, A.id), terceira.parcelas[0]), "PIX_DESCONECTADO", "pago enquanto desligada: não libera ao reconectar");
    assert.equal(await conciliarCobranca(deps(), A.id, e3.id), "CONFERIR");
    assert.equal(situacao(await lista(db, A.id), terceira.parcelas[0]), "PIX_CONFERIR");
  } finally {
    if (flag === undefined) delete process.env.PIX_PARCELA_PROVEDOR_ENABLED; else process.env.PIX_PARCELA_PROVEDOR_ENABLED = flag;
    delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
    await encerrarDescartavel(db);
  }
});

test("lembretes: baixa manual, cancelamento, PARAR, sem telefone, 'Já paguei', vencida e festa", { skip: !opt(), timeout: 600_000 }, async () => {
  const cliente = await conectarDescartavel();
  const db = cliente as unknown as Client;
  try {
    await db.query("BEGIN");
    instalarPool(db);
    const A = await novaEmpresa(db);
    const um = (opcoes: Parameters<typeof contrato>[3] = {}, vencimento = VENCE) => contrato(db, A, [{ valor: 100, vencimento }], opcoes);
    const semGatilhos = async (sql: string, valores: unknown[]) => {
      await db.query("SET LOCAL session_replication_role = replica");
      assert.equal((await db.query(sql, valores)).rowCount, 1);
      await db.query("SET LOCAL session_replication_role = origin");
    };

    const parcial = await um();
    const baixar = (valor: number) => registrarRecebimentoPagamento({
      pagamentoId: parcial.pagamento, meioPagamento: "PIX", valorBruto: valor, recebidoEm: HOJE, chaveIdempotencia: randomUUID(),
      metadataProvedor: { forma: "PIX" }, confirmarAgora: true, alocacoes: [{ parcelaId: parcial.parcelas[0], valor }],
    }, { token: A.token, usuarioId: A.gestor, origem: "teste", requestId: randomUUID(), executor: executor(db) });
    await baixar(40);
    const meio = (await lista(db, A.id)).livres.find((x) => x.parcelas[0]?.parcelaId === parcial.parcelas[0])!;
    assert.equal(meio.parcelas[0].saldoCentavos, 6000, "lembra só do que falta");
    assert.match(meio.texto!, /60,00/);
    await baixar(60);
    assert.equal(situacao(await lista(db, A.id), parcial.parcelas[0]), null, "quitada à mão some");
    await semGatilhos("UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE id = $1::uuid", [parcial.contrato]);
    assert.equal(situacao(await lista(db, A.id), parcial.parcelas[0]), null, "paga e depois cancelada não volta como impedida");

    const cancelado = await um({ evento: somarDias(HOJE, 20) });
    await semGatilhos("UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE id = $1::uuid", [cancelado.contrato]);
    const semAssinatura = await um();
    await semGatilhos("UPDATE contratos SET status = 'AGUARDANDO_ASSINATURA', assinado_em = NULL WHERE id = $1::uuid", [semAssinatura.contrato]);
    const semTelefone = await um({ telefone: null });
    const parou = await um({ telefone: "11955990001" });
    await db.query("INSERT INTO marketing_saidas_contato (empresa_id, tipo, valor, origem) VALUES ($1::uuid, 'TELEFONE', '5511955990001', 'RESPOSTA_PARAR')", [A.id]);
    const avisou = await um();
    const festaId = await umId(db, "SELECT id FROM festas WHERE contrato_id = $1::uuid", [avisou.contrato]);
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query("INSERT INTO area_familia_avisos_pagamento (festa_id, empresa_id, pessoa_id, parcela_id, parcela_numero, saldo_centavos) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 1, 10000)",
      [festaId, A.id, randomUUID(), avisou.parcelas[0]]);
    await db.query("SET LOCAL session_replication_role = origin");
    const vencida = await um({}, somarDias(HOJE, -18));
    const comFesta = await um({ evento: somarDias(HOJE, 25) }, somarDias(HOJE, 90));

    const l = await lista(db, A.id);
    assert.equal(situacao(l, cancelado.parcelas[0]), "CONTRATO_CANCELADO");
    assert.equal(l.impedidas.find((x) => x.parcelas[0]?.parcelaId === cancelado.parcelas[0])!.parcelas[0].saldoCentavos, 0, "sem inventar saldo");
    assert.equal(situacao(l, semAssinatura.parcelas[0]), "CONTRATO_SEM_ASSINATURA");
    assert.equal(situacao(l, semTelefone.parcelas[0]), "SEM_TELEFONE");
    assert.equal(situacao(l, parou.parcelas[0]), "PEDIU_PARA_PARAR");
    assert.equal(situacao(l, avisou.parcelas[0]), "FAMILIA_AVISOU");
    assert.equal(situacao(l, vencida.parcelas[0]), null, "vencida não entra na lista");
    assert.deepEqual(l.vencidas, { quantidade: 1, totalCentavos: 10000 });
    assert.ok(l.impedidas.some((x) => x.festa?.contratoId === cancelado.contrato && x.motivo === "CONTRATO_CANCELADO"), "festa cancelada mostra o motivo");
    const festas = l.livres.filter((x) => x.festa?.contratoId === comFesta.contrato);
    assert.deepEqual(festas.map((x) => x.tipo), ["FESTA", "FESTA_SEGUNDA"]);
    assert.match(festas[0].texto!, /para 20 convidados/);

    // Mudou a data da festa: a agenda se refaz sozinha (nada guardado).
    await semGatilhos("UPDATE contrato_versoes SET snapshot = jsonb_set(snapshot, '{evento,data}', to_jsonb($2::text)) WHERE id = $1::uuid", [comFesta.versao, somarDias(HOJE, 28)]);
    const depois = (await lista(db, A.id)).livres.filter((x) => x.festa?.contratoId === comFesta.contrato);
    assert.deepEqual(depois.map((x) => x.festa!.data), [somarDias(HOJE, 28), somarDias(HOJE, 28)]);
    const comParcela = await um({ evento: somarDias(HOJE, 50) });
    await semGatilhos("UPDATE contrato_versoes SET snapshot = jsonb_set(snapshot, '{evento,data}', to_jsonb($2::text)) WHERE id = $1::uuid", [comParcela.versao, somarDias(HOJE, 55)]);
    const remarcada = (await lista(db, A.id)).livres.find((x) => x.parcelas[0]?.parcelaId === comParcela.parcelas[0])!;
    assert.ok(remarcada.texto!.includes(somarDias(HOJE, 55).split("-").reverse().join("/")), "a parcela usa a data nova da festa");

    // Consulta todo dia pela entrada do serviço, com as mesmas parcelas abertas: nunca 4 em 7 dias (Astra r2 e r3).
    await db.query("SAVEPOINT diaria");
    const segunda = Array.from({ length: 7 }, (_, i) => somarDias(HOJE, i + 1)).find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 1)!;
    const recorrente = await contrato(db, A, Array.from({ length: 20 }, (_, i) => ({ valor: 100, vencimento: somarDias(segunda, Math.floor(i / 2) * 7 + (i % 2) * 3) })), { evento: somarDias(HOJE, 300) });
    const liberados: string[] = [];
    for (let dia = HOJE; dia <= somarDias(segunda, 63); dia = somarDias(dia, 1)) {
      const doDia = (await listarLembretes(executor(db), A.id, new Date(`${dia}T12:00:00Z`))).livres;
      liberados.push(...doDia.filter((x) => x.envio === dia && x.clienteId === recorrente.cliente).map((x) => x.envio));
    }
    assert.ok(liberados.length > 20, String(liberados.length));
    for (const d of liberados) assert.ok(liberados.filter((x) => x <= d && x > somarDias(d, -7)).length <= 3, d);
    await db.query("ROLLBACK TO SAVEPOINT diaria");

    // PARAR do atendimento, descadastro e e-mail; e o número de consultas não cresce com as famílias.
    const contar = async () => { let n = 0; const x = executor(db); await listarLembretes({ query: (t, v) => { n += 1; return x.query(t, v); } }, A.id); return n; };
    const consultas = await contar();
    const descadastrou = await um(), porEmail = await um(), noAtendimento = await um({ telefone: "11955990002" });
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query("INSERT INTO marketing_contato_preferencias (empresa_id, cliente_id, descadastrado_em, descadastro_origem) VALUES ($1::uuid, $2::uuid, now(), 'EQUIPE')", [A.id, descadastrou.cliente]);
    // Só na conversa, sem DDI e sem a marca de saída: a leitura em lote também alcança.
    await db.query("INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, nao_contatar) VALUES ($1::uuid, 'staging', '11955990002', true)", [A.id]);
    await db.query("SET LOCAL session_replication_role = origin");
    await db.query("UPDATE clientes SET email = 'Parou@Exemplo.test' WHERE id = $1::uuid", [porEmail.cliente]);
    await db.query("INSERT INTO marketing_saidas_contato (empresa_id, tipo, valor, origem) VALUES ($1::uuid, 'EMAIL', 'parou@exemplo.test', 'EQUIPE')", [A.id]);
    const fim = await lista(db, A.id);
    assert.equal(situacao(fim, descadastrou.parcelas[0]), "PEDIU_PARA_PARAR");
    assert.equal(situacao(fim, porEmail.parcelas[0]), "PEDIU_PARA_PARAR");
    assert.equal(situacao(fim, noAtendimento.parcelas[0]), "PEDIU_PARA_PARAR");
    assert.equal(await contar(), consultas);
  } finally {
    delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
    await encerrarDescartavel(db);
  }
});
