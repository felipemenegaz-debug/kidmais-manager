import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { decidir } from "./decisao.ts";
import { criarProvedorAsaas, criarReguaDePaginas, classificarClientePix, ambientePermitido, ambienteDaChave, lerCobranca as lerCobrancaLida, lerJsonPix, LiteralNumerico, validadeDoQr, type FetchPix } from "../provedor/asaas.ts";
import { ID_PROVEDOR, ProvedorPixError, UUID_PIX } from "../provedor/contrato.ts";
import { brCodeValido, crc16, montarBrCodeEstatico } from "../brcode.ts";
import { cifrarCredencialPix, decifrarCredencialPix, chaveDeCifraConfigurada } from "../provedor/credencial.ts";
import { criarSimuladorAsaas, falsoPermitido } from "../provedor/falso.ts";
import { extrairEventoPix } from "./evento.ts";
import { criarRodadaUnica } from "./rodada.ts";

/** 166 (L1) sem banco: adaptador Asaas, simulador, credencial, aviso do provedor e guardas estáticas. */
const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const classe = (c: string) => (e: unknown) => e instanceof ProvedorPixError && e.code === c;
const ENV = { NODE_ENV: "test" };
/** r23: o transporte só aceita Content-Type JSON; respostas montadas à mão nos testes declaram o tipo como o Asaas. */
const JSON_CT = { "content-type": "application/json" } as const;
/** r14 P1: a cobrança só chega ao lerCobranca pelo corpo em texto (lerJsonPix); o objeto do teste vira esse texto antes. */
const lerCobranca = (o: unknown) => lerCobrancaLida(lerJsonPix(JSON.stringify(o)));
const BASE_TEXTO = (value: string, netValue = "98.5") => `{"id":"pay_1","status":"RECEIVED","billingType":"PIX","value":${value},"netValue":${netValue},` +
  `"externalReference":"123e4567-e89b-42d3-a456-426614174000","dueDate":"2027-01-01","paymentDate":"2027-01-02","deleted":false}`;

function local(sim = criarSimuladorAsaas({ hoje: () => "2027-01-10" }), credencial = "cred") {
  return { sim, p: criarProvedorAsaas({ ambiente: "LOCAL", credencial, fetch: sim.fetch, env: ENV }) };
}

test("adaptador: cria a cobrança Pix com referência, sem multa/juros, e lê o QR", async () => {
  const { sim, p } = local();
  const cliente = await p.garantirCliente({ nome: "Maria", cpfCnpj: "529.982.247-25" });
  assert.equal(await p.garantirCliente({ nome: "Maria", cpfCnpj: "52998224725" }), cliente, "cliente reaproveitado pelo documento");
  const c = await p.criarCobranca({ cliente, valorCentavos: 12345, vencimento: "2027-02-01", descricao: "Parcela 1", referencia: "ref-1" });
  assert.deepEqual([c.valorCentavos, c.referencia, c.status, c.billingType], [12345, "ref-1", "PENDING", "PIX"]);
  const corpo = sim.pagamentos("cred").find((x) => x.id === c.id)!;
  assert.equal(corpo.value, 123.45);
  const qr = await p.qrCode(c.id, 12345);
  assert.match(qr.copiaECola, /^000201/);
  assert.equal((await p.buscarPorReferencia("ref-1")).length, 1);
  // C1: o adaptador não tem como excluir (nem alterar) a cobrança no provedor.
  assert.equal("excluir" in p, false);
  assert.equal(sim.chamadas.some((x) => x.metodo === "DELETE"), false);
});

test("adaptador: classes de erro decidem se a criação é repetível", async () => {
  const { sim, p } = local();
  const cliente = await p.garantirCliente({ nome: "Maria", cpfCnpj: "52998224725" });
  const criar = () => p.criarCobranca({ cliente, valorCentavos: 100, vencimento: "2027-02-01", descricao: "Parcela 1", referencia: "r" + randomBytes(4).toString("hex") });
  sim.proxima("PERDER_RESPOSTA", { metodo: "POST", caminho: /^\/payments$/ });
  await assert.rejects(criar(), classe("INCERTO"), "aceito e resposta perdida = incerto");
  sim.proxima("TEMPO_ESGOTADO", { metodo: "POST" });
  await assert.rejects(criar(), classe("INCERTO"));
  sim.proxima("ERRO_5XX", { metodo: "POST" });
  await assert.rejects(criar(), classe("INCERTO"));
  sim.proxima("RECUSA_400", { metodo: "POST" });
  await assert.rejects(criar(), classe("RECUSADO"), "4xx definitivo = recusado (pode tentar de novo)");
  await assert.rejects(p.consultar("pay_inexistente"), classe("NAO_ENCONTRADA"));
  await assert.rejects(p.consultar("../x"), classe("NAO_ENVIADO"), "id fora do formato nunca vai para a URL");
  await assert.rejects(p.criarCobranca({ cliente, valorCentavos: 0, vencimento: "2027-02-01", descricao: "x", referencia: "r" }), classe("NAO_ENVIADO"));
  // Resposta que não ecoa a referência ou o valor: incerto (nunca toma por boa).
  const eco: FetchPix = async (url, init) => {
    const r = await sim.fetch(url, init);
    if (init.method !== "POST" || !url.endsWith("/payments")) return r;
    const j = await r.json() as Record<string, unknown>;
    return new Response(JSON.stringify({ ...j, externalReference: "outra" }), { status: 200, headers: JSON_CT });
  };
  const p2 = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch: eco, env: ENV });
  await assert.rejects(p2.criarCobranca({ cliente, valorCentavos: 100, vencimento: "2027-02-01", descricao: "x", referencia: "minha" }), classe("INCERTO"));
});

test("adaptador: redirect proibido, sem cache, chave no cabeçalho e ambiente casado com o deploy", async () => {
  const vistos: RequestInit[] = [];
  const urls: string[] = [];
  const fetch: FetchPix = async (url, init) => { urls.push(url); vistos.push(init); return new Response(JSON.stringify({ hasMore: false, data: [{ id: "w1" }] }), { status: 200, headers: JSON_CT }); };
  const p = criarProvedorAsaas({ ambiente: "SANDBOX", credencial: "$aact_hmlg_abc", fetch, env: ENV });
  assert.equal(await p.conta(), "w1");
  assert.equal(vistos[0].redirect, "error");
  assert.equal(vistos[0].cache, "no-store");
  assert.equal((vistos[0].headers as Record<string, string>).access_token, "$aact_hmlg_abc");
  assert.ok(urls[0].startsWith("https://api-sandbox.asaas.com/v3/"));
  assert.ok(!urls[0].includes("aact"), "a chave nunca vai na URL");
  // Sandbox recusado em production; produção recusada fora de production; prefixo trocado nunca envia.
  assert.equal(ambientePermitido("SANDBOX", { NODE_ENV: "production", KIDMAIS_DEPLOY_ENV: "production" }), false);
  assert.equal(ambientePermitido("PRODUCAO", { NODE_ENV: "production", KIDMAIS_DEPLOY_ENV: "production" }), true);
  assert.equal(ambientePermitido("PRODUCAO", { NODE_ENV: "production", KIDMAIS_DEPLOY_ENV: "staging" }), false);
  assert.equal(ambientePermitido("PRODUCAO", ENV), false);
  assert.equal(ambientePermitido("LOCAL", ENV), false);
  assert.equal(ambienteDaChave("$aact_prod_x"), "PRODUCAO");
  assert.equal(ambienteDaChave("qualquer"), null);
  const errada = criarProvedorAsaas({ ambiente: "SANDBOX", credencial: "$aact_prod_x", fetch, env: ENV });
  await assert.rejects(errada.conta(), classe("NAO_ENVIADO"));
  assert.equal(urls.length, 1, "nenhuma chamada com chave do ambiente errado");
  // Provedor FALSO só fora de deploy.
  assert.equal(falsoPermitido(ENV), true);
  assert.equal(falsoPermitido({ NODE_ENV: "production" }), false);
  assert.equal(falsoPermitido({ NODE_ENV: "development", RENDER: "true" }), false);
});

test("leitura da cobrança: valores com centavos exatos, referência e status validados", () => {
  const base = { id: "pay_1", status: "RECEIVED", billingType: "PIX", value: 10.5, netValue: 10.01, externalReference: "123e4567-e89b-42d3-a456-426614174000", dueDate: "2027-01-01", paymentDate: "2027-01-02", deleted: false };
  assert.deepEqual(lerCobranca(base), { id: "pay_1", status: "RECEIVED", billingType: "PIX", valorCentavos: 1050, liquidoCentavos: 1001, referencia: "123e4567-e89b-42d3-a456-426614174000", vencimento: "2027-01-01", pagoEm: "2027-01-02", pagoClienteEm: null, pagoProvedorEm: "2027-01-02", excluida: false });
  assert.throws(() => lerCobranca({ ...base, value: 10.555 }), classe("INCERTO"));
  assert.throws(() => lerCobranca({ ...base, id: "a b" }), classe("INCERTO"));
  // r4 (Astra r3, achado 7): referência é texto opaco; só a nossa (UUID) exige campos estritos.
  assert.equal(lerCobranca({ ...base, externalReference: "<script>" }).referencia, "<script>");
});

test("r13 P1 (G3): centavos sem tolerância — fração de centavo no bruto ou no líquido é INCERTO; todo valor de 2 casas volta exato", () => {
  const base = { id: "pay_1", status: "RECEIVED", billingType: "PIX", value: 100, netValue: 98.5, externalReference: "123e4567-e89b-42d3-a456-426614174000", dueDate: "2027-01-01", paymentDate: "2027-01-02", deleted: false };
  assert.equal(lerCobranca(base).valorCentavos, 10000);
  for (const ruim of [{ value: 100.000001 }, { value: 99.999999 }, { netValue: 98.500001 }, { netValue: 98.4999999 }, { value: 100.0000000001 }])
    assert.throws(() => lerCobranca({ ...base, ...ruim }), classe("INCERTO"), JSON.stringify(ruim));
  // Todo valor com até 2 casas, como chega no JSON, é aceito e dá os centavos exatos (sem falso INCERTO).
  for (let c = 0; c <= 2_000_000; c += 7) {
    const valor = JSON.parse((c / 100).toFixed(2)) as number;
    assert.equal(lerCobranca({ ...base, value: valor, netValue: valor }).valorCentavos, c);
  }
  for (const c of [99_999_999_900, 12_345_678_901, 1, 10, 99]) assert.equal(lerCobranca({ ...base, value: JSON.parse((c / 100).toFixed(2)) }).valorCentavos, c);
});

test("r13 P2: validade do QR — o fuso nunca depende do comprimento do texto (com ou sem segundos e milissegundos)", () => {
  const instante = Date.parse("2026-12-18T18:00:00Z");
  for (const texto of ["2026-12-18 15:00:00", "2026-12-18 15:00:00.000", "2026-12-18T15:00:00.0", "2026-12-18 15:00", "2026-12-18T15:00:00.000000",
    "2026-12-18T15:00:00-03:00", "2026-12-18T15:00:00.000-0300", "2026-12-18T18:00:00Z", "2026-12-18T18:00:00.000Z", "2026-12-18T18:00:00+00:00"])
    assert.equal(validadeDoQr(texto).getTime(), instante, texto);
  assert.equal(validadeDoQr("2026-12-18 15:00:00.123").getTime(), instante + 123);
  for (const ruim of ["2026-12-18", "2026-12-18 15", "2026-12-18 15:00:00 lixo", "2026-12-18 15:00:00.000Zx", "2026-13-18 15:00:00", "18/12/2026 15:00", 1, null])
    assert.throws(() => validadeDoQr(ruim), classe("INCERTO"), String(ruim));
});

test("r14 P2: validade do QR com data ou hora impossível é INCERTO antes do fuso (o Date nunca normaliza); a equivalência com e sem milissegundos segue", () => {
  for (const ruim of ["2026-02-30 15:00:00", "2026-02-29 15:00:00", "2100-02-29 15:00:00", "2026-04-31T10:00:00Z", "2026-00-10 10:00", "2026-12-00 10:00",
    "2026-12-18 24:00:00", "2026-12-18 24:00", "2026-12-18 23:60:00", "2026-12-18 23:59:60", "2026-12-18T15:00:00+24:00", "2026-12-18T15:00:00-03:60"])
    assert.throws(() => validadeDoQr(ruim), classe("INCERTO"), ruim);
  // 29/02 em ano bissexto (inclusive o de 400) existe; com e sem milissegundos, o mesmo instante.
  for (const [texto, iso] of [["2028-02-29 15:00:00", "2028-02-29T18:00:00Z"], ["2028-02-29 15:00:00.000", "2028-02-29T18:00:00Z"], ["2028-02-29 15:00", "2028-02-29T18:00:00Z"],
    ["2000-02-29T23:59:59Z", "2000-02-29T23:59:59Z"], ["2026-12-31 23:59:59.999", "2027-01-01T02:59:59.999Z"]])
    assert.equal(validadeDoQr(texto).getTime(), Date.parse(iso), texto);
});

test("r14 P1 (G3): valor pelo LITERAL do corpo — o que o JSON.parse arredondaria (100.000000000000001) é INCERTO; 2 casas no máximo, sem sinal nem expoente", () => {
  const ler = (value: string, netValue?: string) => lerCobrancaLida(lerJsonPix(BASE_TEXTO(value, netValue)));
  // Decidido: "100", "100.0" e "100.00" são o mesmo decimal (nenhuma informação se perde) e valem 10000; "98.5" vale 9850.
  for (const v of ["100", "100.0", "100.00"]) assert.equal(ler(v).valorCentavos, 10000, v);
  assert.equal(ler("100", "98.50").liquidoCentavos, 9850);
  assert.equal(ler("999999999.99").valorCentavos, 99_999_999_999);
  assert.equal(ler("0.07").valorCentavos, 7);
  for (const ruim of ["100.000000000000001", "1e2", "1E2", "100.001", "100.000", "-0", "-1", "0100", "1000000000", "\"100.00\"", "100.", ".5", "+1", "NaN", "Infinity"])
    assert.throws(() => ler(ruim), classe("INCERTO"), "value " + ruim);
  for (const ruim of ["98.500000000000001", "9.85e1", "98.501", "\"98.5\""]) assert.throws(() => ler("100", ruim), classe("INCERTO"), "netValue " + ruim);
  // O JSON.parse daria exatamente 100 nos dois: o literal é que difere.
  assert.equal(JSON.parse("100.000000000000001"), 100);
  // Number solto (fora do corpo do provedor) nunca é aceito como valor.
  assert.throws(() => lerCobrancaLida({ ...JSON.parse(BASE_TEXTO("100")), value: 100 }), classe("INCERTO"));
  assert.ok(lerJsonPix("[1.50]") instanceof Array && (lerJsonPix("[1.50]") as unknown[])[0] instanceof LiteralNumerico);
});

test("r14 vizinhos: chave repetida, JSON fora da gramática, data impossível e totalCount não inteiro pelo literal = INCERTO", async () => {
  // b) chave repetida (o JSON.parse ficaria com a última) em qualquer objeto, inclusive dentro da lista.
  for (const ruim of [BASE_TEXTO("100").replace("\"value\":100,", "\"value\":100,\"value\":100,"), "{\"data\":[{\"id\":\"a\",\"id\":\"b\"}]}",
    "{\"a\":1,}", "[1,]", "{'a':1}", "{\"a\":01}", "{\"a\":1} x", "{\"a\":\"\u0001\"}", "", "{\"a\":tru}"])
    assert.throws(() => lerJsonPix(ruim), classe("INCERTO"), ruim);
  const proto = lerJsonPix("{\"__proto__\":{\"x\":1}}") as Record<string, unknown>;
  assert.equal(Object.getPrototypeOf(proto), Object.prototype, "__proto__ vira propriedade própria");
  assert.ok(Object.hasOwn(proto, "__proto__"));
  // a) data impossível em dueDate, paymentDate e clientPaymentDate da nossa = INCERTO (nunca normalizada).
  const nossa = JSON.parse(BASE_TEXTO("100")) as Record<string, unknown>;
  for (const campo of ["dueDate", "paymentDate", "clientPaymentDate"])
    for (const dia of ["2026-02-30", "2026-02-29", "2026-13-01", "2026-04-31", "2026-01-00"])
      assert.throws(() => lerCobranca({ ...nossa, [campo]: dia }), classe("INCERTO"), campo + " " + dia);
  assert.equal(lerCobranca({ ...nossa, paymentDate: "2028-02-29" }).pagoEm, "2028-02-29");
  // c) totalCount pelo literal: "1.0", "1e0" e acima de 2^53 = INCERTO na busca; a devolução sem itens também nunca vira zero.
  const ref = "123e4567-e89b-42d3-a456-426614174000";
  const item = BASE_TEXTO("100").replace("\"value\"", "\"externalReference2\":null,\"value\"");
  const provedorTexto = (corpo: string) => criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", env: ENV,
    fetch: (async () => new Response(corpo, { status: 200, headers: { "content-type": "application/json" } })) as FetchPix });
  for (const total of ["1.0", "1e0", "9007199254740993", "-0"]) {
    const e = await provedorTexto(`{"hasMore":false,"totalCount":${total},"data":[${item}]}`).buscarPorReferencia(ref).then(() => null, (x) => x);
    assert.ok(e instanceof ProvedorPixError && e.code === "INCERTO", "busca totalCount " + total);
    const d = await provedorTexto(`{"hasMore":false,"totalCount":${total},"data":[]}`).devolucoes("pay_1").then(() => null, (x) => x);
    assert.ok(d instanceof ProvedorPixError && d.code === "INCERTO", "devolução totalCount " + total);
  }
  assert.equal((await provedorTexto(`{"hasMore":false,"totalCount":1,"data":[${item}]}`).buscarPorReferencia(ref)).length, 1);
  assert.equal(await provedorTexto("{\"hasMore\":false,\"totalCount\":0,\"data\":[]}").devolucoes("pay_1"), 0);
});

