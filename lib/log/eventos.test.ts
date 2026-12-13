import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { CODIGO, EVENTOS, MOTIVOS_RECUSA_DISPONIBILIDADE, OMITIDO, PREFIXOS_DECLARADOS, declaracaoDoEvento } from "./eventos.ts";
import { linhaDeLog, registrar } from "./registro.ts";
import { arquivosDoServidor } from "../arquitetura/arquivos-do-servidor.ts";

/**
 * Tabela de eventos (observabilidade 6b-2b, 13/12/2026): validadores de lista fechada por evento, lote piloto das 33
 * linhas de app/api e a regra de que toda chamada registrar() em app/api usa um par declarado.
 */

const ID = "0b5f2a4e-6c1d-4e8f-9a2b-3c4d5e6f7a8b";
const EMPRESA = "aaaaaaaa-1111-4222-8333-444444444444";
const SENTINELA = "Falha ao gravar maria@exemplo.com.br CPF 12345678901";

function jsonDaLinha(linha: string): Record<string, unknown> {
  return JSON.parse(linha.slice(linha.indexOf("{")));
}

/** Um valor válido por chave (para o evento dado). */
function valido(chave: string, motivos?: readonly string[]): unknown {
  switch (chave) {
    case "erro": return Object.assign(new Error(SENTINELA), { code: "23505" });
    case "status": return 503;
    case "ms": return 1500;
    case "metodo": return "GET";
    case "codigo": return "CODIGO_VALIDO";
    case "motivo": return motivos?.[0];
    default: throw new Error(chave);
  }
}

test("tabela: bem formada (par único, chaves conhecidas sem repetição, motivo com enumeração, literais no formato)", () => {
  const pares = new Set<string>();
  for (const e of EVENTOS) {
    const par = `${e.prefixo} ${e.evento}`;
    assert.ok(!pares.has(par), `par repetido: ${par}`);
    pares.add(par);
    assert.match(e.prefixo, /^\[[^\]\s][^\]]{0,58}[^\]\s]\]$/, par);
    assert.match(e.evento, /^[a-zà-ÿ][A-Za-zÀ-ÿ0-9 _-]{0,59}$/, par);
    assert.ok(e.chaves.length > 0, `${par}: sem chaves`);
    assert.equal(new Set(e.chaves).size, e.chaves.length, `${par}: chave repetida`);
    for (const c of e.chaves) assert.ok(["erro", "status", "codigo", "motivo", "metodo", "ms"].includes(c), `${par}: chave ${c}`);
    assert.ok(!e.chaves.some((c) => ["req", "rota", "empresa"].includes(c as string)), `${par}: req/rota/empresa só do contexto`);
    assert.equal(e.chaves.includes("motivo"), Array.isArray(e.motivos) && e.motivos.length > 0, `${par}: motivo exige enumeração e vice-versa`);
    for (const m of e.motivos ?? []) assert.match(m, /^[a-zà-ÿ][a-zà-ÿ0-9 _-]{0,59}$/, `${par}: motivo ${m}`);
    // metodo e ms só nos eventos que já existiam na 6b-1 (linha lenta e funis de lib/http/erros-do-servidor.ts).
    if (e.chaves.includes("metodo") || e.chaves.includes("ms")) {
      assert.ok(["[Kidmais requisição] lenta", "[Kidmais requisição] erro não tratado", "[Kidmais processo] rejeição não tratada"].includes(par), par);
    }
    // aceitaNulo (null em metodo/status/ms) só nesses três eventos da 6b-1.
    if (e.aceitaNulo !== undefined) {
      assert.equal(e.aceitaNulo, true, par);
      assert.ok(["[Kidmais requisição] lenta", "[Kidmais requisição] erro não tratado", "[Kidmais processo] rejeição não tratada"].includes(par), par);
    }
    assert.ok(PREFIXOS_DECLARADOS.has(e.prefixo));
    assert.equal(declaracaoDoEvento(e.prefixo, e.evento), e);
  }
  assert.equal(declaracaoDoEvento("[Festa]", "outro"), undefined);
  assert.equal(declaracaoDoEvento(null, "erro não tratado"), undefined);
});

test("6b-1 continua: lenta e os funis de erros-do-servidor com metodo, status, ms e erro", () => {
  for (const [p, e] of [["[Kidmais requisição]", "lenta"], ["[Kidmais requisição]", "erro não tratado"], ["[Kidmais processo]", "rejeição não tratada"]]) {
    assert.deepEqual(declaracaoDoEvento(p, e)?.chaves, ["metodo", "status", "ms", "erro"], `${p} ${e}`);
    assert.equal(declaracaoDoEvento(p, e)?.aceitaNulo, true, `${p} ${e}`);
  }
  const ctx = { req: ID, rota: "/api/x/[id]", metodo: "GET" as const, empresa: EMPRESA };
  // A linha lenta habitual (sem erro) continua igual à da 6b-1.
  assert.equal(
    linhaDeLog("[Kidmais requisição]", "lenta", { metodo: "GET", status: 200, ms: 1500 }, ctx),
    `[Kidmais requisição] lenta {"req":"${ID}","rota":"/api/x/[id]","metodo":"GET","status":200,"ms":1500,"empresa":"${EMPRESA}"}`,
  );
  // Com erro fornecido, a lenta mantém a chave `erro` da 6b-1, na forma segura (sem a mensagem).
  const comErro = jsonDaLinha(linhaDeLog("[Kidmais requisição]", "lenta", { metodo: "GET", status: 500, ms: 1500, erro: new Error(SENTINELA) }));
  assert.deepEqual(Object.keys(comErro), ["metodo", "status", "ms", "erro"]);
  assert.equal(typeof comErro.erro, "object");
  assert.ok(!JSON.stringify(comErro).includes("maria") && !JSON.stringify(comErro).includes("12345678901"), JSON.stringify(comErro));
  assert.notEqual(linhaDeLog("[Kidmais requisição]", "lenta", { erro: new Error("x") }), "[Kidmais requisição] lenta {}");
});

