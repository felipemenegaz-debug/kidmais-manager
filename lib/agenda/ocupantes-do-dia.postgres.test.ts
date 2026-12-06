import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from "../comercial/postgres-descartavel.ts";
import type { DbExecutor } from "../db/contracts.ts";
import { carregarComBanco, cliente, comercial, fechamento, pedido } from "../marketing/harness-postgres.ts";
import { carregar, cenario, comSalaoEscolhido, decisoes, id, importacao, integrar, representante, type Cenario, type Evento, type Servico } from "../../scripts/integracao-importados-test-support.ts";
import { idSalaoFixture } from "../../scripts/guarda-salao-fixture-test-support.ts";
import { travarConfiguracaoAgenda } from "./trava-configuracao.ts";
import type { CausaIndisponibilidade, OcupantesDoDia } from "./ocupantes-do-dia.ts";

/**
 * Etapa A do fechamento negociado (LOCAL 04/12/2026) no PostgreSQL DESCARTÁVEL (postgres-descartavel, modelo 131; a suíte
 * instala 133, 138, 139, 140 e 150 numa transação desfeita no fim). Prova, com as funções reais (kidmais094_ocupacoes,
 * kidmais062_mesmo_recurso, kidmais062_bloqueio_aplica):
 *  - pertencimento PELA EMPRESA (decisão de Felipe, 05/12/2026; substitui a prova de unidade da R3-11): principal e
 *    secundária no regime da 139; empresa sem unidade agendável, fora do regime, com festa sem unidade ou com unidade
 *    histórica: dados aparecem; legado sem unidade visto de uma unidade: aparece; outra empresa (O não vê nada de A,
 *    nem pela rota) e ocupação sem empresa: só "Horário ocupado"; unidade de outra empresa recusada (P3-3);
 *  - origens: festa confirmada (com e sem Festa/link), remarcação (revisão + aviso) e pré-reserva garantida (garantia),
 *    na principal do regime; pré-reserva com aceite em U1 e fechamento em U2 da mesma empresa aparece no card e na lista
 *    mensal de pré-reservas da Agenda (/api/admin/disponibilidade?preReservas=1), que segue a mesma regra;
 *  - regra física: bloqueio, limite diário sem sobreposição, intervalo mínimo e salão independente (não é causa), na
 *    principal do regime;
 *  - "Horário ocupado" só com o discriminador e o texto (sem início, fim nem regra: Astra P2-1).
 */
const ler = (f: string) => readFileSync(f, "utf8");
const BASE = [
  "database/checks/20261123_133_precheck.sql", "database/migrations/20261123_133_ocupacoes_por_empresa.sql", "database/checks/20261123_133_postcheck.sql",
  "database/checks/20261130_138_precheck.sql", "database/migrations/20261130_138_unidades_liberacao.sql", "database/checks/20261130_138_postcheck.sql",
  "database/checks/20261130_139_precheck.sql", "database/migrations/20261130_139_unidades_regime.sql", "database/checks/20261130_139_postcheck.sql",
  "database/checks/20261130_140_precheck.sql", "database/migrations/20261130_140_unidades_composicao.sql", "database/checks/20261130_140_postcheck.sql",
  "database/checks/20261203_150_precheck.sql", "database/migrations/20261203_150_bloqueio_so_principal.sql", "database/checks/20261203_150_postcheck.sql",
].map(ler);
const ARQUIVO_FIXTURE = "lib/agenda/ocupantes-do-dia.postgres.test.ts";
const HABILITAR = `INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
  VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova Etapa A')`;
const ROTA = "app/api/admin/agenda/ocupantes-do-dia/route.ts";
const ROTA_MENSAL = "app/api/admin/disponibilidade/route.ts";

type ServicoOcupantes = typeof import("./ocupantes-do-dia.ts");
type Festa = Extract<CausaIndisponibilidade, { tipo: "FESTA" }>;

const executor = (db: Client): DbExecutor => ({
  async query<Row extends object>(text: string, values?: readonly unknown[]) { const r = await db.query(text, values as unknown[]); return { rows: r.rows as Row[], rowCount: r.rowCount }; },
});
const agora = () => new Date().toISOString();

async function comTransacao(corpo: (a: Client, s: ServicoOcupantes) => Promise<void>) {
  process.env.FESTA_ENABLED = "true";
  process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED = "true";
  const a = await conectarDescartavel();
  try {
    await a.query("BEGIN");
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await a.query("SET CONSTRAINTS ALL DEFERRED");
    for (const sql of BASE) await a.query(semTransacaoExplicita(sql));
    await corpo(a, carregarComBanco("lib/agenda/ocupantes-do-dia.ts", a, () => ({})) as unknown as ServicoOcupantes);
  } finally {
    await a.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(a);
  }
}