test("simulador: devolução parcial e total, pagamento em dinheiro e valor divergente", async () => {
  const { sim, p } = local();
  const cliente = await p.garantirCliente({ nome: "Maria", cpfCnpj: "52998224725" });
  const c = await p.criarCobranca({ cliente, valorCentavos: 10000, vencimento: "2027-02-01", descricao: "x", referencia: "ref" });
  sim.pagar("cred", c.id, { liquido: 99 });
  assert.equal((await p.consultar(c.id)).liquidoCentavos, 9900);
  sim.estornar("cred", c.id, 30);
  assert.equal((await p.consultar(c.id)).status, "RECEIVED", "parcial não muda o status");
  assert.equal(await p.devolucoes(c.id), 1);
  sim.estornar("cred", c.id, 70);
  assert.equal((await p.consultar(c.id)).status, "REFUNDED");
  assert.equal(await p.devolucoes(c.id), 2, "r9 ponto 9: número de devoluções (a segunda aparece sem aviso)");
  const d = await p.criarCobranca({ cliente, valorCentavos: 10000, vencimento: "2027-02-01", descricao: "x", referencia: "ref2" });
  sim.pagar("cred", d.id, { status: "RECEIVED_IN_CASH" });
  assert.equal((await p.consultar(d.id)).status, "RECEIVED_IN_CASH");
  assert.equal(await p.devolucoes(d.id), 0, "sem devolução e lista completa: 0");
  // Contas separadas por credencial (duas empresas no mesmo simulador).
  const outra = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred-b", fetch: sim.fetch, env: ENV });
  await assert.rejects(outra.consultar(c.id), classe("NAO_ENCONTRADA"));
});

test("credencial: AES-GCM ligado à empresa, troca de versão e sem chave configurada", () => {
  const env = { PIX_PROVEDOR_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString("base64"), PIX_PROVEDOR_CREDENTIAL_KEY_VERSION: "2" };
  const empresa = "6f1c6a8e-0000-4000-8000-000000000001";
  const c = cifrarCredencialPix("$aact_hmlg_segredo", empresa, env);
  assert.ok(!c.cifrado.toString("utf8").includes("segredo"));
  assert.equal(decifrarCredencialPix(c, empresa, env), "$aact_hmlg_segredo");
  assert.throws(() => decifrarCredencialPix(c, "6f1c6a8e-0000-4000-8000-000000000002", env), classe("NAO_ENVIADO"), "outra empresa não abre");
  const nova = { PIX_PROVEDOR_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString("base64"), PIX_PROVEDOR_CREDENTIAL_KEY_VERSION: "3",
    PIX_PROVEDOR_CREDENTIAL_ENCRYPTION_KEY_ANTERIOR: env.PIX_PROVEDOR_CREDENTIAL_ENCRYPTION_KEY, PIX_PROVEDOR_CREDENTIAL_KEY_VERSION_ANTERIOR: "2" };
  assert.equal(decifrarCredencialPix(c, empresa, nova), "$aact_hmlg_segredo", "versão anterior decifra durante a troca");
  assert.equal(chaveDeCifraConfigurada({}), false);
  assert.equal(chaveDeCifraConfigurada({ PIX_PROVEDOR_CREDENTIAL_ENCRYPTION_KEY: "curta", PIX_PROVEDOR_CREDENTIAL_KEY_VERSION: "1" }), false);
  assert.throws(() => cifrarCredencialPix("x", empresa, {}), classe("NAO_ENVIADO"));
});

test("aviso do provedor: só identificadores sobrevivem ao corpo", () => {
  const corpo = { id: "evt_1", event: "PAYMENT_RECEIVED", payment: { id: "pay_1", customer: "cus_1", value: 10, cpfCnpj: "52998224725", description: "x" } };
  assert.deepEqual(extrairEventoPix(corpo), { id: "evt_1", tipo: "PAYMENT_RECEIVED", pagamentoId: "pay_1", referencia: null });
  const ref = "123E4567-E89B-42D3-A456-426614174000";
  assert.equal(extrairEventoPix({ ...corpo, payment: { id: "pay_1", externalReference: ref } })!.referencia, ref.toLowerCase(), "r7: referência UUID liga o aviso");
  assert.equal(extrairEventoPix({ ...corpo, payment: { id: "pay_1", externalReference: "Pedido 42" } })!.referencia, null, "referência livre não vale");
  assert.equal(extrairEventoPix({ id: "x\ny", event: "PAYMENT_RECEIVED" }), null, "caractere de controle no id");
  assert.equal(extrairEventoPix({ id: "evt", event: "payment" }), null);
  assert.deepEqual(extrairEventoPix({ id: "evt", event: "PAYMENT_RECEIVED", payment: { id: "../x" } }), { id: "evt", tipo: "PAYMENT_RECEIVED", pagamentoId: null, referencia: null });
  assert.equal(extrairEventoPix("texto"), null);
});

function arquivos(dir: string, saida: string[] = []) {
  for (const nome of readdirSync(dir)) {
    if (nome === "node_modules" || nome.startsWith(".")) continue;
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) arquivos(caminho, saida);
    else if (/\.(ts|tsx)$/.test(nome) && !/\.test\.tsx?$/.test(nome)) saida.push(relative(raiz, caminho).replace(/\\/g, "/"));
  }
  return saida;
}

