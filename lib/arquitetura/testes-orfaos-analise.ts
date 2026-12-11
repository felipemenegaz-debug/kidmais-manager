import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { porCodigo } from "./fronteiras-analise.ts";

/**
 * Inventário dos arquivos de teste × comandos que os executam (catraca de testes órfãos, testes-orfaos.test.ts).
 *
 * "Executado" = passado ao node por um comando que roda de verdade (testesDoComando):
 * - nos passos `run:` de .github/workflows/*.yml: `node [opções] --test <arquivos>` ou `node [opções] <arquivo.test.x>`
 *   (nome do passo, comentários e outros programas, como `echo` ou `cat`, não contam);
 * - `npm run X`/`npm test` dentro desses passos, expandido pelo package.json (recursivo), com a mesma regra;
 * - os executores que escolhem testes sozinhos, quando o node os roda: `scripts/regressao-v1-estatica.cjs`
 *   (check:v1:static: só os arquivos que as etapas do check passam ao node com `--test`, não a seleção sozinha) e
 *   `scripts/regressao-v1-postgres.cjs` (check:v1:postgres: listarTestesPostgres);
 * - scripts do package.json que nenhum workflow chama também contam como comando ("package.json"), mas aparecem à
 *   parte no inventário: rodam só à mão.
 * Órfão = arquivo de teste sem nenhuma origem. A lista de exceções (testes-orfaos-linha-de-base.json) só diminui.
 *
 * Arquivo de teste = arquivo rastreado pelo git (`git ls-files`, inclusive em pastas com ponto como .github) cujo nome
 * termina em `.test.{ts,tsx,mts,cts,js,mjs,cjs}`; rascunho local não rastreado não conta. Limites: comando montado em
 * variável de shell, glob passado ao `node --test` (aparece como teste citado inexistente e reprova), teste chamado por
 * outro teste (spawn/import) ou por script fora dos dois executores não é seguido.
 */

export const ARQUIVO_LINHA_DE_BASE_ORFAOS = "lib/arquitetura/testes-orfaos-linha-de-base.json";
export const CLASSES_DE_EXCECAO = ["B", "C", "D", "E", "F"] as const;
export type ClasseExcecao = (typeof CLASSES_DE_EXCECAO)[number];
export const SIGNIFICADO_DAS_CLASSES: Readonly<Record<ClasseExcecao, string>> = {
  B: "desatualizado; o que ele testa continua vivo, conserto pendente",
  C: "testa script de uso único já executado; apagar junto com o script é decisão de Felipe",
  D: "exige PostgreSQL; fora do executor do postgres.yml",
  E: "exige navegador, servidor, rede ou ambiente real; fora da CI de propósito",
  F: "falha na CI por defeito do script testado; conserto do script é decisão de Felipe",
};

export type Excecao = { classe: ClasseExcecao; motivo: string };
export type LinhaDeBaseOrfaos = { leiaMe: string; excecoes: Record<string, Excecao> };

/** Executores que escolhem os testes sozinhos: caminho do script → nome da lista na entrada. */
export const EXECUTORES = { "scripts/regressao-v1-estatica.cjs": "checkEstatico", "scripts/regressao-v1-postgres.cjs": "postgres" } as const;

/** Testes que as etapas do check:v1:static executam (cada etapa é uma chamada ao node com estes argumentos). */
export const testesDoCheckEstatico = (etapas: EntradaInventario["etapasDoCheckEstatico"]) =>
  [...new Set(etapas.flatMap((e) => programasDoNode(e.argumentos).arquivos.filter(ehArquivoDeTeste)))].sort(porCodigo);