test("status null: preservado nos três eventos da 6b-1; nos do piloto vira [omitido]", () => {
  const nulos = { metodo: null, status: null, ms: null };
  for (const [p, e] of [["[Kidmais requisição]", "lenta"], ["[Kidmais requisição]", "erro não tratado"], ["[Kidmais processo]", "rejeição não tratada"]]) {
    assert.deepEqual(jsonDaLinha(linhaDeLog(p, e, nulos)), nulos, `${p} ${e}`);
  }
  assert.equal(linhaDeLog("[Asaas webhook]", "serviço respondeu", { status: null }), `[Asaas webhook] serviço respondeu {"status":"${OMITIDO}"}`);
  for (const e of EVENTOS) {
    if (e.aceitaNulo || !e.chaves.includes("status")) continue;
    assert.equal(jsonDaLinha(linhaDeLog(e.prefixo, e.evento, { status: null })).status, OMITIDO, `${e.prefixo} ${e.evento}`);
    assert.equal(jsonDaLinha(linhaDeLog(e.prefixo, e.evento, { status: 503 })).status, 503, `${e.prefixo} ${e.evento}`);
  }
});

test("CODIGO: formato estrito; 8 dígitos seguidos também viram [omitido]", () => {
  for (const ok of ["A", "INDISPONIVEL", "SQLSTATE_23505", "ATENDIMENTO_FALHOU", `A${"B".repeat(59)}`]) assert.ok(CODIGO.test(ok), ok);
  for (const ruim of ["", "a", "1ABC", "TypeError", "COM ESPACO", `A${"B".repeat(60)}`, "ÇÃO"]) assert.ok(!CODIGO.test(ruim), ruim);
  const linha = linhaDeLog("[marketing-simulado]", "configuração ausente", { codigo: "CPF_12345678901" });
  assert.equal(jsonDaLinha(linha).codigo, OMITIDO);
});

for (const e of EVENTOS) {
  const par = `${e.prefixo} ${e.evento}`;
  test(`evento ${par}: chaves declaradas, validadores fechados, nada de texto livre`, () => {
    const campos: Record<string, unknown> = {};
    for (const c of e.chaves) campos[c] = valido(c, e.motivos);
    // Chaves não declaradas (inclusive as que existem em outros eventos) somem.
    const extras = { usuario: "maria@exemplo.com.br", mensagem: SENTINELA, req: "x", rota: "/api/clientes/123", empresa: "x" } as Record<string, unknown>;
    for (const c of ["erro", "status", "codigo", "motivo", "metodo", "ms"]) if (!e.chaves.includes(c as never)) extras[c] = valido(c, ["fila cheia"]);
    const linha = linhaDeLog(e.prefixo, e.evento, { ...extras, ...campos });
    assert.ok(linha.startsWith(`${par} {`), linha);
    const dados = jsonDaLinha(linha);
    assert.deepEqual(Object.keys(dados), [...e.chaves], linha);
    for (const proibido of ["maria", "12345678901", "Falha ao gravar", "/api/clientes"]) assert.ok(!linha.includes(proibido), `vazou ${proibido}: ${linha}`);
    if (e.chaves.includes("erro")) assert.equal((dados.erro as Record<string, unknown>).codigo, "23505");

    // Valor fora do validador de cada chave vira [omitido] (o `erro` nunca vira texto: sai a forma segura).
    const ruins: Record<string, unknown> = {
      status: "503", ms: 1.5, metodo: "PROPFIND", codigo: "codigo minúsculo", motivo: "fila cheia (503 DISPONIBILIDADE_OCUPADA)",
    };
    for (const c of e.chaves) {
      if (c === "erro") {
        const comTexto = jsonDaLinha(linhaDeLog(e.prefixo, e.evento, { erro: SENTINELA }));
        assert.ok(!JSON.stringify(comTexto).includes("maria"), "texto livre no erro não sai");
        continue;
      }
      const d = jsonDaLinha(linhaDeLog(e.prefixo, e.evento, { ...campos, [c]: ruins[c] }));
      assert.equal(d[c], OMITIDO, `${par}: ${c}`);
    }

    // Com contexto: req e rota antes, empresa no fim, nunca dos campos.
    const ctx = { req: ID, rota: "/api/x/[id]", metodo: "POST" as const, empresa: EMPRESA };
    assert.deepEqual(Object.keys(jsonDaLinha(linhaDeLog(e.prefixo, e.evento, { ...extras, ...campos }, ctx))), ["req", "rota", ...e.chaves, "empresa"]);
  });
}

