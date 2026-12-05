import assert from "node:assert/strict";
import test from "node:test";
import { carregarModulo } from "../acessos/teste-carregador.ts";
import type { BloqueioAgendaRecord, RegraCapacidadeAgenda } from "../disponibilidade/repositories/models.ts";
import { explicarImpedimentoCandidato, ocupacaoImpedeCandidato } from "../disponibilidade/services/availability.service.ts";
import type { DisponibilidadeDataPublica } from "../disponibilidade/services/models.ts";
import {
  AVISO_REMARCACAO,
  TEXTO_INDISPONIVEL,
  TEXTO_OCUPADO,
  TEXTO_SEM_SALAO,
  filtroUnidadeDoFechamento,
  montarCausas,
  ocupantesDoDia,
  ocupacoesComDetalhe,
  pertencimentoComprovado,
  type ContextoPertencimento,
  type DetalheOcupante,
  type EntradaCausas,
  type OcupacaoDoDia,
} from "./ocupantes-do-dia.ts";

/**
 * Etapa A do fechamento negociado, sem banco: a causa sai da mesma regra do candidato (R2-22), o pertencimento é um
 * critério separado do conflito (R2-21) e a rota do painel. Paridade com o banco: ocupantes-do-dia.postgres.test.ts.
 */

const EMPRESA = "11111111-1111-4111-8111-111111111111";
const OUTRA = "22222222-2222-4222-8222-222222222222";
const PRINCIPAL = "33333333-3333-4333-8333-333333333333";
const UNIDADE_B = "44444444-4444-4444-8444-444444444444";
const DIA = "2027-03-13";
const TARDE = { inicioMinutos: 14 * 60, fimMinutos: 18 * 60 };

const regra = (r: Partial<RegraCapacidadeAgenda> = {}): RegraCapacidadeAgenda => ({
  capacidadeTipo: "POR_HORARIO", limiteFestasDia: null, intervaloMinimoMinutos: 0, capacidadePorHorario: {},
  saloesPorHorario: {}, saloesDoEscopo: [], ...r,
});

const ocup = (id: string, inicio: string, fim: string, o: Partial<OcupacaoDoDia> = {}): OcupacaoDoDia => ({
  fechamentoId: id, data: DIA, horarioInicio: `${inicio}:00`, horarioFim: `${fim}:00`, configuracaoAgendaId: "T", salaoId: null,
  origem: "CONFIRMADA", revisaoId: null, empresaId: EMPRESA, estabelecimentoId: UNIDADE_B, ...o,
});

const contexto = (c: Partial<ContextoPertencimento> = {}): ContextoPertencimento => ({
  empresaId: EMPRESA, unidadeVista: UNIDADE_B, emRegime: false, principalId: null, ...c,
});

const detalhe = (d: Partial<DetalheOcupante> = {}): DetalheOcupante => ({
  contratante: "Ana Souza", aniversariante: "Bia", idade: 6, tema: "Fundo do mar", pacote: "Completa", convidados: 80,
  link: "/admin/festas/f1", garantidaAte: null, ...d,
});

const dia = (horarios: Array<[string, string, "DISPONIVEL" | "INDISPONIVEL"]>, configuracaoId = "T"): DisponibilidadeDataPublica => ({
  data: DIA,
  periodos: [{ configuracaoId, codigo: "TARDE", nome: "Tarde", horarioInicioPadrao: horarios[0][0], horarioFimPadrao: horarios[0][1],
    status: "INDISPONIVEL", horarios: horarios.map(([inicio, fim, status], i) => ({ inicio, fim, ajusteMinutos: i * 30, status })) }],
});

const entrada = (e: Partial<EntradaCausas>): EntradaCausas => ({
  dia: dia([["14:00", "18:00", "INDISPONIVEL"]]), regra: regra(), bloqueios: [], ocupacoes: [], contexto: contexto(),
  detalhes: new Map(), saloes: new Map(), ...e,
});

