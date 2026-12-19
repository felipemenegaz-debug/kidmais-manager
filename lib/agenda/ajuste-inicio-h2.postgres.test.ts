import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { consultarDisponibilidadeData, revalidarHorarioSelecionado } from "../disponibilidade/services/availability.service.ts";
import { fotografiaAuditada, lerAgendaEscopo, salvarAgendaEscopo, type AgendaEscopo, type SalvarAgenda } from "./configuracao-unidade.ts";
import { cenario, representante } from "../../scripts/integracao-importados-test-support.ts";
import { configuracaoAgenda } from "../contratos/integracao-importados/repositorio.ts";
import { corpoDaTelaH1 } from "../../components/admin/assistente-agenda-h1.test-apoio.ts";

/**
 * H-2a (30/11/2026) no PostgreSQL DESCARTÁVEL, modelo 136 (a cadeia até a antecessora da 143, sem a coluna nova).
 * Plano H-2 §7: sem a 143 o servidor recusa assimetria e aceita o simétrico; o precheck recusa divergências (dentro de
 * transação desfeita); a 143 é aplicada NESTE processo e a mesma conexão passa a oferecer o "depois" sem reiniciar
 * (sem cache); CHECKs novos; fluxo 0/60 → gravação → versão → público (0, +30, +60) → revalidação do horário escolhido;
 * auditoria com os dois valores; o cliente da H-1 (só o campo legado) preserva o "depois" e, mudando, grava simétrico;
 * o postcheck recusa forma divergente.
 * Astra r1 (P2/P3): o cliente da H-1 também pela ROTA real (GET → formulário congelado da H-1 → POST, com guarda de
 * tenant); salvar sem mudança não grava auditoria; sem a 143, o par assimétrico recebe AJUSTE_DEPOIS_INDISPONIVEL antes
 * do passo; o postcheck confere cada CHECK da 005 por regra.
 */
let client: Client;
let tx: DbExecutor;
const sufixo = randomBytes(3).toString("hex");
let A: string;
let usuario: string;
const ctx = () => ({ empresaId: A, usuarioId: usuario, requestId: randomUUID() });
const sql = (caminho: string) => readFileSync(new URL(`../../${caminho}`, import.meta.url), "utf8");
const PRECHECK = "database/checks/20261130_143_precheck.sql";
const MIGRATION = "database/migrations/20261130_143_ajuste_inicio_depois.sql";
const POSTCHECK = "database/checks/20261130_143_postcheck.sql";

