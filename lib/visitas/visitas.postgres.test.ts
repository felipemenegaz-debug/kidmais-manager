import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { carregarComBanco, cliente, comercial, empresa, fechamento, pedido, porTransacao, SENHA_FALSA, vincular, type Resposta } from "../marketing/harness-postgres.ts";

/**
 * Visita e degustação (189, fatia 1) no PostgreSQL REAL, com o serviço de produção, conexões e COMMITs de verdade (o banco de trabalho é
 * recriado a cada suíte): o aceite do plano. Na 187, sem as tabelas, prova o 503 e a perda do funil como antes.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
type Servico = typeof import("./service.ts");
type Funil = typeof import("../oportunidades/service.ts");
type Gestor = import("./service.ts").Gestor;
type Pessoa = Awaited<ReturnType<typeof vincular>>;
let a: Client, b: Client, v: Servico, funil: Funil, com189 = false, hoje = "";
const cache = new Map();
let sessao: unknown;
const mais = (n: number, de = hoje) => new Date(Date.parse(`${de}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel(); b = await conectarDescartavel({ travar: false });
  const extras = { "db/postgres": { db: () => ({ query: (t: string, p?: unknown[]) => a.query(t, p) }), withTransaction: porTransacao(a) } };
  v = carregarComBanco("lib/visitas/service.ts", a, () => sessao, extras, cache) as unknown as Servico;
  funil = carregarComBanco("lib/oportunidades/service.ts", a, () => sessao, extras, cache) as unknown as Funil;
  com189 = (await a.query("SELECT to_regclass('public.visitas') IS NOT NULL AS ok")).rows[0].ok;
  hoje = (await a.query("SELECT (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date::text AS d")).rows[0].d;
});
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

const pular = (precisa = true) => !opt() ? "postgres-descartavel: opt-in ausente" : precisa && !com189 ? "sem a 189" : null;
const publico = <T,>(f: (tx: DbExecutor) => Promise<T>, c = a) => porTransacao(c)(f);
/** Como o painel: a empresa em FOR UPDATE antes de tudo. */
const painel = <T,>(e: string, f: (tx: DbExecutor) => Promise<T>, c = a) => porTransacao(c)(async tx => { await tx.query("SELECT 1 FROM empresas WHERE id=$1::uuid FOR UPDATE", [e]); return f(tx); });
const recusa = (p: Promise<unknown>, codigo: string) => assert.rejects(p, (e: { code?: string; codigo?: string; message: string }) => { assert.equal(e.code ?? e.codigo, codigo, e.message); return true; });

async function pessoa(e: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO" = "REPRESENTANTE_AUTORIZADO", capacidade?: string): Promise<Pessoa & { g: Gestor }> {
  const u = (await a.query("INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo) VALUES($1,'Pessoa VI',$2,$3,true) RETURNING id::text", [`${randomUUID()}@visita.test`, SENHA_FALSA, papel])).rows[0].id;
  const p = await vincular(a, e, u, papel);
  if (capacidade) await a.query("INSERT INTO marketing_membership_capacidades(empresa_id,membership_id,capacidade,concedido_por,motivo) VALUES($1,$2,$3,$4,'Teste visita')", [e, p.membership, capacidade, u]);
  return { ...p, g: { empresaId: e, usuarioId: u, membershipId: p.membership, gestao: papel === "REPRESENTANTE_AUTORIZADO" } };
}
const horarios = (m: Record<string, unknown> = {}) => ({ unidadeId: null, tipo: "VISITA", revisao: 0, ativa: true, duracaoMin: 45, folgaMin: 15, vagas: 1, antecedenciaDias: 1, janelaDias: 30, festaImpede: true, margemFestaMin: 60, recado: null,
  periodos: [0, 1, 2, 3, 4, 5, 6].map(dia => ({ dia, inicio: "09:00", fim: "12:00" })), diasFechados: [], ...m });
async function montar(m: Record<string, unknown> = {}) {
  const e = await porTransacao(a)(() => empresa(a, "Buffet sintético VI")), dona = await pessoa(e);
  await painel(e, tx => v.salvarHorarios(tx, dona.g, horarios(m)));
  return { e, dona };
}
let telefones = 11988000000;
const fone = () => String(++telefones);
const familia = (m: Record<string, unknown> = {}) => ({ unidadeId: null, tipo: "VISITA", data: mais(3), inicio: "10:00", nome: "Família Sintética", telefone: fone(), pessoas: 3, chave: randomUUID(), ...m });
const linha = async (id: string) => (await a.query("SELECT *,data::text AS dia,to_char(inicio,'HH24:MI') AS hora FROM visitas WHERE id=$1", [id])).rows[0];
const abertas = async (e: string) => (await a.query("SELECT id::text,tipo,data::text AS data,responsavel_id::text AS r,contato_id::text AS k FROM oportunidades_acoes WHERE empresa_id=$1 AND encerrada_em IS NULL ORDER BY criada_em", [e])).rows;
const livre = async (e: string, data: string, inicio: string) => (await publico(tx => v.horariosParaFamilia(tx, e, { unidadeId: null, tipo: "VISITA" }))).horarios.some(h => h.data === data && h.inicio === inicio);
const naFila = async (e: string, id: string) => (await painel(e, tx => v.listarVisitas(tx, e, true))).itens.find(i => i.id === id)!;
/** A visita já aconteceu: só o relógio é simulado. */
const passar = (id: string) => a.query("UPDATE visitas SET data=$2::date WHERE id=$1", [id, mais(-1)]);

test("sem a 189: as visitas respondem 503 e a perda do funil segue como antes", { timeout: 180_000 }, async t => {
  const p = pular(false); if (p || com189) { t.skip(p ?? "com a 189"); return; }
  const e = await porTransacao(a)(() => empresa(a, "Sem visita VI")), dona = await pessoa(e);
  await recusa(publico(tx => v.horariosParaFamilia(tx, e, { unidadeId: null, tipo: "VISITA" })), "VISITAS_INDISPONIVEIS");
  await recusa(painel(e, tx => v.listarVisitas(tx, e, true)), "VISITAS_INDISPONIVEIS");
  const menu = carregarComBanco("lib/visitas/painel.ts", a, () => sessao, {}, cache) as unknown as typeof import("./painel.ts");
  assert.equal(await publico(tx => menu.precisamNoMenu(tx, e)), null, "sem a 189, o menu fica como antes");
  const k = (await a.query("INSERT INTO marketing_contatos(empresa_id,canal_atendimento,nome,telefone,chave_idempotencia,vinculo_cliente) VALUES($1,'TELEFONE','Contato VI',$2,$3,'SEM_CLIENTE') RETURNING id::text", [e, fone(), randomUUID()])).rows[0].id;
  await painel(e, tx => funil.executarOportunidade(tx, e, dona.usuario, { acao: "perder", alvo: { tipo: "CONTATO", id: k }, esperada: null, perda: { motivo: "Preço" } } as never, true, dona.membership));
  assert.equal((await a.query("SELECT status FROM marketing_contatos WHERE id=$1", [k])).rows[0].status, "DESCARTADO");
});

test("dois pedidos ao mesmo tempo na última vaga: só um entra", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e } = await montar();
  const r = await Promise.allSettled([publico(tx => v.pedirVisita(tx, e, familia()), a), publico(tx => v.pedirVisita(tx, e, familia()), b)]);
  assert.deepEqual(r.map(x => x.status).sort(), ["fulfilled", "rejected"], JSON.stringify(r));
  assert.equal((r.find(x => x.status === "rejected") as PromiseRejectedResult).reason.code, "HORARIO_OCUPADO");
  assert.equal((await a.query("SELECT count(*)::int AS n FROM visitas WHERE empresa_id=$1", [e])).rows[0].n, 1);
  assert.equal((await a.query("SELECT count(*)::int AS n FROM marketing_contatos WHERE empresa_id=$1", [e])).rows[0].n, 1, "o recusado não deixa contato");
  assert.equal(await livre(e, mais(3), "10:00"), false); assert.equal(await livre(e, mais(3), "11:00"), true);
});

test("duas vagas, painel e família ao mesmo tempo: nunca passa do limite", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar({ vagas: 2 });
  await publico(tx => v.pedirVisita(tx, e, familia()));
  const marcar = { acao: "marcar", chave: randomUUID(), unidadeId: null, tipo: "VISITA", data: mais(3), inicio: "10:00", pessoas: 2, recebidaPor: dona.usuario, acaoEsperada: null, quem: { cartaoEsperado: null, nome: "Por telefone", telefone: fone(), canal: "TELEFONE" } };
  const r = await Promise.allSettled([painel(e, tx => v.comandarVisita(tx, dona.g, marcar), a), publico(tx => v.pedirVisita(tx, e, familia()), b)]);
  assert.equal(r.filter(x => x.status === "fulfilled").length, 1, JSON.stringify(r));
  assert.equal((await a.query("SELECT count(*)::int AS n FROM visitas WHERE empresa_id=$1", [e])).rows[0].n, 2);
});

test("repetir o envio não duplica e devolve o mesmo link; chave com outros dados é recusada", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar(), corpo = familia();
  const [x, y] = await Promise.all([publico(tx => v.pedirVisita(tx, e, corpo), a), publico(tx => v.pedirVisita(tx, e, corpo), b)]);
  assert.equal(x.visitaId, y.visitaId); assert.equal(x.token, y.token); assert.deepEqual([x.repetido, y.repetido].sort(), [false, true]);
  await recusa(publico(tx => v.pedirVisita(tx, e, { ...corpo, pessoas: 9 })), "PEDIDO_JA_USADO");
  assert.equal((await a.query("SELECT count(*)::int AS n FROM marketing_contatos WHERE empresa_id=$1", [e])).rows[0].n, 1);
  assert.ok(!JSON.stringify((await a.query("SELECT * FROM visita_links WHERE visita_id=$1", [x.visitaId])).rows).includes(x.token), "o banco guarda só o hash");
  const marcar = { acao: "marcar", chave: randomUUID(), unidadeId: null, tipo: "VISITA", data: mais(4), inicio: "09:00", pessoas: 2, recebidaPor: dona.usuario, acaoEsperada: null, quem: { cartaoEsperado: null, nome: "Presencial", telefone: fone(), canal: "PRESENCIAL" } };
  const m1 = await painel(e, tx => v.comandarVisita(tx, dona.g, marcar)), m2 = await painel(e, tx => v.comandarVisita(tx, dona.g, marcar));
  assert.equal(m1.id, m2.id); assert.equal(m2.repetido, true);
});

