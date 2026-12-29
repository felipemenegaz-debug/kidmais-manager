import test from "node:test";
import assert from "node:assert/strict";
import { carregarModulo } from "../acessos/teste-carregador.ts";

/**
 * S-C (convidados primeiro): o parâmetro `convidados` das leituras públicas. Ausente = resposta de antes; inválido = 400
 * sem consultar nada; válido chega ao serviço (disponibilidade) ou vira `comporta` por pacote (lista, sem filtrar).
 */
const EMPRESA_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const KIDMAIS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const INVALIDOS = ["0", "1001", "abc", "8.5", "-1", ""];

type Resposta = { body: Record<string, unknown>; status: number };

function disponibilidade(combinados = false) {
  const consultas: Array<{ tipo: string; opcoes: Record<string, unknown> }> = [];
  const resultado = { data: "2026-11-14", periodos: [{ configuracaoId: "c", codigo: "TURNO_1", nome: "Tarde", horarioInicioPadrao: "15:00", horarioFimPadrao: "19:00", status: "DISPONIVEL", horarios: [], capacidade: { opcoes: 1, motivo: "OK" } }] };
  const dubles = {
    "next/server": { NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }) } },
    "lib/db/postgres": { db: () => ({ query: async () => ({ rows: [] }) }) },
    "lib/http/limite-publico": { limitarPublico: async () => null },
    "lib/disponibilidade/escopo": { escopoPublico: async () => ({ empresaId: KIDMAIS, estabelecimentoId: null }) },
    "lib/agenda/combinados-publicos": { combinadosPublicos: async () => combinados },
    "lib/comercial/cotacao-publica": {
      codigoEmpresaDoPedido: (url: URL) => url.searchParams.get("empresa") || null,
      escopoCotacaoPublica: async () => ({ empresaId: EMPRESA_A, estabelecimentoId: null }),
    },
    "lib/disponibilidade/services": {
      duracaoAceita: () => null,
      isAvailabilityServiceError: () => false,
      consultarDisponibilidadeData: async (_d: string, _db: unknown, _x: unknown, _e: unknown, opcoes: Record<string, unknown>) => (consultas.push({ tipo: "data", opcoes }), resultado),
      consultarDisponibilidadePeriodo: async (_i: string, _f: string, _db: unknown, _x: unknown, _e: unknown, opcoes: Record<string, unknown>) => (consultas.push({ tipo: "periodo", opcoes }), [resultado]),
    },
  };
  const { GET } = carregarModulo("app/api/disponibilidade/route.ts", dubles, new Map()) as { GET: (r: unknown) => Promise<Resposta> };
  const chamar = (consulta: string) => GET({ url: `http://localhost/api/disponibilidade${consulta}`, nextUrl: new URL(`http://localhost/api/disponibilidade${consulta}`) });
  return { chamar, consultas };
}

test("S-C: /api/disponibilidade — convidados ausente = de antes; válido chega às duas consultas; inválido = 400 sem consulta", async () => {
  const r = disponibilidade();
  const antes = await r.chamar("?data=2026-11-14");
  assert.equal(antes.status, 200);
  assert.equal("convidados" in r.consultas[0].opcoes, false, "sem o parâmetro, nada novo vai ao serviço");
  assert.equal((await r.chamar("?data=2026-11-14&convidados=80")).status, 200);
  assert.equal(r.consultas.at(-1)!.opcoes.convidados, 80);
  assert.equal((await r.chamar("?inicio=2026-11-01&fim=2026-11-30&convidados=1000&empresa=buffet-a")).status, 200);
  assert.deepEqual([r.consultas.at(-1)!.tipo, r.consultas.at(-1)!.opcoes.convidados], ["periodo", 1000]);
  const total = r.consultas.length;
  for (const invalido of INVALIDOS) {
    const resposta = await r.chamar(`?data=2026-11-14&convidados=${encodeURIComponent(invalido)}`);
    assert.equal(resposta.status, 400, invalido);
    assert.equal(resposta.body.codigo, "PARAMETROS_INVALIDOS");
  }
  assert.equal(r.consultas.length, total, "nenhuma consulta com parâmetro inválido");
});

test("E2b: /api/disponibilidade — com combinadosPublicos as duas consultas levam incluirCombinados; desligado, as opções de antes", async () => {
  const ligado = disponibilidade(true);
  await ligado.chamar("?data=2026-11-14&convidados=80");
  await ligado.chamar("?inicio=2026-11-01&fim=2026-11-30");
  assert.deepEqual(ligado.consultas.map((c) => [c.tipo, c.opcoes.incluirCombinados]), [["data", true], ["periodo", true]]);
  const desligado = disponibilidade(false);
  await desligado.chamar("?data=2026-11-14&convidados=80");
  assert.equal("incluirCombinados" in desligado.consultas[0].opcoes, false);
});

