/* eslint-disable @typescript-eslint/no-require-imports */
// Observabilidade 6b-1: roteiro de evidência FORA da CI, irmão de scripts/evidencia-erros-next-start.cjs. Gera um app
// mínimo numa pasta ignorada pelo git (.tmp/evidencia-6b1-<pid>, dentro do clone para o Turbopack resolver o
// node_modules real) que usa o proxy.ts, o instrumentation.ts, lib/log/rota.ts e lib/http/erros-do-servidor.ts REAIS do
// clone; roda `next build` e `next start` (NODE_ENV=production, Node do PATH) e confere:
//   - o id do proxy chega à rota (a rota de teste devolve o cabeçalho de pedido que recebeu; a linha lenta traz o mesmo
//     `req`), nos dois caminhos do proxy que entregam o pedido (passar e reescrita /sd/...);
//   - o id do cliente (cabeçalho forjado em formato válido) nunca é usado nem aparece na saída;
//   - o id nunca vai à resposta (nenhum cabeçalho de resposta com o nome ou com o valor do id);
//   - rota lenta (>= 1.000 ms) imprime `[Kidmais requisição] lenta {...}`; rota rápida não imprime nada;
//   - o onRequestError de uma rota que lança traz o mesmo `req` da linha lenta da mesma requisição;
//   - a falha de serviço (funil da 6a) ganha o terceiro argumento com req e rota;
//   - nenhuma sentinela de caminho, busca, corpo, cabeçalho ou mensagem de erro aparece na saída INTEIRA.
// Grava tudo no arquivo de saída, encerra o servidor (confirma processo e porta) e apaga a pasta do app.
//
// Uso: node scripts/evidencia-requisicao-next-start.cjs <arquivo-de-saida>
// Sem rede além de localhost; sem banco; nenhuma variável nova. Código de saída 1 se qualquer conferência falhar.
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
// localhost, não 127.0.0.1: com 127.0.0.1 o Next trata a reescrita do proxy como externa (comentário em proxy.ts).
const HOST = "localhost";
const http = require("node:http");
const crypto = require("node:crypto");
const { spawn, spawnSync } = require("node:child_process");
const { ambienteDoFilho } = require("./evidencia-ambiente.cjs");

const raiz = path.resolve(__dirname, "..");
const saida = process.argv[2];
const app = path.join(raiz, ".tmp", "evidencia-6b1-" + process.pid);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Sentinelas: nenhuma pode aparecer na saída do servidor. */
const SENTINELAS = {
  caminho: "sentinelacaminho6b1",
  busca: "sentinelabusca6b1",
  email: "fulano.sentinela6b1@example.test",
  corpo: "sentinelacorpo6b1",
  cabecalho: "sentinelacabecalho6b1",
  mensagem: "sentinelamensagem6b1",
};
const FORJADO = crypto.randomUUID();
const linhas = [];
const registrar = (texto) => {
  linhas.push(texto);
  process.stdout.write(texto + "\n");
};

