import test from "node:test";
import assert from "node:assert/strict";
import * as dados from "./proposta-cliente-dados.ts";
import * as cep from "../../lib/equipe-app/cep.ts";
import * as nascimento from "../../lib/clientes/data-nascimento.ts";
import * as dataDigitada from "../../lib/equipe-app/data-digitada.ts";
import { carregarComponente, cssFalso, elementos, texto, type Elemento } from "../admin/teste-componente.ts";

/**
 * Página da família no orçamento com 2 ou 3 opções (186): o componente real, com hooks isolados e servidor simulado. Escolher,
 * trocar e enviar: o navegador manda só a versão e o hash da opção; a revisão do buffet desfaz a escolha.
 */
const TOKEN = "A".repeat(43);
const vista = (n: number, extra: Record<string, unknown> = {}) => ({
  situacao: "EMITIDA", versaoId: `versao-${n}`, conteudoHash: `hash-${n}`, validaAte: "2027-01-08T21:00:00.000Z", unidade: null, data: "2027-03-13", inicio: "11:00", fim: "15:00",
  periodoNome: null, salao: null, pacote: { nome: "Festa Essencial" }, convidados: { reais: 60, minimoFaturavel: 60, faturados: 60 }, cobranca: { modo: "VALOR_FECHADO", centavos: 620000 },
  composicao: { faturados: 60, pacoteCentavos: 620000, adicionaisCentavos: 0, totalCentavos: 620000, descontoPercentual: 5, descontoCentavos: 31000, valorContratoCentavos: 589000 },
  adicionais: [], pacoteComposicao: { inclusos: [{ nome: "Decoração" }], itensEspecificos: [], buffet: [] }, pagamento: { forma: "PIX_AVISTA", descontoPercentual: 5, condicaoPix: null }, ...extra,
});
const essencial = (n = 1, extra = {}) => ({ ...vista(n), nome: "Essencial", recomendada: false, ...extra });
const completa = (n = 2, extra = {}) => ({ ...vista(n, { pacote: { nome: "Festa Completa" }, composicao: { ...vista(n).composicao, pacoteCentavos: 890000, valorContratoCentavos: 845500 },
  pacoteComposicao: { inclusos: [{ nome: "Decoração" }, { nome: "Bolo decorado" }], itensEspecificos: [], buffet: [{ codigo: "S", nome: "Salgados", escolhasMin: 1, escolhasMax: 1, opcoes: [{ chave: "s1", nome: "Coxinha" }] }] } }),
nome: "Completa", recomendada: true, ...extra });
const conjunto = (opcoes: Array<Record<string, unknown>>) => ({ ...opcoes.find((o) => o.recomendada), opcoes, contextoIdentificacao: null });

