import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FLAGS, type Flag } from "../config/flags.ts";
import { lerImports, repositorioDoDisco, repositorioEmMemoria } from "./fronteiras-analise.ts";
import {
  analisarAmbiente,
  ARQUIVO_LINHA_DE_BASE_FLAGS,
  ARQUIVO_REGISTRO,
  compararFlags,
  lerAmbiente,
  linhaDeBaseFlagsDe,
  serializarLinhaDeBaseFlags,
  SUFIXO_DE_FLAG,
  TIPOS_DE_FLAG,
  type ComparacaoFlags,
  type LinhaDeBaseFlags,
} from "./flags-analise.ts";

/**
 * Catraca de variáveis de ambiente e registro de flags. Proteção contra PIORA POR DESCUIDO, não fronteira de segurança
 * nem prova contra quem quer esconder a leitura: congela o inventário de hoje (lib/arquitetura/flags-linha-de-base.json)
 * e exige ficha para flag (lib/config/flags.ts), para a limpeza acontecer aos poucos (fatia 3b).
 *
 * Regras:
 * 1. Inventário fechado dos nomes lidos em app/, components/, lib/, proxy.ts, next.config.ts e instrumentation.ts
 *    (fora `*.test.*`). Todo nome está em "variaveis" da linha de base ou no registro; nome novo reprova com arquivo,
 *    linha e como resolver; nome de "variaveis" que ninguém lê reprova pedindo a remoção.
 * 2. Nome com sufixo de flag (SUFIXO_DE_FLAG: _ENABLED, _DISABLED, _ATIVO(S), _ATIVA(S), _LIGADO..., _MODO, _MODE,
 *    _FLAG) precisa de ficha no registro, mesmo que esteja em "variaveis". Flag sem sufixo entra por classificação
 *    manual (e o teste confere que não está nas duas listas).
 * 3. Registro: entrada que ninguém lê, nome repetido, revisarEm inválido, tipo inválido, convencao vazia e dono que
 *    não é módulo existente de lib/ (nem um dos módulos que a leem, quando lida em lib/) reprovam.
 *    liberacao-gradual e a-remover precisam de revisarEm em até 90 dias.
 * 4. Revisão vencida NÃO reprova: sai como aviso (diagnóstico do teste).
 * 5. Arquivos que citam `process.env` congelados em "arquivosDiretos": arquivo novo de app/, components/ ou da raiz
 *    reprova; arquivo novo de lib/ passa só se todos os nomes que ele lê já estiverem registrados; arquivo que saiu
 *    reprova pedindo a remoção.
 * 6. Arquivos com leitura de nome calculado (`process.env[x]`, `env[x]`) congelados em "leiturasCalculadas" (por
 *    arquivo, sem contagem): arquivo novo reprova; arquivo que saiu reprova pedindo a remoção.
 * 7. Sem contagem de leituras por nome na linha de base (evita conflito entre PRs paralelas).
 * 8. Leitor único (fatia 3b-2): flag do registro é lida por flagLigada/modoDaFlag de lib/config/ler.ts no módulo dono.
 *    "flagsLidasDireto" congela as flags do registro ainda lidas direto do ambiente (qualquer forma que não seja o leitor
 *    único): flag fora da lista lida direto reprova (migrada que voltou a ser lida direto, ou flag nova que não nasceu
 *    no leitor único); flag da lista que já não é lida direto reprova pedindo a remoção (a lista só diminui).
 * O registro é só dados e tipos: sem import e sem ler o ambiente.
 *
 * Formas reconhecidas: ver o cabeçalho de flags-analise.ts (direta, alias, parâmetro com padrão `env = process.env`,
 * desestruturação, por nome `env`/`ProcessEnv`/`.env` só com nome em maiúsculas, `import { env } from "node:process"`,
 * e "indireta": o índice calculado é resolvido quando vem de literal do próprio arquivo — const, objeto de constantes,
 * array percorrido por for-of, parâmetro de função local chamada com literal).
 *
 * Limites (o que NÃO prova; fica fora de propósito):
 * - nome escondido: template montado (`AI_OPENAI_MODEL_${tier}`), `Object.keys(process.env)`, spread `{...process.env}`,
 *   `"X" in process.env`, valor importado de outro arquivo como índice, `eval`, `new Function`, `process["e" + "nv"]`;
 *   o arquivo entra em "leiturasCalculadas" quando há índice calculado, mas o nome não entra no inventário;
 * - parâmetro com outro nome e sem padrão (`function f(cfg: Ambiente)` chamado com process.env) não é seguido entre
 *   funções nem entre arquivos; tipo próprio como `Ambiente` não basta (só `env`, `ProcessEnv` ou `.env`);
 * - atribuição desestruturada fora de declaração (`({ A } = process.env)`) e `var` içado de bloco interno;
 * - a heurística por nome pode contar objeto comum chamado `env` com chave em maiúsculas (falso positivo, nunca
 *   falso negativo das formas acima);
 * - não diz o valor em nenhum ambiente nem valida a convenção: a ficha documenta, o código continua sendo a verdade;
 * - arquivos auxiliares de teste que não seguem `*.test.*` (ex.: `*.test-apoio.cjs`) contam como produto.
 *
 * Gerador (só de propósito): node --experimental-strip-types lib/arquitetura/flags-gerar.ts [--gravar]
 */