test("evento fora da tabela sai só com o contexto; prefixo fora da lista e do formato vira [Kidmais log]", () => {
  const campos = { erro: new Error(SENTINELA), status: 500, codigo: "X", motivo: "fila cheia", metodo: "GET", ms: 10 };
  assert.equal(linhaDeLog("[Festa]", "outro evento", campos), "[Festa] outro evento {}");
  assert.equal(linhaDeLog("[Kidmais teste]", "evento", campos), "[Kidmais teste] evento {}");
  const ctx = { req: ID, rota: "/api/x/[id]", metodo: "GET" as const, empresa: EMPRESA };
  assert.equal(linhaDeLog("[Festa]", "outro evento", campos, ctx), `[Festa] outro evento {"req":"${ID}","rota":"/api/x/[id]","empresa":"${EMPRESA}"}`);
  // Prefixo fora da lista declarada e do formato [Kidmais …]: marcador fixo, e o par deixa de ser declarado (sem campos).
  assert.equal(linhaDeLog("[Festas]", "erro não tratado", campos), "[Kidmais log] erro não tratado {}");
  assert.equal(linhaDeLog("maria@exemplo.com.br", "erro não tratado", campos), "[Kidmais log] erro não tratado {}");
  assert.equal(linhaDeLog("[Festa] ", "erro não tratado", campos), "[Kidmais log] erro não tratado {}");
  // Evento fora do formato: marcador fixo `evento`.
  assert.equal(linhaDeLog("[Festa]", "Erro Não Tratado", campos), "[Festa] evento {}");
  assert.equal(linhaDeLog("[Festa]", `erro ${SENTINELA}`, campos), "[Festa] evento {}");
});

test("motivo: só a enumeração do evento (recusas da disponibilidade)", () => {
  assert.deepEqual([...MOTIVOS_RECUSA_DISPONIBILIDADE], ["fila cheia", "pedido cancelado antes da admissão", "consulta cancelada pelo cliente"]);
  for (const m of MOTIVOS_RECUSA_DISPONIBILIDADE) {
    assert.equal(jsonDaLinha(linhaDeLog("[Kidmais Disponibilidade API]", "recusa", { motivo: m, status: 500 })).motivo, m);
  }
  for (const ruim of ["Fila cheia", "fila cheia ", "outro", 1, null, ["fila cheia"]]) {
    assert.equal(jsonDaLinha(linhaDeLog("[Kidmais Disponibilidade API]", "recusa", { motivo: ruim })).motivo, OMITIDO, String(ruim));
  }
});

test("registrar com nível erro usa console.error com a linha inteira (um argumento só)", (t) => {
  const chamadas: unknown[][] = [];
  t.mock.method(console, "error", (...args: unknown[]) => { chamadas.push(args); });
  registrar("[Asaas webhook]", "serviço respondeu", { status: 503 }, "erro");
  assert.deepEqual(chamadas, [['[Asaas webhook] serviço respondeu {"status":503}']]);
});

// ----- Lote piloto de app/api (as 33 linhas) e a regra das chamadas -----