test("guarda C1: o sistema nunca grava dinheiro sozinho; só o clique (confirmacao.ts) registra recebimento do Pix; nenhum DELETE no provedor", () => {
  const todos = [...arquivos(join(raiz, "lib")), ...arquivos(join(raiz, "app"))];
  const usam = (re: RegExp) => todos.filter((f) => re.test(readFileSync(join(raiz, f), "utf8")));
  assert.deepEqual(usam(/registrarRecebimentoPixConciliado|marcarSistemaPix|ator-sistema-pix/), [], "o ator SISTEMA do Pix não existe mais");
  assert.deepEqual(usam(/registrarRecebimentoPagamento\s*\(/).filter((f) => f.startsWith("lib/pagamentos/pix/")), ["lib/pagamentos/pix/parcela/confirmacao.ts"]);
  for (const f of ["conciliacao.ts", "emissao.ts", "webhook.ts", "conexao.ts", "ciclo-embutido.ts"])
    assert.equal(/from '\.\/confirmacao|registrarRecebimento\w*\(/.test(readFileSync(join(raiz, "lib/pagamentos/pix/parcela", f), "utf8")), false, f);
  const adaptador = readFileSync(join(raiz, "lib/pagamentos/pix/provedor/asaas.ts"), "utf8");
  assert.equal(/'DELETE'|"DELETE"|excluir/.test(adaptador), false, "o adaptador não exclui cobrança");
  assert.equal(/excluir/.test(readFileSync(join(raiz, "lib/pagamentos/pix/provedor/contrato.ts"), "utf8")), false);
  assert.deepEqual(usam(/pix\/parcela\/(conciliacao|emissao)/).filter((f) => f.startsWith("app/api/admin/")), []);
  // C2 (21/12/2026): a rota da família emite a cobrança da parcela só no POST, depois de conferir na transação que a
  // parcela é do contrato da sessão (prepararPixDaFamilia). O GET segue só de leitura. Nenhuma rota grava recebimento.
  const familia = readFileSync(join(raiz, "app/b/[empresa]/minha-festa/api/pix/route.ts"), "utf8");
  const inicioPost = familia.indexOf("export const POST");
  assert.ok(inicioPost > 0);
  assert.equal(/emitirPixDaParcela\(/.test(familia.slice(0, inicioPost)), false, "o GET não emite");
  const corpoPost = familia.slice(inicioPost);
  assert.equal((corpoPost.match(/emitirPixDaParcela\(/g) ?? []).length, 1);
  assert.ok(corpoPost.indexOf("prepararPixDaFamilia(") >= 0 && corpoPost.indexOf("prepararPixDaFamilia(") < corpoPost.indexOf("emitirPixDaParcela("), "confere o contrato antes de emitir");
  assert.equal(/registrarRecebimento\w*\(|confirmarRecebimentoPix/.test(familia), false);
});

test("guarda: o QR estático é bloqueado nas duas entradas quando há cobrança automática ou conferência", () => {
  const fonte = readFileSync(join(raiz, "lib/pagamentos/pix/recebimento.ts"), "utf8");
  const corpo = (nome: string) => {
    const i = fonte.indexOf(`export async function ${nome}(`);
    assert.ok(i >= 0, nome);
    const j = fonte.indexOf("\nexport ", i + 1);
    return fonte.slice(i, j < 0 ? undefined : j);
  };
  assert.match(corpo("pixDaParcela"), /bloqueioPixDaParcela\(/);
  assert.match(corpo("pixDaParcelaDoContrato"), /bloqueioPixDaParcela\(/);
  // Linha aberta: a família recebe só o aviso, sem QR (dado; sem tela nova).
  assert.match(corpo("pixDaParcelaDoContrato"), /PIX_RECEBIDO_A_CONFIRMAR', mensagem: MENSAGEM_PIX_RECEBIDO_A_CONFIRMAR/);
  assert.match(fonte, /MENSAGEM_PIX_RECEBIDO_A_CONFIRMAR = 'Recebemos seu Pix\. O buffet está confirmando\.'/);
});

// --- r3 (Astra r2): prazo até o fim do corpo, teto de tamanho, rodada sem trava eterna e UUID completo.

/** Corre a promessa contra um relógio: true = terminou (resolveu ou rejeitou) antes do limite. */
async function terminaEm<T>(p: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<"PRESO">((r) => { timer = setTimeout(() => r("PRESO"), ms); });
  const fim = p.then(() => "OK" as const, (e) => e);
  const r = await Promise.race([fim, limite]);
  clearTimeout(timer);
  return r;
}

test("adaptador: cabeçalhos chegam e o corpo trava — o prazo vale até o fim da leitura (INCERTO, sem pendurar)", async () => {
  let cancelado = false;
  const travado: FetchPix = async () => new Response(new ReadableStream({
    start(ctrl) { ctrl.enqueue(new TextEncoder().encode('{"id":')); }, // nunca fecha
    cancel() { cancelado = true; },
  }), { status: 200, headers: { "content-type": "application/json" } });
  const p = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch: travado, env: { ...ENV, PIX_PROVEDOR_TIMEOUT_MS: "200" } });
  const r = await terminaEm(p.consultar("pay_1"), 3000);
  assert.notEqual(r, "PRESO", "a leitura do corpo não pode pendurar a conciliação");
  assert.ok(classe("INCERTO")(r), "corpo travado = INCERTO");
  assert.equal(cancelado, true, "o corpo é cancelado ao estourar o prazo");
});

test("adaptador: fetch que ignora o sinal e nunca responde também estoura o prazo", async () => {
  const surdo: FetchPix = () => new Promise<Response>(() => undefined);
  const p = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch: surdo, env: { ...ENV, PIX_PROVEDOR_TIMEOUT_MS: "200" } });
  const r = await terminaEm(p.consultar("pay_1"), 3000);
  assert.ok(classe("INCERTO")(r));
});

test("adaptador: corpo acima do teto (declarado ou em fluxo) é INCERTO", async () => {
  const grande = "x".repeat(600 * 1024);
  const declarado: FetchPix = async () => new Response(JSON.stringify({ id: grande }), { status: 200, headers: { ...JSON_CT, "content-length": String(grande.length + 10) } });
  await assert.rejects(criarProvedorAsaas({ ambiente: "LOCAL", credencial: "c", fetch: declarado, env: ENV }).consultar("pay_1"), classe("INCERTO"));
  const fluxo: FetchPix = async () => new Response(new ReadableStream({
    pull(ctrl) { ctrl.enqueue(new TextEncoder().encode("x".repeat(64 * 1024))); },
  }), { status: 200, headers: JSON_CT });
  const r = await terminaEm(criarProvedorAsaas({ ambiente: "LOCAL", credencial: "c", fetch: fluxo, env: ENV }).consultar("pay_1"), 5000);
  assert.ok(classe("INCERTO")(r), "fluxo sem fim para no teto");
});

test("rodada única: uma por vez, mas a rodada presa além do teto não segura as seguintes", async () => {
  let agora = 0; let vencidas = 0; let chamadas = 0;
  const presa = new Promise<void>(() => undefined);
  let primeira = true;
  const rodar = criarRodadaUnica(async () => {
    chamadas += 1;
    if (primeira) { primeira = false; await presa; }
  }, { tetoMs: 1000, agoraMs: () => agora, aoVencer: () => { vencidas += 1; } });
  void rodar();
  await new Promise((r) => setImmediate(r));
  assert.equal(await rodar(), "OCUPADA", "dentro do teto, a segunda espera");
  agora = 1500;
  assert.equal(await rodar(), "RODOU", "passado o teto, a trava venceu");
  assert.equal(await rodar(), "RODOU", "e a rodada nova liberou a trava ao terminar");
  assert.equal(vencidas, 1);
  assert.equal(chamadas, 3);
});

test("UUID completo: formato parecido (36 de hex e hífens fora do lugar) não passa", () => {
  assert.ok(UUID_PIX.test("123e4567-e89b-42d3-a456-426614174000"));
  for (const falso of ["123e4567e89b-42d3-a456-426614174000-", "------------------------------------", "0123456789abcdef0123456789abcdef0123", "123e4567-e89b-42d3-a456-42661417400g"])
    assert.equal(UUID_PIX.test(falso), false, falso);
});

// --- r4 (Astra r3): id do evento opaco, paginação até o fim, referência alheia opaca.

test("achado 1: id do evento é opaco (limite de tamanho, sem controle) — 'evt_x&123' passa", () => {
  for (const id of ["evt_x&123", "evt 1", "a/b+c=d", "é", "x".repeat(100)])
    assert.deepEqual(extrairEventoPix({ id, event: "PAYMENT_RECEIVED", payment: { id: "pay_1" } }), { id, tipo: "PAYMENT_RECEIVED", pagamentoId: "pay_1", referencia: null }, id);
  for (const id of ["", "x".repeat(101), "a\u0000b", "a\u0085b", "a\u007fb", "\ud800", 12])
    assert.equal(extrairEventoPix({ id, event: "PAYMENT_RECEIVED" }), null, JSON.stringify(id));
});

/** Provedor com fetch roteado à mão: cada caminho responde a sua sequência de páginas. */
function paginado(rotas: Record<string, (u: URL) => unknown>) {
  const chamadas: string[] = [];
  const fetch: FetchPix = async (url) => {
    const u = new URL(url);
    chamadas.push(u.pathname.replace(/^\/v3/, "") + u.search);
    const r = rotas[u.pathname.replace(/^\/v3/, "")];
    return r ? new Response(JSON.stringify(r(u)), { status: 200, headers: JSON_CT }) : new Response("{}", { status: 404 });
  };
  return { chamadas, p: criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch, env: ENV }) };
}
const cobrancaCrua = (id: string, extra: Record<string, unknown> = {}) => ({ id, status: "PENDING", billingType: "PIX", value: 10, externalReference: "123e4567-e89b-42d3-a456-426614174000", dueDate: "2027-01-10", deleted: false, ...extra });

test("achado 5: busca pela referência pagina até hasMore=false — a pagável só na página 2 é achada", async () => {
  const { p, chamadas } = paginado({
    "/payments": (u) => Number(u.searchParams.get("offset")) === 0
      ? { hasMore: true, totalCount: 2, data: [cobrancaCrua("pay_excluida", { deleted: true })] }
      : { hasMore: false, totalCount: 2, data: [cobrancaCrua("pay_pagavel")] },
  });
  const achadas = await p.buscarPorReferencia("123e4567-e89b-42d3-a456-426614174000");
  assert.deepEqual(achadas.map((c) => c.id), ["pay_excluida", "pay_pagavel"]);
  assert.equal(chamadas.length, 2);
  assert.match(chamadas[1], /offset=1&limit=100/, "o offset anda pelo que veio");
});

test("r9 nº 7: duas leituras seguidas com totalCount inválido e item na página dão a mesma devolução (nunca FALHOU)", async () => {
  const { p, chamadas } = paginado({ "/payments/pay_1/refunds": () => ({ hasMore: true, totalCount: 1.5, data: [{ id: "r1", status: "DONE", value: 1 }] }) });
  assert.equal(await p.devolucoes("pay_1"), 1, "1ª leitura");
  assert.equal(await p.devolucoes("pay_1"), 1, "2ª leitura");
  assert.equal(chamadas.length, 2);
});

test("achado 5: lista sem fim claro é INCERTO (sem hasMore, página vazia com mais, teto de páginas) em todas as listas", async () => {
  const semHasMore = paginado({ "/payments": () => ({ data: [] }) });
  await assert.rejects(semHasMore.p.buscarPorReferencia("r"), classe("INCERTO"), "sem hasMore não prova ausência");
  const vaziaComMais = paginado({ "/payments/pay_1/refunds": () => ({ hasMore: true, data: [] }) });
  await assert.rejects(vaziaComMais.p.devolucoes("pay_1"), classe("INCERTO"));
  const sempreMais = paginado({ "/payments": (u) => ({ hasMore: true, totalCount: 500, data: [cobrancaCrua("pay_x" + u.searchParams.get("offset"), { deleted: true })] }) });
  await assert.rejects(sempreMais.p.buscarPorReferencia("r"), classe("LISTA_LONGA"), "r5 achado 8: busca pela referência acima de 2 páginas = LISTA_LONGA (destino definitivo)");
  assert.equal(sempreMais.chamadas.length, 2, "2 páginas x 15 s no pior caso cabem no prazo do item (60 s)");
  const chavesSempreMais = paginado({ "/pix/addressKeys": () => ({ hasMore: true, data: [{ id: "k1", status: "INACTIVE" }] }) });
  await assert.rejects(chavesSempreMais.p.temChavePixAtiva(), classe("INCERTO"), "as outras listas seguem com o teto de 20 = INCERTO");
  assert.equal(chavesSempreMais.chamadas.length, 20);
  // Devoluções: só a 1ª página, pelo total. Chaves, clientes e carteiras usam o percurso inteiro.
  const devolucoesPeloTotal = paginado({ "/payments/pay_1/refunds": () => ({ hasMore: true, totalCount: 2, data: [{ id: "r1", status: "DONE", value: 1 }] }) });
  assert.equal(await devolucoesPeloTotal.p.devolucoes("pay_1"), 2, "totalCount válido vale sobre a página");
  assert.equal(devolucoesPeloTotal.chamadas.length, 1, "uma página só");
  // r7 achado 8: 1ª página não vazia basta, mesmo sem totalCount e com hasMore=true; vazia só prova ausência com fim claro.
  const semTotal = paginado({ "/payments/pay_1/refunds": () => ({ hasMore: true, data: [{ id: "r1", status: "DONE", value: 1 }] }) });
  assert.equal(await semTotal.p.devolucoes("pay_1"), 1, "sem totalCount: o tamanho da 1ª página");
  assert.equal(await paginado({ "/payments/pay_1/refunds": () => ({ hasMore: false, data: [] }) }).p.devolucoes("pay_1"), 0);
  assert.equal(await paginado({ "/payments/pay_1/refunds": () => ({ hasMore: false, totalCount: 0, data: [] }) }).p.devolucoes("pay_1"), 0);
  // r8 nº 4: zero só com a página vazia E hasMore=false; total inválido é INCERTO; total positivo sem itens vale o total.
  await assert.rejects(paginado({ "/payments/pay_1/refunds": () => ({ totalCount: 0, data: [] }) }).p.devolucoes("pay_1"), classe("INCERTO"), "total 0 sem hasMore=false: INCERTO");
  // r9 nº 7: totalCount inválido COM itens = há devolução (o tamanho da página); sem itens segue INCERTO.
  assert.equal(await paginado({ "/payments/pay_1/refunds": () => ({ hasMore: true, totalCount: "3", data: [{ id: "r1", status: "DONE", value: 1 }] }) }).p.devolucoes("pay_1"), 1, "totalCount inválido com item: há devolução");
  await assert.rejects(paginado({ "/payments/pay_1/refunds": () => ({ hasMore: false, totalCount: "0", data: [] }) }).p.devolucoes("pay_1"), classe("INCERTO"), "totalCount inválido sem item: INCERTO, nunca zero");
  await assert.rejects(paginado({ "/payments/pay_1/refunds": () => ({ hasMore: false, totalCount: null, data: [] }) }).p.devolucoes("pay_1"), classe("INCERTO"), "totalCount null sem item: INCERTO");
  await assert.rejects(paginado({ "/payments/pay_1/refunds": () => ({ hasMore: false, totalCount: -1, data: [] }) }).p.devolucoes("pay_1"), classe("INCERTO"));
  assert.equal(await paginado({ "/payments/pay_1/refunds": () => ({ hasMore: false, totalCount: 2, data: [] }) }).p.devolucoes("pay_1"), 2, "total positivo sem itens nunca vira zero");
  assert.equal(await paginado({ "/payments/pay_1/refunds": () => ({ hasMore: true, totalCount: 1, data: [{ id: "r1" }, { id: "r2" }] }) }).p.devolucoes("pay_1"), 2, "o maior entre total e página");
  await assert.rejects(paginado({ "/payments/pay_1/refunds": () => ({ data: [] }) }).p.devolucoes("pay_1"), classe("INCERTO"), "vazia sem fim claro: INCERTO");
  // r7 achado 7: consultar que devolve outro id é INCERTO (nunca usa a cobrança errada).
  const outroId = paginado({ "/payments/pay_1": () => cobrancaCrua("pay_2") });
  await assert.rejects(outroId.p.consultar("pay_1"), classe("INCERTO"));
  const chaveNaSegunda = paginado({ "/pix/addressKeys": (u) => Number(u.searchParams.get("offset")) === 0
    ? { hasMore: true, data: [{ id: "k1", status: "INACTIVE" }] } : { hasMore: false, data: [{ id: "k2", status: "ACTIVE" }] } });
  assert.equal(await chaveNaSegunda.p.temChavePixAtiva(), true);
  await assert.rejects(paginado({ "/pix/addressKeys": () => ({ data: [] }) }).p.temChavePixAtiva(), classe("INCERTO"));
  await assert.rejects(paginado({ "/wallets": () => ({ hasMore: true, data: [] }) }).p.conta(), classe("INCERTO"));
  const clienteNaSegunda = paginado({ "/customers": (u) => Number(u.searchParams.get("offset")) === 0
    ? { hasMore: true, data: [{ id: "cus_velho", deleted: true, cpfCnpj: "52998224725" }] } : { hasMore: false, data: [{ id: "cus_vivo", deleted: false, cpfCnpj: "529.982.247-25" }] } });
  assert.equal(await clienteNaSegunda.p.garantirCliente({ nome: "Maria", cpfCnpj: "52998224725" }), "cus_vivo", "cliente vivo na página 2 é reaproveitado");
});

test("achado 5: simulador pagina como o Asaas e o adaptador junta as páginas", async () => {
  const sim = criarSimuladorAsaas({ hoje: () => "2027-01-10", paginaMax: 1 });
  const { p } = local(sim);
  const cliente = await p.garantirCliente({ nome: "Maria", cpfCnpj: "52998224725" });
  const ref = "123e4567-e89b-42d3-a456-426614174000";
  const a = await p.criarCobranca({ cliente, valorCentavos: 100, vencimento: "2027-02-01", descricao: "x", referencia: ref });
  const b = await p.criarCobranca({ cliente, valorCentavos: 100, vencimento: "2027-02-01", descricao: "x", referencia: ref });
  assert.deepEqual((await p.buscarPorReferencia(ref)).map((c) => c.id).sort(), [a.id, b.id].sort());
});

test("achado 7: cobrança alheia com referência livre ('Pedido 42') e campos fora do padrão não é INCERTA; a nossa segue estrita", () => {
  const alheia = lerCobranca({ id: "pay_9", status: "RECEIVED", billingType: "CREDIT_CARD", value: 10.555, externalReference: "Pedido 42", dueDate: "10/01/2027" });
  assert.equal(alheia.referencia, "Pedido 42");
  assert.equal(UUID_PIX.test(alheia.referencia!), false);
  assert.equal(lerCobranca({ id: "pay_9", status: "x", value: "dez", externalReference: null }).referencia, null, "sem referência: alheia");
  assert.equal(lerCobranca({ id: "pay_9", status: "PENDING", value: 1, dueDate: "2027-01-01", externalReference: "a\u0001b" }).referencia, "#ilegivel");
  assert.throws(() => lerCobranca({ id: "pay 9", externalReference: "Pedido 42" }), classe("INCERTO"), "id ilegível segue INCERTO");
  assert.throws(() => lerCobranca(cobrancaCrua("pay_1", { value: 10.555 })), classe("INCERTO"), "a nossa (UUID) segue estrita");
});

test("r7 Astra achado 5: na nossa, todo campo que sustenta baixa tem o tipo do contrato; fora dele (ou deleted ausente) é INCERTO", () => {
  const nossa = cobrancaCrua("pay_1", { status: "RECEIVED", netValue: 9.01, paymentDate: "2027-01-10" });
  assert.equal(lerCobranca(nossa).excluida, false);
  assert.equal(lerCobranca({ ...nossa, deleted: true }).excluida, true);
  const ruins: Record<string, unknown>[] = [
    { deleted: "true" }, { deleted: 1 }, { deleted: null }, { deleted: undefined }, { deleted: "false" },
    { status: 7 }, { status: "received" }, { value: "10" }, { value: -1 }, { netValue: "9" }, { billingType: 1 }, { billingType: "pix" },
    { dueDate: 20270110 }, { dueDate: "10/01/2027" }, { paymentDate: "ontem" }, { clientPaymentDate: 5 }, { id: 1 },
  ];
  for (const ruim of ruins) assert.throws(() => lerCobranca({ ...nossa, ...ruim }), classe("INCERTO"), JSON.stringify(ruim));
  // Alheia (referência que não é UUID): campo fora do formato vira neutro, e o neutro de deleted é "não excluída" (segue pagável).
  assert.equal(lerCobranca({ ...nossa, externalReference: "Pedido 42", deleted: "sim" }).excluida, false);
});

test("r7 Astra achado 7: busca que para numa página seguinte (ou com item ilegível) devolve o já lido, sem concluir", async () => {
  const ref = "123e4567-e89b-42d3-a456-426614174000";
  const falhaNa2 = paginado({ "/payments": (u) => {
    if (Number(u.searchParams.get("offset")) > 0) throw new Error("rede");
    return { hasMore: true, totalCount: 2, data: [cobrancaCrua("pay_1", { status: "CHARGEBACK_DISPUTE" })] };
  } });
  const e1 = await falhaNa2.p.buscarPorReferencia(ref).then(() => null, (e) => e);
  assert.ok(e1 instanceof ProvedorPixError && e1.code === "INCERTO");
  assert.deepEqual(e1.parciais.map((c: { id: string; status: string }) => c.id + ":" + c.status), ["pay_1:CHARGEBACK_DISPUTE"]);
  const longa = paginado({ "/payments": (u) => ({ hasMore: true, totalCount: 500, data: [cobrancaCrua("pay_" + u.searchParams.get("offset"))] }) });
  const e2 = await longa.p.buscarPorReferencia(ref).then(() => null, (e) => e);
  assert.ok(e2 instanceof ProvedorPixError && e2.code === "LISTA_LONGA");
  assert.deepEqual(e2.parciais.map((c: { id: string }) => c.id), ["pay_0", "pay_1"]);
  const ilegivel = paginado({ "/payments": () => ({ hasMore: false, totalCount: 2, data: [cobrancaCrua("pay_1"), cobrancaCrua("pay_2", { deleted: "x" })] }) });
  const e3 = await ilegivel.p.buscarPorReferencia(ref).then(() => null, (e) => e);
  assert.ok(e3 instanceof ProvedorPixError && e3.code === "INCERTO");
  assert.deepEqual(e3.parciais.map((c: { id: string }) => c.id), ["pay_1"], "o item legível fica; o ilegível torna a busca incompleta");
  const outraRef = paginado({ "/payments": () => ({ hasMore: false, totalCount: 2, data: [cobrancaCrua("pay_1"), cobrancaCrua("pay_2", { externalReference: "Pedido 42" })] }) });
  await assert.rejects(outraRef.p.buscarPorReferencia(ref), classe("INCERTO"), "filtro não aplicado como pedido: a busca não prova nada");
});

test("r10 nº 3: a busca pela referência confere o totalCount contra o que leu; inconsistente = INCERTO com o já lido (nunca completa)", async () => {
  const ref = "123e4567-e89b-42d3-a456-426614174000";
  const erroDe = async (pagina: (u: URL) => unknown) => paginado({ "/payments": pagina }).p.buscarPorReferencia(ref).then(() => null, (e) => e);
  // O caso do Astra: data=[A], hasMore=false, totalCount=2.
  const e1 = await erroDe(() => ({ hasMore: false, totalCount: 2, data: [cobrancaCrua("pay_A", { status: "RECEIVED" })] }));
  assert.ok(e1 instanceof ProvedorPixError && e1.code === "INCERTO", "total maior que o lido com hasMore=false");
  assert.deepEqual(e1.parciais.map((c: { id: string }) => c.id), ["pay_A"], "o lido vira parcial");
  const casos: Array<[string, (u: URL) => unknown]> = [
    ["sem totalCount", () => ({ hasMore: false, data: [cobrancaCrua("pay_A")] })],
    ["totalCount null", () => ({ hasMore: false, totalCount: null, data: [cobrancaCrua("pay_A")] })],
    ["totalCount texto", () => ({ hasMore: false, totalCount: "1", data: [cobrancaCrua("pay_A")] })],
    ["totalCount fracionário", () => ({ hasMore: false, totalCount: 1.5, data: [cobrancaCrua("pay_A")] })],
    ["totalCount negativo", () => ({ hasMore: false, totalCount: -1, data: [] })],
    ["total menor que o lido", () => ({ hasMore: false, totalCount: 0, data: [cobrancaCrua("pay_A")] })],
    ["total muda entre páginas", (u) => Number(u.searchParams.get("offset")) === 0
      ? { hasMore: true, totalCount: 3, data: [cobrancaCrua("pay_A")] } : { hasMore: false, totalCount: 2, data: [cobrancaCrua("pay_B")] }],
    ["mesmo id em duas páginas", (u) => ({ hasMore: Number(u.searchParams.get("offset")) === 0, totalCount: 2, data: [cobrancaCrua("pay_A")] })],
  ];
  for (const [nome, pagina] of casos) {
    const e = await erroDe(pagina);
    assert.ok(e instanceof ProvedorPixError && e.code === "INCERTO", nome);
  }
  // hasMore=true com o total já lido: INCERTO na 1ª página (nunca segue lendo até o teto).
  const semMais = paginado({ "/payments": (u) => ({ hasMore: true, totalCount: 1, data: [cobrancaCrua("pay_" + u.searchParams.get("offset"))] }) });
  const e2 = await semMais.p.buscarPorReferencia(ref).then(() => null, (e) => e);
  assert.ok(e2 instanceof ProvedorPixError && e2.code === "INCERTO", "hasMore=true sem nada além do lido");
  assert.equal(semMais.chamadas.length, 1);
  // Coerente: vazia com total 0 é ausência provada; duas páginas com total 2 é completa.
  assert.deepEqual(await paginado({ "/payments": () => ({ hasMore: false, totalCount: 0, data: [] }) }).p.buscarPorReferencia(ref), []);
  const duas = await paginado({ "/payments": (u) => Number(u.searchParams.get("offset")) === 0
    ? { hasMore: true, totalCount: 2, data: [cobrancaCrua("pay_A")] } : { hasMore: false, totalCount: 2, data: [cobrancaCrua("pay_B")] } }).p.buscarPorReferencia(ref);
  assert.deepEqual(duas.map((c) => c.id), ["pay_A", "pay_B"]);
  // O simulador manda totalCount como o Asaas: a busca dele segue completa.
  const { p } = local();
  const cliente = await p.garantirCliente({ nome: "Maria", cpfCnpj: "52998224725" });
  await p.criarCobranca({ cliente, valorCentavos: 100, vencimento: "2027-02-01", descricao: "P", referencia: ref });
  assert.equal((await p.buscarPorReferencia(ref)).length, 1);
});

test("r10 vizinho a: a criação com vencimento diferente do enviado é INCERTA (a conciliação confere pela referência)", async () => {
  const ref = "123e4567-e89b-42d3-a456-426614174000";
  const criar = (dueDate: string) => paginado({ "/payments": () => cobrancaCrua("pay_novo", { dueDate, value: 10 }) }).p
    .criarCobranca({ cliente: "cus_1", valorCentavos: 1000, vencimento: "2027-01-10", descricao: "P", referencia: ref });
  assert.equal((await criar("2027-01-10")).id, "pay_novo");
  await assert.rejects(criar("2027-01-11"), classe("INCERTO"));
});

test("r7 Astra achado 9: o ciclo embutido liga sempre (sem portão da chave de cifra; a 166 e a credencial decidem cada rodada)", () => {
  const fonte = readFileSync(join(raiz, "lib/pagamentos/pix/parcela/ciclo-embutido.ts"), "utf8");
  const corpo = fonte.slice(fonte.indexOf("export function ligarCicloPixParcelas"));
  assert.ok(corpo.length > 0);
  assert.doesNotMatch(fonte, /chaveDeCifraConfigurada|ENCRYPTION_KEY/);
  assert.match(corpo, /^export function ligarCicloPixParcelas\([^)]*\) \{\n  if \(ligado\) return false;\n  ligado = true;/);
});

/** BR Code dinâmico no formato do Asaas (URL no 26/25), com o CRC calculado; `semCrc` permite montar os casos ruins. */
const tlv = (id: string, valor: string) => id + String(valor.length).padStart(2, "0") + valor;
function brCode(campos: { valor?: string | null; antesDo63?: string; gui?: string; moeda?: string; conta?: string; ponto?: string | null } = {}) {
  const conta = campos.conta ?? tlv("00", campos.gui ?? "br.gov.bcb.pix") + tlv("25", "qr.asaas.example/pix/abc123");
  const semCrc = "000201" + (campos.ponto === null ? "" : tlv("01", campos.ponto ?? "12")) + tlv("26", conta) + "52040000" + tlv("53", campos.moeda ?? "986")
    + (campos.valor === null ? "" : tlv("54", campos.valor ?? "100.00")) + "5802BR" + tlv("59", "BUFFET TESTE") + tlv("60", "SAO PAULO")
    + tlv("62", tlv("05", "***")) + (campos.antesDo63 ?? "") + "6304";
  return semCrc + crc16(semCrc);
}

test("r15 P2: BR Code do provedor conferido pela estrutura TLV, campos obrigatórios e CRC16 antes de gravar ou entregar", () => {
  assert.equal(brCodeValido(brCode(), 10000), true, "dinâmico válido");
  assert.equal(brCodeValido(brCode({ valor: null }), 10000), true, "sem o campo 54 (o valor não é exigido)");
  assert.equal(brCodeValido(brCode({ valor: "100" }), 10000), true);
  assert.equal(brCodeValido(brCode({ gui: "BR.GOV.BCB.PIX" }), 10000), true, "GUI sem diferença de caixa");
  assert.equal(brCodeValido(brCode({ ponto: null }), 10000), true, "sem o campo 01");
  assert.equal(brCodeValido(brCode({ conta: tlv("00", "br.gov.bcb.pix") + tlv("25", "pix.banco-x.com.br:8443/qr/v2/cobv/9f8E-7d_6.c~5%20") }), 10000), true, "porta, hífen e caracteres sem reserva");
  // r16 P2: o QR da cobrança tem de ser DINÂMICO. Um estático pela chave (26/01) pagaria sem liquidar a cobrança acompanhada.
  const estatico = montarBrCodeEstatico({ chave: "pix@buffet.example", nomeRecebedor: "Buffet", cidadeRecebedor: "Sao Paulo", valorCentavos: 10000 });
  assert.match(estatico, /^000201/, "montarBrCodeEstatico segue montando o QR estático do buffet");
  assert.equal(brCodeValido(estatico, 10000), false, "estático com a chave (26/01), valor e CRC certos");
  const conta = (sub: string) => brCode({ conta: tlv("00", "br.gov.bcb.pix") + sub });
  const dinamicos: Array<[string, string]> = [
    ["26 só com a chave", conta(tlv("01", "pix@buffet.example"))],
    ["26 com a chave e a URL", conta(tlv("01", "pix@buffet.example") + tlv("25", "qr.asaas.example/pix/abc123"))],
    ["26 sem a URL", conta(tlv("02", "descricao"))],
    ["URL com esquema", conta(tlv("25", "https://qr.asaas.example/pix/abc123"))],
    ["URL sem caminho", conta(tlv("25", "qr.asaas.example"))],
    ["URL só com a barra", conta(tlv("25", "qr.asaas.example/"))],
    ["host de um rótulo", conta(tlv("25", "localhost/pix/abc123"))],
    ["host com hífen na ponta", conta(tlv("25", "qr-.asaas.example/pix/abc"))],
    ["URL com espaço", conta(tlv("25", "qr.asaas.example/pix abc"))],
    ["URL com consulta", conta(tlv("25", "qr.asaas.example/pix?x=1"))],
    ["URL com arroba", conta(tlv("25", "user@qr.asaas.example/pix"))],
    ["URL longa demais (78)", conta(tlv("25", "qr.asaas.example/" + "a".repeat(61)))],
    ["01 = 11 (estático)", brCode({ ponto: "11" })],
  ];
  for (const [rotulo, payload] of dinamicos) assert.equal(brCodeValido(payload, 10000), false, rotulo);
  assert.equal(brCodeValido(conta(tlv("25", "qr.asaas.example/" + "a".repeat(60))), 10000), true, "URL de 77 (limite)");
  // r17 P2: a localização tem de ser uma URL https válida que o construtor URL não reescreve.
  const aceitas = ["pix.example:8443/q", "pix.example:1/q", "pix.example:65535/q", "pix.example:443/q", "PIX.Example/Q", "pix.example/a%2Fb",
    "pix.example/a/", "pix.example/a..b", "pix.invalid/pay_abc123", "qr.asaas.example/qr/cobv/9f8e7d6c"];
  for (const loc of aceitas) assert.equal(brCodeValido(conta(tlv("25", loc)), 10000), true, `aceita ${loc}`);
  const recusadas: Array<[string, string]> = [
    ["porta 99999", "pix.example:99999/q"], ["porta 0", "pix.example:0/q"], ["porta 65536", "pix.example:65536/q"],
    ["porta com zero à esquerda (reescrita)", "pix.example:08443/q"], ["porta vazia", "pix.example:/q"],
    ["% solto", "pix.example/a%zz"], ["% truncado", "pix.example/a%2"], ["// no caminho", "pix.example/a//b"], ["// logo após o host", "pix.example//q"],
    ["segmento .", "pix.example/./b"], ["segmento ..", "pix.example/a/../b"], ["segmento .. codificado", "pix.example/a/%2e%2e/b"],
    ["segmento . codificado misto", "pix.example/a/.%2E/b"], ["segmento .. no fim", "pix.example/a/.."],
    ["IPv4", "10.0.0.1/q"], ["IPv4 curto (reescrito)", "1.2.3/q"], ["último rótulo hexadecimal", "pix.0x7f/q"],
    ["IDN punycode", "xn--p1ai.example/q"], ["rótulo reservado ab--", "ab--cd.example/q"], ["ponto final no host", "pix.example./q"],
    ["rótulo vazio", "pix..example/q"], ["rótulo de 64", "a".repeat(64) + ".example/q"], ["fragmento", "pix.example/q#x"],
  ];
  for (const [rotulo, loc] of recusadas) assert.equal(brCodeValido(conta(tlv("25", loc)), 10000), false, rotulo);
  const valido = brCode();
  const ruins: Array<[string, string]> = [
    ["vinte letras A", "A".repeat(20)],
    ["CRC errado", valido.slice(0, -4) + (valido.slice(-4) === "0000" ? "0001" : "0000")],
    ["último dígito do CRC trocado", valido.slice(0, -1) + (valido.slice(-1) === "F" ? "E" : "F")],
    ["TLV truncado (último campo cortado)", valido.slice(0, -1)],
    ["TLV truncado no meio", valido.slice(0, 30)],
    ["campo 63 fora do fim", (() => { const s = "000201" + "6304ABCD" + valido.slice(6, -8) + "6304"; return s + crc16(s); })()],
    ["63 antes de outro campo (CRC que também confere os 4 últimos)", (() => {
      // Procura um CRC C que seja o CRC16 de tudo até "<id>04": assim o texto passa na conta do CRC pelos 4 últimos caracteres
      // e só a regra "63 por último" o recusa.
      const base = valido.slice(0, -8);
      for (let id = 80; id <= 99; id += 1)
        for (let c = 0; c < 0x10000; c += 1) {
          const hex = c.toString(16).toUpperCase().padStart(4, "0");
          if (crc16(base + "6304" + hex + id + "04") === hex) return base + "6304" + hex + id + "04" + "ABCD";
        }
      throw new Error("nenhum CRC encontrado para o caso");
    })()],
    ["sobra depois do 63", valido + "0"],
    ["sem 00 no começo", valido.slice(6)],
    ["00 diferente de 01", (() => { const s = "000202" + brCode().slice(6, -4); return s + crc16(s); })()],
    ["moeda 840", brCode({ moeda: "840" })],
    ["GUI de outro arranjo", brCode({ gui: "br.com.outro" })],
    ["campo repetido", brCode({ antesDo63: "5802BR" })],
    ["valor diferente do emitido", brCode({ valor: "100.01" })],
    ["valor com 3 casas", brCode({ valor: "100.000" })],
    ["valor com expoente", brCode({ valor: "1e2" })],
  ];
  for (const [rotulo, payload] of ruins) assert.equal(brCodeValido(payload, 10000), false, rotulo);
  // Campo obrigatório ausente (52, 58, 59, 60, 26): cada um some e o CRC é refeito.
  for (const campo of ["52040000", "5802BR", tlv("59", "BUFFET TESTE"), tlv("60", "SAO PAULO")]) {
    const s = valido.slice(0, -4).replace(campo, "");
    assert.equal(brCodeValido(s + crc16(s), 10000), false, `sem ${campo.slice(0, 2)}`);
  }
});

test("r15 P2: QR do provedor fora do padrão (ou com outro valor) é INCERTO no adaptador; o válido passa", async () => {
  const { sim, p } = local();
  const cliente = await p.garantirCliente({ nome: "Maria", cpfCnpj: "52998224725" });
  const c = await p.criarCobranca({ cliente, valorCentavos: 10000, vencimento: "2027-02-01", descricao: "Parcela 1", referencia: "ref-qr" });
  assert.match((await p.qrCode(c.id, 10000)).copiaECola, /^000201/, "o QR do simulador é um BR Code válido");
  await assert.rejects(p.qrCode(c.id, 10001), classe("INCERTO"), "campo 54 diferente do valor emitido");
  const corpos = [`{"payload":"${"A".repeat(20)}","expirationDate":"2027-02-02 23:59:59"}`,
    `{"payload":"${brCode().slice(0, -4)}0000","expirationDate":"2027-02-02 23:59:59"}`,
    // r16 P2: estático pela chave, com o valor emitido e CRC certo.
    JSON.stringify({ payload: montarBrCodeEstatico({ chave: "pix@buffet.example", nomeRecebedor: "Buffet", cidadeRecebedor: "Sao Paulo", valorCentavos: 10000 }), expirationDate: "2027-02-02 23:59:59" }),
    // r17 P2: dinâmico com CRC certo e localização em porta inválida.
    JSON.stringify({ payload: brCode({ conta: tlv("00", "br.gov.bcb.pix") + tlv("25", "pix.example:99999/q") }), expirationDate: "2027-02-02 23:59:59" })];
  for (const corpo of corpos) {
    const fetchRuim: FetchPix = async (url, init) => (String(url).endsWith("/pixQrCode") ? new Response(corpo, { status: 200, headers: JSON_CT }) : sim.fetch(url, init));
    const ruim = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch: fetchRuim, env: ENV });
    await assert.rejects(ruim.qrCode(c.id, 10000), classe("INCERTO"));
  }
});