const raiz = join(import.meta.dirname, "..", "..");
const hoje = new Date().toISOString().slice(0, 10);
const inicio = performance.now();
const resultado = analisarAmbiente(repositorioDoDisco(raiz));
const msAnalise = Math.round(performance.now() - inicio);
const textoBase = readFileSync(join(raiz, ARQUIVO_LINHA_DE_BASE_FLAGS), "utf8").replaceAll("\r\n", "\n");
const base = JSON.parse(textoBase) as LinhaDeBaseFlags;
const comparacao = compararFlags(resultado, base, FLAGS, hoje);

const vazia = (lista: string[], titulo: string) => assert.equal(lista.length, 0, `${titulo}:\n- ${lista.join("\n- ")}`);

test("inventário: nomes lidos no repositório real e registro sem leitura nem import", (t) => {
  const porTipo = TIPOS_DE_FLAG.map((tipo) => `${tipo} ${FLAGS.filter((f) => f.tipo === tipo).length}`).join(", ");
  t.diagnostic(`${resultado.arquivosLidos} arquivos lidos em ${msAnalise} ms; ${resultado.leituras.size} nomes (${base.variaveis.length} variáveis + ` +
    `${FLAGS.length} flags), ${resultado.diretos.size} arquivos com process.env, ${resultado.calculadas.size} com nome calculado`);
  t.diagnostic(`flags por tipo: ${porTipo}`);
  for (const aviso of comparacao.avisos) t.diagnostic(`AVISO ${aviso}`);
  assert.ok(resultado.leituras.size >= 150, `só ${resultado.leituras.size} nomes; a leitura do ambiente quebrou?`);
  assert.ok(resultado.diretos.size >= 100, `só ${resultado.diretos.size} arquivos com process.env; a varredura quebrou?`);
  assert.deepEqual(resultado.registroLe, [], `${ARQUIVO_REGISTRO} é só dado: não leia o ambiente nele`);
  const importsDoRegistro = lerImports(ARQUIVO_REGISTRO, readFileSync(join(raiz, ARQUIVO_REGISTRO), "utf8"));
  assert.deepEqual([...importsDoRegistro.imports, ...importsDoRegistro.dinamicos], [], `${ARQUIVO_REGISTRO} não importa nada`);
});

test("linha de base: formato estável (gerador), ordenada, sem repetição e coerente com o registro", () => {
  assert.equal(textoBase, serializarLinhaDeBaseFlags(base), `${ARQUIVO_LINHA_DE_BASE_FLAGS} fora do formato do gerador; rode flags-gerar.ts --gravar`);
  vazia(comparacao.coerencia, "coerência");
});

test("regra 1: todo nome lido está no inventário, e todo nome do inventário é lido", () => {
  vazia(comparacao.novas, "variáveis novas");
  vazia(comparacao.sumidas, "variáveis que ninguém lê");
});

test("regra 2: nome com sufixo de flag tem ficha no registro", () => {
  vazia(comparacao.semFicha, "flags sem ficha");
});

test("regras 3 e 4: registro válido (revisão vencida só avisa)", () => {
  vazia(comparacao.registro, "registro");
});

test("regra 5: arquivos que leem process.env direto não aumentam", () => {
  vazia(comparacao.diretosNovos, "arquivos novos lendo process.env");
  vazia(comparacao.diretosSumidos, "arquivos que saíram da lista");
});

