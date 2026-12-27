import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, catalogoNoTurno, cenario, completarCliente, congelarEAssinarKidmais, decisoes, dia, executor, id, importacao,
  integrar, PARCIAL, poolNaTransacao, validarAgora, type Cenario, type Servico, comSalaoEscolhido,
} from "../../scripts/integracao-importados-test-support.ts";
import { idSalaoFixture } from "../../scripts/guarda-salao-fixture-test-support.ts";
/** Guarda de escritores de salão (camada C): as escritas de salão desta suíte levam a marca da fixture. */
const ARQUIVO_FIXTURE = "lib/equipe/equipe-fluxos-reais.postgres.test.ts";

/**
 * Equipe da festa (M02-F1, rodada 1, prova 3) pelos FLUXOS REAIS no PostgreSQL DESCARTÁVEL (modelo 167), sem
 * session_replication_role nos fluxos (exceção no fim desta lista): contrato histórico integrado pelo serviço real da importação (que cria a
 * Festa), remarcação pelos serviços reais (nova versão → editar festa → assinaturas Kidmais e cliente → aplicação),
 * cancelamento real (comandarFesta) e equipe pelo serviço real. Dados 100% sintéticos.
 *  - só a hora final mudando pede revisão e mostra o fim;
 *  - troca de salão na remarcação pede revisão e mostra o salão antes e depois, com data, início e fim;
 *  - cancelamento × edição da equipe em duas conexões, nas duas ordens (a segunda fica comprovadamente esperando);
 *  - remarcação aceita pelo cliente × remoção dos dados a pedido, nas duas ordens. Só aqui a fixture usa session_replication_role, e só
 *    para envelhecer a festa já contratada: o serviço não formaliza festa no passado.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const HORA = { inicio: "10:00", fim: "22:00" };
const ctxOp = () => ({ requestId: randomUUID(), ip: null, userAgent: "equipe-fluxos-reais" });
type Operar = Parameters<typeof congelarEAssinarKidmais>[1];
type R = Record<string, unknown>;
type Revisar = null | { mudou: string[]; antes: R; depois: R };
type Vaga = { id: string; revisao: number; encerrada: boolean; revisar: Revisar; titular: null | { prestadorId: string } };
type Equipe = { versaoId: string; vagas: Vaga[]; pendentes: R; eventos: Array<{ tipo: string; dados: R }> };
type Eq = {
  consultarEquipeDaFesta(festaId: string, ctx: unknown): Promise<Equipe>;
  comandarEquipe(festaId: string, raw: unknown, ctx: unknown): Promise<R>;
  comandarPrestador(raw: unknown, ctx: unknown): Promise<R & { prestadorId: string }>;
};
type Rem = {
  consultarRemocao(id: string, ctx: unknown): Promise<{ revisao: number; nomeFicaAte: string | null; impede: string | null }>;
  removerDados(id: string, raw: unknown, ctx: unknown): Promise<R>;
};
type Festas = { comandarFesta(id: string, raw: unknown, ctx: unknown): Promise<R> };

let a: Client;
/** A suíte roda no modelo 167 e também no 165 (sem a 167): a remarcação e a concorrência exigem a 167; a prova 1 roda nos dois. */
let tem167 = false;
const SQL_DA_EQUIPE = /festa_vagas|festa_designacoes|festa_equipe_eventos|\bprestadores\b|kidmais167/i;
const adiado = () => { let liberar!: () => void; const p = new Promise<void>((r) => { liberar = r; }); return { p, liberar }; };
const pid = async (c: Client) => Number((await c.query("SELECT pg_backend_pid() AS p")).rows[0].p);
async function esperarBloqueio(obs: Client, alvo: number, bloqueador: number) {
  for (let i = 0; i < 500; i++) {
    await obs.query("SELECT pg_stat_clear_snapshot()");
    if ((await obs.query("SELECT $2::int = ANY (pg_blocking_pids($1::int)) AS b", [alvo, bloqueador])).rows[0]?.b) return;
    await new Promise((fim) => setTimeout(fim, 10));
  }
  throw new Error(`backend ${alvo} não ficou bloqueado por ${bloqueador}`);
}

