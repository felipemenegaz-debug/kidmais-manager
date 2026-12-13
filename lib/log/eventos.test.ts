import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { CODIGO, EVENTOS, MOTIVOS_RECUSA_DISPONIBILIDADE, OMITIDO, PREFIXOS_DECLARADOS, declaracaoDoEvento } from "./eventos.ts";
import { linhaDeLog, registrar } from "./registro.ts";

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
    assert.ok(PREFIXOS_DECLARADOS.has(e.prefixo));
    assert.equal(declaracaoDoEvento(e.prefixo, e.evento), e);
  }
  assert.equal(declaracaoDoEvento("[Festa]", "outro"), undefined);
  assert.equal(declaracaoDoEvento(null, "erro não tratado"), undefined);
});

test("6b-1 continua: lenta e os funis de erros-do-servidor com metodo, status, ms e erro", () => {
  assert.deepEqual(declaracaoDoEvento("[Kidmais requisição]", "lenta")?.chaves, ["metodo", "status", "ms"]);
  assert.deepEqual(declaracaoDoEvento("[Kidmais requisição]", "erro não tratado")?.chaves, ["metodo", "status", "ms", "erro"]);
  assert.deepEqual(declaracaoDoEvento("[Kidmais processo]", "rejeição não tratada")?.chaves, ["metodo", "status", "ms", "erro"]);
  const ctx = { req: ID, rota: "/api/x/[id]", metodo: "GET" as const, empresa: EMPRESA };
  assert.equal(
    linhaDeLog("[Kidmais requisição]", "lenta", { metodo: "GET", status: 200, ms: 1500 }, ctx),
    `[Kidmais requisição] lenta {"req":"${ID}","rota":"/api/x/[id]","metodo":"GET","status":200,"ms":1500,"empresa":"${EMPRESA}"}`,
  );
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

/** Chamadas de `registrar` importado de @/lib/log/registro (nome local respeitado) e acessos a console. */
function analisar(arquivo: string): { chamadas: Chamada[]; consoles: number; importa: boolean } {
  const fonte = ts.createSourceFile(arquivo, readFileSync(arquivo, "utf8"), ts.ScriptTarget.Latest, true);
  let local: string | null = null;
  for (const st of fonte.statements) {
    if (!ts.isImportDeclaration(st) || (st.moduleSpecifier as ts.StringLiteral).text !== "@/lib/log/registro") continue;
    const nomes = st.importClause?.namedBindings;
    if (nomes && ts.isNamedImports(nomes)) {
      for (const el of nomes.elements) if ((el.propertyName ?? el.name).text === "registrar") local = el.name.text;
    }
  }
  const chamadas: Chamada[] = [];
  let consoles = 0;
  const visitar = (no: ts.Node) => {
    if (ts.isIdentifier(no) && no.text === "console") consoles++;
    if (local && ts.isCallExpression(no) && ts.isIdentifier(no.expression) && no.expression.text === local) {
      chamadas.push({ arquivo, linha: fonte.getLineAndCharacterOfPosition(no.getStart()).line + 1, args: no.arguments });
    }
    ts.forEachChild(no, visitar);
  };
  visitar(fonte);
  return { chamadas, consoles, importa: local !== null };
}

const literal = (e: ts.Expression | undefined) => (e && (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) ? e.text : null);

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
  const todas: Chamada[] = [];
  for (const arquivo of arquivosTs("app/api")) todas.push(...analisar(arquivo).chamadas);
  assert.ok(todas.length >= 33, `só ${todas.length} chamadas`);
  for (const c of todas) {
    const [p, e] = [literal(c.args[0]), literal(c.args[1])];
    assert.ok(p !== null && e !== null, `${c.arquivo}:${c.linha}: prefixo e evento têm de ser literais`);
    assert.ok(declaracaoDoEvento(p, e), `${c.arquivo}:${c.linha}: par fora da tabela de lib/log/eventos.ts: ${p} ${e}`);
  }
  // A regra pega par fora da tabela e argumento não literal.
  const pares = (texto: string) => {
    const f = ts.createSourceFile("x.ts", texto, ts.ScriptTarget.Latest, true);
    const out: Array<[string | null, string | null]> = [];
    const v = (n: ts.Node) => { if (ts.isCallExpression(n)) out.push([literal(n.arguments[0]), literal(n.arguments[1])]); ts.forEachChild(n, v); };
    v(f);
    return out;
  };
  assert.deepEqual(pares('registrar("[Festa]", `erro ${x}`, {});'), [["[Festa]", null]]);
  assert.equal(declaracaoDoEvento("[Festa]", "falha nova"), undefined);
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
