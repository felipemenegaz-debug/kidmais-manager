/* eslint-disable @typescript-eslint/no-require-imports */
// Observabilidade 6a-2: roteiro de evidência FORA da CI. Gera um app mínimo numa pasta ignorada pelo git
// (.tmp/evidencia-6a2-<pid>, dentro do clone para o Turbopack resolver o node_modules e o instrumentation.ts reais),
// roda `next build` e `next start` (NODE_ENV=production, Node do PATH) e provoca erros em rota, página, server action,
// after() e proxy, com erro sintético tipo pg (detail com sintetico@example.test), objeto simples e texto. Também
// lança fora de requisição (rejeição e exceção síncrona) e lê, de dentro do servidor, a ordem dos ouvintes de
// processo, o formatador de Error e os bundles carregados. Grava tudo no arquivo de saída e encerra o servidor
// (confirma que o processo saiu e que a porta ficou livre) e apaga a pasta do app.
//
// Uso: node scripts/evidencia-erros-next-start.cjs <arquivo-de-saida>
// Sem rede além de 127.0.0.1; sem banco; nenhuma variável nova.
//
// Código de saída diferente de zero (process.exitCode) quando: falta cobertura (alguma das três server actions ausente
// no manifesto), o /estado não mostra a instrumentação ativa (formatador nosso, ouvinte de rejeição do Next e os de
// uncaughtException envolvidos), algum pedido não chega ao cenário esperado (status HTTP e marcador na saída; falha de
// conexão conta como falha), o servidor cai, ou há dado sintético na saída FORA dos resíduos declarados (rota e
// after() com objeto/texto, que são resíduo esperado).
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const http = require("node:http");
const { spawn, spawnSync } = require("node:child_process");

