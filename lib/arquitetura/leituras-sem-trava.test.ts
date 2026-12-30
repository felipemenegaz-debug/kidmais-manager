import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { rotaPermitidaPorMetodo, rotaSemprePermitida } from "../assinatura/paywall.ts";
import { arquivosDoServidor } from "./arquivos-do-servidor.ts";
import { ehCodigo, ehTeste, lerImports, porCodigo, repositorioDoDisco, resolver, type Repositorio } from "./fronteiras-analise.ts";

/**
 * Catraca das leituras do painel sem trava (18/12/2026). As funções abaixo provam a empresa SEM travar usuário, empresa e
 * vínculo: servem só para GET/HEAD que não grava nem trava. Pela AST, só os arquivos e métodos listados podem usá-las.
 *
 * Entrar na lista pede revisão de classe A: siga cada chamada da rota até o SQL. O banco recusa escrita e FOR UPDATE na
 * transação de leitura (25006, vira 500), mas NÃO recusa pg_advisory_lock.
 *
 * O handler de uma rota listada também não sai do arquivo dela: nenhum outro arquivo do servidor a importa ou reexporta, com
 * qualquer nome (`export { GET as POST } from`, `export *`, import() e require com texto fixo). Senão um POST em outra rota
 * leria sem trava sem citar nenhum dos nomes abaixo.
 *
 * Nos moldes, que definem a leitura, o nome também não vira valor: só a declaração da função e a chamada direta dentro da função
 * autorizada. Um apelido exportado (`export const abrir = rotaMarketingLeitura`) serviria a um POST em outro arquivo.
 *
 * Alcance (r3, 19/12/2026): todo módulo de produção do repositório, e não só o "código de servidor" das catracas de log
 * (arquivos-do-servidor.ts deixa de fora auxiliares de app/ e as extensões JS). Entra cada pasta da raiz, menos
 * node_modules (em qualquer nível), as que começam com "." e as de FORA_DA_VARREDURA, mais os módulos soltos na raiz;
 * dentro delas, pasta com "." entra (app/.well-known). Em todas as extensões de módulo (.ts .tsx .mts .cts .js .jsx .mjs
 * .cjs), sem testes e .d.ts. Depois, por fecho, entra qualquer arquivo de código que um módulo varrido importe, de onde for
 * (scripts/, teste, pasta com "." na raiz): o que um handler alcança é varrido. Se o import acha `x.d.ts` ao lado de `x.js`,
 * vale o `x.js`, que é o que roda.
 *
 * Limite: a catraca vê o nome importado no arquivo e o módulo escrito como texto. Não segue função recebida de fora nem módulo
 * com nome montado em tempo de execução. A resolução é a de fronteiras-analise.ts (`@/`, relativos, `x.<ext>`, `x/index`).
 */
const ROTAS: Readonly<Record<string, { metodos: readonly string[]; usa: readonly string[] }>> = {
  "app/api/admin/atendimento/route.ts": { metodos: ["GET"], usa: ["acessoAtendimentoLeitura", "withTenantLeitura"] },
  "app/api/admin/configuracoes/agenda/route.ts": { metodos: ["GET"], usa: ["withTenantLeitura"] },
  "app/api/admin/configuracoes/perfil-empresa/logo/route.ts": { metodos: ["GET"], usa: ["withTenantLeitura"] },
  "app/api/admin/lembretes/route.ts": { metodos: ["GET"], usa: ["withTenantLeitura"] },
  "app/api/admin/marketing/followup/route.ts": { metodos: ["GET"], usa: ["rotaMarketingLeitura"] },
  "app/api/admin/marketing/resumo/route.ts": { metodos: ["GET"], usa: ["rotaMarketingLeitura"] },
  "app/api/admin/marketing/visitas/route.ts": { metodos: ["GET", "HEAD"], usa: ["rotaMarketingLeitura"] },
  "app/api/admin/pre-reserva/sinais-aguardando/route.ts": { metodos: ["GET"], usa: ["exigirGestaoNaLeitura", "withTenantLeitura"] },
  "app/api/admin/propostas-fechamento/preco-tabela/route.ts": { metodos: ["GET"], usa: ["withTenantLeitura"] },
};
/**
 * Quem define ou monta a leitura. `declara`: funções da leitura exportadas pelo arquivo. `chama`: nome importado e a única função
 * do arquivo que o chama.
 */