export type EntradaInventario = {
  arquivosDeTeste: readonly string[];
  /** Workflows: caminho → texto YAML. */
  workflows: Readonly<Record<string, string>>;
  /** Texto do package.json. */
  packageJson: string;
  /**
   * Etapas do check:v1:static, cada uma com os argumentos que ele passa ao node (etapasDoCheck sobre a seleção de
   * arquivosDoCheckEstatico). A cobertura vem só das etapas que executam teste: a seleção sozinha não conta.
   */
  etapasDoCheckEstatico: readonly { nome: string; argumentos: readonly string[] }[];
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

/**
 * Comandos `run:` de um workflow, um texto por passo. Bloco `>` (dobrado) vira uma linha só, como o YAML entrega ao
 * shell; bloco `|` (literal) mantém as quebras.
 */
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
      while (i + 1 < linhas.length && (linhas[i + 1].trim() === "" || /^\s*/.exec(linhas[i + 1])![0].length > recuo)) bloco.push(linhas[++i].trim());
      comandos.push(valor.startsWith(">") ? bloco.filter(Boolean).join(" ") : bloco.join("\n"));
    } else comandos.push(valor.replace(/^(['"])(.*)\1$/, "$2"));
  }
  return comandos;
}

const SEPARADORES = new Set([";", "&", "&&", "|", "||", "\n"]);

/**
 * Divide um comando de shell em invocações (lista de palavras cada uma): tira continuação `\` + quebra, comentários e
 * redirecionamentos, separa por `;`, `&`, `&&`, `|`, `||` e quebra de linha, respeita aspas. Não expande variáveis nem
 * subshell: palavra com `$` fica como está (e não casa com caminho de teste).
 */
export function invocacoesDoComando(comando: string): string[][] {
  const texto = comando.replace(/\\\r?\n/g, " ");
  const palavras: string[] = [];
  let atual = "";
  let tem = false;
  let aspas = "";
  const fechar = () => {
    if (tem) palavras.push(atual);
    atual = "";
    tem = false;
  };
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === aspas) aspas = "";
      else atual += c;
      continue;
    }
    if (c === "'" || c === '"') {
      aspas = c;
      tem = true;
    } else if (c === "#" && !tem) {
      while (i + 1 < texto.length && texto[i + 1] !== "\n") i++;
    } else if (c === " " || c === "\t" || c === "\r") fechar();
    else if (c === "\n") {
      fechar();
      palavras.push("\n");
    } else if ((c === ";" || c === "|" || c === "&") && !/[<>]$/.test(atual)) {
      fechar();
      const duplo = (c === "|" || c === "&") && texto[i + 1] === c;
      palavras.push(duplo ? c + c : c);
      if (duplo) i++;
    } else {
      atual += c;
      tem = true;
    }
  }
  fechar();
  const invocacoes: string[][] = [];
  let corrente: string[] = [];
  for (let i = 0; i < palavras.length; i++) {
    const p = palavras[i];
    if (SEPARADORES.has(p)) {
      if (corrente.length) invocacoes.push(corrente);
      corrente = [];
    } else if (/^\d*(>>?|<)$/.test(p)) i++; // redirecionamento com o alvo na palavra seguinte
    else if (!/^\d*(>>?|<)/.test(p)) corrente.push(p);
  }
  if (corrente.length) invocacoes.push(corrente);
  return invocacoes.map(semPrefixos).filter((inv) => inv.length > 0);
}

/** Tira atribuições `X=y` e invólucros (`env`, `time`, `exec`, `timeout`, `nice`) do começo da invocação. */
function semPrefixos(inv: string[]): string[] {
  let i = 0;
  for (;;) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(inv[i] ?? "")) i++;
    else if (inv[i] === "env") {
      i++;
      while (/^-/.test(inv[i] ?? "")) i += inv[i] === "-u" ? 2 : 1;
    } else if (inv[i] === "time" || inv[i] === "exec") i++;
    else if (inv[i] === "nice" || inv[i] === "timeout") {
      i++;
      while (/^-/.test(inv[i] ?? "")) i++;
      if (inv[i - 1] === "timeout" || /^\d/.test(inv[i] ?? "")) i++;
    } else return inv.slice(i);
  }
}

/** Opções do node que consomem a palavra seguinte como valor. */
const OPCOES_NODE_COM_VALOR = new Set(["-r", "--require", "--import", "--loader", "--experimental-loader", "-C", "--conditions", "--env-file", "--input-type", "--test-name-pattern", "--test-skip-pattern", "--test-reporter", "--test-reporter-destination", "--test-concurrency", "--test-shard", "--test-timeout", "--watch-path"]);

const normalizar = (caminho: string) => caminho.replace(/\\/g, "/").replace(/^(\.\/)+/, "");

/**
 * Argumentos do node (sem o `node`) → o que ele executa: com `--test`, todo argumento posicional é arquivo de teste;
 * sem `--test`, só o primeiro posicional é o programa (o resto é argumento dele). `-e`/`-p` não executam arquivo.
 */
export function programasDoNode(argumentos: readonly string[]): { teste: boolean; arquivos: string[] } {
  let teste = false;
  const posicionais: string[] = [];
  for (let i = 0; i < argumentos.length; i++) {
    const a = argumentos[i];
    if (a === "--") {
      posicionais.push(...(teste ? argumentos.slice(i + 1) : argumentos.slice(i + 1, i + 2)));
      break;
    }
    if (a.startsWith("-") && a !== "-") {
      if (a === "--test") teste = true;
      else if (a === "-e" || a === "--eval" || a === "-p" || a === "--print") return { teste, arquivos: [] };
      else if (OPCOES_NODE_COM_VALOR.has(a)) i++;
      continue;
    }
    posicionais.push(a);
    if (!teste) break;
  }
  return { teste, arquivos: posicionais.map(normalizar) };
}

