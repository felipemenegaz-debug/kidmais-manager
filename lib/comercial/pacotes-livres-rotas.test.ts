import test from "node:test";
import assert from "node:assert/strict";
import { carregarModulo } from "../acessos/teste-carregador.ts";

/**
 * Pacote criado em "Novo pacote" (código P_…) no fluxo público: em /b/<código> a cotação, os adicionais, o catálogo do
 * buffet e o envio do fechamento aceitam o código do pacote da empresa do endereço; no endereço atual (dona da agenda
 * pública) os sete ids V1 e, desde a F2 (09/12/2026), os extras P_ da dona. A empresa é sempre a do endereço; o pacote é
 * buscado nela (nunca em outra).
 */
const EMPRESA_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const KIDMAIS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const LIVRE = "P_9F2C4E1A7B3D4C5E8F6A0B1C2D3E4F5A";
const PACOTE_LIVRE = "44444444-4444-4444-8444-444444444444";
const POCKET_K = "33333333-3333-4333-8333-333333333333";
const EXTRA_DONA = "P_BBD06E8F0CCC443BA460AFEF7855BD13";
const PACOTE_EXTRA_DONA = "55555555-5555-4555-8555-555555555555";

class ErroHttp extends Error {
  code: string;
  httpStatus: number;
  constructor(code: string, message: string, httpStatus: number) { super(message); this.code = code; this.httpStatus = httpStatus; }
}