/** As 33 linhas do piloto: arquivo, prefixo e evento esperados, em ordem de aparição no arquivo. */
const PILOTO_6B2B: ReadonlyArray<readonly [string, string, string]> = [
  ["app/api/admin/configuracoes/perfil-empresa/route.ts", "[PerfilEmpresa]", "erro não tratado"],
  ["app/api/admin/configuracoes/usuarios/route.ts", "[UsuariosAdmin]", "erro não tratado"],
  ["app/api/admin/contratos/pdf/route.ts", "[Kidmais Contratos PDF Admin]", "erro não tratado"],
  ["app/api/admin/contratos/resumo/route.ts", "[Kidmais Resumo Contratação PDF Admin]", "erro não tratado"],
  ["app/api/admin/contratos/route.ts", "[Kidmais Contratos API]", "erro não tratado"],
  ["app/api/admin/fechamentos/[fechamentoId]/revisao/route.ts", "[Revisão comercial]", "erro não tratado"],
  ["app/api/admin/festas/route.ts", "[Festa]", "erro não tratado"],
  ["app/api/admin/festas/[festaId]/area-familia/route.ts", "[Kidmais Área da família]", "configuração ausente"],
  ["app/api/admin/inteligencia/modelo-contrato/route.ts", "[Kidmais IA]", "leitura do contrato indisponível"],
  ["app/api/admin/inteligencia/modelo-contrato/route.ts", "[Kidmais IA]", "leitura do contrato falhou"],
  ["app/api/admin/inteligencia/tabela-precos/route.ts", "[Kidmais IA]", "leitura da tabela indisponível"],
  ["app/api/admin/inteligencia/tabela-precos/route.ts", "[Kidmais IA]", "leitura da tabela falhou"],
  ["app/api/contratos/route-utils.ts", "[Kidmais Contrato Público]", "erro não tratado"],
  ["app/api/disponibilidade/route.ts", "[Kidmais Disponibilidade API]", "recusa"],
  ["app/api/disponibilidade/route.ts", "[Kidmais Disponibilidade API]", "erro não tratado"],
  ["app/api/endereco/consultar-cep/route.ts", "[Kidmais Endereço API]", "erro ao consultar CEP"],
  ["app/api/fechamentos/route.ts", "[Kidmais Fechamentos API]", "diagnóstico da preferência falhou"],
  ["app/api/fechamentos/route.ts", "[Kidmais Fechamentos API]", "erro não tratado"],
  ["app/api/identidade/confirmar-codigo/route.ts", "[Kidmais Identidade API]", "erro não tratado ao confirmar código"],
  ["app/api/identidade/consultar-cpf/route.ts", "[Kidmais Identidade API]", "erro não tratado"],
  ["app/api/identidade/contexto/route.ts", "[Kidmais Identidade API]", "erro ao carregar contexto validado"],
  ["app/api/identidade/iniciar-desafio/route.ts", "[Kidmais Identidade API]", "erro não tratado ao iniciar desafio"],
  ["app/api/identidade/receber-por-email/route.ts", "[Kidmais Identidade API]", "erro não tratado ao enviar o código por e-mail"],
  ["app/api/identidade/solicitar-recuperacao/route.ts", "[Kidmais Identidade API]", "erro ao solicitar recuperação"],
  ["app/api/integracoes/asaas/webhook/route.ts", "[Asaas webhook]", "serviço respondeu"],
  ["app/api/integracoes/asaas/webhook/route.ts", "[Asaas webhook]", "falha ao registrar"],
  ["app/api/integracoes/gupshup/atendimento/processar/route.ts", "[Atendimento WhatsApp]", "processador falhou"],
  ["app/api/integracoes/gupshup/atendimento/retencao/route.ts", "[Atendimento WhatsApp]", "retenção falhou"],
  ["app/api/integracoes/marketing/automacoes/processar/route.ts", "[marketing-automacoes]", "ciclo falhou"],
  ["app/api/integracoes/marketing/simulado/status/route.ts", "[marketing-simulado]", "configuração ausente"],
  ["app/api/integracoes/resend/webhook/route.ts", "[Resend webhook]", "serviço respondeu"],
  ["app/api/integracoes/resend/webhook/route.ts", "[Resend webhook]", "falha ao registrar"],
  ["app/api/publico/marketing/[slug]/contato/route.ts", "[marketing]", "falha ao registrar pedido do site"],
];

type Chamada = { arquivo: string; linha: number; args: readonly ts.Expression[] };

function arquivosTs(dir: string): string[] {
  const saida: string[] = [];
  for (const nome of readdirSync(dir)) {
    const p = path.join(dir, nome);
    if (statSync(p).isDirectory()) saida.push(...arquivosTs(p));
    else if (/\.tsx?$/.test(nome) && !/\.test\.tsx?$/.test(nome)) saida.push(p.split(path.sep).join("/"));
  }
  return saida;
}

/** Módulo do logger, sem extensão, relativo à raiz do repositório. */
const LOGGER = "lib/log/registro";
const RAIZ = process.cwd();

/** O especificador (alias `@/` ou relativo, com ou sem extensão) aponta para lib/log/registro? Pacotes nunca. */
function ehLogger(especificador: string, arquivo: string): boolean {
  let alvo: string;
  if (especificador.startsWith("@/")) alvo = path.resolve(RAIZ, especificador.slice(2));
  else if (especificador.startsWith(".")) alvo = path.resolve(RAIZ, path.dirname(arquivo), especificador);
  else return false;
  const rel = path.relative(RAIZ, alvo).split(path.sep).join("/").replace(/\.(ts|tsx|mts|js|mjs|cjs)$/, "").replace(/\/index$/, "");
  return rel === LOGGER;
}

type Analise = { chamadas: Chamada[]; consoles: number; importa: boolean; violacoes: string[] };

/**
 * Fonte em memória com TypeChecker (Program de um arquivo só, sem lib e sem resolver imports): cada identificador é
 * comparado pelo símbolo do escopo léxico, não pelo nome. Um parâmetro `r` dentro de função não é o `r` importado.
 */
function fonteComSimbolos(arquivo: string, texto: string): { fonte: ts.SourceFile; checker: ts.TypeChecker } {
  const virtual = `/__memoria__/arquivo${/\.tsx$/.test(arquivo) ? ".tsx" : ".ts"}`;
  const fonte = ts.createSourceFile(virtual, texto, ts.ScriptTarget.Latest, true);
  const host: ts.CompilerHost = {
    getSourceFile: (nome) => (nome === virtual ? fonte : undefined),
    getDefaultLibFileName: () => "/__memoria__/lib.d.ts",
    writeFile: () => {},
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (nome) => nome,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (nome) => nome === virtual,
    readFile: (nome) => (nome === virtual ? texto : undefined),
  };
  const programa = ts.createProgram({
    rootNames: [virtual],
    options: { noLib: true, noResolve: true, types: [], target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve },
    host,
  });
  return { fonte: programa.getSourceFile(virtual) ?? fonte, checker: programa.getTypeChecker() };
}

