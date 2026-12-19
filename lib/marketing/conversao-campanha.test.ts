import test from "node:test";
import assert from "node:assert/strict";
import {
  chaveOrigem, chavesDePessoa, dataCivil, evidenciaProposta, LINHA_TOTAL, linhaDaOportunidade, montarDetalheConversao, montarResumoConversao, normalizarTelefone,
  SEM_PERMISSAO_FINANCEIRO, taxa, type BaseConversao, type FiltroConversao, type OportunidadeBase,
} from "./conversao-campanha.ts";
import { MarketingError } from "./erros.ts";

const op = (id: string, extra: Partial<OportunidadeBase> = {}): OportunidadeBase => ({
  id, tipo: "CONTATO", contatoId: id, fechamentoId: null, clienteId: null, nome: id, clienteChave: null, telefone: null, clienteTelefone: null,
  contatoEm: "2026-11-10", inicioEm: "2026-11-10", canal: "FORMULARIO_SITE", campanhaId: "ig", campanhaNome: "IG", origemCodigo: "INSTAGRAM",
  fonteAtribuicao: "CONTATO", atribuicaoAlvo: null, propostaRegistradaEm: null, propostaConversaEm: null, propostaInferidaEm: null,
  perdida: false, perdidaEm: null, perdaMotivo: null, anonimizado: false, atribuicaoOculta: false,
  ...extra,
});
const filtro = (extra: Partial<FiltroConversao> = {}): FiltroConversao =>
  ({ empresaId: "e", de: "2026-11-01", ate: "2026-11-30", permissoes: { valores: true }, agora: new Date("2027-01-31T15:00:00Z"), ...extra });

test("telefone normalizado: só dígitos e sem o 55 do Brasil", () => {
  assert.equal(normalizarTelefone("+55 (11) 98888-7777"), "11988887777");
  assert.equal(normalizarTelefone("1133334444"), "1133334444");
  assert.equal(normalizarTelefone("551133334444"), "1133334444");
  assert.equal(normalizarTelefone(null), null);
  assert.equal(normalizarTelefone(" - "), null);
  // Rodada 1 do Astra (P2-e): o sentinela de anonimização do Wall-e é telefone ausente.
  assert.equal(normalizarTelefone("0000000000"), null);
  assert.equal(normalizarTelefone("+55 00000-00000"), null);
});

test("pessoa: cliente principal; telefone liga ao único cliente com ele; sem telefone, a própria oportunidade", () => {
  const chaves = chavesDePessoa([
    op("a", { clienteChave: "c1", telefone: "5511911112222" }),
    op("b", { telefone: "11911112222" }), // mesmo telefone do cliente c1, sem cliente → c1
    op("c", { telefone: "11933334444" }), op("d", { telefone: "+55 11 93333-4444" }), // mesmo telefone sem cliente → uma pessoa
    op("e", { clienteChave: "c2", clienteTelefone: "11955556666" }), op("f", { clienteChave: "c3", clienteTelefone: "11955556666" }),
    op("g", { telefone: "11955556666" }), // dois clientes com o telefone: não liga a nenhum
    op("h"),
  ]);
  assert.deepEqual(Object.fromEntries(chaves), {
    a: "cliente:c1", b: "cliente:c1", c: "telefone:11933334444", d: "telefone:11933334444", e: "cliente:c2", f: "cliente:c3",
    g: "telefone:11955556666", h: "oportunidade:h",
  });
});

test("linha: atribuição registrada vence; anterior à medição só sem campanha e sem origem; desconhecida; não registrada; origem própria", () => {
  // Decisão de 03/12/2026: só vai para "anterior" quem começou antes de medidoDesde E não tem campanha nem origem.
  const semNada = { campanhaId: null, campanhaNome: null, origemCodigo: null };
  assert.equal(linhaDaOportunidade(op("a", { inicioEm: "2026-10-31", ...semNada }), "2026-11-01").tipo, "ANTERIOR_A_MEDICAO");
  // Rodada 1 do Astra (P2-h): sem primeiro contato não há medição; nada vai para "anterior" (fica em não registrada).
  assert.equal(linhaDaOportunidade(op("a", semNada), null).tipo, "NAO_REGISTRADA", "sem medição e sem atribuição");
  assert.equal(linhaDaOportunidade(op("a", { ...semNada, inicioEm: null }), "2026-11-01").tipo, "NAO_REGISTRADA", "sem início conhecido");
  assert.equal(linhaDaOportunidade(op("a", { inicioEm: "2026-10-31" }), "2026-11-01").chave, "campanha:ig", "campanha registrada vence a medição");
  assert.equal(linhaDaOportunidade(op("a"), null).chave, "campanha:ig");
  assert.equal(linhaDaOportunidade(op("a", { inicioEm: "2026-10-31", campanhaId: null, origemCodigo: "INDICACAO" }), "2026-11-01").chave, chaveOrigem("INDICACAO"), "origem registrada vence");
  assert.equal(linhaDaOportunidade(op("a", { inicioEm: "2026-10-31", campanhaId: null, origemCodigo: "DESCONHECIDA" }), "2026-11-01").chave, "desconhecida");
  assert.deepEqual(linhaDaOportunidade(op("a"), "2026-11-01"), { chave: "campanha:ig", tipo: "CAMPANHA", campanhaId: "ig", campanhaNome: "IG", comoConheceu: "INSTAGRAM" });
  assert.equal(linhaDaOportunidade(op("a", { campanhaId: null, origemCodigo: "DESCONHECIDA" }), "2026-11-01").chave, "desconhecida");
  assert.equal(linhaDaOportunidade(op("a", { campanhaId: null, origemCodigo: null }), "2026-11-01").chave, "nao_registrada");
  assert.equal(linhaDaOportunidade(op("a", { campanhaId: null, origemCodigo: "INDICACAO" }), "2026-11-01").chave, chaveOrigem("INDICACAO"));
});

test("proposta: primeira evidência datada; nível mais forte; inferida sem data", () => {
  const R = "2027-01-31";
  assert.deepEqual(evidenciaProposta(op("a", { propostaRegistradaEm: "2026-11-20", propostaConversaEm: "2026-11-18" }), R),
    { nivel: "REGISTRADA", data: "2026-11-18", nivelDaData: "IDENTIFICADA_NA_CONVERSA" });
  assert.deepEqual(evidenciaProposta(op("a", { propostaConversaEm: "2026-11-18", propostaInferidaEm: "2026-11-25" }), R),
    { nivel: "IDENTIFICADA_NA_CONVERSA", data: "2026-11-18", nivelDaData: "IDENTIFICADA_NA_CONVERSA" });
  assert.deepEqual(evidenciaProposta(op("a", { propostaInferidaEm: "2026-11-25" }), R), { nivel: "INFERIDA_PELA_ETAPA", data: null, nivelDaData: null });
  assert.equal(evidenciaProposta(op("a"), R), null);
});