const raiz = path.resolve(__dirname, "..");
const EMAIL = "sintetico@example.test";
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
    "export const EMAIL = " + JSON.stringify(EMAIL) + ";",
    "export function sintetico(tipo) {",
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
      "  if (request.nextUrl.pathname === '/proxy-lanca') throw sintetico(tipo);",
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
      "  const { tipo } = await searchParams;",
      "  throw sintetico(tipo);",
      "}",
      "",
    ].join("\n"),
    "app/rota/route.js": [
      "import { sintetico } from '../../erros.js';",
      "export const dynamic = 'force-dynamic';",
      "export async function GET(request) {",
      "  throw sintetico(new URL(request.url).searchParams.get('tipo'));",
      "}",
      "",
    ].join("\n"),
    "app/depois/route.js": [
      "import { after } from 'next/server';",
      "import { sintetico } from '../../erros.js';",
      "export const dynamic = 'force-dynamic';",
      "export async function GET(request) {",
      "  const tipo = new URL(request.url).searchParams.get('tipo');",
      "  after(() => { throw sintetico(tipo); });",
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
      "  if (url.searchParams.get('como') === 'rejeicao') Promise.reject(sintetico(tipo));",
      "  else setTimeout(() => { throw sintetico(tipo); }, 1);",
      "  return Response.json({ ok: true });",
      "}",
      "",
    ].join("\n"),
    "app/estado/route.js": [
      "export const dynamic = 'force-dynamic';",
      "const ORIGINAL = Symbol.for('kidmais.erroDoProcesso.original');",
      "const MARCA = Symbol.for('kidmais.erroDoProcesso');",
      "const nome = (l) => { const o = l[ORIGINAL]; return (o ? 'inv:' : '') + (l[MARCA] && !o ? 'nosso:' : '') + ((o || l).name || 'anonimo'); };",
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
      "export async function acaoPg() { throw sintetico('pg'); }",
      "export async function acaoObjeto() { throw sintetico('objeto'); }",
      "export async function acaoTexto() { throw sintetico('texto'); }",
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

function pedir(porta, caminho, { metodo = "GET", cabecalhos = {}, corpo } = {}) {
  return new Promise((resolve) => {
    const r = http.request({ host: "127.0.0.1", port: porta, path: caminho, method: metodo, headers: cabecalhos }, (res) => {
      const partes = [];
      res.on("data", (p) => partes.push(p));
      res.on("end", () => resolve({ status: res.statusCode, corpo: Buffer.concat(partes).toString("utf8") }));
    });
    r.on("error", (e) => resolve({ status: 0, corpo: "ERRO " + e.code }));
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

async function principal() {
  fs.rmSync(app, { recursive: true, force: true });
  for (const [arquivo, conteudo] of Object.entries(arquivosDoApp())) {
    fs.mkdirSync(path.dirname(path.join(app, arquivo)), { recursive: true });
    fs.writeFileSync(path.join(app, arquivo), conteudo);
  }
  const next = require.resolve("next/dist/bin/next", { paths: [raiz] });
  const versaoNext = JSON.parse(fs.readFileSync(require.resolve("next/package.json", { paths: [raiz] }), "utf8")).version;
  registrar("# Evidência next build + next start (observabilidade 6a-2)");
  registrar("data: " + new Date().toISOString() + " | node " + process.version + " | next " + versaoNext);
  registrar("app gerado em " + path.relative(raiz, app) + " (ignorado pelo git; apagado ao fim)");
  const ambiente = { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" };
  const build = spawnSync(process.execPath, [next, "build"], { cwd: app, env: ambiente, encoding: "utf8", timeout: 600000 });
  registrar("\n## next build: saída " + build.status);
  registrar((build.stdout + build.stderr).split("\n").filter((l) => /Turbopack|webpack|Compiled|Route|Proxy|ƒ|○|error|Error/i.test(l)).join("\n"));
  if (build.status !== 0) throw new Error("next build falhou: " + (build.stdout + build.stderr).slice(-3000));
  const manifesto = JSON.parse(fs.readFileSync(path.join(app, ".next", "server", "server-reference-manifest.json"), "utf8"));
  const acoes = Object.entries(manifesto.node || {}).map(([id, info]) => ({ id, nome: info.exportedName || "" }));

  const porta = await portaLivre();
  const servidor = spawn(process.execPath, [next, "start", "-p", String(porta), "-H", "127.0.0.1"], { cwd: app, env: ambiente, stdio: ["ignore", "pipe", "pipe"] });
  let bruto = "";
  servidor.stdout.on("data", (p) => { bruto += p.toString("utf8"); });
  servidor.stderr.on("data", (p) => { bruto += p.toString("utf8"); });
  let saiu = null;
  servidor.on("exit", (codigo, sinal) => { saiu = { codigo, sinal }; });
  const resultado = { vazamentos: [], residuos: [], casos: 0 };
  const falhas = [];
  const PG = '[erro {"nome":"error","codigo":"23505"';
  const REQUISICAO = "[Kidmais requisição] erro não tratado";
  try {
    for (let i = 0; i < 300 && !/Ready in|started server|Local:/.test(bruto); i++) await esperar(200);
    registrar("\n## next start (pid " + servidor.pid + ", porta " + porta + ")\n" + bruto.trimEnd());
    if (!/Ready in|started server|Local:/.test(bruto)) falhas.push("next start não ficou pronto");
    let lido = bruto.length;
    /**
     * Um pedido: confere status e marcadores (todos precisam aparecer na saída nova). `residuo`: dado sintético na saída
     * é o resíduo declarado (rota e after() com objeto/texto), não falha.
     */
    const caso = async (titulo, caminho, { opcoes, status, marcadores = [], residuo = false } = {}) => {
      const r = await pedir(porta, caminho, opcoes);
      await esperar(700);
      const novo = bruto.slice(lido);
      lido = bruto.length;
      resultado.casos++;
      const vazou = novo.includes(EMAIL) || /Key \(email\)|duplicate key|already exists/.test(novo);
      if (vazou) (residuo ? resultado.residuos : resultado.vazamentos).push(titulo);
      const problemas = [];
      if (r.status === 0) problemas.push("falha de conexão (" + r.corpo + ")");
      else if (r.status !== status) problemas.push("HTTP " + r.status + " (esperado " + status + ")");
      for (const m of marcadores) if (!novo.includes(m)) problemas.push("sem o marcador " + JSON.stringify(m));
      if (vazou && !residuo) problemas.push("dado sintético fora dos resíduos declarados");
      if (saiu) problemas.push("servidor saiu");
      for (const p of problemas) falhas.push(titulo + ": " + p);
      registrar("\n## " + titulo + " -> HTTP " + r.status + (vazou ? (residuo ? " | dado sintético (resíduo declarado)" : " | VAZOU dado sintético") : " | sem dado sintético") +
        (problemas.length ? " | FALHA: " + problemas.join("; ") : " | ok"));
      registrar(novo.trimEnd() || "(nenhuma linha)");
      return r;
    };
    /** O /estado precisa mostrar a instrumentação ativa: formatador nosso e os ouvintes do Next envolvidos. */
    const conferirEstado = (titulo, r) => {
      registrar("estado: " + r.corpo);
      let e = null;
      try {
        e = JSON.parse(r.corpo);
      } catch {
        falhas.push(titulo + ": /estado não é JSON");
        return;
      }
      const esperado = {
        formatadorNosso: e.formatadorNosso === true,
        rejeicaoDoNextEnvolvida: Array.isArray(e.unhandledRejection) && e.unhandledRejection.includes("inv:unhandledRejectionListener") && !e.unhandledRejection.includes("unhandledRejectionListener"),
        filtroPrimeiro: Array.isArray(e.unhandledRejection) && e.unhandledRejection[0] === "filteringUnhandledRejectionHandler",
        excecoesEnvolvidas: Array.isArray(e.uncaughtException) && e.uncaughtException.length === 2 && e.uncaughtException.every((n) => n.startsWith("inv:")) && e.uncaughtException.includes("inv:logError"),
      };
      for (const [nome, ok] of Object.entries(esperado)) if (!ok) falhas.push(titulo + ": instrumentação inativa (" + nome + ")");
    };
    conferirEstado("estado inicial", await caso("estado inicial (antes de qualquer erro)", "/estado", { status: 200 }));
    const TIPOS = ["pg", "objeto", "texto"];
    for (const tipo of TIPOS) {
      await caso("rota que lança (" + tipo + ")", "/rota?tipo=" + tipo, { status: 500, marcadores: tipo === "pg" ? [PG, REQUISICAO] : [REQUISICAO], residuo: tipo !== "pg" });
    }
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
        status: 500, marcadores: [nome === "acaoPg" ? PG : "[erro {", REQUISICAO + ' {"digest"', '"tipo":"action"'],
      });
    }
    for (const tipo of TIPOS) {
      await caso("after() que lança (" + tipo + ")", "/depois?tipo=" + tipo, { status: 200, marcadores: ["An error occurred in a function passed to `after()`: " + (tipo === "pg" ? PG : "")], residuo: tipo !== "pg" });
    }
    for (const tipo of TIPOS) await caso("proxy que lança (" + tipo + ")", "/proxy-lanca?tipo=" + tipo, { status: 500, marcadores: [tipo === "pg" ? PG : '[erro {"nome":"Error"}]'] });
    const VALOR = { pg: PG, objeto: '[valor não-Error] {"nome":"object","codigo":"23505","severidade":"ERROR"}', texto: '[valor não-Error] {"nome":"string"}' };
    for (const tipo of TIPOS) {
      await caso("rejeição fora da requisição (" + tipo + ")", "/fora?como=rejeicao&tipo=" + tipo, { status: 200, marcadores: ["unhandledRejection: " + VALOR[tipo], "[Kidmais processo] rejeição não tratada"] });
    }
    for (const tipo of TIPOS) {
      await caso("exceção síncrona fora da requisição (" + tipo + ")", "/fora?como=excecao&tipo=" + tipo, { status: 200, marcadores: ["uncaughtException:  " + VALOR[tipo]] });
    }
    conferirEstado("estado final", await caso("estado final (depois das requisições)", "/estado", { status: 200 }));
    if (saiu !== null) falhas.push("servidor saiu antes do fim: " + JSON.stringify(saiu));
    registrar("\n## Resumo: " + resultado.casos + " pedidos; servidor vivo até o fim: " + (saiu === null) +
      "; resíduo declarado (rota e after() com objeto/texto): " + (resultado.residuos.length ? resultado.residuos.join("; ") : "nenhum") +
      "; dado sintético FORA dos resíduos: " + (resultado.vazamentos.length ? resultado.vazamentos.join("; ") : "nenhum"));
    registrar("## Falhas: " + (falhas.length ? "\n- " + falhas.join("\n- ") : "nenhuma"));
  } catch (erro) {
    falhas.push("roteiro interrompido: " + (erro && erro.message ? erro.message : String(erro)));
    throw erro;
  } finally {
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
    fs.rmSync(app, { recursive: true, force: true });
    registrar("pasta do app apagada: " + !fs.existsSync(app));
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
    console.error(erro && erro.stack ? erro.stack : String(erro));
    fs.rmSync(app, { recursive: true, force: true });
    process.exitCode = 1;
  });
}
