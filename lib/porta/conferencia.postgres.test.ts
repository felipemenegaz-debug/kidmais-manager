import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { EQUIPE, GESTAO, empresa, evento, exigir, festa, id, opt, root, usuarioCom, type CriarIdentidade } from "./fixture.postgres.test-apoio.ts";

const criar: CriarIdentidade = async (db, email, senha, papel) => id(db, `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Usuário PF', $2, $3, true) RETURNING id`, [email, senha, papel]);
const usuario = usuarioCom(criar);

/**
 * Conferência da festa e cobrança separada (190, F2) no PostgreSQL REAL, com os serviços de produção e COMMITs de verdade. Na 187, sem a
 * tabela, a conta aparece e fechar responde 503.
 */
type Conta = { pagantes: number; acima: number; contratados: number | null; adultos: number; criancas: number; semConvite: number };
type Decisao = { id: string; decisao: string; pagantes: number; quantidade: number | null; valorCentavos: number | null; recebidoCentavos: number; mudou: boolean; cancelada: { motivo: string } | null };
type Tela = { instalada: boolean; cancelada: boolean; podeConferir: boolean; aberta: boolean; contagem: Conta; chegadas: number; marcacoes: number; assinatura: string; valorContratoCentavos: number | null; vencimentoSugerido: string;
  repetidas: Array<{ chave: string; confirmados: number; marcacoes: Array<{ id: string }> }>; conferencia: Decisao | null; anteriores: Decisao[] };
type Recebivel = { id: string; origem: string; festaId: string | null; status: string; valorCentavos: number; saldoCentavos: number; cliente: string };