function ambiente() {
  const buscas: Array<[string, string]> = [];
  const calculos: unknown[] = [];
  const envios: Array<Record<string, unknown>> = [];
  const adicionaisPedidos: Array<Record<string, unknown>> = [];
  const operacoes: string[] = [];
  const revalidacoes: Array<Record<string, unknown>> = [];
  const pacotes: Record<string, Record<string, string>> = { [EMPRESA_A]: { [LIVRE]: PACOTE_LIVRE }, [KIDMAIS]: { POCKET: POCKET_K, [EXTRA_DONA]: PACOTE_EXTRA_DONA } };
  const banco = { async query() { return { rows: [], rowCount: 0 }; } };
  const dubles = {
    "next/server": { NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }) } },
    "lib/db/postgres": { db: () => banco },
    "lib/http/limite-publico": { limitarPublico: () => null },
    "lib/http/api-response": { apiErrorResponse: (error: { code?: string; httpStatus?: number }) => ({ body: { codigo: error.code }, status: error.httpStatus ?? 500 }) },
    "lib/comercial/cotacao-publica": {
      codigoEmpresaDoPedido: (url: URL) => url.searchParams.get("empresa") || null,
      escopoCotacaoPublica: async (_db: unknown, codigo: string | null) => {
        operacoes.push("escopo");
        return codigo ? { empresaId: EMPRESA_A, estabelecimentoId: null, porCodigo: true } : { empresaId: KIDMAIS, estabelecimentoId: null, porCodigo: false };
      },
    },
    "lib/comercial/repositories": {
      buscarPacoteVigenteDaEmpresaPorCodigo: async (empresaId: string, codigo: string) => {
        buscas.push([empresaId, codigo]);
        const id = pacotes[empresaId]?.[codigo];
        return id ? { id, codigo, nome: "Pacote", empresaId } : null;
      },
    },
    "lib/disponibilidade/escopo": { escopoDaEmpresa: async () => (operacoes.push("unidade"), { estabelecimentoId: "unidade-1" }) },
    "lib/disponibilidade/services": {
      isAvailabilityServiceError: (error: unknown) => error instanceof ErroHttp,
      // S-C: acima de 100 convidados o dublê recusa como o serviço real quando nenhum salão livre comporta.
      revalidarHorarioSelecionado: async (entrada: Record<string, unknown>) => {
        operacoes.push("horario");
        revalidacoes.push(entrada);
        if (Number(entrada.convidados) > 100) throw new ErroHttp("SEM_SALAO_PARA_CONVIDADOS", "Nenhum salão livre neste horário comporta.", 409);
        return { periodo: { configuracaoId: "turno-1" }, candidato: { inicio: "12:00", fim: "16:00" } };
      },
    },
    "lib/comercial/services": {
      isPricingServiceError: () => false,
      calcularResumoComercial: async (entrada: unknown) => {
        calculos.push(entrada);
        return { valorTotalTabela: 4812.34, valorAdicionais: 312.34, pacote: { valorTabelaBase: 4500, desconto: { percentual: 0, valor: 0, titulo: null }, valorTabelaAplicado: 4500,
          precoRegra: { categoriaHorario: "GERAL", convidadosMin: 30, convidadosMax: 80 }, convidadosFaturados: 40, minimoFaturavelAplicado: false } };
      },
    },
    "lib/comercial/adicionais-tenant": {
      adicionaisDoPacoteNoTenant: async (_db: unknown, pedido: Record<string, unknown>) => { adicionaisPedidos.push(pedido); return []; },
    },
    "lib/comercial/pacotes-admin": { PacoteAdminError: ErroHttp },
    "lib/comercial/catalogo-buffet-estrutura": { catalogoBuffetPorEmpresa: async () => true },
    "lib/fechamentos/services": {
      isFechamentoServiceError: () => false,
      criarFechamentoPublicoComIdentidade: async (entrada: Record<string, unknown>) => {
        envios.push(entrada);
        const pacote = { id: entrada.pacoteId, codigo: LIVRE, nome: "Festa Jardim" };
        return {
          fechamento: { id: "ffffffff-ffff-4fff-8fff-ffffffffffff", status: "PENDENTE" },
          resumoComercial: { pacote: { pacote, tabelaPreco: { id: "t", codigo: "T", nome: "Tabela" }, desconto: null }, adicionais: { itens: [] } },
          cliente: {}, aniversariante: {}, negociacaoNecessaria: false,
        };
      },
    },
    "lib/identidade/services": { isIdentityServiceError: () => false },
    "lib/clientes/services": { isClienteServiceError: () => false },
  };
  const cache = new Map();
  type Rota = { GET?: (r: unknown) => Promise<{ body: Record<string, unknown>; status: number }>; POST?: (r: unknown) => Promise<{ body: Record<string, unknown>; status: number }> };
  const carregar = (arquivo: string) => carregarModulo(arquivo, dubles, cache) as Rota;
  return {
    buscas, calculos, envios, adicionaisPedidos, operacoes, revalidacoes,
    cotacao: carregar("app/api/fechamentos/cotacao/route.ts"),
    adicionais: carregar("app/api/fechamentos/adicionais/route.ts"),
    catalogo: carregar("app/api/fechamentos/catalogo/route.ts"),
    envio: carregar("app/api/fechamentos/route.ts"),
  };
}

function pedido(caminho: string, corpo?: unknown) {
  return { nextUrl: new URL(`http://localhost${caminho}`), json: async () => corpo, headers: new Headers() };
}

const COTACAO = { dataFesta: "2026-11-14", horarioBase: "almoco", ajusteHorario: "0", horarioInicio: "12:00", horarioFim: "16:00", convidados: 40 };