const tique = () => new Promise((ok) => setImmediate(ok));
function montar(abertura: () => unknown, consultaCep: (cep: string) => Promise<Response> = async () => Response.json({}, { status: 503 })) {
  const guardado = new Map<string, string>();
  const enviados: Array<Record<string, unknown>> = [];
  let conferir = () => undefined as unknown, resposta = () => Response.json({ protocolo: "KM-1" });
  const janela = {
    location: { hash: `#${TOKEN}`, pathname: "/b/x/proposta", search: "" }, history: { state: null as unknown, replaceState(e: unknown) { this.state = e; janela.location.hash = ""; } },
    sessionStorage: { getItem: (k: string) => guardado.get(k) ?? null, setItem: (k: string, v: string) => { guardado.set(k, v); }, removeItem: (k: string) => { guardado.delete(k); },
      key: (i: number) => [...guardado.keys()][i] ?? null, get length() { return guardado.size; } },
    addEventListener() {}, removeEventListener() {}, setInterval: (f: () => unknown) => { conferir = f; return 1; }, clearInterval() {},
  };
  const documento = { visibilityState: "visible", getElementById: () => null, addEventListener() {}, removeEventListener() {} };
  const buscar = async (url: string, init?: { body?: string }) => {
    if (url.includes("/abrir")) return Response.json(abertura());
    if (url.includes("/concluir")) { enviados.push(JSON.parse(String(init?.body))); return resposta(); }
    if (url === "/api/endereco/consultar-cep") return consultaCep(JSON.parse(String(init?.body)).cep);
    throw new Error(url);
  };
  const g = globalThis as unknown as Record<string, unknown>;
  const antes = { window: g.window, document: g.document, fetch: g.fetch };
  Object.assign(g, { window: janela, document: documento, fetch: buscar });
  const idade = carregarComponente("components/fechamento/CamposIdade.tsx", { "@/lib/equipe-app/data-digitada": dataDigitada, "@/lib/clientes/data-nascimento": nascimento });
  const tela = carregarComponente("components/proposta/PropostaCliente.tsx", {
    "@/lib/clientes/data-nascimento": nascimento, "@/lib/financeiro/calculos": { hojeBrasilia: () => "2027-01-02" },
    "@/components/fechamento/CamposIdade": { CamposIdade: (p: Record<string, unknown>) => idade.render("CamposIdade", p) },
    "@/lib/fechamentos/rota-publica": { apiPublica: (c: string) => `${c}?empresa=x` },
    "@/lib/clientes/utils": { cpfValido: () => true, somenteDigitos: (v: string) => v.replace(/\D/g, "") },
    "@/lib/cadastro/cnpj": { cnpjRaizPlaceholder: () => false, cnpjValido: () => false, normalizarCnpj: (v: string) => v.replace(/\W/g, "") },
    "@/lib/fechamentos/propostas/contexto-identificacao-nome": { CABECALHO_CONTEXTO_PROPOSTA: "x" },
    "@/components/identidade/reserva-email": {}, "./proposta-cliente-dados": dados, "@/lib/equipe-app/cep": cep, "./PropostaCliente.module.css": cssFalso,
  });
  const desenhar = async () => { let a: unknown; for (let i = 0; i < 4; i += 1) { a = tela.render("default", { empresa: "x" }); tela.efeitos(); await tique(); } a = tela.render("default", { empresa: "x" }); return expandir(a); };
  return { desenhar, enviados, revisar: () => conferir(), responder: (f: () => Response) => { resposta = f; }, fim: () => { Object.assign(g, antes); } };
}
/** Componentes filhos sem hooks (Moldura, Campo, EscolhaDaOpcao) são funções puras: expande no lugar. */
function expandir(no: unknown): unknown {
  if (Array.isArray(no)) return no.map(expandir);
  if (!no || typeof no !== "object") return no;
  const e = no as Elemento;
  if (typeof e.type === "function") return expandir((e.type as (p: unknown) => unknown)(e.props));
  return { ...e, props: { ...e.props, children: expandir(e.props?.children) } };
}
const radios = (a: unknown) => elementos(a).filter((e) => e.type === "input" && e.props.name === "opcao");
const botao = (a: unknown, rotulo: string) => { const b = elementos(a).find((e) => e.type === "button" && texto(e) === rotulo); assert.ok(b, rotulo); return b; };
const clicar = (a: unknown, rotulo: string) => (botao(a, rotulo).props.onClick as () => unknown)();
const preencher = (a: unknown, rotulo: string, valor: string) => {
  const l = elementos(a).find((e) => e.type === "label" && texto(e).startsWith(rotulo)); assert.ok(l, rotulo);
  (elementos(l.props.children).find((e) => e.type === "input")!.props.onChange as (e: unknown) => void)({ target: { value: valor } });
};

async function ateAFesta(t: ReturnType<typeof montar>) {
  preencher(await t.desenhar(), "CPF ou CNPJ", "52998224725");
  await clicar(await t.desenhar(), "Continuar");
  for (const [r, v] of [["Nome completo", "Cliente de Exemplo"], ["E-mail", "e@example.invalid"], ["WhatsApp", "11999998888"], ["CEP", "01001000"], ["Endereço", "Rua"], ["Número", "1"],
    ["Bairro", "Centro"], ["Cidade", "São Paulo"], ["UF", "SP"]]) preencher(await t.desenhar(), r, v);
  await clicar(await t.desenhar(), "Continuar");
  preencher(await t.desenhar(), "Nome do aniversariante", "Lia");
  return t.desenhar();
}