test("festa impede visita com a margem; visita nunca barra festa e o conflito aparece para o buffet", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar({ periodos: [0, 1, 2, 3, 4, 5, 6].map(dia => ({ dia, inicio: "09:00", fim: "21:00" })) });
  const { visitaId } = await publico(tx => v.pedirVisita(tx, e, familia({ inicio: "15:00" })));
  await painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "aprovar", id: visitaId, revisao: 1, recebidaPor: dona.usuario, acaoEsperada: null }));
  await painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "avisada", id: visitaId, revisao: 2 }));
  assert.equal((await naFila(e, visitaId)).conflitoComFesta, false);
  const menu = carregarComBanco("lib/visitas/painel.ts", a, () => sessao, {}, cache) as unknown as typeof import("./painel.ts"), numero = () => publico(tx => menu.precisamNoMenu(tx, e)); assert.equal(await numero(), 0);
  const pedida = await publico(tx => v.pedirVisita(tx, e, familia({ data: mais(4), inicio: "14:00" })));
  // Festas das 14:00 às 18:00 nos dois dias, por cima das visitas.
  const travada = <T,>(f: () => Promise<T>) => painel(e, async tx => { await tx.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('kidmais:agenda-config:' || $1::text, 0))", [e]); return f(); });
  await travada(async () => { const base = await comercial(a, e), cli = await cliente(a, e, "Cliente da festa VI", fone());
    for (const d of [3, 4]) await fechamento(a, e, base, cli, { data: mais(d), status: "CONFIRMADO" }); });
  const item = await naFila(e, visitaId);
  assert.equal(item.conflitoComFesta, true); assert.equal(item.precisa, true); assert.equal(item.situacao, "CONFIRMADA", "a festa não derruba a visita sozinha"); assert.equal(await numero(), 2, "o conflito e o pedido novo");
  for (const [h, esperado] of [["12:00", true], ["13:00", false], ["17:00", false], ["18:00", false], ["19:00", true]] as const) assert.equal(await livre(e, mais(3), h), esperado, h);
  await recusa(painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "aprovar", id: pedida.visitaId, revisao: 1, recebidaPor: dona.usuario, acaoEsperada: null })), "HORARIO_OCUPADO");
  assert.equal((await linha(pedida.visitaId)).situacao, "PEDIDA");
  await painel(e, tx => v.salvarHorarios(tx, dona.g, horarios({ revisao: 1, festaImpede: false, periodos: [0, 1, 2, 3, 4, 5, 6].map(dia => ({ dia, inicio: "09:00", fim: "21:00" })) })));
  assert.equal(await livre(e, mais(3), "17:00"), true, "o buffet pode permitir visita durante a festa"); assert.equal(await numero(), 1, "sem o impedimento, só o pedido");
  // Contato arquivado: a visita não vale mais, então a festa por cima não pede nada, na lista nem no menu.
  await painel(e, tx => v.salvarHorarios(tx, dona.g, horarios({ revisao: 2, periodos: [0, 1, 2, 3, 4, 5, 6].map(dia => ({ dia, inicio: "09:00", fim: "21:00" })) }))); assert.equal(await numero(), 2);
  await a.query("UPDATE marketing_contatos SET status='ARQUIVADO' WHERE id=$1::uuid", [(await linha(visitaId)).contato_id]);
  assert.equal((await naFila(e, visitaId)).conflitoComFesta, false); assert.equal(await numero(), 1); assert.equal((await painel(e, tx => v.listarVisitas(tx, e, true))).precisam, 1);
});

test("outra empresa e outra unidade são recusadas, também pelo banco", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const x = await montar(), y = await montar();
  const { visitaId } = await publico(tx => v.pedirVisita(tx, x.e, familia()));
  await assert.rejects(painel(y.e, tx => v.comandarVisita(tx, y.dona.g, { acao: "aprovar", id: visitaId, revisao: 1, recebidaPor: y.dona.usuario, acaoEsperada: null })), /não encontrada/);
  await assert.rejects(painel(y.e, tx => v.detalharVisita(tx, y.e, visitaId)), /não encontrada/);
  assert.equal((await painel(y.e, tx => v.listarVisitas(tx, y.e, true))).itens.length, 0);
  await assert.rejects(painel(x.e, tx => v.comandarVisita(tx, x.dona.g, { acao: "aprovar", id: visitaId, revisao: 1, recebidaPor: y.dona.usuario, acaoEsperada: null })), /Responsável indisponível/, "quem recebe é da empresa");
  assert.equal((await linha(visitaId)).situacao, "PEDIDA", "a recusa desfaz tudo");
  const unidade = (await a.query("INSERT INTO estabelecimentos(empresa_id,codigo,nome,status) VALUES($1,$2,'Unidade de Y','SUSPENSO') RETURNING id::text", [y.e, `u-${randomUUID().slice(0, 6)}`])).rows[0].id;
  await recusa(publico(tx => v.pedirVisita(tx, x.e, familia({ unidadeId: unidade }))), "VISITA_INDISPONIVEL");
  await assert.rejects(painel(x.e, tx => v.salvarHorarios(tx, x.dona.g, horarios({ unidadeId: unidade }))), /Unidade indisponível/);
  await assert.rejects(a.query("UPDATE visitas SET estabelecimento_id=$2 WHERE id=$1", [visitaId, unidade]), /kidmais189_visita_unidade_fk/);
  await assert.rejects(a.query("UPDATE visitas SET empresa_id=$2 WHERE id=$1", [visitaId, y.e]), /kidmais189_/);
  for (const [sql, nome] of [["situacao='CONFIRMADA'", "prazo"], ["situacao='CANCELADA',vence_em=NULL", "fim"], ["nova_data=data", "nova"], ["contato_id=NULL", "cartao"], ["resultado='FECHOU'", "desfecho"]])
    await assert.rejects(a.query(`UPDATE visitas SET ${sql} WHERE id=$1`, [visitaId]), new RegExp(`kidmais189_visita_${nome}`));
});

test("prazo: 48 horas ou 3 horas antes; vencido libera a vaga, não aprova e aceita outro horário", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar();
  const { visitaId, token } = await publico(tx => v.pedirVisita(tx, e, familia({ data: mais(6) })));
  const horas = (await a.query("SELECT extract(epoch FROM vence_em-criada_em)/3600 AS h FROM visitas WHERE id=$1", [visitaId])).rows[0].h;
  assert.ok(Math.abs(Number(horas) - 48) < 0.1, String(horas));
  await a.query("UPDATE visitas SET vence_em=clock_timestamp()-interval '1 minute' WHERE id=$1", [visitaId]);
  assert.equal(await livre(e, mais(6), "10:00"), true);
  assert.equal((await publico(tx => v.consultarPedido(tx, e, token))).situacao, "NAO_MARCADA");
  assert.equal((await naFila(e, visitaId)).semResposta, true);
  await recusa(painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "aprovar", id: visitaId, revisao: 1, recebidaPor: dona.usuario, acaoEsperada: null })), "VISITA_VENCIDA");
  const outra = await publico(tx => v.pedirVisita(tx, e, familia({ data: mais(6) })));
  assert.notEqual(outra.visitaId, visitaId);
  await recusa(painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "sugerir", id: visitaId, revisao: 1, data: mais(6), inicio: "10:00", combinado: true, recebidaPor: dona.usuario, acaoEsperada: null })), "HORARIO_OCUPADO");
  await painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "sugerir", id: visitaId, revisao: 1, data: mais(6), inicio: "11:00", combinado: true, recebidaPor: dona.usuario, acaoEsperada: null }));
  assert.equal((await linha(visitaId)).situacao, "CONFIRMADA");
});

test("segundo pedido do mesmo telefone: segura a vaga como qualquer outro, a resposta é a mesma e o buffet vê a marca", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e } = await montar(), telefone = fone();
  const r1 = await publico(tx => v.pedirVisita(tx, e, familia({ telefone }))), r2 = await publico(tx => v.pedirVisita(tx, e, familia({ telefone, data: mais(5) })));
  assert.deepEqual(Object.keys(r1), Object.keys(r2)); assert.equal(r2.repetido, false);
  const [p1, p2] = [await publico(tx => v.consultarPedido(tx, e, r1.token)), await publico(tx => v.consultarPedido(tx, e, r2.token))];
  // O dia e o identificador do calendário são de cada pedido; o resto é igual.
  assert.notEqual(p1.evento, p2.evento); assert.deepEqual({ ...p1, data: "", evento: "" }, { ...p2, data: "", evento: "" }, "a página da família não muda");
  assert.equal(await livre(e, mais(5), "10:00"), false, "a grade não conta que o telefone já tinha visita");
  assert.equal((await naFila(e, r2.visitaId)).jaTemVisita, true); assert.equal((await naFila(e, r1.visitaId)).jaTemVisita, true);
  assert.equal((await a.query("SELECT count(DISTINCT contato_id)::int AS n FROM visitas WHERE empresa_id=$1", [e])).rows[0].n, 1, "mesmo cartão");
  assert.ok(!JSON.stringify([p1, p2]).includes(telefone) && !JSON.stringify([p1, p2]).includes("Família Sintética"), "a página não identifica a família");
  const so = await publico(tx => v.pedirVisita(tx, e, familia({ data: mais(6) }))); assert.equal((await naFila(e, so.visitaId)).jaTemVisita, false);
});