test("rodada 3: corte de fatos futuros em relação a HOJE (relógio da leitura); nível e data escolhidos depois do corte", () => {
  const o = op("a", { propostaConversaEm: "2026-11-20", propostaRegistradaEm: "2026-12-10", propostaInferidaEm: "2026-12-05" });
  // Antes: a ação FEITA de dezembro e o marco de dezembro ainda não existiam.
  assert.deepEqual(evidenciaProposta(o, "2026-11-30"), { nivel: "IDENTIFICADA_NA_CONVERSA", data: "2026-11-20", nivelDaData: "IDENTIFICADA_NA_CONVERSA" });
  // Depois: o registro promove o nível, mas a data continua a primeira (novembro).
  assert.deepEqual(evidenciaProposta(o, "2026-12-31"), { nivel: "REGISTRADA", data: "2026-11-20", nivelDaData: "IDENTIFICADA_NA_CONVERSA" });
  // Só inferida: entra só quando o marco/contrato já existia.
  const inferida = op("b", { propostaInferidaEm: "2026-12-05" });
  assert.equal(evidenciaProposta(inferida, "2026-12-04"), null);
  assert.deepEqual(evidenciaProposta(inferida, "2026-12-05"), { nivel: "INFERIDA_PELA_ETAPA", data: null, nivelDaData: null });
  // No resumo: a mesma safra lida em dois "hoje" diferentes (relógio injetado só no teste).
  const b: BaseConversao = { medidoDesde: "2026-11-01", oportunidades: [o, inferida], contratos: [], lancamentos: [], sinais: [], correcoes: [], conversasSemCartao: 0 };
  const antes = montarResumoConversao(b, filtro({ agora: new Date("2026-11-30T15:00:00Z") })).safra.total.indicadores;
  const depois = montarResumoConversao(b, filtro({ agora: new Date("2026-12-31T15:00:00Z") })).safra.total.indicadores;
  assert.deepEqual([antes.proposta.quantidade, antes.propostaRegistrada.quantidade, antes.propostaIdentificadaNaConversa.quantidade, antes.propostaInferidaPelaEtapa.quantidade], [1, 0, 1, 0]);
  assert.deepEqual([depois.proposta.quantidade, depois.propostaRegistrada.quantidade, depois.propostaIdentificadaNaConversa.quantidade, depois.propostaInferidaPelaEtapa.quantidade], [2, 1, 0, 1]);
  // Movimento de dezembro: a primeira proposta de "a" é de novembro (fora); a inferida não tem data de envio (fora).
  const dez = montarResumoConversao(b, filtro({ de: "2026-12-01", ate: "2026-12-31", agora: new Date("2026-12-31T15:00:00Z") }));
  assert.equal(dez.movimento.total.indicadores.propostas.quantidade, 0);
  const nov = montarDetalheConversao(b, filtro({ agora: new Date("2026-12-31T15:00:00Z") }), { leitura: "MOVIMENTO", indicador: "propostas", linha: LINHA_TOTAL });
  assert.deepEqual(nov.itens.map((i) => [i.id, i.data, i.nivel]), [["a", "2026-11-20", "IDENTIFICADA_NA_CONVERSA"]], "nível da evidência que dá a data");
  // Assinatura e perda depois de hoje não contam.
  const c: BaseConversao = { ...b, oportunidades: [op("x", { perdida: true, perdidaEm: "2026-12-10" }), op("y", { contatoEm: "2026-11-11" })],
    contratos: [{ id: "cy", oportunidadeId: "y", nome: "y", assinadoEm: "2026-12-02", canceladoEm: null, valorCentavos: 1, importado: false }] };
  const t = (ref: string) => { const i = montarResumoConversao(c, filtro({ agora: new Date(ref + "T15:00:00Z") })).safra.total.indicadores; return [i.assinaram.quantidade, i.emAberto.quantidade, i.perdidas.quantidade]; };
  assert.deepEqual(t("2026-11-30"), [0, 2, 0]);
  assert.deepEqual(t("2026-12-31"), [1, 0, 1]);
});

test("rodada 1 (P2-a): item de proposta da safra com a primeira data datada e o nível; null quando só inferida", () => {
  const b: BaseConversao = { medidoDesde: "2026-11-01", conversasSemCartao: 0, contratos: [], lancamentos: [], sinais: [], correcoes: [], oportunidades: [
    op("a", { clienteChave: "c1", propostaRegistradaEm: "2026-11-22" }), op("a2", { clienteChave: "c1", contatoEm: "2026-11-12", propostaConversaEm: "2026-11-15" }),
    op("b", { propostaInferidaEm: "2026-11-25" }),
  ] };
  const d = montarDetalheConversao(b, filtro(), { leitura: "SAFRA", indicador: "proposta", linha: LINHA_TOTAL });
  assert.deepEqual(d.itens.map((i) => [i.id, i.data, i.nivel]), [["cliente:c1", "2026-11-15", "REGISTRADA"], ["pessoa:b", null, "INFERIDA_PELA_ETAPA"]].sort((x, y) => String(x[1] ?? "").localeCompare(String(y[1] ?? ""))));
});

test("taxa: denominador 0 sem dados; base pequena abaixo de 10", () => {
  assert.deepEqual(taxa(0, 0), { numerador: 0, denominador: 0, valor: null, semDados: true, basePequena: false });
  assert.deepEqual(taxa(0, 1), { numerador: 0, denominador: 1, valor: null, semDados: false, basePequena: true }, "base pequena: só n de d");
  assert.deepEqual(taxa(2, 3), { numerador: 2, denominador: 3, valor: null, semDados: false, basePequena: true });
  assert.deepEqual(taxa(9, 9).valor, null);
  assert.deepEqual(taxa(5, 10), { numerador: 5, denominador: 10, valor: 0.5, semDados: false, basePequena: false });
});

function base(): BaseConversao {
  return {
    medidoDesde: "2026-11-01",
    oportunidades: [
      op("k1", { clienteChave: "ana", nome: "Ana" }),
      op("k2", { clienteChave: "ana", nome: "Ana", contatoEm: "2026-11-15", inicioEm: "2026-11-15", tipo: "FECHAMENTO", fechamentoId: "f2", propostaRegistradaEm: "2026-11-16" }),
      op("k3", { nome: "Bia", telefone: "11900001111", campanhaId: null, origemCodigo: "INDICACAO", perdida: true, perdidaEm: "2026-11-20", perdaMotivo: "Preço" }),
      op("k4", { nome: "Caio", campanhaId: null, origemCodigo: null, inicioEm: "2026-10-01", contatoEm: "2026-11-02" }),
    ],
    contratos: [
      { id: "ct1", oportunidadeId: "k2", nome: "Ana", assinadoEm: "2026-11-25", canceladoEm: "2026-12-05", valorCentavos: 500000, importado: false },
      { id: "ct2", oportunidadeId: "k2", nome: "Ana", assinadoEm: "2027-02-01", canceladoEm: null, valorCentavos: 100000, importado: false },
      { id: "ct3", oportunidadeId: "k4", nome: "Caio", assinadoEm: "2026-11-30", canceladoEm: null, valorCentavos: null, importado: true },
    ],
    lancamentos: [
      { id: "r1", contratoId: "ct1", tipo: "RECEBIMENTO", em: "2026-11-25", centavos: 100000 },
      { id: "d1", contratoId: "ct1", tipo: "DEVOLUCAO", em: "2026-12-06", centavos: 40000 },
    ],
    sinais: [], correcoes: [], conversasSemCartao: 0,
  };
}

