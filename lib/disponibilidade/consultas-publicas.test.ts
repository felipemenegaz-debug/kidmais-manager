import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { carregarModulo } from "../acessos/teste-carregador.ts";
import { FUNCOES_COMBINADOS, HASHES_COMBINADOS } from "../agenda/estado-combinados.ts";
import type { DbExecutor } from "../db/contracts.ts";
import type { HorarioCandidatoPublico } from "./services/models.ts";

const empresaId = "11111111-1111-4111-8111-111111111111";
const unidadeId = "22222222-2222-4222-8222-222222222222";
const turnoId = "33333333-3333-4333-8333-333333333333";
const salaoId = "44444444-4444-4444-8444-444444444444";
const inicio = "2026-11-01";
const fim = "2026-12-31";
const sabado = "2026-11-07";
const convidados = 30;
const override = { data: sabado, horario: "noite", pacote: "pocket", status: "consulta" };
const desconto = { data: sabado, horario: "noite", pacote: "pocket", percentual: 10, titulo: "Oferta" };

function executorInstrumentado(comCapacidade: boolean, antesDeResponder?: (sql: string) => Promise<void> | undefined) {
  const consultas: Array<{ sql: string; params: readonly unknown[] }> = [];
  const respostas: Array<[RegExp, object[]]> = [
    [/kidmais062_ocupacoes_escopo.*AS instalada$/, [{ instalada: true }]],
    [/kidmais094_conflito_ocupacao.*AS ok$/, [{ ok: true }]],
    // 133 (Agenda lenta F6) ausente, como em staging e production hoje: o repositório segue lendo a 094.
    [/kidmais133_ocupacoes_escopo.*AS ok$/, [{ ok: false }]],
    [/AS marcador114$/, [{ funcoes: Object.keys(FUNCOES_COMBINADOS).length, funcoes_qualquer: Object.keys(FUNCOES_COMBINADOS).length,
      combinado: true, membros: true, check_ok: true, gatilhos_ok: 6, gatilhos_qualquer: 6,
      conflito: HASHES_COMBINADOS.conflito108, contrato: HASHES_COMBINADOS.contrato,
      revisao: HASHES_COMBINADOS.revisao114, marcador: true, marcador114: true }]],
    [/FROM public\.empresas WHERE id = .*status = 'ATIVA'/, [{ ok: true }]],
    [/FROM public\.empresas WHERE codigo = .*status = 'ATIVA'/, [{ id: empresaId }]],
    [/kidmais062_unidade_agendavel/, [{ id: unidadeId, codigo: "unidade", nome: "Unidade" }]],
    [/AS instalado074$/, [{ instalado074: comCapacidade }]],
    [/FROM assinatura_isencoes WHERE/, [{ isenta: false }]],
    [/JOIN assinatura_contratacoes/, [{ plano: "premium" }]],
    [/to_char\(clock_timestamp\(\)/, [{ agora: "2026-11-01T12:00:00.000Z" }]],
    [/to_regclass\('public\.empresa_assinaturas'\)/, [{ ok: comCapacidade }]],
    [/FROM empresa_assinaturas WHERE/, []],
    [/FROM empresa_excecoes_comerciais WHERE/, []],
    [/WITH candidatas AS/, [{ id: turnoId, codigo: "TURNO_2", nome: "Noite", horario_inicio_padrao: "17:00:00",
      horario_fim_padrao: "21:00:00", tolerancia_inicio_minutos: 0, passo_inicio_minutos: 30, ordem_exibicao: 1, ativo: true }]],
    [/FROM bloqueios_agenda/, []],
    [/FROM kidmais094_ocupacoes/, [{ fechamento_id: "ocupacao", data: fim, horario_inicio: "17:00:00",
      horario_fim: "21:00:00", configuracao_agenda_id: turnoId, salao_id: salaoId }]],
    [/FROM agenda_escopo_config/, comCapacidade
      ? [{ modo: "FIXO", capacidade_tipo: "POR_SALAO", limite_festas_dia: null, intervalo_minimo_minutos: 0 }] : []],
    [/LEFT JOIN configuracao_agenda_saloes/, [{ id: turnoId, capacidade: 1, saloes: [salaoId] }]],
    [/attname = 'convidados_minimo'/, [{ ok: true }]],
    [/FROM agenda_saloes\s+WHERE/, [{ id: salaoId, ativo: true, combinado: false, membros: null,
      ordem: 1, nome: "Salão", capacidade_convidados: 50, convidados_minimo: 20 }]],
    [/to_regclass\('public\.disponibilidade_config_legada'\)/, [{ ok: true }]],
    // 154 ausente: a sonda responde e nenhuma outra leitura de promoção é feita.
    [/kidmais154_promocao_sem_sobreposicao/, [{ instalada: false }]],
    // Regras de pagamento (077 e 177): o Pix à vista do selo da agenda do cliente.
    [/to_regclass\('public\.empresa_regras_pagamento'\)/, [{ ok: true }]],
    [/FROM public\.empresa_regras_pagamento/, [{ pix_avista_percentual: 10, pix_parcelado_percentual: 3, cartao_rotulo: "Cielo", desconto_dia_util: true, soma_dia: true }]],
    [/FROM disponibilidade_config_legada WHERE/, [{ conteudo: { pacoteOverrides: [{ ...override, motivo: "interno" }], descontos: [desconto] } }]],
    [/SELECT codigo FROM public\.empresas/, [{ codigo: "buffet-a" }]],
    // Carga das empresas ativas do limite público (registro frio).
    [/^SELECT codigo, id::text AS id FROM public\.empresas WHERE status = 'ATIVA'/, [{ codigo: "buffet-a", id: empresaId }]],
    [/JOIN public\.regras_desconto_pacote/, [{ pacote: "POCKET", dia_semana: 6, percentual: "15", titulo: "Sábado",
      vigencia_inicio: inicio, vigencia_fim: null, configuracao_agenda_id: null, prioridade: 1 }]],
    [/LEFT JOIN regras_disponibilidade_pacote/, [{ pacote: "POCKET", minimo: 35, maximo: 50, codigo: "TURNO_2",
      configuracao_id: turnoId, datas_com_preco: [sabado], saloes: [salaoId],
      dia_semana: 6, estado: "DISPONIVEL", vigencia_inicio: inicio, vigencia_fim: null }]],
  ];
  const db: DbExecutor = {
    async query<Row extends object>(sql: string, params: readonly unknown[] = []) {
      consultas.push({ sql, params });
      const resposta = respostas.find(([padrao]) => padrao.test(sql));
      assert.ok(resposta, `Consulta não prevista: ${sql}`);
      await antesDeResponder?.(sql);
      return { rows: structuredClone(resposta[1]) as Row[], rowCount: resposta[1].length };
    },
  };
  return { db: () => db, consultas };
}

async function provarParalelismo<T>(executar: (antesDeResponder: (sql: string) => Promise<void> | undefined) => Promise<T>) {
  const leituras = [
    /^WITH candidatas AS/,
    /FROM bloqueios_agenda/,
    /FROM kidmais094_ocupacoes/,
  ];
  const iniciadas = new Set<RegExp>();
  const liberar = Promise.withResolvers<void>();
  const resultado = executar(sql => {
    const leitura = leituras.find(padrao => padrao.test(sql));
    if (!leitura) return;
    iniciadas.add(leitura);
    return liberar.promise;
  });
  // O executor resolve as sondagens em microtarefas. Mantemos as três leituras
  // pendentes até o próximo turno, quando todas já devem ter sido chamadas.
  await setImmediate();
  const antesDeLiberar = new Set(iniciadas);
  liberar.resolve();
  const resposta = await resultado;
  assert.deepEqual(antesDeLiberar, new Set(leituras), "configurações, bloqueios e ocupações devem iniciar em paralelo");
  return resposta;
}

function carregar(db: () => DbExecutor) {
  const dubles = {
    "lib/db/postgres": { db },
    "lib/http/limite-publico": { limitarPublico: async () => null },
    "next/server": { NextResponse: Response },
  };
  const cache = new Map();
  return (arquivo: string) => carregarModulo(arquivo, dubles, cache);
}

// Fluxo anterior para GET com intervalo e convidados: os resolvedores e o serviço recebem o executor normal.
async function respostaAnterior(db: () => DbExecutor, codigo: string | null) {
  const modulo = carregar(db);
  const { escopoPublico } = modulo("lib/disponibilidade/escopo.ts") as typeof import("./escopo.ts");
  const { escopoCotacaoPublica } = modulo("lib/comercial/cotacao-publica.ts") as typeof import("../comercial/cotacao-publica.ts");
  const { combinadosPublicos } = modulo("lib/agenda/combinados-publicos.ts") as typeof import("../agenda/combinados-publicos.ts");
  const { consultarDisponibilidadePeriodo, duracaoAceita } = modulo("lib/disponibilidade/services/index.ts") as typeof import("./services/index.ts");
  const { lerConfigLegada } = modulo("lib/disponibilidade/config-legada-armazem.ts") as typeof import("./config-legada-armazem.ts");
  const { descontosPublicosDaEmpresa } = modulo("lib/comercial/descontos-dia-publico.ts") as typeof import("../comercial/descontos-dia-publico.ts");
  const { descontosPorIdV1 } = modulo("lib/comercial/descontos-dia.ts") as typeof import("../comercial/descontos-dia.ts");
  const { promocoesPublicasDaEmpresa } = modulo("lib/comercial/promocoes-pacote-db.ts") as typeof import("../comercial/promocoes-pacote-db.ts");
  const { lerRegrasPagamento } = modulo("lib/comercial/regras-pagamento.ts") as typeof import("../comercial/regras-pagamento.ts");
  const { ofertasDoIntervalo, aplicarOferta } = modulo("lib/comercial/oferta-intervalo.ts") as typeof import("../comercial/oferta-intervalo.ts");
  const kidmais = codigo === null;
  const incluirCombinados = await combinadosPublicos(db());
  const escopo = kidmais ? await escopoPublico(db) : await escopoCotacaoPublica(db, codigo);
  assert.ok(escopo.empresaId);
  const saloesLivres = new Map<HorarioCandidatoPublico, string[]>();
  const [dias, legado, descontosEmpresa, promocoes] = await Promise.all([
    consultarDisponibilidadePeriodo(inicio, fim, undefined, undefined, escopo,
      { convidados, saloesLivres, incluirCombinados, duracaoMinutos: duracaoAceita(null) }),
    kidmais ? lerConfigLegada(db()) : null,
    descontosPublicosDaEmpresa(db(), escopo.empresaId),
    promocoesPublicasDaEmpresa(db(), escopo.empresaId),
    lerRegrasPagamento(db(), escopo.empresaId),
  ]);
  assert.ok(descontosEmpresa);
  const ofertas = await ofertasDoIntervalo(db(), escopo.empresaId, kidmais, inicio, fim, convidados, saloesLivres.size > 0);
  return Response.json({ ok: true, data: dias.map(dia => aplicarOferta(dia, ofertas, kidmais, convidados, saloesLivres)), comercial: {
    pacoteOverrides: legado?.pacoteOverrides.map(({ data, horario, pacote, status }) => ({ data, horario, pacote, status })) ?? [],
    descontos: legado?.descontos.map(({ data, horario, pacote, percentual, titulo }) => ({ data, horario, pacote, percentual, titulo })) ?? [],
    descontosEmpresa: kidmais ? descontosPorIdV1(descontosEmpresa) : descontosEmpresa,
    ...(promocoes ? { promocoes } : {}),
    pixAvista: { percentual: 10, somaDia: true },
  } }).json();
}

for (const { codigo, comCapacidade, antes, depois } of [
  // +1 em cada lado desde a 133 (Agenda lenta F6): a sonda da função de ocupações por empresa.
  // +1 em cada lado desde a 154 (promoções de pacote): a sonda da função da 154 (sem ela, nenhuma outra leitura).
  { codigo: null, comCapacidade: false, antes: 23, depois: 18 },
  { codigo: "buffet-a", comCapacidade: false, antes: 23, depois: 18 },
  // +2 em cada lado desde o Pix à vista no selo do cliente (29/12/2026): a sonda da 077 e a linha da empresa.
  // Com configuração de capacidade e combinados. Em /b também passa por plano e assinatura instalados.
  { codigo: null, comCapacidade: true, antes: 27, depois: 21 },
  { codigo: "buffet-a", comCapacidade: true, antes: 35, depois: 27 },
]) {
  test(`disponibilidade em 61 dias, ${codigo ?? "Kidmais"}: ${antes} → ${depois} consultas`, async t => {
    for (const [chave, valor] of Object.entries({
      AGENDA_PUBLICA_EMPRESA_ID: empresaId, AGENDA_PUBLICA_UNIDADE_ID: unidadeId,
      SALOES_PUBLICOS: "true", SALOES_COMBINADOS_PUBLICOS: String(comCapacidade || codigo === null),
      COTACAO_PUBLICA_POR_EMPRESA: "true",
    })) {
      const anterior = process.env[chave];
      process.env[chave] = valor;
      t.after(() => {
        if (anterior === undefined) delete process.env[chave];
        else process.env[chave] = anterior;
      });
    }
    const anterior = executorInstrumentado(comCapacidade);
    const esperado = await respostaAnterior(anterior.db, codigo);
    assert.equal(anterior.consultas.length, antes);

    let antesDeResponder: ((sql: string) => Promise<void> | undefined) | undefined;
    const atual = executorInstrumentado(comCapacidade, sql => antesDeResponder?.(sql));
    const { GET } = carregar(atual.db)("app/api/disponibilidade/route.ts") as { GET(req: { url: string; nextUrl: URL }): Promise<Response> };
    const url = new URL(`http://localhost/api/disponibilidade?inicio=${inicio}&fim=${fim}&convidados=${convidados}`);
    if (codigo !== null) url.searchParams.set("empresa", codigo);
    for (let chamada = 1; chamada <= 2; chamada++) {
      const resposta = await provarParalelismo(pausar => {
        antesDeResponder = pausar;
        return GET({ url: url.href, nextUrl: url });
      });
      assert.equal(resposta.status, 200);
      assert.equal(resposta.headers.get("Cache-Control"), "no-store");
      const json = await resposta.json();
      assert.equal(json.data.length, 61);
      assert.deepEqual(json.data[6].periodos[0].horarios[0].pacotesVendaveis, ["POCKET"]);
      assert.deepEqual(json, esperado);
      assert.equal(atual.consultas.length, depois * chamada);
    }
    const umaChamada = atual.consultas.slice(0, depois);
    assert.deepEqual(new Set(umaChamada.map(item => JSON.stringify(item))),
      new Set(anterior.consultas.map(item => JSON.stringify(item))));
    if (codigo !== null && comCapacidade) {
      assert.equal(umaChamada.filter(item => item.sql.includes("FROM assinatura_isencoes WHERE")).length, 2);
    }

    url.searchParams.delete("inicio");
    url.searchParams.delete("fim");
    url.searchParams.set("data", fim);
    const respostaDaData = await provarParalelismo(pausar => {
      antesDeResponder = pausar;
      return GET({ url: url.href, nextUrl: url });
    });
    assert.equal(respostaDaData.status, 200);
    assert.deepEqual(await respostaDaData.json(), { ...esperado, data: esperado.data[60] });
    assert.equal(atual.consultas.length, depois * 3);
  });
}

// Disponibilidade sem derrubar o banco (08/12/2026): limite de 4 consultas em voo somando todos os pedidos do processo.
function ambientePublico(t: { after(fn: () => void): void }) {
  for (const [chave, valor] of Object.entries({
    AGENDA_PUBLICA_EMPRESA_ID: empresaId, AGENDA_PUBLICA_UNIDADE_ID: unidadeId,
    SALOES_PUBLICOS: "true", SALOES_COMBINADOS_PUBLICOS: "true", COTACAO_PUBLICA_POR_EMPRESA: "true",
  })) {
    const anterior = process.env[chave];
    process.env[chave] = valor;
    t.after(() => {
      if (anterior === undefined) delete process.env[chave];
      else process.env[chave] = anterior;
    });
  }
}
type Rota = { GET(req: { url: string; nextUrl: URL; signal?: AbortSignal }): Promise<Response> };
type Limite = { estado(): { emVoo: number; naFila: number; pedidos: number } };
function rotaComLimite(db: () => DbExecutor) {
  const modulo = carregar(db);
  const { GET } = modulo("app/api/disponibilidade/route.ts") as Rota;
  const { limiteDaDisponibilidade } = modulo("lib/disponibilidade/limite-consultas.ts") as { limiteDaDisponibilidade: Limite };
  return { GET, limite: limiteDaDisponibilidade };
}
const urlPublica = () => new URL(`http://localhost/api/disponibilidade?inicio=${inicio}&fim=${fim}&convidados=${convidados}`);

test("12 pedidos simultâneos: nunca mais de 4 consultas em voo e todos respondem igual a um pedido sozinho", async t => {
  ambientePublico(t);
  const sozinho = executorInstrumentado(true);
  const url = urlPublica();
  const esperado = await (await rotaComLimite(sozinho.db).GET({ url: url.href, nextUrl: url })).json();

  let emVoo = 0;
  let maximo = 0;
  const atual = executorInstrumentado(true, async () => {
    emVoo += 1;
    maximo = Math.max(maximo, emVoo);
    await new Promise(resolve => setTimeout(resolve, 1));
    emVoo -= 1;
  });
  const { GET, limite } = rotaComLimite(atual.db);
  const respostas = await Promise.all(Array.from({ length: 12 }, () => GET({ url: url.href, nextUrl: url })));
  for (const resposta of respostas) {
    assert.equal(resposta.status, 200);
    assert.deepEqual(await resposta.json(), esperado);
  }
  assert.ok(maximo <= 4, `consultas em voo: ${maximo}`);
  assert.equal(maximo, 4, "o limite é compartilhado, não serializa tudo");
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

test("fila cheia: o 21º pedido pendente recebe 503 com Retry-After, sem consultar o banco", async t => {
  ambientePublico(t);
  const liberar = Promise.withResolvers<void>();
  const atual = executorInstrumentado(true, () => liberar.promise);
  const { GET, limite } = rotaComLimite(atual.db);
  const url = urlPublica();
  const pendentes = Array.from({ length: 20 }, () => GET({ url: url.href, nextUrl: url }));
  await setImmediate();
  const consultasAntes = atual.consultas.length;
  const cheia = await GET({ url: url.href, nextUrl: url });
  assert.equal(cheia.status, 503);
  assert.equal(cheia.headers.get("Retry-After"), "5");
  assert.equal(cheia.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await cheia.json(), { ok: false, erro: "Muitas pessoas estão consultando a agenda agora. Tente novamente em alguns segundos.", codigo: "DISPONIBILIDADE_OCUPADA" });
  assert.equal(atual.consultas.length, consultasAntes, "a recusa não consulta o banco");
  assert.ok(limite.estado().emVoo <= 4);
  liberar.resolve();
  for (const resposta of await Promise.all(pendentes)) assert.equal(resposta.status, 200);
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
  assert.equal((await GET({ url: url.href, nextUrl: url })).status, 200, "depois da fila, volta a atender");
});

test("erro numa consulta libera a vaga; pedido abortado não faz mais consultas", async t => {
  ambientePublico(t);
  let falhar = true;
  const atual = executorInstrumentado(true, async sql => {
    if (falhar && /FROM bloqueios_agenda/.test(sql)) throw new Error("falha simulada");
  });
  const { GET, limite } = rotaComLimite(atual.db);
  const url = urlPublica();
  const original = console.error;
  console.error = () => {};
  t.after(() => { console.error = original; });
  const comErro = await Promise.all(Array.from({ length: 6 }, () => GET({ url: url.href, nextUrl: url })));
  for (const resposta of comErro) assert.equal(resposta.status, 500);
  await setImmediate();
  assert.equal(limite.estado().naFila, 0);
  falhar = false;
  assert.equal((await GET({ url: url.href, nextUrl: url })).status, 200);

  const cancelado = new AbortController();
  cancelado.abort();
  const antes = atual.consultas.length;
  const resposta = await GET({ url: url.href, nextUrl: url, signal: cancelado.signal });
  assert.equal(resposta.status, 500);
  assert.equal(atual.consultas.length, antes, "pedido já abortado não chega ao banco");
  assert.equal(limite.estado().pedidos, 0);
});

// Rodada 2 (Astra r1): admissão antes do limite público, cancelamento até o legado e vaga presa até o fim das consultas.
function rotaComLimitadorReal(db: () => DbExecutor) {
  const dubles = { "lib/db/postgres": { db }, "next/server": { NextResponse: Response } };
  const cache = new Map();
  const modulo = (arquivo: string) => carregarModulo(arquivo, dubles, cache);
  const { GET } = modulo("app/api/disponibilidade/route.ts") as unknown as { GET(req: object): Promise<Response> };
  const { limiteDaDisponibilidade } = modulo("lib/disponibilidade/limite-consultas.ts") as { limiteDaDisponibilidade: Limite };
  const pedir = (empresa?: string, signal?: AbortSignal, convidadosDoPedido = String(convidados)) => {
    const url = urlPublica();
    url.searchParams.set("convidados", convidadosDoPedido);
    if (empresa) url.searchParams.set("empresa", empresa);
    return GET({ url: url.href, nextUrl: url, headers: new Headers(), ...(signal ? { signal } : {}) });
  };
  // Outra rota pública (catálogo, cotação...) no MESMO processo: o limite público geral, com o carregador padrão dela.
  const { limitarPublico } = modulo("lib/http/limite-publico.ts") as {
    limitarPublico(req: object, grupo: "LEITURA"): Promise<Response | null>;
  };
  const outraRota = (empresa: string, signal?: AbortSignal) => {
    const url = new URL(`https://exemplo.test/api/fechamentos/catalogo?empresa=${empresa}`);
    return limitarPublico({ url: url.href, nextUrl: url, headers: new Headers(), ...(signal ? { signal } : {}) }, "LEITURA");
  };
  const { empresaPublicaConfirmada } = modulo("lib/http/empresas-publicas.ts") as { empresaPublicaConfirmada(c: string): string | null };
  return { pedir, limite: limiteDaDisponibilidade, outraRota, empresaPublicaConfirmada };
}
const ehCargaDeEmpresas = (sql: string) => /^SELECT codigo, id::text AS id FROM public\.empresas WHERE status = 'ATIVA'/.test(sql);

test("limite público real, registro frio: a carga das empresas espera vaga (nunca a 5ª consulta em voo)", async t => {
  ambientePublico(t);
  const liberar = Promise.withResolvers<void>();
  let emVoo = 0;
  let maximo = 0;
  const atual = executorInstrumentado(true, async () => {
    emVoo += 1;
    maximo = Math.max(maximo, emVoo);
    await liberar.promise;
    emVoo -= 1;
  });
  const { pedir, limite } = rotaComLimitadorReal(atual.db);
  const semEmpresa = Array.from({ length: 6 }, () => pedir());
  for (let i = 0; i < 5; i++) await setImmediate();
  assert.equal(emVoo, 4);
  const comEmpresa = pedir("buffet-a");
  for (let i = 0; i < 5; i++) await setImmediate();
  assert.equal(emVoo, 4, "a carga do registro frio não abre a 5ª conexão");
  assert.equal(atual.consultas.filter(c => ehCargaDeEmpresas(c.sql)).length, 0, "a carga espera na fila");
  liberar.resolve();
  for (const resposta of await Promise.all([...semEmpresa, comEmpresa])) assert.equal(resposta.status, 200);
  assert.equal(atual.consultas.filter(c => ehCargaDeEmpresas(c.sql)).length, 1, "a carga sai depois, pelo limite");
  assert.equal(maximo, 4);
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

test("limite público real, registro frio e fila cheia: 503 antes de carregar as empresas", async t => {
  ambientePublico(t);
  const liberar = Promise.withResolvers<void>();
  const atual = executorInstrumentado(true, () => liberar.promise);
  const { pedir, limite } = rotaComLimitadorReal(atual.db);
  const pendentes = Array.from({ length: 20 }, () => pedir());
  for (let i = 0; i < 5; i++) await setImmediate();
  const antes = atual.consultas.length;
  const cheia = await pedir("buffet-a");
  assert.equal(cheia.status, 503);
  assert.equal(cheia.headers.get("Retry-After"), "5");
  assert.equal(atual.consultas.length, antes, "nenhuma consulta, nem a carga das empresas");
  liberar.resolve();
  for (const resposta of await Promise.all(pendentes)) assert.equal(resposta.status, 200);
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

test("cancelado entre a sondagem e a leitura do legado: o SELECT do conteúdo não sai", async t => {
  ambientePublico(t);
  const cancelar = new AbortController();
  const atual = executorInstrumentado(true, async sql => {
    if (/to_regclass\('public\.disponibilidade_config_legada'\)/.test(sql)) cancelar.abort();
  });
  const { GET, limite } = rotaComLimite(atual.db);
  const url = urlPublica();
  const resposta = await GET({ url: url.href, nextUrl: url, signal: cancelar.signal });
  assert.equal(resposta.status, 500);
  for (let i = 0; i < 5; i++) await setImmediate();
  assert.ok(atual.consultas.some(c => /to_regclass\('public\.disponibilidade_config_legada'\)/.test(c.sql)), "a sondagem saiu");
  assert.equal(atual.consultas.filter(c => /FROM disponibilidade_config_legada WHERE/.test(c.sql)).length, 0);
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

test("um ramo falha e outro segue consultando: a vaga do pedido só volta quando ele termina, sem consultas novas", async t => {
  ambientePublico(t);
  const iniciouDesconto = Promise.withResolvers<void>();
  const liberarDesconto = Promise.withResolvers<void>();
  const falhar = Promise.withResolvers<void>();
  const atual = executorInstrumentado(true, sql => {
    if (/JOIN public\.regras_desconto_pacote/.test(sql)) {
      iniciouDesconto.resolve();
      return liberarDesconto.promise;
    }
    if (/FROM bloqueios_agenda/.test(sql)) return falhar.promise.then(() => { throw new Error("falha simulada"); });
  });
  const { GET, limite } = rotaComLimite(atual.db);
  const original = console.error;
  console.error = () => {};
  t.after(() => { console.error = original; });
  const url = urlPublica();
  const resposta = GET({ url: url.href, nextUrl: url });
  await iniciouDesconto.promise;
  falhar.resolve();
  assert.equal((await resposta).status, 500);
  assert.equal(limite.estado().pedidos, 1, "o ramo bloqueado ainda segura o pedido");
  const feitas = atual.consultas.length;
  liberarDesconto.resolve();
  for (let i = 0; i < 10; i++) await setImmediate();
  assert.equal(atual.consultas.length, feitas, "depois da falha, os ramos pendentes não iniciam consultas novas");
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

// Rodada 3 (Astra r2): a carga de empresas do registro frio respeita o cancelamento sem derrubar quem a compartilha, e o
// executor só é criado dentro da carga (sem DATABASE_URL, as respostas de antes).
const cargasDeEmpresas = (consultas: Array<{ sql: string }>) => consultas.filter(c => ehCargaDeEmpresas(c.sql)).length;

test("registro frio, pedido já abortado com ?empresa: nenhuma consulta, nem a carga das empresas", async t => {
  ambientePublico(t);
  const atual = executorInstrumentado(true);
  const { pedir, limite } = rotaComLimitadorReal(atual.db);
  const cancelado = new AbortController();
  cancelado.abort();
  const resposta = await pedir("buffet-a", cancelado.signal);
  assert.equal(resposta.status, 500);
  assert.equal(atual.consultas.length, 0);
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

test("registro frio, abortado enquanto a carga espera vaga: a carga não é cancelável, roda uma vez pelo limite e o pedido responde 500", async t => {
  ambientePublico(t);
  const liberar = Promise.withResolvers<void>();
  let emVoo = 0;
  let maximo = 0;
  const atual = executorInstrumentado(true, async () => {
    emVoo += 1;
    maximo = Math.max(maximo, emVoo);
    await liberar.promise;
    emVoo -= 1;
  });
  const { pedir, limite, empresaPublicaConfirmada } = rotaComLimitadorReal(atual.db);
  const semEmpresa = Array.from({ length: 6 }, () => pedir());
  for (let i = 0; i < 5; i++) await setImmediate();
  const naFila = limite.estado().naFila;
  const cancelar = new AbortController();
  const comEmpresa = pedir("buffet-a", cancelar.signal);
  for (let i = 0; i < 5; i++) await setImmediate();
  assert.equal(limite.estado().naFila, naFila + 1, "a carga espera vaga");
  cancelar.abort();
  await setImmediate();
  assert.equal(limite.estado().naFila, naFila + 1, "abortado, a carga continua na fila");
  liberar.resolve();
  for (const resposta of await Promise.all(semEmpresa)) assert.equal(resposta.status, 200);
  assert.equal((await comEmpresa).status, 500);
  assert.equal(cargasDeEmpresas(atual.consultas), 1, "uma carga só");
  assert.equal(maximo, 4, "nunca a 5ª consulta em voo");
  assert.equal(empresaPublicaConfirmada("buffet-a"), empresaId, "a carga serve aos próximos pedidos");
  const seguinte = await pedir("buffet-a");
  assert.equal(seguinte.status, 200);
  assert.equal(cargasDeEmpresas(atual.consultas), 1, "o seguinte usa o registro, sem nova carga");
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

test("registro frio, carga compartilhada: A cancela, B ativo recebe a resposta normal pela mesma carga", async t => {
  ambientePublico(t);
  const sozinho = executorInstrumentado(true);
  const esperado = await (await rotaComLimitadorReal(sozinho.db).pedir("buffet-a")).json();
  const liberar = Promise.withResolvers<void>();
  const atual = executorInstrumentado(true, () => liberar.promise);
  const { pedir, limite } = rotaComLimitadorReal(atual.db);
  const semEmpresa = Array.from({ length: 6 }, () => pedir());
  for (let i = 0; i < 5; i++) await setImmediate();
  const naFila = limite.estado().naFila;
  const cancelarA = new AbortController();
  const a = pedir("buffet-a", cancelarA.signal);
  const b = pedir("buffet-a");
  for (let i = 0; i < 5; i++) await setImmediate();
  assert.equal(limite.estado().naFila, naFila + 1, "uma carga só, disparada por A, esperada também por B");
  cancelarA.abort();
  await setImmediate();
  assert.equal(limite.estado().naFila, naFila + 1, "B ainda espera: a carga segue na fila");
  liberar.resolve();
  for (const resposta of await Promise.all(semEmpresa)) assert.equal(resposta.status, 200);
  assert.equal((await a).status, 500);
  const respostaB = await b;
  assert.equal(respostaB.status, 200);
  assert.deepEqual(await respostaB.json(), esperado);
  assert.equal(cargasDeEmpresas(atual.consultas), 1);
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});

// Rodada 5 (Felipe, 08/12/2026): a carga de empresas não é cancelável; quem a espera de outra rota nunca fica sem ela.
test("registro frio: disponibilidade dispara a carga, outra rota da mesma empresa a espera, a 1ª cancela: a outra recebe a empresa canônica", async t => {
  ambientePublico(t);
  const liberar = Promise.withResolvers<void>();
  const atual = executorInstrumentado(true, () => liberar.promise);
  const { pedir, limite, outraRota, empresaPublicaConfirmada } = rotaComLimitadorReal(atual.db);
  const semEmpresa = Array.from({ length: 6 }, () => pedir());
  for (let i = 0; i < 5; i++) await setImmediate();
  const naFila = limite.estado().naFila;
  const cancelarA = new AbortController();
  const a = pedir("buffet-a", cancelarA.signal);
  for (let i = 0; i < 5; i++) await setImmediate();
  assert.equal(limite.estado().naFila, naFila + 1, "a carga de A espera vaga");
  const catalogoAtivo = new AbortController();
  let catalogoTerminou = false;
  const catalogo = outraRota("buffet-a", catalogoAtivo.signal).then(r => { catalogoTerminou = true; return r; });
  for (let i = 0; i < 5; i++) await setImmediate();
  cancelarA.abort();
  for (let i = 0; i < 5; i++) await setImmediate();
  assert.equal(limite.estado().naFila, naFila + 1, "o catálogo ainda espera: a carga não foi cancelada");
  assert.equal(catalogoTerminou, false);
  liberar.resolve();
  for (const resposta of await Promise.all(semEmpresa)) assert.equal(resposta.status, 200);
  assert.equal((await a).status, 500);
  assert.equal(await catalogo, null, "o catálogo segue (sem 429)");
  assert.equal(cargasDeEmpresas(atual.consultas), 1, "uma carga só, feita mesmo com A cancelado");
  assert.equal(empresaPublicaConfirmada("buffet-a"), empresaId, "a empresa entrou no registro pela carga");
  assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
});


test("sem DATABASE_URL (db() lança): 400 no parâmetro inválido e JSON de 500 no pedido válido, com e sem ?empresa", async t => {
  ambientePublico(t);
  let criacoes = 0;
  const { pedir, limite } = rotaComLimitadorReal(() => {
    criacoes += 1;
    throw new Error("DATABASE_URL ausente");
  });
  const original = console.error;
  console.error = () => {};
  t.after(() => { console.error = original; });
  for (const empresa of [undefined, "buffet-a"]) {
    const invalido = await pedir(empresa, undefined, "0");
    assert.equal(invalido.status, 400);
    assert.equal((await invalido.json()).codigo, "PARAMETROS_INVALIDOS");
    const valido = await pedir(empresa);
    assert.equal(valido.status, 500);
    assert.deepEqual(await valido.json(), {
      ok: false, erro: "Não foi possível consultar a disponibilidade agora. Tente novamente.", codigo: "ERRO_CONSULTA_DISPONIBILIDADE",
    });
    assert.deepEqual(limite.estado(), { emVoo: 0, naFila: 0, pedidos: 0 });
  }
  assert.ok(criacoes > 0, "o db() falso foi chamado");
});