test("regra 8: flag do registro lida direto só se ainda estiver em flagsLidasDireto (a lista só diminui)", (t) => {
  t.diagnostic(`${base.flagsLidasDireto.length} de ${FLAGS.length} flags do registro ainda lidas direto do ambiente`);
  vazia(comparacao.lidasDiretoNovas, "flags lidas direto fora do leitor único");
  vazia(comparacao.lidasDiretoSumidas, "flags que saíram de flagsLidasDireto");
});

test("regra 6: leituras de nome calculado não aumentam", () => {
  vazia(comparacao.calculadasNovas, "leituras calculadas novas");
  vazia(comparacao.calculadasSumidas, "leituras calculadas que saíram");
});

// ---------------------------------------------------------------------------------------------------------------------
// Autotestes sintéticos: formas de leitura
// ---------------------------------------------------------------------------------------------------------------------

const ler = (codigo: string, caminho = "lib/x/a.ts") => lerAmbiente(caminho, codigo);
const nomes = (codigo: string, caminho?: string) => [...new Set(ler(codigo, caminho).leituras.map((l) => `${l.nome}:${l.forma}`))].sort();

test("autoteste: leitura direta (ponto, ?., colchete literal, globalThis, process['env'])", () => {
  assert.deepEqual(nomes("const a = process.env.A_X;\nconst b = process.env?.B_X;\nconst c = process.env['C_X'];\nconst d = globalThis.process.env.D_X;\nconst e = process['env'].E_X;"),
    ["A_X:direta", "B_X:direta", "C_X:direta", "D_X:direta", "E_X:direta"]);
  const r = ler("const a = 1;\nconst b = process.env.B_X;");
  assert.deepEqual(r.leituras.map((l) => l.linha), [2]);
  assert.deepEqual(r.diretas, [2]);
  assert.deepEqual(r.calculadas, []);
});

test("autoteste: alias (const, ??, ||, ternário, as, alias de alias)", () => {
  assert.deepEqual(nomes("const e = process.env;\ne.A_X;\ne['B_X'];"), ["A_X:alias", "B_X:alias"]);
  assert.deepEqual(nomes("function f(deps) { const amb = deps.x ?? process.env; return amb.A_X; }"), ["A_X:alias"]);
  assert.deepEqual(nomes("const amb = (cond ? outro : process.env) as Record<string, string>;\nconst b = amb;\nb.A_X;"), ["A_X:alias"]);
  assert.deepEqual(nomes("const amb = x || process.env;\namb.minusculo;\namb.A_X;"), ["A_X:alias", "minusculo:alias"]);
});

test("autoteste: parâmetro com padrão env = process.env (função, seta, objeto de opções)", () => {
  assert.deepEqual(nomes("export function f(amb: Ambiente = process.env) { return amb.A_X === 'true'; }"), ["A_X:parametro"]);
  assert.deepEqual(nomes("export const g = (cfg = process.env) => cfg.B_X;"), ["B_X:parametro"]);
  assert.deepEqual(nomes("export function h({ fonte = process.env } = {}) { return fonte.C_X; }"), ["C_X:parametro"]);
});

test("autoteste: desestruturação (renomeada, com padrão, chave literal, rest vira alias, chave calculada)", () => {
  assert.deepEqual(nomes("const { A_X, B_X: b, C_X = 'x', ['D_X']: d, ...resto } = process.env;\nresto.E_X;"),
    ["A_X:desestruturacao", "B_X:desestruturacao", "C_X:desestruturacao", "D_X:desestruturacao", "E_X:alias"]);
  assert.deepEqual(nomes("function f({ A_X }: NodeJS.ProcessEnv = process.env) { return A_X; }"), ["A_X:desestruturacao"]);
  const r = ler("const k = pegar();\nconst { [k]: v } = process.env;");
  assert.deepEqual(r.calculadas, [2]);
  assert.deepEqual(r.leituras, []);
});

test("autoteste: por nome (env, ProcessEnv, .env de objeto) só conta nome em maiúsculas", () => {
  assert.deepEqual(nomes("export function f(env: Ambiente) { return env.A_X && env.minusculo; }"), ["A_X:por-nome"]);
  assert.deepEqual(nomes("export function f(cfg: NodeJS.ProcessEnv) { return cfg.B_X; }"), ["B_X:por-nome"]);
  assert.deepEqual(nomes("export function f(deps: Deps) { return deps.env.C_X ?? deps.env.camel; }"), ["C_X:por-nome"]);
  assert.deepEqual(nomes("export function f({ env }: Opcoes) { return env.D_X; }"), ["D_X:por-nome"]);
});