async function configurar(c: Cenario, tipo: "POR_HORARIO" | "POR_SALAO") {
  await a.query(`INSERT INTO agenda_escopo_config (empresa_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por)
                 VALUES ($1::uuid, 'FIXO', $2, NULL, 0, $3::uuid)`, [c.empresa, tipo, c.usuario]);
}
async function modeloContrato(c: Cenario) {
  const conteudo = {
    titulo: "Contrato de Festa Equipe", contratada: { nome: "Buffet Equipe Sintético Ltda", documento: "11.222.333/0001-81", endereco: "Rua Teste, 167", representante: "Pessoa Teste" },
    preambulo: [], clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} para {{contratante.nome}}." }], observacoes: [], cidadeAssinatura: "Cidade Teste",
  };
  await a.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, 1, $2::jsonb, $3, $4::uuid)`,
    [c.empresa, JSON.stringify(conteudo), "a".repeat(64), c.usuario]);
}
/** Capacidades da Festa para o operador do cenário (consulta, operação e correção). */
async function capacidades(c: Cenario) {
  for (const cap of ["FESTA_CONSULTAR", "FESTA_OPERAR", "FESTA_CORRIGIR"])
    await a.query(`INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture equipe reais')`,
      [c.empresa, c.membership, cap, c.usuario]);
}

/** Contrato histórico integrado pelo serviço real (cria a Festa) e a remarcação pelos serviços reais. */
async function contratada(c: Cenario, nativo: Awaited<ReturnType<typeof catalogoNativo>>, data: string) {
  const s = carregar<Servico>("lib/contratos/integracao-importados/servico.ts");
  const { coreNativo } = carregar<typeof import("../contratos/integracao-importados/composicao.ts")>("lib/contratos/integracao-importados/composicao.ts");
  const adm = carregar<typeof import("../contratos/services/administrativo.service.ts")>("lib/contratos/services/administrativo.service.ts");
  const rs = carregar<typeof import("../fechamentos/services/revisao-operacional.service.ts")>("lib/fechamentos/services/revisao-operacional.service.ts");
  const operar = adm.operarContrato as unknown as Operar;
  const ev = { data, ...HORA };
  const imp = await importacao(a, c, ev);
  const cpf = await completarCliente(a, imp.cliente);
  const r = await integrar(s, coreNativo, a, c, imp.id, await comSalaoEscolhido(s, a, c, imp.id, decisoes(c, ev, PARCIAL())));
  await validarAgora(a);
  const fechamento = (await a.query<{ id: string }>(`SELECT fechamento_id::text id FROM contratos WHERE id = $1`, [r.contratoId])).rows[0].id;
  const festaId = (await a.query<{ id: string }>(`SELECT id::text FROM festas WHERE contrato_id = $1::uuid AND invalidada_em IS NULL`, [r.contratoId])).rows[0].id;
  const tx = executor(a);
  const prepararRemarcacao = async (motivo: string, destino: string, hora: { inicio: string; fim: string }, turnoDestino: string | null = null) => {
    const vigente = (await a.query<{ v: string }>(`SELECT versao_vigente_id::text v FROM contrato_fluxos WHERE contrato_id = $1`, [r.contratoId])).rows[0].v;
    await operar(vigente, { acao: "nova_versao", tipo: "NOVA_VERSAO", motivo, chaveCriacao: randomUUID() }, c.token, ctxOp(), c.empresa);
    const v2 = (await a.query<{ id: string }>(`SELECT versao_em_preparacao_id::text id FROM contrato_fluxos WHERE contrato_id = $1`, [r.contratoId])).rows[0].id;
    const fonte = (await rs.fontesPreparacao(v2, tx))!;
    const revisao = (await a.query<{ revisao: number }>(`SELECT revisao FROM contrato_edicoes WHERE contrato_versao_id = $1`, [v2])).rows[0].revisao;
    const turno = turnoDestino ?? (await a.query<{ c: string }>(`SELECT configuracao_agenda_id::text c FROM fechamentos WHERE id = $1`, [fechamento])).rows[0].c;
    await operar(v2, { acao: "editar_festa", revisao, motivo, fonteHash: fonte.fonteHash, pacoteId: c.pacote, convidados: 50,
      dataEvento: destino, configuracaoAgendaId: turno, horarioInicio: hora.inicio, horarioFim: hora.fim, adicionais: fonte.adicionais,
      idadeAniversarianteEvento: 6, temaFesta: "Circo", buffetStatus: "PENDENTE", buffetSalgados: "", buffetBebidas: "", buffetDoces: "", buffetBolo: "", buffetOutros: "",
      observacoesEquipe: "Equipe reais" }, c.token, ctxOp(), c.empresa);
    await congelarEAssinarKidmais(a, operar, v2, c.empresa, c.token, nativo.tokenRepresentante);
    return v2;
  };
  const remarcar = async (...x: Parameters<typeof prepararRemarcacao>) => {
    const v2 = await prepararRemarcacao(...x);
    await assinarComoCliente(r.contratoId, cpf);
    await validarAgora(a);
    return v2;
  };
  return { contrato: r.contratoId, fechamento, festaId, cpf, prepararRemarcacao, remarcar };
}