test("S-C: a disponibilidade pública não leva ids nem nomes de salão (só contagens e motivo)", async () => {
  const fonte = (await import("node:fs")).readFileSync("lib/disponibilidade/services/availability.service.ts", "utf8");
  const tipo = (await import("node:fs")).readFileSync("lib/disponibilidade/services/models.ts", "utf8");
  assert.match(tipo, /export type CapacidadeConvidadosPublica = \{ opcoes: number; motivo: MotivoCapacidade \}/);
  // O que sai por candidato/período/dia é só o retorno de capacidadeDoCandidato/motivoAgregado (números e motivo).
  assert.match(fonte, /\.\.\.\(capacidade \? \{ capacidade \} : \{\}\)/);
  assert.doesNotMatch(fonte, /capacidade: \{[^}]*salao/i);
});

function pacotes(extras: Record<string, unknown> = {}) {
  const pocket = (empresaId: string) => ({ id: `p-${empresaId}`, codigo: "POCKET", nome: "Pocket", descricao: null, duracaoMinutos: 180, convidadosMinimos: 20, convidadosMaximos: 60 });
  const livre = { id: "p-livre", codigo: "P_LIVRE", nome: "Livre", descricao: null, duracaoMinutos: null, convidadosMinimos: null, convidadosMaximos: null };
  let escopos = 0;
  const repositorios = {
    buscarPacoteVigenteDaEmpresaPorCodigo: async (empresaId: string, codigo: string) => (codigo === "POCKET" ? pocket(empresaId) : null),
    listarPacotesContrataveisDaEmpresa: async (empresaId: string) => [pocket(empresaId), livre],
  };
  const dubles = {
    // E2b: o catálogo efetivo do endereço vem de lib/comercial/oferta-publica, que importa o repositório pelo arquivo.
    "lib/comercial/repositories/comercial.repository": repositorios,
    "next/server": { NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }) } },
    "lib/db/postgres": { db: () => ({ query: async () => ({ rows: [] }) }) },
    "lib/http/limite-publico": { limitarPublico: async () => null },
    "lib/http/api-response": { apiErrorResponse: () => ({ body: {}, status: 500 }) },
    "lib/comercial/cotacao-publica": {
      codigoEmpresaDoPedido: (url: URL) => url.searchParams.get("empresa") || null,
      escopoCotacaoPublica: async (_db: unknown, codigo: string | null) => (escopos++, { empresaId: codigo ? EMPRESA_A : KIDMAIS }),
    },
    "lib/comercial/repositories": repositorios,
    "lib/comercial/pacote-precos": { lerPrecosCorrentes: async () => ({ pacotes: [] }) },
    "lib/comercial/regras-pagamento": { lerRegrasPagamento: async () => null },
    "lib/comercial/disponibilidade-pacote-publica": { lerRegrasDisponibilidadePacote: async () => [] },
    ...extras,
  };
  const { GET } = carregarModulo("app/api/fechamentos/pacotes/route.ts", dubles, new Map()) as { GET: (r: unknown) => Promise<Resposta> };
  const chamar = (consulta: string) => GET({ nextUrl: new URL(`http://localhost/api/fechamentos/pacotes${consulta}`) });
  return { chamar, escopos: () => escopos };
}

test("S-C: /api/fechamentos/pacotes — comporta por pacote, sem filtrar; ausente = sem o campo; inválido = 400", async () => {
  const r = pacotes();
  type Lista = Array<Record<string, unknown>>;
  const antes = (await r.chamar("?empresa=buffet-a")).body.pacotes as Lista;
  assert.equal(antes.length, 2);
  assert.equal(antes.some((p) => "comporta" in p), false, "sem convidados, a resposta de antes");
  const com = (await r.chamar("?empresa=buffet-a&convidados=80")).body.pacotes as Lista;
  assert.deepEqual(com.map((p) => [p.codigo, p.comporta]), [["POCKET", false], ["P_LIVRE", true]], "lista inteira; limites nulos abertos");
  const dentro = (await r.chamar("?empresa=buffet-a&convidados=60")).body.pacotes as Lista;
  assert.equal(dentro[0].comporta, true, "igual ao máximo comporta");
  const dona = (await r.chamar("?convidados=10")).body.pacotes as Lista;
  // F2 (09/12/2026): o extra P_ da dona entra depois dos sete, com os limites do cadastro (nulos = abertos).
  assert.deepEqual(dona.map((p) => [p.codigo, p.comporta]), [["POCKET", false], ["P_LIVRE", true]], "endereço atual: Pocket abaixo do mínimo; extra da dona comporta");
  const escoposAntes = r.escopos();
  for (const invalido of INVALIDOS) {
    const resposta = await r.chamar(`?empresa=buffet-a&convidados=${encodeURIComponent(invalido)}`);
    assert.equal(resposta.status, 400, invalido);
  }
  assert.equal(r.escopos(), escoposAntes, "inválido recusa antes do escopo (sem banco)");
});