test("resumo: pessoas únicas no total, contrato depois da referência fora, importado só na lacuna, cobertura", () => {
  const r = montarResumoConversao(base(), filtro());
  const total = r.safra.total.indicadores;
  assert.equal(total.pedidos.quantidade, 4);
  assert.equal(total.contatos.quantidade, 3, "Ana conta uma vez");
  assert.deepEqual([total.assinaram.quantidade, total.cancelaram.quantidade, total.perdidas.quantidade, total.emAberto.quantidade], [1, 1, 1, 1]);
  // Partição (rodada 1, P1-6): Ana assinou (k2) e tem k1 aberta ⇒ só em assinaram, com outrasEmAberto = 1.
  const assinaram = montarDetalheConversao(base(), filtro(), { leitura: "SAFRA", indicador: "assinaram", linha: LINHA_TOTAL }).itens;
  assert.deepEqual(assinaram.map((i) => [i.nome, i.outrasEmAberto]), [["Ana", 1]]);
  assert.deepEqual([total.contratos.quantidade, total.contratos.valorCentavos], [1, 500000], "ct2 é posterior à referência; ct3 é importado");
  assert.equal(total.recebidoLiquido.valorCentavos, 60000);
  assert.deepEqual(r.safra.linhas.map((l) => l.chave), ["campanha:ig", chaveOrigem("INDICACAO"), "anterior"]);
  assert.deepEqual(r.safra.linhas[0].taxas!.contatoContrato, { numerador: 1, denominador: 1, valor: null, semDados: false, basePequena: true });
  assert.equal(r.lacunas.semDataDeAssinatura.quantidade, 1);
  assert.equal(r.lacunas.semDataDeAssinatura.valorCentavos, null, "valor desconhecido não vira zero");
  assert.equal(r.movimento.total.indicadores.contratos.quantidade, 1);
  assert.equal(r.cobertura.parcial, true);
  assert.deepEqual(r.cobertura.motivos.map((m) => [m.codigo, m.quantidade]),
    [["CONVERSAS_WHATSAPP_SEM_CARTAO", 0], ["ANTERIOR_A_MEDICAO", 1], ["SEM_DATA_DE_ASSINATURA", 1], ["PROPOSTA_SO_INFERIDA", 0],
      ["PROPOSTA_HISTORICO_SEM_EVIDENCIA", null], ["PERDA_SEM_DATA", 0]]);
  assert.equal(r.versaoDefinicoes, "conversao-campanha/2026-12-18.1");
  assert.deepEqual([r.lacunas.semDataDeAssinatura.semValor], [1], "subtotal visível do item sem valor (rodada 1, P2-c)");
  assert.equal(r.safra.total.tipo, "TOTAL");
  assert.equal(r.movimento.total.tipo, "TOTAL");
  assert.ok(r.safra.linhas.every((l) => l.tipo !== "TOTAL"));
  assert.ok(r.notas.some((n) => n.includes("estado atual dos registros") && n.includes("como estão registrados hoje")));
  assert.equal(r.filtros.referencia, "2027-01-31", "a referência devolvida é hoje em São Paulo");
  assert.equal(r.lidoEm, "2027-01-31T15:00:00.000Z");
  // Lacuna sem campanha: k4 é "anterior" (fora); k1/k2 têm campanha; k3 tem origem. Nada aqui.
  assert.deepEqual(r.lacunas.semCampanha, { quantidade: 0, itens: [] });
});


test('triagem preserva pedidos brutos, fontes e histórico sem contar descartes nas taxas ou propostas', () => {
  const dados = base();
  dados.oportunidades.push(
    op('arquivo-valido', { arquivada: true }),
    op('teste-ana', { clienteChave: 'ana', arquivada: true, excluidaPelaTriagem: true, propostaRegistradaEm: '2026-11-05' }),
    op('fornecedor', { arquivada: true, excluidaPelaTriagem: true, campanhaId: 'exclusiva', propostaConversaEm: '2026-11-20' }),
    op('engano-sem-origem', { arquivada: true, excluidaPelaTriagem: true, campanhaId: null, origemCodigo: null }),
  );
  dados.correcoes.push({
    id: 'corrige-fornecedor', alvoTipo: 'CONTATO', alvoId: 'fornecedor', data: '2026-12-01', registradoEm: '2026-12-01T15:00:00Z',
    motivo: null, autor: null, anonimizada: false,
    anterior: { campanhaId: null, campanhaNome: null, origemCodigo: 'DESCONHECIDA' },
    nova: { campanhaId: 'exclusiva', campanhaNome: 'Campanha exclusiva', origemCodigo: 'INSTAGRAM' },
  });
  const resumo = montarResumoConversao(dados, filtro());
  assert.deepEqual(resumo.correcoesDepoisDoPeriodo.itens.map((i) => i.id), ['corrige-fornecedor']);
  const { indicadores, taxas } = resumo.safra.total;
  assert.deepEqual([indicadores.pedidosBrutos.quantidade, indicadores.pedidos.quantidade, indicadores.contatos.quantidade], [8, 5, 4]);
  assert.equal(resumo.lacunas.semCampanha.quantidade, 0, 'o pedido removido não exige correção de origem');
  assert.deepEqual([indicadores.arquivadas.quantidade, indicadores.perdidas.quantidade, indicadores.assinaram.quantidade], [1, 1, 1]);
  assert.equal(taxas!.contatoContrato.denominador, 4);
  assert.equal(resumo.movimento.total.indicadores.propostas.quantidade, 1);
  assert.equal(resumo.movimento.total.indicadores.contratos.valorCentavos, 500000);
  const linha = resumo.safra.linhas.find((l) => l.chave === 'campanha:exclusiva')!;
  assert.equal(linha.taxas!.contatoContrato.semDados, true);
  for (const [indicador, ids] of [['pedidosBrutos', ['fornecedor']], ['pedidos', []]] as const) {
    const detalhe = montarDetalheConversao(dados, filtro(), { leitura: 'SAFRA', indicador, linha: linha.chave });
    assert.equal(detalhe.quantidade, linha.indicadores[indicador].quantidade);
    assert.deepEqual(detalhe.itens.map((i) => i.id), ids);
  }
  const restaurada = dados.oportunidades.find((o) => o.id === 'fornecedor')!;
  restaurada.excluidaPelaTriagem = false;
  restaurada.arquivada = false;
  const depois = montarResumoConversao(dados, filtro());
  assert.deepEqual([depois.safra.total.indicadores.pedidosBrutos.quantidade, depois.safra.total.indicadores.pedidos.quantidade], [8, 6]);
});