test("186: abre com a recomendada marcada, compara os pacotes, troca de opção e envia só a versão e o hash da escolhida", async () => {
  const t = montar(() => conjunto([essencial(), completa()]));
  try {
    let a = await t.desenhar();
    assert.match(texto(a), /Escolha a opção que combina com a sua festa/);
    assert.deepEqual(radios(a).map((r) => r.props.checked), [false, true]);
    assert.match(texto(a), /A mais nesta opção: Bolo decorado, Salgados \(1 escolha\)\./);
    assert.match(texto(a), /Sua escolha: Completa, R\$\s?8\.455,00/);
    clicar(a, "Continuar com Completa");
    a = await ateAFesta(t);
    (elementos(a).filter((e) => e.type === "input" && e.props.name === "buffet")[1].props.onChange as () => void)();
    a = await t.desenhar();
    (elementos(a).find((e) => e.type === "input" && e.props.type === "checkbox")!.props.onChange as () => void)();
    clicar(await t.desenhar(), "Conferir");
    a = await t.desenhar();
    assert.match(texto(a), /Opção escolhidaCompleta/);
    // Queda: a chave é guardada; trocar de opção começa outra intenção e outro cardápio.
    t.responder(() => { throw new Error("queda"); });
    await clicar(a, "Enviar pedido");
    clicar(await t.desenhar(), "Trocar de opção");
    a = await t.desenhar();
    (radios(a)[0].props.onChange as () => void)();
    a = await t.desenhar();
    clicar(a, "Continuar com Essencial");
    clicar(await t.desenhar(), "Continuar");
    clicar(await t.desenhar(), "Conferir");
    t.responder(() => Response.json({ protocolo: "KM-1" }));
    await clicar(await t.desenhar(), "Enviar pedido");
    a = await t.desenhar();
    assert.match(texto(a), /Você escolheu Essencial, por R\$\s?5\.890,00\./);
    t.revisar();
    assert.match(texto(await t.desenhar()), /Você escolheu Essencial, por R\$\s?5\.890,00\./, "a frase fica com o protocolo");
    assert.deepEqual(t.enviados.map((e) => [e.versaoId, e.conteudoHash]), [["versao-2", "hash-2"], ["versao-1", "hash-1"]]);
    assert.deepEqual(t.enviados.map((e) => e.buffet), [{ modo: "AGORA", escolhas: ["s1"] }, { modo: "DEPOIS" }], "o cardápio da outra opção não vai junto");
    assert.notEqual(t.enviados[0].chaveIntencao, t.enviados[1].chaveIntencao);
    assert.equal(JSON.stringify(t.enviados).includes("Centavos"), false, "nenhum valor sai do navegador");
  } finally { t.fim(); }
});

test("nascimento na proposta: calcula a idade e manda a data em ISO; data errada não deixa conferir; sem data vale a idade informada", async () => {
  const t = montar(() => ({ ...vista(1), contextoIdentificacao: null }));
  const campoData = (a: unknown) => elementos(a).find((e) => e.type === "input" && e.props.id === "proposta-nascimento")!;
  const colar = async (valor: string) => {
    (campoData(await t.desenhar()).props.onChange as (e: unknown) => void)({ target: { value: valor }, nativeEvent: { inputType: "insertFromPaste" } });
    return t.desenhar();
  };
  const campoIdade = (a: unknown) => elementos(a).find((e) => e.type === "input" && e.props.id === "proposta-nascimento-idade");
  try {
    clicar(await t.desenhar(), "Conferi, quero continuar");
    let a = await ateAFesta(t);
    (campoIdade(a)!.props.onChange as (e: unknown) => void)({ target: { value: "9" } });
    a = await colar("31/02/2021");
    assert.match(texto(a), /Essa data não existe\. Confira o dia e o mês\./);
    assert.ok(campoIdade(a), "sem data válida a idade continua sendo perguntada");
    clicar(a, "Conferir");
    assert.ok(campoData(await t.desenhar()), "não saiu da etapa");
    assert.match(texto(await colar("03/01/2027")), /não pode ser no futuro/);
    a = await colar("20/03/2021");
    assert.match(texto(a), /Idade na festa6 anos, que faz em 20\/03/);
    assert.equal(campoIdade(a), undefined);
    clicar(a, "Conferir");
    assert.match(texto(await t.desenhar()), /Lia, 6 anos, que faz em 20\/03/);
    await clicar(await t.desenhar(), "Enviar pedido");
    assert.deepEqual(t.enviados[0].aniversariante, { aniversarianteIdExistente: null, nome: "Lia", idade: 6, dataNascimento: "2021-03-20" });
  } finally { t.fim(); }
});