/** Asaas falso só de clientes: lista pelo documento, consulta individual e criação, com as respostas escolhidas pelo caso. */
function clientes(r: { lista: unknown[]; paginas?: unknown[]; individual?: Record<string, unknown>; criado?: unknown }) {
  let pagina = 0;
  const chamadas: string[] = [];
  const corpos: Array<Record<string, unknown>> = [];
  const fetch: FetchPix = async (url, init) => {
    const u = new URL(url);
    const caminho = u.pathname.replace(/^\/v3/, "");
    const metodo = String(init?.method ?? "GET");
    chamadas.push(`${metodo} ${caminho}`);
    if (metodo === "POST") corpos.push(JSON.parse(String(init?.body ?? "{}")));
    const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: JSON_CT });
    if (metodo === "GET" && caminho === "/customers") {
      // `paginas`: corpos crus, um por página pedida, na ordem (r20: a régua de página).
      if (r.paginas) return pagina < r.paginas.length ? json(r.paginas[pagina++]) : json({}, 404);
      return json({ hasMore: false, totalCount: r.lista.length, data: r.lista });
    }
    const m = caminho.match(/^\/customers\/(.+)$/);
    if (metodo === "GET" && m) {
      if (!(m[1] in (r.individual ?? {}))) return json({}, 404);
      const resposta = r.individual![m[1]] as { __status?: number };
      return resposta && typeof resposta === "object" && resposta.__status ? json({}, resposta.__status) : json(resposta);
    }
    if (metodo === "POST" && caminho === "/customers") return json("criado" in r ? r.criado : { id: "cus_novo", cpfCnpj: corpos.at(-1)?.cpfCnpj });
    return json({}, 404);
  };
  return { chamadas, corpos, p: criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch, env: ENV }) };
}

/**
 * r18 P2 (r19): um único classificador para item da lista, GET individual e POST. Tabela classe × origem.
 * Contratante CPF 529.982.247-25 (doc 52998224725), salvo quando o caso diz outro.
 */
type CasoCliente = { rotulo: string; contratante?: string; lista: unknown[]; paginas?: unknown[]; individual?: Record<string, unknown>; criado?: unknown; espera: string; chamadas: string[] };
const DOC = "52998224725";
const L = "GET /customers";
const G = (cid: string) => `GET /customers/${cid}`;
const P = "POST /customers";
const vivo = (id: unknown, cpfCnpj?: unknown) => (cpfCnpj === undefined ? { id, deleted: false } : { id, deleted: false, cpfCnpj });
/** Textos de cpfCnpj NÃO legíveis para o doc 52998224725 (nada é removido antes de conferir o formato inteiro). */
const ILEGIVEIS: unknown[] = ["***", "***52998224725", "529.***.***-25", " 52998224725", "52998224725 ", "529.982.24725", "529982247-25",
  "5299822472", "529 982 247 25", "", 52998224725, true, {}, ["52998224725"]];
/** Itens malformados: não objeto, id fora do padrão (número, vazio, espaço) ou deleted de outro tipo ("true", 1, null). */
const MALFORMADOS: Array<[string, unknown]> = [
  ["nulo", null], ["texto", "cus_x"], ["número", 42], ["lista", [vivo("cus_x", DOC)]],
  ["sem id", { deleted: false, cpfCnpj: DOC }], ["id numérico", { id: 42, deleted: false, cpfCnpj: DOC }],
  ["id vazio", { id: "", cpfCnpj: DOC }], ["id com espaço", { id: "cus x", cpfCnpj: DOC }],
  ["deleted 'true' texto", { id: "cus_x", deleted: "true", cpfCnpj: DOC }], ["deleted 1", { id: "cus_x", deleted: 1, cpfCnpj: DOC }],
  ["deleted nulo", { id: "cus_x", deleted: null, cpfCnpj: DOC }], ["apagado sem id", { deleted: true }],
  ["apagado com id numérico", { id: 7, deleted: true }],
];

function casosCliente(): CasoCliente[] {
  const casos: CasoCliente[] = [];
  // ---- origem LISTA ----
  casos.push(
    { rotulo: "lista CERTO só dígitos", lista: [vivo("cus_certo", DOC)], espera: "cus_certo", chamadas: [L] },
    { rotulo: "lista CERTO CPF formatado", lista: [vivo("cus_certo", "529.982.247-25")], espera: "cus_certo", chamadas: [L] },
    { rotulo: "lista CERTO sem campo deleted", lista: [{ id: "cus_certo", cpfCnpj: DOC }], espera: "cus_certo", chamadas: [L] },
    { rotulo: "lista CERTO CNPJ formatado", contratante: "11.222.333/0001-81", lista: [vivo("cus_pj", "11.222.333/0001-81")], espera: "cus_pj", chamadas: [L] },
    { rotulo: "lista CERTO CNPJ só dígitos", contratante: "11222333000181", lista: [vivo("cus_pj", "11222333000181")], espera: "cus_pj", chamadas: [L] },
    { rotulo: "lista OUTRO → POST", lista: [vivo("cus_outro", "11144477735")], espera: "cus_novo", chamadas: [L, P] },
    { rotulo: "lista OUTRO formatado → POST", lista: [vivo("cus_outro", "111.444.777-35")], espera: "cus_novo", chamadas: [L, P] },
    { rotulo: "lista APAGADO com id → POST", lista: [{ id: "cus_ap", deleted: true, cpfCnpj: DOC }], espera: "cus_novo", chamadas: [L, P] },
    { rotulo: "lista APAGADO com id e sem documento → POST", lista: [{ id: "cus_ap", deleted: true }], espera: "cus_novo", chamadas: [L, P] },
    { rotulo: "lista OUTRO e APAGADO com id → POST", lista: [vivo("cus_outro", "11144477735"), { id: "cus_ap", deleted: true }], espera: "cus_novo", chamadas: [L, P] },
    { rotulo: "lista vazia com fim claro → POST", lista: [], espera: "cus_novo", chamadas: [L, P] },
    { rotulo: "lista OUTRO antes do CERTO", lista: [vivo("cus_outro", "11144477735"), vivo("cus_certo", DOC)], espera: "cus_certo", chamadas: [L] },
    { rotulo: "lista dois CERTO: o primeiro", lista: [vivo("cus_a", DOC), vivo("cus_b", "529.982.247-25")], espera: "cus_a", chamadas: [L] },
    { rotulo: "lista CERTO repetido com o mesmo id: o mesmo", lista: [vivo("cus_a", DOC), vivo("cus_a", "529.982.247-25")], espera: "cus_a", chamadas: [L] },
    { rotulo: "lista contraditória: o id do CERTO também APAGADO", lista: [{ id: "cus_a", deleted: true }, vivo("cus_a", DOC)], espera: "INCERTO", chamadas: [L] },
    { rotulo: "lista contraditória: o id do CERTO também OUTRO", lista: [vivo("cus_a", DOC), vivo("cus_a", "11144477735")], espera: "INCERTO", chamadas: [L] },
    { rotulo: "lista contraditória: o id do CERTO também SEM_DOCUMENTO", lista: [vivo("cus_a", DOC), vivo("cus_a", "***")], espera: "INCERTO", chamadas: [L] },
    // Astra r18 (b): lista só com {deleted:true} (apagado sem id) = INCERTO sem POST.
    { rotulo: "Astra r18: lista só com {deleted:true}", lista: [{ deleted: true }], espera: "INCERTO", chamadas: [L] },
    { rotulo: "lista OUTRO e apagado sem id", lista: [vivo("cus_outro", "11144477735"), { deleted: true }], espera: "INCERTO", chamadas: [L] },
    { rotulo: "lista CNPJ com pontuação parcial (não legível) e consulta igual", contratante: "11222333000181",
      lista: [vivo("cus_pj", "11222333/0001-81")], individual: { cus_pj: vivo("cus_pj", "11222333/0001-81") }, espera: "INCERTO", chamadas: [L, G("cus_pj")] },
    { rotulo: "lista CNPJ com pontuação parcial, consulta legível", contratante: "11222333000181",
      lista: [vivo("cus_pj", "11.222.333/000181")], individual: { cus_pj: vivo("cus_pj", "11.222.333/0001-81") }, espera: "cus_pj", chamadas: [L, G("cus_pj")] },
    // Astra r18 (a): "***12345678901" para o CPF 12345678901 não é legível: consulta individual; mascarado de novo = INCERTO sem POST.
    { rotulo: "Astra r18: ***12345678901 continua mascarado", contratante: "12345678901",
      lista: [vivo("cus_m", "***12345678901")], individual: { cus_m: vivo("cus_m", "***12345678901") }, espera: "INCERTO", chamadas: [L, G("cus_m")] },
    { rotulo: "Astra r18: ***12345678901 confirmado pela consulta", contratante: "12345678901",
      lista: [vivo("cus_m", "***12345678901")], individual: { cus_m: vivo("cus_m", "12345678901") }, espera: "cus_m", chamadas: [L, G("cus_m")] },
    { rotulo: "lista SEM_DOCUMENTO 6 (acima do teto)", lista: Array.from({ length: 6 }, (_, i) => vivo(`cus_${i}`)), espera: "INCERTO", chamadas: [L] },
    { rotulo: "lista SEM_DOCUMENTO 2, os dois provados OUTRO → POST", lista: [vivo("cus_a"), vivo("cus_b", "***")],
      individual: { cus_a: vivo("cus_a", "11144477735"), cus_b: { id: "cus_b", deleted: true } }, espera: "cus_novo", chamadas: [L, G("cus_a"), G("cus_b"), P] },
    { rotulo: "lista SEM_DOCUMENTO 2, o segundo não esclarece", lista: [vivo("cus_a"), vivo("cus_b")],
      individual: { cus_a: vivo("cus_a", "11144477735"), cus_b: vivo("cus_b") }, espera: "INCERTO", chamadas: [L, G("cus_a"), G("cus_b")] },
  );
  for (const cpfCnpj of [undefined, null, ...ILEGIVEIS]) {
    casos.push({ rotulo: `lista SEM_DOCUMENTO ${JSON.stringify(cpfCnpj)}, consulta igual`, lista: [{ id: "cus_m", deleted: false, cpfCnpj }],
      individual: { cus_m: { id: "cus_m", deleted: false, cpfCnpj } }, espera: "INCERTO", chamadas: [L, G("cus_m")] });
    casos.push({ rotulo: `lista SEM_DOCUMENTO ${JSON.stringify(cpfCnpj)}, consulta CERTO`, lista: [{ id: "cus_m", deleted: false, cpfCnpj }],
      individual: { cus_m: vivo("cus_m", DOC) }, espera: "cus_m", chamadas: [L, G("cus_m")] });
  }
  for (const [nome, item] of MALFORMADOS) {
    casos.push({ rotulo: `lista MALFORMADO ${nome} sozinho`, lista: [item], espera: "INCERTO", chamadas: [L] });
    casos.push({ rotulo: `lista MALFORMADO ${nome} ao lado de OUTRO`, lista: [vivo("cus_outro", "11144477735"), item], espera: "INCERTO", chamadas: [L] });
    // Decisão r19: um CERTO vivo e bem formado basta (reutilizar não cria nada); o malformado ao lado não desmente o item.
    casos.push({ rotulo: `lista MALFORMADO ${nome} ao lado de CERTO`, lista: [item, vivo("cus_certo", DOC)], espera: "cus_certo", chamadas: [L] });
  }
  // ---- origem GET individual (a lista traz um SEM_DOCUMENTO cus_sem) ----
  const consulta = (rotulo: string, resposta: unknown, espera: string, depois: string[] = []) =>
    casos.push({ rotulo: `GET ${rotulo}`, lista: [vivo("cus_sem")], individual: resposta === "404" ? {} : { cus_sem: resposta }, espera, chamadas: [L, G("cus_sem"), ...depois] });
  consulta("CERTO só dígitos", vivo("cus_sem", DOC), "cus_sem");
  consulta("CERTO formatado sem deleted", { id: "cus_sem", cpfCnpj: "529.982.247-25" }, "cus_sem");
  consulta("OUTRO → POST", vivo("cus_sem", "11144477735"), "cus_novo", [P]);
  consulta("APAGADO mesmo id → POST", { id: "cus_sem", deleted: true }, "cus_novo", [P]);
  consulta("APAGADO mesmo id com o documento certo → POST", { id: "cus_sem", deleted: true, cpfCnpj: DOC }, "cus_novo", [P]);
  consulta("SEM_DOCUMENTO ausente", vivo("cus_sem"), "INCERTO");
  consulta("SEM_DOCUMENTO nulo", vivo("cus_sem", null), "INCERTO");
  consulta("SEM_DOCUMENTO ***52998224725", vivo("cus_sem", "***52998224725"), "INCERTO");
  consulta("SEM_DOCUMENTO numérico", vivo("cus_sem", 52998224725), "INCERTO");
  consulta("outro id com o documento certo", vivo("cus_x", DOC), "INCERTO");
  consulta("outro id apagado", { id: "cus_x", deleted: true }, "INCERTO");
  consulta("404", "404", "INCERTO");
  consulta("500", { __status: 500 }, "INCERTO");
  for (const [nome, item] of MALFORMADOS) consulta(`MALFORMADO ${nome}`, item, "INCERTO");
  // ---- origem POST (lista vazia; um POST só, nunca um segundo) ----
  const criacao = (rotulo: string, criado: unknown, espera: string, individual: Record<string, unknown> = {}, depois: string[] = []) =>
    casos.push({ rotulo: `POST ${rotulo}`, lista: [], criado, individual, espera, chamadas: [L, P, ...depois] });
  criacao("CERTO só dígitos", { id: "cus_novo", cpfCnpj: DOC }, "cus_novo");
  criacao("CERTO formatado", { id: "cus_novo", deleted: false, cpfCnpj: "529.982.247-25" }, "cus_novo");
  criacao("SEM_DOCUMENTO, consulta CERTO", { id: "cus_novo" }, "cus_novo", { cus_novo: vivo("cus_novo", DOC) }, [G("cus_novo")]);
  criacao("SEM_DOCUMENTO ***52998224725, consulta CERTO", { id: "cus_novo", cpfCnpj: "***52998224725" }, "cus_novo", { cus_novo: vivo("cus_novo", DOC) }, [G("cus_novo")]);
  criacao("SEM_DOCUMENTO, consulta OUTRO", { id: "cus_novo" }, "INCERTO", { cus_novo: vivo("cus_novo", "11144477735") }, [G("cus_novo")]);
  criacao("SEM_DOCUMENTO, consulta APAGADO", { id: "cus_novo" }, "INCERTO", { cus_novo: { id: "cus_novo", deleted: true } }, [G("cus_novo")]);
  criacao("SEM_DOCUMENTO, consulta SEM_DOCUMENTO", { id: "cus_novo", cpfCnpj: "***" }, "INCERTO", { cus_novo: vivo("cus_novo", "***") }, [G("cus_novo")]);
  criacao("SEM_DOCUMENTO, consulta outro id", { id: "cus_novo" }, "INCERTO", { cus_novo: vivo("cus_x", DOC) }, [G("cus_novo")]);
  criacao("SEM_DOCUMENTO, consulta 404", { id: "cus_novo" }, "INCERTO", {}, [G("cus_novo")]);
  criacao("SEM_DOCUMENTO, consulta deleted 'true'", { id: "cus_novo" }, "INCERTO", { cus_novo: { id: "cus_novo", deleted: "true", cpfCnpj: DOC } }, [G("cus_novo")]);
  criacao("OUTRO", { id: "cus_novo", cpfCnpj: "11144477735" }, "INCERTO");
  criacao("APAGADO", { id: "cus_novo", deleted: true, cpfCnpj: DOC }, "INCERTO");
  for (const [nome, item] of MALFORMADOS) criacao(`MALFORMADO ${nome}`, item, "INCERTO");
  return casos;
}

