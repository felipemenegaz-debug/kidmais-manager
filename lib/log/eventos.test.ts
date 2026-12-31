import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import {
  CATEGORIAS_FALHA_DE_LEITURA, CODIGO, EVENTOS, FALHA, MOTIVOS_AREA_FAMILIA_INDISPONIVEL, MOTIVOS_CAPACIDADE_MCP, MOTIVOS_MCP_INDISPONIVEL, MOTIVOS_EMAIL_NAO_ENVIADO, MOTIVOS_ENCERRAR_PENDENCIAS, MOTIVOS_FALHA_ENTREGA_NAO_APLICADA,
  MOTIVOS_ENTRADA_CANCELADA, MOTIVOS_INTENCAO_COBRANCA, MOTIVOS_MODO_REGRAS, MOTIVOS_PENDENCIA_COBRANCA, MOTIVOS_RECUSA_DISPONIBILIDADE, MOTIVOS_RESPOSTA_SEM_TEXTO, MOTIVOS_RESULTADO_REMOCAO, MOTIVOS_STATUS_NAO_APLICADO, MOTIVOS_TRAVA_COBRANCA, OMITIDO,
  PREFIXOS_DECLARADOS, QUANTIDADE_MAXIMA, RESULTADOS_DA_CONSULTA, ROTULOS_LEITURA_DOCUMENTO, TAMANHO_MAXIMO_FALHA, TIPOS_DE_CONSULTA, VIAS_DA_CONSULTA, declaracaoDoEvento,
} from "./eventos.ts";
import { linhaDeLog, registrar } from "./registro.ts";
import { motivoSeguro } from "../whatsapp/atendimento/motivo-falha.ts";
import { arquivosDoServidor } from "../arquitetura/arquivos-do-servidor.ts";
import { FERRAMENTAS_MCP } from "../integracoes/mcp/ferramentas.ts";
import { FERRAMENTAS_CONVERSAO } from "../integracoes/mcp/conversao.ts";
import { categoriaDaFalhaDeLeitura } from "../integracoes/oauth/conexoes.ts";

/**
 * Tabela de eventos (observabilidade 6b-2b, 13/12/2026): validadores de lista fechada por evento, lote piloto das 33
 * linhas de app/api e a regra de que toda chamada registrar() em app/api usa um par declarado. 6b-2c (13/12/2026): lote
 * das 37 linhas da Área da família e de assinatura/cobrança/créditos, e a regra estendida a todo arquivo do servidor.
 * 6b-2d (17/12/2026): lote das 21 linhas do atendimento no WhatsApp, com as chaves `falha` e `quantidade`.
 * 6b-2e-1 (17/12/2026): lote das 6 linhas do canal MCP e do OAuth, com `motivo` por enumeração.
 * 6b-2e-2 (18/12/2026): lote das 6 linhas da leitura de documentos pela IA, da resposta sem texto e do lead público.
 */

const ID = "0b5f2a4e-6c1d-4e8f-9a2b-3c4d5e6f7a8b";
const EMPRESA = "aaaaaaaa-1111-4222-8333-444444444444";
const SENTINELA = "Falha ao gravar maria@exemplo.com.br CPF 12345678901";

function jsonDaLinha(linha: string): Record<string, unknown> {
  return JSON.parse(linha.slice(linha.indexOf("{")));
}

/** Chaves do catálogo para testar cada validador e a remoção de campos de outros eventos. */
const TODAS_AS_CHAVES: readonly string[] = ["erro", "status", "codigo", "motivo", "metodo", "ms", "via", "tipo", "consulta", "resultado", "falha", "quantidade", "gatilho"];
/** 6c-1: eventos do `[db]`, os únicos fora da 6b-1 com `ms` (inteiro, sem null). */
const EVENTOS_DB = ["[db] consulta lenta", "[db] espera por conexão"];