test("a equipe confirma ou oferece um horário por família; os outros pedidos seguram a vaga até a resposta", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const visto = async () => (await painel(e, tx => v.conferirTelefone(tx, e, { acao: "conferir-telefone", telefone }))).cartao?.alvo ?? null;
  const { e, dona } = await montar(), telefone = fone(), funilDe = { recebidaPor: dona.usuario, acaoEsperada: null };
  const comando = (c: Record<string, unknown>) => painel(e, tx => v.comandarVisita(tx, dona.g, c)), acao = async () => (await abertas(e))[0]?.id ?? null;
  const r1 = await publico(tx => v.pedirVisita(tx, e, familia({ telefone }))), r2 = await publico(tx => v.pedirVisita(tx, e, familia({ telefone: "55" + telefone, data: mais(5) })));
  const segundo = async () => {
    const f = { recebidaPor: dona.usuario, acaoEsperada: await acao() };
    await recusa(comando({ acao: "aprovar", id: r2.visitaId, revisao: 1, ...f }), "TELEFONE_JA_TEM_VISITA");
    for (const combinado of [false, true]) await recusa(comando({ acao: "sugerir", id: r2.visitaId, revisao: 1, data: mais(6), inicio: "09:00", combinado, ...f }), "TELEFONE_JA_TEM_VISITA");
    await recusa(comando({ acao: "marcar", chave: randomUUID(), unidadeId: null, tipo: "VISITA", data: mais(6), inicio: "09:00", pessoas: 2, ...f, quem: { cartaoEsperado: await visto(), nome: "Por telefone", telefone, canal: "TELEFONE" } }), "TELEFONE_JA_TEM_VISITA");
  };
  // Horário oferecido e ainda sem resposta; depois, aceito e confirmado.
  await comando({ acao: "sugerir", id: r1.visitaId, revisao: 1, data: mais(4), inicio: "09:00", combinado: false, ...funilDe }); await segundo();
  await publico(tx => v.comandarPelaFamilia(tx, e, r1.token, { acao: "aceitar", revisao: 2 })); await segundo();
  assert.equal(await livre(e, mais(5), "10:00"), false, "o segundo pedido continua segurando a vaga dele");
  assert.equal((await naFila(e, r2.visitaId)).jaTemVisita, true);
  await comando({ acao: "cancelar", id: r1.visitaId, revisao: 3 });
  assert.equal((await naFila(e, r2.visitaId)).jaTemVisita, false);
  await comando({ acao: "aprovar", id: r2.visitaId, revisao: 1, recebidaPor: dona.usuario, acaoEsperada: await acao() });
  assert.equal((await linha(r2.visitaId)).situacao, "CONFIRMADA");
  // Aprovar o segundo com o primeiro só esperando resposta: vale, e o primeiro não pode mais ser confirmado.
  const outro = fone(), x = await publico(tx => v.pedirVisita(tx, e, familia({ telefone: outro, data: mais(7) }))), y = await publico(tx => v.pedirVisita(tx, e, familia({ telefone: outro, data: mais(8) })));
  await comando({ acao: "aprovar", id: y.visitaId, revisao: 1, ...funilDe });
  const daY = (await linha(y.visitaId)).acao_id;
  await recusa(comando({ acao: "aprovar", id: x.visitaId, revisao: 1, recebidaPor: dona.usuario, acaoEsperada: daY }), "TELEFONE_JA_TEM_VISITA");
  // O cliente da negociação tem dois números: qualquer um dos dois conta, nas duas ordens.
  const base = await painel(e, () => comercial(a, e));
  for (const [i, primeiro] of (["CONTATO", "FECHAMENTO"] as const).entries()) {
    const A = fone(), B = fone();
    const k = (await a.query("INSERT INTO marketing_contatos(empresa_id,canal_atendimento,nome,telefone,chave_idempotencia,vinculo_cliente) VALUES($1,'TELEFONE','Dois números VI',$2,$3,'SEM_CLIENTE') RETURNING id::text", [e, A, randomUUID()])).rows[0].id;
    const f = await painel(e, async tx => { await tx.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('kidmais:agenda-config:' || $1::text, 0))", [e]);
      const cli = await cliente(a, e, "Cliente dois números VI", A); await tx.query("UPDATE clientes SET whatsapp=$2 WHERE id=$1::uuid", [cli, B]); return fechamento(a, e, base, cli, { data: mais(100 + i) }); });
    const marcar = (alvo: { tipo: string; id: string }, inicio: string) => comando({ acao: "marcar", chave: randomUUID(), unidadeId: null, tipo: "VISITA", data: mais(12 + i), inicio, pessoas: 2, ...funilDe, quem: { alvo } });
    const alvos = [{ tipo: "CONTATO", id: k }, { tipo: "FECHAMENTO", id: f }]; if (primeiro === "FECHAMENTO") alvos.reverse();
    await marcar(alvos[0], "09:00"); await recusa(marcar(alvos[1], "10:00"), "TELEFONE_JA_TEM_VISITA");
  }
  await comando({ acao: "recusar", id: x.visitaId, revisao: 1 }); assert.equal(await livre(e, mais(7), "10:00"), true);
});

test("aceitar pelo link não troca ação combinada depois nem esconde falha do funil: vira pendência no painel", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar(), leitor = await pessoa(e, "ADMINISTRATIVO", "MARKETING_VISUALIZAR");
  const comando = (c: Record<string, unknown>) => painel(e, tx => v.comandarVisita(tx, dona.g, c));
  const ligar = (k: string) => painel(e, tx => funil.executarOportunidade(tx, e, dona.usuario, { acao: "agendar", alvo: { tipo: "CONTATO", id: k }, esperada: null, proxima: { tipo: "Ligar", data: mais(1), responsavelId: dona.usuario } } as never, true)) as Promise<{ id: string }>;
  const sugerir = (id: string, inicio: string, m: Record<string, unknown> = {}) => comando({ acao: "sugerir", id, revisao: 1, data: mais(4), inicio, combinado: false, recebidaPor: dona.usuario, acaoEsperada: null, ...m });
  const aceitar = (token: string) => publico(tx => v.comandarPelaFamilia(tx, e, token, { acao: "aceitar", revisao: 2 }));
  const tipos = async (k: string) => (await abertas(e)).filter(x => x.k === k).map(x => x.tipo);

  const x = await publico(tx => v.pedirVisita(tx, e, familia())), kx = (await linha(x.visitaId)).contato_id;
  await sugerir(x.visitaId, "09:00"); const depois = await ligar(kx);
  assert.equal((await aceitar(x.token)).situacao, "CONFIRMADA");
  assert.deepEqual(await tipos(kx), ["Ligar"], "a ligação combinada depois fica");
  let item = await naFila(e, x.visitaId); assert.deepEqual([item.funilPendente, item.precisa], [true, true]);
  await comando({ acao: "funil-trocar", id: x.visitaId, revisao: item.revisao, recebidaPor: dona.usuario, acaoEsperada: depois.id });
  assert.deepEqual(await tipos(kx), ["Visita"]); assert.equal((await naFila(e, x.visitaId)).funilPendente, false);

  // A ação que o buffet viu ao sugerir pode ser trocada.
  const y = await publico(tx => v.pedirVisita(tx, e, familia({ data: mais(5) }))), ky = (await linha(y.visitaId)).contato_id, vista = await ligar(ky);
  await recusa(sugerir(y.visitaId, "10:00"), "MARKETING_CONFLITO");
  await sugerir(y.visitaId, "10:00", { acaoEsperada: vista.id }); await aceitar(y.token);
  assert.deepEqual(await tipos(ky), ["Visita"]); assert.equal((await naFila(e, y.visitaId)).funilPendente, false);

  // A ação que o buffet viu foi concluída antes do aceite: o cartão fica como a equipe deixou.
  const w = await publico(tx => v.pedirVisita(tx, e, familia({ data: mais(7) }))), kw = (await linha(w.visitaId)).contato_id, feita = await ligar(kw);
  await sugerir(w.visitaId, "11:00", { data: mais(7), acaoEsperada: feita.id });
  await painel(e, tx => funil.executarOportunidade(tx, e, dona.usuario, { acao: "concluir", alvo: { tipo: "CONTATO", id: kw }, esperada: feita.id } as never, true));
  assert.equal((await aceitar(w.token)).situacao, "CONFIRMADA"); assert.deepEqual(await tipos(kw), []); assert.equal((await naFila(e, w.visitaId)).funilPendente, true);

  // Quem receberia saiu da equipe: a visita vale e o painel mostra a pendência.
  const z = await publico(tx => v.pedirVisita(tx, e, familia({ data: mais(6) })));
  await sugerir(z.visitaId, "11:00", { recebidaPor: leitor.usuario });
  await a.query("UPDATE usuarios_administrativos SET ativo=false WHERE id=$1", [leitor.usuario]);
  assert.equal((await aceitar(z.token)).situacao, "CONFIRMADA");
  item = await naFila(e, z.visitaId); assert.equal(item.funilPendente, true);
  await comando({ acao: "funil-manter", id: z.visitaId, revisao: item.revisao }); assert.equal((await naFila(e, z.visitaId)).funilPendente, false);
});