/** Cenário numa transação com os serviços apontados para ela e COMMIT real no fim (como a suíte da 094). */
async function comCommit<T>(corpo: () => Promise<T>) {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try {
    const r = await corpo();
    await a.query("COMMIT");
    return r;
  } catch (error) {
    await a.query("ROLLBACK");
    throw error;
  } finally {
    restaurarAmbiente();
    restaurarPool();
  }
}

const ctxDe = (c: Cenario) => ({ token: c.token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null });

test.before(async () => {
  process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED = "true";
  process.env.EQUIPE_ENABLED = "true";
  if (!opt()) return;
  a = await conectarDescartavel();
  tem167 = (await a.query("SELECT to_regclass('public.festa_vagas') IS NOT NULL AS t")).rows[0].t === true;
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

test("prova 3: remarcação real — só a hora final e troca de salão pedem revisão e mostram data, início, fim e salão", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!tem167) return t.skip("exige a 167");
  const eq = carregar<Eq>("lib/equipe/service.ts");
  const D1 = dia(140), D2 = dia(141);
  const r = await comCommit(async () => {
    const c = await cenario(a, 0);
    const nativo = await catalogoNativo(a, c);
    await modeloContrato(c);
    await configurar(c, "POR_SALAO");
    await capacidades(c);
    const salao = (nome: string, ordem: number) => id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem, ativo) VALUES ($1::uuid, $2, $3, true) RETURNING id`, [c.empresa, nome, ordem]);
    const S1 = await salao("Salão Azul sintético", 1), S2 = await salao("Salão Verde sintético", 2);
    for (const s of [S1, S2]) await a.query(`INSERT INTO pacote_saloes (pacote_id, salao_id) VALUES ($1::uuid, $2::uuid)`, [c.pacote, s]);
    const F = await contratada(c, nativo, D1);
    assert.equal((await a.query(`SELECT salao_id::text s FROM fechamentos WHERE id = $1`, [F.fechamento])).rows[0].s, S1, "formalização escolheu o primeiro salão");
    const versao1 = (await eq.consultarEquipeDaFesta(F.festaId, ctxDe(c))).versaoId;
    const prestador = await eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo: "PESSOA", nome: "Lia Fluxo Real Sintética", funcoes: ["Monitor"] }, ctxDe(c));
    const vaga = (await eq.comandarEquipe(F.festaId, { acao: "criar_vaga", chave: randomUUID(), versaoId: versao1, funcao: "Monitor", data: D1, horaInicio: HORA.inicio, horaFim: HORA.fim }, ctxDe(c)) as { vagaId: string }).vagaId;
    await eq.comandarEquipe(F.festaId, { acao: "designar", chave: randomUUID(), versaoId: versao1, vagaId: vaga, revisao: 1, prestadorId: prestador.prestadorId }, ctxDe(c));

    // 1) Remarcação real mudando SÓ a hora final (mesma data, mesmo salão): a agenda só oferece horários de turno, então o
    //    destino é um segundo turno 10:00–21:00 (global, depois do do cenário na ordem), com o mesmo catálogo.
    const turnoCurto = await id(a, `INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, ordem_exibicao) VALUES ($1, 'Agenda curta equipe', '10:00', '21:00', 100) RETURNING id`, [`EQ${randomUUID().slice(0, 8).toUpperCase()}`]);
    await catalogoNoTurno(a, c, turnoCurto);
    const v2 = await F.remarcar("Família pediu para terminar mais cedo", D1, { inicio: HORA.inicio, fim: "21:00" }, turnoCurto);
    let e = await eq.consultarEquipeDaFesta(F.festaId, ctxDe(c));
    assert.equal(e.versaoId, v2, "versão vigente nova");
    let rv = e.vagas.find((x) => x.id === vaga)!.revisar;
    assert.ok(rv, "só o fim mudou: a vaga pede revisão");
    assert.deepEqual(rv!.mudou, ["fim"]);
    assert.deepEqual([rv!.antes.data, rv!.antes.inicio, rv!.antes.fim, rv!.depois.data, rv!.depois.inicio, rv!.depois.fim], [D1, HORA.inicio, HORA.fim, D1, HORA.inicio, "21:00"]);
    const rev1 = e.vagas.find((x) => x.id === vaga)!.revisao;
    await eq.comandarEquipe(F.festaId, { acao: "revisar_turno", chave: randomUUID(), versaoId: v2, vagaId: vaga, revisao: rev1, data: D1, horaInicio: HORA.inicio, horaFim: "21:00" }, ctxDe(c));
    assert.equal((await eq.consultarEquipeDaFesta(F.festaId, ctxDe(c))).vagas.find((x) => x.id === vaga)!.revisar, null);

    // 2) Remarcação real para D2 com o salão de origem ocupado: o serviço escolhe o outro salão.
    await idSalaoFixture(a, ARQUIVO_FIXTURE, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
        categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, status, salao_id)
      SELECT $1::date, $2::time, $3::time, $4::uuid, $5::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 10, 10, 100, 100, 100,
             'ATENDIMENTO_KIDMAIS', NULL, 'AGUARDANDO_CONTRATO', $7::uuid FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $6::uuid LIMIT 1 RETURNING fechamentos.id`,
    [D2, HORA.inicio, HORA.fim, (await a.query<{ c: string }>(`SELECT configuracao_agenda_id::text c FROM fechamentos WHERE id = $1`, [F.fechamento])).rows[0].c, c.empresa, c.pacote, S1]).then(async (x) => {
      await a.query(`UPDATE fechamentos SET status = 'CONFIRMADO' WHERE id = $1::uuid`, [x]);
      await validarAgora(a);
    });
    const v3 = await F.remarcar("Remarcação para outro dia", D2, { inicio: HORA.inicio, fim: "21:00" }, turnoCurto);
    assert.equal((await a.query(`SELECT salao_id::text s FROM fechamentos WHERE id = $1`, [F.fechamento])).rows[0].s, S2, "festa aplicada no outro salão");
    e = await eq.consultarEquipeDaFesta(F.festaId, ctxDe(c));
    rv = e.vagas.find((x) => x.id === vaga)!.revisar;
    assert.ok(rv, "troca de data e de salão pede revisão");
    assert.deepEqual(rv!.mudou, ["data", "salao"]);
    assert.deepEqual([rv!.antes.salao, rv!.depois.salao], ["Salão Azul sintético", "Salão Verde sintético"], "mostra o salão antes e depois");
    assert.deepEqual([rv!.antes.estabelecimento, rv!.depois.estabelecimento], [null, null], "sem troca de estabelecimento");
    assert.deepEqual([rv!.antes.data, rv!.antes.inicio, rv!.antes.fim, rv!.depois.data, rv!.depois.inicio, rv!.depois.fim], [D1, HORA.inicio, "21:00", D2, HORA.inicio, "21:00"]);
    // Designar/editar antes de revisar é recusado; a revisão grava a nova referência.
    await assert.rejects(eq.comandarEquipe(F.festaId, { acao: "editar_vaga", chave: randomUUID(), versaoId: v3, vagaId: vaga, revisao: e.vagas.find((x) => x.id === vaga)!.revisao, funcao: "Monitor", data: D2, horaInicio: HORA.inicio, horaFim: "21:00" }, ctxDe(c)), /revise o turno/);
    await eq.comandarEquipe(F.festaId, { acao: "revisar_turno", chave: randomUUID(), versaoId: v3, vagaId: vaga, revisao: e.vagas.find((x) => x.id === vaga)!.revisao, data: D2, horaInicio: HORA.inicio, horaFim: "21:00" }, ctxDe(c));
    e = await eq.consultarEquipeDaFesta(F.festaId, ctxDe(c));
    assert.equal(e.vagas.find((x) => x.id === vaga)!.revisar, null);
    assert.equal(e.vagas.find((x) => x.id === vaga)!.titular?.prestadorId, prestador.prestadorId, "titular mantido");
    return { festaId: F.festaId, vaga, S2 };
  });
  // Conferência por outra conexão, depois do COMMIT.
  const b = await conectarDescartavel({ travar: false });
  try {
    const v = (await b.query(`SELECT ref_data::text d, to_char(ref_fim, 'HH24:MI') fim, ref_salao_id::text s, encerrada_em FROM festa_vagas WHERE id = $1::uuid`, [r.vaga])).rows[0];
    assert.deepEqual([v.d, v.fim, v.s, v.encerrada_em], [D2, "21:00", r.S2, null], "referência gravada com data, fim e salão novos");
    assert.equal(Number((await b.query(`SELECT count(*) n FROM festa_equipe_eventos WHERE festa_id = $1::uuid AND tipo = 'TURNO_REVISADO'`, [r.festaId])).rows[0].n), 2);
  } finally {
    await encerrarDescartavel(b, false);
  }
});