/** Arquivos do app mínimo (.js/.mjs; o tsconfig do clone inclui **\/*.ts). As rotas usam o rota() real. */
function arquivosDoApp() {
  const rel = path.relative(app, raiz).split(path.sep).join("/");
  const devolveId = "Response.json({ recebido: request.headers.get('x-kidmais-requisicao') }";
  const espera = "await new Promise((r) => setTimeout(r, 1150));";
  return {
    "package.json": JSON.stringify({ name: "evidencia-6b1", private: true, type: "module" }, null, 2) + "\n",
    "next.config.mjs": [
      "const raiz = " + JSON.stringify(raiz.split(path.sep).join("/")) + ";",
      "export default { poweredByHeader: false, turbopack: { root: raiz }, outputFileTracingRoot: raiz, typescript: { ignoreBuildErrors: true } };",
      "",
    ].join("\n"),
    "jsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: rel, paths: { "@/*": ["./*"] } } }, null, 2) + "\n",
    "instrumentation.js": "export { register, onRequestError } from '" + rel + "/instrumentation.ts';\n",
    // O proxy REAL do clone; o config é literal aqui porque o Next lê o matcher estaticamente do arquivo do proxy.
    "proxy.js": [
      "import { proxy as real } from '" + rel + "/proxy.ts';",
      "export function proxy(request) { return real(request); }",
      "export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };",
      "",
    ].join("\n"),
    "app/layout.js": "export default function Layout({ children }) { return <html><body>{children}</body></html>; }\n",
    "app/page.js": "export default function Pagina() { return <p>ok</p>; }\n",
    "app/lenta/[id]/route.js": [
      "import { rota } from '@/lib/log/rota';",
      "export const dynamic = 'force-dynamic';",
      "export const POST = rota('/lenta/[id]', async function POST(request) {",
      "  await request.text();",
      "  " + espera,
      "  return " + devolveId + ", { status: 202 });",
      "});",
      "",
    ].join("\n"),
    "app/rapida/[id]/route.js": [
      "import { rota } from '@/lib/log/rota';",
      "export const dynamic = 'force-dynamic';",
      "export const GET = rota('/rapida/[id]', async function GET(request) {",
      "  return " + devolveId + ");",
      "});",
      "",
    ].join("\n"),
    "app/falha/[id]/route.js": [
      "import { rota } from '@/lib/log/rota';",
      "export const dynamic = 'force-dynamic';",
      "export const GET = rota('/falha/[id]', async function GET(request) {",
      "  " + espera,
      "  throw Object.assign(new Error('falhou para " + SENTINELAS.mensagem + " em ' + request.url), { code: 'FALHA_EVIDENCIA' });",
      "});",
      "",
    ].join("\n"),
    "app/servico/[id]/route.js": [
      "import { rota } from '@/lib/log/rota';",
      "import { registrarFalhaDeServico } from '@/lib/http/erros-do-servidor';",
      "export const dynamic = 'force-dynamic';",
      "export const GET = rota('/servico/[id]', async function GET(request) {",
      "  registrarFalhaDeServico('[Kidmais Evidência]', Object.assign(new Error('" + SENTINELAS.mensagem + "'), { code: 'FALHA_EVIDENCIA' }), 503);",
      "  return " + devolveId + ", { status: 503 });",
      "});",
      "",
    ].join("\n"),
    // Destino da reescrita do proxy: pedido direto a /sd/... vira reescrita para /sd/host-invalido.invalid/404.
    "app/sd/[host]/[...resto]/route.js": [
      "import { rota } from '@/lib/log/rota';",
      "export const dynamic = 'force-dynamic';",
      "export const GET = rota('/sd/[host]/[...resto]', async function GET(request) {",
      "  " + espera,
      "  return " + devolveId + ");",
      "});",
      "",
    ].join("\n"),
  };
}

function portaLivre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, HOST, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** Um pedido HTTP que sempre conclui (status 0 = falha de conexão ou resposta incompleta). */
function pedir(porta, caminho, { metodo = "GET", cabecalhos = {}, corpo } = {}) {
  return new Promise((resolve) => {
    let concluido = false;
    const concluir = (valor) => {
      if (!concluido) {
        concluido = true;
        resolve(valor);
      }
    };
    const r = http.request({ host: HOST, port: porta, path: caminho, method: metodo, headers: cabecalhos }, (res) => {
      const partes = [];
      res.on("data", (p) => partes.push(p));
      res.on("end", () => concluir(res.complete ? { status: res.statusCode, cabecalhos: res.headers, corpo: Buffer.concat(partes).toString("utf8") } : { status: 0, corpo: "incompleta" }));
      res.on("error", () => concluir({ status: 0, corpo: "erro na resposta" }));
    });
    r.on("error", (e) => concluir({ status: 0, corpo: "ERRO " + e.code }));
    r.setTimeout(30000, () => r.destroy(new Error("tempo")));
    if (corpo) r.write(corpo);
    r.end();
  });
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function processoVivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Linhas `[Kidmais requisição] lenta {json}` da janela, já interpretadas. */
function linhasLentas(texto) {
  return texto.split("\n").filter((l) => l.startsWith("[Kidmais requisição] lenta {")).map((l) => {
    try {
      return JSON.parse(l.slice("[Kidmais requisição] lenta ".length));
    } catch {
      return { invalida: l };
    }
  });
}

async function principal() {
  const falhas = [];
  let etapa = "início";
  let servidor = null;
  let porta = null;
  let saiu = null;
  let erroDoFilho = null;
  let fechados = 0;
  let bruto = "";
  const idsVistos = [];
  try {
    registrar("# Evidência next build + next start (observabilidade 6b-1: id da requisição, linha lenta, funis da 6a)");
    etapa = "preparação do app";
    fs.rmSync(app, { recursive: true, force: true });
    for (const [arquivo, conteudo] of Object.entries(arquivosDoApp())) {
      fs.mkdirSync(path.dirname(path.join(app, arquivo)), { recursive: true });
      fs.writeFileSync(path.join(app, arquivo), conteudo);
    }
    const next = require.resolve("next/dist/bin/next", { paths: [raiz] });
    const versaoNext = JSON.parse(fs.readFileSync(require.resolve("next/package.json", { paths: [raiz] }), "utf8")).version;
    registrar("data: " + new Date().toISOString() + " | node " + process.version + " | next " + versaoNext);
    registrar("app gerado em " + path.relative(raiz, app) + " (ignorado pelo git; apagado ao fim); id forjado do cliente: " + FORJADO);
    const ambiente = ambienteDoFilho(process.env, { NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" });

    etapa = "next build";
    const build = spawnSync(process.execPath, [next, "build"], { cwd: app, env: ambiente, encoding: "utf8", timeout: 600000 });
    registrar("\n## next build: saída " + build.status);
    registrar(((build.stdout || "") + (build.stderr || "")).split("\n").filter((l) => /Turbopack|Compiled|Route|Proxy|ƒ|○|error|Error/i.test(l)).join("\n"));
    if (build.status !== 0) throw new Error("next build falhou (saída " + build.status + ")");

    etapa = "next start";
    porta = await portaLivre();
    servidor = spawn(process.execPath, [next, "start", "-p", String(porta), "-H", HOST], { cwd: app, env: ambiente, stdio: ["ignore", "pipe", "pipe"] });
    servidor.stdout.on("data", (p) => { bruto += p.toString("utf8"); });
    servidor.stderr.on("data", (p) => { bruto += p.toString("utf8"); });
    servidor.on("exit", (codigo, sinal) => { saiu = { codigo, sinal }; });
    servidor.on("error", (e) => { erroDoFilho = e; });
    servidor.stdout.on("close", () => { fechados++; });
    servidor.stderr.on("close", () => { fechados++; });
    for (let i = 0; i < 300 && !erroDoFilho && saiu === null && !/Ready in|started server|Local:/.test(bruto); i++) await esperar(200);
    registrar("\n## next start (pid " + servidor.pid + ", porta " + porta + ")\n" + bruto.trimEnd());
    if (erroDoFilho) throw new Error("falha ao iniciar o next start: " + (erroDoFilho.code || erroDoFilho.message));
    if (saiu !== null) throw new Error("next start saiu antes de ficar pronto: " + JSON.stringify(saiu));
    if (!/Ready in|started server|Local:/.test(bruto)) throw new Error("next start não ficou pronto");

    etapa = "pedidos";
    let lido = bruto.length;
    const busca = "?q=" + SENTINELAS.busca + "&email=" + encodeURIComponent(SENTINELAS.email);
    const cabecalhosDoCliente = { "x-kidmais-requisicao": FORJADO, "x-sentinela": SENTINELAS.cabecalho, cookie: "sessao=" + SENTINELAS.cabecalho };
    /** Um pedido: status esperado, id recebido pela rota (formato exato, nunca o forjado) e nada do id na resposta. */
    const caso = async (titulo, caminho, status, opcoes = {}) => {
      const r = await pedir(porta, caminho, { cabecalhos: cabecalhosDoCliente, ...opcoes, cabecalhos: { ...cabecalhosDoCliente, ...(opcoes.cabecalhos || {}) } });
      await esperar(800);
      const janela = bruto.slice(lido);
      lido = bruto.length;
      let recebido = null;
      try {
        recebido = JSON.parse(r.corpo).recebido;
      } catch {
        recebido = null;
      }
      const problemas = [];
      if (r.status !== status) problemas.push("HTTP " + r.status + " (esperado " + status + ")");
      const cabecalhosDaResposta = r.cabecalhos || {};
      if (Object.keys(cabecalhosDaResposta).some((c) => c.toLowerCase() === "x-kidmais-requisicao")) problemas.push("cabeçalho x-kidmais-requisicao na resposta");
      registrar("\n## " + titulo + " -> HTTP " + r.status + " | cabeçalhos da resposta: " + Object.keys(cabecalhosDaResposta).sort().join(", "));
      registrar(janela.trimEnd() || "(nenhuma linha)");
      return { r, janela, recebido, problemas, cabecalhosDaResposta };
    };
    const conferirId = (titulo, resultado, id) => {
      if (!ID.test(String(id))) resultado.problemas.push("id fora do formato: " + JSON.stringify(id));
      if (id === FORJADO) resultado.problemas.push("a rota usou o id forjado do cliente");
      for (const [nome, valor] of Object.entries(resultado.cabecalhosDaResposta)) if (String(valor).includes(String(id))) resultado.problemas.push("id no cabeçalho de resposta " + nome);
      if (ID.test(String(id))) idsVistos.push(id);
      for (const p of resultado.problemas) falhas.push(titulo + ": " + p);
      registrar("conferência: " + (resultado.problemas.length ? "FALHA: " + resultado.problemas.join("; ") : "ok") + " | id " + id);
    };
    /** Linha lenta única da janela, com os campos exatos. */
    const conferirLenta = (resultado, id, rota, metodo, status) => {
      const lentas = linhasLentas(resultado.janela);
      if (lentas.length !== 1) return void resultado.problemas.push(lentas.length + " linhas lentas (esperada 1)");
      const l = lentas[0];
      const chaves = Object.keys(l).join(",");
      if (chaves !== "req,rota,metodo,status,ms,empresa") resultado.problemas.push("campos da linha lenta: " + chaves);
      if (l.req !== id) resultado.problemas.push("req da linha lenta " + l.req + " diferente do id recebido pela rota " + id);
      if (l.rota !== rota || l.metodo !== metodo || l.status !== status || l.empresa !== null) resultado.problemas.push("linha lenta inesperada: " + JSON.stringify(l));
      if (!Number.isInteger(l.ms) || l.ms < 1000) resultado.problemas.push("ms inválido: " + l.ms);
    };

    // 1. Rota lenta pelo caminho "passar" do proxy: POST com corpo; id do proxy chega à rota e à linha lenta.
    const lenta = await caso("rota lenta (POST, passar)", "/lenta/" + SENTINELAS.caminho + busca, 202, {
      metodo: "POST", cabecalhos: { "content-type": "text/plain" }, corpo: "corpo " + SENTINELAS.corpo + " " + SENTINELAS.email,
    });
    conferirLenta(lenta, lenta.recebido, "/lenta/[id]", "POST", 202);
    conferirId("rota lenta", lenta, lenta.recebido);

    // 2. Rota rápida: id do proxy chega, nenhuma linha; duas requisições, dois ids diferentes.
    const rapidas = [];
    for (const n of [1, 2]) {
      const rapida = await caso("rota rápida " + n + " (GET, passar)", "/rapida/" + SENTINELAS.caminho + busca, 200);
      if (rapida.janela.trim() !== "") rapida.problemas.push("requisição normal imprimiu linha");
      conferirId("rota rápida " + n, rapida, rapida.recebido);
      rapidas.push(rapida.recebido);
    }
    if (rapidas[0] === rapidas[1]) falhas.push("duas requisições com o mesmo id");

    // 3. Reescrita do proxy (/sd/... direto vira /sd/host-invalido.invalid/404): o id chega à rota de destino.
    const reescrita = await caso("rota lenta pela reescrita do proxy (/sd)", "/sd/" + SENTINELAS.caminho + busca, 200);
    conferirLenta(reescrita, reescrita.recebido, "/sd/[host]/[...resto]", "GET", 200);
    conferirId("reescrita", reescrita, reescrita.recebido);

    // 4. Rota que lança depois de 1.150 ms: linha lenta (status null) e onRequestError com o MESMO req.
    const falha = await caso("rota lenta que lança (onRequestError)", "/falha/" + SENTINELAS.caminho + busca, 500);
    const lentasDaFalha = linhasLentas(falha.janela);
    const idDaFalha = lentasDaFalha.length === 1 ? lentasDaFalha[0].req : null;
    conferirLenta(falha, idDaFalha, "/falha/[id]", "GET", null);
    const erroDaRequisicao = falha.janela.split("\n").find((l) => l.startsWith("[Kidmais requisição] erro não tratado {"));
    if (!erroDaRequisicao) falha.problemas.push("sem a linha do onRequestError");
    else {
      if (!erroDaRequisicao.includes('"req":"' + idDaFalha + '"')) falha.problemas.push("onRequestError sem o mesmo req da linha lenta");
      if (!erroDaRequisicao.includes('"rota":"/falha/[id]"')) falha.problemas.push("onRequestError sem o modelo da rota");
      if (!erroDaRequisicao.includes('"codigo":"FALHA_EVIDENCIA"')) falha.problemas.push("onRequestError sem o código do erro");
    }
    conferirId("rota que lança", falha, idDaFalha);

    // 5. Falha de serviço (funil da 6a) dentro de rota(): terceiro argumento com req e rota.
    const servico = await caso("falha de serviço (funil da 6a)", "/servico/" + SENTINELAS.caminho + busca, 503);
    const linhaServico = servico.janela.split("\n").find((l) => l.startsWith("[Kidmais Evidência] falha de serviço (status 503) {"));
    const esperado = ' {"req":"' + servico.recebido + '","rota":"/servico/[id]"}';
    if (!linhaServico) servico.problemas.push("sem a linha da falha de serviço");
    else if (!linhaServico.trimEnd().endsWith(esperado)) servico.problemas.push("linha da falha de serviço sem o terceiro argumento esperado" + esperado);
    if (linhasLentas(servico.janela).length) servico.problemas.push("linha lenta numa requisição rápida");
    conferirId("falha de serviço", servico, servico.recebido);

    if (saiu !== null) falhas.push("servidor saiu antes do fim: " + JSON.stringify(saiu));
  } catch (erro) {
    falhas.push("roteiro interrompido na etapa \"" + etapa + "\": " + (erro && erro.message ? erro.message : String(erro)));
  } finally {
    if (servidor) {
      if (saiu === null) servidor.kill();
      for (let i = 0; i < 50 && saiu === null; i++) await esperar(100);
      if (saiu === null && processoVivo(servidor.pid)) {
        spawnSync("taskkill", ["/PID", String(servidor.pid), "/T", "/F"], { stdio: "ignore" });
        await esperar(500);
      }
      const livre = await new Promise((resolve) => {
        const s = net.createServer();
        s.once("error", () => resolve(false));
        s.listen(porta, HOST, () => s.close(() => resolve(true)));
      });
      const vivo = processoVivo(servidor.pid);
      registrar("\n## Encerramento: pid " + servidor.pid + " vivo=" + vivo + "; porta " + porta + " livre=" + livre + "; saída " + JSON.stringify(saiu));
      if (vivo || !livre) falhas.push("encerramento incompleto (pid vivo=" + vivo + ", porta livre=" + livre + ")");
      for (let i = 0; i < 50 && fechados < 2; i++) await esperar(100);
      registrar("streams do servidor fechados: " + (fechados >= 2));
      if (fechados < 2) falhas.push("streams do servidor não fecharam; saída inteira não conferida");
      // Saída INTEIRA: nenhuma sentinela, nem o id forjado do cliente.
      const achadas = Object.entries(SENTINELAS).filter(([, v]) => bruto.includes(v)).map(([k]) => k);
      if (achadas.length) falhas.push("sentinela na saída do servidor: " + achadas.join(", "));
      if (bruto.includes(FORJADO)) falhas.push("id forjado do cliente na saída do servidor");
      registrar("## Saída inteira: sentinelas ausentes (" + Object.keys(SENTINELAS).join(", ") + "): " + (achadas.length === 0) +
        "; id forjado ausente: " + !bruto.includes(FORJADO) + "; ids do proxy vistos: " + idsVistos.length + " (distintos: " + new Set(idsVistos).size + ")");
    } else {
      registrar("\n## Encerramento: servidor não foi iniciado (etapa \"" + etapa + "\")");
    }
    try {
      fs.rmSync(app, { recursive: true, force: true });
    } catch (erro) {
      falhas.push("pasta do app não apagada: " + (erro && erro.message ? erro.message : String(erro)));
    }
    registrar("pasta do app apagada: " + !fs.existsSync(app));
    registrar("## Falhas: " + (falhas.length ? "\n- " + falhas.join("\n- ") : "nenhuma"));
    registrar("## Resultado: " + (falhas.length ? "FALHOU (" + falhas.length + ")" : "PASSOU"));
    fs.mkdirSync(path.dirname(saida), { recursive: true });
    fs.writeFileSync(saida, linhas.join("\n") + "\n");
  }
  return falhas;
}

if (!saida) {
  console.error("uso: node scripts/evidencia-requisicao-next-start.cjs <arquivo-de-saida>");
  process.exitCode = 2;
} else {
  principal().then((falhas) => {
    if (falhas.length > 0) process.exitCode = 1;
  }, (erro) => {
    console.error(erro && erro.stack ? erro.stack : String(erro));
    process.exitCode = 1;
  });
}