test("cotação: /b aceita o código P_ do pacote da empresa do endereço; endereço atual: os sete e os extras da dona (F2)", async () => {
  const a = ambiente();
  const ok = await a.cotacao.POST!(pedido("/api/fechamentos/cotacao?empresa=buffet-a", { ...COTACAO, pacote: LIVRE }));
  assert.equal(ok.status, 200);
  assert.deepEqual(a.buscas, [[EMPRESA_A, LIVRE]], "buscado só na empresa do endereço");
  assert.equal((a.calculos[0] as { pacoteId: string }).pacoteId, PACOTE_LIVRE);
  a.operacoes.length = 0;
  const extra = await a.cotacao.POST!(pedido("/api/fechamentos/cotacao", { ...COTACAO, pacote: EXTRA_DONA }));
  assert.equal(extra.status, 200, "F2: o extra da dona cota no endereço atual");
  assert.deepEqual(a.buscas.at(-1), [KIDMAIS, EXTRA_DONA], "buscado só na dona");
  assert.equal((a.calculos.at(-1) as { pacoteId: string }).pacoteId, PACOTE_EXTRA_DONA);
  const deA = await a.cotacao.POST!(pedido("/api/fechamentos/cotacao", { ...COTACAO, pacote: LIVRE }));
  assert.equal(deA.status, 404, "o P_ de outra empresa não existe na dona");
  assert.deepEqual(a.buscas.at(-1), [KIDMAIS, LIVRE], "procurado na dona, nunca na empresa A");
  a.operacoes.length = 0;
  const buscasAntes = a.buscas.length;
  for (const recusado of ["POCKET", "p_minusculo", "foo"]) {
    const r = await a.cotacao.POST!(pedido("/api/fechamentos/cotacao", { ...COTACAO, pacote: recusado }));
    assert.equal(r.status, 400, recusado);
  }
  assert.equal(a.buscas.length, buscasAntes, "código V1 cru ou fora do padrão: nem consulta o banco");
  assert.deepEqual(a.operacoes, [], "recusa antes do escopo (sem banco), como antes");
  const comEspaco = await a.cotacao.POST!(pedido("/api/fechamentos/cotacao", { ...COTACAO, pacote: " pocket " }));
  assert.equal(comEspaco.status, 400, "endereço atual: o id exato, como o enum de antes");
  const legado = await a.cotacao.POST!(pedido("/api/fechamentos/cotacao", { ...COTACAO, pacote: "pocket" }));
  assert.equal(legado.status, 200, "endereço atual: id V1 inalterado");
  assert.deepEqual(a.buscas.at(-1), [KIDMAIS, "POCKET"]);
  for (const invalido of ["p_abc", "../POCKET", "A".repeat(51), ""]) {
    const r = await a.cotacao.POST!(pedido("/api/fechamentos/cotacao?empresa=buffet-a", { ...COTACAO, pacote: invalido }));
    assert.equal(r.status, 400, invalido);
  }
  const deOutra = await a.cotacao.POST!(pedido("/api/fechamentos/cotacao?empresa=buffet-a", { ...COTACAO, pacote: "P_OUTRAEMPRESA" }));
  assert.equal(deOutra.status, 404, "código que a empresa do endereço não tem");
});