test("agenda do cliente: /api/fechamentos/pacotes devolve o preço de cada horário da data; pedido incompleto = 400", async () => {
  // H3 é horário de outro buffet: nenhuma regra desta empresa o usa. O global (H4) tem regra e preço, mas a agenda própria o substituiu.
  const [H1, H2, H3] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
  const H4 = "44444444-4444-4444-8444-444444444444";
  let agenda = [H1, H2, H3];
  const agendas: unknown[] = [];
  const pedidos: unknown[][] = [];
  const preco = (base: number) => ({ base, liquido: base, percentual: 0, faturados: 60 });
  const regras = (...ids: string[]) => ids.map((configuracaoId) => ({ dia: 4, horario: "", configuracaoId, estado: "DISPONIVEL", vigenciaInicio: "2020-01-01", vigenciaFim: null }));
  const r = pacotes({ "lib/disponibilidade/horarios-efetivos": { horariosEfetivosDaData: async (_db: unknown, ...args: unknown[]) => (agendas.push(args), new Set(agenda)) }, "lib/comercial/oferta-intervalo": { ofertasDoIntervalo: async (_db: unknown, ...args: unknown[]) => {
    pedidos.push(args);
    const horario = args[6];
    return [
      { codigo: "POCKET", disponibilidade: regras(H1), ...(horario ? { precoData: preco(3800) } : {}) },
      { codigo: "P_LIVRE", disponibilidade: regras(H1, H2, H4), ...(horario ? { precoData: preco(horario === H1 ? 5000 : 7000) } : {}) },
    ];
  } } });
  const resposta = await r.chamar(`?empresa=buffet-a&convidados=60&data=2027-01-21&configuracoes=${H1},${H2},${H3},${H1.toUpperCase()}`);
  const lista = resposta.body.pacotes as Array<Record<string, unknown>>;
  assert.deepEqual(lista.map((p) => [p.codigo, p.precosPorHorario]), [
    ["POCKET", { [H1]: preco(3800), [H2]: null, [H3]: null }],
    ["P_LIVRE", { [H1]: preco(5000), [H2]: preco(7000), [H3]: null }],
  ], "horário fora das regras do pacote (ou de outro buffet) não tem preço");
  assert.equal(lista.some((p) => "precoData" in p), false, "precoData continua só para configuracaoId");
  // Uma leitura das regras e uma por horário (repetido e alheio não contam), sempre na empresa do endereço e na mesma data.
  assert.deepEqual(pedidos.map((a) => a[6] ?? null), [null, H1, H2]);
  assert.ok(pedidos.every((a) => a[0] === EMPRESA_A && a[1] === false && a[2] === "2027-01-21" && a[3] === "2027-01-21" && a[7] === 60));
  assert.deepEqual((agendas[0] as unknown[])[1], "2027-01-21");
  const doGlobal = async () => ((await r.chamar(`?empresa=buffet-a&convidados=60&data=2027-01-21&configuracoes=${H4}`)).body.pacotes as Array<{ precosPorHorario: unknown }>)[1].precosPorHorario;
  const lidas = pedidos.length;
  assert.deepEqual(await doGlobal(), { [H4]: null }, "horário substituído: sem preço, mesmo com regra");
  assert.equal(pedidos.length, lidas + 1, "e sem consulta de preço");
  agenda = [H4];
  assert.deepEqual(await doGlobal(), { [H4]: preco(7000) }, "o mesmo horário enquanto é herdado");
  const consultasDaAgenda = agendas.length;
  const sem = (await r.chamar("?empresa=buffet-a&convidados=60&data=2027-01-21")).body.pacotes as Array<Record<string, unknown>>;
  assert.equal(sem.some((p) => "precosPorHorario" in p), false, "sem o parâmetro, a resposta de antes");
  assert.equal(agendas.length, consultasDaAgenda, "e nenhuma leitura a mais");
  const antes = r.escopos();
  const muitos = Array.from({ length: 13 }, (_, i) => `11111111-1111-4111-8111-1111111111${String(i).padStart(2, "0")}`).join(",");
  for (const ruim of [`?convidados=60&configuracoes=${H1}`, `?data=2027-01-21&configuracoes=${H1}`, `?convidados=60&data=2027-02-31&configuracoes=${H1}`, "?convidados=60&data=2027-01-21&configuracoes=", "?empresa=buffet-a&convidados=60&data=2027-01-21&configuracoes=abc", "?convidados=60&data=2027-01-21&configuracoes=abc", `?convidados=60&data=2027-01-21&configuracoes=${muitos}`])
    assert.equal((await r.chamar(ruim)).status, 400, ruim);
  assert.equal(r.escopos(), antes, "recusa antes de resolver a empresa e de qualquer consulta de preço");
});
