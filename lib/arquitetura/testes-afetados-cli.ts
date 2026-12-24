/**
 * Linha de comando do seletor de testes com banco (job `selecao` de .github/workflows/postgres.yml).
 *
 *   git diff --no-renames --name-status -z BASE HEAD | node --experimental-strip-types lib/arquitetura/testes-afetados-cli.ts --status-z
 *
 * Lê os arquivos alterados da entrada padrão ou dos argumentos que não começam com `--`. Com `--status-z`, a entrada padrão
 * é a saída de `git diff --name-status -z` (separada por NUL: nomes com acento ou espaço chegam intactos, e os apagados e
 * a origem dos renomeados viram fantasmas na árvore, ver comRemovidos); sem ela, um caminho por linha. Caminho alterado
 * que não existe na árvore também conta como apagado. Não lê variável de ambiente. Formatos: `json` (padrão), `github` (linhas chave=valor para $GITHUB_OUTPUT) e `texto` (resumo em
 * Markdown para $GITHUB_STEP_SUMMARY). `--raiz=CAMINHO` troca a raiz do repositório (padrão: duas pastas acima deste arquivo).
 * `--selecao-base=ARQUIVO`: cópia de scripts/regressao-v1-selecao.cjs da base da PR; com ela, mudança só na tabela
 * ESTADO_POSTGRES seleciona as suítes mudadas em vez da rodada completa (suitesComEstadoMudado).
 * `--github=ARQUIVO` e `--resumo=ARQUIVO` acrescentam, na mesma execução, a saída `github` e a `texto` a esses arquivos
 * (o workflow passa $GITHUB_OUTPUT e $GITHUB_STEP_SUMMARY), sem analisar a árvore três vezes.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  analisar,
  arvoreDoDisco,
  comRemovidos,
  lerDiffStatusZ,
  normalizarAlterados,
  partesPara,
  SELECAO,
  selecionar,
  suitesComEstadoMudado,
  type Selecao,
} from "./testes-afetados.ts";

type EstadoDeclarado = { tambem?: readonly string[] };

export type Resultado = {
  tipo: Selecao["tipo"];
  /** Número de partes da matriz (0 = nada a rodar). */
  total: number;
  partes: number[];
  /** Valor de KIDMAIS_POSTGRES_SOMENTE: vazio na rodada completa e quando não há nada a rodar. */
  somente: string;
  testes: string[];
  execucoes: number;
  motivos: string[];
};

const RAIZ_PADRAO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function estadoDe(arquivo: string): Record<string, EstadoDeclarado> {
  const caminho = path.resolve(arquivo);
  return (createRequire(caminho)(caminho) as { ESTADO_POSTGRES: Record<string, EstadoDeclarado> }).ESTADO_POSTGRES;
}

/** Execuções de cada suíte (1 + modelos em `tambem`), lidas da mesma tabela que o executor usa. */
export function execucoesDeclaradas(raiz: string): Map<string, number> {
  return new Map(Object.entries(estadoDe(path.join(raiz, SELECAO))).map(([arquivo, estado]) => [arquivo, 1 + (estado.tambem?.length ?? 0)]));
}

/** Suítes com estado mudado entre a cópia da base e a árvore (null: rodada completa; ver suitesComEstadoMudado). */
export function suitesDaSelecaoBase(raiz: string, base: string): string[] | null {
  const atual = path.join(raiz, SELECAO);
  return suitesComEstadoMudado(readFileSync(base, "utf8"), readFileSync(atual, "utf8"), estadoDe(base), estadoDe(atual));
}

export function resultadoDe(selecao: Selecao, testesDaArvore: readonly string[], execucoesPorSuite: ReadonlyMap<string, number>): Resultado {
  const testes = selecao.tipo === "lista" ? selecao.testes : selecao.tipo === "completa" ? [...testesDaArvore] : [];
  // Suíte sem estado declarado conta 1: o executor recusa a rodada e o check falha com a mensagem dele.
  const execucoes = testes.reduce((soma, t) => soma + (execucoesPorSuite.get(t) ?? 1), 0);
  const total = partesPara(selecao, execucoes);
  return {
    tipo: selecao.tipo,
    total,
    partes: Array.from({ length: total }, (_, i) => i + 1),
    somente: selecao.tipo === "lista" ? selecao.testes.join(",") : "",
    testes,
    execucoes,
    motivos: selecao.motivos,
  };
}

export function formatar(resultado: Resultado, formato: string): string {
  if (formato === "json") return `${JSON.stringify(resultado, null, 2)}\n`;
  if (formato === "github") {
    return [
      `tipo=${resultado.tipo}`,
      `total=${resultado.total}`,
      `partes=${JSON.stringify(resultado.partes)}`,
      `execucoes=${resultado.execucoes}`,
      `somente=${resultado.somente}`,
    ].join("\n") + "\n";
  }
  if (formato === "texto") {
    const titulo = resultado.tipo === "nenhum" ? "nenhum teste com banco afetado"
      : resultado.tipo === "completa" ? `rodada completa (${resultado.execucoes} execuções em ${resultado.total} partes)`
        : `${resultado.testes.length} teste(s), ${resultado.execucoes} execução(ões) em ${resultado.total} parte(s)`;
    const linhas = [`## Testes com banco na PR: ${titulo}`, "", "Motivos:", ...resultado.motivos.map((m) => `- ${m}`)];
    if (resultado.tipo === "lista") linhas.push("", "Testes:", ...resultado.testes.map((t) => `- \`${t}\``));
    return `${linhas.join("\n")}\n`;
  }
  throw new Error(`formato desconhecido: ${formato} (use json, github ou texto)`);
}

function principal(argumentos: readonly string[]): void {
  const opcoes = new Map(argumentos.filter((a) => a.startsWith("--")).map((a) => {
    const [chave, ...valor] = a.slice(2).split("=");
    return [chave, valor.join("=")] as const;
  }));
  for (const chave of opcoes.keys()) if (!["formato", "raiz", "selecao-base", "github", "resumo", "status-z"].includes(chave)) throw new Error(`opção desconhecida: --${chave}`);
  const soltos = argumentos.filter((a) => !a.startsWith("--"));
  const entrada = soltos.length ? { alterados: normalizarAlterados(soltos), removidos: [] as string[] }
    : opcoes.has("status-z") ? lerDiffStatusZ(readFileSync(0, "utf8"))
      : { alterados: normalizarAlterados(readFileSync(0, "utf8").split(/\r?\n/)), removidos: [] as string[] };
  const { alterados } = entrada;
  const raiz = opcoes.get("raiz") || RAIZ_PADRAO;
  const disco = arvoreDoDisco(raiz);
  const analise = analisar(comRemovidos(disco, [...entrada.removidos, ...alterados.filter((a) => !disco.repo.existe(a))]));
  const base = opcoes.get("selecao-base");
  const suitesDaSelecao = base ? suitesDaSelecaoBase(raiz, base) : null;
  const resultado = resultadoDe(selecionar(alterados, analise, { suitesDaSelecao }), analise.testes, execucoesDeclaradas(raiz));
  const github = opcoes.get("github");
  if (github) appendFileSync(github, formatar(resultado, "github"));
  const resumo = opcoes.get("resumo");
  if (resumo) appendFileSync(resumo, formatar(resultado, "texto"));
  process.stdout.write(formatar(resultado, opcoes.get("formato") || "json"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principal(process.argv.slice(2));