test("adicionais e catálogo do buffet: /b pelo código P_; endereço atual: os sete e os extras da dona (F2)", async () => {
  const a = ambiente();
  const ok = await a.adicionais.GET!(pedido(`/api/fechamentos/adicionais?empresa=buffet-a&pacote=${LIVRE}&data=2026-11-14&convidados=40`));
  assert.equal(ok.status, 200);
  assert.equal(a.adicionaisPedidos[0].pacoteCodigo, LIVRE);
  assert.equal(a.adicionaisPedidos[0].empresaId, EMPRESA_A);
  const dona = await a.adicionais.GET!(pedido(`/api/fechamentos/adicionais?pacote=${EXTRA_DONA}&data=2026-11-14&convidados=40`));
  assert.equal(dona.status, 200);
  assert.equal(a.adicionaisPedidos[1].pacoteCodigo, EXTRA_DONA);
  assert.equal(a.adicionaisPedidos[1].empresaId, KIDMAIS);
  const donaV1Cru = await a.adicionais.GET!(pedido(`/api/fechamentos/adicionais?pacote=POCKET&data=2026-11-14&convidados=40`));
  assert.equal(donaV1Cru.status, 400, "endereço atual: os sete pelo id V1, como antes");
  assert.equal(a.adicionaisPedidos.length, 2);

  const catalogo = await a.catalogo.GET!(pedido(`/api/fechamentos/catalogo?empresa=buffet-a&pacote=${LIVRE}`));
  assert.equal(catalogo.status, 200);
  assert.deepEqual(a.buscas.at(-1), [EMPRESA_A, LIVRE]);
  const catalogoDona = await a.catalogo.GET!(pedido(`/api/fechamentos/catalogo?pacote=${EXTRA_DONA}`));
  assert.equal(catalogoDona.status, 200, "F2: o extra da dona");
  assert.deepEqual(a.buscas.at(-1), [KIDMAIS, EXTRA_DONA]);
  const catalogoDonaDeA = await a.catalogo.GET!(pedido(`/api/fechamentos/catalogo?pacote=${LIVRE}`));
  assert.equal(catalogoDonaDeA.status, 404, "o P_ de outra empresa não existe na dona");
  const catalogoDonaMinusculo = await a.catalogo.GET!(pedido(`/api/fechamentos/catalogo?pacote=pocket`));
  assert.equal(catalogoDonaMinusculo.status, 400, "endereço atual: código minúsculo recusado sem banco (F2; antes 404 pela normalização da caixa)");
  const catalogoInvalido = await a.catalogo.GET!(pedido(`/api/fechamentos/catalogo?empresa=buffet-a&pacote=p_x`));
  assert.equal(catalogoInvalido.status, 400);
  const catalogoV1 = await a.catalogo.GET!(pedido(`/api/fechamentos/catalogo?empresa=buffet-a&pacote=pocket`));
  assert.equal(catalogoV1.status, 404, "em /b o id V1 é traduzido (POCKET) e buscado na empresa, como nas outras rotas");
  assert.deepEqual(a.buscas.at(-1), [EMPRESA_A, "POCKET"]);
  const catalogoDonaV1 = await a.catalogo.GET!(pedido(`/api/fechamentos/catalogo?pacote=POCKET`));
  assert.equal(catalogoDonaV1.status, 200, "endereço atual: os sete códigos, como antes");
});

const FECHAMENTO = {
  identidadeTipo: "NOVO_CLIENTE", dataFesta: "2026-11-14", horarioBase: "almoco", ajusteHorario: "0", horarioInicio: "12:00", horarioFim: "16:00",
  statusDisponibilidade: "disponivel", convidadosPagantes: 40, buffetDefinicao: "depois", adicionaisSelecionados: [], valorCombinado: "4500,00",
  formaPagamento: "pix_avista", nomeCliente: "Cliente Sintético", cpf: "00000000191", email: "cliente@buffet.test", cep: "70000000",
  logradouro: "Rua Sintética", numero: "1", bairro: "Centro", cidade: "Brasília", uf: "DF", nomeAniversariante: "Aniversariante", idadeAniversariante: 6,
};

test("envio do fechamento: a data de nascimento é opcional, chega ao serviço em ISO e formato errado é recusado", async () => {
  const a = ambiente();
  const enviar = (extra: Record<string, unknown>) => a.envio.POST!(pedido("/api/fechamentos?empresa=buffet-a", { ...FECHAMENTO, pacote: LIVRE, ...extra }));
  const nascimento = () => (a.envios.at(-1)!.aniversariante as { dataNascimento: string | null }).dataNascimento;
  assert.equal((await enviar({})).status, 201);
  assert.equal(nascimento(), null, "página antiga, sem o campo");
  assert.equal((await enviar({ dataNascimentoAniversariante: null })).status, 201);
  assert.equal(nascimento(), null);
  assert.equal((await enviar({ dataNascimentoAniversariante: "2020-12-01", idadeAniversariante: "" })).status, 201);
  assert.equal(nascimento(), "2020-12-01");
  // Com a data, a idade digitada não conta: ausente ou fora da faixa não recusa. Sem a data, continua recusando.
  for (const idade of [undefined, 121]) {
    assert.equal((await enviar({ dataNascimentoAniversariante: "2020-12-01", idadeAniversariante: idade })).status, 201, String(idade));
    assert.equal(a.envios.at(-1)!.idadeAniversarianteEvento, null);
    assert.equal((await enviar({ idadeAniversariante: idade })).status, 400, String(idade));
  }
  const antes = a.envios.length;
  for (const ruim of ["01/12/2020", "2020-02-31", ""]) assert.equal((await enviar({ dataNascimentoAniversariante: ruim })).status, 400, ruim);
  assert.equal(a.envios.length, antes);
});