test("horários desligados, mesmo horário, link da família, fila cheia, perda com sugestão e ação de outra empresa", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar({ vagas: 2 }), outra = await montar(), comando = (c: Record<string, unknown>) => painel(e, tx => v.comandarVisita(tx, dona.g, c)), funilDe = { recebidaPor: dona.usuario, acaoEsperada: null };
  const { visitaId, token } = await publico(tx => v.pedirVisita(tx, e, familia()));
  const aprovada = await publico(tx => v.pedirVisita(tx, e, familia({ data: mais(4) }))); await comando({ acao: "aprovar", id: aprovada.visitaId, revisao: 1, ...funilDe });
  await recusa(publico(tx => v.comandarPelaFamilia(tx, e, aprovada.token, { acao: "trocar", revisao: 2, data: mais(4), inicio: "10:00" })), "MESMO_HORARIO");
  // Repetir o próprio horário não renova o prazo do pedido, e a grade de troca não o oferece.
  const antes = await linha(visitaId); await recusa(publico(tx => v.comandarPelaFamilia(tx, e, token, { acao: "trocar", revisao: 1, data: mais(3), inicio: "10:00" })), "MESMO_HORARIO");
  assert.deepEqual(await linha(visitaId), antes);
  for (const [tk, dia] of [[token, mais(3)], [aprovada.token, mais(4)]]) { const { horarios: opcoes } = await publico(tx => v.horariosParaTrocar(tx, e, tk)); assert.ok(opcoes.length > 0 && !opcoes.some(h => h.data === dia && h.inicio === "10:00")); }
  // O horário que o buffet ofereceu: a família aceita, não pede de novo. Vale no pedido e na visita confirmada.
  for (const confirmada of [false, true]) {
    const o = await publico(tx => v.pedirVisita(tx, e, familia({ data: mais(9) }))); let revisao = 1, acaoEsperada: string | null = null;
    if (confirmada) { await comando({ acao: "aprovar", id: o.visitaId, revisao, ...funilDe }); revisao = 2; acaoEsperada = (await linha(o.visitaId)).acao_id; }
    await comando({ acao: "sugerir", id: o.visitaId, revisao, data: mais(10), inicio: "11:00", combinado: false, recebidaPor: dona.usuario, acaoEsperada });
    const oferecida = await linha(o.visitaId);
    await recusa(publico(tx => v.comandarPelaFamilia(tx, e, o.token, { acao: "trocar", revisao: revisao + 1, data: mais(10), inicio: "11:00" })), "MESMO_HORARIO");
    assert.deepEqual(await linha(o.visitaId), oferecida, "vencimento e revisão não mudam");
    assert.ok(!(await publico(tx => v.horariosParaTrocar(tx, e, o.token))).horarios.some(h => h.data === mais(10) && h.inicio === "11:00"));
    assert.equal((await publico(tx => v.comandarPelaFamilia(tx, e, o.token, { acao: "aceitar", revisao: revisao + 1 }))).situacao, "CONFIRMADA");
  }
  const enviados: string[] = []; for (let i = 0; i < 22; i++) enviados.push((await comando({ acao: "link", id: visitaId }) as { token: string }).token);
  for (const [qual, tk] of [["do pedido", token], ["da primeira mensagem", enviados[0]], ["da última mensagem", enviados[21]]]) assert.equal((await publico(tx => v.consultarPedido(tx, e, tk))).situacao, "AGUARDANDO", `o link ${qual} não cai`);
  // Ação do funil de outra empresa: o banco recusa.
  const k = (await a.query("INSERT INTO marketing_contatos(empresa_id,canal_atendimento,nome,telefone,chave_idempotencia,vinculo_cliente) VALUES($1,'TELEFONE','Outra VI',$2,$3,'SEM_CLIENTE') RETURNING id::text", [outra.e, fone(), randomUUID()])).rows[0].id;
  const alheia = await painel(outra.e, tx => funil.executarOportunidade(tx, outra.e, outra.dona.usuario, { acao: "agendar", alvo: { tipo: "CONTATO", id: k }, esperada: null, proxima: { tipo: "Ligar", data: mais(1), responsavelId: outra.dona.usuario } } as never, true)) as { id: string };
  await assert.rejects(a.query("UPDATE visitas SET acao_id=$2 WHERE id=$1", [visitaId, alheia.id]), /kidmais189_visita_acao_fk/);
  // 510 visitas encerradas mais à frente não escondem o pedido que espera resposta.
  await a.query(`INSERT INTO visitas(empresa_id,tipo,contato_id,origem,situacao,data,inicio,fim,pessoas,encerrada_por,chave_hash,pedido_hash)
    SELECT empresa_id,tipo,contato_id,origem,'CANCELADA',data+20,inicio,fim,pessoas,'BUFFET',encode(sha256(convert_to('c'||n,'UTF8')),'hex'),pedido_hash FROM visitas,generate_series(1,510) n WHERE id=$1`, [visitaId]);
  const lista = await painel(e, tx => v.listarVisitas(tx, e, true)); assert.equal(lista.itens.find(i => i.id === visitaId)?.precisa, true); assert.ok(lista.precisam >= 1); assert.equal(lista.itens.length, 504);
  // O horário pedido já passou, mas o buffet ofereceu outro: a perda cancela mesmo assim.
  await comando({ acao: "sugerir", id: visitaId, revisao: 1, data: mais(6), inicio: "09:00", combinado: false, ...funilDe }); await passar(visitaId);
  await painel(e, async tx => funil.executarOportunidade(tx, e, dona.usuario, { acao: "perder", alvo: { tipo: "CONTATO", id: (await linha(visitaId)).contato_id }, esperada: null, perda: { motivo: "Preço" } } as never, true, dona.membership));
  const l = await linha(visitaId); assert.deepEqual([l.situacao, l.encerrada_por, l.aviso_pendente, l.nova_data], ["CANCELADA", "FUNIL", true, null]);
  // Desligou: a equipe também não marca nem oferece horário novo.
  await painel(e, tx => v.salvarHorarios(tx, dona.g, horarios({ revisao: 1, ativa: false, vagas: 2 })));
  await recusa(comando({ acao: "marcar", chave: randomUUID(), unidadeId: null, tipo: "VISITA", data: mais(7), inicio: "09:00", pessoas: 2, ...funilDe, quem: { cartaoEsperado: null, nome: "Por telefone", telefone: fone(), canal: "TELEFONE" } }), "VISITA_INDISPONIVEL");
  await recusa(comando({ acao: "sugerir", id: aprovada.visitaId, revisao: 2, data: mais(7), inicio: "09:00", combinado: true, recebidaPor: dona.usuario, acaoEsperada: (await abertas(e))[0].id }), "VISITA_INDISPONIVEL");
});

test("aprovar troca a próxima ação do funil e só então cria o cliente; compareceu e fechou seguem o funil", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar(), leitor = await pessoa(e, "ADMINISTRATIVO", "MARKETING_VISUALIZAR");
  const { visitaId } = await publico(tx => v.pedirVisita(tx, e, familia())), k = (await linha(visitaId)).contato_id;
  assert.equal((await a.query("SELECT count(*)::int AS n FROM clientes WHERE empresa_id=$1", [e])).rows[0].n, 0, "pedido não vira cadastro");
  const ligar = await painel(e, tx => funil.executarOportunidade(tx, e, dona.usuario, { acao: "agendar", alvo: { tipo: "CONTATO", id: k }, esperada: null, proxima: { tipo: "Ligar", data: mais(1), responsavelId: dona.usuario } } as never, true)) as { id: string };
  assert.equal((await painel(e, tx => v.detalharVisita(tx, e, visitaId))).acaoAberta?.id, ligar.id);
  const aprovar = { acao: "aprovar", id: visitaId, revisao: 1, recebidaPor: leitor.usuario, acaoEsperada: null as string | null };
  await assert.rejects(painel(e, tx => v.comandarVisita(tx, dona.g, aprovar)), /próxima ação mudou/);
  await painel(e, tx => v.comandarVisita(tx, dona.g, { ...aprovar, acaoEsperada: ligar.id }));
  const [visita] = await abertas(e);
  assert.deepEqual([visita.tipo, visita.data, visita.r, visita.k], ["Visita", mais(3), leitor.usuario, k]);
  assert.equal((await linha(visitaId)).acao_id, visita.id);
  assert.equal((await a.query("SELECT resultado FROM oportunidades_acoes WHERE id=$1", [ligar.id])).rows[0].resultado, "SUBSTITUIDA");
  assert.equal((await naFila(e, visitaId)).avisoPendente, true);
  await painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "avisada", id: visitaId, revisao: 2 }));
  assert.equal((await naFila(e, visitaId)).precisa, false);
  await recusa(painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "compareceu", id: visitaId, revisao: 3 })), "VISITA_MUDOU");
  await passar(visitaId);
  assert.equal((await naFila(e, visitaId)).comoFoi, true);
  await painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "compareceu", id: visitaId, revisao: 3 }));
  assert.equal((await abertas(e)).length, 0); assert.equal((await a.query("SELECT resultado FROM oportunidades_acoes WHERE id=$1", [visita.id])).rows[0].resultado, "FEITA");
  assert.equal((await naFila(e, visitaId)).precisa, true, "falta dizer se fechou");
  await painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "fechou", id: visitaId, revisao: 4 }));
  assert.deepEqual((await abertas(e)).map(x => [x.tipo, x.data]), [["Enviar proposta", hoje]]);
  assert.equal((await a.query("SELECT status FROM marketing_contatos WHERE id=$1", [k])).rows[0].status !== "DESCARTADO", true, "não marca venda nem perda");
  assert.equal((await a.query("SELECT count(*)::int AS n FROM fechamentos WHERE empresa_id=$1", [e])).rows[0].n, 0);
});