test("lacuna sem campanha: só oportunidades da leitura sem campanha e sem origem, com o alvo do editor", () => {
  const b = base();
  b.oportunidades.push(
    op("k5", { nome: "Duda", campanhaId: null, origemCodigo: "DESCONHECIDA", contatoEm: "2026-11-05", inicioEm: "2026-11-05" }),
    op("k6", { nome: "Eva", campanhaId: null, origemCodigo: null, tipo: "FECHAMENTO", fechamentoId: "f6", contatoEm: "2026-11-06", inicioEm: "2026-11-06" }),
    op("k7", { nome: "Fora", campanhaId: null, origemCodigo: null, contatoEm: "2026-12-20", inicioEm: "2026-12-20" }),
  );
  const r = montarResumoConversao(b, filtro());
  assert.deepEqual(r.lacunas.semCampanha.itens.map((i) => [i.id, i.alvoTipo, i.linha]), [["k5", "CONTATO", "DESCONHECIDA"], ["k6", "FECHAMENTO", "NAO_REGISTRADA"]]);
  assert.equal(r.lacunas.semCampanha.quantidade, 2);
  assert.ok(!JSON.stringify(r.lacunas.semCampanha).includes("1190"), "sem telefone");
});

test("detalhe reproduz o resumo em toda linha e indicador; sem permissão os valores ficam indisponíveis, nunca zero", () => {
  for (const valores of [true, false]) {
    const f = filtro({ permissoes: { valores } });
    const r = montarResumoConversao(base(), f);
    for (const bloco of [r.safra, r.movimento]) {
      for (const linha of [...bloco.linhas, bloco.total]) {
        for (const [codigo, ind] of Object.entries(linha.indicadores)) {
          const d = montarDetalheConversao(base(), f, { leitura: bloco.leitura, indicador: codigo, linha: linha.chave });
          assert.equal(d.itens.length, ind.quantidade, `${bloco.leitura}/${linha.chave}/${codigo}`);
          assert.deepEqual(d.valorCentavos, ind.valorCentavos);
          if (ind.valorCentavos !== undefined && valores) {
            const soma = d.itens.reduce((s, i) => s + (typeof i.valorCentavos === "number" ? i.valorCentavos : 0), 0);
            if (ind.valorCentavos !== null) assert.equal(soma, ind.valorCentavos);
          }
          if (!valores && ind.valorCentavos !== undefined) {
            assert.deepEqual(ind.valorCentavos, SEM_PERMISSAO_FINANCEIRO);
            assert.ok(d.itens.every((i) => i.valorCentavos === undefined || i.valorCentavos === SEM_PERMISSAO_FINANCEIRO));
          }
        }
      }
    }
    if (!valores) assert.deepEqual(r.lacunas.semDataDeAssinatura.valorCentavos, SEM_PERMISSAO_FINANCEIRO);
  }
});

test("filtro inválido: período e indicador", () => {
  assert.throws(() => montarResumoConversao(base(), filtro({ de: "2026-12-01" })), MarketingError);
  assert.throws(() => montarDetalheConversao(base(), filtro(), { leitura: "SAFRA", indicador: "inexistente", linha: LINHA_TOTAL }), MarketingError);
  assert.throws(() => montarDetalheConversao(base(), filtro(), { leitura: "X" as "SAFRA", indicador: "pedidos", linha: LINHA_TOTAL }), MarketingError);
});

test("movimento: cancelamento de contrato importado conta e vem marcado como importado; não entra em contratos", () => {
  const b = base();
  b.contratos[2].canceladoEm = "2026-11-28"; // ct3, importado
  const r = montarResumoConversao(b, filtro());
  assert.equal(r.movimento.total.indicadores.cancelamentos.quantidade, 1);
  assert.equal(r.movimento.total.indicadores.contratos.quantidade, 1);
  const d = montarDetalheConversao(b, filtro(), { leitura: "MOVIMENTO", indicador: "cancelamentos", linha: LINHA_TOTAL });
  assert.deepEqual(d.itens.map((i) => [i.id, i.importado ?? false]), [["ct3", true]]);
  const c = montarDetalheConversao(b, filtro(), { leitura: "MOVIMENTO", indicador: "contratos", linha: LINHA_TOTAL });
  assert.ok(c.itens.every((i) => i.importado === undefined));
});

test("pessoa: id exposto é opaco e nenhum item de detalhe carrega dígitos de telefone", () => {
  const b = base();
  b.oportunidades.push(op("k5", { nome: "Duda", telefone: "+55 11 97777-6666" }), op("k6", { nome: "Duda", telefone: "11977776666", contatoEm: "2026-11-12", inicioEm: "2026-11-12" }));
  const digitos = b.oportunidades.flatMap((o) => [o.telefone, o.clienteTelefone]).map(normalizarTelefone).filter((t): t is string => !!t);
  assert.ok(digitos.length >= 3);
  const r = montarResumoConversao(b, filtro());
  const json = [JSON.stringify(r)];
  for (const bloco of [r.safra, r.movimento]) for (const linha of [...bloco.linhas, bloco.total]) for (const codigo of Object.keys(linha.indicadores)) {
    const d = montarDetalheConversao(b, filtro(), { leitura: bloco.leitura, indicador: codigo, linha: linha.chave });
    json.push(JSON.stringify(d));
    for (const i of d.itens) if (i.tipo === "PESSOA") assert.match(i.id, /^(cliente|pessoa):/);
  }
  // Rodada 1 do Astra (P3-4): \D (não-dígito), não a letra D: o controle precisa conseguir falhar.
  for (const t of digitos) for (const j of json) assert.ok(!j.replace(/\D/g, "").includes(t), "telefone vazou: " + t);
  assert.ok(JSON.stringify(b.oportunidades).replace(/\D/g, "").includes(digitos[0]), "controle positivo: na base os dígitos aparecem");
  const contatos = montarDetalheConversao(b, filtro(), { leitura: "SAFRA", indicador: "contatos", linha: LINHA_TOTAL });
  assert.ok(contatos.itens.some((i) => i.id === "pessoa:k5" && i.oportunidadeIds.length === 2), "as duas oportunidades do mesmo telefone são uma pessoa com id da primeira");
});