test("autoteste: import { env } from 'node:process' e 'process'", () => {
  assert.deepEqual(ler("import { env } from 'node:process';\nenv.A_X;").leituras.map((l) => l.nome), ["A_X"]);
  const a = ler("import { env as e } from 'node:process';\ne.A_X;").leituras.map((l) => l.nome);
  const b = ler("import { env } from 'process';\nenv.B_X;").leituras.map((l) => l.nome);
  assert.deepEqual(a, ["A_X"]);
  assert.deepEqual(b, ["B_X"]);
});

test("autoteste: sombreamento por outro binding com o mesmo nome não conta", () => {
  assert.deepEqual(nomes("const e = process.env;\nfunction f() { const e = { A_X: 1 }; return e.A_X; }\ne.B_X;"), ["B_X:alias"]);
  assert.deepEqual(nomes("function f(amb = process.env) { { const amb = outro(); amb.A_X; } return amb.B_X; }"), ["B_X:parametro"]);
});

test("autoteste: índice calculado resolvido por literal do próprio arquivo (indireta) e o que fica sem nome", () => {
  const constante = ler("const CHAVE = 'A_X';\nexport const f = (env = process.env) => env[CHAVE] === 'on';");
  assert.deepEqual(constante.leituras.map((l) => `${l.nome}:${l.forma}`), ["A_X:indireta"]);
  assert.deepEqual(constante.calculadas, [2]);
  assert.deepEqual(nomes("const FLAG = { L: 'B_X', R: 'C_X' } as const;\nexport function f(op: 'L' | 'R', env = process.env) { return env[FLAG[op]]; }"),
    ["B_X:indireta", "C_X:indireta"]);
  assert.deepEqual(nomes("for (const n of ['D_X', 'E_X']) { if (!process.env[n]) throw new Error(n); }"), ["D_X:indireta", "E_X:indireta"]);
  assert.deepEqual(nomes("function ler(n: string) { return process.env[n]; }\nler('F_X');\nler('G_X');"), ["F_X:indireta", "G_X:indireta"]);
  const montado = ler("export const f = (tier: string) => process.env[`AI_MODEL_${tier}`];");
  assert.deepEqual(montado.leituras, []);
  assert.deepEqual(montado.calculadas, [1], "nome montado fica sem nome, mas o arquivo entra em leiturasCalculadas");
});

test("autoteste: o que não conta (comentário, string, outro objeto, env minúsculo)", () => {
  const r = ler("// process.env.A_X\nconst s = 'process.env.B_X';\nconst o = { env: 1 };\nconfig.C_X;\nconst cfg = carregar();\ncfg.D_X;");
  assert.deepEqual(r.leituras, []);
  assert.deepEqual(r.diretas, []);
  assert.deepEqual(r.calculadas, []);
});

test("autoteste: arquivo que só repassa process.env conta como direto, sem nome", () => {
  const r = ler("export const x = () => montar(process.env);");
  assert.deepEqual(r.leituras, []);
  assert.deepEqual(r.diretas, [1]);
});

// ---------------------------------------------------------------------------------------------------------------------
// Autotestes sintéticos: comparação (cada regra reprova com a mensagem que diz como resolver)
// ---------------------------------------------------------------------------------------------------------------------

const HOJE = "2026-12-10";
const LIGA_TRUE: Flag["leitura"] = { forma: "liga", valor: "true", desligado: "false", trim: false, caixa: "exata", outroValor: "desliga", vazio: "ausente" };
const ficha = (nome: string, extra: Partial<Flag> = {}): Flag =>
  ({ nome, tipo: "permanente", dono: "m", convencao: '"true" liga; ausente desliga', leitura: LIGA_TRUE, revisarEm: "2027-06-01", ...extra });
const REPO_BASE: Record<string, string> = {
  "lib/m/a.ts": "export const a = () => process.env.VAR_X === process.env.LIGA_ENABLED;",
  "lib/m/b.ts": "const CH = 'MODO_X';\nexport const b = (env = process.env) => env[CH];",
  "lib/n/c.ts": "export const c = 1;",
  "app/p/page.tsx": "export default function P() { return null; }",
};
const BASE: LinhaDeBaseFlags = { leiaMe: "", variaveis: ["VAR_X"], arquivosDiretos: ["lib/m/a.ts", "lib/m/b.ts"], leiturasCalculadas: ["lib/m/b.ts"], flagsLidasDireto: ["LIGA_ENABLED", "MODO_X"] };
const REGISTRO: readonly Flag[] = [ficha("LIGA_ENABLED"), ficha("MODO_X")];