/** Causas do primeiro horário indisponível do período `configuracaoId` (undefined = horário sem causa listada). */
function causas(r: OcupantesDoDia, configuracaoId: string) {
  assert.equal(r.suportado, true);
  return r.periodos.find((p) => p.configuracaoId === configuracaoId)?.horarios[0]?.causas;
}
const festas = (lista: CausaIndisponibilidade[] | undefined) => (lista ?? []).filter((c): c is Festa => c.tipo === "FESTA");
const tipos = (lista: CausaIndisponibilidade[] | undefined) => (lista ?? []).map((c) => c.tipo);

async function regime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query("ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda");
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture Etapa A')`,
    [empresa, principal, b, ator]);
  await a.query("ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda");
}
/** Empresa no regime da 139 com as duas unidades habilitadas; a vista nula é a principal (onde a prova vale). */
async function principalNoRegime(a: Client, c: Cenario) {
  const [P, B] = c.unidades as [string, string];
  const rep = await representante(a, c);
  for (const u of [P, B]) await a.query(HABILITAR, [c.empresa, u, rep.usuarioId]);
  await regime(a, c.empresa, P, B, c.usuario);
}
const OCUPADO = { tipo: "OCUPADO", texto: "Horário ocupado" };
/** Nenhuma causa genérica carrega intervalo, regra ou dado pessoal. */
function semExtrasNoGenerico(r: OcupantesDoDia) {
  for (const p of r.periodos) for (const h of p.horarios) for (const c of h.causas) {
    if (c.tipo === "OCUPADO") assert.deepEqual(Object.keys(c).sort(), ["texto", "tipo"]);
  }
}
/** Lista mensal de pré-reservas da Agenda (GET /api/admin/disponibilidade?preReservas=1), pela rota real (Etapa A r2). */
type ItemPreReserva = { data: string; inicio: string; fim: string; salao: string | null; garantiaAte: string; fechamentoId: string | null };
async function preReservasDoMes(a: Client, usuario: string, empresa: string, unidade: string | null, inicio: string, fim: string) {
  const sessao = { usuario_id: usuario, papel: "ADMINISTRATIVO", autenticado_em: agora(), consultado_em: agora() };
  const rota = carregarComBanco(ROTA_MENSAL, a, () => sessao, {}, new Map()) as unknown as { GET(r: unknown): Promise<Response> };
  const url = new URL("http://localhost/api/admin/disponibilidade");
  for (const [k, v] of Object.entries({ empresaId: empresa, inicio, fim, preReservas: "1", ...(unidade ? { unidadeId: unidade } : {}) })) url.searchParams.set(k, v);
  const r = await rota.GET(pedido(url.href));
  const corpo = await r.json() as { preReservas?: ItemPreReserva[] };
  assert.equal(r.status, 200, JSON.stringify(corpo).slice(0, 400));
  return { lista: corpo.preReservas ?? [], json: JSON.stringify(corpo) };
}
const travar = (a: Client, empresa: string) => travarConfiguracaoAgenda(a, empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });

/** Festa confirmada da empresa (14:00–18:00 no horário de `comercial`) com aniversariante, idade e tema. */
async function festaConfirmada(a: Client, c: { empresa: string }, base: Awaited<ReturnType<typeof comercial>>, data: string, unidade: string | null,
  nomes: { contratante: string; aniversariante: string; tema: string }) {
  const titular = await cliente(a, c.empresa, nomes.contratante, null);
  const aniv = await id(a, `INSERT INTO aniversariantes (cliente_id, nome) VALUES ($1::uuid, $2) RETURNING id`, [titular, nomes.aniversariante]);
  const f = await fechamento(a, c.empresa, base, titular, { data, status: "CONFIRMADO" });
  await a.query(`UPDATE fechamentos SET estabelecimento_id = $2::uuid, aniversariante_id = $3::uuid, idade_aniversariante_evento = 7, tema_festa = $4
    WHERE id = $1::uuid`, [f, unidade, aniv, nomes.tema]);
  return f;
}

