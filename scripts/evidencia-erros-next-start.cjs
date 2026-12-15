/* eslint-disable @typescript-eslint/no-require-imports */
// Observabilidade 6a-2: roteiro de evidência FORA da CI. Gera um app mínimo numa pasta ignorada pelo git
// (.tmp/evidencia-6a2-<pid>, dentro do clone para o Turbopack resolver o node_modules e o instrumentation.ts reais),
// roda `next build` e `next start` (NODE_ENV=production, Node do PATH) e provoca erros em rota, página, server action,
// after() e proxy, com erro sintético tipo pg, objeto simples e texto, cada caso com sentinela própria no dado
// (sentinela-NN@example.test, montada dentro do app a partir de ?caso=NN, para a URL não a conter). Também
// lança fora de requisição (rejeição e exceção síncrona) e lê, de dentro do servidor, os ouvintes de processo (que a
// 6a-2 não toca), o formatador de Error e os bundles carregados. Grava tudo no arquivo de saída, encerra o servidor
// (confirma que o processo saiu e que a porta ficou livre) e apaga a pasta do app. A evidência é gravada sempre, mesmo
// se a preparação, o build ou a leitura do manifesto falharem (com a etapa que falhou).
//
// Uso: node scripts/evidencia-erros-next-start.cjs <arquivo-de-saida>
// Sem rede além de 127.0.0.1; sem banco; nenhuma variável nova.
//
// Código de saída diferente de zero (process.exitCode) quando: uma etapa falha (autoteste do pedido, preparação, build,
// manifesto, start), falta cobertura (alguma das três server actions ausente no manifesto), o /estado não mostra a
// instrumentação ativa (formatador nosso; ouvintes do Next no lugar), algum pedido não chega ao cenário esperado
// (status HTTP e marcador na janela do pedido; falha de conexão e resposta interrompida depois dos cabeçalhos contam como falha),
// o servidor cai ou não sobe (inclusive 'error' do spawn ou do listen do autoteste), o /estado difere da referência
// do next start 16.3.4 (listas ordenadas e contagens dos ouvintes, no início e no fim), ou a saída INTEIRA (conferida
// depois de fechados os streams) traz a sentinela de um caso protegido, uma sentinela desconhecida, a mensagem do erro
// tipo pg ou o detail fora dos resíduos declarados (valor não-Error em rota, after() e fora da requisição).
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const http = require("node:http");
const { spawn, spawnSync } = require("node:child_process");
const { ambienteDoFilho } = require("./evidencia-ambiente.cjs");

const raiz = path.resolve(__dirname, "..");
/** Sentinela de cada caso (sentinela-NN@example.test); as três server actions têm id fixo, as outras rotas recebem ?caso=NN. */
const sentinela = (caso) => "sentinela-" + caso + "@example.test";
const SENTINELA_QUALQUER = /sentinela-([0-9a-z]+)@example\.test/g;
const CASO_DAS_ACOES = { acaoPg: "a1", acaoObjeto: "a2", acaoTexto: "a3" };
/** Referência do next start 16.3.4 (observada na execução de 12/12): listas ordenadas e contagens, iguais no início e no fim. */
const OUVINTES_DE_REFERENCIA = {
  unhandledRejection: ["filteringUnhandledRejectionHandler", "unhandledRejectionListener", "anonimo"],
  uncaughtException: ["anonimo", "logError"],
  contagem: { unhandledRejection: 1, uncaughtException: 2 },
};
const saida = process.argv[2];
const app = path.join(raiz, ".tmp", "evidencia-6a2-" + process.pid);
const linhas = [];
const registrar = (texto) => {
  linhas.push(texto);
  process.stdout.write(texto + "\n");
};