test("envio do fechamento: /b grava com o pacote P_ da empresa; endereço atual grava o extra da dona (F2); recusas (400, 409) antes de qualquer operação", async () => {
  const a = ambiente();
  const ok = await a.envio.POST!(pedido("/api/fechamentos?empresa=buffet-a", { ...FECHAMENTO, pacote: LIVRE }));
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal((ok.body.comercial as { pacote: { codigo: string } }).pacote.codigo, LIVRE);
  assert.equal(a.envios.length, 1);
  assert.equal(a.envios[0].pacoteId, PACOTE_LIVRE);
  assert.equal(a.envios[0].empresaEsperada, EMPRESA_A, "segunda barreira no serviço: empresa do endereço");
  assert.deepEqual(a.buscas, [[EMPRESA_A, LIVRE]]);

  a.operacoes.length = 0;
  const buscasAntes = a.buscas.length;
  for (const pacote of ["POCKET", "foo", " pocket ", "p_minusculo"]) {
    const dona = await a.envio.POST!(pedido("/api/fechamentos", { ...FECHAMENTO, pacote }));
    assert.equal(dona.status, 400, `endereço atual recusa ${JSON.stringify(pacote)} como antes (Dados inválidos)`);
    assert.equal(dona.body.erro, "Dados inválidos.");
  }
  const invalido = await a.envio.POST!(pedido("/api/fechamentos?empresa=buffet-a", { ...FECHAMENTO, pacote: "p_minusculo" }));
  assert.equal(invalido.status, 409);
  assert.equal(invalido.body.codigo, "PACOTE_FORA_ESCOPO_V1");
  assert.deepEqual(a.operacoes, [], "nenhuma recusa tocou escopo, unidade ou horário");
  assert.equal(a.buscas.length, buscasAntes, "nem buscou pacote");
  const deOutra = await a.envio.POST!(pedido("/api/fechamentos?empresa=buffet-a", { ...FECHAMENTO, pacote: "P_OUTRAEMPRESA" }));
  assert.equal(deOutra.status, 404);
  assert.equal(deOutra.body.codigo, "PACOTE_NAO_ENCONTRADO");
  assert.equal(a.envios.length, 1, "nenhum outro envio chegou ao serviço");
  const donaDeA = await a.envio.POST!(pedido("/api/fechamentos", { ...FECHAMENTO, pacote: LIVRE }));
  assert.equal(donaDeA.status, 404, "endereço atual: o P_ de outra empresa não existe na dona");
  assert.deepEqual(a.buscas.at(-1), [KIDMAIS, LIVRE]);
  assert.equal(a.envios.length, 1);
  const extra = await a.envio.POST!(pedido("/api/fechamentos", { ...FECHAMENTO, pacote: EXTRA_DONA }));
  assert.equal(extra.status, 201, JSON.stringify(extra.body));
  assert.equal(a.envios[1].pacoteId, PACOTE_EXTRA_DONA);
  assert.equal(a.envios[1].empresaEsperada, KIDMAIS, "segunda barreira no serviço: a dona");
});