/** Símbolo a que o identificador se refere (forma abreviada `{ x }` e `export { x }` apontam para o valor local). */
function simboloReferido(checker: ts.TypeChecker, no: ts.Identifier): ts.Symbol | undefined {
  const pai = no.parent;
  if (ts.isShorthandPropertyAssignment(pai) && pai.name === no) return checker.getShorthandAssignmentValueSymbol(pai);
  if (ts.isExportSpecifier(pai) && !pai.parent.parent.moduleSpecifier && (pai.propertyName ?? pai.name) === no) {
    return checker.getExportSpecifierLocalTargetSymbol(pai);
  }
  return checker.getSymbolAtLocation(no);
}

/** Símbolos locais do logger: `registrar` importado (nomeado ou renomeado) e namespaces `* as x` de lib/log/registro. */
function ligacoesDoLogger(arquivo: string, fonte: ts.SourceFile, checker: ts.TypeChecker, violacoes: string[], onde: (no: ts.Node) => string) {
  const diretos = new Set<ts.Symbol>();
  const namespaces = new Set<ts.Symbol>();
  const declaracoes = new Set<ts.Node>();
  for (const st of fonte.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !ehLogger(st.moduleSpecifier.text, arquivo)) continue;
    const clausula = st.importClause;
    if (!clausula || clausula.isTypeOnly) continue;
    if (clausula.name) violacoes.push(`${onde(st)}: import default do logger (use { registrar })`);
    const nomes = clausula.namedBindings;
    if (nomes && ts.isNamespaceImport(nomes)) {
      const s = checker.getSymbolAtLocation(nomes.name);
      if (s) namespaces.add(s);
      declaracoes.add(nomes.name);
    } else if (nomes) {
      for (const el of nomes.elements) {
        if (el.isTypeOnly || (el.propertyName ?? el.name).text !== "registrar") continue;
        const s = checker.getSymbolAtLocation(el.name);
        if (s) diretos.add(s);
        declaracoes.add(el.name);
        if (el.propertyName) declaracoes.add(el.propertyName);
      }
    }
  }
  return { diretos, namespaces, declaracoes };
}

/**
 * Chamadas de `registrar` do logger e acessos a console. Reconhece import nomeado (inclusive renomeado:
 * `{ registrar as r }`) e de namespace (`* as log` + `log.registrar(...)`), pelo alias `@/` ou caminho relativo, com ou
 * sem `.ts`, comparando símbolos (escopo léxico). Qualquer outra forma de alcançar o logger vira violação com mensagem
 * própria: import default, reexport, `require`/`import()` do módulo, `registrar` (ou o namespace) usado fora de chamada
 * direta (atribuição, desestruturação, argumento, `.call`/`.bind`, acesso por colchetes).
 */
function analisarFonte(arquivo: string, texto: string): Analise {
  const { fonte, checker } = fonteComSimbolos(arquivo, texto);
  const linhaDe = (no: ts.Node) => fonte.getLineAndCharacterOfPosition(no.getStart()).line + 1;
  const onde = (no: ts.Node) => `${arquivo}:${linhaDe(no)}`;
  const violacoes: string[] = [];
  const { diretos, namespaces, declaracoes } = ligacoesDoLogger(arquivo, fonte, checker, violacoes, onde);
  const chamadas: Chamada[] = [];
  let consoles = 0;
  const chamada = (no: ts.CallExpression) => chamadas.push({ arquivo, linha: linhaDe(no), args: no.arguments });
  const visitar = (no: ts.Node) => {
    if (ts.isIdentifier(no) && no.text === "console") consoles++;
    if (ts.isExportDeclaration(no) && no.moduleSpecifier && ts.isStringLiteral(no.moduleSpecifier) && ehLogger(no.moduleSpecifier.text, arquivo)) {
      violacoes.push(`${onde(no)}: reexport do logger`);
    }
    if (ts.isImportEqualsDeclaration(no) && ts.isExternalModuleReference(no.moduleReference) && ts.isStringLiteral(no.moduleReference.expression)
      && ehLogger(no.moduleReference.expression.text, arquivo)) {
      violacoes.push(`${onde(no)}: import = require do logger`);
    }
    if (ts.isCallExpression(no) && (no.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(no.expression) && no.expression.text === "require"))) {
      const alvo = no.arguments[0];
      if (alvo && ts.isStringLiteralLike(alvo) && ehLogger(alvo.text, arquivo)) violacoes.push(`${onde(no)}: require/import() do logger`);
    }
    if (ts.isIdentifier(no) && !declaracoes.has(no) && (diretos.size > 0 || namespaces.size > 0)) {
      const simbolo = simboloReferido(checker, no);
      const pai = no.parent;
      if (simbolo && diretos.has(simbolo)) {
        if (ts.isCallExpression(pai) && pai.expression === no) chamada(pai);
        else violacoes.push(`${onde(no)}: registrar usado fora de chamada direta (atribuição, argumento, reexport, .call/.bind)`);
      } else if (simbolo && namespaces.has(simbolo)) {
        if (ts.isPropertyAccessExpression(pai) && pai.expression === no) {
          if (pai.name.text === "registrar") {
            const avo = pai.parent;
            if (ts.isCallExpression(avo) && avo.expression === pai) chamada(avo);
            else violacoes.push(`${onde(no)}: ${no.text}.registrar usado fora de chamada direta`);
          }
        } else {
          violacoes.push(`${onde(no)}: namespace do logger usado fora de ${no.text}.<nome> (colchetes, desestruturação, argumento)`);
        }
      }
    }
    ts.forEachChild(no, visitar);
  };
  visitar(fonte);
  return { chamadas, consoles, importa: diretos.size > 0 || namespaces.size > 0, violacoes };
}