/** Arquivos do app mínimo. Só .js/.mjs (o tsconfig do clone inclui **\/*.ts). */
function arquivosDoApp() {
  const rel = path.relative(app, raiz).split(path.sep).join("/");
  const erros = [
    "// Sentinela própria por caso: o id vem na URL (?caso=NN) e o e-mail só é montado aqui, então a URL nunca o contém.",
    "export const sentinela = (caso) => 'sentinela-' + String(caso) + '@example.test';",
    "export function sintetico(tipo, caso) {",
    "  const EMAIL = sentinela(caso);",
    "  if (tipo === 'objeto') return { code: '23505', severity: 'ERROR', detail: 'Key (email)=(' + EMAIL + ') already exists.' };",
    "  if (tipo === 'texto') return 'falhou para ' + EMAIL;",
    "  return Object.assign(new Error('duplicate key value violates unique constraint \"clientes_email_uk\"'), {",
    "    name: 'error', code: '23505', severity: 'ERROR', detail: 'Key (email)=(' + EMAIL + ') already exists.',",
    "    schema: 'public', table: 'clientes', constraint: 'clientes_email_uk', where: 'SQL ' + EMAIL,",
    "  });",
    "}",
    "",
  ].join("\n");
  return {
    "package.json": JSON.stringify({ name: "evidencia-6a2", private: true, type: "module" }, null, 2) + "\n",
    "next.config.mjs": [
      "const raiz = " + JSON.stringify(raiz.split(path.sep).join("/")) + ";",
      "export default { poweredByHeader: false, turbopack: { root: raiz }, outputFileTracingRoot: raiz, typescript: { ignoreBuildErrors: true } };",
      "",
    ].join("\n"),
    "jsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: rel, paths: { "@/*": ["./*"] } } }, null, 2) + "\n",
    "instrumentation.js": "export { register, onRequestError } from '" + rel + "/instrumentation.ts';\n",
    "erros.js": erros,
    "proxy.js": [
      "import { NextResponse } from 'next/server';",
      "import { sintetico } from './erros.js';",
      "export function proxy(request) {",
      "  const tipo = request.nextUrl.searchParams.get('tipo');",
      "  if (request.nextUrl.pathname === '/proxy-lanca') throw sintetico(tipo, request.nextUrl.searchParams.get('caso'));",
      "  return NextResponse.next();",
      "}",
      "export const config = { matcher: ['/proxy-lanca'] };",
      "",
    ].join("\n"),
    "app/layout.js": "export default function Layout({ children }) { return <html><body>{children}</body></html>; }\n",
    "app/page.js": "export default function Pagina() { return <p>ok</p>; }\n",
    "app/pagina/page.js": [
      "import { sintetico } from '../../erros.js';",
      "export const dynamic = 'force-dynamic';",
      "export default async function Pagina({ searchParams }) {",
      "  const { tipo, caso } = await searchParams;",
      "  throw sintetico(tipo, caso);",
      "}",
      "",
    ].join("\n"),
    "app/rota/route.js": [
      "import { sintetico } from '../../erros.js';",
      "export const dynamic = 'force-dynamic';",
      "export async function GET(request) {",
      "  const p = new URL(request.url).searchParams;",
      "  throw sintetico(p.get('tipo'), p.get('caso'));",
      "}",
      "",
    ].join("\n"),
    "app/depois/route.js": [
      "import { after } from 'next/server';",
      "import { sintetico } from '../../erros.js';",
      "export const dynamic = 'force-dynamic';",
      "export async function GET(request) {",
      "  const p = new URL(request.url).searchParams;",
      "  after(() => { throw sintetico(p.get('tipo'), p.get('caso')); });",
      "  return Response.json({ ok: true });",
      "}",
      "",
    ].join("\n"),
    "app/fora/route.js": [
      "import { sintetico } from '../../erros.js';",
      "export const dynamic = 'force-dynamic';",
      "// Fora do ciclo da requisição: rejeição sem tratamento e exceção síncrona num setTimeout.",
      "export async function GET(request) {",
      "  const url = new URL(request.url);",
      "  const tipo = url.searchParams.get('tipo');",
      "  const caso = url.searchParams.get('caso');",
      "  if (url.searchParams.get('como') === 'rejeicao') Promise.reject(sintetico(tipo, caso));",
      "  else setTimeout(() => { throw sintetico(tipo, caso); }, 1);",
      "  return Response.json({ ok: true });",
      "}",
      "",
    ].join("\n"),
    "app/estado/route.js": [
      "export const dynamic = 'force-dynamic';",
      "const MARCA = Symbol.for('kidmais.erroDoProcesso');",
      "const nome = (l) => (l[MARCA] ? 'nosso:' : '') + (l.name || 'anonimo');",
      "export async function GET() {",
      "  const Module = process.getBuiltinModule('node:module');",
      "  const bundles = Object.keys(Module._cache).filter((f) => /compiled[\\\\/]next-server/.test(f)).map((f) => f.split(/[\\\\/]/).pop());",
      "  const formatador = Error.prototype[Symbol.for('nodejs.util.inspect.custom')];",
      "  return Response.json({",
      "    unhandledRejection: process.listeners('unhandledRejection').map(nome),",
      "    uncaughtException: process.rawListeners('uncaughtException').map(nome),",
      "    contagem: { unhandledRejection: process.listenerCount('unhandledRejection'), uncaughtException: process.listenerCount('uncaughtException') },",
      "    formatadorNosso: Boolean(formatador && formatador[MARCA] === true),",
      "    prepareStackTraceDoNext: (Error.prepareStackTrace && Error.prepareStackTrace.name) || null,",
      "    bundles,",
      "  });",
      "}",
      "",
    ].join("\n"),
    "app/acao/acoes.js": [
      "'use server';",
      "import { sintetico } from '../../erros.js';",
      "const ACAO = " + JSON.stringify(CASO_DAS_ACOES) + ";",
      "export async function acaoPg() { throw sintetico('pg', ACAO.acaoPg); }",
      "export async function acaoObjeto() { throw sintetico('objeto', ACAO.acaoObjeto); }",
      "export async function acaoTexto() { throw sintetico('texto', ACAO.acaoTexto); }",
      "",
    ].join("\n"),
    "app/acao/page.js": [
      "import { acaoPg, acaoObjeto, acaoTexto } from './acoes.js';",
      "export const dynamic = 'force-dynamic';",
      "export default function Pagina() {",
      "  return <div><form action={acaoPg}><button>pg</button></form><form action={acaoObjeto}><button>objeto</button></form><form action={acaoTexto}><button>texto</button></form></div>;",
      "}",
      "",
    ].join("\n"),
  };
}

function portaLivre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/**
 * Um pedido HTTP que sempre conclui. Status 0 = falha: erro de conexão, ou resposta interrompida depois dos cabeçalhos
 * (`aborted`, `error` da resposta, ou `close` antes de `res.complete`), que pode nunca emitir `end`.
 */
function pedir(porta, caminho, { metodo = "GET", cabecalhos = {}, corpo } = {}) {
  return new Promise((resolve) => {
    let concluido = false;
    const concluir = (valor) => {
      if (concluido) return;
      concluido = true;
      resolve(valor);
    };
    const r = http.request({ host: "127.0.0.1", port: porta, path: caminho, method: metodo, headers: cabecalhos }, (res) => {
      const partes = [];
      const interrompida = (motivo) => concluir({ status: 0, corpo: "ERRO resposta interrompida depois dos cabeçalhos (HTTP " + res.statusCode + ", " + motivo + ")" });
      res.on("data", (p) => partes.push(p));
      res.on("end", () => {
        if (res.complete) concluir({ status: res.statusCode, corpo: Buffer.concat(partes).toString("utf8") });
        else interrompida("fim incompleto");
      });
      res.on("aborted", () => interrompida("aborted"));
      res.on("error", (e) => interrompida((e && e.code) || "erro"));
      res.on("close", () => {
        if (!res.complete) interrompida("close");
      });
    });
    r.on("error", (e) => concluir({ status: 0, corpo: "ERRO " + e.code }));
    r.on("close", () => concluir({ status: 0, corpo: "ERRO pedido fechado sem resposta completa" }));
    r.setTimeout(20000, () => r.destroy(new Error("tempo")));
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

/**
 * Autoteste do `pedir`: um servidor local manda os cabeçalhos e parte do corpo e derruba a conexão. O pedido tem de
 * concluir como falha (status 0), sem ficar pendente.
 */
async function autotesteDoPedido() {
  const servidor = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Length": "100" });
    res.write("parcial");
    setTimeout(() => res.socket.destroy(), 20);
  });
  await new Promise((resolve, reject) => {
    servidor.once("error", reject);
    servidor.listen(0, "127.0.0.1", resolve);
  });
  try {
    const limite = new Promise((resolve) => setTimeout(() => resolve({ status: -1, corpo: "PENDENTE" }), 5000).unref());
    return await Promise.race([pedir(servidor.address().port, "/"), limite]);
  } finally {
    servidor.close();
  }
}

async function principal() {
  const falhas = [];
  const resultado = { casos: 0 };
  let etapa = "início";
  let servidor = null;
  let porta = null;
  let saiu = null;
  let erroDoFilho = null;
  let fechados = 0;
  let bruto = "";
  const protegidos = new Map();
  const residuais = new Map();
  try {
    registrar("# Evidência next build + next start (observabilidade 6a-2, fatia reduzida: só o formatador de Error)");
    etapa = "autoteste do pedido (resposta interrompida depois dos cabeçalhos)";
    const auto = await autotesteDoPedido();
    registrar("autoteste do pedido: " + JSON.stringify(auto));
    if (auto.status !== 0) falhas.push("autoteste: resposta interrompida não concluiu como falha (" + JSON.stringify(auto) + ")");

    etapa = "preparação do app";
    fs.rmSync(app, { recursive: true, force: true });
    for (const [arquivo, conteudo] of Object.entries(arquivosDoApp())) {
      fs.mkdirSync(path.dirname(path.join(app, arquivo)), { recursive: true });
      fs.writeFileSync(path.join(app, arquivo), conteudo);
    }
    const next = require.resolve("next/dist/bin/next", { paths: [raiz] });
    const versaoNext = JSON.parse(fs.readFileSync(require.resolve("next/package.json", { paths: [raiz] }), "utf8")).version;
    registrar("data: " + new Date().toISOString() + " | node " + process.version + " | next " + versaoNext);
    registrar("app gerado em " + path.relative(raiz, app) + " (ignorado pelo git; apagado ao fim)");
    const ambiente = ambienteDoFilho(process.env, { NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" });

    etapa = "next build";
    const build = spawnSync(process.execPath, [next, "build"], { cwd: app, env: ambiente, encoding: "utf8", timeout: 600000 });
    registrar("\n## next build: saída " + build.status);
    registrar(((build.stdout || "") + (build.stderr || "")).split("\n").filter((l) => /Turbopack|webpack|Compiled|Route|Proxy|ƒ|○|error|Error/i.test(l)).join("\n"));
    if (build.status !== 0) throw new Error("next build falhou (saída " + build.status + ")");

    etapa = "leitura do manifesto das server actions";
    const manifesto = JSON.parse(fs.readFileSync(path.join(app, ".next", "server", "server-reference-manifest.json"), "utf8"));
    const acoes = Object.entries(manifesto.node || {}).map(([id, info]) => ({ id, nome: info.exportedName || "" }));

    etapa = "next start";
    porta = await portaLivre();
    servidor = spawn(process.execPath, [next, "start", "-p", String(porta), "-H", "127.0.0.1"], { cwd: app, env: ambiente, stdio: ["ignore", "pipe", "pipe"] });
    servidor.stdout.on("data", (p) => { bruto += p.toString("utf8"); });
    servidor.stderr.on("data", (p) => { bruto += p.toString("utf8"); });
    servidor.on("exit", (codigo, sinal) => { saiu = { codigo, sinal }; });
    // Falha ao criar o filho (spawn emite 'error', às vezes sem 'exit'): interrompe a espera e vai para a finalização.
    servidor.on("error", (e) => { erroDoFilho = e; });
    servidor.stdout.on("close", () => { fechados++; });
    servidor.stderr.on("close", () => { fechados++; });
    for (let i = 0; i < 300 && !erroDoFilho && saiu === null && !/Ready in|started server|Local:/.test(bruto); i++) await esperar(200);
    registrar("\n## next start (pid " + servidor.pid + ", porta " + porta + ")\n" + bruto.trimEnd());
    if (erroDoFilho) throw new Error("falha ao iniciar o next start: " + (erroDoFilho.code || erroDoFilho.message));
    if (saiu !== null) throw new Error("next start saiu antes de ficar pronto: " + JSON.stringify(saiu));
    if (!/Ready in|started server|Local:/.test(bruto)) throw new Error("next start não ficou pronto");

    etapa = "pedidos";
    const PG = '[erro {"nome":"error","codigo":"23505"';
    const REQUISICAO = "[Kidmais requisição] erro não tratado";
    let lido = bruto.length;
    let sequencia = 0;
    /**
     * Um pedido: confere status e marcadores (todos precisam aparecer na saída nova da janela do pedido). Cada caso tem
     * sentinela própria (`?caso=NN`, ou o id fixo da server action). `residuo`: a sentinela do caso pode aparecer (valor
     * não-Error em rota, after() e fora da requisição). A ausência das sentinelas dos casos protegidos é conferida na
     * saída INTEIRA, depois de fechados os streams do servidor (finalização), não na janela.
     */
    const caso = async (titulo, caminho, { opcoes, status, marcadores = [], residuo = false, id } = {}) => {
      const idDoCaso = id || String(++sequencia).padStart(2, "0");
      const url = id ? caminho : caminho + (caminho.includes("?") ? "&" : "?") + "caso=" + idDoCaso;
      (residuo ? residuais : protegidos).set(idDoCaso, titulo);
      const r = await pedir(porta, url, opcoes);
      await esperar(700);
      const novo = bruto.slice(lido);
      lido = bruto.length;
      resultado.casos++;
      const naJanela = novo.includes(sentinela(idDoCaso));
      const problemas = [];
      if (r.status === 0) problemas.push("falha no pedido (" + r.corpo + ")");
      else if (r.status !== status) problemas.push("HTTP " + r.status + " (esperado " + status + ")");
      for (const m of marcadores) if (!novo.includes(m)) problemas.push("sem o marcador " + JSON.stringify(m));
      if (saiu) problemas.push("servidor saiu");
      for (const p of problemas) falhas.push(titulo + ": " + p);
      registrar("\n## [" + idDoCaso + "] " + titulo + " -> HTTP " + r.status + " | " + (residuo ? "resíduo declarado" : "protegido") +
        " | sentinela na janela: " + naJanela + (problemas.length ? " | FALHA: " + problemas.join("; ") : " | ok"));
      registrar(novo.trimEnd() || "(nenhuma linha)");
      return r;
    };
    /** O /estado tem de mostrar o formatador nosso e as listas ordenadas e contagens iguais à referência do next start 16.3.4. */
    const conferirEstado = (titulo, r) => {
      registrar("estado: " + r.corpo);
      let e = null;
      try {
        e = JSON.parse(r.corpo);
      } catch {
        falhas.push(titulo + ": /estado não é JSON");
        return;
      }
      if (e.formatadorNosso !== true) falhas.push(titulo + ": formatador de Error não é o nosso");
      for (const chave of Object.keys(OUVINTES_DE_REFERENCIA)) {
        const obtido = JSON.stringify(e[chave]);
        const esperado = JSON.stringify(OUVINTES_DE_REFERENCIA[chave]);
        if (obtido !== esperado) falhas.push(titulo + ": " + chave + " " + obtido + " diferente da referência " + esperado);
      }
    };
    conferirEstado("estado inicial", await caso("estado inicial (antes de qualquer erro)", "/estado", { status: 200 }));
    const TIPOS = ["pg", "objeto", "texto"];
    for (const tipo of TIPOS) {
      await caso("rota que lança (" + tipo + ")", "/rota?tipo=" + tipo, { status: 500, marcadores: tipo === "pg" ? [PG, REQUISICAO] : [REQUISICAO], residuo: tipo !== "pg" });
    }
    // Página, server action e proxy: o Next embrulha objeto/texto num Error; tem de sair limpo nos três tipos.
    for (const tipo of TIPOS) await caso("página que lança (" + tipo + ")", "/pagina?tipo=" + tipo, { status: 500, marcadores: [tipo === "pg" ? PG : "[erro {", REQUISICAO] });
    const NOMES_DAS_ACOES = ["acaoPg", "acaoObjeto", "acaoTexto"];
    for (const nome of NOMES_DAS_ACOES) {
      const acao = acoes.find((a) => a.nome === nome);
      if (!acao) {
        falhas.push("server action " + nome + " ausente no manifesto (falta cobertura)");
        continue;
      }
      await caso("server action que lança (" + nome + ")", "/acao", {
        opcoes: { metodo: "POST", cabecalhos: { "Next-Action": acao.id, "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component" }, corpo: "[]" },
        status: 500, marcadores: [nome === "acaoPg" ? PG : "[erro {", REQUISICAO + ' {"digest"', '"tipo":"action"'], id: CASO_DAS_ACOES[nome],
      });
    }
    for (const tipo of TIPOS) {
      await caso("after() que lança (" + tipo + ")", "/depois?tipo=" + tipo, { status: 200, marcadores: ["An error occurred in a function passed to `after()`: " + (tipo === "pg" ? PG : "")], residuo: tipo !== "pg" });
    }
    for (const tipo of TIPOS) await caso("proxy que lança (" + tipo + ")", "/proxy-lanca?tipo=" + tipo, { status: 500, marcadores: [tipo === "pg" ? PG : '[erro {"nome":"Error"}]'] });
    // Fora da requisição: Error formatado; objeto/texto saem crus na linha do Next (resíduo declarado).
    for (const tipo of TIPOS) {
      await caso("rejeição fora da requisição (" + tipo + ")", "/fora?como=rejeicao&tipo=" + tipo, {
        status: 200, marcadores: ["unhandledRejection: " + (tipo === "pg" ? PG : ""), "[Kidmais processo] rejeição não tratada"], residuo: tipo !== "pg",
      });
    }
    for (const tipo of TIPOS) {
      await caso("exceção síncrona fora da requisição (" + tipo + ")", "/fora?como=excecao&tipo=" + tipo, {
        status: 200, marcadores: ["uncaughtException:  " + (tipo === "pg" ? PG : "")], residuo: tipo !== "pg",
      });
    }
    conferirEstado("estado final", await caso("estado final (depois das requisições)", "/estado", { status: 200 }));
    if (saiu !== null) falhas.push("servidor saiu antes do fim: " + JSON.stringify(saiu));
    registrar("\n## Pedidos: " + resultado.casos + "; servidor vivo até o fim: " + (saiu === null));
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
        s.listen(porta, "127.0.0.1", () => s.close(() => resolve(true)));
      });
      const vivo = processoVivo(servidor.pid);
      registrar("\n## Encerramento: pid " + servidor.pid + " vivo=" + vivo + "; porta " + porta + " livre=" + livre + "; saída " + JSON.stringify(saiu));
      if (vivo || !livre) falhas.push("encerramento incompleto (pid vivo=" + vivo + ", porta livre=" + livre + ")");
      // Saída INTEIRA, depois de fechados os streams: nenhuma sentinela de caso protegido, nenhuma desconhecida, nenhuma
      // mensagem do Error tipo pg, e toda linha com o detail do pg pertence a um resíduo declarado.
      for (let i = 0; i < 50 && fechados < 2; i++) await esperar(100);
      registrar("streams do servidor fechados: " + (fechados >= 2));
      if (fechados < 2) falhas.push("streams do servidor não fecharam; saída inteira não conferida");
      const vistos = new Set([...bruto.matchAll(SENTINELA_QUALQUER)].map((m) => m[1]));
      for (const [id, titulo] of protegidos) if (vistos.has(id)) falhas.push("[" + id + "] " + titulo + ": sentinela do caso protegido na saída");
      for (const id of vistos) if (!protegidos.has(id) && !residuais.has(id)) falhas.push("sentinela desconhecida na saída: " + sentinela(id));
      if (/duplicate key/.test(bruto)) falhas.push("mensagem do erro tipo pg (duplicate key) na saída");
      const linhasComDetail = bruto.split("\n").filter((l) => /Key \(email\)|already exists/.test(l));
      for (const l of linhasComDetail) {
        const ids = [...l.matchAll(SENTINELA_QUALQUER)].map((m) => m[1]);
        if (!ids.length || ids.some((id) => !residuais.has(id))) falhas.push("linha com detail fora dos resíduos: " + l.slice(0, 160));
      }
      const residuosVistos = [...residuais].filter(([id]) => vistos.has(id)).map(([id, titulo]) => "[" + id + "] " + titulo);
      registrar("## Saída inteira: " + protegidos.size + " casos protegidos sem a sentinela: " + [...protegidos.keys()].every((id) => !vistos.has(id)) +
        "; resíduo declarado visto (" + residuosVistos.length + " de " + residuais.size + "): " + (residuosVistos.join("; ") || "nenhum"));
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
  console.error("uso: node scripts/evidencia-erros-next-start.cjs <arquivo-de-saida>");
  process.exitCode = 2;
} else {
  principal().then((falhas) => {
    if (falhas.length > 0) process.exitCode = 1;
  }, (erro) => {
    // Só a gravação da evidência pode chegar aqui.
    console.error(erro && erro.stack ? erro.stack : String(erro));
    process.exitCode = 1;
  });
}
