import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { criarProvedorAsaas, ambientePermitido, ambienteDaChave, lerCobranca, type FetchPix } from "../provedor/asaas.ts";
import { ProvedorPixError } from "../provedor/contrato.ts";
import { cifrarCredencialPix, decifrarCredencialPix, chaveDeCifraConfigurada } from "../provedor/credencial.ts";
import { criarSimuladorAsaas, falsoPermitido } from "../provedor/falso.ts";
import { extrairEventoPix } from "./evento.ts";

/** 166 (L1) sem banco: adaptador Asaas, simulador, credencial, aviso do provedor e guardas estáticas. */
const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const classe = (c: string) => (e: unknown) => e instanceof ProvedorPixError && e.code === c;
const ENV = { NODE_ENV: "test" };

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
  const qr = await p.qrCode(c.id);
  assert.match(qr.copiaECola, /^000201/);
  assert.equal((await p.buscarPorReferencia("ref-1")).length, 1);
  await p.excluir(c.id);
  assert.equal((await p.consultar(c.id)).excluida, true);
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
    return new Response(JSON.stringify({ ...j, externalReference: "outra" }), { status: 200 });
  };
  const p2 = criarProvedorAsaas({ ambiente: "LOCAL", credencial: "cred", fetch: eco, env: ENV });
  await assert.rejects(p2.criarCobranca({ cliente, valorCentavos: 100, vencimento: "2027-02-01", descricao: "x", referencia: "minha" }), classe("INCERTO"));
});

test("adaptador: redirect proibido, sem cache, chave no cabeçalho e ambiente casado com o deploy", async () => {
  const vistos: RequestInit[] = [];
  const urls: string[] = [];
  const fetch: FetchPix = async (url, init) => { urls.push(url); vistos.push(init); return new Response(JSON.stringify({ data: [{ id: "w1" }] }), { status: 200 }); };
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
  const base = { id: "pay_1", status: "RECEIVED", billingType: "PIX", value: 10.5, netValue: 10.01, externalReference: "ref", dueDate: "2027-01-01", paymentDate: "2027-01-02" };
  assert.deepEqual(lerCobranca(base), { id: "pay_1", status: "RECEIVED", billingType: "PIX", valorCentavos: 1050, liquidoCentavos: 1001, referencia: "ref", vencimento: "2027-01-01", pagoEm: "2027-01-02", excluida: false });
  assert.throws(() => lerCobranca({ ...base, value: 10.555 }), classe("INCERTO"));
  assert.throws(() => lerCobranca({ ...base, id: "a b" }), classe("INCERTO"));
  assert.throws(() => lerCobranca({ ...base, externalReference: "<script>" }), classe("INCERTO"));
});

test("simulador: devolução parcial e total, pagamento em dinheiro e valor divergente", async () => {
  const { sim, p } = local();
  const cliente = await p.garantirCliente({ nome: "Maria", cpfCnpj: "52998224725" });
  const c = await p.criarCobranca({ cliente, valorCentavos: 10000, vencimento: "2027-02-01", descricao: "x", referencia: "ref" });
  sim.pagar("cred", c.id, { liquido: 99 });
  assert.equal((await p.consultar(c.id)).liquidoCentavos, 9900);
  await assert.rejects(p.excluir(c.id), classe("RECUSADO"), "paga não se exclui");
  sim.estornar("cred", c.id, 30);
  assert.equal((await p.consultar(c.id)).status, "RECEIVED", "parcial não muda o status");
  assert.deepEqual((await p.estornos(c.id)).map((e) => e.valorCentavos), [3000]);
  sim.estornar("cred", c.id, 70);
  assert.equal((await p.consultar(c.id)).status, "REFUNDED");
  const operacoes = (await p.estornos(c.id)).map((e) => e.operacao);
  assert.equal(new Set(operacoes).size, 2, "uma operação por devolução");
  const d = await p.criarCobranca({ cliente, valorCentavos: 10000, vencimento: "2027-02-01", descricao: "x", referencia: "ref2" });
  sim.pagar("cred", d.id, { status: "RECEIVED_IN_CASH" });
  assert.equal((await p.consultar(d.id)).status, "RECEIVED_IN_CASH");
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
  assert.deepEqual(extrairEventoPix(corpo), { id: "evt_1", tipo: "PAYMENT_RECEIVED", pagamentoId: "pay_1" });
  assert.equal(extrairEventoPix({ id: "x y", event: "PAYMENT_RECEIVED" }), null);
  assert.equal(extrairEventoPix({ id: "evt", event: "payment" }), null);
  assert.deepEqual(extrairEventoPix({ id: "evt", event: "PAYMENT_RECEIVED", payment: { id: "../x" } }), { id: "evt", tipo: "PAYMENT_RECEIVED", pagamentoId: null });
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

test("guarda: o ator SISTEMA do Pix só entra pela conciliação; nenhuma rota administrativa o usa", () => {
  const todos = [...arquivos(join(raiz, "lib")), ...arquivos(join(raiz, "app"))];
  const usam = (re: RegExp) => todos.filter((f) => re.test(readFileSync(join(raiz, f), "utf8")));
  assert.deepEqual(usam(/registrarRecebimentoPixConciliado\s*\(/).sort(), ["lib/pagamentos/pix/parcela/conciliacao.ts", "lib/pagamentos/services/pagamento.service.ts"]);
  assert.deepEqual(usam(/ator-sistema-pix/).sort(), ["lib/pagamentos/services/movimentos-consolidados.ts", "lib/pagamentos/services/pagamento.service.ts"]);
  assert.deepEqual(usam(/pix\/parcela\/(conciliacao|emissao)/).filter((f) => f.startsWith("app/api/admin/")), []);
  // A rota da família segue só de leitura: não emite cobrança no provedor.
  assert.equal(/emitirPixDaParcela|parcela\/emissao/.test(readFileSync(join(raiz, "app/b/[empresa]/minha-festa/api/pix/route.ts"), "utf8")), false);
});

test("guarda: o QR estático é bloqueado nas duas entradas quando há cobrança automática ou conferência", () => {
  const fonte = readFileSync(join(raiz, "lib/pagamentos/pix/recebimento.ts"), "utf8");
  const corpo = (nome: string) => {
    const i = fonte.indexOf(`export async function ${nome}(`);
    assert.ok(i >= 0, nome);
    const j = fonte.indexOf("\nexport ", i + 1);
    return fonte.slice(i, j < 0 ? undefined : j);
  };
  assert.match(corpo("pixDaParcela"), /parcelaComPixEmAndamento\(/);
  assert.match(corpo("pixDaParcelaDoContrato"), /parcelaComPixEmAndamento\(/);
});