const ehNode = (palavra: string) => /(^|[\\/])node(\.exe)?$/.test(palavra);

/**
 * Testes que um comando executa de verdade: arquivos de teste passados ao node (`node [opções] --test <arquivos>` ou
 * `node [opções] <arquivo.test.x>`), as listas dos executores quando o node roda o executor, e `npm run X`/`npm test`
 * expandidos pelo package.json. Citar o caminho em outro programa (echo, cat, tee) não conta. `visitados` evita ciclo.
 */
export function testesDoComando(comando: string, scripts: Readonly<Record<string, string>>, executores: Readonly<Record<string, readonly string[]>>, visitados = new Set<string>()): { testes: string[]; scripts: string[] } {
  const testes = new Set<string>();
  const usados: string[] = [];
  for (const [programa, ...args] of invocacoesDoComando(comando)) {
    if (ehNode(programa)) {
      const { arquivos } = programasDoNode(args);
      for (const a of arquivos) {
        if (ehArquivoDeTeste(a)) testes.add(a);
        if (Object.hasOwn(executores, a)) executores[a].forEach((t) => testes.add(t));
      }
      continue;
    }
    if (programa !== "npm") continue;
    const nome = args[0] === "run" || args[0] === "run-script" ? args[1] : args[0] === "test" || args[0] === "t" ? "test" : undefined;
    if (!nome || visitados.has(nome) || !Object.hasOwn(scripts, nome)) continue;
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
  for (const [executor, lista] of Object.entries(EXECUTORES)) executores[executor] = lista === "checkEstatico" ? testesDoCheckEstatico(e.etapasDoCheckEstatico) : e[lista];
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

/**
 * Há metadados do git na raiz ou acima (pasta ou arquivo .git, ou repositório nu)? O build do Render pode não ter: lá o
 * teste pula a parte da árvore real (a mesma revisão já passou pela catraca no GitHub), como o harness de staging
 * (scripts/staging-smoke/guards.mjs). Com metadados, qualquer falha do git é erro.
 */
export function temRepositorioGit(raiz: string): boolean {
  for (let pasta = resolve(raiz); ; pasta = dirname(pasta)) {
    if (existsSync(join(pasta, ".git")) || (existsSync(join(pasta, "HEAD")) && existsSync(join(pasta, "objects")))) return true;
    if (dirname(pasta) === pasta) return false;
  }
}

/**
 * Arquivos de teste rastreados pelo git (`git ls-files -z` na raiz) que existem na árvore de trabalho. Rascunho local não
 * rastreado não conta; pasta com ponto (.github) conta. Sem repositório git, falha: a catraca não adivinha a lista.
 */
export function arquivosDeTesteRastreados(raiz: string): string[] {
  const saida = execFileSync("git", ["-C", raiz, "ls-files", "-z", "--cached"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return saida.split("\0").filter((a) => a && ehArquivoDeTeste(a) && existsSync(join(raiz, a))).sort(porCodigo);
}

type Selecao = { arquivosDoCheckEstatico(raiz: string): string[]; listarTestesPostgres(raiz: string): string[] };
type Estatica = { etapasDoCheck(testes: string[]): { nome: string; argumentos: string[] }[] };

/** Entrada real: arquivos do disco, workflows, package.json e as listas dos executores pelas funções deles. */
export function entradaDoDisco(raiz: string): EntradaInventario {
  const requerer = createRequire(join(raiz, "package.json"));
  const selecao = requerer("./scripts/regressao-v1-selecao.cjs") as Selecao;
  const estatica = requerer("./scripts/regressao-v1-estatica.cjs") as Estatica;
  const rel = (a: string) => relative(raiz, a).split(sep).join("/");
  const doCheck = selecao.arquivosDoCheckEstatico(raiz).map(rel);
  const etapas = estatica.etapasDoCheck(doCheck).map((e) => ({ nome: e.nome, argumentos: e.argumentos.map((a) => a.split(sep).join("/")) }));
  const pastaWorkflows = join(raiz, ".github", "workflows");
  const workflows: Record<string, string> = {};
  for (const nome of readdirSync(pastaWorkflows).filter((n) => /\.ya?ml$/.test(n)).sort(porCodigo)) workflows[`.github/workflows/${nome}`] = readFileSync(join(pastaWorkflows, nome), "utf8");
  return {
    arquivosDeTeste: arquivosDeTesteRastreados(raiz),
    workflows,
    packageJson: readFileSync(join(raiz, "package.json"), "utf8"),
    etapasDoCheckEstatico: etapas,
    postgres: selecao.listarTestesPostgres(raiz).map(rel),
  };
}