const causasDe = (e: EntradaCausas) => montarCausas(e)[0].horarios[0]?.causas;

test("explicador: mesma decisão de ocupacaoImpedeCandidato, com a regra que impediu", () => {
  const casos: Array<[RegraCapacidadeAgenda | null, OcupacaoDoDia[], string | null]> = [
    [null, [ocup("1", "15:00", "17:00")], "SOBREPOSICAO"],
    [regra({ intervaloMinimoMinutos: 60 }), [ocup("1", "18:30", "21:00")], "INTERVALO_MINIMO"],
    [regra({ intervaloMinimoMinutos: 60 }), [ocup("1", "19:00", "21:00")], null],
    [regra({ limiteFestasDia: 1 }), [ocup("1", "09:00", "11:00")], "LIMITE_DIARIO"],
    [regra({ capacidadePorHorario: { T: 2 } }), [ocup("1", "14:00", "18:00"), ocup("2", "14:00", "18:00")], "CAPACIDADE_HORARIO"],
    [regra({ capacidadePorHorario: { T: 2 } }), [ocup("1", "14:00", "18:00")], null],
    [regra(), [ocup("1", "15:00", "16:00", { configuracaoAgendaId: "M" })], "SOBREPOSICAO"],
  ];
  for (const [r, ocupacoes, esperado] of casos) {
    const e = explicarImpedimentoCandidato(r, "T", TARDE, ocupacoes);
    assert.equal(e.impedido, ocupacaoImpedeCandidato(r, "T", TARDE, ocupacoes));
    assert.equal(e.impedido, esperado !== null);
    assert.deepEqual([...new Set(e.ocupacoes.map((x) => x.regra))], esperado ? [esperado] : []);
  }
});

test("explicador por salão: festa em salão independente não é causa; combinado cruza os membros", () => {
  const conjuntos = { A: ["A"], B: ["B"], AB: ["A", "B"] };
  const r = regra({ capacidadeTipo: "POR_SALAO", saloesDoEscopo: ["A", "B", "AB"], conjuntos });
  // Pacote só em A: A ocupado impede; a festa em B (independente) não é causa.
  const ocupacoes = [ocup("1", "14:00", "18:00", { salaoId: "A" }), ocup("2", "14:00", "18:00", { salaoId: "B" })];
  const soA = explicarImpedimentoCandidato(r, "T", TARDE, ocupacoes, ["A"]);
  assert.equal(soA.impedido, true);
  assert.deepEqual(soA.ocupacoes.map((x) => x.ocupacao.fechamentoId), ["1"]);
  // Sem pacote: A, B e AB ocupados pelas duas festas → as duas são causa.
  assert.deepEqual(explicarImpedimentoCandidato(r, "T", TARDE, ocupacoes).ocupacoes.map((x) => x.ocupacao.fechamentoId), ["1", "2"]);
  // Só A ocupado: B livre → disponível, nenhuma causa.
  assert.deepEqual(explicarImpedimentoCandidato(r, "T", TARDE, [ocupacoes[0]]), { impedido: false, semSalao: false, ocupacoes: [] });
  // Nenhum salão candidato elegível: impedido sem ocupação (motivo, não festa).
  assert.deepEqual(explicarImpedimentoCandidato(regra({ capacidadeTipo: "POR_SALAO", saloesDoEscopo: [], conjuntos }), "T", TARDE, []),
    { impedido: true, semSalao: true, ocupacoes: [] });
});

