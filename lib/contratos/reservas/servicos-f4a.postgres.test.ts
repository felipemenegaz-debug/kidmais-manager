import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, cenario, cpfValido, dia, executor, id, poolNaTransacao, validarAgora,
  type Cenario,
} from "../../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../../agenda/trava-configuracao.ts";

/**
 * F4a, fatia 8 parte 2: serviços da reserva ao liberar com dados reais, no PostgreSQL DESCARTÁVEL, num banco EXCLUSIVO
 * copiado do modelo 146 (ou 151, para a tabela ausente) e apagado no fim, com COMMIT real (padrão de
 * assinar-e-liberar.postgres.test.ts). Especificação F4a §11 (orquestracao/loop/contratos-f4-plano-20261206/especificacao-f4a.md):
 *  - 11.A: gabaritos de advisory da entrada "Liberar" e da composta "Assinar e liberar" (nativa em elaboração), por fase
 *    (F1 logo depois de ler o controle; F2 no SAVEPOINT da simulação; F3 logo antes do COMMIT; recusa logo antes do ROLLBACK);
 *  - 11.D: chave desligada, suspensa, sem linha de controle (503), habilitada; tabela ausente (modelo 151);
 *  - 11.I: casos 3, 6 (TROCA_DE_DATA) e 7 da liberação; aceite OTP converte; aceite com o fechamento movido = 409 antes da
 *    prova; renovar, "Reservar horário" e soltar pelo núcleo (sem rota até a F4b); cancelamento e perda no CRM;
 *  - 11.C: dois contratos no mesmo horário (um ganha, o outro 409 com a releitura depois da espera).
 * Só roda pelo `check:v1:postgres` com KIDMAIS_POSTGRES_DESCARTAVEL (nunca staging/produção nem `kidmais_manager`).
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const MODELO_146 = "kidmais_v1_modelo_146";
const MODELO_151 = "kidmais_v1_modelo_151";
const CHAVE = "CONTRATO_RESERVA_AO_LIBERAR";
let admin: Client;
let proximoDia = 520;
type Adm = typeof import("../services/administrativo.service.ts");
type Operar = (versaoId: string, input: Record<string, unknown>, token: string, ctx: { requestId: string; ip: null; userAgent: string }, empresa?: string) => Promise<Record<string, unknown>>;
const MODELO = {
  titulo: "Contrato F4a", contratada: { nome: "Buffet F4a Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 4", representante: "Pessoa Teste" },
  preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste", clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} para {{contratante.nome}}." }],
};
const ctx = () => ({ requestId: randomUUID(), ip: null, userAgent: "f4a" });

function chave(valor: "on" | null) {
  const antes = process.env[CHAVE];
  if (valor === null) delete process.env[CHAVE]; else process.env[CHAVE] = valor;
  return () => { if (antes === undefined) delete process.env[CHAVE]; else process.env[CHAVE] = antes; };
}
async function comChave<T>(valor: "on" | null, corpo: () => Promise<T>) {
  const volta = chave(valor);
  try { return await corpo(); } finally { volta(); }
}

async function falha(p: Promise<unknown>, http: number, trecho?: RegExp) {
  type Erro = { httpStatus?: number; message?: string; code?: string };
  const erro = await p.then(() => null, (e: unknown) => e as Erro);
  assert.ok(erro, "deveria ter sido recusado");
  assert.equal(erro.httpStatus, http, `${erro.code}: ${erro.message}`);
  if (trecho) assert.match(String(erro.message), trecho);
  return erro;
}

test.before(async () => { if (opt()) admin = await conectarDescartavel(); });
test.after(async () => { if (admin) await encerrarDescartavel(admin); });

async function comBancoExclusivo(modelo: string, corpo: (a: Client, abrir: () => Promise<Client>) => Promise<void>) {
  assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [modelo])).rowCount, 1, `${modelo} ausente no cluster`);
  const nome = `kidmais_019_${process.pid}${Date.now() % 100_000}`;
  await admin.query("SET statement_timeout = 0");
  try { await admin.query(`CREATE DATABASE ${nome} TEMPLATE ${modelo}`); }
  catch (erro) { await admin.query("SET statement_timeout = '30s'"); throw erro; }
  const abertas: Client[] = [];
  const abrir = async () => { const c = await conectarDescartavel({ database: nome, travar: false }); abertas.push(c); return c; };
  const falhasDaLimpeza: unknown[] = [];
  const tentar = async (passo: () => Promise<unknown>) => { try { await passo(); } catch (erro) { falhasDaLimpeza.push(erro); } };
  let corpoFalhou = false;
  try {
    await admin.query("SET statement_timeout = '30s'");
    const a = await abrir();
    await corpo(a, abrir);
  } catch (erro) { corpoFalhou = true; throw erro; }
  finally {
    for (const c of abertas) await tentar(() => encerrarDescartavel(c, false));
    await tentar(() => admin.query("SET statement_timeout = 0"));
    await tentar(() => admin.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`));
    await tentar(() => admin.query("SET statement_timeout = '30s'"));
    if (falhasDaLimpeza.length && corpoFalhou) console.error("limpeza do banco exclusivo falhou depois do erro do teste:", falhasDaLimpeza);
    if (falhasDaLimpeza.length && !corpoFalhou) throw falhasDaLimpeza[0];
  }
}

// ---- Observação de travas (11.A) ------------------------------------------------------------------------------------
/** Rótulos das advisory concedidas a ESTE backend, no banco atual: G (configuração da empresa), C (criação), D(<data>). */
async function travas(c: Client, empresa: string, datas: string[], pid: number | null = null) {
  const nomes = new Map<string, string>();
  const candidatos: [string, string][] = [["G", `kidmais:agenda-config:${empresa}`], ["C", "kidmais:f4:criacao"], ...datas.map((d): [string, string] => [`D(${d})`, `kidmais:agenda:${d}`])];
  for (const [rotulo, texto] of candidatos) {
    const k = (await c.query<{ c: string; o: string }>("SELECT ((k >> 32) & 4294967295)::text c, (k & 4294967295)::text o FROM (SELECT hashtextextended($1, 0) k) x", [texto])).rows[0];
    nomes.set(`${k.c}/${k.o}/1`, rotulo);
  }
  const { rows } = await c.query<{ c: string; o: string; s: number; mode: string }>(
    `SELECT l.classid::bigint::text c, l.objid::bigint::text o, l.objsubid s, l.mode FROM pg_locks l
      WHERE l.locktype = 'advisory' AND l.granted AND l.pid = COALESCE($1::int, pg_backend_pid()) AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())`, [pid]);
  const modo = (m: string) => (m === "ShareLock" ? "S" : m === "ExclusiveLock" ? "X" : m);
  return [...new Set(rows.map((r) => `${nomes.get(`${r.c}/${r.o}/${r.s}`) ?? `?${r.c}/${r.o}/${r.s}`}:${modo(r.mode)}`))].sort();
}
type Fases = Record<"F1" | "F2" | "F3" | "RECUSA" | "PROVA", string[] | undefined>;
let observacao: null | { empresa: string; datas: string[]; fases: Fases; cliente: Client; gancho?: (sql: string) => boolean } = null;
/** `gancho` (f4a-r3b nº 9): fotografa PROVA logo ANTES da primeira consulta que casa (o INSERT da prova do aceite). */
async function observar<T>(c: Client, empresa: string, datas: string[], corpo: () => Promise<T>, gancho?: (sql: string) => boolean) {
  observacao = { empresa, datas, fases: { F1: undefined, F2: undefined, F3: undefined, RECUSA: undefined, PROVA: undefined }, cliente: c, gancho };
  try { const r = await corpo(); return { r, fases: observacao.fases }; }
  catch (erro) { (erro as { fases?: Fases }).fases = observacao!.fases; throw erro; }
  finally { observacao = null; }
}
const fotografar = async (fase: keyof Fases) => {
  const o = observacao;
  if (!o || o.fases[fase]) return;
  try { o.fases[fase] = await travas(o.cliente, o.empresa, o.datas); } catch { /* transação abortada: sem foto */ }
};

/** Cliente com os ganchos: BEGIN/COMMIT reais; fotos antes do COMMIT/ROLLBACK, no SAVEPOINT e depois do controle. */
async function consultar(a: Client, sql: string, v?: unknown[]) {
  if (observacao && observacao.cliente === a) {
    // f4a-r2 P2-9: os gatilhos diferidos rodam antes da foto (trava pega no COMMIT não escapa).
    if (sql === "COMMIT" && !observacao.fases.F3) { await a.query("SET CONSTRAINTS ALL IMMEDIATE"); await fotografar("F3"); }
    if (sql === "ROLLBACK") await fotografar("RECUSA");
    if (sql.startsWith("ROLLBACK TO SAVEPOINT kidmais_f4_simulacao")) await fotografar("F2");
    if (observacao.gancho?.(sql)) await fotografar("PROVA");
  }
  const r = await a.query(sql, v);
  if (observacao && observacao.cliente === a && sql.includes("FROM contrato_reservas_controle")) await fotografar("F1");
  return r;
}
/** Pool global com clientes reais; `proximo` escolhe a conexão da próxima transação (concorrência, 11.C). */
let proximo: Client | null = null;
function poolReal(a: Client) {
  const g = globalThis as { __kidmaisPgPool?: unknown };
  const anterior = g.__kidmaisPgPool;
  g.__kidmaisPgPool = {
    query: (sql: string, v?: unknown[]) => consultar(a, sql, v),
    connect: async () => { const c = proximo ?? a; proximo = null; return { query: (sql: string, v?: unknown[]) => consultar(c, sql, v), release() {} }; },
  };
  return () => { g.__kidmaisPgPool = anterior; };
}
async function confirmado<T>(a: Client, corpo: () => Promise<T>) {
  await consultar(a, "BEGIN");
  const restaurar = poolNaTransacao(a);
  try { const r = await corpo(); await consultar(a, "COMMIT"); return r; }
  catch (erro) { await consultar(a, "ROLLBACK"); throw erro; }
  finally { restaurar(); }
}

// ---- Cenário ---------------------------------------------------------------------------------------------------------
type Base = Cenario & { nativo: Awaited<ReturnType<typeof catalogoNativo>> };
async function base(a: Client): Promise<Base> {
  return confirmado(a, async () => {
    const b = await cenario(a, 0);
    const nativo = await catalogoNativo(a, b);
    await a.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, 1, $2::jsonb, $3, $4::uuid)`,
      [b.empresa, JSON.stringify(MODELO), "a".repeat(64), b.usuario]);
    return { ...b, nativo };
  });
}
type Emitido = { contrato: string; v1: string; cpf: string; fechamento: string; data: string };
/** Contrato nativo V1 emitido (EM_ELABORACAO), fechamento AGUARDANDO_CONTRATO em `data` (não ocupa). */
async function emitido(a: Client, c: Base, data = dia(proximoDia++), unidade: string | null = null): Promise<Emitido> {
  return confirmado(a, async () => {
    const cpf = cpfValido();
    const cliente = await id(a, `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
       VALUES ('Cliente F4a', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`, [cpf, c.empresa, `${randomUUID()}@example.invalid`]);
    const aniversariante = await id(a, `INSERT INTO aniversariantes (cliente_id, nome) VALUES ($1::uuid, 'Aniversariante') RETURNING id`, [cliente]);
    await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const fechamento = await id(a, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
          categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, aniversariante_id, status)
        SELECT $1::date, '10:00', '22:00', $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 30, 30, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $5::uuid, $6::uuid, 'AGUARDANDO_CONTRATO'
          FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid LIMIT 1 RETURNING fechamentos.id`,
      [data, c.nativo.turno, c.empresa, c.pacote, cliente, aniversariante]);
    if (unidade) await a.query("UPDATE fechamentos SET estabelecimento_id = $2::uuid WHERE id = $1::uuid", [fechamento, unidade]);
    const contratos = carregar<typeof import("../services/contrato.service.ts")>("lib/contratos/services/contrato.service.ts");
    const gerado = await contratos.gerarContrato({ fechamentoId: fechamento } as never, { usuarioId: c.usuario, origem: "SISTEMA", executor: executor(a) } as never) as { contrato: { id: string }; versao: { id: string } };
    await validarAgora(a);
    return { contrato: gerado.contrato.id, v1: gerado.versao.id, cpf, fechamento, data };
  });
}

const edicao = async (a: Client, v: string) => (await a.query<{ revisao: number; estado: string }>("SELECT revisao, estado FROM contrato_edicoes WHERE contrato_versao_id = $1", [v])).rows[0];
type Linha = { id: string; versao: string; data: string; encerramento: string | null; prazo_ok: boolean; cfg: string; salao: string | null; anterior: string | null };
const linhas = async (a: Client, contrato: string) => (await a.query<Linha>(
  `SELECT id::text, contrato_versao_id::text versao, data_evento::text data, encerramento, valida_ate = reservada_em + interval '3 days' prazo_ok,
          configuracao_agenda_id::text cfg, salao_id::text salao, anterior_id::text anterior
     FROM contrato_reservas_horario WHERE contrato_id = $1::uuid ORDER BY reservada_em, id`, [contrato])).rows;
const ocupa = async (a: Client, e: Emitido) => (await a.query<{ origem: string }>(
  "SELECT origem FROM kidmais094_ocupacoes($1::date, $1::date) WHERE fechamento_id = $2::uuid ORDER BY 1", [e.data, e.fechamento])).rows.map((r) => r.origem);

/** Fixture de uso comum: banco 146, cenário com o catálogo nativo e o pool real. */
function f4a(modelo: string, corpo: (k: { a: Client; abrir: () => Promise<Client>; c: Base; operar: Operar; adm: Adm }) => Promise<void>) {
  return async () => {
    const restaurarAmbiente = ambienteAssinatura();
    const voltaChave = chave(null);
    try {
      await comBancoExclusivo(modelo, async (a, abrir) => {
        const restaurarPool = poolReal(a);
        try {
          const adm = carregar<Adm>("lib/contratos/services/administrativo.service.ts");
          const operar = adm.operarContrato as unknown as Operar;
          const c = await base(a);
          await corpo({ a, abrir, c, operar, adm });
        } finally { restaurarPool(); }
      });
    } finally { voltaChave(); restaurarAmbiente(); }
  };
}

/** PDF gerado e revisado pela Gestão e assinado pelo representante ("Só assinar"): pronto para "Liberar". */
async function assinado(a: Client, c: Base, operar: Operar, e: Emitido) {
  const pdf = await operar(e.v1, { acao: "gerar_pdf", revisao: (await edicao(a, e.v1)).revisao }, c.token, ctx(), c.empresa) as { documentoId: string };
  await operar(e.v1, { acao: "revisar", revisao: (await edicao(a, e.v1)).revisao, documentoId: pdf.documentoId }, c.token, ctx(), c.empresa);
  await operar(e.v1, { acao: "assinar", revisao: (await edicao(a, e.v1)).revisao, documentoId: pdf.documentoId, chaveIdempotencia: randomUUID() }, c.nativo.tokenRepresentante, ctx(), c.empresa);
  assert.equal((await edicao(a, e.v1)).estado, "ASSINADA_KIDMAIS");
  return pdf.documentoId;
}
const liberar = async (a: Client, c: Base, operar: Operar, e: Emitido) =>
  operar(e.v1, { acao: "liberar", revisao: (await edicao(a, e.v1)).revisao }, c.token, ctx(), c.empresa);

const uniao = (...xs: string[][]) => [...new Set(xs.flat())].sort();

test("F4a 11.A/11.D/11.I: Liberar nos estados da chave, gabaritos de trava, caso 7, repetição e aceite OTP", { skip: !opt(), timeout: 900_000 },
  async (t) => { if (!(await no146())) return t.skip("rodada do modelo 151: só o teste da tabela ausente"); await f4a(MODELO_146, async ({ a, c, operar }) => {
    const G = "G:S", C = "C:S";
    const D = (x: string) => `D(${x}):X`;

    // E1: chave desligada. B = travas do "Liberar" de hoje, medido antes do COMMIT; nada da F4.
    const e1 = await emitido(a, c);
    await assinado(a, c, operar, e1);
    const { r: r1, fases: b } = await observar(a, c.empresa, [e1.data], () => liberar(a, c, operar, e1));
    assert.equal(r1.liberado, true); assert.equal(r1.reservaId, undefined);
    const B = b.F3!;
    assert.ok(B, "B medido");
    assert.ok(!B.some((t) => t.startsWith("C:") || t.startsWith("D(")), `B sem C e sem data: ${B}`);
    assert.ok(!B.some((t) => t.startsWith("?")), `B sem advisory desconhecida: ${B}`);
    assert.equal(b.F1, undefined, "chave desligada não lê o controle");
    assert.deepEqual(await linhas(a, e1.contrato), []);
    assert.deepEqual(await ocupa(a, e1), [], "AGUARDANDO_CONTRATO sem reserva não ocupa");

    // E4 caso 7: chave ligada, sem fonte fora de X -> reserva com t + 3 dias; ocupação RESERVA_CONTRATO.
    const e7 = await emitido(a, c);
    await assinado(a, c, operar, e7);
    const { r: r7, fases: f7 } = await comChave("on", () => observar(a, c.empresa, [e7.data], () => liberar(a, c, operar, e7)));
    assert.equal(r7.liberado, true); assert.ok(r7.reservaId, "reserva criada");
    assert.deepEqual(f7.F1, uniao(B, [G, C]), "F1 caso 7");
    assert.deepEqual(f7.F2, uniao(B, [G, C, D(e7.data)]), "F2 caso 7");
    assert.deepEqual(f7.F3, uniao(B, [G, C, D(e7.data)]), "F3 caso 7");
    const l7 = await linhas(a, e7.contrato);
    assert.deepEqual(l7.map((l) => [l.id, l.versao, l.data, l.encerramento, l.prazo_ok, l.cfg, l.salao]),
      [[r7.reservaId, e7.v1, e7.data, null, true, c.nativo.turno, null]]);
    assert.deepEqual(await ocupa(a, e7), ["RESERVA_CONTRATO"]);
    assert.equal((await a.query("SELECT 1 FROM auditoria WHERE entidade_id = $1 AND acao = 'CONTRATO_LIBERADO_CLIENTE' AND dados_depois->>'reservaId' = $2", [e7.v1, r7.reservaId])).rowCount, 1,
      "evento da liberação leva o reservaId");

    // E0: repetição da liberação = nada da F4 (nem C), nenhuma linha nova.
    const { r: r0, fases: f0 } = await comChave("on", () => observar(a, c.empresa, [e7.data], () => liberar(a, c, operar, e7)));
    assert.equal(r0.reutilizado, true);
    assert.equal(f0.F1, undefined);
    assert.ok(!(f0.F3 ?? []).some((t) => t.startsWith("C:") || t.startsWith("D(")), `E0 sem C e sem data: ${f0.F3}`);
    assert.equal((await linhas(a, e7.contrato)).length, 1);

    // 11.C (sequencial): outro contrato no mesmo horário -> 409 com o horário ocupado, nada gravado; F1 = B ∪ {G, C} e a
    // recusa observada sob D(X) (depois de X: {G, C, D(X)} com B).
    const outro = await emitido(a, c, e7.data);
    await assinado(a, c, operar, outro);
    const recusa = await comChave("on", () => observar(a, c.empresa, [e7.data], () => liberar(a, c, operar, outro)).catch((e) => e));
    assert.equal(recusa.httpStatus, 409, String(recusa.message)); assert.match(String(recusa.message), /está ocupado/);
    assert.deepEqual(recusa.fases.RECUSA, uniao(B, [G, C, D(e7.data)]), "recusa depois de X");
    assert.equal((await edicao(a, outro.v1)).estado, "ASSINADA_KIDMAIS", "nada gravado");
    assert.deepEqual(await linhas(a, outro.contrato), []);

    // E3: criação suspensa -> liberação de hoje (sem reserva), com C lido; F3 = B ∪ {G, C}.
    const e3 = await emitido(a, c);
    await assinado(a, c, operar, e3);
    await a.query("UPDATE contrato_reservas_controle SET criacao_suspensa_em = clock_timestamp() WHERE id");
    const { r: r3, fases: f3 } = await comChave("on", () => observar(a, c.empresa, [e3.data], () => liberar(a, c, operar, e3)));
    assert.equal(r3.liberado, true); assert.equal(r3.reservaId, undefined);
    assert.deepEqual(f3.F1, uniao(B, [G, C]), "F1 suspensa");
    assert.deepEqual(f3.F3, uniao(B, [G, C]), "F3 suspensa");
    assert.deepEqual(await linhas(a, e3.contrato), []);
    // A reserva de e7, criada antes, continua ocupando (D-F4-10: vale até vencer).
    assert.deepEqual(await ocupa(a, e7), ["RESERVA_CONTRATO"]);
    await a.query("UPDATE contrato_reservas_controle SET criacao_suspensa_em = NULL WHERE id");

    // E2: sem linha de controle -> 503, nada gravado; F1 (antes do erro) = B ∪ {C} já com G (G vem antes).
    const e2 = await emitido(a, c);
    await assinado(a, c, operar, e2);
    await a.query("DELETE FROM contrato_reservas_controle");
    const sem = await comChave("on", () => observar(a, c.empresa, [e2.data], () => liberar(a, c, operar, e2)).catch((e) => e));
    assert.equal(sem.httpStatus, 503, String(sem.message));
    assert.deepEqual(sem.fases.RECUSA, uniao(B, [G, C]), "E2 observado antes do rollback");
    assert.equal((await edicao(a, e2.v1)).estado, "ASSINADA_KIDMAIS");
    await a.query("INSERT INTO contrato_reservas_controle (id) VALUES (true)");

    // Aceite OTP da V1 com reserva própria aberta (E* = R): formaliza e CONVERTIDA; a ocupação passa a ser a festa.
    await comChave("on", () => confirmado(a, async () => { await assinarComoCliente(e7.contrato, e7.cpf); await validarAgora(a); }));
    assert.deepEqual((await linhas(a, e7.contrato)).map((l) => l.encerramento), ["CONVERTIDA"]);
    assert.ok(!(await ocupa(a, e7)).includes("RESERVA_CONTRATO"));
    assert.ok((await ocupa(a, e7)).length > 0, "a festa formalizada ocupa");
  })(); });