async function emTransacao<T>(trabalho: () => Promise<T>): Promise<T> {
  await client.query("BEGIN");
  try {
    const r = await trabalho();
    await client.query("COMMIT");
    return r;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
/** Roda dentro de uma transação que é sempre desfeita. */
async function desfeita(trabalho: () => Promise<void>) {
  await client.query("BEGIN");
  try { await trabalho(); } finally { await client.query("ROLLBACK"); }
}
async function recusa(promessa: Promise<unknown>, trecho: RegExp) {
  await assert.rejects(promessa, (e: unknown) => trecho.test(e instanceof Error ? e.message : String(e)));
}
async function proxima(diaIso: number) {
  const r = await client.query<{ d: string }>(
    `SELECT (CURRENT_DATE + g)::text AS d FROM generate_series(1, 7) g WHERE extract(isodow FROM CURRENT_DATE + g) = $1 LIMIT 1`, [diaIso]);
  return r.rows[0].d;
}
async function colunaExiste() {
  return (await client.query<{ ok: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.configuracao_agenda'::regclass
                     AND attname = 'tolerancia_inicio_depois_minutos' AND NOT attisdropped) AS ok`)).rows[0].ok;
}
/** antes/depois(gravado, "-" = NULL)/passo por nome, só da empresa A. */
async function gravados(empresa?: string) {
  const comDepois = await colunaExiste();
  const r = await client.query<{ nome: string; antes: number; depois: number | null; passo: number }>(
    `SELECT nome, tolerancia_inicio_minutos AS antes, ${comDepois ? "tolerancia_inicio_depois_minutos" : "NULL::smallint"} AS depois,
            passo_inicio_minutos AS passo
       FROM configuracao_agenda WHERE empresa_id = $1::uuid AND ativo AND NOT horario_livre ORDER BY ordem_exibicao`, [empresa ?? A]);
  return r.rows.map((x) => `${x.nome}:${x.antes}/${x.depois ?? "-"}/${x.passo}`);
}
/** Entrada de salvamento a partir da leitura, com o ajuste de cada horário trocado (par, legado ou nada). */
type Ajuste = { par: [number, number] } | { legado: number } | "nada";
function entradaDe(agenda: AgendaEscopo, ajustes: Record<string, Ajuste> = {}): SalvarAgenda {
  return {
    versaoEsperada: agenda.versaoAgenda,
    estabelecimentoId: null, modo: "FIXO", capacidadeTipo: "POR_HORARIO", limiteFestasDia: 4, intervaloMinimoMinutos: 60,
    saloes: [],
    horarios: agenda.horarios.map((h) => {
      const base = { id: h.id, nome: h.nome, inicio: h.inicio, fim: h.fim, dias: h.dias, capacidade: h.capacidade, saloes: [] as string[] };
      const a = ajustes[h.nome];
      if (a === undefined) return { ...base, ajusteInicioAntesMinutos: h.ajusteInicioAntesMinutos, ajusteInicioDepoisMinutos: h.ajusteInicioDepoisMinutos };
      if (a === "nada") return base;
      if ("legado" in a) return { ...base, ajusteInicioMinutos: a.legado };
      return { ...base, ajusteInicioAntesMinutos: a.par[0], ajusteInicioDepoisMinutos: a.par[1] };
    }),
  };
}
const salvar = async (entrada: SalvarAgenda) => emTransacao(() => salvarAgendaEscopo(tx, entrada, ctx(), "CONFIGURACOES"));
const ler = () => lerAgendaEscopo(tx, A, null);
async function auditorias(empresa: string) {
  return (await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM auditoria WHERE entidade_tipo = 'AGENDA_ESCOPO' AND dados_depois ->> 'empresaId' = $1`, [empresa])).rows[0]!.n;
}

// Rota real com conexões descartáveis próprias (mesma técnica de agenda-versao.postgres.test.ts): só a conexão e a sessão
// são dubladas; zod, guarda de tenant (withTenantTransaction) e serviço são os do código.
const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const req = createRequire(import.meta.url);
function caminhoTs(base: string) {
  for (const ext of [".ts", ".tsx", "/index.ts"]) if (existsSync(`${base}${ext}`)) return `${base}${ext}`;
  return base;
}
function carregarRota(sessao: Record<string, unknown>) {
  const cache = new Map<string, Record<string, unknown>>();
  const postgres = {
    db() { throw new Error("DB_FORA_DA_TRANSACAO"); },
    async withTransaction(fn: (t: DbExecutor) => Promise<unknown>) {
      const c = await conectarDescartavel({ travar: false });
      try {
        await c.query("BEGIN");
        const r = await fn({
          async query<Row extends object>(text: string, values?: readonly unknown[]) {
            const x = await c.query(text, values ? [...values] : []);
            return { rows: x.rows as Row[], rowCount: x.rowCount };
          },
        });
        await c.query("COMMIT");
        return r;
      } catch (e) {
        await c.query("ROLLBACK").catch(() => undefined);
        throw e;
      } finally {
        await c.end();
      }
    },
  };
  // O GET lê sem travas: prova e conferência da sessão reais, transação READ ONLY; a sessão da suíte vale como relida.
  const leituraDoTenant = {
    withTenantLeitura: (aceita: unknown, _token: string, empresa: string | null, work: unknown) => postgres.withTransaction(async (tx) => {
      await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
      const { executarNoTenantLeituraConferida } = load(resolve(raiz, "lib/saas/provar-tenant.ts")) as { executarNoTenantLeituraConferida: (...a: unknown[]) => Promise<unknown> };
      return executarNoTenantLeituraConferida(tx, aceita, aceita, empresa, work);
    }),
  };
  function load(file: string): Record<string, unknown> {
    const normal = resolve(file).replaceAll("\\", "/");
    const hit = cache.get(normal);
    if (hit) return hit;
    const exportsObj: Record<string, unknown> = {};
    cache.set(normal, exportsObj);
    const code = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const localRequire = (id: string) => {
      if (id === "zod" || id === "next/server" || (!id.startsWith(".") && !id.startsWith("@/"))) return req(id);
      const base = id.startsWith("@/") ? resolve(raiz, id.slice(2)) : resolve(dirname(file), id);
      const alvo = caminhoTs(base.replace(/\.tsx?$/, ""));
      const chave = resolve(alvo).replaceAll("\\", "/");
      if (chave.endsWith("lib/db/postgres.ts")) return postgres;
      if (chave.endsWith("lib/http/admin-crm-api.ts")) return { exigirApiAdminCrmDisponivel: async () => sessao, tokenAdmin: () => "" };
      if (chave.endsWith("lib/autenticacao/leitura-do-tenant.ts")) return leituraDoTenant;
      return load(alvo);
    };
    new Function("require", "exports", code)(localRequire, exportsObj);
    return exportsObj;
  }
  return load(resolve(raiz, "app/api/admin/configuracoes/agenda/route.ts")) as {
    GET: (r: unknown) => Promise<Response>; POST: (r: unknown) => Promise<Response>;
  };
}
const URL_AGENDA = "http://localhost/api/admin/configuracoes/agenda";
const pedidoGet = () => ({ method: "GET", nextUrl: new URL(URL_AGENDA), headers: { get: () => null }, cookies: { get: () => undefined } });
const pedidoPost = (corpo: unknown) => ({
  method: "POST", nextUrl: new URL(URL_AGENDA), headers: { get: () => null }, cookies: { get: () => undefined }, json: async () => corpo,
});
async function resposta(r: Response) {
  return { status: r.status, json: await r.json() as { ok: boolean; codigo?: string; erro?: string; data?: Record<string, unknown> } };
}

test.before(async () => {
  client = await conectarDescartavel();
  tx = {
    async query<Row extends object>(text: string, values?: readonly unknown[]) {
      const r = await client.query(text, values as unknown[]);
      return { rows: r.rows as Row[], rowCount: r.rowCount };
    },
  };
});

test.after(async () => {
  if (client) await encerrarDescartavel(client);
});

test("modelo sem a 143 e fixtures: uma empresa, um usuário, dois horários próprios", async () => {
  assert.equal(await colunaExiste(), false, "o modelo desta suíte é o 136 (sem a coluna do depois)");
  A = (await client.query<{ id: string }>(
    `INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Buffet H2', 'PROVISIONAMENTO') RETURNING id::text AS id`, [`eh2a${sufixo}`])).rows[0].id;
  usuario = (await client.query<{ id: string }>(
    `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Ana H2', $2, 'ADMINISTRATIVO', true) RETURNING id::text AS id`,
    [`anah2${sufixo}@exemplo.test`, `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`])).rows[0].id;
  const lida = await ler();
  await emTransacao(() => salvarAgendaEscopo(tx, {
    versaoEsperada: lida.versaoAgenda,
    estabelecimentoId: null, modo: "FIXO", capacidadeTipo: "POR_HORARIO", limiteFestasDia: 4, intervaloMinimoMinutos: 60,
    saloes: [],
    horarios: [
      { nome: "Tarde", inicio: "16:00", fim: "20:00", dias: [6, 7], capacidade: 1, saloes: [] },
      { nome: "Noite", inicio: "20:30", fim: "23:00", dias: [6], capacidade: 1, saloes: [], ajusteInicioMinutos: 0 },
    ],
  }, ctx(), "ASSISTENTE"));
  assert.deepEqual(await gravados(), ["Tarde:0/-/30", "Noite:0/-/30"]);
});

test("sem a 143: leitura sem o depois disponível; assimetria recusada sem gravar; simétrico pelo par aceito", async () => {
  let atual = await ler();
  assert.equal(atual.ajusteDepoisDisponivel, false);
  assert.deepEqual(atual.horarios.map((h) => [h.ajusteInicioMinutos, h.ajusteInicioAntesMinutos, h.ajusteInicioDepoisMinutos]), [[0, 0, 0], [0, 0, 0]]);
  await recusa(salvar(entradaDe(atual, { Tarde: { par: [0, 60] }, Noite: { par: [30, 30] } })), /ainda não estão disponíveis/);
  assert.deepEqual(await gravados(), ["Tarde:0/-/30", "Noite:0/-/30"], "nada gravado, nem a outra mudança");
  // Astra r1 (P3): legado 45 de 15 em 15 e par 45/30 sem a 143 = AJUSTE_DEPOIS_INDISPONIVEL (não "de 30 em 30").
  await client.query(`UPDATE configuracao_agenda SET tolerancia_inicio_minutos = 45, passo_inicio_minutos = 15 WHERE empresa_id = $1::uuid AND nome = 'Noite'`, [A]);
  await recusa(salvar(entradaDe(await ler(), { Noite: { par: [45, 30] } })), /ainda não estão disponíveis/);
  await client.query(`UPDATE configuracao_agenda SET tolerancia_inicio_minutos = 0, passo_inicio_minutos = 30 WHERE empresa_id = $1::uuid AND nome = 'Noite'`, [A]);
  atual = await ler();
  await salvar(entradaDe(atual, { Tarde: { par: [60, 60] } }));
  assert.deepEqual(await gravados(), ["Tarde:60/-/30", "Noite:0/-/30"]);
  atual = await ler();
  assert.deepEqual(atual.horarios.map((h) => h.ajusteInicioDepoisMinutos), [60, 0]);
  // O público continua simétrico (−60 a +60).
  const dia = await consultarDisponibilidadeData(await proxima(6), tx, undefined, { empresaId: A, estabelecimentoId: null });
  assert.deepEqual(dia.periodos.find((p) => p.nome === "Tarde")!.horarios.map((h) => h.ajusteMinutos), [-60, -30, 0, 30, 60]);
});

test("precheck da 143 recusa divergências (coluna integer, coluna com default, restrição kidmais_143_* homônima ou NOT VALID); nada fica", async () => {
  // Sem divergência, passa.
  await client.query(sql(PRECHECK));
  const casos: Array<[string, string, RegExp]> = [
    ["coluna integer", "ALTER TABLE configuracao_agenda ADD COLUMN tolerancia_inicio_depois_minutos integer", /já existe/],
    ["coluna com default", "ALTER TABLE configuracao_agenda ADD COLUMN tolerancia_inicio_depois_minutos smallint DEFAULT 0", /já existe/],
    ["restrição homônima com outra expressão",
      "ALTER TABLE configuracao_agenda ADD CONSTRAINT kidmais_143_tolerancia_depois CHECK (passo_inicio_minutos > 0)", /kidmais_143_/],
    ["restrição NOT VALID",
      "ALTER TABLE configuracao_agenda ADD CONSTRAINT kidmais_143_tolerancia_depois_passo CHECK (tolerancia_inicio_minutos >= 0) NOT VALID", /kidmais_143_/],
  ];
  for (const [nome, divergencia, motivo] of casos) {
    await desfeita(async () => {
      await client.query(divergencia);
      await recusa(client.query(sql(PRECHECK)), motivo);
    });
    assert.equal(await colunaExiste(), false, nome);
  }
  const sobras = await client.query(`SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais\\_143\\_%'`);
  assert.equal(sobras.rowCount, 0);
});

test("a 143 aplicada neste processo: a mesma conexão passa a oferecer o depois (sem cache), sem mudar linha nenhuma", async () => {
  const antes = await gravados();
  await client.query(sql(PRECHECK));
  await client.query(sql(MIGRATION));
  await client.query(sql(POSTCHECK));
  assert.equal(await colunaExiste(), true);
  assert.equal((await ler()).ajusteDepoisDisponivel, true);
  assert.deepEqual(await gravados(), antes, "nenhuma linha muda: o depois nasce NULL");
  // Aplicada, o precheck recusa uma segunda aplicação.
  await recusa(client.query(sql(PRECHECK)), /já existe/);
});

test("CHECKs da 143: recusam 190, −30 e 45 com passo 30; aceitam NULL, 0 e 60", async () => {
  const tarde = `UPDATE configuracao_agenda SET tolerancia_inicio_depois_minutos = $2 WHERE empresa_id = $1::uuid AND nome = 'Tarde'`;
  for (const [valor, restricao] of [[190, "kidmais_143_tolerancia_depois"], [-30, "kidmais_143_tolerancia_depois"], [45, "kidmais_143_tolerancia_depois_passo"]] as const) {
    await desfeita(async () => {
      await assert.rejects(client.query(tarde, [A, valor]), (e: { constraint?: string }) => e.constraint === restricao);
    });
  }
  for (const valor of [null, 0, 60]) await desfeita(async () => { await client.query(tarde, [A, valor]); });
});

test("fluxo 0/60: grava antes 0 e depois 60, a versão muda, a leitura devolve o par e o público oferece 0, +30 e +60", async () => {
  const atual = await ler();
  const agenda = await salvar(entradaDe(atual, { Tarde: { par: [0, 60] } }));
  assert.notEqual(agenda.versaoAgenda, atual.versaoAgenda);
  assert.deepEqual(await gravados(), ["Tarde:0/60/30", "Noite:0/-/30"]);
  const tarde = (await ler()).horarios[0]!;
  assert.deepEqual([tarde.ajusteInicioMinutos, tarde.ajusteInicioAntesMinutos, tarde.ajusteInicioDepoisMinutos], [0, 0, 60]);
  const sabado = await proxima(6);
  const dia = await consultarDisponibilidadeData(sabado, tx, undefined, { empresaId: A, estabelecimentoId: null });
  const periodo = dia.periodos.find((p) => p.nome === "Tarde")!;
  assert.deepEqual(periodo.horarios.map((h) => `${h.inicio}-${h.fim}:${h.ajusteMinutos}`), ["16:00-20:00:0", "16:30-20:30:30", "17:00-21:00:60"]);
  // O horário escolhido é revalidado pelo mesmo conjunto: +60 aceito, −30 recusado.
  const pedido = (inicio: string, fim: string, ajusteMinutos: number) => revalidarHorarioSelecionado(
    { data: sabado, configuracaoId: periodo.configuracaoId, codigoPeriodo: periodo.codigo, inicio, fim, ajusteMinutos } as Parameters<typeof revalidarHorarioSelecionado>[0],
    tx, { empresaId: A, estabelecimentoId: null });
  assert.equal((await pedido("17:00", "21:00", 60)).candidato.ajusteMinutos, 60);
  await recusa(pedido("15:30", "19:30", -30), /não está mais disponível/);
  // Mudar só o depois (60/60 ⇒ 60/0) também muda a versão.
  const simetrico = await salvar(entradaDe(await ler(), { Tarde: { par: [60, 60] } }));
  assert.deepEqual(await gravados(), ["Tarde:60/-/30", "Noite:0/-/30"], "depois igual ao antes grava NULL");
  const soAntes = await salvar(entradaDe(await ler(), { Tarde: { par: [60, 0] } }));
  assert.notEqual(soAntes.versaoAgenda, simetrico.versaoAgenda);
  assert.deepEqual(await gravados(), ["Tarde:60/0/30", "Noite:0/-/30"]);
});

test("auditoria: o registro da agenda traz antes e depois dos dois lados", async () => {
  const r = await client.query<{ antes: { horarios: Array<Record<string, unknown>> }; depois: { horarios: Array<Record<string, unknown>> } }>(
    `SELECT dados_antes AS antes, dados_depois AS depois FROM auditoria
      WHERE entidade_tipo = 'AGENDA_ESCOPO' AND dados_depois ->> 'empresaId' = $1 ORDER BY criado_em DESC, id DESC LIMIT 1`, [A]);
  const ultimo = r.rows[0]!;
  const tarde = (l: Array<Record<string, unknown>>) => l.find((h) => h.nome === "Tarde")!;
  assert.deepEqual([tarde(ultimo.antes.horarios).ajusteInicioAntesMinutos, tarde(ultimo.antes.horarios).ajusteInicioDepoisMinutos], [60, 60]);
  assert.deepEqual([tarde(ultimo.depois.horarios).ajusteInicioAntesMinutos, tarde(ultimo.depois.horarios).ajusteInicioDepoisMinutos], [60, 0]);
});

test("Astra r1 (P2): dois salvamentos idênticos gravam uma auditoria só; a versão não muda", async () => {
  const antes = await auditorias(A);
  const primeira = await salvar(entradaDe(await ler(), { Tarde: { par: [30, 90] } }));
  assert.equal(await auditorias(A), antes + 1);
  const repetida = await salvar(entradaDe(await ler()));
  assert.equal(repetida.versaoAgenda, primeira.versaoAgenda);
  assert.equal(await auditorias(A), antes + 1, "salvar sem mudança não audita");
  // Reenviar o mesmo efetivo por outra forma (o legado igual ao antes) também não audita.
  await salvar(entradaDe(await ler(), { Tarde: { legado: 30 } }));
  assert.equal(await auditorias(A), antes + 1);
  assert.deepEqual(await gravados(), ["Tarde:30/90/30", "Noite:0/-/30"]);
  await salvar(entradaDe(await ler(), { Tarde: { par: [60, 0] } }));
  assert.deepEqual(await gravados(), ["Tarde:60/0/30", "Noite:0/-/30"]);
});

test("cliente da H-1 (só o campo legado): reenviar o antes preserva o depois; mudar grava simétrico; nada preserva tudo", async () => {
  await salvar(entradaDe(await ler(), { Tarde: { par: [0, 60] } }));
  assert.deepEqual(await gravados(), ["Tarde:0/60/30", "Noite:0/-/30"]);
  await salvar({ ...entradaDe(await ler(), { Tarde: { legado: 0 }, Noite: { legado: 0 } }), intervaloMinimoMinutos: 30 });
  assert.deepEqual(await gravados(), ["Tarde:0/60/30", "Noite:0/-/30"], "o legado igual ao antes não apaga o depois");
  await salvar(entradaDe(await ler(), { Tarde: "nada", Noite: "nada" }));
  assert.deepEqual(await gravados(), ["Tarde:0/60/30", "Noite:0/-/30"], "sem campo mantém");
  await salvar(entradaDe(await ler(), { Tarde: { legado: 90 } }));
  assert.deepEqual(await gravados(), ["Tarde:90/-/30", "Noite:0/-/30"], "valor novo pelo legado grava simétrico (depois NULL)");
  // Legado de passo 15 (45/15): mudar só um lado pelo par é recusado, nada gravado.
  await client.query(`UPDATE configuracao_agenda SET tolerancia_inicio_minutos = 45, passo_inicio_minutos = 15, tolerancia_inicio_depois_minutos = NULL
                       WHERE empresa_id = $1::uuid AND nome = 'Tarde'`, [A]);
  await recusa(salvar(entradaDe(await ler(), { Tarde: { par: [45, 30] } })), /de 30 em 30/);
  assert.deepEqual(await gravados(), ["Tarde:45/-/15", "Noite:0/-/30"]);
});

test("Astra r1 (P2): cliente da H-1 pela rota real (GET → formulário congelado da H-1 → POST): recarregar e salvar, mudar outro campo e mudar o ajuste", async () => {
  const c = await cenario(client, 0);
  const rep = await representante(client, c);
  const rota = carregarRota({ usuario_id: rep.usuarioId, papel: "ADMINISTRATIVO" });
  const getAgenda = async () => {
    const r = await resposta(await rota.GET(pedidoGet()));
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return (r.json.data as { agenda: AgendaEscopo }).agenda;
  };
  const post = async (corpo: unknown, esperado = 201) => {
    const r = await resposta(await rota.POST(pedidoPost(corpo)));
    assert.equal(r.status, esperado, JSON.stringify(r.json));
    return r;
  };
  // Primeira configuração pela tela da H-1 (horário novo, ajuste 0); depois o buffet liga 30/60 pela tela da H-2. Antes 30 (e
  // não 0) para que um GET sem o campo legado apareça: a tela da H-1 recomporia 0 por `?? 0` (Astra r2, P3).
  const inicial = corpoDaTelaH1(await getAgenda(), null, "CONFIGURACOES");
  await post({ ...inicial, horarios: [{ nome: "Tarde", inicio: "16:00", fim: "20:00", dias: [6, 7], capacidade: 1, saloes: [], ajusteInicioMinutos: 0 }] });
  const h2 = await getAgenda();
  assert.equal(h2.ajusteDepoisDisponivel, true);
  const parH2 = corpoDaTelaH1(h2, null, "CONFIGURACOES");
  await post({ ...parH2, horarios: parH2.horarios.map(({ ajusteInicioMinutos: _a, ...h }) => { void _a; return { ...h, ajusteInicioAntesMinutos: 30, ajusteInicioDepoisMinutos: 60 }; }) });
  assert.deepEqual(await gravados(c.empresa), ["Tarde:30/60/30"]);
  const auditadas = await auditorias(c.empresa);
  // 1) A tela antiga recarrega (GET novo) e salva sem mexer: o depois fica, a versão não muda, nenhuma auditoria.
  const lida = await getAgenda();
  assert.equal(lida.horarios[0]!.ajusteInicioMinutos, 30, "o GET mantém o campo legado (= antes)");
  const corpoRecarregado = corpoDaTelaH1(lida, null, "CONFIGURACOES");
  assert.equal(corpoRecarregado.horarios[0]!.ajusteInicioMinutos, 30, "a tela da H-1 reenvia o antes lido, não o 0 do ?? 0");
  const recarregada = await post(corpoRecarregado);
  assert.deepEqual(await gravados(c.empresa), ["Tarde:30/60/30"], "o legado igual ao antes não apaga o depois");
  assert.equal((recarregada.json.data as { versaoAgenda: string }).versaoAgenda, lida.versaoAgenda);
  assert.equal(await auditorias(c.empresa), auditadas);
  const relida = (await getAgenda()).horarios[0]!;
  assert.deepEqual([relida.ajusteInicioAntesMinutos, relida.ajusteInicioDepoisMinutos], [30, 60], "o par segue na leitura depois do POST");
  // 2) Muda outro campo (intervalo): o depois fica.
  const outro = corpoDaTelaH1(await getAgenda(), null, "CONFIGURACOES");
  await post({ ...outro, intervaloMinimoMinutos: 30 });
  assert.deepEqual(await gravados(c.empresa), ["Tarde:30/60/30"]);
  // 3) Muda o ajuste na tela antiga (30 → 60): grava simétrico (depois NULL).
  await post(corpoDaTelaH1(await getAgenda(), null, "CONFIGURACOES", { Tarde: 60 }));
  assert.deepEqual(await gravados(c.empresa), ["Tarde:60/-/30"]);
  // 4) Rascunho velho da tela antiga (versão de antes da mudança) → 409 AGENDA_MUDOU, nada gravado.
  const velho = await post(corpoDaTelaH1(lida, null, "CONFIGURACOES", { Tarde: 90 }), 409);
  assert.equal(velho.json.codigo, "AGENDA_MUDOU");
  assert.deepEqual(await gravados(c.empresa), ["Tarde:60/-/30"]);
});

test("Astra r2 (P3): a réplica da H-1 só troca o ajuste por substituição explícita (nome herdado de Object não conta)", () => {
  const agenda = { config: null, saloes: [], combinados: [], versaoAgenda: "v",
    horarios: [{ id: "h", nome: "constructor", inicio: "16:00:00", fim: "20:00:00", dias: [6], saloes: [], ajusteInicioMinutos: 30 }] } as unknown as AgendaEscopo;
  assert.equal(corpoDaTelaH1(agenda, null, "CONFIGURACOES").horarios[0]!.ajusteInicioMinutos, 30);
  assert.equal(corpoDaTelaH1(agenda, null, "CONFIGURACOES", { constructor: 60 }).horarios[0]!.ajusteInicioMinutos, 60);
});

test("Astra r2 (P2): os mesmos salões do horário em outra ordem não mudam a versão nem gravam auditoria", async (t) => {
  // D-LIB-1: a agenda com mais de um salão é liberada por ambiente; só neste teste.
  const original = process.env.AGENDA_MAIS_DE_UM_SALAO;
  process.env.AGENDA_MAIS_DE_UM_SALAO = "true";
  t.after(() => { if (original === undefined) delete process.env.AGENDA_MAIS_DE_UM_SALAO; else process.env.AGENDA_MAIS_DE_UM_SALAO = original; });
  const c = await cenario(client, 0);
  const rep = await representante(client, c);
  const rota = carregarRota({ usuario_id: rep.usuarioId, papel: "ADMINISTRATIVO" });
  const getAgenda = async () => {
    const r = await resposta(await rota.GET(pedidoGet()));
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return (r.json.data as { agenda: AgendaEscopo }).agenda;
  };
  const post = async (corpo: unknown) => {
    const r = await resposta(await rota.POST(pedidoPost(corpo)));
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return r;
  };
  const inicial = corpoDaTelaH1(await getAgenda(), null, "CONFIGURACOES");
  await post({ ...inicial, capacidadeTipo: "POR_SALAO",
    saloes: [{ nome: "S1", capacidadeConvidados: 100 }, { nome: "S2", capacidadeConvidados: 80 }],
    horarios: [{ nome: "Tarde", inicio: "16:00", fim: "20:00", dias: [6, 7], capacidade: 2, saloes: ["S1", "S2"], ajusteInicioMinutos: 0 }] });
  const lida = await getAgenda();
  const nomes = new Map(lida.saloes.map((s) => [s.id, s.nome]));
  const ordem = lida.horarios[0]!.saloes.map((id) => nomes.get(id)!);
  assert.equal(ordem.length, 2);
  const auditadas = await auditorias(c.empresa);
  // O save apaga e reinsere os vínculos na ordem recebida: mandar os mesmos dois salões invertidos. A ordem da leitura não é
  // garantida (agregação sem ORDER BY), por isso a inversão é conferida no corpo enviado e a leitura só pelo conjunto (Astra r3).
  const corpo = corpoDaTelaH1(lida, null, "CONFIGURACOES");
  const invertido = { ...corpo, horarios: corpo.horarios.map((h) => ({ ...h, saloes: [...h.saloes].reverse() })) };
  assert.deepEqual(invertido.horarios[0]!.saloes, [...ordem].reverse(), "o corpo enviado inverte a ordem lida");
  const r = await post(invertido);
  const depois = await getAgenda();
  assert.deepEqual(depois.horarios[0]!.saloes.map((id) => nomes.get(id)!).sort(), [...ordem].sort(), "os mesmos salões na leitura");
  assert.equal((r.json.data as { versaoAgenda: string }).versaoAgenda, lida.versaoAgenda);
  assert.equal(depois.versaoAgenda, lida.versaoAgenda);
  assert.equal(await auditorias(c.empresa), auditadas, "mesmos salões em outra ordem não auditam");
});

test("Astra r3 (P3): a fotografia da auditoria ignora a ordem dos salões do horário e percebe a troca de salão", () => {
  const agenda = (saloes: string[]) => ({ config: null, saloes: [], combinados: [],
    horarios: [{ id: "h", nome: "Tarde", inicio: "16:00:00", fim: "20:00:00", dias: [6, 7], capacidade: 2, saloes,
      ajusteInicioAntesMinutos: 0, ajusteInicioDepoisMinutos: null }] }) as unknown as Parameters<typeof fotografiaAuditada>[0];
  assert.equal(fotografiaAuditada(agenda(["s1", "s2"])), fotografiaAuditada(agenda(["s2", "s1"])));
  assert.notEqual(fotografiaAuditada(agenda(["s1", "s2"])), fotografiaAuditada(agenda(["s1", "s3"])));
  const entrada = ["s2", "s1"];
  fotografiaAuditada(agenda(entrada));
  assert.deepEqual(entrada, ["s2", "s1"], "não reordena a lista da agenda");
});

test("Astra r1 (P2), corte 2: a importação de contrato escolhe o horário só pelo antes, também com o par assimétrico gravado", async () => {
  const noite = (await client.query<{ id: string }>(`SELECT id::text FROM configuracao_agenda WHERE empresa_id = $1::uuid AND nome = 'Noite'`, [A])).rows[0]!.id;
  const tarde = (await client.query<{ id: string }>(`SELECT id::text FROM configuracao_agenda WHERE empresa_id = $1::uuid AND nome = 'Tarde'`, [A])).rows[0]!.id;
  const par = `UPDATE configuracao_agenda SET tolerancia_inicio_minutos = $2, tolerancia_inicio_depois_minutos = $3 WHERE empresa_id = $1::uuid AND nome = 'Noite'`;
  // Noite 20:30–23:00. Contrato às 20:15: com antes 30 / depois 0 cai na Noite (o antes alcança; o depois 0 não corta).
  await desfeita(async () => {
    await client.query(par, [A, 30, 0]);
    assert.equal(await configuracaoAgenda(tx, "20:15", A, null), noite);
  });
  // Com antes 0 / depois 60 o "depois" não entra na importação: nenhum horário contém 20:15 e vale a ordem (Tarde),
  // o mesmo resultado da H-1 com 0.
  await desfeita(async () => {
    await client.query(par, [A, 0, 60]);
    assert.equal(await configuracaoAgenda(tx, "20:15", A, null), tarde);
    assert.equal(await configuracaoAgenda(tx, "20:45", A, null), noite);
  });
});

test("Astra r1 (P2): postcheck exige cada CHECK da 005 por regra (ausente, duplicado no lugar de outro, outra expressão, NOT VALID); nada fica", async () => {
  await client.query(sql(POSTCHECK));
  const nome = async (base: string) => (await client.query<{ n: string }>(
    `SELECT conname AS n FROM pg_constraint WHERE conrelid = 'public.configuracao_agenda'::regclass AND conname IN ($1, $2)`,
    [`configuracao_agenda_${base}_check`, `ck_configuracao_agenda_${base}`])).rows[0]!.n;
  const compativel = await nome("passo_compativel");
  const tolerancia = await nome("tolerancia");
  const outroNomeTolerancia = tolerancia.startsWith("ck_") ? "configuracao_agenda_tolerancia_check" : "ck_configuracao_agenda_tolerancia";
  const casos: Array<[string, string]> = [
    ["compatível ausente", `ALTER TABLE configuracao_agenda DROP CONSTRAINT ${compativel}`],
    ["compatível ausente e tolerância duplicada (três nomes entre os seis)",
      `ALTER TABLE configuracao_agenda DROP CONSTRAINT ${compativel}, ADD CONSTRAINT ${outroNomeTolerancia} CHECK (tolerancia_inicio_minutos BETWEEN 0 AND 180)`],
    ["compatível com outra expressão",
      `ALTER TABLE configuracao_agenda DROP CONSTRAINT ${compativel}, ADD CONSTRAINT ${compativel} CHECK (tolerancia_inicio_minutos >= 0)`],
    ["compatível NOT VALID",
      `ALTER TABLE configuracao_agenda DROP CONSTRAINT ${compativel}, ADD CONSTRAINT ${compativel} CHECK (tolerancia_inicio_minutos = 0 OR mod(tolerancia_inicio_minutos, passo_inicio_minutos) = 0) NOT VALID`],
  ];
  for (const [rotulo, divergencia] of casos) {
    await desfeita(async () => {
      await client.query(divergencia);
      await recusa(client.query(sql(POSTCHECK)), /CHECKs da 005 divergentes/);
    });
    assert.equal(await nome("passo_compativel"), compativel, rotulo);
  }
  await client.query(sql(POSTCHECK));
});

test("postcheck da 143 recusa forma divergente (restrição NOT VALID, coluna com default); nada fica", async () => {
  await client.query(sql(POSTCHECK));
  await desfeita(async () => {
    await client.query(`ALTER TABLE configuracao_agenda DROP CONSTRAINT kidmais_143_tolerancia_depois,
                          ADD CONSTRAINT kidmais_143_tolerancia_depois CHECK (tolerancia_inicio_depois_minutos IS NULL OR tolerancia_inicio_depois_minutos BETWEEN 0 AND 180) NOT VALID`);
    await recusa(client.query(sql(POSTCHECK)), /forma divergente/);
  });
  await desfeita(async () => {
    await client.query(`ALTER TABLE configuracao_agenda ALTER COLUMN tolerancia_inicio_depois_minutos SET DEFAULT 0`);
    await recusa(client.query(sql(POSTCHECK)), /forma divergente/);
  });
  await client.query(sql(POSTCHECK));
});
