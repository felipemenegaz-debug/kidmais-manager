import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { arquivosDoServidor } from "./arquivos-do-servidor.ts";

/**
 * Catraca das leituras do painel sem trava (18/12/2026). As funções abaixo provam a empresa SEM travar usuário, empresa e
 * vínculo: servem só para GET/HEAD que não grava nem trava. Pela AST, só os arquivos e métodos listados podem usá-las.
 *
 * Entrar na lista pede revisão de classe A: siga cada chamada da rota até o SQL. O banco recusa escrita e FOR UPDATE na
 * transação de leitura (25006, vira 500), mas NÃO recusa pg_advisory_lock.
 *
 * Limite: a catraca vê o nome importado no arquivo. Não segue valor guardado em objeto nem função recebida de fora.
 */
const ROTAS: Readonly<Record<string, { metodos: readonly string[]; usa: readonly string[] }>> = {
  "app/api/admin/atendimento/route.ts": { metodos: ["GET"], usa: ["acessoAtendimentoLeitura", "withTenantLeitura"] },
  "app/api/admin/configuracoes/agenda/route.ts": { metodos: ["GET"], usa: ["withTenantLeitura"] },
  "app/api/admin/configuracoes/perfil-empresa/logo/route.ts": { metodos: ["GET"], usa: ["withTenantLeitura"] },
  "app/api/admin/marketing/followup/route.ts": { metodos: ["GET"], usa: ["rotaMarketingLeitura"] },
  "app/api/admin/marketing/resumo/route.ts": { metodos: ["GET"], usa: ["rotaMarketingLeitura"] },
  "app/api/admin/marketing/visitas/route.ts": { metodos: ["GET", "HEAD"], usa: ["rotaMarketingLeitura"] },
  "app/api/admin/pre-reserva/sinais-aguardando/route.ts": { metodos: ["GET"], usa: ["exigirGestaoNaLeitura", "withTenantLeitura"] },
};
/** Quem define ou monta a leitura, com os nomes que pode citar. */
const MOLDES: Readonly<Record<string, readonly string[]>> = {
  "lib/saas/provar-tenant.ts": ["executarNoTenantLeituraConferida", "exigirGestaoNaLeitura"],
  "lib/autenticacao/leitura-do-tenant.ts": ["executarNoTenantLeituraConferida", "withTenantLeitura"],
  "lib/marketing/http.ts": ["rotaMarketingLeitura", "withTenantLeitura"],
  "lib/whatsapp/atendimento/service.ts": ["acessoAtendimentoLeitura"],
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
const MODULO_DA_LEITURA = /autenticacao\/leitura-do-tenant(\.ts)?$/;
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

type Analise = { usos: Set<string>; metodos: Set<string>; problemas: string[] };
function analisar(arquivo: string, texto: string): Analise {
  const fonte = ts.createSourceFile(arquivo, texto, ts.ScriptTarget.Latest, true);
  const a: Analise = { usos: new Set(), metodos: new Set(), problemas: [] };
  const rota = ROTAS[arquivo];
  const permitidos = new Set(rota ? rota.usa : MOLDES[arquivo] ?? []);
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
      else if (rota) {
        const metodo = metodoExportado(no);
        if (metodo) a.metodos.add(metodo);
        if (!metodo || !metodosDaSessao.has(metodo) || !rota.metodos.includes(metodo)) reprovar(no, `${no.text} usado fora de ${rota.metodos.join("/")} (${metodo ?? "auxiliar ou não exportado"})`);
      }
    }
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

const raiz = join(import.meta.dirname, "..", "..");
const ler = (arquivo: string) => readFileSync(join(raiz, arquivo), "utf8");

test("só as rotas listadas usam a leitura sem trava, e só em GET/HEAD", () => {
  const arquivos = arquivosDoServidor(raiz).map((caminho) => relative(raiz, caminho).replaceAll("\\", "/")).filter((arquivo) => arquivo !== APOIO_DE_TESTE);
  assert.ok(arquivos.length > 500, `só ${arquivos.length} arquivos; a varredura quebrou?`);
  const usados = new Set<string>();
  const problemas = arquivos.flatMap((arquivo) => {
    const texto = ler(arquivo);
    if (!/\/harness-[^/]+\.ts$/.test(arquivo)) assert.ok(!texto.includes("marketing/harness-postgres") && !(arquivo.startsWith("lib/marketing/") && texto.includes("./harness-postgres")), `${arquivo} importa o apoio de teste`);
    const cita = [...NOMES].some((nome) => texto.includes(nome)) || texto.includes("leitura-do-tenant");
    if (!cita && !ROTAS[arquivo]) return [];
    const a = analisar(arquivo, texto);
    if (a.usos.size) usados.add(arquivo);
    return a.problemas;
  });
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
