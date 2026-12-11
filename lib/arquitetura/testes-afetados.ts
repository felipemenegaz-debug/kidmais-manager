import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { ehCodigo, ehTeste, lerImports, normalizar, porCodigo, resolver, type Repositorio } from "./fronteiras-analise.ts";

/**
 * Seletor dos `*.postgres.test.ts` afetados por uma mudança (CI da PR, docs/CI_POSTGRES.md seção 14).
 *
 * Entrada: a lista de arquivos alterados (caminhos do repositório). Saída: "nenhum", "completa" (com o motivo) ou a lista
 * dos testes afetados. Um teste é afetado quando ele mesmo ou qualquer arquivo que ele ALCANÇA mudou. "Alcança" é o
 * fecho, por arquivo, de duas arestas:
 *
 * 1. imports estáticos (a mesma leitura e a mesma resolução da catraca de imports: lerImports e resolver de
 *    fronteiras-analise.ts; `@/`, relativos, arquivo exato, extensão e index);
 * 2. caminhos escritos como texto no código (o que o grafo de imports não vê: readFileSync de uma fonte lida como texto
 *    por uma guarda textual, carregador estrito que transpila o .ts lido, script iniciado por spawn, JSON e SQL lidos):
 *    - string literal que é um arquivo do repositório, a partir da raiz ou da pasta do próprio arquivo
 *      (`"lib/x.ts"`, `"./x.ts"`, `new URL("../x.ts", import.meta.url)`, `join(__dirname, "x.cjs")`), também sem a
 *      extensão (`"lib/x"` resolve como import);
 *    - template com partes calculadas (`scripts/migration-${n}-staging.cjs`): casa com todos os arquivos que seguem o
 *      molde, desde que a parte fixa antes do primeiro `${}` tenha uma pasta (`../../${r}` sozinho não casa nada);
 *    - pasta do repositório citada (`"lib"`, `"database/migrations"`) num arquivo que lista pastas (readdir, opendir,
 *      glob): o teste passa a depender de TUDO o que está sob a pasta (varredura textual, como a guarda que procura
 *      chamadores em lib/, app/ e scripts/).
 *    O arquivo alcançado por caminho entra no fecho como qualquer outro (seus imports e caminhos também contam).
 *
 * Rodada completa (RODADA_COMPLETA): o que o executor e a receita leem para TODAS as suítes, o workflow, as dependências
 * e o próprio seletor. Também vira completa a mudança que alcança LIMIAR_COMPLETA dos testes (apoios comuns como
 * lib/comercial/postgres-descartavel.ts): o custo é o mesmo e o motivo fica explícito.
 *
 * Limites (o que NÃO enxerga; também na doc): caminho montado por partes separadas (`join(raiz, "lib", "x.ts")`) ou
 * vindo de variável sem literal no fecho; `import()`/`require()` com nome calculado; leitura de arquivo fora do
 * repositório. Arquivo apagado ou renomeado na PR (comRemovidos): entra na árvore como "fantasma" (existe, sem conteúdo),
 * de modo que quem ainda o cita, importa, casa por molde ou lista a pasta continua a alcançá-lo e é selecionado. Puro
 * sobre uma Arvore: o teste prova com árvores em memória e com a árvore real.
 */

/**
 * Uma árvore do repositório: todos os arquivos (não só código) e as pastas, com `/`, relativos à raiz. `removidos`: os
 * arquivos apagados pela PR, mantidos como fantasmas (comRemovidos).
 */
export type Arvore = { repo: Repositorio; arquivos: readonly string[]; pastas: ReadonlySet<string>; removidos?: ReadonlySet<string> };

const PASTAS_IGNORADAS = new Set(["node_modules", ".git", ".next", ".turbo", "coverage"]);