test("explicador: impedimentos simultâneos são todos listados (Etapa A r1, Astra P2-2/P3-1)", () => {
  const ids = (e: ReturnType<typeof explicarImpedimentoCandidato>) => e.ocupacoes.map((x) => [x.ocupacao.fechamentoId, x.ocupacao.configuracaoAgendaId, x.regra]);
  // M sobreposta e T no próprio horário com capacidade 1: as duas impedem e as duas aparecem.
  const m = ocup("m", "15:00", "16:00", { configuracaoAgendaId: "M" });
  const t = ocup("t", "14:00", "18:00");
  const ambos = explicarImpedimentoCandidato(regra(), "T", TARDE, [m, t]);
  assert.equal(ambos.impedido, true);
  assert.deepEqual(ids(ambos), [["m", "M", "SOBREPOSICAO"], ["t", "T", "SOBREPOSICAO"]]);
  // Tirar só M ainda deixa T impedindo (a lista antiga, só com M, não bastava); tirar as duas libera.
  assert.equal(ocupacaoImpedeCandidato(regra(), "T", TARDE, [t]), true);
  assert.equal(ocupacaoImpedeCandidato(regra(), "T", TARDE, []), false);

  // Capacidade 2: duas projeções do mesmo fechamento (confirmada + remarcação) contam um; não impede.
  const cap2 = regra({ capacidadePorHorario: { T: 2 } });
  const mesma = [ocup("1", "14:00", "18:00"), ocup("1", "14:00", "18:00", { origem: "REVISAO_DESTINO", revisaoId: "r1" })];
  assert.deepEqual(explicarImpedimentoCandidato(cap2, "T", TARDE, mesma), { impedido: false, semSalao: false, ocupacoes: [] });
  assert.equal(ocupacaoImpedeCandidato(cap2, "T", TARDE, mesma), false);
  // Com um segundo fechamento, a capacidade esgota e as três projeções são causa.
  const cheio = explicarImpedimentoCandidato(cap2, "T", TARDE, [...mesma, ocup("2", "14:00", "18:00")]);
  assert.equal(cheio.impedido, true);
  assert.deepEqual(ids(cheio), [["1", "T", "CAPACIDADE_HORARIO"], ["1", "T", "CAPACIDADE_HORARIO"], ["2", "T", "CAPACIDADE_HORARIO"]]);
  // Capacidade 2 com M sobreposta e duas em T: as três aparecem; tirar M deixa a capacidade impedindo.
  const tres = [m, ocup("a", "14:00", "18:00"), ocup("b", "14:00", "18:00")];
  const e3 = explicarImpedimentoCandidato(cap2, "T", TARDE, tres);
  assert.deepEqual(ids(e3), [["m", "M", "SOBREPOSICAO"], ["a", "T", "CAPACIDADE_HORARIO"], ["b", "T", "CAPACIDADE_HORARIO"]]);
  assert.equal(ocupacaoImpedeCandidato(cap2, "T", TARDE, tres.slice(1)), true);

  // Por salão: A e B ocupados (sem pacote) → as duas festas são causa; tirar só uma libera.
  const conjuntos = { A: ["A"], B: ["B"] };
  const rs = regra({ capacidadeTipo: "POR_SALAO", saloesDoEscopo: ["A", "B"], conjuntos });
  const saloes = [ocup("x", "14:00", "18:00", { salaoId: "A" }), ocup("y", "15:00", "17:00", { salaoId: "B" })];
  assert.deepEqual(explicarImpedimentoCandidato(rs, "T", TARDE, saloes).ocupacoes.map((x) => x.ocupacao.fechamentoId), ["x", "y"]);
  assert.equal(ocupacaoImpedeCandidato(rs, "T", TARDE, [saloes[0]]), false);
});