const SO_DIRETO = "o logger só se importa direto de lib/log/registro";

/**
 * Reexportações do logger em qualquer arquivo: `export { registrar … } from`, `export * from` e `export * as … from`
 * apontando para lib/log/registro, e `export { r }`/`export default r` (ou do namespace) de quem o importou. Sem isso, uma
 * rota importaria `registrar` de um módulo intermediário e escaparia da regra de app/api.
 */
function reexportacoesDoLogger(arquivo: string, texto: string): string[] {
  const { fonte, checker } = fonteComSimbolos(arquivo, texto);
  const onde = (no: ts.Node) => `${arquivo}:${fonte.getLineAndCharacterOfPosition(no.getStart()).line + 1}`;
  const descartar: string[] = [];
  const { diretos, namespaces } = ligacoesDoLogger(arquivo, fonte, checker, descartar, onde);
  const ehDoLogger = (s: ts.Symbol | undefined) => s !== undefined && (diretos.has(s) || namespaces.has(s));
  const saida: string[] = [];
  for (const st of fonte.statements) {
    if (ts.isExportDeclaration(st)) {
      if (st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
        if (ehLogger(st.moduleSpecifier.text, arquivo)) saida.push(`${onde(st)}: reexportação do logger; ${SO_DIRETO}`);
      } else if (st.exportClause && ts.isNamedExports(st.exportClause)) {
        for (const el of st.exportClause.elements) {
          if (ehDoLogger(checker.getExportSpecifierLocalTargetSymbol(el))) saida.push(`${onde(el)}: reexportação do logger; ${SO_DIRETO}`);
        }
      }
    } else if (ts.isExportAssignment(st) && ts.isIdentifier(st.expression) && ehDoLogger(checker.getSymbolAtLocation(st.expression))) {
      saida.push(`${onde(st)}: reexportação do logger (export default); ${SO_DIRETO}`);
    }
  }
  return saida;
}

function analisar(arquivo: string): Analise {
  return analisarFonte(arquivo, readFileSync(arquivo, "utf8"));
}

const literal = (e: ts.Expression | undefined) => (e && (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) ? e.text : null);

/** A regra de app/api para uma análise: violações de forma + prefixo/evento literais + par da tabela. */
function violacoesDaRegra(analise: Analise): string[] {
  const saida = [...analise.violacoes];
  for (const c of analise.chamadas) {
    const [p, e] = [literal(c.args[0]), literal(c.args[1])];
    if (p === null || e === null) saida.push(`${c.arquivo}:${c.linha}: prefixo e evento têm de ser literais`);
    else if (!declaracaoDoEvento(p, e)) saida.push(`${c.arquivo}:${c.linha}: par fora da tabela de lib/log/eventos.ts: ${p} ${e}`);
  }
  return saida;
}

test("piloto 6b-2b: as 33 linhas usam registrar com o prefixo e o evento esperados, sem console no arquivo", () => {
  assert.equal(PILOTO_6B2B.length, 33);
  assert.equal(new Set(PILOTO_6B2B.map(([a]) => a)).size, 27);
  const porArquivo = new Map<string, Array<readonly [string, string]>>();
  for (const [a, p, e] of PILOTO_6B2B) porArquivo.set(a, [...(porArquivo.get(a) ?? []), [p, e]]);
  for (const [arquivo, esperado] of porArquivo) {
    const { chamadas, consoles } = analisar(arquivo);
    assert.equal(consoles, 0, `${arquivo}: console.* sobrou`);
    assert.deepEqual(chamadas.map((c) => [literal(c.args[0]), literal(c.args[1])]), esperado, arquivo);
    for (const c of chamadas) {
      // A linha que sai tem o prefixo e o evento esperados (nível erro: console.error).
      const [p, e] = [literal(c.args[0])!, literal(c.args[1])!];
      assert.ok(linhaDeLog(p, e, {}).startsWith(`${p} ${e} {`), `${arquivo}:${c.linha}`);
      assert.equal(literal(c.args[3]), "erro", `${arquivo}:${c.linha}: nível erro (era console.error)`);
    }
  }
});