const MOLDES: Readonly<Record<string, { declara: readonly string[]; chama?: Readonly<Record<string, string>> }>> = {
  "lib/saas/provar-tenant.ts": { declara: ["executarNoTenantLeituraConferida", "exigirGestaoNaLeitura"] },
  "lib/autenticacao/leitura-do-tenant.ts": { declara: ["withTenantLeitura"], chama: { executarNoTenantLeituraConferida: "withTenantLeitura" } },
  "lib/marketing/http.ts": { declara: ["rotaMarketingLeitura"], chama: { withTenantLeitura: "rotaMarketingLeitura" } },
  "lib/whatsapp/atendimento/service.ts": { declara: ["acessoAtendimentoLeitura"] },
};
/**
 * Ficam na transação travada de propósito, porque na de leitura seriam erro 500 (25006):
 * - painel geral: com FINANCEIRO_COMPLETO, painelGeral grava as categorias padrão (garantirCategorias, INSERT);
 * - disponibilidade: podeResolverBloqueioLegado lê a concessão da plataforma com FOR SHARE.
 */
const TRAVADAS_DE_PROPOSITO = ["app/api/admin/dashboard/route.ts", "app/api/admin/disponibilidade/route.ts", "lib/financeiro/http.ts"];

/** Apoio das suítes com banco: dubla withTenantLeitura e por isso cita os nomes. Só suítes e outros harness-*.ts o importam. */
const APOIO_DE_TESTE = "lib/marketing/harness-postgres.ts";

const NOMES = new Set(["withTenantLeitura", "rotaMarketingLeitura", "acessoAtendimentoLeitura", "executarNoTenantLeituraConferida", "exigirGestaoNaLeitura"]);
const MODULO_DA_LEITURA = /(^|\/)leitura-do-tenant(\.[cm]?[jt]sx?)?$/;
const TRAVADOS = /^(withTenantTransaction|executarNoTenant|provarTenant|rotaMarketing|rotaMarketingDepois|acessoAtendimento|consultarFinanceiro)$/;

const metodosDaSessao = new Set(["GET", "HEAD"]);