test("prova 3: cancelamento real × edição da equipe em duas conexões, nas duas ordens; nada volta a parecer vigente", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!tem167) return t.skip("exige a 167");
  const eq = carregar<Eq>("lib/equipe/service.ts");
  const festas = carregar<Festas>("lib/festas/service.ts");
  // Duas festas reais (contratos integrados e COMMITados), cada uma com uma vaga e um titular.
  const base = await comCommit(async () => {
    const c = await cenario(a, 0);
    const nativo = await catalogoNativo(a, c);
    await modeloContrato(c);
    await capacidades(c);
    const prestador = await eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo: "PESSOA", nome: "Mia Concorrência Sintética", funcoes: ["Monitor"] }, ctxDe(c));
    const festasCriadas: Array<{ festaId: string; versao: string; vaga: string; data: string }> = [];
    for (const n of [150, 151]) {
      const data = dia(n);
      const F = await contratada(c, nativo, data);
      const versao = (await eq.consultarEquipeDaFesta(F.festaId, ctxDe(c))).versaoId;
      const vaga = (await eq.comandarEquipe(F.festaId, { acao: "criar_vaga", chave: randomUUID(), versaoId: versao, funcao: "Monitor", data, horaInicio: HORA.inicio, horaFim: HORA.fim }, ctxDe(c)) as { vagaId: string }).vagaId;
      await eq.comandarEquipe(F.festaId, { acao: "designar", chave: randomUUID(), versaoId: versao, vagaId: vaga, revisao: 1, prestadorId: prestador.prestadorId }, ctxDe(c));
      festasCriadas.push({ festaId: F.festaId, versao, vaga, data });
    }
    return { c, festas: festasCriadas };
  });

  // Duas "telas" (conexões próprias) com o pool da aplicação roteado por AsyncLocalStorage, e uma barreira por SQL.
  const t1 = await conectarDescartavel({ travar: false });
  const t2 = await conectarDescartavel({ travar: false });
  const obs = await conectarDescartavel({ travar: false });
  const g = globalThis as { __kidmaisPgPool?: unknown };
  const anterior = g.__kidmaisPgPool;
  const tela = new AsyncLocalStorage<Client>();
  let barreira: { conexao: Client; trecho: RegExp; chegou: ReturnType<typeof adiado>; seguir: ReturnType<typeof adiado> } | null = null;
  const conexaoDa = (cx: Client) => ({ async query(sql: string, v?: unknown[]) {
    const r = await cx.query(sql, v);
    if (barreira && barreira.conexao === cx && barreira.trecho.test(sql)) { const bb = barreira; barreira = null; bb.chegou.liberar(); await bb.seguir.p; }
    return r;
  }, release() {} });
  g.__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => (tela.getStore() ?? t1).query(sql, v), connect: async () => conexaoDa(tela.getStore() ?? t1) };
  const naTela = <T>(cx: Client, f: () => Promise<T>) => tela.run(cx, f);
  const resultado = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => `${(e as { status?: number }).status}:${(e as Error).message}`);
  const { c } = base;
  try {
    for (const [i, ordem] of (["edição primeiro", "cancelamento primeiro"] as const).entries()) {
      const f = base.festas[i];
      const revFesta = Number((await obs.query("SELECT revisao FROM festas WHERE id = $1::uuid", [f.festaId])).rows[0].revisao);
      const cancelar = (cx: Client) => naTela(cx, () => festas.comandarFesta(f.festaId, { acao: "cancelar_contratacao", chave: randomUUID(), revisao: revFesta, versaoId: f.versao, motivo: "Família desistiu (sintético)" }, ctxDe(c)));
      const editar = (cx: Client) => naTela(cx, () => eq.comandarEquipe(f.festaId, { acao: "editar_vaga", chave: randomUUID(), versaoId: f.versao, vagaId: f.vaga, revisao: 2, funcao: "Monitor líder", data: f.data, horaInicio: HORA.inicio, horaFim: HORA.fim }, ctxDe(c)));
      const [primeira, segunda] = ordem === "edição primeiro" ? [t1, t2] : [t2, t1];
      barreira = { conexao: primeira, trecho: ordem === "edição primeiro" ? /INSERT INTO festa_equipe_eventos/ : /UPDATE festa_vagas SET encerrada_em/, chegou: adiado(), seguir: adiado() };
      const bb = barreira;
      const vence = resultado(ordem === "edição primeiro" ? editar(primeira) : cancelar(primeira));
      await bb.chegou.p;
      const perde = resultado(ordem === "edição primeiro" ? cancelar(segunda) : editar(segunda));
      await esperarBloqueio(obs, await pid(segunda), await pid(primeira));
      bb.seguir.liberar();
      const [rv, rp] = [await vence, await perde];
      assert.equal(rv, "ok", `${ordem}: a primeira grava`);
      if (ordem === "edição primeiro") assert.equal(rp, "ok", "o cancelamento espera e conclui depois da edição");
      else assert.match(rp, /^409:.*Contratação cancelada/, "a edição espera e é recusada depois do cancelamento");
      // Outra conexão confere: contratação cancelada, vaga e designação encerradas, um evento de encerramento.
      assert.equal((await obs.query("SELECT status FROM contratos c JOIN festas f ON f.contrato_id = c.id WHERE f.id = $1::uuid", [f.festaId])).rows[0].status, "CANCELADO");
      const v = (await obs.query("SELECT funcao, encerrada_em IS NOT NULL enc FROM festa_vagas WHERE id = $1::uuid", [f.vaga])).rows[0];
      assert.deepEqual(v, { funcao: ordem === "edição primeiro" ? "Monitor líder" : "Monitor", enc: true }, ordem);
      assert.equal(Number((await obs.query("SELECT count(*) n FROM festa_designacoes WHERE vaga_id = $1::uuid AND fim_vigencia IS NULL", [f.vaga])).rows[0].n), 0, `${ordem}: nenhuma designação aberta`);
      assert.equal(Number((await obs.query("SELECT count(*) n FROM festa_equipe_eventos WHERE festa_id = $1::uuid AND tipo = 'EQUIPE_ENCERRADA_CANCELAMENTO'", [f.festaId])).rows[0].n), 1, `${ordem}: um encerramento`);
      const tipos = (await obs.query("SELECT tipo FROM festa_equipe_eventos WHERE festa_id = $1::uuid ORDER BY criado_em, id", [f.festaId])).rows.map((x) => x.tipo);
      assert.deepEqual(tipos.filter((x) => x === "VAGA_ATUALIZADA").length, ordem === "edição primeiro" ? 1 : 0, `${ordem}: a edição recusada não grava evento`);
      const e = await naTela(t1, () => eq.consultarEquipeDaFesta(f.festaId, ctxDe(c)));
      assert.ok(e.vagas.every((x) => x.encerrada && x.titular === null && x.revisar === null), `${ordem}: tela sem nada vigente`);
    }
  } finally {
    g.__kidmaisPgPool = anterior;
    for (const cx of [t1, t2, obs]) await encerrarDescartavel(cx, false);
  }
});

