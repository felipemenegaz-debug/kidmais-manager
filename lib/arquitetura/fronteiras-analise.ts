import { readdirSync, readFileSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join } from "node:path";
import ts from "typescript";
import { chaveDoModulo } from "./guarda-rotas-analise.ts";

/**
 * Analisador da catraca de imports (fronteiras.test.ts), por AST do TypeScript, sem tipo-checagem.
 *
 * - Lê de cada arquivo os imports ESTÁTICOS: `import`, `export ... from`, `import x = require("y")`, `import("y")` e
 *   `require("y")` com string literal, e `import("y")` em posição de tipo. Cada um é marcado como de tipo (`import type`,
 *   `export type`, todos os nomes com `type`, `typeof import("y")`) ou de valor.
 * - Resolve o especificador como o bundler, o suficiente para o grafo: `@/x` (tsconfig) e relativos contra a raiz do
 *   repositório; arquivo exato (ex.: `.json`, `.css`), depois `x.<ext>` (`.js` no especificador também acha `x.ts`),
 *   depois `x/index.<ext>`. Qualquer outro especificador é pacote externo (folha); embutidos do Node viram `node:<nome>`.
 * - Caminhos são do repositório, com `/`, e a existência de arquivo é conferida pela listagem da pasta (sensível a
 *   maiúsculas, igual no Windows e no Linux). Cada arquivo é lido e parseado uma vez (cache).
 */