test("app/api: toda chamada registrar(prefixo, evento, ...) usa literais e um par existente na tabela", () => {
  let chamadas = 0;
  const violacoes: string[] = [];
  for (const arquivo of arquivosTs("app/api")) {
    const analise = analisar(arquivo);
    chamadas += analise.chamadas.length;
    violacoes.push(...violacoesDaRegra(analise));
  }
  assert.ok(chamadas >= 33, `só ${chamadas} chamadas`);
  assert.deepEqual(violacoes, []);
});

test("regra de app/api: o analisador resolve o logger por alias e caminho relativo e reprova as outras formas", () => {
  const A = "app/api/x/y/route.ts";
  const regra = (texto: string) => violacoesDaRegra(analisarFonte(A, texto));
  const pares = (texto: string) => analisarFonte(A, texto).chamadas.map((c) => [literal(c.args[0]), literal(c.args[1])]);
  const OK = '("[Festa]", "erro não tratado", { erro }, "erro");';
  const FORA = '("[Festa]", "outro evento", {}, "erro");';
  // Formas aceitas: nomeado, renomeado e namespace; alias @/ e relativo, com ou sem .ts.
  const aceitas = [
    `import { registrar } from "@/lib/log/registro"; registrar${OK}`,
    `import { registrar } from "../../../../lib/log/registro"; registrar${OK}`,
    `import { registrar } from "../../../../lib/log/registro.ts"; registrar${OK}`,
    `import { registrar as r } from "@/lib/log/registro.ts"; r${OK}`,
    `import * as log from "../../../../lib/log/registro.ts"; log.registrar${OK}`,
  ];
  for (const fonte of aceitas) {
    assert.deepEqual(pares(fonte), [["[Festa]", "erro não tratado"]], fonte);
    assert.deepEqual(regra(fonte), [], fonte);
  }
  // As mesmas formas com par fora da tabela ou argumento não literal reprovam.
  for (const fonte of [
    `import { registrar } from "../../../../lib/log/registro.ts"; registrar${FORA}`,
    `import { registrar as r } from "@/lib/log/registro"; r${FORA}`,
    `import * as log from "@/lib/log/registro"; log.registrar${FORA}`,
  ]) assert.match(regra(fonte).join("\n"), /par fora da tabela de lib\/log\/eventos\.ts: \[Festa\] outro evento/, fonte);
  for (const fonte of [
    'import { registrar } from "@/lib/log/registro"; registrar("[Festa]", `erro ${x}`, {});',
    'import { registrar as r } from "@/lib/log/registro"; const p = "[Festa]"; r(p, "erro não tratado");',
    'import * as log from "@/lib/log/registro"; log.registrar("[Festa]", evento);',
  ]) assert.match(regra(fonte).join("\n"), /prefixo e evento têm de ser literais/, fonte);
  // Outras formas de alcançar registrar: cada uma com a sua mensagem.
  const reprovadas: Array<[string, RegExp]> = [
    ['export { registrar } from "@/lib/log/registro";', /reexport do logger/],
    ['export * from "../../../../lib/log/registro.ts";', /reexport do logger/],
    ['export * as log from "@/lib/log/registro";', /reexport do logger/],
    ['import { registrar } from "@/lib/log/registro"; export { registrar };', /registrar usado fora de chamada direta/],
    ['import { registrar } from "@/lib/log/registro"; const r = registrar; r("[Festa]", "outro");', /registrar usado fora de chamada direta/],
    ['import { registrar } from "@/lib/log/registro"; registrar.call(null, "[Festa]", "outro");', /registrar usado fora de chamada direta/],
    ['import { registrar } from "@/lib/log/registro"; [1].forEach(registrar);', /registrar usado fora de chamada direta/],
    ['import * as log from "@/lib/log/registro"; const { registrar } = log; registrar("[Festa]", "outro");', /namespace do logger usado fora/],
    ['import * as log from "@/lib/log/registro"; log["registrar"]("[Festa]", "outro");', /namespace do logger usado fora/],
    ['import * as log from "@/lib/log/registro"; const r = log.registrar;', /log\.registrar usado fora de chamada direta/],
    ['import * as log from "@/lib/log/registro"; usar(log);', /namespace do logger usado fora/],
    ['import registro from "@/lib/log/registro";', /import default do logger/],
    ['import r = require("@/lib/log/registro");', /import = require do logger/],
    ['const m = require("../../../../lib/log/registro.ts"); m.registrar("[Festa]", "outro");', /require\/import\(\) do logger/],
    ['const m = await import("@/lib/log/registro"); m.registrar("[Festa]", "outro");', /require\/import\(\) do logger/],
  ];
  for (const [fonte, mensagem] of reprovadas) assert.match(regra(fonte).join("\n"), mensagem, fonte);
  // Outro módulo com função de mesmo nome e propriedade `x.registrar` não são o logger.
  assert.deepEqual(pares('import { registrar } from "@/lib/outro/registro"; registrar("a", b);'), []);
  assert.deepEqual(regra('import { registrar } from "@/lib/log/registro"; servico.registrar(x); registrar("[Festa]", "erro não tratado");'), []);
  assert.deepEqual(regra('import { registrar } from "@/lib/log/registro"; usar({ registrar: outra }); registrar("[Festa]", "erro não tratado");'), []);
  assert.match(regra('import { registrar } from "@/lib/log/registro"; usar({ registrar });').join("\n"), /registrar usado fora de chamada direta/);
  assert.deepEqual(regra('import { registrar } from "../../../lib/log/registro";'), [], "relativo que não chega em lib/log/registro não é o logger");
  // Escopo léxico: parâmetro homônimo do alias não é o logger; a chamada verdadeira no mesmo arquivo continua checada.
  const homonimo = [
    'import { registrar as r } from "@/lib/log/registro";',
    "function aplicar(r: () => void) { r(); const f = r; return f; }",
    "function outra() { const registrar = 1; return registrar; }",
    'r("[Festa]", "erro não tratado", {}, "erro");',
  ].join("\n");
  assert.deepEqual(pares(homonimo), [["[Festa]", "erro não tratado"]]);
  assert.deepEqual(regra(homonimo), []);
  assert.match(regra(homonimo.replace('r("[Festa]", "erro não tratado"', 'r("[Festa]", "outro evento"')).join("\n"), /par fora da tabela.*outro evento/);
  const namespaceSombreado = 'import * as log from "@/lib/log/registro"; function f(log: { x(): void }) { log.x(); usar(log); } log.registrar("[Festa]", "erro não tratado");';
  assert.deepEqual(regra(namespaceSombreado), []);
  assert.deepEqual(pares(namespaceSombreado), [["[Festa]", "erro não tratado"]]);
  assert.equal(declaracaoDoEvento("[Festa]", "falha nova"), undefined);
});