test("pensando, não fechou e faltou usam as regras do funil; a perda cancela a visita futura", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar();
  const confirmada = async (data: string, inicio: string) => { const { visitaId } = await publico(tx => v.pedirVisita(tx, e, familia({ data, inicio })));
    await painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "aprovar", id: visitaId, revisao: 1, recebidaPor: dona.usuario, acaoEsperada: null })); return visitaId; };
  const doContato = async (id: string) => { const k = (await linha(id)).contato_id; return { k, acoes: (await abertas(e)).filter(x => x.k === k), ...(await a.query("SELECT status,perda_motivo FROM marketing_contatos WHERE id=$1", [k])).rows[0] }; };
  const comando = (c: Record<string, unknown>) => painel(e, tx => v.comandarVisita(tx, dona.g, c));

  const v1 = await confirmada(mais(3), "09:00"); await passar(v1); await comando({ acao: "compareceu", id: v1, revisao: 2 });
  await recusa(comando({ acao: "pensando", id: v1, revisao: 3, data: mais(-2), contato: "Ligar" }), "DATA_INVALIDA");
  await comando({ acao: "pensando", id: v1, revisao: 3, data: mais(7), contato: "Ligar" });
  assert.deepEqual((await doContato(v1)).acoes.map((x: { tipo: string; data: string }) => [x.tipo, x.data]), [["Ligar", mais(7)]]);

  const v2 = await confirmada(mais(3), "10:00"); await passar(v2); await comando({ acao: "compareceu", id: v2, revisao: 2 });
  await comando({ acao: "nao-fechou", id: v2, revisao: 3, perda: { motivo: "Preço" } });
  let c = await doContato(v2); assert.deepEqual([c.status, c.perda_motivo, c.acoes.length], ["DESCARTADO", "Preço", 0]);

  const v3 = await confirmada(mais(3), "11:00"); await passar(v3); await comando({ acao: "faltou", id: v3, revisao: 2, depois: "OUTRO_HORARIO" });
  assert.deepEqual((await doContato(v3)).acoes.map((x: { tipo: string; data: string }) => [x.tipo, x.data]), [["WhatsApp", hoje]]);
  const v4 = await confirmada(mais(4), "09:00"); await passar(v4); await comando({ acao: "faltou", id: v4, revisao: 2, depois: "ENCERRAR" });
  c = await doContato(v4); assert.deepEqual([c.status, c.perda_motivo, (await linha(v4)).situacao], ["DESCARTADO", "Parou de responder", "FALTOU"]);

  // Perda pelo funil, com a visita ainda por vir.
  const v5 = await confirmada(mais(5), "09:00"); c = await doContato(v5);
  await comando({ acao: "avisada", id: v5, revisao: 2 });
  await painel(e, tx => funil.executarOportunidade(tx, e, dona.usuario, { acao: "perder", alvo: { tipo: "CONTATO", id: c.k }, esperada: c.acoes[0].id, perda: { motivo: "Data ocupada" } } as never, true, dona.membership));
  const l = await linha(v5); assert.deepEqual([l.situacao, l.encerrada_por, l.aviso_pendente], ["CANCELADA", "FUNIL", true]);
  assert.equal(await livre(e, mais(5), "09:00"), true);
  assert.equal((await linha(v1)).situacao, "REALIZADA", "o histórico não muda");

  // Spam: o cartão sai do funil e a vaga também.
  const v6 = (await publico(tx => v.pedirVisita(tx, e, familia({ data: mais(6), inicio: "09:00" })))).visitaId;
  await a.query("UPDATE marketing_contatos SET status='SPAM' WHERE id=$1", [(await linha(v6)).contato_id]);
  assert.equal(await livre(e, mais(6), "09:00"), true); assert.equal((await naFila(e, v6)).precisa, false);
});

test("negociação: a visita segue o cartão; perder exige a Gestão", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar(), equipe = await pessoa(e, "ADMINISTRATIVO", "MARKETING_CAMPANHAS_EDITAR"), telefone = fone();
  const f = await painel(e, async tx => { await tx.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('kidmais:agenda-config:' || $1::text, 0))", [e]);
    return fechamento(a, e, await comercial(a, e), await cliente(a, e, "Cliente VI", telefone), { data: mais(90) }); });
  const { visitaId } = await publico(tx => v.pedirVisita(tx, e, familia({ telefone })));
  assert.equal((await linha(visitaId)).fechamento_id, f, "usa a negociação aberta, sem contato novo");
  await painel(e, tx => v.comandarVisita(tx, equipe.g, { acao: "aprovar", id: visitaId, revisao: 1, recebidaPor: equipe.usuario, acaoEsperada: null }));
  await passar(visitaId);
  await painel(e, tx => v.comandarVisita(tx, equipe.g, { acao: "compareceu", id: visitaId, revisao: 2 }));
  const perder = { acao: "nao-fechou", id: visitaId, revisao: 3, perda: { motivo: "Preço" } };
  await recusa(painel(e, tx => v.comandarVisita(tx, equipe.g, perder)), "OPORTUNIDADE_SEM_PERMISSAO");
  assert.equal((await linha(visitaId)).resultado, null);
  await painel(e, tx => v.comandarVisita(tx, dona.g, perder));
  assert.equal((await a.query("SELECT status FROM fechamentos WHERE id=$1", [f])).rows[0].status, "CANCELADO");
});

test("família troca, aceita e cancela pelo link; o horário antigo vale até o novo ser aceito", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar();
  const { visitaId, token } = await publico(tx => v.pedirVisita(tx, e, familia()));
  const ver = () => publico(tx => v.consultarPedido(tx, e, token)), pela = (c: Record<string, unknown>) => publico(tx => v.comandarPelaFamilia(tx, e, token, c));
  const antes = await linha(visitaId); await ver(); await ver(); assert.deepEqual(await linha(visitaId), antes, "abrir o link não muda nada");
  // Buffet sugere: o horário antigo do pedido fica livre, o sugerido fica preso, e a família aceita.
  await painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "sugerir", id: visitaId, revisao: 1, data: mais(4), inicio: "09:00", combinado: false, recado: "Nesse dia temos degustação.", recebidaPor: dona.usuario, acaoEsperada: null }));
  let pg = await ver(); assert.deepEqual([pg.situacao, pg.novoHorario?.data, pg.pode.aceitar, pg.valeOAtual], ["OUTRO_HORARIO", mais(4), true, false]);
  assert.equal(await livre(e, mais(3), "10:00"), true); assert.equal(await livre(e, mais(4), "09:00"), false);
  await recusa(pela({ acao: "aceitar", revisao: 1 }), "VISITA_MUDOU");
  pg = await pela({ acao: "aceitar", revisao: pg.revisao }); assert.deepEqual([pg.situacao, pg.data, pg.inicio], ["CONFIRMADA", mais(4), "09:00"]);
  assert.deepEqual((await abertas(e)).map(x => [x.tipo, x.data, x.r]), [["Visita", mais(4), dona.usuario]]);
  // Família pede troca da confirmada: os dois horários ficam presos até a resposta.
  pg = await pela({ acao: "trocar", revisao: pg.revisao, data: mais(5), inicio: "11:00" });
  assert.deepEqual([pg.situacao, pg.valeOAtual], ["TROCA_PEDIDA", true]);
  assert.equal(await livre(e, mais(4), "09:00"), false); assert.equal(await livre(e, mais(5), "11:00"), false);
  await painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "recusar", id: visitaId, revisao: pg.revisao }));
  pg = await ver(); assert.deepEqual([pg.situacao, pg.data], ["CONFIRMADA", mais(4)]); assert.equal(await livre(e, mais(5), "11:00"), true);
  pg = await pela({ acao: "trocar", revisao: pg.revisao, data: mais(5), inicio: "11:00" });
  await painel(e, async tx => v.comandarVisita(tx, dona.g, { acao: "aprovar", id: visitaId, revisao: pg.revisao, recebidaPor: dona.usuario, acaoEsperada: (await abertas(e))[0].id }));
  pg = await ver(); assert.deepEqual([pg.situacao, pg.data, pg.inicio], ["CONFIRMADA", mais(5), "11:00"]); assert.equal(await livre(e, mais(4), "09:00"), true);
  pg = await pela({ acao: "cancelar", revisao: pg.revisao }); assert.equal(pg.situacao, "CANCELADA");
  assert.equal(await livre(e, mais(5), "11:00"), true);
  assert.deepEqual((await abertas(e)).map(x => [x.tipo, x.data]), [["WhatsApp", hoje]], "o buffet retoma o contato");
  await recusa(pela({ acao: "trocar", revisao: pg.revisao, data: mais(5), inicio: "11:00" }), "VISITA_MUDOU");
  // Link: token errado e velho respondem o mesmo; o painel emite outro sem derrubar o primeiro.
  const novo = await painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "link", id: visitaId }));
  assert.equal((await publico(tx => v.consultarPedido(tx, e, novo.token!))).situacao, "CANCELADA"); await ver();
  await recusa(publico(tx => v.consultarPedido(tx, e, "x".repeat(43))), "VISITA_LINK_INVALIDO");
  await a.query("UPDATE visitas SET data=$2::date WHERE id=$1", [visitaId, mais(-31)]); await recusa(ver(), "VISITA_LINK_INVALIDO");
});