function comparar(arquivos: Record<string, string> = {}, base: LinhaDeBaseFlags = BASE, registro: readonly Flag[] = REGISTRO, hoje = HOJE): ComparacaoFlags {
  return compararFlags(analisarAmbiente(repositorioEmMemoria({ ...REPO_BASE, ...arquivos })), base, registro, hoje);
}
const falhas = (c: ComparacaoFlags) => Object.entries(c).filter(([k, v]) => k !== "avisos" && v.length).map(([k]) => k);

test("autoteste: o cenário sintético base passa e o gerador produz a mesma linha de base", () => {
  assert.deepEqual(falhas(comparar()), []);
  const gerada = linhaDeBaseFlagsDe(analisarAmbiente(repositorioEmMemoria(REPO_BASE)), REGISTRO);
  assert.deepEqual({ ...gerada, leiaMe: "" }, BASE);
});

test("autoteste regra 1: variável nova reprova com arquivo, linha e como resolver; variável sem leitor reprova", () => {
  const c = comparar({ "lib/m/a.ts": "export const a = () => process.env.VAR_X === process.env.LIGA_ENABLED;\nexport const n = process.env.NOVA_X;" });
  assert.deepEqual(falhas(c), ["novas"]);
  assert.match(c.novas[0], /^lib\/m\/a\.ts:2 lê a variável de ambiente nova NOVA_X/);
  assert.match(c.novas[0], /ficha em lib\/config\/flags\.ts/);
  assert.match(c.novas[0], /"variaveis" de lib\/arquitetura\/flags-linha-de-base\.json/);
  const s = comparar({}, { ...BASE, variaveis: ["VAR_X", "VELHA_X"] });
  assert.deepEqual(falhas(s), ["sumidas"]);
  assert.match(s.sumidas[0], /"VELHA_X".*Remova a linha/);
});

test("autoteste regra 2: sufixo de flag sem ficha reprova, mesmo se estiver em variaveis", () => {
  const c = comparar({ "lib/m/d.ts": "export const d = (env = process.env) => env.OUTRA_ATIVA;" });
  assert.deepEqual(falhas(c), ["semFicha", "diretosNovos"]);
  assert.match(c.semFicha[0], /^lib\/m\/d\.ts:1 lê OUTRA_ATIVA, que pelo sufixo é flag/);
  const v = comparar({ "lib/m/d.ts": "export const d = process.env.OUTRA_ATIVA;" }, { ...BASE, variaveis: ["OUTRA_ATIVA", "VAR_X"], arquivosDiretos: [...BASE.arquivosDiretos, "lib/m/d.ts"] });
  assert.deepEqual(falhas(v), ["semFicha"]);
  assert.match(v.semFicha[0], /tire "OUTRA_ATIVA" de "variaveis"/);
  for (const n of ["A_ENABLED", "A_DISABLED", "A_ATIVO", "A_ATIVOS", "A_ATIVA", "A_ATIVAS", "A_MODO"]) assert.ok(SUFIXO_DE_FLAG.test(n), n);
  for (const n of ["A_ENABLED_AT", "ATIVO", "A_URL"]) assert.ok(!SUFIXO_DE_FLAG.test(n), n);
});