test("rodada 1 (P1-6): safra é partição — assinaram + em aberto + perdidas = contatos, por linha e no total", () => {
  const b = base();
  b.oportunidades.push(
    // Família com uma assinada e uma em aberto (mesmo cliente, linhas diferentes).
    op("f1", { clienteChave: "fam", nome: "Família", tipo: "FECHAMENTO", fechamentoId: "f1" }),
    op("f2", { clienteChave: "fam", nome: "Família", campanhaId: null, origemCodigo: "INDICACAO", contatoEm: "2026-11-12", inicioEm: "2026-11-12" }),
    // Pessoa com uma perdida e uma aberta: em aberto.
    op("g1", { telefone: "11922223333", perdida: true, perdidaEm: "2026-11-20" }), op("g2", { telefone: "11922223333", contatoEm: "2026-11-21", inicioEm: "2026-11-21" }),
  );
  b.contratos.push({ id: "cf", oportunidadeId: "f1", nome: "Família", assinadoEm: "2026-11-28", canceladoEm: null, valorCentavos: 100, importado: false });
  const r = montarResumoConversao(b, filtro());
  for (const l of [...r.safra.linhas, r.safra.total]) {
    const n = (c: string) => l.indicadores[c].quantidade;
    assert.equal(n("assinaram") + n("emAberto") + n("arquivadas") + n("perdidas"), n("contatos"), "partição na linha " + l.chave);
  }
  const d = (indicador: string, linha = LINHA_TOTAL) => montarDetalheConversao(b, filtro(), { leitura: "SAFRA", indicador, linha }).itens;
  const familia = d("assinaram").find((i) => i.id === "cliente:fam");
  assert.equal(familia?.outrasEmAberto, 1, "a família assinou e ainda tem uma em aberto");
  assert.ok(!d("emAberto").some((i) => i.id === "cliente:fam"), "quem assinou não aparece em aberto");
  assert.ok(d("emAberto").some((i) => i.oportunidadeIds.includes("g1")), "perdida + aberta = em aberto");
  // Na linha da 2ª oportunidade (só a aberta), a família está em aberto: a pessoa é avaliada pelas oportunidades da linha.
  assert.ok(d("emAberto", chaveOrigem("INDICACAO")).some((i) => i.id === "cliente:fam"));
});

test("rodada 1 (P2-d): correções só na cadeia de atribuição que dá o crédito", () => {
  const b = base();
  // k1 herda a atribuição do cliente; k2 (2ª negociação) tem campanha própria.
  b.oportunidades[0].atribuicaoAlvo = "CLIENTE:ana";
  b.oportunidades[1].atribuicaoAlvo = "FECHAMENTO:f2";
  const corr = (id: string, alvoTipo: "CLIENTE" | "FECHAMENTO" | "CONTATO", alvoId: string) => ({
    id, alvoTipo, alvoId, data: "2026-12-10", registradoEm: "2026-12-10T12:00:00Z", motivo: "ajuste", autor: null, anonimizada: false,
    anterior: { campanhaId: null, campanhaNome: null, origemCodigo: "INSTAGRAM" }, nova: { campanhaId: "ig", campanhaNome: "IG", origemCodigo: "INSTAGRAM" },
  });
  b.correcoes = [corr("x1", "CLIENTE", "ana"), corr("x2", "CONTATO", "k9"), corr("x3", "FECHAMENTO", "f2")];
  const ids = (bb: BaseConversao) => montarResumoConversao(bb, filtro()).correcoesDepoisDoPeriodo.itens.map((c) => c.id);
  assert.deepEqual(ids(b), ["x1", "x3"], "correção de contato sem crédito na leitura fica fora");
  // Só a 2ª negociação presente: a correção do cliente (que credita a 1ª) não aparece.
  const so2 = { ...b, oportunidades: b.oportunidades.filter((o) => o.id !== "k1") };
  assert.deepEqual(ids(so2), ["x3"]);
  assert.ok(!("alvoId" in montarResumoConversao(b, filtro()).correcoesDepoisDoPeriodo.itens[0]));
});

test("rodada 1 (P2-e): dois cartões anonimizados (telefone sentinela) na mesma safra são duas pessoas", () => {
  const b = base();
  b.oportunidades.push(op("w1", { nome: "Anonimizado", telefone: "0000000000", anonimizado: true, atribuicaoOculta: true, campanhaId: null }),
    op("w2", { nome: "Anonimizado", telefone: "0000000000", anonimizado: true, atribuicaoOculta: true, campanhaId: null }));
  const contatos = montarDetalheConversao(b, filtro(), { leitura: "SAFRA", indicador: "contatos", linha: LINHA_TOTAL }).itens;
  assert.deepEqual(contatos.filter((i) => i.oportunidadeIds.some((o) => o.startsWith("w"))).map((i) => i.id), ["pessoa:w1", "pessoa:w2"]);
});

test("rodada 1 (P2-f, P2-h): cobertura com proposta só inferida e sem primeiro contato", () => {
  const b = base();
  b.oportunidades.push(op("i1", { propostaInferidaEm: "2026-11-26" }));
  const r = montarResumoConversao(b, filtro());
  const m = Object.fromEntries(r.cobertura.motivos.map((x) => [x.codigo, x.quantidade]));
  assert.equal(m.PROPOSTA_SO_INFERIDA, 1);
  assert.equal(m.PROPOSTA_HISTORICO_SEM_EVIDENCIA, null, "histórico sem evidência: quantidade não mensurável");
  assert.equal(r.cobertura.parcial, true);
  const sem = montarResumoConversao({ ...base(), medidoDesde: null }, filtro());
  assert.ok(!sem.safra.linhas.some((l) => l.tipo === "ANTERIOR_A_MEDICAO"), "sem medição nada vai para anterior");
  assert.ok(sem.safra.linhas.some((l) => l.chave === "nao_registrada"));
  assert.equal(sem.cobertura.motivos.find((x) => x.codigo === "SEM_PRIMEIRO_CONTATO")?.quantidade, null);
  assert.equal(sem.cobertura.motivos.find((x) => x.codigo === "ANTERIOR_A_MEDICAO")?.quantidade, 0);
});

test("rodada 1 (P3-2, P3-3): data civil real e só chaves próprias do catálogo", () => {
  assert.throws(() => montarResumoConversao(base(), filtro({ de: "2026-02-31", ate: "2026-03-10" })), /Período inválido/);
  assert.equal(dataCivil("2028-02-29"), true);
  assert.equal(dataCivil("2027-02-29"), false);
  for (const indicador of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
    assert.throws(() => montarDetalheConversao(base(), filtro(), { leitura: "SAFRA", indicador, linha: LINHA_TOTAL }), MarketingError, indicador);
    assert.throws(() => montarDetalheConversao(base(), filtro(), { leitura: "MOVIMENTO", indicador, linha: LINHA_TOTAL }), MarketingError, indicador);
  }
});