test("186: reconferir a mesma proposta mantém a escolha; revisão do buffet avisa e volta para a recomendada", async () => {
  let atual = conjunto([essencial(), completa()]);
  const t = montar(() => atual);
  try {
    (radios(await t.desenhar())[0].props.onChange as () => void)();
    await t.desenhar(); t.revisar();
    assert.deepEqual(radios(await t.desenhar()).map((r) => r.props.checked), [true, false], "sem versão nova, a escolha fica");
    atual = conjunto([essencial(3), completa(4)]);
    t.revisar();
    const a = await t.desenhar();
    assert.match(texto(a), /O buffet atualizou esta proposta/);
    assert.deepEqual(radios(a).map((r) => r.props.checked), [false, true]);
  } finally { t.fim(); }
});

test("186: proposta com um pacote só continua na página de sempre, sem opções nem barra", async () => {
  const t = montar(() => ({ ...vista(1), contextoIdentificacao: null }));
  try {
    const a = await t.desenhar();
    assert.equal(radios(a).length, 0);
    assert.doesNotMatch(texto(a), /Sua escolha|Escolha a opção/);
    clicar(a, "Conferi, quero continuar");
    assert.match(texto(await t.desenhar()), /Quem está contratando/);
  } finally { t.fim(); }
});

test("186: pacotes com duração diferente mostram o horário em cada opção", async () => {
  const t = montar(() => conjunto([essencial(), completa(2, { fim: "16:00" })]));
  try {
    const a = texto(await t.desenhar());
    assert.match(a, /Começa às 11:00/);
    assert.match(a, /Horário: 11:00 às 15:00/);
    assert.match(a, /Horário: 11:00 às 16:00/);
  } finally { t.fim(); }
});

test("186: resposta perdida e outra opção marcada: a página diz qual opção virou pedido", async () => {
  let aberta: unknown = conjunto([essencial(), completa()]);
  const t = montar(() => aberta);
  try {
    clicar(await t.desenhar(), "Continuar com Completa");
    await ateAFesta(t);
    clicar(await t.desenhar(), "Conferir");
    t.responder(() => { throw new Error("queda"); });
    await clicar(await t.desenhar(), "Enviar pedido");
    clicar(await t.desenhar(), "Trocar de opção");
    (radios(await t.desenhar())[0].props.onChange as () => void)();
    clicar(await t.desenhar(), "Continuar com Essencial");
    clicar(await t.desenhar(), "Continuar");
    clicar(await t.desenhar(), "Conferir");
    aberta = { situacao: "CONCLUIDA", protocolo: "KM-1", opcao: { nome: "Completa", valorContratoCentavos: 845500 } };
    t.responder(() => Response.json({ codigo: "PROPOSTA_JA_CONCLUIDA", erro: "x" }, { status: 409 }));
    await clicar(await t.desenhar(), "Enviar pedido");
    assert.match(texto(await t.desenhar()), /já foi concluída: Completa, por R\$\s?8\.455,00 \(protocolo KM-1\)/);
  } finally { t.fim(); }
});

test("186: a mesma categoria do cardápio com quantidades diferentes é um item só, com a quantidade de cada opção", () => {
  const cardapio = (n: number, ...inclusos: string[]) => ({ pacoteComposicao: { inclusos: inclusos.map((nome) => ({ nome })), itensEspecificos: [], buffet: [{ nome: "Salgados", escolhasMax: n }] }, adicionais: [] });
  const r = dados.compararOpcoes([cardapio(2, "Decoração"), cardapio(4, "Decoração", "Bolo")]);
  assert.deepEqual(r.comuns, ["Decoração", "Salgados (até 2 escolhas)"]);
  assert.deepEqual(r.aMais, [[], ["Bolo", "Salgados (até 4 escolhas)"]]);
  assert.deepEqual(r.linhas, [{ item: "Salgados", celulas: ["até 2 escolhas", "até 4 escolhas"] }, { item: "Bolo", celulas: ["Não", "Sim"] }]);
});

const campo = (a: unknown, rotulo: string) => {
  const l = elementos(a).find((e) => e.type === "label" && texto(e).startsWith(rotulo)); assert.ok(l, rotulo);
  return elementos(l.props.children).find((e) => e.type === "input")!.props.value;
};
async function ateOsDados(t: ReturnType<typeof montar>) {
  clicar(await t.desenhar(), "Conferi, quero continuar");
  preencher(await t.desenhar(), "CPF ou CNPJ", "52998224725");
  await clicar(await t.desenhar(), "Continuar");
}