// ---- Núcleo sem rota (renovar, "Reservar horário", soltar): a F4b liga as rotas; aqui, a ordem de travas replicada ----
type Liberacao = typeof import("./liberacao.ts");
type Encerrar = typeof import("./encerrar.ts");
type Repo = typeof import("../repositories/contrato.repository.ts");
async function noNucleo<T>(a: Client, c: Base, e: Emitido, corpo: (tx: ReturnType<typeof executor>, v: import("./liberacao.ts").VersaoDaReserva) => Promise<T>) {
  const repo = carregar<Repo>("lib/contratos/repositories/contrato.repository.ts");
  return confirmado(a, async () => {
    // Pelos ganchos de `consultar` (F1 no controle, F2 no SAVEPOINT): o núcleo também é observado (f4a-r3b nº 9).
    const tx = { query: (sql: string, v?: unknown[]) => consultar(a, sql, v) } as unknown as ReturnType<typeof executor>;
    await a.query("SELECT id FROM empresas WHERE id = $1::uuid FOR UPDATE", [c.empresa]);
    await travarConfiguracaoAgenda(tx, c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
    await a.query("SELECT id FROM fechamentos WHERE id = $1::uuid FOR UPDATE", [e.fechamento]);
    await a.query("SELECT id FROM contratos WHERE id = $1::uuid FOR UPDATE", [e.contrato]);
    await a.query("SELECT contrato_id FROM contrato_fluxos WHERE contrato_id = $1::uuid FOR UPDATE", [e.contrato]);
    const rec = (await repo.buscarVersaoPorId(e.v1, tx))!;
    return corpo(tx, { id: e.v1, contratoId: e.contrato, fechamentoId: e.fechamento, snapshot: rec.snapshot, proposta: null });
  });
}
/** Escrita direta do teste (mover a festa, gravar R antiga): a 114 exige G na transação, como a entrada real. */
const comConfig = <T>(a: Client, c: Base, corpo: () => Promise<T>) => confirmado(a, async () => { await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" }); return corpo(); });
const tabelaNoBanco = async (c: Client) => (await c.query<{ t: string | null }>("SELECT to_regclass('public.contrato_reservas_horario')::text t")).rows[0].t !== null;
let principalTemTabela: boolean | null = null;
const no146 = async () => { if (principalTemTabela === null) principalTemTabela = await tabelaNoBanco(admin); return principalTemTabela; };

test("F4a 11.I/11.D: soltar, Reservar horário e renovar pelo núcleo; cancelamento; casos 3 e 6; aceite com a festa movida", { skip: !opt(), timeout: 900_000 },
  async (t) => {
    if (!(await no146())) return t.skip("rodada do modelo 151: só o teste da tabela ausente");
    await f4a(MODELO_146, async ({ a, c, operar }) => {
      const nucleo = carregar<Liberacao>("lib/contratos/reservas/liberacao.ts");
      const enc = carregar<Encerrar>("lib/contratos/reservas/encerrar.ts");
      const volta = chave("on");
      try {
        // Soltar -> Reservar horário -> renovar, com as recusas de "a reserva mudou".
        const e = await emitido(a, c);
        await assinado(a, c, operar, e);
        const r = await liberar(a, c, operar, e) as { reservaId: string };
        await falha(noNucleo(a, c, e, (tx) => enc.soltarReservaPeloOperador(tx, e.contrato, { reservaId: randomUUID(), versaoId: e.v1 }, c.usuario)), 409, /A reserva mudou/);
        assert.deepEqual(await noNucleo(a, c, e, (tx) => enc.soltarReservaPeloOperador(tx, e.contrato, { reservaId: r.reservaId, versaoId: e.v1 }, c.usuario)), { soltaId: r.reservaId });
        assert.deepEqual((await linhas(a, e.contrato)).map((l) => l.encerramento), ["SOLTA_OPERADOR"]);
        assert.deepEqual(await ocupa(a, e), [], "solta não ocupa");
        await falha(noNucleo(a, c, e, (tx, v) => nucleo.reservarHorarioNoTx(tx, v, { ultimaReservaId: null, chave: "00000000-0000-4000-8000-000000000001" }, c.usuario)), 409, /A reserva mudou/);
        const auditorias = async (acao: string) => (await a.query<{ n: number }>("SELECT count(*)::int n FROM auditoria WHERE acao = $1 AND dados_depois->>'contratoId' = $2", [acao, e.contrato])).rows[0].n;
        // Rollback depois da criação (falha simulada no fim da transação): nenhuma linha nem auditoria fica (P2-6).
        await falha(noNucleo(a, c, e, async (tx, v) => { await nucleo.reservarHorarioNoTx(tx, v, { ultimaReservaId: r.reservaId, chave: "00000000-0000-4000-8000-000000000002" }, c.usuario); throw Object.assign(new Error("falha depois"), { httpStatus: 599 }); }), 599, /falha depois/);
        assert.equal((await linhas(a, e.contrato)).length, 1); assert.equal(await auditorias("CONTRATO_RESERVA_CRIADA_MANUAL"), 0);
        const primeira = await noNucleo(a, c, e, (tx, v) => nucleo.reservarHorarioNoTx(tx, v, { ultimaReservaId: r.reservaId, chave: "00000000-0000-4000-8000-000000000002" }, c.usuario));
        assert.equal(primeira.reutilizado, false);
        let l = await linhas(a, e.contrato);
        assert.equal(l.length, 2); assert.equal(l[1].encerramento, null); assert.equal(l[1].prazo_ok, true); assert.equal(l[1].anterior, null);
        const novaId = l[1].id;
        assert.equal(primeira.reservaId, novaId);
        assert.deepEqual(await ocupa(a, e), ["RESERVA_CONTRATO"]);
        assert.equal(await auditorias("CONTRATO_RESERVA_CRIADA_MANUAL"), 1);
        // P2-4: a MESMA chave repetida depois do commit (resposta perdida) devolve o resultado gravado, sem linha nem evento novo,
        // mesmo com a tela agora defasada; outra chave com a mesma tela antiga é 409.
        assert.deepEqual(await noNucleo(a, c, e, (tx, v) => nucleo.reservarHorarioNoTx(tx, v, { ultimaReservaId: r.reservaId, chave: "00000000-0000-4000-8000-000000000002" }, c.usuario)),
          { reservaId: novaId, reutilizado: true });
        assert.equal((await linhas(a, e.contrato)).length, 2); assert.equal(await auditorias("CONTRATO_RESERVA_CRIADA_MANUAL"), 1);
        await falha(noNucleo(a, c, e, (tx, v) => nucleo.reservarHorarioNoTx(tx, v, { ultimaReservaId: r.reservaId, chave: "00000000-0000-4000-8000-000000000003" }, c.usuario)), 409, /A reserva mudou/);
        await falha(noNucleo(a, c, e, (tx, v) => nucleo.reservarHorarioNoTx(tx, v, { ultimaReservaId: novaId, chave: "00000000-0000-4000-8000-000000000004" }, c.usuario)), 409, /A reserva mudou/);
        await falha(noNucleo(a, c, e, (tx, v) => nucleo.reservarHorarioNoTx(tx, v, { ultimaReservaId: novaId, chave: " " }, c.usuario)), 422, /chave/);
        // Renovar: chave desligada e suspensa recusam; habilitada sucede (RENOVADA, prazo novo, anterior_id).
        await comChave(null, () => falha(noNucleo(a, c, e, (tx, v) => nucleo.renovarReservaNoTx(tx, v, { reservaId: novaId, versaoId: e.v1 }, c.usuario)), 409, /não está ativa/));
        await a.query("UPDATE contrato_reservas_controle SET criacao_suspensa_em = clock_timestamp() WHERE id");
        await falha(noNucleo(a, c, e, (tx, v) => nucleo.renovarReservaNoTx(tx, v, { reservaId: novaId, versaoId: e.v1 }, c.usuario)), 409, /suspensa/);
        await a.query("UPDATE contrato_reservas_controle SET criacao_suspensa_em = NULL WHERE id");
        await falha(noNucleo(a, c, e, (tx, v) => nucleo.renovarReservaNoTx(tx, v, { reservaId: r.reservaId, versaoId: e.v1 }, c.usuario)), 409, /A reserva mudou/);
        await noNucleo(a, c, e, (tx, v) => nucleo.renovarReservaNoTx(tx, v, { reservaId: novaId, versaoId: e.v1 }, c.usuario));
        l = await linhas(a, e.contrato);
        assert.deepEqual(l.map((x) => x.encerramento), ["SOLTA_OPERADOR", "RENOVADA", null]);
        assert.equal(l[2].anterior, novaId); assert.equal(l[2].prazo_ok, true);
        // P2-6: auditoria da renovação com operador, predecessora, sucessora e os dois prazos.
        const ren = (await a.query<{ usuario_id: string; antes: { reservaId: string; validaAte: string }; depois: { reservaId: string; anteriorId: string; validaAte: string } }>(
          "SELECT usuario_id::text, dados_antes antes, dados_depois depois FROM auditoria WHERE acao = 'CONTRATO_RESERVA_RENOVADA' AND dados_depois->>'contratoId' = $1", [e.contrato])).rows;
        assert.equal(ren.length, 1);
        assert.equal(ren[0].usuario_id, c.usuario); assert.equal(ren[0].antes.reservaId, novaId); assert.equal(ren[0].depois.anteriorId, novaId);
        assert.equal(ren[0].depois.reservaId, l[2].id); assert.ok(ren[0].antes.validaAte && ren[0].depois.validaAte && ren[0].antes.validaAte !== ren[0].depois.validaAte);
        // Soltar com a chave DESLIGADA (encerrar roda sempre que a tabela existe, 11.D).
        await comChave(null, () => noNucleo(a, c, e, (tx) => enc.soltarReservaPeloOperador(tx, e.contrato, { reservaId: l[2].id, versaoId: e.v1 }, c.usuario)));
        assert.equal((await linhas(a, e.contrato))[2].encerramento, "SOLTA_OPERADOR");

        // Cancelamento da contratação (chave desligada) solta a reserva: SOLTA_CANCELAMENTO.
        await a.query("INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, 'FESTA_CORRIGIR', $3::uuid, 'Gestão F4a')",
          [c.empresa, c.membership, c.usuario]);
        const k = await emitido(a, c);
        await assinado(a, c, operar, k);
        assert.ok((await liberar(a, c, operar, k)).reservaId);
        await comChave(null, () => operar(k.v1, { acao: "cancelar_contratacao", motivo: "Cliente desistiu", perda: { motivo: "Preço" } }, c.token, ctx(), c.empresa));
        assert.deepEqual((await linhas(a, k.contrato)).map((x) => x.encerramento), ["SOLTA_CANCELAMENTO"]);
        assert.deepEqual(await ocupa(a, k), []);

        // Aceite pelo papel (Gestão registra, sem cópia) com a reserva própria aberta: CONVERTIDA e a festa ocupa.
        const pp = await emitido(a, c);
        await assinado(a, c, operar, pp);
        assert.ok((await liberar(a, c, operar, pp)).reservaId);
        const hoje = (await a.query<{ d: string }>("SELECT (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date::text AS d")).rows[0].d;
        const papel = carregar<typeof import("../services/assinatura-papel-cliente.service.ts")>("lib/contratos/services/assinatura-papel-cliente.service.ts");
        await confirmado(a, async () => {
          await papel.registrarAssinaturaPapelCliente(pp.v1, { chaveIdempotencia: randomUUID(), dataDeclarada: hoje }, null, c.nativo.tokenRepresentante, ctx(), c.empresa);
          await validarAgora(a);
        });
        assert.deepEqual((await linhas(a, pp.contrato)).map((x) => x.encerramento), ["CONVERTIDA"]);
        assert.ok(!(await ocupa(a, pp)).includes("RESERVA_CONTRATO") && (await ocupa(a, pp)).length > 0, "papel: a festa formalizada ocupa");

        // Caso 3: sem proposta, o documento tem outra data -> 409, nada gravado.
        const x3 = await emitido(a, c);
        await assinado(a, c, operar, x3);
        await comConfig(a, c, () => a.query("UPDATE fechamentos SET data_evento = $2::date WHERE id = $1::uuid", [x3.fechamento, dia(proximoDia++)]));
        // r8 (Astra P2): antes de liberar, a tela avisa a recusa (sem proposta não é troca de data).
        const h3 = await carregar<LeituraTela>("lib/contratos/reservas/leitura-tela.ts").horarioDoContrato(executor(a), x3.contrato, c.empresa);
        assert.equal(h3?.tipo, "DATA_DIVERGENTE");
        assert.match(h3?.detalhe ?? "", /A liberação será recusada: a data do documento é diferente da data da festa/);
        await falha(liberar(a, c, operar, x3), 409, /O documento tem outra data/);
        assert.equal((await edicao(a, x3.v1)).estado, "ASSINADA_KIDMAIS");
        assert.deepEqual(await linhas(a, x3.contrato), []);

        // Caso 6: R aberta em outra data (gravada direto, como uma liberação antiga), D = X -> libera sem reserva e R vira TROCA_DE_DATA.
        const x6 = await emitido(a, c);
        await assinado(a, c, operar, x6);
        const outra = dia(proximoDia++);
        const cliente = (await a.query<{ cliente_id: string }>("SELECT cliente_id FROM fechamentos WHERE id = $1::uuid", [x6.fechamento])).rows[0].cliente_id;
        const r6 = (await comConfig(a, c, () => a.query<{ id: string }>(`INSERT INTO contrato_reservas_horario (empresa_id, fechamento_id, cliente_id, contrato_id, contrato_versao_id, data_evento, horario_inicio, horario_fim,
            estabelecimento_id, configuracao_agenda_id, salao_id, reservada_em, valida_ate, autor_id)
          VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::date, '10:00', '22:00', NULL, $7::uuid, NULL, now(), now() + interval '3 days', $8::uuid) RETURNING id::text`,
          [c.empresa, x6.fechamento, cliente, x6.contrato, x6.v1, outra, c.nativo.turno, c.usuario]))).rows[0].id;
        const l6 = await liberar(a, c, operar, x6);
        assert.equal(l6.liberado, true); assert.equal(l6.reservaId, undefined);
        assert.deepEqual((await linhas(a, x6.contrato)).map((x) => [x.id, x.encerramento]), [[r6, "TROCA_DE_DATA"]]);

        // Aceite com a festa movida depois da liberação: 409 antes da prova; a reserva continua aberta.
        const m = await emitido(a, c);
        await assinado(a, c, operar, m);
        assert.ok((await liberar(a, c, operar, m)).reservaId);
        // f4a-r2 P2-12: a prova OTP é obtida e gravada ANTES (transação própria); o negativo não a consome.
        const publico = carregar<typeof import("../services/contrato-publico.service.ts")>("lib/contratos/services/contrato-publico.service.ts");
        const identidade = carregar<{ criarIdentityServiceComAmbiente: (s: (x: { codigo: string }) => Promise<void>) => { confirmarCodigo: (i: { validacaoId: string; codigo: string }) => Promise<{ provaToken: string }> } }>("lib/identidade/services/index.ts");
        const entrada = await confirmado(a, async () => {
          const acesso = await publico.consultarAcessoContrato({ contratoId: m.contrato, cpf: m.cpf }) as { canais: Array<{ canal: string }> };
          let codigo = "";
          const emissor = async (x: { codigo: string }) => { codigo = x.codigo; };
          const desafio = await publico.iniciarDesafioContrato({ contratoId: m.contrato, cpf: m.cpf, canal: acesso.canais[0].canal } as never, emissor as never) as { validacaoId: string; acessoToken: string };
          const prova = await identidade.criarIdentityServiceComAmbiente(emissor).confirmarCodigo({ validacaoId: desafio.validacaoId, codigo });
          return { contratoId: m.contrato, acessoToken: desafio.acessoToken, provaToken: prova.provaToken };
        });
        const assinarComProva = () => confirmado(a, async () => {
          const contexto = await publico.obterContextoContratoPublico(entrada);
          return publico.assinarContratoPublico({ ...entrada, versaoId: contexto.versao.id, snapshotHash: contexto.versao.snapshotHash, documentoPdfHash: contexto.versao.documentoPdfHash } as never,
            (async () => { throw new Error("nenhum OTP externo"); }) as never, { requestId: randomUUID() });
        });
        const dataOriginal = m.data;
        await comConfig(a, c, () => a.query("UPDATE fechamentos SET data_evento = $2::date WHERE id = $1::uuid", [m.fechamento, dia(proximoDia++)]));
        const recusado = await assinarComProva().then(() => null, (erro) => erro as { httpStatus?: number; message?: string });
        assert.ok(recusado, "aceite recusado");
        assert.equal(recusado!.httpStatus, 409, String(recusado!.message));
        assert.deepEqual((await linhas(a, m.contrato)).map((x) => x.encerramento), [null]);
        // A festa volta para a data reservada: a MESMA prova é aceita (não foi consumida pelo negativo) e a reserva converte.
        await comConfig(a, c, () => a.query("UPDATE fechamentos SET data_evento = $2::date WHERE id = $1::uuid", [m.fechamento, dataOriginal]));
        await assinarComProva();
        assert.deepEqual((await linhas(a, m.contrato)).map((x) => x.encerramento), ["CONVERTIDA"], "mesma prova consumida só no aceite válido");
      } finally { volta(); }
    })();
  });

test("F4a f4a-r2 P2-1/P2-2/P2-3/P2-5/P2-6: papel com o horário tomado para antes da prova; manual fora da preparação liberada; auditoria da solta por destino diferente", { skip: !opt(), timeout: 900_000 },
  async (t) => {
    if (!(await no146())) return t.skip("rodada do modelo 151: só o teste da tabela ausente");
    await f4a(MODELO_146, async ({ a, abrir, c, operar }) => {
      const nucleo = carregar<Liberacao>("lib/contratos/reservas/liberacao.ts");
      const enc = carregar<Encerrar>("lib/contratos/reservas/encerrar.ts");
      const aceite = carregar<typeof import("./aceite.ts")>("lib/contratos/reservas/aceite.ts");
      const papel = carregar<typeof import("../services/assinatura-papel-cliente.service.ts")>("lib/contratos/services/assinatura-papel-cliente.service.ts");
      const volta = chave("on");
      try {
        // P2-5: versão emitida e ainda em elaboração (nunca liberada) não recebe reserva manual.
        const el = await emitido(a, c);
        await falha(noNucleo(a, c, el, (tx, v) => nucleo.reservarHorarioNoTx(tx, v, { ultimaReservaId: null, chave: "00000000-0000-4000-8000-000000000005" }, c.usuario)), 409, /não é a liberada/);
        assert.deepEqual(await linhas(a, el.contrato), []);

        // P2-3: papel com a própria reserva solta e o horário tomado por outra contratação: 409 sob D(X), antes do INSERT da prova.
        const data = dia(proximoDia++);
        const p = await emitido(a, c, data);
        await assinado(a, c, operar, p);
        const rp = await liberar(a, c, operar, p) as { reservaId: string };
        await noNucleo(a, c, p, (tx) => enc.soltarReservaPeloOperador(tx, p.contrato, { reservaId: rp.reservaId, versaoId: p.v1 }, c.usuario));
        const q = await emitido(a, c, data);
        await assinado(a, c, operar, q);
        assert.ok((await liberar(a, c, operar, q) as { reservaId?: string }).reservaId, "a outra contratação reserva o horário solto");
        // P3 da Fable (#752): "Reservar horário" com o horário ocupado diz que a reserva não foi feita e como seguir; nada gravado.
        await falha(noNucleo(a, c, p, (tx, v) => nucleo.reservarHorarioNoTx(tx, v, { ultimaReservaId: rp.reservaId, chave: "00000000-0000-4000-8000-00000000000a" }, c.usuario)),
          409, /está ocupado\. A reserva não foi feita\. Para outro horário, edite a festa e libere uma nova versão\./);
        assert.deepEqual((await linhas(a, p.contrato)).map((x) => x.encerramento), ["SOLTA_OPERADOR"], "Reservar recusado não grava");
        const hoje = (await a.query<{ d: string }>("SELECT (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date::text AS d")).rows[0].d;
        // f4a-r2 nº 3: o código é o da recusa da agenda (FORMALIZACAO_AGENDA_RECUSADA), não DADOS_CONTRATUAIS_INCONSISTENTES.
        const recusaPapel = await falha(confirmado(a, () => papel.registrarAssinaturaPapelCliente(p.v1, { chaveIdempotencia: randomUUID(), dataDeclarada: hoje }, null, c.nativo.tokenRepresentante, ctx(), c.empresa)),
          409, /está ocupado/);
        assert.equal(recusaPapel.code, "FORMALIZACAO_AGENDA_RECUSADA");
        assert.equal((await a.query<{ n: number }>("SELECT count(*)::int n FROM contrato_assinaturas_papel WHERE contrato_versao_id = $1::uuid", [p.v1])).rows[0].n, 0, "nenhuma prova de papel gravada");
        assert.deepEqual((await linhas(a, p.contrato)).map((x) => x.encerramento), ["SOLTA_OPERADOR"]);

        // f4a-r2 nº 3, reserva VENCIDA (aberta, prazo passado: não ocupa) e o horário tomado por outra contratação: o papel
        // recebe o mesmo 409 FORMALIZACAO_AGENDA_RECUSADA sob D(X), sem prova gravada, e a reserva vencida fica como estava.
        const dataV = dia(proximoDia++);
        const pv = await emitido(a, c, dataV);
        await assinado(a, c, operar, pv);
        const rv = await liberar(a, c, operar, pv) as { reservaId: string };
        await confirmado(a, async () => {
          await a.query("SET CONSTRAINTS ALL IMMEDIATE");
          await a.query("ALTER TABLE contrato_reservas_horario DISABLE TRIGGER kidmais146_reserva_gravar");
          await a.query("UPDATE contrato_reservas_horario SET reservada_em = clock_timestamp() - interval '4 days', valida_ate = clock_timestamp() - interval '1 day' WHERE id = $1::uuid", [rv.reservaId]);
          await a.query("SET CONSTRAINTS ALL IMMEDIATE");
          await a.query("ALTER TABLE contrato_reservas_horario ENABLE TRIGGER kidmais146_reserva_gravar");
        });
        const qv = await emitido(a, c, dataV);
        await assinado(a, c, operar, qv);
        assert.ok((await liberar(a, c, operar, qv) as { reservaId?: string }).reservaId, "a reserva vencida não ocupa: a outra contratação reserva");
        const recusaVencida = await falha(confirmado(a, () => papel.registrarAssinaturaPapelCliente(pv.v1, { chaveIdempotencia: randomUUID(), dataDeclarada: hoje }, null, c.nativo.tokenRepresentante, ctx(), c.empresa)),
          409, /está ocupado/);
        assert.equal(recusaVencida.code, "FORMALIZACAO_AGENDA_RECUSADA");
        assert.equal((await a.query<{ n: number }>("SELECT count(*)::int n FROM contrato_assinaturas_papel WHERE contrato_versao_id = $1::uuid", [pv.v1])).rows[0].n, 0, "nenhuma prova de papel gravada (vencida)");
        assert.deepEqual((await linhas(a, pv.contrato)).map((x) => [x.id, x.encerramento]), [[rv.reservaId, null]], "reserva vencida intacta");
        // P3 da Fable (#752): "Renovar" da vencida com o horário tomado: o texto do Renovar, e a reserva fica como estava.
        await falha(noNucleo(a, c, pv, (tx, v) => nucleo.renovarReservaNoTx(tx, v, { reservaId: rv.reservaId, versaoId: pv.v1 }, c.usuario)),
          409, /está ocupado\. A reserva não foi renovada\. Para outro horário, edite a festa e libere uma nova versão\./);
        assert.deepEqual((await linhas(a, pv.contrato)).map((x) => [x.id, x.encerramento]), [[rv.reservaId, null]], "Renovar recusado não grava");

        // P2-5: contratação cancelada recusa "Reservar horário" e "renovar" mesmo com a tela atual.
        await a.query("INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, 'FESTA_CORRIGIR', $3::uuid, 'Gestão F4a')",
          [c.empresa, c.membership, c.usuario]);
        const k = await emitido(a, c);
        await assinado(a, c, operar, k);
        const rk = await liberar(a, c, operar, k) as { reservaId: string };
        await operar(k.v1, { acao: "cancelar_contratacao", motivo: "Cliente desistiu", perda: { motivo: "Preço" } }, c.token, ctx(), c.empresa);
        await falha(noNucleo(a, c, k, (tx, v) => nucleo.reservarHorarioNoTx(tx, v, { ultimaReservaId: rk.reservaId, chave: "00000000-0000-4000-8000-000000000006" }, c.usuario)), 409, /não é a liberada/);
        assert.deepEqual((await linhas(a, k.contrato)).map((x) => x.encerramento), ["SOLTA_CANCELAMENTO"]);

        // f4a-r2 nº 5 (positivo): contrato liberado com a chave DESLIGADA (sem reserva, histórico vazio); a chave liga e a
        // primeira reserva manual vem com ultimaReservaId nulo, sem predecessora, e ocupa.
        const pre = await comChave(null, async () => {
          const e0 = await emitido(a, c);
          await assinado(a, c, operar, e0);
          const l0 = await liberar(a, c, operar, e0) as { liberado: boolean; reservaId?: string };
          assert.equal(l0.liberado, true); assert.equal(l0.reservaId, undefined);
          return e0;
        });
        assert.deepEqual(await linhas(a, pre.contrato), [], "liberado antes da ativação: histórico vazio");
        const manual0 = await noNucleo(a, c, pre, (tx, v) => nucleo.reservarHorarioNoTx(tx, v, { ultimaReservaId: null, chave: "00000000-0000-4000-8000-000000000007" }, c.usuario));
        assert.equal(manual0.reutilizado, false);
        const lpre = await linhas(a, pre.contrato);
        assert.deepEqual(lpre.map((x) => [x.id, x.versao, x.encerramento, x.anterior, x.prazo_ok]), [[manual0.reservaId, pre.v1, null, null, true]]);
        assert.deepEqual(await ocupa(a, pre), ["RESERVA_CONTRATO"]);

        // f4a-r2 nº 5 (negativo): versão SUBSTITUÍDA (substituir_preparacao) com o contrato ainda ativo não recebe "Reservar horário" nem "renovar";
        // 409 e o histórico fica exatamente como estava.
        const sb = await emitido(a, c);
        await assinado(a, c, operar, sb);
        await liberar(a, c, operar, sb);
        const sbNova = await operar(sb.v1, { acao: "substituir_preparacao", motivo: "Mudança F4a nº 5", chaveCriacao: randomUUID() }, c.token, ctx(), c.empresa) as { versaoId: string };
        assert.ok(["SUBSTITUIDA", "CANCELADA"].includes((await a.query<{ s: string }>("SELECT status s FROM contrato_versoes WHERE id = $1::uuid", [sb.v1])).rows[0].s), "V1 substituída pela preparação nova");
        assert.equal((await a.query<{ p: string }>("SELECT versao_em_preparacao_id::text p FROM contrato_fluxos WHERE contrato_id = $1::uuid", [sb.contrato])).rows[0].p, sbNova.versaoId);
        assert.notEqual((await a.query<{ s: string }>("SELECT status s FROM contratos WHERE id = $1::uuid", [sb.contrato])).rows[0].s, "CANCELADO");
        const antesSb = await linhas(a, sb.contrato);
        const abertaSb = antesSb.find((x) => x.encerramento === null)?.id ?? null;
        // Com a linha aberta da V1, "Reservar horário" já para em "a reserva mudou" (há linha aberta); a renovação com os ids
        // da tela passa da conferência da linha e para na preparação: "não é a liberada".
        assert.ok(abertaSb, "a liberação com a chave ligada deixou a reserva aberta da V1");
        await falha(noNucleo(a, c, sb, (tx, v) => nucleo.renovarReservaNoTx(tx, v, { reservaId: abertaSb!, versaoId: sb.v1 }, c.usuario)), 409, /não é a liberada/);
        assert.deepEqual(await linhas(a, sb.contrato), antesSb, "histórico intacto na versão substituída");
        // "Reservar horário" na versão substituída sem linha nenhuma (liberada com a chave desligada): passa da conferência da
        // tela (última nula) e para na preparação; nada gravado.
        const sb2 = await comChave(null, async () => {
          const e0 = await emitido(a, c);
          await assinado(a, c, operar, e0);
          await liberar(a, c, operar, e0);
          return e0;
        });
        const sb2Nova = await operar(sb2.v1, { acao: "substituir_preparacao", motivo: "Mudança F4a nº 5 sem reserva", chaveCriacao: randomUUID() }, c.token, ctx(), c.empresa) as { versaoId: string };
        assert.equal((await a.query<{ p: string }>("SELECT versao_em_preparacao_id::text p FROM contrato_fluxos WHERE contrato_id = $1::uuid", [sb2.contrato])).rows[0].p, sb2Nova.versaoId);
        assert.deepEqual(await linhas(a, sb2.contrato), []);
        await falha(noNucleo(a, c, sb2, (tx, v) => nucleo.reservarHorarioNoTx(tx, v, { ultimaReservaId: null, chave: "00000000-0000-4000-8000-000000000008" }, c.usuario)), 409, /não é a liberada/);
        assert.deepEqual(await linhas(a, sb2.contrato), [], "nada gravado na versão substituída");

        // P2-6: linha aberta de OUTRA versão com destino diferente do formalizado vira SOLTA_DESTINO_DIFERENTE com auditoria
        // na mesma transação (destino reservado e formalizado); rollback não deixa evento.
        const x = await emitido(a, c);
        const cliente = (await a.query<{ cliente_id: string }>("SELECT cliente_id FROM fechamentos WHERE id = $1::uuid", [x.fechamento])).rows[0].cliente_id;
        const outra = dia(proximoDia++);
        const rx = (await comConfig(a, c, () => a.query<{ id: string }>(`INSERT INTO contrato_reservas_horario (empresa_id, fechamento_id, cliente_id, contrato_id, contrato_versao_id, data_evento, horario_inicio, horario_fim,
            estabelecimento_id, configuracao_agenda_id, salao_id, reservada_em, valida_ate, autor_id)
          VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::date, '10:00', '22:00', NULL, $7::uuid, NULL, now(), now() + interval '3 days', $8::uuid) RETURNING id::text`,
          [c.empresa, x.fechamento, cliente, x.contrato, x.v1, outra, c.nativo.turno, c.usuario]))).rows[0].id;
        const aceita = randomUUID();
        const eventos = async () => (await a.query<{ antes: { reservaId: string; destinoReservado: { data: string } }; depois: { versaoAceitaId: string; destinoFormalizado: { data: string } } }>(
          "SELECT dados_antes antes, dados_depois depois FROM auditoria WHERE acao = 'CONTRATO_RESERVA_SOLTA_DESTINO_DIFERENTE' AND dados_depois->>'contratoId' = $1", [x.contrato])).rows;
        await falha(confirmado(a, async () => { await aceite.resolverReservaNoAceite(executor(a), { id: aceita, contratoId: x.contrato, fechamentoId: x.fechamento }); throw Object.assign(new Error("volta"), { httpStatus: 599 }); }), 599);
        assert.equal((await eventos()).length, 0); assert.deepEqual((await linhas(a, x.contrato)).map((l) => l.encerramento), [null]);
        assert.equal(await confirmado(a, () => aceite.resolverReservaNoAceite(executor(a), { id: aceita, contratoId: x.contrato, fechamentoId: x.fechamento })), "SOLTA_DESTINO_DIFERENTE");
        const ev = await eventos();
        assert.equal(ev.length, 1);
        assert.equal(ev[0].antes.reservaId, rx); assert.equal(ev[0].antes.destinoReservado.data, outra);
        assert.equal(ev[0].depois.versaoAceitaId, aceita); assert.equal(ev[0].depois.destinoFormalizado.data, x.data);
        assert.deepEqual((await linhas(a, x.contrato)).map((l) => l.encerramento), ["SOLTA_DESTINO_DIFERENTE"]);
        // P2-1 / P2-2: o aceite espera pela habilitação da unidade e pela categoria que só chega por item específico,
        // observado por pg_blocking_pids (nada de D(X) enquanto espera: a habilitação vem antes de D(X)).
        const fontes = carregar<typeof import("./fontes.ts")>("lib/contratos/reservas/fontes.ts");
        const pidDe = async (cx: Client) => (await cx.query<{ p: number }>("SELECT pg_backend_pid() AS p")).rows[0].p;
        const esperaPor = async (obs: Client, alvo: number, bloqueador: number) => {
          const fim = Date.now() + 10_000;
          while (Date.now() < fim) {
            if ((await obs.query<{ ok: boolean }>("SELECT $2::int = ANY(pg_blocking_pids($1::int)) AS ok", [alvo, bloqueador])).rows[0].ok) return;
            await new Promise((res) => setTimeout(res, 50));
          }
          throw new Error(`o pid ${alvo} não ficou esperando pelo ${bloqueador}`);
        };
        const pidA = await pidDe(a);
        const u = await abrir(), obs = await abrir();
        const pidU = await pidDe(u);
        const h = await emitido(a, c);
        await assinado(a, c, operar, h);
        assert.ok((await liberar(a, c, operar, h)).reservaId);
        const unidade = (await a.query<{ id: string }>("INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, 'Unidade P2-1', 'SUSPENSO') RETURNING id::text",
          [c.empresa, `u-${randomUUID().slice(0, 8)}`])).rows[0].id;
        await a.query(`INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
          VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova P2-1')`, [c.empresa, unidade, c.nativo.representante.usuarioId]);
        await comConfig(a, c, () => a.query("UPDATE fechamentos SET estabelecimento_id = $2::uuid WHERE id = $1::uuid", [h.fechamento, unidade]));
        await u.query("BEGIN");
        await u.query("SELECT 1 FROM estabelecimentos WHERE id = $1::uuid FOR NO KEY UPDATE", [unidade]);
        const leitura = noNucleo(a, c, h, (tx, v) => aceite.lerFontesDoAceite(tx, v as never));
        try {
          await esperaPor(obs, pidA, pidU);
          const dx = (await obs.query<{ n: number }>("SELECT count(*)::int n FROM pg_locks WHERE pid = $1 AND locktype = 'advisory' AND granted AND mode = 'ExclusiveLock'", [pidA])).rows[0].n;
          assert.equal(dx, 0, "esperando a unidade sem segurar D(X)");
        } finally { await u.query("ROLLBACK"); }
        const lido = await leitura as { f: { unidadeId: string | null } } | null;
        assert.equal(lido?.f.unidadeId, unidade);

        const categoria = (await a.query<{ id: string }>("INSERT INTO buffet_categorias (empresa_id, codigo, nome) VALUES ($2::uuid, $1, 'Categoria só do item') RETURNING id::text", [`cat-${randomUUID().slice(0, 8)}`, c.empresa])).rows[0].id;
        const item = (await a.query<{ id: string }>("INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($3::uuid, $1::uuid, $2, 'Item específico P2-2') RETURNING id::text", [categoria, `it-${randomUUID().slice(0, 8)}`, c.empresa])).rows[0].id;
        await a.query("INSERT INTO pacote_itens_especificos (pacote_id, item_id) VALUES ($1::uuid, $2::uuid)", [c.pacote, item]);
        assert.equal((await a.query<{ n: number }>("SELECT count(*)::int n FROM pacote_buffet_categorias WHERE pacote_id = $1::uuid AND categoria_id = $2::uuid", [c.pacote, categoria])).rows[0].n, 0, "a categoria só chega pelo item");
        await u.query("BEGIN");
        await u.query("SELECT 1 FROM buffet_categorias WHERE id = $1::uuid FOR UPDATE", [categoria]);
        const travando = noNucleo(a, c, h, async (tx) => fontes.travarCatalogo(tx, await fontes.lerFechamentoDaReserva(tx, h.fechamento), null));
        try { await esperaPor(obs, pidA, pidU); } finally { await u.query("ROLLBACK"); }
        await travando;

      } finally { volta(); }
    })();
  });

test("F4a f4a-r3a nº 3: papel em POR_SALAO com o salão documentado na V3 ocupado por outra contratação responde FORMALIZACAO_AGENDA_RECUSADA", { skip: !opt(), timeout: 600_000 },
  async (t) => {
    if (!(await no146())) return t.skip("rodada do modelo 151: só o teste da tabela ausente");
    await f4a(MODELO_146, async ({ a, c, operar }) => {
      const papel = carregar<typeof import("../services/assinatura-papel-cliente.service.ts")>("lib/contratos/services/assinatura-papel-cliente.service.ts");
      const repo = carregar<Repo>("lib/contratos/repositories/contrato.repository.ts");
      const { salaoDoSnapshot } = carregar<typeof import("../repositories/models.ts")>("lib/contratos/repositories/models.ts");
      const volta = chave("on");
      try {
        // Empresa em POR_SALAO (sem unidade) com um único salão real: a emissão fixa esse salão na V3.
        const salao = await comConfig(a, c, async () => {
          await a.query(`INSERT INTO agenda_escopo_config (empresa_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por)
            VALUES ($1::uuid, 'FIXO', 'POR_SALAO', NULL, 0, $2::uuid)`, [c.empresa, c.usuario]);
          return (await a.query<{ id: string }>(`INSERT INTO agenda_saloes (empresa_id, nome, ordem, ativo) VALUES ($1::uuid, 'Salão único', 1, true) RETURNING id::text`, [c.empresa])).rows[0].id;
        });
        const salaoDaV1 = async (v: string) => { const rec = await repo.buscarVersaoPorId(v, executor(a)); return rec ? salaoDoSnapshot(rec.snapshot)?.id ?? null : null; };
        const data = dia(proximoDia++);
        const pv = await emitido(a, c, data);
        assert.equal(await salaoDaV1(pv.v1), salao, "a V3 documenta o salão");
        await assinado(a, c, operar, pv);
        const rv = await liberar(a, c, operar, pv) as { reservaId: string };
        assert.deepEqual((await linhas(a, pv.contrato)).map((x) => [x.id, x.salao, x.encerramento]), [[rv.reservaId, salao, null]], "reserva no salão documentado");
        // A reserva vence (aberta, prazo passado: não ocupa); outra contratação no mesmo horário recebe o mesmo salão e o reserva.
        await confirmado(a, async () => {
          await a.query("SET CONSTRAINTS ALL IMMEDIATE");
          await a.query("ALTER TABLE contrato_reservas_horario DISABLE TRIGGER kidmais146_reserva_gravar");
          await a.query("UPDATE contrato_reservas_horario SET reservada_em = clock_timestamp() - interval '4 days', valida_ate = clock_timestamp() - interval '1 day' WHERE id = $1::uuid", [rv.reservaId]);
          await a.query("SET CONSTRAINTS ALL IMMEDIATE");
          await a.query("ALTER TABLE contrato_reservas_horario ENABLE TRIGGER kidmais146_reserva_gravar");
        });
        const qv = await emitido(a, c, data);
        assert.equal(await salaoDaV1(qv.v1), salao, "a outra contratação recebe o mesmo salão");
        await assinado(a, c, operar, qv);
        const rq = await liberar(a, c, operar, qv) as { reservaId?: string };
        assert.ok(rq.reservaId, "a reserva vencida não ocupa: a outra contratação reserva o salão");
        // Destino documentado = reservado (identidade igual); o salão está ocupado: recusa da agenda, não divergência.
        const hoje = (await a.query<{ d: string }>("SELECT (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date::text AS d")).rows[0].d;
        const recusa = await falha(confirmado(a, () => papel.registrarAssinaturaPapelCliente(pv.v1, { chaveIdempotencia: randomUUID(), dataDeclarada: hoje }, null, c.nativo.tokenRepresentante, ctx(), c.empresa)),
          409, /ocupado|não serve/);
        assert.equal(recusa.code, "FORMALIZACAO_AGENDA_RECUSADA", "salão documentado ocupado: código da recusa da agenda");
        assert.equal((await a.query<{ n: number }>("SELECT count(*)::int n FROM contrato_assinaturas_papel WHERE contrato_versao_id = $1::uuid", [pv.v1])).rows[0].n, 0, "nenhuma prova de papel gravada");
        assert.deepEqual((await linhas(a, pv.contrato)).map((x) => [x.id, x.salao, x.encerramento]), [[rv.reservaId, salao, null]], "reserva vencida intacta");
      } finally { volta(); }
    })();
  });

test("F4a 11.C/11.A: dois contratos no mesmo horário em conexões diferentes (um ganha, o outro relê e recebe 409); composta nativa", { skip: !opt(), timeout: 900_000 },
  async (t) => {
    if (!(await no146())) return t.skip("rodada do modelo 151: só o teste da tabela ausente");
    await f4a(MODELO_146, async ({ a, abrir, c, operar }) => {
      const volta = chave("on");
      try {
        const data = dia(proximoDia++);
        const p = await emitido(a, c, data);
        const q = await emitido(a, c, data);
        await assinado(a, c, operar, p);
        await assinado(a, c, operar, q);
        const [c1, c2, h] = [await abrir(), await abrir(), await abrir()];
        // h segura D(X): as duas liberações param na fila (na data ou na linha da empresa) e só seguem depois.
        await h.query("BEGIN");
        await h.query("SELECT pg_advisory_xact_lock(hashtextextended('kidmais:agenda:' || $1, 0))", [data]);
        const fila = [c1, c2];
        const g = globalThis as { __kidmaisPgPool?: { query: unknown; connect: () => Promise<unknown> } };
        const original = g.__kidmaisPgPool!;
        g.__kidmaisPgPool = { query: original.query, connect: async () => { const cl = fila.shift() ?? a; return { query: (sql: string, v?: unknown[]) => cl.query(sql, v), release() {} }; } };
        let resultados: PromiseSettledResult<Record<string, unknown>>[];
        try {
          // f4a-r2 P2-10: dois usuários distintos da mesma empresa (operador e representante): nenhum espera pelo outro no usuário.
          const corrida = Promise.allSettled([liberar(a, c, operar, p),
            (async () => operar(q.v1, { acao: "liberar", revisao: (await edicao(a, q.v1)).revisao }, c.nativo.tokenRepresentante, ctx(), c.empresa))()]);
          const inicio = Date.now();
          for (;;) {
            const n = Number((await h.query<{ n: string }>(`SELECT count(*)::text n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid IN ($1, $2)`,
              [(c1 as unknown as { processID: number }).processID, (c2 as unknown as { processID: number }).processID])).rows[0].n);
            if (n === 2) break;
            if (Date.now() - inicio > 30_000) throw new Error(`as duas liberações não chegaram à espera (${n})`);
            await new Promise((r) => setTimeout(r, 50));
          }
          // Bloqueadores identificados (f4a-r2 P2-10). Duas liberações da mesma empresa se serializam no FOR UPDATE da empresa
          // (especificação 11.C, "aceitar a espera na primeira trava real"): a primeira a chegar espera a advisory D(X) atrás de h;
          // a outra espera D(X) também ou a linha de `empresas` (transactionid, com a trava de tupla em `empresas`) atrás da primeira.
          // Nenhuma espera por outra coisa nem por outra sessão.
          const pids = [(c1 as unknown as { processID: number }).processID, (c2 as unknown as { processID: number }).processID];
          const hp = (await h.query<{ p: number }>("SELECT pg_backend_pid() p")).rows[0].p;
          const kx = (await h.query<{ c: string; o: string }>("SELECT ((k >> 32) & 4294967295)::text c, (k & 4294967295)::text o FROM (SELECT hashtextextended($1, 0) k) x", [`kidmais:agenda:${data}`])).rows[0];
          const esperas = (await h.query<{ pid: number; tipo: string; c: string | null; o: string | null; bloq: number[]; tupla: string | null }>(
            `SELECT l.pid, l.locktype tipo, l.classid::bigint::text c, l.objid::bigint::text o, pg_blocking_pids(l.pid) bloq,
                    (SELECT t.relation::regclass::text FROM pg_locks t WHERE t.pid = l.pid AND t.locktype = 'tuple' AND t.granted LIMIT 1) tupla
               FROM pg_locks l WHERE NOT l.granted AND l.pid = ANY($1::int[]) ORDER BY l.pid`, [pids])).rows;
          assert.equal(esperas.length, 2, `duas esperas: ${JSON.stringify(esperas)}`);
          const naData = esperas.filter((e) => e.tipo === "advisory" && e.c === kx.c && e.o === kx.o);
          const naEmpresa = esperas.filter((e) => e.tipo === "transactionid" && e.tupla === "empresas");
          assert.equal(naData.length + naEmpresa.length, 2, `cada espera é D(X) ou a linha da empresa: ${JSON.stringify(esperas)}`);
          assert.ok(naData.length >= 1, `ao menos uma chegou a D(X): ${JSON.stringify(esperas)}`);
          for (const e of naData) assert.ok(e.bloq.length > 0 && e.bloq.every((b) => b === hp || pids.includes(b)), `D(X): bloqueador é h ou a outra liberação: ${JSON.stringify(e)}`);
          for (const e of naEmpresa) assert.deepEqual(e.bloq, pids.filter((p) => p !== e.pid), `empresa: bloqueador é a outra liberação: ${JSON.stringify(e)}`);
          assert.ok(naData.some((e) => e.bloq.includes(hp)), "h bloqueia a que chegou a D(X)");
          await h.query("COMMIT");
          resultados = await corrida;
        } finally { g.__kidmaisPgPool = original; }
        const ok = resultados.filter((r) => r.status === "fulfilled");
        const nao = resultados.filter((r): r is PromiseRejectedResult => r.status === "rejected");
        assert.equal(ok.length, 1, JSON.stringify(nao.map((r) => String(r.reason?.message))));
        assert.equal(nao[0].reason.httpStatus, 409); assert.match(String(nao[0].reason.message), /está ocupado/);
        const abertas = (await a.query<{ n: string }>("SELECT count(*)::text n FROM contrato_reservas_horario WHERE data_evento = $1::date AND encerramento IS NULL", [data])).rows[0].n;
        assert.equal(abertas, "1");

        // Composta nativa em elaboração ("Assinar e liberar"): F1 com C e sem data; F3 = B' ∪ {G, C, D(X)}.
        const G = "G:S", C = "C:S";
        const composta = async (e: Emitido) => {
          const pdf = await operar(e.v1, { acao: "gerar_pdf", revisao: (await edicao(a, e.v1)).revisao }, c.token, ctx(), c.empresa) as { documentoId: string };
          await operar(e.v1, { acao: "revisar", revisao: (await edicao(a, e.v1)).revisao, documentoId: pdf.documentoId }, c.token, ctx(), c.empresa);
          return observar(a, c.empresa, [e.data], async () => operar(e.v1, { acao: "assinar_e_liberar", revisao: (await edicao(a, e.v1)).revisao, documentoId: pdf.documentoId,
            chaveIdempotencia: randomUUID() }, c.nativo.tokenRepresentante, ctx(), c.empresa));
        };
        const b = await emitido(a, c);
        const { fases: fb } = await comChave(null, () => composta(b));
        const B2 = fb.F3!;
        assert.deepEqual(B2, [`D(${b.data}):X`, G].sort(), "B' nativo = {G, D(X)} exato");
        const k = await emitido(a, c);
        const { r, fases } = await composta(k);
        assert.ok((r as { reservaId?: string }).reservaId, "composta reserva");
        assert.deepEqual(fases.F1, [C, G].sort(), "F1 nativa = {G, C} exato");
        assert.deepEqual(fases.F3, uniao(B2.map((x) => x.replace(`D(${b.data})`, `D(${k.data})`)), [G, C, `D(${k.data}):X`]), "F3 composta");
      } finally { volta(); }
    })();
  });

// ---- 11.E com os serviços reais (f4a-r3a nº 8) ------------------------------------------------------------------------
const exigir = createRequire(import.meta.url);
type Script = { executar: (argv: string[], env: NodeJS.ProcessEnv, deps: Record<string, unknown>) => Promise<{ encerradas?: number }> };
const CHAVE_C = "kidmais:f4:criacao";
// Texto da chave passado como parâmetro (a guarda de salão marca SQL de teste que cite a chave da agenda).
const chaveData = (d: string) => ["kidmais", "agenda", d].join(":");
/** Advisory concedida (ou em espera) ao `pid`, pela chave de 64 bits do texto `chave`. */
async function advisory(o: Client, pid: number, chave: string, concedida = true) {
  return (await o.query<{ n: number }>(`SELECT count(*)::int n FROM pg_locks WHERE pid = $1 AND locktype = 'advisory' AND granted = $2
      AND database = (SELECT oid FROM pg_database WHERE datname = current_database()) AND ((classid::bigint << 32) | objid::bigint) = hashtextextended($3, 0)`, [pid, concedida, chave])).rows[0].n > 0;
}
/** Conexão do serviço que PARA logo depois da primeira consulta que casa com `gatilho`, até `soltar()`. */
function pausavel(c: Client, gatilho: (sql: string) => boolean) {
  let chegou = () => undefined as void, soltar = () => undefined as void;
  const parada = new Promise<void>((r) => { chegou = r; });
  const barreira = new Promise<void>((r) => { soltar = r; });
  let usada = false;
  const cliente = { query: async (sql: string, v?: unknown[]) => {
    const r = await c.query(sql, v);
    if (!usada && gatilho(sql)) { usada = true; chegou(); await barreira; }
    return r;
  } } as unknown as Client;
  return { cliente, parada, soltar };
}
const pidDe = (c: Client) => (c as unknown as { processID: number }).processID;
/**
 * f4a-r3a2 P3: espera a pausa do serviço sem virar timeout longo. Corre a chegada à barreira contra o término do serviço e
 * um prazo curto: a rejeição do serviço sobe com o erro original; terminar antes da pausa ou não chegar no prazo falha explícito.
 */
async function chegada(parada: Promise<void>, servico: Promise<unknown>, msg: string, prazo = 20_000) {
  let timer: NodeJS.Timeout | undefined;
  const r = await Promise.race([parada.then(() => "parada" as const), servico.then(() => "terminou" as const),
    new Promise<"prazo">((res) => { timer = setTimeout(() => res("prazo"), prazo); })]).finally(() => clearTimeout(timer));
  if (r === "terminou") throw new Error(`${msg}: o serviço terminou antes da pausa`);
  if (r === "prazo") throw new Error(`${msg}: não chegou à pausa em ${prazo} ms`);
}
async function ate(o: Client, cond: () => Promise<boolean>, msg: string, prazo = 20_000) {
  const fim = Date.now() + prazo;
  while (!(await cond())) { if (Date.now() > fim) throw new Error(msg); await new Promise((r) => setTimeout(r, 50)); }
}

test("F4a 11.E (f4a-r3a nº 8): volta pelo script com a liberação REAL já autorizada e o aceite OTP legado REAL de duas datas (B→A) em andamento",
  { skip: !opt(), timeout: 900_000 }, async (t) => {
    if (!(await no146())) return t.skip("rodada do modelo 151: só o teste da tabela ausente");
    await f4a(MODELO_146, async ({ a, abrir, c, operar, adm }) => {
      const script = exigir("../../../scripts/contratos/soltar-reservas.cjs") as Script;
      const { lerControleCriacao } = carregar<typeof import("./instaladas.ts")>("lib/contratos/reservas/instaladas.ts");
      const ri = carregar<typeof import("../services/revisao-inicial.ts")>("lib/contratos/services/revisao-inicial.ts");
      const repo = carregar<Repo>("lib/contratos/repositories/contrato.repository.ts");
      const publico = carregar<typeof import("../services/contrato-publico.service.ts")>("lib/contratos/services/contrato-publico.service.ts");
      const identidade = carregar<{ criarIdentityServiceComAmbiente: (s: (x: { codigo: string }) => Promise<void>) => { confirmarCodigo: (i: { validacaoId: string; codigo: string }) => Promise<{ provaToken: string }> } }>("lib/identidade/services/index.ts");
      const nome = (await a.query<{ d: string }>("SELECT current_database() d")).rows[0].d;
      const volta = chave("on");
      const g = globalThis as { __kidmaisPgPool?: { query: unknown; connect: () => Promise<unknown> } };
      const original = g.__kidmaisPgPool!;
      const conexoes: Client[] = [];
      const soltas: Array<() => void> = [];
      let abrirObservadora = () => undefined as void;
      try {
        // Empresa 1: X com reserva aberta e Y pronto para "Liberar". Empresa 2 (outra empresa, §11.E): o contrato L.
        const X = await emitido(a, c); await assinado(a, c, operar, X);
        const rX = (await liberar(a, c, operar, X) as { reservaId: string }).reservaId;
        const Y = await emitido(a, c); await assinado(a, c, operar, Y);
        const c2 = await base(a);
        const [A, B] = [dia(proximoDia++), dia(proximoDia++)].sort(); // A < B
        // L: V1 em B liberada com a chave ligada (reserva rL da V1); V2 substitui a preparação com a proposta inicial que leva a festa
        // para A e é liberada com a chave DESLIGADA (sem linha própria: aceite legado, D-F4-9).
        const L = await emitido(a, c2, B); await assinado(a, c2, operar, L);
        const rL = (await liberar(a, c2, operar, L) as { reservaId: string }).reservaId;
        assert.ok(rX && rL, "reservas de X e de L");
        const v2 = (await operar(L.v1, { acao: "substituir_preparacao", motivo: "Proposta para A", chaveCriacao: randomUUID() }, c2.token, ctx(), c2.empresa) as { versaoId: string }).versaoId;
        const fonte = await ri.fonteDaRevisaoInicial((await repo.buscarVersaoPorId(v2, executor(a)))!, await adm.fontesEdicao(L.fechamento, executor(a)) as never, executor(a));
        const f = fonte.fechamento as unknown as Record<string, unknown> & { horarioInicio: string; horarioFim: string };
        const textos = Object.fromEntries(["buffetSalgados", "buffetBebidas", "buffetDoces", "buffetBolo", "buffetOutros", "buffetLembrancinha", "buffetEmpratado", "buffetBombom", "observacoesEquipe"]
          .map((k) => [k, f[k] ?? ""]));
        await operar(v2, { acao: "editar_festa", revisao: (await edicao(a, v2)).revisao, fonteHash: fonte.fonteHash, motivo: "Festa para A",
          pacoteId: f.pacoteId, convidados: f.convidados, dataEvento: A, configuracaoAgendaId: f.configuracaoAgendaId,
          horarioInicio: f.horarioInicio.slice(0, 5), horarioFim: f.horarioFim.slice(0, 5), adicionais: fonte.adicionais,
          idadeAniversarianteEvento: f.idadeAniversarianteEvento, temaFesta: f.temaFesta ?? "", buffetStatus: f.buffetStatus, ...textos,
          comercial: { confirmarAprovacao: true, forma: "CARTAO_CIELO", baseNegociada: null, condicaoPix: null } } as never, c2.token, ctx(), c2.empresa);
        assert.ok((await a.query("SELECT 1 FROM contrato_edicoes WHERE contrato_versao_id = $1 AND dados_fonte ? 'revisaoInicial'", [v2])).rowCount, "V2 com proposta inicial");
        const L2 = { ...L, v1: v2 };
        await assinado(a, c2, operar, L2);
        await comChave(null, () => liberar(a, c2, operar, L2));
        assert.deepEqual((await linhas(a, L.contrato)).map((x) => [x.id, x.versao, x.data, x.encerramento]), [[rL, L.v1, B, null]], "V2 sem linha própria; rL da V1 em B aberta");

        // Prova OTP da cliente obtida antes (fora da corrida), como no assinarComoCliente.
        let codigo = "";
        const emissor = async (x: { codigo: string }) => { codigo = x.codigo; };
        const acesso = await publico.consultarAcessoContrato({ contratoId: L.contrato, cpf: L.cpf }) as { canais: Array<{ canal: string }> };
        const desafio = await publico.iniciarDesafioContrato({ contratoId: L.contrato, cpf: L.cpf, canal: acesso.canais[0].canal } as never, emissor as never) as { validacaoId: string; acessoToken: string };
        const prova = await identidade.criarIdentityServiceComAmbiente(emissor).confirmarCodigo({ validacaoId: desafio.validacaoId, codigo });
        const entrada = { contratoId: L.contrato, acessoToken: desafio.acessoToken, provaToken: prova.provaToken };
        const contexto = await publico.obterContextoContratoPublico(entrada) as { versao: { id: string; snapshotHash: string; documentoPdfHash: string } };
        assert.equal(contexto.versao.id, v2);

        // Conexões: cada transação de serviço numa conexão própria (a fila do pool), o script no banco exclusivo.
        const [legado, lib, obs] = [await abrir(), await abrir(), await abrir()];
        const novos = [await abrir(), await abrir(), await abrir()];
        const fila: Client[] = [];
        g.__kidmaisPgPool = { query: original.query, connect: async () => { const cl = fila.shift() ?? a; return { query: (sql: string, v?: unknown[]) => cl.query(sql, v), release() {} }; } };

        // 1. Aceite OTP legado REAL, parado logo depois da 019 travar o contrato: D(B) (a data atual da festa) e ainda não D(A).
        const pAceite = pausavel(legado, (sql) => sql.startsWith("SELECT public.kidmais019_bloquear_contrato("));
        soltas.push(pAceite.soltar);
        fila.push(pAceite.cliente);
        const aceite = publico.assinarContratoPublico({ ...entrada, versaoId: v2, snapshotHash: contexto.versao.snapshotHash, documentoPdfHash: contexto.versao.documentoPdfHash } as never,
          (async () => { throw new Error("nenhum OTP externo"); }) as never, { requestId: randomUUID() });
        aceite.catch(() => undefined);
        await chegada(pAceite.parada, aceite, "aceite legado");
        assert.ok(await advisory(obs, pidDe(legado), chaveData(B)), "aceite legado com D(B)");
        assert.ok(!(await advisory(obs, pidDe(legado), chaveData(A))), "aceite legado ainda sem D(A)");

        // 2. Liberação REAL de Y, parada logo depois de ler o controle (HABILITADA): segura C compartilhada.
        const pLib = pausavel(lib, (sql) => sql.includes("FROM contrato_reservas_controle"));
        soltas.push(pLib.soltar);
        fila.push(pLib.cliente);
        const liberacao = liberar(a, c, operar, Y) as Promise<{ reservaId?: string }>;
        liberacao.catch(() => undefined);
        await chegada(pLib.parada, liberacao, "liberação autorizada");
        assert.ok(await advisory(obs, pidDe(lib), CHAVE_C), "liberação autorizada segura C");
        assert.equal((await obs.query<{ s: boolean }>("SELECT criacao_suspensa_em IS NOT NULL s FROM contrato_reservas_controle")).rows[0].s, false);

        // 3. O script de volta, com a coleta de bloqueadores da observadora PRESA na barreira.
        let barreira: Promise<void> | null = new Promise<void>((r) => { abrirObservadora = r; });
        class Adaptador {
          private c: Client | null = null;
          private readonly app: string;
          constructor(cfg: { application_name?: string }) { this.app = cfg.application_name ?? "soltar"; }
          async connect() { this.c = await conectarDescartavel({ database: nome, travar: false }); conexoes.push(this.c);
            await this.c.query("SELECT set_config('application_name', $1, false)", [this.app]); }
          async query(sql: string, v?: unknown[]) {
            if (this.app.endsWith("-observadora") && sql.includes("pg_blocking_pids") && barreira) await barreira;
            return (this.c as Client).query(sql, v);
          }
          async end() { await this.c?.end(); }
        }
        const ambiente = { nome: "descartavel", alvo: (app: string) => ({ application_name: app }), sqlIdentidade: "SELECT current_database() AS db",
          identidade: (id: { db: string }) => { if (id?.db !== nome) throw new Error("banco errado"); } };
        const log: string[] = [];
        let fimDoScript = false;
        const execucao = script.executar(["--ambiente", "staging", "--autorizado", "Teste f4a-r3a nº 8"], {} as NodeJS.ProcessEnv,
          { ambiente, Client: Adaptador, log: (x: string) => log.push(x), intervaloObservadora: 50, lockTimeout: "60s" }).finally(() => { fimDoScript = true; });
        execucao.catch(() => undefined);
        const app = "kidmais-soltar-reservas-descartavel";
        let pidScript = 0;
        await ate(obs, async () => {
          const r = await obs.query<{ pid: number }>(`SELECT l.pid FROM pg_locks l JOIN pg_stat_activity s ON s.pid = l.pid WHERE l.locktype = 'advisory' AND NOT l.granted
              AND l.mode = 'ExclusiveLock' AND s.application_name = $1 AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
              AND ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended($2, 0)`, [app, CHAVE_C]);
          pidScript = r.rows[0]?.pid ?? 0;
          return pidScript > 0;
        }, "o script não chegou a esperar a exclusiva");
        assert.ok((await obs.query<{ s: boolean }>("SELECT criacao_suspensa_em IS NOT NULL s FROM contrato_reservas_controle")).rows[0].s, "passo 1 já suspendeu");

        // 4. 1ª chegada nova (pela função do serviço): em fila atrás do pedido exclusivo.
        await novos[0].query("BEGIN");
        const entradaNova = lerControleCriacao(novos[0] as never);
        await ate(obs, async () => advisory(obs, pidDe(novos[0]), CHAVE_C, false), "a 1ª chegada não entrou na fila de C");

        // 5. A liberação autorizada retoma a PRÓPRIA gravação (D(Y), reserva) e faz COMMIT; só então o script obtém C.
        pLib.soltar();
        const ry = await liberacao;
        assert.equal((ry as { liberado?: boolean }).liberado, true);
        const rY = ry.reservaId!;
        assert.ok(rY, "a liberação que leu HABILITADA antes da suspensão cria a reserva");
        const prazo = <T>(p: Promise<T>, msg: string) => Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(msg)), 10_000))]);
        assert.equal(await prazo(entradaNova, "a 1ª chegada não entrou: C ficou presa atrás da observadora"), "SUSPENSA");
        assert.equal(fimDoScript, false, "observadora ainda presa");
        assert.equal(await advisory(obs, pidScript, CHAVE_C), false, "o script já soltou C com a observadora presa");
        for (const n of novos.slice(1)) {
          await n.query("BEGIN");
          assert.equal(await prazo(lerControleCriacao(n as never), "chegada sucessiva ficou em fila"), "SUSPENSA");
        }
        for (const n of novos) await n.query("ROLLBACK");

        // 6. Abre a barreira: o passo 4 encerra por contrato e, no contrato L, espera o aceite legado (sem trava de data).
        abrirObservadora(); barreira = null;
        await ate(obs, async () => {
          if (fimDoScript) throw new Error(`o script terminou sem esperar pelo aceite legado:\n${log.join("\n")}`);
          return (await obs.query<{ ok: boolean }>(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity s WHERE s.application_name = $1 AND $2::int = ANY(pg_blocking_pids(s.pid))) ok`,
            [app, pidDe(legado)])).rows[0].ok;
        }, "o script não chegou a esperar pelo aceite legado");

        // 7. O aceite retoma: D(A) pela revisão inicial, formalização em A e o encerramento pelo serviço (rL é de B: destino diferente).
        pAceite.soltar();
        await aceite;
        const res = await execucao;
        assert.ok(log.some((x) => x.startsWith("PASSO_2_3 DRENAGEM_OK")) && log.includes("PASSO_5 ABERTAS=0"), log.join("\n"));
        assert.ok((res.encerradas ?? 0) >= 2, log.join("\n"));

        // 8. Os três encerramentos depois dos COMMITs, a festa em A, zero abertas e a criação suspensa.
        const fins = (await a.query<{ id: string; e: string }>("SELECT id::text, encerramento e FROM contrato_reservas_horario WHERE id = ANY($1::uuid[])", [[rX, rY, rL]])).rows;
        assert.deepEqual(Object.fromEntries(fins.map((x) => [x.id, x.e])), { [rX]: "SOLTA_DESLIGAMENTO", [rY]: "SOLTA_DESLIGAMENTO", [rL]: "SOLTA_DESTINO_DIFERENTE" });
        assert.equal((await a.query("SELECT 1 FROM auditoria WHERE acao = 'CONTRATO_RESERVA_SOLTA_DESTINO_DIFERENTE' AND entidade_id = $1", [L.v1])).rowCount, 1, "auditoria do aceite");
        assert.equal((await a.query("SELECT 1 FROM auditoria WHERE acao LIKE '%DESLIGAMENTO%' AND dados_antes::text LIKE '%' || $1 || '%'", [rL])).rowCount, 0, "o script não encerrou rL");
        assert.equal((await a.query<{ d: string }>("SELECT data_evento::text d FROM fechamentos WHERE id = $1", [L.fechamento])).rows[0].d, A, "festa movida para A");
        assert.equal((await a.query<{ v: string }>("SELECT versao_vigente_id::text v FROM contrato_fluxos WHERE contrato_id = $1", [L.contrato])).rows[0].v, v2);
        assert.equal((await a.query<{ n: number }>("SELECT count(*)::int n FROM contrato_reservas_horario WHERE encerramento IS NULL")).rows[0].n, 0, "zero abertas");
        assert.ok((await a.query<{ s: boolean }>("SELECT criacao_suspensa_em IS NOT NULL s FROM contrato_reservas_controle")).rows[0].s, "criação continua suspensa");
      } finally {
        abrirObservadora();
        for (const s of soltas) s();
        g.__kidmaisPgPool = original;
        for (const cx of conexoes) await cx.end().catch(() => undefined);
        volta();
      }
    })();
  });

// ---- f4a-r3a2 P3: a espera da pausa sem banco -----------------------------------------------------------------------
test("F4a f4a-r3a2 P3: chegada à pausa propaga a rejeição, acusa término antes da pausa e prazo", async () => {
  const nunca = new Promise<void>(() => undefined);
  const erro = new Error("erro original do serviço");
  await assert.rejects(chegada(nunca, Promise.reject(erro), "rejeita"), (e) => e === erro);
  await assert.rejects(chegada(nunca, Promise.resolve(1), "termina"), /termina: o serviço terminou antes da pausa/);
  await assert.rejects(chegada(nunca, new Promise(() => undefined), "lento", 50), /lento: não chegou à pausa em 50 ms/);
  await chegada(Promise.resolve(), new Promise(() => undefined), "chega");
});

// ---- f4a-r3b: apoio comum ---------------------------------------------------------------------------------------------
type Ri = typeof import("../services/revisao-inicial.ts");
/**
 * V2 pela entrada real: substituir_preparacao da V1 e editar_festa com a proposta inicial (padrão do nº 8). `mudar` troca
 * data, horário ou convidados; sem `data`, a proposta fica em X. Devolve o Emitido com `v1` = V2 (o fechamento segue em X).
 */
async function propostaV2(a: Client, c: Base, operar: Operar, adm: Adm, e: Emitido, mudar: { data?: string; inicio?: string; fim?: string; convidados?: number } = {}): Promise<Emitido> {
  const ri = carregar<Ri>("lib/contratos/services/revisao-inicial.ts");
  const repo = carregar<Repo>("lib/contratos/repositories/contrato.repository.ts");
  const v2 = (await operar(e.v1, { acao: "substituir_preparacao", motivo: "Proposta F4a r3b", chaveCriacao: randomUUID() }, c.token, ctx(), c.empresa) as { versaoId: string }).versaoId;
  const fonte = await ri.fonteDaRevisaoInicial((await repo.buscarVersaoPorId(v2, executor(a)))!, await adm.fontesEdicao(e.fechamento, executor(a)) as never, executor(a));
  const f = fonte.fechamento as unknown as Record<string, unknown> & { horarioInicio: string; horarioFim: string; convidados: number };
  const textos = Object.fromEntries(["buffetSalgados", "buffetBebidas", "buffetDoces", "buffetBolo", "buffetOutros", "buffetLembrancinha", "buffetEmpratado", "buffetBombom", "observacoesEquipe"]
    .map((k) => [k, f[k] ?? ""]));
  await operar(v2, { acao: "editar_festa", revisao: (await edicao(a, v2)).revisao, fonteHash: fonte.fonteHash, motivo: "Proposta F4a r3b",
    pacoteId: f.pacoteId, convidados: mudar.convidados ?? f.convidados, dataEvento: mudar.data ?? e.data, configuracaoAgendaId: f.configuracaoAgendaId,
    horarioInicio: mudar.inicio ?? f.horarioInicio.slice(0, 5), horarioFim: mudar.fim ?? f.horarioFim.slice(0, 5), horarioPersonalizado: mudar.inicio !== undefined, adicionais: fonte.adicionais,
    idadeAniversarianteEvento: f.idadeAniversarianteEvento, temaFesta: f.temaFesta ?? "", buffetStatus: f.buffetStatus, ...textos,
    comercial: { confirmarAprovacao: true, forma: "CARTAO_CIELO", baseNegociada: null, condicaoPix: null } } as never, c.token, ctx(), c.empresa);
  assert.ok((await a.query("SELECT 1 FROM contrato_edicoes WHERE contrato_versao_id = $1 AND dados_fonte ? 'revisaoInicial'", [v2])).rowCount, "V2 com proposta inicial");
  return { ...e, v1: v2 };
}
/** Garantia do sinal (130) gravada direto, no padrão de migration-146: aceite em `data` de `inicio` a `fim` e recebimento com `garantia` (SQL). */
async function sinal(a: Client, c: Base, e: Emitido, inicio: string, fim: string, garantia: string, data = e.data, unidade: string | null = null, salao: string | null = null) {
  return comConfig(a, c, async () => {
    const cliente = (await a.query<{ c: string }>("SELECT cliente_id::text c FROM fechamentos WHERE id = $1::uuid", [e.fechamento])).rows[0].c;
    await a.query(`INSERT INTO pre_reserva_aceites(empresa_id,fechamento_id,cliente_id,inicio_evento,fim_evento,preco_aceito_centavos,sinal_centavos,recebedor,chave_pix,termos_versao,termos_aceitos,estabelecimento_id,salao_id)
      VALUES($1,$2,$3,($4::date + $5::time) AT TIME ZONE 'America/Sao_Paulo',($4::date + $6::time) AT TIME ZONE 'America/Sao_Paulo',25000,10000,'Teste','pix@example.test','1','Teste',$7::uuid,$8::uuid)`,
    [c.empresa, e.fechamento, cliente, data, inicio, fim, unidade, salao]);
    const e2e = `E${String(Date.now()).padStart(20, "0").slice(-20)}${randomUUID().replace(/-/g, "").slice(0, 11)}`;
    await a.query(`INSERT INTO pre_reserva_recebimentos(empresa_id,fechamento_id,end_to_end_id,valor_centavos,confirmado_por,sinal_garantido_centavos,confirmado_em,garantia_ate)
      VALUES($1,$2,$3,10000,$4,10000,now(),${garantia})`, [c.empresa, e.fechamento, e2e, c.usuario]);
    return e2e;
  });
}
/** PDF gerado e revisado (sem assinar): pronto para a composta "Assinar e liberar". */
async function revisado(a: Client, c: Base, operar: Operar, e: Emitido) {
  const pdf = await operar(e.v1, { acao: "gerar_pdf", revisao: (await edicao(a, e.v1)).revisao }, c.token, ctx(), c.empresa) as { documentoId: string };
  await operar(e.v1, { acao: "revisar", revisao: (await edicao(a, e.v1)).revisao, documentoId: pdf.documentoId }, c.token, ctx(), c.empresa);
  return pdf.documentoId;
}
const composta = async (a: Client, c: Base, operar: Operar, e: Emitido, documentoId: string) =>
  operar(e.v1, { acao: "assinar_e_liberar", revisao: (await edicao(a, e.v1)).revisao, documentoId, chaveIdempotencia: randomUUID() }, c.nativo.tokenRepresentante, ctx(), c.empresa);
const prazoDe = async (a: Client, id: string) => (await a.query<{ v: string }>("SELECT valida_ate::text v FROM contrato_reservas_horario WHERE id = $1::uuid", [id])).rows[0].v;
const assinaturasDe = async (a: Client, v: string) => (await a.query<{ p: string }>("SELECT parte p FROM contrato_assinaturas WHERE contrato_versao_id = $1::uuid ORDER BY 1", [v])).rows.map((x) => x.p);
/** Unidade habilitada para a agenda (062) e, com `porSalao`, a agenda dela por salão com um único salão ativo. */
async function unidadeHabilitada(a: Client, c: Base, porSalao: boolean) {
  return comConfig(a, c, async () => {
    const unidade = (await a.query<{ id: string }>("INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, 'Unidade F4a', 'SUSPENSO') RETURNING id::text",
      [c.empresa, `u-${randomUUID().slice(0, 8)}`])).rows[0].id;
    await a.query(`INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Unidade F4a r3b')`, [c.empresa, unidade, c.nativo.representante.usuarioId]);
    let salao: string | null = null;
    if (porSalao) {
      await a.query(`INSERT INTO agenda_escopo_config (empresa_id, estabelecimento_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por)
        VALUES ($1::uuid, $2::uuid, 'FIXO', 'POR_SALAO', NULL, 0, $3::uuid)`, [c.empresa, unidade, c.usuario]);
      salao = (await a.query<{ id: string }>("INSERT INTO agenda_saloes (empresa_id, estabelecimento_id, nome, ordem, ativo) VALUES ($1::uuid, $2::uuid, 'Salão da unidade', 1, true) RETURNING id::text",
        [c.empresa, unidade])).rows[0].id;
    }
    return { unidade, salao };
  });
}
/** Contrato emitido com o fechamento na unidade (antes da emissão, para a V1 documentar unidade e salão). */
async function emitidoNaUnidade(a: Client, c: Base, unidade: string, data = dia(proximoDia++)) {
  return emitido(a, c, data, unidade);
}
/** Grava o gabarito observado no log da rodada (o pedido ao Astra cita a saída). */
const gabarito = (rotulo: string, fases: Fases) => console.log(`GABARITO ${rotulo} ${JSON.stringify(fases)}`);

test("F4a f4a-r3b nº 11: casos 1, 2, 4 e 7 pela liberação real (sucessão V1→V2), falha depois de encerrar a predecessora, composta desfeita, descarte e perda no CRM com a chave desligada",
  { skip: !opt(), timeout: 900_000 }, async (t) => {
    if (!(await no146())) return t.skip("rodada do modelo 151: só o teste da tabela ausente");
    await f4a(MODELO_146, async ({ a, c, operar, adm }) => {
      const volta = chave("on");
      try {
        // Caso 1: sinal válido em outro horário de X -> 409, nada gravado (edição, linhas, assinaturas).
        const s1 = await emitido(a, c);
        await assinado(a, c, operar, s1);
        await sinal(a, c, s1, "14:00", "18:00", "clock_timestamp() + interval '1 day'");
        await falha(liberar(a, c, operar, s1), 409, /O sinal garante outra data/);
        assert.equal((await edicao(a, s1.v1)).estado, "ASSINADA_KIDMAIS");
        assert.deepEqual(await linhas(a, s1.contrato), []);

        // Caso 7, sucessão real V1→V2 no mesmo destino: R da V1 SUBSTITUIDA; a da V2 com anterior_id = R e o prazo herdado.
        const m = await emitido(a, c);
        await assinado(a, c, operar, m);
        const rm = (await liberar(a, c, operar, m) as { reservaId: string }).reservaId;
        const prazoR = await prazoDe(a, rm);
        const m2 = await propostaV2(a, c, operar, adm, m, { convidados: 31 });
        assert.deepEqual((await linhas(a, m.contrato)).map((l) => [l.id, l.encerramento]), [[rm, null]], "a substituição da preparação não mexe na R");
        await assinado(a, c, operar, m2);
        const lm = await liberar(a, c, operar, m2) as { liberado: boolean; reservaId?: string };
        assert.equal(lm.liberado, true); assert.ok(lm.reservaId, "caso 7 com R: sucessora");
        let l = await linhas(a, m.contrato);
        assert.deepEqual(l.map((x) => [x.id, x.versao, x.encerramento, x.anterior]), [[rm, m.v1, "SUBSTITUIDA", null], [lm.reservaId, m2.v1, null, rm]]);
        assert.equal(await prazoDe(a, lm.reservaId!), prazoR, "mesmo destino e R válida: prazo herdado");
        assert.deepEqual(await ocupa(a, m), ["RESERVA_CONTRATO"]);

        // Caso 7 com R de outro horário em X: SUBSTITUIDA com prazo novo (t + 3 dias).
        const h = await emitido(a, c);
        await assinado(a, c, operar, h);
        const rh = (await liberar(a, c, operar, h) as { reservaId: string }).reservaId;
        const prazoH = await prazoDe(a, rh);
        const h2 = await propostaV2(a, c, operar, adm, h, { inicio: "11:00", fim: "21:00" });
        await assinado(a, c, operar, h2);
        const lh = await liberar(a, c, operar, h2) as { reservaId?: string };
        assert.ok(lh.reservaId);
        l = await linhas(a, h.contrato);
        assert.deepEqual(l.map((x) => [x.id, x.encerramento, x.anterior, x.prazo_ok]), [[rh, "SUBSTITUIDA", null, true], [lh.reservaId, null, rh, true]]);
        assert.notEqual(await prazoDe(a, lh.reservaId!), prazoH, "outro horário: prazo novo");

        // Falha DEPOIS de encerrar a predecessora (gatilho do teste no INSERT da sucessora, que confere a R já SUBSTITUIDA):
        // tudo desfeito; R aberta, V2 ainda ASSINADA_KIDMAIS. Sem o gatilho, a mesma liberação conclui.
        const x = await emitido(a, c);
        await assinado(a, c, operar, x);
        const rx = (await liberar(a, c, operar, x) as { reservaId: string }).reservaId;
        const x2 = await propostaV2(a, c, operar, adm, x, { convidados: 32 });
        await assinado(a, c, operar, x2);
        await a.query(`CREATE FUNCTION f4a_r3b_falha() RETURNS trigger LANGUAGE plpgsql AS $f$
          BEGIN
            IF NEW.contrato_versao_id = '${x2.v1}'::uuid THEN
              IF NOT EXISTS (SELECT 1 FROM contrato_reservas_horario WHERE id = NEW.anterior_id AND encerramento = 'SUBSTITUIDA') THEN
                RAISE EXCEPTION 'f4a-r3b: a predecessora deveria estar encerrada';
              END IF;
              RAISE EXCEPTION 'f4a-r3b: falha depois de encerrar a predecessora';
            END IF;
            RETURN NEW;
          END $f$`);
        await a.query("CREATE TRIGGER f4a_r3b_falha BEFORE INSERT ON contrato_reservas_horario FOR EACH ROW EXECUTE FUNCTION f4a_r3b_falha()");
        try {
          const erro = await liberar(a, c, operar, x2).then(() => null, (e: unknown) => e as Error);
          assert.ok(erro, "a liberação falhou");
          assert.match(String(erro!.message), /falha depois de encerrar a predecessora|Erro interno|interno/i, String(erro!.message));
        } finally {
          await a.query("DROP TRIGGER f4a_r3b_falha ON contrato_reservas_horario");
          await a.query("DROP FUNCTION f4a_r3b_falha()");
        }
        assert.deepEqual((await linhas(a, x.contrato)).map((r) => [r.id, r.encerramento]), [[rx, null]], "predecessora reaberta pelo rollback");
        assert.equal((await edicao(a, x2.v1)).estado, "ASSINADA_KIDMAIS");
        assert.ok((await liberar(a, c, operar, x2) as { reservaId?: string }).reservaId, "sem o gatilho, conclui");

        // Caso 2: proposta com a base do fechamento mudada depois da preparação -> 409, nada gravado.
        const b = await emitido(a, c);
        await assinado(a, c, operar, b);
        const rb = (await liberar(a, c, operar, b) as { reservaId: string }).reservaId;
        const b2 = await propostaV2(a, c, operar, adm, b, { convidados: 33 });
        await assinado(a, c, operar, b2);
        await comConfig(a, c, () => a.query("UPDATE fechamentos SET convidados = 34, convidados_faturados = 34 WHERE id = $1::uuid", [b.fechamento]));
        const e2 = await falha(liberar(a, c, operar, b2), 409);
        console.log(`CASO2 ${(e2 as { code?: string }).code}: ${e2.message}`);
        assert.equal((await edicao(a, b2.v1)).estado, "ASSINADA_KIDMAIS");
        assert.deepEqual((await linhas(a, b.contrato)).map((r) => [r.id, r.encerramento]), [[rb, null]]);

        // Caso 4 com R: proposta leva a festa de X para Y -> libera sem reserva e R vira TROCA_DE_DATA (sem sucessora).
        const y = dia(proximoDia++);
        const q = await emitido(a, c);
        await assinado(a, c, operar, q);
        const rq = (await liberar(a, c, operar, q) as { reservaId: string }).reservaId;
        const q2 = await propostaV2(a, c, operar, adm, q, { data: y });
        await assinado(a, c, operar, q2);
        // r8 (Astra P2): com a proposta na data do documento (caso 4), a tela mostra a reserva da V1 sem o aviso de recusa.
        const hq2 = await carregar<LeituraTela>("lib/contratos/reservas/leitura-tela.ts").horarioDoContrato(executor(a), q.contrato, c.empresa);
        assert.equal(hq2?.tipo, "RESERVA_OUTRO_DESTINO");
        assert.equal(hq2?.detalhe, null);
        const lq = await liberar(a, c, operar, q2) as { liberado: boolean; reservaId?: string };
        assert.equal(lq.liberado, true); assert.equal(lq.reservaId, undefined);
        assert.deepEqual((await linhas(a, q.contrato)).map((r) => [r.id, r.encerramento]), [[rq, "TROCA_DE_DATA"]]);
        assert.deepEqual(await ocupa(a, q), [], "X não fica ocupada pela R encerrada");
        // r1 (Astra P2): a tela não oferece "Reservar horário" à V2 que muda a data (o núcleo recusaria).
        const h4 = await carregar<LeituraTela>("lib/contratos/reservas/leitura-tela.ts").horarioDoContrato(executor(a), q.contrato, c.empresa);
        assert.equal(h4?.tipo, "TROCA_DE_DATA");
        assert.deepEqual(h4?.acoes, {});

        // Caso 4 sem R: V1 liberada com a chave desligada; a V2 para Y libera sem reserva e sem linha.
        const n = await emitido(a, c);
        await assinado(a, c, operar, n);
        await comChave(null, () => liberar(a, c, operar, n));
        const n2 = await propostaV2(a, c, operar, adm, n, { data: dia(proximoDia++) });
        await assinado(a, c, operar, n2);
        // r3 (Astra P3): a leitura real da tela, antes e depois de liberar a V2 que muda a data: frase de troca de data, sem ações.
        const ltn = carregar<LeituraTela>("lib/contratos/reservas/leitura-tela.ts");
        const textos = carregar<typeof import("./situacao.ts")>("lib/contratos/reservas/situacao.ts").TEXTOS_HORARIO;
        const antesN = await ltn.horarioDoContrato(executor(a), n.contrato, c.empresa);
        assert.equal(antesN?.tipo, "TROCA_DE_DATA");
        assert.equal(antesN?.frase, textos.trocaDeData);
        assert.deepEqual(antesN?.acoes, {});
        const ln = await liberar(a, c, operar, n2) as { liberado: boolean; reservaId?: string };
        assert.equal(ln.liberado, true); assert.equal(ln.reservaId, undefined);
        assert.deepEqual(await linhas(a, n.contrato), []);
        const depoisN = await ltn.horarioDoContrato(executor(a), n.contrato, c.empresa);
        assert.equal(depoisN?.tipo, "TROCA_DE_DATA");
        assert.equal(depoisN?.frase, textos.trocaDeData);
        assert.deepEqual(depoisN?.acoes, {});

        // Composta desfeita: sinal válido em X e a proposta da V2 em Y (caso 1) -> 409; sem assinatura, edição como estava, nada de reserva.
        const k = await emitido(a, c);
        await assinado(a, c, operar, k);
        await comChave(null, () => liberar(a, c, operar, k));
        const k2 = await propostaV2(a, c, operar, adm, k, { data: dia(proximoDia++) });
        const doc = await revisado(a, c, operar, k2);
        await sinal(a, c, k, "10:00", "22:00", "clock_timestamp() + interval '1 day'");
        const antesK = await edicao(a, k2.v1);
        await falha(composta(a, c, operar, k2, doc), 409, /O sinal garante outra data/);
        assert.deepEqual(await edicao(a, k2.v1), antesK, "edição como estava");
        assert.deepEqual(await assinaturasDe(a, k2.v1), [], "nenhuma assinatura gravada");
        assert.deepEqual(await linhas(a, k.contrato), []);

        // Descarte da V2 (cancelar_revisao, sem versão vigente) com a chave DESLIGADA: R da V1 vira SOLTA_DESCARTE; X livre.
        const d = await emitido(a, c);
        await assinado(a, c, operar, d);
        const rd = (await liberar(a, c, operar, d) as { reservaId: string }).reservaId;
        const vd = (await operar(d.v1, { acao: "substituir_preparacao", motivo: "Descarte F4a r3b", chaveCriacao: randomUUID() }, c.token, ctx(), c.empresa) as { versaoId: string }).versaoId;
        const ed = await edicao(a, vd);
        await comChave(null, () => operar(vd, { acao: "cancelar_revisao", revisao: ed.revisao, motivo: "Descarte F4a",
          esperadoEdicao: { versaoId: vd, revisao: ed.revisao, estado: ed.estado, versaoEmPreparacaoId: vd } }, c.token, ctx(), c.empresa));
        assert.deepEqual((await linhas(a, d.contrato)).map((r) => [r.id, r.encerramento]), [[rd, "SOLTA_DESCARTE"]]);
        assert.deepEqual(await ocupa(a, d), []);

        // Perda pelo CRM (recusarPedido, Gestão) com a chave DESLIGADA: SOLTA_CANCELAMENTO; X livre.
        const p = await emitido(a, c);
        await assinado(a, c, operar, p);
        const rp = (await liberar(a, c, operar, p) as { reservaId: string }).reservaId;
        const crm = carregar<typeof import("../../oportunidades/service.ts")>("lib/oportunidades/service.ts");
        await a.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, 'FESTA_CORRIGIR', $3::uuid, 'Gestão sintética F4a')`,
          [c.empresa, c.nativo.representante.membershipId, c.usuario]);
        const tenant = { empresaComprovada: c.empresa, membershipId: c.nativo.representante.membershipId, usuarioId: c.nativo.representante.usuarioId, papelAtual: "REPRESENTANTE_AUTORIZADO" };
        await comChave(null, () => confirmado(a, async () => {
          await a.query("SELECT id FROM empresas WHERE id = $1::uuid FOR UPDATE", [c.empresa]);
          await crm.recusarPedido(executor(a), tenant as never, p.fechamento, { motivo: "Preço" } as never);
        }));
        assert.deepEqual((await linhas(a, p.contrato)).map((r) => [r.id, r.encerramento]), [[rp, "SOLTA_CANCELAMENTO"]]);
        assert.deepEqual(await ocupa(a, p), []);
      } finally { volta(); }
    })();
  });


test("F4a f4a-r3b nº 12: unidade habilitada com salão (POR_SALAO por unidade): OTP e papel convertem; salão inativo recusa; troca só da unidade antes da prova; aceite da V2 com a chave desligada",
  { skip: !opt(), timeout: 900_000 }, async (t) => {
    if (!(await no146())) return t.skip("rodada do modelo 151: só o teste da tabela ausente");
    await f4a(MODELO_146, async ({ a, c, operar, adm }) => {
      const papel = carregar<typeof import("../services/assinatura-papel-cliente.service.ts")>("lib/contratos/services/assinatura-papel-cliente.service.ts");
      const repo = carregar<Repo>("lib/contratos/repositories/contrato.repository.ts");
      const { salaoDoSnapshot } = carregar<typeof import("../repositories/models.ts")>("lib/contratos/repositories/models.ts");
      const volta = chave("on");
      try {
        const { unidade, salao } = await unidadeHabilitada(a, c, true);
        const destinoDa = async (v: string) => { const rec = (await repo.buscarVersaoPorId(v, executor(a)))!; return { salao: salaoDoSnapshot(rec.snapshot)?.id ?? null }; };
        const unidadeDa = async (id: string) => (await a.query<{ u: string | null }>("SELECT estabelecimento_id::text u FROM contrato_reservas_horario WHERE id = $1::uuid", [id])).rows[0].u;
        const hoje = (await a.query<{ d: string }>("SELECT (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date::text AS d")).rows[0].d;
        const provasPapel = async (v: string) => (await a.query<{ n: number }>("SELECT count(*)::int n FROM contrato_assinaturas_papel WHERE contrato_versao_id = $1::uuid", [v])).rows[0].n;

        // OTP: V1 documenta unidade e salão; a reserva leva os dois; o aceite converte e a festa ocupa.
        const o = await emitidoNaUnidade(a, c, unidade);
        assert.equal((await destinoDa(o.v1)).salao, salao, "a V1 documenta o salão da unidade");
        await assinado(a, c, operar, o);
        const ro = (await liberar(a, c, operar, o) as { reservaId: string }).reservaId;
        assert.deepEqual((await linhas(a, o.contrato)).map((x) => [x.id, x.salao, x.encerramento]), [[ro, salao, null]]);
        assert.equal(await unidadeDa(ro), unidade);
        await confirmado(a, async () => { await assinarComoCliente(o.contrato, o.cpf); await validarAgora(a); });
        assert.deepEqual((await linhas(a, o.contrato)).map((x) => x.encerramento), ["CONVERTIDA"]);
        assert.ok(!(await ocupa(a, o)).includes("RESERVA_CONTRATO") && (await ocupa(a, o)).length > 0, "OTP: a festa na unidade ocupa");

        // Papel: idem.
        const p = await emitidoNaUnidade(a, c, unidade);
        await assinado(a, c, operar, p);
        const rp = (await liberar(a, c, operar, p) as { reservaId: string }).reservaId;
        assert.equal(await unidadeDa(rp), unidade);
        await confirmado(a, async () => {
          await papel.registrarAssinaturaPapelCliente(p.v1, { chaveIdempotencia: randomUUID(), dataDeclarada: hoje }, null, c.nativo.tokenRepresentante, ctx(), c.empresa);
          await validarAgora(a);
        });
        assert.deepEqual((await linhas(a, p.contrato)).map((x) => x.encerramento), ["CONVERTIDA"]);
        assert.ok(!(await ocupa(a, p)).includes("RESERVA_CONTRATO") && (await ocupa(a, p)).length > 0, "papel: a festa na unidade ocupa");

        // Salão inativo depois da emissão: a liberação recusa (409), nada gravado.
        // Unidade e salão próprios: a guarda 098 não desativa salão com festa de hoje em diante (as do OTP e do papel ocupam).
        const iu = await unidadeHabilitada(a, c, true);
        const s = await emitidoNaUnidade(a, c, iu.unidade);
        await assinado(a, c, operar, s);
        await comConfig(a, c, () => a.query("UPDATE agenda_saloes SET ativo = false WHERE id = $1::uuid", [iu.salao]));
        try {
          const erro = await falha(liberar(a, c, operar, s), 409);
          console.log(`SALAO_INATIVO ${(erro as { code?: string }).code}: ${erro.message}`);
          assert.equal((await edicao(a, s.v1)).estado, "ASSINADA_KIDMAIS");
          assert.deepEqual(await linhas(a, s.contrato), []);
        } finally { await comConfig(a, c, () => a.query("UPDATE agenda_saloes SET ativo = true WHERE id = $1::uuid", [iu.salao])); }

        // Troca SÓ da unidade depois da liberação: o banco recusa (062, a unidade da contratação não muda); a reserva fica
        // aberta e o aceite segue no destino reservado. O ramo "unidade divergente no aceite" não é alcançável pelos dados.
        const outra = await unidadeHabilitada(a, c, false);
        const w = await emitidoNaUnidade(a, c, unidade);
        await assinado(a, c, operar, w);
        const rw = (await liberar(a, c, operar, w) as { reservaId: string }).reservaId;
        await assert.rejects(comConfig(a, c, () => a.query("UPDATE fechamentos SET estabelecimento_id = $2::uuid WHERE id = $1::uuid", [w.fechamento, outra.unidade])),
          (e: { code?: string; message?: string }) => e.code === "23514" && /062: a unidade da contratação não muda/.test(String(e.message)));
        assert.deepEqual((await linhas(a, w.contrato)).map((x) => [x.id, x.encerramento]), [[rw, null]]);
        await confirmado(a, async () => { await assinarComoCliente(w.contrato, w.cpf); await validarAgora(a); });
        assert.deepEqual((await linhas(a, w.contrato)).map((x) => [x.id, x.encerramento]), [[rw, "CONVERTIDA"]]);

        // Aceite da V2 pela entrada real com a chave DESLIGADA: R da V1 (unidade e salão) no mesmo destino -> CONVERTIDA.
        const v = await emitidoNaUnidade(a, c, unidade);
        await assinado(a, c, operar, v);
        const rv = (await liberar(a, c, operar, v) as { reservaId: string }).reservaId;
        const v2 = await comChave(null, async () => {
          const e2 = await propostaV2(a, c, operar, adm, v, { convidados: 31 });
          await assinado(a, c, operar, e2);
          await liberar(a, c, operar, e2);
          await confirmado(a, async () => { await assinarComoCliente(v.contrato, v.cpf); await validarAgora(a); });
          return e2;
        });
        assert.equal((await a.query<{ x: string }>("SELECT versao_vigente_id::text x FROM contrato_fluxos WHERE contrato_id = $1::uuid", [v.contrato])).rows[0].x, v2.v1);
        assert.deepEqual((await linhas(a, v.contrato)).map((x) => [x.id, x.versao, x.encerramento]), [[rv, v.v1, "CONVERTIDA"]]);
        assert.ok(!(await ocupa(a, v)).includes("RESERVA_CONTRATO") && (await ocupa(a, v)).length > 0);

        // ... e em OUTRO destino (Y): R da V1 vira SOLTA_DESTINO_DIFERENTE, X livre e a festa em Y.
        const z = await emitidoNaUnidade(a, c, unidade);
        await assinado(a, c, operar, z);
        const rz = (await liberar(a, c, operar, z) as { reservaId: string }).reservaId;
        const y = dia(proximoDia++);
        await comChave(null, async () => {
          const e2 = await propostaV2(a, c, operar, adm, z, { data: y });
          await assinado(a, c, operar, e2);
          await liberar(a, c, operar, e2);
          await confirmado(a, async () => { await assinarComoCliente(z.contrato, z.cpf); await validarAgora(a); });
        });
        assert.deepEqual((await linhas(a, z.contrato)).map((x) => [x.id, x.encerramento]), [[rz, "SOLTA_DESTINO_DIFERENTE"]]);
        assert.deepEqual(await ocupa(a, z), [], "X livre");
        assert.equal((await a.query<{ d: string }>("SELECT data_evento::text d FROM fechamentos WHERE id = $1::uuid", [z.fechamento])).rows[0].d, y);
        assert.ok((await ocupa(a, { ...z, data: y })).length > 0, "a festa ocupa Y");
        assert.equal(await provasPapel(z.v1), 0);
      } finally { volta(); }
    })();
  });


test("F4a f4a-r3b nº 9: gabaritos da classificação (casos 1, 2, 3, 4, 6 e 7 com V2), renovar e Reservar horário pelo núcleo, composta E2/E3 e com proposta (X e X→Y), aceite OTP (A2) e com a festa movida (A1), revisão operacional",
  { skip: !opt(), timeout: 900_000 }, async (t) => {
    if (!(await no146())) return t.skip("rodada do modelo 151: só o teste da tabela ausente");
    await f4a(MODELO_146, async ({ a, c, operar, adm }) => {
      const nucleo = carregar<Liberacao>("lib/contratos/reservas/liberacao.ts");
      const enc = carregar<Encerrar>("lib/contratos/reservas/encerrar.ts");
      const publico = carregar<typeof import("../services/contrato-publico.service.ts")>("lib/contratos/services/contrato-publico.service.ts");
      const identidade = carregar<{ criarIdentityServiceComAmbiente: (s: (x: { codigo: string }) => Promise<void>) => { confirmarCodigo: (i: { validacaoId: string; codigo: string }) => Promise<{ provaToken: string }> } }>("lib/identidade/services/index.ts");
      const G = "G:S", C = "C:S";
      const D = (x: string) => `D(${x}):X`;
      /** Troca a data da foto de referência (B medido em outro contrato) pela do contrato observado. */
      const em = (xs: string[], de: Record<string, string>) => xs.map((s) => Object.entries(de).reduce((acc, [velha, nova]) => acc.replace(`D(${velha})`, `D(${nova})`), s)).sort();
      const limpo = (rotulo: string, xs: string[] | undefined) => assert.ok(xs && !xs.some((s) => s.startsWith("?")), `${rotulo}: sem advisory desconhecida: ${xs}`);
      const observarErro = (e: Emitido, datas: string[], corpo: () => Promise<unknown>, gancho?: (sql: string) => boolean) =>
        observar(a, c.empresa, datas, corpo, gancho).then(() => { throw new Error("deveria ter sido recusado"); }, (erro: { fases: Fases; httpStatus?: number; message?: string }) => erro);
      const volta = chave("on");
      try {
        // ---- B (liberação de hoje com a chave desligada): V1, V2 em X e V2 de X para Y ----
        const b1 = await emitido(a, c);
        await assinado(a, c, operar, b1);
        const B = (await comChave(null, () => observar(a, c.empresa, [b1.data], () => liberar(a, c, operar, b1)))).fases.F3!;
        limpo("B", B); gabarito("B", { F1: undefined, F2: undefined, F3: B, RECUSA: undefined, PROVA: undefined });
        // f4a-r3c (achado 2): B exato antes de servir de base às comparações com a chave ligada.
        assert.deepEqual(B, [G], "B = {G} exato");
        const v2b = async (destino: { data?: string }) => {
          const e = await emitido(a, c);
          await assinado(a, c, operar, e);
          await comChave(null, () => liberar(a, c, operar, e));
          const e2 = await propostaV2(a, c, operar, adm, e, { convidados: 31, ...destino });
          await assinado(a, c, operar, e2);
          const f = (await comChave(null, () => observar(a, c.empresa, [e.data, ...(destino.data ? [destino.data] : [])], () => liberar(a, c, operar, e2)))).fases;
          return { e, f: f.F3! };
        };
        const BX = await v2b({});
        const yB = dia(proximoDia++);
        const BY = await v2b({ data: yB });
        limpo("BX", BX.f); limpo("BY", BY.f);
        console.log(`GABARITO BX ${JSON.stringify(BX.f)} BY ${JSON.stringify(BY.f)} (X=${BY.e.data}, Y=${yB})`);
        assert.deepEqual(BX.f, [G], "BX = {G} exato");
        assert.deepEqual(BY.f, [G], "BY = {G} exato");

        // ---- Caso 3: sem proposta, documento em outra data: F1 e RECUSA = B ∪ {G, C} (nenhuma data). ----
        const x3 = await emitido(a, c);
        await assinado(a, c, operar, x3);
        const y3 = dia(proximoDia++);
        await comConfig(a, c, () => a.query("UPDATE fechamentos SET data_evento = $2::date WHERE id = $1::uuid", [x3.fechamento, y3]));
        const r3 = await observarErro(x3, [x3.data, y3], () => liberar(a, c, operar, x3));
        gabarito("caso3", r3.fases);
        assert.equal(r3.httpStatus, 409);
        assert.deepEqual(r3.fases.F1, uniao(em(B, { [b1.data]: x3.data }), [G, C]), "caso 3 F1");
        assert.deepEqual(r3.fases.RECUSA, uniao(em(B, { [b1.data]: x3.data }), [G, C]), "caso 3 RECUSA");

        // ---- Caso 1: sinal válido em outro horário: RECUSA = B ∪ {G, C}. ----
        const x1 = await emitido(a, c);
        await assinado(a, c, operar, x1);
        await sinal(a, c, x1, "14:00", "18:00", "clock_timestamp() + interval '1 day'");
        const r1 = await observarErro(x1, [x1.data], () => liberar(a, c, operar, x1));
        gabarito("caso1", r1.fases);
        assert.deepEqual(r1.fases.RECUSA, uniao(em(B, { [b1.data]: x1.data }), [G, C]), "caso 1 RECUSA");

        // ---- Caso 2: V2 em X com a base mudada: RECUSA = BX ∪ {G, C}. ----
        const x2 = await emitido(a, c);
        await assinado(a, c, operar, x2);
        await liberar(a, c, operar, x2);
        const x22 = await propostaV2(a, c, operar, adm, x2, { convidados: 31 });
        await assinado(a, c, operar, x22);
        await comConfig(a, c, () => a.query("UPDATE fechamentos SET convidados = 34, convidados_faturados = 34 WHERE id = $1::uuid", [x2.fechamento]));
        const r2 = await observarErro(x22, [x2.data], () => liberar(a, c, operar, x22));
        gabarito("caso2", r2.fases);
        assert.deepEqual(r2.fases.RECUSA, uniao(em(BX.f, { [BX.e.data]: x2.data }), [G, C]), "caso 2 RECUSA");

        // ---- Caso 7 com V2 em X e R: F1 = BX ∪ {G, C}; F2 e F3 = BX ∪ {G, C, D(X)}. ----
        const x7 = await emitido(a, c);
        await assinado(a, c, operar, x7);
        await liberar(a, c, operar, x7);
        const x72 = await propostaV2(a, c, operar, adm, x7, { convidados: 31 });
        await assinado(a, c, operar, x72);
        const { fases: f7 } = await observar(a, c.empresa, [x7.data], () => liberar(a, c, operar, x72));
        gabarito("caso7-V2", f7);
        const bx7 = em(BX.f, { [BX.e.data]: x7.data });
        assert.deepEqual(f7.F1, uniao(bx7, [G, C]), "caso 7 V2 F1");
        assert.deepEqual(f7.F2, uniao(bx7, [G, C, D(x7.data)]), "caso 7 V2 F2");
        assert.deepEqual(f7.F3, uniao(bx7, [G, C, D(x7.data)]), "caso 7 V2 F3");

        // ---- Caso 4 com R (V2 de X para Y): F3 = BY ∪ {G, C}, sem D(X) da F4. ----
        const x4 = await emitido(a, c);
        await assinado(a, c, operar, x4);
        await liberar(a, c, operar, x4);
        const y4 = dia(proximoDia++);
        const x42 = await propostaV2(a, c, operar, adm, x4, { data: y4 });
        await assinado(a, c, operar, x42);
        const { fases: f4 } = await observar(a, c.empresa, [x4.data, y4], () => liberar(a, c, operar, x42));
        gabarito("caso4-V2", f4);
        const by4 = em(BY.f, { [BY.e.data]: x4.data, [yB]: y4 });
        assert.deepEqual(f4.F1, uniao(by4, [G, C]), "caso 4 F1");
        assert.deepEqual(f4.F3, uniao(by4, [G, C]), "caso 4 F3");
        assert.deepEqual((await linhas(a, x4.contrato)).map((l) => l.encerramento), ["TROCA_DE_DATA"]);

        // ---- Caso 6: R aberta em outra data (gravada direto, como uma liberação antiga), d = X: sem reserva, TROCA_DE_DATA. ----
        const x6 = await emitido(a, c);
        await assinado(a, c, operar, x6);
        const y6 = dia(proximoDia++);
        const cli6 = (await a.query<{ c: string }>("SELECT cliente_id::text c FROM fechamentos WHERE id = $1::uuid", [x6.fechamento])).rows[0].c;
        const r6 = (await comConfig(a, c, () => a.query<{ id: string }>(`INSERT INTO contrato_reservas_horario (empresa_id, fechamento_id, cliente_id, contrato_id, contrato_versao_id, data_evento, horario_inicio, horario_fim,
            estabelecimento_id, configuracao_agenda_id, salao_id, reservada_em, valida_ate, autor_id)
          VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::date, '10:00', '22:00', NULL, $7::uuid, NULL, now(), now() + interval '3 days', $8::uuid) RETURNING id::text`,
          [c.empresa, x6.fechamento, cli6, x6.contrato, x6.v1, y6, c.nativo.turno, c.usuario]))).rows[0].id;
        const { r: l6, fases: f6 } = await observar(a, c.empresa, [x6.data, y6], () => liberar(a, c, operar, x6));
        gabarito("caso6", f6);
        assert.equal(l6.reservaId, undefined);
        assert.deepEqual((await linhas(a, x6.contrato)).map((l) => [l.id, l.encerramento]), [[r6, "TROCA_DE_DATA"]]);
        assert.deepEqual(f6.F1, [C, G].sort(), "caso 6 F1");
        assert.deepEqual(f6.F3, uniao(em(B, { [b1.data]: x6.data }), [G, C]), "caso 6 F3 = B ∪ {G, C}: sem D(X) nem D(R)");

        // ---- Renovar e "Reservar horário" pelo núcleo: F1 = {G, C}; F2 e F3 = {G, C, D(X)} (exatos). ----
        const n = await emitido(a, c);
        await assinado(a, c, operar, n);
        const rn = (await liberar(a, c, operar, n) as { reservaId: string }).reservaId;
        const { fases: fr } = await observar(a, c.empresa, [n.data], () => noNucleo(a, c, n, (tx, v) => nucleo.renovarReservaNoTx(tx, v, { reservaId: rn, versaoId: n.v1 }, c.usuario)));
        gabarito("renovar", fr);
        assert.deepEqual(fr.F1, [C, G].sort(), "renovar F1");
        assert.deepEqual(fr.F2, [C, G, D(n.data)].sort(), "renovar F2");
        assert.deepEqual(fr.F3, [C, G, D(n.data)].sort(), "renovar F3");
        const aberta = (await linhas(a, n.contrato)).find((l) => l.encerramento === null)!.id;
        await noNucleo(a, c, n, (tx) => enc.soltarReservaPeloOperador(tx, n.contrato, { reservaId: aberta, versaoId: n.v1 }, c.usuario));
        const { fases: fm } = await observar(a, c.empresa, [n.data], () => noNucleo(a, c, n, (tx, v) => nucleo.reservarHorarioNoTx(tx, v, { ultimaReservaId: aberta, chave: "00000000-0000-4000-8000-000000000009" }, c.usuario)));
        gabarito("reservar", fm);
        assert.deepEqual(fm.F1, [C, G].sort(), "reservar F1");
        assert.deepEqual(fm.F2, [C, G, D(n.data)].sort(), "reservar F2");
        assert.deepEqual(fm.F3, [C, G, D(n.data)].sort(), "reservar F3");

        // ---- Composta nativa: B' (chave desligada), E2 (sem controle, 503), E3 (suspensa) e E4 com proposta (X e X→Y). ----
        const cb = await emitido(a, c);
        // f4a-r3c (achado 2): o documento é preparado ANTES do observador (gerar_pdf e revisar não entram na medida de B').
        const docB = await revisado(a, c, operar, cb);
        const Bc = (await comChave(null, async () => observar(a, c.empresa, [cb.data], () => composta(a, c, operar, cb, docB)))).fases.F3!;
        gabarito("B'", { F1: undefined, F2: undefined, F3: Bc, RECUSA: undefined, PROVA: undefined });
        assert.deepEqual(Bc, [D(cb.data), G].sort(), "B' = {G, D(X)} exato");
        const ce2 = await emitido(a, c);
        const doc2 = await revisado(a, c, operar, ce2);
        await a.query("DELETE FROM contrato_reservas_controle");
        let rE2: { fases: Fases; httpStatus?: number };
        try { rE2 = await observarErro(ce2, [ce2.data], () => composta(a, c, operar, ce2, doc2)); }
        finally { await a.query("INSERT INTO contrato_reservas_controle (id) VALUES (true)"); }
        gabarito("composta-E2", rE2.fases);
        assert.equal(rE2.httpStatus, 503);
        assert.deepEqual(rE2.fases.RECUSA, [C, G].sort(), "composta E2: {G, C}, nenhuma data");
        assert.deepEqual(await assinaturasDe(a, ce2.v1), [], "E2 sem assinatura");
        const ce3 = await emitido(a, c);
        const doc3 = await revisado(a, c, operar, ce3);
        await a.query("UPDATE contrato_reservas_controle SET criacao_suspensa_em = clock_timestamp() WHERE id");
        let fE3: Fases;
        try { fE3 = (await observar(a, c.empresa, [ce3.data], () => composta(a, c, operar, ce3, doc3))).fases; }
        finally { await a.query("UPDATE contrato_reservas_controle SET criacao_suspensa_em = NULL WHERE id"); }
        gabarito("composta-E3", fE3);
        assert.deepEqual(fE3.F1, [C, G].sort(), "composta E3 F1");
        assert.deepEqual(fE3.F3, uniao(em(Bc, { [cb.data]: ce3.data }), [G, C]), "composta E3 F3 = B' ∪ {G, C}");
        assert.deepEqual(await linhas(a, ce3.contrato), []);
        // Proposta: V1 liberada com R; a V2 (em X ou em Y) vai pela composta. B'' medido na mesma forma com a chave desligada.
        const compostaV2 = async (destino: { data?: string }, comReserva: boolean, observarChave: "on" | null) => {
          const e = await emitido(a, c);
          await assinado(a, c, operar, e);
          await comChave(comReserva ? "on" : null, () => liberar(a, c, operar, e));
          const e2 = await propostaV2(a, c, operar, adm, e, { convidados: 31, ...destino });
          const doc = await revisado(a, c, operar, e2);
          const r = await comChave(observarChave, () => observar(a, c.empresa, [e.data, ...(destino.data ? [destino.data] : [])], () => composta(a, c, operar, e2, doc)));
          return { e, ...r };
        };
        const cbX = await compostaV2({}, false, null);
        const cX = await compostaV2({}, true, "on");
        gabarito("composta-V2-X B''", cbX.fases); gabarito("composta-V2-X", cX.fases);
        assert.deepEqual(cbX.fases.F3, [G], "B'' em X = {G} exato");
        assert.deepEqual(cX.fases.F1, [C, G].sort(), "composta V2 em X F1");
        assert.deepEqual(cX.fases.F3, uniao(em(cbX.fases.F3!, { [cbX.e.data]: cX.e.data }), [G, C, D(cX.e.data)]), "composta V2 em X F3");
        assert.deepEqual((await linhas(a, cX.e.contrato)).map((l) => l.encerramento), ["SUBSTITUIDA", null], "sucessão pela composta");
        const yb = dia(proximoDia++), yc = dia(proximoDia++);
        const cbY = await compostaV2({ data: yb }, false, null);
        const cY = await compostaV2({ data: yc }, true, "on");
        gabarito("composta-V2-Y B''", cbY.fases); gabarito("composta-V2-Y", cY.fases);
        assert.deepEqual(cbY.fases.F3, [G], "B'' de X para Y = {G} exato");
        assert.deepEqual(cY.fases.F3, uniao(em(cbY.fases.F3!, { [cbY.e.data]: cY.e.data, [yb]: yc }), [G, C]), "composta V2 X→Y F3: sem D(X) da F4");
        assert.deepEqual((await linhas(a, cY.e.contrato)).map((l) => l.encerramento), ["TROCA_DE_DATA"]);

        // ---- A2: aceite OTP com R aberta, observado pelo pool com ganchos: PROVA (antes do INSERT da prova) e F3 com uma única
        // data, D(X), e sem C. ----
        const aceitar = async (e: Emitido) => {
          let codigo = "";
          const emissor = async (x: { codigo: string }) => { codigo = x.codigo; };
          const acesso = await publico.consultarAcessoContrato({ contratoId: e.contrato, cpf: e.cpf }) as { canais: Array<{ canal: string }> };
          const desafio = await publico.iniciarDesafioContrato({ contratoId: e.contrato, cpf: e.cpf, canal: acesso.canais[0].canal } as never, emissor as never) as { validacaoId: string; acessoToken: string };
          const prova = await identidade.criarIdentityServiceComAmbiente(emissor).confirmarCodigo({ validacaoId: desafio.validacaoId, codigo });
          const entrada = { contratoId: e.contrato, acessoToken: desafio.acessoToken, provaToken: prova.provaToken };
          const contexto = await publico.obterContextoContratoPublico(entrada) as { versao: { id: string; snapshotHash: string; documentoPdfHash: string } };
          return () => publico.assinarContratoPublico({ ...entrada, versaoId: contexto.versao.id, snapshotHash: contexto.versao.snapshotHash, documentoPdfHash: contexto.versao.documentoPdfHash } as never,
            (async () => { throw new Error("nenhum OTP externo"); }) as never, { requestId: randomUUID() });
        };
        const prova = (sql: string) => sql.startsWith("INSERT INTO contrato_assinaturas(contrato_versao_id");
        const a2 = await emitido(a, c);
        await assinado(a, c, operar, a2);
        await liberar(a, c, operar, a2);
        const assinar2 = await aceitar(a2);
        const { fases: fa2 } = await observar(a, c.empresa, [a2.data], assinar2, prova);
        gabarito("A2", fa2);
        // f4a-r3c (achado 1): PROVA e F3 exatos = {G, D(X)}; sem C, sem outra data.
        assert.deepEqual(fa2.PROVA, [D(a2.data), G].sort(), "A2 PROVA = {G, D(X)} exato");
        assert.deepEqual(fa2.F3, [D(a2.data), G].sort(), "A2 F3 = {G, D(X)} exato");
        assert.deepEqual((await linhas(a, a2.contrato)).map((l) => l.encerramento), ["CONVERTIDA"]);

        // ---- A1: aceite com a festa movida depois da liberação: RECUSA sem C e sem D da data reservada. ----
        const a1 = await emitido(a, c);
        await assinado(a, c, operar, a1);
        await liberar(a, c, operar, a1);
        const assinar1 = await aceitar(a1);
        const y1 = dia(proximoDia++);
        await comConfig(a, c, () => a.query("UPDATE fechamentos SET data_evento = $2::date WHERE id = $1::uuid", [a1.fechamento, y1]));
        // f4a-r3c (achado 1): o mesmo gancho da prova do A2; RECUSA exata = {G} e nenhuma foto de PROVA.
        const ra1 = await observarErro(a1, [a1.data, y1], assinar1, prova);
        gabarito("A1", ra1.fases);
        assert.equal(ra1.httpStatus, 409);
        assert.deepEqual(ra1.fases.RECUSA, [G], "A1 RECUSA = {G} exato (sem C, sem D(X) nem D(Y))");
        assert.equal(ra1.fases.PROVA, undefined, "A1 recusado antes do INSERT da prova");

        // ---- Revisão operacional pela composta: travas e hold_destino iguais com a chave ligada e desligada. ----
        const revisaoOperacional = async (valor: "on" | null) => {
          const e = await emitido(a, c);
          await assinado(a, c, operar, e);
          await liberar(a, c, operar, e);
          await confirmado(a, async () => { await assinarComoCliente(e.contrato, e.cpf); await validarAgora(a); });
          await comConfig(a, c, async () => undefined);
          await operar(e.v1, { acao: "nova_versao", tipo: "NOVA_VERSAO", motivo: "Revisão operacional F4a", chaveCriacao: randomUUID() }, c.token, ctx(), c.empresa);
          const v2 = (await a.query<{ p: string }>("SELECT versao_em_preparacao_id::text p FROM contrato_fluxos WHERE contrato_id = $1::uuid", [e.contrato])).rows[0].p;
          const e2 = { ...e, v1: v2 };
          const doc = await revisado(a, c, operar, e2);
          const { fases } = await comChave(valor, () => observar(a, c.empresa, [e.data], () => composta(a, c, operar, e2, doc)));
          const hold = (await a.query<{ h: boolean }>("SELECT hold_destino_adquirido_em IS NOT NULL h FROM fechamento_revisoes WHERE contrato_versao_id = $1::uuid", [v2])).rows.map((x) => x.h);
          return { e, fases, hold, linhas: await linhas(a, e.contrato) };
        };
        const roOff = await revisaoOperacional(null);
        const roOn = await revisaoOperacional("on");
        gabarito("revisao-operacional-off", roOff.fases); gabarito("revisao-operacional-on", roOn.fases);
        assert.deepEqual(roOn.fases.F3, em(roOff.fases.F3!, { [roOff.e.data]: roOn.e.data }), "revisão operacional: mesmas travas com a chave ligada");
        assert.equal(roOn.fases.F1, undefined, "revisão operacional não lê o controle");
        assert.deepEqual(roOn.hold, roOff.hold, `hold_destino igual: ${JSON.stringify([roOff.hold, roOn.hold])}`);
        assert.deepEqual(roOn.linhas.map((l) => l.encerramento), ["CONVERTIDA"], "nenhuma reserva nova na revisão operacional");
      } finally { volta(); }
    })();
  });


// ---- f4a-r3b nº 10: corridas da §11.C com conexões reais ---------------------------------------------------------------
const esperando = async (o: Client, pid: number) => (await o.query<{ n: number }>("SELECT count(*)::int n FROM pg_locks WHERE pid = $1 AND NOT granted", [pid])).rows[0].n > 0;
const bloqueadores = async (o: Client, pid: number) => (await o.query<{ b: number[] }>("SELECT pg_blocking_pids($1) b", [pid])).rows[0].b;
/** Espera o serviço parar numa trava (ou terminar): "espera" | "terminou". */
async function esperaOuFim(o: Client, pid: number, servico: Promise<unknown>, msg: string) {
  let fim = false;
  servico.then(() => { fim = true; }, () => { fim = true; });
  await ate(o, async () => fim || (await esperando(o, pid)), `${msg}: nem esperou nem terminou`);
  return fim ? "terminou" as const : "espera" as const;
}
/** Pool cujas transações saem, em ordem, das conexões de `fila` (depois, `a`). */
/** Registro do caminho de falha de uma corrida: barreiras a soltar, transação a desfazer e operações iniciadas. */
/**
 * r4 (Astra P3): `naTransacao` registra a operação que roda DENTRO da transação a desfazer (por ex. o bloqueio ou a revogação
 * em `u` que espera a liberação parada). Na falha ela termina antes do ROLLBACK: um ROLLBACK enfileirado antes dela deixaria as
 * consultas seguintes da operação rodarem em autocommit, depois do rollback.
 */
type Falha = { soltar: (s: () => void) => void; desfazer: (c: Client) => void; esperar: <P>(p: Promise<P>) => Promise<P>; naTransacao: <P>(p: Promise<P>) => Promise<P> };
async function comFila<T>(a: Client, fila: Client[], corpo: (f: Falha) => Promise<T>) {
  const g = globalThis as { __kidmaisPgPool?: { query: unknown; connect: () => Promise<unknown> } };
  const original = g.__kidmaisPgPool!;
  const barreiras: Array<() => void> = [];
  const transacoes: Client[] = [];
  const iniciadas: Array<Promise<unknown>> = [];
  const dentro: Array<Promise<unknown>> = [];
  const f: Falha = { soltar: (x) => { barreiras.push(x); }, desfazer: (c) => { transacoes.push(c); }, esperar: (p) => { iniciadas.push(p); return p; },
    naTransacao: (p) => { dentro.push(p); iniciadas.push(p); return p; } };
  g.__kidmaisPgPool = { query: original.query, connect: async () => { const cl = fila.shift() ?? a; return { query: (sql: string, v?: unknown[]) => cl.query(sql, v), release() {} }; } };
  try { return await corpo(f); } catch (erro) {
    // 21.47 P3: no caminho de falha, solta as barreiras, desfaz a transação que segura o recurso e espera TODAS as operações
    // iniciadas antes de devolver o pool (r1, Astra P3: sem prazo que devolva o pool com uma delas em curso; o teto é o
    // timeout do próprio teste). Erros da limpeza não escondem o erro original, que sobe.
    for (const x of barreiras) x();
    await Promise.allSettled(dentro);
    for (const c of transacoes) await c.query("ROLLBACK").catch(() => undefined);
    await Promise.allSettled(iniciadas);
    throw erro;
  } finally { g.__kidmaisPgPool = original; }
}
/**
 * f4a-r3c (achado 5): a espera é na linha de `empresas` (como no teste 11.C): o pid espera um transactionid e já tem a trava
 * de tupla de `empresas` concedida.
 */
async function esperaNaEmpresa(o: Client, pid: number) {
  const r = (await o.query<{ x: number; t: number }>(`SELECT
      (SELECT count(*)::int FROM pg_locks WHERE pid = $1 AND NOT granted AND locktype = 'transactionid') x,
      (SELECT count(*)::int FROM pg_locks WHERE pid = $1 AND granted AND locktype = 'tuple' AND relation = 'public.empresas'::regclass) t`, [pid])).rows[0];
  return r.x === 1 && r.t === 1;
}
/** Cada contrato do teste usa um dia só dele (proximoDia), então o dia identifica o bloqueio da corrida. */
const bloqueiosNoDia = async (a: Client, data: string) =>
  (await a.query<{ n: number }>("SELECT count(*)::int n FROM bloqueios_agenda WHERE data = $1::date", [data])).rows[0].n;
const habilitada = async (a: Client, unidade: string) =>
  (await a.query<{ n: number }>("SELECT count(*)::int n FROM agenda_062_unidades_habilitacao WHERE estabelecimento_id = $1::uuid AND revogada_em IS NULL", [unidade])).rows[0].n === 1;
const resolvido = async <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: { httpStatus?: number; code?: string; message?: string }) => ({ ok: false as const, e }));

test("F4a f4a-r3b nº 10: corridas reais (bloqueio, revogar unidade, outra empresa em Y, composta segurada em pacote/tabela/unidade/recebimento sem D(X), prazo do sinal relido depois da espera)",
  { skip: !opt(), timeout: 900_000 }, async (t) => {
    if (!(await no146())) return t.skip("rodada do modelo 151: só o teste da tabela ausente");
    await f4a(MODELO_146, async ({ a, abrir, c, operar }) => {
      const disp = carregar<typeof import("../../disponibilidade/repositories/disponibilidade.repository.ts")>("lib/disponibilidade/repositories/disponibilidade.repository.ts");
      const unid = carregar<typeof import("../../disponibilidade/unidades-agenda.ts")>("lib/disponibilidade/unidades-agenda.ts");
      const volta = chave("on");
      const GS = "G:S", CS = "C:S";
      const [u, s1, s2] = [await abrir(), await abrir(), await abrir()];
      const pu = pidDe(u), p1 = pidDe(s1);
      const abertas = async (e: Emitido) => (await linhas(a, e.contrato)).filter((l) => l.encerramento === null).length;
      try {
        // ---- Bloqueio primeiro: a liberação espera D(X) atrás do bloqueio e, depois, recusa sem reserva. ----
        const b1 = await emitido(a, c);
        await assinado(a, c, operar, b1);
        // Rota real (app/api/admin/disponibilidade): transação do tenant com a empresa FOR UPDATE, depois G (JA_TRAVADA).
        const rotaBloqueio = async () => { await u.query("SELECT id FROM empresas WHERE id = $1::uuid FOR UPDATE", [c.empresa]);
          await travarConfiguracaoAgenda(executor(u), c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" }); };
        await u.query("BEGIN");
        await rotaBloqueio();
        await disp.criarBloqueioAgenda({ data: b1.data, diaInteiro: true, motivo: "Corrida F4a", usuarioId: c.usuario, empresaId: c.empresa } as never, executor(u));
        const lib1 = await comFila(a, [s1], async (f) => {
          f.desfazer(u);
          const p = f.esperar(resolvido(liberar(a, c, operar, b1)));
          assert.equal(await esperaOuFim(u, p1, p, "bloqueio → liberação"), "espera");
          assert.deepEqual(await bloqueadores(u, p1), [pu], "bloqueador = o bloqueio");
          assert.ok(await esperaNaEmpresa(u, p1), "a liberação espera na linha de empresas");
          assert.equal(await advisory(u, p1, chaveData(b1.data)), false, "sem D(X) na espera");
          await u.query("COMMIT");
          return p;
        });
        console.log(`CORRIDA bloqueio→liberação ${JSON.stringify(lib1.ok ? lib1.v : { http: lib1.e.httpStatus, msg: lib1.e.message })}`);
        // f4a-r3c (achado 5): desfecho exato e estado gravado.
        assert.equal(lib1.ok, false, "liberação depois do bloqueio de dia inteiro recusa");
        assert.equal(!lib1.ok && lib1.e.httpStatus, 409);
        assert.match(String(!lib1.ok && lib1.e.message), /está ocupado/);
        assert.equal(await abertas(b1), 0);
        assert.equal(await bloqueiosNoDia(a, b1.data), 1, "o bloqueio ficou gravado");

        // ---- Liberação primeiro (parada depois de gravar R, com D(X)): o bloqueio espera D(X) atrás dela. ----
        const b2 = await emitido(a, c);
        await assinado(a, c, operar, b2);
        const pl = pausavel(s2, (sql) => /^\s*INSERT INTO\s+(public\.)?contrato_reservas_horario/i.test(sql));
        const [lib2, bloq2] = await comFila(a, [pl.cliente], async (f) => {
          f.soltar(pl.soltar); f.desfazer(u);
          // f4a-r3c P3: a chegada recebe a promessa ORIGINAL (a rejeição sobe com o erro dela); as barreiras soltam no finally.
          const bruta = liberar(a, c, operar, b2);
          const p = f.esperar(resolvido(bruta));
          let bloq: ReturnType<typeof resolvido<unknown>> | undefined;
          try {
            await chegada(pl.parada, bruta, "liberação → bloqueio");
            assert.ok(await advisory(u, pidDe(s2), chaveData(b2.data)), "a liberação parada tem D(X)");
            await u.query("BEGIN");
            bloq = f.naTransacao(resolvido(rotaBloqueio().then(() => disp.criarBloqueioAgenda({ data: b2.data, diaInteiro: true, motivo: "Corrida F4a 2", usuarioId: c.usuario, empresaId: c.empresa } as never, executor(u)))));
            await ate(a, () => esperando(a, pu), "o bloqueio espera");
            assert.ok(await esperaNaEmpresa(a, pu), "o bloqueio espera na linha de empresas");
            assert.equal(await advisory(a, pu, chaveData(b2.data)), false, "o bloqueio não tem D(X) na espera");
            assert.deepEqual(await bloqueadores(a, pu), [pidDe(s2)], "bloqueador do bloqueio = a liberação");
          } finally { pl.soltar(); }
          const r = await p;
          const rb = await bloq!;
          await u.query(rb.ok ? "COMMIT" : "ROLLBACK");
          console.log(`CORRIDA liberação→bloqueio bloqueio=${JSON.stringify(rb.ok ? "criado" : { code: rb.e.code, msg: rb.e.message })}`);
          return [r, rb] as const;
        });
        assert.equal(lib2.ok, true, `liberação primeiro conclui: ${!lib2.ok && lib2.e.message}`);
        assert.equal(bloq2.ok, false, "o bloqueio depois da liberação é recusado");
        assert.equal(!bloq2.ok && bloq2.e.code, "23514");
        assert.match(String(!bloq2.ok && bloq2.e.message), /Bloqueio conflita com contratação vigente/);
        assert.equal(await abertas(b2), 1);
        assert.equal(await bloqueiosNoDia(a, b2.data), 0, "nenhum bloqueio gravado");

        // ---- Revogar unidade primeiro: a liberação na unidade espera a linha da empresa (FOR SHARE da revogação) sem D(X). ----
        const auditar = (async () => undefined) as never;
        const rep = c.nativo.representante as never;
        const { unidade: un1 } = await unidadeHabilitada(a, c, false);
        const r1 = await emitidoNaUnidade(a, c, un1);
        await assinado(a, c, operar, r1);
        await u.query("BEGIN");
        await unid.revogarUnidadeAgenda(executor(u), rep, un1, "Corrida F4a", ctx(), auditar);
        const libR1 = await comFila(a, [s1], async (f) => {
          f.desfazer(u);
          const p = f.esperar(resolvido(liberar(a, c, operar, r1)));
          assert.equal(await esperaOuFim(u, p1, p, "revogar → liberação"), "espera");
          assert.deepEqual(await bloqueadores(u, p1), [pu], "bloqueador = a revogação");
          assert.ok(await esperaNaEmpresa(u, p1), "a liberação espera na linha de empresas (FOR SHARE da revogação)");
          assert.equal(await advisory(u, p1, chaveData(r1.data)), false, "sem D(X) na espera");
          await u.query("COMMIT");
          return p;
        });
        console.log(`CORRIDA revogar→liberação ${JSON.stringify(libR1.ok ? libR1.v : { http: libR1.e.httpStatus, code: libR1.e.code, msg: libR1.e.message })}`);
        assert.equal(libR1.ok, false, "liberação depois da revogação recusa");
        assert.equal(!libR1.ok && libR1.e.httpStatus, 409);
        assert.match(String(!libR1.ok && libR1.e.message), /unidade desta festa não está habilitada/);
        assert.equal(await abertas(r1), 0);
        assert.equal(await habilitada(a, un1), false, "a revogação ficou gravada");

        // ---- Liberação primeiro na unidade: a revogação espera a linha da empresa atrás dela. ----
        const { unidade: un2 } = await unidadeHabilitada(a, c, false);
        const r2 = await emitidoNaUnidade(a, c, un2);
        await assinado(a, c, operar, r2);
        const pr = pausavel(s2, (sql) => /^\s*INSERT INTO\s+(public\.)?contrato_reservas_horario/i.test(sql));
        const [libR2, rev2] = await comFila(a, [pr.cliente], async (f) => {
          f.soltar(pr.soltar); f.desfazer(u);
          const bruta = liberar(a, c, operar, r2);
          const p = f.esperar(resolvido(bruta));
          let rv: ReturnType<typeof resolvido<unknown>> | undefined;
          try {
            await chegada(pr.parada, bruta, "liberação → revogar");
            await u.query("BEGIN");
            rv = f.naTransacao(resolvido(unid.revogarUnidadeAgenda(executor(u), rep, un2, "Corrida F4a 2", ctx(), auditar)));
            await ate(a, () => esperando(a, pu), "a revogação espera");
            assert.ok(await esperaNaEmpresa(a, pu), "a revogação espera na linha de empresas");
            assert.deepEqual(await bloqueadores(a, pu), [pidDe(s2)], "bloqueador da revogação = a liberação");
          } finally { pr.soltar(); }
          const r = await p;
          const x = await rv!;
          await u.query(x.ok ? "COMMIT" : "ROLLBACK");
          console.log(`CORRIDA liberação→revogar revogação=${JSON.stringify(x.ok ? "feita" : { code: x.e.code, msg: x.e.message })}`);
          return [r, x] as const;
        });
        assert.equal(libR2.ok, true, `liberação primeiro na unidade conclui: ${!libR2.ok && libR2.e.message}`);
        assert.equal(rev2.ok, true, `a revogação depois da liberação conclui: ${!rev2.ok && rev2.e.message}`);
        assert.equal(await abertas(r2), 1, "a reserva continua aberta");
        assert.equal(await habilitada(a, un2), false, "a revogação ficou gravada");

        // ---- Outra empresa progride em Y enquanto P espera D(X) atrás de h. ----
        const c2 = await base(a);
        const P = await emitido(a, c);
        await assinado(a, c, operar, P);
        const Q = await emitido(a, c2);
        await assinado(a, c2, operar, Q);
        await u.query("BEGIN");
        await u.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [chaveData(P.data)]);
        const [rP, rQ] = await comFila(a, [s1, s2], async (f) => {
          f.desfazer(u);
          const pP = f.esperar(resolvido(liberar(a, c, operar, P)));
          assert.equal(await esperaOuFim(u, p1, pP, "P em X"), "espera");
          assert.ok(await advisory(u, p1, chaveData(P.data), false), "P espera D(X)");
          const q = await resolvido(liberar(a, c2, operar, Q));
          assert.ok(await esperando(u, p1), "P ainda espera depois de Q concluir");
          await u.query("COMMIT");
          return [await pP, q];
        });
        assert.equal(rQ.ok, true, `Q (outra empresa, Y) conclui durante a espera de P: ${!rQ.ok && rQ.e.message}`);
        assert.equal(rP.ok, true, `P conclui depois: ${!rP.ok && rP.e.message}`);

        // ---- Composta segurada em pacote, tabela de preço, unidade e recebimento: nenhuma D(X) concedida durante a espera. ----
        const { unidade: un3 } = await unidadeHabilitada(a, c, false);
        const recursos: Array<[string, (e: Emitido) => Promise<unknown>]> = [
          ["pacotes", () => u.query("SELECT 1 FROM pacotes WHERE id = $1::uuid FOR UPDATE", [c.pacote])],
          ["tabelas_preco", () => u.query("SELECT 1 FROM tabelas_preco WHERE empresa_id = $1::uuid FOR UPDATE", [c.empresa])],
          // f4a-r3c (achado 4): FOR NO KEY UPDATE, a mesma trava da habilitação (travarUnidade), e não FOR UPDATE.
          ["estabelecimentos", () => u.query("SELECT 1 FROM estabelecimentos WHERE id = $1::uuid FOR NO KEY UPDATE", [un3])],
          ["pre_reserva_recebimentos", (e) => u.query("SELECT 1 FROM pre_reserva_recebimentos WHERE fechamento_id = $1::uuid FOR UPDATE", [e.fechamento])],
        ];
        for (const [nome, segurar] of recursos) {
          const e = await emitidoNaUnidade(a, c, un3);
          if (nome === "pre_reserva_recebimentos") {
            const h = (await a.query<{ i: string; f: string }>("SELECT to_char(horario_inicio, 'HH24:MI') i, to_char(horario_fim, 'HH24:MI') f FROM fechamentos WHERE id = $1::uuid", [e.fechamento])).rows[0];
            await sinal(a, c, e, h.i, h.f, "clock_timestamp() + interval '1 day'", e.data, un3);
          }
          const doc = await revisado(a, c, operar, e);
          await u.query("BEGIN");
          await segurar(e);
          // f4a-r3c (achado 4): a espera é obrigatória, com u como único bloqueador e o conjunto completo de advisory = {G, C};
          // depois, parada no INSERT da reserva, exatamente {G, C, D(X)}.
          const pc = pausavel(s1, (sql) => /^\s*INSERT INTO\s+(public\.)?contrato_reservas_horario/i.test(sql));
          const r = await comFila(a, [pc.cliente], async (f) => {
            f.soltar(pc.soltar); f.desfazer(u);
            const bruta = composta(a, c, operar, e, doc);
            const p = f.esperar(resolvido(bruta));
            try {
              const estado = await esperaOuFim(u, p1, bruta, `composta × ${nome}`);
              console.log(`CORRIDA composta×${nome} ${estado}`);
              assert.equal(estado, "espera", `composta × ${nome}: precisa esperar o recurso retido`);
              assert.deepEqual(await bloqueadores(u, p1), [pu], `composta × ${nome}: bloqueador = u`);
              assert.deepEqual(await travas(u, c.empresa, [e.data], p1), [CS, GS].sort(), `composta × ${nome}: advisory na espera = {G, C}`);
              await u.query("COMMIT");
              await chegada(pc.parada, bruta, `composta × ${nome}: INSERT da reserva`);
              assert.deepEqual(await travas(u, c.empresa, [e.data], p1), [CS, `D(${e.data}):X`, GS].sort(), `composta × ${nome}: no INSERT = {G, C, D(X)}`);
            } finally { pc.soltar(); }
            return p;
          });
          assert.equal(r.ok, true, `composta × ${nome} conclui: ${!r.ok && r.e.message}`);
          assert.equal(await abertas(e), 1, `composta × ${nome}: uma reserva aberta`);
        }

        // ---- Prazo do sinal relido depois da espera: válido ao chegar, vencido ao ganhar a linha → não é caso 1. ----
        const sx = await emitido(a, c);
        await assinado(a, c, operar, sx);
        await sinal(a, c, sx, "14:00", "18:00", "clock_timestamp() + interval '4 seconds'");
        await u.query("BEGIN");
        await u.query("SELECT 1 FROM pre_reserva_recebimentos WHERE fechamento_id = $1::uuid FOR UPDATE", [sx.fechamento]);
        const rs = await comFila(a, [s1], async (f) => {
          f.desfazer(u);
          const p = f.esperar(resolvido(liberar(a, c, operar, sx)));
          assert.equal(await esperaOuFim(u, p1, p, "sinal segurado"), "espera");
          assert.deepEqual(await bloqueadores(u, p1), [pu]);
          await ate(u, async () => (await u.query<{ v: boolean }>("SELECT garantia_ate < clock_timestamp() v FROM pre_reserva_recebimentos WHERE fechamento_id = $1::uuid", [sx.fechamento])).rows[0].v,
            "garantia vence", 15_000);
          await u.query("COMMIT");
          return p;
        });
        assert.equal(rs.ok, true, `sinal vencido na releitura não recusa: ${!rs.ok && rs.e.message}`);
        assert.equal(await abertas(sx), 1);
      } finally {
        volta();
        for (const x of [u, s1, s2]) await x.query("ROLLBACK").catch(() => undefined);
      }
    })();
  });

test("F4a 11.D: tabela ausente (modelo 151) com a chave ligada libera como hoje", { skip: !opt(), timeout: 600_000 },
  async (t) => {
    if (await no146()) return t.skip("rodada do modelo 146: a tabela existe");
    await f4a(MODELO_151, async ({ a, c, operar }) => {
      await comChave("on", async () => {
        const e = await emitido(a, c);
        await assinado(a, c, operar, e);
        const { r, fases } = await observar(a, c.empresa, [e.data], () => liberar(a, c, operar, e));
        assert.equal(r.liberado, true); assert.equal(r.reservaId, undefined);
        assert.ok(!(fases.F3 ?? []).some((x) => x.startsWith("C:") || x.startsWith("D(")), `sem C e sem data: ${fases.F3}`);
        assert.equal(fases.F1, undefined, "não lê o controle");
        await confirmado(a, async () => { await assinarComoCliente(e.contrato, e.cpf); await validarAgora(a); });
      });
    })();
  });

type LeituraTela = typeof import("./leitura-tela.ts");
/** F4b: prazo gravado direto (sem dormir), com o gatilho de gravação desligado só nesta transação, como no teste da 146. */
async function prazoDaReserva(a: Client, reservaId: string, expr: string) {
  await confirmado(a, async () => {
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await a.query("ALTER TABLE contrato_reservas_horario DISABLE TRIGGER kidmais146_reserva_gravar");
    await a.query(`UPDATE contrato_reservas_horario SET valida_ate = ${expr}, reservada_em = (${expr}) - interval '3 days' WHERE id = $1::uuid`, [reservaId]);
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await a.query("ALTER TABLE contrato_reservas_horario ENABLE TRIGGER kidmais146_reserva_gravar");
  });
}

test("F4b 21.5: frase do horário, lista, contagem de 24 h e prazo da cliente; Renovar, Soltar e Reservar horário pela ação do contrato",
  { skip: !opt(), timeout: 900_000 }, async (t) => {
    if (!(await no146())) return t.skip("rodada do modelo 151: só o teste da tabela ausente");
    await f4a(MODELO_146, async ({ a, c, operar, adm }) => {
      const lt = carregar<LeituraTela>("lib/contratos/reservas/leitura-tela.ts");
      const tx = executor(a);
      const volta = chave("on");
      try {
        const outra = await base(a);
        const e = await emitido(a, c);
        await assinado(a, c, operar, e);
        // Em preparação, com a chave ligada: ainda sem reserva e sem botões.
        const antes = await lt.horarioDoContrato(tx, e.contrato, c.empresa);
        assert.equal(antes?.tipo, "NAO_RESERVADO");
        assert.match(String(antes?.frase), /Fica reservado por 3 dias ao liberar/);
        assert.deepEqual(antes?.acoes, {});
        assert.equal(await lt.horarioDoContrato(tx, e.contrato, outra.empresa), null, "outra empresa não vê o contrato");

        const r = (await liberar(a, c, operar, e) as { reservaId: string }).reservaId;
        const h1 = await lt.horarioDoContrato(tx, e.contrato, c.empresa);
        assert.equal(h1?.tipo, "RESERVADO");
        assert.match(String(h1?.frase), /^Horário reservado para Cliente F4a até \d\d\/\d\d \d\d:\d\d$/);
        assert.equal(h1?.selo, null, "3 dias: sem selo de véspera");
        assert.deepEqual(h1?.acoes.renovar, { reservaId: r, versaoId: e.v1 });
        assert.equal(h1?.acoes.soltar?.reservaId, r);
        assert.equal(h1?.acoes.reservar, undefined);

        // Lista e ficha: só o contrato da empresa; outra empresa e id inexistente não aparecem.
        const lista = await lt.reservasDaLista(tx, c.empresa, [e.contrato, e.contrato, randomUUID()]);
        assert.deepEqual([...lista.keys()], [e.contrato]);
        assert.match(String(lista.get(e.contrato)?.texto), /^Horário reservado até \d\d\/\d\d \d\d:\d\d$/);
        assert.equal(lista.get(e.contrato)?.vencida, false);
        assert.equal((await lt.reservasDaLista(tx, outra.empresa, [e.contrato])).size, 0, "lista presa à empresa");
        assert.equal((await lt.reservasDaLista(tx, c.empresa, [])).size, 0);

        // Página da cliente: só a versão da reserva.
        const pc = await lt.prazosParaCliente(tx, e.contrato, e.v1);
        assert.ok(pc.reservaValidaAte);
        assert.equal(pc.sinalAte, null);
        assert.equal((await lt.prazosParaCliente(tx, e.contrato, randomUUID())).reservaValidaAte, null);

        // Contagem do início: fora das 24 h, dentro, e vencida.
        assert.equal(await lt.reservasQueVencemEm24h(tx, c.empresa), 0);
        await prazoDaReserva(a, r, "clock_timestamp() + interval '12 hours'");
        assert.equal(await lt.reservasQueVencemEm24h(tx, c.empresa), 1);
        assert.equal(await lt.reservasQueVencemEm24h(tx, outra.empresa), 0, "contagem presa à empresa");
        assert.match(String((await lt.horarioDoContrato(tx, e.contrato, c.empresa))?.selo), /^Vence (hoje|amanhã)$/);
        assert.match(String((await lt.reservasDaLista(tx, c.empresa, [e.contrato])).get(e.contrato)?.selo), /^Vence (hoje|amanhã)$/);
        await prazoDaReserva(a, r, "clock_timestamp() - interval '1 minute'");
        assert.equal(await lt.reservasQueVencemEm24h(tx, c.empresa), 0, "vencida não conta");
        const vencida = (await lt.reservasDaLista(tx, c.empresa, [e.contrato])).get(e.contrato);
        assert.equal(vencida?.vencida, true);
        assert.match(String(vencida?.texto), /^Reserva vencida em /);
        const h2 = await lt.horarioDoContrato(tx, e.contrato, c.empresa);
        assert.equal(h2?.tipo, "VENCIDA_LIVRE");
        assert.equal(h2?.alerta, true);
        assert.deepEqual(h2?.acoes.renovar, { reservaId: r, versaoId: e.v1 });

        // Renovar pela ação do contrato (a mesma rota da tela): nova linha valendo 3 dias a partir de agora.
        await falha(operar(e.v1, { acao: "renovar_reserva", reservaId: randomUUID(), versaoId: e.v1 }, c.token, ctx(), c.empresa), 409, /A reserva mudou/);
        const renovada = (await operar(e.v1, { acao: "renovar_reserva", reservaId: r, versaoId: e.v1 }, c.token, ctx(), c.empresa)).reservaId as string;
        assert.notEqual(renovada, r);
        const h3 = await lt.horarioDoContrato(tx, e.contrato, c.empresa);
        assert.equal(h3?.tipo, "RESERVADO");
        assert.equal(h3?.acoes.renovar?.reservaId, renovada);
        assert.ok(Date.parse(String(h3?.prazo)) - Date.now() > 70 * 3600_000, "prazo novo de 3 dias");

        // Soltar pela ação do contrato: a reserva some da lista, da contagem e da página da cliente.
        await falha(operar(e.v1, { acao: "soltar_reserva", reservaId: r, versaoId: e.v1 }, c.token, ctx(), c.empresa), 409, /A reserva mudou/);
        assert.deepEqual(await operar(e.v1, { acao: "soltar_reserva", reservaId: renovada, versaoId: e.v1 }, c.token, ctx(), c.empresa), { soltaId: renovada });
        const h4 = await lt.horarioDoContrato(tx, e.contrato, c.empresa);
        assert.equal(h4?.tipo, "NAO_RESERVADO");
        assert.deepEqual(h4?.acoes, {}, "solta: sem Reservar horário para a versão que já participou");
        assert.equal((await lt.reservasDaLista(tx, c.empresa, [e.contrato])).size, 0);
        assert.equal((await lt.prazosParaCliente(tx, e.contrato, e.v1)).reservaValidaAte, null);

        // Liberado com a chave desligada (antes da reserva automática): "Reservar horário" pela ação do contrato.
        const l = await emitido(a, c);
        await assinado(a, c, operar, l);
        await comChave(null, () => liberar(a, c, operar, l));
        const h5 = await lt.horarioDoContrato(tx, l.contrato, c.empresa);
        assert.equal(h5?.tipo, "LEGADO");
        assert.deepEqual(h5?.acoes.reservar, { ultimaReservaId: null, versaoId: l.v1 });
        const chaveIdem = randomUUID();
        const feita = await operar(l.v1, { acao: "reservar_horario", ultimaReservaId: null, chaveIdempotencia: chaveIdem }, c.token, ctx(), c.empresa) as { reservaId: string };
        assert.ok(feita.reservaId);
        assert.deepEqual(await operar(l.v1, { acao: "reservar_horario", ultimaReservaId: null, chaveIdempotencia: chaveIdem }, c.token, ctx(), c.empresa), { ...feita, reutilizado: true }, "a mesma chave devolve a mesma reserva");
        // Chave de formato fechado (UUID): o serviço recusa na validação (a rota responde 400 "Dados inválidos" pelo apiErrorResponse).
        await assert.rejects(operar(l.v1, { acao: "reservar_horario", ultimaReservaId: null, chaveIdempotencia: "nao-e-uuid" }, c.token, ctx(), c.empresa),
          (erro: { name?: string; issues?: Array<{ path: unknown[] }> }) => erro.name === "ZodError" && erro.issues?.[0]?.path.join() === "chaveIdempotencia");
        const h6 = await lt.horarioDoContrato(tx, l.contrato, c.empresa);
        assert.equal(h6?.tipo, "RESERVADO");
        assert.equal(h6?.acoes.soltar?.reservaId, feita.reservaId);
        assert.equal((await lt.reservasDaLista(tx, c.empresa, [e.contrato, l.contrato])).size, 1);

        // Chave desligada: a frase continua, Renovar some e Soltar fica.
        await comChave(null, async () => {
          const h7 = await lt.horarioDoContrato(tx, l.contrato, c.empresa);
          assert.equal(h7?.tipo, "RESERVADO");
          assert.equal(h7?.acoes.renovar, undefined);
          assert.equal(h7?.acoes.soltar?.reservaId, feita.reservaId);
        });

        // r1 (Astra P2): V2 em preparação com a reserva da V1 aberta. Soltar pela URL da V2 com a versão V1 no corpo é 409 e
        // não mexe na reserva; pela URL da V1 (a que a tela usa) solta e registra na V1.
        const l2 = await propostaV2(a, c, operar, adm, l, { convidados: 31 });
        const h8 = await lt.horarioDoContrato(tx, l.contrato, c.empresa);
        assert.equal(h8?.tipo, "RESERVA_OUTRO_DESTINO");
        assert.equal(h8?.acoes.soltar?.versaoId, l.v1);
        // r2 (Astra P3): só os convidados mudaram: mesmo lugar, frase da versão anterior (sem "não é o destino").
        assert.match(String(h8?.frase), /^Reserva da versão anterior, no mesmo horário, até \d\d\/\d\d \d\d:\d\d\. A versão atual ainda não tem reserva própria\.$/);
        // r2 (Astra P3): página da cliente presa à versão: o prazo da V1 não aparece para a V2.
        assert.ok((await lt.prazosParaCliente(tx, l.contrato, l.v1)).reservaValidaAte);
        assert.equal((await lt.prazosParaCliente(tx, l.contrato, l2.v1)).reservaValidaAte, null);
        await falha(operar(l2.v1, { acao: "soltar_reserva", reservaId: feita.reservaId, versaoId: l.v1 }, c.token, ctx(), c.empresa), 409, /A reserva mudou/);
        assert.equal((await lt.reservasDaLista(tx, c.empresa, [l.contrato])).size, 1, "a divergência preserva a reserva");
        assert.deepEqual(await operar(l.v1, { acao: "soltar_reserva", reservaId: feita.reservaId, versaoId: l.v1 }, c.token, ctx(), c.empresa), { soltaId: feita.reservaId });
        assert.equal((await lt.reservasDaLista(tx, c.empresa, [l.contrato])).size, 0);

        // r2 (Astra P3): página da cliente só soma o sinal no mesmo lugar da reserva (documento 10:00–22:00).
        const s9 = await emitido(a, c);
        await assinado(a, c, operar, s9);
        await liberar(a, c, operar, s9);
        await sinal(a, c, s9, "14:00", "18:00", "clock_timestamp() + interval '5 days'");
        const p9 = await lt.prazosParaCliente(tx, s9.contrato, s9.v1);
        assert.ok(p9.reservaValidaAte);
        assert.equal(p9.sinalAte, null, "sinal em outro horário não soma");
        const s10 = await emitido(a, c);
        await assinado(a, c, operar, s10);
        await liberar(a, c, operar, s10);
        await sinal(a, c, s10, "10:00", "22:00", "clock_timestamp() + interval '5 days'");
        const p10 = await lt.prazosParaCliente(tx, s10.contrato, s10.v1);
        assert.ok(p10.sinalAte && Date.parse(p10.sinalAte) > Date.parse(String(p10.reservaValidaAte)), "sinal no mesmo lugar soma");

        // r3 (Astra P3): substituição V1 -> V2 (só convidados; a liberação da V2 sucede a reserva). O prazo é lido num SELECT só,
        // preso à versão: a V1 deixa de ter prazo e a V2 recebe o da linha nova (nunca o da V1).
        const s11 = await emitido(a, c);
        await assinado(a, c, operar, s11);
        const r11 = (await liberar(a, c, operar, s11) as { reservaId: string }).reservaId;
        // Prazo da V1 já vencido: a sucessão não mantém o prazo (liberacao.ts, manterPrazo) e a V2 ganha 3 dias novos.
        await prazoDaReserva(a, r11, "clock_timestamp() - interval '1 minute'");
        const p11v1 = await lt.prazosParaCliente(tx, s11.contrato, s11.v1);
        const s11b = await propostaV2(a, c, operar, adm, s11, { convidados: 32 });
        assert.equal((await lt.prazosParaCliente(tx, s11.contrato, s11b.v1)).reservaValidaAte, null, "V2 em preparação: sem o prazo da V1");
        await assinado(a, c, operar, s11b);
        // r4 (Astra P3): a substituição V1 -> V2 acontece DURANTE a leitura da V1, logo depois da primeira consulta à tabela de
        // reservas. Uma leitura que validasse a V1 e depois relesse a reserva aberta só pelo contrato devolveria o prazo da V2.
        let r11b = "";
        let trocou = false;
        const txTroca = { ...tx, query: async (sql: string, v?: unknown[]) => {
          const res = await tx.query(sql, v as never);
          if (!trocou && /FROM\s+contrato_reservas_horario/.test(sql)) {
            trocou = true;
            r11b = (await liberar(a, c, operar, s11b) as { reservaId: string }).reservaId;
          }
          return res;
        } } as typeof tx;
        const p11durante = await lt.prazosParaCliente(txTroca, s11.contrato, s11.v1);
        assert.ok(trocou, "a substituição aconteceu durante a leitura da V1");
        assert.ok(r11b && r11b !== r11);
        assert.equal(p11durante.reservaValidaAte, p11v1.reservaValidaAte, "a leitura da V1 durante a troca devolve só o prazo da V1");
        assert.equal((await lt.prazosParaCliente(tx, s11.contrato, s11.v1)).reservaValidaAte, null, "V1 substituída: sem prazo");
        const p11v2 = await lt.prazosParaCliente(tx, s11.contrato, s11b.v1);
        assert.equal(p11v2.reservaValidaAte, (await a.query<{ v: string }>(`SELECT to_char(valida_ate AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') v FROM contrato_reservas_horario WHERE id = $1::uuid`, [r11b])).rows[0].v);
        assert.notEqual(p11v2.reservaValidaAte, p11v1.reservaValidaAte, "a V2 não herda o prazo da V1");
        assert.notEqual(p11durante.reservaValidaAte, p11v2.reservaValidaAte, "a leitura da V1 nunca devolve o prazo da V2");

        // r3 (Astra P3): documento sem salão, reserva no salão A e sinal mais longo no salão B, mesma data e horário:
        // a cliente recebe só o prazo da reserva.
        const { unidade: u12, salao: salaoA } = await unidadeHabilitada(a, c, true);
        const salaoB = await comConfig(a, c, async () => (await a.query<{ id: string }>(
          "INSERT INTO agenda_saloes (empresa_id, estabelecimento_id, nome, ordem, ativo) VALUES ($1::uuid, $2::uuid, 'Salão B', 2, true) RETURNING id::text", [c.empresa, u12])).rows[0].id);
        const s12 = await emitidoNaUnidade(a, c, u12);
        await assinado(a, c, operar, s12);
        const cli12 = (await a.query<{ c: string }>("SELECT cliente_id::text c FROM fechamentos WHERE id = $1::uuid", [s12.fechamento])).rows[0].c;
        await comConfig(a, c, () => a.query(`INSERT INTO contrato_reservas_horario (empresa_id, fechamento_id, cliente_id, contrato_id, contrato_versao_id, data_evento, horario_inicio, horario_fim,
            estabelecimento_id, configuracao_agenda_id, salao_id, reservada_em, valida_ate, autor_id)
          VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::date, '10:00', '22:00', $7::uuid, $8::uuid, $9::uuid, now(), now() + interval '3 days', $10::uuid)`,
          [c.empresa, s12.fechamento, cli12, s12.contrato, s12.v1, s12.data, u12, c.nativo.turno, salaoA, c.usuario]));
        await sinal(a, c, s12, "10:00", "22:00", "clock_timestamp() + interval '6 days'", s12.data, u12, salaoB);
        const p12 = await lt.prazosParaCliente(tx, s12.contrato, s12.v1);
        assert.ok(p12.reservaValidaAte);
        assert.equal(p12.sinalAte, null, "sinal no salão B não soma à reserva no salão A");
        // r7 (Astra P2): a tela diz qual salão pelo nome, lido na empresa do sinal e da reserva (sem id na frase).
        const nomeA = (await a.query<{ n: string }>("SELECT nome n FROM agenda_saloes WHERE id = $1::uuid", [salaoA])).rows[0].n;
        assert.notEqual(nomeA, "Salão B");
        assert.equal((await lt.lerSinalValido(tx, c.empresa, s12.fechamento, c.nativo.turno))?.salaoNome, "Salão B");
        assert.equal((await lt.lerReservaAberta(tx, s12.contrato))?.salaoNome, nomeA);
      } finally { volta(); }
    })();
  });