test("horários: só a Gestão muda, revisão conferida, dia fechado, bloqueio da Agenda e degustação só com o convite", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar({ diasFechados: [mais(5)] }), equipe = await pessoa(e, "ADMINISTRATIVO", "MARKETING_CAMPANHAS_EDITAR");
  await recusa(painel(e, tx => v.salvarHorarios(tx, equipe.g, horarios({ revisao: 1 }))), "VISITA_SEM_PERMISSAO");
  await recusa(painel(e, tx => v.salvarHorarios(tx, dona.g, horarios())), "VISITA_MUDOU");
  await assert.rejects(painel(e, tx => v.salvarHorarios(tx, dona.g, horarios({ revisao: 1, periodos: [{ dia: 1, inicio: "09:00", fim: "11:00" }, { dia: 1, inicio: "10:00", fim: "12:00" }] }))), /um não entra no outro/);
  assert.equal(await livre(e, mais(5), "10:00"), false, "dia sem visita");
  assert.equal(await livre(e, hoje, "10:00"), false, "antecedência de um dia");
  assert.equal(await livre(e, mais(31), "10:00"), false, "fora da janela");
  await recusa(publico(tx => v.pedirVisita(tx, e, familia({ inicio: "10:07" }))), "HORARIO_OCUPADO");
  const deg = await painel(e, tx => v.salvarHorarios(tx, dona.g, horarios({ tipo: "DEGUSTACAO" })));
  await recusa(publico(tx => v.pedirVisita(tx, e, familia({ tipo: "DEGUSTACAO" }))), "VISITA_INDISPONIVEL");
  await publico(tx => v.pedirVisita(tx, e, familia({ tipo: "DEGUSTACAO", codigo: deg.codigoConvite })));
  assert.equal(await livre(e, mais(3), "10:00"), true, "degustação tem vagas próprias");
  await painel(e, tx => v.salvarHorarios(tx, dona.g, horarios({ revisao: 1, ativa: false })));
  await recusa(publico(tx => v.horariosParaFamilia(tx, e, { unidadeId: null, tipo: "VISITA" })), "VISITA_INDISPONIVEL");
  const tela = await painel(e, tx => v.consultarHorarios(tx, e));
  assert.deepEqual(tela.lista.map(l => [l.tipo, l.configuracao.ativa]), [["VISITA", false], ["DEGUSTACAO", true]]);
  // Recado: um por tipo, guardado como texto, apagado com vazio; a família só vê no pedido e o banco segura o limite.
  const com = await painel(e, tx => v.salvarHorarios(tx, dona.g, horarios({ revisao: 2, recado: " Há vaga na rua lateral.\r\n<b>Toque</b> a campainha 🎂. " })));
  assert.equal(com.recado, "Há vaga na rua lateral.\n<b>Toque</b> a campainha 🎂.");
  assert.deepEqual((await painel(e, tx => v.consultarHorarios(tx, e))).lista.map(l => l.configuracao.recado), [com.recado, null]);
  assert.deepEqual(Object.keys(await publico(tx => v.horariosParaFamilia(tx, e, { unidadeId: null, tipo: "VISITA" }))).sort(), ["duracaoMin", "hoje", "horarios"]);
  for (const ruim of ["", " x", "a".repeat(201)]) await assert.rejects(painel(e, tx => tx.query("UPDATE visita_configuracoes SET recado=$2 WHERE empresa_id=$1::uuid", [e, ruim])), /kidmais189_config_recado/);
  assert.equal((await painel(e, tx => v.salvarHorarios(tx, dona.g, horarios({ revisao: 3, recado: "  " })))).recado, null);
});

test("página da família: buffet, endereço, recado dos horários e link preso ao buffet do endereço", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar({ recado: "Entrada pela lateral." }), outro = await montar();
  const { visitaId, token } = await publico(tx => v.pedirVisita(tx, e, familia())), ver = () => publico(tx => v.consultarPedido(tx, e, token));
  let pg = await ver(); assert.deepEqual([pg.buffet, pg.recadoDosHorarios, pg.recado, pg.semResposta, pg.jaPassou], ["Buffet sintético VI", "Entrada pela lateral.", null, false, false]);
  assert.ok(!/Sintética|1198/.test(JSON.stringify(pg)), "nada da família na página");
  await recusa(publico(tx => v.consultarPedido(tx, outro.e, token)), "VISITA_LINK_INVALIDO");
  await recusa(publico(tx => v.horariosParaTrocar(tx, outro.e, token)), "VISITA_LINK_INVALIDO");
  await recusa(publico(tx => v.comandarPelaFamilia(tx, outro.e, token, { acao: "cancelar", revisao: 1 })), "VISITA_LINK_INVALIDO");
  await a.query("UPDATE visitas SET vence_em=clock_timestamp()-interval '1 minute' WHERE id=$1", [visitaId]);
  pg = await ver(); assert.deepEqual([pg.situacao, pg.semResposta, pg.recadoDosHorarios], ["NAO_MARCADA", true, null]);
  assert.deepEqual((await publico(tx => v.unidadesParaFamilia(tx, e, { tipo: "VISITA" }))).length, 1);
  assert.deepEqual(await publico(tx => v.unidadesParaFamilia(tx, e, { tipo: "DEGUSTACAO", codigo: "x".repeat(22) })), []);
  const deg = await painel(e, tx => v.salvarHorarios(tx, dona.g, horarios({ tipo: "DEGUSTACAO" }))), convite = (codigo?: string) => publico(tx => v.unidadesParaFamilia(tx, e, { tipo: "DEGUSTACAO", codigo }));
  assert.deepEqual([(await convite()).length, (await convite("x".repeat(22))).length, (await convite(deg.codigoConvite!)).length], [0, 0, 1]);
});

test("caixa de mensagens: só vira autorização quando a visita entra no funil do cliente, e uma vez só", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar(), autorizacoes = async () => (await a.query("SELECT estado,origem FROM marketing_contato_autorizacoes WHERE empresa_id=$1", [e])).rows;
  const aprovar = (id: string) => painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "aprovar", id, revisao: 1, recebidaPor: dona.usuario, acaoEsperada: null }));
  const sem = await publico(tx => v.pedirVisita(tx, e, familia({ data: mais(4) }))); await aprovar(sem.visitaId); assert.deepEqual(await autorizacoes(), [], "caixa desmarcada não autoriza");
  const com = await publico(tx => v.pedirVisita(tx, e, familia({ autorizaWhatsapp: true }))); assert.equal((await linha(com.visitaId)).autoriza_whatsapp, true); assert.deepEqual(await autorizacoes(), [], "o pedido sozinho não autoriza");
  await aprovar(com.visitaId); const r = await autorizacoes(); assert.equal(r.length, 1); assert.equal(r[0].origem, "FORMULARIO_SITE");
  assert.equal((await linha(com.visitaId)).autoriza_whatsapp, false, "usada uma vez");
  await assert.rejects(publico(tx => v.pedirVisita(tx, e, familia({ autorizaWhatsapp: false, data: mais(6) }))), /autorizaWhatsapp/);
  // O contato virou negociação entre o pedido e a aprovação: vale a autorização do fechamento, não a caixa da visita.
  const telefone = fone(), virou = await publico(tx => v.pedirVisita(tx, e, familia({ telefone, autorizaWhatsapp: true, data: mais(7) })));
  await painel(e, async tx => { await tx.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('kidmais:agenda-config:' || $1::text, 0))", [e]);
    const base = await comercial(a, e), cli = await cliente(a, e, "Cliente da conversão VI", telefone), f = await fechamento(a, e, base, cli, { data: mais(80) });
    await tx.query("UPDATE marketing_contatos SET cliente_id=$2::uuid,fechamento_id=$3::uuid,vinculo_cliente='EXISTENTE_CONTATO',status='CONVERTIDO' WHERE id=(SELECT contato_id FROM visitas WHERE id=$1::uuid)", [virou.visitaId, cli, f]); });
  await aprovar(virou.visitaId); assert.equal((await linha(virou.visitaId)).situacao, "CONFIRMADA"); assert.equal((await autorizacoes()).length, 1, "cartão em negociação não autoriza");
});