test("CEP na proposta: busca com 8 números, preenche o endereço e só a última consulta vale", async () => {
  const espera = new Map<string, (r: Response) => void>();
  const t = montar(() => ({ ...vista(1), contextoIdentificacao: null }), (c) => new Promise((ok) => { espera.set(c, ok); }));
  try {
    await ateOsDados(t);
    preencher(await t.desenhar(), "CEP", "7039004");
    assert.equal(espera.size, 0, "incompleto não consulta");
    preencher(await t.desenhar(), "CEP", "01001000");
    preencher(await t.desenhar(), "CEP", "70390045");
    let a = await t.desenhar();
    assert.match(texto(a), /Buscando o endereço/);
    espera.get("70390045")!(Response.json({ logradouro: "SHCS 713", bairro: "Asa Sul", cidade: "Brasília", uf: "DF" }));
    await t.desenhar();
    espera.get("01001000")!(Response.json({ logradouro: "Praça da Sé", bairro: "Sé", cidade: "São Paulo", uf: "SP" }));
    a = await t.desenhar();
    assert.deepEqual(["CEP", "Endereço", "Bairro", "Cidade", "UF"].map((r) => campo(a, r)), ["70390-045", "SHCS 713", "Asa Sul", "Brasília", "DF"]);
    assert.match(texto(a), /Endereço encontrado/);
  } finally { t.fim(); }
});

test("CEP na proposta: sem resposta ou não encontrado, avisa e mantém o que a pessoa escreveu; outro CEP pede o endereço de novo", async () => {
  let status = 503;
  const t = montar(() => ({ ...vista(1), contextoIdentificacao: null }), async () => Response.json({}, { status }));
  try {
    await ateOsDados(t);
    preencher(await t.desenhar(), "Endereço", "Rua A");
    preencher(await t.desenhar(), "CEP", "70390045");
    let a = await t.desenhar();
    assert.match(texto(a), /Não deu para buscar o CEP agora/);
    assert.equal(campo(a, "Endereço"), "Rua A");
    status = 404;
    preencher(a, "CEP", "70390046");
    a = await t.desenhar();
    assert.match(texto(a), /CEP não encontrado/);
    assert.equal(campo(a, "Endereço"), "", "a rua era do CEP anterior");
    preencher(a, "Endereço", "Rua B");
    assert.equal(campo(await t.desenhar(), "Endereço"), "Rua B");
  } finally { t.fim(); }
});

test("CEP na proposta: trocar de CEP com a busca falhando não deixa seguir com o endereço do anterior; resposta depois de Continuar não muda nada", async () => {
  let responder: (r: Response) => void = () => undefined;
  const t = montar(() => ({ ...vista(1), contextoIdentificacao: null }), (c) => c === "01001000" ? Promise.resolve(Response.json({ logradouro: "Praça da Sé", bairro: "Sé", cidade: "São Paulo", uf: "SP" }))
    : c === "70390046" ? Promise.resolve(Response.json({}, { status: 404 })) : new Promise((ok) => { responder = ok; }));
  const continuar = (a: unknown) => botao(a, "Continuar").props.disabled;
  try {
    await ateOsDados(t);
    for (const [r, v] of [["Nome completo", "Cliente de Exemplo"], ["E-mail", "e@example.invalid"], ["WhatsApp", "11999998888"], ["CEP", "01001000"]]) preencher(await t.desenhar(), r, v);
    preencher(await t.desenhar(), "Número", "1");
    assert.equal(continuar(await t.desenhar()), false);
    preencher(await t.desenhar(), "CEP", "70390046");
    let a = await t.desenhar();
    assert.deepEqual([campo(a, "Endereço"), campo(a, "Cidade"), campo(a, "Número"), continuar(a)], ["", "", "1", true]);
    preencher(a, "CEP", "70390045");
    for (const [r, v] of [["Endereço", "Quadra 713"], ["Bairro", "Asa Sul"], ["Cidade", "Brasília"], ["UF", "DF"]]) preencher(await t.desenhar(), r, v);
    clicar(await t.desenhar(), "Continuar");
    await t.desenhar();
    responder(Response.json({ logradouro: "Outra rua", bairro: "Outro", cidade: "Outra", uf: "GO" }));
    clicar(await t.desenhar(), "Voltar");
    a = await t.desenhar();
    assert.deepEqual(["Endereço", "Bairro", "Cidade", "UF"].map((r) => campo(a, r)), ["Quadra 713", "Asa Sul", "Brasília", "DF"]);
    assert.doesNotMatch(texto(a), /Endereço encontrado|Buscando/, "a resposta tardia foi descartada");
  } finally { t.fim(); }
});