test("explicador: as causas bastam (tirá-las libera o horário) fora do limite diário", () => {
  // mulberry32: a congruência linear anterior (semente 7, bits baixos) quase só gerava listas vazias (Astra P3-1).
  let semente = 7;
  const sorte = (n: number) => {
    semente = (semente + 0x6d2b79f5) | 0;
    let x = Math.imul(semente ^ (semente >>> 15), 1 | semente);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return Math.floor((((x ^ (x >>> 14)) >>> 0) / 4294967296) * n);
  };
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const conjuntos = { A: ["A"], B: ["B"], AB: ["A", "B"] };
  const multiplas = { POR_HORARIO: 0, POR_SALAO: 0 };
  for (let i = 0; i < 3000; i++) {
    const r = regra({
      capacidadeTipo: sorte(2) ? "POR_SALAO" : "POR_HORARIO", intervaloMinimoMinutos: [0, 30, 60][sorte(3)],
      capacidadePorHorario: { T: 1 + sorte(2) }, saloesDoEscopo: ["A", "B", "AB"], conjuntos,
    });
    const ocupacoes = Array.from({ length: sorte(4) }, (_, k) => {
      const inicio = 600 + sorte(10) * 60;
      return ocup(String(k), hhmm(inicio), hhmm(inicio + 120 + sorte(3) * 60), {
        configuracaoAgendaId: sorte(4) ? "T" : "M", salaoId: [null, "A", "B", "AB"][sorte(4)],
      });
    });
    const e = explicarImpedimentoCandidato(r, "T", TARDE, ocupacoes);
    assert.equal(e.impedido, ocupacaoImpedeCandidato(r, "T", TARDE, ocupacoes));
    if (!e.impedido || e.semSalao) continue;
    assert.ok(e.ocupacoes.length > 0);
    if (new Set(e.ocupacoes.map((c) => c.ocupacao)).size > 1) multiplas[r.capacidadeTipo] += 1;
    const restantes = ocupacoes.filter((o) => !e.ocupacoes.some((c) => c.ocupacao === o));
    assert.equal(ocupacaoImpedeCandidato(r, "T", TARDE, restantes), false, JSON.stringify({ r, ocupacoes }));
  }
  // O sorteio precisa exercitar listas com várias ocupações nos dois tipos de capacidade.
  assert.ok(multiplas.POR_HORARIO > 50 && multiplas.POR_SALAO > 50, JSON.stringify(multiplas));
});

test("pertencimento: empresa e unidade vista, com a principal no regime da 139", () => {
  const o = (empresaId: string | null, estabelecimentoId: string | null) => ({ empresaId, estabelecimentoId });
  // Outra empresa ou sem empresa: nunca.
  assert.equal(pertencimentoComprovado(o(OUTRA, null), contexto()), false);
  assert.equal(pertencimentoComprovado(o(null, null), contexto()), false);
  // Unidade vista: só a própria; legado sem unidade não prova.
  assert.equal(pertencimentoComprovado(o(EMPRESA, UNIDADE_B), contexto({ unidadeVista: UNIDADE_B })), true);
  assert.equal(pertencimentoComprovado(o(EMPRESA, null), contexto({ unidadeVista: UNIDADE_B })), false);
  assert.equal(pertencimentoComprovado(o(EMPRESA, PRINCIPAL), contexto({ unidadeVista: UNIDADE_B })), false);
  // Regime: vista nula = principal; a nula é a principal; a B não.
  const regime = contexto({ unidadeVista: null, emRegime: true, principalId: PRINCIPAL });
  assert.equal(pertencimentoComprovado(o(EMPRESA, null), regime), true);
  assert.equal(pertencimentoComprovado(o(EMPRESA, PRINCIPAL), regime), false, "principal gravada pelo id não é o modelo da 139");
  assert.equal(pertencimentoComprovado(o(EMPRESA, UNIDADE_B), regime), false);
  assert.equal(pertencimentoComprovado(o(EMPRESA, null), contexto({ unidadeVista: null, emRegime: true, principalId: null })), false);
  // Fora do regime, vista nula (zero ou várias unidades agendáveis): nada prova, nem legado nulo nem unidade histórica
  // (Etapa A r1, Astra P1-1; R3-11). A unidade única entra pela vista que o resolvedor seleciona.
  const semVista = contexto({ unidadeVista: null });
  assert.equal(pertencimentoComprovado(o(EMPRESA, null), semVista), false);
  assert.equal(pertencimentoComprovado(o(EMPRESA, UNIDADE_B), semVista), false);
  assert.equal(pertencimentoComprovado(o(EMPRESA, PRINCIPAL), semVista), false);
});