test("rotas da família: chave, código do endereço, armadilha, aviso só do que é novo e o link fora da URL", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar(), codigo = (await a.query("SELECT codigo FROM empresas WHERE id=$1", [e])).rows[0].codigo, avisos: string[] = [];
  const leitura = porTransacao(a), extras = { "db/postgres": { db: () => ({ query: (q: string, x?: unknown[]) => a.query(q, x) }), withTransaction: leitura, withTransacaoLeitura: leitura } };
  const h = carregarComBanco("lib/visitas/http-publico.ts", a, () => sessao, extras) as unknown as typeof import("./http-publico.ts");
  const pedir = (corpo: unknown, de = codigo) => new Request(`http://x/api/publico/visitas/x?empresa=${de}`, { method: "POST", body: JSON.stringify(corpo) }) as never, avisar = (x: string, m: string) => { avisos.push(`${x}:${m}`); };
  const ler = async (r: Promise<Response>) => { const x = await r; assert.equal(x.headers.get("cache-control"), "no-store"); return { status: x.status, ...await x.json() }; };
  const antes = process.env.VISITAS_ENABLED, ambiente = process.env.KIDMAIS_DEPLOY_ENV;
  try {
    delete process.env.VISITAS_ENABLED; for (const f of [h.responderHorarios, h.responderPedir, h.responderPedido, h.responderComando]) assert.equal((await ler(f(pedir({}), avisar))).status, 404);
    process.env.VISITAS_ENABLED = "true";
    const livres = await ler(h.responderHorarios(pedir({ tipo: "VISITA" }))); assert.equal(livres.status, 200, JSON.stringify(livres)); assert.ok(livres.data.horarios.length > 0);
    assert.deepEqual((await ler(h.responderHorarios(pedir({ tipo: "DEGUSTACAO" })))).data.horarios, []);
    assert.equal((await ler(h.responderHorarios(pedir({ tipo: "VISITA" }, "nao-existe-vi")))).codigo, "VISITA_INDISPONIVEL");
    const robo = await ler(h.responderPedir(pedir({ ...familia(), website: "http://spam" }), avisar)); assert.match(robo.data.token, /^[\w-]{43}$/); assert.equal((await a.query("SELECT count(*)::int AS n FROM visitas WHERE empresa_id=$1", [e])).rows[0].n, 0);
    assert.match((await ler(h.responderPedir(pedir({ ...familia(), website: `http://spam/${"x".repeat(300)}` }), avisar))).data.token, /^[\w-]{43}$/, "texto longo na armadilha também responde igual");
    // Corpo sem Content-Length: para de receber ao passar do limite, sem ler o resto.
    let lidos = 0; const longo = new ReadableStream({ pull(c) { lidos++; c.enqueue(new Uint8Array(1_000)); if (lidos === 500) c.close(); } });
    const grande = await ler(h.responderPedir(new Request(`http://x/api/publico/visitas/x?empresa=${codigo}`, { method: "POST", body: longo, duplex: "half" } as never) as never, avisar)); assert.equal(grande.status, 413); assert.ok(lidos < 10, `leu ${lidos} partes`);
    assert.equal((await ler(h.responderHorarios(new Request(`http://x/api/publico/visitas/x?empresa=${codigo}`, { method: "POST", body: `\uFEFF${JSON.stringify({ tipo: "VISITA" })}` }) as never))).status, 200, "BOM no começo do corpo");
    assert.equal((await ler(h.responderPedir(pedir(familia({ telefone: "123" })), avisar))).erro, "Informe o WhatsApp com DDD."); assert.deepEqual(avisos, []);
    const corpo = { ...familia(), website: "" }, novo = await ler(h.responderPedir(pedir(corpo), avisar)); assert.deepEqual(Object.keys(novo.data), ["token"]);
    assert.equal((await ler(h.responderPedir(pedir(corpo), avisar))).data.token, novo.data.token); assert.deepEqual(avisos, [`${e}:PEDIDO`], "repetir não avisa de novo");
    const token = novo.data.token, visto = await ler(h.responderPedido(pedir({ token }))); assert.equal(visto.data.pedido.situacao, "AGUARDANDO"); assert.match(visto.data.pedido.evento, /^visita-[0-9a-f]{32}$/); assert.ok((await ler(h.responderPedido(pedir({ token, horarios: true })))).data.horarios.horarios.length > 0);
    const troca = await ler(h.responderComando(pedir({ token, acao: "trocar", revisao: 1, data: mais(5), inicio: "09:00" }), avisar)); assert.equal(troca.data.pedido.data, mais(5)); assert.equal(troca.data.pedido.evento, visto.data.pedido.evento, "mudar o horário não muda o evento");
    const fim = await ler(h.responderComando(pedir({ token, acao: "cancelar", revisao: 2 }), avisar)); assert.equal(fim.data.pedido.situacao, "CANCELADA"); assert.deepEqual(avisos, [`${e}:PEDIDO`, `${e}:TROCA`]);
    assert.equal((await ler(h.responderPedido(pedir({ token: "x".repeat(43) })))).codigo, "VISITA_LINK_INVALIDO");
    // Aviso: gestão e quem pode responder; quem só vê e quem saiu não recebem; nada da família no texto.
    const av = carregarComBanco("lib/visitas/aviso-equipe.ts", a, () => sessao, extras) as unknown as typeof import("./aviso-equipe.ts"), equipe = await pessoa(e, "ADMINISTRATIVO", "MARKETING_CAMPANHAS_EDITAR"), leitor = await pessoa(e, "ADMINISTRATIVO", "MARKETING_VISUALIZAR"), saiu = await pessoa(e, "ADMINISTRATIVO", "MARKETING_CAMPANHAS_EDITAR");
    await a.query("UPDATE usuarios_administrativos SET ativo=false WHERE id=$1", [saiu.usuario]);
    const mail = async (u: string) => (await a.query("SELECT email FROM usuarios_administrativos WHERE id=$1", [u])).rows[0].email, leitorEmail = await mail(leitor.usuario), enviados: Array<{ para: string; texto: string; html: string; assunto: string; idempotencia?: string }> = [];
    const portas = { ler: leitura as never, configurado: () => true, origem: () => "https://painel.test", agora: () => 0, enviar: async (m: (typeof enviados)[number]) => { enviados.push(m); if (enviados.length === 1) throw new Error("fora"); return { provedor: "arquivo" as const, idExterno: null }; } };
    assert.equal(await av.avisarEquipeDaVisita(e, "PEDIDO", portas), 1, "uma falha não impede o outro");
    assert.deepEqual(enviados.map(m => m.para).sort(), [await mail(dona.usuario), await mail(equipe.usuario)].sort()); assert.ok(!enviados.some(m => m.para === leitorEmail));
    for (const m of enviados) { assert.ok(m.texto.includes("https://painel.test/admin/visitas") && !/Sintética|1198|#/.test(m.texto), m.texto); assert.match(m.idempotencia!, /^[\w:/-]{1,200}$/); }
    assert.equal(await av.avisarEquipeDaVisita(e, "PEDIDO", { ...portas, configurado: () => false }), 0); assert.equal(enviados.length, 2);
    // Lista de avisos do Atendimento: vale só para quem pode responder; só com um leitor, volta à Gestão e aos editores.
    const equipeEmail = await mail(equipe.usuario); process.env.KIDMAIS_DEPLOY_ENV = "staging";
    for (const [emails, esperado] of [[[leitorEmail], [await mail(dona.usuario), equipeEmail]], [[leitorEmail, equipeEmail], [equipeEmail]]]) {
      await a.query("INSERT INTO whatsapp_atendimento_config(empresa_id,ambiente,configuracao) VALUES($1,$2,$3::jsonb) ON CONFLICT (empresa_id,ambiente) DO UPDATE SET configuracao=excluded.configuracao", [e, "staging", JSON.stringify({ ativo: false, nome: "Buffet sintético VI", perguntas: [], avisoEquipe: { emails } })]);
      assert.deepEqual((await leitura(tx => av.destinatariosDaVisita(tx, e))).sort(), [...esperado].sort());
    }
  } finally { if (ambiente === undefined) delete process.env.KIDMAIS_DEPLOY_ENV; else process.env.KIDMAIS_DEPLOY_ENV = ambiente; if (antes === undefined) delete process.env.VISITAS_ENABLED; else process.env.VISITAS_ENABLED = antes; }
});

test("exclusão a pedido do titular limpa o recado, os dados da festa e os links da visita", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar(), telefone = fone();
  // Cartão do canal WhatsApp já aberto: o pedido do site usa o mesmo (e só ele aceita o vínculo da conversa, 132).
  const k = (await a.query("INSERT INTO marketing_contatos(empresa_id,canal_atendimento,nome,telefone,chave_idempotencia,vinculo_cliente) VALUES($1,'WHATSAPP','Família Sintética',$2,$3,'SEM_CLIENTE') RETURNING id::text", [e, telefone, randomUUID()])).rows[0].id;
  const { visitaId, token } = await publico(tx => v.pedirVisita(tx, e, familia({ telefone, festaData: mais(90), festaConvidados: 40 })));
  await painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "recusar", id: visitaId, revisao: 1, recado: "Família Sintética, ligue para nós." }));
  assert.equal((await linha(visitaId)).contato_id, k);
  const conversa = (await a.query("INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato) VALUES($1,'staging',$2) RETURNING id::text", [e, "55" + telefone])).rows[0].id;
  await a.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES($1,'staging',$2,$3)", [e, k, conversa]);
  const walle = carregarComBanco("lib/whatsapp/atendimento/walle/oportunidade.ts", a, () => sessao, {}, cache) as unknown as typeof import("../whatsapp/atendimento/walle/oportunidade.ts");
  await publico(tx => walle.anonimizarOportunidadesDaConversa(tx, e, "staging", conversa, "55" + telefone));
  const l = await linha(visitaId); assert.deepEqual([l.recado, l.festa_data, l.festa_convidados], [null, null, null]);
  await recusa(publico(tx => v.consultarPedido(tx, e, token)), "VISITA_LINK_INVALIDO");
  const item = await naFila(e, visitaId); assert.ok(!JSON.stringify(item).includes("Sintética") && !JSON.stringify(item).includes(telefone));
});

test("rotas do painel: chave desligada é 404; quem só vê o funil não aprova nem recebe o telefone", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar(), leitor = await pessoa(e, "ADMINISTRATIVO", "MARKETING_VISUALIZAR"), telefone = fone();
  const { visitaId } = await publico(tx => v.pedirVisita(tx, e, familia({ telefone })));
  const extras = { "db/postgres": { db: () => ({ query: (q: string, x?: unknown[]) => a.query(q, x) }), withTransaction: porTransacao(a) } };
  type Rota = { GET: (r: unknown) => Promise<Resposta>; POST: (r: unknown) => Promise<Resposta> };
  const rota = carregarComBanco("app/api/admin/visitas/route.ts", a, () => sessao, extras, cache) as unknown as Rota;
  const rotaH = carregarComBanco("app/api/admin/visitas/horarios/route.ts", a, () => sessao, extras, cache) as unknown as Rota;
  const url = "http://127.0.0.1:3000/api/admin/visitas", aprovar = { acao: "aprovar", id: visitaId, revisao: 1, recebidaPor: dona.usuario, acaoEsperada: null };
  const antes = process.env.VISITAS_ENABLED;
  try {
    delete process.env.VISITAS_ENABLED; sessao = dona.sessao;
    for (const r of [rota, rotaH]) for (const chamar of [() => r.GET(pedido(url)), () => r.POST(pedido(url, aprovar))]) await assert.rejects(async () => chamar(), /NEXT_HTTP_ERROR_FALLBACK;404/);
    process.env.VISITAS_ENABLED = "true"; sessao = leitor.sessao;
    const visto = await rota.GET(pedido(url)), lido = await visto.text(); assert.equal(visto.status, 200, lido);
    assert.ok(lido.includes(visitaId) && !lido.includes(telefone));
    assert.equal((await rota.POST(pedido(url, aprovar))).status, 403); assert.equal((await rotaH.POST(pedido(url, horarios({ revisao: 1 })))).status, 403);
    sessao = dona.sessao;
    assert.ok((await (await rota.GET(pedido(url))).text()).includes(telefone));
    assert.equal((await rota.POST(pedido(url, { ...aprovar, empresaId: e }))).status, 400, "campo a mais é recusado");
    const ok = await rota.POST(pedido(url, aprovar)); assert.equal(ok.status, 200, await ok.text());
    assert.equal((await rotaH.GET(pedido(`${url}/horarios`))).status, 200);
  } finally { if (antes === undefined) delete process.env.VISITAS_ENABLED; else process.env.VISITAS_ENABLED = antes; }
});