test("logger só se importa direto de lib/log/registro: nenhum arquivo do servidor (nem lib/log) o reexporta", () => {
  const doLog = readdirSync("lib/log").filter((n) => /\.tsx?$/.test(n)).map((n) => path.join(RAIZ, "lib", "log", n));
  const todos = [...new Set([...arquivosDoServidor(RAIZ), ...doLog])];
  assert.ok(todos.length > 500, `só ${todos.length} arquivos`);
  const violacoes = todos.flatMap((arquivo) => reexportacoesDoLogger(path.relative(RAIZ, arquivo).split(path.sep).join("/"), readFileSync(arquivo, "utf8")));
  assert.deepEqual(violacoes, []);

  // Dois módulos em memória: lib/log/index.ts reexporta e a rota importa de @/lib/log. A regra de app/api não vê a
  // chamada (o módulo não é lib/log/registro); a reexportação é que reprova, na origem.
  const intermediario = 'export { registrar } from "./registro.ts";';
  const rota = 'import { registrar } from "@/lib/log"; registrar("[Festa]", "outro evento", {}, "erro");';
  assert.deepEqual(analisarFonte("app/api/x/route.ts", rota).chamadas, []);
  assert.match(reexportacoesDoLogger("lib/log/index.ts", intermediario).join("\n"), /lib\/log\/index\.ts:1: reexportação do logger; o logger só se importa direto de lib\/log\/registro/);
  const reprovam = [
    'export { registrar as r } from "@/lib/log/registro";',
    'export * from "./registro";',
    'export * as log from "../log/registro.ts";',
    'import { registrar } from "./registro.ts"; export { registrar };',
    'import { registrar as r } from "@/lib/log/registro"; export { r as registrar };',
    'import { registrar } from "@/lib/log/registro"; export default registrar;',
    'import * as log from "@/lib/log/registro"; export { log };',
    'import * as log from "@/lib/log/registro"; export default log;',
  ];
  for (const fonte of reprovam) assert.match(reexportacoesDoLogger("lib/log/index.ts", fonte).join("\n"), /o logger só se importa direto de lib\/log\/registro/, fonte);
  // Não é reexportação do logger (em lib/outro, "./registro.ts" é lib/outro/registro): outro módulo ou valor local homônimo.
  for (const fonte of [
    'export { registrar } from "@/lib/outro/registro";',
    'export { x } from "./registro.ts"; import { registrar } from "./registro.ts"; export { registrar };',
    'export function registrar() {} export default registrar;',
  ]) {
    const v = reexportacoesDoLogger("lib/outro/index.ts", fonte);
    assert.deepEqual(v, [], fonte);
  }
});

test("piloto 6b-2b: chamadas do processador e da disponibilidade passam só valores das chaves declaradas", () => {
  const disp = readFileSync("app/api/disponibilidade/route.ts", "utf8");
  assert.ok(disp.includes('registrarRecusa("fila cheia", 503, "DISPONIBILIDADE_OCUPADA");'));
  assert.ok(disp.includes('registrarRecusa("pedido cancelado antes da admissão", 500);'));
  assert.ok(disp.includes('registrarRecusa("consulta cancelada pelo cliente", 500);'));
  assert.equal((disp.match(/registrarRecusa\(/g) ?? []).length, 4, "a função e as três recusas");
  const proc = readFileSync("app/api/integracoes/gupshup/atendimento/processar/route.ts", "utf8");
  assert.ok(proc.includes('registrar("[Atendimento WhatsApp]", "processador falhou", { codigo, erro }, "erro");'));
});