/** Árvore do disco sob `raiz`: tudo menos node_modules, .git, .next e pastas ocultas (exceto .github). */
export function arvoreDoDisco(raiz: string): Arvore {
  const arquivos: string[] = [];
  const pastas = new Set<string>();
  const andar = (pasta: string) => {
    for (const d of readdirSync(pasta ? join(raiz, pasta) : raiz, { withFileTypes: true })) {
      const caminho = pasta ? `${pasta}/${d.name}` : d.name;
      if (d.isDirectory()) {
        if (PASTAS_IGNORADAS.has(d.name) || (d.name.startsWith(".") && d.name !== ".github")) continue;
        pastas.add(caminho);
        andar(caminho);
      } else if (d.isFile()) arquivos.push(caminho);
    }
  };
  andar("");
  return montarArvore(arquivos, pastas, (c) => readFileSync(join(raiz, c), "utf8"));
}

/** Árvore em memória (autotestes). */
export function arvoreEmMemoria(conteudo: Record<string, string>): Arvore {
  const pastas = new Set<string>();
  for (const c of Object.keys(conteudo)) {
    const partes = c.split("/");
    for (let i = 1; i < partes.length; i += 1) pastas.add(partes.slice(0, i).join("/"));
  }
  return montarArvore(Object.keys(conteudo), pastas, (c) => conteudo[c]);
}

/**
 * A árvore da PR com os arquivos que ela apagou (ou renomeou: a origem) de volta como fantasmas: existem para a resolução
 * de imports, literais, moldes e pastas, mas não têm conteúdo (nada a seguir a partir deles) e não contam como teste.
 * Por que basta: na base, um teste alcançava o arquivo apagado por um caminho de arquivos; o primeiro arquivo desse caminho
 * que a PR mexeu (alterado, apagado ou o próprio fantasma) continua alcançado pelos que ela não mexeu, cujas arestas são
 * as mesmas da base, e seleciona o teste.
 */
export function comRemovidos(arvore: Arvore, removidos: Iterable<string>): Arvore {
  const fantasmas = new Set([...removidos].filter(Boolean));
  if (!fantasmas.size) return arvore;
  const pastas = new Set(arvore.pastas);
  for (const c of fantasmas) {
    const partes = c.split("/");
    for (let i = 1; i < partes.length; i += 1) pastas.add(partes.slice(0, i).join("/"));
  }
  const base = arvore.repo;
  const nova = montarArvore([...new Set([...arvore.arquivos, ...fantasmas])], pastas, (c) => (fantasmas.has(c) ? null : base.ler(c)));
  return { ...nova, removidos: fantasmas };
}

function montarArvore(lista: string[], pastas: Set<string>, ler: (c: string) => string | null): Arvore {
  const arquivos = [...lista].sort(porCodigo);
  const conjunto = new Set(arquivos);
  const repo: Repositorio = {
    existe: (c) => conjunto.has(c),
    ler: (c) => (conjunto.has(c) ? ler(c) : null),
    listar: (pasta) => arquivos.filter((c) => c.startsWith(`${pasta}/`) && ehCodigo(c)),
  };
  return { repo, arquivos, pastas };
}

// ---------------------------------------------------------------------------------------------------------------------
// Caminhos escritos no código
// ---------------------------------------------------------------------------------------------------------------------

export type CaminhosLidos = {
  /** Strings literais candidatas a caminho (sem espaço; o resto é decidido pela árvore). */
  textos: string[];
  /** Templates com partes calculadas: as partes fixas, na ordem (entre cada duas há um `${}`). */
  moldes: string[][];
  /** O arquivo lista pastas (readdir, opendir, glob): só então pasta citada vira dependência de tudo sob ela. */
  listaPastas: boolean;
};