test("painel: o que a tela oferece é o que o comando aceita, com o número do menu igual ao da lista", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar(), equipe = await pessoa(e, "ADMINISTRATIVO", "MARKETING_CAMPANHAS_EDITAR"), menu = carregarComBanco("lib/visitas/painel.ts", a, () => sessao, {}, cache) as unknown as typeof import("./painel.ts");
  const numero = () => publico(tx => menu.precisamNoMenu(tx, e)), todos = async (gestao = true) => painel(e, tx => v.listarVisitas(tx, e, true, gestao));
  assert.equal(await numero(), 0);
  const { visitaId: id } = await publico(tx => v.pedirVisita(tx, e, familia()));
  const comandar = (c: Record<string, unknown>, g = dona.g) => painel(e, tx => v.comandarVisita(tx, g, c)), rev = async () => (await linha(id)).revisao as number;
  const quem = { recebidaPor: dona.usuario, acaoEsperada: null as string | null };
  // Cada comando é tentado e desfeito: aceito se e só se a tela o oferece.
  const conferir = async (quando: string) => {
    const item = (await todos()).itens.find(i => i.id === id)!, pode = item.pode!, d = await painel(e, tx => v.detalharVisita(tx, e, id)), livre = d.livres[0], funil = { recebidaPor: dona.usuario, acaoEsperada: d.acaoAberta?.id ?? null }, base = { id, revisao: item.revisao };
    assert.equal(d.revisao, item.revisao); assert.equal(await numero(), item.precisa ? 1 : 0, quando); assert.equal(pode.sugerir, d.livres.length > 0, quando);
    if (item.situacao === "CONFIRMADA" && pode.sugerir) assert.ok(!d.livres.some(h => h.data === item.data && h.inicio === item.inicio), "o horário de agora não é outro");
    for (const [oferece, comando] of [[pode.aprovar, { acao: "aprovar", ...base, ...funil }], [pode.recusar, { acao: "recusar", ...base }], [pode.cancelar, { acao: "cancelar", ...base }], [pode.presenca, { acao: "compareceu", ...base }],
      [pode.presenca, { acao: "faltou", ...base, depois: "OUTRO_HORARIO" }], [pode.resultado, { acao: "fechou", ...base }], [pode.avisar, { acao: "avisada", ...base }], [pode.manterAcao, { acao: "funil-manter", ...base }],
      [pode.trocarAcao, { acao: "funil-trocar", ...base, ...funil }], [pode.sugerir, { acao: "sugerir", ...base, data: livre?.data ?? mais(5), inicio: livre?.inicio ?? "09:00", combinado: true, ...funil }]] as const) {
      const desfaz = new Error("desfaz");
      const r = await painel(e, async tx => { await v.comandarVisita(tx, dona.g, comando); throw desfaz; }).catch((erro: { code?: string; message: string }) => erro);
      assert.equal(r === desfaz, oferece, `${quando}: ${comando.acao} ${(r as Error).message}`);
    }
  };
  await conferir("pedida");
  await comandar({ acao: "aprovar", id, revisao: await rev(), ...quem }); await conferir("confirmada, sem avisar");
  await comandar({ acao: "avisada", id, revisao: await rev() }); await conferir("confirmada");
  const aberta = (await abertas(e))[0].id, outro = (await painel(e, tx => v.detalharVisita(tx, e, id))).livres.find(h => h.data === mais(2))!; assert.ok(outro, "há horário livre com prazo para a família responder");
  await comandar({ acao: "sugerir", id, revisao: await rev(), data: outro.data, inicio: outro.inicio, combinado: false, recebidaPor: dona.usuario, acaoEsperada: aberta });
  const oferecida = (await todos()).itens[0]; assert.equal(oferecida.situacao, "OUTRO_HORARIO"); assert.equal(oferecida.seguraOAtual, true); assert.deepEqual([oferecida.novoHorario?.data, oferecida.novoHorario?.inicio], [outro.data, outro.inicio]);
  await conferir("outro horário oferecido");
  // "A família aceitou": o horário oferecido, já combinado.
  await comandar({ acao: "sugerir", id, revisao: await rev(), data: outro.data, inicio: outro.inicio, combinado: true, recebidaPor: dona.usuario, acaoEsperada: aberta });
  const aceita = await linha(id); assert.deepEqual([aceita.situacao, aceita.dia, aceita.hora], ["CONFIRMADA", outro.data, outro.inicio]);
  await passar(id); await conferir("já aconteceu");
  await comandar({ acao: "compareceu", id, revisao: await rev() }, equipe.g); await conferir("compareceu");
  await comandar({ acao: "fechou", id, revisao: await rev() }, equipe.g); await conferir("respondida"); assert.equal(await numero(), 0);
});

test("painel: perda de negociação só para a Gestão; telefone conferido devolve o cartão desta empresa", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar(), outra = await montar(), telefone = fone();
  const conferir = (de: string, corpo: unknown = { acao: "conferir-telefone", telefone }) => painel(de, tx => v.conferirTelefone(tx, de, corpo));
  assert.deepEqual(await conferir(e), { cartao: null });
  const { visitaId } = await publico(tx => v.pedirVisita(tx, e, familia({ telefone })));
  const contato = String((await linha(visitaId)).contato_id), visto = { tipo: "CONTATO", id: contato };
  assert.deepEqual(await conferir(e), { cartao: { nome: "Família Sintética", alvo: visto, acaoAberta: null } }); assert.deepEqual(await conferir(outra.e), { cartao: null }, "o telefone de uma empresa não aparece na outra");
  await painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "aprovar", id: visitaId, revisao: 1, recebidaPor: dona.usuario, acaoEsperada: null }));
  assert.equal((await conferir(e)).cartao?.acaoAberta?.id, (await abertas(e))[0].id);
  await assert.rejects(conferir(e, { acao: "conferir-telefone", telefone: "12" })); await assert.rejects(conferir(e, { acao: "conferir-telefone", telefone, empresaId: outra.e }));
  const f = await painel(e, async tx => { await tx.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('kidmais:agenda-config:' || $1::text, 0))", [e]);
    return String(await fechamento(a, e, await comercial(a, e), await cliente(a, e, "Cliente da negociação VI", fone()), { data: mais(40), status: "RASCUNHO" })); });
  const m = await painel(e, tx => v.comandarVisita(tx, dona.g, { acao: "marcar", chave: randomUUID(), unidadeId: null, tipo: "VISITA", data: mais(6), inicio: "09:00", pessoas: 2, recebidaPor: dona.usuario, acaoEsperada: null, quem: { alvo: { tipo: "FECHAMENTO", id: f } } }));
  for (const [gestao, esperado] of [[false, "GESTAO"], [true, "SIM"]] as const) assert.equal((await painel(e, tx => v.listarVisitas(tx, e, true, gestao))).itens.find(i => i.id === m.id)!.pode!.perder, esperado);
  assert.equal((await painel(e, tx => v.listarVisitas(tx, e, false))).itens.find(i => i.id === m.id)!.pode, undefined, "quem só vê não recebe permissão");
});

test("painel: marcar só entra no cartão que a tela conferiu, e repetir o envio devolve a mesma visita", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar(), telefone = fone();
  const base = { acao: "marcar", chave: randomUUID(), unidadeId: null, tipo: "VISITA", data: mais(5), inicio: "10:00", pessoas: 2, recebidaPor: dona.usuario, acaoEsperada: null as string | null };
  const marcar = (cartaoEsperado: unknown, m: Record<string, unknown> = {}) => painel(e, tx => v.comandarVisita(tx, dona.g, { ...base, ...m, quem: { cartaoEsperado, nome: "Quem ligou", telefone, canal: "TELEFONE" } }));
  const { visitaId } = await publico(tx => v.pedirVisita(tx, e, familia({ telefone, data: mais(8) }))), a1 = { tipo: "CONTATO", id: String((await linha(visitaId)).contato_id) };
  await assert.rejects(marcar(null), /cartão deste telefone mudou/, "a tela não viu cartão, mas há um");
  await assert.rejects(marcar({ tipo: "CONTATO", id: randomUUID() }), /cartão deste telefone mudou/);
  const m = await marcar(a1); assert.equal((await linha(m.id)).contato_id, a1.id);
  // Resposta perdida: a tela confere de novo e vê outra próxima ação; a mesma chave devolve a mesma visita.
  assert.deepEqual(await marcar(a1, { acaoEsperada: (await abertas(e))[0].id }), { id: m.id, repetido: true });
});

test("painel: cartão que saiu do funil depois da presença registra só a resposta da visita", { timeout: 180_000 }, async t => {
  const p = pular(); if (p) { t.skip(p); return; }
  const { e, dona } = await montar(), comandar = (c: Record<string, unknown>) => painel(e, tx => v.comandarVisita(tx, dona.g, c));
  const { visitaId: id } = await publico(tx => v.pedirVisita(tx, e, familia()));
  await comandar({ acao: "aprovar", id, revisao: 1, recebidaPor: dona.usuario, acaoEsperada: null });
  await passar(id); await comandar({ acao: "compareceu", id, revisao: (await linha(id)).revisao });
  const semMotivo = async () => comandar({ acao: "nao-fechou", id, revisao: (await linha(id)).revisao });
  await recusa(semMotivo(), "VISITA_MUDOU"); // no funil, a perda pede motivo
  const contato = String((await linha(id)).contato_id);
  await a.query("UPDATE marketing_contatos SET status='ARQUIVADO' WHERE id=$1::uuid", [contato]);
  const item = (await painel(e, tx => v.listarVisitas(tx, e, true, true))).itens.find(i => i.id === id)!; assert.equal(item.pode!.perder, "SO_VISITA"); assert.equal(item.pode!.resultado, true);
  await recusa(comandar({ acao: "nao-fechou", id, revisao: (await linha(id)).revisao, perda: { motivo: "Preço" } }), "VISITA_MUDOU"); assert.equal((await linha(id)).resultado, null, "janela aberta antes: nada é gravado");
  await semMotivo(); assert.equal((await linha(id)).resultado, "NAO_FECHOU");
  assert.equal((await a.query("SELECT status FROM marketing_contatos WHERE id=$1::uuid", [contato])).rows[0].status, "ARQUIVADO");
});