test("rodada 1 (P2-i): o resumo lê cada oportunidade um número fixo de vezes, sem depender da quantidade de linhas", () => {
  const leituras = (campanhas: number, n: number) => {
    let lidas = 0;
    const ops = Array.from({ length: n }, (_, i) => {
      const o = op("o" + i, { campanhaId: "c" + (i % campanhas), campanhaNome: "C" + (i % campanhas) });
      const v = o.contatoEm;
      Object.defineProperty(o, "contatoEm", { get() { lidas++; return v; }, enumerable: true });
      return o;
    });
    const b: BaseConversao = { medidoDesde: "2026-11-01", conversasSemCartao: 0, sinais: [], lancamentos: [], oportunidades: ops, contratos: [], correcoes: [] };
    const r = montarResumoConversao(b, filtro());
    assert.equal(r.safra.total.indicadores.contatos.quantidade, n);
    return lidas / n;
  };
  const poucas = leituras(2, 2000);
  const muitas = leituras(40, 2000);
  // Antes: cada par linha–indicador filtrava todas as oportunidades (leituras crescendo com linhas × indicadores).
  assert.equal(muitas, poucas, "40 linhas leem o mesmo que 2 linhas");
  assert.ok(poucas <= 10, "leituras por oportunidade: " + poucas);
});

// ---------------------------------------------------------------------------------------------------------------
// Rodada 2 do Astra
// ---------------------------------------------------------------------------------------------------------------
test("rodada 2 (P2 cobertura): limitação histórica sempre presente, com quantidade nula, mesmo sem nenhuma inferência", () => {
  const b: BaseConversao = { medidoDesde: "2026-11-01", conversasSemCartao: 0, contratos: [], lancamentos: [], sinais: [], correcoes: [],
    oportunidades: [op("so-contato")] };
  const r = montarResumoConversao(b, filtro());
  const m = Object.fromEntries(r.cobertura.motivos.map((x) => [x.codigo, x.quantidade]));
  assert.equal(m.PROPOSTA_SO_INFERIDA, 0, "nenhuma inferência observável");
  assert.ok("PROPOSTA_HISTORICO_SEM_EVIDENCIA" in m, "a limitação aparece mesmo assim");
  assert.equal(m.PROPOSTA_HISTORICO_SEM_EVIDENCIA, null);
  assert.equal(r.cobertura.parcial, true, "nunca cobertura completa");
});

test("rodada 3 (estado atual): perda legada sem data conta como perdida em qualquer período lido hoje; perda datada depois de hoje não", () => {
  const b: BaseConversao = { medidoDesde: "2026-11-01", conversasSemCartao: 0, contratos: [], lancamentos: [], sinais: [], correcoes: [],
    oportunidades: [op("legado", { tipo: "FECHAMENTO", fechamentoId: "fl", perdida: true, perdidaEm: null })] };
  const estado = (bb: BaseConversao, agora: string) => {
    const r = montarResumoConversao(bb, filtro({ agora: new Date(agora) }));
    const t = r.safra.total.indicadores;
    return { perdidas: t.perdidas.quantidade, emAberto: t.emAberto.quantidade, motivo: r.cobertura.motivos.find((x) => x.codigo === "PERDA_SEM_DATA")?.quantidade };
  };
  assert.deepEqual(estado(b, "2027-01-31T15:00:00Z"), { perdidas: 1, emAberto: 0, motivo: 1 });
  assert.deepEqual(estado(b, "2026-11-30T15:00:00Z"), { perdidas: 1, emAberto: 0, motivo: 1 }, "estado atual: sem releitura histórica");
  // Perda datada depois de hoje (relógio injetado) é fato futuro: em aberto.
  const datada = { ...b, oportunidades: [op("d", { perdida: true, perdidaEm: "2026-12-10" })] };
  assert.deepEqual(estado(datada, "2026-11-30T15:00:00Z"), { perdidas: 0, emAberto: 1, motivo: 0 });
  assert.deepEqual(estado(datada, "2026-12-10T15:00:00Z"), { perdidas: 1, emAberto: 0, motivo: 0 });
  // 01/12 00:30 UTC ainda é 30/11 em São Paulo: a referência vem do relógio pela data de São Paulo.
  assert.equal(montarResumoConversao(b, filtro({ agora: new Date("2026-12-01T00:30:00Z") })).filtros.referencia, "2026-11-30");
});

test("rodada 3 (trilha): lista as correções depois do período em qualquer nível ligado (negociação, contato, cliente com herança possível)", () => {
  const ig = { campanhaId: "ig", campanhaNome: "IG", origemCodigo: "INSTAGRAM" };
  const des = { campanhaId: null, campanhaNome: null, origemCodigo: "DESCONHECIDA" };
  const primeira = op("n1", { tipo: "FECHAMENTO", fechamentoId: "n1", contatoId: "k1", campanhaId: null, campanhaNome: null, origemCodigo: null,
    atribuicaoAlvo: null, cadeia: { primeiraDoCliente: true, clienteId: "cli" } });
  const segunda = op("n2", { tipo: "FECHAMENTO", fechamentoId: "n2", contatoId: null, campanhaId: "gg", campanhaNome: "GG", origemCodigo: "GOOGLE",
    atribuicaoAlvo: "FECHAMENTO:n2", contatoEm: "2026-11-12", cadeia: { primeiraDoCliente: false, clienteId: "cli" } });
  const corr = (id: string, alvoTipo: "CLIENTE" | "FECHAMENTO" | "CONTATO", alvoId: string, data = "2026-12-10", anonimizada = false) => ({
    id, alvoTipo, alvoId, data, registradoEm: data + "T12:00:00Z", motivo: "corrigido", autor: null, anonimizada, anterior: ig, nova: des,
  });
  const correcoes = [corr("cliente", "CLIENTE", "cli"), corr("contato", "CONTATO", "k1"), corr("neg2", "FECHAMENTO", "n2"),
    corr("outro", "CONTATO", "k9"), corr("dentro", "FECHAMENTO", "n1", "2026-11-20")];
  const b = (ops: OportunidadeBase[]): BaseConversao => ({ medidoDesde: "2026-11-01", conversasSemCartao: 0, contratos: [], lancamentos: [], sinais: [], correcoes, oportunidades: ops });
  const resumo = (ops: OportunidadeBase[]) => montarResumoConversao(b(ops), filtro()).correcoesDepoisDoPeriodo;
  assert.deepEqual(resumo([primeira, segunda]).itens.map((c) => c.id), ["cliente", "contato", "neg2"], "fora: nível não ligado e correção dentro do período");
  assert.deepEqual(resumo([segunda]).itens.map((c) => c.id), ["neg2"], "2ª negociação: o cliente não é nível ligado (sem herança possível)");
  const t = resumo([primeira]);
  assert.match(t.observacao, /mostra as alterações, não reconstrói o crédito de cada data/);
  assert.ok(t.itens.every((c) => !("alvoId" in c) && !("estados" in c)), "estado interno não sai do módulo");
});