test("filtro da unidade do fechamento: o SQL dos detalhes exige a mesma prova (Etapa A r1, Astra P1-2)", () => {
  assert.deepEqual(filtroUnidadeDoFechamento(contexto(), "$3"), { sql: "f.estabelecimento_id = $3::uuid", valor: UNIDADE_B });
  assert.deepEqual(filtroUnidadeDoFechamento(contexto({ unidadeVista: null, emRegime: true, principalId: PRINCIPAL }), "$3"),
    { sql: "f.estabelecimento_id IS NULL", valor: null });
  // Sem prova possível, nenhum detalhe é lido.
  assert.equal(filtroUnidadeDoFechamento(contexto({ unidadeVista: null }), "$3"), null);
  assert.equal(filtroUnidadeDoFechamento(contexto({ unidadeVista: null, emRegime: true, principalId: null }), "$3"), null);
});

test("causas: festa comprovada traz os dados; sem pertencimento só 'Horário ocupado'", () => {
  const festa = ocup("f1", "14:00", "18:00", { salaoId: "S1" });
  const detalhes = new Map([["F:f1", detalhe()]]);
  const saloes = new Map([["S1", "Salão Azul"]]);
  assert.deepEqual(causasDe(entrada({ ocupacoes: [festa], detalhes, saloes })), [{
    tipo: "FESTA", origem: "CONFIRMADA", regra: "SOBREPOSICAO", inicio: "14:00", fim: "18:00", salao: "Salão Azul", aviso: null, ...detalhe(),
  }]);
  // Outra empresa (conflito pelo mesmo_recurso, sem pertencimento): genérico, mesmo com detalhe no mapa.
  const alheia = { ...festa, empresaId: OUTRA };
  const generica = causasDe(entrada({ ocupacoes: [alheia], detalhes, saloes }));
  assert.deepEqual(generica, [{ tipo: "OCUPADO", texto: TEXTO_OCUPADO }]);
  // Só o discriminador e o texto: sem início, fim nem regra no JSON (Etapa A r1, Astra P2-1).
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(generica))[0]).sort(), ["texto", "tipo"]);
  // Duas ocupações sem pertencimento no mesmo horário viram uma única causa genérica; a comprovada segue detalhada.
  const duas = causasDe(entrada({ ocupacoes: [{ ...alheia, fechamentoId: "f9" }, { ...alheia, fechamentoId: "f3", horarioInicio: "09:00:00", horarioFim: "15:00:00" }, festa], detalhes, saloes }));
  assert.deepEqual(duas.map((c) => c.tipo).sort(), ["FESTA", "OCUPADO"]);
  // Fora do regime e sem unidade vista: a mesma festa vira genérica (R3-11).
  assert.deepEqual(causasDe(entrada({ ocupacoes: [festa], detalhes, saloes, contexto: contexto({ unidadeVista: null }) })),
    [{ tipo: "OCUPADO", texto: TEXTO_OCUPADO }]);
  assert.deepEqual(causasDe(entrada({ ocupacoes: [{ ...festa, estabelecimentoId: null }], detalhes, saloes, contexto: contexto({ unidadeVista: null }) })),
    [{ tipo: "OCUPADO", texto: TEXTO_OCUPADO }]);
  // A lista de detalhes a ler só tem ocupações comprovadas.
  assert.deepEqual(ocupacoesComDetalhe(entrada({ ocupacoes: [festa, { ...alheia, fechamentoId: "f2" }] })).map((o) => o.fechamentoId), ["f1"]);
  // Campos vazios seguem null (a tela mostra "não informado"), sem link quando não há Festa.
  const vazio = detalhe({ contratante: null, aniversariante: null, idade: null, tema: null, pacote: null, convidados: null, link: null });
  assert.equal((causasDe(entrada({ ocupacoes: [festa], detalhes: new Map([["F:f1", vazio]]) }))[0] as { link: unknown }).link, null);
});

