import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, sep } from "node:path";
import { porCodigo } from "./fronteiras-analise.ts";

/**
 * Inventário dos arquivos de teste × comandos que os executam (catraca de testes órfãos, testes-orfaos.test.ts).
 *
 * "Executado" = citado por um comando que roda de verdade:
 * - passos `run:` de .github/workflows/*.yml (o texto do comando; nome do passo e comentários não contam);
 * - `npm run X` dentro desses passos, expandido pelo package.json (recursivo);
 * - os executores que escolhem testes sozinhos, pelas funções reais deles: `scripts/regressao-v1-estatica.cjs`
 *   (check:v1:static: arquivosDoCheckEstatico + etapas do check) e `scripts/regressao-v1-postgres.cjs`
 *   (check:v1:postgres: listarTestesPostgres);
 * - scripts do package.json que nenhum workflow chama também contam como comando ("package.json"), mas aparecem à
 *   parte no inventário: rodam só à mão.
 * Órfão = arquivo de teste sem nenhuma origem. A lista de exceções (testes-orfaos-linha-de-base.json) só diminui.
 *
 * Arquivo de teste = nome que termina em `.test.{ts,tsx,mts,cts,js,mjs,cjs}` no disco, fora de node_modules, pastas que
 * começam com "." e as pastas de saída ignoradas pelo git (PASTAS_FORA). Limites: comando montado em variável de shell,
 * teste chamado por outro teste (spawn/import) ou por script fora dos dois executores não é seguido; arquivo de teste
 * local não rastreado conta como teste (reprova até ser ligado ou apagado).
 */

export const ARQUIVO_LINHA_DE_BASE_ORFAOS = "lib/arquitetura/testes-orfaos-linha-de-base.json";
export const CLASSES_DE_EXCECAO = ["B", "C", "D", "E"] as const;
export type ClasseExcecao = (typeof CLASSES_DE_EXCECAO)[number];
export const SIGNIFICADO_DAS_CLASSES: Readonly<Record<ClasseExcecao, string>> = {
  B: "desatualizado; o que ele testa continua vivo, conserto pendente",
  C: "testa script de uso único já executado; apagar junto com o script é decisão de Felipe",
  D: "exige PostgreSQL; fora do executor do postgres.yml",
  E: "exige navegador, servidor, rede ou ambiente real; fora da CI de propósito",
};

export type Excecao = { classe: ClasseExcecao; motivo: string };
export type LinhaDeBaseOrfaos = { leiaMe: string; excecoes: Record<string, Excecao> };

/** Executores que escolhem os testes sozinhos: caminho do script → nome da lista na entrada. */
export const EXECUTORES = { "scripts/regressao-v1-estatica.cjs": "checkEstatico", "scripts/regressao-v1-postgres.cjs": "postgres" } as const;

export type EntradaInventario = {
  arquivosDeTeste: readonly string[];
  /** Workflows: caminho → texto YAML. */
  workflows: Readonly<Record<string, string>>;
  /** Texto do package.json. */
  packageJson: string;
  /** Testes que o check:v1:static executa (arquivosDoCheckEstatico + etapas do check). */
  checkEstatico: readonly string[];
  /** Testes que o check:v1:postgres executa (listarTestesPostgres). */
  postgres: readonly string[];
};

export type Inventario = {
  /** Arquivo de teste → origens ("ci.yml", "postgres.yml", "package.json:test:x"). */
  origens: Map<string, string[]>;
  orfaos: string[];
  /** Testes que só scripts do package.json fora dos workflows executam. */
  soPackageJson: string[];
  /** Testes citados por um comando que não existem no disco. */
  citadosInexistentes: string[];
};

const PADRAO_TESTE = /\.test\.(ts|tsx|mts|cts|js|mjs|cjs)$/;
export const ehArquivoDeTeste = (caminho: string) => PADRAO_TESTE.test(caminho);