test("remoção dos dados a pedido × remarcação aceita pelo cliente em duas conexões, nas duas ordens: a empresa travada põe uma depois da outra", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!tem167) return t.skip("exige a 167");
  const eq = carregar<Eq>("lib/equipe/service.ts");
  const rem = carregar<Rem>("lib/equipe/remocao-dados.ts");
  const { hashSnapshotContrato } = carregar<typeof import("../contratos/services/snapshot-core.ts")>("lib/contratos/services/snapshot-core.ts");
  // Duas festas reais que já terminaram, cada uma com a sua pessoa escalada e uma remarcação para o futuro à espera do cliente.
  const base = await comCommit(async () => {
    const c = await cenario(a, 0);
    const nativo = await catalogoNativo(a, c);
    await modeloContrato(c);
    await capacidades(c);
    // Só a Gestão remove dados: a representante do cenário, com as mesmas capacidades da Festa.
    const gestao = { ...c, token: nativo.tokenRepresentante, membership: nativo.representante.membershipId };
    await capacidades(gestao);
    const casos: Array<{ contrato: string; cpf: string; pessoa: string; nova: string }> = [];
    for (const n of [170, 172]) {
      const data = dia(n), passada = dia(-10);
      const F = await contratada(c, nativo, data);
      const versao = (await eq.consultarEquipeDaFesta(F.festaId, ctxDe(c))).versaoId;
      const pessoa = (await eq.comandarPrestador({ acao: "criar", chave: randomUUID(), tipo: "PESSOA", nome: `Nia Remarcada ${n} Sintética`, telefone: "(61) 90000-7001", funcoes: ["Monitor"] }, ctxDe(c))).prestadorId;
      const vaga = (await eq.comandarEquipe(F.festaId, { acao: "criar_vaga", chave: randomUUID(), versaoId: versao, funcao: "Monitor", data, horaInicio: HORA.inicio, horaFim: HORA.fim }, ctxDe(c)) as { vagaId: string }).vagaId;
      await eq.comandarEquipe(F.festaId, { acao: "designar", chave: randomUUID(), versaoId: versao, vagaId: vaga, revisao: 1, prestadorId: pessoa }, ctxDe(c));
      await a.query("SET LOCAL session_replication_role = replica");
      const antes = (await a.query<{ s: { evento: R } }>("SELECT snapshot AS s FROM contrato_versoes WHERE id = $1::uuid", [versao])).rows[0].s;
      const envelhecido = { ...antes, evento: { ...antes.evento, data: passada } };
      await a.query("UPDATE contrato_versoes SET snapshot = $2::jsonb, snapshot_hash = $3 WHERE id = $1::uuid", [versao, JSON.stringify(envelhecido), hashSnapshotContrato(envelhecido as never)]);
      await a.query("UPDATE festa_vagas SET inicio = inicio - $2::int * interval '1 day', fim = fim - $2::int * interval '1 day', ref_data = $3::date WHERE id = $1::uuid", [vaga, n + 10, passada]);
      await a.query("UPDATE festa_designacoes SET inicio_vigencia = inicio_vigencia - interval '20 days' WHERE vaga_id = $1::uuid", [vaga]);
      await a.query("SET LOCAL session_replication_role = origin");
      const nova = await F.prepararRemarcacao("Família remarcou a festa", dia(n + 1), HORA, nativo.turno);
      casos.push({ contrato: F.contrato, cpf: F.cpf, pessoa, nova });
    }
    return { gestao, casos };
  });

  const abertas: Client[] = [];
  const abrir = async () => { const cx = await conectarDescartavel({ travar: false }); abertas.push(cx); return cx; };
  const g = globalThis as { __kidmaisPgPool?: unknown };
  const anterior = g.__kidmaisPgPool;
  const restaurarAmbiente = ambienteAssinatura();
  const tela = new AsyncLocalStorage<Client>();
  let barreira: { conexao: Client; trecho: RegExp; chegou: ReturnType<typeof adiado>; seguir: ReturnType<typeof adiado> } | null = null;
  // A segunda avisa quando pede a linha da empresa: só daí em diante faz sentido procurar o bloqueio.
  let pediuEmpresa: { conexao: Client; aviso: ReturnType<typeof adiado> } | null = null;
  const conexaoDa = (cx: Client) => ({ async query(sql: string, v?: unknown[]) {
    if (pediuEmpresa?.conexao === cx && /FROM empresas WHERE id = \$1::uuid FOR (KEY SHARE|UPDATE)/.test(sql)) pediuEmpresa.aviso.liberar();
    const r = await cx.query(sql, v);
    if (barreira && barreira.conexao === cx && barreira.trecho.test(sql)) { const bb = barreira; barreira = null; bb.chegou.liberar(); await bb.seguir.p; }
    return r;
  }, release() {} });
  const naTela = <T>(cx: Client, f: () => Promise<T>) => tela.run(cx, f);
  const resultado = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => `${(e as { status?: number }).status}:${(e as Error).message}`);
  const { gestao, casos } = base;
  try {
    const t1 = await abrir(), t2 = await abrir(), obs = await abrir();
    g.__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => (tela.getStore() ?? t1).query(sql, v), connect: async () => conexaoDa(tela.getStore() ?? t1) };
    const pid1 = await pid(t1), pid2 = await pid(t2);
    for (const [i, ordem] of (["remarcação primeiro", "remoção primeiro"] as const).entries()) {
      const f = casos[i], remarca = ordem === "remarcação primeiro";
      const { impede, ...visto } = await naTela(t1, () => rem.consultarRemocao(f.pessoa, ctxDe(gestao)));
      assert.equal(impede, null, `${ordem}: com a festa terminada, a tela oferece a remoção`);
      const aceitar = (cx: Client) => naTela(cx, () => assinarComoCliente(f.contrato, f.cpf));
      const remover = (cx: Client) => naTela(cx, () => rem.removerDados(f.pessoa, { chave: randomUUID(), ...visto }, ctxDe(gestao)));
      // A primeira para já no ponto decisivo: a versão nova gravada sem commit, ou o cadastro preso antes da decisão.
      const bb = { conexao: t1, trecho: remarca ? /UPDATE contrato_fluxos SET versao_vigente_id/ : /FROM prestadores WHERE .* FOR UPDATE/, chegou: adiado(), seguir: adiado() };
      barreira = bb;
      const vence = resultado(remarca ? aceitar(t1) : remover(t1));
      await Promise.race([bb.chegou.p, vence.then((r) => { throw new Error(`${ordem}: terminou sem passar pela barreira (${r})`); })]);
      const aviso = adiado();
      pediuEmpresa = { conexao: t2, aviso };
      const perde = resultado(remarca ? remover(t2) : aceitar(t2));
      try {
        await Promise.race([aviso.p.then(() => esperarBloqueio(obs, pid2, pid1)), perde.then((r) => { throw new Error(`${ordem}: a segunda não esperou (${r})`); })]);
      } finally { bb.seguir.liberar(); await Promise.all([vence, perde]); }
      assert.equal(await vence, "ok", `${ordem}: a primeira grava`);
      const rp = await perde;
      const vigente = (await obs.query("SELECT versao_vigente_id::text v FROM contrato_fluxos WHERE contrato_id = $1::uuid", [f.contrato])).rows[0].v;
      assert.equal(vigente, f.nova, `${ordem}: a remarcação vale`);
      const p = (await obs.query("SELECT telefone, ativo FROM prestadores WHERE id = $1::uuid", [f.pessoa])).rows[0];
      if (remarca) {
        assert.match(rp, /^409:.*ainda está escalada/, "a remoção espera e decide pela data nova");
        assert.equal(p.ativo, true); assert.ok(p.telefone, "os dados continuam");
      } else {
        assert.equal(rp, "ok", "o aceite espera e conclui, sem deadlock");
        assert.deepEqual(p, { telefone: null, ativo: false }, "a remoção foi concluída antes da remarcação");
      }
    }
  } finally {
    restaurarAmbiente();
    g.__kidmaisPgPool = anterior;
    for (const cx of abertas) await encerrarDescartavel(cx, false);
  }
});