test("causas: remarcação lê a revisão e avisa; pré-reserva traz a garantia", () => {
  const remarcacao = ocup("f1", "14:00", "18:00", { origem: "REVISAO_DESTINO", revisaoId: "r1" });
  const pre = ocup("f2", "15:00", "17:00", { origem: "PRE_RESERVA" });
  const detalhes = new Map([
    ["R:r1", detalhe({ tema: "Tema da revisão" })],
    ["F:f1", detalhe({ tema: "Tema antigo" })],
    ["P:f2", detalhe({ garantidaAte: "2027-03-01T12:00:00Z", link: "/admin/fechamentos/f2/revisao" })],
  ]);
  const causas = causasDe(entrada({ ocupacoes: [pre, remarcacao], detalhes })) as Array<Record<string, unknown>>;
  assert.deepEqual(causas.map((c) => [c.origem, c.tema, c.aviso, c.garantidaAte]), [
    ["REVISAO_DESTINO", "Tema da revisão", AVISO_REMARCACAO, null],
    ["PRE_RESERVA", "Fundo do mar", null, "2027-03-01T12:00:00Z"],
  ]);
});

test("causas: limite diário e intervalo mínimo aparecem mesmo sem sobrepor o horário (R3-11)", () => {
  const manha = ocup("f1", "09:00", "12:00");
  const limite = causasDe(entrada({ regra: regra({ limiteFestasDia: 1 }), ocupacoes: [manha], detalhes: new Map([["F:f1", detalhe()]]) }));
  assert.deepEqual(limite.map((c) => [c.tipo, (c as { regra?: string }).regra]), [["FESTA", "LIMITE_DIARIO"]]);
  const vizinha = ocup("f2", "18:30", "21:00");
  const intervalo = causasDe(entrada({ regra: regra({ intervaloMinimoMinutos: 60 }), ocupacoes: [vizinha], detalhes: new Map([["F:f2", detalhe()]]) }));
  assert.deepEqual(intervalo.map((c) => [c.tipo, (c as { regra?: string }).regra, (c as { inicio?: string }).inicio]), [["FESTA", "INTERVALO_MINIMO", "18:30"]]);
  // Comprovada mas sem detalhe lido (o SQL dos detalhes recusou a unidade do fechamento): genérico.
  assert.deepEqual(causasDe(entrada({ regra: regra({ intervaloMinimoMinutos: 60 }), ocupacoes: [vizinha] })), [{ tipo: "OCUPADO", texto: TEXTO_OCUPADO }]);
  // Legado das 09h às 11h esgotando o limite, sem pertencimento: nenhum intervalo vaza na causa genérica (Astra P2-1).
  const legado = causasDe(entrada({ regra: regra({ limiteFestasDia: 1 }), ocupacoes: [ocup("f3", "09:00", "11:00", { estabelecimentoId: null })] }));
  assert.deepEqual(legado, [{ tipo: "OCUPADO", texto: TEXTO_OCUPADO }]);
  assert.ok(!JSON.stringify(legado).includes("09:00"));
});