/** Comandos `run:` de um workflow (um texto por passo, linhas de bloco `|`/`>` juntadas). */
export function comandosDoWorkflow(yaml: string): string[] {
  const linhas = yaml.replace(/\r\n/g, "\n").split("\n");
  const comandos: string[] = [];
  for (let i = 0; i < linhas.length; i++) {
    const m = /^(\s*)(?:- )?run:\s*(.*)$/.exec(linhas[i]);
    if (!m) continue;
    const recuo = m[1].length;
    const valor = m[2].trim();
    if (/^[|>][-+]?$/.test(valor)) {
      const bloco: string[] = [];
      while (i + 1 < linhas.length && (linhas[i + 1].trim() === "" || /^\s*/.exec(linhas[i + 1])![0].length > recuo)) bloco.push(linhas[++i]);
      comandos.push(bloco.join("\n"));
    } else comandos.push(valor.replace(/^(['"])(.*)\1$/, "$2"));
  }
  return comandos.map(semComentarios);
}

/** Tira comentários de shell (`# ...` no começo da linha ou depois de espaço). */
const semComentarios = (comando: string) => comando.split("\n").map((l) => l.replace(/(^|\s)#.*$/, "")).join("\n");

const TOKEN_TESTE = /(?:^|[\s"'=(])(?:\.\/)?([\w@.\/-]+\.test\.(?:ts|tsx|mts|cts|js|mjs|cjs))(?=$|[\s"';|&)])/g;
const TOKEN_NPM_RUN = /\bnpm\s+run(?:-script)?\s+([\w:.-]+)/g;

/** Testes que um comando executa, expandindo `npm run` pelo package.json e os executores. `visitados` evita ciclo. */
export function testesDoComando(comando: string, scripts: Readonly<Record<string, string>>, executores: Readonly<Record<string, readonly string[]>>, visitados = new Set<string>()): { testes: string[]; scripts: string[] } {
  const testes = new Set<string>();
  const usados: string[] = [];
  for (const m of comando.matchAll(TOKEN_TESTE)) testes.add(m[1]);
  for (const [executor, lista] of Object.entries(executores)) if (new RegExp(`(^|[\\s"'/])${executor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[\\s"';|&)])`).test(comando)) lista.forEach((t) => testes.add(t));
  for (const m of comando.matchAll(TOKEN_NPM_RUN)) {
    const nome = m[1];
    if (visitados.has(nome) || !(nome in scripts)) continue;
    visitados.add(nome);
    usados.push(nome);
    const r = testesDoComando(scripts[nome], scripts, executores, visitados);
    r.testes.forEach((t) => testes.add(t));
    usados.push(...r.scripts);
  }
  return { testes: [...testes], scripts: usados };
}

export function inventariar(e: EntradaInventario): Inventario {
  const scripts = (JSON.parse(e.packageJson) as { scripts?: Record<string, string> }).scripts ?? {};
  const executores: Record<string, readonly string[]> = {};
  for (const [executor, lista] of Object.entries(EXECUTORES)) executores[executor] = e[lista];
  const origens = new Map<string, Set<string>>();
  const anotar = (teste: string, origem: string) => {
    if (!origens.has(teste)) origens.set(teste, new Set());
    origens.get(teste)!.add(origem);
  };
  const scriptsDaCi = new Set<string>();
  for (const [workflow, yaml] of Object.entries(e.workflows)) {
    const nome = workflow.slice(workflow.lastIndexOf("/") + 1);
    for (const comando of comandosDoWorkflow(yaml)) {
      const r = testesDoComando(comando, scripts, executores);
      r.testes.forEach((t) => anotar(t, nome));
      r.scripts.forEach((s) => scriptsDaCi.add(s));
    }
  }
  for (const [nome, comando] of Object.entries(scripts)) {
    if (scriptsDaCi.has(nome)) continue;
    for (const t of testesDoComando(comando, scripts, executores, new Set([nome])).testes) anotar(t, `package.json:${nome}`);
  }
  const existentes = new Set(e.arquivosDeTeste);
  const final = new Map([...e.arquivosDeTeste].sort(porCodigo).map((a) => [a, [...(origens.get(a) ?? [])].sort(porCodigo)]));
  return {
    origens: final,
    orfaos: [...final].filter(([, o]) => !o.length).map(([a]) => a),
    soPackageJson: [...final].filter(([, o]) => o.length && o.every((x) => x.startsWith("package.json:"))).map(([a]) => a),
    citadosInexistentes: [...origens.keys()].filter((t) => !existentes.has(t)).sort(porCodigo),
  };
}

export type ComparacaoOrfaos = {
  /** Teste que nenhum comando executa e que não está nas exceções. */
  novos: string[];
  /** Exceção que já é executada por algum comando (sai da lista). */
  jaExecutados: string[];
  /** Exceção de arquivo que não existe mais (sai da lista). */
  inexistentes: string[];
  /** Exceção sem classe válida ou sem motivo. */
  malFormadas: string[];
  /** Comando que cita teste inexistente. */
  citadosInexistentes: string[];
};

const GERAR = "node --experimental-strip-types lib/arquitetura/testes-orfaos-gerar.ts --gravar";

export function compararOrfaos(inv: Inventario, base: LinhaDeBaseOrfaos): ComparacaoOrfaos {
  const B = ARQUIVO_LINHA_DE_BASE_ORFAOS;
  const c: ComparacaoOrfaos = { novos: [], jaExecutados: [], inexistentes: [], malFormadas: [], citadosInexistentes: [] };
  for (const a of inv.orfaos) {
    if (!Object.hasOwn(base.excecoes, a)) {
      c.novos.push(`${a}: nenhum comando executa este teste. Ligue-o no passo certo (teste *.test.ts de app/, components/ ou lib/ entra sozinho no check:v1:static; teste de scripts/ entra num passo "node --test" do .github/workflows/ci.yml ou na lista fixa de scripts/regressao-v1-selecao.cjs). A lista de exceções de ${B} só diminui.`);
    }
  }
  for (const [a, ex] of Object.entries(base.excecoes)) {
    const origens = inv.origens.get(a);
    if (!origens) c.inexistentes.push(`${a}: está nas exceções de ${B}, mas o arquivo não existe. Tire a linha (${GERAR}).`);
    else if (origens.length) c.jaExecutados.push(`${a}: está nas exceções de ${B}, mas já é executado por ${origens.join(", ")}. Tire a linha (${GERAR}).`);
    if (!(CLASSES_DE_EXCECAO as readonly string[]).includes(ex?.classe) || typeof ex?.motivo !== "string" || ex.motivo.trim().length < 10 || /PREENCHER/.test(ex.motivo)) {
      c.malFormadas.push(`${a}: exceção precisa de classe (${CLASSES_DE_EXCECAO.join(", ")}) e motivo de pelo menos 10 caracteres.`);
    }
  }
  for (const t of inv.citadosInexistentes) c.citadosInexistentes.push(`${t}: citado por um comando, mas o arquivo não existe.`);
  return c;
}

/**
 * Linha de base para o gerador (o teste nunca grava). Com `anterior`, as exceções dela são o teto: regenerar só tira
 * linhas (as que passaram a rodar ou cujo arquivo sumiu), preservando classe e motivo. Órfão fora do teto faz o gerador
 * falhar sem gravar. Sem `anterior`: cria a lista com o motivo "PREENCHER" (o teste reprova até alguém preencher).
 */
export function linhaDeBaseOrfaosDe(inv: Inventario, anterior?: LinhaDeBaseOrfaos | null): LinhaDeBaseOrfaos {
  const excecoes: Record<string, Excecao> = {};
  const fora: string[] = [];
  for (const a of inv.orfaos) {
    if (!anterior) excecoes[a] = { classe: "E", motivo: "PREENCHER" };
    else if (Object.hasOwn(anterior.excecoes, a)) excecoes[a] = anterior.excecoes[a];
    else fora.push(a);
  }
  if (fora.length) throw new Error(`Linha de base NÃO gravada: a lista de exceções só diminui. Ligue estes testes num comando:\n- ${fora.join("\n- ")}`);
  return {
    leiaMe:
      "Catraca de testes órfãos (lib/arquitetura/testes-orfaos.test.ts): arquivos de teste que nenhum comando executa, com classe e motivo. " +
      `Classes: ${CLASSES_DE_EXCECAO.map((k) => `${k} = ${SIGNIFICADO_DAS_CLASSES[k]}`).join("; ")}. ` +
      `Só diminui: o gerador recusa entrada nova. Gerar: ${GERAR}`,
    excecoes,
  };
}

/** JSON estável: uma entrada por linha, LF, newline final. */
export const serializarLinhaDeBaseOrfaos = (b: LinhaDeBaseOrfaos) => `${JSON.stringify(b, null, 2)}\n`;

// ---------------------------------------------------------------------------------------------------------------------
// Leitura do disco
// ---------------------------------------------------------------------------------------------------------------------

/** Pastas de saída ignoradas pelo git (.gitignore) que nunca têm teste do repositório. */
export const PASTAS_FORA: ReadonlySet<string> = new Set(["node_modules", "out", "dist", "build", "coverage", "test-results", "playwright-report", "scripts/walle-avaliacao/resultados"]);

export function arquivosDeTesteDoDisco(raiz: string): string[] {
  const achados: string[] = [];
  const caminhar = (pasta: string) => {
    for (const item of readdirSync(join(raiz, pasta), { withFileTypes: true })) {
      const caminho = pasta ? `${pasta}/${item.name}` : item.name;
      if (item.isDirectory()) {
        if (!item.name.startsWith(".") && !PASTAS_FORA.has(item.name) && !PASTAS_FORA.has(caminho)) caminhar(caminho);
      } else if (ehArquivoDeTeste(item.name)) achados.push(caminho);
    }
  };
  caminhar("");
  return achados.sort(porCodigo);
}

type Selecao = { arquivosDoCheckEstatico(raiz: string): string[]; listarTestesPostgres(raiz: string): string[] };
type Estatica = { etapasDoCheck(testes: string[]): { argumentos: string[] }[] };

/** Entrada real: arquivos do disco, workflows, package.json e as listas dos executores pelas funções deles. */
export function entradaDoDisco(raiz: string): EntradaInventario {
  const requerer = createRequire(join(raiz, "package.json"));
  const selecao = requerer("./scripts/regressao-v1-selecao.cjs") as Selecao;
  const estatica = requerer("./scripts/regressao-v1-estatica.cjs") as Estatica;
  const rel = (a: string) => relative(raiz, a).split(sep).join("/");
  const doCheck = selecao.arquivosDoCheckEstatico(raiz).map(rel);
  const etapas = estatica.etapasDoCheck(doCheck).flatMap((e) => e.argumentos).filter(ehArquivoDeTeste).map((a) => a.split(sep).join("/"));
  const pastaWorkflows = join(raiz, ".github", "workflows");
  const workflows: Record<string, string> = {};
  for (const nome of readdirSync(pastaWorkflows).filter((n) => /\.ya?ml$/.test(n)).sort(porCodigo)) workflows[`.github/workflows/${nome}`] = readFileSync(join(pastaWorkflows, nome), "utf8");
  return {
    arquivosDeTeste: arquivosDeTesteDoDisco(raiz),
    workflows,
    packageJson: readFileSync(join(raiz, "package.json"), "utf8"),
    checkEstatico: [...new Set([...doCheck, ...etapas])].sort(porCodigo),
    postgres: selecao.listarTestesPostgres(raiz).map(rel),
  };
}