test("prova 1: cancelamento real pelo comandarFesta sem consultar a equipe (chave desligada; e, sem a 167, chave ligada só confere a existência)", { skip: !opt(), timeout: 600_000 }, async () => {
  const festas = carregar<Festas>("lib/festas/service.ts");
  const casos: Array<{ chave: string; esperado: "nada" | "so-existencia" }> = [{ chave: "false", esperado: "nada" }];
  if (!tem167) casos.push({ chave: "true", esperado: "so-existencia" });
  const financeiro = async () => {
    const r: Record<string, string> = {};
    for (const t of ["contas_pagar", "contas_receber", "pagamentos"]) {
      if ((await a.query("SELECT to_regclass($1) AS r", ["public." + t])).rows[0].r === null) continue;
      r[t] = (await a.query("SELECT count(*)::text n FROM public." + t)).rows[0].n;
    }
    return r;
  };
  try {
    for (const caso of casos) {
      const sql: string[] = [];
      const r = await comCommit(async () => {
        const c = await cenario(a, 0);
        const nativo = await catalogoNativo(a, c);
        await modeloContrato(c);
        await capacidades(c);
        const F = await contratada(c, nativo, dia(caso.chave === "false" ? 160 : 161));
        const versao = (await a.query("SELECT versao_vigente_id::text v FROM contrato_fluxos WHERE contrato_id = $1", [F.contrato])).rows[0].v;
        const revisao = Number((await a.query("SELECT revisao FROM festas WHERE id = $1::uuid", [F.festaId])).rows[0].revisao);
        const fin = await financeiro();
        process.env.EQUIPE_ENABLED = caso.chave;
        const original = a.query.bind(a) as (...x: unknown[]) => unknown;
        (a as unknown as { query: (...x: unknown[]) => unknown }).query = (...x: unknown[]) => {
          const q = x[0] as string | { text?: string };
          sql.push(typeof q === "string" ? q : String(q?.text ?? ""));
          return original(...x);
        };
        try {
          await festas.comandarFesta(F.festaId, { acao: "cancelar_contratacao", chave: randomUUID(), revisao, versaoId: versao, motivo: "Família desistiu (sintético)" }, ctxDe(c));
        } finally {
          (a as unknown as { query: unknown }).query = original;
          process.env.EQUIPE_ENABLED = "true";
        }
        assert.deepEqual(await financeiro(), fin, "o cancelamento com a equipe desligada não muda contagens financeiras");
        return F;
      });
      assert.equal((await a.query("SELECT status FROM contratos WHERE id = $1::uuid", [r.contrato])).rows[0].status, "CANCELADO", "cancelamento concluído");
      assert.ok(sql.length > 10, "o SQL do cancelamento foi capturado");
      const daEquipe = sql.filter((q) => SQL_DA_EQUIPE.test(q));
      if (caso.esperado === "nada") assert.deepEqual(daEquipe, [], "chave desligada: nenhuma consulta da equipe");
      else {
        assert.ok(daEquipe.length >= 1, "sem a 167, chave ligada confere a existência");
        assert.ok(daEquipe.every((q) => /^SELECT to_regclass\('public\.festa_equipe_eventos'\) IS NOT NULL AS ok$/.test(q.trim())), "só a conferência de existência, sem leitura nem escrita: " + daEquipe.join(" | "));
      }
    }
  } finally {
    process.env.EQUIPE_ENABLED = "true";
  }
});