/** Um valor válido por chave (para o evento dado). */
function valido(chave: string, motivos?: readonly string[]): unknown {
  switch (chave) {
    case "erro": return Object.assign(new Error(SENTINELA), { code: "23505" });
    case "status": return 503;
    case "ms": return 1500;
    case "metodo": return "GET";
    case "codigo": return "CODIGO_VALIDO";
    case "motivo": return motivos?.[0];
    case "gatilho": return "ASSINATURA_OTP";
    case "via": return "transacao";
    case "tipo": return "SELECT";
    case "consulta": return "0123456789ab";
    case "resultado": return "cancelada";
    case "falha": return "ATENDIMENTO_MODELO_INDISPONIVEL:HTTP_4XX";
    case "quantidade": return 3;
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
    // 6b-2c: zero chaves é permitido (linha sem valor variável; sai só com o contexto, mas o par fica declarado).
    assert.equal(new Set(e.chaves).size, e.chaves.length, `${par}: chave repetida`);
    for (const c of e.chaves) assert.ok(TODAS_AS_CHAVES.includes(c), `${par}: chave ${c}`);
    assert.ok(!e.chaves.some((c) => ["req", "rota", "empresa"].includes(c as string)), `${par}: req/rota/empresa só do contexto`);
    assert.equal(e.chaves.includes("motivo"), Array.isArray(e.motivos) && e.motivos.length > 0, `${par}: motivo exige enumeração e vice-versa`);
    // Motivo: texto curto em minúsculas ou (6b-2c) código do domínio em maiúsculas, no formato CODIGO.
    for (const m of e.motivos ?? []) assert.ok(/^[a-zà-ÿ][a-zà-ÿ0-9 _-]{0,59}$/.test(m) || CODIGO.test(m), `${par}: motivo ${m}`);
    assert.equal(new Set(e.motivos ?? []).size, (e.motivos ?? []).length, `${par}: motivo repetido`);
    if (e.aceitaSqlstate) assert.equal(par, "[Venda] falha da verificação automática sem auditoria");
    // metodo e ms só nos eventos que já existiam na 6b-1 (linha lenta e funis de lib/http/erros-do-servidor.ts).
    // 6c-1: `ms` também nos dois eventos do `[db]` (sem `metodo` e sem aceitaNulo).
    if (EVENTOS_DB.includes(par)) assert.ok(!e.chaves.includes("metodo") && e.aceitaNulo === undefined, par);
    else if (e.chaves.includes("metodo") || e.chaves.includes("ms")) {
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
    for (const c of TODAS_AS_CHAVES) if (!e.chaves.includes(c as never)) extras[c] = valido(c, ["fila cheia"]);
    const linha = linhaDeLog(e.prefixo, e.evento, { ...extras, ...campos });
    assert.ok(linha.startsWith(`${par} {`), linha);
    const dados = jsonDaLinha(linha);
    assert.deepEqual(Object.keys(dados), [...e.chaves], linha);
    for (const proibido of ["maria", "12345678901", "Falha ao gravar", "/api/clientes"]) assert.ok(!linha.includes(proibido), `vazou ${proibido}: ${linha}`);
    if (e.chaves.includes("erro")) assert.equal((dados.erro as Record<string, unknown>).codigo, "23505");

    // Valor fora do validador de cada chave vira [omitido] (o `erro` nunca vira texto: sai a forma segura).
    const ruins: Record<string, unknown> = {
      status: "503", ms: 1.5, metodo: "PROPFIND", codigo: "codigo minúsculo", motivo: "fila cheia (503 DISPONIBILIDADE_OCUPADA)",
      via: "cliente", tipo: "select", consulta: "SELECT * FROM clientes", resultado: "falhou",
      falha: SENTINELA, quantidade: "3", gatilho: "OUTRO_GATILHO",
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

test("aviso de venda mantém apenas o gatilho previsto e o motivo em código", (t) => {
  const prefixo = "[Venda]", evento = "falha da verificação automática sem auditoria";
  const { chamadas, consoles } = analisar("lib/pagamentos/services/confirmacao-venda-gatilho.ts");
  assert.equal(consoles, 0);
  assert.deepEqual(chamadas.map(({ args }) => [literal(args[0]), literal(args[1]), args[3] ? literal(args[3]) : "aviso"]), [[prefixo, evento, "aviso"]]);
  const gatilhos = ["ASSINATURA_OTP", "ASSINATURA_PAPEL_CLIENTE", "ALTERACAO_FINANCEIRA", "CRONOGRAMA_REPROGRAMADO"];
  const motivos = ["ERRO_INTERNO", "TRAVA_CONFIGURACAO_AUSENTE", "SQLSTATE_23514", "SQLSTATE_40P01", "SQLSTATE_KD114"];
  for (const gatilho of gatilhos) for (const motivo of motivos) {
    const linha = linhaDeLog(prefixo, evento, { gatilho, motivo, mensagem: SENTINELA, erro: new Error(SENTINELA), fechamentoId: ID });
    assert.deepEqual(jsonDaLinha(linha), { gatilho, motivo });
  }
  for (const motivo of ["CODIGO_NAO_DECLARADO", "SQLSTATE_12345678901", "SQLSTATE_4P01", "SQLSTATE_40p01", "SQLSTATE_40P01 ", "SQLSTATE_40P01\n", SENTINELA, new Error(SENTINELA)]) {
    assert.deepEqual(jsonDaLinha(linhaDeLog(prefixo, evento, { gatilho: SENTINELA, motivo })), { gatilho: OMITIDO, motivo: OMITIDO });
  }
  assert.equal(jsonDaLinha(linhaDeLog("[cobrança]", "intenção de criação não atualizada - continua aberta", { motivo: "SQLSTATE_23514" })).motivo, OMITIDO);
  const avisos: unknown[][] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => { avisos.push(args); });
  registrar(prefixo, evento, { gatilho: "ASSINATURA_OTP", motivo: "SQLSTATE_23514" });
  assert.deepEqual(avisos, [['[Venda] falha da verificação automática sem auditoria {"gatilho":"ASSINATURA_OTP","motivo":"SQLSTATE_23514"}']]);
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

/** `constante`: valor da `const` de string a que o identificador se refere (pelo símbolo, escopo léxico), ou null. */
type Chamada = { arquivo: string; linha: number; args: readonly ts.Expression[]; constante: (e: ts.Expression | undefined) => string | null };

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
  const constante = (e: ts.Expression | undefined): string | null => {
    if (!e || !ts.isIdentifier(e)) return null;
    const decl = checker.getSymbolAtLocation(e)?.valueDeclaration;
    if (!decl || !ts.isVariableDeclaration(decl) || !ts.isVariableDeclarationList(decl.parent)) return null;
    if ((decl.parent.flags & ts.NodeFlags.Const) === 0 || decl.parent.parent.parent !== fonte) return null;
    return decl.initializer && ts.isStringLiteral(decl.initializer) ? decl.initializer.text : null;
  };
  const chamada = (no: ts.CallExpression) => chamadas.push({ arquivo, linha: linhaDe(no), args: no.arguments, constante });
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

/**
 * 6b-2c: única exceção à regra dos literais, sem número de linha: em lib/log/rota.ts (6b-1) os dois primeiros argumentos
 * são exatamente os identificadores PREFIXO_REQUISICAO e EVENTO_LENTA, nessa ordem, e cada um se refere (pelo símbolo)
 * a uma `const` de string do topo do próprio arquivo. O par que resulta segue conferido contra a tabela.
 */
const EXCECAO_CONSTANTES: Readonly<Record<string, readonly [string, string]>> = { "lib/log/rota.ts": ["PREFIXO_REQUISICAO", "EVENTO_LENTA"] };
function parPorConstantes(c: Chamada): readonly [string | null, string | null] {
  const nomes = EXCECAO_CONSTANTES[c.arquivo];
  const [a, b] = c.args;
  if (!nomes || !a || !b || !ts.isIdentifier(a) || !ts.isIdentifier(b) || a.text !== nomes[0] || b.text !== nomes[1]) return [null, null];
  return [c.constante(a), c.constante(b)];
}

/** A regra de app/api para uma análise: violações de forma + prefixo/evento literais + par da tabela. */
function violacoesDaRegra(analise: Analise): string[] {
  const saida = [...analise.violacoes];
  for (const c of analise.chamadas) {
    const [cp, ce] = parPorConstantes(c);
    const [p, e] = cp !== null && ce !== null ? [cp, ce] : [literal(c.args[0]), literal(c.args[1])];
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

/**
 * 6b-2c: a mesma regra em todo arquivo do servidor (lib/arquitetura/arquivos-do-servidor.ts: lib, app/api, route.ts e
 * páginas/layouts de servidor de app, instrumentation.ts, proxy.ts), o que cobre app/b/** e os arquivos de lib migrados.
 * lib/log/registro.ts (onde registrar é definido) não importa a si mesmo e fica fora naturalmente. Única exceção
 * declarada (EXCECAO_CONSTANTES, pela AST e não por linha): lib/log/rota.ts passa as constantes PREFIXO_REQUISICAO e
 * EVENTO_LENTA (6b-1), cujo par também é conferido contra a tabela.
 */
test("servidor inteiro (6b-2c): toda chamada registrar(prefixo, evento, ...) usa literais e um par existente na tabela", () => {
  let chamadas = 0;
  const violacoes: string[] = [];
  const todos = arquivosDoServidor(RAIZ).map((a) => path.relative(RAIZ, a).split(path.sep).join("/"));
  assert.ok(todos.length > 500, `só ${todos.length} arquivos`);
  for (const arquivo of todos) {
    const analise = analisar(arquivo);
    chamadas += analise.chamadas.length;
    violacoes.push(...violacoesDaRegra(analise));
  }
  assert.ok(chamadas >= 33 + 37 + 21, `só ${chamadas} chamadas`);
  assert.deepEqual(violacoes, []);
  const rota = readFileSync("lib/log/rota.ts", "utf8");
  assert.ok(rota.includes('export const PREFIXO_REQUISICAO = "[Kidmais requisição]";') && rota.includes('export const EVENTO_LENTA = "lenta";'));
  assert.ok(declaracaoDoEvento("[Kidmais requisição]", "lenta"));
  for (const a of ["app/b/[empresa]/minha-festa/page.tsx", "app/b/[empresa]/minha-festa/api/acao/route.ts", "lib/assinatura/cobranca.ts", "lib/creditos/compra.ts",
    "lib/whatsapp/atendimento/worker.ts", "app/api/admin/inteligencia/whatsapp/modelo.ts"]) {
    assert.ok(todos.includes(a), `${a} fora do conjunto do servidor`);
  }
});

test("exceção de lib/log/rota.ts pela AST: linha deslocada passa; argumento trocado, outro nome, sombra local ou outro arquivo reprovam", () => {
  const ROTA = "lib/log/rota.ts";
  const original = readFileSync(ROTA, "utf8").replaceAll("\r\n", "\n");
  const regra = (arquivo: string, texto: string) => violacoesDaRegra(analisarFonte(arquivo, texto));
  assert.deepEqual(regra(ROTA, original), []);
  // Linhas deslocadas (comentários acima e quebras dentro da chamada): continua aceita.
  assert.deepEqual(regra(ROTA, `// a\n// b\n\n${original}`.replace("registrar(\n      PREFIXO_REQUISICAO,", "registrar(\n\n\n      PREFIXO_REQUISICAO,")), []);
  const trocado = original.replace("      PREFIXO_REQUISICAO,\n      EVENTO_LENTA,", "      EVENTO_LENTA,\n      PREFIXO_REQUISICAO,");
  assert.notEqual(trocado, original);
  assert.equal(regra(ROTA, trocado).length, 1, "argumentos trocados");
  const outroNome = original.replace("      PREFIXO_REQUISICAO,\n      EVENTO_LENTA,", "      PREFIXO_REQUISICAO,\n      String(EVENTO_LENTA),");
  assert.notEqual(outroNome, original);
  assert.equal(regra(ROTA, outroNome).length, 1, "expressão no lugar do identificador");
  // Mesmo nome, mas sombreado por uma const local com outro valor: o símbolo não é a constante do topo.
  const sombra = original.replace("    registrar(\n      PREFIXO_REQUISICAO,", "    const PREFIXO_REQUISICAO = \"[Kidmais requisição]\";\n    registrar(\n      PREFIXO_REQUISICAO,");
  assert.notEqual(sombra, original);
  assert.equal(regra(ROTA, sombra).length, 1, "constante local sombreando a do topo");
  // Constante do topo com valor fora da tabela: o par é conferido e reprova.
  const foraDaTabela = original.replace('export const EVENTO_LENTA = "lenta";', 'export const EVENTO_LENTA = "muito lenta";');
  assert.notEqual(foraDaTabela, original);
  assert.deepEqual(regra(ROTA, foraDaTabela).map((v) => v.replace(/:\d+:/, ":N:")), ["lib/log/rota.ts:N: par fora da tabela de lib/log/eventos.ts: [Kidmais requisição] muito lenta"]);
  // O mesmo texto em outro arquivo não tem exceção.
  assert.equal(regra("lib/log/outro.ts", original).length, 1, "outro arquivo");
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

// ----- 6b-2c: Área da família e assinatura/cobrança/créditos (37 linhas) -----

/**
 * As 37 linhas: arquivo, prefixo, evento e nível (o do console de antes: error → erro, warn → aviso), em ordem de
 * aparição no arquivo. As quatro de app/b/[empresa]/minha-festa/page.tsx rodam numa página, que não passa por rota():
 * sem contexto aberto, a linha sai sem `req`, `rota` e `empresa` (esperado; o teste abaixo confere).
 */
const LOTE_6B2C: ReadonlyArray<readonly [string, string, string, "erro" | "aviso"]> = [
  ["app/b/[empresa]/minha-festa/api/acao/route.ts", "[Kidmais Área da família]", "falha na ação", "erro"],
  ["app/b/[empresa]/minha-festa/api/confirmar/route.ts", "[Kidmais Área da família]", "falha ao confirmar entrada", "erro"],
  ["app/b/[empresa]/minha-festa/api/documento/route.ts", "[Kidmais Área da família]", "falha ao abrir documento", "erro"],
  ["app/b/[empresa]/minha-festa/api/iniciar/route.ts", "[Kidmais Área da família]", "falha ao iniciar entrada", "erro"],
  ["app/b/[empresa]/minha-festa/api/pix/route.ts", "[Kidmais Área da família]", "falha ao montar Pix", "erro"],
  ["app/b/[empresa]/minha-festa/api/pix/route.ts", "[Kidmais Área da família]", "falha ao gerar Pix da cobrança", "erro"],
  ["app/b/[empresa]/minha-festa/api/sair/route.ts", "[Kidmais Área da família]", "falha ao sair", "erro"],
  ["app/b/[empresa]/minha-festa/api/trocar/route.ts", "[Kidmais Área da família]", "falha ao trocar de festa", "erro"],
  ["app/b/[empresa]/minha-festa/page.tsx", "[Kidmais Área da família]", "falha ao listar as festas", "erro"],
  ["app/b/[empresa]/minha-festa/page.tsx", "[Kidmais Área da família]", "falha ao ler as festas anteriores", "erro"],
  ["app/b/[empresa]/minha-festa/page.tsx", "[Kidmais Área da família]", "falha ao ler a festa anterior", "erro"],
  ["app/b/[empresa]/minha-festa/page.tsx", "[Kidmais Área da família]", "falha ao ler a festa", "erro"],
  ["lib/area-familia/http.ts", "[Kidmais Área da família]", "indisponível", "erro"],
  ["lib/area-familia/http.ts", "[limite no banco]", "falha ao contar", "erro"],
  ["lib/assinatura/arrependimento.ts", "[assinatura]", "situação do e-mail de arrependimento não gravada", "erro"],
  ["lib/assinatura/arrependimento.ts", "[assinatura]", "e-mail de conclusão do arrependimento não registrado", "erro"],
  ["lib/assinatura/avisos-padrao.ts", "[avisos da assinatura]", "envio adiado para o job diário", "aviso"],
  ["lib/assinatura/avisos-repositorio.ts", "[avisos da assinatura]", "intenção não registrada - a sincronização segue", "aviso"],
  ["lib/assinatura/cobranca-padrao.ts", "[creditos]", "eventos não processados - CREDITOS_ASAAS_CONTA inválida", "erro"],
  ["lib/assinatura/cobranca-padrao.ts", "[Asaas webhook]", "evento não processado agora fica FALHOU para nova tentativa", "aviso"],
  ["lib/assinatura/cobranca-padrao.ts", "[Asaas webhook]", "falha ao processar evento", "erro"],
  ["lib/assinatura/cobranca-padrao.ts", "[creditos]", "envio de notificações adiado", "aviso"],
  ["lib/assinatura/cobranca.ts", "[cobrança]", "intenção de criação não atualizada - continua aberta", "erro"],
  ["lib/assinatura/cobranca.ts", "[cobrança]", "id confirmado NÃO gravado - a intenção continua aberta", "erro"],
  ["lib/assinatura/cobranca.ts", "[cobrança]", "pendências da operação não encerradas - continuam abertas", "erro"],
  ["lib/assinatura/cobranca.ts", "[cobrança]", "pendência de reconciliação NÃO registrada", "erro"],
  ["lib/assinatura/cobranca.ts", "[cobrança]", "falha ao gravar o vínculo da assinatura", "aviso"],
  ["lib/assinatura/cobranca.ts", "[cobrança]", "resultado da exclusão não gravado - marcador continua aberto", "erro"],
  ["lib/assinatura/devolucao-registro.ts", "[assinatura]", "e-mail de confirmação do pedido não enviado", "aviso"],
  ["lib/assinatura/devolucao-registro.ts", "[assinatura]", "situação do e-mail não gravada", "erro"],
  ["lib/assinatura/devolucao-registro.ts", "[assinatura]", "aviso interno do pedido não enviado", "aviso"],
  ["lib/assinatura/devolucao-registro.ts", "[assinatura]", "situação do aviso interno não gravada", "erro"],
  ["lib/assinatura/devolucao.ts", "[assinatura]", "não gravado no pedido - fica para conferência manual", "erro"],
  ["lib/assinatura/renovacao-entrega.ts", "[Resend webhook]", "falha de entrega de aviso não aplicada", "aviso"],
  ["lib/assinatura/trava-cobranca.ts", "[trava cobrança]", "recusa", "aviso"],
  ["lib/creditos/compra.ts", "[creditos]", "resultado da criação da cobrança não gravado", "erro"],
  ["lib/creditos/devolucao.ts", "[creditos]", "resultado do estorno não gravado - fica EM_CURSO", "erro"],
  ["lib/creditos/franquias.ts", "[franquias]", "pendência não registrada - a sincronização segue", "aviso"],
];

test("lote 6b-2c: as 37 linhas usam registrar com prefixo, evento e nível esperados, sem console no arquivo", () => {
  // 38: as 37 do lote mais a falha do Pix pela cobrança do Asaas na área da família (C2, 21/12/2026).
  assert.equal(LOTE_6B2C.length, 38);
  assert.equal(new Set(LOTE_6B2C.map(([a]) => a)).size, 21);
  assert.equal(LOTE_6B2C.filter(([a]) => a.startsWith("app/b/") || a.startsWith("lib/area-familia/")).length, 14);
  const porArquivo = new Map<string, Array<readonly [string, string, string]>>();
  for (const [a, p, e, n] of LOTE_6B2C) porArquivo.set(a, [...(porArquivo.get(a) ?? []), [p, e, n]]);
  for (const [arquivo, esperado] of porArquivo) {
    const { chamadas, consoles } = analisar(arquivo);
    assert.equal(consoles, 0, `${arquivo}: console.* sobrou`);
    assert.deepEqual(chamadas.map((c) => [literal(c.args[0]), literal(c.args[1]), literal(c.args[3])]), esperado, arquivo);
    for (const c of chamadas) {
      const [p, e] = [literal(c.args[0])!, literal(c.args[1])!];
      assert.ok(declaracaoDoEvento(p, e), `${arquivo}:${c.linha}: par declarado`);
      assert.ok(linhaDeLog(p, e, {}).startsWith(`${p} ${e} {`), `${arquivo}:${c.linha}`);
    }
  }
  // Todo par novo da tabela é usado por alguma das 37 linhas (nenhuma declaração sobrando).
  const usados = new Set(LOTE_6B2C.map(([, p, e]) => `${p} ${e}`));
  const pilotoOuAntes = new Set(PILOTO_6B2B.map(([, p, e]) => `${p} ${e}`));
  // Pares de outras frentes (fora do lote): fidelidade 3b, #836, lib/area-familia/acoes.ts; 162, atendimento/origem-chegada.ts; 164, lib/contratos/services/contrato-com-assinaturas.ts.
  for (const par of ["[Kidmais Área da família] falha ao ler o lembrete", "[Atendimento WhatsApp] origem da mensagem não aplicada",
    "[Kidmais contratos] contrato com assinaturas não gravado"]) pilotoOuAntes.add(par);
  // 166 (Pix das parcelas): lib/pagamentos/pix/parcela/log.ts, ciclo-embutido.ts e a rota do aviso (conferidos pela regra do servidor inteiro).
  for (const d of EVENTOS) if (d.prefixo === "[Pix parcelas]") pilotoOuAntes.add(`${d.prefixo} ${d.evento}`);
  // Limpeza por prazo da equipe: lib/equipe/limpeza-prazo-embutida.ts (conferidos em lib/equipe/limpeza-prazo.test.ts).
  for (const d of EVENTOS) if (d.prefixo === "[Kidmais equipe]") pilotoOuAntes.add(`${d.prefixo} ${d.evento}`);
  // 6c-1: os dois pares do `[db]` são usados por lib/log/consulta-lenta.ts (conferido pela regra do servidor inteiro e por lib/log/consulta-lenta.test.ts).
  for (const par of ["[db] consulta lenta", "[db] espera por conexão"]) pilotoOuAntes.add(par);
  // Visita marcada pela família (189): os dois pares são usados por lib/visitas/aviso-equipe.ts (conferidos pela regra do servidor inteiro).
  for (const par of ["[visitas] aviso à equipe não saiu", "[visitas] aviso à equipe falhou"]) pilotoOuAntes.add(par);
  // 6b-2d: os pares do atendimento são conferidos pelo próprio lote (abaixo), com a mesma regra de nenhuma declaração sobrando.
  for (const [, p, e] of LOTE_6B2D) pilotoOuAntes.add(`${p} ${e}`);
  // 6b-2e-1: idem, conferidos pelo lote do MCP e do OAuth (abaixo).
  for (const [, p, e] of LOTE_6B2E1) pilotoOuAntes.add(`${p} ${e}`);
  // 6b-2e-2: idem, conferidos pelo lote da leitura de documentos, da resposta sem texto e do lead público (abaixo).
  for (const [, p, e] of LOTE_6B2E2) pilotoOuAntes.add(`${p} ${e}`);
  // Confirmação de venda: o teste do aviso confere sua chamada real e seu nível.
  pilotoOuAntes.add("[Venda] falha da verificação automática sem auditoria");
  for (const d of EVENTOS) {
    const par = `${d.prefixo} ${d.evento}`;
    if (d.aceitaNulo || pilotoOuAntes.has(par)) continue;
    assert.ok(usados.has(par), `par declarado sem uso: ${par}`);
  }
});

const cobrancaReconciliacao = readFileSync("lib/assinatura/reconciliacao-contratacao.ts", "utf8").split("\n").find((l) => l.startsWith("export type MotivoPendencia =")) ?? "";

test("lote 6b-2c: chamadas passam só valores das chaves declaradas (motivo de tipo fechado; texto aberto fica fora)", () => {
  const fonte = (a: string) => readFileSync(a, "utf8");
  const http = fonte("lib/area-familia/http.ts");
  assert.ok(http.includes('export type MotivoIndisponivelArea = (typeof MOTIVOS_AREA_FAMILIA_INDISPONIVEL)[number];'));
  assert.ok(http.includes('export function indisponivelArea(motivo: MotivoIndisponivelArea, corpo: unknown, status = 503) {'));
  assert.ok(http.includes('registrar("[Kidmais Área da família]", "indisponível", { motivo, status }, "erro");'));
  const cobranca = fonte("lib/assinatura/cobranca.ts");
  for (const trecho of [
    "registrar('[cobrança]', 'intenção de criação não atualizada - continua aberta', { motivo, erro: error }, 'erro');",
    "registrar('[cobrança]', 'pendências da operação não encerradas - continuam abertas', { motivo, erro: error }, 'erro');",
    "registrar('[cobrança]', 'pendência de reconciliação NÃO registrada', { motivo: input.motivo, erro: error }, 'erro');",
    "registrar('[cobrança]', 'resultado da exclusão não gravado - marcador continua aberto', { motivo: remocao.resultado }, 'erro');",
  ]) assert.ok(cobranca.includes(trecho), trecho);
  assert.equal((fonte("lib/assinatura/devolucao-registro.ts").match(/\{ motivo: situacao \}/g) ?? []).length, 2);
  assert.ok(fonte("lib/assinatura/renovacao-entrega.ts").includes("registrar('[Resend webhook]', 'falha de entrega de aviso não aplicada', { motivo: resultado }, 'aviso');"));
  // `ponto` (trava) e `oQue` (devolução) são string aberta: saem da linha.
  const trava = fonte("lib/assinatura/trava-cobranca.ts");
  assert.ok(trava.includes("registrar('[trava cobrança]', 'recusa', { motivo: decisao.motivo }, 'aviso');"));
  assert.ok(!/registrar\([^)]*ponto/.test(trava));
  assert.equal((trava.match(/ponto: string,/g) ?? []).length, 2, "as funções exportadas seguem com ponto: string");
  const devolucao = fonte("lib/assinatura/devolucao.ts");
  assert.ok(devolucao.includes("registrar('[assinatura]', 'não gravado no pedido - fica para conferência manual', { erro: error }, 'erro');"));
  assert.ok(!/registrar\([^)]*oQue/.test(devolucao) && !devolucao.includes("oQue"));
  // As enumerações são exatamente os literais dos tipos de hoje.
  assert.deepEqual([...MOTIVOS_AREA_FAMILIA_INDISPONIVEL], ["pepper da identidade ausente", "envio de código indisponível", "ações da família indisponíveis - migration 125 ausente", "troca de festa indisponível - migration 156 ausente",
    "EMISSAO_DESLIGADA", "EMISSAO_SUSPENSA", "PIX_INDISPONIVEL", "PIX_NAO_CONECTADO", "PROVEDOR_RECUSOU"]);
  assert.deepEqual([...MOTIVOS_INTENCAO_COBRANCA], ["CRIACAO_RECUSADA", "CRIACAO_SEM_RESPOSTA"]);
  assert.deepEqual([...MOTIVOS_ENCERRAR_PENDENCIAS], ["COMPENSADA", "SUBSTITUIDA_POR_PENDENCIA"]);
  assert.equal(MOTIVOS_PENDENCIA_COBRANCA.length, 8);
  assert.deepEqual([...MOTIVOS_RESULTADO_REMOCAO], ["CONFIRMADA", "AUSENTE", "RECUSADA", "DESCONHECIDA"]);
  assert.deepEqual([...MOTIVOS_EMAIL_NAO_ENVIADO], ["FALHOU", "NAO_CONFIGURADO"]);
  assert.deepEqual([...MOTIVOS_FALHA_ENTREGA_NAO_APLICADA], ["ESTADO_NAO_ELEGIVEL", "AMBIGUO", "AVISO_NAO_ELEGIVEL"]);
  assert.equal(MOTIVOS_TRAVA_COBRANCA.length, 5);
  for (const m of MOTIVOS_PENDENCIA_COBRANCA) assert.ok(cobrancaReconciliacao.includes(`'${m}'`), m);
  for (const m of MOTIVOS_TRAVA_COBRANCA) assert.ok(trava.includes(`'${m}'`), m);
});

test("lote 6b-2c: motivo fora da enumeração vira [omitido]; texto livre (o motivo antigo com parênteses) também", () => {
  const casos: Array<[string, string, Record<string, unknown>, string]> = [
    ["[Kidmais Área da família]", "indisponível", { motivo: "ações da família indisponíveis (migration 125 ausente)", status: 503 }, "motivo"],
    ["[Kidmais Área da família]", "indisponível", { motivo: "maria@exemplo.com.br", status: 503 }, "motivo"],
    ["[cobrança]", "intenção de criação não atualizada - continua aberta", { motivo: "COMPENSADA" }, "motivo"],
    ["[cobrança]", "resultado da exclusão não gravado - marcador continua aberto", { motivo: "confirmada" }, "motivo"],
    ["[trava cobrança]", "recusa", { motivo: "webhook Resend" }, "motivo"],
    ["[assinatura]", "e-mail de confirmação do pedido não enviado", { motivo: "ENVIADO" }, "motivo"],
    ["[Resend webhook]", "falha de entrega de aviso não aplicada", { motivo: "OCUPADO" }, "motivo"],
  ];
  for (const [p, e, campos, chave] of casos) assert.equal(jsonDaLinha(linhaDeLog(p, e, campos))[chave], OMITIDO, `${p} ${e} ${JSON.stringify(campos)}`);
  // Valores válidos saem como vieram.
  assert.equal(linhaDeLog("[Kidmais Área da família]", "indisponível", { motivo: "pepper da identidade ausente", status: 503 }),
    '[Kidmais Área da família] indisponível {"motivo":"pepper da identidade ausente","status":503}');
  assert.equal(linhaDeLog("[trava cobrança]", "recusa", { motivo: "BANCO_PRODUCTION", ponto: "webhook Asaas" }), '[trava cobrança] recusa {"motivo":"BANCO_PRODUCTION"}');
  // Devolução: o rótulo (texto aberto) nunca sai, mesmo passado como motivo; só o erro sanitizado.
  assert.deepEqual(Object.keys(jsonDaLinha(linhaDeLog("[assinatura]", "não gravado no pedido - fica para conferência manual", { motivo: "resultado do cancelamento", erro: new Error(SENTINELA) }))), ["erro"]);
  assert.ok(!linhaDeLog("[assinatura]", "não gravado no pedido - fica para conferência manual", { motivo: "resultado do estorno", oQue: "resultado do estorno" }).includes("resultado do estorno"));
  // Eventos sem chave: nada além do contexto, mesmo com campos.
  assert.equal(linhaDeLog("[creditos]", "resultado do estorno não gravado - fica EM_CURSO", { erro: new Error(SENTINELA), motivo: "x" }), "[creditos] resultado do estorno não gravado - fica EM_CURSO {}");
  assert.equal(linhaDeLog("[Asaas webhook]", "evento não processado agora fica FALHOU para nova tentativa", { status: 500 }), "[Asaas webhook] evento não processado agora fica FALHOU para nova tentativa {}");
});

test("lote 6b-2c: página sem rota() (page.tsx) sai sem req/rota/empresa; rota com contexto sai com eles", () => {
  // Página: nenhum contexto aberto (não passa por rota()); req, rota e empresa não aparecem, e o erro segue sanitizado.
  const semCtx = jsonDaLinha(linhaDeLog("[Kidmais Área da família]", "falha ao ler a festa", { erro: Object.assign(new Error(SENTINELA), { code: "23505" }) }));
  assert.deepEqual(Object.keys(semCtx), ["erro"]);
  assert.ok(!JSON.stringify(semCtx).includes("maria"));
  const ctx = { req: ID, rota: "/b/[empresa]/minha-festa/api/acao", metodo: "POST" as const, empresa: EMPRESA };
  assert.deepEqual(Object.keys(jsonDaLinha(linhaDeLog("[Kidmais Área da família]", "indisponível", { motivo: "ações da família indisponíveis - migration 125 ausente", status: 503 }, ctx))),
    ["req", "rota", "motivo", "status", "empresa"]);
});

test("6c-1: eventos [db] declarados com ms, via, tipo, consulta e resultado por enumeração/formato fechado", () => {
  assert.ok(PREFIXOS_DECLARADOS.has("[db]"));
  assert.deepEqual(declaracaoDoEvento("[db]", "consulta lenta")?.chaves, ["ms", "via", "tipo", "consulta", "resultado"]);
  assert.deepEqual(declaracaoDoEvento("[db]", "espera por conexão")?.chaves, ["ms", "via"]);
  assert.deepEqual([...VIAS_DA_CONSULTA], ["pool", "transacao"]);
  assert.deepEqual([...TIPOS_DE_CONSULTA], ["SELECT", "INSERT", "UPDATE", "DELETE", "WITH", "outro"]);
  assert.deepEqual([...RESULTADOS_DA_CONSULTA], ["ok", "erro", "cancelada"]);
  const linha = (campos: Record<string, unknown>) => jsonDaLinha(linhaDeLog("[db]", "consulta lenta", campos));
  const base = { ms: 612, via: "pool", tipo: "WITH", consulta: "a1b2c3d4e5f6", resultado: "ok" };
  assert.deepEqual(linha(base), base);
  for (const via of VIAS_DA_CONSULTA) assert.equal(linha({ ...base, via }).via, via);
  for (const tipo of TIPOS_DE_CONSULTA) assert.equal(linha({ ...base, tipo }).tipo, tipo);
  for (const resultado of RESULTADOS_DA_CONSULTA) assert.equal(linha({ ...base, resultado }).resultado, resultado);
  for (const [chave, ruim] of [
    ["ms", null], ["ms", 612.4], ["ms", "612"], ["via", "POOL"], ["via", "transação"], ["tipo", "BEGIN"], ["tipo", "Select"],
    ["consulta", "A1B2C3D4E5F6"], ["consulta", "a1b2c3d4e5f"], ["consulta", "a1b2c3d4e5f6a"], ["consulta", "SELECT 1"], ["consulta", 123456789012],
    ["resultado", "57014"], ["resultado", "timeout"],
  ] as const) {
    assert.equal(linha({ ...base, [chave]: ruim })[chave], OMITIDO, `${chave}: ${String(ruim)}`);
  }
  // A espera não leva tipo/consulta/resultado nem com eles nos campos.
  assert.deepEqual(jsonDaLinha(linhaDeLog("[db]", "espera por conexão", { ...base, via: "transacao" })), { ms: 612, via: "transacao" });
});

// ----- 6b-2d: atendimento no WhatsApp (21 linhas) -----

const PREFIXO_ATENDIMENTO = "[Atendimento WhatsApp]";
const WORKER = "lib/whatsapp/atendimento/worker.ts";
/** As 22 linhas (a do limite do mês entrou em 29/12/2026): arquivo, prefixo, evento e nível (o do console de antes), em ordem de aparição no arquivo. */
const LOTE_6B2D: ReadonlyArray<readonly [string, string, string, "erro" | "aviso"]> = [
  [WORKER, PREFIXO_ATENDIMENTO, "aviso à equipe não enviado", "aviso"],
  [WORKER, PREFIXO_ATENDIMENTO, "aviso do limite do mês não enviado", "aviso"],
  [WORKER, PREFIXO_ATENDIMENTO, "aviso à equipe não enviado", "aviso"],
  [WORKER, PREFIXO_ATENDIMENTO, "cartão do funil não gravado", "aviso"],
  [WORKER, PREFIXO_ATENDIMENTO, "campanha do site não atribuída", "aviso"],
  [WORKER, PREFIXO_ATENDIMENTO, "cartão do funil não gravado", "aviso"],
  [WORKER, PREFIXO_ATENDIMENTO, "notas de voz sem direito não encaminhadas", "aviso"],
  [WORKER, PREFIXO_ATENDIMENTO, "interpretação falhou", "aviso"],
  [WORKER, PREFIXO_ATENDIMENTO, "saída cancelada - contagem mensal indisponível", "aviso"],
  [WORKER, PREFIXO_ATENDIMENTO, "entrada cancelada pelo portão", "aviso"],
  [WORKER, PREFIXO_ATENDIMENTO, "áudio não transcrito", "aviso"],
  [WORKER, PREFIXO_ATENDIMENTO, "entrada cancelada pelo portão", "aviso"],
  [WORKER, PREFIXO_ATENDIMENTO, "resposta do Wall-e falhou", "aviso"],
  [WORKER, PREFIXO_ATENDIMENTO, "resposta do Wall-e falhou", "aviso"],
  ["lib/whatsapp/atendimento/multiempresa.ts", PREFIXO_ATENDIMENTO, "chave multiempresa inválida - tratada como desligada", "erro"],
  ["lib/whatsapp/atendimento/multiempresa.ts", PREFIXO_ATENDIMENTO, "multiempresa sem a migration 117 - modo piloto", "erro"],
  ["lib/whatsapp/atendimento/multiempresa.ts", PREFIXO_ATENDIMENTO, "status não aplicado", "aviso"],
  ["lib/whatsapp/atendimento/erros.ts", PREFIXO_ATENDIMENTO, "falha na rota do painel", "erro"],
  ["lib/whatsapp/atendimento/walle/porta.ts", PREFIXO_ATENDIMENTO, "modelo do Wall-e falhou - seguindo pelas regras", "aviso"],
  ["lib/whatsapp/atendimento/walle/teste.ts", PREFIXO_ATENDIMENTO, "teste do Wall-e falhou", "aviso"],
  ["app/api/admin/inteligencia/whatsapp/modelo.ts", PREFIXO_ATENDIMENTO, "modo modelo pedido - modo efetivo em regras", "aviso"],
  ["app/api/admin/inteligencia/whatsapp/modelo.ts", PREFIXO_ATENDIMENTO, "uso da transcrição não registrado", "aviso"],
];

const fonteDe = (a: string) => readFileSync(a, "utf8");
/** Literais de uma união de strings declarada como `type <nome> = ...;`, lidos da fonte: causa nova entra no teste sozinha. */
function literaisDoTipo(arquivo: string, nome: string): string[] {
  const fonte = ts.createSourceFile(arquivo, fonteDe(arquivo), ts.ScriptTarget.Latest, true);
  const tipo = fonte.statements.find((s): s is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(s) && s.name.text === nome)?.type;
  assert.ok(tipo, `${arquivo}: ${nome} existe`);
  return (ts.isUnionTypeNode(tipo) ? [...tipo.types] : [tipo]).map((t) => {
    assert.ok(ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal), `${nome}: só literais`);
    return t.literal.text;
  });
}
const MIDIA_META = "lib/whatsapp/atendimento/midia-meta.ts";
const MODELO_WHATSAPP = "app/api/admin/inteligencia/whatsapp/modelo.ts";
/** Todos os nós da fonte, em ordem de aparição. */
function nosDe(arquivo: string): ts.Node[] {
  const nos: ts.Node[] = [];
  const visitar = (no: ts.Node) => { nos.push(no); ts.forEachChild(no, visitar); };
  visitar(ts.createSourceFile(arquivo, fonteDe(arquivo), ts.ScriptTarget.Latest, true));
  return nos;
}
/**
 * Literais de uma expressão, os dois ramos do condicional incluídos e SEM filtrar o conteúdo (r1 do Astra: filtrar pela forma
 * escondia justamente o código fora da forma). O que não é literal só passa se `aceito` o reconhecer; o resto reprova.
 */
function literaisDaExpressao(no: ts.Expression | undefined, onde: string, aceito: (no: ts.Expression) => boolean): string[] {
  assert.ok(no, `${onde}: sem argumento`);
  if (ts.isParenthesizedExpression(no)) return literaisDaExpressao(no.expression, onde, aceito);
  if (ts.isStringLiteralLike(no)) return [no.text];
  if (ts.isConditionalExpression(no)) return [...literaisDaExpressao(no.whenTrue, onde, aceito), ...literaisDaExpressao(no.whenFalse, onde, aceito)];
  assert.ok(aceito(no), `${onde}: expressão que não se resolve em literais: ${no.getText()}`);
  return [];
}
/** Aceita só as expressões da lista, pelo texto exato, e anota as vistas (quem chama confere que nenhuma sobrou na lista). */
function soExpressoes(lista: readonly string[]) {
  const vistas = new Set<string>();
  return { aceito: (no: ts.Expression) => lista.includes(no.getText()) && Boolean(vistas.add(no.getText())), conferir: (onde: string) => assert.deepEqual([...vistas].sort(), [...lista].sort(), onde) };
}
/** Causas do download: `new AudioIndisponivel(causa)` e o terceiro argumento de `lerLimitado(r, limite, causa)`. */
function causasDoDownload(): string[] {
  const nos = nosDe(MIDIA_META);
  const ler = nos.filter((n): n is ts.FunctionDeclaration => ts.isFunctionDeclaration(n) && n.name?.text === "lerLimitado");
  assert.equal(ler.length, 1, "um lerLimitado");
  const parametro = ler[0].parameters[2]?.name;
  assert.ok(ler[0].parameters.length === 3 && parametro && ts.isIdentifier(parametro), "causa é o terceiro parâmetro de lerLimitado");
  // Dentro de lerLimitado o nome da causa só aparece no parâmetro e nos repasses: sem outra declaração nem reatribuição.
  const repasse = (no: ts.Node) => ts.isIdentifier(no) && no.text === parametro.text && ts.isNewExpression(no.parent) && no.parent.arguments?.[0] === no
    && ts.findAncestor(no, (p) => ts.isFunctionLike(p)) === ler[0];
  for (const n of nos) {
    if (ts.isIdentifier(n) && n.text === parametro.text && n !== parametro && ts.findAncestor(n, (p) => p === ler[0])) assert.ok(repasse(n), `lerLimitado: uso inesperado de ${n.text}`);
    // Só chamada direta: um apelido da função ou da classe esconderia causas daqui.
    if (ts.isIdentifier(n) && n.text === "lerLimitado") assert.ok(n.parent === ler[0] || (ts.isCallExpression(n.parent) && n.parent.expression === n), "lerLimitado só em chamada direta");
    if (ts.isIdentifier(n) && n.text === "AudioIndisponivel") {
      assert.ok(ts.isClassDeclaration(n.parent) || (ts.isNewExpression(n.parent) && n.parent.expression === n)
        || (ts.isBinaryExpression(n.parent) && n.parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && n.parent.right === n), "AudioIndisponivel só em new e instanceof");
    }
  }
  return nos.flatMap((n) => {
    if (ts.isNewExpression(n) && n.expression.getText() === "AudioIndisponivel") return literaisDaExpressao(n.arguments?.[0], "new AudioIndisponivel", repasse);
    if (ts.isCallExpression(n) && n.expression.getText() === "lerLimitado") return literaisDaExpressao(n.arguments[2], "causa de lerLimitado", () => false);
    return [];
  });
}
/** Causas do worker: todo valor dado à variável `causa` e os literais de `falha:` nas linhas de log. */
function causasDoWorker(): string[] {
  // Não literais legítimos: causa da transcrição (CausaTranscricao), do download (causasDoDownload) e o motivo seguro do erro.
  const daCausa = soExpressoes(["r.causa", "`DOWNLOAD_${erro.causa}`", "motivoSeguro(erro)"]);
  const daFalha = soExpressoes(["codigo", "motivoSeguro(erro)", "causa"]);
  const valores = nosDe(WORKER).flatMap((n) => {
    if (ts.isVariableDeclaration(n) && n.name.getText() === "causa") return literaisDaExpressao(n.initializer, "causa do worker", daCausa.aceito);
    if (ts.isBinaryExpression(n) && n.left.getText() === "causa" && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      assert.equal(n.operatorToken.kind, ts.SyntaxKind.EqualsToken, "causa do worker: só atribuição simples");
      return literaisDaExpressao(n.right, "causa do worker", daCausa.aceito);
    }
    if (ts.isPropertyAssignment(n) && n.name.getText() === "falha") return literaisDaExpressao(n.initializer, "falha do worker", daFalha.aceito);
    return [];
  });
  daCausa.conferir("não literais da causa"); daFalha.conferir("não literais da falha");
  return valores;
}
/** Mensagens de `new Error(...)` das portas do modelo; as duas com a causa do roteador são montadas no teste. */
function errosDoModelo(): string[] {
  const comCausa = soExpressoes(["`ATENDIMENTO_MODELO_INDISPONIVEL:${resultado.causa}`", "`ATENDIMENTO_MODELO_INDISPONIVEL:${resultado.alertas.join(':')}`"]);
  const valores = nosDe(MODELO_WHATSAPP).flatMap((n) => ts.isNewExpression(n) && n.expression.getText() === "Error" ? literaisDaExpressao(n.arguments?.[0], "new Error do modelo", comCausa.aceito) : []);
  comCausa.conferir("não literais do modelo");
  return valores;
}
const falhaNaLinha = (falha: unknown) => jsonDaLinha(linhaDeLog(PREFIXO_ATENDIMENTO, "áudio não transcrito", { falha })).falha;

test("lote 6b-2d: as 22 linhas usam registrar com prefixo, evento e nível esperados, sem console no arquivo", () => {
  assert.equal(LOTE_6B2D.length, 22);
  const porArquivo = new Map<string, Array<readonly [string, string, string]>>();
  for (const [a, p, e, n] of LOTE_6B2D) porArquivo.set(a, [...(porArquivo.get(a) ?? []), [p, e, n]]);
  assert.deepEqual([...porArquivo].map(([a, l]) => [path.posix.basename(a), l.length]), [["worker.ts", 14], ["multiempresa.ts", 3], ["erros.ts", 1], ["porta.ts", 1], ["teste.ts", 1], ["modelo.ts", 2]]);
  for (const [arquivo, esperado] of porArquivo) {
    const { chamadas, consoles } = analisar(arquivo);
    assert.equal(consoles, 0, `${arquivo}: console.* sobrou`);
    // Sem o quarto argumento vale o nível padrão do logger: aviso (console.warn).
    assert.deepEqual(chamadas.map((c) => [literal(c.args[0]), literal(c.args[1]), c.args[3] ? literal(c.args[3]) : "aviso"]), esperado, arquivo);
  }
  const usados = new Set(LOTE_6B2D.map(([, , e]) => e));
  // Pares do atendimento que já existiam (rotas do processador e da retenção, 6b-2b; origem-chegada.ts, 162).
  const antes = new Set([...PILOTO_6B2B.filter(([, p]) => p === PREFIXO_ATENDIMENTO).map(([, , e]) => e), "origem da mensagem não aplicada"]);
  for (const d of EVENTOS) if (d.prefixo === PREFIXO_ATENDIMENTO) assert.ok(usados.has(d.evento) || antes.has(d.evento), `par declarado sem uso: ${d.evento}`);
});

test("lote 6b-2d: chaves de cada evento e motivos iguais aos literais do código", () => {
  const chaves = (evento: string) => declaracaoDoEvento(PREFIXO_ATENDIMENTO, evento)?.chaves;
  const esperadas: Record<string, readonly string[]> = {
    "falha na rota do painel": ["erro"], "campanha do site não atribuída": ["quantidade"],
    "chave multiempresa inválida - tratada como desligada": [], "multiempresa sem a migration 117 - modo piloto": [], "saída cancelada - contagem mensal indisponível": [],
    "status não aplicado": ["motivo"], "entrada cancelada pelo portão": ["motivo"], "modo modelo pedido - modo efetivo em regras": ["motivo"],
  };
  for (const e of new Set(LOTE_6B2D.map(([, , x]) => x))) assert.deepEqual(chaves(e), esperadas[e] ?? ["falha"], e);
  const uniao = (m: readonly string[]) => m.map((x) => `'${x}'`).join(" | ");
  assert.ok(fonteDe("lib/whatsapp/atendimento/multiempresa.ts").includes(`function anomalia(motivo: ${uniao(MOTIVOS_STATUS_NAO_APLICADO)}) {`));
  assert.ok(fonteDe(WORKER).includes(`async function cancelarEntrada(mensagem: Mensagem, motivo: ${uniao(MOTIVOS_ENTRADA_CANCELADA)}) {`));
  // Modo REGRAS: todos os motivos do tipo, menos AUTORIZADO, que só sai com modo MODELO (e a linha só sai em REGRAS).
  assert.ok(fonteDe("lib/whatsapp/atendimento/configuracao.ts").includes(`motivo: ${uniao([...MOTIVOS_MODO_REGRAS, "AUTORIZADO"])} }`));
  assert.equal(jsonDaLinha(linhaDeLog(PREFIXO_ATENDIMENTO, "entrada cancelada pelo portão", { motivo: "COLISAO_DETECTADA" })).motivo, OMITIDO);
});

test("falha: código real sai inteiro; texto livre, telefone, CPF, minúscula fora de ERRO_ e mais de 120 viram [omitido]", () => {
  for (const ok of [
    "ATENDIMENTO_MODELO_INDISPONIVEL:HTTP_4XX", "ATENDIMENTO_ORCAMENTO_SEM_TETO_EMPRESA", "DOWNLOAD_SHA256_DIFERENTE", "SQLSTATE_23505", "23505", "XX001",
    "ERRO_TypeError", "ERRO_DESCONHECIDO", "WALLE_SEM_SAIDAS", "A:B:C", "A".repeat(TAMANHO_MAXIMO_FALHA),
  ]) assert.equal(falhaNaLinha(ok), ok, ok);
  for (const ruim of [
    "", ":", "A:", ":A", "A::B", "falhou", "TypeError", "ERRO_Type Error", "ERRO_TypeError:X", "A:ERRO_TypeError", "quanto custa? 61 99999-0000", SENTINELA,
    "5561999990000", "61999990000", "12345678901", "CPF_12345678901", "ERRO_5561999990000", "A:12345678", "A\nB", "A\n", "AÇÃO", "A".repeat(TAMANHO_MAXIMO_FALHA + 1),
    null, undefined, 23505, { toString: () => "A" }, ["A"],
  ]) assert.equal(falhaNaLinha(ruim), OMITIDO, JSON.stringify(ruim));
  assert.ok(!FALHA.test("ERRO_Tipo-X"));
  // motivoSeguro com texto livre: só o tipo do erro chega à linha.
  assert.equal(falhaNaLinha(motivoSeguro(new TypeError(SENTINELA))), "ERRO_TypeError");
});

test("quantidade: inteiro de 0 a 9999; o resto vira [omitido]", () => {
  const q = (quantidade: unknown) => jsonDaLinha(linhaDeLog(PREFIXO_ATENDIMENTO, "campanha do site não atribuída", { quantidade })).quantidade;
  for (const ok of [0, 1, 250, QUANTIDADE_MAXIMA]) assert.equal(q(ok), ok);
  for (const ruim of [-1, 1.5, QUANTIDADE_MAXIMA + 1, 5561999990000, NaN, Infinity, "1", null, undefined, [1]]) assert.equal(q(ruim), OMITIDO, String(ruim));
});

test("falha: nenhuma causa conhecida do modelo, da transcrição, do download de áudio ou do worker sai omitida", () => {
  const modelo = literaisDoTipo("lib/inteligencia/contratos.ts", "CausaModelo");
  const alertas = literaisDoTipo("lib/inteligencia/modelos/roteador.ts", "AlertaRoteador");
  const transcricao = literaisDoTipo("lib/inteligencia/modelos/transcricao.ts", "CausaTranscricao");
  const download = new Set(causasDoDownload());
  for (const c of ["ID_INVALIDO", "SEM_CONEXAO", "SEM_VERSAO", "CONSULTA_HTTP", "CONSULTA_GRANDE", "CONSULTA_INVALIDA", "URL_FORA_DA_LISTA", "SEM_TAMANHO", "GRANDE_DEMAIS",
    "REDIRECIONAMENTO", "DOWNLOAD_HTTP", "TAMANHO_DIFERENTE", "SHA256_DIFERENTE", "PRAZO", "REDE"]) assert.ok(download.has(c), `download sem ${c}`);
  const doWorker = causasDoWorker();
  assert.ok(doWorker.length >= 10 && doWorker.includes("WALLE_SEM_SAIDAS"), `só ${doWorker.length} causas no worker`);
  // Códigos que as portas do modelo lançam (composition root), com e sem causa.
  const raiz = errosDoModelo();
  assert.ok(raiz.includes("ATENDIMENTO_ORCAMENTO_AUSENTE") && raiz.includes("ATENDIMENTO_ORCAMENTO_SEM_TETO_EMPRESA"));
  const causas = [
    ...[...modelo, ...alertas, alertas.join(":")].map((c) => motivoSeguro(new Error(`ATENDIMENTO_MODELO_INDISPONIVEL:${c}`))),
    ...raiz, ...transcricao, ...[...download].map((c) => `DOWNLOAD_${c}`), ...doWorker,
  ];
  // O código da porta do modelo passa inteiro por motivoSeguro antes de chegar à linha.
  for (const c of raiz) assert.equal(motivoSeguro(new Error(c)), c, c);
  assert.ok(modelo.length >= 8 && transcricao.length >= 11 && causas.length >= 45, String(causas.length));
  for (const c of causas) {
    assert.ok(!c.startsWith("ERRO_"), c);
    assert.equal(falhaNaLinha(c), c, c);
  }
});

// ----- 6b-2e-1: canal MCP e OAuth (6 linhas) -----

const PREFIXO_MCP = "[Kidmais MCP]";
const SERVIDOR_MCP = "lib/integracoes/mcp/servidor.ts";
const CONEXOES_OAUTH = "lib/integracoes/oauth/conexoes.ts";
/** As 6 linhas: arquivo, prefixo, evento e nível (o do console de antes), em ordem de aparição no arquivo. */
const LOTE_6B2E1: ReadonlyArray<readonly [string, string, string, "erro" | "aviso"]> = [
  [SERVIDOR_MCP, PREFIXO_MCP, "canal indisponível - 503", "erro"],
  [SERVIDOR_MCP, PREFIXO_MCP, "canal indisponível - 503", "erro"],
  [SERVIDOR_MCP, PREFIXO_MCP, "transporte respondeu", "erro"],
  ["app/api/mcp/dependencias.ts", PREFIXO_MCP, "auditoria não gravada", "erro"],
  [CONEXOES_OAUTH, PREFIXO_MCP, "falhas registradas indisponíveis", "aviso"],
  ["lib/integracoes/oauth/identidade-sessao.ts", PREFIXO_MCP, "identidade indisponível", "aviso"],
];

/**
 * Forma de um nó da AST (r2 do Astra, P3): tipo do nó e filhos, com o texto dos literais e dos nomes, sem posição, espaço,
 * quebra de linha, comentário nem estilo de aspas. Trocar um nome, um literal, um tipo ou a ordem muda a forma.
 */
function forma(no: ts.Node): unknown {
  if (ts.isStringLiteralLike(no)) return ["texto", no.text];
  if (ts.isIdentifier(no) || ts.isPrivateIdentifier(no) || ts.isNumericLiteral(no)) return [ts.SyntaxKind[no.kind], no.text];
  const filhos: unknown[] = [];
  ts.forEachChild(no, (f) => { filhos.push(forma(f)); });
  // `typeof import(...)`: o typeof é um sinalizador do nó, não um filho.
  return [ts.SyntaxKind[no.kind], ...(ts.isImportTypeNode(no) ? [no.isTypeOf] : []), ...filhos];
}
/** A 1ª instrução de um trecho de código esperado, conferida pelo tipo de nó. */
function declaracaoEsperada<T extends ts.Node>(codigo: string, eh: (n: ts.Node) => n is T): T {
  const st = ts.createSourceFile("esperado.ts", codigo, ts.ScriptTarget.Latest, true).statements[0];
  assert.ok(st && eh(st), `trecho esperado mal formado: ${codigo}`);
  return st;
}
const expressaoEsperada = (codigo: string) => declaracaoEsperada(`${codigo};`, ts.isExpressionStatement).expression;
/** Assinatura de uma função (modificadores, nome, parâmetros e tipo de retorno), sem o corpo. */
const assinatura = (f: ts.FunctionDeclaration) => [(f.modifiers ?? []).map(forma), f.name && forma(f.name), (f.typeParameters ?? []).map(forma), f.parameters.map(forma), f.type && forma(f.type)];
/** Chamadas diretas de `registrar(...)` dentro de um nó. */
function chamadasDeRegistrar(raiz: ts.Node): ts.CallExpression[] {
  const achadas: ts.CallExpression[] = [];
  const visitar = (n: ts.Node) => { if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "registrar") achadas.push(n); ts.forEachChild(n, visitar); };
  visitar(raiz);
  return achadas;
}
/**
 * Capacidades que a auditoria do follow-up recebe, pelos símbolos: o argumento de `deps.registrar(evento)` → a `const` do
 * evento → a propriedade `capacidade` do objeto → a `const` que a fornece → os literais de cada ramo (repetidos contam).
 * Atribuir `.capacidade` depois da criação reprova.
 */
function capacidadesDaAuditoriaDoFollowup(): string[] {
  const arquivo = "lib/integracoes/mcp/followup.ts";
  const { fonte, checker } = fonteComSimbolos(arquivo, fonteDe(arquivo));
  const nos: ts.Node[] = [];
  const visitar = (n: ts.Node) => { nos.push(n); ts.forEachChild(n, visitar); };
  visitar(fonte);
  const inicialDaConst = (id: ts.Expression, onde: string): ts.Expression => {
    assert.ok(ts.isIdentifier(id), `${onde}: esperado um identificador, veio ${id.getText()}`);
    const decl = checker.getSymbolAtLocation(id)?.valueDeclaration;
    assert.ok(decl && ts.isVariableDeclaration(decl) && decl.initializer, `${onde}: ${id.text} sem declaração com valor`);
    assert.ok(ts.isVariableDeclarationList(decl.parent) && (decl.parent.flags & ts.NodeFlags.Const) !== 0, `${onde}: ${id.text} não é const`);
    return decl.initializer;
  };
  const auditorias = nos.filter((n): n is ts.CallExpression => ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "registrar" && n.expression.expression.getText() === "deps");
  assert.equal(auditorias.length, 1, "uma chamada de auditoria no follow-up");
  assert.equal(auditorias[0].arguments.length, 1);
  const evento = inicialDaConst(auditorias[0].arguments[0], "evento da auditoria");
  assert.ok(ts.isObjectLiteralExpression(evento), "o evento é um objeto literal");
  const props = evento.properties.filter((p) => p.name?.getText() === "capacidade");
  assert.ok(props.length === 1 && ts.isPropertyAssignment(props[0]), "uma propriedade capacidade com valor");
  const reatribuida = nos.some((n) => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && n.left.name.text === "capacidade");
  assert.equal(reatribuida, false, "capacidade não é reatribuída depois");
  const valor = (props[0] as ts.PropertyAssignment).initializer;
  return literaisDaExpressao(ts.isIdentifier(valor) ? inicialDaConst(valor, "capacidade") : valor, "capacidade do follow-up", () => false);
}

test("lote 6b-2e-1: as 6 linhas usam registrar com prefixo, evento e nível esperados; nenhum console de log sobrou", () => {
  assert.equal(LOTE_6B2E1.length, 6);
  const porArquivo = new Map<string, Array<readonly [string, string, string]>>();
  for (const [a, p, e, n] of LOTE_6B2E1) porArquivo.set(a, [...(porArquivo.get(a) ?? []), [p, e, n]]);
  assert.equal(porArquivo.size, 4);
  for (const [arquivo, esperado] of porArquivo) {
    const { chamadas, consoles } = analisar(arquivo);
    // servidor.ts: os 3 `console` que sobram são de semAvisoDeRespostaJson (filtro do aviso do SDK, fora da fatia).
    assert.equal(consoles, arquivo === SERVIDOR_MCP ? 3 : 0, `${arquivo}: console.* sobrou`);
    assert.deepEqual(chamadas.map((c) => [literal(c.args[0]), literal(c.args[1]), c.args[3] ? literal(c.args[3]) : "aviso"]), esperado, arquivo);
  }
  const servidor = fonteDe(SERVIDOR_MCP);
  assert.equal((servidor.match(/console\.(error|info|log)/g) ?? []).length, 0, "nenhum console.error/info/log no servidor do MCP");
  assert.equal((servidor.match(/console\.warn/g) ?? []).length, 3, "só os três de semAvisoDeRespostaJson");
  // Todo par [Kidmais MCP] da tabela é usado por alguma das 6 linhas.
  const usados = new Set(LOTE_6B2E1.map(([, , e]) => e));
  for (const d of EVENTOS) if (d.prefixo === PREFIXO_MCP) assert.ok(usados.has(d.evento), `par declarado sem uso: ${d.evento}`);
});

test("lote 6b-2e-1: chaves de cada evento; motivos iguais aos códigos do 503, às ferramentas e às categorias do código", () => {
  const chaves = (evento: string) => declaracaoDoEvento(PREFIXO_MCP, evento)?.chaves;
  assert.deepEqual(chaves("canal indisponível - 503"), ["motivo", "erro"]);
  assert.deepEqual(chaves("transporte respondeu"), ["status"]);
  assert.deepEqual(chaves("auditoria não gravada"), ["motivo", "codigo"]);
  assert.deepEqual(chaves("falhas registradas indisponíveis"), ["motivo"]);
  assert.deepEqual(chaves("identidade indisponível"), ["motivo"]);
  assert.equal(declaracaoDoEvento(PREFIXO_MCP, "canal indisponível - 503")?.motivos, MOTIVOS_MCP_INDISPONIVEL);
  assert.equal(declaracaoDoEvento(PREFIXO_MCP, "auditoria não gravada")?.motivos, MOTIVOS_CAPACIDADE_MCP);
  assert.equal(declaracaoDoEvento(PREFIXO_MCP, "falhas registradas indisponíveis")?.motivos, CATEGORIAS_FALHA_DE_LEITURA);
  assert.equal(declaracaoDoEvento(PREFIXO_MCP, "identidade indisponível")?.motivos, CATEGORIAS_FALHA_DE_LEITURA);

  // 503: indisponivel recebe a união; os primeiros argumentos das chamadas são exatamente os 5 códigos, cada um uma vez.
  // Pela AST (r2 do Astra, P3): assinatura e chamadas comparadas nó a nó; quebra de linha, aspas e espaços não contam.
  const indisponivel = nosDe(SERVIDOR_MCP).find((n): n is ts.FunctionDeclaration => ts.isFunctionDeclaration(n) && n.name?.text === "indisponivel");
  assert.ok(indisponivel, "indisponivel existe");
  assert.deepEqual(assinatura(indisponivel), assinatura(declaracaoEsperada("function indisponivel(motivo: (typeof MOTIVOS_MCP_INDISPONIVEL)[number], erro?: unknown, headers: Record<string, string> = {}) {}", ts.isFunctionDeclaration)));
  assert.deepEqual(chamadasDeRegistrar(indisponivel).map(forma), [
    'registrar("[Kidmais MCP]", "canal indisponível - 503", { motivo }, "erro")',
    'registrar("[Kidmais MCP]", "canal indisponível - 503", { motivo, erro }, "erro")',
  ].map((c) => forma(expressaoEsperada(c))));
  const chamadasDoIndisponivel = nosDe(SERVIDOR_MCP).flatMap((n) => ts.isCallExpression(n) && n.expression.getText() === "indisponivel" ? literaisDaExpressao(n.arguments[0], "motivo do 503", () => false) : []);
  assert.deepEqual([...chamadasDoIndisponivel].sort(), [...MOTIVOS_MCP_INDISPONIVEL].sort());
  assert.deepEqual([...MOTIVOS_MCP_INDISPONIVEL], ["CANAL_DESLIGADO", "LEITURAS_NO_TETO", "SCHEMA_AUSENTE", "VERIFICACAO_FALHOU", "VERIFICACAO_INDISPONIVEL"]);

  // Auditoria: EventoFerramenta["capacidade"] é união fechada (as ferramentas do canal, as duas do follow-up e as da conversão).
  // Pela AST (r1 do Astra, P3): o tipo de `capacidade` é a união de NomeFerramentaMcp, dos literais do follow-up e de
  // FERRAMENTAS_CONVERSAO; os nomes que o follow-up registra são exatamente esses literais.
  const capacidade = nosDe("lib/integracoes/mcp/ferramentas.ts").find((n): n is ts.PropertySignature => ts.isPropertySignature(n) && n.name.getText() === "capacidade");
  assert.ok(capacidade?.type && ts.isUnionTypeNode(capacidade.type), "capacidade deixou de ser união");
  const membros = capacidade.type.types;
  const literaisDoTipo = membros.flatMap((m) => ts.isLiteralTypeNode(m) && ts.isStringLiteral(m.literal) ? [m.literal.text] : []);
  assert.deepEqual([...literaisDoTipo].sort(), ["iafest_atualizar_followup", "iafest_listar_followup"]);
  const tipoEsperado = declaracaoEsperada("type T = NomeFerramentaMcp | typeof import('./conversao.ts').FERRAMENTAS_CONVERSAO[number];", ts.isTypeAliasDeclaration).type;
  assert.ok(ts.isUnionTypeNode(tipoEsperado));
  assert.deepEqual(membros.filter((m) => !ts.isLiteralTypeNode(m)).map(forma), tipoEsperado.types.map(forma));
  // Follow-up (r2 do Astra, P3): a capacidade que chega à auditoria (`deps.registrar(evento)`) vem dos ramos da expressão
  // que a fornece; cada ramo conta (sem juntar repetidos), então os dois ramos com o mesmo nome reprovam.
  assert.deepEqual([...capacidadesDaAuditoriaDoFollowup()].sort(), ["iafest_atualizar_followup", "iafest_listar_followup"]);
  assert.deepEqual([...MOTIVOS_CAPACIDADE_MCP], [...FERRAMENTAS_MCP, "iafest_atualizar_followup", "iafest_listar_followup", ...FERRAMENTAS_CONVERSAO]);
  assert.equal(MOTIVOS_CAPACIDADE_MCP.length, 13, "as 13 capacidades");
  const auditoria = nosDe("app/api/mcp/dependencias.ts").filter((n): n is ts.CallExpression => ts.isCallExpression(n) && n.expression.getText() === "registrar" && literal(n.arguments[1]) === "auditoria não gravada");
  assert.deepEqual(auditoria.map(forma), [forma(expressaoEsperada('registrar("[Kidmais MCP]", "auditoria não gravada", { motivo: evento.capacidade, codigo: evento.codigo }, "erro")'))]);

  // OAuth: o tipo de retorno de categoriaDaFalhaDeLeitura sai da constante; os literais devolvidos são as 6 categorias.
  const nosConexoes = nosDe(CONEXOES_OAUTH);
  const aliasCategoria = nosConexoes.find((n): n is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(n) && n.name.text === "CategoriaDaFalhaDeLeitura");
  assert.ok(aliasCategoria, "CategoriaDaFalhaDeLeitura existe");
  assert.deepEqual(forma(aliasCategoria), forma(declaracaoEsperada("export type CategoriaDaFalhaDeLeitura = (typeof CATEGORIAS_FALHA_DE_LEITURA)[number];", ts.isTypeAliasDeclaration)));
  const funcao = nosConexoes.find((n): n is ts.FunctionDeclaration => ts.isFunctionDeclaration(n) && n.name?.text === "categoriaDaFalhaDeLeitura");
  assert.ok(funcao);
  assert.deepEqual(assinatura(funcao), assinatura(declaracaoEsperada("export function categoriaDaFalhaDeLeitura(e: unknown): CategoriaDaFalhaDeLeitura {}", ts.isFunctionDeclaration)));
  const devolvidos: string[] = [];
  const visitar = (n: ts.Node) => { if (ts.isReturnStatement(n)) devolvidos.push(...literaisDaExpressao(n.expression, "categoria", () => false)); ts.forEachChild(n, visitar); };
  visitar(funcao);
  assert.deepEqual([...devolvidos].sort(), [...CATEGORIAS_FALHA_DE_LEITURA].sort());
});

test("lote 6b-2e-1: cada código do 503, cada ferramenta e cada categoria passa inteiro; fora da enumeração vira [omitido]", () => {
  for (const motivo of MOTIVOS_MCP_INDISPONIVEL) {
    assert.equal(linhaDeLog(PREFIXO_MCP, "canal indisponível - 503", { motivo }), `[Kidmais MCP] canal indisponível - 503 {"motivo":"${motivo}"}`);
  }
  for (const motivo of MOTIVOS_CAPACIDADE_MCP) {
    assert.equal(linhaDeLog(PREFIXO_MCP, "auditoria não gravada", { motivo, codigo: "INDISPONIVEL" }), `[Kidmais MCP] auditoria não gravada {"motivo":"${motivo}","codigo":"INDISPONIVEL"}`);
  }
  for (const evento of ["falhas registradas indisponíveis", "identidade indisponível"]) {
    for (const motivo of CATEGORIAS_FALHA_DE_LEITURA) assert.equal(linhaDeLog(PREFIXO_MCP, evento, { motivo }), `[Kidmais MCP] ${evento} {"motivo":"${motivo}"}`);
  }
  // As categorias reais que a função devolve chegam inteiras à linha.
  for (const erro of [{ name: "PrazoDaTransacaoVencido" }, { name: "CanalOcupado" }, { name: "SchemaMcpAusente" }, { code: "57014" }, { code: "55P03" }, new Error(SENTINELA)]) {
    const motivo = categoriaDaFalhaDeLeitura(erro);
    assert.equal(jsonDaLinha(linhaDeLog(PREFIXO_MCP, "identidade indisponível", { motivo })).motivo, motivo);
  }
  const fora: Array<[string, Record<string, unknown>]> = [
    // Os textos de antes viram [omitido]: a enumeração é só de códigos.
    ["canal indisponível - 503", { motivo: "canal desligado ou sem URL configurada" }],
    ["canal indisponível - 503", { motivo: "verificação do acesso falhou" }],
    ["canal indisponível - 503", { motivo: "canal_desligado" }],
    ["canal indisponível - 503", { motivo: "PRAZO_DA_APLICACAO" }],
    ["auditoria não gravada", { motivo: "kidmais_apagar_tudo", codigo: "OK" }],
    ["auditoria não gravada", { motivo: SENTINELA, codigo: "OK" }],
    ["falhas registradas indisponíveis", { motivo: "57014" }],
    ["falhas registradas indisponíveis", { motivo: "CANAL_DESLIGADO" }],
    ["identidade indisponível", { motivo: "vaga_ocupada" }],
    ["identidade indisponível", { motivo: SENTINELA }],
  ];
  for (const [evento, campos] of fora) {
    const linha = linhaDeLog(PREFIXO_MCP, evento, campos);
    assert.equal(jsonDaLinha(linha).motivo, OMITIDO, `${evento} ${JSON.stringify(campos)}`);
    assert.ok(!linha.includes("maria") && !linha.includes("12345678901"), linha);
  }
  // codigo e status pelos validadores de sempre; erro só pela forma segura.
  assert.equal(jsonDaLinha(linhaDeLog(PREFIXO_MCP, "auditoria não gravada", { motivo: "kidmais_consultar_festa", codigo: "falha livre" })).codigo, OMITIDO);
  assert.equal(linhaDeLog(PREFIXO_MCP, "transporte respondeu", { status: 500 }), '[Kidmais MCP] transporte respondeu {"status":500}');
  assert.equal(jsonDaLinha(linhaDeLog(PREFIXO_MCP, "transporte respondeu", { status: "500" })).status, OMITIDO);
  const comErro = linhaDeLog(PREFIXO_MCP, "canal indisponível - 503", { motivo: "VERIFICACAO_FALHOU", erro: Object.assign(new Error(SENTINELA), { code: "57P01" }) });
  assert.ok(comErro.startsWith('[Kidmais MCP] canal indisponível - 503 {"motivo":"VERIFICACAO_FALHOU","erro":{'), comErro);
  assert.equal((jsonDaLinha(comErro).erro as Record<string, unknown>).codigo, "57P01");
  assert.ok(!comErro.includes("maria") && !comErro.includes("12345678901") && !comErro.includes("Falha ao gravar"), comErro);
});

// ----- 6b-2e-2: leitura de documentos pela IA, resposta sem texto e lead do pedido público (6 linhas) -----

const PREFIXO_IA = "[Kidmais IA]";
const VALIDAR_LEITURA = "lib/inteligencia/documentos/validar-leitura.ts";
/** As 6 linhas: arquivo, prefixo, evento e nível (o `console.warn` de antes), em ordem de aparição no arquivo. */
const LOTE_6B2E2: ReadonlyArray<readonly [string, string, string, "erro" | "aviso"]> = [
  [VALIDAR_LEITURA, PREFIXO_IA, "leitura fora do formato", "aviso"],
  [VALIDAR_LEITURA, PREFIXO_IA, "leitura aparada ao limite", "aviso"],
  [VALIDAR_LEITURA, PREFIXO_IA, "leitura fora do formato", "aviso"],
  [VALIDAR_LEITURA, PREFIXO_IA, "leitura fora do formato", "aviso"],
  ["lib/inteligencia/modelos/openai-compativel.ts", PREFIXO_IA, "resposta sem texto", "aviso"],
  ["lib/marketing/meta/lead-publico.ts", "[meta]", "lead do pedido público não registrado", "aviso"],
];
/** Chaves passadas em cada chamada do lote, pela AST (nome das propriedades do objeto literal do 3º argumento). */
const chavesDaChamada = (c: Chamada) => {
  const campos = c.args[2];
  assert.ok(campos && ts.isObjectLiteralExpression(campos), `${c.arquivo}:${c.linha}: campos em objeto literal`);
  return campos.properties.map((p) => {
    assert.ok((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && ts.isIdentifier(p.name), `${c.arquivo}:${c.linha}: propriedade simples`);
    return p.name.text;
  });
};

test("lote 6b-2e-2: as 6 linhas usam registrar com prefixo, evento, nível e chaves esperados; nenhum console sobrou", () => {
  assert.equal(LOTE_6B2E2.length, 6);
  const porArquivo = new Map<string, Array<readonly [string, string, string]>>();
  for (const [a, p, e, n] of LOTE_6B2E2) porArquivo.set(a, [...(porArquivo.get(a) ?? []), [p, e, n]]);
  assert.equal(porArquivo.size, 3);
  const chaves: string[][] = [];
  for (const [arquivo, esperado] of porArquivo) {
    const { chamadas, consoles } = analisar(arquivo);
    assert.equal(consoles, 0, `${arquivo}: console.* sobrou`);
    assert.deepEqual(chamadas.map((c) => [literal(c.args[0]), literal(c.args[1]), literal(c.args[3])]), esperado, arquivo);
    for (const c of chamadas) {
      const declaradas = declaracaoDoEvento(literal(c.args[0]), literal(c.args[1]))?.chaves ?? [];
      const passadas = chavesDaChamada(c);
      for (const k of passadas) assert.ok(declaradas.includes(k as never), `${arquivo}:${c.linha}: chave ${k} fora da declaração`);
      chaves.push(passadas);
    }
  }
  // Uma chave, um valor: json e aparar levam o tamanho do texto; schema leva o 1º problema e o total de problemas.
  assert.deepEqual(chaves, [
    ["motivo", "codigo", "quantidade"],
    ["motivo", "falha", "quantidade"],
    ["motivo", "codigo", "falha", "quantidade"],
    ["motivo", "codigo", "quantidade"],
    ["motivo", "quantidade"],
    [],
  ]);
  // As etapas em `codigo`, pela AST, na ordem do arquivo.
  const etapas = analisar(VALIDAR_LEITURA).chamadas.flatMap((c) => {
    const codigo = (c.args[2] as ts.ObjectLiteralExpression).properties.find((p) => p.name && ts.isIdentifier(p.name) && p.name.text === "codigo");
    return codigo && ts.isPropertyAssignment(codigo) ? [literal(codigo.initializer)] : [];
  });
  assert.deepEqual(etapas, ["JSON", "SCHEMA", "APARAR"]);
  // Todo par [Kidmais IA] novo e o [meta] da tabela são usados pelas linhas do lote.
  const usados = new Set(LOTE_6B2E2.map(([, p, e]) => `${p} ${e}`));
  for (const par of ["[Kidmais IA] leitura fora do formato", "[Kidmais IA] leitura aparada ao limite", "[Kidmais IA] resposta sem texto", "[meta] lead do pedido público não registrado"]) {
    assert.ok(usados.has(par), par);
    assert.ok(EVENTOS.some((d) => `${d.prefixo} ${d.evento}` === par), `${par} declarado`);
  }
});

test("lote 6b-2e-2: chaves de cada evento; o tipo de `rotulo` sai da constante e os chamadores passam só os 2 rótulos", () => {
  assert.deepEqual(declaracaoDoEvento(PREFIXO_IA, "leitura fora do formato")?.chaves, ["motivo", "codigo", "falha", "quantidade"]);
  assert.deepEqual(declaracaoDoEvento(PREFIXO_IA, "leitura aparada ao limite")?.chaves, ["motivo", "falha", "quantidade"]);
  assert.deepEqual(declaracaoDoEvento(PREFIXO_IA, "resposta sem texto")?.chaves, ["motivo", "quantidade"]);
  assert.deepEqual(declaracaoDoEvento("[meta]", "lead do pedido público não registrado")?.chaves, []);
  assert.equal(declaracaoDoEvento(PREFIXO_IA, "leitura fora do formato")?.motivos, ROTULOS_LEITURA_DOCUMENTO);
  assert.equal(declaracaoDoEvento(PREFIXO_IA, "leitura aparada ao limite")?.motivos, ROTULOS_LEITURA_DOCUMENTO);
  assert.equal(declaracaoDoEvento(PREFIXO_IA, "resposta sem texto")?.motivos, MOTIVOS_RESPOSTA_SEM_TEXTO);
  assert.deepEqual([...ROTULOS_LEITURA_DOCUMENTO], ["modelo de contrato", "tabela de preços"]);
  assert.deepEqual([...MOTIVOS_RESPOSTA_SEM_TEXTO], ["stop", "length", "content_filter", "tool_calls", "function_call"]);
  assert.ok(PREFIXOS_DECLARADOS.has("[meta]"));

  // Pela AST: o parâmetro `rotulo` de validarLeitura é `(typeof ROTULOS_LEITURA_DOCUMENTO)[number]`, sem lista duplicada.
  const funcao = nosDe(VALIDAR_LEITURA).find((n): n is ts.FunctionDeclaration => ts.isFunctionDeclaration(n) && n.name?.text === "validarLeitura");
  const rotulo = funcao?.parameters.find((p) => p.name.getText() === "rotulo");
  assert.ok(rotulo?.type && ts.isIndexedAccessTypeNode(rotulo.type), "rotulo deixou de ser (typeof ...)[number]");
  const objeto = ts.isParenthesizedTypeNode(rotulo.type.objectType) ? rotulo.type.objectType.type : rotulo.type.objectType;
  assert.ok(ts.isTypeQueryNode(objeto) && objeto.exprName.getText() === "ROTULOS_LEITURA_DOCUMENTO");
  assert.equal(rotulo.type.indexType.kind, ts.SyntaxKind.NumberKeyword);
  assert.ok(!nosDe(VALIDAR_LEITURA).some((n) => ts.isStringLiteral(n) && (ROTULOS_LEITURA_DOCUMENTO as readonly string[]).includes(n.text)), "a lista dos rótulos não se repete no arquivo");
  // Os chamadores passam literais, e juntos cobrem exatamente a enumeração.
  const passados = ["lib/inteligencia/documentos/modelo-contrato.ts", "lib/inteligencia/documentos/tabela-precos.ts"].flatMap((a) =>
    nosDe(a).flatMap((n) => ts.isCallExpression(n) && n.expression.getText() === "validarLeitura" ? literaisDaExpressao(n.arguments[2], `${a}: rótulo`, () => false) : []));
  assert.deepEqual([...passados].sort(), [...ROTULOS_LEITURA_DOCUMENTO].sort());
});

test("lote 6b-2e-2: rótulo, etapa, falha e quantidade passam inteiros; fora da enumeração ou acima de 9999 vira [omitido]", () => {
  for (const motivo of ROTULOS_LEITURA_DOCUMENTO) {
    for (const codigo of ["JSON", "SCHEMA", "APARAR"]) {
      assert.equal(linhaDeLog(PREFIXO_IA, "leitura fora do formato", { motivo, codigo, quantidade: 13 }), `[Kidmais IA] leitura fora do formato {"motivo":"${motivo}","codigo":"${codigo}","quantidade":13}`);
    }
    assert.equal(linhaDeLog(PREFIXO_IA, "leitura aparada ao limite", { motivo, falha: "TOO_BIG:PACOTES:SELO", quantidade: 2 }),
      `[Kidmais IA] leitura aparada ao limite {"motivo":"${motivo}","falha":"TOO_BIG:PACOTES:SELO","quantidade":2}`);
  }
  for (const motivo of MOTIVOS_RESPOSTA_SEM_TEXTO) {
    assert.equal(linhaDeLog(PREFIXO_IA, "resposta sem texto", { motivo, quantidade: 160 }), `[Kidmais IA] resposta sem texto {"motivo":"${motivo}","quantidade":160}`);
  }
  assert.equal(linhaDeLog("[meta]", "lead do pedido público não registrado", { erro: new Error(SENTINELA), motivo: "x" }), "[meta] lead do pedido público não registrado {}");
  const fora: Array<[string, Record<string, unknown>, string]> = [
    // O rótulo antigo no texto, outros rótulos e texto livre viram [omitido].
    ["leitura fora do formato", { motivo: "Tabela de preços" }, "motivo"],
    ["leitura fora do formato", { motivo: "pacotes" }, "motivo"],
    ["leitura fora do formato", { motivo: SENTINELA }, "motivo"],
    ["leitura aparada ao limite", { motivo: "SEGREDO" }, "motivo"],
    ["resposta sem texto", { motivo: "STOP" }, "motivo"],
    ["resposta sem texto", { motivo: "texto livre do provedor" }, "motivo"],
    ["resposta sem texto", { motivo: null }, "motivo"],
    ["resposta sem texto", { motivo: undefined }, "motivo"],
    ["resposta sem texto", { motivo: "length", quantidade: 10_000 }, "quantidade"],
    ["resposta sem texto", { motivo: "length", quantidade: null }, "quantidade"],
    ["leitura fora do formato", { motivo: "tabela de preços", quantidade: 25_000 }, "quantidade"],
    ["leitura fora do formato", { motivo: "tabela de preços", codigo: "json" }, "codigo"],
    ["leitura fora do formato", { motivo: "tabela de preços", falha: "pacotes.0.cobranca" }, "falha"],
    ["leitura aparada ao limite", { motivo: "tabela de preços", falha: "TOO_BIG:CONTATO12345678" }, "falha"],
  ];
  for (const [evento, campos, chave] of fora) {
    const linha = linhaDeLog(PREFIXO_IA, evento, campos);
    assert.equal(jsonDaLinha(linha)[chave], OMITIDO, `${evento} ${JSON.stringify(campos)}`);
    assert.ok(!linha.includes("maria") && !linha.includes("12345678") && !linha.includes("SEGREDO") && !linha.includes("livre"), linha);
  }
  // Chave não declarada (os caminhos, os problemas e o tamanho de antes) é descartada.
  assert.equal(linhaDeLog(PREFIXO_IA, "leitura aparada ao limite", { motivo: "modelo de contrato", caminhos: ["conteudo.clausulas.0.texto"], problemas: [{ codigo: "too_big" }], tamanho: 10 }),
    '[Kidmais IA] leitura aparada ao limite {"motivo":"modelo de contrato"}');
});