test("Conferência (190) no banco real: contar, cobrar, não cobrar, cancelar, repetir e concorrer", { skip: !opt(), timeout: 300_000 }, async (t) => {
  const db = await conectarDescartavel() as unknown as Client;
  const conexoes: Client[] = [], livres: Client[] = [], fila: Array<(c: Client) => void> = [];
  const antes = { porta: process.env.PORTA_FESTA_ENABLED, liquida: process.env.FINANCEIRO_LIQUIDACAO_ATIVA };
  process.env.PORTA_FESTA_ENABLED = "true"; process.env.FINANCEIRO_LIQUIDACAO_ATIVA = "true";
  try {
    for (let n = 0; n < 6; n++) { const c = await conectarDescartavel({ travar: false }) as unknown as Client; conexoes.push(c); livres.push(c); }
    const soltar = (c: Client) => { const f = fila.shift(); if (f) f(c); else livres.push(c); };
    const pegar = async () => livres.pop() ?? await new Promise<Client>((ok) => fila.push(ok));
    (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool = {
      query: async (sql: string, v?: unknown[]) => { const c = await pegar(); try { return await c.query(sql, v); } finally { soltar(c); } },
      connect: async () => { const c = await pegar(); return { query: (sql: string, v?: unknown[]) => c.query(sql, v), release: () => soltar(c) }; },
    };
    const porta = exigir(resolve(root, "lib/porta/service.ts")) as { comandarPorta(f: string, raw: unknown, c: unknown): Promise<{ id: string }>; consultarResumoDaPorta(f: string, c: unknown): Promise<{ contagem: { pagantes: number; acima: number } | null; podeConferir: boolean; conferencia: { decisao: string; mudou: boolean } | null } | null> };
    const svc = exigir(resolve(root, "lib/porta/conferencia.ts")) as { consultarConferencia(f: string, c: unknown): Promise<Tela>; comandarConferencia(f: string, raw: unknown, c: unknown): Promise<{ id: string; repetida: boolean }> };
    const fin = exigir(resolve(root, "lib/financeiro/servico.ts")) as { listarRecebiveis(tx: unknown, e: string, hoje: string): Promise<Recebivel[]>; financeiroDaFesta(tx: unknown, e: string, f: string, hoje: string): Promise<{ separadas: Recebivel[]; recebimentos: Recebivel[]; valorContratadoCentavos: number }> };
    const p2 = exigir(resolve(root, "lib/financeiro/escritor-p2.ts")) as { liquidarEntradaManual(tx: unknown, e: string, u: string, hoje: string, i: unknown): Promise<{ id: string }> };
    const banco = exigir(resolve(root, "lib/db/postgres.ts")) as { withTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> };
    const { hojeBrasilia } = exigir(resolve(root, "lib/financeiro/calculos.ts")) as { hojeBrasilia(): string };
    const hoje = hojeBrasilia();

    const ctx = (u: { token: string }) => ({ token: u.token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null });
    const recusa = (p: Promise<unknown>, status: number, re: RegExp, rotulo: string) => assert.rejects(p, (e: { status?: number; httpStatus?: number; message: string }) => {
      assert.equal(e.status ?? e.httpStatus, status, `${rotulo}: ${e.message}`); assert.match(e.message, re, rotulo); return true;
    }, rotulo);
    const gravar = async <T>(fn: () => Promise<T>) => { await db.query("BEGIN"); try { const r = await fn(); await db.query("COMMIT"); return r; } catch (e) { await db.query("ROLLBACK"); throw e; } };
    /** Fixture do contrato assinado; as guardas diferidas da formalização não são o objeto aqui. */
    const novaFesta = (e: string, u: string, emHoras: number, contratados: number | null = 5, modelo = "FESTA_COMPLETA_V2") => gravar(async () => { await db.query("SET LOCAL session_replication_role = replica"); return festa(db, e, u, evento(emHoras), contratados, modelo); });

    const A = await gravar(() => empresa(db)), B = await gravar(() => empresa(db));
    const gestao = await gravar(() => usuario(db, [{ empresa: A, capacidades: GESTAO }]));
    const equipe = await gravar(() => usuario(db, [{ empresa: A, papel: "ADMINISTRATIVO", capacidades: EQUIPE }], "ADMINISTRATIVO"));
    const outra = await gravar(() => usuario(db, [{ empresa: B, capacidades: GESTAO }]));
    const T1 = randomUUID(), T2 = randomUUID();
    const regra = { criancaGratisMeses: 71, limiteTipo: "TERCO_CONTRATADOS", limiteFixo: null, aniversariantePaga: false, familiaPaga: false, babaPaga: true };
    const marcar = (f: string, extra: Record<string, unknown> = {}) => porta.comandarPorta(f, { acao: "marcar", id: randomUUID(), aparelho: T1, haSegundos: 0, tipo: "SEM_CONVITE", adultos: 2, criancas: 0, criancasGratis: 0, babas: 0, criancaGratisMeses: 71, ...extra }, ctx(equipe));
    /** Festa que acabou há uma hora, com a regra confirmada e tantos pagantes já marcados. */
    const comGente = async (pagantes: number, contratados: number | null = 5, modelo?: string) => {
      const f = await novaFesta(A, gestao.id, -5, contratados, modelo);
      await porta.comandarPorta(f.festa, { acao: "confirmar_regra", regra, revisao: 0 }, ctx(gestao));
      if (pagantes) await marcar(f.festa, { adultos: pagantes });
      return f;
    };
    const ver = (f: string, u = gestao) => svc.consultarConferencia(f, ctx(u));
    const mandar = (f: string, raw: unknown, u = gestao) => svc.comandarConferencia(f, raw, ctx(u));
    const base = (x: Tela) => ({ id: randomUUID(), visto: { pagantes: x.contagem.pagantes, contratados: x.contagem.contratados, marcacoes: x.marcacoes, assinatura: x.assinatura }, repetidasCertas: [] as string[] });
    const cobranca = (x: Tela, extra: Record<string, unknown> = {}) => ({ acao: "cobrar", ...base(x), quantidade: x.contagem.acima, valorCentavos: 13000, vencimento: x.vencimentoSugerido, motivo: null, ...extra });
    const fechar = (x: Tela, extra: Record<string, unknown> = {}) => ({ acao: "fechar_sem_cobrar", ...base(x), motivo: null, ...extra });
    const avulsas = async (f: string) => (await banco.withTransaction((tx) => fin.listarRecebiveis(tx, A, hoje))).filter((r) => r.origem === "ENTRADA_MANUAL" && r.festaId === f);
    const receber = (entradaId: string, valor: number) => banco.withTransaction((tx) => p2.liquidarEntradaManual(tx, A, gestao.id, hoje, { entradaId, valor, data: hoje, forma: "PIX", chave: randomUUID() }));
    const contrato = async (f: { contrato: string }) => JSON.stringify((await db.query("SELECT c.status, v.snapshot, v.snapshot_hash, (SELECT count(*) FROM pagamento_parcelas) AS parcelas FROM contratos c JOIN contrato_versoes v ON v.contrato_id = c.id WHERE c.id = $1::uuid", [f.contrato])).rows);

    if (!(await db.query<{ ok: boolean }>("SELECT to_regclass('public.festa_conferencias') IS NOT NULL AS ok")).rows[0].ok) {
      const f = await comGente(8), x = await ver(f.festa);
      assert.deepEqual([x.instalada, x.podeConferir, x.contagem.pagantes, x.contagem.acima, x.conferencia], [false, false, 8, 3, null], "sem a 190 a conta aparece");
      await recusa(mandar(f.festa, cobranca(x)), 503, /ainda não está disponível/, "cobrar sem a 190");
      const vazia = await comGente(0); await recusa(mandar(vazia.festa, fechar(await ver(vazia.festa))), 503, /ainda não está disponível/, "sem chegada e sem a 190");
      await recusa(mandar(f.festa, { acao: "cancelar", conferenciaId: randomUUID(), motivo: "teste" }), 503, /ainda não está disponível/, "cancelar sem a 190");
      await recusa(mandar(f.festa, cobranca(x), outra), 404, /não encontrada/, "outra empresa sem a 190");
      assert.deepEqual(await avulsas(f.festa), [], "nada foi criado e o financeiro lista como antes");
      await db.query("INSERT INTO financeiro_entradas_manuais (empresa_id, festa_id, descricao, valor, vencimento, criado_por, chave_criacao) VALUES ($1::uuid, $2::uuid, 'Entrada antiga', 50, current_date, $3::uuid, 'antiga')", [A, f.festa, gestao.id]);
      assert.equal((await avulsas(f.festa)).length, 1); assert.deepEqual((await banco.withTransaction((tx) => fin.financeiroDaFesta(tx, A, f.festa, hoje))).separadas, [], "sem a 190, a aba Financeiro não ganha a lista");
      return;
    }

    await t.test("quem pode: só a Gestão vê e fecha; outra empresa recebe 404", async () => {
      const f = await comGente(8), x = await ver(f.festa);
      await recusa(ver(f.festa, equipe), 403, /Somente a Gestão/, "Equipe consulta");
      await recusa(mandar(f.festa, cobranca(x), equipe), 403, /Somente a Gestão/, "Equipe cobra");
      await recusa(ver(f.festa, outra), 404, /não encontrada/, "outra empresa consulta");
      await recusa(mandar(f.festa, cobranca(x), outra), 404, /não encontrada/, "outra empresa cobra");
      assert.equal((await avulsas(f.festa)).length, 0);
      const pedido = cobranca(x), { id: gravada } = await mandar(f.festa, pedido);
      await recusa(mandar(f.festa, pedido, outra), 404, /não encontrada/, "outra empresa repete o pedido gravado");
      await recusa(mandar(f.festa, { acao: "cancelar", conferenciaId: gravada, motivo: "teste" }, outra), 404, /não encontrada/, "outra empresa cancela");
      const v1 = await comGente(6, 5, "FESTA_COMPLETA_V1"), y = await ver(v1.festa); assert.equal(y.valorContratoCentavos, 12000);
      await recusa(mandar(v1.festa, cobranca(y, { valorCentavos: 15000 })), 400, /motivo/, "V1 com outro valor sem motivo"); await mandar(v1.festa, cobranca(y, { valorCentavos: 12000 }));
    });

    await t.test("cobrar: cria uma entrada separada, em paralelo e repetida só uma vez, e o contrato não muda", async () => {
      const f = await comGente(8), x = await ver(f.festa), contratoAntes = await contrato(f);
      assert.deepEqual([x.aberta, x.podeConferir, x.contagem.adultos, x.contagem.semConvite, x.contagem.acima, x.valorContratoCentavos], [true, true, 8, 8, 3, 13000]);
      const pedido = cobranca(x), respostas = await Promise.all([1, 2, 3].map(() => mandar(f.festa, pedido)));
      assert.deepEqual(respostas.map((r) => r.repetida).sort(), [false, true, true]);
      await recusa(mandar(f.festa, { ...pedido, valorCentavos: 9000, motivo: "outro" }), 409, /já foi conferida/, "mesmo id com outros dados");
      await recusa(mandar(f.festa, cobranca(x)), 409, /já foi conferida/, "outro id na festa já conferida");
      const [e, ...resto] = await avulsas(f.festa);
      assert.deepEqual([resto.length, e.status, e.valorCentavos, e.saldoCentavos], [0, "A receber", 39000, 39000]);
      const linha = (await db.query("SELECT descricao, contraparte, vencimento::text AS v, criado_por::text AS por FROM financeiro_entradas_manuais WHERE festa_id = $1::uuid", [f.festa])).rows;
      assert.equal(linha.length, 1); assert.match(linha[0].descricao, /^Convidados a mais: 3 x R\$ 130,00$/); assert.equal(linha[0].v, x.vencimentoSugerido);
      const geral = await banco.withTransaction((tx) => fin.financeiroDaFesta(tx, A, f.festa, hoje));
      assert.deepEqual([geral.separadas.length, geral.recebimentos.length, geral.valorContratadoCentavos], [1, 0, 0], "fora do valor contratado");
      assert.equal(await contrato(f), contratoAntes, "contrato, versão e parcelas iguais");
      assert.equal((await db.query("SELECT 1 FROM auditoria WHERE acao = 'FESTA_CONTAGEM_CONFERIDA' AND entidade_id::text = $1", [f.festa])).rowCount, 1);
      const agora = await ver(f.festa);
      assert.deepEqual([agora.conferencia?.decisao, agora.conferencia?.quantidade, agora.conferencia?.mudou], ["COBRAR", 3, false]);

      // Regra 20: o que chega depois avisa e não muda a cobrança.
      await marcar(f.festa);
      assert.deepEqual([(await ver(f.festa)).conferencia?.mudou, (await avulsas(f.festa))[0].valorCentavos], [true, 39000]);
      const resumo = await porta.consultarResumoDaPorta(f.festa, ctx(gestao)), daEquipe = await porta.consultarResumoDaPorta(f.festa, ctx(equipe));
      assert.deepEqual([resumo?.contagem?.pagantes, resumo?.contagem?.acima, resumo?.podeConferir, resumo?.conferencia], [10, 5, true, { decisao: "COBRAR", mudou: true }]); assert.equal(daEquipe?.podeConferir, false);
      await recusa(porta.consultarResumoDaPorta(f.festa, ctx(outra)), 404, /não encontrada/, "outra empresa lê o resumo");
      assert.equal(await porta.consultarResumoDaPorta((await comGente(0)).festa, ctx(equipe)), null, "sem chegada vale o informado à mão");
    });

    await t.test("duas pessoas fechando ao mesmo tempo: uma decisão só", async () => {
      const f = await comGente(8), x = await ver(f.festa);
      const r = await Promise.allSettled([mandar(f.festa, cobranca(x)), mandar(f.festa, cobranca(x)), mandar(f.festa, fechar(x, { motivo: "Cortesia" }))]);
      assert.equal(r.filter((i) => i.status === "fulfilled").length, 1);
      assert.equal((await db.query("SELECT 1 FROM festa_conferencias WHERE festa_id = $1::uuid", [f.festa])).rowCount, 1);
    });

    await t.test("recusas: contagem que mudou, motivo que falta, quantidade acima, vencimento passado, festa em andamento ou sem chegada", async () => {
      const f = await comGente(8), x = await ver(f.festa);
      await recusa(mandar(f.festa, cobranca(x, { valorCentavos: 9000 })), 400, /motivo/, "outro valor sem motivo");
      await recusa(mandar(f.festa, cobranca(x, { quantidade: 2 })), 400, /motivo/, "menos gente sem motivo");
      await recusa(mandar(f.festa, cobranca(x, { quantidade: 4, motivo: "a mais" })), 409, /Só 3 a mais/, "mais gente que o excedente");
      await recusa(mandar(f.festa, cobranca(x, { vencimento: "2026-01-01" })), 400, /passado/, "vencimento passado");
      await recusa(mandar(f.festa, fechar(x)), 400, /por que não vai cobrar/, "não cobrar sem motivo");
      await marcar(f.festa);
      await recusa(mandar(f.festa, cobranca(x)), 409, /A contagem mudou/, "contagem velha");
      const andando = await novaFesta(A, gestao.id, -1);
      await porta.comandarPorta(andando.festa, { acao: "confirmar_regra", regra, revisao: 0 }, ctx(gestao)); await marcar(andando.festa, { adultos: 9 });
      const y = await ver(andando.festa); assert.equal(y.aberta, false);
      await recusa(mandar(andando.festa, cobranca(y)), 409, /depois do fim da festa/, "festa em andamento");
      const vazia = await comGente(0), z = await ver(vazia.festa); assert.equal(z.marcacoes, 0);
      await recusa(mandar(vazia.festa, fechar(z)), 409, /Nenhuma chegada/, "sem chegada");
      const unica = randomUUID(); await marcar(vazia.festa, { id: unica });
      await porta.comandarPorta(vazia.festa, { acao: "desfazer", id: randomUUID(), aparelho: T1, haSegundos: 0, chegadaId: unica, motivo: "CONTEI_ERRADO" }, ctx(gestao));
      const d = await ver(vazia.festa); assert.deepEqual([d.chegadas, d.marcacoes], [0, 2]);
      await recusa(mandar(vazia.festa, fechar(d)), 409, /Nenhuma chegada/, "a única chegada foi desfeita");
      assert.equal(await porta.consultarResumoDaPorta(vazia.festa, ctx(gestao)), null, "tudo desfeito: vale o informado à mão");
      const so = await comGente(0), chegada = randomUUID(); await marcar(so.festa, { id: chegada }); await mandar(so.festa, fechar(await ver(so.festa)));
      await porta.comandarPorta(so.festa, { acao: "desfazer", id: randomUUID(), aparelho: T1, haSegundos: 0, chegadaId: chegada, motivo: "CONTEI_ERRADO" }, ctx(gestao));
      const aposFechar = await porta.consultarResumoDaPorta(so.festa, ctx(gestao));
      assert.deepEqual([aposFechar?.contagem, aposFechar?.conferencia], [null, { decisao: "SEM_EXCEDENTE", mudou: true }], "desfeita depois de fechar: volta o informado e fica o aviso");
      // Mesmo total com outra divisão: a babá deixa de pagar e a criança passa a pagar.
      const r = await comGente(0); await marcar(r.festa, { babas: 1, criancas: 1, criancasGratis: 1 }); const antesDaRegra = await ver(r.festa);
      await porta.comandarPorta(r.festa, { acao: "confirmar_regra", regra: { ...regra, babaPaga: false, limiteTipo: "FIXO", limiteFixo: 0 }, revisao: 1 }, ctx(gestao));
      const depoisDaRegra = await ver(r.festa); assert.equal(depoisDaRegra.contagem.pagantes, antesDaRegra.contagem.pagantes);
      await recusa(mandar(r.festa, fechar(antesDaRegra)), 409, /A contagem mudou/, "a regra mudou e o total não"); await mandar(r.festa, fechar(depoisDaRegra));
      assert.equal((await avulsas(f.festa)).length + (await avulsas(andando.festa)).length, 0, "recusa não deixa cobrança");
    });

    await t.test("família em dois aparelhos: só fecha depois de conferir, tirando a repetida ou confirmando", async () => {
      const f = await comGente(5);
      const convite = await id(db, `INSERT INTO convites (empresa_id, festa_id, cliente_id, estabelecimento_id, publico_token, rascunho, versao_contrato_id) VALUES ($1::uuid, $2::uuid, $3::uuid, NULL, $4, '{}'::jsonb, $5::uuid) RETURNING id`, [A, f.festa, f.cliente, randomUUID().replaceAll("-", "") + "abcdefghijk", f.versao]);
      const familia = randomUUID();
      await db.query("INSERT INTO convite_familias (id, convite_id, empresa_id, nome, adultos_previstos, criancas_previstas, token_hash) VALUES ($1::uuid, $2::uuid, $3::uuid, 'Souza', 2, 0, repeat('c', 64))", [familia, convite, A]);
      const daFamilia = { tipo: "FAMILIA", familiaId: familia, adultos: 2 };
      await marcar(f.festa, daFamilia); await marcar(f.festa, { ...daFamilia, aparelho: T2 });
      const x = await ver(f.festa); assert.deepEqual([x.contagem.pagantes, x.repetidas.length, x.repetidas[0]?.marcacoes.length], [9, 1, 2]);
      await recusa(mandar(f.festa, cobranca(x)), 409, /dois aparelhos/, "repetida aberta");
      await porta.comandarPorta(f.festa, { acao: "desfazer", id: randomUUID(), aparelho: T1, haSegundos: 0, chegadaId: x.repetidas[0].marcacoes[1].id, motivo: "MARCACAO_REPETIDA" }, ctx(gestao));
      const y = await ver(f.festa); assert.deepEqual([y.contagem.pagantes, y.repetidas.length], [7, 0]);
      await marcar(f.festa, { ...daFamilia, aparelho: T2 });
      const z = await ver(f.festa); await mandar(f.festa, cobranca(z, { repetidasCertas: z.repetidas.map((r) => r.chave) }));
      assert.equal((await ver(f.festa)).conferencia?.quantidade, 4);
    });

    await t.test("não cobrar, ninguém a mais e contrato sem número ou sem valor", async () => {
      const f = await comGente(8), x = await ver(f.festa);
      await mandar(f.festa, fechar(x, { motivo: "Cortesia do buffet" })); assert.equal((await ver(f.festa)).conferencia?.decisao, "NAO_COBRAR");
      const g = await comGente(5), y = await ver(g.festa);
      await recusa(mandar(g.festa, cobranca(y, { quantidade: 1, motivo: "teste" })), 409, /Ninguém a mais/, "cobrar sem excedente");
      await mandar(g.festa, fechar(y)); assert.equal((await ver(g.festa)).conferencia?.decisao, "SEM_EXCEDENTE");
      const h = await comGente(8, null), z = await ver(h.festa); assert.equal(z.contagem.contratados, null);
      await recusa(mandar(h.festa, fechar(z)), 400, /por que não vai cobrar/, "sem contratados pede motivo");
      await mandar(h.festa, fechar(z, { motivo: "Contrato sem número" }));
      const i = await comGente(7, 5, "EMPRESA_X"), w = await ver(i.festa); assert.equal(w.valorContratoCentavos, null);
      await mandar(i.festa, cobranca(w, { valorCentavos: 8050 })); assert.equal((await avulsas(i.festa))[0].valorCentavos, 16100, "valor digitado, sem motivo quando o contrato não traz");
      for (const k of [f, g, h]) assert.equal((await avulsas(k.festa)).length, 0);
    });

    await t.test("cancelar: some do que há a receber, não aceita recebimento, repete sem efeito e reabre; recebida não cancela", async () => {
      const f = await comGente(8), x = await ver(f.festa), { id: c } = await mandar(f.festa, cobranca(x)), entrada = (await avulsas(f.festa))[0].id;
      const pedido = { acao: "cancelar", conferenciaId: c, motivo: "Família combinou outra coisa" };
      await recusa(mandar(f.festa, pedido, equipe), 403, /Somente a Gestão/, "Equipe cancela");
      await recusa(mandar(f.festa, pedido, outra), 404, /não encontrada/, "outra empresa cancela");
      await recusa(mandar(f.festa, { ...pedido, conferenciaId: randomUUID() }), 404, /Conferência não encontrada/, "outra conferência");
      const real = (await db.query<{ id: string }>("SELECT id FROM financeiro_entradas_manuais WHERE festa_id = $1::uuid", [f.festa])).rows[0].id;
      assert.ok(entrada.includes(real));
      assert.deepEqual((await Promise.all([mandar(f.festa, pedido), mandar(f.festa, pedido)])).map((r) => r.repetida).sort(), [false, true]);
      assert.deepEqual((await avulsas(f.festa)).map((r) => [r.status, r.saldoCentavos]), [["Cancelado", 0]]);
      await recusa(receber(real, 100), 409, /cancelada/, "receber a cancelada");
      assert.equal((await db.query("SELECT 1 FROM financeiro_auditoria WHERE acao = 'ENTRADA_MANUAL_CANCELADA' AND entidade_id::text = $1", [real])).rowCount, 1);
      const y = await ver(f.festa); assert.deepEqual([y.conferencia, y.anteriores.length, y.anteriores[0].cancelada?.motivo], [null, 1, "Família combinou outra coisa"]);
      const { id: nova } = await mandar(f.festa, cobranca(y)); assert.notEqual(nova, c);
      const viva = (await db.query<{ entrada_id: string }>("SELECT entrada_id FROM festa_conferencias WHERE id = $1::uuid", [nova])).rows[0].entrada_id;
      await receber(viva, 100);
      assert.equal((await ver(f.festa)).conferencia?.recebidoCentavos, 10000);
      await recusa(mandar(f.festa, { ...pedido, conferenciaId: nova }), 409, /já tem recebimento/, "cancelar recebida");
      await assert.rejects(db.query("UPDATE festa_conferencias SET cancelada_por = criada_por, cancelada_em = now(), cancelada_motivo = 'direto' WHERE id = $1::uuid", [nova]), /já tem recebimento/);
    });

    await t.test("receber e cancelar ao mesmo tempo: só um vale", async () => {
      for (let n = 0; n < 4; n++) {
        const f = await comGente(8), { id: c } = await mandar(f.festa, cobranca(await ver(f.festa)));
        const e = (await db.query<{ entrada_id: string }>("SELECT entrada_id FROM festa_conferencias WHERE id = $1::uuid", [c])).rows[0].entrada_id;
        const r = await Promise.allSettled([receber(e, 390), mandar(f.festa, { acao: "cancelar", conferenciaId: c, motivo: "Desistiu" })]);
        assert.equal(r.filter((i) => i.status === "fulfilled").length, 1, JSON.stringify(r));
      }
    });

    await t.test("contrato cancelado: não fecha mais, mas a cobrança criada antes ainda pode ser cancelada", async () => {
      const f = await comGente(8), x = await ver(f.festa), { id: c } = await mandar(f.festa, cobranca(x)), g = await comGente(8), y = await ver(g.festa);
      await gravar(async () => { await db.query("SET LOCAL session_replication_role = replica"); await db.query("UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE id = ANY($1::uuid[])", [[f.contrato, g.contrato]]); });
      assert.equal((await ver(g.festa)).cancelada, true);
      await recusa(mandar(g.festa, cobranca(y)), 409, /cancelad/, "fechar cancelada");
      assert.equal((await mandar(f.festa, { acao: "cancelar", conferenciaId: c, motivo: "Contrato cancelado" })).repetida, false);
    });

    await t.test("o banco recusa mexer no que foi conferido, cobrança que não confere e linha de outra empresa", async () => {
      const f = await comGente(8), { id: c } = await mandar(f.festa, cobranca(await ver(f.festa)));
      await assert.rejects(db.query("UPDATE festa_conferencias SET pagantes = 6 WHERE id = $1::uuid", [c]), /só pode ser cancelada/);
      await assert.rejects(db.query("DELETE FROM festa_conferencias WHERE id = $1::uuid", [c]), /não é apagada/);
      await assert.rejects(db.query("TRUNCATE festa_conferencias"), /não aceita TRUNCATE/);
      const g = await comGente(5);
      const nova = (e: string, extra = "'SEM_EXCEDENTE', '{}', 5, 5, 1, NULL, NULL, NULL, NULL") => db.query(`INSERT INTO festa_conferencias (id, empresa_id, festa_id, decisao, contagem, pagantes, contratados, marcacoes, quantidade, valor_unitario_centavos, vencimento, entrada_id, pedido_hash, criada_por)
        VALUES (gen_random_uuid(), $1::uuid, $2::uuid, ${extra}, repeat('a', 64), $3::uuid)`, [e, g.festa, gestao.id]);
      await assert.rejects(nova(B), /não é desta empresa/);
      await assert.rejects(nova(A, `'COBRAR', '{}', 8, 5, 1, 3, 13000, current_date, (SELECT entrada_id FROM festa_conferencias WHERE id = '${c}')`), /não corresponde/);
      await nova(A);
      await assert.rejects(nova(A), /kidmais190_conferencia_valendo_uk/);
    });
  } finally {
    delete (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool;
    for (const [k, v] of [["PORTA_FESTA_ENABLED", antes.porta], ["FINANCEIRO_LIQUIDACAO_ATIVA", antes.liquida]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    for (const c of conexoes) await encerrarDescartavel(c as never, false);
    await encerrarDescartavel(db as never);
  }
});