const LISTA_PASTAS = /\b(?:readdirSync|readdir|opendirSync|opendir|globSync|glob)\s*\(/;
const plausivel = (s: string) => s.length > 0 && s.length <= 300 && !/[\s"'`<>|*?]/.test(s) && !/^[a-z]+:/i.test(s);

/** Strings literais e templates de um arquivo de código (AST; comentários não contam). */
export function lerCaminhos(caminho: string, codigo: string): CaminhosLidos {
  const lido: CaminhosLidos = { textos: [], moldes: [], listaPastas: LISTA_PASTAS.test(codigo) };
  if (!/["'`]/.test(codigo)) return lido;
  const tipo = caminho.endsWith(".tsx") ? ts.ScriptKind.TSX : /\.(js|jsx|mjs|cjs)$/.test(caminho) ? ts.ScriptKind.JSX : ts.ScriptKind.TS;
  const fonte = ts.createSourceFile(caminho, codigo, ts.ScriptTarget.Latest, false, tipo);
  const textos = new Set<string>();
  const moldes = new Map<string, string[]>();
  const visitar = (no: ts.Node): void => {
    if (ts.isStringLiteral(no) || ts.isNoSubstitutionTemplateLiteral(no)) {
      if (plausivel(no.text)) textos.add(no.text);
    } else if (ts.isTemplateExpression(no)) {
      const partes = [no.head.text, ...no.templateSpans.map((s) => s.literal.text)];
      if (partes.join("").includes("/") && partes.every((p) => p === "" || plausivel(p))) moldes.set(partes.join("\0"), partes);
    }
    ts.forEachChild(no, visitar);
  };
  visitar(fonte);
  lido.textos = [...textos].sort(porCodigo);
  lido.moldes = [...moldes.keys()].sort(porCodigo).map((k) => moldes.get(k)!);
  return lido;
}

const pastaDe = (c: string) => (c.includes("/") ? c.slice(0, c.lastIndexOf("/")) : "");
const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Arquivos (lista ordenada por código) que começam com `prefixo`, por busca binária. */
function comPrefixo(ordenados: readonly string[], prefixo: string): string[] {
  let baixo = 0;
  let alto = ordenados.length;
  while (baixo < alto) {
    const meio = (baixo + alto) >> 1;
    if (ordenados[meio] < prefixo) baixo = meio + 1;
    else alto = meio;
  }
  const saida: string[] = [];
  for (let i = baixo; i < ordenados.length && ordenados[i].startsWith(prefixo); i += 1) saida.push(ordenados[i]);
  return saida;
}

/**
 * Arestas diretas de um arquivo. `imports`: imports estáticos resolvidos. `lidos`: arquivos citados por caminho (texto ou
 * molde). `pastas`: pastas citadas num arquivo que lista pastas (dependência de tudo sob elas).
 */
export type Arestas = { imports: string[]; lidos: string[]; pastas: string[]; dinamicos: number[] };

export function arestasDoArquivo(caminho: string, arvore: Arvore): Arestas {
  const vazio: Arestas = { imports: [], lidos: [], pastas: [], dinamicos: [] };
  if (!ehCodigo(caminho)) return vazio;
  const codigo = arvore.repo.ler(caminho);
  if (codigo === null) return vazio;
  const importados = new Set<string>();
  const lidosSet = new Set<string>();
  const pastas = new Set<string>();
  const imports = lerImports(caminho, codigo);
  for (const imp of imports.imports) {
    const destino = resolver(imp.especificador, caminho, arvore.repo);
    if (destino.tipo === "arquivo") importados.add(destino.caminho);
  }
  const lidos = lerCaminhos(caminho, codigo);
  const pasta = pastaDe(caminho);
  const junto = (base: string, rel: string) => normalizar(base ? `${base}/${rel}` : rel);
  for (const texto of lidos.textos) {
    const candidatos = texto.startsWith("@/") ? [normalizar(texto.slice(2))]
      : texto.startsWith("./") || texto.startsWith("../") ? [junto(pasta, texto)]
        : [normalizar(texto), junto(pasta, texto)];
    for (const c of candidatos) {
      if (!c) continue;
      if (arvore.repo.existe(c)) lidosSet.add(c);
      else if (arvore.pastas.has(c)) {
        if (lidos.listaPastas) pastas.add(c);
      } else if (!/\.[A-Za-z0-9]+$/.test(c)) {
        const d = resolver(`@/${c}`, caminho, arvore.repo);
        if (d.tipo === "arquivo") lidosSet.add(d.caminho);
      }
    }
  }
  for (const partes of lidos.moldes) {
    const [cabeca, ...resto] = partes;
    // `${raiz}/lib/x-${n}.ts`: começo calculado (raiz ou pasta do arquivo) seguido de parte fixa com pasta.
    const inicio = cabeca === "" ? (resto[0] ?? "").replace(/^\/+/, "") : cabeca;
    const depois = cabeca === "" ? resto.slice(1) : resto;
    // A parte fixa antes do primeiro `${}` precisa nomear uma pasta: `${a}/${b}` ou `../../${r}` sozinhos não casam nada.
    const fixa = inicio.replace(/^(\.\.?\/)+/, "");
    if (!fixa.includes("/") || !depois.length) continue;
    const bases = cabeca !== "" && (cabeca.startsWith("./") || cabeca.startsWith("../")) ? [pasta] : ["", pasta];
    for (const base of [...new Set(bases)]) {
      const prefixo = junto(base, inicio) + (inicio.endsWith("/") ? "/" : "");
      if (!prefixo.includes("/")) continue;
      const molde = new RegExp(`^${escapar(prefixo)}${depois.map((p) => `.*${escapar(p)}`).join("")}$`);
      for (const a of comPrefixo(arvore.arquivos, prefixo)) if (molde.test(a)) lidosSet.add(a);
    }
  }
  importados.delete(caminho);
  lidosSet.delete(caminho);
  return { imports: [...importados].sort(porCodigo), lidos: [...lidosSet].sort(porCodigo), pastas: [...pastas].sort(porCodigo), dinamicos: imports.dinamicos };
}

// ---------------------------------------------------------------------------------------------------------------------
// Fecho por teste
// ---------------------------------------------------------------------------------------------------------------------

export type Dependencias = { arquivos: ReadonlySet<string>; pastas: readonly string[] };

export type Analise = {
  arvore: Arvore;
  testes: string[];
  dependencias: Map<string, Dependencias>;
  /** Arquivos do fecho do executor (scripts/regressao-v1-postgres.cjs), sem os testes que ele lista. */
  executor: ReadonlySet<string>;
  /** `import()`/`require()` não literais dentro dos fechos (fora do grafo, limite declarado). */
  dinamicos: string[];
};

export const EXECUTOR = "scripts/regressao-v1-postgres.cjs";
export const ehTestePostgres = (c: string) => c.endsWith(".postgres.test.ts");

/**
 * Arquivos que citam caminhos como DADO (lista), não como algo que executam ou leem. Entram como dependência de quem os
 * importa, mas o que eles citam não é seguido. Cada um com motivo; a trava de tamanho do fecho em testes-afetados.test.ts
 * avisa quando aparecer outro.
 */
export const LISTAS_DE_CAMINHOS: Readonly<Record<string, string>> = {
  "scripts/guarda-salao-excecoes.cjs": "lista de exceções da guarda de salão (centenas de arquivos citados como texto)",
};

/**
 * Fecho de um arquivo. Por import e por caminho lido, o destino é seguido, com três paradas: outro arquivo de teste citado
 * por caminho (listas de testes não dependem do que eles importam), as LISTAS_DE_CAMINHOS e as `folhas` (para os testes, o
 * fecho do executor, cuja mudança já leva à rodada completa). Pastas listadas por arquivo seguido valem como dependência
 * de tudo sob elas; as listadas pelas folhas não contam, e pasta de primeiro nível só conta se listada pelo próprio início.
 */
function fechoDe(inicio: string, arestas: (c: string) => Arestas, dinamicos: Set<string>, folhas: ReadonlySet<string>): Dependencias {
  const arquivos = new Set<string>([inicio]);
  const pastas = new Set<string>();
  const pendentes = [inicio];
  const seguir = (d: string) => !folhas.has(d) && !(d in LISTAS_DE_CAMINHOS);
  while (pendentes.length) {
    const c = pendentes.pop()!;
    const a = arestas(c);
    for (const l of a.dinamicos) dinamicos.add(`${c}:${l}`);
    // Pasta de primeiro nível (`lib`, `scripts`...) só vale quando listada pelo próprio teste: em apoios, o nome solto
    // quase sempre é caminho de outra coisa e o `readdirSync` lista pasta temporária (medido em 11/12/2026).
    for (const p of a.pastas) if (p.includes("/") || c === inicio) pastas.add(p);
    for (const d of a.imports) if (!arquivos.has(d)) {
      arquivos.add(d);
      if (seguir(d)) pendentes.push(d);
    }
    for (const d of a.lidos) if (!arquivos.has(d)) {
      arquivos.add(d);
      if (!ehTeste(d) && seguir(d)) pendentes.push(d);
    }
  }
  return { arquivos, pastas: [...pastas].sort(porCodigo) };
}

/** Fecho de cada `*.postgres.test.ts` (em app/, components/ e lib/, como listarTestesPostgres) e do executor. */
export function analisar(arvore: Arvore): Analise {
  const cache = new Map<string, Arestas>();
  const arestas = (c: string) => {
    let a = cache.get(c);
    if (!a) cache.set(c, (a = arestasDoArquivo(c, arvore)));
    return a;
  };
  const executor = new Set<string>();
  if (arvore.repo.existe(EXECUTOR)) {
    for (const c of fechoDe(EXECUTOR, arestas, new Set(), new Set()).arquivos) if (!ehTeste(c)) executor.add(c);
  }
  const dinamicos = new Set<string>();
  const testes = arvore.arquivos.filter((c) => /^(app|components|lib)\//.test(c) && ehTestePostgres(c) && !arvore.removidos?.has(c));
  const dependencias = new Map(testes.map((t) => [t, fechoDe(t, arestas, dinamicos, executor)]));
  return { arvore, testes, dependencias, executor, dinamicos: [...dinamicos].sort(porCodigo) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Seleção
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Mudanças que pedem a rodada completa. Critério: o que o executor e a receita leem para TODAS as suítes (o teste prova que
 * o fecho do executor está coberto por esta lista), o workflow e o ambiente (dependências, Node) e o próprio seletor (um
 * erro nele esconderia testes). `padrao` terminado em `/` é pasta; o resto é arquivo exato.
 */
export const RODADA_COMPLETA: readonly { padrao: string; motivo: string }[] = [
  { padrao: "database/", motivo: "migrations, checks e rollback: a receita constrói todos os modelos a partir delas" },
  { padrao: ".github/workflows/postgres.yml", motivo: "o próprio workflow da regressão PostgreSQL" },
  { padrao: ".node-version", motivo: "versão do Node em que as suítes rodam" },
  { padrao: "package.json", motivo: "dependências e scripts (npm ci, check:v1:postgres)" },
  { padrao: "package-lock.json", motivo: "versões exatas das dependências (pg, typescript)" },
  { padrao: "scripts/regressao-v1-postgres.cjs", motivo: "executor das suítes" },
  { padrao: "scripts/regressao-v1-postgres-receita.cjs", motivo: "receita dos bancos-modelo" },
  { padrao: "scripts/regressao-v1-postgres-falhas.cjs", motivo: "lista de falhas conhecidas e classificação do resultado" },
  { padrao: "scripts/regressao-v1-selecao.cjs", motivo: "lista das suítes, estado declarado de cada uma, filtro e partes" },
  { padrao: "scripts/guarda-salao-harness.cjs", motivo: "guarda de escritores de salão instalada em cada suíte" },
  { padrao: "scripts/guarda-salao-preload.cjs", motivo: "preload da guarda, carregado por NODE_OPTIONS em toda suíte" },
  { padrao: "scripts/production/check-migrations.mjs", motivo: "inventário de migrations que a receita aplica" },
  { padrao: "scripts/production/check-database-target.mjs", motivo: "importado pelo inventário de migrations" },
  { padrao: "scripts/production/common.mjs", motivo: "importado pelo inventário de migrations" },
  { padrao: "lib/comercial/registro-limpeza.cjs", motivo: "registro da limpeza das conexões lido pelo executor" },
  { padrao: "lib/arquitetura/testes-afetados.ts", motivo: "o próprio seletor" },
  { padrao: "lib/arquitetura/testes-afetados-cli.ts", motivo: "o próprio seletor (linha de comando do workflow)" },
  { padrao: "lib/arquitetura/fronteiras-analise.ts", motivo: "leitura e resolução de imports usadas pelo seletor" },
  { padrao: "lib/arquitetura/guarda-rotas-analise.ts", motivo: "importado pela leitura de imports do seletor" },
];

/** Fração dos testes acima da qual a mudança vira rodada completa (apoio comum a quase todos). */
export const LIMIAR_COMPLETA = 0.9;

export type Selecao =
  | { tipo: "nenhum"; motivos: string[] }
  | { tipo: "completa"; motivos: string[] }
  | { tipo: "lista"; testes: string[]; motivos: string[] };

const casaPadrao = (arquivo: string, padrao: string) => (padrao.endsWith("/") ? arquivo.startsWith(padrao) : arquivo === padrao);

/** Normaliza a lista de alterados (barra invertida, `./`, vazios, repetidos). Sem trim: espaço faz parte do nome. */
export function normalizarAlterados(alterados: readonly string[]): string[] {
  return [...new Set(alterados.map((a) => normalizar(a.replace(/\\/g, "/"))).filter(Boolean))].sort(porCodigo);
}

/**
 * Lê a saída de `git diff --name-status -z` (campos separados por NUL, sem aspas nem escapes, nomes intactos). Devolve os
 * alterados (todos os caminhos, inclusive a origem e o destino de renomeação ou cópia) e os removidos (apagados e origem de
 * renomeação). Status desconhecido é erro: melhor o job falhar do que selecionar errado.
 */
export function lerDiffStatusZ(saida: string): { alterados: string[]; removidos: string[] } {
  const campos = saida.split("\0");
  if (campos.at(-1) === "") campos.pop();
  const alterados: string[] = [];
  const removidos: string[] = [];
  for (let i = 0; i < campos.length;) {
    const status = campos[i];
    if (/^[RC]\d*$/.test(status)) {
      const [origem, destino] = [campos[i + 1], campos[i + 2]];
      if (origem === undefined || destino === undefined) throw new Error(`diff truncado depois de ${status}`);
      alterados.push(origem, destino);
      if (status.startsWith("R")) removidos.push(origem);
      i += 3;
    } else if (/^[ADMTUX]$/.test(status)) {
      const caminho = campos[i + 1];
      if (caminho === undefined) throw new Error(`diff truncado depois de ${status}`);
      alterados.push(caminho);
      if (status === "D") removidos.push(caminho);
      i += 2;
    } else throw new Error(`status desconhecido no diff: ${JSON.stringify(status)}`);
  }
  return { alterados: normalizarAlterados(alterados), removidos: normalizarAlterados(removidos) };
}

export const SELECAO = "scripts/regressao-v1-selecao.cjs";
const BLOCO_ESTADO = /\nconst ESTADO_POSTGRES = \{\n[\s\S]*?\n\};\n/;

/**
 * Quando a PR mexe em scripts/regressao-v1-selecao.cjs só dentro da tabela ESTADO_POSTGRES e só para ACRESCENTAR ou
 * ALTERAR entradas (declarar a suíte nova, trocar o modelo de uma), devolve as suítes cujo estado declarado mudou ou
 * entrou; elas rodam no lugar da rodada completa (selecionar ainda exige que os arquivos delas existam). Qualquer outra
 * coisa devolve `null` (rodada completa): mudança fora da tabela (filtro, partes, ambiente, constantes que a tabela usa) e
 * entrada removida (a suíte, se o arquivo ficou, passa a ser recusada pelo executor).
 */
export function suitesComEstadoMudado(
  textoAntes: string,
  textoDepois: string,
  estadoAntes: Readonly<Record<string, unknown>>,
  estadoDepois: Readonly<Record<string, unknown>>,
): string[] | null {
  const normal = (t: string) => t.replace(/\r\n/g, "\n");
  const [antes, depois] = [normal(textoAntes), normal(textoDepois)];
  if (!BLOCO_ESTADO.test(antes) || !BLOCO_ESTADO.test(depois)) return null;
  if (antes.replace(BLOCO_ESTADO, "\n") !== depois.replace(BLOCO_ESTADO, "\n")) return null;
  if (Object.keys(estadoAntes).some((k) => !Object.hasOwn(estadoDepois, k))) return null;
  const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return Object.keys(estadoDepois).filter((k) => !Object.hasOwn(estadoAntes, k) || !igual(estadoAntes[k], estadoDepois[k])).sort(porCodigo);
}

export type OpcoesSelecao = {
  limiar?: number;
  /** Resultado de suitesComEstadoMudado para a PR, quando ela muda scripts/regressao-v1-selecao.cjs. */
  suitesDaSelecao?: readonly string[] | null;
};

export function selecionar(alteradosBrutos: readonly string[], analise: Analise, opcoes: OpcoesSelecao = {}): Selecao {
  const limiar = opcoes.limiar ?? LIMIAR_COMPLETA;
  const alterados = normalizarAlterados(alteradosBrutos);
  // A exceção da tabela só vale com ao menos uma suíte mudada e todas com arquivo na árvore; qualquer dúvida: completa.
  const conhecidos = new Set(analise.testes);
  const candidatas = opcoes.suitesDaSelecao ?? null;
  const suitesDaSelecao = candidatas && candidatas.length && candidatas.every((t) => conhecidos.has(t)) ? candidatas : null;
  const completa: string[] = [];
  for (const a of alterados) {
    if (a === SELECAO && suitesDaSelecao) continue;
    const regra = RODADA_COMPLETA.find((r) => casaPadrao(a, r.padrao));
    if (regra) completa.push(`${a}: ${regra.motivo}`);
    else if (analise.executor.has(a)) completa.push(`${a}: lido pelo executor em toda suíte (fecho de ${EXECUTOR})`);
  }
  if (completa.length) return { tipo: "completa", motivos: completa };

  const porAlterado = new Map<string, string[]>();
  if (suitesDaSelecao && alterados.includes(SELECAO)) porAlterado.set(SELECAO, [...suitesDaSelecao]);
  for (const [teste, dep] of analise.dependencias) {
    for (const a of alterados) {
      if (a === SELECAO && suitesDaSelecao) continue;
      if (dep.arquivos.has(a) || dep.pastas.some((p) => a.startsWith(`${p}/`))) {
        if (!porAlterado.has(a)) porAlterado.set(a, []);
        porAlterado.get(a)!.push(teste);
      }
    }
  }
  if (!porAlterado.size) return { tipo: "nenhum", motivos: [`nenhum teste com banco alcança ${alterados.length} arquivo(s) alterado(s)`] };
  const total = analise.testes.length;
  const comuns = [...porAlterado].filter(([, ts]) => total > 0 && ts.length >= limiar * total);
  if (comuns.length) {
    return { tipo: "completa", motivos: comuns.map(([a, ts]) => `${a}: alcançado por ${ts.length} de ${total} testes (apoio comum, limiar ${Math.round(limiar * 100)}%)`) };
  }
  const testes = [...new Set([...porAlterado.values()].flat())].sort(porCodigo);
  if (total > 0 && testes.length >= limiar * total) {
    return { tipo: "completa", motivos: [`${testes.length} de ${total} testes afetados (limiar ${Math.round(limiar * 100)}%)`] };
  }
  const motivos = [...porAlterado].sort(([a], [b]) => porCodigo(a, b)).map(([a, ts]) => `${a} → ${ts.length} teste(s)`);
  return { tipo: "lista", testes, motivos };
}

// ---------------------------------------------------------------------------------------------------------------------
// Partes da rodada
// ---------------------------------------------------------------------------------------------------------------------

/** Partes da rodada completa (matriz do workflow, igual à do noturno). */
export const PARTES_COMPLETA = 6;
/**
 * Execuções por parte numa seleção parcial. Referência da rodada completa no Linux: ~31 min de relógio em 6 partes, com
 * ~1,5 a 2 min de instalação por job; fora o conferidor-g-vazio (~22 min sozinho), cada execução leva da ordem de 10 a
 * 20 s com a restauração do modelo. 25 execuções ≈ 5 a 8 min por parte, mais a instalação.
 */
export const EXECUCOES_POR_PARTE = 25;

export function partesPara(selecao: Selecao, execucoes: number): number {
  if (selecao.tipo === "nenhum") return 0;
  if (selecao.tipo === "completa") return PARTES_COMPLETA;
  return Math.max(1, Math.min(PARTES_COMPLETA, Math.ceil(execucoes / EXECUCOES_POR_PARTE)));
}