test("r18 P2 (r19): cliente pelo classificador único — classe × origem (lista, GET, POST); INCERTO nunca chega a POST /customers nem /payments", async () => {
  const casos = casosCliente();
  assert.ok(casos.length > 100, `tabela cobre as classes nas três origens (${casos.length})`);
  for (const caso of casos) await conferirCasoCliente(caso);
});

/** Roda um caso de cliente na ordem da emissão; em INCERTO confere zero POST /payments e nenhum POST /customers indevido. */
async function conferirCasoCliente(caso: CasoCliente) {
  {
    const c = clientes(caso);
    const contratante = caso.contratante ?? "529.982.247-25";
    const docEsperado = contratante.replace(/\D/g, "");
    // A emissão (emissao.ts) chama garantirCliente e só com o id devolvido chama criarCobranca: a mesma ordem aqui.
    const emitir = async () => {
      const cliente = await c.p.garantirCliente({ nome: "Maria", cpfCnpj: contratante });
      await c.p.criarCobranca({ cliente, valorCentavos: 1000, vencimento: "2027-01-10", descricao: "Parcela 1", referencia: "123e4567-e89b-42d3-a456-426614174000" });
      return cliente;
    };
    if (caso.espera === "INCERTO") {
      await assert.rejects(emitir(), classe("INCERTO"), caso.rotulo);
      assert.equal(c.chamadas.includes("POST /payments"), false, `${caso.rotulo}: nenhum POST /payments`);
      // POST /customers só aparece na origem POST (o único, já feito); nas outras origens, nenhum.
      const postsEsperados = caso.chamadas.filter((x) => x === P).length;
      assert.equal(c.chamadas.filter((x) => x === P).length, postsEsperados, `${caso.rotulo}: POST /customers`);
      assert.ok(postsEsperados <= 1);
    } else {
      // Sucesso: o POST /customers (quando há) leva o documento do contratante normalizado.
      const cliente = await c.p.garantirCliente({ nome: "Maria", cpfCnpj: contratante });
      assert.equal(cliente, caso.espera, caso.rotulo);
      if (c.chamadas.includes(P)) assert.equal(c.corpos.at(-1)?.cpfCnpj, docEsperado, `${caso.rotulo}: documento enviado`);
    }
    assert.deepEqual(c.chamadas.filter((x) => x !== "POST /payments"), caso.chamadas, `${caso.rotulo}: chamadas`);
  }
}

/** Página crua da lista de clientes (r20); `extra` sobrescreve offset/limit/totalCount/hasMore. */
const pg = (data: unknown[], extra: Record<string, unknown> = {}) => ({ hasMore: false, data, ...extra });
const OUTRO_X = vivo("cus_x", "11144477735");

function casosR20(): CasoCliente[] {
  return [
    // ---- os 5 achados do Astra r19, como descritos ----
    { rotulo: "Astra r19 nº 2: CERTO e o mesmo id com CPF diferente e deleted 'false'", lista: [vivo("cus_x", DOC), { id: "cus_x", deleted: "false", cpfCnpj: "11144477735" }], espera: "INCERTO", chamadas: [L] },
    { rotulo: "Astra r19 nº 3a: cus_x OUTRO e cus_x SEM_DOCUMENTO, GET CERTO", lista: [OUTRO_X, vivo("cus_x")], individual: { cus_x: vivo("cus_x", DOC) }, espera: "INCERTO", chamadas: [L] },
    { rotulo: "Astra r19 nº 3b: cus_x OUTRO e o POST devolve cus_x CERTO", lista: [OUTRO_X], criado: vivo("cus_x", DOC), espera: "INCERTO", chamadas: [L, P] },
    { rotulo: "Astra r19 nº 4a: 1 de totalCount 3, página final vazia sem totalCount", lista: [],
      paginas: [pg([OUTRO_X], { hasMore: true, totalCount: 3 }), pg([])], espera: "INCERTO", chamadas: [L, L] },
    { rotulo: "Astra r19 nº 4b: offset 0 respondido com offset 100 e lista vazia", lista: [],
      paginas: [{ offset: 100, limit: 100, data: [], hasMore: false }], espera: "INCERTO", chamadas: [L] },
    { rotulo: "Astra r19 nº 5: o mesmo id OUTRO nas duas páginas (totalCount 2)", lista: [],
      paginas: [pg([OUTRO_X], { hasMore: true, totalCount: 2 }), pg([OUTRO_X], { totalCount: 2 })], espera: "INCERTO", chamadas: [L, L] },
    // ---- variações da régua de página ----
    { rotulo: "offset divergente na página 2", lista: [], paginas: [pg([OUTRO_X], { hasMore: true, offset: 0, limit: 100 }), pg([vivo("cus_y", "11144477735")], { offset: 5, limit: 100 })], espera: "INCERTO", chamadas: [L, L] },
    { rotulo: "limit divergente", lista: [], paginas: [pg([OUTRO_X], { offset: 0, limit: 10 })], espera: "INCERTO", chamadas: [L] },
    { rotulo: "offset em texto", lista: [], paginas: [pg([], { offset: "0" })], espera: "INCERTO", chamadas: [L] },
    { rotulo: "offset decimal", lista: [], paginas: [pg([], { offset: 0.5 })], espera: "INCERTO", chamadas: [L] },
    { rotulo: "totalCount mudando (3 → 2)", lista: [], paginas: [pg([OUTRO_X], { hasMore: true, totalCount: 3 }), pg([vivo("cus_y", "11144477735")], { totalCount: 2 })], espera: "INCERTO", chamadas: [L, L] },
    { rotulo: "totalCount negativo", lista: [], paginas: [pg([], { totalCount: -1 })], espera: "INCERTO", chamadas: [L] },
    { rotulo: "acumulado passa do totalCount", lista: [], paginas: [pg([OUTRO_X, vivo("cus_y", "11144477735")], { hasMore: true, totalCount: 1 })], espera: "INCERTO", chamadas: [L] },
    { rotulo: "hasMore=false com acumulado menor que totalCount", lista: [], paginas: [pg([OUTRO_X], { totalCount: 2 })], espera: "INCERTO", chamadas: [L] },
    { rotulo: "hasMore=true com página vazia", lista: [], paginas: [pg([], { hasMore: true })], espera: "INCERTO", chamadas: [L] },
    { rotulo: "hasMore=true com total já alcançado", lista: [], paginas: [pg([OUTRO_X], { hasMore: true, totalCount: 1 })], espera: "INCERTO", chamadas: [L] },
    { rotulo: "hasMore em texto", lista: [], paginas: [pg([], { hasMore: "false" })], espera: "INCERTO", chamadas: [L] },
    { rotulo: "hasMore ausente", lista: [], paginas: [{ data: [] }], espera: "INCERTO", chamadas: [L] },
    { rotulo: "página maior que o limit (101 itens)", lista: [], paginas: [pg(Array.from({ length: 101 }, (_, i) => vivo(`cus_${i}`, "11144477735")))], espera: "INCERTO", chamadas: [L] },
    { rotulo: "página com CERTO e offset divergente: não reutiliza", lista: [], paginas: [pg([vivo("cus_certo", DOC)], { offset: 100 })], espera: "INCERTO", chamadas: [L] },
    { rotulo: "página com CERTO e limit divergente: não reutiliza", lista: [], paginas: [pg([vivo("cus_certo", DOC)], { limit: 10 })], espera: "INCERTO", chamadas: [L] },
    // ---- id repetido ----
    { rotulo: "id repetido na mesma página (OUTRO e APAGADO)", lista: [OUTRO_X, { id: "cus_x", deleted: true }], espera: "INCERTO", chamadas: [L] },
    { rotulo: "id repetido na mesma página (OUTRO duas vezes)", lista: [OUTRO_X, OUTRO_X], espera: "INCERTO", chamadas: [L] },
    { rotulo: "id repetido na mesma página (SEM_DOCUMENTO duas vezes)", lista: [vivo("cus_x"), vivo("cus_x")], individual: { cus_x: vivo("cus_x", DOC) }, espera: "INCERTO", chamadas: [L] },
    { rotulo: "id OUTRO e o mesmo id malformado (deleted 'false'), sem CERTO", lista: [OUTRO_X, { id: "cus_x", deleted: "false" }], espera: "INCERTO", chamadas: [L] },
    // ---- memória com GET e POST ----
    { rotulo: "GET de SEM_DOCUMENTO dá OUTRO; o POST devolve esse mesmo id CERTO", lista: [vivo("cus_x")], individual: { cus_x: OUTRO_X }, criado: vivo("cus_x", DOC), espera: "INCERTO", chamadas: [L, G("cus_x"), P] },
    { rotulo: "lista APAGADO cus_x; o POST devolve cus_x CERTO", lista: [{ id: "cus_x", deleted: true }], criado: vivo("cus_x", DOC), espera: "INCERTO", chamadas: [L, P] },
    { rotulo: "lista OUTRO cus_x; o POST devolve cus_x sem documento e o GET diz CERTO", lista: [OUTRO_X], criado: vivo("cus_x"), individual: { cus_x: vivo("cus_x", DOC) }, espera: "INCERTO", chamadas: [L, P, G("cus_x")] },
    { rotulo: "lista OUTRO cus_x; o POST devolve outro id CERTO", lista: [OUTRO_X], criado: vivo("cus_novo", DOC), espera: "cus_novo", chamadas: [L, P] },
    { rotulo: "malformado de OUTRO id ao lado do CERTO: reutiliza", lista: [{ id: "cus_y", deleted: "false", cpfCnpj: "11144477735" }, vivo("cus_x", DOC)], espera: "cus_x", chamadas: [L] },
    { rotulo: "CERTO repetido (mesmo id, mesmo documento): reutiliza", lista: [vivo("cus_x", DOC), vivo("cus_x", "529.982.247-25")], espera: "cus_x", chamadas: [L] },
    // ---- caminho bom com a régua ----
    { rotulo: "duas páginas coerentes com offset, limit e totalCount: POST", lista: [],
      paginas: [pg([OUTRO_X], { hasMore: true, offset: 0, limit: 100, totalCount: 2 }), pg([vivo("cus_y", "11144477735")], { offset: 1, limit: 100, totalCount: 2 })], espera: "cus_novo", chamadas: [L, L, P] },
    { rotulo: "página sem offset, limit e totalCount, hasMore=false: POST", lista: [], paginas: [{ hasMore: false, data: [OUTRO_X] }], espera: "cus_novo", chamadas: [L, P] },
    { rotulo: "CERTO na página 2 coerente", lista: [],
      paginas: [pg([OUTRO_X], { hasMore: true, offset: 0, limit: 100, totalCount: 2 }), pg([vivo("cus_certo", DOC)], { offset: 1, limit: 100, totalCount: 2 })], espera: "cus_certo", chamadas: [L, L] },
  ];
}

test("r19 (r20): régua única de página e memória por tentativa na busca de cliente — os 5 achados do Astra e variações", async () => {
  for (const caso of casosR20()) await conferirCasoCliente(caso);
});

test("r19 (r20): a régua de página direto — offset/limit pedidos, total coerente, fim só com o acumulado batendo", () => {
  const lido = (o: unknown) => lerJsonPix(JSON.stringify(o));
  const regua = criarReguaDePaginas();
  assert.deepEqual(regua.pagina(lido({ hasMore: true, offset: 0, limit: 2, totalCount: 3, data: [1, 2] }), 0, 2).fim, false);
  assert.equal(regua.offset, 2);
  assert.deepEqual(regua.pagina(lido({ hasMore: false, data: [3] }), 2, 2).fim, true, "total da página 1 vale na final que o omite");
  const r2 = criarReguaDePaginas();
  r2.pagina(lido({ hasMore: true, totalCount: 3, data: [1] }), 0, 2);
  assert.throws(() => r2.pagina(lido({ hasMore: false, data: [] }), 1, 2), classe("INCERTO"), "Astra nº 4a");
  assert.throws(() => criarReguaDePaginas().pagina(lido({ hasMore: false, data: [] }), 5, 2), classe("INCERTO"), "offset pedido fora da sequência");
  assert.throws(() => criarReguaDePaginas().pagina(lido({ hasMore: false, data: [1, 2, 3] }), 0, 2), classe("INCERTO"), "página maior que o limit");
  assert.throws(() => criarReguaDePaginas({ exigeTotal: true }).pagina(lido({ hasMore: false, data: [] }), 0, 2), classe("INCERTO"), "exigeTotal");
  assert.equal(criarReguaDePaginas().pagina(lido({ hasMore: false, data: [] }), 0, 2).fim, true, "lista vazia com fim claro");
});