/** Nome do método HTTP exportado no topo do arquivo que contém o nó, ou null. */
function metodoExportado(no: ts.Node): string | null {
  let atual = no;
  let declaracao: string | null = null;
  while (atual.parent && !ts.isSourceFile(atual.parent)) {
    if (ts.isVariableDeclaration(atual) && ts.isIdentifier(atual.name)) declaracao = atual.name.text;
    atual = atual.parent;
  }
  const exportada = ts.canHaveModifiers(atual) && (ts.getModifiers(atual) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  if (!exportada) return null;
  if (ts.isFunctionDeclaration(atual)) return atual.name?.text ?? null;
  return ts.isVariableStatement(atual) && atual.declarationList.declarations.length === 1 ? declaracao : null;
}

/** Declaração de função no topo do arquivo que contém o nó (ou é ele), ou undefined. */
function funcaoDoTopo(no: ts.Node): ts.FunctionDeclaration | undefined {
  let atual = no;
  while (atual.parent && !ts.isSourceFile(atual.parent)) atual = atual.parent;
  return ts.isFunctionDeclaration(atual) ? atual : undefined;
}

/** Num molde, fora do import: só `export function NOME` (sem default) e a chamada direta na função autorizada. */
function usoAutorizadoNoMolde(no: ts.Identifier, { declara, chama = {} }: (typeof MOLDES)[string]): boolean {
  const funcao = funcaoDoTopo(no);
  if (!funcao) return false;
  if (funcao === no.parent && funcao.name === no) {
    const modificadores = (ts.getModifiers(funcao) ?? []).map((m) => m.kind);
    return declara.includes(no.text) && modificadores.includes(ts.SyntaxKind.ExportKeyword) && !modificadores.includes(ts.SyntaxKind.DefaultKeyword);
  }
  return ts.isCallExpression(no.parent) && no.parent.expression === no && Object.hasOwn(chama, no.text) && funcao.name?.text === chama[no.text];
}

type Analise = { usos: Set<string>; metodos: Set<string>; problemas: string[] };
function analisar(arquivo: string, texto: string): Analise {
  const fonte = ts.createSourceFile(arquivo, texto, ts.ScriptTarget.Latest, true);
  const a: Analise = { usos: new Set(), metodos: new Set(), problemas: [] };
  const rota = ROTAS[arquivo];
  const molde = MOLDES[arquivo];
  const permitidos = new Set(rota ? rota.usa : molde ? [...molde.declara, ...Object.keys(molde.chama ?? {})] : []);
  const reprovar = (no: ts.Node, motivo: string) => a.problemas.push(`${arquivo}:${fonte.getLineAndCharacterOfPosition(no.getStart()).line + 1}: ${motivo}`);
  const visitar = (no: ts.Node): void => {
    // Módulo da leitura: só import nomeado (nem `import *`, nem import() ou require, nem reexportação).
    if (ts.isStringLiteralLike(no) && MODULO_DA_LEITURA.test(no.text)) {
      const pai = no.parent;
      const ligacoes = ts.isImportDeclaration(pai) ? pai.importClause?.namedBindings : undefined;
      if (!ligacoes || !ts.isNamedImports(ligacoes)) reprovar(no, "o módulo da leitura sem trava só entra por import nomeado");
      else if (!permitidos.has("withTenantLeitura")) reprovar(no, "arquivo fora da lista importa a leitura sem trava");
    }
    if (ts.isIdentifier(no) && NOMES.has(no.text)) {
      a.usos.add(no.text);
      if (!permitidos.has(no.text)) reprovar(no, `${no.text} fora da lista`);
      if (ts.isImportSpecifier(no.parent)) {
        if (no.parent.propertyName) reprovar(no, `${no.text} importado com outro nome`);
      } else if (ts.isExportSpecifier(no.parent)) reprovar(no, `${no.text} reexportado`);
      else if (molde) {
        if (!usoAutorizadoNoMolde(no, molde)) reprovar(no, `${no.text} usado fora da declaração e da chamada autorizada do molde`);
      } else if (rota) {
        const metodo = metodoExportado(no);
        if (metodo) a.metodos.add(metodo);
        if (!metodo || !metodosDaSessao.has(metodo) || !rota.metodos.includes(metodo)) reprovar(no, `${no.text} usado fora de ${rota.metodos.join("/")} (${metodo ?? "auxiliar ou não exportado"})`);
      }
    }
    if (ts.isStringLiteralLike(no) && NOMES.has(no.text) && ts.isElementAccessExpression(no.parent)) reprovar(no, `${no.text} usado como texto`);
    if (rota && ts.isIdentifier(no) && !ts.isImportSpecifier(no.parent)) {
      const metodo = metodoExportado(no);
      // O método de leitura não volta à prova travada, e nenhum outro método o reaproveita.
      if (metodo && rota.metodos.includes(metodo) && TRAVADOS.test(no.text)) reprovar(no, `${metodo} usa ${no.text} (prova travada)`);
      const ehNome = (ts.isVariableDeclaration(no.parent) || ts.isFunctionDeclaration(no.parent) || ts.isFunctionExpression(no.parent)) && no.parent.name === no;
      if (rota.metodos.includes(no.text) && !ehNome) reprovar(no, `${no.text} reaproveitado como valor`);
    }
    ts.forEachChild(no, visitar);
  };
  visitar(fonte);
  return a;
}

const ehDeclaracao = (caminho: string) => /\.d\.[cm]?ts$/.test(caminho);
/** O arquivo que roda: como `resolver`, mas sem parar na declaração (`x.d.ts`) que esconderia o `x.js` de mesmo nome. */
const resolverExecutavel = (especificador: string, importador: string, repo: Pick<Repositorio, "existe">) =>
  resolver(especificador, importador, { existe: (caminho) => !ehDeclaracao(caminho) && repo.existe(caminho) });

/** Imports e reexportações, de qualquer forma e com qualquer nome, que chegam a uma rota da lista. */
const repoDoProjeto = repositorioDoDisco(join(import.meta.dirname, "..", ".."));
function reusosDeRota(arquivo: string, texto: string, repo: Pick<Repositorio, "existe"> = repoDoProjeto): string[] {
  if (!texto.includes("route")) return [];
  return lerImports(arquivo, texto).imports.flatMap(({ especificador, linha }) => {
    const destino = resolverExecutavel(especificador, arquivo, repo);
    return destino.tipo === "arquivo" && ROTAS[destino.caminho] ? [`${arquivo}:${linha}: usa a rota ${destino.caminho}, que lê sem trava`] : [];
  });
}

const raiz = join(import.meta.dirname, "..", "..");
const ler = (arquivo: string) => readFileSync(join(raiz, arquivo), "utf8");

/** Pastas da raiz que não são código de produção: só entram pelo fecho, se um módulo varrido importar delas. */
const FORA_DA_VARREDURA = new Set(["docs", "scripts", "out", "dist", "build", "coverage", "test-results", "playwright-report"]);
const ehModuloDeProducao = (caminho: string) => ehCodigo(caminho) && !ehTeste(caminho) && !ehDeclaracao(caminho);

/** Arquivos sob `pasta` (caminho do repositório), sem node_modules. Pasta com "." dentro dela entra (app/.well-known). */
function listar(base: string, pasta: string): string[] {
  return readdirSync(join(base, pasta), { withFileTypes: true }).flatMap((e) => {
    const caminho = pasta ? `${pasta}/${e.name}` : e.name;
    if (e.isDirectory()) return e.name === "node_modules" || (!pasta && (e.name.startsWith(".") || FORA_DA_VARREDURA.has(e.name))) ? [] : listar(base, caminho);
    return e.isFile() && ehModuloDeProducao(e.name) ? [caminho] : [];
  });
}

/** Módulos de produção sob `base` (caminhos do repositório, com `/`), mais o fecho do que eles importam. */
function modulosDeProducao(base: string): string[] {
  const repo = repositorioDoDisco(base);
  const vistos = new Set(listar(base, ""));
  const pendentes = [...vistos];
  while (pendentes.length) {
    const arquivo = pendentes.pop()!;
    for (const { especificador } of lerImports(arquivo, repo.ler(arquivo) ?? "").imports) {
      const destino = resolverExecutavel(especificador, arquivo, repo);
      if (destino.tipo !== "arquivo" || vistos.has(destino.caminho) || !ehCodigo(destino.caminho)) continue;
      if (destino.caminho.split("/").includes("node_modules")) continue;
      vistos.add(destino.caminho);
      pendentes.push(destino.caminho);
    }
  }
  return [...vistos].sort(porCodigo);
}

/** A varredura antiga (até a r3), para os casos negativos mostrarem o que ela deixava passar. */
const doServidor = (base: string) => arquivosDoServidor(base).map((caminho) => relative(base, caminho).replaceAll("\\", "/"));

/** A catraca inteira sobre os arquivos que `descobrir` acha em `base`. */
function varrer(base: string, descobrir: (base: string) => string[] = modulosDeProducao) {
  const repo = repositorioDoDisco(base);
  const arquivos = descobrir(base).filter((arquivo) => arquivo !== APOIO_DE_TESTE);
  const usados = new Set<string>();
  const problemas = arquivos.flatMap((arquivo) => {
    const texto = readFileSync(join(base, arquivo), "utf8");
    if (!/\/harness-[^/]+\.ts$/.test(arquivo)) assert.ok(!texto.includes("marketing/harness-postgres") && !(arquivo.startsWith("lib/marketing/") && texto.includes("./harness-postgres")), `${arquivo} importa o apoio de teste`);
    const cita = [...NOMES].some((nome) => texto.includes(nome)) || texto.includes("leitura-do-tenant");
    const reusos = reusosDeRota(arquivo, texto, repo);
    if (!cita && !ROTAS[arquivo]) return reusos;
    const a = analisar(arquivo, texto);
    if (a.usos.size) usados.add(arquivo);
    return [...reusos, ...a.problemas];
  });
  return { arquivos, usados, problemas };
}

test("só as rotas listadas usam a leitura sem trava, e só em GET/HEAD", () => {
  const { arquivos, usados, problemas } = varrer(raiz);
  assert.ok(arquivos.length > 1500, `só ${arquivos.length} arquivos; a varredura quebrou?`);
  const antiga = new Set(doServidor(raiz));
  assert.deepEqual([...antiga].filter((arquivo) => arquivo !== APOIO_DE_TESTE && !arquivos.includes(arquivo)), [], "a varredura nova contém a antiga");
  for (const pasta of ["app/", "lib/", "components/"]) assert.ok(arquivos.some((arquivo) => arquivo.startsWith(pasta) && !antiga.has(arquivo)), `${pasta} ganhou módulos`);
  assert.deepEqual(problemas, []);
  assert.deepEqual([...usados].sort(), [...Object.keys(ROTAS), ...Object.keys(MOLDES)].sort(), "lista e código divergem");
});

test("cada rota listada usa a leitura em todos os métodos da lista", () => {
  for (const [arquivo, { metodos, usa }] of Object.entries(ROTAS)) {
    const a = analisar(arquivo, ler(arquivo));
    assert.deepEqual([...a.metodos].sort(), [...metodos].sort(), arquivo);
    assert.deepEqual([...a.usos].sort(), [...usa].sort(), arquivo);
  }
});

test("nenhuma rota listada é isenta do paywall: withTenantLeitura aplica a regra de uma leitura comum", () => {
  for (const [arquivo, { metodos }] of Object.entries(ROTAS)) {
    const caminho = arquivo.replace(/^app/, "").replace(/\/route\.ts$/, "");
    assert.equal(rotaSemprePermitida(caminho), false, caminho);
    for (const metodo of metodos) assert.equal(rotaPermitidaPorMetodo(metodo, caminho), false, `${metodo} ${caminho}`);
  }
});

test("o painel geral e a disponibilidade continuam na transação travada", () => {
  for (const arquivo of TRAVADAS_DE_PROPOSITO) assert.deepEqual([...analisar(arquivo, ler(arquivo)).usos], [], arquivo);
  assert.match(ler("app/api/admin/dashboard/route.ts"), /consultarFinanceiro\(request/);
  assert.match(ler("lib/financeiro/http.ts"), /withTenantTransaction\(sessao/);
  assert.match(ler("app/api/admin/disponibilidade/route.ts"), /export const GET = [\s\S]*?withTenantTransaction\([\s\S]*?podeResolverBloqueioLegado\(tx/);
});

test("a catraca reprova os desvios", () => {
  const arquivo = "app/api/admin/configuracoes/agenda/route.ts";
  const importa = 'import { withTenantLeitura } from "@/lib/autenticacao/leitura-do-tenant";\n';
  const get = 'export const GET = rota("/x", async function GET(r) { return withTenantLeitura(s, t, null, w); });\n';
  const casos: Array<[string, string, string, RegExp]> = [
    ["POST embrulhado", arquivo, `${importa}${get}export const POST = rota("/x", async function POST(r) { return withTenantLeitura(s, t, null, w); });`, /usado fora de GET \(POST\)/],
    ["POST simples", arquivo, `${importa}${get}export async function POST() { return withTenantLeitura(s, t, null, w); }`, /usado fora de GET \(POST\)/],
    ["POST reaproveita o GET", arquivo, `${importa}${get}export const POST = GET;`, /GET reaproveitado/],
    ["HEAD fora da lista", arquivo, `${importa}${get}export async function HEAD() { return withTenantLeitura(s, t, null, w); }`, /usado fora de GET \(HEAD\)/],
    ["auxiliar local", arquivo, `${importa}const ler = () => withTenantLeitura(s, t, null, w);`, /auxiliar ou não exportado/],
    ["apelido no import", arquivo, 'import { withTenantLeitura as abrir } from "@/lib/autenticacao/leitura-do-tenant";', /outro nome/],
    ["import de tudo", arquivo, 'import * as leitura from "@/lib/autenticacao/leitura-do-tenant";', /só entra por import nomeado/],
    ["import dinâmico", arquivo, 'const m = await import("@/lib/autenticacao/leitura-do-tenant");', /só entra por import nomeado/],
    ["reexportação", arquivo, 'export { withTenantLeitura } from "@/lib/autenticacao/leitura-do-tenant";', /reexportado/],
    ["GET de volta à prova travada", arquivo, 'export const GET = rota("/x", async function GET(r) { return withTenantTransaction(s, null, w); });', /GET usa withTenantTransaction/],
    ["rota nova fora da lista", "app/api/admin/clientes/route.ts", `${importa}${get}`, /fora da lista/],
    ["serviço fora da lista", "lib/agenda/servico.ts", 'import { withTenantLeitura } from "../autenticacao/leitura-do-tenant.ts";', /fora da lista/],
  ];
  assert.deepEqual(analisar(arquivo, importa + get).problemas, [], "controle: o uso correto passa");
  for (const [nome, caminho, codigo, esperado] of casos) assert.match(analisar(caminho, codigo).problemas.join("\n"), esperado, nome);
});

test("a catraca reprova o molde que entrega a leitura com outro nome, para um POST em outro arquivo", () => {
  const molde = "lib/marketing/http.ts";
  const servico = "lib/whatsapp/atendimento/service.ts";
  const post = "app/api/admin/clientes/route.ts";
  const fora = /fora da declaração e da chamada autorizada/;
  // Nenhum destes POST cita um nome da leitura: quem tem de reprovar é o molde.
  const usaApelido = 'import { apelido } from "@/lib/marketing/http";\nexport const POST = (r) => apelido(r, g, o, w);';
  const casos: Array<[string, string, string, string, RegExp]> = [
    ["inicializador de variável", molde, "export const apelido = rotaMarketingLeitura;", usaApelido, fora],
    ["inicializador sem export", molde, "const apelido = rotaMarketingLeitura;\nexport { apelido };", usaApelido, fora],
    ["apelido do que o molde importa", molde, "export const apelido = withTenantLeitura;", usaApelido, fora],
    ["atribuição", molde, "export let apelido;\napelido = rotaMarketingLeitura;", usaApelido, fora],
    ["propriedade de objeto", molde, "export const leituras = { abrir: rotaMarketingLeitura };", 'import { leituras } from "@/lib/marketing/http";\nexport const POST = (r) => leituras.abrir(r, g, o, w);', fora],
    ["propriedade abreviada e lida como texto", molde, "export const leituras = { rotaMarketingLeitura };", 'import { leituras } from "@/lib/marketing/http";\nexport const POST = (r) => Object.values(leituras)[0](r, g, o, w);', fora],
    ["export default", molde, "export default rotaMarketingLeitura;", 'import abrir from "@/lib/marketing/http";\nexport const POST = (r) => abrir(r, g, o, w);', fora],
    ["reexportação", molde, "export { rotaMarketingLeitura as apelido };", usaApelido, /reexportado/],
    ["função nova no molde", molde, "export function apelido(r, g, o, w) { return rotaMarketingLeitura(r, g, o, w); }", usaApelido, fora],
    ["função nova que abre a transação", molde, "export function apelido(s, t, w) { return withTenantLeitura(s, t, null, w); }", usaApelido, fora],
    ["chamada guardada numa constante", molde, "export const apelido = (r, g, o, w) => rotaMarketingLeitura(r, g, o, w);", usaApelido, fora],
    ["bind", molde, "export const apelido = rotaMarketingLeitura.bind(null);", usaApelido, fora],
    ["apelido do atendimento", servico, "export const apelido = acessoAtendimentoLeitura;", 'import { apelido } from "@/lib/whatsapp/atendimento/service";\nexport const POST = (r) => apelido(abrir)(s, w);', fora],
  ];
  const reprovas = (arquivo: string, texto: string) => [...reusosDeRota(arquivo, texto), ...analisar(arquivo, texto).problemas];
  for (const [nome, arquivo, acrescimo, codigoDoPost, esperado] of casos) {
    const original = ler(arquivo);
    assert.deepEqual(reprovas(arquivo, original), [], `${arquivo}: controle, o molde real passa`);
    assert.deepEqual(reprovas(post, codigoDoPost), [], `${nome}: o POST sozinho não é visto`);
    assert.match(reprovas(arquivo, `${original}\n${acrescimo}`).join("\n"), esperado, nome);
  }
  assert.match(analisar(molde, "export default async function rotaMarketingLeitura() {}").problemas.join("\n"), fora, "declaração como default");
});

test("a catraca reprova o handler de uma rota listada reaproveitado em outro arquivo", () => {
  const outra = "app/api/admin/clientes/route.ts";
  const casos: Array<[string, string, string]> = [
    ["reexporta o GET como POST", outra, 'export { GET as POST } from "../configuracoes/agenda/route";'],
    ["reexporta com a extensão", outra, 'export { GET as POST } from "../configuracoes/agenda/route.ts";'],
    ["reexporta tudo", outra, 'export * from "@/app/api/admin/marketing/resumo/route";'],
    ["reexporta como objeto", outra, 'export * as leitura from "@/app/api/admin/marketing/visitas/route";'],
    ["importa com outro nome", outra, 'import { GET as ler } from "@/app/api/admin/atendimento/route";\nexport const POST = ler;'],
    ["importa tudo", outra, 'import * as agenda from "@/app/api/admin/configuracoes/agenda/route";\nexport const POST = agenda.GET;'],
    ["import dinâmico", outra, 'export async function POST(r) { return (await import("@/app/api/admin/pre-reserva/sinais-aguardando/route")).GET(r); }'],
    ["require", outra, 'export const POST = require("../marketing/followup/route").GET;'],
    ["rota listada reaproveita outra", "app/api/admin/marketing/followup/route.ts", 'export { GET as POST } from "../resumo/route";'],
    ["ponte em lib", "lib/agenda/ponte.ts", 'export { GET as leitura } from "../../app/api/admin/configuracoes/perfil-empresa/logo/route.ts";'],
  ];
  for (const [nome, caminho, codigo] of casos) assert.equal(reusosDeRota(caminho, codigo).length, 1, nome);
  assert.deepEqual(reusosDeRota(outra, 'import { GET } from "../configuracoes/pacotes/route";\nimport { NextResponse } from "next/server";'), [], "controle: rota fora da lista");
  assert.match(analisar(outra, 'import * as http from "@/lib/marketing/http";\nexport const POST = http["rotaMarketingLeitura"]("x", f);').problemas.join("\n"), /usado como texto/);
});

test("a catraca acha pela descoberta de arquivos o auxiliar de app/ e a rota .js que a varredura antiga não via", () => {
  const auxiliar = (ext: string) => `app/admin/marketing/leitura${ext}`;
  const usaAuxiliar = (ext: string) => `import { abrir } from "@/app/admin/marketing/leitura${ext === ".ts" ? "" : ext}";\nexport const POST = (r) => abrir(r, g, o, w);\n`;
  // Cada caso: arquivos do repositório temporário e o motivo esperado. O POST nunca cita um nome da leitura.
  const casos: Array<[string, Record<string, string>, RegExp]> = [
    ...[".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"].map((ext): [string, Record<string, string>, RegExp] => [
      `auxiliar ${auxiliar(ext)} com POST em outro arquivo`,
      {
        [auxiliar(ext)]: 'import { rotaMarketingLeitura } from "@/lib/marketing/http";\nexport const abrir = (r, g, o, w) => rotaMarketingLeitura(r, g, o, w);\n',
        "app/api/admin/clientes/route.ts": usaAuxiliar(ext),
      },
      /app\/admin\/marketing\/leitura\.[a-z]+:2: rotaMarketingLeitura fora da lista/,
    ]),
    ["route.js que reexporta o GET de uma rota listada", { "app/api/admin/clientes/route.js": 'export { GET as POST } from "../marketing/resumo/route";\n' }, /route\.js:1: usa a rota app\/api\/admin\/marketing\/resumo\/route\.ts/],
    ["route.mjs que importa uma rota listada", { "app/api/admin/clientes/route.mjs": 'import { GET } from "@/app/api/admin/marketing/visitas/route.ts";\nexport const POST = GET;\n' }, /route\.mjs:1: usa a rota app\/api\/admin\/marketing\/visitas\/route\.ts/],
    ["módulo na raiz", { "leitura.ts": 'import { withTenantLeitura } from "./lib/autenticacao/leitura-do-tenant";\nexport const abrir = (s, t, w) => withTenantLeitura(s, t, null, w);\n', "app/api/admin/clientes/route.ts": 'import { abrir } from "@/leitura";\nexport const POST = (r) => abrir(s, t, w);\n' }, /^leitura\.ts:1: arquivo fora da lista importa a leitura sem trava/m],
    ["pasta nova de código", { "server/leitura.ts": 'import { withTenantLeitura } from "@/lib/autenticacao/leitura-do-tenant.js";\nexport const abrir = (s, t, w) => withTenantLeitura(s, t, null, w);\n' }, /server\/leitura\.ts:1: arquivo fora da lista/],
    ["scripts/ importado por um handler", { "scripts/leitura.cjs": 'const { rotaMarketingLeitura } = require("../lib/marketing/http");\nmodule.exports = { abrir: (r) => rotaMarketingLeitura(r) };\n', "app/api/admin/clientes/route.ts": 'import { abrir } from "@/scripts/leitura.cjs";\nexport const POST = (r) => abrir(r);\n' }, /scripts\/leitura\.cjs:1: rotaMarketingLeitura fora da lista/],
    ...[["scripts/consulta", "consulta"], ["scripts/consulta/index", "pasta com index"]].map(([modulo, forma]): [string, Record<string, string>, RegExp] => [
      `.js de scripts/ com .d.ts de mesmo nome (${forma})`,
      {
        [`${modulo}.js`]: 'import { rotaMarketingLeitura } from "@/lib/marketing/http";\nexport const abrir = (r) => rotaMarketingLeitura(r);\n',
        [`${modulo}.d.ts`]: "export declare const abrir: (r: Request) => Promise<Response>;\n",
        "app/api/admin/clientes/route.ts": 'import { abrir } from "@/scripts/consulta";\nexport const POST = (r) => abrir(r);\n',
      },
      /scripts\/consulta(\/index)?\.js:1: rotaMarketingLeitura fora da lista/,
    ]),
  ];
  // As rotas listadas e os moldes reais vão junto, para a resolução achar os destinos e a lista fechar.
  const reais = [...Object.keys(ROTAS), ...Object.keys(MOLDES)];
  for (const [nome, arquivos, esperado] of casos) {
    const base = mkdtempSync(join(tmpdir(), "leituras-sem-trava-"));
    try {
      for (const [arquivo, texto] of [...reais.map((r): [string, string] => [r, ler(r)]), ...Object.entries(arquivos)]) {
        mkdirSync(dirname(join(base, arquivo)), { recursive: true });
        writeFileSync(join(base, arquivo), texto);
      }
      const antiga = varrer(base, doServidor);
      assert.deepEqual(antiga.problemas, [], `${nome}: a varredura antiga não via`);
      const nova = varrer(base);
      assert.ok(Object.keys(arquivos).every((arquivo) => ehDeclaracao(arquivo) || nova.arquivos.includes(arquivo)), `${nome}: a descoberta achou os arquivos`);
      assert.match(nova.problemas.join("\n"), esperado, nome);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }
  // Controle: só os arquivos reais, a varredura nova passa (a pasta temporária não suja o resultado).
  const base = mkdtempSync(join(tmpdir(), "leituras-sem-trava-"));
  try {
    for (const r of reais) {
      mkdirSync(dirname(join(base, r)), { recursive: true });
      writeFileSync(join(base, r), ler(r));
    }
    assert.deepEqual(varrer(base).problemas, [], "controle");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("lerImports, resolver e reusosDeRota enxergam todas as extensões de módulo", () => {
  for (const ext of [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]) {
    const arquivo = `app/api/admin/clientes/route${ext}`;
    assert.equal(reusosDeRota(arquivo, 'export { GET as POST } from "../marketing/resumo/route";').length, 1, arquivo);
    assert.equal(reusosDeRota(arquivo, 'module.exports = require("../marketing/followup/route.js");').length, 1, `${arquivo} com require`);
  }
});