test("S-C: cotação e envio revalidam o horário com os convidados; sem salão que comporte = 409 antes do preço e da gravação", async () => {
  const a = ambiente();
  const cotacao = await a.cotacao.POST!(pedido("/api/fechamentos/cotacao?empresa=buffet-a", { ...COTACAO, pacote: LIVRE, convidados: 80 }));
  assert.equal(cotacao.status, 200);
  assert.equal(a.revalidacoes.at(-1)!.convidados, 80, "a cotação passa os convidados à revalidação");
  const envio = await a.envio.POST!(pedido("/api/fechamentos?empresa=buffet-a", { ...FECHAMENTO, pacote: LIVRE, convidadosPagantes: 80 }));
  assert.equal(envio.status, 201, JSON.stringify(envio.body));
  assert.equal(a.revalidacoes.at(-1)!.convidados, 80, "o envio passa os convidados pagantes à revalidação");

  const calculosAntes = a.calculos.length;
  const enviosAntes = a.envios.length;
  const semSalao = await a.cotacao.POST!(pedido("/api/fechamentos/cotacao?empresa=buffet-a", { ...COTACAO, pacote: LIVRE, convidados: 120 }));
  assert.equal(semSalao.status, 409);
  assert.equal(semSalao.body.codigo, "SEM_SALAO_PARA_CONVIDADOS");
  assert.equal(a.calculos.length, calculosAntes, "a recusa vem antes do preço");
  const envioSemSalao = await a.envio.POST!(pedido("/api/fechamentos?empresa=buffet-a", { ...FECHAMENTO, pacote: LIVRE, convidadosPagantes: 120 }));
  assert.equal(envioSemSalao.status, 409);
  assert.equal(envioSemSalao.body.codigo, "SEM_SALAO_PARA_CONVIDADOS");
  assert.equal(a.envios.length, enviosAntes, "nada chegou ao serviço que grava");
});

test("rota pública traduz definir agora e escolher depois e entrega as escolhas ao serviço", async () => {
  const escolhas = { DOCES: ["12121212-1212-4121-8121-121212121212"] };
  for (const [buffetDefinicao, status, enviados] of [["agora", "DEFINIDO", escolhas], ["depois", "PENDENTE", {}]] as const) {
    const a = ambiente();
    const resposta = await a.envio.POST!(pedido("/api/fechamentos?empresa=buffet-a", { ...FECHAMENTO, pacote: LIVRE, buffetDefinicao, escolhasBuffet: enviados }));
    assert.equal(resposta.status, 201);
    assert.equal(a.envios[0].buffetStatus, status);
    assert.deepEqual(a.envios[0].escolhasBuffet, enviados);
  }
});

test("envio público ignora valor combinado e repassa apenas o total a conferir", async () => {
  const a = ambiente();
  for (const valorCombinado of ["1,00", "99000,00", undefined]) {
    const resposta = await a.envio.POST!(pedido("/api/fechamentos?empresa=buffet-a", {
      ...FECHAMENTO, pacote: LIVRE, valorCombinado, totalExibidoCentavos: 450000,
    }));
    assert.equal(resposta.status, 201);
    const entrada = a.envios.at(-1)!;
    assert.equal(entrada.totalExibidoCentavos, 450000);
    assert.equal("valorProposto" in entrada, false);
  }
});

test("cotação devolve o total do serviço com os extras escolhidos", async () => {
  const a = ambiente();
  const resposta = await a.cotacao.POST!(pedido("/api/fechamentos/cotacao?empresa=buffet-a", {
    ...COTACAO, pacote: LIVRE, adicionaisSelecionados: ["penne"], adicionaisQuantidades: { penne: 2 },
  }));
  assert.equal(resposta.status, 200);
  assert.deepEqual((a.calculos[0] as { adicionais: unknown[] }).adicionais, [{ codigo: "PENNE", quantidade: 2 }]);
  const dados = resposta.body.data as { total: number; adicionais: number };
  assert.equal(dados.total, 4812.34);
  assert.equal(dados.adicionais, 312.34);
});