test("causas: bloqueio com motivo e período; sem salão; sem ocupação; horários disponíveis ficam fora", () => {
  const bloqueio: BloqueioAgendaRecord = {
    id: "b1", data: DIA, diaInteiro: false, horarioInicio: "13:00:00", horarioFim: "15:00:00", motivo: "Dedetização", observacoes: null,
    criadoPorUsuarioId: null, ativo: true, criadoEm: "", atualizadoEm: "", alcance: "UNIDADE",
  };
  assert.deepEqual(causasDe(entrada({ bloqueios: [bloqueio, { ...bloqueio, id: "b2", data: "2027-03-14" }] })),
    [{ tipo: "BLOQUEIO", motivo: "Dedetização", observacoes: null, periodo: "13:00–15:00", alcance: "UNIDADE" }]);
  assert.deepEqual(causasDe(entrada({ regra: regra({ capacidadeTipo: "POR_SALAO", conjuntos: {} }) })), [{ tipo: "MOTIVO", texto: TEXTO_SEM_SALAO }]);
  assert.deepEqual(causasDe(entrada({})), [{ tipo: "MOTIVO", texto: TEXTO_INDISPONIVEL }]);
  const misto = montarCausas(entrada({ dia: dia([["14:00", "18:00", "INDISPONIVEL"], ["14:30", "18:30", "DISPONIVEL"]]), ocupacoes: [ocup("f1", "14:00", "16:00")] }));
  assert.deepEqual(misto[0].horarios.map((h) => h.inicio), ["14:00"]);
});

test("rota: sessão do painel, tenant comprovado, data validada e unidade repassada", async () => {
  const chamadas: unknown[][] = [];
  const erros: unknown[] = [];
  let autenticou = 0;
  const rota = carregarModulo("app/api/admin/agenda/ocupantes-do-dia/route.ts", {
    "lib/http/admin-crm-api": { exigirApiAdminCrmDisponivel: async () => { autenticou += 1; return { usuario_id: "u1" }; } },
    "lib/http/api-response": {
      jsonNoStore: Response.json,
      apiErrorResponse: (erro: unknown) => { erros.push(erro); return Response.json({ ok: false }, { status: 400 }); },
    },
    "lib/saas/provar-tenant": {
      withTenantTransaction: async (_sessao: unknown, empresaPedida: unknown, executar: (tx: object, tenant: object) => unknown) => {
        chamadas.push(["tenant", empresaPedida]);
        return executar({ tx: true }, { empresaComprovada: EMPRESA });
      },
    },
    "lib/agenda/ocupantes-do-dia": {
      ocupantesDoDia: async (...args: unknown[]) => { chamadas.push(args); return { suportado: true, periodos: [] }; },
    },
  }) as { GET: (request: unknown) => Promise<Response> };
  const pedido = (q: string) => ({ nextUrl: new URL(`https://buffet.test/api/admin/agenda/ocupantes-do-dia?${q}`) });

  const ok = await rota.GET(pedido(`data=${DIA}&unidadeId=${UNIDADE_B}&empresaId=${OUTRA}`));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true, data: { suportado: true, periodos: [] } });
  // A empresa pedida vai para a prova do tenant; o serviço recebe a comprovada.
  assert.deepEqual(chamadas, [["tenant", OUTRA], [{ tx: true }, EMPRESA, UNIDADE_B, DIA]]);

  chamadas.length = 0;
  assert.equal((await rota.GET(pedido(`data=${DIA}`))).status, 200);
  assert.deepEqual(chamadas[1], [{ tx: true }, EMPRESA, null, DIA]);

  chamadas.length = 0;
  // Data fora do calendário (2027-02-31) também é 400, sem chegar ao serviço (Etapa A r1, Astra P3-3).
  for (const q of ["data=13/03/2027", `data=${DIA}&unidadeId=nao-uuid`, "", "data=2027-02-31"]) assert.equal((await rota.GET(pedido(q))).status, 400);
  assert.equal(chamadas.length, 0);
  assert.equal(erros.length, 4);
  assert.equal(autenticou, 6);
});

test("serviço: data inválida é recusada antes da sondagem do schema (Astra P3-3; unidade alheia no teste PG)", async () => {
  const consultas: string[] = [];
  const db = { query: async (sql: string) => { consultas.push(sql); return { rows: [], rowCount: 0 }; } };
  await assert.rejects(() => ocupantesDoDia(db as never, EMPRESA, null, "2027-02-31"), /DATA_INVALIDA|datas válidas/);
  assert.deepEqual(consultas, [], "nenhuma consulta antes de validar a data");
});