export const EXTENSOES = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"] as const;
const EXTENSOES_RESOLUCAO = [".ts", ".tsx", ".d.ts", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"] as const;

export const ehCodigo = (caminho: string) => EXTENSOES.some((ext) => caminho.endsWith(ext));
export const ehTeste = (caminho: string) => /\.test\.[^/]+$/.test(caminho);

/** Compara por unidade de código (sem locale), para ordenação idêntica em qualquer máquina. */
export const porCodigo = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------------------------------------------------------------
// Leitura dos imports de um arquivo
// ---------------------------------------------------------------------------------------------------------------------

export type FormaImport = "import" | "export-from" | "import-require" | "import()" | "require()" | "import-de-tipo";
export type ImportLido = { especificador: string; linha: number; tipo: boolean; forma: FormaImport };
export type ArquivoLido = {
  imports: ImportLido[];
  /** Linhas de `import(x)`/`require(x)` com argumento que não é string literal (limite declarado: não entram no grafo). */
  dinamicos: number[];
  /** Diretiva "use client" no prólogo do arquivo. */
  useClient: boolean;
};

function tipoDeScript(caminho: string): ts.ScriptKind {
  if (caminho.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (/\.(js|jsx|mjs|cjs)$/.test(caminho)) return ts.ScriptKind.JSX;
  return ts.ScriptKind.TS;
}

const literal = (e: ts.Node | undefined): string | null =>
  e && (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) ? e.text : null;

/** Imports estáticos e diretiva "use client" de um arquivo. */
export function lerImports(caminho: string, codigo: string): ArquivoLido {
  const fonte = ts.createSourceFile(caminho, codigo, ts.ScriptTarget.Latest, false, tipoDeScript(caminho));
  const linhaDe = (no: ts.Node) => fonte.getLineAndCharacterOfPosition(no.getStart(fonte)).line + 1;
  const lido: ArquivoLido = { imports: [], dinamicos: [], useClient: false };
  const anotar = (especificador: string, no: ts.Node, tipo: boolean, forma: FormaImport) =>
    lido.imports.push({ especificador, linha: linhaDe(no), tipo, forma });

  for (const st of fonte.statements) {
    if (!ts.isExpressionStatement(st) || !ts.isStringLiteral(st.expression)) break;
    if (st.expression.text === "use client") lido.useClient = true;
  }

  for (const st of fonte.statements) {
    if (ts.isImportDeclaration(st)) {
      const esp = literal(st.moduleSpecifier);
      if (esp === null) continue;
      const c = st.importClause;
      // Sem cláusula (`import "x"`) é efeito colateral: valor. Todos os nomes com `type` e nada mais: o TS apaga.
      const soTipo = !!c && (c.isTypeOnly || (!c.name && !!c.namedBindings && ts.isNamedImports(c.namedBindings) &&
        c.namedBindings.elements.length > 0 && c.namedBindings.elements.every((e) => e.isTypeOnly)));
      anotar(esp, st, soTipo, "import");
    } else if (ts.isExportDeclaration(st) && st.moduleSpecifier) {
      const esp = literal(st.moduleSpecifier);
      if (esp === null) continue;
      const soTipo = st.isTypeOnly || (!!st.exportClause && ts.isNamedExports(st.exportClause) &&
        st.exportClause.elements.length > 0 && st.exportClause.elements.every((e) => e.isTypeOnly));
      anotar(esp, st, soTipo, "export-from");
    } else if (ts.isImportEqualsDeclaration(st) && ts.isExternalModuleReference(st.moduleReference)) {
      const esp = literal(st.moduleReference.expression);
      if (esp !== null) anotar(esp, st, st.isTypeOnly, "import-require");
    }
  }

  // `import(...)`/`require(...)` podem estar em qualquer lugar: só percorre a árvore quando o texto sugere.
  if (/\b(?:import|require)\s*\(/.test(codigo)) {
    const visitar = (no: ts.Node): void => {
      if (ts.isImportTypeNode(no)) {
        const esp = ts.isLiteralTypeNode(no.argument) ? literal(no.argument.literal) : null;
        if (esp !== null) anotar(esp, no, true, "import-de-tipo");
      } else if (ts.isCallExpression(no)) {
        const dinamico = no.expression.kind === ts.SyntaxKind.ImportKeyword;
        const require = ts.isIdentifier(no.expression) && no.expression.text === "require";
        if (dinamico || require) {
          const esp = literal(no.arguments[0]);
          if (esp !== null) anotar(esp, no, false, dinamico ? "import()" : "require()");
          else lido.dinamicos.push(linhaDe(no));
        }
      }
      ts.forEachChild(no, visitar);
    };
    visitar(fonte);
  }
  return lido;
}

// ---------------------------------------------------------------------------------------------------------------------
// Resolução
// ---------------------------------------------------------------------------------------------------------------------

/** Acesso ao repositório (caminhos relativos à raiz, com `/`). */
export type Repositorio = {
  /** Existe ARQUIVO com este caminho exato (sensível a maiúsculas). */
  existe(caminho: string): boolean;
  ler(caminho: string): string | null;
  /** Arquivos de código sob uma pasta da raiz (sem node_modules nem pastas que começam com "."), ordenados. */
  listar(pasta: string): string[];
};

export type Destino = { tipo: "arquivo"; caminho: string } | { tipo: "pacote"; nome: string } | { tipo: "nao-resolvido" };

/** Resolve o especificador importado por `importador` (caminho do repositório). */
export function resolver(especificador: string, importador: string, repo: Pick<Repositorio, "existe">): Destino {
  if (!especificador.startsWith("@/") && !especificador.startsWith(".")) {
    if (especificador.startsWith("/")) return { tipo: "nao-resolvido" };
    const nome = !especificador.startsWith("node:") && isBuiltin(especificador) ? `node:${especificador}` : especificador;
    return { tipo: "pacote", nome };
  }
  // Arquivo exato primeiro (`./dados.json`, `./x.ts`); `chaveDoModulo` tira a extensão de código para as tentativas.
  const pasta = importador.includes("/") ? importador.slice(0, importador.lastIndexOf("/")) : "";
  const exato = normalizar(especificador.startsWith("@/") ? especificador.slice(2) : `${pasta}/${especificador}`);
  if (exato && repo.existe(exato)) return { tipo: "arquivo", caminho: exato };
  const base = chaveDoModulo(especificador, importador);
  for (const ext of EXTENSOES_RESOLUCAO) if (repo.existe(base + ext)) return { tipo: "arquivo", caminho: base + ext };
  for (const ext of EXTENSOES_RESOLUCAO) if (repo.existe(`${base}/index${ext}`)) return { tipo: "arquivo", caminho: `${base}/index${ext}` };
  return { tipo: "nao-resolvido" };
}

/** Normaliza um caminho do repositório (tira `.` e vazios, aplica `..`). Usado também por testes-afetados.ts. */
export function normalizar(caminho: string): string {
  const partes: string[] = [];
  for (const parte of caminho.split("/")) {
    if (parte === "" || parte === ".") continue;
    if (parte === "..") partes.pop();
    else partes.push(parte);
  }
  return partes.join("/");
}

/** Módulo de `lib/` de um arquivo: a pasta de primeiro nível (`lib/x/...` → `x`); arquivo solto `lib/x.ts` → `x`. */
export function moduloDeLib(caminho: string): string | null {
  const partes = caminho.split("/");
  if (partes[0] !== "lib" || partes.length < 2) return null;
  return partes.length === 2 ? partes[1].replace(/(\.d)?\.[a-z]+$/, "") : partes[1];
}

/** O pacote é o alvo ou um subcaminho dele (`pg` casa `pg` e `pg/lib/x`; `node:fs` casa `node:fs/promises`). */
export const pacoteCasa = (nome: string, alvo: string) => nome === alvo || nome.startsWith(`${alvo}/`);

// ---------------------------------------------------------------------------------------------------------------------
// Configuração das regras
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Módulos de infraestrutura (regra 4): não importam domínio. Decidido pelo levantamento de 10/12/2026; na dúvida, o
 * módulo fica como domínio. Cada motivo diz por que o módulo é infraestrutura.
 */
export const INFRAESTRUTURA: Readonly<Record<string, string>> = {
  db: "pool, transação e erros do Postgres; base de todo acesso a dados e hoje sem nenhum import de outro módulo",
  http: "respostas, origem, CSRF, fetch do painel e guardas das rotas; base de toda rota (hoje com dívida congelada)",
  imagens: "normalização técnica de imagem (sharp → WebP) compartilhada por site e salões, sem regra de negócio; hoje sem imports de módulos",
  ui: "mecanismo único de erros de formulário das telas, sem regra de negócio; hoje sem imports de módulos",
  config: "registro de flags e leitor único (flagLigada, modoDaFlag, conferência da subida); todo módulo lê flag por ele, então não importa nenhum outro módulo",
  log: "logger estruturado por lista de permissão, contexto da requisição (AsyncLocalStorage) e invólucro rota() das rotas (observabilidade 6b-1); importa só node:async_hooks e lib/db/erro-seguro.ts, roda também fora do Next (crons)",
  // Ficaram como domínio (na dúvida): saas (provisionar-tenant usa pacotes de comercial), analytics (rotas e locais do
  // site), endereco (adaptador do ViaCEP ligado a uma regra de ambiente), admin (menu com rotas e permissões) e
  // arquitetura (ferramenta de teste, não camada do app).
};

/** Alvos de servidor que um componente client não pode alcançar por imports de valor (regra 6). */
export const ALVOS_SERVIDOR = {
  pacotes: ["pg", "server-only", "next/headers", "node:fs", "node:child_process", "node:worker_threads"],
  /**
   * Arquivos, sem extensão. lib/config (fatia 3b-2): o registro de flags tem nomes, convenções e notas internas
   * (donos, "conferir valor no Render") e o leitor único lê o ambiente do servidor; nada disso vai para o navegador.
   */
  arquivos: ["lib/db/postgres", "lib/config/flags", "lib/config/ler", "lib/config/subida"],
} as const;

/** Raízes varridas: `lib` para o grafo de módulos, `app` e `components` para banco fora de lib e componentes client. */
export const RAIZES = ["lib", "app", "components"] as const;

// ---------------------------------------------------------------------------------------------------------------------
// Análise do projeto
// ---------------------------------------------------------------------------------------------------------------------

export type Ocorrencia = { arquivo: string; linha: number; especificador: string };
export type Elo = { arquivo: string; linha: number };
export type ViolacaoCliente = { cliente: string; alvo: string; cadeia: Elo[] };

export type Resultado = {
  /** Módulos de lib/ com pelo menos um arquivo de código (testes contam para existir o módulo). */
  modulos: string[];
  /** Par `a -> b` → ocorrências (valor e tipo), em ordem de arquivo e linha. */
  pares: Map<string, Ocorrencia[]>;
  /** Arquivo de app/ ou components/ → imports de valor de `pg` ou `lib/db/**`. */
  bancoForaDeLib: Map<string, Ocorrencia[]>;
  clientes: string[];
  violacoesCliente: ViolacaoCliente[];
  /** Arquivos alcançados (por valor) a partir dos componentes client. */
  alcancadosPorClientes: number;
  maiorBloco: string[];
  /** Imports do repositório (`@/`, relativos) que não resolvem para arquivo. */
  naoResolvidos: string[];
  /** `import(x)`/`require(x)` não literais (fora do grafo, por limite declarado). */
  dinamicos: string[];
  arquivosLidos: number;
};

export const par = (a: string, b: string) => `${a} -> ${b}`;
export const ladosDoPar = (p: string) => p.split(" -> ") as [string, string];

/** Analisa o repositório inteiro. Um parse por arquivo. */
export function analisarProjeto(repo: Repositorio): Resultado {
  const cache = new Map<string, ArquivoLido | null>();
  const naoResolvidos: string[] = [];
  const dinamicos: string[] = [];
  const lerArquivo = (caminho: string): ArquivoLido | null => {
    if (!cache.has(caminho)) {
      const codigo = ehCodigo(caminho) ? repo.ler(caminho) : null;
      const lido = codigo === null ? null : lerImports(caminho, codigo);
      if (lido) dinamicos.push(...lido.dinamicos.map((l) => `${caminho}:${l}`));
      cache.set(caminho, lido);
    }
    return cache.get(caminho)!;
  };
  const resolvidos = new Map<string, { imp: ImportLido; destino: Destino }[]>();
  const importsResolvidos = (caminho: string) => {
    let r = resolvidos.get(caminho);
    if (!r) {
      r = (lerArquivo(caminho)?.imports ?? []).map((imp) => {
        const destino = resolver(imp.especificador, caminho, repo);
        if (destino.tipo === "nao-resolvido") naoResolvidos.push(`${caminho}:${imp.linha}: "${imp.especificador}" não resolve para arquivo`);
        return { imp, destino };
      });
      resolvidos.set(caminho, r);
    }
    return r;
  };

  const porRaiz = Object.fromEntries(RAIZES.map((r) => [r, repo.listar(r)])) as Record<(typeof RAIZES)[number], string[]>;
  const produto = (lista: string[]) => lista.filter((c) => !ehTeste(c));

  // Regras 1–3: pares entre módulos de lib/.
  const modulos = new Set<string>();
  const pares = new Map<string, Ocorrencia[]>();
  for (const caminho of porRaiz.lib) {
    const origem = moduloDeLib(caminho);
    if (origem) modulos.add(origem);
  }
  for (const caminho of produto(porRaiz.lib)) {
    const origem = moduloDeLib(caminho)!;
    for (const { imp, destino } of importsResolvidos(caminho)) {
      if (destino.tipo !== "arquivo") continue;
      const alvo = moduloDeLib(destino.caminho);
      if (!alvo || alvo === origem) continue;
      const chave = par(origem, alvo);
      if (!pares.has(chave)) pares.set(chave, []);
      pares.get(chave)!.push({ arquivo: caminho, linha: imp.linha, especificador: imp.especificador });
    }
  }

  // Regra 5: banco fora de lib/ (imports de valor, diretos).
  const bancoForaDeLib = new Map<string, Ocorrencia[]>();
  for (const caminho of produto([...porRaiz.app, ...porRaiz.components])) {
    for (const { imp, destino } of importsResolvidos(caminho)) {
      if (imp.tipo) continue;
      const banco = (destino.tipo === "pacote" && pacoteCasa(destino.nome, "pg")) || (destino.tipo === "arquivo" && destino.caminho.startsWith("lib/db/"));
      if (!banco) continue;
      if (!bancoForaDeLib.has(caminho)) bancoForaDeLib.set(caminho, []);
      bancoForaDeLib.get(caminho)!.push({ arquivo: caminho, linha: imp.linha, especificador: imp.especificador });
    }
  }

  // Regra 6: componentes client não alcançam servidor. Grafo de valor a partir dos clients (cada arquivo uma vez),
  // depois busca para trás a partir dos alvos: cada client violador recebe a cadeia mais curta.
  const clientes = produto(RAIZES.flatMap((r) => porRaiz[r])).filter((c) => lerArquivo(c)?.useClient).sort(porCodigo);
  const arestas = new Map<string, { para: string; linha: number }[]>();
  const pendentes = [...clientes];
  while (pendentes.length) {
    const caminho = pendentes.pop()!;
    if (arestas.has(caminho)) continue;
    const saida: { para: string; linha: number }[] = [];
    for (const { imp, destino } of importsResolvidos(caminho)) {
      if (imp.tipo) continue;
      if (destino.tipo === "pacote") saida.push({ para: `pacote:${destino.nome}`, linha: imp.linha });
      else if (destino.tipo === "arquivo") {
        saida.push({ para: destino.caminho, linha: imp.linha });
        if (!arestas.has(destino.caminho)) pendentes.push(destino.caminho);
      }
    }
    saida.sort((a, b) => porCodigo(a.para, b.para) || a.linha - b.linha);
    arestas.set(caminho, saida);
  }
  const ehAlvo = (no: string): string | null => {
    if (no.startsWith("pacote:")) {
      const nome = no.slice("pacote:".length);
      return ALVOS_SERVIDOR.pacotes.find((p) => pacoteCasa(nome, p)) ?? null;
    }
    const semExt = no.replace(/(\.d)?\.[a-z]+$/, "");
    return (ALVOS_SERVIDOR.arquivos as readonly string[]).includes(semExt) ? semExt : null;
  };
  // Busca para trás em largura: proximo[arquivo] = primeiro passo da cadeia mais curta até um alvo.
  const reverso = new Map<string, string[]>();
  for (const [de, saida] of [...arestas].sort(([a], [b]) => porCodigo(a, b))) {
    for (const { para } of saida) {
      if (!reverso.has(para)) reverso.set(para, []);
      reverso.get(para)!.push(de);
    }
  }
  const proximo = new Map<string, { para: string; linha: number }>();
  const alvoDe = new Map<string, string>();
  const fila: string[] = [];
  const nos = new Set<string>([...arestas.keys(), ...[...arestas.values()].flat().map((a) => a.para)]);
  for (const no of [...nos].sort(porCodigo)) {
    const alvo = ehAlvo(no);
    if (alvo) {
      alvoDe.set(no, alvo);
      fila.push(no);
    }
  }
  for (let i = 0; i < fila.length; i += 1) {
    const no = fila[i];
    for (const de of reverso.get(no) ?? []) {
      if (alvoDe.has(de)) continue;
      alvoDe.set(de, alvoDe.get(no)!);
      proximo.set(de, arestas.get(de)!.find((a) => a.para === no)!);
      fila.push(de);
    }
  }
  const violacoesCliente: ViolacaoCliente[] = [];
  for (const cliente of clientes) {
    if (!alvoDe.has(cliente) || !proximo.has(cliente)) continue;
    const cadeia: Elo[] = [];
    let no = cliente;
    while (proximo.has(no)) {
      const passo = proximo.get(no)!;
      cadeia.push({ arquivo: no, linha: passo.linha });
      no = passo.para;
    }
    cadeia.push({ arquivo: no.startsWith("pacote:") ? no.slice("pacote:".length) : no, linha: 0 });
    violacoesCliente.push({ cliente, alvo: alvoDe.get(cliente)!, cadeia });
  }

  const ordenar = <T>(m: Map<string, T>) => new Map([...m].sort(([a], [b]) => porCodigo(a, b)));
  return {
    modulos: [...modulos].sort(porCodigo),
    pares: ordenar(pares),
    bancoForaDeLib: ordenar(bancoForaDeLib),
    clientes,
    violacoesCliente,
    alcancadosPorClientes: arestas.size,
    maiorBloco: maiorBlocoCiclico([...pares.keys()]),
    naoResolvidos: [...new Set(naoResolvidos)].sort(porCodigo),
    dinamicos: [...new Set(dinamicos)].sort(porCodigo),
    arquivosLidos: cache.size,
  };
}

/** Maior componente fortemente conexo (Tarjan) do grafo de pares; empate fica com o de menor nome. Ordenado. */
export function maiorBlocoCiclico(listaDePares: readonly string[]): string[] {
  const vizinhos = new Map<string, string[]>();
  for (const p of [...listaDePares].sort(porCodigo)) {
    const [a, b] = ladosDoPar(p);
    if (!vizinhos.has(a)) vizinhos.set(a, []);
    if (!vizinhos.has(b)) vizinhos.set(b, []);
    vizinhos.get(a)!.push(b);
  }
  let indice = 0;
  const idx = new Map<string, number>();
  const baixo = new Map<string, number>();
  const pilha: string[] = [];
  const naPilha = new Set<string>();
  let maior: string[] = [];
  const visitar = (v: string) => {
    idx.set(v, indice);
    baixo.set(v, indice);
    indice += 1;
    pilha.push(v);
    naPilha.add(v);
    for (const w of vizinhos.get(v)!) {
      if (!idx.has(w)) {
        visitar(w);
        baixo.set(v, Math.min(baixo.get(v)!, baixo.get(w)!));
      } else if (naPilha.has(w)) baixo.set(v, Math.min(baixo.get(v)!, idx.get(w)!));
    }
    if (baixo.get(v) === idx.get(v)) {
      const bloco: string[] = [];
      let w: string;
      do {
        w = pilha.pop()!;
        naPilha.delete(w);
        bloco.push(w);
      } while (w !== v);
      bloco.sort(porCodigo);
      if (bloco.length > 1 && (bloco.length > maior.length || (bloco.length === maior.length && porCodigo(bloco[0], maior[0]) < 0))) maior = bloco;
    }
  };
  for (const v of [...vizinhos.keys()].sort(porCodigo)) if (!idx.has(v)) visitar(v);
  return maior;
}

// ---------------------------------------------------------------------------------------------------------------------
// Linha de base e comparação
// ---------------------------------------------------------------------------------------------------------------------

export const ARQUIVO_LINHA_DE_BASE = "lib/arquitetura/fronteiras-linha-de-base.json";

export type LinhaDeBase = {
  leiaMe: string;
  maiorBlocoCiclico: number;
  modulos: string[];
  pares: string[];
  dividaInfraestrutura: string[];
  bancoForaDeLib: string[];
};

const ehInfraParaDominio = (p: string, infra: Readonly<Record<string, string>>) => {
  const [a, b] = ladosDoPar(p);
  return a in infra && !(b in infra);
};

/** Linha de base que corresponde ao repositório analisado (para o gerador; o teste nunca grava). */
export function linhaDeBaseDe(r: Resultado, infra: Readonly<Record<string, string>> = INFRAESTRUTURA): LinhaDeBase {
  const pares = [...r.pares.keys()].sort(porCodigo);
  return {
    leiaMe:
      "Catraca de imports (lib/arquitetura/fronteiras.test.ts). Só diminui: entrada nova aqui é decisão que o revisor vê no diff. " +
      "Gerar: node --experimental-strip-types lib/arquitetura/fronteiras-gerar.ts --gravar",
    maiorBlocoCiclico: r.maiorBloco.length,
    modulos: [...r.modulos],
    pares,
    dividaInfraestrutura: pares.filter((p) => ehInfraParaDominio(p, infra)),
    bancoForaDeLib: [...r.bancoForaDeLib.keys()],
  };
}

/** JSON estável: uma entrada por linha, LF, newline final. */
export const serializarLinhaDeBase = (b: LinhaDeBase) => `${JSON.stringify(b, null, 2)}\n`;

const onde = (o: Ocorrencia[]) => `${o[0].arquivo}:${o[0].linha} importa "${o[0].especificador}"${o.length > 1 ? ` (e mais ${o.length - 1} import(s) do mesmo par)` : ""}`;

export type Comparacao = {
  modulos: string[];
  paresNovos: string[];
  paresSumidos: string[];
  infraNovas: string[];
  infraSumidas: string[];
  bancoNovos: string[];
  bancoSumidos: string[];
  clientes: string[];
  bloco: string[];
  coerencia: string[];
};

/** Compara a análise com a linha de base. Cada lista vazia = regra cumprida. Mensagens dizem onde e como resolver. */
export function comparar(r: Resultado, base: LinhaDeBase, infra: Readonly<Record<string, string>> = INFRAESTRUTURA): Comparacao {
  const B = ARQUIVO_LINHA_DE_BASE;
  const basePares = new Set(base.pares);
  const baseModulos = new Set(base.modulos);
  const baseDivida = new Set(base.dividaInfraestrutura);
  const baseBanco = new Set(base.bancoForaDeLib);
  const c: Comparacao = { modulos: [], paresNovos: [], paresSumidos: [], infraNovas: [], infraSumidas: [], bancoNovos: [], bancoSumidos: [], clientes: [], bloco: [], coerencia: [] };

  for (const m of r.modulos) {
    if (!baseModulos.has(m)) {
      c.modulos.push(`lib/${m}/: módulo novo em lib/. Confirme que não cabe num módulo existente; se for mesmo um módulo novo, acrescente "${m}" em "modulos" de ${B} ` +
        `e cada par dele em "pares" (a dependência entra de propósito e aparece no diff para o revisor)${m in infra ? "" : `; se for infraestrutura, registre-o também em INFRAESTRUTURA de lib/arquitetura/fronteiras-analise.ts`}.`);
    }
  }
  for (const m of base.modulos) if (!r.modulos.includes(m)) c.modulos.push(`"${m}" está em "modulos" de ${B}, mas lib/${m}/ não tem mais código. Remova a entrada (a linha de base só diminui).`);

  for (const [p, ocorrencias] of r.pares) {
    if (basePares.has(p)) continue;
    const [a, b] = ladosDoPar(p);
    if (ehInfraParaDominio(p, infra)) {
      c.infraNovas.push(`${onde(ocorrencias)}: ${a} é infraestrutura (${infra[a]}) e não pode depender do domínio ${b}. ` +
        `Resolva movendo para fora de lib/${a} o código que precisa de ${b}, ou invertendo a dependência (${b} passa o que for preciso por parâmetro). ` +
        `Só por decisão explícita da revisão: acrescente "${p}" em "pares" e em "dividaInfraestrutura" de ${B}.`);
      continue;
    }
    const novo = !baseModulos.has(a) || !baseModulos.has(b) ? ` (módulo novo: ${[a, b].filter((m) => !baseModulos.has(m)).join(", ")})` : "";
    c.paresNovos.push(`${onde(ocorrencias)}: dependência nova entre módulos ${p}${novo}, fora da linha de base. Resolva de um destes jeitos: ` +
      `(1) use um caminho que já existe (outro módulo de que ${a} já depende); (2) mova o código para o módulo certo; ` +
      `(3) se a dependência é intencional, acrescente "${p}" em "pares" de ${B} — a mudança aparece no diff para o revisor.`);
  }
  for (const p of base.pares) {
    if (!r.pares.has(p)) c.paresSumidos.push(`"${p}" está em "pares" de ${B}, mas nenhum import cria mais esse par. Remova a linha (a linha de base só diminui)${baseDivida.has(p) ? ` e também de "dividaInfraestrutura"` : ""}.`);
  }

  for (const p of base.dividaInfraestrutura) {
    if (!basePares.has(p)) c.coerencia.push(`"${p}" está em "dividaInfraestrutura" mas não em "pares" de ${B}; acrescente nos dois ou remova.`);
    else if (!ehInfraParaDominio(p, infra)) c.coerencia.push(`"${p}" em "dividaInfraestrutura" de ${B} não é infraestrutura → domínio (veja INFRAESTRUTURA). Remova a entrada.`);
    else if (!r.pares.has(p)) c.infraSumidas.push(`"${p}" está em "dividaInfraestrutura" de ${B}, mas a dívida foi paga. Remova a linha de "dividaInfraestrutura" e de "pares".`);
  }
  for (const p of base.pares) {
    if (ehInfraParaDominio(p, infra) && !baseDivida.has(p) && r.pares.has(p)) {
      c.infraNovas.push(`${onde(r.pares.get(p)!)}: "${p}" é infraestrutura → domínio, mas está só em "pares" de ${B}. Acrescente-o em "dividaInfraestrutura" (é dívida) ou elimine o import.`);
    }
  }

  for (const [arquivo, ocorrencias] of r.bancoForaDeLib) {
    if (baseBanco.has(arquivo)) continue;
    c.bancoNovos.push(`${onde(ocorrencias)}: acesso ao banco fora de lib/ (pg ou lib/db/** importado por valor em app/ ou components/). ` +
      `Resolva pondo a consulta num serviço de lib/<módulo> e chamando o serviço daqui; só por decisão explícita, acrescente "${arquivo}" em "bancoForaDeLib" de ${B}.`);
  }
  for (const arquivo of base.bancoForaDeLib) {
    if (!r.bancoForaDeLib.has(arquivo)) c.bancoSumidos.push(`"${arquivo}" está em "bancoForaDeLib" de ${B}, mas não importa mais pg nem lib/db/** por valor (ou não existe). Remova a linha (a lista só diminui).`);
  }

  for (const v of r.violacoesCliente) {
    const cadeia = v.cadeia.map((e) => (e.linha ? `${e.arquivo}:${e.linha}` : e.arquivo)).join(" → ");
    c.clientes.push(`${v.cliente} ("use client") alcança ${v.alvo} por imports de valor: ${cadeia}. Código client vai para o navegador e não pode puxar servidor. ` +
      `Resolva trocando o import por "import type" quando só o tipo é usado, separando a parte de servidor em outro arquivo, ou levando o dado por props/rota.`);
  }

  const atual = r.maiorBloco.length;
  if (atual > base.maiorBlocoCiclico) {
    c.bloco.push(`O maior bloco cíclico entre módulos cresceu de ${base.maiorBlocoCiclico} para ${atual}: ${r.maiorBloco.join(", ")}. Algum par novo fechou um ciclo; desfaça a dependência nova.`);
  } else if (atual < base.maiorBlocoCiclico) {
    c.bloco.push(`O maior bloco cíclico entre módulos caiu de ${base.maiorBlocoCiclico} para ${atual}. Atualize "maiorBlocoCiclico" para ${atual} em ${B} (a catraca só desce).`);
  }

  const ordenada = (nome: string, lista: string[]) => {
    const sorted = [...lista].sort(porCodigo);
    if (lista.some((x, i) => x !== sorted[i]) || new Set(lista).size !== lista.length) c.coerencia.push(`"${nome}" de ${B} precisa estar ordenada (por código) e sem repetição; rode o gerador.`);
  };
  ordenada("modulos", base.modulos);
  ordenada("pares", base.pares);
  ordenada("dividaInfraestrutura", base.dividaInfraestrutura);
  ordenada("bancoForaDeLib", base.bancoForaDeLib);
  return c;
}

// ---------------------------------------------------------------------------------------------------------------------
// Repositório no disco
// ---------------------------------------------------------------------------------------------------------------------

/** Repositório real sob `raiz`, com listagem de pastas em cache (existência sensível a maiúsculas). */
export function repositorioDoDisco(raiz: string): Repositorio {
  const listagens = new Map<string, Map<string, boolean> | null>();
  const listagem = (pasta: string) => {
    if (!listagens.has(pasta)) {
      let itens: Map<string, boolean> | null = null;
      try {
        itens = new Map(readdirSync(join(raiz, pasta), { withFileTypes: true }).map((d) => [d.name, d.isDirectory() || (d.isSymbolicLink() && statSync(join(raiz, pasta, d.name)).isDirectory())]));
      } catch {
        itens = null;
      }
      listagens.set(pasta, itens);
    }
    return listagens.get(pasta)!;
  };
  const existe = (caminho: string) => {
    const i = caminho.lastIndexOf("/");
    const itens = listagem(i < 0 ? "" : caminho.slice(0, i));
    return itens?.get(i < 0 ? caminho : caminho.slice(i + 1)) === false;
  };
  const listar = (pasta: string): string[] => {
    const itens = listagem(pasta);
    if (!itens) return [];
    return [...itens].sort(([a], [b]) => porCodigo(a, b)).flatMap(([nome, ehPasta]) => {
      if (ehPasta) return nome === "node_modules" || nome.startsWith(".") ? [] : listar(`${pasta}/${nome}`);
      return ehCodigo(nome) ? [`${pasta}/${nome}`] : [];
    });
  };
  return { existe, listar, ler: (caminho) => (existe(caminho) ? readFileSync(join(raiz, caminho), "utf8") : null) };
}

/** Repositório em memória (autotestes). */
export function repositorioEmMemoria(arquivos: Record<string, string>): Repositorio {
  const caminhos = Object.keys(arquivos).sort(porCodigo);
  return {
    existe: (c) => c in arquivos,
    ler: (c) => arquivos[c] ?? null,
    listar: (pasta) => caminhos.filter((c) => c.startsWith(`${pasta}/`) && ehCodigo(c) && !c.slice(pasta.length + 1).split("/").some((p) => p === "node_modules" || p.startsWith("."))),
  };
}