test("rodada 3 (P1 privacidade): correção ligada a cartão anonimizado sai sem motivo e sem campanha", () => {
  const ig = { campanhaId: "ig", campanhaNome: "IG Secreta", origemCodigo: "INSTAGRAM" };
  const des = { campanhaId: null, campanhaNome: null, origemCodigo: "DESCONHECIDA" };
  const corr = (id: string, alvoTipo: "CLIENTE" | "FECHAMENTO" | "CONTATO", alvoId: string, anonimizada: boolean) => ({
    id, alvoTipo, alvoId, data: "2026-12-10", registradoEm: "2026-12-10T12:00:00Z", motivo: "Pedido da Ana Souza", autor: null, anonimizada, anterior: ig, nova: des,
  });
  // (a) correção de FECHAMENTO sem contato_id cujo cartão vinculado foi anonimizado: o SQL marca anonimizada = true.
  const neg = op("n1", { tipo: "FECHAMENTO", fechamentoId: "n1", contatoId: null, atribuicaoAlvo: "FECHAMENTO:n1" });
  // (b) correção de CONTATO de uma oportunidade cujo cartão é anonimizado (marca vinda da oportunidade presente).
  const anon = op("k2", { nome: "Anonimizado", anonimizado: true, atribuicaoOculta: true, contatoEm: "2026-11-12" });
  const b: BaseConversao = { medidoDesde: "2026-11-01", conversasSemCartao: 0, contratos: [], lancamentos: [], sinais: [],
    correcoes: [corr("fech", "FECHAMENTO", "n1", true), corr("cont", "CONTATO", "k2", false)], oportunidades: [neg, anon] };
  const itens = montarResumoConversao(b, filtro()).correcoesDepoisDoPeriodo.itens;
  assert.deepEqual(itens.map((c) => c.id).sort(), ["cont", "fech"]);
  for (const c of itens) {
    assert.equal(c.anonimizada, true, c.id);
    assert.equal(c.motivo, null, c.id);
    assert.equal(c.anterior.campanhaNome, null, c.id);
    assert.equal(c.anterior.campanhaId, null, c.id);
  }
  assert.ok(!JSON.stringify(itens).includes("Ana Souza") && !JSON.stringify(itens).includes("IG Secreta"));
});

test("rodada 3 (P1 privacidade): pessoa com cartão anonimizado sai com o nome anonimizado, mesmo com cliente identificado", () => {
  const b: BaseConversao = { medidoDesde: "2026-11-01", conversasSemCartao: 0, contratos: [], lancamentos: [], sinais: [], correcoes: [], oportunidades: [
    op("k1", { clienteChave: "ana", clienteId: "ana", nome: "Ana Identificada" }),
    op("k2", { clienteChave: "ana", clienteId: "ana", nome: "Anonimizado", anonimizado: true, atribuicaoOculta: true, contatoEm: "2026-11-12" }),
  ] };
  const itens = montarDetalheConversao(b, filtro(), { leitura: "SAFRA", indicador: "contatos", linha: LINHA_TOTAL }).itens;
  assert.deepEqual(itens.map((i) => [i.id, i.nome]), [["cliente:ana", "Anonimizado"]], "a chave continua a do cliente");
});

test("rodada 3 (chave opaca): origens que diferem só por dígitos têm chaves distintas; resumo → detalhe com a chave literal; linha estranha é recusada sem eco", () => {
  const a = "P_INDICACAO_BIA_61_99876_5432";
  const b2 = "P_INDICACAO_BIA_61_99876_5433";
  assert.notEqual(chaveOrigem(a), chaveOrigem(b2));
  for (const k of [chaveOrigem(a), chaveOrigem(b2), chaveOrigem("INSTAGRAM")]) assert.match(k, /^origem:[0-9a-f]{12}$/);
  assert.equal(chaveOrigem(a), chaveOrigem(a), "estável");
  const base2: BaseConversao = { medidoDesde: "2026-11-01", conversasSemCartao: 0, contratos: [], lancamentos: [], sinais: [], correcoes: [], oportunidades: [
    op("x1", { campanhaId: null, campanhaNome: null, origemCodigo: a }), op("x2", { campanhaId: null, campanhaNome: null, origemCodigo: b2, contatoEm: "2026-11-11" }),
    op("x3", { contatoEm: "2026-11-12" }),
  ] };
  const r = montarResumoConversao(base2, filtro());
  assert.ok(!JSON.stringify(r.safra.linhas.map((l) => l.chave)).includes("P_"), "o código P_ nunca sai como chave");
  for (const l of r.safra.linhas) {
    const d = montarDetalheConversao(base2, filtro(), { leitura: "SAFRA", indicador: "contatos", linha: l.chave });
    assert.equal(d.quantidade, l.indicadores.contatos.quantidade, l.chave);
    assert.equal(d.linhaRef.chave, l.chave);
    assert.equal(d.linhaRef.tipo, l.tipo);
  }
  assert.deepEqual(r.safra.linhas.filter((l) => l.tipo === "ORIGEM").map((l) => l.indicadores.contatos.quantidade), [1, 1]);
  for (const linha of ["origem:" + a, "origem:INSTAGRAM", "campanha:ig-<script>", "origem:000000000000", "x".repeat(70)]) {
    assert.throws(() => montarDetalheConversao(base2, filtro(), { leitura: "SAFRA", indicador: "contatos", linha }), (e: unknown) =>
      e instanceof MarketingError && e.code === "MARKETING_LINHA_INVALIDA" && !e.message.includes(linha) && !e.message.includes("script"));
  }
});

test("rodada 2 (P2 desempenho): sinais indexados por oportunidade e movimento só com fatos do período", () => {
  const medir = (n: number) => {
    let lidas = 0;
    const ops: OportunidadeBase[] = [];
    const sinais: BaseConversao["sinais"] = [];
    for (let i = 0; i < n; i++) {
      ops.push(op("o" + i, { campanhaId: "c" + i, campanhaNome: "C" + i }));
      const s = { id: "s" + i, oportunidadeId: "o" + i, nome: "o" + i, em: "2026-11-15", centavos: 100 };
      Object.defineProperty(s, "oportunidadeId", { get() { lidas++; return "o" + i; }, enumerable: true });
      sinais.push(s);
    }
    // Campanhas históricas sem fato no período: não viram linha do movimento.
    for (let i = 0; i < n; i++) ops.push(op("h" + i, { campanhaId: "hist" + i, campanhaNome: "H" + i, contatoEm: "2025-01-10", inicioEm: "2025-01-10" }));
    const r = montarResumoConversao({ medidoDesde: "2025-01-01", conversasSemCartao: 0, contratos: [], lancamentos: [], correcoes: [], oportunidades: ops, sinais }, filtro());
    assert.equal(r.movimento.total.indicadores.recebidoSemContratoVinculado.quantidade, n);
    assert.equal(r.movimento.linhas.length, n, "só as campanhas com sinal no período");
    assert.ok(r.movimento.linhas.every((l) => !String(l.campanhaId).startsWith("hist")));
    return lidas / n;
  };
  const pequeno = medir(20);
  const grande = medir(400);
  assert.equal(grande, pequeno, "leituras por sinal não crescem com a quantidade de campanhas");
  // Índice (1) + item da linha e do total: um número fixo, independente de N.
  assert.ok(pequeno <= 4, "leituras por sinal: " + pequeno);
});