test("autoteste regra 3: entrada morta, repetida, data, tipo, convenção e dono", () => {
  const morta = comparar({}, BASE, [...REGISTRO, ficha("NINGUEM_LE")]);
  assert.deepEqual(falhas(morta), ["registro"]);
  assert.match(morta.registro[0], /"NINGUEM_LE" não é lida por nenhum código \(entrada morta\)\. Remova a entrada/);
  const repetida = comparar({}, BASE, [...REGISTRO, ficha("MODO_X")]);
  assert.match(repetida.registro.join("\n"), /"MODO_X" aparece mais de uma vez/);
  const data = comparar({}, BASE, [ficha("LIGA_ENABLED", { revisarEm: "2027-02-30" }), ficha("MODO_X")]);
  assert.match(data.registro.join("\n"), /revisarEm "2027-02-30" não é data ISO válida/);
  const tipo = comparar({}, BASE, [ficha("LIGA_ENABLED", { tipo: "talvez" as Flag["tipo"] }), ficha("MODO_X", { convencao: " " })]);
  assert.match(tipo.registro.join("\n"), /tipo "talvez" inválido/);
  assert.match(tipo.registro.join("\n"), /"convencao" vazia/);
  const inexistente = comparar({}, BASE, [ficha("LIGA_ENABLED", { dono: "zz" }), ficha("MODO_X")]);
  assert.match(inexistente.registro.join("\n"), /dono "zz" não é módulo existente de lib\//);
  const outro = comparar({}, BASE, [ficha("LIGA_ENABLED", { dono: "n" }), ficha("MODO_X")]);
  assert.match(outro.registro.join("\n"), /dono "n" não lê a flag; quem lê em lib\/ é m/);
});

test("autoteste regras 3 e 4: prazo de 90 dias para gradual e a-remover; vencida só avisa", () => {
  const longe = comparar({}, BASE, [ficha("LIGA_ENABLED", { tipo: "liberacao-gradual", revisarEm: "2027-03-11" }), ficha("MODO_X", { tipo: "a-remover", revisarEm: "2027-03-10" })]);
  assert.deepEqual(falhas(longe), ["registro"]);
  assert.equal(longe.registro.length, 1);
  assert.match(longe.registro[0], /"LIGA_ENABLED" \(liberacao-gradual\): revisarEm 2027-03-11 passa de 90 dias/);
  const vencida = comparar({}, BASE, [ficha("LIGA_ENABLED", { tipo: "liberacao-gradual", revisarEm: "2026-12-01" }), ficha("MODO_X")]);
  assert.deepEqual(falhas(vencida), []);
  assert.match(vencida.avisos[0], /revisão vencida em 2026-12-01/);
});

test("autoteste regra 5: arquivo novo em app/ reprova; em lib/ só com nome sem registro; arquivo que saiu reprova", () => {
  const app = comparar({ "app/p/page.tsx": "export default function P() { return process.env.VAR_X; }" });
  assert.deepEqual(falhas(app), ["diretosNovos"]);
  assert.match(app.diretosNovos[0], /^app\/p\/page\.tsx:1 lê process\.env direto\. Fora de lib\//);
  const libOk = comparar({ "lib/n/c.ts": "export const c = process.env.VAR_X;" });
  assert.deepEqual(falhas(libOk), []);
  const libNovo = comparar({ "lib/n/c.ts": "export const c = process.env.VAR_X + process.env.OUTRA_X;" });
  assert.deepEqual(falhas(libNovo).sort(), ["diretosNovos", "novas"]);
  assert.match(libNovo.diretosNovos[0], /lib\/n\/c\.ts:1 é arquivo novo de lib\/ .* OUTRA_X/);
  const saiu = comparar({}, { ...BASE, arquivosDiretos: [...BASE.arquivosDiretos, "lib/n/c.ts"] });
  assert.deepEqual(falhas(saiu), ["diretosSumidos"]);
  assert.match(saiu.diretosSumidos[0], /"lib\/n\/c\.ts" .* Remova a linha/);
});

test("autoteste regra 6: leitura calculada nova reprova; a que saiu reprova pedindo remoção", () => {
  const nova = comparar({ "lib/m/a.ts": "export const a = (k: string) => process.env.VAR_X === process.env.LIGA_ENABLED || process.env[k];" });
  assert.deepEqual(falhas(nova), ["calculadasNovas"]);
  assert.match(nova.calculadasNovas[0], /^lib\/m\/a\.ts:1 lê o ambiente com nome calculado/);
  const saiu = comparar({ "lib/m/b.ts": "export const b = (env = process.env) => env.MODO_X;" });
  assert.deepEqual(falhas(saiu), ["calculadasSumidas"]);
});

test("autoteste: registro que lê o ambiente e linha de base fora de ordem reprovam por coerência", () => {
  const le = comparar({ [ARQUIVO_REGISTRO]: "export const FLAGS = [process.env.VAR_X];" });
  assert.match(le.coerencia.join("\n"), /lib\/config\/flags\.ts precisa ser só dados e tipos/);
  const fora = comparar({}, { ...BASE, arquivosDiretos: ["lib/m/b.ts", "lib/m/a.ts"] });
  assert.match(fora.coerencia.join("\n"), /"arquivosDiretos" .* precisa estar ordenada/);
  const dupla = comparar({}, { ...BASE, variaveis: ["MODO_X", "VAR_X"] });
  assert.match(dupla.coerencia.join("\n"), /"MODO_X" está em "variaveis" .* e também no registro/);
});

const IMPORTA_LEITOR = "import { flagLigada, modoDaFlag } from '../config/ler.ts';\n";

test("autoteste: leitor único (flagLigada/modoDaFlag) conta como leitura do nome, não como leitura direta", () => {
  assert.deepEqual(nomes("import { flagLigada } from '../config/ler.ts';\nexport const f = (env = process.env) => flagLigada('A_X', env);"), ["A_X:leitor-unico"]);
  assert.deepEqual(nomes(IMPORTA_LEITOR + "const F = { L: 'B_X', R: 'C_X' } as const;\nexport const f = (op: 'L' | 'R') => flagLigada(F[op]);"), ["B_X:leitor-unico", "C_X:leitor-unico"]);
  assert.deepEqual(nomes(IMPORTA_LEITOR + "export const m = () => modoDaFlag('D_X') === 'real';"), ["D_X:leitor-unico"]);
  const r = ler(IMPORTA_LEITOR + "export const f = () => flagLigada('A_X');");
  assert.deepEqual(r.diretas, []);
  assert.deepEqual(r.calculadas, []);
  assert.deepEqual(ler(IMPORTA_LEITOR + "export const f = (n: string) => flagLigada(n);").leituras, [], "nome que não se resolve fica sem nome");
});

test("autoteste: o leitor único é reconhecido pelo import de lib/config/ler, não pelo nome local", () => {
  // Alias conta; caminho com @/, sem extensão ou de outra pasta também.
  assert.deepEqual(nomes("import { flagLigada as ligada } from '../config/ler.ts';\nexport const f = (env = {}) => ligada('A_X', env);"), ["A_X:leitor-unico"]);
  assert.deepEqual(nomes("import { modoDaFlag as modo } from '@/lib/config/ler';\nexport const m = () => modo('B_X');", "components/x/Y.tsx"), ["B_X:leitor-unico"]);
  assert.deepEqual(nomes("import { flagLigada } from '../../lib/config/ler';\nexport const f = () => flagLigada('C_X');", "app/x/page.tsx"), ["C_X:leitor-unico"]);
  // Homônima: função local, import de outro arquivo, sem import nenhum, import só de tipo, sombreada por parâmetro.
  assert.deepEqual(nomes("function flagLigada(n: string) { return n.length > 0; }\nexport const f = () => flagLigada('A_X');"), []);
  assert.deepEqual(nomes("import { flagLigada } from '../outro/ler.ts';\nexport const f = () => flagLigada('A_X');"), []);
  assert.deepEqual(nomes("import { flagLigada } from '../config/flags.ts';\nexport const f = () => flagLigada('A_X');"), []);
  assert.deepEqual(nomes("export const f = () => flagLigada('A_X');"), []);
  assert.deepEqual(nomes("import type { flagLigada } from '../config/ler.ts';\nexport const f = (g: typeof flagLigada) => g;\nconst flagLigada2 = 1;"), []);
  assert.deepEqual(nomes(IMPORTA_LEITOR + "export const f = (flagLigada: (n: string) => boolean) => flagLigada('A_X');"), []);
  // O alias com o nome de outra função do leitor vale pelo nome importado.
  assert.deepEqual(nomes("import { flagLigada as modoDaFlag } from '../config/ler.ts';\nexport const f = () => modoDaFlag('D_X');"), ["D_X:leitor-unico"]);
});

test("autoteste regra 8: flag migrada lida direto reprova; flag nova lida direto reprova; nascida no leitor único passa", () => {
  const migrada = comparar({}, { ...BASE, flagsLidasDireto: ["LIGA_ENABLED"] });
  assert.deepEqual(falhas(migrada), ["lidasDiretoNovas"]);
  assert.match(migrada.lidasDiretoNovas[0], /^lib\/m\/b\.ts:2 lê a flag MODO_X direto do ambiente\. Flag do registro é lida pelo leitor único: use flagLigada\("MODO_X", env\) de lib\/config\/ler\.ts/);
  assert.match(migrada.lidasDiretoNovas[0], /"flagsLidasDireto" de lib\/arquitetura\/flags-linha-de-base\.json só diminui/);
  const nova = comparar({ "lib/m/a.ts": "export const a = () => process.env.VAR_X === process.env.LIGA_ENABLED || process.env.NOVA_ENABLED;" }, BASE, [...REGISTRO, ficha("NOVA_ENABLED")]);
  assert.deepEqual(falhas(nova), ["lidasDiretoNovas"]);
  assert.match(nova.lidasDiretoNovas[0], /^lib\/m\/a\.ts:1 lê a flag NOVA_ENABLED direto do ambiente/);
  const nascida = comparar({ "lib/n/c.ts": "import { flagLigada } from '../config/ler.ts';\nexport const c = (env = {}) => flagLigada('NOVA_ENABLED', env);" }, BASE, [...REGISTRO, ficha("NOVA_ENABLED", { dono: "n" })]);
  assert.deepEqual(falhas(nascida), []);
});

test("autoteste regra 8 no gerador: a lista anterior é o teto; leitura direta reintroduzida não passa regenerando", () => {
  const gerar = (arquivos: Record<string, string>, anterior: LinhaDeBaseFlags | null, registro: readonly Flag[] = REGISTRO) =>
    linhaDeBaseFlagsDe(analisarAmbiente(repositorioEmMemoria({ ...REPO_BASE, ...arquivos })), registro, anterior);
  // Migrada que volta a ser lida direto: o gerador falha com a mensagem da regra 8 e não devolve linha de base.
  const anterior = { ...BASE, flagsLidasDireto: ["LIGA_ENABLED"] };
  assert.throws(() => gerar({}, anterior), (e: Error) => {
    assert.match(e.message, /^Linha de base NÃO gravada: "flagsLidasDireto" só diminui \(regra 8\)\./);
    assert.match(e.message, /lib\/m\/b\.ts:2 lê a flag MODO_X direto do ambiente\. Flag do registro é lida pelo leitor único: use flagLigada\("MODO_X", env\)/);
    return true;
  });
  // A mesma mensagem que a regra 8 daria comparando.
  const msg = (() => { try { gerar({}, anterior); } catch (e) { return (e as Error).message; } return ""; })();
  assert.ok(msg.includes(comparar({}, anterior).lidasDiretoNovas[0]));
  // Flag nova lida direto: também falha, mesmo que a leitura nunca tenha estado na lista.
  const nova = { "lib/m/a.ts": "export const a = () => process.env.VAR_X === process.env.LIGA_ENABLED || process.env.NOVA_ENABLED;" };
  assert.throws(() => gerar(nova, BASE, [...REGISTRO, ficha("NOVA_ENABLED")]), /lib\/m\/a\.ts:1 lê a flag NOVA_ENABLED direto do ambiente/);
  // Se o gerador gravasse sem teto, a comparação passaria: é o buraco que o teto fecha.
  const semTeto = gerar(nova, null, [...REGISTRO, ficha("NOVA_ENABLED")]);
  assert.deepEqual(semTeto.flagsLidasDireto, ["LIGA_ENABLED", "MODO_X", "NOVA_ENABLED"]);
  // Tirar nomes é permitido: migrou LIGA_ENABLED, o gerador devolve a lista menor.
  const migrou = gerar({ "lib/m/a.ts": "import { flagLigada } from '../config/ler.ts';\nexport const a = () => process.env.VAR_X === String(flagLigada('LIGA_ENABLED'));" }, BASE);
  assert.deepEqual(migrou.flagsLidasDireto, ["MODO_X"]);
  assert.deepEqual(falhas(comparar({ "lib/m/a.ts": "import { flagLigada } from '../config/ler.ts';\nexport const a = () => process.env.VAR_X === String(flagLigada('LIGA_ENABLED'));" }, migrou)), []);
});

test("autoteste regra 8: flag da lista que já não é lida direto, ou sem ficha, reprova pedindo a remoção; lista ordenada", () => {
  const migrou = comparar({ "lib/m/a.ts": "import { flagLigada } from '../config/ler.ts';\nexport const a = () => process.env.VAR_X === String(flagLigada('LIGA_ENABLED'));" });
  assert.deepEqual(falhas(migrou), ["lidasDiretoSumidas"]);
  assert.match(migrou.lidasDiretoSumidas[0], /"LIGA_ENABLED" está em "flagsLidasDireto" .* já não é lida direto .* Remova a linha \(a lista só diminui\)/);
  const semFicha = comparar({}, { ...BASE, flagsLidasDireto: ["LIGA_ENABLED", "MODO_X", "ZZ_ENABLED"] });
  assert.match(semFicha.lidasDiretoSumidas.join("\n"), /"ZZ_ENABLED" .* não tem ficha .* Remova a linha/);
  const fora = comparar({}, { ...BASE, flagsLidasDireto: ["MODO_X", "LIGA_ENABLED"] });
  assert.match(fora.coerencia.join("\n"), /"flagsLidasDireto" .* precisa estar ordenada/);
});