async function horario(a: Client, empresa: string, codigo: string, inicio: string, fim: string) {
  return id(a, `INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, tolerancia_inicio_minutos, passo_inicio_minutos,
      ordem_exibicao, empresa_id, capacidade) VALUES ($1, $1, $2, $3, 0, 30, 1, $4::uuid, 1) RETURNING id`, [`${codigo}_${randomUUID().slice(0, 8)}`, inicio, fim, empresa]);
}
async function configurar(a: Client, c: Cenario, tipo: "POR_HORARIO" | "POR_SALAO", limite: number | null, intervalo: number) {
  await a.query(`INSERT INTO agenda_escopo_config (empresa_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por)
                 VALUES ($1::uuid, 'FIXO', $2, $3, $4, $5::uuid)`, [c.empresa, tipo, limite, intervalo, c.usuario]);
}
/** Festa confirmada direta (como capacidade-094), no horário e salão pedidos; salão gravado pela fixture marcada. */
async function festaNoHorario(a: Client, c: Cenario, data: string, cfg: string, inicio: string, fim: string, salao: string | null = null) {
  return idSalaoFixture(a, ARQUIVO_FIXTURE, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
        categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, status, salao_id)
      SELECT $1::date, $2::time, $3::time, $4::uuid, $5::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 10, 10, 100, 100, 100,
             'ATENDIMENTO_KIDMAIS', NULL, 'CONFIRMADO', $7::uuid FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $6::uuid RETURNING fechamentos.id`,
    [data, inicio, fim, cfg, c.empresa, c.pacote, salao]);
}

test("pertencimento: principal e secundária no regime; outra empresa não vê nada; rota para Equipe e Gestão", { timeout: 300_000 }, async () => {
  await comTransacao(async (a, s) => {
    const A = await cenario(a, 2);
    const [P, B] = A.unidades as [string, string];
    const rep = await representante(a, A);
    for (const u of [P, B]) await a.query(HABILITAR, [A.empresa, u, rep.usuarioId]);
    await regime(a, A.empresa, P, B, A.usuario);
    const O = await cenario(a, 0);
    const baseA = await comercial(a, A.empresa);
    const baseO = await comercial(a, O.empresa);
    await travar(a, O.empresa);
    const fO = await festaConfirmada(a, O, baseO, "2028-05-10", null, { contratante: "Titular de O", aniversariante: "Otto", tema: "Dinossauros" });
    await travar(a, A.empresa);
    const fP = await festaConfirmada(a, A, baseA, "2028-05-10", null, { contratante: "Titular da principal", aniversariante: "Pietra", tema: "Princesas" });
    const fB = await festaConfirmada(a, A, baseA, "2028-05-11", B, { contratante: "Titular de B", aniversariante: "Bruno", tema: "Futebol" });
    // Gravada com o id da principal (fora do modelo da 139, em que a principal é a unidade nula): o mesmo_recurso decide.
    const fComP = await festaConfirmada(a, A, baseA, "2028-05-12", P, { contratante: "Titular gravada em P", aniversariante: "Nina", tema: "Circo" });
    assert.equal((await a.query("SELECT estabelecimento_id FROM fechamentos WHERE id = $1::uuid", [fP])).rows[0].estabelecimento_id, null, "cenário: principal = unidade nula no regime");
    assert.equal((await a.query("SELECT estabelecimento_id::text AS u FROM fechamentos WHERE id = $1::uuid", [fComP])).rows[0].u, P);

    // Vista da principal (unidade nula no regime): a festa da principal com os dados; a de B e a gravada em P não conflitam.
    const p10 = festas(causas(await s.ocupantesDoDia(executor(a), A.empresa, null, "2028-05-10"), baseA.agenda));
    assert.deepEqual(p10.map((c) => [c.contratante, c.aniversariante, c.idade, c.tema, c.pacote, c.convidados, c.origem, c.link]),
      [["Titular da principal", "Pietra", 7, "Princesas", "Completa sintética", 50, "CONFIRMADA", null]], "festa da principal, sem Festa = sem link");
    assert.equal(causas(await s.ocupantesDoDia(executor(a), A.empresa, null, "2028-05-12"), baseA.agenda), undefined, "gravada em P: mesmo_recurso(nulo, P) = falso no regime");
    assert.equal(causas(await s.ocupantesDoDia(executor(a), A.empresa, null, "2028-05-11"), baseA.agenda), undefined, "festa de B não ocupa a principal");
    // Vista de B: só a festa de B; a da principal (nula) e a gravada em P não conflitam.
    assert.equal(festas(causas(await s.ocupantesDoDia(executor(a), A.empresa, B, "2028-05-11"), baseA.agenda))[0]?.aniversariante, "Bruno");
    for (const d of ["2028-05-10", "2028-05-12"]) assert.equal(causas(await s.ocupantesDoDia(executor(a), A.empresa, B, d), baseA.agenda), undefined, `B em ${d}`);
    // A principal não é unidade escolhível no regime (decidirUnidade): pedido com P é recusado.
    await assert.rejects(s.ocupantesDoDia(executor(a), A.empresa, P, "2028-05-10"), /unidade/i);

    // Outra empresa (O, sem unidade agendável, vista nula fora do regime) no mesmo dia: pela empresa (05/12/2026), a festa
    // dela (sem unidade) aparece com os dados (caso a); nada de A aparece (nem como "Horário ocupado").
    const o10r = await s.ocupantesDoDia(executor(a), O.empresa, null, "2028-05-10");
    assert.deepEqual(festas(causas(o10r, baseO.agenda)).map((c) => [c.contratante, c.aniversariante, c.tema, c.origem]),
      [["Titular de O", "Otto", "Dinossauros", "CONFIRMADA"]]);
    assert.deepEqual(tipos(causas(o10r, baseO.agenda)), ["FESTA"], "só a festa de O; a de A não conflita com O");
    assert.ok(!/Pietra|Princesas|Titular da principal/.test(JSON.stringify(o10r)));
    assert.ok(!JSON.stringify(o10r).includes(fP), "nenhum id da festa de A no JSON de O");
    assert.equal(causas(await s.ocupantesDoDia(executor(a), O.empresa, null, "2028-05-11"), baseO.agenda), undefined, "festa de B (empresa A) não ocupa O");
    // Validação antes da sondagem (P3-3): unidade de outra empresa e data fora do calendário.
    await assert.rejects(s.ocupantesDoDia(executor(a), O.empresa, B, "2028-05-10"), /unidade/i);
    await assert.rejects(s.ocupantesDoDia(executor(a), A.empresa, null, "2027-02-31"), /datas válidas/);
    assert.ok(fO && fP && fB);

    // Rota real: Equipe (ADMINISTRATIVO) e Gestão (REPRESENTANTE_AUTORIZADO) de A veem; a sessão de O pedindo A é recusada.
    const chamar = async (usuario: string, papel: string, consulta: Record<string, string>) => {
      const sessao = { usuario_id: usuario, papel, autenticado_em: agora(), consultado_em: agora() };
      const rota = carregarComBanco(ROTA, a, () => sessao, {}, new Map()) as unknown as { GET(r: unknown): Promise<Response> };
      const url = new URL("http://localhost/api/admin/agenda/ocupantes-do-dia");
      for (const [k, v] of Object.entries(consulta)) url.searchParams.set(k, v);
      const r = await rota.GET(pedido(url.href));
      return { status: r.status, corpo: await r.json() as { ok: boolean; data?: OcupantesDoDia } };
    };
    for (const [usuario, papel] of [[A.usuario, "ADMINISTRATIVO"], [rep.usuarioId, "REPRESENTANTE_AUTORIZADO"]] as const) {
      const r = await chamar(usuario, papel, { empresaId: A.empresa, data: "2028-05-10" });
      assert.equal(r.status, 200, `${papel}: ${JSON.stringify(r.corpo)}`);
      assert.equal(festas(causas(r.corpo.data!, baseA.agenda))[0]?.aniversariante, "Pietra", papel);
    }
    const alheia = await chamar(O.usuario, "ADMINISTRATIVO", { empresaId: A.empresa, data: "2028-05-10" });
    assert.notEqual(alheia.status, 200);
    assert.ok(!JSON.stringify(alheia.corpo).includes("Pietra"));
  });
});

test("legado sem unidade fora do regime: pela empresa, aparece; ocupação sem empresa continua 'Horário ocupado'", { timeout: 300_000 }, async () => {
  await comTransacao(async (a, s) => {
    const A = await cenario(a, 2);
    const [U1, U2] = A.unidades as [string, string];
    const rep = await representante(a, A);
    for (const u of [U1, U2]) await a.query(HABILITAR, [A.empresa, u, rep.usuarioId]);
    const base = await comercial(a, A.empresa);
    await travar(a, A.empresa);
    const fU1 = await festaConfirmada(a, A, base, "2028-06-10", U1, { contratante: "Titular U1", aniversariante: "Ulisses", tema: "Espaço" });
    // Festa sem unidade (anterior à 062): copiada de fU1 com os gatilhos desligados só para este INSERT.
    const legado = randomUUID();
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query(`CREATE TEMP TABLE legado_etapa_a ON COMMIT DROP AS SELECT * FROM fechamentos WHERE id = $1::uuid`, [fU1]);
    await a.query(`UPDATE legado_etapa_a SET id = $1::uuid, estabelecimento_id = NULL, data_evento = '2028-06-11'`, [legado]);
    await a.query(`INSERT INTO fechamentos SELECT * FROM legado_etapa_a`);
    await a.query("SET LOCAL session_replication_role = origin");

    // Vista U1: a própria festa com dados; a sem unidade (mesma empresa) também, pela empresa (caso b).
    assert.equal(festas(causas(await s.ocupantesDoDia(executor(a), A.empresa, U1, "2028-06-10"), base.agenda))[0]?.aniversariante, "Ulisses");
    const u1Legado = causas(await s.ocupantesDoDia(executor(a), A.empresa, U1, "2028-06-11"), base.agenda);
    assert.deepEqual(festas(u1Legado).map((c) => [c.contratante, c.aniversariante, c.tema]), [["Titular U1", "Ulisses", "Espaço"]]);
    // Vista U2: a festa de U1 não conflita (o conjunto de ocupações não muda); a sem unidade sim, com os dados.
    assert.equal(causas(await s.ocupantesDoDia(executor(a), A.empresa, U2, "2028-06-10"), base.agenda), undefined);
    assert.deepEqual(tipos(causas(await s.ocupantesDoDia(executor(a), A.empresa, U2, "2028-06-11"), base.agenda)), ["FESTA"]);
    // Empresa inteira (vista nula, duas unidades agendáveis): a empresa basta.
    const inteira = await s.ocupantesDoDia(executor(a), A.empresa, null, "2028-06-11");
    assert.deepEqual(festas(causas(inteira, base.agenda)).map((c) => c.aniversariante), ["Ulisses"]);
    const inteira10 = await s.ocupantesDoDia(executor(a), A.empresa, null, "2028-06-10");
    assert.deepEqual(festas(causas(inteira10, base.agenda)).map((c) => c.aniversariante), ["Ulisses"]);

    // Caso d: ocupação SEM EMPRESA (anterior à 054) conflita com todos pelo mesmo_recurso, mas nunca prova: só
    // "Horário ocupado", sem nome, tema, link nem id no JSON, de qualquer vista.
    const semEmpresa = randomUUID();
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query(`CREATE TEMP TABLE sem_empresa_etapa_a ON COMMIT DROP AS SELECT * FROM fechamentos WHERE id = $1::uuid`, [fU1]);
    await a.query(`UPDATE sem_empresa_etapa_a SET id = $1::uuid, empresa_id = NULL, estabelecimento_id = NULL, data_evento = '2028-06-12',
      tema_festa = 'Tema sem empresa'`, [semEmpresa]);
    await a.query(`INSERT INTO fechamentos SELECT * FROM sem_empresa_etapa_a`);
    await a.query("SET LOCAL session_replication_role = origin");
    for (const vista of [U1, U2, null]) {
      const r = await s.ocupantesDoDia(executor(a), A.empresa, vista, "2028-06-12");
      assert.deepEqual(causas(r, base.agenda), [OCUPADO], `sem empresa, vista ${vista}`);
      assert.ok(!/Ulisses|Titular U1|Tema sem empresa|\/admin\//.test(JSON.stringify(r)));
      assert.ok(!JSON.stringify(r).includes(semEmpresa), "sem o id da ocupação sem empresa");
      semExtrasNoGenerico(r);
    }
  });
});

test("zero unidades agendáveis: pela empresa, legado nulo e ocupação histórica com unidade aparecem (caso a)", { timeout: 300_000 }, async () => {
  await comTransacao(async (a, s) => {
    const Z = await cenario(a, 1);
    const suspensa = Z.unidade!;
    const base = await comercial(a, Z.empresa);
    await travar(a, Z.empresa);
    await festaConfirmada(a, Z, base, "2028-06-20", null, { contratante: "Titular legado", aniversariante: "Lia", tema: "Fadas" });
    const historica = await festaConfirmada(a, Z, base, "2028-06-21", null, { contratante: "Titular histórica", aniversariante: "Hugo", tema: "Piratas" });
    // Gravada quando a unidade ainda era agendável (hoje SUSPENSO, sem habilitação): unidade preenchida.
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query("UPDATE fechamentos SET estabelecimento_id = $2::uuid WHERE id = $1::uuid", [historica, suspensa]);
    await a.query("SET LOCAL session_replication_role = origin");
    for (const [d, esperado] of [["2028-06-20", ["Titular legado", "Lia", "Fadas"]], ["2028-06-21", ["Titular histórica", "Hugo", "Piratas"]]] as const) {
      const r = await s.ocupantesDoDia(executor(a), Z.empresa, null, d);
      assert.deepEqual(tipos(causas(r, base.agenda)), ["FESTA"], d);
      assert.deepEqual(festas(causas(r, base.agenda)).map((c) => [c.contratante, c.aniversariante, c.tema, c.link]), [[...esperado, null]], d);
    }
  });
});

test("pré-reserva com aceite em U1 e fechamento em U2 da mesma empresa: pela empresa, aparece no card e na lista (caso c/e)", { timeout: 300_000 }, async () => {
  await comTransacao(async (a, s) => {
    const A = await cenario(a, 2);
    const [U1, U2] = A.unidades as [string, string];
    const rep = await representante(a, A);
    for (const u of [U1, U2]) await a.query(HABILITAR, [A.empresa, u, rep.usuarioId]);
    const base = await comercial(a, A.empresa);
    await travar(a, A.empresa);
    const garantir = async (data: string, unidadeFechamento: string, unidadeAceite: string, nome: string) => {
      const titular = await cliente(a, A.empresa, nome, null);
      const f = await fechamento(a, A.empresa, base, titular, { data, status: "AGUARDANDO_CONTRATO" });
      await a.query(`UPDATE fechamentos SET estabelecimento_id = $2::uuid, tema_festa = 'Tema secreto' WHERE id = $1::uuid`, [f, unidadeFechamento]);
      await a.query(`INSERT INTO pre_reserva_aceites(empresa_id,fechamento_id,cliente_id,estabelecimento_id,inicio_evento,fim_evento,
          preco_aceito_centavos,sinal_centavos,recebedor,chave_pix,termos_versao,termos_aceitos)
          VALUES($1,$2,$3,$4,($5::date + time '17:00') AT TIME ZONE 'UTC',($5::date + time '21:00') AT TIME ZONE 'UTC',25000,10000,'Teste','pix@example.test','1','Teste')`,
        [A.empresa, f, titular, unidadeAceite, data]);
      await a.query(`INSERT INTO pre_reserva_recebimentos(empresa_id,fechamento_id,end_to_end_id,valor_centavos,confirmado_por,
          sinal_garantido_centavos,confirmado_em,garantia_ate)
          VALUES($1,$2,$3,10000,$4,10000,now(),now()+interval '48 hours')`, [A.empresa, f, `E12345678202612041234Ab1234567${data.slice(-2)}`, A.usuario]);
      return f;
    };
    // Controle: aceite e fechamento na mesma unidade U1 → dados e link.
    const igual = await garantir("2028-07-24", U1, U1, "Titular coerente");
    const ok = festas(causas(await s.ocupantesDoDia(executor(a), A.empresa, U1, "2028-07-24"), base.agenda));
    assert.deepEqual(ok.map((c) => [c.origem, c.contratante, c.link]), [["PRE_RESERVA", "Titular coerente", `/admin/fechamentos/${igual}/revisao`]]);
    // Aceite em U1, fechamento gravado em U2 (mesma empresa): a vista U1 vê o conflito (pelo aceite) e, pela empresa
    // (05/12/2026), os dados do fechamento e o link da revisão (antes, genérico pela unidade divergente; Astra P1-2).
    const divergente = await garantir("2028-07-25", U2, U1, "Titular divergente");
    const r = await s.ocupantesDoDia(executor(a), A.empresa, U1, "2028-07-25");
    assert.deepEqual(festas(causas(r, base.agenda)).map((c) => [c.origem, c.contratante, c.tema, c.link]),
      [["PRE_RESERVA", "Titular divergente", "Tema secreto", `/admin/fechamentos/${divergente}/revisao`]]);
    // O conjunto de ocupações não muda: a vista U2 não vê o aceite de U1 no card.
    assert.equal(causas(await s.ocupantesDoDia(executor(a), A.empresa, U2, "2028-07-25"), base.agenda), undefined);

    // Lista mensal de pré-reservas: a mesma regra do card (empresa basta), sobre o mesmo conjunto de ocupações.
    const u1 = await preReservasDoMes(a, A.usuario, A.empresa, U1, "2028-07-01", "2028-07-31");
    assert.deepEqual(u1.lista.map((i) => [i.data, i.fechamentoId]), [["2028-07-24", igual], ["2028-07-25", divergente]]);
    // Vista U2: os dois aceites estão em U1 (não ocupam U2): nada.
    assert.deepEqual((await preReservasDoMes(a, A.usuario, A.empresa, U2, "2028-07-01", "2028-07-31")).lista, []);
    // Vista sem unidade fora do regime (duas agendáveis): a empresa basta; os dois pedidos aparecem.
    const inteira = await preReservasDoMes(a, A.usuario, A.empresa, null, "2028-07-01", "2028-07-31");
    assert.deepEqual(inteira.lista.map((i) => i.fechamentoId), [igual, divergente]);

    // Isolamento entre EMPRESAS na lista mensal: outra empresa (sem pré-reservas) não vê os pedidos de A, nem pelo id.
    const O = await cenario(a, 0);
    await comercial(a, O.empresa);
    await travar(a, O.empresa);
    const deO = await preReservasDoMes(a, O.usuario, O.empresa, null, "2028-07-01", "2028-07-31");
    assert.deepEqual(deO.lista, []);
    assert.ok(!deO.json.includes(igual) && !deO.json.includes(divergente) && !deO.json.includes("Titular"));
  });
});

/** Remarcação com destino reservado pela integração real (como ocupacoes-133): a festa tem Festa (link) e revisão. */
async function remarcacaoComDestino(a: Client, c: Cenario, ev: Evento) {
  const tx = executor(a);
  const sv = carregar<Servico>("lib/contratos/integracao-importados/servico.ts");
  const { coreNativo } = carregar<typeof import("../contratos/integracao-importados/composicao.ts")>("lib/contratos/integracao-importados/composicao.ts");
  const impId = (await importacao(a, c, ev)).id;
  const r = await integrar(sv, coreNativo, a, c, impId, await comSalaoEscolhido(sv, a, c, impId, decisoes(c, ev, { situacao: "NAO_CONFERIDO" })));
  const reserva = (await a.query(`SELECT f.id, f.configuracao_agenda_id AS cfg, v.id versao, v.snapshot, v.snapshot_hash FROM contratos k JOIN fechamentos f ON f.id = k.fechamento_id
      JOIN contrato_versoes v ON v.contrato_id = k.id WHERE k.id = $1`, [r.contratoId])).rows[0];
  const v2 = await id(a, `INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, motivo_nova_versao)
      VALUES ($1::uuid, 2, 'ATIVA', $2::jsonb, $3, 'Remarcação Etapa A') RETURNING id`, [r.contratoId, JSON.stringify(reserva.snapshot), reserva.snapshot_hash]);
  await a.query(`UPDATE contrato_fluxos SET versao_em_preparacao_id = $2::uuid WHERE contrato_id = $1::uuid`, [r.contratoId, v2]);
  const { criarRevisaoOperacionalRegistro } = carregar<typeof import("../fechamentos/repositories/revisao.repository.ts")>("lib/fechamentos/repositories/revisao.repository.ts");
  const revisao = randomUUID();
  await criarRevisaoOperacionalRegistro(tx, { id: revisao, fechamentoId: reserva.id, contratoId: r.contratoId, versaoId: v2, baseId: reserva.versao,
    baseHash: reserva.snapshot_hash, motivo: "Remarcação", chave: randomUUID(), usuarioId: c.usuario });
  await a.query(`UPDATE fechamento_revisoes SET hold_destino_adquirido_em = clock_timestamp(), tema_festa = 'Tema da remarcação' WHERE id = $1::uuid`, [revisao]);
  return { festa: reserva.id as string, revisao, cfg: reserva.cfg as string };
}

test("origens: festa confirmada com link, remarcação em andamento e pré-reserva garantida", { timeout: 300_000 }, async () => {
  await comTransacao(async (a, s) => {
    const C = await cenario(a, 2);
    await principalNoRegime(a, C);
    const { festa, revisao, cfg } = await remarcacaoComDestino(a, C, { data: "2028-07-15", inicio: "10:00", fim: "14:00" });
    const r15 = festas(causas(await s.ocupantesDoDia(executor(a), C.empresa, null, "2028-07-15"), cfg));
    const confirmada = r15.find((c) => c.origem === "CONFIRMADA");
    const destino = r15.find((c) => c.origem === "REVISAO_DESTINO");
    assert.ok(confirmada && destino, JSON.stringify(r15));
    const festaId = (await a.query(`SELECT festa.id::text AS id FROM festas festa JOIN contratos k ON k.id = festa.contrato_id WHERE k.fechamento_id = $1::uuid`, [festa])).rows[0].id;
    assert.equal(confirmada.link, `/admin/festas/${festaId}`, "Festa do tenant existe: link");
    assert.equal(confirmada.aviso, null);
    assert.equal(destino.aviso, "Remarcação em andamento");
    assert.equal(destino.tema, "Tema da remarcação", "campos da revisão");
    assert.ok(revisao);

    // Pré-reserva garantida no mesmo tenant: dados do pedido, garantia e link da revisão comercial.
    const base = await comercial(a, C.empresa);
    const titular = await cliente(a, C.empresa, "Titular da pré-reserva", null);
    await travar(a, C.empresa);
    const pedidoId = await fechamento(a, C.empresa, base, titular, { data: "2028-07-20", status: "AGUARDANDO_CONTRATO" });
    await a.query(`UPDATE fechamentos SET tema_festa = 'Safari' WHERE id = $1::uuid`, [pedidoId]);
    await a.query(`INSERT INTO pre_reserva_aceites(empresa_id,fechamento_id,cliente_id,inicio_evento,fim_evento,
        preco_aceito_centavos,sinal_centavos,recebedor,chave_pix,termos_versao,termos_aceitos)
        VALUES($1,$2,$3,'2028-07-20 17:00Z','2028-07-20 21:00Z',25000,10000,'Teste','pix@example.test','1','Teste')`, [C.empresa, pedidoId, titular]);
    await a.query(`INSERT INTO pre_reserva_recebimentos(empresa_id,fechamento_id,end_to_end_id,valor_centavos,confirmado_por,
        sinal_garantido_centavos,confirmado_em,garantia_ate)
        VALUES($1,$2,'E12345678202612041234Ab123456789',10000,$3,10000,now(),now()+interval '48 hours')`, [C.empresa, pedidoId, C.usuario]);
    const pre = festas(causas(await s.ocupantesDoDia(executor(a), C.empresa, null, "2028-07-20"), base.agenda));
    assert.equal(pre.length, 1, JSON.stringify(pre));
    assert.deepEqual([pre[0].origem, pre[0].contratante, pre[0].tema, pre[0].link], ["PRE_RESERVA", "Titular da pré-reserva", "Safari",
      `/admin/fechamentos/${pedidoId}/revisao`]);
    const garantia = (await a.query(`SELECT garantia_ate FROM pre_reserva_recebimentos WHERE fechamento_id = $1::uuid`, [pedidoId])).rows[0].garantia_ate as Date;
    assert.equal(new Date(pre[0].garantidaAte!).getTime(), Math.floor(garantia.getTime() / 1000) * 1000, "garantia do recebimento ativo");
    // Lista mensal na principal do regime (vista nula): o pedido continua identificado, com o id do link (Etapa A r2).
    const mensal = await preReservasDoMes(a, C.usuario, C.empresa, null, "2028-07-01", "2028-07-31");
    assert.deepEqual(mensal.lista.map((i) => [i.data, i.inicio, i.fim, i.fechamentoId]), [["2028-07-20", "14:00", "18:00", pedidoId]]);
    assert.ok(mensal.lista[0].garantiaAte);
  });
});

test("regra física: bloqueio, limite diário sem sobreposição, intervalo mínimo e salão independente", { timeout: 300_000 }, async () => {
  await comTransacao(async (a, s) => {
    // Limite de 1 festa por dia: a festa da manhã torna a tarde indisponível sem sobrepor.
    const L = await cenario(a, 2);
    await principalNoRegime(a, L);
    await configurar(a, L, "POR_HORARIO", 1, 0);
    const manhaL = await horario(a, L.empresa, "MANHA", "08:00", "11:00");
    const tardeL = await horario(a, L.empresa, "TARDE", "14:00", "18:00");
    await travar(a, L.empresa);
    await festaNoHorario(a, L, "2028-08-10", manhaL, "08:00", "11:00");
    const limite = causas(await s.ocupantesDoDia(executor(a), L.empresa, null, "2028-08-10"), tardeL);
    assert.deepEqual(festas(limite).map((c) => [c.regra, c.inicio, c.fim, c.contratante]), [["LIMITE_DIARIO", "08:00", "11:00", null]],
      "limite diário, com o campo vazio como null (não informado)");
    // Bloqueio da empresa num dia: motivo, período e alcance.
    await a.query(`INSERT INTO bloqueios_agenda (data, dia_inteiro, horario_inicio, horario_fim, motivo, observacoes, empresa_id, estabelecimento_id)
      VALUES ('2028-08-11', false, '13:00', '15:00', 'Dedetização', 'Equipe externa', $1::uuid, NULL)`, [L.empresa]);
    assert.deepEqual(causas(await s.ocupantesDoDia(executor(a), L.empresa, null, "2028-08-11"), tardeL),
      [{ tipo: "BLOQUEIO", motivo: "Dedetização", observacoes: "Equipe externa", periodo: "13:00–15:00", alcance: "EMPRESA" }]);

    // Intervalo mínimo de 60 min por salão: festa 18:30–21:00 no único salão impede a tarde (14–18) sem sobrepor.
    const I = await cenario(a, 2);
    await principalNoRegime(a, I);
    await configurar(a, I, "POR_SALAO", null, 60);
    const s1 = await id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem) VALUES ($1::uuid, 'Salão Único', 1) RETURNING id`, [I.empresa]);
    const tardeI = await horario(a, I.empresa, "TARDE", "14:00", "18:00");
    const noiteI = await horario(a, I.empresa, "NOITE", "18:30", "21:00");
    await travar(a, I.empresa);
    await festaNoHorario(a, I, "2028-08-12", noiteI, "18:30", "21:00", s1);
    const intervalo = festas(causas(await s.ocupantesDoDia(executor(a), I.empresa, null, "2028-08-12"), tardeI));
    assert.deepEqual(intervalo.map((c) => [c.regra, c.inicio, c.fim, c.salao]), [["INTERVALO_MINIMO", "18:30", "21:00", "Salão Único"]]);

    // Salão independente: o horário só usa S1; a festa em S2 (mesmo horário) não é causa.
    const S = await cenario(a, 2);
    await principalNoRegime(a, S);
    await configurar(a, S, "POR_SALAO", null, 0);
    const sa = await id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem) VALUES ($1::uuid, 'Salão A', 1) RETURNING id`, [S.empresa]);
    const sb = await id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem) VALUES ($1::uuid, 'Salão B', 2) RETURNING id`, [S.empresa]);
    const tardeS = await horario(a, S.empresa, "TARDE", "14:00", "18:00");
    await a.query(`INSERT INTO configuracao_agenda_saloes (configuracao_agenda_id, salao_id) VALUES ($1::uuid, $2::uuid)`, [tardeS, sa]);
    await travar(a, S.empresa);
    const emA = await festaNoHorario(a, S, "2028-08-13", tardeS, "14:00", "18:00", sa);
    const emB = await festaNoHorario(a, S, "2028-08-13", tardeS, "14:00", "18:00", sb);
    const independente = festas(causas(await s.ocupantesDoDia(executor(a), S.empresa, null, "2028-08-13"), tardeS));
    assert.deepEqual(independente.map((c) => c.salao), ["Salão A"], `só a festa de A (${emA}); a de B (${emB}) não é causa`);
    // Só a festa em B: a tarde (só A) continua disponível, sem causa.
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query(`DELETE FROM fechamentos WHERE id = $1::uuid`, [emA]);
    await a.query("SET LOCAL session_replication_role = origin");
    assert.equal(causas(await s.ocupantesDoDia(executor(a), S.empresa, null, "2028-08-13"), tardeS), undefined);
  });
});