test("rodada 2 (P3): ano 0000 recusado em de e ate", () => {
  assert.equal(dataCivil("0000-01-01"), false);
  assert.equal(dataCivil("0001-01-01"), true);
  assert.throws(() => montarResumoConversao(base(), filtro({ de: "0000-01-01", ate: "0000-12-31" })), /Período inválido/);
  assert.throws(() => montarResumoConversao(base(), filtro({ de: "2026-11-01", ate: "0000-11-30" })), /Período inválido/);
});

test("rodada 6 (P2): cartão comum com atribuição oculta por herança — sem aviso de anonimização, editor disponível, nome próprio; textos cortados", () => {
  const b = base();
  // Cartão comum (não anonimizado) cuja atribuição efetiva vem de origem não visível: campanha e textos ocultos.
  b.oportunidades.push(op("comum", { clienteChave: "bia", clienteId: "bia", nome: "Bia Própria", campanhaId: null, campanhaNome: null,
    origemCodigo: "DESCONHECIDA", atribuicaoOculta: true, atribuicaoAlvo: "CLIENTE:bia", contatoEm: "2026-11-20" }));
  b.correcoes.push({ id: "cb", alvoTipo: "CONTATO", alvoId: "comum", data: "2026-12-10", registradoEm: "2026-12-10T12:00:00Z",
    motivo: "Texto da equipe sobre a Bia", autor: null, anonimizada: false,
    anterior: { campanhaId: "ig", campanhaNome: "IG Secreta", origemCodigo: "INSTAGRAM" }, nova: { campanhaId: null, campanhaNome: null, origemCodigo: "DESCONHECIDA" } });
  const r = montarResumoConversao(b, filtro());
  const item = r.lacunas.semCampanha.itens.find((i) => i.id === "comum");
  assert.ok(item, "conta na lacuna");
  assert.equal(item!.anonimizado, false, "sem aviso de anonimização e com editor");
  assert.equal(item!.nome, "Bia Própria");
  const pessoa = montarDetalheConversao(b, filtro(), { leitura: "SAFRA", indicador: "contatos", linha: LINHA_TOTAL }).itens.find((i) => i.id === "cliente:bia");
  assert.equal(pessoa?.nome, "Bia Própria", "nome próprio pela regra normal");
  const c = r.correcoesDepoisDoPeriodo.itens.find((x) => x.id === "cb");
  assert.ok(c && c.motivo === null && c.anterior.campanhaNome === null && c.anonimizada === true, "campanha e texto da correção ocultos");
});

test("rodada 2 (P1 privacidade): lacuna sem campanha marca o cartão anonimizado (conta, mas sem editor)", () => {
  const b = base();
  b.oportunidades.push(op("anon", { nome: "Anonimizado", campanhaId: null, origemCodigo: "DESCONHECIDA", anonimizado: true, atribuicaoOculta: true }));
  const r = montarResumoConversao(b, filtro());
  const item = r.lacunas.semCampanha.itens.find((i) => i.id === "anon");
  assert.ok(item, "o cartão anonimizado conta na lacuna");
  assert.equal(item!.anonimizado, true);
});

test("detalhe do movimento: a referência da linha vem das oportunidades do movimento, como no resumo (origens diferentes na mesma campanha)", () => {
  // Mesma campanha: o contato do período (safra) chegou pelo Instagram; o contrato assinado no período (movimento) é de
  // um contato de outubro, que chegou pelo Google. A primeira oportunidade da safra não pode dar a origem do movimento.
  const b: BaseConversao = { medidoDesde: "2026-10-01", conversasSemCartao: 0, lancamentos: [], sinais: [], correcoes: [],
    oportunidades: [
      op("s1", { nome: "Safra" }),
      op("m1", { nome: "Movimento", tipo: "FECHAMENTO", fechamentoId: "fm1", contatoEm: "2026-10-05", inicioEm: "2026-10-05", origemCodigo: "GOOGLE" }),
    ],
    contratos: [{ id: "cm1", oportunidadeId: "m1", nome: "Movimento", assinadoEm: "2026-11-20", canceladoEm: null, valorCentavos: 300000, importado: false }] };
  const r = montarResumoConversao(b, filtro());
  const ref = (l: { chave: string; tipo: string; campanhaId: string | null; campanhaNome: string | null; comoConheceu: string | null }) =>
    ({ chave: l.chave, tipo: l.tipo, campanhaId: l.campanhaId, campanhaNome: l.campanhaNome, comoConheceu: l.comoConheceu });
  const safra = r.safra.linhas.find((l) => l.chave === "campanha:ig")!;
  const movimento = r.movimento.linhas.find((l) => l.chave === "campanha:ig")!;
  assert.equal(safra.comoConheceu, "INSTAGRAM");
  assert.equal(movimento.comoConheceu, "GOOGLE");
  const dm = montarDetalheConversao(b, filtro(), { leitura: "MOVIMENTO", indicador: "contratos", linha: "campanha:ig" });
  assert.equal(dm.quantidade, 1);
  assert.deepEqual(dm.linhaRef, ref(movimento), "o detalhe do movimento repete a linha do resumo do movimento");
  const ds = montarDetalheConversao(b, filtro(), { leitura: "SAFRA", indicador: "contatos", linha: "campanha:ig" });
  assert.deepEqual(ds.linhaRef, ref(safra), "o detalhe da safra continua com a linha da safra");
  // Linha que só existe na safra, pedida no movimento: lista vazia (0), com a referência da única leitura que a tem.
  const soSafra: BaseConversao = { ...b, oportunidades: [b.oportunidades[0]], contratos: [] };
  const vazio = montarDetalheConversao(soSafra, filtro(), { leitura: "MOVIMENTO", indicador: "contratos", linha: "campanha:ig" });
  assert.equal(vazio.quantidade, 0);
  assert.equal(vazio.linhaRef.comoConheceu, "INSTAGRAM");
});

test("arquivo preserva entrada e sai do aberto sem virar perda, inclusive com mais de uma festa por cliente",()=>{
  const dados:BaseConversao={medidoDesde:"2026-11-01",conversasSemCartao:0,contratos:[],lancamentos:[],sinais:[],correcoes:[],oportunidades:[
    op("a",{arquivada:true}),op("b",{arquivada:true,clienteChave:"fam"}),op("c",{clienteChave:"fam"}),
  ]};
  const i=montarResumoConversao(dados,filtro()).safra.total.indicadores;
  assert.deepEqual([i.pedidos.quantidade,i.contatos.quantidade,i.arquivadas.quantidade,i.emAberto.quantidade,i.perdidas.quantidade],[3,2,1,1,0]);
  dados.oportunidades.push(op("d",{perdida:true,perdidaEm:"2026-11-01",clienteChave:"mesma"}),op("e",{arquivada:true,clienteChave:"mesma"}));
  const m=montarResumoConversao(dados,filtro()).safra.total.indicadores;
  assert.deepEqual([m.pedidos.quantidade,m.contatos.quantidade,m.arquivadas.quantidade,m.emAberto.quantidade,m.perdidas.quantidade],[5,3,2,1,0]);
});