test("r19 (r20): busca pela referência (G3) e devoluções usam a mesma régua — offset ou limit divergente nunca prova", async () => {
  const REF = "123e4567-e89b-42d3-a456-426614174000";
  const cobranca = { id: "pay_1", status: "RECEIVED", billingType: "PIX", value: 100, netValue: 98.5, externalReference: REF, dueDate: "2027-01-01", paymentDate: "2027-01-02", deleted: false };
  const com = (corpo: unknown) => {
    const fetch: FetchPix = async () => new Response(JSON.stringify(corpo), { status: 200, headers: JSON_CT });
    return criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch, env: ENV });
  };
  // Busca pela referência: caminho bom e divergências.
  assert.equal((await com({ hasMore: false, totalCount: 1, offset: 0, limit: 100, data: [cobranca] }).buscarPorReferencia(REF)).length, 1);
  assert.deepEqual(await com({ hasMore: false, totalCount: 0, offset: 0, limit: 100, data: [] }).buscarPorReferencia(REF), [], "zero só com a página provada");
  for (const [rotulo, corpo] of [
    ["offset divergente vazio", { hasMore: false, totalCount: 0, offset: 100, limit: 100, data: [] }],
    ["offset divergente com item", { hasMore: false, totalCount: 1, offset: 100, limit: 100, data: [cobranca] }],
    ["limit divergente", { hasMore: false, totalCount: 0, offset: 0, limit: 10, data: [] }],
    ["sem totalCount (exigido)", { hasMore: false, offset: 0, limit: 100, data: [] }],
  ] as Array<[string, unknown]>) await assert.rejects(com(corpo).buscarPorReferencia(REF), classe("INCERTO"), rotulo);
  // Devoluções: zero só com a página provada; contagem positiva segue tolerante.
  assert.equal(await com({ hasMore: false, totalCount: 0, offset: 0, limit: 100, data: [] }).devolucoes("pay_1"), 0);
  assert.equal(await com({ hasMore: false, data: [] }).devolucoes("pay_1"), 0, "sem offset/limit/total: hasMore=false decide");
  for (const [rotulo, corpo] of [
    ["Astra r19 nº 1", { offset: 100, limit: 100, data: [], hasMore: false }],
    ["limit divergente", { offset: 0, limit: 10, data: [], hasMore: false }],
    ["offset em texto", { offset: "0", data: [], hasMore: false }],
    ["hasMore em texto", { data: [], hasMore: "false" }],
    ["hasMore=true vazio", { data: [], hasMore: true }],
  ] as Array<[string, unknown]>) await assert.rejects(com(corpo).devolucoes("pay_1"), classe("INCERTO"), rotulo);
  assert.equal(await com({ offset: 100, limit: 100, data: [{ id: "r1" }], hasMore: false }).devolucoes("pay_1"), 1, "devolução vista conta, mesmo com página divergente");
});

test("r19 P1 (r20, G3): no nível da decisão do clique, a página de devoluções divergente nunca dá PRONTO", async () => {
  const REF = "123e4567-e89b-42d3-a456-426614174000";
  const sim = criarSimuladorAsaas({ hoje: () => "2027-01-10" });
  let devolucoesFalsas: unknown = null;
  const fetch: FetchPix = async (url, init) =>
    devolucoesFalsas !== null && new URL(url).pathname.endsWith("/refunds") ? new Response(JSON.stringify(devolucoesFalsas), { status: 200, headers: JSON_CT }) : sim.fetch(url, init);
  const p = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch, env: ENV });
  const cliente = await p.garantirCliente({ nome: "Maria", cpfCnpj: DOC });
  const c = await p.criarCobranca({ cliente, valorCentavos: 10000, vencimento: "2027-01-10", descricao: "Parcela 1", referencia: REF });
  sim.pagar("cred", c.id);
  const linha = { id: REF, empresa_id: "e", conexao_id: "x", pagamento_id: "pg", parcela_id: "pa", valor_centavos: "10000", vencimento: "2027-01-10",
    id_externo: c.id, copia_e_cola: "qr", estado: "ATIVA", motivo_cancelamento: null, recebimento_id: null, criado_em: "2027-01-01T00:00:00.000Z",
    parcela_vencimento: "2027-01-10", expira_em: null, acordada_em: null, sem_conclusao_desde: null, avisos_ligados: "0" };
  const agora = new Date("2027-01-11T12:00:00Z");
  // conciliacao.ts usa imports sem extensão (estilo Next): carregado transpilado em CommonJS, como na suíte Postgres.
  const { default: ts } = await import("typescript");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const exigir = createRequire(import.meta.url);
  const extensoes = exigir.extensions as unknown as Record<string, (m: { _compile(code: string, filename: string): void }, f: string) => void>;
  extensoes[".ts"] = (m, f) => m._compile(ts.transpileModule(readFileSync(f, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: f,
  }).outputText.replace(/require\("@\/([^"\n]+)"\)/g, (_t, c: string) => `require(${JSON.stringify(resolve(root, c))})`), f);
  const { observada, observar } = exigir(resolve(root, "lib/pagamentos/pix/parcela/conciliacao.ts")) as typeof import("./conciliacao.ts");
  const decisao = async () => decidir(observada(linha), await observar(p, linha), agora).acao;
  assert.equal(await decisao(), "PRONTO", "controle: sem divergência, as duas leituras iguais e zero devolução provada dão PRONTO");
  for (const corpo of [
    { offset: 100, limit: 100, data: [], hasMore: false },
    { offset: 0, limit: 10, data: [], hasMore: false },
    { offset: 0, limit: 100, data: [], hasMore: false, totalCount: 1 },
    { data: [], hasMore: true },
    { data: [] },
  ]) {
    devolucoesFalsas = corpo;
    assert.notEqual(await decisao(), "PRONTO", JSON.stringify(corpo));
  }
});

test("r20 P1 (r21, G3): devolução mostrada pela própria cobrança (GET pelo id ou item da busca) nunca deixa o clique dar PRONTO", async () => {
  const REF = "123e4567-e89b-42d3-a456-426614174000";
  const sim = criarSimuladorAsaas({ hoje: () => "2027-01-10" });
  // refunds a pôr no GET pelo id e em cada item da busca pela referência (undefined = não mexe na resposta do simulador).
  let noGet: unknown = undefined;
  let naBusca: unknown = undefined;
  const fetch: FetchPix = async (url, init) => {
    const resposta = await sim.fetch(url, init);
    const u = new URL(url);
    const metodo = String(init?.method ?? "GET");
    if (metodo !== "GET" || u.pathname.endsWith("/refunds")) return resposta;
    const doGet = /\/payments\/[^/]+$/.test(u.pathname) && noGet !== undefined;
    const daBusca = /\/payments$/.test(u.pathname) && u.searchParams.has("externalReference") && naBusca !== undefined;
    if (!doGet && !daBusca) return resposta;
    const j = await resposta.json() as Record<string, unknown> & { data?: Record<string, unknown>[] };
    const corpo = doGet ? { ...j, refunds: noGet } : { ...j, data: (j.data ?? []).map((x) => ({ ...x, refunds: naBusca })) };
    return new Response(JSON.stringify(corpo), { status: resposta.status, headers: JSON_CT });
  };
  const p = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch, env: ENV });
  const cliente = await p.garantirCliente({ nome: "Maria", cpfCnpj: DOC });
  const c = await p.criarCobranca({ cliente, valorCentavos: 10000, vencimento: "2027-01-10", descricao: "Parcela 1", referencia: REF });
  sim.pagar("cred", c.id);
  const linha = { id: REF, empresa_id: "e", conexao_id: "x", pagamento_id: "pg", parcela_id: "pa", valor_centavos: "10000", vencimento: "2027-01-10",
    id_externo: c.id, copia_e_cola: "qr", estado: "ATIVA", motivo_cancelamento: null, recebimento_id: null, criado_em: "2027-01-01T00:00:00.000Z",
    parcela_vencimento: "2027-01-10", expira_em: null, acordada_em: null, sem_conclusao_desde: null, avisos_ligados: "0" };
  const agora = new Date("2027-01-11T12:00:00Z");
  const { default: ts } = await import("typescript");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const exigir = createRequire(import.meta.url);
  const extensoes = exigir.extensions as unknown as Record<string, (m: { _compile(code: string, filename: string): void }, f: string) => void>;
  extensoes[".ts"] = (m, f) => m._compile(ts.transpileModule(readFileSync(f, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: f,
  }).outputText.replace(/require\("@\/([^"\n]+)"\)/g, (_t, cam: string) => `require(${JSON.stringify(resolve(root, cam))})`), f);
  const { observada, observar } = exigir(resolve(root, "lib/pagamentos/pix/parcela/conciliacao.ts")) as typeof import("./conciliacao.ts");
  const decisao = async () => decidir(observada(linha), await observar(p, linha), agora);
  const DEV = [{ id: "ref_1", status: "DONE", value: 10 }];
  const casos: Array<{ rotulo: string; get: unknown; busca: unknown; espera: string }> = [
    { rotulo: "controle: sem refunds", get: undefined, busca: undefined, espera: "PRONTO" },
    { rotulo: "refunds null nas duas", get: null, busca: null, espera: "PRONTO" },
    { rotulo: "refunds [] nas duas", get: [], busca: [], espera: "PRONTO" },
    { rotulo: "Astra r20 nº 1: devolução só no GET, busca com []", get: DEV, busca: [], espera: "CONFERIR" },
    { rotulo: "devolução só no GET, busca sem o campo", get: DEV, busca: undefined, espera: "CONFERIR" },
    { rotulo: "devolução só no item da busca", get: [], busca: DEV, espera: "CONFERIR" },
    { rotulo: "devolução nas duas", get: DEV, busca: DEV, espera: "CONFERIR" },
    { rotulo: "item de devolução ilegível ainda conta como vista", get: ["?"], busca: [], espera: "CONFERIR" },
    { rotulo: "refunds malformado no GET (objeto)", get: {}, busca: [], espera: "INCONCLUSIVO" },
    { rotulo: "refunds malformado na busca (texto)", get: [], busca: "DONE", espera: "INCONCLUSIVO" },
    { rotulo: "refunds malformado no GET (número)", get: 1, busca: undefined, espera: "INCONCLUSIVO" },
    { rotulo: "malformado numa e devolução na outra: CONFERIR", get: false, busca: DEV, espera: "CONFERIR" },
  ];
  for (const caso of casos) {
    noGet = caso.get;
    naBusca = caso.busca;
    const d = await decisao();
    assert.equal(d.acao, caso.espera, caso.rotulo);
    if (d.acao === "CONFERIR") assert.ok(d.evidencias.some((e) => e.endsWith(":DEVOLUCAO_NA_COBRANCA") || e.includes(":DEVOLUCAO_NA_COBRANCA:")), `${caso.rotulo}: evidência`);
  }
  // Só em /refunds (já coberto pela r9; confirmado aqui): devolução parcial mantém RECEIVED e leva a CONFERIR.
  noGet = undefined; naBusca = undefined;
  sim.estornar("cred", c.id, 10);
  const d = await decisao();
  assert.equal(d.acao, "CONFERIR", "só em /refunds");
  assert.ok(d.acao === "CONFERIR" && d.evidencias.some((e) => e.includes(":DEVOLUCAO_1")));
});

test("r21 P1 (r22, G3): GET, item da busca ou os dois declarando outro recurso (object) ou outro customer/invoiceNumber nunca deixam o clique dar PRONTO", async () => {
  const REF = "123e4567-e89b-42d3-a456-426614174001";
  const sim = criarSimuladorAsaas({ hoje: () => "2027-01-10" });
  // Muda o corpo do GET pelo id e/ou do item da busca pela referência: { chave: valor } (undefined = apaga a chave).
  let noGet: Record<string, unknown> | null = null;
  let naBusca: Record<string, unknown> | null = null;
  const aplicar = (x: Record<string, unknown>, m: Record<string, unknown>) => {
    const r = { ...x };
    for (const [k, v] of Object.entries(m)) { if (v === undefined) delete r[k]; else r[k] = v; }
    return r;
  };
  const fetch: FetchPix = async (url, init) => {
    const resposta = await sim.fetch(url, init);
    const u = new URL(url);
    if (String(init?.method ?? "GET") !== "GET" || u.pathname.endsWith("/refunds")) return resposta;
    const doGet = /\/payments\/[^/]+$/.test(u.pathname) && noGet;
    const daBusca = /\/payments$/.test(u.pathname) && u.searchParams.has("externalReference") && naBusca;
    if (!doGet && !daBusca) return resposta;
    const j = await resposta.json() as Record<string, unknown> & { data?: Record<string, unknown>[] };
    const corpo = doGet ? aplicar(j, noGet!) : { ...j, data: (j.data ?? []).map((x) => aplicar(x, naBusca!)) };
    return new Response(JSON.stringify(corpo), { status: resposta.status, headers: JSON_CT });
  };
  const p = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch, env: ENV });
  const cliente = await p.garantirCliente({ nome: "Maria", cpfCnpj: DOC });
  const c = await p.criarCobranca({ cliente, valorCentavos: 10000, vencimento: "2027-01-10", descricao: "Parcela 1", referencia: REF });
  sim.pagar("cred", c.id);
  const linha = { id: REF, empresa_id: "e", conexao_id: "x", pagamento_id: "pg", parcela_id: "pa", valor_centavos: "10000", vencimento: "2027-01-10",
    id_externo: c.id, copia_e_cola: "qr", estado: "ATIVA", motivo_cancelamento: null, recebimento_id: null, criado_em: "2027-01-01T00:00:00.000Z",
    parcela_vencimento: "2027-01-10", expira_em: null, acordada_em: null, sem_conclusao_desde: null, avisos_ligados: "0" };
  const agora = new Date("2027-01-11T12:00:00Z");
  const { default: ts } = await import("typescript");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const exigir = createRequire(import.meta.url);
  const extensoes = exigir.extensions as unknown as Record<string, (m: { _compile(code: string, filename: string): void }, f: string) => void>;
  extensoes[".ts"] = (m, f) => m._compile(ts.transpileModule(readFileSync(f, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: f,
  }).outputText.replace(/require\("@\/([^"\n]+)"\)/g, (_t, cam: string) => `require(${JSON.stringify(resolve(root, cam))})`), f);
  const { observada, observar } = exigir(resolve(root, "lib/pagamentos/pix/parcela/conciliacao.ts")) as typeof import("./conciliacao.ts");
  const casos: Array<{ rotulo: string; get: Record<string, unknown> | null; busca: Record<string, unknown> | null; espera: string }> = [
    { rotulo: "controle: object \"payment\" nas duas (o simulador)", get: null, busca: null, espera: "PRONTO" },
    { rotulo: "controle: object ausente nas duas", get: { object: undefined }, busca: { object: undefined }, espera: "PRONTO" },
    { rotulo: "controle: ausente numa, \"payment\" na outra", get: { object: undefined }, busca: null, espera: "PRONTO" },
    { rotulo: "Astra r21 nº 1: GET customer, busca payment", get: { object: "customer" }, busca: null, espera: "INCONCLUSIVO" },
    { rotulo: "GET payment, busca customer", get: null, busca: { object: "customer" }, espera: "INCONCLUSIVO" },
    { rotulo: "os dois customer", get: { object: "customer" }, busca: { object: "customer" }, espera: "INCONCLUSIVO" },
    { rotulo: "object número no GET", get: { object: 1 }, busca: null, espera: "INCONCLUSIVO" },
    { rotulo: "object null na busca", get: null, busca: { object: null }, espera: "INCONCLUSIVO" },
    { rotulo: "object \"Payment\" (caixa) no GET", get: { object: "Payment" }, busca: null, espera: "INCONCLUSIVO" },
    { rotulo: "customer diferente no GET", get: { customer: "cus_outro" }, busca: null, espera: "CONFERIR" },
    { rotulo: "customer ausente só na busca", get: null, busca: { customer: undefined }, espera: "CONFERIR" },
    // r23 (releitura do PRONTO): presente e fora do formato nunca sustenta concordância; antes os dois marcadores "batiam".
    { rotulo: "customer ilegível nas duas (igual): não prova", get: { customer: 7 }, busca: { customer: 7 }, espera: "INCONCLUSIVO" },
    { rotulo: "invoiceNumber ilegível nas duas: não prova", get: { invoiceNumber: "a b" }, busca: { invoiceNumber: "a b" }, espera: "INCONCLUSIVO" },
    { rotulo: "invoiceNumber só no GET", get: { invoiceNumber: "000123" }, busca: null, espera: "CONFERIR" },
    { rotulo: "invoiceNumber diferente", get: { invoiceNumber: "000123" }, busca: { invoiceNumber: "000124" }, espera: "CONFERIR" },
    { rotulo: "invoiceNumber igual nas duas", get: { invoiceNumber: "000123" }, busca: { invoiceNumber: "000123" }, espera: "PRONTO" },
  ];
  for (const caso of casos) {
    noGet = caso.get;
    naBusca = caso.busca;
    const d = decidir(observada(linha), await observar(p, linha), agora);
    assert.equal(d.acao, caso.espera, caso.rotulo);
    if (d.acao === "CONFERIR") assert.ok(d.evidencias.includes(`${c.id}:DIVERGENTE`), `${caso.rotulo}: divergente`);
  }
});

// ================================================================== r22 (rodada r23): envelope estrito
/** Resposta montada: status, cabeçalhos e corpo em texto; `redirecionada` marca a resposta como seguida de redirecionamento. */
function resposta(status: number, corpo: string | null, cabecalhos: Record<string, string> | Array<[string, string]> = { ...JSON_CT }, redirecionada = false) {
  const r = new Response(corpo, { status, headers: cabecalhos });
  if (redirecionada) Object.defineProperty(r, "redirected", { value: true });
  return r;
}

