import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Conjunto de arquivos de "código de servidor" das catracas de log (observabilidade 6a e 6b-2a, 12/12/2026), extraído
 * de lib/arquitetura/erros-no-log.test.ts sem mudar o comportamento: `lib`, `app/api`, todo `route.ts` de `app`
 * (handlers fora de app/api, como os da área da família em `app/b/[empresa]/minha-festa/api`), as páginas e layouts de
 * servidor de `app` (sem "use client"), `instrumentation.ts` e `proxy.ts`. Só `*.ts`/`*.tsx`, sem `*.test.*`, `.d.ts`
 * e `node_modules`. Fora: `scripts/`, `components/`, `docs/`.
 */

export function arquivos(dir: string, aceitar: (nome: string) => boolean): string[] {
  let nomes: string[];
  try {
    nomes = readdirSync(dir);
  } catch {
    return [];
  }
  return nomes.flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return nome === "node_modules" ? [] : arquivos(caminho, aceitar);
    return /\.tsx?$/.test(nome) && !/\.test\.tsx?$/.test(nome) && !nome.endsWith(".d.ts") && aceitar(nome) ? [caminho] : [];
  });
}

/** Arquivo de `app` fora de app/api que roda no servidor: handler de rota, ou página/layout sem "use client". */
export function ehDoServidorEmApp(nome: string, texto: string): boolean {
  if (/^route\.tsx?$/.test(nome)) return true;
  return /^(page|layout)\.tsx?$/.test(nome) && !/^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(texto);
}

/** Caminhos absolutos (como o `join` os monta) dos arquivos de servidor sob `raiz`. */
export function arquivosDoServidor(raiz: string): string[] {
  const todosDoApp = arquivos(join(raiz, "app"), () => true);
  const api = join(raiz, "app", "api");
  const foraDaApi = todosDoApp.filter((caminho) => !caminho.startsWith(api + "\\") && !caminho.startsWith(api + "/"));
  const doApp = foraDaApi.filter((caminho) => ehDoServidorEmApp(caminho.split(/[\\/]/).pop() ?? "", readFileSync(caminho, "utf8")));
  const raizes = ["instrumentation.ts", "proxy.ts"].map((nome) => join(raiz, nome)).filter((caminho) => {
    try {
      return statSync(caminho).isFile();
    } catch {
      return false;
    }
  });
  return [...arquivos(api, () => true), ...arquivos(join(raiz, "lib"), () => true), ...doApp, ...raizes];
}