test("r22 P1 (r23, G3): transporte estrito — só 200 com JSON objeto é prova, em GET (INCERTO) e em POST (INCERTO, nunca NAO_ENVIADO)", async () => {
  let proxima: () => Response = () => resposta(404, null);
  const p = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch: async () => proxima(), env: ENV });
  const pagamento = JSON.stringify(cobrancaCrua("pay_1"));
  const criada = JSON.stringify({ id: "pay_2", status: "PENDING", billingType: "PIX", value: 1, externalReference: "minha", dueDate: "2027-02-01", deleted: false });
  const criar = () => p.criarCobranca({ cliente: "cus_1", valorCentavos: 100, vencimento: "2027-02-01", descricao: "x", referencia: "minha" });
  // Controles: 200 com JSON (com ou sem charset) passa nos dois métodos.
  for (const tipo of ["application/json", "application/json; charset=utf-8", "Application/JSON;charset=UTF-8"]) {
    proxima = () => resposta(200, pagamento, { "content-type": tipo });
    assert.equal((await p.consultar("pay_1")).id, "pay_1", tipo);
    proxima = () => resposta(200, criada, { "content-type": tipo });
    assert.equal((await criar()).id, "pay_2", tipo);
  }
  const ruins: Array<[string, () => Response, () => Response]> = [
    ["206 com corpo bom", () => resposta(206, pagamento), () => resposta(206, criada)],
    ["200 com Content-Range", () => resposta(200, pagamento, { ...JSON_CT, "content-range": "bytes 0-10/100" }), () => resposta(200, criada, { ...JSON_CT, "content-range": "items 0-0/1" })],
    ["204 sem corpo", () => resposta(204, null), () => resposta(204, null)],
    ["201", () => resposta(201, pagamento), () => resposta(201, criada)],
    ["202", () => resposta(202, pagamento), () => resposta(202, criada)],
    ["203", () => resposta(203, pagamento), () => resposta(203, criada)],
    ["Content-Type text/plain", () => resposta(200, pagamento, { "content-type": "text/plain" }), () => resposta(200, criada, { "content-type": "text/plain" })],
    ["Content-Type ausente", () => resposta(200, pagamento, {}), () => resposta(200, criada, {})],
    ["Content-Type parecido", () => resposta(200, pagamento, { "content-type": "application/jsonx" }), () => resposta(200, criada, { "content-type": "application/json-seq" })],
    ["redirecionada", () => resposta(200, pagamento, JSON_CT, true), () => resposta(200, criada, JSON_CT, true)],
    ["corpo lista", () => resposta(200, "[" + pagamento + "]"), () => resposta(200, "[" + criada + "]")],
    ["corpo null", () => resposta(200, "null"), () => resposta(200, "null")],
    ["corpo número", () => resposta(200, "1"), () => resposta(200, "1")],
    ["corpo texto", () => resposta(200, "\"ok\""), () => resposta(200, "\"ok\"")],
    ["corpo vazio", () => resposta(200, ""), () => resposta(200, "")],
  ];
  for (const [rotulo, noGet, noPost] of ruins) {
    proxima = noGet;
    await assert.rejects(p.consultar("pay_1"), classe("INCERTO"), "GET " + rotulo);
    proxima = noPost;
    await assert.rejects(criar(), classe("INCERTO"), "POST " + rotulo);
  }
  // POST /customers com 201: INCERTO (pode ter criado), nunca um segundo POST nem NAO_ENVIADO.
  let posts = 0;
  const q = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", env: ENV, fetch: async (_url, init) => {
    if (String(init.method) === "POST") { posts += 1; return resposta(201, JSON.stringify({ id: "cus_9", cpfCnpj: DOC })); }
    return resposta(200, JSON.stringify({ object: "list", hasMore: false, totalCount: 0, offset: 0, limit: 100, data: [] }));
  } });
  await assert.rejects(q.garantirCliente({ nome: "Maria", cpfCnpj: DOC }), classe("INCERTO"));
  assert.equal(posts, 1);
  // Listas: 206 ou Content-Range na página nunca provam fim nem zero.
  proxima = () => resposta(206, JSON.stringify({ object: "list", hasMore: false, totalCount: 0, offset: 0, limit: 100, data: [] }));
  await assert.rejects(p.devolucoes("pay_1"), classe("INCERTO"), "206 em /refunds");
  await assert.rejects(p.buscarPorReferencia("123e4567-e89b-42d3-a456-426614174000"), classe("INCERTO"), "206 na busca");
  proxima = () => resposta(200, JSON.stringify({ object: "list", hasMore: false, totalCount: 0, offset: 0, limit: 100, data: [] }), { ...JSON_CT, "content-range": "items 0-0/0" });
  await assert.rejects(p.devolucoes("pay_1"), classe("INCERTO"), "Content-Range em /refunds");
  // Erros de status seguem como antes (404 = NAO_ENCONTRADA; 4xx = RECUSADO; 5xx = INCERTO).
  proxima = () => resposta(404, "{}");
  await assert.rejects(p.consultar("pay_1"), classe("NAO_ENCONTRADA"));
  proxima = () => resposta(400, "{}");
  await assert.rejects(criar(), classe("RECUSADO"));
  proxima = () => resposta(503, "{}");
  await assert.rejects(criar(), classe("INCERTO"));
});

test("r22 P1 (r23, G3): régua exige object \"list\" no envelope quando presente — clientes, busca pela referência e /refunds", async () => {
  const lido = (o: unknown) => lerJsonPix(JSON.stringify(o));
  const pag = (extra: Record<string, unknown>) => ({ hasMore: false, totalCount: 0, offset: 0, limit: 100, data: [], ...extra });
  assert.equal(criarReguaDePaginas().pagina(lido(pag({ object: "list" })), 0, 100).fim, true, "list");
  assert.equal(criarReguaDePaginas().pagina(lido(pag({})), 0, 100).fim, true, "ausente aceito");
  const RUINS = ["customer", "payment", "List", "", 1, null, true, {}, []];
  for (const v of RUINS) assert.throws(() => criarReguaDePaginas().pagina(lido(pag({ object: v })), 0, 100), classe("INCERTO"), JSON.stringify(v));
  const REF = "123e4567-e89b-42d3-a456-426614174000";
  const item = cobrancaCrua("pay_1", { status: "RECEIVED", value: 100, netValue: 98.5, paymentDate: "2027-01-02" });
  const com = (corpo: unknown) => criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", env: ENV, fetch: async () => resposta(200, JSON.stringify(corpo)) });
  for (const v of RUINS) {
    // Busca: o item já visto fica como evidência (parciais), mas a busca não conclui.
    await assert.rejects(com(pag({ object: v, totalCount: 1, data: [item] })).buscarPorReferencia(REF),
      (e: unknown) => classe("INCERTO")(e) && (e as ProvedorPixError).parciais.length === 1, "busca " + JSON.stringify(v));
    await assert.rejects(com(pag({ object: v })).buscarPorReferencia(REF), classe("INCERTO"), "busca vazia " + JSON.stringify(v));
    // /refunds: zero nunca com o envelope errado; contagem positiva segue segurando.
    await assert.rejects(com(pag({ object: v })).devolucoes("pay_1"), classe("INCERTO"), "refunds " + JSON.stringify(v));
    assert.equal(await com(pag({ object: v, totalCount: 1, data: [{ id: "r1" }] })).devolucoes("pay_1"), 1, "refunds positivo " + JSON.stringify(v));
    // Clientes: envelope errado = INCERTO antes de qualquer POST.
    let posts = 0;
    const q = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", env: ENV, fetch: async (_u, init) => {
      if (String(init.method) === "POST") posts += 1;
      return resposta(200, JSON.stringify(pag({ object: v })));
    } });
    await assert.rejects(q.garantirCliente({ nome: "Maria", cpfCnpj: DOC }), classe("INCERTO"), "clientes " + JSON.stringify(v));
    assert.equal(posts, 0, "clientes " + JSON.stringify(v) + ": nenhum POST");
  }
  // Controles: "list" e ausente.
  assert.equal((await com(pag({ object: "list", totalCount: 1, data: [item] })).buscarPorReferencia(REF)).length, 1);
  assert.equal(await com(pag({ object: "list" })).devolucoes("pay_1"), 0);
  assert.equal(await com(pag({})).devolucoes("pay_1"), 0);
});

/** /refunds de cobrança sem devolução, literal do sandbox do Asaas em 19/12/2026 (data null, não lista vazia). */
const REFUNDS_SANDBOX = '{"object":"list","hasMore":false,"totalCount":0,"limit":100,"offset":0,"data":null}';
/** Variações do formato acima que nunca provam zero (cada uma muda um campo; corpos em texto para cobrir o literal). */
const VARIACOES_DATA_NULA: Array<[string, string]> = [
  ["object ausente", '{"hasMore":false,"totalCount":0,"limit":100,"offset":0,"data":null}'],
  ["object null", '{"object":null,"hasMore":false,"totalCount":0,"limit":100,"offset":0,"data":null}'],
  ["object customer", '{"object":"customer","hasMore":false,"totalCount":0,"limit":100,"offset":0,"data":null}'],
  ["object LIST", '{"object":"LIST","hasMore":false,"totalCount":0,"limit":100,"offset":0,"data":null}'],
  ["hasMore true", '{"object":"list","hasMore":true,"totalCount":0,"limit":100,"offset":0,"data":null}'],
  ["hasMore ausente", '{"object":"list","totalCount":0,"limit":100,"offset":0,"data":null}'],
  ["hasMore null", '{"object":"list","hasMore":null,"totalCount":0,"limit":100,"offset":0,"data":null}'],
  ["hasMore texto", '{"object":"list","hasMore":"false","totalCount":0,"limit":100,"offset":0,"data":null}'],
  ["totalCount ausente", '{"object":"list","hasMore":false,"limit":100,"offset":0,"data":null}'],
  ["totalCount null", '{"object":"list","hasMore":false,"totalCount":null,"limit":100,"offset":0,"data":null}'],
  ["totalCount 1", '{"object":"list","hasMore":false,"totalCount":1,"limit":100,"offset":0,"data":null}'],
  ["totalCount texto", '{"object":"list","hasMore":false,"totalCount":"0","limit":100,"offset":0,"data":null}'],
  ["totalCount 0.0", '{"object":"list","hasMore":false,"totalCount":0.0,"limit":100,"offset":0,"data":null}'],
  ["totalCount -0", '{"object":"list","hasMore":false,"totalCount":-0,"limit":100,"offset":0,"data":null}'],
  ["offset ausente", '{"object":"list","hasMore":false,"totalCount":0,"limit":100,"data":null}'],
  ["offset 1", '{"object":"list","hasMore":false,"totalCount":0,"limit":100,"offset":1,"data":null}'],
  ["offset null", '{"object":"list","hasMore":false,"totalCount":0,"limit":100,"offset":null,"data":null}'],
  ["offset texto", '{"object":"list","hasMore":false,"totalCount":0,"limit":100,"offset":"0","data":null}'],
  ["limit ausente", '{"object":"list","hasMore":false,"totalCount":0,"offset":0,"data":null}'],
  ["limit 10", '{"object":"list","hasMore":false,"totalCount":0,"limit":10,"offset":0,"data":null}'],
  ["limit null", '{"object":"list","hasMore":false,"totalCount":0,"limit":null,"offset":0,"data":null}'],
  ["limit 1e2", '{"object":"list","hasMore":false,"totalCount":0,"limit":1e2,"offset":0,"data":null}'],
  ["data ausente", '{"object":"list","hasMore":false,"totalCount":0,"limit":100,"offset":0}'],
  ["data objeto", '{"object":"list","hasMore":false,"totalCount":0,"limit":100,"offset":0,"data":{}}'],
  ["data texto", '{"object":"list","hasMore":false,"totalCount":0,"limit":100,"offset":0,"data":""}'],
];

test("sandbox 19/12/2026: /refunds com data null só é zero com object list, hasMore false, totalCount 0, offset e limit pedidos; o resto = INCERTO", async () => {
  let corpo = REFUNDS_SANDBOX;
  const caminhos: string[] = [];
  const p = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", env: ENV, fetch: async (url) => { caminhos.push(new URL(url).pathname + new URL(url).search); return resposta(200, corpo); } });
  assert.equal(await p.devolucoes("pay_1"), 0, "formato real do sandbox");
  assert.equal(caminhos[0], "/v3/payments/pay_1/refunds?offset=0&limit=100");
  for (const [rotulo, variacao] of VARIACOES_DATA_NULA) {
    corpo = variacao;
    await assert.rejects(p.devolucoes("pay_1"), classe("INCERTO"), rotulo);
  }
  // A régua única continua valendo para data lista: vazia com os campos certos = 0; sem object = 0 (formato antigo dos testes).
  corpo = '{"object":"list","hasMore":false,"totalCount":0,"limit":100,"offset":0,"data":[]}';
  assert.equal(await p.devolucoes("pay_1"), 0);
  corpo = '{"hasMore":false,"totalCount":0,"limit":100,"offset":0,"data":[]}';
  assert.equal(await p.devolucoes("pay_1"), 0);
  // As outras listas NÃO aceitam data null (lista() não foi afrouxada).
  corpo = '{"object":"list","hasMore":false,"totalCount":0,"limit":100,"offset":0,"data":null}';
  await assert.rejects(p.buscarPorReferencia("123e4567-e89b-42d3-a456-426614174000"), classe("INCERTO"), "busca com data null");
  await assert.rejects(p.temChavePixAtiva(), classe("INCERTO"), "chaves com data null");
  await assert.rejects(p.conta(), classe("INCERTO"), "carteiras com data null");
});

test("sandbox 19/12/2026: simulador devolve /refunds vazio como o Asaas (data null) e, com a opção, como lista vazia; os dois dão zero", async () => {
  for (const devolucoesVaziasComoLista of [false, true]) {
    const sim = criarSimuladorAsaas({ hoje: () => "2027-01-10", devolucoesVaziasComoLista });
    let bruto = "";
    const fetch: FetchPix = async (url, init) => {
      const r = await sim.fetch(url, init);
      if (new URL(url).pathname.endsWith("/refunds")) bruto = await r.clone().text();
      return r;
    };
    const p = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch, env: ENV });
    const cliente = await p.garantirCliente({ nome: "Maria", cpfCnpj: DOC });
    const c = await p.criarCobranca({ cliente, valorCentavos: 10000, vencimento: "2027-01-10", descricao: "Parcela 1", referencia: "123e4567-e89b-42d3-a456-426614174009" });
    assert.equal(await p.devolucoes(c.id), 0);
    assert.equal(JSON.parse(bruto).data === null, !devolucoesVaziasComoLista);
    sim.pagar("cred", c.id);
    sim.estornar("cred", c.id, 10);
    assert.equal(await p.devolucoes(c.id), 1, "com devolução volta a lista");
  }
});

test("sandbox 19/12/2026: id de cobrança com sublinhado depois de pay_ (pay_0_9h6u2kjx9zikq9) passa por todos os caminhos do adaptador", async () => {
  const REAL = "pay_0_9h6u2kjx9zikq9";
  assert.ok(ID_PROVEDOR.test(REAL));
  const REF = "123e4567-e89b-42d3-a456-426614174008";
  const sim = criarSimuladorAsaas({ hoje: () => "2027-01-10" });
  const base = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch: sim.fetch, env: ENV });
  const cliente = await base.garantirCliente({ nome: "Maria", cpfCnpj: DOC });
  const criada = await base.criarCobranca({ cliente, valorCentavos: 10000, vencimento: "2027-01-10", descricao: "Parcela 1", referencia: REF });
  // Troca o id do simulador pelo do formato real, na ida (URL) e na volta (corpo).
  const caminhos: string[] = [];
  const fetch: FetchPix = async (url, init) => {
    caminhos.push(new URL(url).pathname);
    const r = await sim.fetch(url.split(REAL).join(criada.id), init);
    // O QR leva o id do simulador dentro do BR Code (com CRC); só os corpos de cobrança e listas trocam o id.
    const texto = url.endsWith("/pixQrCode") ? await r.text() : (await r.text()).split(criada.id).join(REAL);
    return resposta(r.status, texto);
  };
  const p = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch, env: ENV });
  assert.equal((await p.consultar(REAL)).id, REAL);
  assert.equal((await p.qrCode(REAL, 10000)).copiaECola.length > 0, true);
  assert.equal(await p.devolucoes(REAL), 0);
  assert.deepEqual((await p.buscarPorReferencia(REF)).map((c) => c.id), [REAL]);
  sim.pagar("cred", criada.id);
  sim.estornar("cred", criada.id, 10);
  assert.equal(await p.devolucoes(REAL), 1);
  assert.ok(caminhos.includes(`/v3/payments/${REAL}`) && caminhos.includes(`/v3/payments/${REAL}/pixQrCode`) && caminhos.includes(`/v3/payments/${REAL}/refunds`));
});

test("r22 P1 (r23, G3): no nível da decisão do clique, os casos do Astra (206 em /refunds, envelope customer na busca e em /refunds) nunca dão PRONTO", async () => {
  const REF = "123e4567-e89b-42d3-a456-426614174002";
  const sim = criarSimuladorAsaas({ hoje: () => "2027-01-10" });
  // Troca a resposta de /refunds ou da busca pela referência (null = a do simulador).
  type Troca = ((original: Record<string, unknown>) => Response) | null;
  let refunds: Troca = null;
  let busca: Troca = null;
  const fetch: FetchPix = async (url, init) => {
    const r = await sim.fetch(url, init);
    const u = new URL(url);
    if (String(init?.method ?? "GET") !== "GET") return r;
    const troca = u.pathname.endsWith("/refunds") ? refunds : /\/payments$/.test(u.pathname) && u.searchParams.has("externalReference") ? busca : null;
    return troca ? troca(await r.json() as Record<string, unknown>) : r;
  };
  const p = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch, env: ENV });
  const cliente = await p.garantirCliente({ nome: "Maria", cpfCnpj: DOC });
  const c = await p.criarCobranca({ cliente, valorCentavos: 10000, vencimento: "2027-01-10", descricao: "Parcela 1", referencia: REF });
  sim.pagar("cred", c.id);
  const linha = { id: REF, empresa_id: "e", conexao_id: "x", pagamento_id: "pg", parcela_id: "pa", valor_centavos: "10000", vencimento: "2027-01-10",
    id_externo: c.id, copia_e_cola: "qr", estado: "ATIVA", motivo_cancelamento: null, recebimento_id: null, criado_em: "2027-01-01T00:00:00.000Z",
    parcela_vencimento: "2027-01-10", expira_em: null, acordada_em: null, sem_conclusao_desde: null, avisos_ligados: "0" };
  const agora = new Date("2027-01-11T12:00:00Z");
  const { default: ts } = await import("typescript");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const exigir = createRequire(import.meta.url);
  const extensoes = exigir.extensions as unknown as Record<string, (m: { _compile(code: string, filename: string): void }, f: string) => void>;
  extensoes[".ts"] = (m, f) => m._compile(ts.transpileModule(readFileSync(f, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: f,
  }).outputText.replace(/require\("@\/([^"\n]+)"\)/g, (_t, cam: string) => `require(${JSON.stringify(resolve(root, cam))})`), f);
  const { observada, observar } = exigir(resolve(root, "lib/pagamentos/pix/parcela/conciliacao.ts")) as typeof import("./conciliacao.ts");
  const decisao = async () => decidir(observada(linha), await observar(p, linha), agora).acao;
  const casos: Array<{ rotulo: string; refunds: Troca; busca: Troca; pronto: boolean }> = [
    { rotulo: "controle: simulador", refunds: null, busca: null, pronto: true },
    // O simulador devolve /refunds sem devolução como o Asaas (data null, visto no sandbox em 19/12/2026); sem object, só a
    // página com data lista continua aceita (data null exige object "list" presente).
    { rotulo: "controle: envelope sem object (data lista vazia)", refunds: (o) => resposta(200, JSON.stringify({ ...o, object: undefined, data: [] })), busca: (o) => resposta(200, JSON.stringify({ ...o, object: undefined })), pronto: true },
    { rotulo: "data null em /refunds sem object", refunds: (o) => resposta(200, JSON.stringify({ ...o, object: undefined })), busca: null, pronto: false },
    { rotulo: "Astra r22 nº 1: 206 em /refunds com corpo vazio", refunds: () => resposta(206, JSON.stringify({ object: "list", hasMore: false, totalCount: 0, offset: 0, limit: 100, data: [] })), busca: null, pronto: false },
    { rotulo: "206 em /refunds com o corpo do simulador", refunds: (o) => resposta(206, JSON.stringify(o)), busca: null, pronto: false },
    { rotulo: "Content-Range em /refunds", refunds: (o) => resposta(200, JSON.stringify(o), { ...JSON_CT, "content-range": "items 0-0/0" }), busca: null, pronto: false },
    { rotulo: "/refunds sem Content-Type JSON", refunds: (o) => resposta(200, JSON.stringify(o), { "content-type": "text/html" }), busca: null, pronto: false },
    { rotulo: "Astra r22 nº 2: busca com envelope customer e o pagamento em data", refunds: null, busca: (o) => resposta(200, JSON.stringify({ ...o, object: "customer" })), pronto: false },
    { rotulo: "busca com envelope null", refunds: null, busca: (o) => resposta(200, JSON.stringify({ ...o, object: null })), pronto: false },
    { rotulo: "busca 206", refunds: null, busca: (o) => resposta(206, JSON.stringify(o)), pronto: false },
    { rotulo: "Astra r22 nº 3: /refunds com envelope customer e data vazio", refunds: (o) => resposta(200, JSON.stringify({ ...o, object: "customer" })), busca: null, pronto: false },
    { rotulo: "/refunds com envelope número", refunds: (o) => resposta(200, JSON.stringify({ ...o, object: 7 })), busca: null, pronto: false },
    // r23 P1 (Astra): só /refunds com dois Content-Type (o Headers os junta em "application/json; charset=utf-8, text/plain")
    // e a lista vazia.
    { rotulo: "Astra r23: /refunds com Content-Type combinado e lista vazia",
      refunds: () => resposta(200, JSON.stringify({ object: "list", hasMore: false, totalCount: 0, offset: 0, limit: 100, data: [] }),
        [["content-type", "application/json; charset=utf-8"], ["content-type", "text/plain"]]), busca: null, pronto: false },
    { rotulo: "controle r23: /refunds com charset entre aspas", refunds: (o) => resposta(200, JSON.stringify(o), { "content-type": "application/json; charset=\"utf-8\"" }), busca: null, pronto: true },
    // /refunds sem devolução com data null (formato visto no sandbox em 19/12/2026): o literal exato do Asaas dá PRONTO;
    // qualquer variação dos outros campos nunca dá PRONTO.
    { rotulo: "data null: corpo literal do sandbox", refunds: () => resposta(200, REFUNDS_SANDBOX), busca: null, pronto: true },
    ...VARIACOES_DATA_NULA.map(([rotulo, corpo]) => ({ rotulo: "data null: " + rotulo, refunds: () => resposta(200, corpo), busca: null, pronto: false })),
  ];
  for (const caso of casos) {
    refunds = caso.refunds;
    busca = caso.busca;
    const acao = await decisao();
    if (caso.pronto) assert.equal(acao, "PRONTO", caso.rotulo);
    else assert.notEqual(acao, "PRONTO", caso.rotulo);
  }
});

test("r23 P1 (G3): Content-Type é UM tipo application/json com parâmetros válidos; cabeçalho combinado, vírgula ou parâmetro malformado = INCERTO; Content-Length repetido também", async () => {
  let proxima: () => Response = () => resposta(404, null);
  const p = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch: async () => proxima(), env: ENV });
  const pagamento = JSON.stringify(cobrancaCrua("pay_1"));
  const bons = ["application/json", "application/json; charset=utf-8", "application/json;charset=\"utf-8\"", "APPLICATION/JSON ; charset=UTF-8",
    "application/json; charset=utf-8; q=1", "application/json; x=\"a, b\"", "application/json; x=\"a\\\"b\""];
  for (const tipo of bons) {
    proxima = () => resposta(200, pagamento, { "content-type": tipo });
    assert.equal((await p.consultar("pay_1")).id, "pay_1", tipo);
  }
  const ruins: Array<[string, Record<string, string> | Array<[string, string]>]> = [
    ["combinado do Astra", [["content-type", "application/json; charset=utf-8"], ["content-type", "text/plain"]]],
    ["dois application/json", [["content-type", "application/json"], ["content-type", "application/json"]]],
    ["vírgula", { "content-type": "application/json, text/plain" }],
    ["vírgula depois do parâmetro", { "content-type": "application/json; charset=utf-8, text/plain" }],
    ["parâmetro sem valor", { "content-type": "application/json; charset" }],
    ["parâmetro com valor vazio", { "content-type": "application/json; charset=" }],
    ["ponto e vírgula sobrando", { "content-type": "application/json;" }],
    ["espaço no valor", { "content-type": "application/json; charset=utf 8" }],
    ["aspas sem fechar", { "content-type": "application/json; charset=\"utf-8" }],
    ["espaço antes do =", { "content-type": "application/json; charset =utf-8" }],
    ["outro texto depois", { "content-type": "application/json text/plain" }],
    ["subtipo com sufixo", { "content-type": "application/json+x" }],
    ["Content-Length combinado", { ...JSON_CT, "content-length": String(Buffer.byteLength(pagamento)) + ", " + String(Buffer.byteLength(pagamento)) }],
    ["Content-Length não numérico", { ...JSON_CT, "content-length": "abc" }],
  ];
  for (const [rotulo, cab] of ruins) {
    proxima = () => resposta(200, pagamento, cab);
    await assert.rejects(p.consultar("pay_1"), (e: unknown) => (e as { code?: string }).code === "INCERTO", rotulo);
  }
  // O combinado vale também num POST (INCERTO, nunca NAO_ENVIADO).
  proxima = () => resposta(200, JSON.stringify({ id: "pay_2", status: "PENDING", billingType: "PIX", value: 1, externalReference: "minha", dueDate: "2027-02-01", deleted: false }),
    [["content-type", "application/json"], ["content-type", "text/plain"]]);
  await assert.rejects(p.criarCobranca({ cliente: "cus_1", valorCentavos: 100, vencimento: "2027-02-01", descricao: "x", referencia: "minha" }),
    (e: unknown) => (e as { code?: string }).code === "INCERTO");
});

test("r21 P1 (r22): lerCobranca exige object \"payment\" quando presente na nossa; alheia segue neutra; customer e invoiceNumber lidos", () => {
  const base = { id: "pay_1", status: "RECEIVED", billingType: "PIX", value: 100, netValue: 98.5, externalReference: "123e4567-e89b-42d3-a456-426614174000",
    dueDate: "2027-01-01", paymentDate: "2027-01-02", deleted: false };
  const ler = (extra: Record<string, unknown>) => lerCobrancaLida(lerJsonPix(JSON.stringify({ ...base, ...extra })));
  assert.equal(ler({}).id, "pay_1");
  assert.equal(ler({ object: "payment" }).id, "pay_1");
  for (const v of ["customer", "Payment", "", 1, null, true, {}]) {
    assert.throws(() => ler({ object: v }), (e: unknown) => e instanceof ProvedorPixError && e.code === "INCERTO", JSON.stringify(v));
  }
  // Alheia (referência que não é UUID): neutra, como os outros campos.
  assert.equal(ler({ object: "customer", externalReference: "Pedido 42" }).id, "pay_1");
  const r = ler({ customer: "cus_1", invoiceNumber: "000123" });
  assert.equal(r.cliente, "cus_1");
  assert.equal(r.fatura, "000123");
  assert.equal("cliente" in ler({ customer: null }), false);
  // r23: presente e fora do formato, na nossa, = INCERTO (nunca um marcador que "concorda" com outro ilegível); alheia, omitido.
  for (const extra of [{ customer: 5 }, { customer: "cus 1" }, { invoiceNumber: 123 }, { invoiceNumber: "" }, { customer: {} }]) {
    assert.throws(() => ler(extra), (e: unknown) => e instanceof ProvedorPixError && e.code === "INCERTO", JSON.stringify(extra));
  }
  assert.equal("cliente" in ler({ customer: 5, externalReference: "Pedido 42" }), false);
});

test("r21 P2 (r22): garantirCliente chama antesDeCriar só no caminho que cria; false ou erro = nenhum POST /customers, NAO_ENVIADO", async () => {
  const sim = criarSimuladorAsaas({ hoje: () => "2027-01-10" });
  const p = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch: sim.fetch, env: ENV });
  const posts = () => sim.chamadas.filter((x) => x.metodo === "POST" && x.caminho === "/customers").length;
  for (const gancho of [async () => false, async () => { throw new Error("banco"); }, async () => "sim" as unknown as boolean]) {
    await assert.rejects(p.garantirCliente({ nome: "Maria", cpfCnpj: DOC, antesDeCriar: gancho }), (e: unknown) => e instanceof ProvedorPixError && e.code === "NAO_ENVIADO");
    assert.equal(posts(), 0);
  }
  let chamado = 0;
  const id = await p.garantirCliente({ nome: "Maria", cpfCnpj: DOC, antesDeCriar: async () => { chamado += 1; return true; } });
  assert.equal(chamado, 1);
  assert.equal(posts(), 1);
  // Cliente já existe: reutiliza sem chamar o gancho (nada a criar).
  assert.equal(await p.garantirCliente({ nome: "Maria", cpfCnpj: DOC, antesDeCriar: async () => { chamado += 1; return false; } }), id);
  assert.equal(chamado, 1);
  assert.equal(posts(), 1);
  // r21 P3: o histórico do simulador nunca guarda o documento pesquisado.
  assert.ok(sim.chamadas.every((x) => !x.caminho.includes(DOC)));
  assert.ok(sim.chamadas.some((x) => x.metodo === "GET" && x.caminho.startsWith("/customers?cpfCnpj=***&offset=0&limit=")));
});

test("r20 P1 (r21): lerCobranca preserva refunds como evidência e nunca lança por ele", () => {
  const base = { id: "pay_1", status: "RECEIVED", billingType: "PIX", value: 100, netValue: 98.5, externalReference: "123e4567-e89b-42d3-a456-426614174000",
    dueDate: "2027-01-01", paymentDate: "2027-01-02", deleted: false };
  const ler = (refunds?: unknown) => lerCobrancaLida(lerJsonPix(JSON.stringify(refunds === undefined ? base : { ...base, refunds })));
  assert.equal("devolucoesVistas" in ler(), false);
  assert.equal("devolucoesVistas" in ler(null), false);
  assert.equal("devolucoesVistas" in ler([]), false);
  assert.equal(ler([{ id: "r" }]).devolucoesVistas, "SIM");
  for (const v of [{}, "x", 0, true]) assert.equal(ler(v).devolucoesVistas, "ILEGIVEL", JSON.stringify(v));
  // Cobrança alheia também carrega a marca (só segura; nunca vira baixa).
  assert.equal(lerCobrancaLida(lerJsonPix(JSON.stringify({ id: "pay_2", externalReference: "Pedido 42", refunds: [1] }))).devolucoesVistas, "SIM");
});

test("r18 P2 (r19): classificarClientePix — nada é removido antes de conferir o formato inteiro", () => {
  const k = (item: unknown, doc = DOC) => classificarClientePix(item, doc).classe;
  assert.equal(k({ id: "c", cpfCnpj: "***12345678901" }, "12345678901"), "SEM_DOCUMENTO");
  assert.equal(k({ id: "c", cpfCnpj: "12345678901" }, "12345678901"), "CERTO");
  assert.equal(k({ id: "c", cpfCnpj: "529.982.247-25" }), "CERTO");
  assert.equal(k({ id: "c", cpfCnpj: "11.222.333/0001-81" }, "11222333000181"), "CERTO");
  assert.equal(k({ id: "c", cpfCnpj: "11222333/0001-81" }, "11222333000181"), "SEM_DOCUMENTO");
  assert.equal(k({ id: "c", cpfCnpj: "112.223.330/001-81" }, "11222333000181"), "SEM_DOCUMENTO", "pontuação de CPF em 14 dígitos");
  assert.equal(k({ id: "c", cpfCnpj: "11144477735" }), "OUTRO");
  assert.equal(k({ id: "c", deleted: true }), "APAGADO");
  assert.equal(k({ deleted: true }), "MALFORMADO");
  assert.equal(k({ id: "c", deleted: "true", cpfCnpj: DOC }), "MALFORMADO");
  assert.equal(k({ id: 1, cpfCnpj: DOC }), "MALFORMADO");
  assert.equal(k({ id: "c", cpfCnpj: 52998224725 }), "SEM_DOCUMENTO");
  for (const t of ILEGIVEIS) assert.equal(k({ id: "c", cpfCnpj: t }), "SEM_DOCUMENTO", JSON.stringify(t));
});

test("r16 P2: o simulador devolve o documento como o Asaas: o cliente criado é reaproveitado sem consulta individual", async () => {
  const { sim, p } = local();
  const primeiro = await p.garantirCliente({ nome: "Maria", cpfCnpj: DOC });
  const antes = sim.chamadas.length;
  assert.equal(await p.garantirCliente({ nome: "Maria", cpfCnpj: DOC }), primeiro);
  assert.deepEqual(sim.chamadas.slice(antes).map((x) => x.metodo + " " + x.caminho.split("?")[0]), ["GET /customers"]);
});

test("valor devolvido: soma só com a lista inteira, toda concluída e com valor legível; a contagem não muda", async () => {
  const ler = async (corpo: Record<string, unknown>) => {
    let valor: number | null = null;
    const n = await paginado({ "/payments/pay_1/refunds": () => corpo }).p.devolucoes("pay_1", (centavos) => { valor = centavos; });
    return [n, valor];
  };
  const r = (id: string, value: unknown, status = "DONE") => ({ id, status, value });
  assert.deepEqual(await ler({ hasMore: false, totalCount: 1, data: [r("r1", 9.21)] }), [1, 921]);
  assert.deepEqual(await ler({ hasMore: false, totalCount: 2, data: [r("r1", 40), r("r2", 0.1)] }), [2, 4010]);
  assert.deepEqual(await ler({ hasMore: false, data: [r("r1", 40)] }), [1, 4000], "sem totalCount, com fim claro");
  // Forma da documentação do Asaas: a devolução vem sem id.
  const semId = (value: number, e2e: string) => ({ dateCreated: "2026-12-24 10:00:00", status: "DONE", value, endToEndIdentifier: e2e, description: null, effectiveDate: null, transactionReceiptUrl: null, refundedSplits: [] });
  const envelope = (data: unknown[]) => ({ object: "list", hasMore: false, totalCount: data.length, limit: 100, offset: 0, data });
  assert.deepEqual(await ler(envelope([semId(9.21, "E1")])), [1, 921]);
  assert.deepEqual(await ler(envelope([semId(5, "E1"), semId(5, "E2")])), [2, 1000]);
  for (const [rotulo, n, corpo] of [
    ["pendente", 1, { hasMore: false, totalCount: 1, data: [r("r1", 9.21, "PENDING")] }],
    ["uma cancelada", 2, { hasMore: false, totalCount: 2, data: [r("r1", 9.21), r("r2", 1, "CANCELLED")] }],
    ["há mais", 1, { hasMore: true, totalCount: 1, data: [r("r1", 9.21)] }],
    ["total maior que a lista", 2, { hasMore: false, totalCount: 2, data: [r("r1", 9.21)] }],
    ["fração de centavo", 1, { hasMore: false, totalCount: 1, data: [r("r1", 9.215)] }],
    ["texto", 1, { hasMore: false, totalCount: 1, data: [r("r1", "9.21")] }],
    ["zero", 1, { hasMore: false, totalCount: 1, data: [r("r1", 0)] }],
    ["negativo", 1, { hasMore: false, totalCount: 1, data: [r("r1", -9.21)] }],
    ["sem valor", 1, { hasMore: false, totalCount: 1, data: [{ id: "r1", status: "DONE" }] }],
    ["repetida", 2, { hasMore: false, totalCount: 2, data: [r("r1", 9.21), r("r1", 9.21)] }],
    ["repetida com os campos em outra ordem", 2, { hasMore: false, totalCount: 2, data: [r("r1", 9.21), { value: 9.21, status: "DONE", id: "r1" }] }],
    ["sem identidade", 2, envelope([{ status: "DONE", value: 5 }, { status: "DONE", value: 4 }])],
    ["identidade só em uma", 2, envelope([semId(5, "E1"), { status: "DONE", value: 5 }])],
    ["identidade em branco", 2, { hasMore: false, totalCount: 2, data: [r(" ", 9.21), r("  ", 9.21)] }],
    ["mesmo endToEndIdentifier", 2, envelope([semId(5, "E1"), semId(4, "E1")])],
    ["total ilegível", 1, { hasMore: false, totalCount: "1", data: [r("r1", 9.21)] }],
  ] as const) assert.deepEqual(await ler(corpo), [n, null], rotulo);
});

test("valor devolvido: a própria cobrança mostra a soma das devoluções dela, só para conferir", () => {
  const ler = (refunds: unknown) => lerCobrancaLida(lerJsonPix(JSON.stringify({ ...cobrancaCrua("pay_1"), refunds })));
  assert.equal(ler([{ id: "r1", status: "DONE", value: 9.21 }]).devolvidoNaCobranca, "1:921");
  assert.equal(ler([{ id: "r1", status: "DONE", value: 5 }, { id: "r2", status: "DONE", value: 4.21 }]).devolvidoNaCobranca, "2:921");
  for (const ruim of [[{ id: "r1", status: "CANCELLED", value: 9.21 }], [{ status: "DONE", value: "9.21" }], [null], [1]]) {
    const c = ler(ruim);
    assert.deepEqual([c.devolucoesVistas, c.devolvidoNaCobranca], ["SIM", null]);
  }
  for (const nada of [null, [], undefined, {}]) assert.equal("devolvidoNaCobranca" in ler(nada), false);
});
